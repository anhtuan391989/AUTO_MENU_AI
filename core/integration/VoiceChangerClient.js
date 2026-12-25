"use strict";

/* ==========================================================
   AI-VOICE-04 — Điều khiển bộ đổi giọng AI (w-okada / bản fork Deiteris, bản DirectML) từ Menu.

   Bộ đổi giọng chạy 1 máy chủ nội bộ tại 127.0.0.1:18888. Module này chỉ gửi lệnh HTTP vào ĐÚNG địa chỉ đó
   (không bao giờ ra Internet), qua 2 đường có sẵn của máy chủ:
     GET  /info              -> đọc trạng thái hiện tại
     POST /update_settings   -> đặt 1 thông số (key, val), dạng form
   Các thông số Menu dùng:
     serverAudioStated   1/0  bật / dừng luồng âm thanh do chính bộ đổi giọng xử lý (chế độ "server")
     passThrough         1/0  1 = giọng thật đi thẳng (AI tạm nghỉ, KHÔNG mất tiếng)
     modelSlotIndex      ô giọng (0,1,2...)      LƯU Ý: đổi ô giọng làm máy chủ TỰ ĐẶT LẠI cao độ (tran) về mặc định của ô đó
     tran                cao độ, nửa cung (-24..24; Menu giới hạn -12..+12)
     serverReadChunkSize cỡ khối âm thanh, 1 đơn vị = 128 mẫu ở 48 kHz  (192 -> 512 ms)
     formantShift        chất giọng (formant), số thực, Menu giới hạn -2.0..+2.0
     indexRatio          độ giống giọng gốc của mẫu (0..1), Menu hiển thị 0..100 %
     serverOutputAudioGain  âm lượng ra (1.0 = 100 %), Menu giới hạn 0..2.0

   Nguyên tắc an toàn:
   - MỌI hàm không bao giờ ném lỗi: lỗi mạng/đóng máy chủ => { ok:false, error }.
   - Chỉ tắt (kill) đúng tiến trình do CHÍNH Menu đã mở; máy chủ do người dùng tự mở thì không đụng tới.
   - Module thuần Node (http/spawn/fs được truyền vào) để test được bằng máy chủ giả.
   ========================================================== */

const nodeHttp = require("http");
const nodePath = require("path");
const nodeFsMod = require("fs");

const HOST = "127.0.0.1";
const PORT = 18888;
const REQUEST_TIMEOUT_MS = 1500;
const START_WAIT_MS = 90000; // lần đầu máy chủ có thể nạp model khá lâu
const START_POLL_MS = 1000;

const TUNE_MIN = -12;
const TUNE_MAX = 12;
const FORMANT_MIN = -2;
const FORMANT_MAX = 2;
const INDEX_MIN = 0;
const INDEX_MAX = 100;
const GAIN_MIN = 0;
const GAIN_MAX = 200;
const MAX_VOICES = 4; // số mẫu giọng tối đa cho mỗi giới
const NAME_MAX = 16;

// Tốc độ AI -> serverReadChunkSize (x128 mẫu @48 kHz): 48 -> 128 ms, 96 -> 256 ms, 192 -> 512 ms.
const SPEED_PRESETS = {
    fast: { chunk: 48, ms: 128 },
    balanced: { chunk: 96, ms: 256 },
    quality: { chunk: 192, ms: 512 }
};

const MODES = ["male", "female", "real"];
const GENDERS = ["male", "female"];

function clampTune(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 0;
    return Math.max(TUNE_MIN, Math.min(TUNE_MAX, n));
}

// Chất giọng: làm tròn 1 chữ số thập phân (tránh 0.30000000000000004 gửi sang máy chủ).
function clampFormant(v) {
    const n = Math.round(Number(v) * 10) / 10;
    if (!Number.isFinite(n)) return 0;
    return Math.max(FORMANT_MIN, Math.min(FORMANT_MAX, n));
}

function clampIndex(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 0;
    return Math.max(INDEX_MIN, Math.min(INDEX_MAX, n));
}

function clampGain(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 100;
    return Math.max(GAIN_MIN, Math.min(GAIN_MAX, n));
}

function sanitizeSlot(v) {
    if (v === null || v === undefined || v === "") return null; // Number(null)=0 sẽ thành ô 0 oan
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 999 ? n : null;
}

function sanitizeName(v, fallback) {
    const s = typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim() : "";
    return s || fallback;
}

// Đường dẫn bộ đổi giọng: phải là chuỗi, không rỗng, đuôi .exe (Windows). Không chạy file khác.
function isValidExePath(p, fs) {
    if (typeof p !== "string") return { ok: false, reason: "Chưa chọn file bộ đổi giọng." };
    const s = p.trim();
    if (!s) return { ok: false, reason: "Chưa chọn file bộ đổi giọng." };
    if (!/\.exe$/i.test(s)) return { ok: false, reason: "File phải có đuôi .exe (MMVCServerSIO.exe)." };
    try {
        const st = fs.statSync(s);
        if (!st.isFile()) return { ok: false, reason: "Đường dẫn không phải là file." };
    } catch {
        return { ok: false, reason: "Không tìm thấy file bộ đổi giọng." };
    }
    return { ok: true, path: s };
}

// Một mẫu giọng: { name, slot, tune, formant, index }. Giọng nữ mặc định nâng +12 nửa cung.
function defaultVoice(gender, n) {
    return { name: "Giọng " + n, slot: null, tune: gender === "female" ? 12 : 0, formant: 0, index: 0 };
}

function sanitizeVoice(raw, gender, n) {
    const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const d = defaultVoice(gender, n);
    return {
        name: sanitizeName(r.name, d.name),
        slot: sanitizeSlot(r.slot),
        tune: r.tune === undefined ? d.tune : clampTune(r.tune),
        formant: r.formant === undefined ? d.formant : clampFormant(r.formant),
        index: r.index === undefined ? d.index : clampIndex(r.index)
    };
}

function sanitizeVoiceList(raw, gender) {
    const arr = Array.isArray(raw) ? raw.slice(0, MAX_VOICES) : [];
    const list = arr.map((v, i) => sanitizeVoice(v, gender, i + 1));
    if (!list.length) list.push(defaultVoice(gender, 1));
    return list;
}

function clampActive(v, len) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n < len ? n : 0;
}

// Cấu hình Bảng AI lưu trong app-settings.json > aiVoice. Mọi giá trị đọc từ file/IPC đều được làm sạch ở đây (không tin dữ liệu ngoài).
const DEFAULT_CONFIG = {
    exePath: "",
    speed: "balanced",
    mode: "real",
    outGain: 100,
    autoConnect: false,
    voices: { male: [defaultVoice("male", 1)], female: [defaultVoice("female", 1)] },
    active: { male: 0, female: 0 }
};

function sanitizeConfig(raw) {
    const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const rv = r.voices && typeof r.voices === "object" && !Array.isArray(r.voices) ? r.voices : {};
    const ra = r.active && typeof r.active === "object" && !Array.isArray(r.active) ? r.active : {};
    const voices = { male: sanitizeVoiceList(rv.male, "male"), female: sanitizeVoiceList(rv.female, "female") };
    return {
        exePath: typeof r.exePath === "string" ? r.exePath.trim().slice(0, 500) : "",
        speed: Object.prototype.hasOwnProperty.call(SPEED_PRESETS, r.speed) ? r.speed : DEFAULT_CONFIG.speed,
        mode: MODES.indexOf(r.mode) >= 0 ? r.mode : DEFAULT_CONFIG.mode,
        outGain: r.outGain === undefined ? DEFAULT_CONFIG.outGain : clampGain(r.outGain),
        autoConnect: r.autoConnect === true,
        voices,
        active: { male: clampActive(ra.male, voices.male.length), female: clampActive(ra.female, voices.female.length) }
    };
}

// Gộp thay đổi (patch) vào cấu hình hiện có: chỉ nhận đúng các khoá đã biết, rồi làm sạch lại toàn bộ.
// voices / active: patch có thể chỉ chứa 1 giới (male hoặc female), giới còn lại giữ nguyên.
function mergeConfig(current, patch) {
    const cur = sanitizeConfig(current);
    const p = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
    const has = (o, k) => !!o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
    const next = Object.assign({}, cur, { voices: Object.assign({}, cur.voices), active: Object.assign({}, cur.active) });
    ["exePath", "speed", "mode", "outGain", "autoConnect"].forEach((k) => { if (has(p, k)) next[k] = p[k]; });
    GENDERS.forEach((g) => {
        if (has(p.voices, g)) next.voices[g] = p.voices[g];
        if (has(p.active, g)) next.active[g] = p.active[g];
    });
    return sanitizeConfig(next);
}

// Patch "Reset mẫu": đưa danh sách mẫu giọng về mặc định (mỗi giới 1 mẫu, chưa gán ô). Không đụng exePath, tốc độ, âm lượng, tự kết nối.
function resetVoicesPatch() {
    return { voices: { male: [defaultVoice("male", 1)], female: [defaultVoice("female", 1)] }, active: { male: 0, female: 0 } };
}

// Tự kết nối khi mở Menu: chỉ khi người dùng đã bật VÀ đã chọn đúng file .exe.
function shouldAutoConnect(cfg, fs) {
    const c = sanitizeConfig(cfg);
    return c.autoConnect === true && isValidExePath(c.exePath, fs).ok === true;
}

// Mẫu giọng đang chọn của 1 giới (null nếu không phải male/female).
function getActiveVoice(cfg, gender) {
    if (GENDERS.indexOf(gender) < 0) return null;
    const c = sanitizeConfig(cfg);
    return c.voices[gender][c.active[gender]];
}

// Tạo patch để đổi 1 thông số (tune/formant/index) của mẫu đang chọn; trả về { patch, value } hoặc null nếu không hợp lệ.
const VOICE_PARAMS = { tune: clampTune, formant: clampFormant, index: clampIndex };
function voiceParamPatch(cfg, gender, name, value) {
    if (GENDERS.indexOf(gender) < 0 || !Object.prototype.hasOwnProperty.call(VOICE_PARAMS, name)) return null;
    const c = sanitizeConfig(cfg);
    const v = VOICE_PARAMS[name](value);
    const list = c.voices[gender].map((x, i) => (i === c.active[gender] ? Object.assign({}, x, { [name]: v }) : x));
    return { patch: { voices: { [gender]: list } }, value: v };
}

// ---- Nạp model (.pth/.onnx/.safetensors + .index) vào bộ đổi giọng qua POST /upload_file rồi POST /load_model ----
const MODEL_EXTS = [".pth", ".onnx", ".safetensors"];
const INDEX_EXT = ".index";
const UPLOAD_TIMEOUT_MS = 180000;
const LOAD_WAIT_MS = 90000;
const LOAD_POLL_MS = 1000;

// Tên file gửi sang engine: chỉ chữ/số . _ - (engine chỉ lấy tên, không nhận thư mục); giữ nguyên đuôi.
function safeRemoteName(filePath) {
    const base = nodePath.basename(String(filePath || ""));
    const ext = nodePath.extname(base).toLowerCase();
    const stem = base.slice(0, base.length - ext.length).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+/, "").slice(0, 80) || "model";
    return stem + ext;
}

// Từ danh sách file người dùng chọn: đúng 1 file giọng + tối đa 1 file .index.
function classifyModelFiles(paths, fs) {
    const f = fs || nodeFsMod;
    const list = Array.isArray(paths) ? paths.filter((x) => typeof x === "string" && x.trim()) : [];
    const models = list.filter((x) => MODEL_EXTS.indexOf(nodePath.extname(x).toLowerCase()) >= 0);
    const indexes = list.filter((x) => nodePath.extname(x).toLowerCase() === INDEX_EXT);
    if (list.length === 0) return { ok: false, error: "Chưa chọn file giọng." };
    if (models.length !== 1) return { ok: false, error: "Cần chọn đúng 1 file giọng (.pth, .onnx hoặc .safetensors)." };
    if (indexes.length > 1) return { ok: false, error: "Chỉ chọn tối đa 1 file .index." };
    if (list.length !== models.length + indexes.length) return { ok: false, error: "Có file không đúng loại (chỉ nhận .pth, .onnx, .safetensors, .index)." };
    const check = (p) => { try { const st = f.statSync(p); return st.isFile() && st.size > 0; } catch { return false; } };
    if (!check(models[0])) return { ok: false, error: "Không đọc được file giọng đã chọn." };
    if (indexes.length && !check(indexes[0])) return { ok: false, error: "Không đọc được file .index đã chọn." };
    return { ok: true, modelPath: models[0], indexPath: indexes[0] || null };
}

function isEmptySlot(s) { return !s || !s.voiceChangerType || s.voiceChangerType === "None"; }

// Ô trống đầu tiên của engine (theo /info). null nếu không đọc được danh sách.
function pickFreeSlot(info) {
    const arr = info && Array.isArray(info.modelSlots) ? info.modelSlots : null;
    if (!arr) return null;
    for (let i = 0; i < arr.length; i++) {
        if (isEmptySlot(arr[i])) return Number.isInteger(arr[i] && arr[i].slotIndex) ? arr[i].slotIndex : i;
    }
    return arr.length < 1000 ? arr.length : null;
}

function createClient(opts) {
    const o = opts || {};
    const http = o.http || nodeHttp;
    const host = o.host || HOST;
    const port = o.port || PORT;
    const timeoutMs = o.timeoutMs || REQUEST_TIMEOUT_MS;

    function request(method, urlPath, formObj) {
        return new Promise((resolve) => {
            let done = false;
            const finish = (v) => { if (!done) { done = true; resolve(v); } };
            try {
                const body = formObj
                    ? Object.keys(formObj).map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(String(formObj[k]))).join("&")
                    : null;
                const headers = {};
                if (body !== null) {
                    headers["Content-Type"] = "application/x-www-form-urlencoded";
                    headers["Content-Length"] = Buffer.byteLength(body);
                }
                const req = http.request({ host, port, path: urlPath, method, headers, timeout: timeoutMs }, (res) => {
                    const chunks = [];
                    res.on("data", (c) => chunks.push(c));
                    res.on("end", () => {
                        const text = Buffer.concat(chunks).toString("utf-8");
                        let json = null;
                        try { json = JSON.parse(text); } catch { /* không phải JSON */ }
                        finish({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json });
                    });
                    res.on("error", (e) => finish({ ok: false, error: String((e && e.message) || e) }));
                });
                req.on("timeout", () => { try { req.destroy(); } catch { /* bỏ qua */ } finish({ ok: false, error: "timeout" }); });
                req.on("error", (e) => finish({ ok: false, error: String((e && e.code) || (e && e.message) || e) }));
                if (body !== null) req.write(body);
                req.end();
            } catch (e) {
                finish({ ok: false, error: String((e && e.message) || e) });
            }
        });
    }

    // Gửi 1 file lên /upload_file (multipart, truyền dần từ đĩa để không nạp cả file vào RAM). Engine chỉ lấy phần tên file, không nhận thư mục.
    function uploadFile(filePath, remoteName, fsMod) {
        const f = fsMod || nodeFsMod;
        return new Promise((resolve) => {
            let done = false;
            const finish = (v) => { if (!done) { done = true; resolve(v); } };
            try {
                const size = f.statSync(filePath).size;
                const boundary = "----AutoMenuAi" + Date.now().toString(16) + Math.floor(Math.random() * 1e9).toString(16);
                const head = Buffer.from(
                    "--" + boundary + "\r\nContent-Disposition: form-data; name=\"filename\"\r\n\r\n" + remoteName + "\r\n" +
                    "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + remoteName + "\"\r\nContent-Type: application/octet-stream\r\n\r\n", "utf-8");
                const foot = Buffer.from("\r\n--" + boundary + "--\r\n", "utf-8");
                const headers = { "Content-Type": "multipart/form-data; boundary=" + boundary, "Content-Length": head.length + size + foot.length };
                const req = http.request({ host, port, path: "/upload_file", method: "POST", headers, timeout: UPLOAD_TIMEOUT_MS }, (res) => {
                    res.on("data", () => {});
                    res.on("end", () => finish({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode }));
                    res.on("error", (e) => finish({ ok: false, error: String((e && e.message) || e) }));
                });
                req.on("timeout", () => { try { req.destroy(); } catch { /* bỏ qua */ } finish({ ok: false, error: "timeout" }); });
                req.on("error", (e) => finish({ ok: false, error: String((e && e.code) || (e && e.message) || e) }));
                req.write(head);
                const rs = f.createReadStream(filePath);
                rs.on("error", (e) => { try { req.destroy(); } catch { /* bỏ qua */ } finish({ ok: false, error: String((e && e.message) || e) }); });
                rs.on("end", () => { req.write(foot); req.end(); });
                rs.on("data", (c) => { if (!req.write(c)) { rs.pause(); req.once("drain", () => rs.resume()); } });
            } catch (e) {
                finish({ ok: false, error: String((e && e.message) || e) });
            }
        });
    }

    async function getInfo() {
        const r = await request("GET", "/info");
        if (!r.ok || !r.json || typeof r.json !== "object") return { ok: false, error: r.error || "no-info" };
        return { ok: true, info: r.json };
    }

    async function updateSetting(key, val) {
        const r = await request("POST", "/update_settings", { key, val });
        if (!r.ok) return { ok: false, error: r.error || ("http " + r.status) };
        return { ok: true, info: r.json };
    }

    return { getInfo, updateSetting, request, uploadFile };
}

// Rút gọn phần /info Menu cần hiển thị (mọi trường thiếu => null, không ném lỗi).
function summarizeInfo(info) {
    const i = info && typeof info === "object" ? info : {};
    const slots = Array.isArray(i.modelSlots)
        ? i.modelSlots.map((s, idx) => ({
            index: Number.isInteger(s && s.slotIndex) ? s.slotIndex : idx,
            name: s && typeof s.name === "string" && s.name.trim() ? s.name.trim() : "",
            filled: !!(s && s.voiceChangerType && s.voiceChangerType !== "None")
        })).filter((s) => s.filled)
        : [];
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const chunk = num(i.serverReadChunkSize);
    return {
        audioRunning: i.serverAudioStated === 1 || i.serverAudioStated === true,
        passThrough: i.passThrough === true || i.passThrough === 1,
        serverAudioMode: i.enableServerAudio === 1 || i.enableServerAudio === true,
        slot: num(i.modelSlotIndex),
        tune: num(i.tran),
        formant: num(i.formantShift),
        index: num(i.indexRatio) === null ? null : Math.round(num(i.indexRatio) * 100),
        outGain: num(i.serverOutputAudioGain) === null ? null : Math.round(num(i.serverOutputAudioGain) * 100),
        chunk,
        chunkMs: chunk === null ? null : Math.round((chunk * 128 / 48000) * 1000),
        slots
    };
}

/* ----------------------------------------------------------
   Bộ điều khiển cấp cao (Menu gọi các hàm này qua main.js).
   deps: { client, spawn, fs, platform, execFile, now, sleep, log }
   ---------------------------------------------------------- */
function createController(deps) {
    const d = deps || {};
    const client = d.client || createClient();
    const fs = d.fs || require("fs");
    const spawn = d.spawn || require("child_process").spawn;
    const execFile = d.execFile || require("child_process").execFile;
    const platform = d.platform || process.platform;
    const sleep = d.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const log = typeof d.log === "function" ? d.log : () => {};
    const startWaitMs = Number.isFinite(d.startWaitMs) ? d.startWaitMs : START_WAIT_MS;
    const startPollMs = Number.isFinite(d.startPollMs) ? d.startPollMs : START_POLL_MS;
    const loadWaitMs = Number.isFinite(d.loadWaitMs) ? d.loadWaitMs : LOAD_WAIT_MS;
    const loadPollMs = Number.isFinite(d.loadPollMs) ? d.loadPollMs : LOAD_POLL_MS;

    let child = null; // tiến trình do CHÍNH Menu mở (null = Menu chưa mở gì)
    let connecting = false;

    async function status() {
        const r = await client.getInfo();
        if (!r.ok) return { ok: true, up: false, connecting, launchedByMenu: !!child };
        return { ok: true, up: true, connecting: false, launchedByMenu: !!child, ...summarizeInfo(r.info) };
    }

    function launch(exePath) {
        const v = isValidExePath(exePath, fs);
        if (!v.ok) return { ok: false, error: v.reason };
        try {
            const p = spawn(v.path, [], {
                cwd: nodePath.dirname(v.path),
                windowsHide: true,
                detached: false,
                stdio: "ignore"
            });
            if (!p || typeof p.on !== "function") return { ok: false, error: "Không mở được bộ đổi giọng." };
            let failed = null;
            p.on("error", (e) => { failed = e; child = null; log("AI-VOICE mở lỗi: " + ((e && e.message) || e)); });
            p.on("exit", () => { if (child === p) child = null; });
            child = p;
            return { ok: true, pid: p.pid, failedRef: () => failed };
        } catch (e) {
            return { ok: false, error: String((e && e.message) || e) };
        }
    }

    // Kết nối: nếu máy chủ chưa chạy thì mở (cần exePath), chờ sẵn sàng, rồi bật luồng âm thanh.
    async function connect(cfg) {
        if (connecting) return { ok: false, error: "Đang kết nối, vui lòng chờ." };
        connecting = true;
        try {
            let st = await status();
            if (!st.up) {
                const l = launch(cfg && cfg.exePath);
                if (!l.ok) return { ok: false, error: l.error };
                const t0 = Date.now();
                for (;;) {
                    await sleep(startPollMs);
                    if (l.failedRef()) return { ok: false, error: "Không mở được bộ đổi giọng." };
                    st = await status();
                    if (st.up) break;
                    if (Date.now() - t0 > startWaitMs) return { ok: false, error: "Bộ đổi giọng mở quá lâu, chưa sẵn sàng." };
                }
            }
            return await applyAll(cfg || {}, true);
        } finally {
            connecting = false;
        }
    }

    // Áp dụng thông số theo thứ tự an toàn: tốc độ -> chế độ giọng (ô giọng TRƯỚC, cao độ SAU) -> bật luồng âm thanh.
    async function applyAll(cfg, startAudio) {
        const errs = [];
        const put = async (k, v) => { const r = await client.updateSetting(k, v); if (!r.ok) errs.push(k); return r; };
        const speed = SPEED_PRESETS[cfg.speed] || SPEED_PRESETS.balanced;
        await put("serverReadChunkSize", speed.chunk);
        await put("serverOutputAudioGain", clampGain(cfg.outGain === undefined ? 100 : cfg.outGain) / 100);
        const m = await applyMode(cfg.mode || "real", cfg);
        if (!m.ok) errs.push("mode:" + (m.error || ""));
        if (startAudio) {
            // Menu điều khiển được khi bộ đổi giọng tự xử lý âm thanh (chế độ "server"); thiết bị vào/ra chọn 1 lần ở trang cài đặt của nó.
            await put("enableServerAudio", 1);
            const s = await put("serverAudioStated", 1);
            if (!s.ok) {
                return { ok: false, needDevices: true, error: "Chưa bật được luồng âm thanh. Bấm \"Cài đặt thiết bị\" để chọn mic và đầu ra (chế độ server) cho bộ đổi giọng, rồi kết nối lại." };
            }
        }
        if (errs.length) return { ok: false, error: "Một số lệnh chưa áp dụng được: " + errs.join(", ") };
        return { ok: true };
    }

    // Chế độ giọng: male / female (AI, dùng mẫu giọng đang chọn) hoặc real (giọng thật, AI tạm nghỉ — âm thanh VẪN chảy qua).
    async function applyMode(mode, cfg) {
        if (MODES.indexOf(mode) < 0) return { ok: false, error: "Chế độ không hợp lệ." };
        if (mode === "real") {
            const r = await client.updateSetting("passThrough", 1);
            return r.ok ? { ok: true } : { ok: false, error: r.error };
        }
        const v = getActiveVoice(cfg || {}, mode);
        if (!v || v.slot === null) return { ok: false, error: "Mẫu giọng \"" + (v ? v.name : "") + "\" chưa gán ô giọng. Mở Cài đặt → AI để gán." };
        // Thứ tự BẮT BUỘC: đổi ô giọng làm máy chủ tự đặt lại cao độ, nên cao độ/chất giọng/độ giống đặt SAU.
        const seq = [["modelSlotIndex", v.slot], ["tran", v.tune], ["formantShift", v.formant], ["indexRatio", v.index / 100], ["passThrough", 0]];
        for (const [k, val] of seq) {
            const r = await client.updateSetting(k, val);
            if (!r.ok) return { ok: false, error: r.error };
        }
        return { ok: true };
    }

    // Đổi 1 thông số đang chạy (không nạp lại giọng): tune | formant | index | outGain.
    const PARAM_MAP = {
        tune: (v) => ["tran", clampTune(v)],
        formant: (v) => ["formantShift", clampFormant(v)],
        index: (v) => ["indexRatio", clampIndex(v) / 100],
        outGain: (v) => ["serverOutputAudioGain", clampGain(v) / 100]
    };
    async function setParam(name, value) {
        if (!Object.prototype.hasOwnProperty.call(PARAM_MAP, name)) return { ok: false, error: "Thông số không hợp lệ." };
        const [key, val] = PARAM_MAP[name](value);
        const r = await client.updateSetting(key, val);
        return r.ok ? { ok: true } : { ok: false, error: r.error };
    }

    // Nạp giọng vào ô trống của engine: tải file lên -> /load_model -> chờ ô xuất hiện trong /info. Trả { ok, slot, name }.
    async function loadModel(paths) {
        const cl = classifyModelFiles(paths, fs);
        if (!cl.ok) return cl;
        const gi = await client.getInfo();
        if (!gi.ok) return { ok: false, error: "Bộ đổi giọng chưa chạy. Bấm KẾT NỐI trước rồi nạp giọng." };
        const slot = pickFreeSlot(gi.info);
        if (slot === null) return { ok: false, error: "Bộ đổi giọng không còn ô trống." };
        const modelName = safeRemoteName(cl.modelPath);
        const indexName = cl.indexPath ? safeRemoteName(cl.indexPath) : null;
        let r = await client.uploadFile(cl.modelPath, modelName, fs);
        if (!r.ok) return { ok: false, error: "Không gửi được file giọng sang bộ đổi giọng (" + (r.error || r.status) + ")." };
        if (indexName) {
            r = await client.uploadFile(cl.indexPath, indexName, fs);
            if (!r.ok) return { ok: false, error: "Không gửi được file .index sang bộ đổi giọng (" + (r.error || r.status) + ")." };
        }
        const files = [{ name: modelName, kind: "rvcModel", dir: "" }];
        if (indexName) files.push({ name: indexName, kind: "rvcIndex", dir: "" });
        const params = { voiceChangerType: "RVC", slot, isSampleMode: false, sampleId: "", files, params: {} };
        r = await client.request("POST", "/load_model", { slot, isHalf: "false", params: JSON.stringify(params) });
        if (!r.ok) return { ok: false, error: "Bộ đổi giọng từ chối nạp giọng (" + (r.error || r.status) + ")." };
        // engine trả 200 cả khi nạp lỗi, nên phải kiểm tra lại bằng /info
        const t0 = Date.now();
        for (;;) {
            const g = await client.getInfo();
            if (g.ok && Array.isArray(g.info.modelSlots)) {
                const s = g.info.modelSlots.find((x, i) => (Number.isInteger(x && x.slotIndex) ? x.slotIndex : i) === slot);
                if (s && !isEmptySlot(s)) return { ok: true, slot, name: (typeof s.name === "string" && s.name.trim()) || modelName.replace(/\.[^.]+$/, ""), hasIndex: !!indexName };
            }
            if (Date.now() - t0 > loadWaitMs) return { ok: false, error: "Đã gửi file nhưng bộ đổi giọng chưa nạp xong (có thể file giọng không hợp lệ). Mở \"Cài đặt thiết bị / nạp giọng\" để xem lỗi." };
            await sleep(loadPollMs);
        }
    }

    async function setSpeed(name) {
        const sp = SPEED_PRESETS[name];
        if (!sp) return { ok: false, error: "Tốc độ không hợp lệ." };
        const r = await client.updateSetting("serverReadChunkSize", sp.chunk);
        return r.ok ? { ok: true } : { ok: false, error: r.error };
    }

    // Ngắt: dừng luồng âm thanh; nếu máy chủ do Menu mở thì tắt luôn (chỉ đúng tiến trình đó).
    async function disconnect() {
        const r = await client.updateSetting("serverAudioStated", 0);
        const killed = killChild();
        return { ok: true, stoppedAudio: !!r.ok, closedProcess: killed };
    }

    function killChild() {
        const p = child;
        if (!p) return false;
        child = null;
        try {
            if (platform === "win32" && p.pid) {
                // /T: tắt cả cây tiến trình con (bản đóng gói PyInstaller sinh tiến trình con). Chỉ đúng PID do Menu mở.
                execFile("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true }, () => {});
            } else if (typeof p.kill === "function") {
                p.kill();
            }
            return true;
        } catch (e) {
            log("AI-VOICE tắt tiến trình lỗi: " + ((e && e.message) || e));
            return false;
        }
    }

    // Gọi khi thoát Menu: chỉ dọn tiến trình do Menu mở, không dừng luồng của máy chủ do người dùng tự mở.
    function shutdown() { return killChild(); }

    return { status, connect, disconnect, applyMode, setParam, setSpeed, loadModel, shutdown, isLaunchedByMenu: () => !!child };
}

module.exports = {
    createClient,
    createController,
    summarizeInfo,
    isValidExePath,
    sanitizeConfig,
    mergeConfig,
    getActiveVoice,
    voiceParamPatch,
    resetVoicesPatch,
    shouldAutoConnect,
    classifyModelFiles,
    safeRemoteName,
    pickFreeSlot,
    DEFAULT_CONFIG,
    clampTune,
    clampFormant,
    clampIndex,
    clampGain,
    MAX_VOICES,
    NAME_MAX,
    GENDERS,
    sanitizeSlot,
    SPEED_PRESETS,
    MODES,
    TUNE_MIN,
    TUNE_MAX,
    HOST,
    PORT
};

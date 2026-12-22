"use strict";

/* ==========================================================
   AI-VOICE-01 — Điều khiển bộ đổi giọng AI (w-okada / bản fork Deiteris, bản DirectML) từ Menu.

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

   Nguyên tắc an toàn:
   - MỌI hàm không bao giờ ném lỗi: lỗi mạng/đóng máy chủ => { ok:false, error }.
   - Chỉ tắt (kill) đúng tiến trình do CHÍNH Menu đã mở; máy chủ do người dùng tự mở thì không đụng tới.
   - Module thuần Node (http/spawn/fs được truyền vào) để test được bằng máy chủ giả.
   ========================================================== */

const nodeHttp = require("http");
const nodePath = require("path");

const HOST = "127.0.0.1";
const PORT = 18888;
const REQUEST_TIMEOUT_MS = 1500;
const START_WAIT_MS = 90000; // lần đầu máy chủ có thể nạp model khá lâu
const START_POLL_MS = 1000;

const TUNE_MIN = -12;
const TUNE_MAX = 12;

// Tốc độ AI -> serverReadChunkSize (x128 mẫu @48 kHz): 48 -> 128 ms, 96 -> 256 ms, 192 -> 512 ms.
const SPEED_PRESETS = {
    fast: { chunk: 48, ms: 128 },
    balanced: { chunk: 96, ms: 256 },
    quality: { chunk: 192, ms: 512 }
};

const MODES = ["male", "female", "real"];

function clampTune(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 0;
    return Math.max(TUNE_MIN, Math.min(TUNE_MAX, n));
}

function sanitizeSlot(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 999 ? n : null;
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

// Cấu hình Bảng AI lưu trong app-settings.json > aiVoice. Mọi giá trị đọc từ file/IPC đều được làm sạch ở đây (không tin dữ liệu ngoài).
const DEFAULT_CONFIG = { exePath: "", slotMale: null, slotFemale: null, tuneMale: 0, tuneFemale: 12, speed: "balanced", mode: "real" };

function sanitizeConfig(raw) {
    const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const exe = typeof r.exePath === "string" ? r.exePath.trim().slice(0, 500) : "";
    return {
        exePath: exe,
        slotMale: sanitizeSlot(r.slotMale),
        slotFemale: sanitizeSlot(r.slotFemale),
        tuneMale: r.tuneMale === undefined ? DEFAULT_CONFIG.tuneMale : clampTune(r.tuneMale),
        tuneFemale: r.tuneFemale === undefined ? DEFAULT_CONFIG.tuneFemale : clampTune(r.tuneFemale),
        speed: Object.prototype.hasOwnProperty.call(SPEED_PRESETS, r.speed) ? r.speed : DEFAULT_CONFIG.speed,
        mode: MODES.indexOf(r.mode) >= 0 ? r.mode : DEFAULT_CONFIG.mode
    };
}

// Gộp thay đổi (patch) vào cấu hình hiện có: chỉ nhận đúng các khoá đã biết, rồi làm sạch lại toàn bộ.
function mergeConfig(current, patch) {
    const cur = sanitizeConfig(current);
    const p = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
    const next = Object.assign({}, cur);
    Object.keys(DEFAULT_CONFIG).forEach((k) => { if (Object.prototype.hasOwnProperty.call(p, k)) next[k] = p[k]; });
    return sanitizeConfig(next);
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

    return { getInfo, updateSetting, request };
}

// Rút gọn phần /info Menu cần hiển thị (mọi trường thiếu => null, không ném lỗi).
function summarizeInfo(info) {
    const i = info && typeof info === "object" ? info : {};
    const slots = Array.isArray(i.modelSlots)
        ? i.modelSlots.map((s, idx) => ({
            index: Number.isInteger(s && s.slotIndex) ? s.slotIndex : idx,
            name: s && typeof s.name === "string" && s.name.trim() ? s.name.trim() : "",
            filled: !!(s && s.voiceChangerType)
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

    // Chế độ giọng: male / female (AI) hoặc real (giọng thật, AI tạm nghỉ — âm thanh VẪN chảy qua).
    async function applyMode(mode, cfg) {
        if (MODES.indexOf(mode) < 0) return { ok: false, error: "Chế độ không hợp lệ." };
        const c = cfg || {};
        if (mode === "real") {
            const r = await client.updateSetting("passThrough", 1);
            return r.ok ? { ok: true } : { ok: false, error: r.error };
        }
        const slot = sanitizeSlot(mode === "male" ? c.slotMale : c.slotFemale);
        if (slot === null) return { ok: false, error: "Chưa chọn ô giọng cho chế độ này." };
        const tune = clampTune(mode === "male" ? c.tuneMale : c.tuneFemale);
        // Thứ tự BẮT BUỘC: đổi ô giọng làm máy chủ tự đặt lại cao độ, nên phải đặt cao độ SAU.
        let r = await client.updateSetting("modelSlotIndex", slot);
        if (!r.ok) return { ok: false, error: r.error };
        r = await client.updateSetting("tran", tune);
        if (!r.ok) return { ok: false, error: r.error };
        r = await client.updateSetting("passThrough", 0);
        return r.ok ? { ok: true } : { ok: false, error: r.error };
    }

    async function setTune(n) {
        const r = await client.updateSetting("tran", clampTune(n));
        return r.ok ? { ok: true } : { ok: false, error: r.error };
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

    return { status, connect, disconnect, applyMode, setTune, setSpeed, shutdown, isLaunchedByMenu: () => !!child };
}

module.exports = {
    createClient,
    createController,
    summarizeInfo,
    isValidExePath,
    sanitizeConfig,
    mergeConfig,
    DEFAULT_CONFIG,
    clampTune,
    sanitizeSlot,
    SPEED_PRESETS,
    MODES,
    TUNE_MIN,
    TUNE_MAX,
    HOST,
    PORT
};

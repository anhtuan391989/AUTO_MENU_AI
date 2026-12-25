"use strict";

/* ==========================================================
   AI-VOICE-04 — Tự tải + cài bộ đổi giọng AI (bản chính thức, DirectML) cho Menu.

   Nguồn DUY NHẤT: bản phát hành b2332 của github.com/deiteris/voice-changer (file voice-changer-windows-amd64-dml.zip).
   An toàn:
   - Địa chỉ tải CỐ ĐỊNH trong code (không nhận từ cửa sổ giao diện); chỉ https, chỉ github.com / *.githubusercontent.com (kể cả khi bị chuyển hướng).
   - Kiểm tra DUNG LƯỢNG và mã SHA-256 của file tải về trước khi giải nén; sai là xoá file tải dở và báo lỗi.
   - Chỉ ghi vào thư mục "VoiceChanger" bên trong thư mục người dùng chọn; chỉ xoá đúng file .zip / .part do chính Menu tạo.
   - Mọi hàm không ném lỗi: trả { ok:false, error }.
   Module thuần Node (https / fs / execFile được truyền vào) để test bằng máy chủ giả.
   ========================================================== */

const nodeHttps = require("https");
const nodeFs = require("fs");
const nodePath = require("path");
const nodeCrypto = require("crypto");
const nodeChild = require("child_process");

const ENGINE = Object.freeze({
    tag: "b2332",
    asset: "voice-changer-windows-amd64-dml.zip",
    url: "https://github.com/deiteris/voice-changer/releases/download/b2332/voice-changer-windows-amd64-dml.zip",
    size: 288921773,
    sha256: "8eb902b4cfaeaa68e1d5d2dc3ff3b1dbf82f5abb8bb6d05c3e1c4619f03a5ed5",
    extractedBytes: 806658313,
    exeParts: ["MMVCServerSIO", "MMVCServerSIO.exe"],
    folder: "VoiceChanger"
});

const SPACE_MARGIN = 256 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const IDLE_TIMEOUT_MS = 30000;
const EXTRACT_TIMEOUT_MS = 20 * 60 * 1000;
const PROGRESS_EVERY_MS = 300;

function defaultAllowUrl(u) {
    try {
        const x = new URL(u);
        if (x.protocol !== "https:") return false;
        return x.hostname === "github.com" || /\.githubusercontent\.com$/.test(x.hostname);
    } catch { return false; }
}

function formatMB(n) { return (n / 1048576).toFixed(0) + " MB"; }

function installDir(baseDir) { return nodePath.join(baseDir, ENGINE.folder); }
function expectedExe(baseDir) { return nodePath.join(installDir(baseDir), ...ENGINE.exeParts); }

// Tìm MMVCServerSIO.exe trong thư mục đã cài (đúng chỗ dự kiến trước, rồi dò tối đa 3 cấp).
function findExe(dir, fs) {
    const f = fs || nodeFs;
    const direct = nodePath.join(dir, ...ENGINE.exeParts);
    try { if (f.statSync(direct).isFile()) return direct; } catch { /* dò tiếp */ }
    function walk(d, depth) {
        if (depth > 3) return null;
        let names = [];
        try { names = f.readdirSync(d); } catch { return null; }
        for (const n of names) {
            const p = nodePath.join(d, n);
            if (n.toLowerCase() === "mmvcserversio.exe") { try { if (f.statSync(p).isFile()) return p; } catch { /* bỏ qua */ } }
        }
        for (const n of names) {
            const p = nodePath.join(d, n);
            let st = null;
            try { st = f.statSync(p); } catch { continue; }
            if (st.isDirectory()) { const r = walk(p, depth + 1); if (r) return r; }
        }
        return null;
    }
    return walk(dir, 0);
}

function freeBytes(dir, fs) {
    const f = fs || nodeFs;
    try {
        if (typeof f.statfsSync !== "function") return null;
        const s = f.statfsSync(dir);
        return Number(s.bavail) * Number(s.bsize);
    } catch { return null; }
}

function hashFile(filePath, fs) {
    const f = fs || nodeFs;
    return new Promise((resolve) => {
        try {
            const h = nodeCrypto.createHash("sha256");
            const s = f.createReadStream(filePath);
            s.on("data", (c) => h.update(c));
            s.on("end", () => resolve(h.digest("hex")));
            s.on("error", () => resolve(null));
        } catch { resolve(null); }
    });
}

// Tải 1 file https (theo chuyển hướng), ghi ra dest + ".part", tính SHA-256 khi tải, kiểm tra rồi đổi tên.
function downloadFile(opts) {
    const o = opts || {};
    const fs = o.fs || nodeFs;
    const transport = o.transport || nodeHttps;
    const allowUrl = o.allowUrl || defaultAllowUrl;
    const part = o.dest + ".part";
    return new Promise((resolve) => {
        let finished = false;
        let req = null;
        let out = null;
        const done = (v) => {
            if (finished) return;
            finished = true;
            try { if (out) out.destroy(); } catch { /* bỏ qua */ }
            if (!v.ok) { try { fs.unlinkSync(part); } catch { /* chưa có */ } }
            resolve(v);
        };
        function get(url, left) {
            if (!allowUrl(url)) return done({ ok: false, error: "Địa chỉ tải không được phép." });
            if (left < 0) return done({ ok: false, error: "Chuyển hướng quá nhiều lần." });
            try {
                req = transport.get(url, { headers: { "User-Agent": "AUTO_MENU_AI" } }, (res) => {
                    const sc = res.statusCode || 0;
                    if (sc >= 300 && sc < 400 && res.headers.location) {
                        res.resume();
                        let next = "";
                        try { next = new URL(res.headers.location, url).href; } catch { return done({ ok: false, error: "Địa chỉ chuyển hướng không hợp lệ." }); }
                        return get(next, left - 1);
                    }
                    if (sc !== 200) { res.resume(); return done({ ok: false, error: "Máy chủ trả lỗi " + sc + "." }); }
                    const total = Number(res.headers["content-length"]) || o.expectedSize || 0;
                    const hash = nodeCrypto.createHash("sha256");
                    let received = 0;
                    let lastTick = 0;
                    try { out = fs.createWriteStream(part); } catch (e) { return done({ ok: false, error: "Không ghi được file tải: " + ((e && e.message) || e) }); }
                    out.on("error", (e) => { try { res.destroy(); } catch { /* bỏ qua */ } done({ ok: false, error: "Không ghi được file tải: " + ((e && e.message) || e) }); });
                    res.on("data", (chunk) => {
                        if (finished) return;
                        if (typeof o.isCancelled === "function" && o.isCancelled()) { try { res.destroy(); } catch { /* bỏ qua */ } return done({ ok: false, cancelled: true, error: "Đã huỷ." }); }
                        received += chunk.length;
                        hash.update(chunk);
                        if (!out.write(chunk)) { res.pause(); out.once("drain", () => res.resume()); }
                        const now = Date.now();
                        if (typeof o.onProgress === "function" && now - lastTick >= PROGRESS_EVERY_MS) { lastTick = now; o.onProgress({ received, total }); }
                    });
                    res.on("error", (e) => done({ ok: false, error: "Mất kết nối khi tải: " + ((e && e.message) || e) }));
                    res.on("aborted", () => done({ ok: false, error: "Mất kết nối khi tải." }));
                    res.on("end", () => {
                        if (finished) return;
                        out.end(() => {
                            if (finished) return;
                            if (typeof o.onProgress === "function") o.onProgress({ received, total: total || received });
                            if (o.expectedSize && received !== o.expectedSize) return done({ ok: false, error: "File tải về sai dung lượng (" + received + " thay vì " + o.expectedSize + ")." });
                            const hex = hash.digest("hex");
                            if (o.expectedSha256 && hex !== String(o.expectedSha256).toLowerCase()) return done({ ok: false, error: "File tải về sai mã kiểm tra (SHA-256), không dùng." });
                            try { fs.renameSync(part, o.dest); } catch (e) { return done({ ok: false, error: "Không lưu được file tải: " + ((e && e.message) || e) }); }
                            finished = true;
                            resolve({ ok: true, sha256: hex, bytes: received });
                        });
                    });
                });
                req.setTimeout(IDLE_TIMEOUT_MS, () => { try { req.destroy(); } catch { /* bỏ qua */ } done({ ok: false, error: "Hết thời gian chờ khi tải (mạng quá chậm hoặc bị ngắt)." }); });
                req.on("error", (e) => done({ ok: false, error: "Không tải được: " + ((e && e.code) || (e && e.message) || e) }));
            } catch (e) { done({ ok: false, error: "Không tải được: " + ((e && e.message) || e) }); }
        }
        if (typeof o.isCancelled === "function" && o.isCancelled()) return done({ ok: false, cancelled: true, error: "Đã huỷ." });
        get(o.url, MAX_REDIRECTS);
    });
}

// Lệnh giải nén theo hệ điều hành. Windows: tar.exe (có sẵn từ Windows 10 bản 1803), dự phòng PowerShell Expand-Archive (đường dẫn truyền qua biến môi trường, không ghép chuỗi lệnh).
function extractCommands(platform, zipPath, destDir) {
    if (platform === "win32") {
        return [
            { file: "tar", args: ["-xf", zipPath, "-C", destDir], env: null },
            { file: "powershell", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "Expand-Archive -LiteralPath $env:MPN_ZIP -DestinationPath $env:MPN_DEST -Force"], env: { MPN_ZIP: zipPath, MPN_DEST: destDir } }
        ];
    }
    return [{ file: "unzip", args: ["-q", "-o", zipPath, "-d", destDir], env: null }];
}

function createInstaller(deps) {
    const d = deps || {};
    const fs = d.fs || nodeFs;
    const execFile = d.execFile || nodeChild.execFile;
    const platform = d.platform || process.platform;
    const log = typeof d.log === "function" ? d.log : () => {};
    const spec = Object.assign({}, ENGINE, d.spec || {});

    let running = false;
    let cancelled = false;
    let child = null;

    function runExtract(zipPath, destDir) {
        const cmds = extractCommands(platform, zipPath, destDir);
        let i = 0;
        let lastErr = "";
        return new Promise((resolve) => {
            const next = () => {
                if (cancelled) return resolve({ ok: false, cancelled: true, error: "Đã huỷ." });
                if (i >= cmds.length) return resolve({ ok: false, error: "Không giải nén được" + (lastErr ? ": " + lastErr : ".") });
                const c = cmds[i++];
                try {
                    child = execFile(c.file, c.args, { windowsHide: true, timeout: EXTRACT_TIMEOUT_MS, maxBuffer: 1024 * 1024, env: c.env ? Object.assign({}, process.env, c.env) : process.env }, (err) => {
                        child = null;
                        if (cancelled) return resolve({ ok: false, cancelled: true, error: "Đã huỷ." });
                        if (err) { lastErr = String((err && (err.code || err.message)) || err); log("AI-VOICE giải nén bằng " + c.file + " lỗi: " + lastErr); return next(); }
                        resolve({ ok: true });
                    });
                } catch (e) { lastErr = String((e && e.message) || e); next(); }
            };
            next();
        });
    }

    // baseDir: thư mục người dùng chọn. Cài vào baseDir/VoiceChanger. onProgress({ phase, received, total, text })
    async function install(baseDir, onProgress) {
        if (running) return { ok: false, error: "Đang cài, vui lòng chờ." };
        running = true; cancelled = false;
        const say = (p) => { try { if (typeof onProgress === "function") onProgress(p); } catch { /* bỏ qua */ } };
        let zipPath = "";
        try {
            if (typeof baseDir !== "string" || !baseDir.trim()) return { ok: false, error: "Chưa chọn thư mục cài." };
            try { if (!fs.statSync(baseDir).isDirectory()) return { ok: false, error: "Đường dẫn cài không phải thư mục." }; }
            catch { return { ok: false, error: "Không tìm thấy thư mục cài." }; }
            const dir = installDir(baseDir);

            say({ phase: "check", text: "Đang kiểm tra..." });
            const have = findExe(dir, fs);
            if (have) { say({ phase: "done", text: "Đã có sẵn bộ đổi giọng." }); return { ok: true, exePath: have, alreadyInstalled: true }; }

            const need = spec.size + spec.extractedBytes + SPACE_MARGIN;
            const free = freeBytes(baseDir, fs);
            if (free !== null && free < need) return { ok: false, error: "Ổ đĩa không đủ chỗ trống: cần khoảng " + formatMB(need) + ", còn " + formatMB(free) + ". Hãy chọn ổ khác." };

            try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return { ok: false, error: "Không tạo được thư mục cài: " + ((e && e.message) || e) }; }
            zipPath = nodePath.join(dir, spec.asset);

            // dùng lại file zip đã tải đủ từ lần trước (nếu đúng mã kiểm tra)
            let haveZip = false;
            try { haveZip = fs.statSync(zipPath).size === spec.size; } catch { haveZip = false; }
            if (haveZip) { say({ phase: "verify", text: "Đang kiểm tra file đã tải trước đó..." }); haveZip = (await hashFile(zipPath, fs)) === spec.sha256; if (!haveZip) { try { fs.unlinkSync(zipPath); } catch { /* bỏ qua */ } } }

            if (!haveZip) {
                say({ phase: "download", received: 0, total: spec.size, text: "Đang tải bộ đổi giọng..." });
                const r = await downloadFile({
                    url: spec.url, dest: zipPath, expectedSize: spec.size, expectedSha256: spec.sha256, fs,
                    transport: d.transport, allowUrl: d.allowUrl,
                    isCancelled: () => cancelled,
                    onProgress: (p) => say({ phase: "download", received: p.received, total: p.total || spec.size, text: "Đang tải bộ đổi giọng..." })
                });
                if (!r.ok) return r;
            }

            say({ phase: "extract", text: "Đang giải nén (1–3 phút, đừng tắt Menu)..." });
            const ex = await runExtract(zipPath, dir);
            if (!ex.ok) return ex;

            const exe = findExe(dir, fs);
            if (!exe) return { ok: false, error: "Giải nén xong nhưng không thấy MMVCServerSIO.exe." };
            try { fs.unlinkSync(zipPath); } catch { /* file zip còn lại cũng không sao */ }
            say({ phase: "done", text: "Đã cài xong." });
            return { ok: true, exePath: exe, alreadyInstalled: false };
        } catch (e) {
            return { ok: false, error: String((e && e.message) || e) };
        } finally {
            running = false; child = null;
        }
    }

    function cancel() {
        if (!running) return false;
        cancelled = true;
        try { if (child && typeof child.kill === "function") child.kill(); } catch { /* bỏ qua */ }
        return true;
    }

    return { install, cancel, isRunning: () => running };
}

module.exports = { ENGINE, createInstaller, downloadFile, extractCommands, findExe, hashFile, defaultAllowUrl, installDir, expectedExe, freeBytes };

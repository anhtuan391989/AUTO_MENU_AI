"use strict";

// AI-VOICE-04 — kiểm tra core/integration/VoiceEngineInstaller.js bằng máy chủ giả (http thật trên 127.0.0.1) và execFile giả.
// Không tải gì từ Internet. Chạy: node tests/unit/VoiceEngineInstaller.verify.js

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const root = path.join(__dirname, "..", "..");
const VI = require(path.join(root, "core", "integration", "VoiceEngineInstaller.js"));

let pass = 0, fail = 0;
function check(c, n) { if (c) pass++; else { fail++; console.log("FAIL:", n); } }

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "aivoice-inst-")); }
function sha(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

function serve(handler) {
    return new Promise((resolve) => {
        const s = http.createServer(handler);
        s.listen(0, "127.0.0.1", () => resolve({ s, base: "http://127.0.0.1:" + s.address().port }));
    });
}
const close = (x) => new Promise((r) => { try { x.s.closeAllConnections && x.s.closeAllConnections(); x.s.close(() => r()); } catch { r(); } });

(async () => {
    // ===== 1. hằng số: đã ghim đúng bản đã kiểm =============================
    check(VI.ENGINE.url === "https://github.com/deiteris/voice-changer/releases/download/b2332/voice-changer-windows-amd64-dml.zip", "địa chỉ tải cố định đúng bản b2332 DML");
    check(VI.ENGINE.size === 288921773 && /^[0-9a-f]{64}$/.test(VI.ENGINE.sha256), "có dung lượng + SHA-256 ghim sẵn");
    check(Object.isFrozen(VI.ENGINE), "ENGINE không sửa được lúc chạy");

    // ===== 2. danh sách địa chỉ được phép ===================================
    check(VI.defaultAllowUrl(VI.ENGINE.url) === true, "github.com https được phép");
    check(VI.defaultAllowUrl("https://release-assets.githubusercontent.com/x?y=1") === true, "githubusercontent.com được phép (chuyển hướng của GitHub)");
    check(VI.defaultAllowUrl("http://github.com/x") === false, "http bị chặn");
    check(VI.defaultAllowUrl("https://evil.com/github.com") === false && VI.defaultAllowUrl("https://github.com.evil.com/x") === false && VI.defaultAllowUrl("https://notgithubusercontent.com/x") === false, "tên miền giả bị chặn");
    check(VI.defaultAllowUrl("file:///c:/x") === false && VI.defaultAllowUrl("rác") === false, "file:// và chuỗi rác bị chặn");

    // ===== 3. lệnh giải nén =================================================
    const w = VI.extractCommands("win32", "C:\\a b\\x.zip", "D:\\VoiceChanger");
    check(w[0].file === "tar" && w[0].args.join("|") === "-xf|C:\\a b\\x.zip|-C|D:\\VoiceChanger", "Windows: tar -xf zip -C đích (đường dẫn là 1 tham số, không ghép chuỗi lệnh)");
    check(w[1].file === "powershell" && w[1].env.MPN_ZIP === "C:\\a b\\x.zip" && !/a b/.test(w[1].args.join(" ")), "Windows dự phòng: PowerShell lấy đường dẫn từ biến môi trường");

    // ===== 4. tải file =====================================================
    const payload = crypto.randomBytes(300000);
    const good = sha(payload);
    let hits = 0;
    const S = await serve((req, res) => {
        hits++;
        if (req.url === "/redir") { res.statusCode = 302; res.setHeader("Location", "/file"); res.end(); return; }
        if (req.url === "/loop") { res.statusCode = 302; res.setHeader("Location", "/loop"); res.end(); return; }
        if (req.url === "/404") { res.statusCode = 404; res.end("x"); return; }
        if (req.url === "/slow") { res.writeHead(200, { "Content-Length": payload.length }); res.write(payload.subarray(0, 1000)); return; /* treo */ }
        if (req.url === "/short") { res.writeHead(200, { "Content-Length": 1000 }); res.end(payload.subarray(0, 1000)); return; }
        res.writeHead(200, { "Content-Length": payload.length });
        res.end(payload);
    });
    const allowLocal = (u) => u.startsWith(S.base);
    const d1 = tmp();
    const progress = [];
    let r = await VI.downloadFile({ url: S.base + "/redir", dest: path.join(d1, "a.zip"), expectedSize: payload.length, expectedSha256: good, transport: http, allowUrl: allowLocal, onProgress: (p) => progress.push(p) });
    check(r.ok === true && fs.readFileSync(path.join(d1, "a.zip")).equals(payload), "tải qua chuyển hướng, nội dung đúng từng byte");
    check(r.sha256 === good && !fs.existsSync(path.join(d1, "a.zip.part")), "trả SHA-256, không còn file .part");
    check(progress.length >= 1 && progress[progress.length - 1].received === payload.length, "báo tiến độ tới 100%");

    r = await VI.downloadFile({ url: S.base + "/file", dest: path.join(d1, "b.zip"), expectedSize: payload.length, expectedSha256: "0".repeat(64), transport: http, allowUrl: allowLocal });
    check(r.ok === false && /SHA-256/.test(r.error) && !fs.existsSync(path.join(d1, "b.zip")) && !fs.existsSync(path.join(d1, "b.zip.part")), "sai SHA-256 => từ chối, xoá file tải dở");
    r = await VI.downloadFile({ url: S.base + "/short", dest: path.join(d1, "c.zip"), expectedSize: payload.length, transport: http, allowUrl: allowLocal });
    check(r.ok === false && /dung lượng/.test(r.error) && !fs.existsSync(path.join(d1, "c.zip")), "sai dung lượng => từ chối");
    r = await VI.downloadFile({ url: S.base + "/404", dest: path.join(d1, "d.zip"), transport: http, allowUrl: allowLocal });
    check(r.ok === false && /404/.test(r.error), "máy chủ trả 404 => báo lỗi");
    r = await VI.downloadFile({ url: S.base + "/loop", dest: path.join(d1, "e.zip"), transport: http, allowUrl: allowLocal });
    check(r.ok === false && /Chuyển hướng/.test(r.error), "chuyển hướng vô hạn bị cắt");
    const hitsBefore = hits;
    r = await VI.downloadFile({ url: S.base + "/file", dest: path.join(d1, "f.zip"), transport: http });
    check(r.ok === false && /không được phép/.test(r.error) && hits === hitsBefore, "địa chỉ ngoài danh sách => không gửi yêu cầu nào");
    let cancelFlag = false;
    r = await VI.downloadFile({ url: S.base + "/file", dest: path.join(d1, "g.zip"), transport: http, allowUrl: allowLocal, isCancelled: () => true });
    check(r.ok === false && r.cancelled === true && !fs.existsSync(path.join(d1, "g.zip")), "huỷ trước khi tải");
    r = await VI.downloadFile({ url: "http://127.0.0.1:1/x", dest: path.join(d1, "h.zip"), transport: http, allowUrl: () => true });
    check(r.ok === false && typeof r.error === "string", "máy chủ không có => ok:false, không ném lỗi");

    // ===== 5. findExe / hashFile ============================================
    const d2 = tmp();
    check(VI.findExe(d2) === null, "findExe: thư mục trống => null");
    fs.mkdirSync(path.join(d2, "MMVCServerSIO"), { recursive: true });
    fs.writeFileSync(path.join(d2, "MMVCServerSIO", "MMVCServerSIO.exe"), "x");
    check(VI.findExe(d2) === path.join(d2, "MMVCServerSIO", "MMVCServerSIO.exe"), "findExe: đúng chỗ dự kiến");
    const d3 = tmp();
    fs.mkdirSync(path.join(d3, "a", "b"), { recursive: true });
    fs.writeFileSync(path.join(d3, "a", "b", "MMVCServerSIO.exe"), "x");
    check(VI.findExe(d3) === path.join(d3, "a", "b", "MMVCServerSIO.exe"), "findExe: dò thư mục lồng nhau");
    check((await VI.hashFile(path.join(d1, "a.zip"))) === good && (await VI.hashFile(path.join(d1, "khongco"))) === null, "hashFile đúng; file không có => null");

    // ===== 6. cài đặt trọn quy trình (execFile giả tạo file exe) ============
    const spec = { url: S.base + "/file", size: payload.length, sha256: good, extractedBytes: 1000, asset: "engine.zip" };
    const execCalls = [];
    const fakeExec = (file, args, o, cb) => {
        execCalls.push([file].concat(args));
        const dest = args[args.indexOf("-d") + 1];
        fs.mkdirSync(path.join(dest, "MMVCServerSIO"), { recursive: true });
        fs.writeFileSync(path.join(dest, "MMVCServerSIO", "MMVCServerSIO.exe"), "exe");
        setImmediate(() => cb(null));
        return { kill() {} };
    };
    const base = tmp();
    const inst = VI.createInstaller({ fs, spec, transport: http, allowUrl: allowLocal, execFile: fakeExec, platform: "linux", log: () => {} });
    const phases = [];
    let ir = await inst.install(base, (p) => phases.push(p.phase));
    check(ir.ok === true && ir.alreadyInstalled === false && ir.exePath === path.join(base, "VoiceChanger", "MMVCServerSIO", "MMVCServerSIO.exe"), "install: tải -> giải nén -> trả đúng đường dẫn exe");
    check(phases.indexOf("download") >= 0 && phases.indexOf("extract") > phases.indexOf("download") && phases[phases.length - 1] === "done", "install: đủ các bước tải -> giải nén -> xong");
    check(!fs.existsSync(path.join(base, "VoiceChanger", "engine.zip")), "install: xoá file zip sau khi giải nén");
    check(execCalls.length === 1 && execCalls[0][0] === "unzip", "install: gọi lệnh giải nén đúng 1 lần");
    const hitsAfterFirst = hits;
    ir = await inst.install(base);
    check(ir.ok === true && ir.alreadyInstalled === true && hits === hitsAfterFirst && execCalls.length === 1, "install lần 2: đã có sẵn => không tải, không giải nén lại");
    check(inst.isRunning() === false, "install xong => không còn ở trạng thái đang chạy");

    // zip tải dở lần trước (đúng mã) => dùng lại, không tải lại
    const base2 = tmp();
    fs.mkdirSync(path.join(base2, "VoiceChanger"));
    fs.writeFileSync(path.join(base2, "VoiceChanger", "engine.zip"), payload);
    const h0 = hits;
    const inst2 = VI.createInstaller({ fs, spec, transport: http, allowUrl: allowLocal, execFile: fakeExec, platform: "linux", log: () => {} });
    ir = await inst2.install(base2);
    check(ir.ok === true && hits === h0, "dùng lại file zip đã tải đúng mã (không tải lại)");

    // zip có sẵn nhưng sai mã => bị xoá và tải lại
    const base3 = tmp();
    fs.mkdirSync(path.join(base3, "VoiceChanger"));
    fs.writeFileSync(path.join(base3, "VoiceChanger", "engine.zip"), crypto.randomBytes(payload.length));
    const h1 = hits;
    ir = await VI.createInstaller({ fs, spec, transport: http, allowUrl: allowLocal, execFile: fakeExec, platform: "linux", log: () => {} }).install(base3);
    check(ir.ok === true && hits === h1 + 1, "zip cũ sai mã => bỏ và tải lại");

    // lỗi: thư mục không có / không đủ chỗ / giải nén hỏng / không thấy exe
    ir = await VI.createInstaller({ fs, spec, log: () => {} }).install(path.join(base, "khongco"));
    check(ir.ok === false && /Không tìm thấy thư mục/.test(ir.error), "thư mục cài không tồn tại => báo lỗi");
    ir = await VI.createInstaller({ fs, spec, log: () => {} }).install("");
    check(ir.ok === false && /Chưa chọn/.test(ir.error), "chưa chọn thư mục => báo lỗi");
    const fakeFs = Object.assign({}, fs, { statfsSync: () => ({ bavail: 10, bsize: 1024 }) });
    ir = await VI.createInstaller({ fs: fakeFs, spec, log: () => {} }).install(tmp());
    check(ir.ok === false && /không đủ chỗ trống/.test(ir.error), "ổ đĩa đầy => báo lỗi trước khi tải");
    const failExec = (f, a, o, cb) => { setImmediate(() => cb(new Error("hỏng"))); return { kill() {} }; };
    ir = await VI.createInstaller({ fs, spec, transport: http, allowUrl: allowLocal, execFile: failExec, platform: "linux", log: () => {} }).install(tmp());
    check(ir.ok === false && /Không giải nén được/.test(ir.error), "giải nén lỗi => báo lỗi");
    const noExeExec = (f, a, o, cb) => { setImmediate(() => cb(null)); return { kill() {} }; };
    ir = await VI.createInstaller({ fs, spec, transport: http, allowUrl: allowLocal, execFile: noExeExec, platform: "linux", log: () => {} }).install(tmp());
    check(ir.ok === false && /không thấy MMVCServerSIO\.exe/.test(ir.error), "giải nén xong mà không có exe => báo lỗi");
    // Windows: tar lỗi => thử PowerShell
    const seq = [];
    const winExec = (f, a, o, cb) => {
        seq.push(f);
        if (f === "tar") { setImmediate(() => cb(new Error("ENOENT"))); return { kill() {} }; }
        const dest = o.env.MPN_DEST;
        fs.mkdirSync(path.join(dest, "MMVCServerSIO"), { recursive: true });
        fs.writeFileSync(path.join(dest, "MMVCServerSIO", "MMVCServerSIO.exe"), "x");
        setImmediate(() => cb(null)); return { kill() {} };
    };
    ir = await VI.createInstaller({ fs, spec, transport: http, allowUrl: allowLocal, execFile: winExec, platform: "win32", log: () => {} }).install(tmp());
    check(ir.ok === true && seq.join(",") === "tar,powershell", "Windows: tar lỗi => tự dùng PowerShell");

    // huỷ giữa chừng (server treo) + chạy 2 lần cùng lúc
    const spec2 = Object.assign({}, spec, { url: S.base + "/slow" });
    const instC = VI.createInstaller({ fs, spec: spec2, transport: http, allowUrl: allowLocal, execFile: fakeExec, platform: "linux", log: () => {} });
    const bc = tmp();
    const pc = instC.install(bc);
    await new Promise((r2) => setTimeout(r2, 300));
    const second = await instC.install(bc);
    check(second.ok === false && /Đang cài/.test(second.error), "đang cài mà bấm cài lần nữa => từ chối");
    check(instC.cancel() === true, "cancel() báo huỷ được khi đang cài");
    // server treo không gửi thêm dữ liệu nên huỷ có hiệu lực khi có dữ liệu/ngắt; ép ngắt kết nối để kết thúc
    S.s.closeAllConnections();
    const cr = await pc;
    check(cr.ok === false && !fs.existsSync(path.join(bc, "VoiceChanger", "engine.zip.part")), "huỷ/ngắt => ok:false và không còn file .part");
    check(instC.cancel() === false, "không cài thì cancel() trả false");

    await close(S);
    [d1, d2, d3, base, base2, base3].forEach((d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* bỏ qua */ } });
    console.log("VoiceEngineInstaller: " + pass + " pass, " + fail + " fail");
    process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("LỖI TEST:", e); process.exit(2); });

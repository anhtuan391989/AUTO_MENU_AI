"use strict";

// AI-VOICE-04 — kiểm tra app/AiVoiceWindow.js bằng cửa sổ GIẢ (không cần Electron) + cấu hình + kiểm tra nối dây tĩnh
// (preload.js, main.js, renderer.js, ai-voice.html, aiVoicePanel.js). Chạy: node tests/unit/AiVoiceWindow.verify.js

const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");

const root = path.join(__dirname, "..", "..");
const W = require(path.join(root, "app", "AiVoiceWindow.js"));
const VC = require(path.join(root, "core", "integration", "VoiceChangerClient.js"));

let pass = 0;
let fail = 0;
function check(cond, name) { if (cond) { pass++; } else { fail++; console.log("FAIL:", name); } }
const read = (p) => fs.readFileSync(path.join(root, p), "utf-8");

class FakeWin extends EventEmitter {
    constructor(opts) {
        super();
        this.opts = opts || {};
        this.destroyed = false;
        this.visible = this.opts.show !== false;
        this.loaded = null;
        this.webContents = { id: Math.random() };
        this.pos = [this.opts.x, this.opts.y];
        FakeWin.instances.push(this);
    }
    isDestroyed() { return this.destroyed; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() { this.focused = true; }
    isVisible() { return this.visible; }
    loadFile(p) { this.loaded = p; }
    getBounds() { return { x: 100, y: 50, width: 1200, height: 300 }; }
    getPosition() { return this.pos; }
    close() { this.emit("close"); this.destroyed = true; this.emit("closed"); }
}
FakeWin.instances = [];

const screenFake = {
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }]
};

// ===== 1. vị trí ========================================================
const p1 = W.computeInitialPosition({ x: 100, y: 50, width: 1200, height: 300 }, { x: 0, y: 0, width: 1920, height: 1080 });
check(p1.x === 120 && p1.y === 360, "mở ngay dưới Menu khi còn chỗ");
const p2 = W.computeInitialPosition({ x: 100, y: 900, width: 1200, height: 300 }, { x: 0, y: 0, width: 1920, height: 1080 });
check(p2.x === 1920 - W.WIDTH - 20 && p2.y === 20, "hết chỗ phía dưới => góc phải-trên");
check(W.sanitizeSavedPosition({ x: 50, y: 50 }, [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }]) !== null, "vị trí đã lưu trong màn hình => dùng");
check(W.sanitizeSavedPosition({ x: 5000, y: 50 }, [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }]) === null, "vị trí ngoài mọi màn hình => bỏ");
check(W.sanitizeSavedPosition(null, []) === null && W.sanitizeSavedPosition({ x: "a", y: 1 }, []) === null, "vị trí rác => null");

// ===== 2. vòng đời cửa sổ ===============================================
const main = new FakeWin({});
main.webContents = { id: "main" };
const saved = [];
const states = [];
const mgr = W.createAiVoiceWindowManager({
    BrowserWindow: FakeWin, screen: screenFake, getMainWin: () => main, preloadPath: "/p/preload.js", htmlPath: "/p/ai-voice.html",
    onStateChange: (o) => states.push(o), loadPosition: () => ({ x: 300, y: 200 }), savePosition: (p) => saved.push(p)
});
check(mgr.isOpen() === false, "ban đầu đóng");
let r = mgr.toggle();
check(r.ok && r.open && mgr.isOpen(), "toggle lần 1 => mở");
const win = FakeWin.instances[FakeWin.instances.length - 1];
check(win.opts.frame === false && win.opts.skipTaskbar === true && win.opts.maximizable === false, "không viền, không hiện taskbar, không phóng to");
check(win.opts.webPreferences.contextIsolation === true && win.opts.webPreferences.nodeIntegration === false, "an toàn: contextIsolation bật, nodeIntegration tắt");
check(win.opts.webPreferences.preload === "/p/preload.js" && win.loaded === "/p/ai-voice.html", "nạp đúng preload và HTML");
check(win.opts.x === 300 && win.opts.y === 200, "dùng vị trí đã lưu");
win.emit("ready-to-show");
check(win.visible === true, "hiện khi sẵn sàng");
check(mgr.isFromAi(win.webContents) === true && mgr.isFromAi(main.webContents) === false && mgr.isFromAi(null) === false, "chỉ nhận lệnh từ chính Bảng AI");
check(mgr.isFromMain(main.webContents) === true && mgr.isFromMain(win.webContents) === false, "chỉ nhận mở/đóng từ Menu chính");

main.emit("minimize");
check(win.visible === false, "Menu thu xuống taskbar => Bảng AI ẩn");
main.emit("restore");
check(win.visible === true, "Menu mở lại => Bảng AI hiện lại");

r = mgr.open();
check(r.ok && FakeWin.instances.filter((w) => w !== main).length === 1, "open khi đang mở không tạo cửa sổ thứ 2");

win.pos = [410, 260];
win.emit("close");
check(saved.length >= 1 && saved[saved.length - 1].x === 410 && saved[saved.length - 1].y === 260, "đóng cửa sổ => lưu vị trí cuối");

r = mgr.toggle();
check(r.ok && r.open === false && mgr.isOpen() === false, "toggle lần 2 => đóng");
check(states[0] === true && states[states.length - 1] === false, "báo trạng thái mở rồi đóng");

mgr.open();
const win2 = FakeWin.instances[FakeWin.instances.length - 1];
main.emit("closed");
check(mgr.isOpen() === false && win2.destroyed === true, "Menu đóng => Bảng AI đóng theo");

// vị trí đã lưu hỏng không làm hỏng việc mở
const mgrBad = W.createAiVoiceWindowManager({ BrowserWindow: FakeWin, screen: screenFake, getMainWin: () => new FakeWin({}), preloadPath: "x", htmlPath: "y", loadPosition: () => { throw new Error("hỏng"); }, savePosition: () => { throw new Error("hỏng"); } });
check(mgrBad.open().ok === true, "đọc vị trí lỗi => vẫn mở được ở vị trí mặc định");

// ===== 3. cấu hình ======================================================
const d = VC.sanitizeConfig(undefined);
check(d.mode === "real" && d.speed === "balanced" && d.outGain === 100 && d.exePath === "" && d.voices.male.length === 1 && d.voices.female.length === 1 && d.voices.female[0].tune === 12 && d.voices.male[0].slot === null, "cấu hình mặc định an toàn (chế độ Giọng thật, mỗi giới 1 mẫu)");
const bad = VC.sanitizeConfig({ exePath: 5, speed: "turbo", mode: "hacker", outGain: 999, voices: { male: [{ slot: "x", tune: 999, formant: 9, index: -5, name: 7 }], female: "rac" }, active: { male: 5, female: "x" } });
check(bad.exePath === "" && bad.speed === "balanced" && bad.mode === "real" && bad.outGain === 200, "dữ liệu rác bị làm sạch (chung)");
check(bad.voices.male[0].slot === null && bad.voices.male[0].tune === 12 && bad.voices.male[0].formant === 2 && bad.voices.male[0].index === 0 && bad.voices.male[0].name === "Giọng 1" && bad.voices.female.length === 1 && bad.active.male === 0 && bad.active.female === 0, "dữ liệu rác bị làm sạch (mẫu giọng)");
const m1 = VC.mergeConfig({ voices: { male: [{ slot: 0, tune: 3 }] } }, { outGain: 150, evil: "x", position: { x: 1, y: 1 } });
check(m1.outGain === 150 && m1.voices.male[0].slot === 0 && m1.evil === undefined && m1.position === undefined, "mergeConfig chỉ nhận khoá đã biết");
check(VC.mergeConfig(null, null).mode === "real", "mergeConfig(null,null) không ném lỗi");

// ===== 4. nối dây tĩnh ==================================================
const main_js = read("app/main.js");
const preload = read("app/preload.js");
const renderer = read("ui/js/renderer.js");
const html = read("ui/ai-voice.html");
const panel = read("ui/js/aiVoicePanel.js");

const channels = ["ai-voice-toggle", "ai-voice-close", "ai-voice-get-config", "ai-voice-save-config", "ai-voice-status", "ai-voice-connect", "ai-voice-disconnect", "ai-voice-set-mode", "ai-voice-set-param", "ai-voice-select-voice", "ai-voice-set-speed", "ai-voice-pick-exe", "ai-voice-reset-voices", "ai-voice-install-engine", "ai-voice-install-cancel", "ai-voice-load-model", "ai-voice-open-web"];
channels.forEach((c) => {
    check(main_js.indexOf('"' + c + '"') >= 0, "main.js có kênh " + c);
    check(preload.indexOf('"' + c + '"') >= 0, "preload.js có kênh " + c);
});
// mọi handler của Bảng AI (trừ toggle) phải kiểm tra người gửi
const handlerBlocks = main_js.split('ipcMain.handle("ai-voice-').slice(1);
check(handlerBlocks.length === 15 && handlerBlocks.every((b) => /aiVoiceGuard\(event\)/.test(b.slice(0, 220))), "15 kênh invoke đều kiểm tra đúng cửa sổ gửi");
check(/ipcMain\.on\("ai-voice-toggle"[\s\S]{0,200}isFromMain/.test(main_js), "toggle chỉ nhận từ Menu chính");
check(/ipcMain\.on\("ai-voice-close"[\s\S]{0,200}aiVoiceGuard/.test(main_js), "close chỉ nhận từ Bảng AI");
check(/openExternal\("http:\/\/" \+ AiVoice\.HOST \+ ":" \+ AiVoice\.PORT \+ "\/"\)/.test(main_js), "mở web chỉ tới địa chỉ cố định 127.0.0.1:18888");
check(/app\.on\("before-quit", \(\) => \{ try \{ aiVoiceController\.shutdown\(\)/.test(main_js), "thoát Menu => dọn tiến trình do Menu mở");
check(/writeSettingsFile\(\{ \.\.\.s, aiVoice: \{ \.\.\.cur, \.\.\.next \} \}\)/.test(main_js), "lưu cấu hình giữ nguyên các key khác và position");

check(/expandBtn\.addEventListener\("contextmenu"[\s\S]{0,200}preventDefault\(\)[\s\S]{0,200}toggleAiVoiceWindow/.test(renderer), "renderer: chuột phải EXPAND mở Bảng AI");
check(/expandBtn\.addEventListener\("click", \(\) => \{\s*if \(panel\.classList\.contains\("expanded"\)\)/.test(renderer), "renderer: bấm trái EXPAND giữ nguyên");

check(/<script src="js\/aiVoicePanel\.js"><\/script>/.test(html), "HTML nạp aiVoicePanel.js");
["avLed", "avStatusText", "avConnectBtn", "avModeMale", "avModeFemale", "avModeReal", "avTune", "avTuneVal", "avFormant", "avFormantVal", "avIndex", "avIndexVal", "avGain", "avGainVal", "avVoices", "avVoicesHint", "avSpeedFast", "avSpeedBalanced", "avSpeedQuality", "avOpenWeb", "avMsg", "avCloseBtn"].forEach((id) => {
    check(html.indexOf('id="' + id + '"') >= 0, "HTML có #" + id);
    check(panel.indexOf('"' + id + '"') >= 0, "aiVoicePanel.js dùng #" + id);
});
const ids = (html.match(/id="[^"]+"/g) || []);
check(new Set(ids).size === ids.length, "HTML không trùng id");
check(!/innerHTML/.test(panel), "panel không dùng innerHTML (chống chèn HTML)");
check(!/<script>[\s\S]*<\/script>/.test(html.replace(/<script src="[^"]+"><\/script>/g, "")), "HTML không có script inline (khớp chính sách an toàn)");
check(/"files": \[[\s\S]*"ui\/\*\*\/\*"/.test(read("package.json")) || read("package.json").indexOf('"ui/**/*"') >= 0, "file mới nằm trong phạm vi đóng gói (ui/**, app/**, core/**)");


// ===== 5. thẻ "Cài đặt giọng AI" trong Setup → AI (AI-VOICE-04) ==========
const setupHtml = read("ui/setup.html");
const setupJs = read("ui/js/setupAiVoice.js");
const asvIds = ["asvCard", "asvExePath", "asvPickExe", "asvOpenWeb", "asvRefresh", "asvAutoConnect", "asvServerPill", "asvModelPill", "asvTunePill", "asvChunkPill", "asvAddMale", "asvAddFemale", "asvListMale", "asvListFemale", "asvSlotTable", "asvReset", "asvMsg", "asvInstall", "asvInstallCancel", "asvInstallProg"];
asvIds.forEach((id) => {
    check(setupHtml.indexOf('id="' + id + '"') >= 0, "setup.html có #" + id);
    check(setupJs.indexOf('"' + id + '"') >= 0, "setupAiVoice.js dùng #" + id);
});
const sIds = (setupHtml.match(/id="[^"]+"/g) || []);
check(new Set(sIds).size === sIds.length, "setup.html không trùng id sau khi thêm thẻ");
const panelAi = setupHtml.slice(setupHtml.indexOf('id="panel-ai"'), setupHtml.indexOf('id="panel-audio"'));
check(panelAi.indexOf('id="asvCard"') > 0, "thẻ nằm trong tab AI (panel-ai)");
check(/<script src="js\/setupAiVoice\.js"><\/script>/.test(setupHtml), "setup.html nạp setupAiVoice.js");
check(!/innerHTML/.test(setupJs), "setupAiVoice.js không dùng innerHTML");
check(/function aiVoiceGuard\(event\) \{[\s\S]{0,400}setupWin\.webContents/.test(main_js), "main.js: kênh ai-voice-* nhận từ Bảng AI và Cài đặt (đúng setupWin.webContents)");
check(/BrowserWindow\.fromWebContents\(event\.sender\)/.test(main_js), "chọn file engine mở hộp thoại đúng cửa sổ gửi lệnh");
check(/AiVoice\.shouldAutoConnect\(cfg, fs\)/.test(main_js) && /licenseManager\.isLicensed\(\)/.test(main_js.slice(main_js.indexOf("shouldAutoConnect") - 400, main_js.indexOf("shouldAutoConnect"))), "tự kết nối: chỉ khi đã có license và đã bật + chọn exe");
check(!/aiVoicePickExe|avPickExe|avSetup/.test(panel + html), "Bảng AI đã gọn: phần cài đặt chuyển sang Setup");
check(preload.indexOf("aiVoiceResetVoices") >= 0, "preload có aiVoiceResetVoices");
// cấu hình mới
check(VC.sanitizeConfig({}).autoConnect === false && VC.sanitizeConfig({ autoConnect: "true" }).autoConnect === false && VC.sanitizeConfig({ autoConnect: true }).autoConnect === true, "autoConnect chỉ nhận true thật, mặc định tắt");
check(VC.mergeConfig({}, { autoConnect: true }).autoConnect === true, "mergeConfig nhận autoConnect");
const rv = VC.mergeConfig({ voices: { male: [{ slot: 1 }, {}], female: [{ slot: 2 }] }, active: { male: 1 }, mode: "female", exePath: "x.exe", autoConnect: true, outGain: 120 }, VC.resetVoicesPatch());
check(rv.voices.male.length === 1 && rv.voices.male[0].slot === null && rv.voices.female.length === 1 && rv.active.male === 0 && rv.exePath === "x.exe" && rv.autoConnect === true && rv.outGain === 120, "resetVoicesPatch chỉ reset mẫu giọng, giữ exePath/tự kết nối/âm lượng");

// ===== 6. tự tải/cài engine + nạp giọng (AI-VOICE-04) ====================
check(/require\("\.\.\/core\/integration\/VoiceEngineInstaller"\)/.test(main_js), "main.js nạp VoiceEngineInstaller");
check(/ai-voice-install-engine"[\s\S]{0,1200}showOpenDialog\(win, \{ title: "Chọn thư mục[\s\S]{0,200}openDirectory/.test(main_js), "cài engine: người dùng tự chọn thư mục cài");
check(!/ai-voice-install-engine", async \(event, [a-z]/i.test(main_js), "cài engine: KHÔNG nhận địa chỉ/đường dẫn từ cửa sổ giao diện");
check(/ai-voice-load-model", async \(event, gender, index\)/.test(main_js) && /GENDERS\.indexOf\(gender\) < 0/.test(main_js), "nạp giọng: kiểm tra giới + chỉ số mẫu");
check(/event\.sender\.send\("ai-voice-install-progress"/.test(main_js) && preload.indexOf('"ai-voice-install-progress"') >= 0, "tiến độ cài gửi đúng cửa sổ yêu cầu");
["aiVoiceInstallEngine", "aiVoiceInstallCancel", "aiVoiceLoadModel", "onAiVoiceInstallProgress"].forEach((n) => check(preload.indexOf(n) >= 0 && setupJs.indexOf(n) >= 0, "preload + setupAiVoice.js có " + n));
check(setupHtml.indexOf("276 MB") >= 0 && setupHtml.indexOf("SHA-256") >= 0, "Setup ghi rõ dung lượng và kiểm tra SHA-256 trước khi tải");
check(setupJs.indexOf("asv-load") >= 0 && /📥 Nạp/.test(setupJs), "mỗi mẫu giọng có nút Nạp");

console.log("AiVoiceWindow: " + pass + " pass, " + fail + " fail");
process.exit(fail ? 1 : 0);

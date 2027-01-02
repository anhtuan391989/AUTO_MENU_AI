const { MenuKeyClient } = require('./menu-api-client.js');
const keyServer = new MenuKeyClient("https://menu-key-server.matuotluuly.workers.dev");
const { app, BrowserWindow, ipcMain, dialog, session, shell, screen, desktopCapturer, Tray, Menu, nativeImage } = require("electron");
// A104 — Menu tự chạy Administrator (cùng mức quyền với FSP8) để ẨN/HIỆN DAW hoạt động; nếu người dùng từ chối UAC thì chạy quyền thường như cũ.
const __elevation = require("./Elevation").ensureElevated({ log: console.log });
if (__elevation.action === "relaunched") app.exit(0); // bản Administrator đã được mở -> bản quyền thường thoát ngay, không tạo cửa sổ nào
const path = require("path");
const fs = require("fs");
const { execFile, spawn } = require("child_process"); // A120: spawn dùng ở openYoutubeRobust/spawnOpen (module-level); trước đây chỉ khai báo trong callback whenReady => "spawn is not defined"
const https = require("https");
const os = require("os");
const RuntimePaths = require("../core/shared/RuntimePaths"); // EXE-PROTECT-01

// EXE-PROTECT-01 — CHỈ bản cài .exe: bỏ menu mặc định của Electron và chặn DevTools (F12 / Ctrl+Shift+I/J/C), để người dùng không mở được
// công cụ xem/sửa code khi app đang chạy. Chạy từ mã nguồn (npm start) KHÔNG bị ảnh hưởng. Không đổi giao diện/HTML.
if (app.isPackaged) {
    app.on("web-contents-created", (event, wc) => {
        try {
            wc.on("devtools-opened", () => { try { wc.closeDevTools(); } catch (err) { /* bỏ qua */ } });
            wc.on("before-input-event", (ev, input) => {
                const k = String(input && input.key || "").toLowerCase();
                if (input && input.type === "keyDown" && (k === "f12" || (input.control && input.shift && (k === "i" || k === "j" || k === "c")))) ev.preventDefault();
            });
        } catch (err) { console.error("EXE-PROTECT-01 chặn DevTools lỗi (bỏ qua):", err); }
    });
    app.whenReady().then(() => { try { Menu.setApplicationMenu(null); } catch (err) { console.error("EXE-PROTECT-01 bỏ menu lỗi (bỏ qua):", err); } });
}

let mainWin = null;
let setupWin = null;
// MENU-UI-01B — true khi người dùng đã chủ động gạt Always on Top trong phiên này (không lưu qua phiên).
let aotUserChanged = false;

// ================================
// LƯU TRỮ DÙNG CHUNG (thay cho localStorage vốn bị cô lập theo từng cửa sổ)
// ================================
const SETTINGS_FILE = path.join(app.getPath("userData"), "app-settings.json");

function readSettingsFile() {
    // TASK A78: file tồn tại nhưng KHÔNG dùng được (JSON hỏng, hoặc hợp lệ nhưng không phải object —
    // vd `[]`, `"x"`, `null`) -> trả null (app dùng mặc định) và giữ 1 bản sao `.corrupt-*` để lần lưu
    // kế tiếp không làm mất hẳn dữ liệu cũ. Việc sao lưu là best-effort, KHÔNG BAO GIỜ làm app lỗi/không khởi động.
    let raw;
    try {
        if (!fs.existsSync(SETTINGS_FILE)) {
            return null;
        }
        raw = fs.readFileSync(SETTINGS_FILE, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("app-settings.json không phải object");
        }
        return parsed;
    } catch (err) {
        console.error("readSettingsFile lỗi:", err);
        if (typeof raw === "string") {
            try {
                // Không tạo bản sao trùng nội dung cho mỗi lần đọc (nhiều cửa sổ/module đọc lặp lại trước lần lưu kế tiếp).
                const sep = Math.max(SETTINGS_FILE.lastIndexOf("/"), SETTINGS_FILE.lastIndexOf("\\"));
                const dir = SETTINGS_FILE.slice(0, sep + 1);
                const base = SETTINGS_FILE.slice(sep + 1) + ".corrupt-";
                const dup = fs.readdirSync(dir || ".").some((n) => {
                    if (n.indexOf(base) !== 0) return false;
                    try { return fs.readFileSync(dir + n, "utf-8") === raw; } catch { return false; }
                });
                if (!dup) fs.writeFileSync(SETTINGS_FILE + ".corrupt-" + Date.now() + "-" + Math.floor(Math.random() * 1e6), raw, "utf-8");
            } catch (e2) {
                console.error("Không sao lưu được file settings hỏng (bỏ qua):", e2);
            }
        }
        return null;
    }
}

function writeSettingsFile(data) {
    // TASK A55 — Atomic/Safe Write: ghi ra file tạm cùng thư mục rồi rename đè lên file
    // chính. rename trên cùng ổ đĩa là thao tác gần như nguyên tử ở cấp hệ điều hành — nếu
    // tiến trình bị crash/mất điện giữa chừng, file admin SETTINGS_FILE cũ vẫn nguyên vẹn
    // (không bao giờ bị half-written/rỗng). Áp dụng cho MỌI lần ghi settings (không riêng
    // Startup & Paths của A55) vì đây là hàm ghi DUY NHẤT của toàn bộ app-settings.json —
    // chữ ký hàm và giá trị trả về (true/false) giữ nguyên 100%, không phá caller nào có sẵn.
    // Lưu ý: hàm này được test bằng cách trích riêng source rồi chạy trong vm sandbox chỉ có
    // {console, fs, SETTINGS_FILE} (xem tests/unit/SettingsFileIO.verify.js) — KHÔNG có
    // `process`/`require` trong sandbox đó, nên chỉ dùng fs + JS built-in thuần (Date/Math).
    const tmpFile = SETTINGS_FILE + ".tmp-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
    try {
        fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf-8");
        fs.renameSync(tmpFile, SETTINGS_FILE);
        return true;
    } catch (err) {
        console.error("writeSettingsFile lỗi:", err);
        try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* dọn rác best-effort */ }
        return false;
    }
}

// MENU-POS-MEMORY-01 — Ghi nhớ VỊ TRÍ cửa sổ Menu (x, y) ở lần dùng cuối: app-settings.json > menuWindowPosition = { x, y }.
// Chỉ lưu/đọc toạ độ, KHÔNG đụng kích thước (chế độ dọc/ngang vẫn do menuVerticalMode lo). Dùng đúng readSettingsFile/writeSettingsFile có sẵn
// (đọc-rồi-ghi lại toàn bộ file, chỉ đổi đúng 1 key). Mọi lỗi chỉ bị bỏ qua => Menu vẫn mở bình thường ở giữa màn hình như cũ.
function loadSavedMenuPosition(width, height) {
    try {
        const s = readSettingsFile();
        const p = s && s.menuWindowPosition;
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
        const x = Math.round(p.x), y = Math.round(p.y);
        // Chỉ dùng nếu phần thanh tiêu đề (góc trên-trái) vẫn nằm trong 1 màn hình đang cắm — tránh cửa sổ rơi ra ngoài khi đổi/tháo màn hình.
        const visible = screen.getAllDisplays().some((d) => {
            const a = d.workArea;
            return x + 100 > a.x && x < a.x + a.width - 100 && y >= a.y - 10 && y < a.y + a.height - 50;
        });
        return visible ? { x, y } : null;
    } catch (err) {
        console.error("MENU-POS-MEMORY-01 đọc vị trí lỗi (bỏ qua):", err);
        return null;
    }
}

let menuPosSuspendUntil = 0; // VERTICAL-EXPAND-FIT-01: đang tự đẩy cửa sổ lên khi giãn => tạm không lưu vị trí
function saveMenuPositionNow() {
    try {
        if (!mainWin || mainWin.isDestroyed()) return;
        if (Date.now() < menuPosSuspendUntil) return;
        if (mainWin.isMinimized() || mainWin.isMaximized() || mainWin.isFullScreen()) return; // lúc đó toạ độ không phải vị trí thật
        const [x, y] = mainWin.getPosition();
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const s = readSettingsFile() || {};
        const cur = s.menuWindowPosition;
        if (cur && cur.x === x && cur.y === y) return; // không đổi => khỏi ghi file
        writeSettingsFile({ ...s, menuWindowPosition: { x, y } });
    } catch (err) {
        console.error("MENU-POS-MEMORY-01 lưu vị trí lỗi (bỏ qua):", err);
    }
}

function createMainWindow() {
    const savedPos = loadSavedMenuPosition(1200, 800);
    mainWin = new BrowserWindow({
        width: 1200,
        height: 800,
        frame: false, // MENU-FRAMELESS-01: bỏ thanh tiêu đề + thanh File/Edit/View/Window của Windows (nguồn của dấu ✕ thứ 2); thanh của app (header) làm thanh tiêu đề
        maximizable: false, // MENU-NOMAX-01: Menu không được phóng to (cả dạng dọc lẫn ngang)
        fullscreenable: false, // MENU-NOMAX-01: không cho toàn màn hình (F11...)
        ...(savedPos ? { x: savedPos.x, y: savedPos.y } : {}),
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            nodeIntegration: false,
            autoplayPolicy: "no-user-gesture-required" // AUDIO-AUTOSTART-01: AudioContext chạy ngay, không chờ người dùng bấm vào Menu
        }
    });

    mainWin.loadFile(path.join(__dirname, "..", "ui", "index.html"));

    // MENU-NOMAX-01: lớp bảo hiểm thứ 2 — nếu Windows vẫn phóng to / toàn màn hình được (Win+↑, kéo lên mép trên màn hình, F11) thì đưa về cỡ cũ ngay.
    mainWin.on("maximize", () => { try { if (mainWin && !mainWin.isDestroyed()) mainWin.unmaximize(); } catch (err) { console.error("MENU-NOMAX-01 unmaximize lỗi:", err); } });
    mainWin.on("enter-full-screen", () => { try { if (mainWin && !mainWin.isDestroyed()) mainWin.setFullScreen(false); } catch (err) { console.error("MENU-NOMAX-01 setFullScreen lỗi:", err); } });

    // MENU-ASPECT-LOCK-01: cỡ cửa sổ Menu CỐ ĐỊNH — người dùng không kéo được (kể cả sang 2 bên). Chặn đúng thao tác kéo của người dùng ("will-resize");
    // cỡ do app tự đặt (kênh resize-window: MỞ RỘNG / THU GỌN / đổi dọc-ngang) không đi qua sự kiện này nên vẫn hoạt động như cũ.
    mainWin.on("will-resize", (event) => { try { event.preventDefault(); } catch (err) { console.error("MENU-ASPECT-LOCK-01 lỗi (bỏ qua):", err); } });

    // MENU-FRAMELESS-01: không còn khung Windows nên phải cho kéo cửa sổ bằng header của app.
    // Chèn CSS từ main process (KHÔNG sửa HTML/CSS của giao diện). Các nút trong .window-buttons giữ no-drag để vẫn bấm được.
    mainWin.webContents.on("did-finish-load", () => {
        try {
            if (mainWin && !mainWin.isDestroyed()) {
                mainWin.webContents.insertCSS(
                    ".header { -webkit-app-region: drag; } .window-buttons, .window-buttons * { -webkit-app-region: no-drag; }"
                ).catch(() => {});
            }
        } catch (err) {
            console.error("MENU-FRAMELESS-01 insertCSS lỗi (bỏ qua):", err);
        }
    });

    // AUDIO-AUTOSTART-01 — ui/js/renderer.js chỉ khởi động nghe âm thanh (Key/BPM/VU) ở cú click ĐẦU TIÊN vào Menu
    // (listener {once:true} trên document.body, vì autoplay policy). Bản cài .exe mở Menu mà người dùng chưa bấm gì
    // nên Menu "điếc" tới khi bấm. Ở đây tự thực hiện đúng cú click đầu đó (userGesture=true) ngay khi trang tải xong
    // => đi đúng đường cũ startAudioMonitor(), không đổi renderer/HTML. Click thật của người dùng sau đó vô hại (listener chỉ chạy 1 lần).
    mainWin.webContents.once("did-finish-load", () => {
        setTimeout(() => {
            try {
                if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.executeJavaScript("document.body && document.body.click()", true).catch(() => {});
            } catch (err) { console.error("AUDIO-AUTOSTART-01 lỗi:", err); }
        }, 500);
    });

    // MENU-POS-MEMORY-01: lưu vị trí sau khi người dùng kéo xong (chờ 400ms không còn di chuyển mới ghi, để khỏi ghi file liên tục) và 1 lần nữa khi đóng.
    let posSaveTimer = null;
    mainWin.on("move", () => {
        if (posSaveTimer) clearTimeout(posSaveTimer);
        posSaveTimer = setTimeout(saveMenuPositionNow, 400);
    });
    mainWin.on("close", () => {
        if (posSaveTimer) { clearTimeout(posSaveTimer); posSaveTimer = null; }
        saveMenuPositionNow();
    });

    // MENU-UI-01B — Always on Top MẶC ĐỊNH ON mỗi lần khởi động (không lưu qua phiên).
    // Đặt ngay sau khi tạo cửa sổ, rồi đặt lại ĐÚNG 1 LẦN khi trang tải xong (chỉ nếu người dùng
    // chưa tự gạt) để chắc chắn Windows áp dụng. Trạng thái thật do isAlwaysOnTop() báo về UI.
    try { mainWin.setAlwaysOnTop(true); } catch (err) { console.error("setAlwaysOnTop mặc định lỗi:", err); }
    mainWin.webContents.once("did-finish-load", () => {
        try {
            if (mainWin && !mainWin.isDestroyed() && !aotUserChanged) mainWin.setAlwaysOnTop(true);
        } catch (err) {
            console.error("setAlwaysOnTop (did-finish-load) lỗi:", err);
        }
    });
}

function createSetupWindow() {

    if (setupWin && !setupWin.isDestroyed()) {
        return;
    }

    setupWin = new BrowserWindow({
        width: 900,
        height: 700,
        show: false,
        parent: mainWin,
        modal: false,
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    setupWin.loadFile(path.join(__dirname, "..", "ui", "setup.html"));

    // SETUP-LOCK-01: mỗi lần Setup bị ẩn (nút đóng trong Setup / close-setup) thì khoá lại, lần mở sau phải nhập mật khẩu lại.
    // Lần đầu trang tải xong tự khoá (xem ui/js/setupNav.js), nên cửa sổ vừa tạo cũng luôn bị khoá.
    setupWin.on("hide", () => {
        try {
            if (setupWin && !setupWin.isDestroyed()) setupWin.webContents.send("setup-lock-engage");
        } catch (err) { console.error("SETUP-LOCK-01 engage lỗi (bỏ qua):", err); }
    });

    setupWin.on("closed", () => {
        setupWin = null;
    });
}

const AIBootstrap = require("../core/ai/AIBootstrap");
const AIContext = require("../core/ai/AIContext");
const EventBus = require("../core/events/EventBus");
const Events = require("../core/events/Events");
const ControlSource = require("../core/shared/ControlSource");
const ManualState = require("../core/shared/ManualState");
const TelemetryLogger = require("../core/shared/TelemetryLogger");
// TASK A49 — IPC safety boundary cần Logger để log lỗi rõ ràng
const Logger = require("../core/shared/Logger");
// TASK A52 — Admin Authentication Backend cho khu vực "AI 🔒" trong Setup (SETUP OWNER: Claude A).
// Toàn bộ logic hash/verify/change password nằm trong module này, main.js chỉ relay qua IPC.
const AdminAuth = require("../core/shared/AdminAuth");
const SetupLock = require("../core/shared/SetupLock"); // SETUP-LOCK-01
const WindowsMediaSession = require("../core/integration/WindowsMediaSession");
const MpcHcSession = require("../core/integration/MpcHcSession"); // Task C — nguồn thứ 2 (MPC-HC), file có sẵn nhưng trước đây chưa được require/dùng ở đây
const NowPlayingArbitrator = require("../core/integration/NowPlayingArbitrator"); // Task C — quyết định SMTC hay MPC-HC đang active
const YoutubeExtensionSession = require("../core/integration/YoutubeExtensionSession"); // YT-BRIDGE-01 — nguồn thứ 3: tiện ích YouTube (127.0.0.1:8765)
const NowPlayingResolver = require("../core/reference/NowPlayingResolver");
const SongMatcher = require("../core/reference/SongMatcher");
// Task C — Key Server: HỎI server trước khi dò Key, và TỰ GỬI Key lên server sau khi dò xong.
// Mặc định BẬT; tắt bằng cách đặt "keyServerAutoSync": false trong app-settings.json.
const { KeyServerSync } = require("../core/integration/KeyServerSync");
const KeyTimeline = require("../core/integration/KeyTimeline"); // MOD theo đoạn của Key Server (phút nào đổi tone gì)
const NowPlayingClock = require("../core/integration/NowPlayingClock"); // đồng hồ bài đang phát (vị trí/thời lượng thật từ MPC-HC hoặc SMTC)
const keyServerSync = new KeyServerSync({
    idLookup: true, // DB-ID-01: dò theo ID bài hát trước, theo tên sau
    strictTitle: true, // DB-MATCH-STRICT-01: Server chỉ khớp mờ tên (bản Karaoke/MV khác) -> không dùng làm Key bài này
    // DB-ID-01: ID bài hát đã lưu ở máy (songs.json, trường songId) -> Menu dò theo ID trước, theo tên sau.
    idResolver: (title, artist) => {
        const { normalizeTitle } = require("../core/integration/KeyServerSync");
        const nt = normalizeTitle(title), na = normalizeTitle(artist);
        return require("../core/reference/SongDatabase").load()
            .filter((s) => s && s.songId && normalizeTitle(s.title) === nt && (!na || !s.artist || normalizeTitle(s.artist) === na))
            .map((s) => s.songId);
    },
    // DB-MATCH-ID-02: độ dài (giây) của bài ĐANG PHÁT -> Server báo bài cùng tên nhưng khác độ dài (MV/Karaoke/Live) thì không dùng Key đó.
    durationResolver: (title) => {
        const h = nowPlayingDurationHint;
        if (!h || !(h.sec > 0)) return null;
        const { normalizeTitle } = require("../core/integration/KeyServerSync");
        return normalizeTitle(h.title) === normalizeTitle(title) ? h.sec : null;
    },
    isEnabled: () => {
        const s = readSettingsFile();
        return !(s && s.keyServerAutoSync === false);
    },
    // KEY-SEND-OFF-02: ô chuột phải AUTO DETECT "Tắt gửi sang Auto Tune" (setting keySendToTuneOff) TÍCH -> không gửi Key lên Server (vẫn HỎI/đọc Key từ Server bình thường). Cache 2 giây vì vòng dò gọi submit liên tục.
    canSubmit: (() => {
        let at = 0, val = true;
        return () => {
            const t = Date.now();
            if (t - at > 2000) { try { const s = readSettingsFile(); val = !(s && s.keySendToTuneOff === true); } catch (e) { val = true; } at = t; }
            return val;
        };
    })(),
    // EXE-PROTECT-07: gắn kèm bằng chứng license (nếu máy đang có) vào mọi request lên Key Server.
    // licenseManager được khai báo PHÍA DƯỚI nhưng hàm này chỉ chạy lúc có request thật (sau khi app đã nạp xong) nên an toàn.
    getLicenseProof: () => (typeof licenseManager !== "undefined" ? licenseManager.getProof() : null)
});
// CHORD-SHEET-KEY-01: Key của bài YouTube lấy từ HỢP ÂM CHUẨN (hopamchuan.com) khớp theo ID video.
// Chỉ ĐỌC (không ghi lên Key Server). Tắt bằng setting chordSheetKeyEnabled=false trong app-settings.json.
const { ChordSheetKey, sameKeyGroup: chordSameKeyGroup } = require("../core/integration/ChordSheetKey");
const chordSheetKey = new ChordSheetKey({
    cachePath: path.join(app.getPath("userData"), "chord-sheet-keys.json"),
    isEnabled: () => { const s = readSettingsFile(); return !(s && s.chordSheetKeyEnabled === false); },
    logger: console
});
// Có Key hợp âm cho video đang phát và nó KHÁC nhóm với Key Database/Server (Trưởng↔Thứ tương ứng coi là cùng) -> dùng Key hợp âm.
function applyChordOverride(dm, videoId) {
    try {
        const ck = videoId ? chordSheetKey.peek(videoId) : null;
        if (!ck) return dm;
        if (dm && dm.key && chordSameKeyGroup(dm.key, ck.key)) return dm;
        return { key: ck.key, bpm: dm && dm.bpm ? dm.bpm : null, source: "chordsheet" };
    } catch (e) { return dm; }
}
// DB-MATCH-ID-02: { title, sec } của bài đang phát, cập nhật ngay khi nhận sự kiện (trước khi tra Database/Server).
let nowPlayingDurationHint = null;
// Bài đang phát (đã chuẩn hoá) do CHÍNH main process theo dõi — renderer không được tự khai tên bài khi gửi lên server.
// KEY-ANALYZE-01 — bài đang phát từ MPC-HC (có đường dẫn file thật) mà cả Database lẫn Key Server đều chưa có Key:
// phân tích CẢ file bằng core/key_detector.py ở nền (không chặn app), có kết quả đáng tin thì đưa vào đúng đường
// "Song Database" sẵn có của renderer (Manual vẫn ưu tiên cao nhất) và lưu lên Key Server để lần sau ra ngay.
// Python/librosa chưa cài => im lặng bỏ qua (AI nghe trực tiếp vẫn chạy như cũ).
let __keyAnalyzer = null;
function getKeyAnalyzer() {
    if (!__keyAnalyzer) {
        const { createKeyAnalyzer } = require("./keyAnalyzer");
        __keyAnalyzer = createKeyAnalyzer({ logger: console });
    }
    return __keyAnalyzer;
}
const __analyzedByFile = new Map(); // filePath -> { key, confidence } (chỉ trong RAM, kết quả đáng tin)
function analyzeUnknownSongFile(snapshot, source, title, artist, payload) {
    try {
        if (source !== "mpc-hc" || !snapshot || !snapshot.filePath) return;
        const fp = snapshot.filePath;
        const deliver = (res) => {
            const cur = currentNowPlayingForSync;
            if (!cur || cur.title !== title || cur.artist !== artist) return; // đã đổi bài -> bỏ
            cur.serverKey = res.key;
            console.log(`[KeyAnalyze] ${title}: ${res.key} (tin cậy ${Math.round(res.confidence * 100)}%)`);
            if (mainWin && !mainWin.isDestroyed()) {
                mainWin.webContents.send("now-playing-change", { ...payload, databaseMatch: { key: res.key, bpm: null, source: "analyzer" } });
            }
        };
        if (__analyzedByFile.has(fp)) { deliver(__analyzedByFile.get(fp)); return; }
        getKeyAnalyzer().analyzeFile(fp).then((res) => {
            if (!res || !res.ok) { console.log("[KeyAnalyze] bỏ qua: " + (res && res.reason)); return; }
            if (!res.reliable) { console.log("[KeyAnalyze] độ tin cậy thấp -> không dùng, để AI nghe trực tiếp"); return; }
            __analyzedByFile.set(fp, { key: res.key, confidence: res.confidence });
            deliver(res);
            keyServerSync.submit({ title, artist, key: res.key, confidence: res.confidence, durationSec: res.durationSec || (snapshot.durationMs > 0 ? snapshot.durationMs / 1000 : null) })
                .catch(() => {});
        }).catch(() => {});
    } catch (e) { /* không ảnh hưởng luồng Now Playing */ }
}

let currentNowPlayingForSync = null;
// DB-REALTIME-01: hàm làm tươi "bài đang phát" (gửi lại now-playing-change) — gán bên trong khối Now Playing, dùng khi Server đổi Key.
let refreshNowPlayingKey = null;
// MIDI CONTROL CORE v1.0 — wiring MỚI, độc lập hoàn toàn với AIBootstrap/EventBus ở trên.
// KHÔNG viết lại CommandEngine/capabilityRegistry (core/command-engine-js/), chỉ nối chúng
// vào runtime thật. Toàn bộ lỗi bên trong CommandRuntime tự bắt, không throw ra ngoài.
const CommandRuntime = require("../core/command-engine-js/runtime");

// ================================
// LICENSE-01 — Kích hoạt bằng key (1 key = 1 mã máy, có thời hạn), kiểm tra với server License. Logic thật ở app/LicenseManager.js.
// Chưa kích hoạt / hết hạn / bị thu hồi / thiếu khoá công khai => KHÔNG khởi động bất kỳ tính năng nào (không cửa sổ Menu/Setup, không MIDI,
// không Now Playing, không tự mở DAW...) — chỉ hiện màn hình kích hoạt ui/license.html. Kích hoạt xong => app tự khởi động lại bản đầy đủ.
// ================================
const { createLicenseManager } = require("./LicenseManager");
const licenseManager = createLicenseManager({
    userDataDir: app.getPath("userData"),
    appDir: __dirname,
    getServerUrl: () => { const s = readSettingsFile(); return s && typeof s.licenseServerUrl === "string" ? s.licenseServerUrl : ""; } // mặc định: DEFAULT_SERVER_URL trong LicenseManager.js
});
const licenseReady = licenseManager.init().catch((err) => { console.error("LicenseManager.init lỗi (coi như chưa kích hoạt):", err); });
let licenseGateOpen = false;
let licenseRelaunchScheduled = false;

function openLicenseGate() {
    licenseGateOpen = true;
    const w = new BrowserWindow({
        width: 540, height: 640, resizable: false, autoHideMenuBar: true, title: "MENU — Cần kích hoạt",
        webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false }
    });
    w.loadFile(path.join(__dirname, "..", "ui", "license.html"));
    // Đóng màn hình kích hoạt = thoát hẳn. app.exit (không qua before-quit) vì phiên này chưa khởi động gì cần dọn (MIDI, đóng DAW/YouTube...).
    // (Khi vừa kích hoạt xong thì licenseRelaunchScheduled = true: để licenseManager.relaunch tự thoát, không exit đôi.)
    w.on("closed", () => { if (!licenseRelaunchScheduled) app.exit(0); });
}
function relaunchAfterLicense() {
    if (licenseRelaunchScheduled) return;
    licenseRelaunchScheduled = true;
    setTimeout(() => {
        try { __companionDone = true; } catch (err) { /* không tự đóng DAW/YouTube của người dùng chỉ vì vừa kích hoạt xong */ }
        licenseManager.relaunch(app);
    }, 1500); // chừa 1,5 giây để màn hình kích hoạt kịp hiện "thành công"
}
// Đang chạy mà license mất hiệu lực (hết hạn / bị thu hồi / quá 72 giờ chưa xác minh được): báo rồi khởi động lại -> màn hình kích hoạt.
function onLicenseLost(st) {
    try { dialog.showMessageBoxSync({ type: "warning", title: "MENU — Cần kích hoạt", message: "License không còn hiệu lực.", detail: (st && st.message) || "", buttons: ["Đóng"] }); } catch (err) { console.error("Hộp thoại license lỗi:", err); }
    try { __companionDone = true; } catch (err) { /* không tự động đóng DAW/YouTube của người dùng chỉ vì hết license */ }
    licenseManager.relaunch(app); // relaunch + quit: đi qua before-quit như thoát bình thường (khôi phục DAW đang ẩn, đóng MIDI)
}

app.whenReady().then(async () => {
    // LICENSE-01 — cổng kiểm tra: không qua được thì dừng ngay, mọi khối khởi động phía dưới không chạy.
    await licenseReady;
    if (!licenseManager.isLicensed()) { openLicenseGate(); return; }
    licenseManager.startWatcher({ onLost: onLicenseLost });

    // Mặc định Electron sẽ TỪ CHỐI các quyền nhạy cảm (media, mic, midi...) nếu không khai báo rõ.
    // App này cần quyền mic để liệt kê tên soundcard, và quyền midi để gửi MIDI sang DAW.
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        if (permission === "media" || permission === "display-capture" || permission === "midi" || permission === "midiSysex") {
            callback(true);
            return;
        }
        callback(false);
    });

    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
        return permission === "media" || permission === "display-capture" || permission === "midi" || permission === "midiSysex";
    });

    // TASK A78 — SYSTEM_AUDIO = "Speaker01 (loopback)": đọc đúng đường âm thanh PHÁT RA của Windows
    // (thiết bị phát mặc định = Speaker01 / Mix01 của DAW) qua WASAPI loopback. Chỉ trả audio loopback,
    // không đụng MIC. Video bị renderer bỏ ngay (audioSource.js).
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
        desktopCapturer.getSources({ types: ["screen"] }).then((sources) => {
            if (!sources || !sources.length) { callback({}); return; }
            callback({ video: sources[0], audio: "loopback" });
        }).catch(() => callback({}));
    });

    createMainWindow();
    createSetupWindow();
    await AIBootstrap.initialize();

    // MIDI CONTROL CORE v1.0 — bọc try/catch riêng: nếu MIDI/Command Engine lỗi (thiếu
    // easymidi lúc runtime, không có cổng MIDI nào, v.v.) thì app vẫn mở bình thường,
    // không ảnh hưởng AIBootstrap/Key/BPM/MOD/EventBus ở trên hay bất kỳ chức năng cũ nào.
    try {
        CommandRuntime.start({ readSettingsFile });
    } catch (err) {
        console.error("CommandRuntime.start() lỗi (không ảnh hưởng phần còn lại của app):", err);
    }
    // DAW-FEEDBACK-01 — DAW báo trạng thái nút ngược về Menu (cổng riêng, chỉ đọc). Main chỉ chuyển tiếp nguyên văn sang giao diện,
    // không diễn giải. Lỗi ở đây không ảnh hưởng phần còn lại của app.
    try {
        CommandRuntime.onDawFeedback((msg) => {
            if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("daw-feedback", msg);
        });
    } catch (err) {
        console.error("onDawFeedback lỗi (bỏ qua):", err);
    }

    // ================================
    // Now Playing — Data Acquisition Layer (Task C).
    // ĐỘC LẬP HOÀN TOÀN với AIBootstrap/AIContext/EventBus/ai-result ở trên:
    // không publish EventBus, không gọi AIContext, không ảnh hưởng Key/BPM/Mod
    // Engine hay quyết định Lock trực tiếp — module này chỉ LÀM GIÀU dữ liệu
    // (tra Song Database) rồi gửi qua IPC; renderer (Key Source Manager, mục
    // 7B ui/js/renderer.js) mới là nơi quyết định áp dụng Key nào.
    // Tự an toàn trên máy không phải Windows (start() tự phát hiện, không spawn
    // gì, không throw, không crash app — xem core/integration/WindowsMediaSession.js
    // và core/integration/MpcHcSession.js).
    //
    // 2 nguồn dữ liệu ĐỘC LẬP, chạy song song:
    //   - windowsMediaSession (SMTC)  -> trình duyệt (Edge/Chrome/Brave...).
    //   - mpcHcSession (MPC-HC Web Interface) -> MPC-HC (SMTC không nhận diện
    //     được MPC-HC, đã kiểm chứng thật — xem báo cáo). TRƯỚC BẢN NÀY,
    //     mpcHcSession/NowPlayingArbitrator đã có file sẵn trong core/integration/
    //     nhưng CHƯA từng được require/khởi tạo ở đây — đó là lý do MPC-HC
    //     đang phát thật (âm thanh VU vẫn nhận) nhưng NOW PLAYING luôn hiện
    //     "Unavailable". Bản này nối 2 nguồn lại, KHÔNG đổi cơ chế WindowsMediaSession cũ.
    // NowPlayingArbitrator.resolveActiveSource() quyết định lúc nào dùng nguồn
    // nào theo quy tắc CỐ ĐỊNH (xem core/integration/NowPlayingArbitrator.js),
    // rồi mới gửi 1 payload DUY NHẤT qua kênh IPC "now-playing-change" như cũ —
    // renderer KHÔNG cần đổi gì (payload vẫn đúng shape {title, artist,
    // databaseMatch, ...} như trước).
    // ================================
    const windowsMediaSession = new WindowsMediaSession();
    const mpcHcSession = new MpcHcSession({ readSettingsFile });

    // YT-BRIDGE-01 — nguồn thứ 3: tiện ích trình duyệt gửi video/tiêu đề/vị trí THẬT của YouTube về cổng localhost 8765.
    // Chỉ cộng thêm 1 nguồn vào bộ chọn sẵn có; payload "now-playing-change" giữ nguyên shape. Không chạy tiện ích/ cổng bận => như cũ (SMTC).
    const youtubeSession = new YoutubeExtensionSession();

    let latestSmtcSnapshot = null;
    let latestMpcHcSnapshot = null;
    let latestYoutubeSnapshot = null;
    let smtcLayerAvailable = false;
    let mpcHcLayerAvailable = false;

    // Tra Song Database + chuẩn hoá Title/Artist theo ĐÚNG nguồn gốc dữ liệu
    // (SMTC dùng resolver "smtc"; MPC-HC dùng lại resolver "file" có sẵn —
    // đọc ID3 tag thật hoặc tách tên file — vì MPC-HC Web Interface cho biết
    // đường dẫn file thật trên đĩa, không phải chuỗi tiêu đề thô cần regex).
    function resolveTitleArtist(snapshot, source) {

        if (!snapshot) return { title: null, artist: null };

        if (source === "smtc") {
            return NowPlayingResolver.resolve({ source: "smtc", title: snapshot.title, artist: snapshot.artist });
        }

        if (source === "youtube") {
            // Tiêu đề YouTube đi cùng đường làm sạch như tiêu đề trình duyệt (SMTC); tiện ích không có tên kênh nên artist = null.
            return NowPlayingResolver.resolve({ source: "smtc", title: snapshot.title, artist: null });
        }

        if (source === "mpc-hc" && snapshot.filePath) {
            return NowPlayingResolver.resolve({ source: "file", filePath: snapshot.filePath });
        }

        return { title: snapshot.title || null, artist: snapshot.artist || null };

    }

    // ---- MOD theo đoạn Key Server (Claude C) ----
    // Bài có >= 2 đoạn Key khác nhau trên server: gửi KẾ HOẠCH (phút - tone) cho renderer hiển thị, rồi canh phút hiện tại;
    // tới đoạn mới thì bắn "key-timeline-fire" 1 lần. Renderer đưa sự kiện vào đường MOD sẵn có (Auto-Tune); SoundShifter không bị chạm.
    // Phút hiện tại: MPC-HC có vị trí thật; trình duyệt (SMTC) chưa có vị trí -> tính từ lúc Menu thấy bài bắt đầu (giới hạn đã biết).
    let timelineSongKey = null;          // "title|artist" của bài đang canh
    let timelineArmedKey = null;         // bài đã lấy/đang lấy kế hoạch (tránh gọi server lặp lại)
    let timelineSongStartedAtMs = Date.now();

    function sendToRenderer(channel, payload) {
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload);
    }

    const keyTimelineRunner = new KeyTimeline.KeyTimelineRunner({
        getPositionSec: () => {
            const active = NowPlayingArbitrator.resolveActiveSource(latestSmtcSnapshot, latestMpcHcSnapshot, latestYoutubeSnapshot);
            return KeyTimeline.estimatePositionSec({
                source: active ? active.source : null,
                mpcSnapshot: mpcHcSession.getLatestSnapshot(),
                // Snapshot SMTC MỚI NHẤT của lần poll gần nhất (latestSmtcSnapshot chỉ cập nhật khi đổi bài nên không có vị trí tươi).
                smtcSnapshot: windowsMediaSession.getLastSnapshot(),
                youtubeSnapshot: youtubeSession.getLatestSnapshot(), // YT-BRIDGE-01: vị trí THẬT từng giây của YouTube
                songStartedAtMs: timelineSongStartedAtMs
            });
        },
        onFire: (evt) => {
            console.log(`[KeyTimeline] Tới ${evt.time}: ${evt.fromName} -> ${evt.toName} (gửi sang Key/Auto-Tune)`);
            sendToRenderer("key-timeline-fire", evt);
        }
    });

    function resetKeyTimeline(songKey) {
        keyTimelineRunner.disarm();
        sendToRenderer("key-timeline-plan", null);
        timelineSongKey = songKey;
        timelineArmedKey = null;
        timelineSongStartedAtMs = Date.now();
    }

    async function ensureKeyTimeline(songId, title, artist) {
        const songKey = title + "|" + artist;
        if (!songId || timelineArmedKey === songKey) return;
        timelineArmedKey = songKey;
        const r = await keyServerSync.fetchSegments(songId);
        if (timelineSongKey !== songKey) return; // bài đã đổi trong lúc chờ server
        if (!r.ok) { timelineArmedKey = null; console.log(`[KeyTimeline] Không lấy được đoạn Key từ server (${r.error})`); return; }
        const plan = KeyTimeline.buildPlan(r.segments);
        if (!plan) return; // bài chỉ có 1 Key: không có gì để canh
        console.log(`[KeyTimeline] "${title}": ${plan.changes.map((c) => c.label).join(" | ")}`);
        sendToRenderer("key-timeline-plan", { changes: plan.changes });
        keyTimelineRunner.arm(plan);
    }

    function dispatchUnifiedNowPlaying() {

        const active = NowPlayingArbitrator.resolveActiveSource(latestSmtcSnapshot, latestMpcHcSnapshot, latestYoutubeSnapshot);

        if (!active) {

            currentNowPlayingForSync = null;
            if (timelineSongKey !== null) resetKeyTimeline(null);

            if (mainWin && !mainWin.isDestroyed()) {
                mainWin.webContents.send("now-playing-change", null);
            }
            return;

        }

        const { snapshot, source } = active;
        const resolved = resolveTitleArtist(snapshot, source);
        const playingDurationSec = snapshot && snapshot.durationMs > 0 ? snapshot.durationMs / 1000 : null; // DB-MATCH-ID-02
        nowPlayingDurationHint = resolved.title ? { title: resolved.title, sec: playingDurationSec } : null;
        {
            const tlKey = resolved.title ? resolved.title + "|" + (resolved.artist || "") : null;
            if (tlKey !== timelineSongKey) resetKeyTimeline(tlKey); // đổi bài / mất bài: bỏ kế hoạch cũ, đồng hồ bài tính lại từ đầu
        }

        // Tra Song Database — KHÔNG gọi AI/EventBus, chỉ đọc dữ liệu tĩnh có sẵn
        // (SongDatabase/SongMatcher đã xây từ trước, không sửa API của chúng).
        let databaseMatch = null;

        if (resolved.title) {

            let song = SongMatcher.findReference(resolved.title, resolved.artist);

            // DB-MATCH-ID-02: cùng tên nhưng khác độ dài (MV/Karaoke/Live) = bản thu khác -> không ném Key của bản kia vào, để AI dò.
            if (song && !SongMatcher.sameRecording(song, playingDurationSec)) {
                console.log(`[NowPlaying] Database Reject — cùng tên nhưng khác độ dài (${Math.round(song.durationSec)}s != ${Math.round(playingDurationSec)}s) (source=${source})`);
                song = null;
            }

            if (song && song.key) {

                databaseMatch = { key: song.key, bpm: song.bpm || null };
                console.log(`[NowPlaying] Database Match (source=${source})`);
                // KEY-TIMELINE-DBHIT-01: bài trong Database máy mà có mã server (kéo về từ Key Server) vẫn phải nạp "kế hoạch lên tone" (MOD theo đoạn).
                // Trước đây chỉ nhánh "Database Miss" gọi ensureKeyTimeline => bài đã đồng bộ về máy chỉ có Key đoạn đầu, không bao giờ báo lên tone.
                if (song.songId) ensureKeyTimeline(song.songId, resolved.title, resolved.artist || "").catch(() => {});

            } else {

                console.log(`[NowPlaying] Database Miss (source=${source})`);

                // Task C — Database cục bộ không có bài: dùng Key đã biết từ Key Server nếu có
                // (nhớ theo bài đang phát, hoặc còn trong cache) — KHÔNG gọi mạng ở bước này.
                const sameSong = currentNowPlayingForSync
                    && currentNowPlayingForSync.title === resolved.title
                    && currentNowPlayingForSync.artist === (resolved.artist || "");
                const knownServerKey = (sameSong && currentNowPlayingForSync.serverKey)
                    || (keyServerSync.peek(resolved.title, resolved.artist) || {}).key
                    || null;

                if (knownServerKey) {
                    databaseMatch = { key: knownServerKey, bpm: null, source: "server" };
                    console.log(`[NowPlaying] Server Match (source=${source})`);
                    const peekedSrv = keyServerSync.peek(resolved.title, resolved.artist);
                    if (peekedSrv && peekedSrv.songId) ensureKeyTimeline(peekedSrv.songId, resolved.title, resolved.artist || "").catch(() => {});
                }

            }

        }

        // Task C — cập nhật "bài đang phát" cho lệnh gửi Key (giữ lại Key server đã biết nếu vẫn là bài đó).
        {
            const prev = currentNowPlayingForSync;
            const keep = prev && resolved.title && prev.title === resolved.title && prev.artist === (resolved.artist || "");
            currentNowPlayingForSync = resolved.title ? {
                title: resolved.title,
                artist: resolved.artist || "",
                durationSec: snapshot && snapshot.durationMs > 0 ? snapshot.durationMs / 1000 : null,
                serverKey: databaseMatch && databaseMatch.source === "server" ? databaseMatch.key : (keep ? prev.serverKey || null : null)
            } : null;
        }

        const payload = {
            ...snapshot,
            title: resolved.title || snapshot.title,
            artist: resolved.artist || snapshot.artist,
            nowPlayingSource: source, // field MỚI, cộng thêm — renderer hiện tại không đọc field
                                       // này nên không đổi hành vi cũ, nhưng sẵn có nếu UI sau này cần hiển thị nguồn.
            databaseMatch: applyChordOverride(databaseMatch, source === "youtube" ? snapshot.videoId : null) // CHORD-SHEET-KEY-01
        };

        // Đẩy dữ liệu sang renderer qua IPC — CHỈ khi có event thật (không poll,
        // không timer). Renderer tự gọi window.AutoMenuAI.updateNowPlaying() +
        // Key Source Manager (dispatchNowPlayingPayload, mục 7B).
        if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send("now-playing-change", payload);
        }

        // Task C — chưa biết Key từ Database cục bộ lẫn cache: HỎI KEY SERVER (không chặn luồng).
        // Có Key -> gửi lại CÙNG payload kèm databaseMatch; renderer dùng đúng đường "Song Database"
        // sẵn có (Key từ server được ưu tiên hơn AI Detect, Manual vẫn ưu tiên cao nhất).
        if (!databaseMatch && resolved.title) {
            const askedTitle = resolved.title;
            const askedArtist = resolved.artist || "";
            keyServerSync.lookup(askedTitle, askedArtist).then((r) => {
                if (!r || !r.found || !r.key) { analyzeUnknownSongFile(snapshot, source, askedTitle, askedArtist, payload); return; } // KEY-ANALYZE-01: Server cũng chưa có -> phân tích cả file ở nền
                const cur = currentNowPlayingForSync;
                // Kết quả đến muộn của bài cũ -> bỏ.
                if (!cur || cur.title !== askedTitle || cur.artist !== askedArtist) return;
                cur.serverKey = r.key;
                console.log(`[NowPlaying] Server Match (source=${source})`);
                if (r.songId) ensureKeyTimeline(r.songId, askedTitle, askedArtist).catch(() => {});
                if (mainWin && !mainWin.isDestroyed()) {
                    mainWin.webContents.send("now-playing-change", { ...payload, databaseMatch: applyChordOverride({ key: r.key, bpm: null, source: "server" }, source === "youtube" ? snapshot.videoId : null) });
                }
            }).catch(() => { /* lookup không bao giờ throw; chặn thêm cho chắc */ });
        }

        // CHORD-SHEET-KEY-01: bài YouTube -> tra Key theo hợp âm chuẩn ở nền (không chặn luồng). Có Key thì phát lại luồng thường để Key hợp âm được áp dụng.
        if (source === "youtube" && snapshot && snapshot.videoId && resolved.title && !snapshot.isAd) {
            const askedVid = snapshot.videoId;
            if (!chordSheetKey.peek(askedVid)) {
                chordSheetKey.lookup(askedVid, resolved.title, resolved.artist || "").then((cr) => {
                    if (!cr || !cr.key) return;
                    const ys = latestYoutubeSnapshot;
                    if (!ys || ys.videoId !== askedVid) return; // đã đổi bài -> bỏ
                    dispatchUnifiedNowPlaying();
                }).catch(() => {});
            }
        }

    }

    // "Unavailable" (mất KHẢ NĂNG cơ chế, vd chạy trên máy không phải Windows)
    // khác với "không có snapshot" (đã xử lý qua dispatchUnifiedNowPlaying ở
    // trên, gửi now-playing-change với payload null). Chỉ báo unavailable cho
    // renderer khi CẢ HAI nguồn đều không khả dụng — nếu 1 trong 2 vẫn chạy
    // được thì luồng "now-playing-change" vẫn hoạt động bình thường.
    function maybeBroadcastUnavailable(info) {

        if (smtcLayerAvailable || mpcHcLayerAvailable) return;

        if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send("now-playing-unavailable", info);
        }

    }

    refreshNowPlayingKey = dispatchUnifiedNowPlaying; // DB-REALTIME-01

    windowsMediaSession.on("ready", () => {
        console.log("[WindowsMediaSession] READY");
        smtcLayerAvailable = true;
    });

    windowsMediaSession.on("change", (snapshot) => {
        console.log("[WindowsMediaSession] SNAPSHOT", snapshot);
        latestSmtcSnapshot = snapshot;
        dispatchUnifiedNowPlaying();
    });

    windowsMediaSession.on("unavailable", (info) => {
        console.log("[WindowsMediaSession] UNAVAILABLE", info);
        smtcLayerAvailable = false;
        latestSmtcSnapshot = null;
        maybeBroadcastUnavailable(info);
        dispatchUnifiedNowPlaying();
    });

    windowsMediaSession.on("error", (err) => {
        console.log("[WindowsMediaSession] ERROR", err.message);
    });

    windowsMediaSession.on("restart", (info) => {
        console.log("[WindowsMediaSession] RESTART", info);
    });

    mpcHcSession.on("ready", () => {
        console.log("[MpcHcSession] READY", { port: mpcHcSession.getPort() });
        mpcHcLayerAvailable = true;
    });

    mpcHcSession.on("change", (snapshot) => {
        console.log("[MpcHcSession] SNAPSHOT", snapshot);
        latestMpcHcSnapshot = snapshot;
        dispatchUnifiedNowPlaying();
    });

    mpcHcSession.on("unavailable", (info) => {
        console.log("[MpcHcSession] UNAVAILABLE", info);
        mpcHcLayerAvailable = false;
        latestMpcHcSnapshot = null;
        maybeBroadcastUnavailable(info);
        dispatchUnifiedNowPlaying();
    });

    // YT-BRIDGE-01 — sự kiện của nguồn YouTube. "change" phát khi đổi video / đổi tên / phát<->tạm dừng / mất kết nối (null).
    youtubeSession.on("ready", (info) => {
        console.log("[YoutubeExtension] READY", info);
    });

    youtubeSession.on("change", (snapshot) => {
        console.log("[YoutubeExtension] SNAPSHOT", snapshot ? { videoId: snapshot.videoId, title: snapshot.title, isPlaying: snapshot.isPlaying, isAd: snapshot.isAd } : null);
        latestYoutubeSnapshot = snapshot;
        dispatchUnifiedNowPlaying();
    });

    let __lastTuneKeyLog = ""; // TUNE-NEW-03: ghi nhật ký khi nhận tin mới (đổi bài/đổi trạng thái) để dễ truy vết
    youtubeSession.on("tune-key", (t) => { try { const now = youtubeSession.getLatestSnapshot(); if (now && now.isPlaying && now.videoId !== t.videoId) return; /* TUNE-NEW-04: nhiều tab/trình duyệt -> chỉ nhận Key của video ĐANG PHÁT */ const sig = t.videoId + "|" + t.tone + "|" + t.status.replace(/\d+$/, ""); if (sig !== __lastTuneKeyLog) { __lastTuneKeyLog = sig; console.log("[TuneNew] nhận từ extension:", t.videoId, t.tone || "-", t.status || "-"); } sendToRenderer("tune-new-tone", t); } catch (err) { /* bỏ qua */ } }); // TUNE-NEW-02: Key của KeyTone -> renderer (chế độ "Tune New")
    youtubeSession.on("unavailable", (info) => {
        // Cổng bận (vd HT DAW đang chạy) hoặc lỗi mở cổng: Menu vẫn chạy bình thường bằng SMTC/MPC-HC; module tự thử lại sau 15s.
        console.log("[YoutubeExtension] UNAVAILABLE", info);
        if (latestYoutubeSnapshot) { latestYoutubeSnapshot = null; dispatchUnifiedNowPlaying(); }
    });

    youtubeSession.on("error", (err) => {
        console.log("[YoutubeExtension] ERROR", err && err.message);
    });

    // ---- ĐỒNG HỒ BÀI ĐANG PHÁT (Claude C) ----
    // Hiện "01:23 / 04:05" cạnh NOW PLAYING và giúp MOD canh đúng phút. Vị trí/thời lượng THẬT lấy từ nguồn đang active:
    //   MPC-HC (Web Interface) hoặc trình duyệt (SMTC timeline, nếu trang web báo cho Windows). Nguồn không báo -> hasTimeline:false
    //   (renderer hiện "--:--", KHÔNG bịa số). Tua bài trên web/MPC-HC -> lần đọc kế tiếp (<= ~2s) kéo đồng hồ + MOD theo đúng chỗ.
    // Chỉ gửi khi giây hiển thị đổi (hoặc nhắc lại mỗi 3s phòng renderer vừa nạp lại). Kênh IPC mới "now-playing-position" CỘNG THÊM,
    // không đổi kênh "now-playing-change" nào.
    const NOW_PLAYING_CLOCK_TICK_MS = 500;
    const NOW_PLAYING_CLOCK_RESEND_MS = 3000;
    let lastClockSentKey = null;
    let lastClockSentAt = 0;
    let lastClockTimelineLog = null;

    function tickNowPlayingClock() {

        try {

            const active = NowPlayingArbitrator.resolveActiveSource(latestSmtcSnapshot, latestMpcHcSnapshot, latestYoutubeSnapshot);
            let payload = null;
            let key = "null";

            if (active && currentNowPlayingForSync) {

                // Snapshot MỚI NHẤT của lần poll gần nhất (khác latestSmtcSnapshot/latestMpcHcSnapshot chỉ cập nhật khi đổi bài).
                const live = active.source === "smtc" ? windowsMediaSession.getLastSnapshot()
                    : active.source === "youtube" ? youtubeSession.getLatestSnapshot()
                    : mpcHcSession.getLatestSnapshot();
                const clock = NowPlayingClock.compute(active.source, live);

                payload = clock
                    ? { hasTimeline: true, positionSec: Math.round(clock.positionSec * 1000) / 1000, durationSec: clock.durationSec, playing: clock.playing, source: active.source }
                    : { hasTimeline: false, source: active.source };

                key = clock
                    ? `1|${Math.floor(clock.positionSec)}|${Math.floor(clock.durationSec)}|${clock.playing ? 1 : 0}|${active.source}`
                    : `0|${active.source}`;

                const logKey = `${currentNowPlayingForSync.title}|${active.source}|${clock ? "yes" : "no"}`;
                if (logKey !== lastClockTimelineLog) {
                    lastClockTimelineLog = logKey;
                    console.log(`[NowPlayingClock] source=${active.source} timeline=${clock ? "CÓ (vị trí + thời lượng thật)" : "KHÔNG (nguồn không báo thời lượng)"}`);
                }

            } else {

                lastClockTimelineLog = null;

            }

            const nowMs = Date.now();
            if (key === lastClockSentKey && nowMs - lastClockSentAt < NOW_PLAYING_CLOCK_RESEND_MS) return;

            lastClockSentKey = key;
            lastClockSentAt = nowMs;
            sendToRenderer("now-playing-position", payload);

        } catch (err) {

            // Đồng hồ chỉ là phần hiển thị phụ: lỗi ở đây không được ảnh hưởng Now Playing/Key/MOD.
            console.error("[NowPlayingClock] tick lỗi (bỏ qua):", err.message);

        }

    }

    const nowPlayingClockTimer = setInterval(tickNowPlayingClock, NOW_PLAYING_CLOCK_TICK_MS);
    if (nowPlayingClockTimer && typeof nowPlayingClockTimer.unref === "function") nowPlayingClockTimer.unref();

    console.log("[WindowsMediaSession] START");
    windowsMediaSession.start();

    console.log("[MpcHcSession] START");
    mpcHcSession.start();

    console.log("[YoutubeExtension] START");
    youtubeSession.start();

    // TASK A51 — SHUTDOWN SAFETY cho Now Playing: trước đây windowsMediaSession.stop()/
    // mpcHcSession.stop() KHÔNG BAO GIỜ được gọi lúc tắt app. windowsMediaSession.stop() giết
    // tiến trình con PowerShell (daemon đọc SMTC, spawn qua spawn("powershell.exe", ...,
    // {windowsHide:true}) — KHÔNG có {detached:true}) — thiếu bước này, tiến trình PowerShell
    // có nguy cơ bị BỎ LẠI CHẠY MỒ CÔI sau khi Electron đã thoát, mỗi lần đóng app.
    // mpcHcSession.stop() dừng đúng timer polling HTTP tới MPC-HC. Đăng ký handler RIÊNG ở
    // đây (không sửa handler "before-quit" đã có sẵn cho CommandRuntime ở cuối file) vì
    // windowsMediaSession/mpcHcSession chỉ tồn tại trong scope của closure này — Electron/
    // Node cho phép nhiều listener cùng 1 event, cả 2 handler đều sẽ chạy khi app tắt. Tự bọc
    // try/catch riêng (giống pattern CommandRuntime.stop()) — lỗi ở đây KHÔNG được chặn việc
    // app thoát.
    app.on("before-quit", () => {
        try {
            clearInterval(nowPlayingClockTimer);
        } catch (err) { /* không được chặn việc thoát app */ }

        try {
            windowsMediaSession.stop();
        } catch (err) {
            console.error("windowsMediaSession.stop() lúc shutdown lỗi (bỏ qua, app vẫn thoát):", err.message);
        }

        try {
            mpcHcSession.stop();
        } catch (err) {
            console.error("mpcHcSession.stop() lúc shutdown lỗi (bỏ qua, app vẫn thoát):", err.message);
        }

        try {
            youtubeSession.stop(); // YT-BRIDGE-01: đóng cổng localhost 8765
        } catch (err) {
            console.error("youtubeSession.stop() lúc shutdown lỗi (bỏ qua, app vẫn thoát):", err.message);
        }
    });

    // === TỰ ĐỘNG KHỞI ĐỘNG loopMIDI + Studio One ===
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

function loadAutoLaunchSettings() {
  try {
    const userDataPath = app.getPath("userData");
    const settingsPath = path.join(userDataPath, "autoMenuSettings.json");
    if (fs.existsSync(settingsPath)) {
      return JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
    }
  } catch (e) { console.error("[AutoLaunch] Đọc cấu hình lỗi:", e); }
  return {};
}

async function autoLaunchPrograms() {
  const settings = loadAutoLaunchSettings();
  if (settings.autoLaunchEnabled === false) {
    console.log("[AutoLaunch] Đã tắt theo cài đặt");
    return;
  }
  console.log("[AutoLaunch] Bắt đầu tự khởi động...");

  // Mở loopMIDI
  if (settings.loopMidiPath && fs.existsSync(settings.loopMidiPath)) {
    console.log("[AutoLaunch] Mở loopMIDI...");
    spawn(settings.loopMidiPath, [], { detached: true });
    await new Promise(r => setTimeout(r, 1500));
  }
  // Mở Studio One
  if (settings.dawExePath && fs.existsSync(settings.dawExePath)) {
    console.log("[AutoLaunch] Mở Studio One...");
    spawn(settings.dawExePath, [], { detached: true });
  }
  console.log("[AutoLaunch] Hoàn thành!");
}

// Gọi sau khi app sẵn sàng
setTimeout(() => { autoLaunchPrograms(); }, 2000);
});

ipcMain.on("open-setup", () => {

    if (!setupWin || setupWin.isDestroyed()) {
        createSetupWindow();
    }

    setupWin.show();
    setupWin.focus();

});

// SETUP-LOCK-01 — xác thực mật khẩu mở Cài đặt (logic thật ở core/shared/SetupLock.js). Chỉ nhận từ cửa sổ Setup; lỗi => từ chối (không bao giờ tự mở khoá).
ipcMain.handle("setup-lock-verify", async (event, password) => {
    try {
        if (!setupWin || setupWin.isDestroyed() || event.sender !== setupWin.webContents) return { ok: false, reason: "denied" };
        return SetupLock.verify(password);
    } catch (err) {
        console.error("setup-lock-verify lỗi:", err && err.message);
        return { ok: false, reason: "error" };
    }
});

ipcMain.on("close-setup", () => {

    if (!setupWin || setupWin.isDestroyed()) {
        return;
    }

    setupWin.hide();

});

ipcMain.on("setup-changed", () => {
    mainWin?.webContents.send("setup-changed");
    // Nạp lại mapping MIDI + mở lại Input đúng cổng mới nhất — không ảnh hưởng dòng relay ở trên.
    try { CommandRuntime.reloadMappings(); } catch (err) { console.error("reloadMappings lỗi:", err); }
});

// TASK A71 — relay trạng thái RUNTIME của SYSTEM_AUDIO (NO_DEVICE/STARTING/RUNNING/ERROR/STOPPING)
// từ cửa sổ chính (nơi object systemAudio thực sự sống, trong renderer.js) sang cửa sổ Setup.
// Cache lại giá trị mới nhất để Setup có thể hỏi ngay khi vừa mở (trước khi có transition mới).
let lastKnownSystemAudioState = { state: "NO_DEVICE" };
ipcMain.on("system-audio-state-changed", (event, state) => {
    lastKnownSystemAudioState = state;
    setupWin?.webContents.send("system-audio-state-changed", state);
});
ipcMain.handle("get-system-audio-state", () => lastKnownSystemAudioState);

// TASK B72 (gộp B72+B72.1) — MIC: cùng cơ chế relay với SYSTEM_AUDIO ở trên (renderer cửa sổ
// Menu -> cache ở main -> relay sang setupWin), chỉ đổi tên kênh/biến cache, KHÔNG đụng 4 dòng trên.
let lastKnownMicState = { state: "NO_DEVICE" };
ipcMain.on("mic-state-changed", (event, state) => {
    lastKnownMicState = state;
    setupWin?.webContents.send("mic-state-changed", state);
});
ipcMain.handle("get-mic-state", () => lastKnownMicState);

// TASK B72 — Audio Output: cùng cơ chế relay. Giá trị khởi tạo "UNKNOWN" (chưa có báo cáo nào từ
// cửa sổ Menu) — KHÔNG mặc định là DEFAULT/APPLIED để không báo thành công khi chưa xác nhận.
let lastKnownOutputState = { state: "UNKNOWN" };
ipcMain.on("output-state-changed", (event, state) => {
    lastKnownOutputState = state;
    setupWin?.webContents.send("output-state-changed", state);
});
ipcMain.handle("get-output-state", () => lastKnownOutputState);

// ================================
// TASK B3-C — REAL MANUAL STATE IPC. Renderer gửi snapshot Manual Key/Mod THẬT (đúng lúc
// state thay đổi thật, không polling) — main CHỈ chuyển tiếp nguyên văn vào ManualState.js,
// KHÔNG tự gán lại timestamp, KHÔNG tự suy đoán/validate thêm ngoài những gì ManualState.js
// đã làm. ManualPriorityGuard (A7b) sẽ đọc ManualState.getManualState() khi module đó tồn tại
// — HIỆN CHƯA CÓ trong repo (xem báo cáo B3-C, mục Files/Remaining Risks) — nên chuỗi
// "Guard đọc dữ liệu này để ALLOW/BLOCK" chưa nối được ở đầu ra, chỉ mới có đầu vào.
// ================================
ipcMain.on("report-manual-state", (event, snapshot) => {
    const result = ManualState.setManualState(snapshot);
    if (!result.ok) {
        console.error("[ManualState] Bỏ qua snapshot không hợp lệ:", result.detail, snapshot);
    }
});

// ================================
// MIDI CONTROL CORE v1.0 — bridge cho preload.js:sendCommand(targetId, action, value),
// đã khai báo sẵn từ trước nhưng CHƯA có handler (đúng như báo cáo v5.0 phát hiện).
// Chỉ chuyển tiếp vào CommandRuntime.dispatch() — không tự xử lý/diễn giải gì thêm ở đây.
// ================================
ipcMain.handle("ai-command", async (event, payload) => {
    try {
        return await CommandRuntime.dispatch(payload);
    } catch (err) {
        return { ok: false, detail: err.message };
    }
});

// ================================
// MIDI-MASTER-01 Phase 1 — MIDI HEALTH (phía main process).
// Chỉ đọc lại state nội bộ đã có sẵn trong CommandRuntime (getHealth(), thêm ở Phase 1),
// KHÔNG tự suy đoán/thêm logic mới ở tầng IPC này. Renderer (ui/js/midiHealth.js) gọi hàm
// này để hợp nhất với trạng thái Web MIDI phía renderer.
// ================================
ipcMain.handle("midi-health", async () => {
    try {
        return CommandRuntime.getHealth();
    } catch (err) {
        return { started: false, error: err.message };
    }
});

// TASK B2 Mục 2/10 — nút "🔄 Auto Connect" trong Setup gọi tới đây. mode mặc định "manual"
// (backward-compat) — renderer PHẢI truyền mode tường minh nếu muốn bật AUTO MENU AI priority.
ipcMain.handle("midi-auto-connect", async (event, opts) => {
    try {
        return CommandRuntime.autoConnect(opts || {});
    } catch (err) {
        return { ok: false, resolved: false, status: "ERROR", connected: false, partial: false, detail: err.message };
    }
});

// MIDI-RECOVERY-01 — danh sách cổng THẬT của backend gửi/nhận (easymidi, main process).
ipcMain.handle("midi-list-ports", async () => {
    try {
        return CommandRuntime.listPorts();
    } catch (err) {
        return { ok: false, outputs: [], inputs: [], error: err.message };
    }
});

// MIDI-RECOVERY-01 — gửi Note/CC bằng MidiDriver (easymidi) ở main process: đường gửi có thẩm quyền duy nhất
// cho renderer. Không đổi mapping/giao thức; ok=true chỉ nghĩa output.send() không ném (delivery UNCONFIRMED).
ipcMain.handle("midi-send", async (event, msg) => {
    try {
        return await CommandRuntime.sendMidi(msg || {});
    } catch (err) {
        return { ok: false, via: "main-midi-driver", reason: "IPC_ERROR", detail: err.message };
    }
});

// TASK B2 Mục 6/9 — Verification thật (loopback), KHÔNG dùng console.log làm bằng chứng.
ipcMain.handle("midi-verify", async () => {
    try {
        return await CommandRuntime.verifyMidiOutput();
    } catch (err) {
        return { verified: false, reason: "IPC_ERROR", detail: err.message };
    }
});

// ================================
// NHẬN KẾT QUẢ KEY/BPM/MOD TỪ ui/js/engines/* (renderer) -> cập nhật AIContext -> phát EventBus
// Không đổi thuật toán, không đổi UI — chỉ chuyển tiếp dữ liệu sang Core.
//
// TASK A49 — IPC SAFETY: bọc try/catch quanh TOÀN BỘ handler. Lý do: EventBus.publish() ở
// đây chỉ là wrapper mỏng quanh EventEmitter.emit() chuẩn (core/events/EventBus.js) — KHÔNG
// có cách ly giữa các subscriber, và toàn bộ chuỗi phản ứng đồng bộ
// (AIContext -> AnalysisState -> InferenceEngine -> ResultQueue.push) chạy chung 1 call stack
// với handler này. Nếu BẤT KỲ đâu trong chuỗi đó throw, trước bản vá này lỗi sẽ lan thẳng lên
// tiến trình main KHÔNG BỊ CHẶN (app/main.js không có process.on("uncaughtException") toàn
// cục) — có thể làm crash toàn bộ app. try/catch dưới đây:
//   - KHÔNG làm crash main process (chặn đúng tại đây).
//   - KHÔNG đụng AI/Manual Key state (chỉ log, không gọi bất kỳ hàm ghi state nào).
//   - KHÔNG biến lỗi thành lệnh AI (không publish PLUGIN_COMMAND hay bất kỳ event nào khác
//     khi lỗi xảy ra — chỉ log rồi dừng).
//   - CÓ log đủ để debug (Logger.error, kèm type + message lỗi thật).
//   - GIỮ NGUYÊN contract: tên channel "ai-result", chữ ký callback không đổi.
// Lưu ý: đây là 1 trong 2 boundary cần thiết — boundary thứ 2 (cho phần BẤT ĐỒNG BỘ của
// chuỗi, do ResultQueue dùng setTimeout debounce) nằm ở core/ai/aggregation/ResultQueue.js,
// xem comment tương ứng ở đó.
// ================================
// TASK A59.6 — theo dõi các type lạ đã log rồi, để chỉ log 1 lần/type/phiên (tránh spam log
// nếu có nguồn lỗi liên tục gửi cùng 1 type sai) — xem chi tiết trong handler bên dưới.
const seenUnknownAiResultTypes = new Set();

ipcMain.on("ai-result", (event, { type, payload } = {}) => {

    try {

        if (type === "key") {
            AIContext.updateKey(payload);
            EventBus.publish(Events.KEY_UPDATED, payload);
            return;
        }

        if (type === "bpm") {
            AIContext.updateBpm(payload);
            EventBus.publish(Events.BPM_UPDATED, payload);
            return;
        }

        if (type === "mod") {
            AIContext.updateMod(payload);
            EventBus.publish(Events.MOD_UPDATED, payload);
            return;
        }

        // TASK A59.6 — UNKNOWN ai-result OBSERVABILITY: A58 xác nhận type lạ/thiếu KHÔNG throw
        // (an toàn) nhưng cũng KHÔNG để lại log nào — khác biệt so với các nhánh malformed khác
        // trong cùng file (vd updateBpm(số thô) đã có Logger.error rõ ràng từ A49). Thêm đúng 1
        // dòng log ở đây để nhất quán — KHÔNG đổi protocol IPC (không thêm field, không đổi
        // hành vi 3 nhánh key/bpm/mod ở trên). Rate-limit đơn giản để không spam log nếu 1
        // nguồn lỗi liên tục gửi type sai (vd renderer bị bug lặp) — chỉ log 1 lần mỗi loại
        // type-lạ, không log lại type-lạ giống hệt đã thấy trước đó trong cùng phiên.
        const unknownKey = typeof type === "string" ? type : `<${typeof type}>`;
        if (!seenUnknownAiResultTypes.has(unknownKey)) {
            seenUnknownAiResultTypes.add(unknownKey);
            Logger.error(
                "ai-result",
                `Nhận type không xác định (${unknownKey}) — bỏ qua, không cập nhật AIContext. (Log này chỉ xuất hiện 1 lần cho mỗi type lạ trong phiên chạy hiện tại.)`
            );
        }

    } catch (err) {

        Logger.error("ai-result", `Lỗi khi xử lý type="${type}": ${err.message}`);

    }

});

// ================================
// TASK A52 — ADMIN AUTHENTICATION (mở khoá khu vực "AI 🔒" trong Setup, xem
// core/shared/AdminAuth.js cho toàn bộ logic hash/verify/change password).
// Handler ở đây CHỈ relay: không tự so sánh password, không trả về salt/hash cho
// renderer — chỉ trả {ok, reason}. Đúng nguyên tắc "không bypass authentication từ
// renderer" vì kết quả đúng/sai được QUYẾT ĐỊNH Ở ĐÂY (main process), renderer chỉ
// hiển thị kết quả.
// ================================
// DB-STATUS-01 — ô "Database" trong Setup > Dashboard: hỏi Key Server có trả lời không (chỉ đọc, không gửi dữ liệu nào).
ipcMain.handle("database-status", async () => {
    try {
        const { pingServer } = require("../core/integration/ServerHealth");
        const { DEFAULT_SERVER_URL } = require("../core/integration/KeyServerSync");
        return await pingServer({ url: DEFAULT_SERVER_URL, fetchImpl: (u, o) => fetch(u, o), timeoutMs: 3000 });
    } catch (err) {
        return { ok: false, status: null, ms: 0, error: String((err && err.message) || err) };
    }
});

// APP-UPDATE-01 — Setup > System & Backup > Phiên bản / Cập nhật: đọc version, kiểm tra, cập nhật (git pull --ff-only), khởi động lại.
let __appUpdater = null;
function getAppUpdater() {
    if (!__appUpdater) {
        if (app.isPackaged) {
            // APP-UPDATE-02 — bản cài .exe: cập nhật qua GitHub Releases (electron-updater), cùng nút bấm/IPC như bên dưới.
            const { autoUpdater } = require("electron-updater");
            const { createInstalledUpdater } = require("./InstalledUpdater");
            __appUpdater = createInstalledUpdater({ autoUpdater, app });
        } else {
            const { createAppUpdater, realExec } = require("./AppUpdater");
            __appUpdater = createAppUpdater({ rootDir: path.join(__dirname, ".."), exec: realExec });
        }
    }
    return __appUpdater;
}
ipcMain.handle("app-version", async () => { try { return await getAppUpdater().getVersion(); } catch (e) { return { ok: false, version: "?", message: String((e && e.message) || e) }; } });
ipcMain.handle("app-update-check", async () => { try { return await getAppUpdater().check(); } catch (e) { return { ok: false, reason: "ERROR", message: String((e && e.message) || e) }; } });
ipcMain.handle("app-update-apply", async () => { try { return await getAppUpdater().apply(); } catch (e) { return { ok: false, reason: "ERROR", message: String((e && e.message) || e) }; } });
ipcMain.handle("app-relaunch", async () => { try { return getAppUpdater().relaunch(app); } catch (e) { return { ok: false, message: String((e && e.message) || e) }; } });

// LICENSE-01 — relay IPC cho màn hình kích hoạt (ui/license.html) và ô License trong Setup (ui/js/setupLicense.js). Logic thật ở app/LicenseManager.js.
ipcMain.handle("license-status", async () => { try { await licenseReady; return licenseManager.getStatus(); } catch (e) { return { ok: false, licensed: false, message: String((e && e.message) || e) }; } });
ipcMain.handle("license-activate", async (event, key) => {
    try {
        await licenseReady;
        const r = await licenseManager.activate(key);
        if (r && r.ok && licenseGateOpen) relaunchAfterLicense(); // đang ở màn hình kích hoạt: mở lại app đầy đủ
        return r;
    } catch (e) { return { ok: false, reason: "ERROR", message: String((e && e.message) || e) }; }
});
ipcMain.handle("license-refresh", async () => {
    try {
        await licenseReady;
        await licenseManager.refresh();
        const st = licenseManager.getStatus();
        if (st.licensed && licenseGateOpen) relaunchAfterLicense();
        return st;
    } catch (e) { return { ok: false, licensed: false, message: String((e && e.message) || e) }; }
});
ipcMain.handle("license-copy-machine", async () => {
    try {
        const code = licenseManager.getStatus().machineCode;
        if (!code) return { ok: false };
        require("electron").clipboard.writeText(code);
        return { ok: true };
    } catch (e) { return { ok: false, message: String((e && e.message) || e) }; }
});

ipcMain.handle("admin-auth-verify", async (event, password) => {
    try {
        return AdminAuth.verify(password);
    } catch (err) {
        console.error("admin-auth-verify lỗi:", err.message);
        return { ok: false, reason: "Lỗi hệ thống khi xác thực." };
    }
});

ipcMain.handle("admin-auth-change-password", async (event, { currentPassword, newPassword } = {}) => {
    try {
        return AdminAuth.changePassword(currentPassword, newPassword);
    } catch (err) {
        console.error("admin-auth-change-password lỗi:", err.message);
        return { ok: false, reason: "Lỗi hệ thống khi đổi password." };
    }
});

// ================================
// BRIDGE: CHỈ chuyển tiếp PLUGIN_COMMAND (từ core/ai/plugin/PluginController.js) sang
// renderer qua IPC — không xử lý, không diễn giải, không tạo logic MIDI/AHK nào ở đây.
// Nếu Core chưa bao giờ phát PLUGIN_COMMAND (vd BootLoader chưa gắn), đoạn này đơn giản
// không bao giờ chạy tới — không ảnh hưởng gì tới hệ thống cũ đang hoạt động.
// ================================
EventBus.subscribe(Events.PLUGIN_COMMAND, (message) => {
    mainWin?.webContents.send("plugin-command", message);
});

ipcMain.handle("ping", () => "pong");
// DAW-FEEDBACK-03 — chẩn đoán: cổng nhận phản hồi DAW đã mở chưa? (chỉ đọc, không đổi gì)
ipcMain.handle("daw-feedback-status", () => {
    try { return CommandRuntime.getFeedbackStatus(); } catch (err) { return { open: false, reason: "ERROR", detail: String(err && err.message || err) }; }
});

// Cho renderer biết đang ở LEGACY_CONTROL hay AI_CONTROL — nguồn duy nhất là
// core/shared/ControlSource.js, renderer KHÔNG tự giữ bản sao riêng.
ipcMain.handle("get-control-source", () => ControlSource.getControlSource());

// Task C — Renderer báo Key vừa dò xong (đã khoá); main gửi lên Key Server.
// Tên bài/ca sĩ/độ dài lấy từ CHÍNH main process (currentNowPlayingForSync), không tin renderer.
// Không bao giờ throw: lỗi mạng chỉ trả { ok:false, reason } để renderer bỏ qua.
let lastServerSubmitLogAt = 0; // chống spam log: vòng dò khóa Key gọi lặp lại liên tục
const { createLiveSubmitRetrier } = require("../core/integration/LiveSubmitRetry"); // LIVE-SUBMIT-RETRY-01
const liveKeySubmitter = createLiveSubmitRetrier({
    submit: (a) => keyServerSync.submit(a), getSong: () => currentNowPlayingForSync, logger: console,
    // KEY-SERVER-SENT-NOTE-01: Key AI vừa lên Server thành công -> báo cho Menu hiện chữ "Đã gửi Key lên Server" cạnh chữ KEY (chỉ hiển thị, không ghi gì)
    onSent: (r, a) => { try { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("key-server-submitted", { key: a && a.key, title: a && a.title }); } catch (e) { /* bỏ qua */ } }
});
ipcMain.handle("server-submit-key", async (event, data) => {
    try {
        // KEY-SERVER-HARDEN-01 (lỗi 4): chỉ cửa sổ Menu chính được gửi Key (giống server-correct-key / key-analyze-*).
        if (!mainWin || mainWin.isDestroyed() || event.sender !== mainWin.webContents) return { ok: false, reason: "not-allowed" };
        const cur = currentNowPlayingForSync;
        const d = data && typeof data === "object" ? data : {};
        // KEY-SERVER-HARDEN-01 (lỗi 5): Key phải là chuỗi ngắn, confidence phải là SỐ HỮU HẠN trong [0,1].
        if (typeof d.key !== "string" || !d.key || d.key.length > 32 || typeof d.confidence !== "number" || !Number.isFinite(d.confidence) || d.confidence < 0 || d.confidence > 1) {
            return { ok: false, reason: "bad-payload" };
        }
        const nowMs = Date.now();
        if (nowMs - lastServerSubmitLogAt > 60000) {
            lastServerSubmitLogAt = nowMs;
            const pct = Number.isFinite(Number(d.confidence)) ? Math.round(Number(d.confidence) * 100) + "%" : "không rõ";
            console.log(`[KeyServer] AI đã khóa Key ${d.key} (${pct}) — bài: ${cur ? `"${cur.title}"` : "CHƯA BIẾT TÊN BÀI"}`);
        }
        if (!cur) return { ok: false, reason: "no-song" };
        // KEY-SERVER-HARDEN-01 (lỗi 3): renderer báo kèm "<title>|<artist>" của bài mà Key này được dò cho.
        // Nếu main đã sang bài khác (renderer chưa kịp nhận) thì BỎ, không ghi Key bài cũ cho bài mới. Không có field song (bản cũ) -> giữ hành vi cũ.
        if (typeof d.song === "string" && d.song && !d.song.startsWith(String(cur.title) + "|")) return { ok: false, reason: "song-mismatch" };
        // LIVE-SUBMIT-GATE-01 (live:true, nằm trong LiveSubmitRetry.js) + LIVE-SUBMIT-RETRY-01: Key AI nghe trực tiếp phải nghe đủ lâu + giữ Key ổn định mới được gửi lên Server;
        // bộ dò chỉ báo 1 lần/Key nên main tự hỏi lại cổng mỗi 10 giây (với Key mới nhất, dừng khi đổi bài) — nếu không cổng không bao giờ đủ 90 giây.
        return await liveKeySubmitter.report(d);
    } catch (err) {
        console.error("server-submit-key lỗi (không ảnh hưởng app):", err);
        return { ok: false, reason: "error" };
    }
});

// KEY-SERVER-CORRECT-01 (Bước B) — Menu sửa Key của BÀI ĐANG PHÁT trên Key Server (POST /set-key, mật khẩu admin của Server)
// rồi sửa luôn songs.json trên máy. Logic nằm ở app/keyCorrect.js; ở đây chỉ nối IPC. Chỉ cửa sổ Menu chính được gọi.
// Mật khẩu admin chỉ ở RAM của main (nhớ tới khi tắt app), không ghi file, không log, không trả về renderer.
let __keyCorrector = null;
function getKeyCorrector() {
    if (!__keyCorrector) {
        const { createKeyCorrector } = require("./keyCorrect");
        const { normalizeTitle, DEFAULT_SERVER_URL } = require("../core/integration/KeyServerSync");
        __keyCorrector = createKeyCorrector({
            getSong: () => currentNowPlayingForSync,
            lookup: (title, artist) => keyServerSync.lookup(title, artist),
            getServerUrl: () => DEFAULT_SERVER_URL || keyServer.serverUrl,
            fetchFn: (u, o) => fetch(u, o),
            normalizeTitle,
            db: require("../core/reference/SongDatabase"),
            afterCorrect: (cur) => keyServerSync.lookup(cur.title, cur.artist || "", { force: true }), // làm tươi bản nhớ tạm 2 phút của KeyServerSync
            logger: console
        });
    }
    return __keyCorrector;
}
// KEY-ANALYZE-01 — kiểm tra môi trường phân tích (Python/librosa/ffmpeg) và phân tích bản ghi âm do Menu gửi lên (YouTube).
ipcMain.handle("key-analyzer-status", async (event) => {
    try {
        if (!mainWin || mainWin.isDestroyed() || event.sender !== mainWin.webContents) return { ok: false, reason: "not-allowed" };
        return await getKeyAnalyzer().status();
    } catch (err) { return { ok: false, reason: "error" }; }
});
ipcMain.handle("key-analyze-recording", async (event, data) => {
    try {
        if (!mainWin || mainWin.isDestroyed() || event.sender !== mainWin.webContents) return { ok: false, reason: "not-allowed" };
        const cur = currentNowPlayingForSync;
        if (!cur || !cur.title) return { ok: false, reason: "no-song" };
        const title = cur.title, artist = cur.artist || "";
        const res = await getKeyAnalyzer().analyzeRecording(data && data.wav);
        if (!res || !res.ok) return res || { ok: false, reason: "error" };
        const now = currentNowPlayingForSync;
        if (!now || now.title !== title || (now.artist || "") !== artist) return { ok: false, reason: "song-changed" }; // đã đổi bài trong lúc phân tích
        if (!res.reliable) return { ok: true, reliable: false, key: res.key, confidence: res.confidence };
        now.serverKey = res.key;
        keyServerSync.submit({ title, artist, key: res.key, confidence: res.confidence, durationSec: now.durationSec }).catch(() => {});
        return { ok: true, reliable: true, key: res.key, confidence: res.confidence, title };
    } catch (err) {
        console.error("key-analyze-recording lỗi (không ảnh hưởng app):", err && err.message);
        return { ok: false, reason: "error" };
    }
});
// AUTOKEY-TEMP-02: kênh RIÊNG cho chế độ thử nghiệm "Auto Key tạm thời" — dùng bộ Python nhanh (fast_key_detector.py)
// trên đoạn ghi ngắn tự động. KHÔNG dùng chung đường với "key-analyze-recording": KHÔNG BAO GIỜ ghi lên Key Server
// (độ tin cậy đoạn ngắn thấp hơn hẳn phân tích cả file, không phù hợp chia sẻ cho người khác dùng chung).
ipcMain.handle("key-analyze-autokey-temp", async (event, data) => {
    try {
        if (!mainWin || mainWin.isDestroyed() || event.sender !== mainWin.webContents) return { ok: false, reason: "not-allowed" };
        const res = await getKeyAnalyzer().analyzeQuickClip(data && data.wav);
        if (!res || !res.ok) return res || { ok: false, reason: "error" };
        return { ok: true, key: res.key, confidence: res.confidence };
    } catch (err) {
        console.error("key-analyze-autokey-temp lỗi (không ảnh hưởng app):", err && err.message);
        return { ok: false, reason: "error" };
    }
});
ipcMain.handle("server-correct-key", async (event, data) => {
    try {
        if (!mainWin || mainWin.isDestroyed() || event.sender !== mainWin.webContents) return { ok: false, reason: "not-allowed" };
        const d = data && typeof data === "object" ? data : {};
        const r = await getKeyCorrector().correct({ key: d.key, token: d.token });
        if (r && r.ok && currentNowPlayingForSync && currentNowPlayingForSync.title === r.title) {
            currentNowPlayingForSync.serverKey = r.key; // cùng bài: các lần cập nhật sau giữ Key mới, không quay lại Key cũ trong bản nhớ tạm
        }
        return r;
    } catch (err) {
        console.error("server-correct-key lỗi (không ảnh hưởng app):", err && err.message);
        return { ok: false, reason: "error" };
    }
});

// ================================
// TELEMETRY (Phase 4A): CHỈ relay bản ghi từ renderer (keyEngine.js) sang TelemetryLogger
// để ghi vào logs/*.jsonl — không xử lý, không diễn giải nội dung record.
// ================================
ipcMain.on("telemetry-record", (event, record) => {
    try {
        TelemetryLogger.write(record);
    } catch (err) {
        console.error("TelemetryLogger write lỗi:", err);
    }
});

// ================================
// UI FINAL v2.0 — "Menu ôm sát nội dung" (Phần II). CHỈ 1 việc duy nhất: đổi chiều CAO cửa sổ
// chính theo đúng số đo renderer tự đo được từ DOM thật (KHÔNG đoán số ở main.js) — dùng khi
// Collapse (menu ôm sát, không còn nền trống) / Expand (mở đúng đủ chỗ cho Control). Chiều RỘNG
// LUÔN giữ nguyên 1200 (không đổi, đúng yêu cầu). Đây là kênh IPC MỚI, tách biệt hoàn toàn khỏi
// mọi kênh IPC nghiệp vụ hiện có (Key/BPM/NowPlaying/AI...) — không đụng, không đổi bất kỳ kênh
// nào khác.
// ================================
ipcMain.on("resize-window", (event, { height, width } = {}) => {
    try {
        if (!mainWin || mainWin.isDestroyed()) return;
        if (typeof height !== "number" || !Number.isFinite(height)) return;

        let [currentWidth] = mainWin.getContentSize();
        // MENU-WIDTH-FIT-01: chế độ dọc chỉ rộng 380px nhưng cửa sổ vẫn rộng ~1200 => thừa 2 bên. Renderer gửi thêm width (chỉ khi đổi dọc/ngang) để cửa sổ khớp.
        // Width là tuỳ chọn: không gửi (như trước đây) thì giữ nguyên chiều rộng hiện tại, kể cả khi người dùng tự kéo rộng/hẹp ở chế độ ngang.
        const wantWidth = (typeof width === "number" && Number.isFinite(width)) ? Math.max(300, Math.round(width)) : null;
        // VERTICAL-EXPAND-FIT-01: trần chiều cao = vùng làm việc THẬT của màn hình đang chứa Menu (trừ viền/thanh tiêu đề/thanh menu của cửa sổ),
        // thay cho số cứng 1000 (chế độ dọc lúc MỞ RỘNG cần ~1195px, số cứng 1000 làm cửa sổ bị cắt). Không lấy được màn hình => dùng lại 1000 như cũ.
        let maxHeight = 1000;
        let workArea = null;
        try {
            const bounds = mainWin.getBounds();
            const frameH = Math.max(0, bounds.height - mainWin.getContentBounds().height);
            workArea = screen.getDisplayMatching(bounds).workArea;
            if (workArea && Number.isFinite(workArea.height)) maxHeight = Math.max(200, workArea.height - frameH);
        } catch { /* giữ 1000 */ }
        const clampedHeight = Math.max(200, Math.min(maxHeight, Math.round(height))); // chặn giá trị bất thường, không tin tưởng dữ liệu renderer 100%

        if (wantWidth !== null) {
            let maxWidth = wantWidth;
            try { if (workArea && Number.isFinite(workArea.width)) maxWidth = Math.max(300, workArea.width - Math.max(0, mainWin.getBounds().width - mainWin.getContentBounds().width)); } catch { /* giữ wantWidth */ }
            currentWidth = Math.min(wantWidth, maxWidth);
        }
        mainWin.setContentSize(currentWidth, clampedHeight);

        // Cửa sổ vừa giãn xuống/ra có thể tràn đáy hoặc cạnh phải màn hình => đẩy lên/sang trái vừa đủ để thấy hết (và không lưu vị trí tạm này làm "vị trí nhớ" của MENU-POS-MEMORY-01).
        try {
            if (workArea) {
                const nb = mainWin.getBounds();
                const overflowY = nb.y + nb.height - (workArea.y + workArea.height);
                const overflowX = nb.x + nb.width - (workArea.x + workArea.width);
                if (overflowY > 0 || overflowX > 0) {
                    menuPosSuspendUntil = Date.now() + 1000;
                    mainWin.setPosition(
                        overflowX > 0 ? Math.max(workArea.x, nb.x - overflowX) : nb.x,
                        overflowY > 0 ? Math.max(workArea.y, nb.y - overflowY) : nb.y
                    );
                }
            }
        } catch { /* bỏ qua: chỉ là chỉnh vị trí cho đẹp */ }
    } catch (err) {
        console.error("resize-window lỗi:", err);
    }
});

// ================================
// TASK B — MENU RUNTIME: nút Minimize (minBtn) trước đây chỉ console.log("MINIMIZE"),
// không có tác dụng thật. Thêm kênh IPC thật để thu nhỏ cửa sổ chính (mainWin).
// Không đụng Setup window, không đụng bất kỳ kênh IPC nào khác.
// ================================
ipcMain.on("minimize-window", () => {
    try {
        if (!mainWin || mainWin.isDestroyed()) return;
        mainWin.minimize();
    } catch (err) {
        console.error("minimize-window lỗi:", err);
    }
});

// ================================
// MENU-UI-01B — ALWAYS ON TOP: 2 kênh invoke MỚI, tách biệt mọi kênh khác.
// Main là nơi DUY NHẤT thao tác cửa sổ và trả về trạng thái THẬT (isAlwaysOnTop()).
// Trả về { ok, value, error? } — value luôn là trạng thái thực tế, UI không được tự đoán.
// ================================
ipcMain.handle("get-always-on-top", () => {
    try {
        if (!mainWin || mainWin.isDestroyed()) return { ok: false, value: false, error: "Cửa sổ chính không khả dụng" };
        return { ok: true, value: mainWin.isAlwaysOnTop() };
    } catch (err) {
        console.error("get-always-on-top lỗi:", err);
        return { ok: false, value: false, error: String((err && err.message) || err) };
    }
});

ipcMain.handle("set-always-on-top", (event, enabled) => {
    try {
        if (!mainWin || mainWin.isDestroyed()) return { ok: false, value: false, error: "Cửa sổ chính không khả dụng" };
        if (typeof enabled !== "boolean") {
            return { ok: false, value: mainWin.isAlwaysOnTop(), error: "Giá trị không hợp lệ" };
        }
        aotUserChanged = true;
        mainWin.setAlwaysOnTop(enabled);
        const actual = mainWin.isAlwaysOnTop();
        if (actual !== enabled) {
            return { ok: false, value: actual, error: "Hệ thống không áp dụng được trạng thái yêu cầu" };
        }
        return { ok: true, value: actual };
    } catch (err) {
        console.error("set-always-on-top lỗi:", err);
        let actual = false;
        try { actual = !!(mainWin && !mainWin.isDestroyed() && mainWin.isAlwaysOnTop()); } catch { /* giữ false */ }
        return { ok: false, value: actual, error: String((err && err.message) || err) };
    }
});

// ================================
// BẢNG HIỆU ỨNG ĐỘC LẬP — cửa sổ riêng, kéo tự do, "Luôn hiển thị" vẫn hiện khi menu xuống taskbar.
// Toàn bộ logic nằm trong app/EffectsWindow.js; ở đây chỉ nối 4 kênh IPC MỚI (tách biệt mọi kênh khác).
// Mỗi kênh chỉ nhận lệnh từ đúng cửa sổ: toggle <- menu chính; close/get/set <- chính cửa sổ hiệu ứng.
// ================================
const { createEffectsWindowManager } = require("./EffectsWindow");
const effectsWindow = createEffectsWindowManager({
    BrowserWindow,
    screen,
    getMainWin: () => mainWin,
    preloadPath: path.join(__dirname, "preload.js"),
    htmlPath: path.join(__dirname, "..", "ui", "effects.html"),
    // EFFECT-LIT-01 — báo cho menu chính biết Bảng Hiệu Ứng đang mở/đóng để nút EFFECT sáng/tắt đúng.
    onStateChange: (open) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("effects-state", !!open); },
    // EFFECT-AOT-PERSIST — nhớ trạng thái "Luôn Hiện" của Bảng Hiệu Ứng ở lần tích cuối (app-settings.json > effectsWindow.alwaysOnTop).
    // Đọc-rồi-ghi lại toàn bộ file bằng đúng readSettingsFile/writeSettingsFile có sẵn (ghi nguyên tử A55); chỉ đổi ĐÚNG key effectsWindow.alwaysOnTop, giữ nguyên mọi key khác.
    loadAlwaysOnTop: () => { const s = readSettingsFile(); return !!(s && s.effectsWindow && s.effectsWindow.alwaysOnTop === true); },
    saveAlwaysOnTop: (v) => {
        const s = readSettingsFile() || {};
        const cur = s.effectsWindow && typeof s.effectsWindow === "object" && !Array.isArray(s.effectsWindow) ? s.effectsWindow : {};
        if (cur.alwaysOnTop === !!v) return true; // không đổi => khỏi ghi file
        return writeSettingsFile({ ...s, effectsWindow: { ...cur, alwaysOnTop: !!v } });
    },
    // EFFECT-POS-01 — nhớ VỊ TRÍ Bảng Hiệu Ứng ở lần kéo cuối (app-settings.json > effectsWindow.position = { x, y }). Chỉ đổi đúng key này, giữ nguyên alwaysOnTop và mọi key khác.
    // Việc kiểm tra vị trí có còn nằm trong màn hình đang cắm hay không do EffectsWindow.js lo.
    loadPosition: () => { const s = readSettingsFile(); return (s && s.effectsWindow && s.effectsWindow.position) || null; },
    savePosition: (pos) => {
        if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return false;
        const s = readSettingsFile() || {};
        const cur = s.effectsWindow && typeof s.effectsWindow === "object" && !Array.isArray(s.effectsWindow) ? s.effectsWindow : {};
        if (cur.position && cur.position.x === pos.x && cur.position.y === pos.y) return true; // không đổi => khỏi ghi file
        return writeSettingsFile({ ...s, effectsWindow: { ...cur, position: { x: pos.x, y: pos.y } } });
    }
});

ipcMain.on("effects-toggle", (event) => {
    try {
        if (!effectsWindow.isFromMain(event.sender)) return;
        effectsWindow.toggle();
    } catch (err) {
        console.error("effects-toggle lỗi:", err);
    }
});

ipcMain.on("effects-close", (event) => {
    try {
        if (!effectsWindow.isFromEffects(event.sender)) return;
        effectsWindow.close();
    } catch (err) {
        console.error("effects-close lỗi:", err);
    }
});

// Nút phát hiệu ứng: chỉ nhận từ cửa sổ hiệu ứng, chỉ 2 id hợp lệ, rồi chuyển sang cửa sổ menu
// (nơi SoundEffectEngine phát âm thanh với âm lượng của knob "Hiệu Ứng").
ipcMain.on("effects-play", (event, effectId) => {
    try {
        if (!effectsWindow.isFromEffects(event.sender)) return;
        if (effectId !== "CLAP" && effectId !== "LAUGH") return;
        if (!mainWin || mainWin.isDestroyed()) return;
        mainWin.webContents.send("effects-play", effectId);
    } catch (err) {
        console.error("effects-play lỗi:", err);
    }
});

// ================================
// HIDE-DAW-01 — "Công cụ và sửa lỗi" > Ẩn DAW xuống khay thông báo (system tray). Logic ở app/DawTray.js + core/integration/WindowHider.js.
// 3 kênh IPC MỚI, CHỈ nhận từ cửa sổ Setup. Chỉ ẨN/HIỆN cửa sổ DAW đang chạy (tiến trình KHÔNG bị tắt, vẫn nhận MIDI/audio). Không đụng Hidden-DAW launcher cũ.
// ================================
const { createDawTrayManager } = require("./DawTray");
const WindowHider = require("../core/integration/WindowHider");
let dawTrayMgr = null;
function getDawTray() {
    if (!dawTrayMgr) {
        dawTrayMgr = createDawTrayManager({
            Tray, Menu, nativeImage, readSettings: readSettingsFile, fs, windowHider: WindowHider, log: console.log,
            openMenu: () => { try { if (mainWin && !mainWin.isDestroyed()) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.show(); mainWin.focus(); } } catch (err) { console.error("openMenu lỗi:", err); } }, // A98: mục "Mở AUTO MENU AI" trên khay
            stateFile: path.join(app.getPath("userData"), "hidden-daw-state.json")
        });
    }
    return dawTrayMgr;
}
const fromSetupWindow = (event) => !!(setupWin && !setupWin.isDestroyed() && event.sender === setupWin.webContents);
const DENIED = { ok: false, state: "failed", message: "Không được phép" };
// A112 — "Mức sẵn sàng AI" (CHỈ ĐỌC): Setup hỏi main, main đọc vài nhãn chữ trên cửa sổ Menu chính bằng 1 đoạn script CỐ ĐỊNH (không nhận dữ liệu từ ngoài, không ghi/đổi gì, không gọi hàm của Menu).
const AI_READINESS_PROBE = "(function(){var g=function(i){var e=document.getElementById(i);return e?String(e.textContent||'').trim().slice(0,40):'';};return {src:g('aiSourceState'),key:g('currentKey'),bpm:g('currentBpm'),mod:g('modStatus')};})()";
ipcMain.handle("ai-readiness-snapshot", async (event) => {
    const EMPTY = { available: false };
    try {
        if (!fromSetupWindow(event) || !mainWin || mainWin.isDestroyed()) return EMPTY;
        const r = await Promise.race([mainWin.webContents.executeJavaScript(AI_READINESS_PROBE, false), new Promise((res) => setTimeout(() => res(null), 2000))]);
        return r && typeof r === "object" ? { available: true, src: String(r.src || ""), key: String(r.key || ""), bpm: String(r.bpm || ""), mod: String(r.mod || "") } : EMPTY;
    } catch (err) { return EMPTY; }
});
ipcMain.handle("tools-daw-status", (event) => new Promise((resolve) => {
    const EMPTY = { configured: false, exePath: "", hidden: false, trayVisible: false, running: null, state: "unknown" };
    try { if (!fromSetupWindow(event)) { resolve(EMPTY); return; } getDawTray().statusAsync((st) => { let sh = null; try { sh = getDawReadyWatcher().phase(); } catch (e2) { /* bỏ qua */ } resolve({ ...st, startHidden: sh }); }); } // A106: thêm startHidden = {phase, detail, pid} // A98: thêm running + state (not_running | visible | hidden)
    catch (err) { console.error("tools-daw-status lỗi:", err); resolve(EMPTY); }
}));
ipcMain.handle("tools-daw-hide", (event) => new Promise((resolve) => {
    try { getDawTray().note("tools-daw-hide", fromSetupWindow(event)); if (!fromSetupWindow(event)) { resolve(DENIED); return; } getDawTray().hide(resolve); } // A101: có vết khi lệnh tới main
    catch (err) { console.error("tools-daw-hide lỗi:", err); resolve({ ok: false, state: "failed", message: String((err && err.message) || err) }); }
}));
// ASIO-LINK-01 — Setup > Audio > thẻ "ASIO Link Pro": mở / khởi động lại ASIO Link Pro khi chọn sai driver hoặc mất tiếng.
// Chỉ cửa sổ Setup được gọi; đường dẫn lấy từ file cài đặt (asioLinkPath) chứ KHÔNG tin chuỗi renderer gửi lên. Không throw.
function __asioLinkRun(kind, event) {
    try {
        if (!fromSetupWindow(event)) return Promise.resolve(DENIED);
        const AsioLinkLauncher = require("../core/integration/AsioLinkLauncher");
        const st = readSettingsFile();
        const p = st && typeof st.asioLinkPath === "string" ? st.asioLinkPath : "";
        if (kind === "drivers") return AsioLinkLauncher.listDrivers(); // ASIO-LINK-05: liệt kê card ASIO trong máy cho ô chọn ở Setup
        if (kind === "pick") { // ASIO-LINK-04: bấm Pick driver -> chọn driver theo tên (setting asioDriverName, mặc định Focusrite USB) -> OK
            return AsioLinkLauncher.pickDriver(st && st.asioDriverName).then((r) => { console.log("[AsioLink] pick ->", r && r.ok ? "OK" : (r && r.reason), r && r.message); return r; });
        }
        if (kind === "autofix") { // ASIO-LINK-06: 1 nút tự sửa toàn bộ — mở bảng -> Pick driver -> OK -> tự bấm Retry hộp lỗi của DAW -> lặp tới khi hết lỗi
            return AsioLinkLauncher.autoFix(st && st.asioDriverName).then((r) => { console.log("[AsioLink] autofix ->", r && r.ok ? "OK" : (r && r.reason), r && r.message); return r; });
        }
        const run = kind === "restart" ? AsioLinkLauncher.restart(p, { showAfter: true }) // chạy lại xong tự bấm icon khay để hiện bảng
            : kind === "show" ? AsioLinkLauncher.showPanel() // ASIO-LINK-03: chỉ bấm chuột trái đúng icon BẢNG XANH ở khay (tooltip "...2.4.2.0 - Studio Pro.exe"); KHÔNG chạy chương trình, KHÔNG bấm icon Tool tím
            : AsioLinkLauncher.open(p);
        return run.then((r) => {
            console.log("[AsioLink] " + kind + " ->", r && r.ok ? "OK" : (r && r.reason), r && r.message);
            return r;
        });
    } catch (err) { console.error("asio-link lỗi (không ảnh hưởng app):", err); return Promise.resolve({ ok: false, reason: "error", message: String((err && err.message) || err) }); }
}
ipcMain.handle("asio-link-open", (event) => __asioLinkRun("open", event));
ipcMain.handle("asio-link-restart", (event) => __asioLinkRun("restart", event));
ipcMain.handle("asio-link-show", (event) => __asioLinkRun("show", event));
ipcMain.handle("asio-link-pick", (event) => __asioLinkRun("pick", event));
ipcMain.handle("asio-link-autofix", (event) => __asioLinkRun("autofix", event)); // ASIO-LINK-06
ipcMain.handle("asio-link-drivers", (event) => __asioLinkRun("drivers", event));
ipcMain.handle("tools-daw-show", (event) => new Promise((resolve) => {
    try { getDawTray().note("tools-daw-show", fromSetupWindow(event)); if (!fromSetupWindow(event)) { resolve(DENIED); return; } getDawTray().show(resolve); } // A101: có vết khi lệnh tới main
    catch (err) { console.error("tools-daw-show lỗi:", err); resolve({ ok: false, state: "failed", message: String((err && err.message) || err) }); }
}));
app.on("before-quit", () => { try { if (dawTrayMgr) dawTrayMgr.restoreOnQuit(); } catch (err) { console.error("restoreOnQuit lỗi:", err); } });
app.whenReady().then(() => { try { getDawTray().restoreTrayIfHidden(); } catch (err) { console.error("restoreTrayIfHidden lỗi:", err); } });
// A106 — Start Hidden: tự ẩn DAW SAU KHI DAW mở xong VST + project (xem core/integration/DawReadyWatcher.js). Chỉ chạy khi hiddenDaw.startHidden = true trong app-settings.json.
const DawReadyWatcher = require("../core/integration/DawReadyWatcher");
let dawReadyWatcher = null;
// A110 — nhật ký Start Hidden ghi CÙNG file với Ẩn/Hiện DAW (daw-hide-diagnostic.log cạnh app-settings.json) để người dùng gửi được; trước đó chỉ in ra console (không ai xem được).
function startHiddenLog(m) {
    try { console.log(m); fs.appendFileSync(path.join(app.getPath("userData"), "daw-hide-diagnostic.log"), new Date().toISOString() + " " + m + "\n", "utf8"); } catch (e) { /* bỏ qua */ }
}
function getDawReadyWatcher() {
    if (!dawReadyWatcher) {
        const dawExe = () => { try { const s = readSettingsFile() || {}; const a = typeof s.selectedDAWPath === "string" ? s.selectedDAWPath.trim() : ""; const b = s.startupPaths && typeof s.startupPaths.dawExecutable === "string" ? s.startupPaths.dawExecutable.trim() : ""; return a || b || ""; } catch (e) { return ""; } };
        dawReadyWatcher = DawReadyWatcher.createDawReadyWatcher(DawReadyWatcher.realDeps({
            windowHider: WindowHider, log: startHiddenLog, readSettings: readSettingsFile, getExe: dawExe,
            hide: (cb) => getDawTray().hide(cb), isHidden: () => !!getDawTray().status().hidden
        }));
    }
    return dawReadyWatcher;
}
app.whenReady().then(() => licenseReady).then(() => { if (!licenseManager.isLicensed()) return; /* LICENSE-01: chưa kích hoạt thì không tự ẩn DAW */ try { getDawReadyWatcher().start(); } catch (err) { console.error("DawReadyWatcher lỗi (bỏ qua):", err); } });
app.on("before-quit", () => { try { if (dawReadyWatcher) dawReadyWatcher.stop(); } catch (err) { /* bỏ qua */ } });

ipcMain.handle("effects-get-aot", (event) => {
    if (!effectsWindow.isFromEffects(event.sender)) return { ok: false, value: false, error: "Không được phép" };
    return effectsWindow.getAlwaysOnTop();
});

ipcMain.handle("effects-set-aot", (event, enabled) => {
    if (!effectsWindow.isFromEffects(event.sender)) return { ok: false, value: false, error: "Không được phép" };
    return effectsWindow.setAlwaysOnTop(enabled);
});

// ================================
// AI-VOICE-04 — BẢNG AI GIỌNG: cửa sổ riêng (chuột phải vào nút EXPAND để mở/đóng) điều khiển bộ đổi giọng AI
// (w-okada/Deiteris, chạy máy chủ nội bộ 127.0.0.1:18888). Logic ở core/integration/VoiceChangerClient.js + app/AiVoiceWindow.js.
// Cấu hình lưu ở app-settings.json > aiVoice (chỉ đổi đúng key này, giữ nguyên mọi key khác). Mỗi kênh chỉ nhận lệnh từ đúng cửa sổ:
// toggle <- Menu chính; mọi kênh còn lại <- chính Bảng AI. Lỗi ở đây không bao giờ làm Menu dừng.
// ================================
const AiVoice = require("../core/integration/VoiceChangerClient");
const AiVoiceInstaller = require("../core/integration/VoiceEngineInstaller");
const { createAiVoiceWindowManager } = require("./AiVoiceWindow");
const aiVoiceController = AiVoice.createController({ log: (m) => console.error(m) });
const aiVoiceEngineInstaller = AiVoiceInstaller.createInstaller({ log: (m) => console.error(m) });
const aiVoiceWindow = createAiVoiceWindowManager({
    BrowserWindow,
    screen,
    getMainWin: () => mainWin,
    preloadPath: path.join(__dirname, "preload.js"),
    htmlPath: path.join(__dirname, "..", "ui", "ai-voice.html"),
    onStateChange: () => {},
    loadPosition: () => { const s = readSettingsFile(); return (s && s.aiVoice && s.aiVoice.position) || null; },
    savePosition: (pos) => {
        if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return false;
        const s = readSettingsFile() || {};
        const cur = s.aiVoice && typeof s.aiVoice === "object" && !Array.isArray(s.aiVoice) ? s.aiVoice : {};
        if (cur.position && cur.position.x === pos.x && cur.position.y === pos.y) return true;
        return writeSettingsFile({ ...s, aiVoice: { ...cur, position: { x: pos.x, y: pos.y } } });
    }
});

function aiVoiceLoadConfig() {
    const s = readSettingsFile();
    return AiVoice.sanitizeConfig(s && s.aiVoice);
}
function aiVoiceSaveConfig(patch) {
    const s = readSettingsFile() || {};
    const cur = s.aiVoice && typeof s.aiVoice === "object" && !Array.isArray(s.aiVoice) ? s.aiVoice : {};
    const next = AiVoice.mergeConfig(cur, patch);
    const ok = writeSettingsFile({ ...s, aiVoice: { ...cur, ...next } }); // giữ nguyên position và các key khác
    return { ok, config: next };
}
// Nhận lệnh từ đúng 2 cửa sổ: Bảng AI (chuột phải EXPAND) và Cài đặt (tab AI). Cửa sổ khác bị từ chối.
function aiVoiceGuard(event) {
    if (aiVoiceWindow.isFromAi(event.sender)) return true;
    return !!(setupWin && !setupWin.isDestroyed() && event.sender === setupWin.webContents);
}
const AI_VOICE_DENIED = { ok: false, error: "Không được phép" };

ipcMain.on("ai-voice-toggle", (event) => {
    try {
        if (!aiVoiceWindow.isFromMain(event.sender)) return;
        aiVoiceWindow.toggle();
    } catch (err) { console.error("ai-voice-toggle lỗi:", err); }
});
ipcMain.on("ai-voice-close", (event) => {
    try {
        if (!aiVoiceGuard(event)) return;
        aiVoiceWindow.close();
    } catch (err) { console.error("ai-voice-close lỗi:", err); }
});
ipcMain.handle("ai-voice-get-config", (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    return { ok: true, config: aiVoiceLoadConfig() };
});
ipcMain.handle("ai-voice-save-config", (event, patch) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try { const r = aiVoiceSaveConfig(patch); return { ok: r.ok, config: r.config, error: r.ok ? undefined : "Không lưu được cài đặt." }; }
    catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.handle("ai-voice-status", async (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try { return await aiVoiceController.status(); } catch (err) { return { ok: true, up: false }; }
});
ipcMain.handle("ai-voice-connect", async (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try { return await aiVoiceController.connect(aiVoiceLoadConfig()); } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.handle("ai-voice-disconnect", async (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try { return await aiVoiceController.disconnect(); } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.handle("ai-voice-set-mode", async (event, mode) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        if (AiVoice.MODES.indexOf(mode) < 0) return { ok: false, error: "Chế độ không hợp lệ." };
        const saved = aiVoiceSaveConfig({ mode });
        const st = await aiVoiceController.status();
        if (!st.up || !st.audioRunning) return { ok: true, applied: false, config: saved.config };
        const r = await aiVoiceController.applyMode(mode, saved.config);
        return { ...r, applied: true, config: saved.config };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
// Đổi 1 thông số: tune | formant | index (của mẫu giọng đang chọn, cần mode male/female) hoặc outGain (chung, mode bỏ trống).
ipcMain.handle("ai-voice-set-param", async (event, mode, name, value) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        let saved;
        if (name === "outGain") {
            saved = aiVoiceSaveConfig({ outGain: value });
            const st = await aiVoiceController.status();
            if (!st.up) return { ok: true, applied: false, config: saved.config };
            const r = await aiVoiceController.setParam("outGain", saved.config.outGain);
            return { ...r, applied: true, config: saved.config };
        }
        const cur = aiVoiceLoadConfig();
        const pp = AiVoice.voiceParamPatch(cur, mode, name, value);
        if (!pp) return { ok: false, error: "Thông số không hợp lệ." };
        saved = aiVoiceSaveConfig(pp.patch);
        const st = await aiVoiceController.status();
        // chỉ gửi sang bộ đổi giọng khi giọng đó đang được dùng thật; chế độ khác thì chỉ lưu, lần chọn sau mới áp dụng
        if (!st.up || !st.audioRunning || saved.config.mode !== mode || st.passThrough) return { ok: true, applied: false, config: saved.config };
        const r = await aiVoiceController.setParam(name, pp.value);
        return { ...r, applied: true, config: saved.config };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
// Chọn 1 mẫu giọng trong danh sách của một giới => dùng luôn giới đó + mẫu đó.
ipcMain.handle("ai-voice-select-voice", async (event, mode, index) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        if (AiVoice.GENDERS.indexOf(mode) < 0) return { ok: false, error: "Chế độ không hợp lệ." };
        const cur = aiVoiceLoadConfig();
        if (!Number.isInteger(index) || index < 0 || index >= cur.voices[mode].length) return { ok: false, error: "Mẫu giọng không tồn tại." };
        const saved = aiVoiceSaveConfig({ mode, active: { [mode]: index } });
        const st = await aiVoiceController.status();
        if (!st.up || !st.audioRunning) return { ok: true, applied: false, config: saved.config };
        const r = await aiVoiceController.applyMode(mode, saved.config);
        return { ...r, applied: true, config: saved.config };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.handle("ai-voice-set-speed", async (event, speed) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        if (!Object.prototype.hasOwnProperty.call(AiVoice.SPEED_PRESETS, speed)) return { ok: false, error: "Tốc độ không hợp lệ." };
        const saved = aiVoiceSaveConfig({ speed });
        const st = await aiVoiceController.status();
        if (!st.up) return { ok: true, applied: false, config: saved.config };
        const r = await aiVoiceController.setSpeed(speed);
        return { ...r, applied: true, config: saved.config };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.handle("ai-voice-pick-exe", async (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        const win = BrowserWindow.fromWebContents(event.sender) || aiVoiceWindow.getWindow();
        const result = await dialog.showOpenDialog(win || undefined, { properties: ["openFile"], filters: [{ name: "Bộ đổi giọng (MMVCServerSIO.exe)", extensions: ["exe"] }] });
        if (result.canceled || !result.filePaths.length) return { ok: true, canceled: true };
        const v = AI_VOICE_VALID_EXE(result.filePaths[0]);
        if (!v.ok) return { ok: false, error: v.reason };
        const saved = aiVoiceSaveConfig({ exePath: v.path });
        return { ok: saved.ok, config: saved.config, error: saved.ok ? undefined : "Không lưu được đường dẫn." };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
function AI_VOICE_VALID_EXE(p) { return AiVoice.isValidExePath(p, fs); }
// Reset mẫu: danh sách mẫu giọng về mặc định; chế độ về Giọng thật (vì mọi mẫu đều chưa gán ô) và áp dụng ngay nếu đang chạy.
ipcMain.handle("ai-voice-reset-voices", async (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        const saved = aiVoiceSaveConfig({ ...AiVoice.resetVoicesPatch(), mode: "real" });
        const st = await aiVoiceController.status();
        if (!st.up || !st.audioRunning) return { ok: true, applied: false, config: saved.config };
        const r = await aiVoiceController.applyMode("real", saved.config);
        return { ...r, applied: true, config: saved.config };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
// Tự kết nối khi mở Menu (chỉ khi đã bật trong Cài đặt → AI và đã chọn file engine). Chạy nền, lỗi chỉ ghi log, không ảnh hưởng Menu.
app.whenReady().then(() => licenseReady).then(() => {
    if (!licenseManager.isLicensed()) return;
    setTimeout(() => {
        try {
            const cfg = aiVoiceLoadConfig();
            if (!AiVoice.shouldAutoConnect(cfg, fs)) return;
            aiVoiceController.connect(cfg).then((r) => { if (!r || !r.ok) console.error("AI-VOICE tự kết nối chưa được: " + ((r && r.error) || "")); }).catch((err) => console.error("AI-VOICE tự kết nối lỗi:", err));
        } catch (err) { console.error("AI-VOICE tự kết nối lỗi:", err); }
    }, 4000); // chờ Menu mở xong rồi mới khởi động engine
}).catch((err) => console.error("AI-VOICE tự kết nối lỗi:", err));
// Tự tải + cài bộ đổi giọng (bản chính thức, địa chỉ cố định trong VoiceEngineInstaller.js). Người dùng chọn thư mục; cài vào <thư mục>\\VoiceChanger.
ipcMain.handle("ai-voice-install-engine", async (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        if (aiVoiceEngineInstaller.isRunning()) return { ok: false, error: "Đang cài, vui lòng chờ." };
        const win = BrowserWindow.fromWebContents(event.sender) || undefined;
        const pick = await dialog.showOpenDialog(win, { title: "Chọn thư mục để cài bộ đổi giọng (cần khoảng 1,3 GB trống)", properties: ["openDirectory", "createDirectory"] });
        if (pick.canceled || !pick.filePaths.length) return { ok: true, canceled: true };
        const r = await aiVoiceEngineInstaller.install(pick.filePaths[0], (p) => { try { event.sender.send("ai-voice-install-progress", p); } catch (err) { /* cửa sổ đã đóng */ } });
        if (!r.ok) return r;
        const v = AI_VOICE_VALID_EXE(r.exePath);
        if (!v.ok) return { ok: false, error: v.reason };
        const saved = aiVoiceSaveConfig({ exePath: v.path });
        return { ok: saved.ok, exePath: v.path, alreadyInstalled: !!r.alreadyInstalled, config: saved.config, error: saved.ok ? undefined : "Đã cài nhưng không lưu được đường dẫn." };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.handle("ai-voice-install-cancel", (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try { return { ok: true, cancelled: aiVoiceEngineInstaller.cancel() }; } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
// Nạp giọng (.pth/.onnx/.safetensors + .index nếu có) vào ô trống của engine rồi gán ô đó cho mẫu giọng (gender, index).
ipcMain.handle("ai-voice-load-model", async (event, gender, index) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try {
        if (AiVoice.GENDERS.indexOf(gender) < 0) return { ok: false, error: "Chế độ không hợp lệ." };
        const cur = aiVoiceLoadConfig();
        if (!Number.isInteger(index) || index < 0 || index >= cur.voices[gender].length) return { ok: false, error: "Mẫu giọng không tồn tại." };
        const st = await aiVoiceController.status();
        if (!st.up) return { ok: false, error: "Bộ đổi giọng chưa chạy. Bấm KẾT NỐI trong Bảng AI (chuột phải nút EXPAND) rồi nạp giọng." };
        const win = BrowserWindow.fromWebContents(event.sender) || undefined;
        const pick = await dialog.showOpenDialog(win, {
            title: "Chọn file giọng (.pth / .onnx / .safetensors), có thể chọn kèm 1 file .index (giữ Ctrl để chọn 2 file)",
            properties: ["openFile", "multiSelections"],
            filters: [{ name: "Giọng RVC (.pth .onnx .safetensors .index)", extensions: ["pth", "onnx", "safetensors", "index"] }]
        });
        if (pick.canceled || !pick.filePaths.length) return { ok: true, canceled: true };
        const r = await aiVoiceController.loadModel(pick.filePaths);
        if (!r.ok) return r;
        const list = cur.voices[gender].map((v, i) => (i === index ? { ...v, slot: r.slot } : v));
        const saved = aiVoiceSaveConfig({ voices: { [gender]: list } });
        let applied = false;
        if (saved.config.mode === gender && saved.config.active[gender] === index && st.audioRunning) { await aiVoiceController.applyMode(gender, saved.config); applied = true; }
        return { ok: true, slot: r.slot, name: r.name, hasIndex: r.hasIndex, applied, config: saved.config };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.handle("ai-voice-open-web", async (event) => {
    if (!aiVoiceGuard(event)) return AI_VOICE_DENIED;
    try { await shell.openExternal("http://" + AiVoice.HOST + ":" + AiVoice.PORT + "/"); return { ok: true }; } // địa chỉ cố định, không nhận từ cửa sổ
    catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
// Thoát Menu: chỉ tắt đúng bộ đổi giọng do CHÍNH Menu đã mở (máy chủ người dùng tự mở thì để yên).
app.on("before-quit", () => { try { aiVoiceController.shutdown(); } catch (err) { console.error("ai-voice shutdown lỗi:", err); } });

// ================================
// THƯ VIỆN HIỆU ỨNG — danh sách nút của Bảng Hiệu Ứng (HIỆU ỨNG / NHẠC), chỉnh trong Cài đặt.
// Logic ở app/EffectsLibrary.js. Quyền: đọc danh sách <- menu / bảng hiệu ứng / cài đặt;
// sửa danh sách <- chỉ cửa sổ Cài đặt; phát/dừng <- chỉ bảng hiệu ứng (chuyển sang menu để phát).
// ================================
const { createEffectsLibrary } = require("./EffectsLibrary");
const { pathToFileURL } = require("url");
const effectsLibrary = createEffectsLibrary({
    fs: require("fs"),
    path,
    pathToFileURL,
    bundledDir: path.join(__dirname, "..", "ui", "assets", "effects"),
    userDir: app.getPath("userData")
});

function isEffectsLibReader(sender) {
    return !!sender && (
        (mainWin && !mainWin.isDestroyed() && sender === mainWin.webContents) ||
        (setupWin && !setupWin.isDestroyed() && sender === setupWin.webContents) ||
        effectsWindow.isFromEffects(sender)
    );
}

function broadcastEffectsLibrary() {
    const items = effectsLibrary.list();
    const targets = [mainWin && !mainWin.isDestroyed() ? mainWin.webContents : null, setupWin && !setupWin.isDestroyed() ? setupWin.webContents : null, effectsWindow.getWebContents()];
    for (const wc of targets) {
        try { if (wc && !wc.isDestroyed()) wc.send("effects-lib-changed", items); } catch (err) { console.error("effects-lib-changed lỗi:", err); }
    }
}

// DB-SYNC-01 — đồng bộ 2 chiều songs.json <-> Key Server. Tự chạy sau khi mở app (15 giây) rồi mỗi 10 phút (+ lượt nhanh mỗi 20 giây, DB-REALTIME-01); nút "Đồng bộ" trong Setup chạy ngay.
let __songDbSync = null;
function getSongDbSync() {
    if (!__songDbSync) {
        const { createSongDbServerSync } = require("../core/integration/SongDbServerSync");
        __songDbSync = createSongDbServerSync({
            keyServerSync,
            isEnabled: () => { const st = readSettingsFile(); return !(st && st.keyServerAutoSync === false); }
        });
    }
    return __songDbSync;
}
// DB-REALTIME-01 — lượt NHANH mỗi 20 giây (kéo + Key theo Server + kiểm xoá vài bài); lượt ĐẦY ĐỦ (có đẩy lên Server) giữ ở 15 giây sau khi mở app rồi mỗi 10 phút.
// Server là nguồn chuẩn: Key sửa trên Server -> Menu đổi theo, và nếu đó là bài ĐANG PHÁT thì làm tươi hiển thị ngay.
function refreshPlayingKeyAfterSync(r) {
    try {
        if (!r || !r.ok) return; // lượt đồng bộ lỗi/đang tắt/đang chạy -> không làm gì
        const cur = currentNowPlayingForSync;
        if (!cur || !cur.title || typeof refreshNowPlayingKey !== "function") return;
        const { normalizeTitle } = require("../core/integration/KeyServerSync");
        if (r && Array.isArray(r.updatedTitles) && r.updatedTitles.includes(normalizeTitle(cur.title))) { refreshNowPlayingKey(); return; }
        if (!cur.serverKey) return; // Key bài này không lấy từ Server -> không cần hỏi lại
        keyServerSync.lookup(cur.title, cur.artist || "", { force: true, durationSec: cur.durationSec || undefined }).then((res) => {
            const now = currentNowPlayingForSync;
            if (!res || !res.found || !res.key || !now || now.title !== cur.title || now.artist !== cur.artist) return;
            if (now.serverKey !== res.key) { now.serverKey = res.key; refreshNowPlayingKey(); }
        }).catch(() => {});
    } catch (e) { console.error("DB-REALTIME-01 làm tươi bài đang phát lỗi:", e); }
}
app.whenReady().then(() => licenseReady).then(() => {
    if (!licenseManager.isLicensed()) return; // LICENSE-01: chưa kích hoạt thì không tự đồng bộ Database
    const full = () => { getSongDbSync().run().then(refreshPlayingKeyAfterSync).catch((e) => console.error("DB-SYNC-01 tự đồng bộ lỗi:", e)); };
    const fast = () => { getSongDbSync().run({ light: true }).then(refreshPlayingKeyAfterSync).catch((e) => console.error("DB-REALTIME-01 đồng bộ nhanh lỗi:", e)); };
    setTimeout(full, 15000);
    const t = setInterval(full, 10 * 60 * 1000);
    if (t && t.unref) t.unref();
    const t2 = setInterval(fast, 20 * 1000);
    if (t2 && t2.unref) t2.unref();
});

// DB-SETUP-01 — Setup > Database: thống kê / nhập / xuất / dựng lại / xoá đệm. Chỉ cửa sổ Setup được gọi.
ipcMain.handle("song-db-op", async (event, op) => {
    try {
        if (!setupWin || setupWin.isDestroyed() || event.sender !== setupWin.webContents) return { ok: false, error: "Không được phép" };
        const Admin = require("../core/reference/SongDbAdmin");
        const type = op && op.type;
        if (type === "stats") return Object.assign(Admin.stats(), { sync: getSongDbSync().getLast(), syncing: getSongDbSync().isRunning() });
        if (type === "sync") return Object.assign({ ok: true }, await getSongDbSync().run());
        if (type === "clearCache") return Admin.clearCache();
        if (type === "rebuild") return Admin.rebuild();
        if (type === "import") {
            const picked = await dialog.showOpenDialog(setupWin, { properties: ["openFile"], filters: [{ name: "JSON", extensions: ["json"] }] });
            if (picked.canceled || !picked.filePaths.length) return { ok: true, canceled: true };
            let list;
            try { list = JSON.parse(fs.readFileSync(picked.filePaths[0], "utf-8")); }
            catch (err) { return { ok: false, error: "Không đọc được file (không phải JSON hợp lệ)." }; }
            return Admin.importSongs(list);
        }
        if (type === "export") {
            const saved = await dialog.showSaveDialog(setupWin, { defaultPath: "songs-export.json", filters: [{ name: "JSON", extensions: ["json"] }] });
            if (saved.canceled || !saved.filePath) return { ok: true, canceled: true };
            return Admin.exportSongs(saved.filePath);
        }
        return { ok: false, error: "Lệnh không hợp lệ" };
    } catch (err) {
        console.error("song-db-op lỗi:", err);
        return { ok: false, error: err.message || "Lỗi không xác định" };
    }
});

ipcMain.handle("effects-lib-get", (event) => {
    if (!isEffectsLibReader(event.sender)) return { ok: false, items: [], error: "Không được phép" };
    return { ok: true, items: effectsLibrary.list() };
});

ipcMain.handle("effects-lib-op", async (event, op) => {
    try {
        if (!setupWin || setupWin.isDestroyed() || event.sender !== setupWin.webContents) return { ok: false, error: "Không được phép" };
        if (!op || typeof op.type !== "string") return { ok: false, error: "Lệnh không hợp lệ" };
        let result;
        if (op.type === "rename") result = effectsLibrary.rename(op.id, op.name);
        else if (op.type === "move") result = effectsLibrary.move(op.id, op.group);
        else if (op.type === "remove") result = effectsLibrary.remove(op.id);
        else if (op.type === "reset") result = effectsLibrary.reset();
        else if (op.type === "replace" || op.type === "add") {
            const picked = await dialog.showOpenDialog(setupWin, {
                title: op.type === "add" ? "Chọn file âm thanh để thêm" : "Chọn file âm thanh thay thế",
                properties: op.type === "add" ? ["openFile", "multiSelections"] : ["openFile"],
                filters: [{ name: "Âm thanh", extensions: ["mp3", "wav", "ogg", "m4a"] }]
            });
            if (picked.canceled || !picked.filePaths.length) return { ok: true, canceled: true };
            if (op.type === "replace") {
                result = effectsLibrary.replaceFile(op.id, picked.filePaths[0]);
            } else {
                result = { ok: true };
                for (const fp of picked.filePaths) {
                    const base = path.basename(fp, path.extname(fp));
                    const r = effectsLibrary.add(op.group, base, fp);
                    if (!r.ok) { result = r; break; }
                }
            }
        } else return { ok: false, error: "Lệnh không hợp lệ" };
        if (result && result.ok) broadcastEffectsLibrary();
        return result;
    } catch (err) {
        console.error("effects-lib-op lỗi:", err);
        return { ok: false, error: String((err && err.message) || err) };
    }
});

ipcMain.on("effects-lib-play", (event, id) => {
    try {
        if (!effectsWindow.isFromEffects(event.sender)) return;
        if (typeof id !== "string" || !effectsLibrary.find(id)) return;
        if (!mainWin || mainWin.isDestroyed()) return;
        mainWin.webContents.send("effects-lib-play", id);
    } catch (err) {
        console.error("effects-lib-play lỗi:", err);
    }
});

ipcMain.on("effects-lib-stop", (event) => {
    try {
        if (!effectsWindow.isFromEffects(event.sender)) return;
        if (!mainWin || mainWin.isDestroyed()) return;
        mainWin.webContents.send("effects-lib-stop");
    } catch (err) {
        console.error("effects-lib-stop lỗi:", err);
    }
});

// Nút EDIT trong Bảng Hiệu Ứng -> mở Cài đặt, nhảy thẳng tới mục "Hiệu Ứng".
ipcMain.on("effects-open-editor", (event) => {
    try {
        if (!effectsWindow.isFromEffects(event.sender)) return;
        if (!setupWin || setupWin.isDestroyed()) createSetupWindow();
        const sendGoto = () => { try { setupWin.webContents.send("setup-goto-panel", "panel-effects"); } catch (err) { console.error("setup-goto-panel lỗi:", err); } };
        setupWin.show();
        setupWin.focus();
        if (setupWin.webContents.isLoading()) setupWin.webContents.once("did-finish-load", () => setTimeout(sendGoto, 300));
        else sendGoto();
    } catch (err) {
        console.error("effects-open-editor lỗi:", err);
    }
});

// ================================
// LẤY TỌA ĐỘ: dùng AutoHotkey v2 (di chuột thật tới vị trí + nhấn F8)
// Không che màn hình, hoạt động đúng trên cả nhiều màn hình vì MouseGetPos
// của AHK tự tính theo toàn bộ desktop ảo (ghép tất cả các màn hình).
// ================================
const CAPTURE_POINT_COUNTS = {
    autokey1: 2,
    autokey2: 2,
    autotunekey: 1,
    chromatic: 2
};

const AHK_PATH_CANDIDATES = [
    "C:\\Program Files\\AutoHotkey\\v2\\AutoHotkey64.exe",
    "C:\\Program Files\\AutoHotkey\\v2\\AutoHotkey32.exe",
    "C:\\Program Files (x86)\\AutoHotkey\\v2\\AutoHotkey64.exe",
    "C:\\Program Files\\AutoHotkey\\AutoHotkey64.exe",
    "C:\\Program Files\\AutoHotkey\\AutoHotkey.exe",
    "C:\\Program Files\\AutoHotkeyU64\\AutoHotkeyU64.exe"
];

function findAhkExecutable() {
    for (const candidate of AHK_PATH_CANDIDATES) {
        try {
            if (candidate && fs.existsSync(candidate)) {
                return candidate;
            }
        } catch {
            // thử candidate tiếp theo
        }
    }
    return null;
}

ipcMain.handle("find-ahk-path", () => findAhkExecutable());

function runAhkCapture(totalPoints, ahkExePath, screenMode) { // screenMode=true: toạ độ TUYỆT ĐỐI trên màn hình (SILENT-CLICK-01); mặc định giữ nguyên cách cũ
    return new Promise((resolve, reject) => {
        const scriptPath = RuntimePaths.unpackedPath(path.join(__dirname, "..", "ahk", "AHK.ahk")); // EXE-PROTECT-01
        const outputFile = path.join(getDownloadTempDir(), `capture_${Date.now()}.txt`);
        const cancelFile = outputFile + ".cancelled";

        try { fs.unlinkSync(outputFile); } catch {}
        try { fs.unlinkSync(cancelFile); } catch {}

        execFile(ahkExePath, [scriptPath, String(totalPoints), outputFile].concat(screenMode ? ["screen"] : []), (err) => {
            if (fs.existsSync(cancelFile)) {
                try { fs.unlinkSync(cancelFile); } catch {}
                reject(new Error("Bạn đã huỷ lấy tọa độ (nhấn ESC)."));
                return;
            }

            if (err) {
                reject(new Error("Không chạy được AutoHotkey: " + err.message));
                return;
            }

            if (!fs.existsSync(outputFile)) {
                reject(new Error("AutoHotkey không trả về tọa độ nào (script có thể đã bị đóng giữa chừng)."));
                return;
            }

            try {
                const raw = fs.readFileSync(outputFile, "utf-8").trim();
                const lines = raw.split(/\r?\n/).filter(Boolean);
                const points = lines.map((line) => {
                    const [x, y] = line.split(",").map(Number);
                    return { x, y };
                });

                try { fs.unlinkSync(outputFile); } catch {}

                if (points.length < totalPoints) {
                    reject(new Error("Số điểm nhận được không đủ (" + points.length + "/" + totalPoints + ")."));
                    return;
                }

                resolve(points);
            } catch (parseErr) {
                reject(new Error("Không đọc được kết quả tọa độ: " + parseErr.message));
            }
        });
    });
}

ipcMain.handle("setup-capture", async (event, { name, points }) => {
    const totalPoints = points || CAPTURE_POINT_COUNTS[name] || 1;

    const saved = readSettingsFile();
    let ahkExePath = saved?.ahkExePath;
    if (!ahkExePath || !fs.existsSync(ahkExePath)) {
        ahkExePath = findAhkExecutable();
    }

    if (!ahkExePath) {
        throw new Error('Không tìm thấy AutoHotkey v2 trên máy. Vào Setup > "Chọn đường dẫn AutoHotkey" để trỏ tay tới file AutoHotkey64.exe.');
    }

    // SILENT-CLICK-01: Auto-Key 1/2 lấy toạ độ TUYỆT ĐỐI trên màn hình (bấm ngầm cần toạ độ màn hình; cách cũ là toạ độ theo cửa sổ đang active nên bị lệch khi cửa sổ đổi chỗ).
    const isAk = name === "autokey1" || name === "autokey2";
    let captured = await runAhkCapture(totalPoints, ahkExePath, isAk);
    if (isAk) { // AUTOKEY-WINANCHOR-05: gắn thêm vị trí TƯƠNG ĐỐI trong cửa sổ plugin Auto-Key (kéo cửa sổ đi đâu cũng bấm đúng); không gắn được thì giữ toạ độ màn hình như cũ
        try { const sc = require("./silentClick"); captured = await Promise.all(captured.map((q) => sc.anchorPoint(q))); } catch (e) { /* giữ nguyên toạ độ màn hình */ }
    }
    return totalPoints === 1 ? captured[0] : captured;
});

// ================================
// CLICK THẬT LÚC RUNTIME (dùng tọa độ đã capture ở Setup)
// Tách riêng với runAhkCapture: cái đó chỉ dùng lúc THIẾT LẬP để LẤY tọa độ,
// còn hàm này dùng lúc VẬN HÀNH THẬT để CLICK vào tọa độ đã lưu, mỗi khi
// Command Router không tìm được đường MIDI cho hành động đó.
// ================================
function runAhkClick(x, y, ahkExePath) {
    return new Promise((resolve, reject) => {
        const scriptPath = RuntimePaths.unpackedPath(path.join(__dirname, "..", "ahk", "click.ahk")); // EXE-PROTECT-01
        execFile(ahkExePath, [scriptPath, String(x), String(y)], (err) => {
            if (err) {
                reject(new Error("Không click được qua AutoHotkey: " + err.message));
                return;
            }
            resolve();
        });
    });
}

// SILENT-CLICK-01 — bấm ngầm (KHÔNG di chuyển con trỏ chuột) vào toạ độ đã lưu; dùng cho Auto-Key.
ipcMain.handle("click-at-point-silent", async (event, point) => {
    const r = await require("./silentClick").silentClickPoint(point); // AUTOKEY-WINANCHOR-05: có anchor -> bấm theo vị trí cửa sổ hiện tại; không có -> toạ độ màn hình như cũ
    try { openBundleLog("bấm ngầm (" + (point && point.x) + "," + (point && point.y) + (point && point.anchor ? ", neo=" + point.anchor + " rx=" + point.rx + " ry=" + point.ry : "") + "): " + JSON.stringify(r)); } catch (e) { /* log không bắt buộc */ }
    return r;
});

ipcMain.handle("click-at-point", async (event, { x, y }) => {
    if (typeof x !== "number" || typeof y !== "number") {
        return { ok: false, detail: "Thiếu toạ độ x/y hợp lệ" };
    }

    const saved = readSettingsFile();
    let ahkExePath = saved?.ahkExePath;
    if (!ahkExePath || !fs.existsSync(ahkExePath)) {
        ahkExePath = findAhkExecutable();
    }

    if (!ahkExePath) {
        return { ok: false, detail: 'Không tìm thấy AutoHotkey v2. Vào Setup > "Chọn đường dẫn AutoHotkey".' };
    }

    try {
        await runAhkClick(x, y, ahkExePath);
        return { ok: true };
    } catch (err) {
        return { ok: false, detail: err.message };
    }
});

// ================================
// TẢI FILE TỪ GOOGLE DRIVE + TỰ MỞ TRÌNH CÀI ĐẶT
// ================================
function mergeCookies(oldCookies, setCookieHeaders) {
    if (!setCookieHeaders) return oldCookies;
    const newPairs = setCookieHeaders.map((c) => c.split(";")[0]).join("; ");
    return oldCookies ? `${oldCookies}; ${newPairs}` : newPairs;
}

function extractDriveFileId(url) {
    const m = url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    return m ? m[1] : null;
}

// Tải 1 file công khai từ Google Drive, tự xử lý trang "xác nhận virus scan" của file lớn.
function downloadFromUrl(url, destPath, cookies = "") {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: cookies ? { Cookie: cookies } : {} }, (res) => {
            // Chuyển hướng
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                const newCookies = mergeCookies(cookies, res.headers["set-cookie"]);
                res.resume();
                downloadFromUrl(res.headers.location, destPath, newCookies).then(resolve).catch(reject);
                return;
            }

            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error("Tải file thất bại, mã lỗi HTTP " + res.statusCode));
                return;
            }

            const contentType = res.headers["content-type"] || "";

            // Google Drive trả về trang HTML xác nhận thay vì file thật (thường với file lớn)
            if (contentType.includes("text/html")) {
                let html = "";
                res.on("data", (chunk) => (html += chunk));
                res.on("end", async () => {
                    const confirmMatch = html.match(/confirm=([0-9A-Za-z_]+)/);
                    const idMatch = url.match(/id=([a-zA-Z0-9_-]+)/);

                    if (confirmMatch && idMatch) {
                        const confirmUrl = `https://drive.google.com/uc?export=download&confirm=${confirmMatch[1]}&id=${idMatch[1]}`;
                        try {
                            await downloadFromUrl(confirmUrl, destPath, mergeCookies(cookies, res.headers["set-cookie"]));
                            resolve();
                        } catch (err) {
                            reject(err);
                        }
                    } else {
                        reject(new Error("Không lấy được file thật từ Google Drive (link sai, hết quyền truy cập công khai, hoặc Google đổi định dạng trang xác nhận)."));
                    }
                });
                return;
            }

            const fileStream = fs.createWriteStream(destPath);
            res.pipe(fileStream);
            fileStream.on("finish", () => fileStream.close());
            fileStream.on("close", () => resolve());
            fileStream.on("error", reject);
        });

        req.on("error", reject);
    });
}

function getDownloadTempDir() {
    const dir = path.join(os.tmpdir(), "automenu-downloads");
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
}

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Sau khi tải xong, Windows Defender/Antivirus có thể khoá file vài giây để quét virus
// trước khi cho phép mở -> thử mở lại vài lần có độ trễ thay vì báo lỗi ngay lần đầu.
async function openPathWithRetry(filePath, retries = 4, delayMs = 1200) {
    let lastErr = "";
    for (let i = 0; i < retries; i++) {
        const err = await shell.openPath(filePath);
        if (!err) {
            return null; // mở thành công
        }
        lastErr = err;
        if (i < retries - 1) {
            await delay(delayMs);
        }
    }
    return lastErr;
}

// ================================
// HỖ TRỢ TẢI TỪ MEGA.NZ (file mã hoá phía client, cần thư viện megajs)
// ================================
function isMegaUrl(url) {
    return /mega\.nz\//i.test(url);
}

function isGoogleDriveUrl(url) {
    return /drive\.google\.com\//i.test(url);
}

function getMegaFileClass() {
    try {
        return require("megajs").File;
    } catch (err) {
        return null;
    }
}

function downloadFromMega(url, destPath) {
    return new Promise((resolve, reject) => {
        const File = getMegaFileClass();
        if (!File) {
            reject(new Error('Thiếu thư viện "megajs". Mở Terminal tại thư mục dự án, chạy: npm install megajs, rồi khởi động lại app.'));
            return;
        }

        try {
            const file = File.fromURL(url);
            file.loadAttributes((err) => {
                if (err) {
                    reject(new Error("Không tải được thông tin file từ Mega (link sai hoặc file đã bị xoá): " + err.message));
                    return;
                }

                const readStream = file.download();
                const writeStream = fs.createWriteStream(destPath);

                readStream.pipe(writeStream);
                writeStream.on("close", () => resolve());
                writeStream.on("error", reject);
                readStream.on("error", reject);
            });
        } catch (err) {
            reject(err);
        }
    });
}

// Tự nhận diện Mega / Google Drive / link tải trực tiếp thường, rồi tải bằng đúng cách tương ứng
async function downloadAnyUrl(url, destPath) {
    if (isMegaUrl(url)) {
        return downloadFromMega(url, destPath);
    }

    if (isGoogleDriveUrl(url)) {
        const fileId = extractDriveFileId(url);
        if (!fileId) {
            throw new Error("Không nhận diện được link Google Drive (cần là link file, không phải link folder).");
        }
        const driveUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;
        return downloadFromUrl(driveUrl, destPath);
    }

    // Link tải trực tiếp thông thường (không phải Mega/Drive)
    return downloadFromUrl(url, destPath);
}

// RA-SOAT-BAO-MAT-02: chỉ cho mở link http(s) thật — phòng ngừa (hiện tại mọi nơi gọi tới đều
// dùng link cố định có sẵn trong code, nên không đổi gì với cách dùng hiện tại).
function isHttpUrl(u) {
    try { return /^https?:$/i.test(new URL(String(u || "")).protocol); } catch (e) { return false; }
}
// RA-SOAT-BAO-MAT-02: lọc label chỉ còn chữ/số/-/_ trước khi dùng làm tên file installer —
// phòng ngừa path traversal nếu sau này label không còn là chuỗi cố định trong code nữa.
function safeInstallerLabel(label) {
    const s = String(label || "installer").replace(/[^A-Za-z0-9_-]/g, "");
    return s || "installer";
}

// Tải 1 file (Mega hoặc Google Drive) rồi tự mở file cài đặt lên
ipcMain.handle("download-and-install", async (event, { url, label }) => {
    try {
        if (!isHttpUrl(url)) {
            return { success: false, error: "Link tải không hợp lệ (chỉ chấp nhận link http/https)." };
        }
        const destPath = path.join(getDownloadTempDir(), `${safeInstallerLabel(label)}.exe`);

        await downloadAnyUrl(url, destPath);

        const openErr = await openPathWithRetry(destPath);
        if (openErr) {
            return { success: false, error: "Tải xong nhưng không mở được trình cài đặt (có thể do Antivirus đang khoá file): " + openErr, path: destPath };
        }

        return { success: true, path: destPath };
    } catch (err) {
        return { success: false, error: err.message };
    }
});

// Tải trình cài đặt Brave chính chủ rồi tự mở lên
// Mở 1 URL bất kỳ bằng trình duyệt mặc định (dùng cho các trang tải không có link trực tiếp ổn định)
ipcMain.handle("open-external-url", async (event, url) => {
    try {
        // RA-SOAT-BAO-MAT-02: chỉ cho mở link http(s) thật, không cho mở file://, javascript:, hay
        // giao thức ứng dụng khác — phòng ngừa (mọi nơi gọi tới hiện tại đều dùng link http(s) cố định).
        if (!isHttpUrl(url)) return false;
        await shell.openExternal(url);
        return true;
    } catch (err) {
        console.error("open-external-url lỗi:", err);
        return false;
    }
});

ipcMain.handle("download-brave", async () => {
    try {
        const destPath = path.join(getDownloadTempDir(), "BraveBrowserSetup.exe");

        // Link tải trực tiếp chính thức của Brave cho Windows
        await downloadFromUrl("https://referrals.brave.com/latest/BraveBrowserSetup.exe", destPath);

        const openErr = await openPathWithRetry(destPath);
        if (openErr) {
            return { success: false, error: "Tải xong nhưng không mở được trình cài đặt (có thể do Antivirus đang khoá file): " + openErr, path: destPath };
        }

        return { success: true, path: destPath };
    } catch (err) {
        return { success: false, error: err.message };
    }
});

// Tải trình cài đặt AutoHotkey v2 chính chủ rồi tự mở lên (dùng cho tính năng Lấy tọa độ)
ipcMain.handle("download-ahk", async () => {
    try {
        const destPath = path.join(getDownloadTempDir(), "AutoHotkeyV2Setup.exe");

        // Link tải trực tiếp chính thức từ autohotkey.com (luôn là bản v2 mới nhất)
        await downloadFromUrl("https://www.autohotkey.com/download/ahk-v2.exe", destPath);

        const openErr = await openPathWithRetry(destPath);
        if (openErr) {
            return { success: false, error: "Tải xong nhưng không mở được trình cài đặt (có thể do Antivirus đang khoá file): " + openErr, path: destPath };
        }

        return { success: true, path: destPath };
    } catch (err) {
        return { success: false, error: err.message };
    }
});

// ================================
// VST2: tải file .zip từ Google Drive rồi giải nén vào C:\Program Files\VstPlugins
// (thư mục hệ thống -> cần quyền Admin, tự bật UAC lúc giải nén)
// ================================
const VST2_TARGET_DIR = "C:\\Program Files\\VstPlugins";

function extractZipElevated(zipPath, destDir) {
    return new Promise((resolve, reject) => {
        const scriptPath = path.join(getDownloadTempDir(), "extract-vst2.ps1");
        const scriptContent =
            `New-Item -ItemType Directory -Force -Path "${destDir}" | Out-Null\r\n` +
            `Expand-Archive -Path "${zipPath}" -DestinationPath "${destDir}" -Force`;

        fs.writeFileSync(scriptPath, scriptContent, "utf-8");

        const launcher =
            `Start-Process powershell -Verb RunAs -Wait -ArgumentList ` +
            `'-NoProfile -ExecutionPolicy Bypass -File "${scriptPath}"'`;

        execFile("powershell.exe", ["-NoProfile", "-Command", launcher], (err) => {
            if (err) {
                reject(err);
            } else {
                resolve();
            }
        });
    });
}

ipcMain.handle("download-vst2", async (event, url) => {
    try {
        const zipPath = path.join(getDownloadTempDir(), "VST2Plugins.zip");

        await downloadAnyUrl(url, zipPath);

        try {
            await extractZipElevated(zipPath, VST2_TARGET_DIR);
        } catch (err) {
            return {
                success: false,
                error: "Giải nén vào " + VST2_TARGET_DIR + " thất bại (có thể bạn đã bấm Không ở popup xin quyền Admin, hoặc lỗi khác): " + err.message
            };
        }

        return { success: true, path: VST2_TARGET_DIR };
    } catch (err) {
        return { success: false, error: err.message };
    }
});

// ================================
// TỰ ĐỘNG DÒ ĐƯỜNG DẪN TRÌNH DUYỆT (các vị trí cài đặt phổ biến trên Windows)
// ================================
const BROWSER_PATH_CANDIDATES = {
    "Chrome": [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe")
    ],
    "Brave": [
        "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
        "C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
        path.join(process.env.LOCALAPPDATA || "", "BraveSoftware\\Brave-Browser\\Application\\brave.exe")
    ],
    "Cốc Cốc": [
        "C:\\Program Files\\CocCoc\\Browser\\Application\\browser.exe",
        "C:\\Program Files (x86)\\CocCoc\\Browser\\Application\\browser.exe",
        path.join(process.env.LOCALAPPDATA || "", "CocCoc\\Browser\\Application\\browser.exe")
    ]
};

ipcMain.handle("find-browser-path", (event, browserName) => {
    const candidates = BROWSER_PATH_CANDIDATES[browserName] || [];

    for (const candidate of candidates) {
        try {
            if (candidate && fs.existsSync(candidate)) {
                return candidate;
            }
        } catch {
            // bỏ qua, thử candidate tiếp theo
        }
    }

    return null;
});

// TASK B30.2 — re-validate 1 đường dẫn file bất kỳ CÒN TỒN TẠI THẬT trên đĩa hay không, dùng lại
// đúng fs.existsSync() đã dùng khắp file này (không thêm dependency mới). Trước đây renderer
// KHÔNG có cách nào tự kiểm tra việc này (chỉ main process có quyền truy cập filesystem), khiến
// selectedBrowserPath không bao giờ được re-validate sau khi lưu — xem B29/B30.2.
ipcMain.handle("check-path-exists", (event, filePath) => {
    try {
        return !!filePath && fs.existsSync(filePath);
    } catch {
        return false;
    }
});

// TASK A55 — Startup & Paths: phân biệt "path tồn tại nhưng là thư mục" với "path tồn tại và
// là file thật" — checkPathExists (trên) không phân biệt được 2 trường hợp này, mà đặc tả A55
// yêu cầu DAW Executable Path PHẢI là file, không được là thư mục. Không launch/execute file
// trong handler này — chỉ fs.statSync() để đọc metadata.
ipcMain.handle("check-path-is-file", (event, filePath) => {
    try {
        if (!filePath) return null; // rỗng -> không phải lỗi, để renderer tự hiểu là "chưa cấu hình"
        if (!fs.existsSync(filePath)) return false;
        return fs.statSync(filePath).isFile();
    } catch {
        return false;
    }
});

// Kênh ĐỒNG BỘ (sendSync) để appSettings.js giữ nguyên API get/set đồng bộ như trước,
// chỉ đổi nơi lưu trữ thực sự từ localStorage (bị cô lập theo cửa sổ) sang 1 file dùng chung.
ipcMain.on("load-settings-sync", (event) => {
    event.returnValue = readSettingsFile();
});

ipcMain.on("save-settings-sync", (event, data) => {
    event.returnValue = writeSettingsFile(data);
});

ipcMain.handle("select-file", async (event, options = {}) => {
    const result = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: options.filters || [{ name: "All Files", extensions: ["*"] }]
    });

    if (result.canceled || !result.filePaths.length) {
        return null;
    }

    return result.filePaths[0];
});

ipcMain.handle("export-backup", async (event, data) => {
    const result = await dialog.showSaveDialog({
        defaultPath: "automenu-backup.json",
        filters: [{ name: "JSON", extensions: ["json"] }]
    });

    if (result.canceled || !result.filePath) {
        return null;
    }

    fs.writeFileSync(result.filePath, JSON.stringify(data, null, 2), "utf-8");
    return result.filePath;
});

ipcMain.handle("import-backup", async () => {
    const result = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: [{ name: "JSON", extensions: ["json"] }]
    });

    if (result.canceled || !result.filePaths.length) {
        return null;
    }

    try {
        const raw = fs.readFileSync(result.filePaths[0], "utf-8");
        return JSON.parse(raw);
    } catch (err) {
        console.error("import-backup: không đọc/parse được file:", err);
        return null;
    }
});

// ================================
// MỞ KÈM PROJECT / YOUTUBE
// ================================
function buildCopyPath(originalPath) {
    const dir = path.dirname(originalPath);
    const ext = path.extname(originalPath);
    const base = path.basename(originalPath, ext);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return path.join(dir, `${base}_copy_${stamp}${ext}`);
}

// ================================
// A108 — Mở Youtube/URL bền vững (xem handler "open-project-bundle" bên dưới). Mỗi cách trả {ok, detail}; dừng ở cách đầu tiên ok.
// ================================
// COMPANION-01 — nhớ phiên "Menu đã mở YouTube" để KHÔNG mở lại YouTube khi mở lại Menu; đóng DAW/YouTube cùng Menu (tuỳ chọn).
const Companion = require("./companion");
function companionRun(cmd, args, opt) {
    return new Promise((resolve) => {
        require("child_process").execFile(cmd, args, { windowsHide: true, timeout: (opt && opt.timeoutMs) || 15000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
            resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: String(stdout || "") });
        });
    });
}

const OPEN_BUNDLE_LOG = () => path.join(app.getPath("userData"), "open-bundle.log");
function openBundleLog(m) {
    try { console.log("[OpenBundle] " + m); fs.appendFileSync(OPEN_BUNDLE_LOG(), new Date().toISOString() + " " + m + "\n", "utf8"); } catch (e) { /* bỏ qua */ }
}
let __menuElevated = null;
function menuIsElevated() {
    if (__menuElevated === null) { try { __menuElevated = process.platform === "win32" && require("./Elevation").isElevated(); } catch (e) { __menuElevated = false; } }
    return __menuElevated;
}
// Chạy 1 lệnh tách rời (detached). ok = không lỗi spawn VÀ (thoát mã 0 trong 2 s, hoặc vẫn đang chạy sau 2 s). anyExit: coi mọi mã thoát là ok (explorer.exe hay trả 1 dù đã mở).
function spawnOpen(cmd, args, o) {
    return new Promise((resolve) => {
        let done = false; const fin = (r) => { if (done) return; done = true; resolve(r); };
        try {
            const ch = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: !!(o && o.hide), windowsVerbatimArguments: !!(o && o.verbatim) });
            ch.on("error", (e) => fin({ ok: false, detail: "lỗi spawn: " + e.message }));
            ch.on("exit", (code) => fin({ ok: code === 0 || !!(o && o.anyExit), detail: "thoát mã " + code }));
            setTimeout(() => { try { ch.unref(); } catch (e) { /* bỏ qua */ } fin({ ok: true, detail: "vẫn đang chạy sau 2 s" }); }, 2000);
        } catch (e) { fin({ ok: false, detail: "ngoại lệ: " + e.message }); }
    });
}
// A118 — Mở Youtube dạng PWA (cửa sổ app, không thanh tab/địa chỉ) bằng ĐÚNG trình duyệt đã chọn.
// Chromium (Chrome/Edge/Brave/Vivaldi/Opera/Chromium/Yandex) hỗ trợ --app=URL (nếu đã cài PWA Youtube thì mở đúng cửa sổ app đó).
// Firefox/Safari... không hỗ trợ => trả null (mở tab thường như cũ).
function chromiumAppFlag(browserPath, url) {
    const exe = String(browserPath || "").split(/[\\/]/).pop().toLowerCase();
    return /^(chrome|msedge|brave|vivaldi|opera|opera_gx|chromium|yandex|browser|coccoc|thorium)(\.exe)?$/.test(exe) ? "--app=" + url : null;
}
async function openYoutubeRobust(url, browserPath, asApp) {
    const elevated = menuIsElevated();
    const haveBrowser = !!(browserPath && fs.existsSync(browserPath));
    openBundleLog("MỞ YOUTUBE url=" + url + " trìnhDuyệt=" + (browserPath || "(mặc định)") + " tồnTại=" + haveBrowser + " MenuAdministrator=" + elevated);
    const attempts = [];
    if (haveBrowser) {
        // Menu quyền cao => hạ xuống quyền thường (runas /trustlevel) để trình duyệt mở được như người dùng bình thường.
        const appFlag = asApp === false ? null : chromiumAppFlag(browserPath, url);
        if (appFlag) {
            if (elevated) attempts.push(["PWA (cửa sổ app) bằng trình duyệt đã chọn (hạ quyền)", () => spawnOpen("runas", ["/trustlevel:0x20000", '"\\"' + browserPath + '\\" ' + appFlag + '"'], { verbatim: true, hide: true })]);
            attempts.push(["PWA (cửa sổ app) bằng trình duyệt đã chọn", () => spawnOpen(browserPath, [appFlag], {})]);
        }
        if (elevated) attempts.push(["trình duyệt đã chọn (hạ quyền)", () => spawnOpen("runas", ["/trustlevel:0x20000", '"\\"' + browserPath + '\\" ' + url + '"'], { verbatim: true, hide: true })]);
        attempts.push(["trình duyệt đã chọn", () => spawnOpen(browserPath, [url], {})]);
    }
    const viaExplorer = ["explorer.exe mở URL", () => spawnOpen("explorer.exe", [url], { anyExit: true })];
    const viaShell = ["shell.openExternal", async () => { try { await shell.openExternal(url); return { ok: true, detail: "đã gọi" }; } catch (e) { return { ok: false, detail: e.message }; } }];
    if (elevated) attempts.push(viaExplorer, viaShell); else attempts.push(viaShell, viaExplorer);
    const tried = [];
    for (const [name, fn] of attempts) {
        let r; try { r = await fn(); } catch (e) { r = { ok: false, detail: "ngoại lệ: " + e.message }; }
        tried.push(name + (r.ok ? " ✓" : " ✗"));
        openBundleLog("  thử [" + name + "] => " + (r.ok ? "OK" : "LỖI") + " — " + r.detail);
        if (r.ok) return { ok: true, via: name, tried };
    }
    return { ok: false, via: null, tried };
}

// PROJECT-LOCK-02 — Khóa cứng chặn cả việc DAW MỞ file Pj ("Bạn không có cấp phép để mở tệp này"). Khi Menu mở Pj cho người dùng:
//   mở khóa tạm -> giao Pj cho DAW -> đợi DAW nạp xong (tiêu đề cửa sổ có tên Pj) -> KHÓA CỨNG LẠI. Không tạo bản copy.
// An toàn: luôn khóa lại (hết hạn ~90 giây cũng khóa); Menu tắt giữa chừng -> khóa lại trước khi thoát; Menu bị tắt đột ngột -> lần khởi động sau tự khóa lại.
let __tempUnlockedPath = null;
function relockAfterOpen(projectPath, dawPath) {
    (async () => {
        try {
            const w = await Companion.waitProjectLoaded({ exe: Companion.exeOf(dawPath), projectPath, run: companionRun });
            openBundleLog("PROJECT-LOCK-02: " + (w.loaded ? "DAW đã nạp Pj" : "hết hạn chờ, chưa thấy tên Pj trên cửa sổ DAW") + " (" + w.waitedMs + "ms) -> khóa lại");
        } catch (e) { openBundleLog("PROJECT-LOCK-02: lỗi khi chờ DAW nạp Pj (" + e.message + ") -> khóa lại ngay"); }
        await relockNow(projectPath);
    })();
}
async function relockNow(projectPath) {
    let r = null;
    for (let i = 0; i < 2; i++) {
        try { r = await getProjectLock().apply({ enabled: true, projectPath }); } catch (e) { r = { ok: false, reason: e.message }; }
        if (r && r.ok) break;
    }
    openBundleLog("PROJECT-LOCK-02: khóa lại Pj => " + JSON.stringify({ ok: !!(r && r.ok), level: r && r.level, reason: (r && r.reason) || null }));
    if (r && r.ok && __tempUnlockedPath === projectPath) __tempUnlockedPath = null;
    return r;
}
let __relockQuitting = false;
app.on("before-quit", (event) => {
    if (!__tempUnlockedPath || __relockQuitting) return;
    __relockQuitting = true;
    event.preventDefault();
    relockNow(__tempUnlockedPath).catch(() => {}).then(() => { __tempUnlockedPath = null; app.quit(); });
});

ipcMain.handle("open-project-bundle", async (event, options = {}) => {
    const {
        launchDAW,
        dawPath,
        projectPath,
        openProject,
        makeCopy,
        openYoutube,
        browserPath,
        youtubeUrl,
        youtubeAsApp,
        autoStartup
    } = options;
    openBundleLog("open-project-bundle ĐƯỢC GỌI: launchDAW=" + !!launchDAW + " openProject=" + !!openProject + " makeCopy=" + !!makeCopy + " menuTựMở=" + !!autoStartup + " DAW=" + (dawPath || "(trống)") + " Pj=" + (projectPath || "(trống)"));

    // PROJECT-LOCK-02: công tắc khóa cứng đang BẬT -> mở khóa tạm để DAW mở được Pj (sẽ khóa lại sau khi DAW nạp xong).
    let tempUnlocked = false;
    try {
        const cfg = readSettingsFile() || {};
        const lockOn = cfg.projectLockEnabled === true || cfg.projectLockEnabled === "true";
        if (lockOn && openProject && projectPath && !makeCopy && fs.existsSync(projectPath)) {
            const u = await getProjectLock().apply({ enabled: false, projectPath });
            tempUnlocked = !!u.ok;
            if (tempUnlocked) __tempUnlockedPath = projectPath;
            openBundleLog("PROJECT-LOCK-02: mở khóa tạm để DAW mở Pj => " + JSON.stringify({ ok: !!u.ok, reason: u.reason || null }));
            if (!u.ok) { tempUnlocked = false; await relockNow(projectPath); } // không mở khóa được thì giữ nguyên khóa, không để nửa chừng
        }
    } catch (e) { openBundleLog("PROJECT-LOCK-02: lỗi mở khóa tạm: " + e.message); }

    // 1+2) Mở DAW + Project (COMPANION-02: DAW chưa chạy -> mở DAW KÈM project làm đối số; DAW đã chạy -> giao project cho DAW đó)
    let result;
    try {
    result = await Companion.openDawAndProject({ launchDAW, dawPath, projectPath, openProject, makeCopy }, {
        exists: (p) => fs.existsSync(p),
        // PROJECT-LOCK-01: bản COPY là bản để người dùng sửa -> luôn cho ghi được (nếu Pj gốc đang khóa Chỉ đọc, copyFile sẽ chép luôn cờ Chỉ đọc sang bản copy).
        copyFile: (a, b) => { fs.copyFileSync(a, b); try { fs.chmodSync(b, 0o666); } catch (e) { /* best-effort */ } },
        buildCopyPath,
        shellOpen: (p) => shell.openPath(p),
        spawnOpen: (cmd, args) => spawnOpen(cmd, args, {}),
        isRunning: (exe) => Companion.isProcessRunning(exe, companionRun),
        log: openBundleLog
    });
    } finally {
        if (tempUnlocked) relockAfterOpen(projectPath, dawPath); // không chờ ở đây: Menu và YouTube đi tiếp, việc khóa lại chạy nền
    }

    // 3) Mở Youtube — A108: mở BỀN hơn. Menu hiện chạy Administrator (A104) nên việc mở trình duyệt từ tiến trình quyền cao dễ "báo thành công mà không hiện cửa sổ".
    //    Thử lần lượt nhiều cách, dừng ở cách đầu tiên thành công; ghi từng bước vào open-bundle.log (cạnh app-settings.json) để có bằng chứng.
    let skipYt = { skip: false };
    if (openYoutube && autoStartup) { // chỉ lúc Menu tự mở; nút "Mở kèm ngay" (thủ công) luôn mở
        try { skipYt = await Companion.shouldSkipYoutube({ state: Companion.readState(app.getPath("userData")), dawPath, browserPath, run: companionRun }); } catch (e) { skipYt = { skip: false }; }
        if (skipYt.skip) { result.youtube = { skipped: true, reason: skipYt.reason }; openBundleLog("BỎ QUA mở YouTube: " + skipYt.reason); }
    }
    if (openYoutube && !skipYt.skip) {
        const r = await openYoutubeRobust(youtubeUrl || "https://www.youtube.com", browserPath, youtubeAsApp);
        if (r.ok) Companion.writeState(app.getPath("userData"), { youtubeOpenedAt: Date.now(), dawExe: Companion.exeOf(dawPath) });
        result.youtube = { via: r.via, tried: r.tried, log: OPEN_BUNDLE_LOG() };
        if (!r.ok) result.errors.push("Không mở được Youtube bằng cách nào (đã thử: " + r.tried.join(" → ") + "). Xem " + OPEN_BUNDLE_LOG());
    }

    return result;
});

// PROJECT-LOCK-01 — KHÓA CỨNG file Project (Pj): không ai sửa/lưu đè được, DÙ Menu/DAW bật hay tắt (khóa nằm trên file ở ổ đĩa).
// Logic thật ở core/integration/ProjectLock.js (Chỉ đọc + quyền NTFS DENY). Công tắc nằm ở Setup > DAW; chỉ cửa sổ Setup được gọi.
// Cờ bật/tắt = app-settings.json > projectLockEnabled (do Setup lưu). Khi tắt Menu KHÔNG mở khóa (khóa là để bảo vệ lúc Menu tắt);
// chỉ công tắc trong Setup mới mở khóa. Mỗi lần Menu khởi động, nếu cờ đang BẬT thì khóa lại cho chắc.
const ProjectLock = require("../core/integration/ProjectLock");
let __projectLock = null;
function getProjectLock() {
    if (!__projectLock) __projectLock = ProjectLock.createProjectLock({ recordFile: path.join(app.getPath("userData"), "project-lock.json"), log: (m) => console.log("[ProjectLock] " + m) });
    return __projectLock;
}
function isFromSetupWindow(event) { return !!(setupWin && !setupWin.isDestroyed() && event && event.sender === setupWin.webContents); }
ipcMain.handle("project-lock-set", async (event, req) => {
    try {
        if (!isFromSetupWindow(event)) return { ok: false, reason: "denied" };
        const r = req && typeof req === "object" ? req : {};
        return await getProjectLock().apply({ enabled: r.enabled === true, projectPath: typeof r.projectPath === "string" ? r.projectPath : "" });
    } catch (err) {
        console.error("project-lock-set lỗi:", err && err.message);
        return { ok: false, reason: "error" };
    }
});
ipcMain.handle("project-lock-status", async (event, projectPath) => {
    try {
        if (!isFromSetupWindow(event)) return { locked: false, level: "none", reason: "denied" };
        return await getProjectLock().status(typeof projectPath === "string" ? projectPath : "");
    } catch (err) {
        console.error("project-lock-status lỗi:", err && err.message);
        return { locked: false, level: "none", reason: "error" };
    }
});
app.whenReady().then(() => licenseReady).then(() => {
    if (!licenseManager.isLicensed()) return;
    try {
        const s = readSettingsFile() || {};
        const pj = typeof s.projectPath === "string" ? s.projectPath.trim() : "";
        // DIAG-02: 1 dòng nhật ký mỗi lần Menu khởi động -> biết Menu (main process) thật sự đọc công tắc nào, ghi vào thư mục nào.
        openBundleLog("Menu khởi động: Administrator=" + menuIsElevated() + " userData=" + app.getPath("userData") + " | launchDAW=" + s.launchDAW + " projectOpenEnabled=" + s.projectOpenEnabled + " closeCompanionWithMenu=" + s.closeCompanionWithMenu + " projectLockEnabled=" + s.projectLockEnabled + " DAW=" + (s.selectedDAWPath || "(trống)"));
        // Chỉ KHÓA lúc khởi động (không bao giờ mở khóa ở đây) — nếu cài đặt thiếu/hỏng thì file vẫn giữ nguyên trạng thái đang khóa.
        if ((s.projectLockEnabled === true || s.projectLockEnabled === "true") && pj) {
            getProjectLock().apply({ enabled: true, projectPath: pj })
                .then((r) => console.log("[ProjectLock] khởi động: " + JSON.stringify({ ok: r.ok, level: r.level, reason: r.reason || null })))
                .catch((e) => console.error("ProjectLock khởi động lỗi:", e && e.message));
        }
    } catch (err) { console.error("ProjectLock khởi động lỗi (bỏ qua):", err && err.message); }
});

// COMPANION-01 — "Đóng DAW và Youtube cùng Menu": chặn thoát 1 lần, đóng DAW (hộp thoại lưu project -> chọn No) + tab YouTube, rồi thoát thật.
let __companionClosing = false, __companionDone = false, __companionBqLogged = false;
app.on("before-quit", (event) => {
    if (__companionDone) return;
    const st = readSettingsFile() || {};
    if (!__companionBqLogged) { __companionBqLogged = true; openBundleLog("before-quit: closeCompanionWithMenu=" + st.closeCompanionWithMenu + " DAW=" + (st.selectedDAWPath || "(trống)") + " -> " + ((st.closeCompanionWithMenu === true || st.closeCompanionWithMenu === "true") ? "sẽ đóng DAW" : "KHÔNG đóng DAW (công tắc tắt)")); }
    if (!(st.closeCompanionWithMenu === true || st.closeCompanionWithMenu === "true")) return;
    event.preventDefault();
    if (__companionClosing) return;
    __companionClosing = true;
    const guard = setTimeout(() => { __companionDone = true; app.quit(); }, 70000); // chốt chặn: không để Menu treo vì DAW
    Companion.closeCompanions({ dawPath: st.selectedDAWPath, closeDawToo: !!st.selectedDAWPath, closeYoutubeToo: st.projectOpenYoutube === true || st.projectOpenYoutube === "true", run: companionRun, log: openBundleLog })
        .catch((e) => openBundleLog("đóng DAW/YouTube lỗi: " + e.message))
        .then(() => { clearTimeout(guard); Companion.clearState(app.getPath("userData")); __companionDone = true; app.quit(); });
});

app.on("window-all-closed", () => {

    if (process.platform !== "darwin") {
        app.quit();
    }

});

// TASK B2 Mục 12 — SHUTDOWN SAFETY: đóng MIDI Input/Output trước khi process thoát hẳn,
// tránh để RtMidi/easymidi port treo (đặc biệt quan trọng cho port ảo dùng chung — port
// không đóng sạch có thể khiến lần mở app SAU không mở lại được, tuỳ driver/OS).
app.on("before-quit", () => {
    if (__companionClosing && !__companionDone) return; // COMPANION-01: đang đợi đóng DAW/YouTube — chưa tắt MIDI vội
    try {
        CommandRuntime.stop();
    } catch (err) {
        console.error("CommandRuntime.stop() lúc shutdown lỗi (bỏ qua, app vẫn thoát):", err.message);
    }
});

app.on("activate", () => {

    if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
        createSetupWindow();
    }

});


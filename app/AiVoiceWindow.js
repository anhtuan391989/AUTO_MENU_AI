"use strict";

/* ==========================================================
   AI-VOICE-01 — "Bảng AI Giọng" là CỬA SỔ RIÊNG, mở/đóng bằng CHUỘT PHẢI vào nút EXPAND của Menu.

   - Không viền (frameless), kéo bằng thanh tiêu đề (ui/ai-voice.html). Không parent, không chiếm chỗ trong Menu.
   - Ẩn khi Menu thu xuống taskbar, hiện lại khi Menu mở lại; đóng hẳn khi Menu đóng.
   - Nhớ VỊ TRÍ ở lần kéo cuối (main.js tiêm loadPosition / savePosition; vị trí ngoài mọi màn hình đang cắm thì bỏ qua).
   - Mô hình giống app/EffectsWindow.js nhưng tách riêng (không sửa EffectsWindow.js nên Bảng Hiệu Ứng không bị ảnh hưởng).
   - Module thuần Node (BrowserWindow/screen được truyền vào) để test được bằng đối tượng giả.
   ========================================================== */

const WIDTH = 360;
const HEIGHT = 680;
const GAP = 10;
const POS_SAVE_DELAY_MS = 400;

function computeInitialPosition(mainBounds, workArea) {
    const wa = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
    let x;
    let y;
    if (mainBounds && Number.isFinite(mainBounds.x)) {
        x = mainBounds.x + 20;
        y = mainBounds.y + mainBounds.height + GAP;
        if (y + HEIGHT > wa.y + wa.height) {
            x = wa.x + wa.width - WIDTH - 20;
            y = wa.y + 20;
        }
    } else {
        x = wa.x + wa.width - WIDTH - 20;
        y = wa.y + 20;
    }
    x = Math.max(wa.x, Math.min(x, wa.x + wa.width - WIDTH));
    y = Math.max(wa.y, Math.min(y, wa.y + wa.height - HEIGHT));
    return { x: Math.round(x), y: Math.round(y) };
}

// Vị trí đã lưu chỉ dùng khi thanh tiêu đề (góc trên-trái) vẫn nằm trong 1 màn hình đang cắm.
function sanitizeSavedPosition(pos, displays) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
    const x = Math.round(pos.x);
    const y = Math.round(pos.y);
    if (!Array.isArray(displays) || displays.length === 0) return null;
    const ok = displays.some((d) => {
        const a = d && d.workArea;
        if (!a) return false;
        return x + 100 > a.x && x < a.x + a.width - 100 && y >= a.y - 10 && y < a.y + a.height - 50;
    });
    return ok ? { x, y } : null;
}

function createAiVoiceWindowManager({ BrowserWindow, screen, getMainWin, preloadPath, htmlPath, onStateChange, loadPosition, savePosition }) {
    let win = null;
    let boundMain = null;

    function alive(w) {
        try { return !!w && !w.isDestroyed(); } catch { return false; }
    }
    function emitState(open) { try { if (typeof onStateChange === "function") onStateChange(!!open); } catch (err) { console.error("ai-voice onStateChange lỗi:", err); } }

    function onMainMinimize() {
        if (alive(win)) { try { win.hide(); } catch (err) { console.error("ai-voice hide lỗi:", err); } }
    }
    function onMainRestore() {
        if (alive(win)) { try { if (!win.isVisible()) win.show(); } catch (err) { console.error("ai-voice show lỗi:", err); } }
    }
    function onMainClosed() { close(); }

    function bindMain(main) {
        if (!alive(main)) return;
        boundMain = main;
        main.on("minimize", onMainMinimize);
        main.on("restore", onMainRestore);
        main.on("show", onMainRestore);
        main.once("closed", onMainClosed);
    }
    function unbindMain() {
        const main = boundMain;
        boundMain = null;
        if (!main) return;
        try {
            main.removeListener("minimize", onMainMinimize);
            main.removeListener("restore", onMainRestore);
            main.removeListener("show", onMainRestore);
            main.removeListener("closed", onMainClosed);
        } catch { /* cửa sổ menu có thể đã bị huỷ — bỏ qua */ }
    }

    function open() {
        if (alive(win)) {
            try {
                if (!win.isVisible()) win.show();
                win.focus();
            } catch (err) { console.error("ai-voice focus lỗi:", err); }
            return { ok: true, open: true };
        }

        const main = getMainWin();
        let pos;
        try {
            const mainBounds = alive(main) ? main.getBounds() : null;
            const display = mainBounds && screen && screen.getDisplayMatching
                ? screen.getDisplayMatching(mainBounds)
                : (screen && screen.getPrimaryDisplay ? screen.getPrimaryDisplay() : null);
            pos = computeInitialPosition(mainBounds, display && display.workArea);
        } catch (err) {
            console.error("ai-voice tính vị trí lỗi (dùng mặc định):", err);
            pos = computeInitialPosition(null, null);
        }
        try {
            if (typeof loadPosition === "function") {
                const displays = screen && screen.getAllDisplays ? screen.getAllDisplays() : [];
                const saved = sanitizeSavedPosition(loadPosition(), displays);
                if (saved) pos = saved;
            }
        } catch (err) { console.error("ai-voice đọc vị trí đã lưu lỗi (dùng mặc định):", err); }

        win = new BrowserWindow({
            width: WIDTH,
            height: HEIGHT,
            x: pos.x,
            y: pos.y,
            frame: false,
            resizable: false,
            maximizable: false,
            minimizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            show: false,
            backgroundColor: "#010813",
            title: "Bảng AI Giọng",
            webPreferences: {
                preload: preloadPath,
                contextIsolation: true,
                nodeIntegration: false
            }
        });

        const thisWin = win;
        thisWin.loadFile(htmlPath);
        thisWin.once("ready-to-show", () => {
            try { if (alive(thisWin)) thisWin.show(); } catch (err) { console.error("ai-voice show lỗi:", err); }
        });
        let posTimer = null;
        function savePosNow() {
            try {
                if (typeof savePosition !== "function" || !alive(thisWin)) return;
                if (!thisWin.isVisible() || typeof thisWin.getPosition !== "function") return;
                const p = thisWin.getPosition();
                if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
                savePosition({ x: Math.round(p[0]), y: Math.round(p[1]) });
            } catch (err) { console.error("ai-voice lưu vị trí lỗi (bỏ qua):", err); }
        }
        thisWin.on("move", () => {
            if (typeof savePosition !== "function") return;
            if (posTimer) clearTimeout(posTimer);
            posTimer = setTimeout(() => { posTimer = null; savePosNow(); }, POS_SAVE_DELAY_MS);
            if (posTimer && typeof posTimer.unref === "function") posTimer.unref();
        });
        thisWin.on("close", () => {
            if (posTimer) { clearTimeout(posTimer); posTimer = null; }
            savePosNow();
        });
        thisWin.on("closed", () => {
            if (posTimer) { clearTimeout(posTimer); posTimer = null; }
            if (win === thisWin) {
                win = null;
                unbindMain();
                emitState(false);
            }
        });

        bindMain(main);
        emitState(true);
        return { ok: true, open: true };
    }

    function close() {
        const w = win;
        win = null;
        unbindMain();
        if (alive(w)) {
            try { w.close(); } catch (err) { console.error("ai-voice close lỗi:", err); }
        }
        emitState(false);
        return { ok: true, open: false };
    }

    function toggle() { return alive(win) ? close() : open(); }

    // Chỉ chấp nhận lệnh điều khiển từ chính cửa sổ AI.
    function isFromAi(sender) { return alive(win) && !!sender && sender === win.webContents; }
    // Chỉ chấp nhận lệnh mở/đóng từ cửa sổ Menu chính.
    function isFromMain(sender) {
        const main = getMainWin();
        return alive(main) && !!sender && sender === main.webContents;
    }
    function getWindow() { return alive(win) ? win : null; }

    return { open, close, toggle, isFromAi, isFromMain, isOpen: () => alive(win), getWindow };
}

module.exports = { createAiVoiceWindowManager, computeInitialPosition, sanitizeSavedPosition, WIDTH, HEIGHT };

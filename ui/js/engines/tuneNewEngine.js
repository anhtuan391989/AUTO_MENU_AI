/* ==========================================================
   TUNE NEW ENGINE — chế độ "Tune New" (menu chuột phải nút TỰ DÒ)   [task TUNE-NEW-02]
   ----------------------------------------------------------
   Key do tiện ích KeyTone (keytone/extension, THUẬT TOÁN DÒ GỐC giữ nguyên 100%, chạy trong trình duyệt vì cần âm thanh video)
   báo về Menu qua cổng localhost 8765 (đường /tune-key) -> main -> kênh "tune-new-tone" -> file này.
   Engine KHÔNG tự dò: chỉ nhận Key của KeyTone và đưa vào đúng đường dò Key có sẵn của Menu (giống RsTune: setEnabled/init/detectOnce/
   onStatus/isReady/getState). Mọi MIDI xuống Auto-Tune vẫn do Menu gửi (applyActiveKeyToPlugin) — không còn chương trình gửi MIDI riêng.
   Tag kết quả "tune-new": Key KHÔNG ghi lên Key Server, KHÔNG thay Key Database (như chế độ thử khác); Manual/Database vẫn ưu tiên như cũ.
   Độ tin cậy KeyTone không có số đo thật -> gán theo giai đoạn: lần 1 (15 s) 0.70, lần 2 (30 s) 0.85, đọc từ tên bài 0.95.
   ========================================================== */
(function (root) {
    "use strict";
    const ENGINE_TAG = "tune-new";
    const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const TONE_RE = /^([A-G])(#?)(m?)(?::(2|t))?$/;
    const BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const CONF = { "": 0.70, "2": 0.85, "t": 0.95 };
    const STAGE_TEXT = { "": "lần 1", "2": "lần 2", "t": "theo tên bài" };

    let enabled = false, listener = null, pending = null, statusListener = null;
    let enabledAt = 0, lastEventAt = 0, watchdog = null;
    let curVideo = "", deliveredSig = "", lastText = "", lastSig = "", lockedKey = null, lastPercent = 0, subscribed = false;

    // "Am" -> { key:"A Minor", ... } ; "C#:2" -> "C# Major" ; sai định dạng -> null
    function parseTone(tone) {
        const m = TONE_RE.exec(String(tone || ""));
        if (!m) return null;
        const rootIndex = (BASE[m[1]] + (m[2] ? 1 : 0)) % 12;
        const minor = m[3] === "m";
        const stage = m[4] || "";
        return { key: NOTE_NAMES[rootIndex] + (minor ? " Minor" : " Major"), rootIndex, mode: minor ? "Minor" : "Major", stage, confidence: CONF[stage] };
    }
    function statusText(st) {
        const m = /^dang-nghe-(\d+)$/.exec(st || "");
        if (m) return "ĐANG NGHE (" + m[1] + "s)";
        if (st === "khong-co-tieng") return "CHƯA CÓ TIẾNG";
        if (st === "cho-phat-nhac") return "ĐÃ KẾT NỐI — PHÁT NHẠC ĐỂ DÒ";
        if (st === "cho-bam-trang") return "CLICK VÀO TRANG YOUTUBE 1 LẦN";
        return st ? "CHỜ (" + st + ")" : "ĐANG NGHE";
    }
    function deliver(result) {
        if (!listener) { pending = result; return; }
        const cb = listener; listener = null;
        try { cb(result); } catch (e) { console.error("[TuneNew] callback lỗi:", e); }
    }
    function pushStatus(key, confidence, text) {
        const pct = Math.round((confidence || 0) * 100);
        const sig = (key || "-") + "|" + text;
        if (sig === lastSig) return;
        lastSig = sig; lastText = text; lastPercent = key ? pct : 0;
        if (typeof statusListener === "function") {
            try { statusListener({ key, confidence: confidence || 0, percent: pct, kind: key ? "done" : "quick", text }); } catch (e) { /* chỉ hiển thị */ }
        }
    }
    // TUNE-NEW-03: tự báo ra ô KEY khi chưa thấy tin nào từ extension (để biết đứt ở đâu thay vì im lặng).
    function watch() {
        if (!enabled || lockedKey) return;
        const ref = Math.max(lastEventAt, enabledAt);
        if (Date.now() - ref > 6000) pushStatus(null, 0, lastEventAt ? "CHƯA CÓ TIN MỚI TỪ EXTENSION (phát nhạc + bấm vào trang YouTube)" : "CHƯA NHẬN ĐƯỢC TIN TỪ EXTENSION KEYTONE (cài extension mới, F5 trang YouTube)");
    }
    function onTone(t) {
        if (!enabled || !t || typeof t !== "object") return;
        lastEventAt = Date.now();
        const vid = typeof t.videoId === "string" ? t.videoId : "";
        if (!vid) return;
        if (vid !== curVideo) { curVideo = vid; deliveredSig = ""; lockedKey = null; pending = null; lastSig = ""; } // bài mới: làm lại từ đầu
        const p = parseTone(t.tone);
        if (!p) { if (!lockedKey) pushStatus(null, 0, statusText(t.status)); return; }
        if (p.key === lockedKey && t.tone === deliveredSig) return; // đã báo đúng Key này rồi
        deliveredSig = t.tone; lockedKey = p.key;
        pushStatus(p.key, p.confidence, "ĐÃ CHỐT (" + STAGE_TEXT[p.stage] + ")");
        deliver({ key: p.key, rootIndex: p.rootIndex, mode: p.mode, confidence: p.confidence, margin: null, top2: null, bassAgreement: null, engine: ENGINE_TAG, reason: "tune-new-" + (p.stage || "1") });
    }
    function subscribe() {
        if (subscribed) return;
        try {
            if (root.electronAPI && typeof root.electronAPI.onTuneNewTone === "function") { root.electronAPI.onTuneNewTone(onTone); subscribed = true; }
        } catch (e) { console.error("[TuneNew] không đăng ký được kênh Key:", e); }
    }

    const TuneNew = {
        ENGINE_TAG, NOTE_NAMES, parseTone,
        setEnabled(on) {
            const was = enabled; enabled = !!on;
            if (enabled) {
                subscribe();
                if (!was) { enabledAt = Date.now(); lastEventAt = 0; }
                if (!subscribed) pushStatus(null, 0, "THIẾU KÊNH NHẬN KEY — chép đủ app\\preload.js + app\\main.js rồi mở lại Menu");
                if (!watchdog) { watchdog = setInterval(watch, 1000); if (watchdog && watchdog.unref) watchdog.unref(); }
            } else {
                listener = null; pending = null;
                if (watchdog) { clearInterval(watchdog); watchdog = null; }
            }
        },
        isEnabled() { return enabled; },
        // Chu trình MỚI (đổi bài / bind lại nguồn / bấm TỰ DÒ): quên Key đã báo để Key hiện tại được báo lại ở nhịp tin kế tiếp (~1 s).
        init() { deliveredSig = ""; lockedKey = null; pending = null; listener = null; lastSig = ""; lastText = ""; lastPercent = 0; },
        detectOnce(cb) {
            listener = cb;
            if (pending) { const r = pending; pending = null; setTimeout(() => { if (listener === cb) deliver(r); else pending = r; }, 0); }
            return function stopWatcher() { if (listener === cb) listener = null; };
        },
        stop() { listener = null; pending = null; },
        onStatus(cb) { statusListener = typeof cb === "function" ? cb : null; },
        isReady() { return enabled; },
        // Test: đưa 1 bản tin như main gửi sang.
        _feed(t) { onTone(t); },
        _watch() { watch(); }, // test
        getState() {
            return { enabled, capturing: false, status: lastText, lockedKey, percent: lastPercent,
                statusKind: lockedKey ? "done" : "quick", bestConfidence: lastPercent / 100, chunks: 0, last: null };
        }
    };

    root.TuneNew = TuneNew;
    if (typeof module !== "undefined" && module.exports) module.exports = TuneNew;
})(typeof window !== "undefined" ? window : globalThis);

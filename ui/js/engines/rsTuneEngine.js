/* ==========================================================
   RS TUNE ENGINE — chế độ thử "RS Tune" (menu chuột phải nút TỰ DÒ)   [task RSTUNE-01]
   ----------------------------------------------------------
   Dò Key THEO ĐÚNG thuật toán đã giải mã từ plugin RS Key Pro (ui/js/engines/rsKeyLite.js):
   Hann + FFT 4096 @~11kHz -> chroma 80–2000Hz (bin chỉ lấy trong ±0,35 bán cung, nén log1p, làm trơn tau 6s)
   -> Pearson với profile Krumhansl-Kessler -> độ tin cậy = khớp x tách -> chốt Key có trễ (hysteresis 0,04, giữ 2,5s).
   Chạy hoàn toàn trong app (không Python, không mạng), nghe LIÊN TỤC nên Key tự đổi khi nhạc đổi Key.

   Giao diện CỦA engine giống hệt autoKeyLiveEngine.js (setEnabled/init/detectOnce/stop/isReady/onStatus/getState)
   và trả kết quả với engine tag "rs-tune" (RSTUNE-02): Key RS Tune được gửi lên Key Server như Key AI (qua cổng chín sẵn có),
   KHÔNG tự thay Key Database.
   Chỉ chạy khi người dùng chọn "RS Tune". ĐỘC LẬP với KeyEngine (AI mặc định giữ nguyên 100%).
   Cần rsKeyLite.js nạp trước (renderer.js nạp theo thứ tự). Không sửa HTML.
   ========================================================== */
(function (root) {
    "use strict";
    // RSTUNE-02: tag RIÊNG "rs-tune" (không dùng "autokey-live") => Key RS Tune ĐƯỢC gửi lên Key Server (qua đúng cổng sẵn có:
    // nghe/giữ Key >= 30 giây, tin cậy >= 0.55, bài có tên, Server chưa có bài) nhưng KHÔNG tự thay Key Database (renderer.js chặn riêng).
    const ENGINE_TAG = "rs-tune";
    const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

    let audioCtx = null, sourceNode = null, processor = null, muteGain = null;
    let enabled = false, listener = null, pending = null, statusListener = null;
    let analyzer = null, genToken = 0, lastText = "", lastSig = "", lockedKey = null, lastPercent = 0;

    function getLib() { return (root && root.RsKeyLite) || null; }
    function teardownCapture() {
        try { if (processor) { processor.onaudioprocess = null; processor.disconnect(); } } catch (e) { /* bỏ qua */ }
        try { if (muteGain) muteGain.disconnect(); } catch (e) { /* bỏ qua */ }
        try { if (sourceNode && processor) sourceNode.disconnect(processor); } catch (e) { /* bỏ qua */ }
        processor = null; muteGain = null;
    }
    function deliver(result) {
        if (!listener) { pending = result; return; } // chưa có người nghe: giữ kết quả mới nhất
        const cb = listener; listener = null;
        try { cb(result); } catch (e) { console.error("[RsTune] callback lỗi:", e); }
    }
    function toResult(s) {
        return { key: NOTE_NAMES[s.rootIndex] + " " + s.mode, rootIndex: s.rootIndex, mode: s.mode,
            confidence: s.confidence, margin: null, top2: null, bassAgreement: null, engine: ENGINE_TAG, reason: "rs-tune-lock" };
    }
    function pushStatus(s) {
        // Chỉ hiện Key khi đã CHỐT; chưa chốt thì key = null (renderer không hiện dòng).
        const locked = !!(s && s.locked);
        const pct = s ? Math.round((s.confidence || 0) * 100) : 0;
        const key = locked ? s.key : null;
        const text = (locked ? "ĐÃ CHỐT (" : "ĐANG NGHE (") + pct + "%)";
        const sig = (key || "-") + "|" + text;
        if (sig === lastSig) return;
        lastSig = sig; lastText = text; lastPercent = pct;
        if (typeof statusListener === "function") {
            try { statusListener({ key, confidence: s ? s.confidence : 0, percent: pct, kind: locked ? "done" : "quick", text }); } catch (e) { /* chỉ hiển thị */ }
        }
    }
    function onAudioProcess(e) {
        if (!enabled || !analyzer) return;
        let events = [];
        try { events = analyzer.push(e.inputBuffer.getChannelData(0)); } catch (err) { console.error("[RsTune] lỗi phân tích (bỏ qua):", err); return; }
        const cur = analyzer.current();
        if (cur && cur.locked) lockedKey = cur.key;
        pushStatus(cur);
        for (const ev of events) deliver(toResult(ev));
    }
    function startCapture() {
        if (processor || !enabled || !audioCtx || !sourceNode) return false;
        try {
            processor = audioCtx.createScriptProcessor(4096, 1, 1); // 1 kênh vào: tự trộn mono
            muteGain = audioCtx.createGain(); muteGain.gain.value = 0; // không phát tiếng ra loa
            processor.onaudioprocess = onAudioProcess;
            sourceNode.connect(processor); processor.connect(muteGain); muteGain.connect(audioCtx.destination);
            return true;
        } catch (e) { console.error("[RsTune] không bắt được âm thanh:", e); teardownCapture(); return false; }
    }

    const RsTune = {
        ENGINE_TAG, NOTE_NAMES,
        setEnabled(on) { enabled = !!on; if (!enabled) { teardownCapture(); listener = null; pending = null; } },
        isEnabled() { return enabled; },
        // Chu trình MỚI (đổi bài / bind lại nguồn / AUTO DETECT): xoá toàn bộ dữ liệu đã nghe.
        init(audioContext, source) {
            teardownCapture();
            audioCtx = audioContext || null; sourceNode = source || null;
            const lib = getLib();
            analyzer = (lib && audioCtx) ? lib.create({ sampleRate: audioCtx.sampleRate }) : null;
            genToken++; pending = null; listener = null; lastText = ""; lastSig = ""; lockedKey = null; lastPercent = 0;
            if (enabled && analyzer) startCapture();
        },
        detectOnce(cb) {
            listener = cb;
            startCapture();
            if (pending) { const r = pending; pending = null; setTimeout(() => { if (listener === cb) deliver(r); else pending = r; }, 0); }
            return function stopWatcher() { if (listener === cb) listener = null; };
        },
        stop() { teardownCapture(); listener = null; genToken++; },
        onStatus(cb) { statusListener = typeof cb === "function" ? cb : null; },
        isReady() { return enabled && !!audioCtx && !!sourceNode && !!analyzer; },
        getState() {
            return { enabled, capturing: !!processor, status: lastText, lockedKey, percent: lastPercent,
                statusKind: lockedKey ? "done" : "quick", bestConfidence: lastPercent / 100, chunks: 0, last: null };
        }
    };

    root.RsTune = RsTune;
    if (typeof module !== "undefined" && module.exports) module.exports = RsTune;
})(typeof window !== "undefined" ? window : globalThis);

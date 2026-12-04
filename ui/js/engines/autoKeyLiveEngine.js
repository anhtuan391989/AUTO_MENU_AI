/* ==========================================================
   AUTOKEY LIVE ENGINE — chế độ "Auto Key tạm thời" (task AUTOKEY-TEMP-01, nâng cấp AUTOKEY-TEMP-02)
   ----------------------------------------------------------
   AUTOKEY-TEMP-02 (03/12/2026): theo yêu cầu, thuật toán JS cũ (mô phỏng lại "AutoKey Live Studio" bằng
   FFT/Pearson thuần JS) đã được THAY HẲN bằng chính bộ dò Key chính xác hơn mà Menu đã có sẵn
   (core/fast_key_detector.py — đo được 16/20 bài thật đúng = 80%, so với bộ cũ 12/20 = 60%,
   xem tools/keybench/results.csv). Đây KHÔNG còn là bản sao AutoKey Live Studio nữa.

   Cách hoạt động mới:
     - Vẫn bắt âm thanh hệ thống y hệt như cũ: 1 ScriptProcessorNode trên CÙNG audioContext/source mà
       renderer.js đã truyền vào (không mở thêm thiết bị âm thanh nào, không đổi cách bind).
     - KHÔNG phân tích từng đoạn 1.5 giây bằng công thức FFT/Pearson JS nữa. Thay vào đó: CỘNG DỒN mẫu âm
       thanh thô (từ lúc init() tới hiện tại) vào bộ nhớ.
     - Tại các mốc giây kể từ lúc init(): 8s, 20s, 45s, 90s — đóng gói TOÀN BỘ đoạn đã nghe được từ đầu
       tới mốc đó thành 1 file WAV (mã hoá ngay trong trình duyệt, không cần thư viện ngoài), gửi sang
       Python qua kênh IPC MỚI "key-analyze-autokey-temp" (app/main.js -> app/keyAnalyzer.js ->
       core/fast_key_detector.py). Kênh này TÁCH RIÊNG khỏi "key-analyze-recording" sẵn có: KHÔNG bao giờ
       ghi kết quả lên Key Server dùng chung (đây là chế độ thử nghiệm, độ tin cậy đoạn ngắn thấp hơn hẳn
       phân tích cả file — xem báo cáo Claude B 03/12/2026 — không phù hợp để chia sẻ cho người khác).
     - Mốc hợp lệ ĐẦU TIÊN chốt ngay ("BẮT NHANH LIVE") — vẫn giữ đúng tinh thần "bắt nhanh" của chế độ
       này, dù giờ không thể nhanh bằng 1.5 giây JS cũ nữa (phải đợi có ít nhất ~8 giây âm thanh thật mới
       đủ dữ liệu gọi Python — core/fast_key_detector.py cần tối thiểu 4 giây).
     - Các mốc sau CHỈ cập nhật khi độ tin cậy Python trả về CAO HƠN mức đã chốt VÀ Key khác Key đã chốt
       (giữ nguyên luật cũ của AUTOKEY-TEMP-01, chỉ đổi NGUỒN ra điểm tin cậy).
     - Từ mốc thứ 3 trở đi (đã dùng >= 45 giây ngữ cảnh) hiển thị "DÒ XONG" — đây là quy ước hiển thị theo
       SỐ MỐC đã thử, không phải một ngưỡng % tuyệt đối: thang điểm tin cậy của core/fast_key_detector.py
       bị chặn trần ở 0.54 (xem core/fast_key_detector.py), khác hẳn thang 0–0.99 của thuật toán JS cũ,
       nên KHÔNG dùng lại ngưỡng DONE_CONFIDENCE = 0.85 cũ (sẽ không bao giờ đạt được).
     - Mỗi lần chỉ gọi Python 1 lần (cờ busy); nếu đang chờ Python mà tới mốc kế tiếp thì bỏ qua mốc đó,
       chờ mốc sau. Nếu đổi bài / bind lại trong lúc đang chờ Python, kết quả trả về trễ sẽ bị BỎ (gen token).
   Engine này ĐỘC LẬP với KeyEngine (thuật toán AI mặc định của Menu giữ nguyên 100%, không đụng tới).
   Chỉ chạy khi người dùng chọn "Auto Key tạm thời" ở thẻ chuột phải nút AUTO DETECT.
   Giao diện trả kết quả CÙNG HÌNH DẠNG KeyEngine.detectOnce ({ key, rootIndex, mode, confidence, margin,
   top2, engine: "autokey-live" }) — giữ NGUYÊN engine tag "autokey-live" nên renderer.js không cần sửa gì:
   các chỗ chặn Key Server / chặn DB_BYPASS_AUTO cho chế độ này (đã kiểm theo result.engine === "autokey-live")
   tiếp tục hoạt động đúng như cũ.
   Không sửa HTML: file này được renderer.js nạp bằng script động như cũ.
   ========================================================== */
(function (root) {
    "use strict";

    const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const ENGINE_TAG = "autokey-live";
    const CHECKPOINTS_SEC = [8, 20, 45, 90];   // mốc giây kể từ init() — gọi Python tại mỗi mốc
    const DONE_AFTER_CHECKPOINTS = 2;          // từ mốc thứ 3 (chỉ số >= 2, 0-based) trở đi -> "DÒ XONG"

    // ---------- Mã hoá WAV 16-bit mono (thuần JS, không cần trình duyệt — dùng được trong kiểm thử) ----------
    function encodeWavMono16(float32Samples, sampleRate) {
        const n = float32Samples.length;
        const buffer = new ArrayBuffer(44 + n * 2);
        const view = new DataView(buffer);
        function writeStr(offset, s) { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)); }
        writeStr(0, "RIFF"); view.setUint32(4, 36 + n * 2, true); writeStr(8, "WAVE");
        writeStr(12, "fmt "); view.setUint32(16, 16, true);     // độ dài khối fmt
        view.setUint16(20, 1, true);                             // PCM
        view.setUint16(22, 1, true);                             // 1 kênh (mono)
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);                // byte rate (16-bit mono)
        view.setUint16(32, 2, true);                             // block align
        view.setUint16(34, 16, true);                            // bits/sample
        writeStr(36, "data"); view.setUint32(40, n * 2, true);
        let off = 44;
        for (let i = 0; i < n; i++) {
            let s = float32Samples[i];
            if (s > 1) s = 1; else if (s < -1) s = -1;
            view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
            off += 2;
        }
        return buffer;
    }

    // "A Minor" / "F# Major" (đúng khuôn toKeyLabel của app/keyAnalyzer.js) -> { rootIndex, mode } hoặc null
    function parseKeyLabel(label) {
        if (typeof label !== "string") return null;
        const parts = label.trim().split(/\s+/);
        if (parts.length !== 2) return null;
        const idx = NOTE_NAMES.indexOf(parts[0]);
        const mode = parts[1] === "Minor" ? "Minor" : (parts[1] === "Major" ? "Major" : null);
        if (idx < 0 || !mode) return null;
        return { rootIndex: idx, mode };
    }

    // ---------- Luật chốt/cập nhật (thuần, giữ nguyên tinh thần AUTOKEY-TEMP-01: chốt đoạn hợp lệ đầu tiên,
    //            sau đó chỉ cập nhật khi tin cậy CAO HƠN và Key ĐỔI) — không phụ thuộc trình duyệt/Python,
    //            nhận trực tiếp { rootIndex, mode, confidence } đã được phân tích xong. ----------
    function createDecision() {
        const st = { firstLocked: false, bestConf: 0, lastRoot: -1, lastMode: null, checkpointsDone: 0 };
        function toResult(rootIndex, mode, confidence, why) {
            return { key: NOTE_NAMES[rootIndex] + " " + mode, rootIndex, mode, confidence, margin: null, top2: null,
                bassAgreement: null, engine: ENGINE_TAG, reason: why };
        }
        return {
            state: st,
            // Gọi sau MỖI lần Python trả kết quả đọc được (rootIndex/mode hợp lệ).
            // Trả { deliver, result, statusKind, percent } — deliver=false vẫn có thể cần cập nhật % hiển thị.
            consider(rootIndex, mode, confidence) {
                if (typeof rootIndex !== "number" || rootIndex < 0 || rootIndex > 11 || (mode !== "Major" && mode !== "Minor")) return null;
                const conf = Number.isFinite(confidence) ? confidence : 0;
                st.checkpointsDone++;
                const kind = (st.checkpointsDone - 1) >= DONE_AFTER_CHECKPOINTS ? "done" : "quick";
                if (!st.firstLocked) {
                    st.firstLocked = true; st.bestConf = conf; st.lastRoot = rootIndex; st.lastMode = mode;
                    return { deliver: true, result: toResult(rootIndex, mode, conf, "first-checkpoint"), statusKind: kind, percent: Math.round(conf * 100) };
                }
                if (conf > st.bestConf) {
                    st.bestConf = conf;
                    const changed = rootIndex !== st.lastRoot || mode !== st.lastMode;
                    if (changed) { st.lastRoot = rootIndex; st.lastMode = mode; }
                    return { deliver: changed, result: changed ? toResult(rootIndex, mode, conf, "confidence-up") : null, statusKind: kind, percent: Math.round(conf * 100) };
                }
                return { deliver: false, result: null, statusKind: kind, percent: Math.round(st.bestConf * 100) };
            }
        };
    }

    // ---------- Engine chạy thật: bắt âm thanh hệ thống, cộng dồn mẫu, gọi Python tại các mốc ----------
    let audioCtx = null, sourceNode = null, processor = null, muteGain = null;
    let enabled = false, listener = null, pending = null, statusListener = null;
    let decision = null, samples = [], totalSamples = 0, nextCheckpointIdx = 0, busy = false, genToken = 0, lastStatusText = "";

    function teardownCapture() {
        try { if (processor) { processor.onaudioprocess = null; processor.disconnect(); } } catch (e) { /* bỏ qua */ }
        try { if (muteGain) muteGain.disconnect(); } catch (e) { /* bỏ qua */ }
        try { if (sourceNode && processor) sourceNode.disconnect(processor); } catch (e) { /* bỏ qua */ }
        processor = null; muteGain = null;
    }
    function deliver(result) {
        if (!listener) { pending = result; return; } // chưa có người nghe: giữ kết quả mới nhất, giao ở lần detectOnce kế tiếp
        const cb = listener; listener = null;
        try { cb(result); } catch (e) { console.error("[AutoKeyLive] callback lỗi:", e); }
    }
    function setStatus(kind, pct) {
        lastStatusText = (kind === "done" ? "DÒ XONG (" : "BẮT NHANH LIVE (") + pct + "%)";
        if (typeof statusListener === "function") {
            try {
                statusListener({
                    key: decision && decision.state.lastRoot >= 0 ? NOTE_NAMES[decision.state.lastRoot] + " " + decision.state.lastMode : null,
                    confidence: decision ? decision.state.bestConf : 0, percent: pct, kind, text: lastStatusText,
                    chunks: decision ? decision.state.checkpointsDone : 0
                });
            } catch (e) { /* chỉ hiển thị, không ảnh hưởng dò Key */ }
        }
    }
    function concatSamples() {
        let n = 0; for (const c of samples) n += c.length;
        const out = new Float32Array(n); let o = 0;
        for (const c of samples) { out.set(c, o); o += c.length; }
        return out;
    }
    function getApi() {
        const w = (typeof window !== "undefined") ? window : root;
        return w && w.electronAPI ? w.electronAPI : null;
    }
    async function runCheckpoint(myGen) {
        if (busy || !audioCtx || !decision) return;
        busy = true;
        try {
            const api = getApi();
            if (!api || typeof api.analyzeAutoKeyTempClip !== "function") return; // không có cầu IPC (vd. kiểm thử) -> bỏ qua mốc này
            const wav = encodeWavMono16(concatSamples(), audioCtx.sampleRate);
            const res = await api.analyzeAutoKeyTempClip({ wav });
            if (myGen !== genToken) return; // đã đổi bài / bind lại trong lúc chờ Python -> bỏ kết quả trễ
            if (!res || !res.ok || !res.key) return; // Python lỗi/chưa đủ dữ liệu -> bỏ qua, chờ mốc sau
            const parsed = parseKeyLabel(res.key);
            if (!parsed) return;
            const out = decision.consider(parsed.rootIndex, parsed.mode, Number(res.confidence));
            if (!out) return;
            setStatus(out.statusKind, out.percent);
            if (out.deliver && out.result) deliver(out.result);
        } catch (e) { /* bỏ qua, chờ mốc sau */ }
        finally { busy = false; }
    }
    function onAudioProcess(e) {
        if (!enabled || !audioCtx) return;
        const data = e.inputBuffer.getChannelData(0);
        samples.push(new Float32Array(data)); totalSamples += data.length;
        if (nextCheckpointIdx >= CHECKPOINTS_SEC.length) return;
        const sec = totalSamples / audioCtx.sampleRate;
        if (sec >= CHECKPOINTS_SEC[nextCheckpointIdx]) {
            nextCheckpointIdx++;
            const myGen = genToken;
            runCheckpoint(myGen);
        }
    }
    function startCapture() {
        if (processor || !enabled || !audioCtx || !sourceNode) return false;
        try {
            processor = audioCtx.createScriptProcessor(4096, 1, 1); // 1 kênh vào: tự trộn mono = trung bình các kênh
            muteGain = audioCtx.createGain(); muteGain.gain.value = 0; // không phát tiếng ra loa
            processor.onaudioprocess = onAudioProcess;
            sourceNode.connect(processor); processor.connect(muteGain); muteGain.connect(audioCtx.destination);
            return true;
        } catch (e) { console.error("[AutoKeyLive] không bắt được âm thanh:", e); teardownCapture(); return false; }
    }

    const AutoKeyLive = {
        ENGINE_TAG, NOTE_NAMES,
        // Bật/tắt chế độ. Tắt => dừng hẳn việc bắt âm thanh (không tốn CPU).
        setEnabled(on) { enabled = !!on; if (!enabled) { teardownCapture(); listener = null; pending = null; } },
        isEnabled() { return enabled; },
        // Bắt đầu chu trình MỚI (đổi bài / bind lại nguồn / AUTO DETECT): xoá toàn bộ dữ liệu cộng dồn.
        init(audioContext, source) {
            teardownCapture();
            audioCtx = audioContext || null; sourceNode = source || null;
            decision = createDecision(); samples = []; totalSamples = 0; nextCheckpointIdx = 0; busy = false; lastStatusText = "";
            genToken++; pending = null; listener = null;
            if (enabled) startCapture();
        },
        // Đăng ký nhận kết quả (giống KeyEngine.detectOnce: 1 lần rồi tự gỡ; renderer gọi lại sau mỗi kết quả). Trả hàm huỷ.
        detectOnce(cb) {
            listener = cb;
            startCapture();
            if (pending) { const r = pending; pending = null; setTimeout(() => { if (listener === cb) deliver(r); else pending = r; }, 0); }
            return function stopWatcher() { if (listener === cb) listener = null; };
        },
        stop() { teardownCapture(); listener = null; genToken++; },
        // Nhận phần trăm tin cậy MỖI KHI thay đổi (khác detectOnce: không tự gỡ). cb({ key, confidence, percent, kind: "quick"|"done", text }). Truyền null để gỡ.
        onStatus(cb) { statusListener = typeof cb === "function" ? cb : null; },
        isReady() { return enabled && !!audioCtx && !!sourceNode; },
        getState() {
            const s = decision ? decision.state : null;
            return { enabled, capturing: !!processor, chunks: s ? s.checkpointsDone : 0, bestConfidence: s ? s.bestConf : 0,
                status: lastStatusText, statusKind: s && (s.checkpointsDone - 1) >= DONE_AFTER_CHECKPOINTS ? "done" : "quick", last: null };
        },
        // Phần thuần (không cần trình duyệt) — dùng cho kiểm thử
        _core: { encodeWavMono16, parseKeyLabel, createDecision, constants: { NOTE_NAMES, ENGINE_TAG, CHECKPOINTS_SEC, DONE_AFTER_CHECKPOINTS } }
    };

    root.AutoKeyLive = AutoKeyLive;
    if (typeof module !== "undefined" && module.exports) module.exports = AutoKeyLive;
})(typeof window !== "undefined" ? window : globalThis);

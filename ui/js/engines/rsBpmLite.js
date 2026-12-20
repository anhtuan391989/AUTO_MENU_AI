/* ==========================================================
   RS BPM LITE — bộ dò BPM NHANH, độc lập (chỉ dùng trong chế độ "Kết hợp Khói Tune + AI")   [task COMBO-BPM-01]
   ----------------------------------------------------------
   Thuật toán đọc từ RS Karaoke (Ring Sound), viết lại bằng JS:
     1. Âm thanh -> mono -> hạ xuống 11025 Hz (lấy trung bình các mẫu liền nhau). Giữ 12 giây gần nhất.
     2. Cứ 128 mẫu mới (~11,6 ms): lấy 1024 mẫu cuối, nhân cửa sổ Hann, FFT 1024, 464 bin đầu (~0-5kHz),
        nén log1p(1000 x biên độ), spectral flux = tổng phần TĂNG so với khung trước -> "đường onset".
        Giữ <= 1289 khung (cắt còn 1033 ~ 12 giây).
     3. Cứ 0,5 giây (và đã có >= 2,5 giây âm thanh, im lặng thì bỏ qua):
        - env = max(0, flux - trung bình cục bộ +-21 khung);
        - tự tương quan ac[lag] = tong(env[i] * env[i+lag]) / (n - lag), lag 1..379;
        - thử BPM 55..215 (bước 0,1): lag L = 5167,97 / BPM;
          điểm = (ac(L) + 0,6 ac(2L) + 0,4 ac(3L) + 0,3 ac(4L)) x exp(-0,5 x (log2(BPM/115)/0,9)^2);
        - BPM cao điểm nhất đi vào lịch sử 5 lần, kết quả = TRUNG VỊ của lịch sử;
        - độ tin cậy = min(1, 12 x điểm cao nhất / (tổng điểm / 10)).
   Giả định chưa kiểm chứng 100% với bản gốc: cửa sổ Hann dạng JUCE (chia cho N-1), FFT không chuẩn hoá.
   KHÔNG đụng UI/HTML, KHÔNG thay bpmEngine.js. Chỉ chạy khi renderer.js bật chế độ "Kết hợp".
   Dùng thuần tính toán: const a = RsBpmLite.create({sampleRate}); a.push(float32Mono) -> mảng kết quả.
   Dùng có bắt âm thanh: RsBpm.init(audioContext, sourceNode); RsBpm.onResult(cb); RsBpm.stop().
   ========================================================== */
(function (root) {
    "use strict";
    var TARGET_SR = 11025, FRAME = 1024, HOP = 128, BINS = 464;
    var ONSET_MAX = 1289, ONSET_KEEP = 1033, MIN_ONSET = 206;
    var FPS = TARGET_SR / HOP;                 // 86,1328125 khung/giây
    var LAG_K = 60 * FPS;                      // 5167,96875: lag(khung) = LAG_K / BPM
    var BPM_MIN = 55, BPM_MAX = 215, BPM_STEP = 0.1, PRIOR_CENTER = 115, PRIOR_SIGMA = 0.9;
    var AC_SIZE = 380;                         // lag 0..379 (đủ cho 4 x lag lớn nhất ~94)
    var UPDATE_EVERY = 5512, MIN_BUFFER = 27562, BUF_MAX = 132300, SILENCE_MS = 1e-7;
    var HISTORY = 5, LOCAL_HALF = 21;

    // ---- FFT 1024 (radix-2) ----
    var bitrev = new Uint16Array(FRAME), cosT = new Float64Array(FRAME / 2), sinT = new Float64Array(FRAME / 2), hann = new Float64Array(FRAME);
    (function initTables() {
        var bits = 10, i, j, r;
        for (i = 0; i < FRAME; i++) { r = 0; for (j = 0; j < bits; j++) if (i & (1 << j)) r |= 1 << (bits - 1 - j); bitrev[i] = r; }
        for (i = 0; i < FRAME / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / FRAME); sinT[i] = -Math.sin(2 * Math.PI * i / FRAME); }
        for (i = 0; i < FRAME; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FRAME - 1));
    })();
    function fftMag(re, im, out) { // re/im: Float64Array(FRAME) đã nạp dữ liệu theo thứ tự thường; out: biên độ BINS bin đầu
        var n = FRAME, i, j, k, size, half, step, a, b, tr, ti, tmp;
        for (i = 0; i < n; i++) { j = bitrev[i]; if (j > i) { tmp = re[i]; re[i] = re[j]; re[j] = tmp; tmp = im[i]; im[i] = im[j]; im[j] = tmp; } }
        for (size = 2; size <= n; size <<= 1) {
            half = size >> 1; step = n / size;
            for (i = 0; i < n; i += size) {
                for (j = i, k = 0; j < i + half; j++, k += step) {
                    a = j; b = j + half;
                    tr = re[b] * cosT[k] - im[b] * sinT[k];
                    ti = re[b] * sinT[k] + im[b] * cosT[k];
                    re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
                }
            }
        }
        for (i = 0; i < BINS; i++) out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
    }

    function create(opts) {
        var sr = (opts && opts.sampleRate) || 48000;
        var ratio = sr / TARGET_SR;
        var ring = new Float32Array(BUF_MAX), wr = 0, count = 0, newSinceUpdate = 0, hopCount = 0;
        var phase = 0, acc = 0, accN = 0;
        var prevLog = new Float64Array(BINS), mags = new Float64Array(BINS), re = new Float64Array(FRAME), im = new Float64Array(FRAME);
        var onset = [], history = [], last = null;

        function pushFrame() {
            var i, idx = (wr - FRAME + BUF_MAX) % BUF_MAX, flux = 0, cur, d;
            for (i = 0; i < FRAME; i++) { re[i] = ring[(idx + i) % BUF_MAX] * hann[i]; im[i] = 0; }
            fftMag(re, im, mags);
            for (i = 0; i < BINS; i++) { cur = Math.log(1 + mags[i] * 1000); d = cur - prevLog[i]; prevLog[i] = cur; if (d > 0) flux += d; }
            onset.push(flux);
            if (onset.length > ONSET_MAX) onset.splice(0, onset.length - ONSET_KEEP);
        }

        function interp(ac, x) {
            var idx = Math.floor(x), f;
            if (idx >= 1 && idx + 1 < AC_SIZE) { f = x - idx; return (1 - f) * ac[idx] + f * ac[idx + 1]; }
            return 0;
        }

        function estimate() {
            var n0 = onset.length, n = Math.min(n0, ONSET_KEEP + 0), src = onset.slice(n0 - n), i, lag, s, w0, w1, c, env, ac, b, L, sc, best = 0, bestBpm = 0, sum = 0, prior, z;
            if (n < MIN_ONSET) return null;
            env = new Float64Array(n);
            for (i = 0; i < n; i++) {
                w0 = Math.max(0, i - LOCAL_HALF); w1 = Math.min(n - 1, i + LOCAL_HALF);
                s = 0; for (c = w0; c <= w1; c++) s += src[c];
                s /= (w1 - w0 + 1);
                env[i] = Math.max(0, src[i] - s);
            }
            ac = new Float64Array(AC_SIZE);
            for (lag = 1; lag < AC_SIZE && lag < n - 1; lag++) {
                s = 0; for (i = 0; i + lag < n; i++) s += env[i] * env[i + lag];
                ac[lag] = s / (n - lag);
            }
            for (b = BPM_MIN; b <= BPM_MAX + 1e-9; b += BPM_STEP) {
                L = LAG_K / b;
                z = Math.log(b / PRIOR_CENTER) / Math.LN2 / PRIOR_SIGMA;
                prior = Math.exp(-0.5 * z * z);
                sc = (interp(ac, L) + 0.6 * interp(ac, 2 * L) + 0.4 * interp(ac, 3 * L) + 0.3 * interp(ac, 4 * L)) * prior;
                sum += sc;
                if (sc > best) { best = sc; bestBpm = b; }
            }
            if (!(best > 0) || !(bestBpm > 0)) return null;
            return { bpm: bestBpm, conf: Math.max(0, Math.min(1, 12 * best / Math.max(sum / 10, 1e-12))) };
        }

        function decide() {
            var i, e = 0, est, sorted, med, nBuf = Math.min(count, BUF_MAX), start = (wr - nBuf + BUF_MAX) % BUF_MAX;
            for (i = 0; i < nBuf; i++) { var v = ring[(start + i) % BUF_MAX]; e += v * v; }
            if (e / Math.max(1, nBuf) < SILENCE_MS) return null; // im lặng: bỏ qua
            est = estimate();
            if (!est) return null;
            history.push(est.bpm); if (history.length > HISTORY) history.shift();
            sorted = history.slice().sort(function (a, b) { return a - b; });
            med = sorted[Math.floor(sorted.length / 2)];
            last = { bpm: med, rawBpm: est.bpm, confidence: est.conf, frames: onset.length };
            return last;
        }

        function push(samples) {
            var out = [], i, x, r;
            for (i = 0; i < samples.length; i++) {
                x = samples[i]; acc += x; accN++; phase += 1;
                if (phase >= ratio) {
                    phase -= ratio;
                    ring[wr] = acc / Math.max(1, accN); wr = (wr + 1) % BUF_MAX; if (count < BUF_MAX) count++;
                    acc = 0; accN = 0; hopCount++; newSinceUpdate++;
                    if (hopCount >= HOP && count >= FRAME) { hopCount = 0; pushFrame(); }
                    if (newSinceUpdate >= UPDATE_EVERY && count >= MIN_BUFFER) { newSinceUpdate = 0; r = decide(); if (r) out.push(r); }
                }
            }
            return out;
        }
        return { push: push, current: function () { return last; }, reset: function () { ring.fill(0); wr = 0; count = 0; newSinceUpdate = 0; hopCount = 0; phase = 0; acc = 0; accN = 0; prevLog.fill(0); onset = []; history = []; last = null; } };
    }

    var RsBpmLite = { create: create, FPS: FPS, TARGET_SR: TARGET_SR };

    // ---- Lớp bắt âm thanh (giống cách RsTune bắt âm thanh; chỉ chạy khi renderer.js bật) ----
    var audioCtx = null, sourceNode = null, processor = null, muteGain = null, enabled = false, analyzer = null, resultListener = null, lastResult = null;
    function teardownCapture() {
        try { if (processor) { processor.onaudioprocess = null; processor.disconnect(); } } catch (e) { /* bỏ qua */ }
        try { if (muteGain) muteGain.disconnect(); } catch (e) { /* bỏ qua */ }
        try { if (sourceNode && processor) sourceNode.disconnect(processor); } catch (e) { /* bỏ qua */ }
        processor = null; muteGain = null;
    }
    function onAudioProcess(e) {
        if (!enabled || !analyzer) return;
        var res;
        try { res = analyzer.push(e.inputBuffer.getChannelData(0)); } catch (err) { console.error("[RsBpm] lỗi phân tích (bỏ qua):", err); return; }
        for (var i = 0; i < res.length; i++) {
            lastResult = res[i];
            if (typeof resultListener === "function") { try { resultListener(res[i]); } catch (err2) { console.error("[RsBpm] callback lỗi:", err2); } }
        }
    }
    function startCapture() {
        if (processor || !enabled || !audioCtx || !sourceNode) return false;
        try {
            processor = audioCtx.createScriptProcessor(4096, 1, 1);
            muteGain = audioCtx.createGain(); muteGain.gain.value = 0; // không phát tiếng ra loa
            processor.onaudioprocess = onAudioProcess;
            sourceNode.connect(processor); processor.connect(muteGain); muteGain.connect(audioCtx.destination);
            return true;
        } catch (e) { console.error("[RsBpm] không bắt được âm thanh:", e); teardownCapture(); return false; }
    }
    var RsBpm = {
        setEnabled: function (on) { enabled = !!on; if (!enabled) { teardownCapture(); lastResult = null; } },
        isEnabled: function () { return enabled; },
        // Chu trình MỚI (đổi bài / bind lại nguồn / AUTO DETECT): xoá toàn bộ dữ liệu đã nghe.
        init: function (audioContext, source) {
            teardownCapture();
            audioCtx = audioContext || null; sourceNode = source || null; lastResult = null;
            analyzer = audioCtx ? create({ sampleRate: audioCtx.sampleRate }) : null;
            if (enabled && analyzer) startCapture();
        },
        stop: function () { teardownCapture(); lastResult = null; },
        onResult: function (cb) { resultListener = typeof cb === "function" ? cb : null; },
        getState: function () { return { enabled: enabled, capturing: !!processor, last: lastResult }; }
    };

    root.RsBpmLite = RsBpmLite;
    root.RsBpm = RsBpm;
    if (typeof module !== "undefined" && module.exports) module.exports = { RsBpmLite: RsBpmLite, RsBpm: RsBpm };
})(typeof window !== "undefined" ? window : globalThis);

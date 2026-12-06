/* ==========================================================
   RS KEY LITE — bộ dò Key NHẸ, độc lập (cho mục "Autokey tạm thời")
   ----------------------------------------------------------
   - Chỉ là module thuần tính toán: KHÔNG đụng UI/HTML, KHÔNG gọi reportAiResult,
     KHÔNG thay keyEngine.js. Tự viết lại từ thuật toán chuẩn đã quan sát
     (Hann + FFT 4096 @~11kHz, chroma 80-2000Hz, Pearson với profile Krumhansl-Kessler,
     độ tin cậy = độ khớp x độ tách, khoá key có trễ).
   - Dùng: const a = RsKeyLite.create({sampleRate}); a.push(float32Mono) -> trả sự kiện khi đổi key.
   ========================================================== */
(function (root) {
    "use strict";
    var NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    var KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    var KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    var N = 4096, HOP = 2048, TARGET_SR = 11025, F_MIN = 80, F_MAX = 2000, SNAP = 0.35;

    function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

    function pearsonRotated(chroma, profile, shift) {
        var mx = 0, my = 0, i;
        for (i = 0; i < 12; i++) { mx += chroma[(i + shift) % 12]; my += profile[i]; }
        mx /= 12; my /= 12;
        var sxy = 0, sxx = 0, syy = 0;
        for (i = 0; i < 12; i++) {
            var x = chroma[(i + shift) % 12] - mx, y = profile[i] - my;
            sxy += x * y; sxx += x * x; syy += y * y;
        }
        var d = Math.sqrt(sxx * syy);
        return d > 1e-12 ? sxy / d : 0;
    }

    // FFT radix-2 phức tại chỗ
    function fft(re, im) {
        var n = re.length, i, j = 0, k, t;
        for (i = 1; i < n; i++) {
            var bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (var len = 2; len <= n; len <<= 1) {
            var ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
            for (i = 0; i < n; i += len) {
                var cr = 1, ci = 0, half = len >> 1;
                for (k = 0; k < half; k++) {
                    var a = i + k, b = a + half;
                    var xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
                    var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
                }
            }
        }
    }

    function create(opts) {
        opts = opts || {};
        var sr = opts.sampleRate || 48000;
        var minConfidence = opts.minConfidence != null ? opts.minConfidence : 0.5;
        var holdSeconds = opts.holdSeconds != null ? opts.holdSeconds : 2.5;
        var hysteresis = opts.hysteresis != null ? opts.hysteresis : 0.04;
        var tau = opts.tauSeconds != null ? opts.tauSeconds : 6;
        var decim = Math.max(1, Math.floor(sr / TARGET_SR));
        var asr = sr / decim;
        var hopSec = decim * HOP / sr;
        var decay = Math.exp(-hopSec / Math.max(tau, 1e-6));

        var win = new Float32Array(N), binPc = new Int8Array(N / 2 + 1), b;
        for (b = 0; b < N; b++) win[b] = 0.5 - 0.5 * Math.cos(2 * Math.PI * b / N);
        for (b = 0; b <= N / 2; b++) {
            binPc[b] = -1;
            var f = b * asr / N;
            if (f < F_MIN || f > F_MAX) continue;
            var midi = 12 * Math.log2(f / 440) + 69, r = Math.round(midi);
            if (Math.abs(midi - r) > SNAP) continue;
            binPc[b] = ((r % 12) + 12) % 12;
        }

        var ring = new Float32Array(N), wpos = 0, filled = 0, sinceHop = 0, acc = 0, accN = 0;
        var re = new Float64Array(N), im = new Float64Array(N);
        var chromaAcc = new Float64Array(12);
        var lastChroma = null, lastScores = null;
        var st = { locked: false, idx: -1, lockConf: 0, pendIdx: -1, pendT: 0, confidence: 0, best: -1 };

        function decide(scores) {
            var b1 = 0, b2 = -1, i;
            for (i = 1; i < 24; i++) if (scores[i] > scores[b1]) b1 = i;
            for (i = 0; i < 24; i++) if (i !== b1 && (b2 < 0 || scores[i] > scores[b2])) b2 = i;
            var r1 = scores[b1], r2 = scores[b2];
            var conf = clamp01((r1 - r2) / 0.08) * clamp01((r1 - 0.45) / 0.35);
            st.confidence = conf; st.best = b1;
            var changed = false;
            if (st.locked) st.lockConf = clamp01(0.8 * st.lockConf + 0.2 * clamp01((scores[st.idx] - 0.45) / 0.35));
            var better = !st.locked || r1 > scores[st.idx] + hysteresis;
            if (b1 !== st.idx && conf >= minConfidence && better) {
                st.pendT = (b1 === st.pendIdx) ? st.pendT + hopSec : hopSec;
                st.pendIdx = b1;
                var need = st.locked ? holdSeconds : Math.min(1, holdSeconds * 0.25);
                if (st.pendT >= need) {
                    st.locked = true; st.idx = b1; st.lockConf = conf; changed = true;
                    st.pendIdx = -1; st.pendT = 0;
                }
            } else { st.pendIdx = -1; st.pendT = 0; }
            return changed;
        }

        function analyzeFrame() {
            var i;
            for (i = 0; i < N; i++) { re[i] = ring[(wpos + i) % N] * win[i]; im[i] = 0; }
            fft(re, im);
            var chroma = new Float64Array(12), tot = 0;
            for (i = 1; i <= N / 2; i++) {
                var pc = binPc[i]; if (pc < 0) continue;
                var v = Math.log1p(Math.hypot(re[i], im[i]) / N * 200);
                chroma[pc] += v; tot += v;
            }
            if (tot < 1e-4) return null; // im lặng: giữ nguyên trạng thái
            for (i = 0; i < 12; i++) chromaAcc[i] = decay * chromaAcc[i] + chroma[i] / tot;
            var s = 0; for (i = 0; i < 12; i++) s += chromaAcc[i];
            if (s <= 0) return null;
            var c = new Float64Array(12); for (i = 0; i < 12; i++) c[i] = chromaAcc[i] / s;
            var scores = new Float64Array(24);
            for (i = 0; i < 12; i++) { scores[i] = pearsonRotated(c, KK_MAJOR, i); scores[12 + i] = pearsonRotated(c, KK_MINOR, i); }
            lastChroma = c; lastScores = scores;
            return decide(scores) ? true : false;
        }

        function snapshot() {
            var k = st.locked ? st.idx : st.best;
            if (k < 0) return null;
            return { key: NOTE_NAMES[k % 12] + (k >= 12 ? " Minor" : " Major"), rootIndex: k % 12,
                mode: k >= 12 ? "Minor" : "Major", locked: st.locked, confidence: st.confidence,
                chroma: lastChroma ? Array.prototype.slice.call(lastChroma) : null, scores: lastScores ? Array.prototype.slice.call(lastScores) : null };
        }

        function pushMono(samples) {
            var events = [];
            for (var n = 0; n < samples.length; n++) {
                acc += samples[n]; accN++;
                if (accN < decim) continue;
                ring[wpos] = acc / decim; acc = 0; accN = 0;
                wpos = (wpos + 1) % N; if (filled < N) filled++;
                if (++sinceHop >= HOP) {
                    sinceHop = 0;
                    if (filled >= N) { var ch = analyzeFrame(); if (ch === true) events.push(snapshot()); }
                }
            }
            return events;
        }
        return { push: pushMono, current: snapshot, config: { decim: decim, analysisRate: asr, hopSeconds: hopSec, decay: decay } };
    }

    var api = { create: create, NOTE_NAMES: NOTE_NAMES, _pearsonRotated: pearsonRotated };
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    root.RsKeyLite = api;
})(typeof window !== "undefined" ? window : globalThis);

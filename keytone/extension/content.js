(function() {
    'use strict';

    // ===== DÒ TONE BÀI HÁT =====
    const NOTES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    const MAJOR = [5.0,2.0,3.5,2.0,4.5,4.0,2.0,4.5,2.0,3.5,1.5,4.0];
    const MINOR = [5.0,2.0,3.5,4.5,2.0,4.0,2.0,4.5,3.5,2.0,1.5,4.0];

    const FIRST_SEC = 15;    // dò lần 1 sau 15 giây nghe nhạc
    const SECOND_SEC = 15;   // dò lần 2 sau thêm 15 giây nữa

    let audioCtx = null, analyser = null, freqData = null;
    let fine = new Array(36).fill(0);
    let sampleCount = 0;
    let lastVideoId = "";
    let currentKey = "";
    let phase = 0;           // 0: đang nghe lần 1 | 1: đã chốt lần 1 | 2: đã chốt lần 2 (xong)
    let listened = 0, lastT = 0;   // số giây nhạc đã nghe thật (tính theo đồng hồ, không phụ thuộc số mẫu)
    let titleKey = "";             // tone đọc từ tiêu đề video (nếu có)
    let staleTitle = "", changeAt = 0;
    let lastSent = "", lastSentAt = 0;   // TUNE-NEW-02

    const resetKey = () => {
        fine.fill(0);
        sampleCount = 0;
        currentKey = "";
        phase = 0;
        listened = 0;
        lastT = 0;
        titleKey = "";
    };

    // Đọc tone ghi sẵn trong tiêu đề: "Tone Nam Bbm", "Tone Nữ (Am)", "Tone: C#m", "Tone Nam Dm Beat"...
    const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const titleKeyOf = (t) => {
        const m = t.match(/(?:[Tt]one|TONE)\s*[:\-]?\s*(?:[Nn]am|NAM|[Nn]ữ|NỮ|[Nn]u|NU)?\s*[:\-]?\s*\(?\s*([A-G])([#b♯♭]?)(m|min)?\s*\)?(?=\s*(?:$|[|\-–—•·,\[\]()\/]|(?:[Bb]eat|BEAT|[Cc]huẩn|CHUẨN|[Kk]araoke|KARAOKE)(?![A-Za-z])))/);
        if (!m) return "";
        let pc = PC[m[1]];
        if (m[2] === "#" || m[2] === "♯") pc += 1;
        else if (m[2] === "b" || m[2] === "♭") pc -= 1;
        return NOTES[(pc + 12) % 12] + (m[3] ? "m" : "");
    };

    const setupAudio = (video) => {
        if (video._keyHooked || video._keyFailed) return;
        try {
            audioCtx = new AudioContext();
            const src = audioCtx.createMediaElementSource(video);
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 32768;
            analyser.smoothingTimeConstant = 0;
            freqData = new Float32Array(analyser.frequencyBinCount);
            src.connect(analyser);
            analyser.connect(audioCtx.destination); // giữ nguyên âm thanh ra loa
            video.addEventListener('play', () => audioCtx.resume());
            video._keyHooked = true;
        } catch (e) {
            video._keyFailed = true;   // chỉ thử một lần, tránh tạo AudioContext liên tục
            throw e;
        }
    };

    const correlate = (a, b) => {
        const n = a.length;
        const ma = a.reduce((s, x) => s + x, 0) / n;
        const mb = b.reduce((s, x) => s + x, 0) / n;
        let num = 0, da = 0, db = 0;
        for (let i = 0; i < n; i++) {
            num += (a[i] - ma) * (b[i] - mb);
            da += (a[i] - ma) ** 2;
            db += (b[i] - mb) ** 2;
        }
        return num / Math.sqrt(da * db || 1);
    };

    const collect = () => {
        analyser.getFloatFrequencyData(freqData);
        const binHz = audioCtx.sampleRate / analyser.fftSize;
        const lo = Math.floor(100 / binHz), hi = Math.ceil(1600 / binHz);
        let maxDb = -Infinity;
        for (let i = lo; i <= hi; i++) if (freqData[i] > maxDb) maxDb = freqData[i];
        if (maxDb < -100) { setStatus("khong-co-tieng"); return; }

        for (let k = 0; k < 36; k++) fine[k] *= 0.9995;

        for (let i = lo + 1; i < hi; i++) {
            const a = freqData[i - 1], b = freqData[i], c = freqData[i + 1];
            if (b < maxDb - 30 || b <= a || b < c) continue;
            const p = 0.5 * (a - c) / (a - 2 * b + c);
            const f = (i + p) * binHz;
            const midi = 69 + 12 * Math.log2(f / 440);
            const bin = ((Math.round(midi * 3) % 36) + 36) % 36;
            fine[bin] += Math.pow(10, (b - maxDb) / 40);
        }
        sampleCount++;
    };

    const detectKey = () => {
        let s = 0, bestMass = -1;
        for (let t = -1; t <= 1; t++) {
            let mass = 0;
            for (let k = 0; k < 12; k++) mass += fine[(3 * k + t + 36) % 36];
            if (mass > bestMass) { bestMass = mass; s = t; }
        }
        const chroma = new Array(12).fill(0);
        for (let k = 0; k < 12; k++)
            for (let j = -1; j <= 1; j++) chroma[k] += fine[(3 * k + s + j + 36) % 36];

        let best = -1, bestScore = -2, bestMaj = 0, bestMin = 0;
        for (let r = 0; r < 12; r++) {
            const maj = correlate(chroma.map((_, i) => chroma[(i + r) % 12]), MAJOR);
            const min = correlate(chroma.map((_, i) => chroma[(i + r + 9) % 12]), MINOR);
            const score = (maj + min) / 2;
            if (score > bestScore) { bestScore = score; best = r; bestMaj = maj; bestMin = min; }
        }
        const minor = bestMin > bestMaj;
        return { tonic: minor ? (best + 9) % 12 : best, minor: minor };
    };

    const setStatus = (s) => { if (!currentKey || currentKey.length > 3) currentKey = s; };

    const keyName = () => {
        const k = detectKey();
        return NOTES[k.tonic] + (k.minor ? "m" : "");
    };

    const analyseTick = () => {
        if (phase >= 2) return;                       // đã dò đủ 2 lần: dừng hẳn
        const video = document.querySelector("video.html5-main-video");
        if (!video || video.paused || video.seeking || document.querySelector(".ad-showing")) { lastT = 0; return; }
        try {
            // Chưa bấm gì trên trang thì Chrome chặn âm thanh: chờ, tránh làm video bị câm
            if (!video._keyHooked && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
                setStatus("cho-bam-trang");
                return;
            }
            if (video._keyFailed) { setStatus("loi-hook-am-thanh"); return; }
            setupAudio(video);
            if (audioCtx.state === "suspended") audioCtx.resume();
            if (audioCtx.state !== "running") { setStatus("ctx-" + audioCtx.state); return; }

            const before = sampleCount;
            collect();
            if (sampleCount === before) { lastT = 0; return; }   // im lặng: collect đã báo trạng thái
            const now = performance.now();
            if (lastT) listened += Math.min((now - lastT) / 1000, 2);
            lastT = now;
            const sec = listened;                        // số giây nhạc đã nghe thật sự

            if (phase === 0) {
                if (sec < FIRST_SEC) { setStatus("dang-nghe-" + Math.floor(sec)); return; }
                currentKey = keyName();                  // lần 1  -> <A>
                phase = 1;
            } else if (sec >= FIRST_SEC + SECOND_SEC) {
                currentKey = keyName() + ":2";           // lần 2  -> <A:2>  (dữ liệu cộng dồn 30 giây)
                phase = 2;
            }
        } catch (e) { setStatus("loi-" + e.name); console.error("[KeyTone]", e); }
    };
    setInterval(analyseTick, 150);

    const updateTitle = () => {
        let video = document.querySelector("video.html5-main-video");

        if (video) {
            let sec = Math.floor(video.currentTime);
            let dur = (isFinite(video.duration) && video.duration > 0) ? "/" + Math.floor(video.duration) + "s" : "";
            let videoId = new URLSearchParams(window.location.search).get("v") || "";
            let baseTitle = document.title;   // TUNE-NEW-02: tiêu đề không còn bị thêm tiền tố nên đọc thẳng

            if (videoId !== lastVideoId) {
                lastVideoId = videoId;
                resetKey();
                staleTitle = baseTitle;      // tiêu đề này có thể vẫn là của bài trước
                changeAt = Date.now();
            }

            // Ưu tiên tone ghi sẵn trong tiêu đề video (vd "Tone Nam Bbm") -> khỏi phải dò âm thanh
            if (!titleKey && (baseTitle !== staleTitle || Date.now() - changeAt > 4000)) {
                const tk = titleKeyOf(baseTitle);
                if (tk) { titleKey = tk; currentKey = tk + ":t"; phase = 2; }
            }

            // TUNE-NEW-02: KHÔNG ghi vào tiêu đề tab nữa (tránh đụng tiện ích Now Playing). Báo Key về Menu qua service_worker.js (POST 127.0.0.1:8765/tune-key).
            // Thuật toán dò ở trên giữ NGUYÊN; chỉ đổi nơi báo kết quả. Tone hợp lệ: <A> <A:2> <A:t> ; còn lại là chữ trạng thái.
            const isTone = /^[A-G]#?m?(:2|:t)?$/.test(currentKey);
            const msg = { type: 'tune-key', video_id: videoId, tone: isTone ? currentKey : '', status: isTone ? '' : currentKey };
            const sig = msg.video_id + '|' + msg.tone + '|' + msg.status;
            if (videoId && (sig !== lastSent || Date.now() - lastSentAt > 1000)) {
                lastSent = sig; lastSentAt = Date.now();
                try { chrome.runtime.sendMessage(msg); } catch (_) {}
            }
        }
    };

    setInterval(updateTitle, 500);

    const target = document.querySelector('title');
    if (target) {
        const observer = new MutationObserver((mutations) => {
            mutations.forEach(() => {
                updateTitle();
            });
        });
        observer.observe(target, { childList: true });
    }
})();

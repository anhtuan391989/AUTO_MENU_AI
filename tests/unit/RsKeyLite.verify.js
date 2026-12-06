"use strict";
// Kiểm thử RsKeyLite bằng tín hiệu tổng hợp (hợp âm nhiều hoà âm). KHÔNG chứng minh độ chính xác trên nhạc thật.
const path = require("path");
const RK = require(path.join(__dirname, "..", "..", "ui", "js", "engines", "rsKeyLite.js"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };

function chord(sr, secs, midis, harmonics = 5) {
    const n = Math.floor(sr * secs), out = new Float32Array(n);
    for (const m of midis) {
        const f0 = 440 * Math.pow(2, (m - 69) / 12);
        for (let h = 1; h <= harmonics; h++) {
            const f = f0 * h; if (f > sr / 2 * 0.9) break;
            const a = Math.pow(0.5, h - 1); // hoà âm giảm nhanh (gần nhạc cụ thật); 1/h làm hoà âm bậc 3 (quãng 5) lấn át
            for (let i = 0; i < n; i++) out[i] += a * Math.sin(2 * Math.PI * f * i / sr);
        }
    }
    let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(out[i]));
    for (let i = 0; i < n; i++) out[i] /= (mx * 2);
    return out;
}
function run(sr, progression, secsEach) {
    const a = RK.create({ sampleRate: sr });
    let last = null;
    for (const ch of progression) { const ev = a.push(chord(sr, secsEach, ch)); if (ev.length) last = ev[ev.length - 1]; }
    return { last, cur: a.current(), a };
}
// Cấu trúc nhạc có tonic chiếm nhiều thời gian (như nhạc thật); mỗi hợp âm 2s, chroma nhớ ~6s (tau mặc định)
const C = [48, 52, 55], F = [53, 57, 60], G = [55, 59, 62], Am = [57, 60, 64], Dm = [50, 53, 57], E = [52, 56, 59], D = [50, 54, 57], Em = [52, 55, 59];
const progC = [C, C, F, C, G, C, Am, F, C, C, G, C, F, C, C, C];
const progAm = [Am, Am, Dm, Am, E, Am, Am, Dm, Am, Am, E, Am, Dm, Am, Am, Am];
const progG = [G, G, C, G, D, G, Em, C, G, G, D, G, C, G, G, G];
const feed = (a, sr, prog, secs) => { for (const ch of prog) a.push(chord(sr, secs, ch)); };
for (const sr of [44100, 48000]) {
    let a = RK.create({ sampleRate: sr }); feed(a, sr, progC, 2);
    ok(a.current() && a.current().key === "C Major", `sr=${sr}: nhạc C -> C Major (got ${a.current() && a.current().key})`);
    a = RK.create({ sampleRate: sr }); feed(a, sr, progAm, 2);
    ok(a.current() && a.current().key === "A Minor", `sr=${sr}: nhạc Am -> A Minor (got ${a.current() && a.current().key})`);
    // đổi bài: C Major -> G Major, phải đổi (có trễ), không đổi ngay lập tức
    a = RK.create({ sampleRate: sr }); feed(a, sr, progC, 2);
    const k1 = a.current().key;
    let events = []; for (const ch of progG.concat(progG)) events = events.concat(a.push(chord(sr, 2, ch)));
    ok(k1 === "C Major" && a.current().key === "G Major" && events.length >= 1, `sr=${sr}: đổi C Major -> G Major (got ${k1} -> ${a.current().key}, ${events.length} sự kiện)`);
}
// im lặng: không sinh key, không crash
{ const a = RK.create({ sampleRate: 48000 }); const ev = a.push(new Float32Array(48000 * 10)); ok(ev.length === 0 && a.current() === null, "im lặng -> không có key"); }
// cấu hình
{ const a = RK.create({ sampleRate: 48000 }); ok(a.config.decim === 4 && Math.abs(a.config.analysisRate - 12000) < 1e-9, "48k -> decim 4, 12kHz"); }
console.log(`\n${pass} pass / ${fail} fail`); process.exit(fail ? 1 : 0);

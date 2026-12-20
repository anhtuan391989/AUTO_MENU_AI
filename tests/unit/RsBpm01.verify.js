/**
 * RsBpm01.verify.js — COMBO-BPM-01: bộ dò BPM nhanh kiểu RS Karaoke trong chế độ "Kết hợp".
 * A) thuật toán rsBpmLite.js với nhịp trống tổng hợp BPM biết trước; B) khối nối trong renderer.js chạy bằng mã thật qua vm.
 * Chạy: node tests/unit/RsBpm01.verify.js
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.error('  FAIL ', m); } };
const { RsBpmLite, RsBpm } = require(path.join(__dirname, '../../ui/js/engines/rsBpmLite.js'));

function song(bpm, sr, secs) {
    const n = Math.floor(sr * secs), x = new Float32Array(n), beat = 60 / bpm * sr;
    let seed = 1; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5;
    for (let t = 0; t * beat < n; t++) { const s = Math.floor(t * beat); for (let i = 0; i < 0.12 * sr && s + i < n; i++) x[s + i] += 0.8 * Math.exp(-i / (0.03 * sr)) * Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-i / (0.01 * sr))) * i / sr); }
    for (let t = 0; t * beat / 2 < n; t++) { const s = Math.floor(t * beat / 2 + beat / 4); for (let i = 0; i < 0.03 * sr && s + i < n; i++) x[s + i] += 0.5 * Math.exp(-i / (0.006 * sr)) * rnd(); }
    return x;
}
function run(x, sr) { const a = RsBpmLite.create({ sampleRate: sr }); const res = []; let firstAt = null; for (let i = 0; i < x.length; i += 4096) for (const q of a.push(x.subarray(i, i + 4096))) { res.push(q); if (firstAt === null) firstAt = (i + 4096) / sr; } return { res, firstAt, last: res[res.length - 1] }; }

console.log('A) thuật toán');
for (const sr of [48000, 44100]) for (const bpm of [90, 100, 120, 128, 140]) {
    const r = run(song(bpm, sr, 25), sr);
    ok(r.last && Math.abs(r.last.bpm - bpm) / bpm < 0.02, `sr ${sr}: ${bpm} BPM -> ${r.last && r.last.bpm.toFixed(1)} (sai số < 2%)`);
    ok(r.firstAt !== null && r.firstAt <= 3.2, `sr ${sr}: ${bpm} BPM có kết quả đầu sau ${r.firstAt && r.firstAt.toFixed(1)}s (<= 3,2s)`);
}
const r120 = run(song(120, 48000, 25), 48000);
ok(r120.last.confidence > 0.3 && r120.last.confidence <= 1, 'độ tin cậy trong (0.3, 1]: ' + r120.last.confidence.toFixed(2));
ok(r120.res.length >= 30, 'cập nhật mỗi ~0,5s (>= 30 kết quả trong 25s): ' + r120.res.length);
ok(run(new Float32Array(48000 * 12), 48000).res.length === 0, 'im lặng -> không báo BPM');
const brief = run(song(120, 48000, 2), 48000); ok(brief.res.length === 0, 'dưới 2,5s âm thanh -> chưa báo');
{ const a = RsBpmLite.create({ sampleRate: 48000 }); const x = song(120, 48000, 12); for (let i = 0; i < x.length; i += 4096) a.push(x.subarray(i, i + 4096)); ok(a.current() && a.current().bpm > 0, 'current() có giá trị'); a.reset(); ok(a.current() === null, 'reset() xoá sạch'); }
ok(typeof RsBpm.init === 'function' && typeof RsBpm.stop === 'function' && typeof RsBpm.onResult === 'function', 'RsBpm có init/stop/onResult');
RsBpm.setEnabled(true); RsBpm.init(null, null); ok(RsBpm.getState().capturing === false, 'init không có AudioContext -> không bắt âm thanh, không lỗi'); RsBpm.stop(); RsBpm.setEnabled(false);

console.log('B) khối nối trong renderer.js');
const src = fs.readFileSync(path.join(__dirname, '../../ui/js/renderer.js'), 'utf8');
const bi = src.indexOf('// ---- COMBO-BPM-01'), ei = src.indexOf('// ---- COMBO-01: logic chế độ');
ok(bi > 0 && ei > bi, 'tìm thấy khối COMBO-BPM-01');
const code = src.slice(bi, ei);
function mk(o) {
    o = o || {}; const el = { textContent: '-- BPM' }, cur = { textContent: 'LISTENING' }, log = [];
    const sb = { __aiCycleGen: 1, __comboOn: () => o.combo !== false, BPMEngine: { getCurrentBpm: () => o.confirmed || null },
        document: { getElementById: (id) => id === 'bpmValue' ? el : cur }, aiDiag: (n, d) => log.push([n, d]), Date, Math, Promise, console };
    vm.createContext(sb); vm.runInContext(code, sb); return { sb, el, cur, log };
}
{ const t = mk(); t.sb.__comboBpmOnResult({ bpm: 127.6, confidence: 0.5 }); ok(t.el.textContent === '~128 BPM', 'chưa chốt: hiện "~128 BPM" tạm: ' + t.el.textContent); ok(t.cur.textContent === 'LISTENING', '#currentBpm (sentinel) KHÔNG bị đụng'); }
{ const t = mk(); t.sb.__comboBpmOnResult({ bpm: 120, confidence: 0.1 }); ok(t.el.textContent === '-- BPM', 'tin cậy < 0,30: không hiện'); }
{ const t = mk({ combo: false }); t.sb.__comboBpmOnResult({ bpm: 120, confidence: 0.9 }); ok(t.el.textContent === '-- BPM', 'không ở chế độ Kết hợp: không làm gì'); }
{ const t = mk({ confirmed: 124 }); t.sb.__comboBpmOnResult({ bpm: 124.4, confidence: 0.6 }); ok(t.el.textContent === '-- BPM', 'BPMEngine đã chốt: KHÔNG ghi đè ô BPM'); ok(t.log.length === 1 && t.log[0][1].rel === 'same', 'ghi nhật ký so sánh: same'); t.sb.__comboBpmOnResult({ bpm: 124.4, confidence: 0.6 }); ok(t.log.length === 1, 'nhật ký giới hạn 1 lần / 5s'); }
{ const t = mk({ confirmed: 70 }); t.sb.__comboBpmOnResult({ bpm: 140, confidence: 0.7 }); ok(t.log[0][1].rel === 'RS=2x', 'nhận ra lệch gấp đôi: ' + t.log[0][1].rel); ok(t.el.textContent === '-- BPM', 'lệch gấp đôi chỉ ghi nhật ký, không đổi số hiển thị'); }
{ const t = mk(); t.sb.__comboBpmOnResult({ bpm: 128, confidence: 0.5 }); t.sb.__comboBpmOnResult({ bpm: NaN, confidence: 0.5 }); t.sb.__comboBpmOnResult(null); ok(t.el.textContent === '~128 BPM', 'dữ liệu rác không làm hỏng'); }
ok(!/reportAiResult|currentBpm/.test(code.replace(/\/\/.*$/gm, '')), 'khối không gọi reportAiResult và không ghi #currentBpm');
ok(/function __akApplyBind[\s\S]*__comboBpmBind\(\)/.test(src), '__akApplyBind gọi __comboBpmBind khi Kết hợp');
ok(/RsBpm\.setEnabled\(false\)[^\n]*COMBO-BPM-01/.test(src), 'engine tắt khi không ở chế độ Kết hợp');
ok((src.match(/RsBpm\.stop\(\)/g) || []).length >= 2, 'RsBpm.stop() cùng chỗ RsTune.stop()');
console.log(`\nKẾT QUẢ: ${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);

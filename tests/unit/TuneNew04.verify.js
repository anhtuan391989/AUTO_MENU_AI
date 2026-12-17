/**
 * TuneNew04.verify.js — TUNE-NEW-04: trạng thái Tune New hiện trong ô Key; chỉ tab đang phát mới báo Key.
 * Chạy: node tests/unit/TuneNew04.verify.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  OK  ', l); } else { fail++; console.error('  FAIL ', l); } };

const rd = read('ui/js/renderer.js');
const from = rd.indexOf('function __tuneNewPaint()');
const fnSrc = rd.slice(from, rd.indexOf('function __akShowStatus(', from));
const line = { textContent: 'AI Detect: LISTENING', title: '' }, label = { textContent: 'ACTIVE: AI DETECT' };
const s = { on: true, src: 'ai', state: { lockedKey: null, status: '' } };
const ctx = {
    aiKeyDetectLineEl: line, __tuneNewOn: () => s.on, getActiveSourceName: () => s.src,
    TuneNew: { getState: () => s.state }, document: { getElementById: (id) => (id === 'activeSourceLabel' ? label : null) }
};
vm.runInNewContext(fnSrc, ctx);
ctx.__tuneNewPaint();
ok(line.textContent === 'Tune New: ĐANG NGHE' && label.textContent === 'ACTIVE: TUNE NEW', 'mới bật -> "Tune New: ĐANG NGHE"');
s.state = { lockedKey: null, status: 'ĐANG NGHE (7s)' }; ctx.__tuneNewPaint();
ok(line.textContent === 'Tune New: ĐANG NGHE (7s)' && line.title === line.textContent, 'đếm giây, rê chuột đọc đủ');
s.state = { lockedKey: 'A Minor', status: 'ĐÃ CHỐT (lần 1)' }; s.src = 'songDb'; label.textContent = 'ACTIVE: DATABASE'; ctx.__tuneNewPaint();
ok(line.textContent === 'Tune New: A Minor · ĐÃ CHỐT (lần 1)' && label.textContent === 'ACTIVE: DATABASE', 'Database đang dùng: vẫn thấy Tune New, không đổi nhãn nguồn');
s.on = false; line.textContent = 'AI Detect: G Major'; ctx.__tuneNewPaint();
ok(line.textContent === 'AI Detect: G Major' && line.title === '', 'tắt Tune New -> không đụng ô Key');
ok(!/currentKey/.test(fnSrc), 'không ghi vào #currentKey (ô được lưu cấu hình)');
// chạy đúng dòng nhận "tune-key" của main.js
const row = read('app/main.js').split('\n').find((l) => l.includes('youtubeSession.on("tune-key"'));
let handler = null, snap = null; const got = [];
vm.runInNewContext('let __lastTuneKeyLog = "";\n' + row, { console: { log: () => {} }, sendToRenderer: (c, t) => got.push(t.videoId),
    youtubeSession: { on: (n, f) => { handler = f; }, getLatestSnapshot: () => snap } });
const msg = (videoId) => handler({ videoId, tone: 'Am', status: '' });
msg('aaaaaaaaaaa'); snap = { isPlaying: true, videoId: 'bbbbbbbbbbb' }; msg('aaaaaaaaaaa'); msg('bbbbbbbbbbb');
snap = { isPlaying: false, videoId: 'bbbbbbbbbbb' }; msg('ccccccccccc');
ok(got.join() === 'aaaaaaaaaaa,bbbbbbbbbbb,ccccccccccc', 'đang phát video B -> bỏ Key của tab khác; không biết/đang dừng -> nhận như cũ');
// TUNE-NEW-05: tin rỗng (video đang dừng / quảng cáo) không bị vứt
const Sess = require('../../core/integration/YoutubeExtensionSession.js');
const ses = new Sess({ port: 0 }); const ev = []; ses.on('tune-key', (t) => ev.push(t.status));
ses.ingestTuneKey({ video_id: 'abcdefghijk', tone: '', status: '' });
ses.ingestTuneKey({ video_id: 'abcdefghijk', tone: 'Zz', status: '' });
ok(ev.join() === 'cho-phat-nhac', 'tin rỗng -> "đã kết nối"; tone sai vẫn bị bỏ');
ok(/"cho-phat-nhac"\) return "ĐÃ KẾT NỐI/.test(read('ui/js/engines/tuneNewEngine.js')), 'ô Key có câu cho trạng thái này');
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);

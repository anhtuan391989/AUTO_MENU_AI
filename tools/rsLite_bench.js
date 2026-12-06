// tools/keybench/rsLite_bench.js — Đo độ chính xác của RsKeyLite (thuật toán theo RS Key Pro) trên nhạc thật có Key đã biết.
// KHÔNG sửa file nào trong dự án. Cần ffmpeg trong PATH. Chạy:
//   node tools\keybench\rsLite_bench.js [--songs "G:\AUTO_MENU_AI\tools\keybench"] [--truth "file.csv"] [--limit 120]
// Đo riêng BEAT (không giọng hát): để beat vào 1 thư mục (1.mp3, 2.mp3...), tạo file truth theo mẫu truth.csv (stt,ten_bai,key_that), rồi dùng --songs và --truth.
// Mặc định lấy nhạc ngay trong thư mục tools/keybench (1.mp3, 2.mp3 ... khớp truth.csv).
'use strict';
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const SONGS = arg('songs', __dirname), TRUTH = arg('truth', path.join(__dirname, 'truth.csv')), LIMIT = +arg('limit', 120), SR = 44100;
const RK = require(path.join(__dirname, '..', '..', 'ui', 'js', 'engines', 'rsKeyLite.js'));
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FLAT = { DB: 'C#', EB: 'D#', GB: 'F#', AB: 'G#', BB: 'A#' };
function parseKey(t) {
  const m = /^([A-Ga-g])([#b]?)\s*(.*)$/.exec(String(t || '').trim());
  if (!m) return null;
  const root = m[2] === 'b' ? FLAT[m[1].toUpperCase() + 'B'] : m[1].toUpperCase() + m[2];
  if (NOTE.indexOf(root) < 0) return null;
  const rest = m[3].trim().toLowerCase();
  return { pc: NOTE.indexOf(root), minor: (rest.startsWith('m') && !rest.startsWith('maj')) || rest.startsWith('min') };
}
function judge(truth, found) { // giống run_bench.py: DUNG / TUONG DUONG (song song) / SAI
  const t = parseKey(truth), f = parseKey(found); if (!f || !t) return '---';
  if (t.pc === f.pc && t.minor === f.minor) return 'DUNG';
  if (t.minor && !f.minor && f.pc === (t.pc + 3) % 12) return 'TUONG DUONG';
  if (!t.minor && f.minor && f.pc === (t.pc + 9) % 12) return 'TUONG DUONG';
  return 'SAI';
}
const label = (s) => s ? s.key.replace(' Major', '').replace(' Minor', 'm') : null;
const truth = {};
fs.readFileSync(TRUTH, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1).forEach((l) => {
  const c = l.split(','); if (c.length >= 3 && /^\d+$/.test(c[0].trim())) truth[+c[0]] = { title: c[1].trim(), key: c[2].trim() };
});
// baseline Python (results.csv) nếu có
const base = {};
if (TRUTH === path.join(__dirname, 'truth.csv')) try {
  const lines = fs.readFileSync(path.join(__dirname, 'results.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const h = lines[0].split(','), iS = h.indexOf('stt'), iF = h.indexOf('fast_verdict');
  lines.slice(1).forEach((l) => { const c = l.split(','); base[+c[iS]] = c[iF]; });
} catch (e) { /* không có baseline */ }
const MARKS = [8, 20, 45, 90, LIMIT];
const files = fs.readdirSync(SONGS).filter((f) => /^\s*\d+\.(mp3|wav|flac|m4a|ogg)$/i.test(f)).sort((a, b) => parseInt(a) - parseInt(b));
const rows = [];
for (const f of files) {
  const n = parseInt(f); if (!truth[n]) continue;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(SONGS, f), '-t', String(LIMIT), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0 || !r.stdout.length) { console.log(n, 'LỖI ffmpeg'); continue; }
  const pcm = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 4));
  const a = RK.create({ sampleRate: SR });
  const at = {}; let pos = 0, firstLockSec = null;
  for (const m of MARKS) {
    const end = Math.min(pcm.length, Math.floor(m * SR));
    while (pos < end) {
      const e2 = Math.min(end, pos + 4096);
      const ev = a.push(pcm.subarray(pos, e2));
      if (ev.length && firstLockSec === null) firstLockSec = +(e2 / SR).toFixed(1);
      pos = e2;
    }
    at[m] = label(a.current());
  }
  const row = { n, title: truth[n].title, truth: truth[n].key, firstLockSec };
  MARKS.forEach((m) => { row['k' + m] = at[m]; row['v' + m] = judge(truth[n].key, at[m]); });
  row.base = base[n] || '';
  rows.push(row);
  console.log(String(n).padStart(2), truth[n].title.slice(0, 24).padEnd(24), 'that=' + truth[n].key.padEnd(4), MARKS.map((m) => m + 's:' + String(at[m]).padEnd(4) + (row['v' + m] === 'DUNG' ? '✔' : row['v' + m] === 'TUONG DUONG' ? '~' : '✘')).join(' '), 'chốt@' + firstLockSec + 's');
}
const sum = (k, f) => rows.filter(f || (() => true)).filter((r) => r[k] === 'DUNG').length;
console.log('\n=== TỔNG KẾT RsKeyLite (' + rows.length + ' bài, DUNG chính xác; ~ = key song song không tính đúng) ===');
MARKS.forEach((m) => console.log('  tại giây ' + String(m).padStart(3) + ': ' + sum('v' + m) + '/' + rows.length + ' đúng, thêm ' + rows.filter((r) => r['v' + m] === 'TUONG DUONG').length + ' song song'));
const withBase = rows.filter((r) => r.base);
if (withBase.length) {
  const L = MARKS[MARKS.length - 1];
  console.log('  So cùng ' + withBase.length + ' bài có baseline Python (results.csv): Python ' + withBase.filter((r) => r.base === 'DUNG').length + ' đúng | RsKeyLite@8s ' + sum('v8', (r) => r.base) + ' | @45s ' + sum('v45', (r) => r.base) + ' | @' + L + 's ' + sum('v' + L, (r) => r.base));
}
const locks = rows.map((r) => r.firstLockSec).filter((x) => x != null).sort((a, b) => a - b);
if (locks.length) console.log('  Thời điểm chốt Key đầu tiên: trung vị ' + locks[Math.floor(locks.length / 2)] + 's, nhanh nhất ' + locks[0] + 's, chậm nhất ' + locks[locks.length - 1] + 's');

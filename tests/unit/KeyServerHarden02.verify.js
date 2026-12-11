/**
 * KeyServerHarden02.verify.js — KEY-SERVER-HARDEN-02 (server/worker.js)
 * Chạy ĐÚNG Worker thật (nạp worker.js vào vm) với D1 GIẢ trong RAM. KHÔNG gọi Cloudflare thật.
 * Kiểm: giới hạn tần suất ghi theo IP, miễn cho admin, kiểm dữ liệu (400), dữ liệu hợp lệ vẫn ghi được, các route đọc không bị ảnh hưởng.
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.error('  FAIL ', m); } };
let src = fs.readFileSync(path.join(__dirname, '../../server/worker.js'), 'utf8');
src = src.replace('export default {', 'const __worker = {');
function load() {
  const sb = { Response, Request, URL, URLSearchParams, crypto: globalThis.crypto, console: { log() {}, error() {}, warn() {} }, fetch: async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => '' }),
    Date, Math, JSON, Number, String, Map, Set, Promise, TextDecoder, TextEncoder, atob, btoa, parseInt, parseFloat, isFinite, Array, Object, RegExp, Error, setTimeout, clearTimeout };
  vm.createContext(sb); vm.runInContext(src + '\n;globalThis.__w = __worker;', sb); return sb.__w;
}
function fakeEnv(extra) {
  const writes = [];
  const stmt = (sql) => ({ bind: (...a) => ({
    first: async () => (/COUNT\(\*\) as n, MIN\(created_at\)/.test(sql) ? { n: 0, dauTien: null } : null),
    run: async () => { if (/^\s*(INSERT|DELETE|UPDATE)/i.test(sql)) writes.push(sql.trim().split(/\s+/).slice(0, 3).join(' ')); return { success: true, meta: { changes: 1 } }; },
    all: async () => ({ results: [] }) }), first: async () => null, run: async () => ({}), all: async () => ({ results: [] }) });
  return Object.assign({ DB: { prepare: stmt, batch: async () => [] }, ADMIN_TOKEN: 'mat-khau-test', __writes: writes }, extra || {});
}
const ctx = { waitUntil() {} };
const req = (p, body, h) => new Request('https://x.test' + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' }, h || {}), body: JSON.stringify(body) });
const seg = (id, extra) => Object.assign({ songId: id || 'app_abc123', startSec: 0, endSec: 278, key: 'C', mode: 'major', title: 'Bai Test' }, extra || {});

(async () => {
  console.log('\n== A. Dữ liệu hợp lệ vẫn ghi được (không chặn nhầm người dùng thật) ==');
  { const w = load(), env = fakeEnv();
    let r = await w.fetch(req('/set-song-info', { songId: 'app_abc123', title: 'Bai Test', totalDurationSec: 278, note: 'artist: X | nguon: AUTO_MENU_AI' }), env, ctx);
    ok(r.status === 200, 'set-song-info đúng mẫu app đang gửi -> 200');
    r = await w.fetch(req('/add-segment', { songId: 'app_abc123', startSec: 0, endSec: 36000, key: 'C#', mode: 'major', weight: 1.0 }), env, ctx);
    ok(r.status === 200, 'add-segment đúng mẫu app (endSec=36000) -> 200');
    r = await w.fetch(req('/add-segment', seg('dQw4w9WgXcQ', { totalDurationSec: '212' })), env, ctx);
    ok(r.status === 200, 'ID YouTube + thời lượng dạng chuỗi số -> 200'); }

  console.log('\n== B. Kiểm dữ liệu: sai -> 400, KHÔNG ghi gì vào D1 ==');
  { const w = load(); const cases = [
      ['/set-song-info', { songId: 'a b', title: 'x' }, 'songId có khoảng trắng'],
      ['/set-song-info', { songId: 'x'.repeat(129) }, 'songId quá 128 ký tự'],
      ['/set-song-info', { songId: 'app_1', title: 'T'.repeat(201) }, 'title quá 200 ký tự'],
      ['/set-song-info', { songId: 'app_1', title: 123 }, 'title không phải chuỗi'],
      ['/set-song-info', { songId: 'app_1', title: 'ok', note: 'n'.repeat(301) }, 'note quá 300 ký tự'],
      ['/set-song-info', { songId: 'app_1', title: 'ok', totalDurationSec: 999999 }, 'thời lượng > 86400'],
      ['/set-song-info', { songId: 'app_1', title: 'ok', totalDurationSec: -5 }, 'thời lượng âm'],
      ['/add-segment', seg('app_1', { endSec: 999999 }), 'endSec > 86400'],
      ['/add-segment', seg('app_1', { startSec: -1 }), 'startSec âm'],
      ['/add-segment', seg('app_1', { weight: 1e9 }), 'weight quá lớn'],
      ['/add-segment', seg('app_1', { title: 'T'.repeat(201) }), 'title quá dài (add-segment)'] ];
    for (const [p, b, mota] of cases) { const env = fakeEnv(); const r = await load().fetch(req(p, b), env, ctx);
      const j = await r.json(); ok(r.status === 400 && j.error === 'du_lieu_khong_hop_le' && env.__writes.length === 0, 'từ chối (400, không ghi D1): ' + mota); } }

  console.log('\n== C. Giới hạn tần suất theo IP ==');
  { const w = load(), env = fakeEnv(); let last;
    for (let i = 0; i < 60; i++) last = await w.fetch(req('/set-song-info', { songId: 'app_' + i, title: 'B' + i }), env, ctx);
    ok(last.status === 200, '60 lần ghi đầu (mức cho phép) vẫn qua');
    const r61 = await w.fetch(req('/set-song-info', { songId: 'app_61', title: 'B' }), env, ctx); const j = await r61.json();
    ok(r61.status === 429 && j.error === 'gui_qua_nhieu' && Number(r61.headers.get('Retry-After')) >= 1, 'lần thứ 61 trong 10 phút -> 429 + Retry-After');
    const rSeg = await w.fetch(req('/add-segment', seg('app_x')), env, ctx);
    ok(rSeg.status === 429, 'add-segment cùng IP cũng bị tính chung -> 429');
    const rOther = await w.fetch(req('/set-song-info', { songId: 'app_o', title: 'B' }, { 'CF-Connecting-IP': '9.9.9.9' }), env, ctx);
    ok(rOther.status === 200, 'IP khác không bị ảnh hưởng');
    const rAdmin = await w.fetch(req('/set-song-info', { songId: 'app_a', title: 'B' }, { Authorization: 'Bearer mat-khau-test' }), env, ctx);
    ok(rAdmin.status === 200, 'có mật khẩu admin đúng -> KHÔNG bị giới hạn');
    const rBad = await w.fetch(req('/set-song-info', { songId: 'app_b', title: 'B' }, { Authorization: 'Bearer sai' }), env, ctx);
    ok(rBad.status === 429, 'mật khẩu admin sai -> vẫn bị giới hạn (không lách được)');
    const envLow = fakeEnv({ RATE_LIMIT_MAX: '2' }); const w2 = load(); const rr = [];
    for (let i = 0; i < 3; i++) rr.push((await w2.fetch(req('/set-song-info', { songId: 'app_' + i, title: 'B' }, { 'CF-Connecting-IP': '5.5.5.5' }), envLow, ctx)).status);
    ok(rr.join() === '200,200,429', 'biến RATE_LIMIT_MAX=2 đổi được mức (200,200,429)'); }

  console.log('\n== D. Route đọc (GET) không bị tính vào giới hạn ghi ==');
  { const w = load(), env = fakeEnv();
    const g = await w.fetch(new Request('https://x.test/count', { headers: { 'CF-Connecting-IP': '1.2.3.4' } }), env, ctx);
    ok(g.status === 200, 'GET /count vẫn chạy bình thường');
    for (let i = 0; i < 100; i++) await w.fetch(new Request('https://x.test/count', { headers: { 'CF-Connecting-IP': '1.2.3.4' } }), env, ctx);
    const r = await w.fetch(req('/set-song-info', { songId: 'app_ok', title: 'B' }), env, ctx);
    ok(r.status === 200, 'gọi route đọc 100 lần không làm hết lượt ghi'); }

  console.log('\n== E. Bài đã khoá vẫn cần mật khẩu admin (không đổi hành vi cũ) ==');
  { const src2 = fs.readFileSync(path.join(__dirname, '../../server/worker.js'), 'utf8');
    ok(/yeuCauMatKhauBaiDaBiet\(request, env, corsHeaders\)/.test(src2) && (src2.match(/yeuCauMatKhauBaiDaBiet\(request, env, corsHeaders\)/g) || []).length >= 2, 'worker.js: 2 chỗ khoá bài đã biết vẫn còn nguyên');
    ok((src2.match(/kiemTraGioiHanGhi\(request, env, corsHeaders\)/g) || []).length === 2, 'giới hạn tần suất chỉ gắn vào đúng 2 route: set-song-info và add-segment'); }

  console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);
})();

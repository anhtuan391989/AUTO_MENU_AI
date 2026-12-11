/**
 * KeyServerHarden01.verify.js — KEY-SERVER-HARDEN-01
 * Chạy ĐÚNG handler thật "server-submit-key" trích từ app/main.js (qua vm), không viết lại logic.
 * Kiểm: (4) chỉ cửa sổ chính; (5) confidence/key hợp lệ; (3) bài đổi giữa chừng -> bỏ.
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.error('  FAIL ', m); } };
const main = fs.readFileSync(path.join(__dirname, '../../app/main.js'), 'utf8');
const rend = fs.readFileSync(path.join(__dirname, '../../ui/js/renderer.js'), 'utf8');

const a = main.indexOf('ipcMain.handle("server-submit-key"');
const b = main.indexOf('// KEY-SERVER-CORRECT-01 (Bước B)', a);
ok(a > 0 && b > a, 'tìm thấy handler server-submit-key trong main.js');
const handlerSrc = main.slice(a, b);

function make(cur) {
  const calls = [];
  const mainWebContents = { id: 'main' };
  let handler = null;
  const sb = {
    ipcMain: { handle: (n, fn) => { handler = fn; } },
    mainWin: { isDestroyed: () => false, webContents: mainWebContents },
    currentNowPlayingForSync: cur,
    lastServerSubmitLogAt: 0,
    liveKeySubmitter: { report: async (d) => { calls.push(d); return { ok: true }; } },
    console: { log() {}, error() {} },
    Date, Number, String
  };
  vm.createContext(sb);
  vm.runInContext(handlerSrc.replace(/^ipcMain/, 'ipcMain'), sb);
  return { call: (sender, data) => handler({ sender }, data), calls, mainWebContents };
}
(async () => {
  console.log('\n== Lỗi 4: kiểm tra cửa sổ gọi ==');
  { const t = make({ title: 'Bài A', artist: 'X' });
    let r = await t.call({ id: 'other' }, { key: 'C Major', confidence: 0.9 });
    ok(r.reason === 'not-allowed' && t.calls.length === 0, 'cửa sổ khác -> not-allowed, không gửi');
    r = await t.call(t.mainWebContents, { key: 'C Major', confidence: 0.9 });
    ok(r.ok === true && t.calls.length === 1, 'cửa sổ chính -> gửi bình thường'); }

  console.log('\n== Lỗi 5: payload hợp lệ ==');
  { const t = make({ title: 'Bài A', artist: 'X' });
    const bad = [{ key: 'C Major', confidence: 1.5 }, { key: 'C Major', confidence: -0.1 }, { key: 'C Major', confidence: NaN },
      { key: 'C Major', confidence: Infinity }, { key: 'C Major', confidence: '0.9' }, { key: 'C Major' }, { key: '', confidence: 0.9 },
      { key: 123, confidence: 0.9 }, { key: 'x'.repeat(40), confidence: 0.9 }, null, 'abc'];
    for (const p of bad) { const r = await t.call(t.mainWebContents, p); ok(r.reason === 'bad-payload', 'từ chối ' + JSON.stringify(p)); }
    ok(t.calls.length === 0, 'không có lần gửi nào lọt qua');
    for (const c of [0, 0.55, 1]) { const r = await t.call(t.mainWebContents, { key: 'A Minor', confidence: c }); ok(r.ok === true, 'chấp nhận confidence=' + c); } }

  console.log('\n== Lỗi 3: bài đổi giữa chừng ==');
  { const t = make({ title: 'Bài MỚI', artist: 'Y' });
    let r = await t.call(t.mainWebContents, { key: 'C Major', confidence: 0.9, song: 'Bài CŨ|X' });
    ok(r.reason === 'song-mismatch' && t.calls.length === 0, 'Key của bài cũ khi main đã sang bài mới -> bỏ');
    r = await t.call(t.mainWebContents, { key: 'C Major', confidence: 0.9, song: 'Bài MỚI|Y' });
    ok(r.ok === true && t.calls.length === 1, 'cùng bài -> gửi');
    r = await t.call(t.mainWebContents, { key: 'C Major', confidence: 0.9, song: 'Bài MỚI|' });
    ok(r.ok === true, 'bài khớp tên, artist rỗng/lệch -> vẫn gửi (không chặn nhầm)');
    r = await t.call(t.mainWebContents, { key: 'C Major', confidence: 0.9 });
    ok(r.ok === true, 'không có field song (bản cũ) -> giữ hành vi cũ');
    const t2 = make(null);
    r = await t2.call(t2.mainWebContents, { key: 'C Major', confidence: 0.9, song: 'A|B' });
    ok(r.reason === 'no-song', 'chưa có bài -> no-song (như cũ)'); }

  console.log('\n== Nối dây renderer.js: cả 3 chỗ gửi đều kèm song ==');
  { const n = (rend.match(/submitDetectedKey\?\.\(\{[^}]*song: lastNowPlayingKey \}\)/g) || []).length;
    const all = (rend.match(/submitDetectedKey\?\.\(/g) || []).length;
    ok(all === 3 && n === 3, 'renderer.js: 3/3 chỗ gọi submitDetectedKey có song: lastNowPlayingKey (' + n + '/' + all + ')'); }

  console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);
})();

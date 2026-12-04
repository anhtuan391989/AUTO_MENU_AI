// AUTOKEY-TEMP-02 — chạy: node tests/unit/KeyAnalyzer03.autokeytemp.verify.js
// Kiểm tra analyzeQuickClip (dành riêng cho chế độ "Auto Key tạm thời") + kênh IPC "key-analyze-autokey-temp".
// Python GIẢ (spawn giả), KHÔNG chạy Python thật, KHÔNG mở Electron.
const fs = require('fs'), path = require('path'), { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '..', '..');
const { createKeyAnalyzer } = require(path.join(ROOT, 'app/keyAnalyzer.js'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.log('  FAIL', m); } };

function fakeSpawn(script, calls) {
  return (cmd, args) => {
    calls.push({ cmd, args });
    const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => { c.killed = true; };
    const r = script(cmd, args) || { code: 0 };
    setImmediate(() => {
      if (r.hang) return;
      if (r.error) return c.emit('error', new Error(r.error));
      if (r.stdout) c.stdout.emit('data', Buffer.from(r.stdout));
      if (r.stderr) c.stderr.emit('data', Buffer.from(r.stderr));
      c.emit('close', r.code);
    });
    return c;
  };
}
const J = (o) => JSON.stringify(Object.assign({ key: 'C', scale: 'major', confidence: 0.40, is_reliable: true, duration_sec: 9 }, o));
const fsFake = (existing, written) => ({ existsSync: (p) => existing.has(p) || written.has(p), writeFileSync: (p, b) => written.set(p, b), unlinkSync: (p) => written.delete(p) });
const isFast = (c) => c.args.some((x) => /fast_key_detector\.py$/.test(x));
const isClassic = (c) => c.args.some((x) => /(^|[\\/])key_detector\.py$/.test(x));

(async () => {
  // 1) Đoạn quá ngắn (< ~4 giây, MIN_SECONDS của bộ fast) -> too-short, không gọi Python
  let calls = [];
  let a = createKeyAnalyzer({ spawn: fakeSpawn((c, args) => args.includes('--version') ? { code: 0 } : { code: 0, stdout: J() }, calls), fs: fsFake(new Set(), new Map()), tmpDir: 'T' });
  let r = await a.analyzeQuickClip(Buffer.alloc(1000));
  ok(!r.ok && r.reason === 'too-short' && calls.length === 0, 'đoạn < 4 giây -> too-short, không gọi Python');

  // 2) Đoạn đủ ~4 giây -> LUÔN dùng bộ "fast" (khác analyzeRecording đang dùng "classic")
  const written = new Map(); calls = [];
  a = createKeyAnalyzer({ spawn: fakeSpawn((c, args) => args.includes('--version') ? { code: 0 } : { code: 0, stdout: J({ key: 'A', scale: 'minor', confidence: 0.35 }) }, calls), fs: fsFake(new Set(), written), tmpDir: 'T' });
  r = await a.analyzeQuickClip(Buffer.alloc(44 + 44100 * 2 * 5));
  ok(r.ok && r.key === 'A Minor' && r.engine === 'fast' && calls.some(isFast) && !calls.some(isClassic), 'đoạn ~5 giây -> phân tích bằng bộ "fast", KHÔNG dùng "classic"');
  ok(written.size === 0, 'file tạm đã bị xoá sau khi phân tích');
  const tmpName = calls.find(isFast).args.find((x) => typeof x === 'string' && /automenu-/.test(x));
  ok(tmpName && /automenu-autokeytemp-/.test(tmpName), 'tên file tạm riêng ("automenu-autokeytemp-"), không trùng với analyzeRecording ("automenu-key-")');

  // 3) analyzeRecording (đường YouTube cũ) KHÔNG bị đụng: vẫn 10 giây tối thiểu + vẫn "classic"
  calls = [];
  a = createKeyAnalyzer({ spawn: fakeSpawn((c, args) => args.includes('--version') ? { code: 0 } : { code: 0, stdout: J() }, calls), fs: fsFake(new Set(), new Map()), tmpDir: 'T' });
  r = await a.analyzeRecording(Buffer.alloc(44 + 44100 * 2 * 5)); // 5 giây: đủ cho analyzeQuickClip nhưng KHÔNG đủ cho analyzeRecording
  ok(!r.ok && r.reason === 'too-short', 'analyzeRecording vẫn giữ nguyên ngưỡng 10 giây (không bị hạ xuống theo analyzeQuickClip)');
  r = await a.analyzeRecording(Buffer.alloc(44 + 44100 * 2 * 12));
  ok(r.ok && r.engine === 'classic', 'analyzeRecording vẫn dùng "classic" như cũ (KEY-ANALYZE-01/02 không đổi)');

  // 4) Python lỗi -> { ok:false }, không throw (AutoKeyLive chờ mốc sau)
  a = createKeyAnalyzer({ spawn: fakeSpawn((c, args) => args.includes('--version') ? { code: 0 } : { code: 1, stderr: '[LỖI]' }, []), fs: fsFake(new Set(), new Map()), tmpDir: 'T', logger: { log() {}, error() {} } });
  r = await a.analyzeQuickClip(Buffer.alloc(44 + 44100 * 2 * 5));
  ok(!r.ok && r.reason === 'analyze-failed', 'Python lỗi -> { ok:false }, không throw');

  // 5) Dây nối IPC trong main.js / preload.js: kênh RIÊNG, KHÔNG đụng keyServerSync.submit
  const main = fs.readFileSync(path.join(ROOT, 'app/main.js'), 'utf8'), pre = fs.readFileSync(path.join(ROOT, 'app/preload.js'), 'utf8');
  const hIdx = main.indexOf('"key-analyze-autokey-temp"');
  ok(hIdx > 0, 'main.js: có ipcMain.handle("key-analyze-autokey-temp", ...)');
  const hBlock = main.slice(hIdx, main.indexOf('ipcMain.handle("server-correct-key"'));
  ok(/event\.sender !== mainWin\.webContents/.test(hBlock), 'kênh mới chỉ nhận từ cửa sổ Menu (giống kênh key-analyze-recording)');
  ok(/analyzeQuickClip/.test(hBlock), 'kênh mới gọi getKeyAnalyzer().analyzeQuickClip(...)');
  ok(!/keyServerSync\.submit/.test(hBlock), 'kênh mới KHÔNG ghi lên Key Server (đúng yêu cầu AUTOKEY-TEMP-02)');
  ok(/analyzeAutoKeyTempClip: \(data\) => ipcRenderer\.invoke\("key-analyze-autokey-temp", data\)/.test(pre), 'preload.js: cầu nối analyzeAutoKeyTempClip');

  // 6) Kênh cũ "key-analyze-recording" vẫn còn nguyên y như cũ (không bị đổi/xoá)
  const oldIdx = main.indexOf('"key-analyze-recording"');
  ok(oldIdx > 0 && /getKeyAnalyzer\(\)\.analyzeRecording\(data && data\.wav\)/.test(main.slice(oldIdx, oldIdx + 700)), 'kênh "key-analyze-recording" cũ còn nguyên, không bị sửa');

  console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);
})();

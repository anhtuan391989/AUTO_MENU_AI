/**
 * TuneNew01.verify.js — TUNE-NEW-01
 * Test THẬT: app/keyToneBridge.js chạy với file thật trong thư mục tạm (spawn giả để không mở exe),
 * cộng kiểm tra nối dây (renderer/main/preload/package) trên source thật.
 * Chạy: node tests/unit/TuneNew01.verify.js
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events');
const { createBridge } = require('../../app/keyToneBridge');
const ROOT = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  OK  ', l); } else { fail++; console.error('  FAIL ', l); } };
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tunenew-'));
const workDir = path.join(tmp, 'work');
const srcDir = path.join(ROOT, 'keytone');
const spawned = [];
const fakeSpawn = (exe, args, o) => { const c = new EventEmitter(); c.exitCode = null; c.killed = false; c.kill = () => { c.killed = true; c.exitCode = 0; c.emit('exit', 0); }; spawned.push({ exe, args, o, c }); return c; };

console.log('Gói đi kèm');
for (const f of ['KeyToneBridge.exe', 'keytone.ini', 'keymidi.xml', 'extension/content.js', 'extension/manifest.json']) ok(fs.existsSync(path.join(srcDir, f)), 'có keytone/' + f);
const ini = read('keytone/keytone.ini');
ok(/port=AUTO MENU AI/.test(ini) && /\[key\][\s\S]*cc=17/.test(ini) && /\[scale\][\s\S]*cc=18/.test(ini), 'keytone.ini mặc định đã nối sẵn MIDI (cổng AUTO MENU AI, Key=CC17, Scale=CC18)');

console.log('Bật/tắt');
const b = createBridge({ srcDir, workDir, spawn: fakeSpawn, platform: 'win32' });
let r = b.start();
ok(r.ok && r.running && b.isRunning(), 'start() bật được');
ok(spawned.length === 1 && spawned[0].exe === path.join(workDir, 'KeyToneBridge.exe') && spawned[0].o.cwd === workDir, 'chạy exe trong thư mục dữ liệu, cwd đúng');
ok(fs.existsSync(path.join(workDir, 'KeyToneBridge.exe')) && fs.existsSync(path.join(workDir, 'keytone.ini')) && fs.existsSync(path.join(workDir, 'extension', 'content.js')), 'đã chép exe + ini + extension ra thư mục chạy');
b.start();
ok(spawned.length === 1, 'bật lần 2 không chạy trùng');
r = b.stop();
ok(r.ok && !r.running && !b.isRunning() && spawned[0].c.killed, 'stop() tắt tiến trình');
b.stop(); ok(!b.isRunning(), 'stop() khi đã tắt không lỗi');

console.log('Giữ chỉnh tay');
fs.writeFileSync(path.join(workDir, 'keytone.ini'), '[midi]\nport=USER\n');
const b2 = createBridge({ srcDir, workDir, spawn: fakeSpawn, platform: 'win32' });
b2.start(); b2.stop();
ok(fs.readFileSync(path.join(workDir, 'keytone.ini'), 'utf8').includes('port=USER'), 'keytone.ini người dùng đã chỉnh không bị ghi đè');

fs.writeFileSync(path.join(workDir, 'keytone.ini'), '[midi]\nport=loopMIDI Port 1\nchannel=1\n');
createBridge({ srcDir, workDir, spawn: fakeSpawn, platform: 'win32' }).start();
ok(/port=AUTO MENU AI/.test(fs.readFileSync(path.join(workDir, 'keytone.ini'), 'utf8')), 'ini cũ (loopMIDI Port 1) tự chuyển sang AUTO MENU AI');
fs.writeFileSync(path.join(workDir, 'keytone.ini'), '[midi]\nport=USER\n');
createBridge({ srcDir, workDir, spawn: fakeSpawn, platform: 'win32' }).start();
ok(/port=USER/.test(fs.readFileSync(path.join(workDir, 'keytone.ini'), 'utf8')), 'cổng người dùng tự đặt được giữ nguyên');
console.log('Lỗi / nền tảng');
ok(createBridge({ srcDir, workDir, spawn: fakeSpawn, platform: 'linux' }).start().ok === false, 'không phải Windows -> báo lỗi, không chạy');
ok(createBridge({ srcDir: path.join(tmp, 'none'), workDir: path.join(tmp, 'w2'), spawn: fakeSpawn, platform: 'win32' }).start().ok === false, 'thiếu file exe -> trả lỗi, không ném ngoại lệ');
const bx = createBridge({ srcDir, workDir, spawn: fakeSpawn, platform: 'win32' }); bx.start();
spawned[spawned.length - 1].c.exitCode = 1; spawned[spawned.length - 1].c.emit('exit', 1);
ok(!bx.isRunning(), 'exe tự thoát (đóng cửa sổ) -> trạng thái về tắt');

console.log('Nối dây');
const rd = read('ui/js/renderer.js'), mn = read('app/main.js'), pl = read('app/preload.js'), pk = JSON.parse(read('package.json'));
ok(/id="tuneNewChk"[\s\S]{0,120}<span>Tune New<\/span>/.test(rd), 'menu chuột phải TUNE có ô "Tune New"');
ok(/tuneNewSet\?\.\(on\)/.test(rd) && /setSetting\("tuneNew"/.test(rd), 'renderer gọi tuneNewSet + lưu cài đặt tuneNew');
ok(/ipcMain\.handle\("tune-new-set"/.test(mn) && /ipcMain\.handle\("tune-new-status"/.test(mn) && /before-quit", \(\) => \{ try \{ if \(__tuneNewBridge\)/.test(mn), 'main có 2 IPC + tắt khi thoát Menu');
ok(/tuneNewSet:[\s\S]*"tune-new-set"/.test(pl), 'preload mở tuneNewSet');
ok(pk.build.asarUnpack.includes('keytone/**/*') && pk.build.files.includes('keytone/KeyToneBridge.exe'), 'package.json đóng gói + giải nén keytone/');
ok(/tuneBypassLockChk/.test(rd) && /TUNE OFF \(bypass hoàn toàn\)/.test(rd), 'ô TUNE OFF cũ vẫn còn nguyên');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);

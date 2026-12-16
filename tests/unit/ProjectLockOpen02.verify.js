// PROJECT-LOCK-02
//  Khóa cứng chặn cả việc DAW MỞ file Pj. Menu: mở khóa tạm -> giao Pj cho DAW -> đợi DAW nạp xong -> khóa lại. Không tạo bản copy.
//  Test logic thuần (waitProjectLoaded) + ProjectLock thật với file/icacls giả + kiểm tra dây nối trong main.js.
const fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.log('  FAIL', m, x === undefined ? '' : x); } };
const C = require(path.join(root, 'app/companion.js'));
const PL = require(path.join(root, 'core/integration/ProjectLock.js'));

(async () => {
  // ---------- 1) waitProjectLoaded ----------
  {
    const noSleep = async () => {};
    let n = 0;
    const run = async () => { n++; return { stdout: n < 3 ? '"Studio Pro.exe","1","Console","1","200 K","Running","K\\U","0:01","Studio Pro"' : '"Studio Pro.exe","1","Console","1","200 K","Running","K\\U","0:01","22102026 - Studio Pro"' }; };
    let r = await C.waitProjectLoaded({ exe: 'Studio Pro.exe', projectPath: 'C:\\Users\\Khoi\\Desktop\\save new 2.1\\22102026.song', run, sleep: noSleep });
    ok(r.loaded === true && n === 3, 'thấy tên Pj trên tiêu đề cửa sổ DAW ở lần thứ 3 -> loaded', JSON.stringify(r) + ' n=' + n);

    n = 0;
    r = await C.waitProjectLoaded({ exe: 'Studio Pro.exe', projectPath: '/x/y/abc.song', run: async () => { n++; return { stdout: '"Studio Pro.exe"' }; }, sleep: noSleep, timeoutMs: 6000, pollMs: 1500 });
    ok(r.loaded === false && n === 4, 'không thấy tên Pj -> hết hạn, loaded=false (vẫn trả về để khóa lại)', JSON.stringify(r) + ' n=' + n);

    r = await C.waitProjectLoaded({ exe: 'Studio Pro.exe', projectPath: '/x/y/abc.song', run: async () => { throw new Error('boom'); }, sleep: noSleep, timeoutMs: 3000, pollMs: 1500 });
    ok(r.loaded === false, 'tasklist lỗi -> không throw, hết hạn bình thường');

    r = await C.waitProjectLoaded({ exe: '', projectPath: '', run, sleep: noSleep, timeoutMs: 1000 });
    ok(r.loaded === false, 'thiếu tên DAW/Pj -> không treo, trả loaded=false');
  }

  // ---------- 2) ProjectLock thật (fs tạm + icacls giả): mở khóa -> khóa lại ----------
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl02-'));
    const f = path.join(dir, '22102026.song');
    fs.writeFileSync(f, 'x');
    const calls = [];
    const execFile = (cmd, args, opt, cb) => { calls.push(args.join(' ')); cb(null, '', ''); };
    const lock = PL.createProjectLock({ recordFile: path.join(dir, 'rec.json'), execFile, platform: 'win32' });
    // Trên Linux, icacls giả không thật sự chặn ghi -> lockFile báo still_writable; ta chỉ kiểm tra thứ tự lệnh + record.
    await lock.apply({ enabled: true, projectPath: f });
    ok(fs.existsSync(path.join(dir, 'rec.json')), 'khóa lần đầu: có ghi record');
    calls.length = 0;
    const u = await lock.apply({ enabled: false, projectPath: f });
    ok(u.ok === true && calls.some((a) => /\/remove:d \*S-1-1-0/.test(a)), 'apply(enabled:false) gỡ DENY và mở khóa được', JSON.stringify(u) + ' ' + calls.join('|'));
    ok(!fs.existsSync(path.join(dir, 'rec.json')), 'mở khóa tạm: record được xóa');
    ok((fs.statSync(f).mode & 0o200) !== 0, 'sau mở khóa file ghi được (không còn Chỉ đọc)');
    calls.length = 0;
    await lock.apply({ enabled: true, projectPath: f });
    ok(calls.some((a) => /\/deny \*S-1-1-0:\(WD,AD,WEA,WA,D\)/.test(a)), 'khóa lại: đặt lại DENY đúng mức cứng như cũ (không hạ mức)', calls.join('|'));
    ok(fs.existsSync(path.join(dir, 'rec.json')), 'khóa lại: ghi record lại');
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // ---------- 3) dây nối trong main.js ----------
  {
    const m = rd('app/main.js');
    ok(/PROJECT-LOCK-02/.test(m) && /let __tempUnlockedPath = null/.test(m), 'main.js: có khối PROJECT-LOCK-02');
    ok(/getProjectLock\(\)\.apply\(\{ enabled: false, projectPath \}\)/.test(m), 'mở khóa tạm bằng apply(enabled:false)');
    ok(/lockOn && openProject && projectPath && !makeCopy/.test(m), 'chỉ mở khóa tạm khi công tắc khóa BẬT + mở Pj thật (không phải bản copy)');
    ok(/finally \{\s*if \(tempUnlocked\) relockAfterOpen\(projectPath, dawPath\);/.test(m), 'luôn khóa lại trong finally (kể cả khi mở DAW lỗi)');
    ok(/app\.on\("before-quit", \(event\) => \{\s*if \(!__tempUnlockedPath \|\| __relockQuitting\) return;/.test(m), 'Menu tắt giữa chừng -> khóa lại trước khi thoát');
    ok(/Companion\.waitProjectLoaded\(\{ exe: Companion\.exeOf\(dawPath\)/.test(m), 'đợi DAW nạp Pj theo cửa sổ DAW');
    ok(!/needsWorkingCopy|forceCopy/.test(m), 'không có logic tự tạo bản copy');
    ok(/closeCompanions\(\{ dawPath: st\.selectedDAWPath/.test(m) && /70000/.test(m), 'luồng đóng DAW cùng Menu + chốt chặn 70 giây giữ nguyên');
    ok(!/enabled: false[^\n]*project-lock-set/.test(m) && /project-lock-set/.test(m), 'IPC công tắc Setup giữ nguyên');
  }

  console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})();

/**
 * KeyServerFinal01.verify.js — TASK KEY-SERVER-FINAL-01
 * Yêu cầu: gửi Key lên Key Server lúc AI vừa chốt GIỮ NGUYÊN như cũ; THÊM 1 lần gửi lại khi bài sắp
 * hết (hoặc đổi bài) NẾU AI tự tin hơn hẳn / Key đã đổi. Không gửi lại nếu chưa từng gửi lần đầu.
 * Chạy ĐÚNG module thật (trích từ renderer.js) qua sandbox vm — không viết lại logic để test riêng.
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.error('  FAIL ', m); } };
const src = fs.readFileSync(path.join(__dirname, '../../ui/js/renderer.js'), 'utf8');

console.log('\n== A. Trích đúng module thật & chạy qua sandbox vm ==');
const beginMark = '(function () {\n    "use strict";\n    const FINAL_WINDOW_SEC = 8;';
const endMark = '/* ===== KEY-SERVER-FINAL-01 END ===== */';
const bi = src.indexOf(beginMark), ei = src.indexOf(endMark);
ok(bi > 0 && ei > bi, 'tìm thấy đúng khối KEY-SERVER-FINAL-01 trong renderer.js');
const moduleSrc = src.slice(bi, ei); // bao gồm cả dấu ")();" đóng IIFE

function freshSandbox() {
    const calls = { submit: [], diag: [] };
    const sb = {
        window: { electronAPI: { submitDetectedKey: (d) => { calls.submit.push(d); return Promise.resolve({ ok: true }); } } },
        aiDiag: (name, data) => calls.diag.push({ name, data }),
        console
    };
    vm.createContext(sb);
    vm.runInContext(moduleSrc, sb);
    return { sb, calls };
}

// AI-SERVER-A: đồng hồ giả để test "Key đứng lâu nhất"
function clock(sb) { const c = { t: 0 }; sb.window.__ksfNow = () => c.t; return c; }

console.log('\n== B. AI chưa chốt Key nào (hoặc Database đã có bài, không gọi noteBest) -> KHÔNG tự gửi ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.checkNearEnd(295, 300, 1);
    sb.window.__keyServerFinal.checkSongChanging();
    ok(calls.submit.length === 0, 'không có noteBest -> không gửi gì');
}

console.log('\n== C. Lúc đang hát CHƯA gửi (chưa đủ chắc) -> cuối bài gửi Key lần đầu ==');
{
    const { sb, calls } = freshSandbox(); const c = clock(sb);
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.noteBest('C Major', 0.60);
    c.t = 100000;
    sb.window.__keyServerFinal.checkNearEnd(100, 300, 1);
    ok(calls.submit.length === 0, 'còn xa cuối bài -> chưa gửi');
    c.t = 200000;
    sb.window.__keyServerFinal.checkNearEnd(295, 300, 1);
    ok(calls.submit.length === 1 && calls.submit[0].key === 'C Major' && calls.submit[0].confidence === 0.60, 'chưa từng gửi -> cuối bài gửi Key chốt (lần đầu)');
}

console.log('\n== D. Key đứng LÂU & ổn nhất thắng, không phải Key chốt sau cùng ==');
{
    const { sb, calls } = freshSandbox(); const c = clock(sb);
    sb.window.__keyServerFinal.reset(2);
    c.t = 0;      sb.window.__keyServerFinal.noteBest('E Minor', 0.60);   // đứng 0-150s
    c.t = 150000; sb.window.__keyServerFinal.noteBest('G Major', 0.70);   // đứng 150-200s
    c.t = 200000; sb.window.__keyServerFinal.noteBest('E Minor', 0.62);   // đứng 200-295s
    c.t = 295000;
    sb.window.__keyServerFinal.checkNearEnd(295, 300, 2);
    ok(calls.submit.length === 1 && calls.submit[0].key === 'E Minor', 'E Minor đứng ~245s thắng G Major 50s');
}

console.log('\n== E. Đã gửi lúc hát; cuối bài Key giống -> không gửi lại; Key khác thắng -> gửi lại 1 lần ==');
{
    const { sb, calls } = freshSandbox(); const c = clock(sb);
    sb.window.__keyServerFinal.reset(3);
    c.t = 0; sb.window.__keyServerFinal.noteBest('A Minor', 0.80); sb.window.__keyServerFinal.noteSubmitted('A Minor', 0.80);
    c.t = 290000; sb.window.__keyServerFinal.checkNearEnd(290, 300, 3);
    ok(calls.submit.length === 0, 'Key thắng = Key đã gửi, tin cậy không tăng -> không gửi lại');
    const t2 = freshSandbox(); const c2 = clock(t2.sb);
    t2.sb.window.__keyServerFinal.reset(1);
    c2.t = 0; t2.sb.window.__keyServerFinal.noteBest('A Minor', 0.80); t2.sb.window.__keyServerFinal.noteSubmitted('A Minor', 0.80);
    c2.t = 20000; t2.sb.window.__keyServerFinal.noteBest('C Major', 0.70);
    c2.t = 280000;
    t2.sb.window.__keyServerFinal.checkNearEnd(295, 300, 1); t2.sb.window.__keyServerFinal.checkNearEnd(298, 300, 1); t2.sb.window.__keyServerFinal.checkSongChanging();
    ok(t2.calls.submit.length === 1 && t2.calls.submit[0].key === 'C Major', 'Key khác đứng lâu hơn -> gửi lại đúng 1 lần (near-end nhiều lần + đổi bài không spam)');
}

console.log('\n== F. Còn > 8 giây -> chưa coi là sắp hết bài ==');
{
    const { sb, calls } = freshSandbox(); const c = clock(sb);
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.noteBest('D Minor', 0.9);
    c.t = 60000;
    sb.window.__keyServerFinal.checkNearEnd(100, 300, 1);
    ok(calls.submit.length === 0, 'còn nhiều hơn 8 giây -> chưa gửi');
}

console.log('\n== G. Kết quả trễ của BÀI CŨ (gen cũ) không được tính cho bài MỚI ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.noteBest('F Major', 0.9);
    sb.window.__keyServerFinal.reset(2);
    sb.window.__keyServerFinal.checkNearEnd(295, 300, 1);
    sb.window.__keyServerFinal.checkSongChanging();
    ok(calls.submit.length === 0, 'reset bài mới xoá dữ liệu cũ; sự kiện gen cũ bị bỏ');
}

console.log('\n== H. Lỗi submitDetectedKey (vd. mất mạng) không làm vỡ luồng ==');
{
    const sb = { window: { electronAPI: { submitDetectedKey: () => { throw new Error('network'); } } }, aiDiag: () => {}, console };
    vm.createContext(sb); vm.runInContext(moduleSrc, sb);
    let threw = false;
    try { sb.window.__keyServerFinal.reset(1); sb.window.__keyServerFinal.noteBest('A Major', 0.9); sb.window.__keyServerFinal.checkSongChanging(); } catch (e) { threw = true; }
    ok(!threw, 'submitDetectedKey lỗi -> không throw ra ngoài');
}

console.log('\n== I. 4 điểm nối trong renderer.js (không đụng cách gửi lần đầu đã có) ==');
{
    ok(/__aiCycleGen\+\+; \/\/ vô hiệu hoá mọi callback\/timer của bài trước\s*\n\s*window\.__keyServerFinal\?\.reset\?\.\(__aiCycleGen\)/.test(src), 'restartAiForNewSong: reset() ngay sau khi tăng gen cho bài mới');
    ok(/if \(key !== lastNowPlayingKey\) \{\s*\n\s*window\.__keyServerFinal\?\.checkSongChanging\?\.\(\);/.test(src), 'dispatchNowPlayingPayload: checkSongChanging() ngay khi phát hiện đổi bài (dùng dữ liệu bài CŨ trước khi reset)');
    const submitIdx = src.indexOf('window.electronAPI?.submitDetectedKey?.({ key: result.key');
    const submitBlock = src.slice(submitIdx - 500, submitIdx + 400);
    ok(/noteSubmitted\?\.\(result\.key, result\.confidence\)/.test(submitBlock) && /noteBest\?\.\(result\.key, result\.confidence\)/.test(submitBlock), 'noteBest (mọi Key) + noteSubmitted (chỉ khi gửi lúc hát) nối đúng chỗ');
    ok(/if \(result\.confidence >= 0\.75\)[\s\S]{0,200}submitDetectedKey/.test(src), 'AI-SERVER-A: gửi lúc đang hát chỉ khi tin cậy >= 75%');
    ok(/window\.electronAPI\.onNowPlayingPosition\(render\);\s*\n\s*\}\s*\n\s*\}\)\(\);\s*\n\s*\/\/ KEY-SERVER-FINAL-01[\s\S]{0,600}checkNearEnd\?\.\(data\.positionSec, data\.durationSec, __aiCycleGen\)/.test(src), 'thêm 1 listener onNowPlayingPosition RIÊNG (không thay listener render() cũ)');
    ok(!/autokey-live[\s\S]{0,30}noteSubmitted/.test(src), 'nhánh "autokey-live" (chế độ thử nghiệm) không gọi noteSubmitted (giữ đúng: không ghi Key Server)');
}

console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);

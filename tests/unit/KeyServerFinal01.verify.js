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

console.log('\n== B. Chưa từng gửi lần đầu (Database đã có bài) -> KHÔNG được tự gửi hộ ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.noteBest('A Minor', 0.9); // có kết quả AI nhưng CHƯA bao giờ submit (noteSubmitted không được gọi)
    sb.window.__keyServerFinal.checkNearEnd(295, 300, 1); // còn 5s, cùng gen
    sb.window.__keyServerFinal.checkSongChanging();
    ok(calls.submit.length === 0, 'không có noteSubmitted trước đó -> không tự gửi lên Key Server');
}

console.log('\n== C. Đã gửi lần đầu, cuối bài tự tin hơn HẲN (cùng Key) -> gửi lại ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.noteSubmitted('C Major', 0.60);
    sb.window.__keyServerFinal.noteBest('C Major', 0.60);
    sb.window.__keyServerFinal.checkNearEnd(293, 300, 1); // còn 7s <= 8s
    ok(calls.submit.length === 0, 'tự tin như cũ (chưa đủ +0.03) -> CHƯA gửi lại');
    sb.window.__keyServerFinal.noteBest('C Major', 0.95); // tự tin hơn hẳn
    sb.window.__keyServerFinal.checkNearEnd(296, 300, 1);
    ok(calls.submit.length === 1 && calls.submit[0].key === 'C Major' && calls.submit[0].confidence === 0.95, 'tự tin hơn hẳn (+0.03) -> gửi lại đúng Key + độ tin cậy mới nhất');
}

console.log('\n== D. Đã gửi lần đầu, Key ĐỔI ở cuối bài -> gửi lại dù độ tin cậy không tăng nhiều ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(2);
    sb.window.__keyServerFinal.noteSubmitted('G Major', 0.70);
    sb.window.__keyServerFinal.noteBest('E Minor', 0.68); // Key đổi (quan hệ song song), tin cậy còn thấp hơn chút
    sb.window.__keyServerFinal.checkSongChanging();
    ok(calls.submit.length === 1 && calls.submit[0].key === 'E Minor', 'Key đổi -> vẫn gửi lại (đổi bài là tín hiệu dự phòng)');
}

console.log('\n== E. Chỉ gửi lại ĐÚNG 1 LẦN mỗi bài (không spam cả 2 mốc near-end + song-changed) ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(3);
    sb.window.__keyServerFinal.noteSubmitted('A Minor', 0.5);
    sb.window.__keyServerFinal.noteBest('A Minor', 0.9);
    sb.window.__keyServerFinal.checkNearEnd(295, 300, 3);
    sb.window.__keyServerFinal.checkNearEnd(298, 300, 3); // mốc gần cuối gọi lại nhiều lần (nhiều sự kiện position)
    sb.window.__keyServerFinal.checkSongChanging(); // rồi đổi bài ngay sau đó
    ok(calls.submit.length === 1, 'chỉ gửi lại đúng 1 lần dù near-end bắn nhiều lần + rồi đổi bài');
}

console.log('\n== F. Còn > 8 giây -> chưa coi là sắp hết bài ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.noteSubmitted('D Minor', 0.5);
    sb.window.__keyServerFinal.noteBest('D Minor', 0.9);
    sb.window.__keyServerFinal.checkNearEnd(100, 300, 1); // còn 200 giây
    ok(calls.submit.length === 0, 'còn nhiều hơn 8 giây -> chưa gửi lại');
}

console.log('\n== G. Kết quả trễ của BÀI CŨ (gen cũ) không được tính cho bài MỚI ==');
{
    const { sb, calls } = freshSandbox();
    sb.window.__keyServerFinal.reset(1);
    sb.window.__keyServerFinal.noteSubmitted('F Major', 0.5);
    sb.window.__keyServerFinal.noteBest('F Major', 0.9);
    sb.window.__keyServerFinal.reset(2); // đổi bài -> gen mới, xoá hết dữ liệu bài cũ
    sb.window.__keyServerFinal.checkNearEnd(295, 300, 1); // sự kiện position đến TRỄ, vẫn mang gen=1 cũ
    ok(calls.submit.length === 0, 'sự kiện near-end mang gen CŨ (đến trễ sau khi đổi bài) -> bị bỏ qua');
}

console.log('\n== H. Lỗi submitDetectedKey (vd. mất mạng) không làm vỡ luồng ==');
{
    const sb = { window: { electronAPI: { submitDetectedKey: () => { throw new Error('network'); } } }, aiDiag: () => {}, console };
    vm.createContext(sb); vm.runInContext(moduleSrc, sb);
    let threw = false;
    try {
        sb.window.__keyServerFinal.reset(1);
        sb.window.__keyServerFinal.noteSubmitted('A Major', 0.5);
        sb.window.__keyServerFinal.noteBest('A Major', 0.9);
        sb.window.__keyServerFinal.checkSongChanging();
    } catch (e) { threw = true; }
    ok(!threw, 'submitDetectedKey lỗi -> không throw ra ngoài (try/catch bọc kín)');
}

console.log('\n== I. 4 điểm nối trong renderer.js (không đụng cách gửi lần đầu đã có) ==');
{
    ok(/__aiCycleGen\+\+; \/\/ vô hiệu hoá mọi callback\/timer của bài trước\s*\n\s*window\.__keyServerFinal\?\.reset\?\.\(__aiCycleGen\)/.test(src), 'restartAiForNewSong: reset() ngay sau khi tăng gen cho bài mới');
    ok(/if \(key !== lastNowPlayingKey\) \{\s*\n\s*window\.__keyServerFinal\?\.checkSongChanging\?\.\(\);/.test(src), 'dispatchNowPlayingPayload: checkSongChanging() ngay khi phát hiện đổi bài (dùng dữ liệu bài CŨ trước khi reset)');
    const submitIdx = src.indexOf('window.electronAPI?.submitDetectedKey?.({ key: result.key');
    const submitBlock = src.slice(submitIdx, submitIdx + 400);
    ok(/noteSubmitted\?\.\(result\.key, result\.confidence\)/.test(submitBlock) && /noteBest\?\.\(result\.key, result\.confidence\)/.test(submitBlock), 'noteSubmitted + noteBest gọi ngay sau dòng gửi Key Server lần đầu (KHÔNG đổi dòng gửi cũ)');
    ok(/window\.electronAPI\.onNowPlayingPosition\(render\);\s*\n\s*\}\s*\n\s*\}\)\(\);\s*\n\s*\/\/ KEY-SERVER-FINAL-01[\s\S]{0,600}checkNearEnd\?\.\(data\.positionSec, data\.durationSec, __aiCycleGen\)/.test(src), 'thêm 1 listener onNowPlayingPosition RIÊNG (không thay listener render() cũ)');
    ok(!/autokey-live[\s\S]{0,30}noteSubmitted/.test(src), 'nhánh "autokey-live" (chế độ thử nghiệm) không gọi noteSubmitted (giữ đúng: không ghi Key Server)');
}

console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);

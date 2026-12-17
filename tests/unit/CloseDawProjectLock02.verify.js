// CLOSE-DAW-02
//  Đóng DAW: sau khi cách cũ (UI Automation) không bấm được "No" -> có PHƯƠNG ÁN DỰ PHÒNG gõ phím N vào hộp thoại của DAW.
//  + nhật ký chẩn đoán DIAG-02 trong main.js. (Phần "tự mở bản copy" đã GỠ theo yêu cầu: không tạo bản copy.)
// Logic thuần + Windows giả lập (không chạy được PowerShell thật trong môi trường test).
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.log('  FAIL', m, x === undefined ? '' : x); } };
const C = require(path.join(root, 'app/companion.js'));
const decode = (args) => Buffer.from(args[args.length - 1], 'base64').toString('utf16le');

(async () => {
  // ---------- 1) closeDaw 2 bước ----------
  {
    const calls = [];
    const mk = (outs) => async (cmd, args) => { calls.push(decode(args)); return { code: 0, stdout: outs[Math.min(calls.length - 1, outs.length - 1)] }; };
    calls.length = 0;
    let r = await C.closeDaw({ dawPath: 'C:\\D\\Studio Pro.exe', run: mk(['CLOSED_NO_SAVE\r\n']) });
    ok(r.ok === true && calls.length === 1, 'cách cũ bấm được No -> xong, KHÔNG chạy phương án dự phòng', calls.length);
    ok(/\$TimeoutSec = 3/.test(calls[0]) && /\$Exe = 'Studio Pro\.exe'/.test(calls[0]), 'bước 1 chờ ngắn (3 giây) và nhúng đúng tên DAW');

    calls.length = 0;
    r = await C.closeDaw({ dawPath: 'C:\\D\\Studio Pro.exe', run: mk(['DIAG_BUTTONS: Yes|No\r\nSTILL_RUNNING_NO_DIALOG_BUTTON\r\n', 'DIAG_MODAL: title=[Studio Pro] class=[#32770]\r\nCLOSED_NO_SAVE\r\n']) });
    ok(r.ok === true && calls.length === 2, 'cách cũ không xong -> chạy phương án dự phòng -> đóng được', JSON.stringify(r));
    ok(/DawModal/.test(calls[1]) && /\$TimeoutSec = 20/.test(calls[1]) && /\$Exe = 'Studio Pro\.exe'/.test(calls[1]) && !/param\(/.test(calls[1]), 'bước 2 là script dự phòng, chờ 20 giây, nhúng đúng tên DAW');

    calls.length = 0;
    r = await C.closeDaw({ dawPath: 'C:\\D\\Studio Pro.exe', run: mk(['STILL_RUNNING_NO_DIALOG_BUTTON', 'DIAG_MODAL: title=[Studio Pro] class=[Qt5QWindowIcon]\r\nDIAG_FOREGROUND_NOT_DAW\r\nSTILL_RUNNING_NO_MODAL_DIALOG']) });
    ok(r.ok === false && /STILL_RUNNING_NO_MODAL_DIALOG/.test(r.detail) && /DIAG_MODAL/.test(r.detail) && /Qt5QWindowIcon/.test(r.detail), 'vẫn không đóng được -> báo lỗi (không ép tắt), detail có thông tin chẩn đoán để ghi log', r.detail);

    calls.length = 0;
    r = await C.closeDaw({ dawPath: 'C:\\D\\Studio Pro.exe', run: mk(['NOT_RUNNING']) });
    ok(r.ok === true && calls.length === 1, 'DAW không chạy -> ok, không làm gì thêm');

    let n = 0;
    r = await C.closeDaw({ dawPath: 'C:\\D\\Studio Pro.exe', run: async () => { n++; if (n === 1) throw new Error('boom1'); return { code: 0, stdout: 'CLOSED_NO_SAVE' }; } });
    ok(r.ok === true && n === 2, 'bước 1 lỗi bất ngờ -> vẫn thử bước 2');

    const s = C.splitPsOutput('DIAG_A\r\n\r\nDIAG_B\r\nCLOSED\r\n');
    ok(s.out === 'CLOSED' && s.diag.length === 2, 'tách dòng kết quả / dòng chẩn đoán');
  }

  // ---------- 2) an toàn của script dự phòng (bấm nút No chuẩn Windows) ----------
  {
    const F = C.PS_CLOSE_DAW_FALLBACK;
    ok(!/Stop-Process|taskkill|\.Kill\(|TerminateProcess/i.test(F), 'dự phòng: KHÔNG kill tiến trình');
    ok(!/SendKeys|SendWait|keybd_event|SendInput/i.test(F), 'dự phòng: KHÔNG gõ phím nào (bỏ hẳn cách gõ phím)');
    ok(/static IntPtr FindNoChild/.test(F) && /t == "no" \|\| t == "kh\\u00f4ng"/.test(F), 'dự phòng: tìm cửa sổ con có chữ đúng là "No"/"Không" rồi BM_CLICK');
    ok(!/GetDlgItem\(dlg, (1|2|6)\)/.test(F) && !/\b(IDYES|IDCANCEL|IDOK)\b/.test(F), 'dự phòng: không nhắm nút Yes(6)/Cancel(2)/OK(1)');
    ok(/PostMessage\(b, 0x00F5, IntPtr\.Zero, IntPtr\.Zero\)/.test(F) && (F.match(/PostMessage\(b,/g) || []).length === 1, 'dự phòng: chỉ gửi 1 loại thông điệp BM_CLICK (0x00F5) vào nút No');
    ok(/w < 340 \|\| w > 400 \|\| ht < 115 \|\| ht > 150/.test(F) && /return "SIZE_MISMATCH_/.test(F), 'bấm chuột: chỉ khi hộp thoại đúng cỡ ~366x132, sai cỡ thì KHÔNG làm gì');
    ok(/WindowFromPoint\(pt\)/.test(F) && /GetAncestor\(hit, 2\)/.test(F) && /if \(root != dlg\) \{ return "HIT_OTHER_WINDOW"; \}/.test(F), 'bấm chuột: chỉ bấm khi điểm bấm thật sự thuộc hộp thoại của DAW');
    ok(/w \* 0\.639/.test(F) && /ht \* 0\.780/.test(F) && /SetCursorPos\(old\.x, old\.y\)/.test(F), 'bấm chuột: đúng vị trí nút No (63.9% / 78%) và trả con trỏ về chỗ cũ');
    ok((F.match(/mouse_event\(0x/g) || []).length === 2, 'bấm chuột: chỉ 1 lần bấm (xuống + lên)');
    ok(/DIAG_CHILDREN/.test(F), 'dự phòng: ghi log các cửa sổ con của hộp thoại để chẩn đoán');
    ok(/ClassOf\(h\) == "#32770"/.test(F) && /Has\(pids, pid\)/.test(F) && /IsWindowVisible\(h\)/.test(F), 'dự phòng: chỉ nhắm hộp thoại chuẩn #32770 đang hiện của CHÍNH tiến trình DAW');
    ok(/\$clicks -lt 5/.test(F), 'dự phòng: giới hạn số lần bấm (tối đa 5)');
    ok(/DIAG_ADDTYPE_FAILED/.test(F) && /DIAG_CLICK/.test(F) && /DIAG_DIALOG/.test(F), 'dự phòng: ghi chẩn đoán (biên dịch C# lỗi / hộp thoại thấy / kết quả bấm)');

    // cấu trúc here-string: @' ... '@ (không nở biến), C# không có $ hay `
    const lines = F.split('\n');
    const open = lines.findIndex((l) => /@'\s*$/.test(l)), close = lines.findIndex((l) => l === "'@");
    ok(open > 0 && close > open && lines.filter((l) => l === "'@").length === 1, "here-string @' ... '@ đúng cấu trúc (đóng ở đầu dòng)", [open, close]);
    const cs = lines.slice(open + 1, close).join('\n');
    ok(!/[$`]/.test(cs), 'phần C#: không chứa $ hay dấu backtick');
    const bal = (s, a, b) => s.split(a).length - s.split(b).length;
    ok(bal(cs, '{', '}') === 0 && bal(cs, '(', ')') === 0 && bal(cs, '[', ']') === 0, 'phần C#: ngoặc cân bằng');
    ok(!/\?\.|\$"|nameof|=>|out var|\bvar\b/.test(cs), 'phần C#: chỉ dùng cú pháp C# 5 (PowerShell 5.1 biên dịch được)');
    const ps = lines.slice(0, open).concat(lines.slice(close + 1)).join('\n');
    ok(bal(ps, '{', '}') === 0 && bal(ps, '(', ')') === 0, 'phần PowerShell: ngoặc {} () cân bằng', [bal(ps, '{', '}'), bal(ps, '(', ')')]);
    ok(!/String\.raw|\$\{/.test(F), 'không có ${ làm hỏng template JS');
    ok(/Add-Type -TypeDefinition @'/.test(F), 'dùng here-string nháy đơn');
  }

  // ---------- 3) script cũ: vẫn an toàn + có ghi chẩn đoán ----------
  {
    const S = C.PS_CLOSE_DAW;
    ok(/DIAG_BUTTONS/.test(S) && /\$seen/.test(S), 'script cũ: ghi lại tên các nút nhìn thấy để chẩn đoán');
    const noList = S.match(/\$no\s*=\s*@\(([^)]*)\)/)[1];
    ok(!/'(Save|Yes|Lưu|Có|Cancel|Hủy)'/.test(noList), 'script cũ: vẫn KHÔNG bấm Save/Yes/Cancel');
  }

  // ---------- 4) nối dây trong main.js ----------
  {
    const main = rd('app/main.js'), comp = rd('app/companion.js');
    ok(!/needsWorkingCopy|forceCopy/.test(main + comp), 'KHÔNG còn code tự tạo bản copy (theo yêu cầu)');
    ok(/Companion\.openDawAndProject\(\{ launchDAW, dawPath, projectPath, openProject, makeCopy \}/.test(main), 'main: mở DAW+Pj đúng như bản gốc (makeCopy chỉ theo ô tick)');
    ok(/open-project-bundle ĐƯỢC GỌI/.test(main) && /Menu khởi động: Administrator=/.test(main) && /before-quit: closeCompanionWithMenu=/.test(main), 'main: có 3 dòng nhật ký chẩn đoán (khởi động / mở DAW / đóng Menu)');
    ok(/Companion\.closeCompanions\(\{ dawPath: st\.selectedDAWPath/.test(main) && /const guard = setTimeout\(\(\) => \{ __companionDone = true; app\.quit\(\); \}, 70000\)/.test(main), 'main: luồng đóng cùng Menu + chốt chặn 70 giây giữ nguyên');
  }

  console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);
})();

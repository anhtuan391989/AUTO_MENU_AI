"use strict";
/**
 * app/companion.js — COMPANION-01
 * ===========================================================================
 * Quản lý DAW + YouTube "mở kèm Menu":
 *   1) shouldSkipYoutube(): KHÔNG mở lại YouTube khi mở lại Menu nếu lần trước Menu đã mở YouTube và phiên đó
 *      còn sống (DAW đang chạy; nếu không cấu hình DAW thì dựa vào trình duyệt đã chọn).
 *   2) closeCompanions(): khi Menu thoát (tuỳ chọn "Đóng DAW và Youtube cùng Menu") -> đóng DAW (hộp thoại hỏi
 *      lưu project luôn chọn "No / Don't Save", mặc định KHÔNG lưu) và đóng tab YouTube do Menu mở.
 * Mọi thao tác Windows (tasklist/PowerShell) đi qua hàm tiêm `run`, nên logic test được bằng Node thuần.
 * KHÔNG ép tắt (kill) DAW: nếu DAW không tự đóng trong thời gian chờ thì để nguyên và báo lại.
 */
const path = require("path");
const fs = require("fs");

const STATE_FILE = "companion-state.json";
const exeOf = (p) => (p ? path.win32.basename(String(p)) : ""); // đường dẫn Windows (cả "\\" lẫn "/")

function readState(dir) {
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, STATE_FILE), "utf8")); return j && typeof j === "object" ? j : null; } catch (e) { return null; }
}
function writeState(dir, state) {
    try { fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(state), "utf8"); return true; } catch (e) { return false; }
}
function clearState(dir) { try { fs.unlinkSync(path.join(dir, STATE_FILE)); } catch (e) { /* chưa có */ } }

// run(cmd, args) -> Promise<{ code, stdout }>  (tiêm vào để test)
async function isProcessRunning(exe, run) {
    if (!exe) return false;
    try {
        const r = await run("tasklist", ["/FI", "IMAGENAME eq " + exe, "/NH", "/FO", "CSV"]);
        return String(r.stdout || "").toLowerCase().includes('"' + exe.toLowerCase() + '"');
    } catch (e) { return false; }
}

// Trả { skip, reason }. State do chính Menu ghi lúc mở YouTube thành công.
async function shouldSkipYoutube({ state, dawPath, browserPath, run }) {
    if (!state || !state.youtubeOpenedAt) return { skip: false, reason: "chưa từng mở YouTube" };
    const exe = exeOf(dawPath) || exeOf(browserPath);
    if (!exe) return { skip: false, reason: "không biết tiến trình để kiểm tra phiên cũ" };
    const alive = await isProcessRunning(exe, run);
    return alive ? { skip: true, reason: exe + " vẫn đang chạy từ lần trước" } : { skip: false, reason: exe + " không còn chạy (phiên mới)" };
}

// PowerShell: đóng DAW bằng CloseMainWindow; nếu hiện hộp thoại hỏi lưu (có nút Save/Lưu/Yes/Có) thì bấm nút No/Don't Save/Không.
// KHÔNG bao giờ bấm Save/Yes/Cancel. Không kill tiến trình.
const PS_CLOSE_DAW = String.raw`
param([string]$Exe, [int]$TimeoutSec = 25)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$name = [IO.Path]::GetFileNameWithoutExtension($Exe)
if (-not (Get-Process -Name $name)) { 'NOT_RUNNING'; exit 0 }
Get-Process -Name $name | ForEach-Object { [void]$_.CloseMainWindow() }
$no  = @('No', "Don't Save", 'Do not save', 'Dont Save', 'Discard', 'Không', 'Không lưu', 'Khong', 'Khong luu')
$yes = @('Save', 'Yes', 'Lưu', 'Có', 'Luu', 'Co')
$clicked = $false
$seen = @()
$end = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $end) {
  if (-not (Get-Process -Name $name)) { if ($clicked) { 'CLOSED_NO_SAVE' } else { 'CLOSED' }; exit 0 }
  $root = [Windows.Automation.AutomationElement]::RootElement
  foreach ($p in (Get-Process -Name $name)) {
    $pc = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty, $p.Id)
    foreach ($w in $root.FindAll([Windows.Automation.TreeScope]::Children, $pc)) {
      $bc = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
      $btns = $w.FindAll([Windows.Automation.TreeScope]::Descendants, $bc)
      $names = @(); foreach ($b in $btns) { $names += $b.Current.Name }
      if ($names.Count -gt 0) { $seen = $names }
      $hasYes = $false; foreach ($n in $names) { if ($yes -contains $n) { $hasYes = $true } }
      if (-not $hasYes) { continue }
      foreach ($b in $btns) {
        if ($no -contains $b.Current.Name) {
          try { $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); $clicked = $true } catch {}
        }
      }
    }
  }
  Start-Sleep -Milliseconds 400
}
if ($seen.Count -gt 0) { 'DIAG_BUTTONS: ' + ($seen -join '|') }
if (Get-Process -Name $name) { if ($clicked) { 'STILL_RUNNING_AFTER_NO' } else { 'STILL_RUNNING_NO_DIALOG_BUTTON' } } else { 'CLOSED' }
`;

// CLOSE-DAW-03 — PHƯƠNG ÁN DỰ PHÒNG khi cách trên (UI Automation) không thấy nút "No" của hộp thoại hỏi lưu.
// Log thật cho thấy hộp thoại "Do you want to save your changes in ..." của Studio Pro là hộp thoại CHUẨN Windows (lớp #32770) với 3 nút Yes / No / Cancel,
// còn gõ phím N không có tác dụng; nút của nó cũng KHÔNG phải nút chuẩn mã 7 (log: NO_BUTTON_ID7). Cách làm: tìm hộp thoại #32770 của chính DAW, rồi
// (1) nếu có cửa sổ con chữ "No" -> BM_CLICK vào nó; (2) nếu không -> bấm chuột đúng vị trí nút No (có kiểm tra cỡ hộp thoại + điểm bấm thuộc hộp thoại).
// KHÔNG gõ phím nào, KHÔNG bao giờ nhắm Yes hay Cancel. Không kill tiến trình.
// Script này chạy RIÊNG (sau cách trên) nên nếu có lỗi cũng không ảnh hưởng cách đóng cũ.
const PS_CLOSE_DAW_FALLBACK = String.raw`
param([string]$Exe, [int]$TimeoutSec = 25)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class DawModal {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x; public int y; }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left; public int top; public int right; public int bottom; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  static bool Has(uint[] pids, uint pid) { for (int i = 0; i < pids.Length; i++) { if (pids[i] == pid) { return true; } } return false; }
  // Hộp thoại "Do you want to save your changes" của Studio Pro là hộp thoại chuẩn Windows (lớp #32770) của chính DAW.
  public static IntPtr[] Dialogs(uint[] pids) {
    List<IntPtr> found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (Has(pids, pid) && IsWindowVisible(h) && ClassOf(h) == "#32770") { found.Add(h); }
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
  public static string Size(IntPtr h) { RECT r; GetWindowRect(h, out r); return (r.right - r.left) + "x" + (r.bottom - r.top); }
  public static string Title(IntPtr h) { StringBuilder s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
  public static string ClassOf(IntPtr h) { StringBuilder s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  // Liệt kê tối đa 12 cửa sổ con của hộp thoại (lớp / chữ / mã) để ghi log chẩn đoán.
  public static string Children(IntPtr dlg) {
    StringBuilder sb = new StringBuilder();
    int n = 0;
    EnumChildWindows(dlg, delegate(IntPtr h, IntPtr l) {
      if (n < 12) { sb.Append(ClassOf(h) + "/" + Title(h) + "/" + GetDlgCtrlID(h) + " ; "); n++; }
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }
  static IntPtr FindNoChild(IntPtr dlg) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(dlg, delegate(IntPtr h, IntPtr l) {
      string t = Title(h).Replace("&", "").Trim().ToLowerInvariant();
      if (t == "no" || t == "kh\u00f4ng") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // Cách 1: có cửa sổ con chữ "No"/"Không" -> BM_CLICK vào đúng nút đó.
  // Cách 2 (hộp thoại tự vẽ nút, không có cửa sổ con): bấm chuột đúng vị trí nút No (đo từ ảnh thật: 63.9% chiều ngang, 78% chiều cao hộp thoại 366x132).
  //   Chỉ bấm khi kích thước đúng cỡ hộp thoại đó VÀ điểm bấm đúng là của hộp thoại (WindowFromPoint). Bấm xong trả con trỏ về chỗ cũ.
  public static string ClickNo(IntPtr dlg) {
    IntPtr b = FindNoChild(dlg);
    if (b != IntPtr.Zero) { PostMessage(b, 0x00F5, IntPtr.Zero, IntPtr.Zero); return "CLICKED_NO_BUTTON"; }
    RECT r;
    GetWindowRect(dlg, out r);
    int w = r.right - r.left;
    int ht = r.bottom - r.top;
    if (w < 340 || w > 400 || ht < 115 || ht > 150) { return "SIZE_MISMATCH_" + w + "x" + ht; }
    int x = r.left + (int)(w * 0.639);
    int y = r.top + (int)(ht * 0.780);
    POINT pt;
    pt.x = x;
    pt.y = y;
    IntPtr hit = WindowFromPoint(pt);
    IntPtr root = hit == IntPtr.Zero ? IntPtr.Zero : GetAncestor(hit, 2);
    if (root != dlg) { return "HIT_OTHER_WINDOW"; }
    POINT old;
    GetCursorPos(out old);
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    SetCursorPos(old.x, old.y);
    return "CLICKED_NO_MOUSE_" + x + "_" + y;
  }
}
'@
if (-not ('DawModal' -as [type])) { 'DIAG_ADDTYPE_FAILED' }
$name = [IO.Path]::GetFileNameWithoutExtension($Exe)
$clicks = 0
$last = [DateTime]::MinValue
$seen = @{}
$end = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $end) {
  $procs = @(Get-Process -Name $name)
  if ($procs.Count -eq 0) { if ($clicks -gt 0) { 'CLOSED_NO_SAVE' } else { 'CLOSED' }; exit 0 }
  [uint32[]]$ids = @($procs | ForEach-Object { [uint32]$_.Id })
  foreach ($h in [DawModal]::Dialogs($ids)) {
    $k = [string]$h.ToInt64()
    if (-not $seen.ContainsKey($k)) { $seen[$k] = 1; 'DIAG_DIALOG: title=[' + [DawModal]::Title($h) + '] size=' + [DawModal]::Size($h); 'DIAG_CHILDREN: ' + [DawModal]::Children($h) }
    if ($clicks -lt 5 -and ((Get-Date) - $last).TotalMilliseconds -gt 1000) {
      $r = [DawModal]::ClickNo($h)
      if (-not $seen.ContainsKey($k + $r)) { $seen[$k + $r] = 1; 'DIAG_CLICK: ' + $r }
      if ($r -like 'CLICKED_NO*') { $clicks++; $last = Get-Date; break }
    }
  }
  Start-Sleep -Milliseconds 250
}
if (@(Get-Process -Name $name).Count -eq 0) { if ($clicks -gt 0) { 'CLOSED_NO_SAVE' } else { 'CLOSED' } } elseif ($clicks -gt 0) { 'STILL_RUNNING_AFTER_CLICK' } else { 'STILL_RUNNING_NO_MODAL_DIALOG' }
`;


// PowerShell: đóng TAB YouTube (không đóng cả cửa sổ trình duyệt): đưa cửa sổ lên trước, XÁC NHẬN cửa sổ trước mặt đúng là YouTube, rồi Ctrl+W.
const PS_CLOSE_YOUTUBE = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class W32 { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n); }
"@
Add-Type -AssemblyName System.Windows.Forms
$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match 'YouTube' -and $_.ProcessName -match 'chrome|msedge|brave|firefox|opera|browser|coccoc' }
if (-not $procs) { 'NO_YOUTUBE_WINDOW'; exit 0 }
$n = 0
foreach ($p in $procs) {
  [void][W32]::SetForegroundWindow($p.MainWindowHandle)
  Start-Sleep -Milliseconds 400
  $sb = New-Object System.Text.StringBuilder 512
  [void][W32]::GetWindowText([W32]::GetForegroundWindow(), $sb, 512)
  if ($sb.ToString() -match 'YouTube') { [System.Windows.Forms.SendKeys]::SendWait('^w'); $n++; Start-Sleep -Milliseconds 300 }
}
if ($n -gt 0) { "CLOSED_TAB:$n" } else { 'FOREGROUND_MISMATCH' }
`;

function psArgs(script, extra) {
    const enc = Buffer.from(script, "utf16le").toString("base64");
    return ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc].concat(extra || []);
}

// Tách đầu ra PowerShell: dòng CUỐI = kết quả; các dòng "DIAG..." phía trên = thông tin chẩn đoán (ghi vào log để biết hộp thoại là gì).
function splitPsOutput(stdout) {
    const lines = String(stdout || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const out = lines.length ? lines[lines.length - 1] : "";
    return { out, diag: lines.slice(0, -1).filter((l) => /^DIAG/.test(l)) };
}
const DAW_CLOSED_RE = /^(CLOSED|CLOSED_NO_SAVE|NOT_RUNNING)$/;
const PS_PARAM_HEADER = "param([string]$Exe, [int]$TimeoutSec = 25)";

// CLOSE-DAW-03: 2 bước. Bước 1 (UI Automation, như cũ) chờ ngắn ~3 giây; nếu DAW chưa đóng -> bước 2 (tìm hộp thoại chuẩn của DAW
// rồi bấm nút No), chờ tối đa ~20 giây. Khi bấm được thì DAW đóng sau vài giây. Tổng vẫn nằm trong "chốt chặn 70 giây" của main.js.
async function closeDaw({ dawPath, run }) {
    const exe = exeOf(dawPath);
    if (!exe) return { ok: false, detail: "Chưa có đường dẫn DAW." };
    // Tham số script đưa qua biến đầu script (EncodedCommand không nhận tham số rời) -> nhúng giá trị đã escape.
    // Dùng hàm thay thế (không dùng chuỗi) để ký tự "$" trong tên file không bị JS hiểu nhầm.
    const safe = exe.replace(/'/g, "''");
    const build = (tpl, sec) => tpl.replace(PS_PARAM_HEADER, () => "$Exe = '" + safe + "'; $TimeoutSec = " + sec);

    let diag = [], out1 = "", code1 = null;
    try {
        const r1 = await run("powershell.exe", psArgs(build(PS_CLOSE_DAW, 3)), { timeoutMs: 30000 });
        const s1 = splitPsOutput(r1.stdout); out1 = s1.out; diag = diag.concat(s1.diag); code1 = r1.code;
    } catch (e) { diag.push("DIAG_STEP1_ERROR: " + String((e && e.message) || e)); }
    if (DAW_CLOSED_RE.test(out1)) return { ok: true, detail: out1 };

    const r2 = await run("powershell.exe", psArgs(build(PS_CLOSE_DAW_FALLBACK, 20)), { timeoutMs: 40000 });
    const s2 = splitPsOutput(r2.stdout); diag = diag.concat(s2.diag);
    const out = s2.out || out1;
    const detail = (out || ("mã " + (r2.code != null ? r2.code : code1))) + (diag.length ? " | " + diag.join(" ; ") : "");
    return { ok: DAW_CLOSED_RE.test(s2.out), detail };
}
async function closeYoutube({ run }) {
    const r = await run("powershell.exe", psArgs(PS_CLOSE_YOUTUBE), { timeoutMs: 20000 });
    const out = String(r.stdout || "").trim().split(/\r?\n/).pop();
    return { ok: /^(CLOSED_TAB:\d+|NO_YOUTUBE_WINDOW)$/.test(out), detail: out || ("mã " + r.code) };
}

// Đóng cả hai (YouTube trước, DAW sau). Không ném lỗi.
async function closeCompanions({ dawPath, closeDawToo = true, closeYoutubeToo = true, run, log = () => {} }) {
    const res = { daw: null, youtube: null };
    try { if (closeYoutubeToo) { res.youtube = await closeYoutube({ run }); log("đóng YouTube: " + JSON.stringify(res.youtube)); } } catch (e) { res.youtube = { ok: false, detail: String(e.message || e) }; }
    try { if (closeDawToo && dawPath) { res.daw = await closeDaw({ dawPath, run }); log("đóng DAW: " + JSON.stringify(res.daw)); } } catch (e) { res.daw = { ok: false, detail: String(e.message || e) }; }
    return res;
}

// PROJECT-LOCK-02 — Đợi DAW NẠP XONG project rồi mới KHÓA LẠI file Pj (Menu tạm mở khóa lúc giao Pj cho DAW vì khóa cứng chặn cả việc MỞ).
// Cách biết DAW đã nạp: tiêu đề cửa sổ của DAW (tasklist /V) có chứa tên file Pj (bỏ đuôi). Không thấy thì chờ hết hạn rồi vẫn khóa lại (không bao giờ để file mở khóa mãi).
// Trả { loaded, waitedMs }. Không throw.
async function waitProjectLoaded(o) {
    const exe = o.exe, run = o.run;
    const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const timeoutMs = o.timeoutMs > 0 ? o.timeoutMs : 90000, pollMs = o.pollMs > 0 ? o.pollMs : 1500, graceMs = o.graceMs >= 0 ? o.graceMs : 2500;
    const base = String(o.projectPath || "").split(/[\\/]/).pop().replace(/\.[^.]*$/, "").toLowerCase();
    let waited = 0;
    if (!exe || !base) { await sleep(timeoutMs); return { loaded: false, waitedMs: timeoutMs }; }
    while (waited < timeoutMs) {
        try {
            const r = await run("tasklist", ["/V", "/FI", "IMAGENAME eq " + exe, "/NH", "/FO", "CSV"]);
            if (String(r.stdout || "").toLowerCase().includes(base)) { await sleep(graceMs); return { loaded: true, waitedMs: waited + graceMs }; }
        } catch (e) { /* thử lại ở vòng sau */ }
        await sleep(pollMs); waited += pollMs;
    }
    return { loaded: false, waitedMs: waited };
}

// COMPANION-02 — mở DAW + Project. Lỗi cũ: mở DAW rồi mở ngay file .song bằng một lệnh riêng -> DAW còn đang khởi động nên bỏ qua file.
// Cách mới: DAW CHƯA chạy -> khởi động DAW KÈM project làm đối số dòng lệnh ("Studio Pro.exe" "x.song"), một lần duy nhất.
// DAW ĐÃ chạy -> không mở lại DAW; project được giao cho DAW đang chạy qua file association.
// deps: { exists(p), copyFile(a,b), buildCopyPath(p), shellOpen(p) -> Promise<string lỗi|"">, spawnOpen(cmd,args) -> Promise<{ok,detail}>, isRunning(exe) -> Promise<bool>, log(m) }
async function openDawAndProject(o, deps) {
    const res = { openedProjectPath: null, errors: [], method: null };
    const log = deps.log || (() => {});
    const dawOk = !!(o.launchDAW && o.dawPath && deps.exists(o.dawPath));
    if (o.launchDAW && !dawOk) res.errors.push("Chưa thiết lập đường dẫn DAW hoặc file không còn tồn tại.");

    let pathToOpen = null;
    if (o.openProject) {
        if (!o.projectPath || !deps.exists(o.projectPath)) {
            res.errors.push("Chưa chọn Project hoặc file không còn tồn tại.");
        } else {
            pathToOpen = o.projectPath;
            if (o.makeCopy) {
                try { const c = deps.buildCopyPath(o.projectPath); deps.copyFile(o.projectPath, c); pathToOpen = c; }
                catch (err) { res.errors.push("Không tạo được bản copy: " + err.message); }
            }
        }
    }

    let projectHandled = false;
    if (dawOk) {
        let running = false;
        try { running = await deps.isRunning(exeOf(o.dawPath)); } catch (e) { running = false; }
        if (running) {
            log("DAW đã chạy — không mở lại DAW" + (pathToOpen ? "; giao project cho DAW đang chạy" : ""));
        } else if (pathToOpen) {
            const r = await deps.spawnOpen(o.dawPath, [pathToOpen]);
            log("mở DAW KÈM project (đối số dòng lệnh): " + (r.ok ? "OK" : "LỖI") + " — " + r.detail);
            if (r.ok) { res.openedProjectPath = pathToOpen; res.method = "daw-argument"; projectHandled = true; }
            else res.errors.push("Không mở được DAW kèm project (" + r.detail + "), thử cách thường.");
        }
        if (!running && !projectHandled) {
            try { const e = await deps.shellOpen(o.dawPath); log("mở DAW (shell): " + (e || "OK")); if (e) res.errors.push("Không mở được DAW: " + e); }
            catch (err) { res.errors.push("Không mở được DAW: " + err.message); }
        }
    }
    if (pathToOpen && !projectHandled) {
        try {
            const e = await deps.shellOpen(pathToOpen);
            log("mở project (shell): " + (e || "OK"));
            if (e) res.errors.push("Không mở được project: " + e); else { res.openedProjectPath = pathToOpen; res.method = res.method || "shell"; }
        } catch (err) { res.errors.push("Không mở được project: " + err.message); }
    }
    return res;
}

module.exports = { waitProjectLoaded, openDawAndProject, STATE_FILE, readState, writeState, clearState, isProcessRunning, shouldSkipYoutube, closeCompanions, closeDaw, closeYoutube, PS_CLOSE_DAW, PS_CLOSE_DAW_FALLBACK, PS_CLOSE_YOUTUBE, exeOf, splitPsOutput };

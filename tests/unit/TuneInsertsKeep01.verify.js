/**
 * TuneInsertsKeep01.verify.js — TUNE-INSERTS-KEEP-01
 * Nút TUNE: mặc định BẬT mỗi lần mở Menu (không nhớ trạng thái lần trước) và KHÔNG đổi từ BẬT sang TẮT chỉ vì tắt hết INSERTS.
 * Chạy mã THẬT (micMode.js + khối phản hồi DAW + __setTuneAuto của renderer.js) trong vm với DOM giả.
 * Chạy: node tests/unit/TuneInsertsKeep01.verify.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  OK   ' : '  FAIL ') + m); };

// ---------- A. micMode.js: công bố trạng thái khoá ----------
function runMicMode(useMic2, clock) {
    const mk = (id) => {
        const set = new Set(['active']);
        const el = { id, set, textContent: '', classList: { add: (c) => set.add(c), contains: (c) => set.has(c), toggle: (c, v) => (v ? set.add(c) : set.delete(c)) }, setAttribute() {}, closest: () => el };
        return el;
    };
    const presets = ['NORM', 'RAP', 'REMIX', 'LOFI', 'TUNE', 'BE'].map(mk);
    const ids = { harmonyBtn: presets[5], mic1InsertsBtn: mk('i1'), mic2InsertsBtn: mk('i2') };
    presets[5].parentElement = { querySelectorAll: () => presets };
    const sb = {
        window: { addEventListener() {} },
        document: { readyState: 'complete', getElementById: (id) => ids[id] || null, querySelectorAll: () => [], body: mk('body'), head: { appendChild() {} }, createElement: () => ({}) },
        MutationObserver: class { constructor(f) { this.f = f; } observe() { sb.observers.push(this.f); } },
        observers: [], getSetting: (k, d) => (k === 'useMic2' ? useMic2 : d), Date: { now: () => clock.t },
    };
    vm.runInNewContext(read('ui/js/micMode.js'), sb);
    return { win: sb.window, set: (i1, i2) => { ids.mic1InsertsBtn.classList.toggle('active', i1); ids.mic2InsertsBtn.classList.toggle('active', i2); sb.observers.forEach((f) => f()); } };
}
console.log('== A. micMode.js công bố trạng thái khoá ==');
{
    const clock = { t: 1000000 };
    const m = runMicMode(true, clock);
    ok(typeof m.win.__presetsInsertsLocked === 'function' && typeof m.win.__insertsLockSettling === 'function', 'có window.__presetsInsertsLocked / __insertsLockSettling');
    ok(m.win.__presetsInsertsLocked() === false && m.win.__insertsLockSettling() === false, 'mở app (Inserts bật): không khoá, không "đang ổn định"');
    m.set(false, false);
    ok(m.win.__presetsInsertsLocked() === true && m.win.__insertsLockSettling() === true, 'tắt hết Inserts: khoá + đang ổn định');
    clock.t += 1600;
    ok(m.win.__presetsInsertsLocked() === true && m.win.__insertsLockSettling() === false, 'sau 1,6 giây: vẫn khoá, hết "đang ổn định"');
    m.set(true, false);
    ok(m.win.__presetsInsertsLocked() === false && m.win.__insertsLockSettling() === true, 'bật lại 1 mic: mở khoá, vài giây đầu vẫn "đang ổn định"');
    clock.t += 1600;
    ok(m.win.__insertsLockSettling() === false, 'sau 1,6 giây: hết "đang ổn định"');
    const c2 = { t: 2000000 };
    const two = runMicMode(true, c2);
    two.set(false, true); // 2 mic đang dùng, CHỈ tắt INSERTS MIC 1
    ok(two.win.__presetsInsertsLocked() === false, '2 mic, chỉ tắt MIC 1: 6 nút KHÔNG bị khoá (như cũ)');
    ok(two.win.__insertsAnyOff() === true && two.win.__insertsLockSettling() === true, '2 mic, chỉ tắt MIC 1: báo "có INSERTS tắt" + đang ổn định');
    c2.t += 1600;
    ok(two.win.__insertsAnyOff() === true && two.win.__insertsLockSettling() === false, 'sau 1,6 giây: vẫn báo có INSERTS tắt, hết ổn định');
    two.set(true, true);
    ok(two.win.__insertsAnyOff() === false && two.win.__insertsLockSettling() === true, 'bật lại MIC 1: không còn INSERTS tắt, vài giây đầu vẫn ổn định');
    two.set(true, false); c2.t += 1600;
    ok(two.win.__insertsAnyOff() === true, '2 mic, chỉ tắt MIC 2: cũng báo có INSERTS tắt');
    const one = runMicMode(false, { t: 5 });
    one.set(false, true);
    ok(one.win.__presetsInsertsLocked() === true, '1 mic: tắt INSERTS MIC 1 là khoá (mic 2 ẩn không tính) — như cũ');
}

// ---------- B. Phản hồi DAW (applyDawFeedback) ----------
function feedbackRuntime(env) {
    const mk = (cls) => { const set = new Set(cls); return { set, text: '', classList: { toggle: (c, v) => (v ? set.add(c) : set.delete(c)), contains: (c) => set.has(c) } }; };
    const tune = mk(['active']); tune.text = 'TUNE ON';
    const lofi = mk([]);
    const mappings = { TUNE_BYPASS: { kind: 'cc', channel: 15, number: 113 }, LOFI_STATE: { kind: 'cc', channel: 15, number: 114 } };
    const AR = {
        DAW_STATE_CONTROLS: { TUNE: { on: 'TUNE_BYPASS', values: { on: 127, off: 0 } }, LOFI: { on: 'LOFI_STATE', values: { on: 0, off: 127 } } },
        getMidiOutMapping: (a) => mappings[a] || null,
    };
    const win = { ActionRegistry: AR, __presetsInsertsLocked: () => env.locked, __insertsAnyOff: () => env.anyOff, __insertsLockSettling: () => env.settling };
    const sb = {
        window: win,
        document: { getElementById: () => null, querySelector: (s) => (s.includes('data-tune-btn') ? tune : s.includes('data-lofi-btn') ? lofi : null) },
        console: { log() {}, warn() {}, error() {} }, Number, Object, JSON, String, Math, Array,
        Date: { now: () => env.now },
        setTimeout: () => 1, clearTimeout() {}, getSetting: (k, f) => f, setSetting: () => true,
        renderTuneBtn: (b, on) => { b.classList.toggle('active', on); b.text = on ? 'TUNE ON' : 'TUNE OFF'; },
    };
    vm.createContext(sb);
    const src = read('ui/js/renderer.js');
    const a = src.indexOf('const DAW_FEEDBACK_BTN = {'), b = src.indexOf('window.__applyDawFeedback = applyDawFeedback;');
    if (a < 0 || b < 0) return null;
    vm.runInContext(src.slice(a, b) + '\nwindow.__applyDawFeedback = applyDawFeedback;', sb);
    return { apply: win.__applyDawFeedback, tune, lofi };
}
const tuneOff = { type: 'cc', channel: 15, number: 113, value: 127 }; // TUNE-FB-POLARITY-01: DAW báo bypass BẬT (127) => Tune TẮT
const tuneOn = { type: 'cc', channel: 15, number: 113, value: 0 };    // bypass TẮT (0) => Tune BẬT (plugin đang chạy)
console.log('== B. Tin phản hồi DAW không được đổi TUNE khi khoá Inserts / vừa mở Menu ==');
{
    const env = { now: 10000, locked: false, settling: false };
    const R = feedbackRuntime(env);
    ok(!!R, 'tìm thấy khối phản hồi DAW trong renderer.js');
    ok(R.apply(tuneOff).length === 0 && R.tune.set.has('active') && R.tune.text === 'TUNE ON', '3 giây đầu sau khi mở Menu: tin cũ của DAW KHÔNG đè mặc định TUNE ON');
    env.now += 3500;
    R.apply(tuneOff);
    ok(!R.tune.set.has('active') && R.tune.text === 'TUNE OFF', 'sau 3 giây, không khoá: DAW báo Tune tắt thật -> nút vẫn đồng bộ (tính năng cũ giữ nguyên)');
    R.apply(tuneOn);
    ok(R.tune.set.has('active') && R.tune.text === 'TUNE ON', 'DAW báo Tune bật lại -> nút về TUNE ON');
    env.locked = true;
    ok(R.apply(tuneOff).length === 0 && R.tune.set.has('active') && R.tune.text === 'TUNE ON', 'TẮT HẾT INSERTS (khoá): tin "Tune tắt" từ DAW KHÔNG đổi nút (vẫn TUNE ON)');
    env.locked = false; env.anyOff = true; // ĐÚNG ca của Khói: 2 mic, chỉ tắt INSERTS MIC 1 (không khoá 6 nút)
    ok(R.apply(tuneOff).length === 0 && R.tune.set.has('active') && R.tune.text === 'TUNE ON', '2 MIC, CHỈ TẮT INSERTS MIC 1: tin "Tune tắt" từ DAW KHÔNG đổi nút (vẫn TUNE ON)');
    env.anyOff = false;
    env.settling = true;
    ok(R.apply(tuneOff).length === 0 && R.tune.set.has('active'), 'vừa mở khoá lại (đang ổn định): vẫn giữ TUNE ON');
    env.settling = false;
    R.apply(tuneOff);
    ok(!R.tune.set.has('active'), 'hết ổn định: đồng bộ DAW bình thường');
    // nút khác không bị ảnh hưởng bởi khoá
    env.locked = true;
    const lofiOn = { type: 'cc', channel: 15, number: 114, value: 0 };
    ok(R.apply(lofiOn).indexOf('LOFI') >= 0 && R.lofi.set.has('active'), 'khoá Inserts chỉ giữ nút TUNE; các nút khác (LOFI) vẫn nhận phản hồi như cũ');
}

// ---------- C. Tune tự động (Tune-On-Lock) khi khoá Inserts ----------
console.log('== C. Tune tự động đứng yên khi khoá Inserts ==');
{
    const src = read('ui/js/renderer.js');
    const a = src.indexOf('function __setTuneAuto('), b = src.indexOf('function __keyLockedForTune(');
    const calls = [];
    const btn = { set: new Set(['active']), classList: { contains(c) { return btn.set.has(c); } } };
    const env = { locked: false };
    const sb = {
        window: { __presetsInsertsLocked: () => env.locked, ActionRegistry: { setDawControlState: (n, v, x) => { calls.push([n, v]); return Promise.resolve({ ok: true }); } } },
        document: { querySelector: () => btn }, console: { log() {} },
        __tuneBypassLocked: () => false, reportDawStateResult() {},
        renderTuneBtn: (bt, on) => { if (on) bt.set.add('active'); else bt.set.delete('active'); },
    };
    vm.createContext(sb);
    vm.runInContext(src.slice(a, b) + '\nthis.setAuto = __setTuneAuto;', sb);
    env.locked = true;
    sb.setAuto(false, 'test'); sb.setAuto(true, 'test');
    ok(calls.length === 0 && btn.set.has('active'), 'khoá Inserts: Tune tự động không BẬT/TẮT, không gửi MIDI');
    env.locked = false;
    sb.setAuto(false, 'test');
    ok(calls.length === 1 && !btn.set.has('active'), 'không khoá: Tune tự động hoạt động như cũ');
}

// ---------- D. Mặc định BẬT, không lưu trạng thái ----------
console.log('== D. TUNE mặc định BẬT, không nhớ lần trước ==');
{
    const r = read('ui/js/renderer.js');
    ok(/forEach\(\(b\) => \{ if \(isTuneOffBtn\(b\)\) renderTuneBtn\(b, true\); \}\)/.test(r), 'mở Menu: nút TUNE luôn đặt TUNE ON (sáng)');
    const sv = r.slice(r.indexOf('function saveData()'), r.indexOf('function loadData()'));
    ok(/isTune\(a\)/.test(sv) && !/tuneOn|tuneState/.test(sv), 'saveData(): không lưu trạng thái Tune');
    const ld = r.slice(r.indexOf('function loadData()'), r.indexOf('function turnManualOverrideOff()'));
    ok(/dataset\.tuneBtn === "1"[^\n]*return;/.test(ld), 'loadData(): bỏ qua nút Tune (không khôi phục)');
    ok(/__TUNE_BOOT_HOLD_UNTIL = Date\.now\(\) \+ 3000/.test(r), 'có giữ-mặc-định 3 giây đầu sau khi mở Menu');
    let diff = '';
    try { diff = cp.execSync('git diff --name-only -- ui/index.html ui/css ui/setup.html', { cwd: ROOT, encoding: 'utf8' }); } catch (e) { diff = ''; }
    ok(diff.trim() === '', 'HTML/CSS không bị sửa (git diff)');
}

console.log(`\n==== TuneInsertsKeep01: ${pass} OK, ${fail} FAIL ====`);
process.exit(fail ? 1 : 0);

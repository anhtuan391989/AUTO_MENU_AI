'use strict';
// RSTUNE-01 — chế độ "RS Tune" (thuật toán RS Key Pro) ở menu chuột phải nút TỰ DÒ.
// A: engine với AudioContext giả (dữ liệu tổng hợp). B: thẻ chuột phải 3 chế độ (DOM giả). C: nối dây renderer.js, không sửa HTML/KeyEngine.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..'), rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log('  PASS ', m); } else { fail++; console.log('  FAIL ', m); } };

console.log('A. Engine RsTune với AudioContext giả');
global.window = undefined; delete global.window;
const RK = require(path.join(ROOT, 'ui/js/engines/rsKeyLite.js')); // gắn globalThis.RsKeyLite
const RT = require(path.join(ROOT, 'ui/js/engines/rsTuneEngine.js'));
ok(RT.ENGINE_TAG === 'rs-tune', 'engine tag riêng "rs-tune" (RSTUNE-02): khác "autokey-live" nên Key RS Tune được gửi lên Key Server');
function chord(sr, secs, midis) { const n = Math.floor(sr * secs), o = new Float32Array(n);
    for (const m of midis) { const f0 = 440 * Math.pow(2, (m - 69) / 12); for (let h = 1; h <= 5; h++) { const a = Math.pow(0.5, h - 1); for (let i = 0; i < n; i++) o[i] += a * Math.sin(2 * Math.PI * f0 * h * i / sr); } }
    let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(o[i])); for (let i = 0; i < n; i++) o[i] /= 2 * mx; return o; }
function mkCtx() { const st = { connects: 0, disconnects: 0 };
    const proc = { onaudioprocess: null, connect() { st.connects++; }, disconnect() { st.disconnects++; } };
    const ctx = { sampleRate: 48000, destination: {}, createScriptProcessor() { st.created = (st.created || 0) + 1; return proc; }, createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; } };
    const src = { connect() { st.srcConnect = (st.srcConnect || 0) + 1; }, disconnect() { st.srcDisc = (st.srcDisc || 0) + 1; } };
    return { st, proc, ctx, src }; }
function feed(proc, samples) { for (let i = 0; i + 4096 <= samples.length; i += 4096) { const ch = samples.subarray(i, i + 4096); proc.onaudioprocess({ inputBuffer: { getChannelData: () => ch } }); } }
const C = [48, 52, 55], F = [53, 57, 60], G = [55, 59, 62], Am = [57, 60, 64];
const prog = [C, C, F, C, G, C, Am, F, C, C, G, C, F, C, C, C];
{
    const e = mkCtx(); RT.setEnabled(true); const statuses = []; RT.onStatus((s) => statuses.push(s));
    RT.init(e.ctx, e.src);
    ok(RT.isReady() === true && e.st.created === 1, 'bật + init -> bắt âm thanh bằng 1 ScriptProcessor trên đúng audioContext/source được truyền');
    let got = null; RT.detectOnce((r) => { got = r; });
    for (const ch of prog) feed(e.proc, chord(48000, 2, ch));
    ok(!!got, 'có kết quả sau khi nghe nhạc');
    ok(got && got.key === 'C Major' && got.engine === 'rs-tune' && got.rootIndex === 0 && got.mode === 'Major' && typeof got.confidence === 'number', 'kết quả đúng hình dạng KeyEngine.detectOnce: ' + JSON.stringify(got && { k: got.key, e: got.engine, c: +got.confidence.toFixed(2) }));
    ok(statuses.length > 0 && statuses.some((s) => s.kind === 'done' && s.key === 'C Major' && /^ĐÃ CHỐT \(\d+%\)$/.test(s.text)), 'dòng trạng thái: "ĐÃ CHỐT (xx%)" kèm Key');
    ok(statuses.every((s) => s.key === null || s.key === 'C Major'), 'chưa chốt thì không báo Key (key=null)');
    ok(RT.getState().status.indexOf('ĐÃ CHỐT') === 0 && RT.getState().lockedKey === 'C Major', 'getState() có status + lockedKey');
    RT.init(e.ctx, e.src);
    ok(RT.getState().lockedKey === null && RT.getState().status === '', 'init lần nữa (đổi bài) -> xoá sạch dữ liệu đã nghe');
    RT.setEnabled(false);
    ok(RT.isReady() === false && e.st.disconnects >= 1 && RT.getState().capturing === false, 'tắt -> ngừng bắt âm thanh hoàn toàn');
    const before = statuses.length; if (e.proc.onaudioprocess) feed(e.proc, chord(48000, 1, C)); ok(statuses.length === before, 'tắt rồi thì không còn xử lý âm thanh');
}
{
    const e = mkCtx(); RT.setEnabled(true); RT.init(e.ctx, e.src); let n = 0; RT.detectOnce(() => { n++; });
    feed(e.proc, new Float32Array(48000 * 10)); ok(n === 0 && RT.getState().lockedKey === null, 'im lặng -> không chốt Key');
    const stop = RT.detectOnce(() => {}); ok(typeof stop === 'function', 'detectOnce trả hàm huỷ'); stop(); RT.stop(); ok(RT.getState().capturing === false, 'stop() dừng bắt âm thanh');
    RT.setEnabled(false);
}
{ // thiếu thư viện: không crash
    const keep = globalThis.RsKeyLite; delete globalThis.RsKeyLite; const e = mkCtx(); RT.setEnabled(true); RT.init(e.ctx, e.src);
    ok(RT.isReady() === false, 'thiếu rsKeyLite.js -> engine KHÔNG sẵn sàng (renderer tự lùi về AI)'); globalThis.RsKeyLite = keep; RT.setEnabled(false);
}

console.log('B. Thẻ chuột phải 3 chế độ (DOM giả, mã thật trích từ renderer.js)');
const r = rd('ui/js/renderer.js');
const s0 = r.indexOf('/* AUTOKEY-TEMP-01 BEGIN'), s1 = r.indexOf('/* AUTOKEY-TEMP-01 END */');
const blockSrc = r.slice(s0, s1).replace(/try \{ if \(__akTempOn\(\)\) __akLoadEngine\(\); \} catch \(e\) \{[^\n]*\n/, '');
const mkEl = (tag) => ({ tag, style: { set cssText(v) {} }, children: [], listeners: {}, checked: false, title: '', textContent: '', offsetWidth: 150, offsetHeight: 60, id: '', type: '',
    appendChild(c) { this.children.push(c); return c; }, addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    getBoundingClientRect() { return { left: 100, top: 300, width: 80, height: 30, bottom: 330 }; }, contains() { return false; }, closest() { return null; },
    click() { this.clicks = (this.clicks || 0) + 1; } });
function build(startMode, extra) {
    let mode = startMode || 'ai'; const els = {}, saved = [], calls = [];
    const eng = (name) => ({ name, en: null, setEnabled(v) { this.en = v; calls.push(name + '.setEnabled(' + v + ')'); }, init() { calls.push(name + '.init'); }, isReady() { return true; }, onStatus() {}, getState() { return { status: 'X (50%)' }; }, detectOnce() { return name; }, stop() {} });
    const sb = Object.assign({ saved, calls, console, setTimeout, Promise, getSetting: (k, f) => (k === 'keyDetectMode' ? mode : f), setSetting: (k, v) => { saved.push([k, v]); if (k === 'keyDetectMode') mode = v; return true; },
        createPopupAutoHide: () => ({ arm() {}, disarm() {} }), isManualKeyHeld: () => false, AudioSourceState: { RUNNING: 'RUNNING' }, KeyEngine: { detectOnce() { return 'ai'; } },
        window: { innerWidth: 800, __systemAudioSource: { getState: () => 'RUNNING' } },
        document: { head: mkEl('head'), body: mkEl('body'), addEventListener() {}, createElement: (t) => mkEl(t),
            getElementById: (id) => (id === 'autoDetectBtn' ? (els.btn = els.btn || Object.assign(mkEl('button'), { id: 'autoDetectBtn', title: 'TIP' })) : null) } }, extra || {});
    if (!(extra && extra.noEngines)) { sb.AutoKeyLive = eng('AutoKeyLive'); sb.RsTune = eng('RsTune'); }
    sb.window.document = sb.document; vm.createContext(sb); sb.__els = els; sb.__mode = () => mode;
    vm.runInContext(blockSrc + '\ninitAutoKeyTempCard();', sb); return sb; }
{
    const sb = build('ai'); const card = sb.document.body.children[0], btn = sb.__els.btn;
    const [aiC, akC, rsC] = [0, 1, 2].map((i) => card.children[i].children[0]);
    ok(card.children[2].children[1].textContent === 'Khói Tune', 'menu có mục "RS Tune" (giữa "Auto Key tạm thời" và "Tắt gửi sang Auto Tune")');
    ok(aiC.checked && !akC.checked && !rsC.checked && sb.__mode() === 'ai', 'mặc định vẫn "Dò bằng AI"');
    rsC.listeners.change[0]();
    ok(sb.saved.some((x) => x[0] === 'keyDetectMode' && x[1] === 'rs-tune') && rsC.checked && !akC.checked && !aiC.checked, 'tích "RS Tune" -> lưu keyDetectMode="rs-tune", 2 ô kia tự bỏ');
    ok(btn.clicks === 1 && /Khói Tune đang BẬT/.test(btn.title), 'chạy lại chu trình dò, chú thích nút báo "RS Tune đang BẬT"');
    ok(sb.calls.indexOf('AutoKeyLive.setEnabled(false)') >= 0 && sb.calls.indexOf('RsTune.setEnabled(false)') < 0, 'vào RS Tune: engine Auto Key tạm bị tắt, RsTune không bị tắt');
    ok(vm.runInContext('__akDetectOnce(function(){})', sb) === 'RsTune', 'chu trình dò dùng RsTune.detectOnce (không phải AutoKeyLive/KeyEngine)');
    akC.listeners.change[0]();
    ok(sb.__mode() === 'autokey-temp' && !rsC.checked && akC.checked && sb.calls.indexOf('RsTune.setEnabled(false)') >= 0 && vm.runInContext('__akDetectOnce(function(){})', sb) === 'AutoKeyLive', 'đổi sang Auto Key tạm: RsTune bị tắt, chu trình dò dùng AutoKeyLive');
    aiC.listeners.change[0]();
    ok(sb.__mode() === 'ai' && btn.title === 'TIP' && vm.runInContext('__akDetectOnce(function(){})', sb) === 'ai' && vm.runInContext('__akTempOn()', sb) === false, 'về "Dò bằng AI": như cũ 100% (KeyEngine.detectOnce, chú thích trả lại)');
    const n = sb.saved.length; aiC.listeners.change[0](); ok(sb.saved.length === n, 'chọn lại chế độ đang dùng -> không ghi file');
    rsC.listeners.change[0](); rsC.checked = false; rsC.listeners.change[0](); ok(rsC.checked === true && sb.__mode() === 'rs-tune', 'bỏ tích ô đang chọn -> tự tích lại (luôn đúng 1 ô)');
    ok(vm.runInContext('__akTempOn()', sb) === true && vm.runInContext('__rsTuneOn()', sb) === true, '__akTempOn() = true cho cả RS Tune (mọi chốt chặn chế độ thử áp dụng cho RS Tune)');
}
{
    const sb = build('rs-tune'); sb.keyInfoEl = { textContent: 'GIỮ' }; sb.getActiveSourceName = () => 'ai'; sb.__autoKeyRun = { busy: false };
    vm.runInContext('__akShowStatus({ key: "C Major", text: "ĐÃ CHỐT (91%)" })', sb);
    ok(sb.keyInfoEl.textContent === 'Khói Tune: ĐÃ CHỐT (91%)', 'dòng KEY: "' + sb.keyInfoEl.textContent + '"');
    vm.runInContext('__akShowStatus({ key: null, text: "ĐANG NGHE (10%)" })', sb); ok(sb.keyInfoEl.textContent === 'Khói Tune: ĐÃ CHỐT (91%)', 'chưa chốt (key=null) -> không đè dòng KEY');
    const sb2 = build('rs-tune', { noEngines: true }); ok(vm.runInContext('__akDetectOnce(function(){})', sb2) === 'ai', 'RsTune chưa nạp -> tự lùi về AI (an toàn)');
    const sb3 = build('autokey-temp'); sb3.keyInfoEl = { textContent: 'GIỮ' }; sb3.getActiveSourceName = () => 'ai'; sb3.__autoKeyRun = { busy: false };
    vm.runInContext('__akShowStatus({ key: "C Major", text: "DÒ XONG (99%)" })', sb3); ok(sb3.keyInfoEl.textContent === 'Auto Key tạm: DÒ XONG (99%)', 'Auto Key tạm vẫn giữ nhãn cũ');
    const sb4 = build('rs-tune'); vm.runInContext('__akApplyBind()', sb4); ok(sb4.calls.indexOf('AutoKeyLive.setEnabled(false)') >= 0 && sb4.calls.indexOf('RsTune.setEnabled(true)') >= 0, 'bind: Auto Key tạm tắt, RsTune bật');
}

console.log('C. Nối dây + không sửa HTML/KeyEngine');
ok((r.match(/if \(typeof RsTune !== "undefined"\) RsTune\.stop\(\); \/\/ RSTUNE-01/g) || []).length === 2, 'mất thiết bị (2 chỗ) -> RsTune dừng bắt âm thanh');
ok(/__akLoadScript\("js\/engines\/rsKeyLite\.js"\)\.then\(\(ok\) => \(ok \? __akLoadScript\("js\/engines\/rsTuneEngine\.js"\)/.test(r), 'nạp rsKeyLite.js rồi rsTuneEngine.js bằng script động (đúng thứ tự)');
// RSTUNE-02: gửi Key Server
ok(/if \(result && \(result\.engine === "autokey-live" \|\| result\.engine === "tune-new"\)\) \{[^\n]*\} else if \(keySource\.songDb && !keySource\.songDb\.active\) \{\s*\n\s*(?:window\.__keyServerFinal[^\n]*\n\s*if \(result\.confidence >= 0\.75\) \{[^\n]*\n\s*)?window\.electronAPI\?\.submitDetectedKey/.test(r) && !/"rs-tune"\) \{ \/\* AUTOKEY/.test(r), 'nhánh gửi Key Server chỉ chặn "autokey-live": Key "rs-tune" đi tiếp vào submitDetectedKey (khi Database/Server chưa có bài)');
ok(/&& !\(result && result\.engine === "rs-tune"\)[^\n]*\n\s*&& \(__aiBeatsDatabase/.test(r), 'Key RS Tune KHÔNG tự thay Key Database (DB_BYPASS_AUTO bị chặn riêng cho "rs-tune")');
ok(/result\.engine === "rs-tune" && keyInfoEl && !__autoKeyRun\.busy\) keyInfoEl\.textContent = __akStatusLine\(result\)/.test(r), 'dòng KEY hiện "RS Tune: ĐÃ CHỐT (xx%)" khi RS Tune chốt');
// Chạy THẬT đoạn mã gửi Key Server trích từ renderer.js với từng loại engine
{
    const m = /try \{\n\s*if \(result && \(result\.engine === "autokey-live" \|\| result\.engine === "tune-new"\)\)[\s\S]*?\n        \} catch \(e\) \{\}/.exec(r);
    ok(!!m, 'tìm thấy đoạn mã gửi Key Server trong renderer.js');
    const run = (engine, songDbActive) => { const sent = [], notes = [];
        const sbx = { result: { key: 'C Major', confidence: 0.9, engine }, keySource: { songDb: { active: songDbActive } },
            window: { electronAPI: { submitDetectedKey: (d) => { sent.push(d); return Promise.resolve({ ok: true }); } }, __keyServerFinal: { noteSubmitted: (k, c) => notes.push(['s', k, c]), noteBest: (k, c) => notes.push(['b', k, c]) } } };
        vm.createContext(sbx); vm.runInContext(m ? m[0] : '', sbx); return { sent, notes }; };
    let o = run('rs-tune', false);
    ok(o.sent.length === 1 && o.sent[0].key === 'C Major' && o.sent[0].confidence === 0.9 && o.notes.length === 2, 'Key RS Tune (Database/Server CHƯA có bài) -> GỬI lên Key Server + ghi nhận cho lần gửi lại cuối bài');
    o = run('rs-tune', true); ok(o.sent.length === 0, 'Key RS Tune nhưng Database/Server ĐÃ có bài -> không gửi (như Key AI)');
    o = run('autokey-live', false); ok(o.sent.length === 0, 'Key Auto Key tạm (autokey-live) vẫn KHÔNG gửi lên Key Server (giữ nguyên)');
    o = run('ai', false); ok(o.sent.length === 1, 'Key AI thường vẫn gửi như cũ');
}
const html = rd('ui/index.html'); ok(!/rsTune|RsTune|rsKeyLite|keyModeRsTune/i.test(html), 'index.html KHÔNG bị sửa');
ok(!/RsTune|rs-tune/.test(rd('ui/js/engines/keyEngine.js')), 'keyEngine.js (AI) không bị sửa');
const eng = rd('ui/js/engines/rsTuneEngine.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
ok(!/KeyEngine|require\(|fetch\(|XMLHttpRequest|electronAPI/.test(eng), 'engine độc lập: không gọi KeyEngine, không mạng, không IPC');
console.log('\n' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(fail ? 1 : 0);

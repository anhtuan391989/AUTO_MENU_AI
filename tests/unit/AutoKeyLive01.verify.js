'use strict';
// AUTOKEY-TEMP-01/02 — chế độ "Auto Key tạm thời": chọn bằng chuột phải nút AUTO DETECT.
// AUTOKEY-TEMP-02 (03/12/2026): thuật toán JS cũ (mô phỏng AutoKey Live Studio) đã bị THAY HẲN bằng
// core/fast_key_detector.py (Python) gọi qua kênh IPC riêng "key-analyze-autokey-temp".
// Kiểm tra: (A) hằng số; (B) mã hoá WAV; (C) đọc nhãn Key; (D) luật chốt/cập nhật (thuần);
//           (E) engine chạy trên AudioContext + electronAPI giả (bất đồng bộ);
//           (F) thẻ chuột phải chạy thật (DOM giả); (G) các điểm nối trong renderer.js + KHÔNG sửa HTML/KeyEngine.
const fs = require('fs'), vm = require('vm'), path = require('path');
const rd = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf-8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0; const ok = (c, m, x) => { c ? pass++ : fail++; console.log((c ? '  PASS  ' : '  FAIL  ') + m + (!c && x !== undefined ? '  -> ' + x : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const AK = require(path.join(__dirname, '../../ui/js/engines/autoKeyLiveEngine.js'));
const C = AK._core, K = C.constants, SR = 48000;
const tone = (sec) => { const n = Math.floor(SR * sec), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / SR); return o; };

console.log('A. Hằng số mới (AUTOKEY-TEMP-02)');
ok(K.NOTE_NAMES.join(',') === 'C,C#,D,D#,E,F,F#,G,G#,A,A#,B', 'tên 12 nốt (dấu thăng)');
ok(K.ENGINE_TAG === 'autokey-live', 'giữ NGUYÊN engine tag "autokey-live" (để renderer.js không cần sửa: chặn Key Server / DB_BYPASS_AUTO vẫn đúng)');
ok(JSON.stringify(K.CHECKPOINTS_SEC) === JSON.stringify([8, 20, 45, 90]), 'mốc gọi Python: 8s / 20s / 45s / 90s kể từ init()');
ok(K.DONE_AFTER_CHECKPOINTS === 2, 'từ mốc thứ 3 (chỉ số 2) trở đi hiển thị "DÒ XONG"');

console.log('B. Mã hoá WAV 16-bit mono đúng chuẩn (tự giải mã lại để đối chiếu)');
{
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 0.999969482421875]);
    const buf = C.encodeWavMono16(samples, 44100);
    const v = new DataView(buf);
    const str = (o, n) => String.fromCharCode(...new Uint8Array(buf, o, n));
    ok(str(0, 4) === 'RIFF' && str(8, 4) === 'WAVE' && str(12, 4) === 'fmt ' && str(36, 4) === 'data', 'khối RIFF/WAVE/fmt /data đúng vị trí');
    ok(v.getUint32(24, true) === 44100, 'sample rate ghi đúng vào header (44100)');
    ok(v.getUint16(22, true) === 1 && v.getUint16(34, true) === 16, '1 kênh (mono), 16 bit/mẫu');
    ok(v.getUint32(40, true) === samples.length * 2, 'độ dài khối data = số mẫu * 2 byte');
    ok(buf.byteLength === 44 + samples.length * 2, 'tổng độ dài file = 44 (header) + data');
    const got = []; for (let i = 0; i < samples.length; i++) got.push(v.getInt16(44 + i * 2, true));
    ok(got[0] === 0 && got[1] === 16383 && got[2] === -16384 && got[3] === 32767 && got[4] === -32768, 'giá trị PCM16 đúng (làm tròn, kẹp -1..1): ' + JSON.stringify(got));
    const silentWav = C.encodeWavMono16(new Float32Array(0), 48000);
    ok(silentWav.byteLength === 44, 'mảng rỗng -> chỉ có header 44 byte, không lỗi');
}

console.log('C. Đọc nhãn Key (khớp đúng khuôn toKeyLabel của app/keyAnalyzer.js)');
{
    ok(JSON.stringify(C.parseKeyLabel('A Minor')) === JSON.stringify({ rootIndex: 9, mode: 'Minor' }), '"A Minor" -> rootIndex 9, Minor');
    ok(JSON.stringify(C.parseKeyLabel('F# Major')) === JSON.stringify({ rootIndex: 6, mode: 'Major' }), '"F# Major" -> rootIndex 6, Major');
    ok(JSON.stringify(C.parseKeyLabel('C Major')) === JSON.stringify({ rootIndex: 0, mode: 'Major' }), '"C Major" -> rootIndex 0, Major');
    ok(C.parseKeyLabel('A') === null && C.parseKeyLabel('H Major') === null && C.parseKeyLabel('A Weird') === null && C.parseKeyLabel(null) === null && C.parseKeyLabel(undefined) === null, 'nhãn sai định dạng -> null, không throw');
}

console.log('D. Luật chốt/cập nhật (thuần, không cần trình duyệt/Python)');
{
    const d1 = C.createDecision();
    const r1 = d1.consider(0, 'Major', 0.30); // mốc 1: C Major, tin cậy thấp (giống thang Python, trần 0.54)
    ok(r1 && r1.deliver === true && r1.result.key === 'C Major' && r1.result.reason === 'first-checkpoint' && r1.result.engine === 'autokey-live', 'mốc ĐẦU TIÊN chốt ngay dù tin cậy thấp: ' + (r1 && r1.result.key) + ' (' + r1.percent + '%)');
    ok(r1.statusKind === 'quick' && r1.percent === 30, 'mốc 1 -> trạng thái "quick", % = 30');
    const r2 = d1.consider(2, 'Major', 0.20); // mốc 2: Key khác NHƯNG tin cậy THẤP HƠN -> không cập nhật
    ok(r2 && r2.deliver === false && r2.result === null && r2.statusKind === 'quick', 'mốc 2: tin cậy thấp hơn mức đã chốt -> KHÔNG cập nhật (dù Key khác)');
    const r3 = d1.consider(0, 'Major', 0.40); // mốc 3: tin cậy CAO HƠN nhưng CÙNG Key -> chỉ nâng mức, không báo lại
    ok(r3 && r3.deliver === false && r3.result === null && r3.statusKind === 'done' && r3.percent === 40, 'mốc 3 (đã đủ 3 mốc): tin cậy cao hơn nhưng CÙNG Key -> không báo lại, chỉ nâng %; trạng thái chuyển "done"');
    const r4 = d1.consider(9, 'Minor', 0.50); // mốc 4: tin cậy cao hơn NỮA + Key ĐỔI -> báo lại
    ok(r4 && r4.deliver === true && r4.result.key === 'A Minor' && r4.result.reason === 'confidence-up' && r4.statusKind === 'done', 'mốc 4: tin cậy cao hơn + Key ĐỔI -> báo lại: A Minor (confidence-up)');
    ok(C.createDecision().consider(-1, 'Major', 0.5) === null && C.createDecision().consider(5, 'Weird', 0.5) === null, 'rootIndex/mode không hợp lệ -> bỏ qua (null), không throw');
}

console.log('E. Engine chạy trên AudioContext + electronAPI giả (bất đồng bộ, qua Python)');
async function sectionE() {
    const mkCtx = () => { const nodes = []; const ctx = { sampleRate: SR, destination: {}, createScriptProcessor: () => { const n = { connect() { n.connected = true; }, disconnect() { n.connected = false; }, onaudioprocess: null }; nodes.push(n); return n; }, createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }) }; const src = { connect() {}, disconnect() {} }; return { ctx, src, nodes }; };
    const feed = (n, samples) => { for (let i = 0; i < samples.length; i += 4096) { const blk = samples.subarray(i, Math.min(samples.length, i + 4096)); n.onaudioprocess({ inputBuffer: { getChannelData: () => blk } }); } };

    { // E1: chưa đủ 8 giây -> chưa gọi Python, chưa có kết quả
        const { ctx, src, nodes } = mkCtx(); let calls = 0;
        global.window = { electronAPI: { analyzeAutoKeyTempClip: async () => { calls++; return { ok: true, key: 'C Major', confidence: 0.3 }; } } };
        AK.setEnabled(true); AK.init(ctx, src);
        let got = null; AK.detectOnce((r) => { got = r; });
        feed(nodes[0], tone(5)); // chỉ 5 giây < mốc 8 giây đầu
        await sleep(5);
        ok(calls === 0 && got === null, 'mới 5 giây (< mốc 8s) -> CHƯA gọi Python, chưa có Key');
        feed(nodes[0], tone(4)); // +4 giây = 9 giây -> vượt mốc 8s
        await sleep(10);
        ok(calls === 1 && got && got.key === 'C Major' && got.engine === 'autokey-live' && got.reason === 'first-checkpoint', 'đủ mốc 8 giây -> gọi Python đúng 1 lần, chốt NGAY: ' + (got && got.key));
    }
    { // E2: mốc sau tin cậy cao hơn + Key đổi -> cập nhật; getState phản ánh đúng
        const { ctx, src, nodes } = mkCtx(); let i = 0;
        const answers = [{ ok: true, key: 'C Major', confidence: 0.25 }, { ok: true, key: 'A Minor', confidence: 0.5 }];
        global.window = { electronAPI: { analyzeAutoKeyTempClip: async () => answers[Math.min(i++, answers.length - 1)] } };
        AK.setEnabled(true); AK.init(ctx, src);
        const sts = []; AK.onStatus((e) => sts.push(e));
        let got1 = null; AK.detectOnce((r) => { got1 = r; });
        feed(nodes[0], tone(8)); await sleep(10);
        ok(got1 && got1.key === 'C Major', 'mốc 1 (8s): chốt C Major');
        let got2 = null; AK.detectOnce((r) => { got2 = r; });
        feed(nodes[0], tone(12)); await sleep(10); // cộng dồn tới 20s -> mốc 2
        ok(got2 && got2.key === 'A Minor' && got2.reason === 'confidence-up', 'mốc 2 (20s): tin cậy cao hơn + Key đổi -> báo lại A Minor');
        ok(AK.getState().chunks === 2 && AK.getState().bestConfidence === 0.5, 'getState phản ánh đúng số mốc đã thử + tin cậy cao nhất');
        AK.onStatus(null);
    }
    { // E3: đổi bài (init lại) trong lúc đang chờ Python -> kết quả trễ bị BỎ (gen token)
        const { ctx, src, nodes } = mkCtx();
        let resolveFirst = null;
        global.window = { electronAPI: { analyzeAutoKeyTempClip: () => new Promise((res) => { resolveFirst = res; }) } };
        AK.setEnabled(true); AK.init(ctx, src);
        let got = null; AK.detectOnce((r) => { got = r; });
        feed(nodes[0], tone(8)); await sleep(5); // tới mốc 8s -> gọi Python, CHƯA trả lời
        AK.init(ctx, src); // đổi bài ngay trong lúc đang chờ
        resolveFirst({ ok: true, key: 'G Major', confidence: 0.4 }); // kết quả của bài CŨ về trễ
        await sleep(10);
        ok(got === null, 'kết quả Python của bài CŨ về sau khi đã đổi bài -> bị BỎ, không gán nhầm cho bài mới');
    }
    { // E4: không có electronAPI (vd. môi trường test khác) -> không throw, không có kết quả
        const { ctx, src, nodes } = mkCtx();
        delete global.window;
        AK.setEnabled(true); AK.init(ctx, src);
        let threw = false, got = null;
        try { AK.detectOnce((r) => { got = r; }); feed(nodes[0], tone(8)); await sleep(10); } catch (e) { threw = true; }
        ok(!threw && got === null, 'thiếu electronAPI -> không throw, chỉ không ra kết quả (an toàn)');
    }
    { // E5: tắt chế độ -> dừng bắt âm thanh (giữ nguyên hành vi cũ)
        const { ctx, src, nodes } = mkCtx();
        global.window = { electronAPI: { analyzeAutoKeyTempClip: async () => ({ ok: true, key: 'C Major', confidence: 0.3 }) } };
        AK.setEnabled(false); AK.init(ctx, src);
        ok(nodes.length === 0 && AK.getState().capturing === false, 'chế độ TẮT -> KHÔNG bắt âm thanh (không tốn CPU)');
        AK.setEnabled(true); AK.init(ctx, src);
        ok(nodes.length === 1 && AK.getState().capturing && AK.isReady(), 'chế độ BẬT + init -> bắt âm thanh từ nguồn');
        let gone = false; const stopFn = AK.detectOnce(() => { gone = true; }); stopFn();
        feed(nodes[nodes.length - 1], tone(8)); await sleep(10);
        ok(gone === false, 'hàm huỷ watcher hoạt động (không báo sau khi huỷ)');
        AK.setEnabled(false); ok(AK.getState().capturing === false && AK.isReady() === false, 'tắt chế độ -> dừng bắt âm thanh');
    }
    delete global.window;
    part2();
}
sectionE();

function part2() {
console.log('F. Thẻ chuột phải nút AUTO DETECT chạy thật (DOM giả)');
const r = rd('ui/js/renderer.js');
const s0 = r.indexOf('/* AUTOKEY-TEMP-01 BEGIN'), s1 = r.indexOf('/* AUTOKEY-TEMP-01 END */');
ok(s0 > 0 && s1 > s0, 'khối AUTOKEY-TEMP-01 có trong renderer.js');
const blockSrc = r.slice(s0, s1);
const mkEl = (tag) => { const style = { set cssText(v) { if (/display:\s*none/.test(v)) this.display = 'none'; } }; const el = { tag, style, children: [], listeners: {}, checked: false, title: '', textContent: '', offsetWidth: 150, offsetHeight: 60, id: '', type: '',
    appendChild(c) { this.children.push(c); return c; }, addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    getBoundingClientRect() { return { left: 100, top: 300, width: 80, height: 30, bottom: 330 }; }, contains() { return false; }, closest() { return null; },
    click() { this.clicks = (this.clicks || 0) + 1; this.internalAtClick = sb.__autoDetectInternal; } }; return el; };
function build(opts) {
    opts = opts || {}; const els = {}; const saved = []; let mode = opts.startMode || 'ai';
    const sb = { __autoDetectInternal: false, saved, console, setTimeout, Promise,
        getSetting: (k, f) => (k === 'keyDetectMode' ? mode : f), setSetting: (k, v) => { saved.push([k, v]); if (k === 'keyDetectMode') mode = v; return true; },
        createPopupAutoHide: () => ({ arm() {}, disarm() {} }), isManualKeyHeld: () => !!opts.held,
        AudioSourceState: { RUNNING: 'RUNNING' }, AutoKeyLive: { init() {}, isReady() { return true; }, setEnabled() {}, detectOnce() {} },
        KeyEngine: { detectOnce() { return 'ai'; } },
        window: { innerWidth: 800, __systemAudioSource: { getState: () => (opts.running === false ? 'STOPPED' : 'RUNNING') } },
        document: { head: mkEl('head'), body: mkEl('body'), addEventListener() {}, createElement: (t) => mkEl(t),
            getElementById: (id) => (id === 'autoDetectBtn' ? (els.btn = els.btn || Object.assign(mkEl('button'), { id: 'autoDetectBtn', title: 'TIP' })) : (id === 'autoKeyTempCard' ? (els.card || null) : null)) } };
    sb.window.document = sb.document; vm.createContext(sb); // eslint-disable-line
    sb.__els = els; sb.__getMode = () => mode;
    globalThis.sb = sb; // el.click đọc cờ nội bộ
    vm.runInContext(blockSrc.replace(/try \{ if \(__akTempOn\(\)\) __akLoadEngine\(\); \} catch \(e\) \{[^\n]*\n/, '') + '\ninitAutoKeyTempCard();', sb);
    return sb;
}
{
    const sb = build(); const btn = sb.__els.btn; const card = sb.document.body.children[0];
    const aiChk = card.children[0].children[0], akChk = card.children[1].children[0];
    ok(card.id === 'autoKeyTempCard' && card.children.length === 6 && card.children[2].children[1].textContent === 'Khói Tune' && card.children[4].children[1].textContent === 'Tune New' && card.children[5].children[1].textContent === 'Tắt gửi sang Auto Tune', 'thẻ có 4 ô tích (3 ô chọn-một gồm "RS Tune" [RSTUNE-01] + ô độc lập "Tắt gửi sang Auto Tune", KEY-SEND-OFF-01)');
    ok(card.children[0].children[1].textContent === 'Dò bằng AI' && card.children[1].children[1].textContent === 'Auto Key tạm thời', 'nhãn: "Dò bằng AI" và "Auto Key tạm thời"');
    ok(btn.listeners.contextmenu && btn.listeners.contextmenu.length === 1, 'chuột phải nút AUTO DETECT mở thẻ');
    let prevented = false; btn.listeners.contextmenu[0]({ preventDefault() { prevented = true; } });
    ok(prevented && card.style.display === 'block', 'chuột phải -> thẻ hiện, chặn menu chuột phải mặc định');
    ok(aiChk.checked === true && akChk.checked === false && sb.__getMode() === 'ai', 'MẶC ĐỊNH = "Dò bằng AI" (như cũ)');
    akChk.listeners.change[0]();
    ok(sb.saved.some((x) => x[0] === 'keyDetectMode' && x[1] === 'autokey-temp') && akChk.checked && !aiChk.checked, 'tích "Auto Key tạm thời" -> lưu setting, ô kia tự bỏ');
    ok(btn.clicks === 1 && btn.internalAtClick === true && sb.__autoDetectInternal === false, 'đổi chế độ -> chạy lại chu trình dò như ĐỔI BÀI (cờ nội bộ BẬT lúc bấm, trả lại sau đó — không coi là người dùng bấm)');
    ok(btn.title.indexOf('Auto Key tạm thời đang BẬT') === 0, 'chú thích nút AUTO DETECT báo chế độ đang BẬT');
    aiChk.listeners.change[0]();
    ok(sb.__getMode() === 'ai' && aiChk.checked && !akChk.checked && btn.title === 'TIP' && btn.clicks === 2, 'tích lại "Dò bằng AI" -> về AI, chú thích trả về như cũ, dò lại');
    const nSaved = sb.saved.length; aiChk.listeners.change[0]();
    ok(sb.saved.length === nSaved && btn.clicks === 2, 'chọn lại đúng chế độ đang dùng -> không ghi file, không dò lại');
    const sbH = build({ held: true }); const cardH = sbH.document.body.children[0]; cardH.children[1].children[0].listeners.change[0]();
    ok(sbH.__getMode() === 'autokey-temp' && !sbH.__els.btn.clicks, 'đang GIỮ Key tay -> chỉ lưu chế độ, KHÔNG dò lại/đè Key tay');
    const sbN = build({ running: false }); sbN.document.body.children[0].children[1].children[0].listeners.change[0]();
    ok(sbN.__getMode() === 'autokey-temp' && !sbN.__els.btn.clicks, 'SYSTEM_AUDIO chưa chạy -> chỉ lưu chế độ (có hiệu lực khi nguồn chạy)');
    { // dòng trạng thái khối KEY
        const mkS = (mode, src, busy) => { const x = build({ startMode: mode }); x.keyInfoEl = { textContent: 'GIỮ' }; x.getActiveSourceName = () => src; x.__autoKeyRun = { busy: !!busy }; return x; };
        const st = { key: 'C Major', text: 'BẮT NHANH LIVE (92%)' };
        const a = mkS('autokey-temp', 'ai'); vm.runInContext('__akShowStatus(' + JSON.stringify(st) + ')', a);
        ok(a.keyInfoEl.textContent === 'Auto Key tạm: BẮT NHANH LIVE (92%)', 'chế độ BẬT: dòng KEY hiện "' + a.keyInfoEl.textContent + '"');
        vm.runInContext('__akShowStatus({ key: "C Major", text: "DÒ XONG (99%)" })', a);
        ok(a.keyInfoEl.textContent === 'Auto Key tạm: DÒ XONG (99%)', '% tự cập nhật: "' + a.keyInfoEl.textContent + '"');
        const b = mkS('ai', 'ai'); vm.runInContext('__akShowStatus(' + JSON.stringify(st) + ')', b); ok(b.keyInfoEl.textContent === 'GIỮ', 'chế độ AI: dòng KEY KHÔNG bị đụng');
        const c = mkS('autokey-temp', 'manual'); vm.runInContext('__akShowStatus(' + JSON.stringify(st) + ')', c); ok(c.keyInfoEl.textContent === 'GIỮ', 'Manual đang điều khiển: không đè dòng Manual Key');
        const d = mkS('autokey-temp', 'songDb'); vm.runInContext('__akShowStatus(' + JSON.stringify(st) + ')', d); ok(d.keyInfoEl.textContent === 'GIỮ', 'Song Database đang điều khiển: không đè');
        const e = mkS('autokey-temp', 'ai', true); vm.runInContext('__akShowStatus(' + JSON.stringify(st) + ')', e); ok(e.keyInfoEl.textContent === 'GIỮ', 'Auto-Key cũ đang chạy: không đè');
        const f = mkS('autokey-temp', 'ai'); f.AutoKeyLive.getState = () => ({ status: 'DÒ XONG (97%)' });
        ok(vm.runInContext('__akStatusLine({ confidence: 0.97 })', f) === 'Auto Key tạm: DÒ XONG (97%)' && vm.runInContext('(function(){ AutoKeyLive.getState = () => ({ status: "" }); return __akStatusLine({ confidence: 0.97 }); })()', f) === 'Auto Key tạm (97% tin cậy)', 'dòng trạng thái lúc có Key: nhãn engine; dự phòng "(xx% tin cậy)" nếu chưa có nhãn');
    }
    const sbK = build({ startMode: 'autokey-temp' });
    ok(sbK.__akTempOn === undefined ? vm.runInContext('__akTempOn()', sbK) === true : true, 'mở app khi đang ở chế độ Auto Key tạm thời -> nhận đúng chế độ đã lưu');
    ok(vm.runInContext('__akDetectOnce(function(){})', sbK) === undefined, 'chế độ BẬT + engine sẵn sàng -> chu trình dò dùng AutoKeyLive.detectOnce (không phải KeyEngine)');
    const sbA = build({ startMode: 'ai' }); ok(vm.runInContext('__akDetectOnce(function(){})', sbA) === 'ai', 'chế độ AI (mặc định) -> chu trình dò dùng KeyEngine.detectOnce y như cũ');
    const sbX = build({ startMode: 'autokey-temp' }); sbX.AutoKeyLive.isReady = () => false; ok(vm.runInContext('__akDetectOnce(function(){})', sbX) === 'ai', 'engine chưa sẵn sàng -> tự lùi về AI (an toàn)');
}

console.log('G. Các điểm nối trong renderer.js + KHÔNG sửa HTML / KeyEngine');
ok(/window\.__keyDetectStopWatcher = \(typeof __akDetectOnce === "function" \? __akDetectOnce : KeyEngine\.detectOnce\)\(\(result\) => \{/.test(r), 'chu trình dò Key chọn nguồn qua __akDetectOnce (mặc định vẫn KeyEngine.detectOnce)');
ok(/!\(result && result\.engine === "autokey-live"\) && !\(result && result\.engine === "tune-new"\) && !\(keySource\.manual && \(keySource\.manual\.active/.test(r), 'Key của Auto Key tạm KHÔNG tự thay Key Database (DB_BYPASS_AUTO)');
ok(/if \(result && \(result\.engine === "autokey-live" \|\| result\.engine === "tune-new"\)\) \{[^\n]*\} else if \(keySource\.songDb && !keySource\.songDb\.active\) \{\s*\n\s*(?:window\.__keyServerFinal[^\n]*\n\s*if \(result\.confidence >= 0\.75\) \{[^\n]*\n\s*)?window\.electronAPI\?\.submitDetectedKey/.test(r), 'Key của Auto Key tạm KHÔNG ghi lên Key Server (dòng gốc `if (keySource.songDb && !keySource.songDb.active)` giữ nguyên)');
ok(/KeyEngine\.onProvisionalEstimate\(\(estimate\) => \{\n\s+if \(typeof __akTempOn === "function" && __akTempOn\(\)\) return;/.test(r), 'Key tạm/tự sửa của AI cũ im lặng khi đang dùng Auto Key tạm thời');
ok(/KeyEngine\.init\(audioContext, source\);\n\s+if \(typeof __akBind === "function"\) __akBind\(audioContext, source\);/.test(r), 'bindAiEnginesToSystemAudio khởi động chu trình mới cho engine');
ok((r.match(/if \(typeof AutoKeyLive !== "undefined"\) AutoKeyLive\.stop\(\); \/\/ AUTOKEY-TEMP-01/g) || []).length === 2, 'mất thiết bị (2 chỗ) -> engine dừng bắt âm thanh');
ok(/if \(typeof initAutoKeyTempCard === "function"\) initAutoKeyTempCard\(\);/.test(r), 'thẻ chuột phải được khởi tạo lúc mở app');
ok(/keyInfoEl && !__autoKeyRun\.busy\) keyInfoEl\.textContent = `Auto Detect \(/.test(r) && /result\.engine === "autokey-live" && keyInfoEl && !__autoKeyRun\.busy\) keyInfoEl\.textContent = __akStatusLine\(result\)/.test(r), 'dòng trạng thái: AI cũ vẫn "Auto Detect (xx% tin cậy)" (nguyên văn); Auto Key tạm dùng nhãn riêng (__akStatusLine)');
ok(/AutoKeyLive\.onStatus === "function"\) AutoKeyLive\.onStatus\(__akShowStatus\)/.test(r), 'mỗi lần bind, engine được nối với dòng trạng thái KEY (% tự cập nhật)');
const html = rd('ui/index.html'); ok(!/autoKeyLive|AutoKeyLive|keyModeAutoKey/.test(html), 'index.html KHÔNG bị sửa (không thêm script/nút nào)');
const ke = rd('ui/js/engines/keyEngine.js'); ok(!/AutoKeyLive|autokey-live/.test(ke), 'keyEngine.js (AI cũ) không bị sửa');
const eng = rd('ui/js/engines/autoKeyLiveEngine.js'); ok(!/KeyEngine|require\(|fetch\(|XMLHttpRequest/.test(eng.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'engine độc lập: không gọi KeyEngine, không mạng');
const I = require(path.join(__dirname, '../../ui/js/i18n.js'));
I.setLang('en'); ok(I.translate('Auto Key tạm thời') === 'Temporary Auto Key' && I.translate('Auto Key tạm (87% tin cậy)') === 'Temp Auto Key (87% confidence)', '[en] chữ mới được dịch');
ok(I.translate('Auto Key tạm: BẮT NHANH LIVE (92%)') === 'Temp Auto Key: QUICK LIVE LOCK (92%)' && I.translate('Auto Key tạm: DÒ XONG (99%)') === 'Temp Auto Key: DONE (99%)', '[en] nhãn % mới được dịch');
I.setLang('vi'); ok(I.translate('Temporary Auto Key') === 'Auto Key tạm thời', '[vi] trả lại tiếng Việt');
console.log('\n' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(fail ? 1 : 0);
}

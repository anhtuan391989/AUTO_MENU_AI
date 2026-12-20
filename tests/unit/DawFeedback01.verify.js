/**
 * DawFeedback01.verify.js — DAW-FEEDBACK-01 (Menu <-> Studio One hai chiều: DAW báo trạng thái nút về Menu)
 * ---------------------------------------------------------------------------
 * LOẠI TEST: unit với easymidi GIẢ + DOM GIẢ (vm). KHÔNG phải Studio One / loopMIDI / Windows thật
 * => KHÔNG chứng minh Studio One thật gửi được phản hồi (xem báo cáo: UNVERIFIED, cần thử trên máy người dùng).
 *
 * Phủ:
 *  A cổng riêng "AUTO MENU AI FEEDBACK": mở khi có, bỏ qua IM LẶNG khi chưa có, không bao giờ trùng cổng gửi lệnh
 *  B CC/Note nhận được chuyển nguyên văn (kênh 1-16) cho listener; lỗi listener không làm sập
 *  C tắt hẳn bằng midiFeedbackEnabled=false; stop() đóng cổng; reload mở lại khi cổng xuất hiện sau
 *  D renderer: CC khớp mapping nút => đổi đúng class (MUSIC ngược "disabled"), không đổi khi đã khớp, bỏ qua CC lạ/kênh lạ/Note
 *  E renderer KHÔNG gọi setDawControlState/executeAction (không gửi ngược DAW => không vòng lặp)
 *  F main.js + preload.js nối đúng kênh IPC "daw-feedback"; HTML/CSS không bị đổi
 *
 * Chạy: node tests/unit/DawFeedback01.verify.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const Module = require('module');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0, fail = 0;
function check(label, cond, extra) {
    if (cond) { pass++; console.log('  OK  ', label); }
    else { fail++; console.error('  FAIL ', label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

// ---------------------------------------------------------------- easymidi giả
const mock = { inputs: [], outputs: [], liveIn: [], created: 0 };
class FakeOutput {
    constructor(name, virtual) { if (!virtual && !mock.outputs.includes(name)) throw new Error('No MIDI output: ' + name); this.name = name; this.open = true; }
    send() {}
    close() { this.open = false; }
}
class FakeInput {
    constructor(name) {
        if (!mock.inputs.includes(name)) throw new Error('No MIDI input: ' + name);
        this.name = name; this.open = true; this._h = {}; mock.created++; mock.liveIn.push(this);
    }
    on(evt, fn) { this._h[evt] = fn; }
    removeListener(evt) { delete this._h[evt]; }
    close() { this.open = false; }
    emit(evt, m) { if (this._h[evt]) this._h[evt](m); }
}
const fakeEasymidi = { Output: FakeOutput, Input: FakeInput, getOutputs: () => mock.outputs.slice(), getInputs: () => mock.inputs.slice() };
const origLoad = Module._load;
Module._load = function (request) { if (request === 'easymidi') return fakeEasymidi; return origLoad.apply(this, arguments); };

function resetMock() { mock.inputs = ['AUTO MENU AI', 'AUTO MENU AI FEEDBACK']; mock.outputs = ['AUTO MENU AI']; mock.liveIn = []; mock.created = 0; }
function freshRuntime(settings) {
    const p = path.join(ROOT, 'core', 'command-engine-js', 'runtime.js');
    delete require.cache[require.resolve(p)];
    const R = require(p);
    const store = { ...settings };
    R.start({ readSettingsFile: () => store });
    return { R, store };
}
const quiet = console.log;
function silent(fn) { console.log = () => {}; try { return fn(); } finally { console.log = quiet; } }
const fbIn = () => mock.liveIn.find((i) => i.name === 'AUTO MENU AI FEEDBACK');

// ---------------------------------------------------------------- renderer giả (chỉ đoạn DAW-FEEDBACK-01, cắt bằng đếm ngoặc)
function extractFn(src, startMarker) {
    const i = src.indexOf(startMarker);
    if (i < 0) return null;
    const open = src.indexOf('{', i);
    let depth = 0, j = open;
    for (; j < src.length; j++) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}') { depth--; if (depth === 0) break; }
    }
    return src.slice(i, j + 1);
}
class FakeEl {
    constructor(cls) { this.set = new Set(cls); this.classList = {
        contains: (c) => this.set.has(c),
        toggle: (c, force) => { const want = force === undefined ? !this.set.has(c) : !!force; if (want) this.set.add(c); else this.set.delete(c); return want; },
    }; }
}
function makeRenderer(mappings, sent, opts) {
    opts = opts || {};
    const mk = (cls) => new FakeEl(cls);
    const els = { musicBtn: mk([]), mic1Btn: mk([]), mic2Btn: mk([]), fxBtn: mk([]), harmonyBtn: mk([]), audioChillBtn: mk([]) };
    const tuneEl = mk(['active']); tuneEl.text = 'TUNE ON';
    const lofiEl = mk([]);
    const AR = {
        DAW_STATE_CONTROLS: {
            MUSIC: { on: 'MUSIC_ON' }, MIC1: { on: 'MIC1_ON' }, MIC2: { on: 'MIC2_ON' }, FX: { on: 'FX_ON' },
            TUNE: { on: 'TUNE_BYPASS', values: { on: 127, off: 0 } },
            LOFI: { on: 'LOFI_STATE', values: { on: 0, off: 127 } },
            BE: { on: 'BE_STATE', values: { on: 0, off: 127 } },
            AUDIO_CHILL: { on: 'AUDIO_CHILL_STATE', values: { on: 0, off: 127 } },
        },
        getMidiOutMapping: (a) => mappings[a] || null,
        setDawControlState: () => { sent.push('setDawControlState'); },
        executeAction: () => { sent.push('executeAction'); },
    };
    const store = {};
    const marks = [];
    const sandbox = {
        window: { ActionRegistry: AR, __fxBusGroup: { markSent: (n, v) => marks.push([n, v]) } },
        document: {
            getElementById: (id) => els[id] || null,
            querySelector: (sel) => (sel.includes('data-tune-btn') ? tuneEl : sel.includes('data-lofi-btn') ? lofiEl : null),
        },
        console: { log() {}, warn() {}, error() {} }, Number, Object, Date: { now: () => Date.now() + (global.__dfSkew || 0) }, JSON, String, Math, Array, // TUNE-INSERTS-KEEP-01: Date giả để vượt 3 giây giữ-mặc-định lúc mở Menu
        setTimeout: () => 1, clearTimeout: () => {},
        getSetting: (k, f) => (store[k] !== undefined ? store[k] : f),
        setSetting: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); return true; },
        renderTuneBtn: (btn, on) => { btn.classList.toggle('active', on); btn.text = on ? 'TUNE ON' : 'TUNE OFF'; },
    };
    vm.createContext(sandbox);
    const src = read('ui/js/renderer.js');
    const a = src.indexOf('const DAW_FEEDBACK_BTN = {');
    const b = src.indexOf('window.__applyDawFeedback = applyDawFeedback;');
    if (a < 0 || b < 0) return null;
    global.__dfSkew = 0; // TUNE-INSERTS-KEEP-01: đồng hồ giả bắt đầu từ 0 mỗi lần dựng
    vm.runInContext(src.slice(a, b) + '\nwindow.__applyDawFeedback = applyDawFeedback;', sandbox);
    global.__dfSkew = 10000; // coi như Menu đã mở > 3 giây
    els.tune = tuneEl; els.lofi = lofiEl;
    return { apply: sandbox.window.__applyDawFeedback, els, sandbox, store, marks };
}

(() => {
    // ===================================================================== A
    console.log('== A. Cổng phản hồi riêng ==');
    {
        resetMock();
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI' }));
        const st = R.getFeedbackStatus();
        check('có cổng FEEDBACK => open=true, reason=OPEN', st.open === true && st.reason === 'OPEN' && st.portName === 'AUTO MENU AI FEEDBACK', st);
        check('chỉ MỞ cổng FEEDBACK + cổng lệnh (2 Input), cổng lệnh KHÔNG bị thay', mock.liveIn.length === 2 && mock.liveIn.some((i) => i.name === 'AUTO MENU AI'), mock.liveIn.map((i) => i.name));
        R.stop();
    }
    {
        resetMock(); mock.inputs = ['AUTO MENU AI'];
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI' }));
        const st = R.getFeedbackStatus();
        check('chưa có cổng FEEDBACK => bỏ qua im lặng (open=false, reason=NO_PORT, không ném lỗi)', st.open === false && st.reason === 'NO_PORT', st);
        check('đường Input điều khiển cũ vẫn mở bình thường', mock.liveIn.length === 1 && mock.liveIn[0].name === 'AUTO MENU AI');
        R.stop();
    }
    {
        resetMock();
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI FEEDBACK', midiInputPort: 'AUTO MENU AI FEEDBACK' }));
        const st = R.getFeedbackStatus();
        check('cổng phản hồi TRÙNG cổng gửi lệnh => KHÔNG mở thêm (chống vòng lặp)', st.open === false && st.reason === 'SAME_AS_COMMAND_PORT', st);
        R.stop();
    }
    {
        resetMock(); mock.inputs = ['AUTO MENU AI', 'DAW BACK'];
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI', midiFeedbackPort: 'DAW BACK' }));
        check('đổi tên cổng bằng midiFeedbackPort', R.getFeedbackStatus().open === true && R.getFeedbackStatus().portName === 'DAW BACK');
        R.stop();
    }

    // ===================================================================== B
    console.log('\n== B. Chuyển tin về listener ==');
    {
        resetMock();
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI' }));
        const got = [];
        R.onDawFeedback((m) => got.push(m));
        fbIn().emit('cc', { channel: 15, controller: 102, value: 127 });
        fbIn().emit('noteon', { channel: 0, note: 60, velocity: 100 });
        check('CC kênh 16 (channel=15) -> {type:cc, channel:16, number:102, value:127}', JSON.stringify(got[0]) === JSON.stringify({ type: 'cc', channel: 16, number: 102, value: 127 }), got[0]);
        check('Note -> {type:note, channel:1, number:60, value:100}', JSON.stringify(got[1]) === JSON.stringify({ type: 'note', channel: 1, number: 60, value: 100 }), got[1]);
        check('getFeedbackStatus().lastMessageAt có giá trị sau khi nhận', typeof R.getFeedbackStatus().lastMessageAt === 'number');
        R.onDawFeedback(() => { throw new Error('boom'); });
        let threw = false;
        try { fbIn().emit('cc', { channel: 15, controller: 102, value: 0 }); } catch (e) { threw = true; }
        check('listener ném lỗi KHÔNG làm sập đường nhận', threw === false);
        R.stop();
    }

    // ===================================================================== C
    console.log('\n== C. Tắt / đóng / mở lại ==');
    {
        resetMock();
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI', midiFeedbackEnabled: false }));
        check('midiFeedbackEnabled=false => không mở cổng phản hồi', R.getFeedbackStatus().reason === 'DISABLED' && !fbIn());
        R.stop();
    }
    {
        resetMock();
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI' }));
        const inp = fbIn();
        R.stop();
        check('stop() đóng cổng phản hồi', inp.open === false);
    }
    {
        resetMock(); mock.inputs = ['AUTO MENU AI'];
        const { R } = silent(() => freshRuntime({ midiOutputPort: 'AUTO MENU AI' }));
        check('lúc đầu NO_PORT', R.getFeedbackStatus().reason === 'NO_PORT');
        mock.inputs = ['AUTO MENU AI', 'AUTO MENU AI FEEDBACK']; // loopMIDI tạo cổng sau
        silent(() => R.reloadMappings());
        check('reloadMappings() (Setup lưu) => cổng xuất hiện sau cũng được mở', R.getFeedbackStatus().open === true);
        const n = mock.created;
        silent(() => R.reloadMappings());
        check('reload lần nữa KHÔNG mở trùng cổng phản hồi', mock.liveIn.filter((i) => i.name === 'AUTO MENU AI FEEDBACK' && i.open).length === 1, mock.created - n);
        R.stop();
    }

    // ===================================================================== D / E
    console.log('\n== D+E. Renderer: nút đổi theo DAW, không gửi ngược ==');
    {
        const sent = [];
        const maps = {
            MUSIC_ON: { kind: 'cc', channel: 16, number: 102, value: 127 },
            MIC1_ON: { kind: 'cc', channel: 16, number: 104, value: 127 },
            MIC2_ON: { kind: 'cc', channel: 16, number: 106, value: 127 },
            FX_ON: { kind: 'cc', channel: 16, number: 108, value: 127 },
        };
        const r = makeRenderer(maps, sent);
        check('cắt được hàm applyDawFeedback + bảng nút từ renderer.js', !!r);
        if (r) {
            r.apply({ type: 'cc', channel: 16, number: 104, value: 127 });
            check('MIC1 CC104 ch16 =127 -> mic1Btn có "active" (BẬT)', r.els.mic1Btn.set.has('active'));
            r.apply({ type: 'cc', channel: 16, number: 104, value: 0 });
            check('MIC1 =0 -> mic1Btn mất "active" (TẮT)', !r.els.mic1Btn.set.has('active'));
            r.apply({ type: 'cc', channel: 16, number: 102, value: 0 });
            check('MUSIC =0 -> musicBtn CÓ "disabled" (mờ = TẮT, ngược các nút khác)', r.els.musicBtn.set.has('disabled'));
            r.apply({ type: 'cc', channel: 16, number: 102, value: 127 });
            check('MUSIC =127 -> musicBtn mất "disabled" (sáng = BẬT)', !r.els.musicBtn.set.has('disabled'));
            const ch = r.apply({ type: 'cc', channel: 16, number: 108, value: 127 });
            check('FX =127 -> fxBtn "active"; hàm trả về danh sách nút đã đổi ["FX"]', r.els.fxBtn.set.has('active') && JSON.stringify(ch) === '["FX"]', ch);
            const same = r.apply({ type: 'cc', channel: 16, number: 108, value: 127 });
            check('báo lại đúng trạng thái đang có -> không đổi gì (changed rỗng)', same.length === 0);
            const before = [...r.els.mic2Btn.set].join();
            r.apply({ type: 'cc', channel: 1, number: 106, value: 127 });
            r.apply({ type: 'cc', channel: 16, number: 99, value: 127 });
            r.apply({ type: 'note', channel: 16, number: 106, value: 127 });
            r.apply(null);
            check('sai kênh / CC lạ / Note / null -> bỏ qua, nút MIC2 không đổi', [...r.els.mic2Btn.set].join() === before && !r.els.mic2Btn.set.has('active'));
            check('E: KHÔNG gọi setDawControlState/executeAction (không gửi ngược DAW)', sent.length === 0, sent);
            check('lưu dấu vết window.__dawFeedbackLast cho từng nút nhận được', r.sandbox.window.__dawFeedbackLast && r.sandbox.window.__dawFeedbackLast.MIC1 && r.sandbox.window.__dawFeedbackLast.MIC1.on === false);
        }
        const noMap = makeRenderer({}, []);
        if (noMap) {
            noMap.apply({ type: 'cc', channel: 16, number: 104, value: 127 });
            check('chưa cấu hình mapping => bỏ qua an toàn (nút không đổi)', !noMap.els.mic1Btn.set.has('active'));
        }
        const rawT = makeRenderer({}, []);
        if (rawT) {
            for (let i = 0; i < 35; i++) rawT.apply({ type: 'cc', channel: 15, number: i, value: 1 });
            rawT.apply({ type: 'note', channel: 2, number: 60, value: 90 });
            const raw = rawT.sandbox.window.__dawFeedbackRaw;
            check('bộ ghi thô giữ tối đa 30 tin gần nhất (cả CC lạ lẫn Note)', Array.isArray(raw) && raw.length === 30 && raw[29].type === 'note' && raw[0].number === 6, raw && raw.length);
        }
    }

    // ===================================================================== G
    console.log('\n== G. TUNE / LOFI / BÈ / AUDIO CHILL / FX + chế độ HỌC ==');
    {
        const sent = [];
        const maps = {
            FX_ON: { kind: 'cc', channel: 16, number: 108, value: 127 },
            TUNE_BYPASS: { kind: 'cc', channel: 15, number: 113, value: 127 },
            LOFI_STATE: { kind: 'cc', channel: 16, number: 118, value: 127 },
            BE_STATE: { kind: 'cc', channel: 16, number: 119, value: 127 },
            AUDIO_CHILL_STATE: { kind: 'cc', channel: 16, number: 94, value: 127 },
        };
        const r = makeRenderer(maps, sent);
        check('G: harness chạy được toàn bộ khối phản hồi', !!r);
        if (r) {
            r.apply({ type: 'cc', channel: 16, number: 108, value: 127 });
            check('FX CC108 =127 -> fxBtn "active" và báo FX Auto trạng thái thật (markSent FX_BUS true)', r.els.fxBtn.set.has('active') && JSON.stringify(r.marks[0]) === '["FX_BUS",true]', r.marks);
            r.apply({ type: 'cc', channel: 16, number: 108, value: 0 });
            check('FX =0 -> tắt, markSent FX_BUS false', !r.els.fxBtn.set.has('active') && JSON.stringify(r.marks[1]) === '["FX_BUS",false]', r.marks);

            r.apply({ type: 'cc', channel: 15, number: 113, value: 127 });
            check('TUNE (CC là bypass, TUNE-FB-POLARITY-01): CC113 ch15 =127 (bypass BẬT) -> TUNE OFF (mất active, chữ "TUNE OFF")', !r.els.tune.set.has('active') && r.els.tune.text === 'TUNE OFF');
            r.apply({ type: 'cc', channel: 15, number: 113, value: 0 });
            check('TUNE =0 (bypass TẮT, plugin chạy) -> TUNE ON (active, chữ "TUNE ON")', r.els.tune.set.has('active') && r.els.tune.text === 'TUNE ON');

            r.apply({ type: 'cc', channel: 16, number: 118, value: 0 });
            check('LOFI (bật=0): =0 -> LOFI sáng', r.els.lofi.set.has('active'));
            r.apply({ type: 'cc', channel: 16, number: 118, value: 127 });
            check('LOFI =127 -> LOFI tắt', !r.els.lofi.set.has('active'));

            r.apply({ type: 'cc', channel: 16, number: 119, value: 0 });
            check('BÈ (bật=0): =0 -> harmonyBtn sáng; =127 -> tắt', r.els.harmonyBtn.set.has('active') && (r.apply({ type: 'cc', channel: 16, number: 119, value: 127 }), !r.els.harmonyBtn.set.has('active')));

            r.apply({ type: 'cc', channel: 16, number: 94, value: 0 });
            check('AUDIO CHILL (bật=0): =0 -> sáng; =127 -> tắt', r.els.audioChillBtn.set.has('active') && (r.apply({ type: 'cc', channel: 16, number: 94, value: 127 }), !r.els.audioChillBtn.set.has('active')));
            check('không gửi ngược DAW trong toàn bộ G', sent.length === 0, sent);

            // ---- chế độ HỌC cho FX (Studio One dùng 1 CC khác, ví dụ Mute của 1 bus FX = CC119 kênh 16, Mute=127 nghĩa là FX TẮT)
            const msgBad = r.sandbox.window.__dawFeedbackLearn('abc');
            check('học: tên nút sai -> báo lỗi, không bật chế độ học', /không đúng/.test(msgBad));
            const msgOk = r.sandbox.window.__dawFeedbackLearn('FX', 'off');
            check('học: FX/off -> báo đang học', /Đang học nút FX/.test(msgOk));
            r.apply({ type: 'cc', channel: 16, number: 120, value: 127 }); // tin đầu tiên (bus Mute = FX TẮT)
            const saved = r.store.dawFeedbackLearned && r.store.dawFeedbackLearned.FX;
            check('học: lưu {kênh 16, CC120, offValue 127} vào setting dawFeedbackLearned', saved && saved.channel === 16 && saved.number === 120 && saved.offValue === 127, saved);
            r.apply({ type: 'cc', channel: 16, number: 120, value: 0 });
            check('đã học: CC120 =0 (bus bỏ Mute) -> FX BẬT', r.els.fxBtn.set.has('active'));
            r.apply({ type: 'cc', channel: 16, number: 120, value: 127 });
            check('đã học: CC120 =127 (bus Mute) -> FX TẮT', !r.els.fxBtn.set.has('active'));
            r.apply({ type: 'cc', channel: 16, number: 108, value: 127 });
            check('đã học: CC108 mặc định bị bỏ qua (FX không đổi)', !r.els.fxBtn.set.has('active'));
            const forgot = r.sandbox.window.__dawFeedbackForget('FX');
            r.apply({ type: 'cc', channel: 16, number: 108, value: 127 });
            check('quên: về nguồn mặc định CC108 (FX sáng lại)', /Đã xoá/.test(forgot) && r.els.fxBtn.set.has('active'));
            // học theo trạng thái BẬT: tin nhận được lúc nút BẬT; giá trị 127 => offValue = 0
            r.sandbox.window.__dawFeedbackLearn('LOFI', 'on');
            r.apply({ type: 'cc', channel: 14, number: 77, value: 127 });
            const sl = r.store.dawFeedbackLearned && r.store.dawFeedbackLearned.LOFI;
            check('học theo trạng thái BẬT: nhận 127 => offValue = 0', sl && sl.offValue === 0 && sl.number === 77 && sl.channel === 14, sl);
            check('sau khi học, Menu không gửi ngược DAW', sent.length === 0, sent);
        }
    }

    // ===================================================================== F
    console.log('\n== F. Nối IPC + không đổi giao diện ==');
    {
        const main = read('app/main.js'), pre = read('app/preload.js'), rend = read('ui/js/renderer.js');
        check('main.js: onDawFeedback -> webContents.send("daw-feedback")', /CommandRuntime\.onDawFeedback\(/.test(main) && /send\("daw-feedback"/.test(main));
        check('preload.js: onDawFeedback lắng nghe "daw-feedback"', /onDawFeedback:[^\n]*"daw-feedback"/.test(pre));
        check('DAW-FEEDBACK-03: main.js handle "daw-feedback-status" -> CommandRuntime.getFeedbackStatus(); preload có getDawFeedbackStatus', /ipcMain\.handle\("daw-feedback-status"[\s\S]{0,200}getFeedbackStatus\(\)/.test(main) && /getDawFeedbackStatus:[^\n]*"daw-feedback-status"/.test(pre));
        check('renderer.js: đăng ký electronAPI.onDawFeedback(applyDawFeedback)', /electronAPI\.onDawFeedback\(applyDawFeedback\)/.test(rend));
        const fnSrc = extractFn(rend, 'function applyDawFeedback(msg)') || '';
        const blockSrc = rend.slice(rend.indexOf('const DAW_FEEDBACK_BTN = {'), rend.indexOf('window.__applyDawFeedback = applyDawFeedback;'));
        check('toàn bộ khối phản hồi không chứa lời gọi gửi (setDawControlState/executeAction/sendMidi/saveData)', blockSrc.length > 500 && !/setDawControlState|executeAction|sendMidi|saveData/.test(blockSrc));
        let gitDiff = '';
        try { gitDiff = require('child_process').execSync('git diff --name-only', { cwd: ROOT }).toString(); } catch (e) { gitDiff = ''; }
        check('HTML/CSS không bị sửa (git diff)', !/\.(html|css)$/m.test(gitDiff), gitDiff);
    }

    console.log(`\n==== DawFeedback01: ${pass} OK, ${fail} FAIL ====`);
    process.exit(fail ? 1 : 0);
})();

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
function makeRenderer(mappings, sent) {
    const els = { musicBtn: new FakeEl([]), mic1Btn: new FakeEl([]), mic2Btn: new FakeEl([]), fxBtn: new FakeEl([]) };
    const AR = {
        DAW_STATE_CONTROLS: {
            MUSIC: { on: 'MUSIC_ON' }, MIC1: { on: 'MIC1_ON' }, MIC2: { on: 'MIC2_ON' }, FX: { on: 'FX_ON' },
        },
        getMidiOutMapping: (a) => mappings[a] || null,
        setDawControlState: () => { sent.push('setDawControlState'); },
        executeAction: () => { sent.push('executeAction'); },
    };
    const sandbox = { window: { ActionRegistry: AR }, document: { getElementById: (id) => els[id] || null }, console, Number, Object, Date };
    vm.createContext(sandbox);
    const src = read('ui/js/renderer.js');
    const decl = src.match(/const DAW_FEEDBACK_BTN = \{[^}]*\};/);
    const fn = extractFn(src, 'function applyDawFeedback(msg)');
    if (!decl || !fn) return null;
    vm.runInContext(decl[0] + '\n' + fn + '\nthis.apply = applyDawFeedback;', sandbox);
    return { apply: sandbox.apply, els, sandbox };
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

    // ===================================================================== F
    console.log('\n== F. Nối IPC + không đổi giao diện ==');
    {
        const main = read('app/main.js'), pre = read('app/preload.js'), rend = read('ui/js/renderer.js');
        check('main.js: onDawFeedback -> webContents.send("daw-feedback")', /CommandRuntime\.onDawFeedback\(/.test(main) && /send\("daw-feedback"/.test(main));
        check('preload.js: onDawFeedback lắng nghe "daw-feedback"', /onDawFeedback:[^\n]*"daw-feedback"/.test(pre));
        check('DAW-FEEDBACK-03: main.js handle "daw-feedback-status" -> CommandRuntime.getFeedbackStatus(); preload có getDawFeedbackStatus', /ipcMain\.handle\("daw-feedback-status"[\s\S]{0,200}getFeedbackStatus\(\)/.test(main) && /getDawFeedbackStatus:[^\n]*"daw-feedback-status"/.test(pre));
        check('renderer.js: đăng ký electronAPI.onDawFeedback(applyDawFeedback)', /electronAPI\.onDawFeedback\(applyDawFeedback\)/.test(rend));
        const fnSrc = extractFn(rend, 'function applyDawFeedback(msg)') || '';
        check('applyDawFeedback không chứa lời gọi gửi (setDawControlState/executeAction/sendMidi/saveData)', !/setDawControlState|executeAction|sendMidi|saveData/.test(fnSrc));
        let gitDiff = '';
        try { gitDiff = require('child_process').execSync('git diff --name-only', { cwd: ROOT }).toString(); } catch (e) { gitDiff = ''; }
        check('HTML/CSS không bị sửa (git diff)', !/\.(html|css)$/m.test(gitDiff), gitDiff);
    }

    console.log(`\n==== DawFeedback01: ${pass} OK, ${fail} FAIL ====`);
    process.exit(fail ? 1 : 0);
})();

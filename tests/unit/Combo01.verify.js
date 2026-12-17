/**
 * Combo01.verify.js — COMBO-01: chế độ "Kết hợp RS Tune + AI".
 * Chạy ĐÚNG mã thật trích từ renderer.js (khối COMBO-01) qua vm.
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.error('  FAIL ', m); } };
const src = fs.readFileSync(path.join(__dirname, '../../ui/js/renderer.js'), 'utf8');
const bi = src.indexOf('// ---- COMBO-01: logic chế độ'), ei = src.indexOf('function __akDetectOnce(cb) {');
ok(bi > 0 && ei > bi, 'tìm thấy khối COMBO-01');
const code = src.slice(bi, ei);

function mk(opts) {
    opts = opts || {};
    const c = { submit: [], noted: [], applied: [], diag: [] };
    let lastKey = null;
    const sb = {
        __aiCycleGen: 1, __mode: opts.mode || 'combo',
        __comboOn() { return sb.__mode === 'combo'; },
        keySource: { ai: { value: null }, songDb: { active: !!opts.dbActive }, manual: { sending: false } },
        keyEverDetected: false, __aiState: { hasConfirmed: false }, updateAiSourceStateLabel() {},
        keyInfoEl: { textContent: '' }, __autoKeyRun: { busy: false },
        getActiveSourceName() { return opts.source || 'ai'; },
        applyActiveKeyToPlugin(l) { c.applied.push([l, sb.keySource.ai.value]); },
        aiDiag(n, d) { c.diag.push(n); },
        window: { electronAPI: { submitDetectedKey: (d) => { c.submit.push(d); return Promise.resolve(); } },
            __keyServerFinal: { hasSubmitted: () => lastKey !== null, noteSubmitted: (k, cf) => { lastKey = k; c.noted.push([k, cf]); } } },
        console
    };
    vm.createContext(sb); vm.runInContext(code, sb);
    sb.__c = c; sb.__setSent = (k) => { lastKey = k; };
    return sb;
}
const rs = (sb, key, conf) => vm.runInContext('__comboOnRsStatus', sb)({ key, confidence: conf, percent: Math.round(conf * 100), text: 'x' });
const ai = (sb, key, conf) => vm.runInContext('__comboNoteAi', sb)({ key, confidence: conf, engine: 'ai' });
const agree = (sb) => vm.runInContext('__comboAgreeCheck', sb)();

console.log('\n== A. RS Tune chốt trước -> hiện Key nhanh + áp xuống Auto-Tune, KHÔNG gửi Server ==');
{ const sb = mk(); rs(sb, 'C Major', 0.8);
  ok(sb.keySource.ai.value === 'C Major' && sb.keyEverDetected === true && sb.__c.applied.length === 1 && sb.__c.applied[0][0] === 'Khói Tune nhanh', 'Key nhanh áp ngay');
  ok(/Khói Tune nhanh: C Major \(80%\)/.test(sb.keyInfoEl.textContent), 'dòng KEY báo "RS Tune nhanh"');
  ok(sb.__c.submit.length === 0, 'RS Tune KHÔNG tự gửi Server một mình'); }

console.log('\n== B. Sau khi AI chốt: RS Tune thôi tự áp Key ==');
{ const sb = mk(); rs(sb, 'C Major', 0.8); ai(sb, 'A Minor', 0.7); rs(sb, 'D Major', 0.9);
  ok(sb.__c.applied.length === 1 && sb.keySource.ai.value === 'C Major', 'AI đã chốt -> RS Tune không đè (Key AI do luồng AI đặt)'); }

console.log('\n== C. Đồng thuận: AI chốt (>=55%, <75%) rồi RS Tune cùng Key -> gửi NGAY 1 lần ==');
{ const sb = mk(); ai(sb, 'G Major', 0.6); rs(sb, 'G Major', 0.7);
  ok(sb.__c.submit.length === 1 && sb.__c.submit[0].key === 'G Major' && sb.__c.submit[0].confidence === 0.6, 'gửi Key đồng thuận, tin cậy = của AI');
  rs(sb, 'G Major', 0.75); agree(sb);
  ok(sb.__c.submit.length === 1, 'không gửi lặp'); }

console.log('\n== D. Ngược lại: RS Tune chốt trước, AI chốt sau cùng Key -> gửi ==');
{ const sb = mk(); rs(sb, 'E Minor', 0.8); ai(sb, 'E Minor', 0.58); agree(sb);
  ok(sb.__c.submit.length === 1 && sb.__c.submit[0].key === 'E Minor', 'AI chốt sau, cùng Key -> gửi'); }

console.log('\n== E. Không gửi khi: khác Key / AI < 55% / Database đã có bài / đã gửi rồi ==');
{ let sb = mk(); ai(sb, 'G Major', 0.7); rs(sb, 'G Minor', 0.9); ok(sb.__c.submit.length === 0, 'khác Key -> chờ (luật cách A)');
  sb = mk(); ai(sb, 'G Major', 0.5); rs(sb, 'G Major', 0.9); ok(sb.__c.submit.length === 0, 'AI < 55% -> không gửi');
  sb = mk({ dbActive: true }); ai(sb, 'G Major', 0.8); rs(sb, 'G Major', 0.9); ok(sb.__c.submit.length === 0, 'Database/Server đã có bài -> không gửi');
  sb = mk(); sb.__setSent('G Major'); ai(sb, 'G Major', 0.8); rs(sb, 'G Major', 0.9); ok(sb.__c.submit.length === 0, 'đã gửi lúc hát (>=75%) -> không gửi lại'); }

console.log('\n== F. Nguồn Database/Manual đang điều khiển -> RS Tune không áp Key nhanh ==');
{ let sb = mk({ source: 'songDb', dbActive: true }); rs(sb, 'C Major', 0.8); ok(sb.__c.applied.length === 0 && sb.keySource.ai.value === null, 'songDb active -> không áp');
  sb = mk({ source: 'manual' }); rs(sb, 'C Major', 0.8); ok(sb.__c.applied.length === 0, 'manual -> không áp'); }

console.log('\n== G. Không ở chế độ combo -> mọi hàm im lặng; đổi bài -> trạng thái làm mới ==');
{ let sb = mk({ mode: 'ai' }); rs(sb, 'C Major', 0.8); ai(sb, 'C Major', 0.9); agree(sb); ok(sb.__c.applied.length === 0 && sb.__c.submit.length === 0, 'chế độ ai: không làm gì');
  sb = mk(); ai(sb, 'C Major', 0.6); sb.__aiCycleGen = 2; rs(sb, 'C Major', 0.8); ok(sb.__c.submit.length === 0, 'bài mới (gen khác): Key AI bài cũ không được so'); }

console.log('\n== H. Nối trong renderer.js ==');
ok(/const comboChk = addRow\("keyModeComboChk", "Kết hợp Khói Tune \+ AI"/.test(src) && /comboChk\.addEventListener\("change", \(\) => choose\("combo"\)\)/.test(src), 'thẻ chuột phải có ô "Kết hợp RS Tune + AI"');
ok(/function __akTempOn\(\) \{ const m = __akMode\(\); return m === "autokey-temp" \|\| m === "rs-tune" \|\| m === "tune-new"; \}/.test(src), 'combo KHÔNG bật __akTempOn (vẫn là AI: KeyEngine + gửi Server như cũ)');
ok(/RsTune\.onStatus\(__comboOn\(\) \? __comboOnRsStatus : __akShowStatus\)/.test(src), 'RS Tune nối vào __comboOnRsStatus khi ở combo');
ok(/__comboNoteAi\(result\); \/\/ COMBO-01/.test(src) && /__comboAgreeCheck\(\); \/\/ COMBO-01/.test(src), 'handler Key AI gọi __comboNoteAi + __comboAgreeCheck');
ok(!/combo/i.test(fs.readFileSync(path.join(__dirname, '../../ui/index.html'), 'utf8')), 'index.html KHÔNG bị sửa');
ok(!/combo/i.test(fs.readFileSync(path.join(__dirname, '../../ui/js/engines/keyEngine.js'), 'utf8')), 'keyEngine.js KHÔNG bị sửa');
const I = require(path.join(__dirname, '../../ui/js/i18n.js')); I.setLang('en');
ok(I.translate("Kết hợp Khói Tune + AI") === "Khói Tune + AI combined", '[en] nhãn mới được dịch'); I.setLang('vi');
console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);

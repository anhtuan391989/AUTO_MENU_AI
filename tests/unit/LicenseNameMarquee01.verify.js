// LICENSE-NAME-01 — dòng chạy chữ ở đáy Menu hiện "<tên khách> - <thời hạn>" (tên = ô "Ghi chú" lúc tạo key trên server License).
// Chạy: node tests/unit/LicenseNameMarquee01.verify.js   (vm + DOM/electronAPI giả, KHÔNG phải Electron thật)
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto'), os = require('os');
const root = path.join(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'ui', 'js', 'renderer.js'), 'utf8');
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x)); } };
const a = src.indexOf('/* LICENSE-MARQUEE-01 BEGIN'), b = src.indexOf('/* LICENSE-MARQUEE-01 END */');
ok(a > 0 && b > a, 'renderer.js có khối LICENSE-MARQUEE-01');
const block = src.slice(a, b);
ok(!/innerHTML/.test(block), 'không dùng innerHTML (tên khách chỉ gán bằng textContent)');
const HARD = '✨ Hỗ trợ kỹ thuật: Khói Studio | Thời hạn Key dịch vụ: Vĩnh viễn (Pro Active) | Liên hệ Zalo: 0349.644.194 ✨';
function run(status, lang) {
    const el = { textContent: HARD, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, style: {}, offsetWidth: 0 };
    const ctx = { console, setInterval() {}, document: { querySelector: (s) => (s === '.marquee-text' ? el : null) },
        window: { electronAPI: { licenseStatus: () => Promise.resolve(status) }, I18N: { lang }, addEventListener() {} } };
    ctx.globalThis = ctx; vm.createContext(ctx); vm.runInContext(block, ctx);
    return new Promise((r) => setTimeout(() => r(el), 20));
}
(async () => {
    const exp = new Date(2027, 10, 11).getTime();
    let el = await run({ licensed: true, plan: 'life', note: 'Admin' }, 'vi');
    ok(el.textContent.includes('Thời hạn Key dịch vụ: Admin - Vĩnh viễn |'), 'Admin + Vĩnh viễn (vi)', el.textContent);
    el = await run({ licensed: true, plan: 'life', note: 'Admin' }, 'en');
    ok(el.textContent.includes('Service Key validity: Admin - Lifetime |'), 'Admin + Lifetime (en)', el.textContent);
    el = await run({ licensed: true, plan: '1y', planLabel: '1 năm', expiresAt: exp, daysLeft: 365, note: 'A' }, 'vi');
    ok(el.textContent.includes('Dịch vụ') === false && el.textContent.includes('Thời hạn Key dịch vụ: A - 1 năm, còn 365 ngày (hết hạn 11/11/2027) |'), 'tên A + gói 1 năm còn bao nhiêu ngày', el.textContent);
    el = await run({ licensed: true, plan: 'life', note: '' }, 'vi');
    ok(el.textContent.includes('Thời hạn Key dịch vụ: Vĩnh viễn |'), 'ghi chú rỗng: như cũ');
    el = await run({ licensed: true, plan: 'life' }, 'vi');
    ok(el.textContent.includes('Thời hạn Key dịch vụ: Vĩnh viễn |'), 'license cũ chưa có tên: như cũ');
    el = await run({ licensed: true, plan: 'life', note: 'Khach | X\n<b>Y</b>' }, 'vi');
    ok(!/Khach \| X/.test(el.textContent) && el.textContent.split('|').length === 3, 'ký tự "|" và xuống dòng trong tên bị làm sạch (không phá dòng chạy)', el.textContent);
    el = await run({ licensed: true, plan: 'life', note: 'x'.repeat(100) }, 'vi');
    ok(el.textContent.includes(' ' + 'x'.repeat(40) + ' - Vĩnh viễn') && !el.textContent.includes('x'.repeat(41)), 'tên dài bị cắt còn 40 ký tự');
    el = await run({ licensed: false, code: 'EXPIRED', note: 'Admin' }, 'vi');
    ok(el.textContent === HARD, 'license không hợp lệ: không đụng chữ cũ, không hiện tên');

    // LicenseManager: tên khách do server ký kèm đi vào getStatus(); license cũ (không có note) => ''
    const { createLicenseManager } = require(path.join(root, 'app', 'LicenseManager.js'));
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubText = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const KEY = 'MENU-ABCDE-FGHJK-MNPQR-STVWX'; let clock = 1e12, withNote = true, mach = '';
    const fetchFn = async (u, o) => { const body = JSON.parse(o.body); mach = body.machine;
        const pl = { v: 1, status: 'active', machine: mach.replace(/-/g, ''), plan: 'life', activatedAt: clock, expiresAt: 32503680000000, issuedAt: clock }; if (withNote) pl.note = 'Admin';
        const p = JSON.stringify(pl); return { json: async () => ({ ok: true, payload: p, sig: crypto.sign(null, Buffer.from(p), privateKey).toString('base64') }) }; };
    const mk = (dir) => createLicenseManager({ userDataDir: dir, publicKeyText: pubText, fetchFn, now: () => clock, machineIdProvider: () => 'm1', uptimeMs: () => clock % 1e9 });
    let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')); let m = mk(dir); await m.init(); await m.activate(KEY);
    ok(m.getStatus().licensed && m.getStatus().note === 'Admin', 'getStatus() có note = "Admin" khi server ký kèm tên');
    fs.rmSync(dir, { recursive: true, force: true }); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')); withNote = false; m = mk(dir); await m.init(); await m.activate(KEY);
    ok(m.getStatus().licensed && m.getStatus().note === '', 'license cũ không có note => note rỗng, vẫn licensed');
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0);
})();

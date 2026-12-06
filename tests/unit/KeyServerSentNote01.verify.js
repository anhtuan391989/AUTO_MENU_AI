/**
 * KEY-SERVER-SENT-NOTE-01 — Kiểm chứng chữ "Đã gửi Key lên Server" cạnh chữ KEY.
 * Chạy: node tests/unit/KeyServerSentNote01.verify.js
 * Dùng KeyServerSync THẬT + server giả + đồng hồ giả; phần giao diện chạy bằng DOM GIẢ. KHÔNG mở Electron, KHÔNG gọi Cloudflare.
 * Chứng minh LOGIC. Không chứng minh: hình dáng/vị trí chữ trên Menu thật (cần nhìn bằng mắt).
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { KeyServerSync } = require(path.join(ROOT, 'core', 'integration', 'KeyServerSync.js'));
const { createLiveSubmitRetrier } = require(path.join(ROOT, 'core', 'integration', 'LiveSubmitRetry.js'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.log('  FAIL', m); } };
const S = 1000;

function makeEnv(over, srvOver) {
    const clock = { t: 0 }, sent = [], timers = [], notes = []; let nextId = 1;
    const fetchFn = async (url, init) => {
        const u = String(url), body = init && init.body ? JSON.parse(init.body) : null;
        const res = (json) => ({ ok: true, status: 200, json: async () => json });
        if (u.includes('/add-segment')) { sent.push(body); return res({ ok: true }); }
        if (u.includes('/set-song-info')) return res({ ok: true });
        if (u.includes('/song-full')) return res(srvOver && srvOver.has ? { doans: [{ start: 0, end: 36000, key: 'C', mode: 'major' }], thongTin: { tenBai: 'Noi Nay Co Anh', thoiLuong: 278 } } : { doans: [], thongTin: {} });
        if (u.includes('/find')) return res(srvOver && srvOver.has ? { found: true, id: 'x', key: 'C', mode: 'major' } : { found: false });
        return res({});
    };
    const sync = new KeyServerSync({ fetchFn, now: () => clock.t, logger: { log() {}, error() {} }, liveMinListenMs: 30 * S, liveKeyHoldMs: 30 * S }); // LIVE-GATE-90S-02: bài test này kiểm cơ chế thông báo (mốc 30 giây cố định), không phụ thuộc mốc mặc định của cổng
    const env = { clock, sent, notes, timers, cur: { title: 'Noi Nay Co Anh', artist: 'Son Tung', durationSec: 278 } };
    env.retrier = createLiveSubmitRetrier(Object.assign({
        submit: (a) => sync.submit(a), getSong: () => env.cur, retryMs: 10 * S, maxRetries: 90,
        setTimer: (fn, ms) => { const t = { id: nextId++, at: clock.t + ms, fn }; timers.push(t); return t; },
        clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
        logger: { log() {}, error() {} }, onSent: (r, a) => notes.push({ r, a })
    }, over || {}));
    env.advanceTo = async (to) => {
        for (;;) {
            timers.sort((a, b) => a.at - b.at);
            const t = timers[0];
            if (!t || t.at > to * S) break;
            timers.shift(); clock.t = t.at; t.fn();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            await new Promise((r) => setImmediate(r));
        }
        clock.t = to * S;
    };
    return env;
}
const key = (k) => ({ key: k + ' Major', confidence: 0.8 });

(async () => {
    // 1) Gửi thành công sau khi cổng 30 giây mở -> onSent gọi ĐÚNG 1 lần (lần thử lại), có key + title
    let e = makeEnv();
    e.clock.t = 5 * S; let r = await e.retrier.report(key('C'));
    ok(!r.ok && e.notes.length === 0, 'báo lần đầu giây 5: cổng chặn -> CHƯA có thông báo');
    await e.advanceTo(30);
    ok(e.sent.length === 0 && e.notes.length === 0, 'giây 30: chưa đủ 30 giây giữ Key -> chưa gửi, chưa thông báo');
    await e.advanceTo(60);
    ok(e.sent.length === 1 && e.notes.length === 1, 'đã gửi lên Server -> thông báo đúng 1 lần');
    ok(e.notes[0].a.key === 'C Major' && e.notes[0].a.title === 'Noi Nay Co Anh' && e.notes[0].r.reason === 'submitted', 'thông báo mang đúng Key và tên bài');
    await e.advanceTo(300);
    ok(e.notes.length === 1, 'sau đó không thông báo lặp');

    // 2) Gửi thành công NGAY ở lần báo đầu (cổng tắt) -> vẫn thông báo
    e = makeEnv({ submit: async () => ({ ok: true, reason: 'submitted' }) });
    r = await e.retrier.report(key('D'));
    ok(r.ok && e.notes.length === 1, 'gửi được ngay lần báo đầu -> thông báo ngay');

    // 3) Bài đã có sẵn trên Server -> KHÔNG thông báo (không phải mình vừa gửi)
    e = makeEnv(null, { has: true });
    e.clock.t = 5 * S; await e.retrier.report(key('C')); await e.advanceTo(80);
    ok(e.sent.length === 0 && e.notes.length === 0, 'Server đã có bài -> không gửi, không thông báo');

    // 4) Các lý do chặn khác không thông báo
    for (const [reason] of [['already-submitted'], ['server-already-has'], ['low-confidence'], ['disabled'], ['send-off']]) {
        e = makeEnv({ submit: async () => (reason.startsWith('already') || reason === 'server-already-has' ? { ok: true, reason } : { ok: false, reason }) });
        await e.retrier.report(key('C'));
        ok(e.notes.length === 0, 'lý do "' + reason + '" -> không thông báo');
    }

    // 5) Đổi bài trong lúc chờ -> không thông báo cho bài cũ
    e = makeEnv();
    e.clock.t = 5 * S; await e.retrier.report(key('C')); await e.advanceTo(20);
    e.cur = { title: 'Bai Khac', artist: 'Ai Do', durationSec: 200 }; await e.advanceTo(200);
    ok(e.notes.length === 0, 'đổi bài trước khi gửi -> không thông báo');

    // 6) onSent ném lỗi -> không ảnh hưởng việc gửi
    e = makeEnv({ onSent: () => { throw new Error('UI lỗi'); } });
    e.clock.t = 5 * S; await e.retrier.report(key('C')); await e.advanceTo(80);
    ok(e.sent.length === 1, 'onSent ném lỗi -> Key vẫn gửi bình thường, không văng lỗi');

    // 7) Không truyền onSent (cách dùng cũ) vẫn chạy
    e = makeEnv({ onSent: null });
    e.clock.t = 5 * S; await e.retrier.report(key('C')); await e.advanceTo(80);
    ok(e.sent.length === 1, 'không có onSent -> chạy như cũ');

    // 8) Nối dây: main.js -> kênh "key-server-submitted"; preload.js; HTML KHÔNG bị đụng
    const main = fs.readFileSync(path.join(ROOT, 'app/main.js'), 'utf8');
    const pre = fs.readFileSync(path.join(ROOT, 'app/preload.js'), 'utf8');
    ok(/createLiveSubmitRetrier\(\{[\s\S]*?onSent:[\s\S]*?webContents\.send\("key-server-submitted"/.test(main), 'main.js: bộ gửi live truyền onSent và gửi kênh "key-server-submitted"');
    ok(/onKeyServerSubmitted:\s*\(callback\)\s*=>\s*ipcRenderer\.on\("key-server-submitted"/.test(pre), 'preload.js: có onKeyServerSubmitted nghe đúng kênh');
    const html = fs.readFileSync(path.join(ROOT, 'ui/index.html'), 'utf8');
    ok(!/key-server-note|keyServerSentNote|key-server-submitted/.test(html), 'index.html KHÔNG bị sửa (chữ tạo bằng JS)');

    // 9) Phần giao diện (renderer.js) chạy bằng DOM giả
    const rsrc = fs.readFileSync(path.join(ROOT, 'ui/js/renderer.js'), 'utf8');
    const a = rsrc.indexOf('// KEY-SERVER-SENT-NOTE-01 begin'), b = rsrc.indexOf('// KEY-SERVER-SENT-NOTE-01 end');
    ok(a > 0 && b > a, 'renderer.js: tìm thấy khối KEY-SERVER-SENT-NOTE-01');
    const block = rsrc.slice(a, b);
    const mkEl = (tag) => ({ tag, children: [], cls: new Set(), id: '', className: '', textContent: '', title: '', parentElement: null,
        classList: null, appendChild(c) { c.parentElement = this; this.children.push(c); } });
    const wire = (el) => { el.classList = { add: (c) => el.cls.add(c), remove: (c) => el.cls.delete(c), contains: (c) => el.cls.has(c) }; return el; };
    const bar = wire(mkEl('div')), dot = wire(mkEl('span')); dot.parentElement = bar; bar.children.push(dot);
    let handler = null; const timers = []; let nextT = 1;
    const doc = { getElementById: (id) => (id === 'dot-key' ? dot : null), createElement: (t) => wire(mkEl(t)) };
    const win = { electronAPI: { onKeyServerSubmitted: (cb) => { handler = cb; } } };
    const setT = (fn, ms) => { const t = { id: nextT++, fn, ms }; timers.push(t); return t.id; };
    const clrT = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
    new Function('document', 'window', 'setTimeout', 'clearTimeout', block)(doc, win, setT, clrT);
    const note = bar.children.find((c) => c.id === 'keyServerSentNote');
    ok(!!note && note.className === 'key-server-note' && bar.cls.has('has-key-note') && /Đã gửi Key lên Server/.test(note.textContent), 'tạo đúng 1 phần tử chữ thông báo cạnh chấm KEY (ban đầu ẩn: chưa có class show)');
    ok(note && !note.cls.has('show'), 'ban đầu chưa hiện');
    handler({ key: 'C Major', title: 'x' });
    ok(note.cls.has('show') && timers.length === 1 && timers[0].ms === 4000, 'nhận báo -> hiện chữ, hẹn tắt sau 4 giây');
    handler({ key: 'D Major' });
    ok(timers.length === 1 && note.cls.has('show') && /D Major/.test(note.title), 'báo lần 2 -> làm mới thời gian hiện (không chồng hẹn giờ)');
    timers[0].fn();
    ok(!note.cls.has('show'), 'hết 4 giây -> chữ tự mất');
    // thiếu API / thiếu phần tử -> không lỗi
    let threw = false;
    try { new Function('document', 'window', 'setTimeout', 'clearTimeout', block)({ getElementById: () => null }, {}, setT, clrT); } catch (er) { threw = true; }
    try { new Function('document', 'window', 'setTimeout', 'clearTimeout', block)(doc, {}, setT, clrT); } catch (er) { threw = true; }
    ok(!threw, 'thiếu electronAPI hoặc thiếu phần tử KEY -> im lặng bỏ qua, không lỗi');

    // 10) CSS có quy tắc, và không đổi quy tắc cũ
    const css = fs.readFileSync(path.join(ROOT, 'ui/css/style.css'), 'utf8');
    ok(/\.key-server-note\.show\s*\{\s*opacity:\s*1/.test(css) && /\.analyzer-icon\.has-key-note > \.status-dot\.inline-dot\s*\{\s*margin-right:\s*0/.test(css), 'style.css: có quy tắc hiện/ẩn và nhường margin cho chữ thông báo');

    console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
    process.exit(fail ? 1 : 0);
})();

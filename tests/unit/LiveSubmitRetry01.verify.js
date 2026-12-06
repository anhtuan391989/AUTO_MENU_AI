/**
 * LIVE-SUBMIT-RETRY-01 — Kiểm chứng: Key AI nghe trực tiếp chỉ được báo 1 lần vẫn lên Server sau khi "chín" (nghe >= 90 giây, giữ Key >= 30 giây).
 * Chạy: node tests/unit/LiveSubmitRetry01.verify.js
 * Dùng KeyServerSync THẬT + server giả + đồng hồ giả + hẹn giờ giả. KHÔNG gọi Cloudflare thật, KHÔNG mở Electron.
 * Chứng minh LOGIC. Không chứng minh: hành vi trên Menu thật.
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { KeyServerSync } = require(path.join(ROOT, 'core', 'integration', 'KeyServerSync.js'));
const { createLiveSubmitRetrier } = require(path.join(ROOT, 'core', 'integration', 'LiveSubmitRetry.js'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  OK  ', m); } else { fail++; console.log('  FAIL', m); } };
const S = 1000;

function makeEnv(over) {
    const clock = { t: 0 }, sent = [], timers = []; let nextId = 1;
    const fetchFn = async (url, init) => {
        const u = String(url), body = init && init.body ? JSON.parse(init.body) : null;
        const res = (json) => ({ ok: true, status: 200, json: async () => json });
        if (u.includes('/add-segment')) { sent.push(body); return res({ ok: true }); }
        if (u.includes('/set-song-info')) return res({ ok: true });
        if (u.includes('/song-full')) return res({ doans: [], thongTin: {} });
        if (u.includes('/find')) return res({ found: false });
        return res({});
    };
    const sync = new KeyServerSync({ fetchFn, now: () => clock.t, logger: { log() {}, error() {} }, liveMinListenMs: 90 * 1000, liveKeyHoldMs: 30 * 1000 }); // LIVE-GATE-OFF-03: test này kiểm cơ chế thử lại khi cổng BẬT (90s/30s); mặc định sản xuất là tắt
    const song = { title: 'Noi Nay Co Anh', artist: 'Son Tung', durationSec: 278 };
    const env = { clock, sent, sync, song, cur: song };
    env.retrier = createLiveSubmitRetrier(Object.assign({
        submit: (a) => sync.submit(a), getSong: () => env.cur, retryMs: 10 * S, maxRetries: 90,
        setTimer: (fn, ms) => { const t = { id: nextId++, at: clock.t + ms, fn }; timers.push(t); return t; },
        clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
        logger: { log() {}, error() {} }
    }, over || {}));
    env.timers = timers;
    // chạy hẹn giờ đến thời điểm `to` (giây), theo thứ tự thời gian
    env.advanceTo = async (to) => {
        for (;;) {
            timers.sort((a, b) => a.at - b.at);
            const t = timers[0];
            if (!t || t.at > to * S) break;
            timers.shift(); clock.t = t.at; t.fn();
            for (let i = 0; i < 20; i++) await Promise.resolve(); // cho các await bên trong submit() chạy xong
            await new Promise((r) => setImmediate(r));
        }
        clock.t = to * S;
    };
    return env;
}
const key = (k) => ({ key: k + ' Major', confidence: 0.8 });

(async () => {
    // 1) Bộ dò chỉ báo 1 LẦN (giây 5) -> trước đây KHÔNG BAO GIỜ lên Server; nay tự thử lại và gửi sau khi đủ 90 giây
    let e = makeEnv();
    e.clock.t = 5 * S; let r = await e.retrier.report(key('C'));
    ok(!r.ok && r.reason === 'too-early' && e.sent.length === 0, 'báo lần đầu ở giây 5 -> chưa gửi (too-early) như cổng quy định');
    ok(e.timers.length === 1, 'đã hẹn giờ thử lại');
    await e.advanceTo(60);
    ok(e.sent.length === 0, 'giây 60: vẫn chưa gửi (mới nghe 55 giây)');
    await e.advanceTo(94);
    ok(e.sent.length === 0, 'giây 94: vẫn chưa gửi (mới nghe 89 giây)');
    await e.advanceTo(105);
    ok(e.sent.length === 1 && e.sent[0].key === 'C', 'giây ~105: ĐÃ GỬI Key C lên Server (chỉ 1 lần báo từ bộ dò)');
    ok(e.timers.length === 0, 'gửi xong -> hết hẹn giờ');
    await e.advanceTo(300);
    ok(e.sent.length === 1, 'không gửi trùng sau đó');

    // 2) Key sai chốt sớm (G#) rồi được sửa thành C lúc giây 18 -> Server không bao giờ nhận G#
    e = makeEnv();
    e.clock.t = 4 * S; await e.retrier.report(key('G#'));
    await e.advanceTo(18); await e.retrier.report(key('C'));
    await e.advanceTo(200);
    ok(e.sent.length === 1 && e.sent[0].key === 'C', 'G# sai chốt sớm không lên Server; chỉ Key C (đã sửa) được gửi');

    // 3) Đổi bài -> dừng thử lại cho bài cũ, không gửi Key bài cũ
    e = makeEnv();
    e.clock.t = 5 * S; await e.retrier.report(key('C'));
    await e.advanceTo(40);
    e.cur = { title: 'Bai Khac', artist: 'Ai Do', durationSec: 200 };
    await e.advanceTo(300);
    ok(e.sent.length === 0 && e.timers.length === 0, 'đổi bài lúc giây 40 -> không gửi Key bài cũ, hết hẹn giờ');

    // 4) Mất bài (không biết tên bài) -> no-song, không hẹn giờ
    e = makeEnv(); e.cur = null;
    r = await e.retrier.report(key('C'));
    ok(!r.ok && r.reason === 'no-song' && e.timers.length === 0, 'không biết tên bài -> no-song, không hẹn giờ');

    // 5) Lý do chặn KHÁC (độ tin cậy thấp) -> không thử lại
    e = makeEnv();
    r = await e.retrier.report({ key: 'C Major', confidence: 0.3 });
    ok(!r.ok && r.reason === 'low-confidence' && e.timers.length === 0, 'tin cậy thấp -> không hẹn giờ (chỉ too-early/key-unstable mới thử lại)');

    // 6) Key đổi ở giây 70 -> phải giữ >= 30 giây mới gửi Key mới (không gửi Key cũ)
    e = makeEnv();
    e.clock.t = 2 * S; await e.retrier.report(key('C'));
    await e.advanceTo(70); await e.retrier.report(key('D'));
    await e.advanceTo(95);
    ok(e.sent.length === 0, 'Key vừa đổi lúc 70 giây, giây 95 mới giữ 25 giây -> chưa gửi');
    await e.advanceTo(110);
    ok(e.sent.length === 1 && e.sent[0].key === 'D', 'giữ Key D đủ 30 giây -> gửi D, không gửi C cũ');

    // 7) Giới hạn số lần thử lại (không chạy mãi)
    e = makeEnv({ maxRetries: 3 });
    e.clock.t = 1 * S; await e.retrier.report(key('C'));
    await e.advanceTo(500);
    ok(e.sent.length === 0 && e.timers.length === 0, 'quá maxRetries -> dừng hẳn, không treo hẹn giờ');

    // 8) submit ném lỗi -> không ném ra ngoài
    { let n = 0;
      e = makeEnv({ submit: async () => { if (++n === 1) return { ok: false, reason: 'too-early' }; throw new Error('mạng lỗi'); } });
      await e.retrier.report(key('C')); await e.advanceTo(30);
      ok(n === 2 && e.timers.length === 0, 'lần thử lại ném lỗi -> không văng ra ngoài, dừng hẹn giờ'); }

    // 9) Nối dây trong main.js
    const main = fs.readFileSync(path.join(ROOT, 'app/main.js'), 'utf8');
    const h = main.slice(main.indexOf('ipcMain.handle("server-submit-key"'), main.indexOf('KEY-SERVER-CORRECT-01 (Bước B)'));
    ok(/liveKeySubmitter\.report\(d\)/.test(h), 'main.js: "server-submit-key" gọi liveKeySubmitter.report(d)');
    ok(/createLiveSubmitRetrier\(\{[^}]*keyServerSync\.submit\(a\)/.test(main), 'main.js: bộ thử lại gọi đúng keyServerSync.submit');
    const mod = fs.readFileSync(path.join(ROOT, 'core/integration/LiveSubmitRetry.js'), 'utf8');
    ok(/live: true/.test(mod), 'LiveSubmitRetry.js: mọi lần gửi đều có live:true (đi qua cổng)');
    const others = main.split('\n').filter((l) => /keyServerSync\.submit\(\{ title, artist/.test(l));
    ok(others.length === 2 && others.every((l) => !/live/.test(l)), 'main.js: 2 đường gửi khác (phân tích file, bản ghi âm) vẫn KHÔNG có live');

    console.log(`\n${pass} PASS / ${fail} FAIL`);
    process.exit(fail ? 1 : 0);
})();

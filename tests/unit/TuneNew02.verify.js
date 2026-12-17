/**
 * TuneNew02.verify.js — TUNE-NEW-02 (chế độ "Tune New" trong chuột phải nút TỰ DÒ)
 * Test THẬT: engine ui/js/engines/tuneNewEngine.js, máy chủ core/integration/YoutubeExtensionSession.js (http thật, cổng ngẫu nhiên),
 * + kiểm tra nối dây/ nguyên vẹn thuật toán trong extension trên source thật.
 * Chạy: node tests/unit/TuneNew02.verify.js
 */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  OK  ', l); } else { fail++; console.error('  FAIL ', l); } };

(async () => {
    console.log('Engine TuneNew');
    let handler = null;
    globalThis.electronAPI = { onTuneNewTone: (cb) => { handler = cb; } };
    const TN = require('../../ui/js/engines/tuneNewEngine.js');
    const P = TN.parseTone;
    ok(P('Am').key === 'A Minor' && P('C#').key === 'C# Major' && P('F#m:2').key === 'F# Minor' && P('A#m:t').key === 'A# Minor' && P('G').key === 'G Major', 'đổi tone KeyTone -> tên Key của Menu');
    ok(P('H') === null && P('') === null && P('Bb') === null && P('dang-nghe-3') === null && P('Am:9') === null, 'tone sai định dạng -> bỏ');
    ok(P('Am').confidence === 0.70 && P('Am:2').confidence === 0.85 && P('Am:t').confidence === 0.95, 'độ tin cậy theo giai đoạn');
    let got = []; const listen = () => TN.detectOnce((r) => { got.push(r); listen(); });
    TN.setEnabled(false); TN.init(); listen();
    ok(handler === null, 'chưa bật -> chưa đăng ký kênh');
    TN.setEnabled(true);
    ok(typeof handler === 'function' && TN.isReady(), 'bật -> đăng ký kênh Key, sẵn sàng');
    const st = []; TN.onStatus((s) => st.push(s));
    handler({ videoId: 'abcdefghijk', tone: '', status: 'dang-nghe-7' });
    ok(got.length === 0 && st.length === 1 && st[0].key === null && /ĐANG NGHE \(7s\)/.test(st[0].text), 'đang nghe -> chưa báo Key, có chữ trạng thái');
    handler({ videoId: 'abcdefghijk', tone: 'Am', status: '' });
    ok(got.length === 1 && got[0].key === 'A Minor' && got[0].engine === 'tune-new' && got[0].confidence === 0.70, 'lần 1 -> báo A Minor, tag tune-new');
    ok(st[st.length - 1].key === 'A Minor' && /ĐÃ CHỐT \(lần 1\)/.test(st[st.length - 1].text), 'trạng thái "ĐÃ CHỐT (lần 1)"');
    handler({ videoId: 'abcdefghijk', tone: 'Am', status: '' }); handler({ videoId: 'abcdefghijk', tone: 'Am', status: '' });
    ok(got.length === 1, 'nhịp tin lặp lại không báo trùng');
    handler({ videoId: 'abcdefghijk', tone: 'Am:2', status: '' });
    ok(got.length === 2 && got[1].confidence === 0.85, 'lần 2 (30 s) -> báo lại với tin cậy cao hơn');
    handler({ videoId: 'abcdefghijk', tone: 'C#m', status: '' });
    ok(got.length === 3 && got[2].key === 'C# Minor', 'KeyTone đổi tone -> Menu nhận Key mới');
    TN.init(); // bấm TỰ DÒ / bind lại: Key hiện tại được báo lại ở nhịp kế
    handler({ videoId: 'abcdefghijk', tone: 'C#m', status: '' });
    ok(got.length === 3 || (got.length === 4 && got[3].key === 'C# Minor'), 'init() xoá trạng thái đã báo');
    listen();
    const n = got.length;
    handler({ videoId: 'zzzzzzzzzzz', tone: '', status: 'dang-nghe-1' });
    handler({ videoId: 'zzzzzzzzzzz', tone: 'D', status: '' });
    ok(got.length === n + 1 && got[n].key === 'D Major', 'bài mới (video khác) -> làm lại từ đầu');
    handler({ videoId: 'zzzzzzzzzzz', tone: 'H', status: '' }); handler(null); handler({ tone: 'Am' }); handler('x');
    ok(got.length === n + 1, 'bản tin hỏng/thiếu video -> bỏ, không lỗi');
    TN.setEnabled(false); handler({ videoId: 'yyyyyyyyyyy', tone: 'E', status: '' });
    ok(got.length === n + 1, 'tắt chế độ -> bỏ qua mọi Key');
    ok(TN.getState().enabled === false, 'getState() đúng giao diện engine');

    console.log('Chẩn đoán hiển thị (TUNE-NEW-03)');
    {
        const realNow = Date.now; const st2 = []; TN.onStatus((x) => st2.push(x)); TN.setEnabled(false); TN.setEnabled(true); TN.init();
        TN._watch(); ok(st2.length === 0, 'mới bật: chưa báo lỗi (chờ 6 giây)');
        Date.now = () => realNow() + 7000; TN._watch(); Date.now = realNow;
        ok(st2.length === 1 && st2[0].key === null && /CHƯA NHẬN ĐƯỢC TIN TỪ EXTENSION/.test(st2[0].text), 'sau 6 giây im lặng -> báo "CHƯA NHẬN ĐƯỢC TIN TỪ EXTENSION" ra ô KEY');
        handler({ videoId: 'abcdefghijk', tone: '', status: 'dang-nghe-3' });
        ok(/ĐANG NGHE \(3s\)/.test(st2[st2.length - 1].text), 'nhận tin -> hiện "ĐANG NGHE (3s)"');
        TN.setEnabled(false);
        ok(TN.getState().enabled === false, 'tắt chế độ -> dừng đồng hồ canh');
    }

    console.log('Extension content.js chạy thật (giả lập trang YouTube)');
    {
        const vm = require('vm'); const sent = [];
        const video = { paused: true, seeking: false, currentTime: 3, duration: 200 };
        const sandbox = {
            console, setInterval, performance, Date: { now: () => clock }, Math, Array, Object, URLSearchParams, RegExp, Number, isFinite, parseFloat,
            navigator: { userActivation: { hasBeenActive: false } },
            window: { location: { search: '?v=wCSiH_OiiUE' } },
            document: { title: 'KARAOKE beat NAM | Tone Nam Am | YAN', querySelector: (q) => q === 'video.html5-main-video' ? video : null },
            chrome: { runtime: { sendMessage: (m) => sent.push(m) } },
            MutationObserver: function () { this.observe = () => {}; }
        };
        sandbox.window.document = sandbox.document;
        let clock = Date.now(); // tiêu đề bài mới phải chờ 4 giây (như bản gốc) mới đọc Key từ tên
        const timers = []; sandbox.setInterval = (fn, ms) => { timers.push(fn); return 1; };
        vm.runInNewContext(read('keytone/extension/content.js'), sandbox);
        timers.forEach((f) => f()); clock += 5000; timers.forEach((f) => f());
        const m = sent.filter((x) => x.tone);
        ok(m.length >= 1 && m[0].type === 'tune-key' && m[0].video_id === 'wCSiH_OiiUE' && m[0].tone === 'Am:t', 'bài có "Tone Nam Am" trong tên -> extension báo tone Am:t về Menu (đọc từ tên bài)');
        ok(sent.every((x) => /^[A-Za-z0-9_-]{11}$/.test(x.video_id)), 'mọi tin gửi đều có video_id hợp lệ');
    }
    console.log('Máy chủ /tune-key');
    const Session = require('../../core/integration/YoutubeExtensionSession.js');
    const s = new Session({ port: 0 });
    const events = [], changes = [];
    s.on('tune-key', (e) => events.push(e)); s.on('change', (c) => changes.push(c)); s.on('error', () => {});
    await new Promise((res) => { s.on('ready', res); s.start(); });
    const port = s.getPort();
    const post = (p, body, origin) => new Promise((res) => {
        const data = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
        const h = { 'Content-Type': 'application/json', 'Content-Length': data.length }; if (origin) h.Origin = origin;
        const r = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: h }, (resp) => { resp.resume(); resp.on('end', () => res(resp.statusCode)); });
        r.on('error', () => res(0)); r.end(data);
    });
    const EXT = 'chrome-extension://abcdefghijklmnop';
    ok(await post('/tune-key', { video_id: 'abcdefghijk', tone: 'Am', status: '' }, EXT) === 204 && events.length === 1 && events[0].tone === 'Am' && events[0].videoId === 'abcdefghijk', 'POST /tune-key hợp lệ -> phát sự kiện tune-key');
    ok(await post('/tune-key', { video_id: 'abcdefghijk', tone: '', status: 'dang-nghe-3' }, EXT) === 204 && events[1].status === 'dang-nghe-3' && events[1].tone === '', 'trạng thái "đang nghe" cũng được chuyển');
    const before = events.length;
    await post('/tune-key', { video_id: 'abcdefghijk', tone: 'Zz', status: '' }, EXT);
    await post('/tune-key', { video_id: 'bad', tone: 'Am' }, EXT);
    await post('/tune-key', 'không phải json', EXT);
    ok(events.length === before, 'tone sai / video_id sai / không phải JSON -> bỏ');
    ok(await post('/tune-key', { video_id: 'abcdefghijk', tone: 'Am' }, 'https://evil.example') === 403 && events.length === before, 'trang web thường (Origin lạ) bị chặn 403');
    ok(await post('/khac', { video_id: 'abcdefghijk', tone: 'Am' }, EXT) === 404, 'đường dẫn lạ -> 404 như cũ');
    ok(changes.length === 0 && s.getLatestSnapshot() === null, '/tune-key KHÔNG đụng trạng thái Now Playing');
    ok(await post('/youtube', { video_id: 'abcdefghijk', title: 'Bai hat', is_playing: true, current_time: 3, duration: 200, is_ad: false }, EXT) === 204 && changes.length === 1 && changes[0].title === 'Bai hat', '/youtube (Now Playing) vẫn chạy y như cũ');
    s.stop();

    console.log('Nối dây + nguyên vẹn thuật toán');
    const rd = read('ui/js/renderer.js'), mn = read('app/main.js'), pl = read('app/preload.js');
    ok(/id", ?"keyModeTuneNewChk"|addRow\("keyModeTuneNewChk", "Tune New"/.test(rd), 'chuột phải nút TỰ DÒ có ô "Tune New"');
    ok(/tuneNewChk\.addEventListener\("change", \(\) => choose\("tune-new"\)\)/.test(rd) && /m === "tune-new"\) \? m : "ai"/.test(rd), 'chọn "tune-new" được lưu/đọc như các chế độ khác');
    ok(/tuneNewEngine\.js/.test(rd) && /TuneNew\.setEnabled\(true\)/.test(rd), 'renderer nạp + bật engine');
    ok(/result\.engine === "tune-new"/.test(rd), 'Key Tune New không ghi Key Server / không thay Key Database');
    ok(/youtubeSession\.on\("tune-key"[\s\S]{0,500}tune-new-tone/.test(mn) && /onTuneNewTone/.test(pl), 'main chuyển Key sang renderer, preload mở kênh');
    ok(!/tuneNewSet|tune-new-set|keyToneBridge/.test(rd + mn + pl), 'không còn bật/tắt file exe');
    const cs = read('keytone/extension/content.js'), cs0 = cs;
    ok(/const MAJOR = \[5\.0,2\.0,3\.5,2\.0,4\.5,4\.0,2\.0,4\.5,2\.0,3\.5,1\.5,4\.0\]/.test(cs) && /const MINOR = \[5\.0,2\.0,3\.5,4\.5,2\.0,4\.0,2\.0,4\.5,3\.5,2\.0,1\.5,4\.0\]/.test(cs), 'hồ sơ MAJOR/MINOR giữ nguyên');
    ok(/FIRST_SEC = 15/.test(cs) && /SECOND_SEC = 15/.test(cs) && /fftSize = 32768/.test(cs) && /fine\[k\] \*= 0\.9995/.test(cs) && /Math\.pow\(10, \(b - maxDb\) \/ 40\)/.test(cs), 'thông số dò (15 s + 15 s, FFT 32768, làm mờ, trọng số) giữ nguyên');
    ok(/titleKeyOf/.test(cs) && /phase = 2/.test(cs), 'đọc Key từ tên bài giữ nguyên');
    ok(!/document\.title\s*=[^=]/.test(cs), 'extension không còn ghi vào tiêu đề tab');
    const mf = JSON.parse(read('keytone/extension/manifest.json'));
    ok(mf.manifest_version === 3 && mf.background.service_worker === 'service_worker.js' && mf.host_permissions.includes('http://127.0.0.1:8765/*'), 'manifest hợp lệ, chỉ xin quyền cổng localhost 8765');
    ok(/127\.0\.0\.1:8765\/tune-key/.test(read('keytone/extension/service_worker.js')), 'service worker gửi về /tune-key');
    console.log(`\n${pass} pass, ${fail} fail`);
    process.exit(fail ? 1 : 0);
})();

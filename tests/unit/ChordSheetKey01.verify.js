// CHORD-SHEET-KEY-01 — chạy: node tests/unit/ChordSheetKey01.verify.js
// Kiểm thuật toán Key-từ-hợp-âm + khớp videoId + cache + an toàn khi lỗi (không cần mạng thật).
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { ChordSheetKey, keyFromChords, parseChord, parseSheetHtml, songLinks, sameKeyGroup } = require('../../core/integration/ChordSheetKey.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };
const quiet = { log() {} };

// Chuỗi hợp âm THẬT của "Tình Cũ (Xin Lỗi Vì Lý Trí)" trên hopamchuan (Bm, Capo 4) — Key thật do user xác nhận: Ebm (D# Minor)
const TINH_CU = 'Bm A G A D Bm F#m Em F#m B7 Bm F#m G A D Bm F#m Em F#m Bm D A F#7 Bm F#m G D A Bm D A F#7 Bm F#m G D Em A Bm D A F#7 Bm F#m G D G A Bm'.split(' ');
let r = keyFromChords(TINH_CU, 4);
ok(r && r.key === 'D# Minor', 'Tình Cũ: Bm + Capo 4 => D# Minor (Ebm) — ' + (r && r.key));
r = keyFromChords(TINH_CU, 0);
ok(r && r.key === 'B Minor', 'cùng hợp âm, Capo 0 => B Minor');

// Bài Trưởng đơn giản (C G Am F) và Thứ (Am F C G E)
r = keyFromChords('C G Am F C G F C C G Am F F G C'.split(' '), 0);
ok(r && r.key === 'C Major', 'vòng C G Am F => C Major — ' + (r && r.key));
r = keyFromChords('Am F C G Am F C E Am Dm E Am Am G F E Am'.split(' '), 0);
ok(r && r.key === 'A Minor', 'Am ... E Am => A Minor — ' + (r && r.key));
ok(keyFromChords(['C', 'G', 'Am'], 0) === null, 'quá ít hợp âm => null (không đoán)');
ok(keyFromChords([], 0) === null, 'rỗng => null');

// Hợp âm đặc biệt
const c1 = parseChord('Bm7'); ok(c1.minor && !c1.dim, 'Bm7 là thứ');
const c2 = parseChord('Cmaj7'); ok(!c2.minor, 'Cmaj7 là trưởng (không nhầm m)');
const c3 = parseChord('Am/C'); ok(c3.minor && c3.root === 9, 'Am/C: bỏ nốt bass');
const c4 = parseChord('Bbm'); ok(c4.root === 10 && c4.minor, 'Bbm => A#');

// Nhóm Key
ok(sameKeyGroup('F# Major', 'D# Minor'), 'F# Major ~ D# Minor (relative)');
ok(!sameKeyGroup('F# Major', 'A# Minor'), 'F# Major != A# Minor');
ok(sameKeyGroup('C Major', 'A Minor') && !sameKeyGroup('C Major', 'C Minor'), 'C Major ~ A Minor, != C Minor');
ok(!sameKeyGroup('x', 'D# Minor') && !sameKeyGroup(null, null), 'giá trị lạ => false');

// HTML: chỉ lấy chữ trong body, bỏ meta/head, bỏ <select> Capo
const html = '<html><head><meta property="og:description" content="[Am]x [Em]y"></head><body><select><option>Capo 1</option><option>Capo 2</option></select><div>Capo 4</div><p>Nếu <span>[</span><b>Bm</b><span>]</span>lúc [A]đến [G]lên</p><a href="https://www.youtube.com/watch?v=AfPlXm-EWjg">v</a></body></html>';
const sh = parseSheetHtml(html);
ok(sh.chords.join(',') === 'Bm,A,G', 'parse hợp âm (kể cả bọc thẻ), bỏ phần <head> — ' + sh.chords.join(','));
ok(sh.capo === 4 && !sh.capoAmbiguous, 'Capo 4, bỏ qua <select>');
ok(parseSheetHtml('<body>Capo 2 ... Capo 5 [C]</body>').capoAmbiguous === true, 'nhiều giá trị Capo => ambiguous');
ok(parseSheetHtml('<body>[C]</body>').capo === 0, 'không có Capo => 0');
ok(songLinks('<a href="/song/65258/tinh-cu">a</a><a href="https://hopamchuan.com/song/65258/tinh-cu">b</a><a href="/song/9/x-y/">c</a><a href="/artist/1/a">d</a>').join('|') === 'https://hopamchuan.com/song/65258/tinh-cu|https://hopamchuan.com/song/9/x-y', 'songLinks: gộp trùng, chỉ link /song/');

// Lookup có khớp videoId + cache
function sheetPage(vid, chords, capo) {
    return `<html><body><div>Capo ${capo}</div><p>${chords.map((c) => '[' + c + '] la').join(' ')}</p><a href="https://www.youtube.com/watch?v=${vid}">yt</a></body></html>`;
}
const VID = 'AfPlXm-EWjg';
function makeFetch(pages, searchHtml) {
    const calls = [];
    const f = async (url) => {
        calls.push(url);
        const u = new URL(url);
        if (u.pathname === '/search') return { ok: true, text: async () => searchHtml };
        if (pages[u.pathname]) return { ok: true, text: async () => pages[u.pathname] };
        return { ok: false, text: async () => '' };
    };
    f.calls = calls; return f;
}
const search = '<a href="/song/1/sai-bai">1</a><a href="/song/65258/tinh-cu-xin-loi-vi-ly-tri">2</a>';
(async () => {
    const cache = path.join(os.tmpdir(), 'chordsheet-test-' + Date.now() + '.json');
    const pages = { '/song/1/sai-bai': sheetPage('OTHERVID123', TINH_CU, 0), '/song/65258/tinh-cu-xin-loi-vi-ly-tri': sheetPage(VID, TINH_CU, 4) };
    const f = makeFetch(pages, search);
    const c = new ChordSheetKey({ fetchFn: f, cachePath: cache, logger: quiet });
    const res = await c.lookup(VID, 'Tình Cũ (Xin Lỗi Vì Lý Trí)', 'Khải Đăng');
    ok(res && res.key === 'D# Minor', 'lookup: trang đúng videoId => D# Minor');
    ok(c.peek(VID) && c.peek(VID).key === 'D# Minor', 'peek đồng bộ sau khi tra');
    const n = f.calls.length;
    await c.lookup(VID, 'x', 'y');
    ok(f.calls.length === n, 'lần 2 dùng cache, không gọi mạng');
    const c2 = new ChordSheetKey({ fetchFn: makeFetch({}, ''), cachePath: cache, logger: quiet });
    ok(c2.peek(VID) && c2.peek(VID).key === 'D# Minor', 'cache lưu ra file, app mở lại vẫn còn');

    // Trang KHÁC videoId không bao giờ được nhận
    const f3 = makeFetch({ '/song/1/sai-bai': sheetPage('OTHERVID123', TINH_CU, 0) }, '<a href="/song/1/sai-bai">1</a>');
    const c3 = new ChordSheetKey({ fetchFn: f3, logger: quiet });
    ok((await c3.lookup(VID, 'abc', '')) === null, 'trang khác videoId => null (không đoán)');
    // Lỗi mạng / fetch ném lỗi => null, không throw
    const c4 = new ChordSheetKey({ fetchFn: async () => { throw new Error('EACCES'); }, logger: quiet });
    ok((await c4.lookup(VID, 'abc', '')) === null, 'mạng lỗi => null, không throw');
    // Miss được nhớ (không dồn dập gọi lại)
    const n3 = f3.calls.length; await c3.lookup(VID, 'abc', '');
    ok(f3.calls.length === n3, 'miss nhớ 24h, không gọi lại ngay');
    // Tắt bằng setting
    const f5 = makeFetch(pages, search);
    const c5 = new ChordSheetKey({ fetchFn: f5, isEnabled: () => false, logger: quiet });
    ok((await c5.lookup(VID, 'abc', '')) === null && f5.calls.length === 0, 'isEnabled=false => không gọi mạng');
    ok((await c.lookup('', 'a', 'b')) === null, 'thiếu videoId => null');
    try { fs.unlinkSync(cache); } catch (e) {}
    console.log(`\n${pass} PASS / ${fail} FAIL`);
    process.exit(fail ? 1 : 0);
})();

// CHORD-SHEET-KEY-01 — thử đường mạng hopamchuan cho 1 video. Chạy: node tools/chordsheet_probe.js AfPlXm-EWjg "Tình Cũ (Xin Lỗi Vì Lý Trí)" "Khải Đăng"
// Chỉ ĐỌC. In ra từng bước để biết bước nào hỏng (tìm kiếm / mở trang / khớp ID / tính Key).
'use strict';
const { ChordSheetKey, songLinks, parseSheetHtml, keyFromChords } = require('../core/integration/ChordSheetKey.js');
const [vid, title = '', artist = ''] = process.argv.slice(2);
if (!vid) { console.log('Cách dùng: node tools/chordsheet_probe.js <videoId> "<tên bài>" "<ca sĩ>"'); process.exit(1); }
const SITE = 'https://hopamchuan.com';
const get = async (u) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 AutoMenuAI' } }); const t = await r.text(); console.log(`  GET ${u} -> HTTP ${r.status}, ${t.length} ký tự`); return r.ok ? t : null; } catch (e) { console.log(`  GET ${u} -> LỖI ${e.message}${e.cause ? ' (' + (e.cause.code || e.cause.message) + ')' : ''}`); return null; } };
(async () => {
    console.log('[1] Tìm kiếm');
    let links = [];
    for (const q of [`${title} ${artist}`.trim(), title]) {
        if (!q) continue;
        for (const u of [`${SITE}/search?q=${encodeURIComponent(q)}`, `${SITE}/search/${encodeURIComponent(q)}`]) {
            const h = await get(u); const l = h ? songLinks(h) : [];
            console.log(`  tìm thấy ${l.length} link bài`); if (l.length) { links = l; break; }
        }
        if (links.length) break;
    }
    if (!links.length) console.log('=> KHÔNG tìm được link bài nào (trang tìm kiếm có thể khác dạng hoặc bị chặn). Gửi lại kết quả này cho Claude B.');
    console.log('[2] Mở từng trang và khớp videoId ' + vid);
    for (const u of links.slice(0, 5)) {
        const h = await get(u); if (!h) continue;
        const has = h.indexOf(vid) >= 0; const sh = parseSheetHtml(h); const r = keyFromChords(sh.chords, sh.capo);
        console.log(`  ${u}: có videoId=${has}, ${sh.chords.length} hợp âm, Capo=${sh.capo}${sh.capoAmbiguous ? ' (MƠ HỒ)' : ''}, Key=${r ? r.key : 'không chắc'}`);
    }
    console.log('[3] Chạy đúng module thật');
    const c = new ChordSheetKey({}); const r = await c.lookup(vid, title, artist);
    console.log(r ? `=> KẾT QUẢ: ${r.key} (Capo ${r.capo}) <- ${r.url}` : '=> Không có Key hợp âm cho video này.');
})();

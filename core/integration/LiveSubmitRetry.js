'use strict';
/**
 * LIVE-SUBMIT-RETRY-01 (06/12/2026) — Tự thử gửi lại Key AI nghe trực tiếp lên Server khi cổng LIVE-SUBMIT-GATE-01 còn chặn.
 *
 * Vấn đề: cổng "nghe >= 90 giây và Key giữ >= 30 giây" (KeyServerSync._liveGateCheck) chỉ đếm giờ được khi có người GỌI submit() nhiều lần.
 * Nhưng bộ dò Key (keyEngine, DEDUP_KEY_REPORT_ENABLED) chỉ báo MỘT lần cho mỗi Key chốt, không báo lại cùng Key
 * => cổng chỉ nghe được 1 lần gọi (giây đầu, "too-early") rồi không ai hỏi lại => Key không bao giờ lên Server.
 *
 * Giải pháp: mỗi lần renderer báo Key, nhớ Key MỚI NHẤT của bài; nếu cổng chặn vì "too-early" / "key-unstable" thì cứ mỗi retryMs
 * tự gọi lại submit() với Key mới nhất, cho tới khi gửi được, hoặc lý do chặn khác (tắt gửi, độ tin cậy thấp...), hoặc đổi bài.
 * Không đổi luật của cổng: gọi lại vẫn đi qua đúng cổng đó, Key sai chốt sớm rồi bị sửa vẫn không lên Server.
 * Không bao giờ throw.
 */

const RETRYABLE = new Set(['too-early', 'key-unstable']);
const DEFAULT_RETRY_MS = 10 * 1000;
const DEFAULT_MAX_RETRIES = 90; // 90 x 10 s = 15 phút

function createLiveSubmitRetrier({ submit, getSong, retryMs = DEFAULT_RETRY_MS, maxRetries = DEFAULT_MAX_RETRIES, setTimer = setTimeout, clearTimer = clearTimeout, logger = console, onSent = null } = {}) {
    let state = null; // { songId, latest:{key,confidence}, timer, tries }

    const songIdOf = (s) => (s ? String(s.title || '') + '|' + String(s.artist || '') : null);
    const stop = () => { if (state && state.timer) { try { clearTimer(state.timer); } catch (e) { /* bỏ qua */ } } state = null; };
    const buildArgs = (song, latest) => ({
        title: song.title, artist: song.artist, key: latest.key, confidence: latest.confidence, durationSec: song.durationSec, live: true
    });

    // KEY-SERVER-SENT-NOTE-01: báo cho bên ngoài khi Key THẬT SỰ vừa được gửi lên Server (reason 'submitted'; không báo 'already-submitted' / 'server-already-has'). Không bao giờ throw.
    const notifySent = (r, args) => {
        try { if (typeof onSent === 'function' && r && r.ok === true && r.reason === 'submitted') onSent(r, args); } catch (e) { /* bỏ qua */ }
    };

    function schedule() {
        if (!state || state.timer) return;
        state.timer = setTimer(() => { if (state) state.timer = null; retry().catch(() => {}); }, retryMs);
        if (state.timer && typeof state.timer.unref === 'function') state.timer.unref(); // không giữ app mở
    }

    async function retry() {
        try {
            if (!state) return;
            const song = getSong();
            if (!song || songIdOf(song) !== state.songId) { stop(); return; } // đổi bài / mất bài -> bỏ
            if (++state.tries > maxRetries) { stop(); return; }
            const r = await submit(buildArgs(song, state.latest));
            if (!state) return; // trong lúc chờ đã đổi bài/dừng
            notifySent(r, buildArgs(song, state.latest));
            if (r && r.ok === false && RETRYABLE.has(r.reason)) schedule(); else stop(); // gửi được / lý do khác -> xong
        } catch (e) {
            try { logger.error && logger.error('[LiveSubmitRetry] lỗi (không ảnh hưởng app):', e && e.message); } catch (e2) { /* bỏ qua */ }
            stop();
        }
    }

    /** Renderer báo Key AI vừa dò. Trả kết quả của lần gửi NGAY (như trước), đồng thời lên lịch thử lại nếu cổng còn chặn. */
    async function report(data) {
        const d = data && typeof data === 'object' ? data : {};
        const song = getSong();
        if (!song) return { ok: false, reason: 'no-song' };
        const id = songIdOf(song);
        if (!state || state.songId !== id) { stop(); state = { songId: id, latest: null, timer: null, tries: 0 }; }
        state.latest = { key: d.key, confidence: d.confidence };
        const r = await submit(buildArgs(song, state.latest));
        if (state && state.songId === id) notifySent(r, buildArgs(song, state.latest));
        if (r && r.ok === false && RETRYABLE.has(r.reason)) schedule();
        else if (state && state.songId === id) stop();
        return r;
    }

    return { report, stop, _state: () => state };
}

module.exports = { createLiveSubmitRetrier, RETRYABLE, DEFAULT_RETRY_MS };

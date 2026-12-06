"use strict";

/**
 * CHORD-SHEET-KEY-01 — Key của bài YouTube lấy từ HỢP ÂM CHUẨN (hopamchuan.com), khớp theo ID video.
 *
 * Luồng: videoId + tên bài -> tìm trang hợp âm -> chỉ nhận trang CÓ CHỨA đúng videoId (link YouTube
 * của chính bài đó) -> đọc hợp âm + Capo -> tính Key thật (Key hợp âm + Capo) -> nhớ vào file cache.
 *
 * Nguyên tắc an toàn:
 *  - Không khớp được videoId / ít hợp âm / không rõ Key => trả null (KHÔNG đoán), app chạy như cũ.
 *  - Không bao giờ throw; lỗi mạng chỉ làm "chưa có Key hợp âm".
 *  - Không ghi gì lên Key Server.
 */

const fs = require("fs");

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const ROOT_IDX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SITE = "https://hopamchuan.com";
const MISS_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_CANDIDATES = 5;
const MIN_CHORDS = 8;
const MIN_MARGIN = 1.5;

// ---------- Hợp âm ----------
function parseChord(tok) {
    const m = /^([A-G])([#b]?)(.*)$/.exec(String(tok || "").trim());
    if (!m) return null;
    let root = ROOT_IDX[m[1]];
    if (m[2] === "#") root = (root + 1) % 12;
    if (m[2] === "b") root = (root + 11) % 12;
    const rest = m[3].split("/")[0]; // bỏ nốt bass (Am/C)
    const dim = /^(dim|o|°|m7b5|ø)/.test(rest);
    const minor = !dim && /^(m(?!aj)|min|-)/.test(rest);
    const dom7 = !minor && !dim && /^7(?!.*maj)/.test(rest);
    return { root, minor, dim, dom7 };
}

const MAJOR_DEG = [[0, "M"], [2, "m"], [4, "m"], [5, "M"], [7, "M"], [9, "m"], [11, "d"]];
const MINOR_DEG = [[0, "m"], [2, "d"], [3, "M"], [5, "m"], [7, "m"], [7, "M"], [8, "M"], [10, "M"]]; // v thường + V (hoà âm)

function chordQ(c) { return c.dim ? "d" : c.minor ? "m" : "M"; }

function scoreKey(chords, tonic, minorKey) {
    const degs = minorKey ? MINOR_DEG : MAJOR_DEG;
    let s = 0;
    for (const c of chords) {
        const rel = (c.root - tonic + 12) % 12, q = chordQ(c);
        const inKey = degs.some(([d, dq]) => d === rel && dq === q);
        s += inKey ? 1 : -0.5;
    }
    const first = chords[0], last = chords[chords.length - 1];
    const isTonic = (c) => c.root === tonic && (minorKey ? c.minor : (!c.minor && !c.dim));
    if (isTonic(last)) s += 3;
    if (isTonic(first)) s += 2;
    // át -> chủ (V/V7 rồi về I/i): dấu hiệu Key rất mạnh
    let resolves = 0;
    for (let i = 0; i + 1 < chords.length; i++) {
        if (chords[i].root === (tonic + 7) % 12 && !chords[i].minor && isTonic(chords[i + 1])) resolves++;
    }
    s += Math.min(resolves, 3) * 0.8;
    return s;
}

/** chords: mảng token ("Bm","F#7",...) ; capo: số ô. Trả { key:"D# Minor", margin, chords } hoặc null. */
function keyFromChords(tokens, capo) {
    const chords = (tokens || []).map(parseChord).filter(Boolean);
    if (chords.length < MIN_CHORDS) return null;
    const cands = [];
    for (let t = 0; t < 12; t++) for (const minorKey of [false, true]) cands.push({ t, minorKey, s: scoreKey(chords, t, minorKey) });
    cands.sort((a, b) => b.s - a.s);
    const best = cands[0];
    const relOf = (c) => ({ t: c.minorKey ? (c.t + 3) % 12 : (c.t + 9) % 12, minorKey: !c.minorKey });
    const rel = relOf(best);
    const other = cands.find((c) => !(c.t === best.t && c.minorKey === best.minorKey) && !(c.t === rel.t && c.minorKey === rel.minorKey));
    const margin = best.s - (other ? other.s : 0);
    if (margin < MIN_MARGIN) return null;
    const sounding = (best.t + ((Number(capo) || 0) % 12) + 12) % 12;
    return { key: NOTES[sounding] + (best.minorKey ? " Minor" : " Major"), margin, chordCount: chords.length };
}

/** "F# Major" / "D# Minor" -> cùng nhóm (cùng bộ nốt, đối nghịch Trưởng/Thứ tương ứng) ? */
function sameKeyGroup(a, b) {
    const pa = parseAppKey(a), pb = parseAppKey(b);
    if (!pa || !pb) return false;
    return majorRoot(pa) === majorRoot(pb);
}
function parseAppKey(k) {
    const m = /^([A-G]#?)\s+(Major|Minor)$/i.exec(String(k || "").trim());
    if (!m) return null;
    const i = NOTES.indexOf(m[1].toUpperCase());
    return i < 0 ? null : { i, minor: /^min/i.test(m[2]) };
}
function majorRoot(p) { return p.minor ? (p.i + 3) % 12 : p.i; }

// ---------- HTML trang hợp âm ----------
function decode(s) {
    return String(s).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
}

/** Trả { chords:[...], capo:number|null, capoAmbiguous:boolean } */
function parseSheetHtml(html) {
    let h = String(html || "");
    h = h.replace(/<head[\s\S]*?<\/head>/i, "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<select[\s\S]*?<\/select>/gi, " ");
    const text = decode(h.replace(/<[^>]+>/g, ""));
    const chords = [];
    const re = /\[([A-G][#b]?[^\]\s]{0,9})\]/g;
    let m;
    while ((m = re.exec(text))) chords.push(m[1]);
    const capos = new Set();
    const cre = /Capo\s*(?:fret\s*)?(\d{1,2})/gi;
    while ((m = cre.exec(text))) capos.add(Number(m[1]));
    return { chords, capo: capos.size === 1 ? [...capos][0] : (capos.size === 0 ? 0 : null), capoAmbiguous: capos.size > 1 };
}

function songLinks(html) {
    const out = [], seen = new Set();
    const re = /href=["'](?:https?:\/\/(?:www\.)?hopamchuan\.com)?(\/song\/(\d+)\/[a-z0-9-]+)\/?["']/gi;
    let m;
    while ((m = re.exec(String(html || "")))) {
        if (seen.has(m[2])) continue;
        seen.add(m[2]);
        out.push(SITE + m[1]);
    }
    return out;
}

// ---------- Lớp tra cứu có cache ----------
class ChordSheetKey {
    constructor(opts = {}) {
        this.fetchFn = opts.fetchFn || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
        this.cachePath = opts.cachePath || null;
        this.now = opts.now || Date.now;
        this.isEnabled = opts.isEnabled || (() => true);
        this.logger = opts.logger || console;
        this._mem = new Map();      // videoId -> { key, capo, url, at } | { miss:true, at }
        this._inflight = new Map(); // videoId -> Promise
        this._loaded = false;
    }

    _load() {
        if (this._loaded) return;
        this._loaded = true;
        try {
            if (this.cachePath && fs.existsSync(this.cachePath)) {
                const j = JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
                if (j && typeof j === "object") for (const [k, v] of Object.entries(j)) this._mem.set(k, v);
            }
        } catch (e) { /* cache hỏng -> bỏ, dò lại */ }
    }

    _save() {
        try {
            if (!this.cachePath) return;
            fs.writeFileSync(this.cachePath, JSON.stringify(Object.fromEntries(this._mem)), "utf8");
        } catch (e) { /* không ghi được cache: bỏ qua */ }
    }

    /** Đồng bộ, chỉ đọc cache: { key, ... } hoặc null. */
    peek(videoId) {
        if (!videoId) return null;
        this._load();
        const v = this._mem.get(videoId);
        return v && v.key ? v : null;
    }

    async _get(url) {
        if (!this.fetchFn) return null;
        const ctl = typeof AbortController === "function" ? new AbortController() : null;
        const timer = ctl ? setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS) : null;
        try {
            const res = await this.fetchFn(url, { signal: ctl ? ctl.signal : undefined, headers: { "User-Agent": "Mozilla/5.0 AutoMenuAI", "Accept-Language": "vi,en;q=0.8" } });
            if (!res || !res.ok) return null;
            return await res.text();
        } catch (e) { return null; } finally { if (timer) clearTimeout(timer); }
    }

    /** Thử đọc 1 trang bài: chỉ nhận nếu trang chứa đúng videoId. Trả { key, capo, url } | null */
    async _tryPage(url, videoId) {
        const html = await this._get(url);
        if (!html || html.indexOf(videoId) < 0) return null;
        const sheet = parseSheetHtml(html);
        if (sheet.capoAmbiguous) { this.logger.log("[ChordSheet] bỏ qua: trang có nhiều giá trị Capo, không chắc"); return null; }
        const r = keyFromChords(sheet.chords, sheet.capo);
        if (!r) return null;
        return { key: r.key, capo: sheet.capo, url, margin: r.margin, chordCount: r.chordCount };
    }

    async _search(queries) {
        for (const q of queries) {
            const enc = encodeURIComponent(q);
            for (const u of [`${SITE}/search?q=${enc}`, `${SITE}/search/${enc}`]) {
                const html = await this._get(u);
                const links = html ? songLinks(html) : [];
                if (links.length) return links;
            }
        }
        return [];
    }

    async _resolve(videoId, title, artist) {
        const t = String(title || "").replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, " ").replace(/\b(official|music video|mv|lyrics?|audio|karaoke|live)\b/gi, " ").replace(/\s+/g, " ").trim();
        const queries = [];
        const full = String(title || "").trim();
        if (artist) queries.push(`${title} ${artist}`.trim());
        if (full) queries.push(full);
        if (t && t !== full) queries.push(t);
        const links = (await this._search([...new Set(queries)])).slice(0, MAX_CANDIDATES);
        for (const url of links) {
            const r = await this._tryPage(url, videoId);
            if (r) return r;
        }
        return null;
    }

    /** Tra Key hợp âm cho 1 video. Luôn resolve (không throw): { key, ... } hoặc null. */
    lookup(videoId, title, artist) {
        if (!videoId || !this.isEnabled()) return Promise.resolve(null);
        this._load();
        const c = this._mem.get(videoId);
        if (c && c.key) return Promise.resolve(c);
        if (c && c.miss && this.now() - c.at < MISS_TTL_MS) return Promise.resolve(null);
        if (this._inflight.has(videoId)) return this._inflight.get(videoId);
        const p = (async () => {
            try {
                const r = await this._resolve(videoId, title, artist);
                if (r) {
                    this._mem.set(videoId, { key: r.key, capo: r.capo, url: r.url, at: this.now() });
                    this.logger.log(`[ChordSheet] ${videoId}: ${r.key} (Capo ${r.capo}, ${r.chordCount} hợp âm) <- ${r.url}`);
                } else {
                    this._mem.set(videoId, { miss: true, at: this.now() });
                }
                this._save();
                return r ? this._mem.get(videoId) : null;
            } catch (e) { return null; } finally { this._inflight.delete(videoId); }
        })();
        this._inflight.set(videoId, p);
        return p;
    }
}

module.exports = { ChordSheetKey, keyFromChords, parseChord, parseSheetHtml, songLinks, sameKeyGroup };

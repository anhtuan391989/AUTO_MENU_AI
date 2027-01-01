/* TONE-MEMORY-01 — nhớ tăng/giảm tone theo bài trên từng máy. Chạy đoạn code thật trong renderer.js với DOM giả. */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const src = fs.readFileSync(path.join(__dirname, "../../ui/js/renderer.js"), "utf8");
const block = src.slice(src.indexOf("// TONE-MEMORY-01 begin"), src.indexOf("// TONE-MEMORY-01 end"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };

function makeEl(id) {
    return { id, value: "0", textContent: "", style: {}, on: {}, checked: false,
        addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); },
        click() { (this.on.click || []).forEach((f) => f({})); },
        appendChild() {}, contains: () => false };
}
const settings = {};
const els = { modPowerBtn: makeEl("p"), applyToneBtn: makeEl("a"), toneSelector: makeEl("t"), modStatus: makeEl("s") };
let active = false, sets = [];
els.modPowerBtn.on.click = [() => { active = !active; els.toneSelector.value = "0"; }]; // giống handler gốc
els.applyToneBtn.on.click = [() => sets.push(els.toneSelector.value)];
const timers = [];
let cleared = [];
const ctx = {
    window: {}, manualToneSet: false,
    document: { getElementById: (i) => els[i] || null, createElement: () => makeEl(""), body: makeEl("b"), addEventListener() {} },
    getSetting: (k, d) => (k in settings ? settings[k] : d),
    setSetting: (k, v) => { settings[k] = JSON.parse(JSON.stringify(v)); },
    isManualOverrideActive: () => active,
    createPopupAutoHide: () => ({ arm() {}, disarm() {} }),
    modAutoOffTimer: "AUTO_OFF", __serverTimelinePlan: null, manualToneOffset: 0,
    keySource: { songDb: { active: true } },
    setTimeout: (f) => timers.push(f), clearTimeout: (t) => { if (t === "AUTO_OFF") cleared.push(t); else timers.length = 0; },
};
vm.createContext(ctx);
vm.runInContext(block, ctx);
const song = (t) => vm.runInContext(`__toneMemoryOnSong(${JSON.stringify(t ? { title: t, artist: "A" } : null)})`, ctx);
const flush = async () => { while (timers.length) await timers.shift()(); };
const reset = () => { active = false; els.toneSelector.value = "0"; els.modStatus.textContent = ""; sets = []; };

(async () => {
    song("Bai 1"); els.modPowerBtn.click(); els.toneSelector.value = "+2"; els.applyToneBtn.click();
    ok(settings.songToneMemory["bai 1|a"] === 2, "SET lưu tone theo bài");

    reset(); song("Bai 2"); await flush();
    ok(els.modStatus.textContent === "" && !sets.length, "bài chưa nhớ: không làm gì");

    reset(); settings.toneMemoryAuto = false; song("Bai 1 - YouTube"); await flush();
    ok(els.modStatus.textContent === "NHỚ +2" && !active && !sets.length, "bỏ tích: chỉ nhắc, không tự gửi");
    els.modPowerBtn.click();
    ok(els.toneSelector.value === "+2" && !sets.length, "bật MOD: chọn sẵn, chưa gửi");

    reset(); delete settings.toneMemoryAuto; cleared = []; song("Bai 1"); await flush();
    ok(active && sets.join() === "+2", "mặc định: tự bật MOD và SET +2");
    ok(cleared.length === 0, "không đụng hẹn giờ tự tắt 5 phút");
    reset(); ctx.__serverTimelinePlan = { changes: [1] }; song("Bai 1"); await flush();
    ok(!active && !sets.length && els.modStatus.textContent === "", "bài có đoạn đổi tone: không chen vào");
    ctx.__serverTimelinePlan = null;

    reset(); song("Bai 1"); song("Bai 2"); await flush();
    ok(!active && !sets.length, "đổi bài trước khi áp: huỷ");

    song("Bai 1"); await flush(); els.toneSelector.value = "0"; els.applyToneBtn.click();
    ok(!("bai 1|a" in settings.songToneMemory), "SET về 0 = quên");

    reset(); song(null); els.modPowerBtn.click(); els.toneSelector.value = "-1"; els.applyToneBtn.click();
    ok(Object.keys(settings.songToneMemory).length === 0, "không có tên bài: không lưu");

    // Bài chưa có trên Server đang +1: Menu vẫn nhận và gửi Key GỐC, ô Key hiện Key sau khi đổi tone
    ok(!src.includes("__toneShifted"), "không chặn việc gửi Key lên Server khi đang đổi tone");
    const cut = (from, to) => { const x = src.indexOf(from); return src.slice(x, src.indexOf(to, x)); };
    const c3 = { keyEverDetected: true, manualToneSet: true, manualToneOffset: 1, isManualOverrideActive: () => true };
    vm.createContext(c3);
    vm.runInContext(cut("const notes = [", "// === Control Source") + cut("function transposeKey(", "// Chuẩn hoá tên Key") + cut("function displayKeyText(", "// Vẽ lại 3 ô MOD"), c3);
    ok(vm.runInContext('displayKeyText("D Minor", "ai")', c3) === "D# Minor", "Dm +1 -> ô Key hiện D#m (= Ebm)");

    // Đổi bài: tone AI tự dịch cũng về gốc
    const a = src.indexOf("function __releaseManualKeyForNewSong()");
    const fn = src.slice(a, src.indexOf("function triggerAiKeyDetect()", a));
    const sent0 = [];
    const c2 = { aiSemitoneOffset: 2, keySource: { manual: {} }, keySelector: null, sendToneTarget: (v) => sent0.push(v), isManualOverrideActive: () => false };
    vm.createContext(c2); vm.runInContext(fn + "__releaseManualKeyForNewSong();", c2);
    ok(c2.aiSemitoneOffset === 0 && sent0.join() === "0", "đổi bài: về tone gốc");

    console.log(`ToneMemory01: ${pass} pass, ${fail} fail`);
    process.exit(fail ? 1 : 0);
})();

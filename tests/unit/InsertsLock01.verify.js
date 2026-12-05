// INSERTS-LOCK-01 — chạy micMode.js với DOM giả: khoá/mở 6 nút theo INSERTS của mic.
const fs = require("fs"), path = require("path"), vm = require("vm");
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK   " : "  FAIL ") + m); };

function run(useMic2) {
    const mk = (id) => {
        const set = new Set(["active"]);
        const el = { id, set, textContent: "", classList: { add: (c) => set.add(c), contains: (c) => set.has(c), toggle: (c, v) => (v ? set.add(c) : set.delete(c)) },
            setAttribute() {}, closest: () => el };
        return el;
    };
    const presets = ["NORM", "RAP", "REMIX", "LOFI", "TUNE", "BE"].map((n) => mk(n));
    const ids = { harmonyBtn: presets[5], mic1InsertsBtn: mk("i1"), mic2InsertsBtn: mk("i2") };
    presets[5].parentElement = { querySelectorAll: () => presets };
    const listeners = {};
    const sandbox = {
        window: { addEventListener: (n, f) => { listeners[n] = f; } },
        document: { readyState: "complete", getElementById: (id) => ids[id] || null, querySelectorAll: () => [], body: mk("body"),
            head: { appendChild() {} }, createElement: () => ({}) },
        MutationObserver: class { constructor(f) { this.f = f; } observe() { sandbox.observers.push(this.f); } },
        observers: [], getSetting: (k, d) => (k === "useMic2" ? useMic2 : d),
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../ui/js/micMode.js"), "utf8"), sandbox);
    return (i1, i2) => {
        ids.mic1InsertsBtn.classList.toggle("active", i1);
        ids.mic2InsertsBtn.classList.toggle("active", i2);
        sandbox.observers.forEach((f) => f());
        return presets.map((p) => {
            let stopped = false;
            listeners.click({ target: p, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
            return stopped;
        });
    };
}
const all = (a, v) => a.length === 6 && a.every((x) => x === v);
const two = run(true), one = run(false);
ok(all(two(true, true), false), "2 mic đều bật: dùng bình thường");
ok(all(two(true, false), false) && all(two(false, true), false), "2 mic: còn 1 mic bật vẫn dùng được");
ok(all(two(false, false), true), "2 mic đều tắt: khoá cả 6 nút");
ok(all(two(true, false), false), "bật lại thì mở khoá");
ok(all(one(false, true), true), "1 mic: tắt INSERTS MIC 1 là khoá (không tính mic 2 đang ẩn)");
ok(all(one(true, false), false), "1 mic: MIC 1 bật thì dùng được");
console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);

// CUSTOM-BUTTONS-01 — logic thuần của khu nút tự thêm + việc nối vào index.html
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "../..");
const C = require(path.join(ROOT, "ui/js/customButtons.js"));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK   " : "  FAIL ") + m); };
const mk = (slot, extra) => Object.assign({ slot, name: "N" + slot }, extra);

ok(C.MAX === 5 && C.normalize([0, 1, 2, 3, 4, 5, 6].map((s) => mk(s))).length === 5, "tối đa 5 nút");
ok(C.normalize(null).length === 0 && C.normalize([null, 3, mk(0, { name: "  " }), mk(9)]).length === 0, "dữ liệu hỏng bị bỏ qua");
ok(C.normalize([mk(1), mk(1)]).length === 1, "không trùng vị trí");
const d = C.normalize([mk(2)])[0];
ok(d.channel === 14 && d.cc === 22 && d.type === "toggle" && d.on === false, "mặc định kênh 14, CC theo vị trí");
const bad = C.normalize([mk(0, { channel: 99, cc: -1 })])[0];
ok(bad.channel === 14 && bad.cc === 20, "số MIDI sai quay về mặc định");
ok(C.freeSlot([mk(0), mk(2)]) === 1 && C.freeSlot([0, 1, 2, 3, 4].map((s) => mk(s))) === -1, "tìm vị trí trống");
ok(C.ccValue({ type: "toggle" }, true) === 127 && C.ccValue({ type: "toggle" }, false) === 0, "bật = 127, tắt = 0");
ok(C.ccValue({ type: "toggle", invert: true }, true) === 0 && C.ccValue({ type: "toggle", invert: true }, false) === 127, "đảo giá trị");
ok(C.ccValue({ type: "trigger", invert: true }, false) === 127, "bấm 1 phát luôn 127");
const html = fs.readFileSync(path.join(ROOT, "ui/index.html"), "utf8");
ok(html.indexOf("js/customButtons.js") > html.indexOf("js/renderer.js"), "nạp sau renderer.js");
const K = C.normalizeKnobs;
ok(K([0, 1, 2, 3, 4, 5].map((s) => mk(s))).length === 5 && K(null).length === 0, "tối đa 5 knob, dữ liệu hỏng bỏ qua");
const k = K([mk(3)])[0];
ok(k.channel === 14 && k.cc === 33 && k.def === 50 && k.value === 50, "knob mặc định kênh 14, CC 30-34, giá trị 50");
ok(K([mk(0, { def: 70, value: 999 })])[0].value === 70, "giá trị knob sai quay về mặc định");
ok(C.knobCc(0) === 0 && C.knobCc(100) === 127 && C.knobCc(50) === 64 && C.knobCc(500) === 127, "0-100 đổi sang CC 0-127");
console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);

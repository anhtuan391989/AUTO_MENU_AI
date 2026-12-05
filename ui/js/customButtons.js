/* ============================================================================
   CUSTOM-BUTTONS-01 + CUSTOM-KNOBS-01 — người dùng tự thêm TỐI ĐA 5 nút và 5 knob gửi MIDI
   (nút: bật/tắt plugin hoặc bấm 1 phát; knob: chỉnh mức 0–100).

   - Nằm dưới 6 núm, chỉ hiện khi bấm EXPAND. Chuột phải để thêm / sửa / xoá.
   - Mỗi nút gửi CC qua đúng đường MIDI sẵn có (sendMidiCC trong appSettings.js).
   - Knob nằm chung lưới với knob có sẵn; mặc định kênh 14, CC 30–34; lưu ở appSettings.customKnobs.
   - Nút mặc định: kênh 14, CC 20–24 (kênh này Menu chưa dùng cho việc gì khác).
   - Lưu vào appSettings.customButtons. KHÔNG tự gửi MIDI khi mở Menu.
   - Không dùng class .preset-btn / .control-btn để renderer.js không nhận nhầm.
   ========================================================================== */
(function () {
    "use strict";

    var MAX = 5;
    var DEFAULT_CHANNEL = 14;
    var DEFAULT_CC = 20; // vị trí 0..4 -> CC 20..24
    var KEY = "customButtons";

    function intIn(v, min, max, fallback) {
        var n = Number(v);
        return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
    }

    // Làm sạch dữ liệu đọc từ file cài đặt (hỏng/thiếu thì bỏ qua, không làm vỡ Menu).
    function normalize(list) {
        if (!Array.isArray(list)) return [];
        var used = {}, out = [];
        list.forEach(function (it) {
            if (!it || typeof it !== "object" || out.length >= MAX) return;
            var slot = intIn(it.slot, 0, MAX - 1, -1);
            var name = String(it.name == null ? "" : it.name).trim().slice(0, 18);
            if (slot < 0 || used[slot] || !name) return;
            used[slot] = true;
            var type = it.type === "trigger" ? "trigger" : "toggle";
            out.push({
                slot: slot, name: name, type: type,
                channel: intIn(it.channel, 1, 16, DEFAULT_CHANNEL),
                cc: intIn(it.cc, 0, 127, DEFAULT_CC + slot),
                invert: !!it.invert,
                on: type === "toggle" && !!it.on
            });
        });
        return out.sort(function (a, b) { return a.slot - b.slot; });
    }

    var DEFAULT_KNOB_CC = 30; // vị trí 0..4 -> CC 30..34
    var KNOB_KEY = "customKnobs";

    function normalizeKnobs(list) {
        if (!Array.isArray(list)) return [];
        var used = {}, out = [];
        list.forEach(function (it) {
            if (!it || typeof it !== "object" || out.length >= MAX) return;
            var slot = intIn(it.slot, 0, MAX - 1, -1);
            var name = String(it.name == null ? "" : it.name).trim().slice(0, 12);
            if (slot < 0 || used[slot] || !name) return;
            used[slot] = true;
            var def = intIn(it.def, 0, 100, 50);
            out.push({
                slot: slot, name: name,
                channel: intIn(it.channel, 1, 16, DEFAULT_CHANNEL),
                cc: intIn(it.cc, 0, 127, DEFAULT_KNOB_CC + slot),
                def: def,
                value: intIn(it.value, 0, 100, def)
            });
        });
        return out.sort(function (a, b) { return a.slot - b.slot; });
    }

    // Knob hiển thị 0–100, MIDI gửi 0–127.
    function knobCc(value) { return Math.round(Math.max(0, Math.min(100, value)) * 127 / 100); }

    function freeSlot(list) {
        for (var s = 0; s < MAX; s++) if (!list.some(function (b) { return b.slot === s; })) return s;
        return -1;
    }

    // Giá trị CC sẽ gửi. Bật/tắt: bật = 127, tắt = 0 (đảo lại nếu invert). Bấm 1 phát: luôn 127.
    function ccValue(btn, on) {
        if (btn.type === "trigger") return 127;
        return (on !== !!btn.invert) ? 127 : 0;
    }

    if (typeof module !== "undefined" && module.exports) {
        module.exports = { normalizeKnobs: normalizeKnobs, knobCc: knobCc, normalize: normalize, freeSlot: freeSlot, ccValue: ccValue, MAX: MAX };
    }
    if (typeof document === "undefined") return;

    var panel = document.getElementById("controlPanel");
    if (!panel) return;

    var TEXT = {
        vi: { add: "＋ Thêm", btnWord: "nút", knobWord: "knob", knob: "Knob (0–100)", knobTitle: "Knob của tôi", def: "Mặc định (nhấp đúp)", delKnob: "Xoá knob", hint: "Chuột phải để sửa / xoá", title: "Nút của tôi", name: "Tên nút", type: "Kiểu",
              toggle: "Bật / Tắt (plugin)", trigger: "Bấm 1 phát (preset)", channel: "Kênh MIDI", invert: "Đảo giá trị (dùng khi gán vào Bypass)",
              save: "Lưu", del: "Xoá nút", cancel: "Đóng", test: "Gửi thử (MIDI Learn)", needName: "Hãy nhập tên nút.",
              badNum: "Kênh phải từ 1–16, CC phải từ 0–127.", sent: "Đã gửi.", fail: "Chưa gửi được MIDI. Kiểm tra cổng MIDI trong Cài đặt.",
              saveFail: "Không lưu được cài đặt.", confirm: "Bấm lần nữa để xoá" },
        en: { add: "＋ Add", btnWord: "buttons", knobWord: "knobs", knob: "Knob (0–100)", knobTitle: "My knob", def: "Default (double-click)", delKnob: "Delete knob", hint: "Right-click to edit / delete", title: "My button", name: "Button name", type: "Type",
              toggle: "On / Off (plugin)", trigger: "One shot (preset)", channel: "MIDI channel", invert: "Invert value (when mapped to Bypass)",
              save: "Save", del: "Delete", cancel: "Close", test: "Send test (MIDI Learn)", needName: "Please enter a name.",
              badNum: "Channel must be 1–16, CC must be 0–127.", sent: "Sent.", fail: "MIDI not sent. Check the MIDI port in Setup.",
              saveFail: "Could not save settings.", confirm: "Click again to delete" }
    };
    function t(k) {
        var lang = typeof getSetting === "function" ? getSetting("language", "vi") : "vi";
        return (TEXT[lang] || TEXT.vi)[k];
    }
    function load() { return normalize(typeof getSetting === "function" ? getSetting(KEY, []) : []); }
    function save(list) { return typeof setSetting === "function" ? setSetting(KEY, normalize(list)) !== false : false; }

    async function send(btn, value) {
        try {
            return typeof sendMidiCC === "function" ? !!(await sendMidiCC(btn.cc, value, btn.channel - 1)) : false;
        } catch (e) { console.error("CUSTOM-BUTTONS-01 gửi MIDI lỗi:", e); return false; }
    }

    var style = document.createElement("style");
    style.textContent =
        "#customButtons{display:none;grid-template-columns:repeat(5,1fr);gap:6px;flex-shrink:0;}" +
        "#controlPanel.expanded + #customButtons{display:grid;}" +
        "body.vertical-mode #customButtons{grid-template-columns:repeat(2,1fr);}" +
        ".cb-btn{height:34px;border-radius:8px;border:1px solid rgba(0,180,255,.3);background:linear-gradient(180deg,#0a1826,#07111c);color:#fff;font-weight:800;font-size:12px;cursor:pointer;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:0 6px;}" +
        ".cb-btn:hover{border-color:#13dfff;}" +
        ".cb-btn.cb-on{background:linear-gradient(90deg,#00bfff,#39e3ff);color:#00131c;}" +
        ".cb-btn.cb-add{border-style:dashed;color:#13dfff;}" +
        ".cb-btn.cb-fail{border-color:#ff4d4f;box-shadow:0 0 10px #ff4d4f;}" +
        "#cbDialog{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:10000;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:8px;}" +
        "#cbDialog form{background:#111827;border:1px solid #0ea5ff;border-radius:10px;padding:10px 12px;width:340px;max-width:100%;color:#fff;font-size:12px;display:grid;grid-template-columns:1fr 1fr;gap:6px;}" +
        "#cbDialog label{display:flex;flex-direction:column;gap:2px;}" +
        "#cbDialog .cb-wide{grid-column:1 / -1;}" +
        "#cbDialog label.cb-check{flex-direction:row;align-items:center;gap:6px;}" +
        "#cbDialog input[type=text],#cbDialog input[type=number],#cbDialog select{background:#0b1b2c;color:#fff;border:1px solid #24486b;border-radius:5px;padding:3px 6px;min-width:0;}" +
        "#cbDialog button{background:#0b1b2c;color:#fff;border:1px solid #0ea5ff;border-radius:6px;padding:4px 6px;cursor:pointer;}" +
        "#cbMsg{min-height:14px;color:#13dfff;}" +
        "#controlPanel{grid-auto-rows:122px;}" +
        ".cb-knob-card{cursor:default;}" +
        ".cb-knob-card .knob-label{max-width:calc(100% - 110px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}" +
        ".cb-knob-card .knob{cursor:ns-resize;}" +
        ".cb-knob-card.cb-fail{border-color:#ff4d4f;box-shadow:inset 0 0 16px #ff4d4f;}" +
        "body.cb-scroll{overflow-y:auto;}" +
        "body.cb-scroll::-webkit-scrollbar{width:6px;}body.cb-scroll::-webkit-scrollbar-thumb{background:#24486b;border-radius:3px;}";
    document.head.appendChild(style);

    var box = document.createElement("section");
    box.id = "customButtons";
    box.setAttribute("data-i18n-skip", "");
    panel.insertAdjacentElement("afterend", box);

    // Thao tác trong khu này cũng tính là đang dùng bảng mở rộng => đặt lại giờ tự thu gọn.
    function keepOpen() { panel.dispatchEvent(new Event("mousedown")); }
    box.addEventListener("mousedown", keepOpen);

    // Thêm/xoá nút làm đổi chiều cao => co giãn lại cửa sổ (cùng cách đo với renderer.js).
    function resizeWindow() {
        var app = document.querySelector(".app");
        if (!app || !panel.classList.contains("expanded") || !window.electronAPI || !window.electronAPI.resizeWindow) return;
        var vertical = document.body.classList.contains("vertical-mode");
        window.electronAPI.resizeWindow(Math.ceil(vertical ? app.scrollHeight : app.getBoundingClientRect().height));
    }

    function makeButton(label, extra) {
        var el = document.createElement("button");
        el.type = "button";
        el.className = "cb-btn" + (extra ? " " + extra : "");
        el.textContent = label;
        return el;
    }

    function flashFail(el) {
        el.classList.add("cb-fail");
        el.title = t("fail");
        setTimeout(function () { el.classList.remove("cb-fail"); }, 1500);
    }

    var busy = {};
    async function press(slot, el) {
        var btn = load().find(function (b) { return b.slot === slot; });
        if (!btn || busy[slot]) return;
        busy[slot] = true;
        try {
            var next = btn.type === "toggle" ? !btn.on : false;
            if (!(await send(btn, ccValue(btn, next)))) { flashFail(el); return; } // gửi lỗi thì KHÔNG đổi trạng thái
            if (btn.type === "toggle") {
                var list = load();
                list.forEach(function (b) { if (b.slot === slot) b.on = next; });
                save(list);
                el.classList.toggle("cb-on", next);
            } else {
                el.classList.add("cb-on");
                setTimeout(function () { el.classList.remove("cb-on"); }, 200);
            }
        } finally { busy[slot] = false; }
    }

    function render() {
        var list = load();
        box.textContent = "";
        list.forEach(function (btn) {
            var el = makeButton(btn.name, btn.on ? "cb-on" : "");
            el.dataset.slot = String(btn.slot);
            el.title = "CH " + btn.channel + " · CC " + btn.cc + " — " + t("hint");
            el.addEventListener("click", function () { press(btn.slot, el); });
            el.addEventListener("contextmenu", function (e) { e.preventDefault(); openDialog("button", btn.slot); });
            box.appendChild(el);
        });
        var knobCount = loadKnobs().length;
        if (list.length < MAX || knobCount < MAX) {
            var add = makeButton(t("add") + " (" + t("btnWord") + " " + list.length + "/" + MAX + " · " + t("knobWord") + " " + knobCount + "/" + MAX + ")", "cb-add");
            add.style.gridColumn = list.length < 4 ? "span " + Math.min(2, 5 - list.length) : "";
            add.addEventListener("click", function () { openDialog("new", -1); });
            add.addEventListener("contextmenu", function (e) { e.preventDefault(); openDialog("new", -1); });
            box.appendChild(add);
        }
    }

    var holdTimer = null; // giữ bảng mở rộng không tự thu gọn khi hộp sửa đang mở (vd đang MIDI Learn trong DAW)

    /* ---------- Knob tự thêm ---------- */
    function loadKnobs() { return normalizeKnobs(typeof getSetting === "function" ? getSetting(KNOB_KEY, []) : []); }
    function saveKnobs(list) { return typeof setSetting === "function" ? setSetting(KNOB_KEY, normalizeKnobs(list)) !== false : false; }

    var knobs = []; // trạng thái đang hiển thị
    var cards = {}, wanted = {}, sending = {}, saveTimer = null, drag = null;

    function flushKnobs() {
        if (!saveTimer) return;
        clearTimeout(saveTimer);
        saveTimer = null;
        saveKnobs(knobs);
    }

    function drawKnob(k) {
        var card = cards[k.slot];
        if (!card) return;
        card.querySelector(".knob-number").textContent = k.value;
        card.querySelector(".pointer").style.transform = "translateX(-50%) rotate(" + (-135 + k.value * 2.7) + "deg)";
        card.querySelector(".led-active").style.background = "conic-gradient(#13dfff 0deg, #13dfff " + (k.value * 2.7) + "deg, transparent 0deg)";
    }

    // Xoay nhanh thì chỉ gửi giá trị MỚI NHẤT, không dồn hàng trăm lệnh.
    async function pushKnob(k) {
        wanted[k.slot] = { cc: k.cc, channel: k.channel, value: knobCc(k.value) };
        if (sending[k.slot]) return;
        sending[k.slot] = true;
        try {
            while (wanted[k.slot]) {
                var m = wanted[k.slot];
                wanted[k.slot] = null;
                var ok = await send(m, m.value);
                if (!ok && cards[k.slot]) flashFail(cards[k.slot]);
            }
        } finally { sending[k.slot] = false; }
    }

    function setKnob(k, value) {
        var v = Math.max(0, Math.min(100, Math.round(value)));
        keepOpen();
        if (v === k.value) return;
        k.value = v;
        drawKnob(k);
        pushKnob(k);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(function () { saveTimer = null; saveKnobs(knobs); }, 300);
    }

    document.addEventListener("mousemove", function (e) {
        if (drag) setKnob(drag.k, drag.value + (drag.y - e.clientY));
    });
    document.addEventListener("mouseup", function () { if (drag) { drag = null; flushKnobs(); } });
    window.addEventListener("beforeunload", flushKnobs);

    function renderKnobs() {
        flushKnobs();
        panel.querySelectorAll(".cb-knob-card").forEach(function (el) { el.remove(); });
        cards = {};
        drag = null;
        knobs = loadKnobs();
        knobs.forEach(function (k) {
            var card = document.createElement("div");
            card.className = "knob-card cb-knob-card";
            card.setAttribute("data-i18n-skip", "");
            card.title = "CH " + k.channel + " · CC " + k.cc + " — " + t("hint");
            card.innerHTML = '<div class="knob-label"></div><div class="knob-number"></div>' +
                '<div class="knob"><div class="led-ring"></div><div class="led-active"></div><div class="cap"></div><div class="pointer"></div></div>';
            card.querySelector(".knob-label").textContent = k.name;
            var dial = card.querySelector(".knob");
            dial.addEventListener("mousedown", function (e) {
                if (e.button !== 0) return;
                e.preventDefault();
                drag = { k: k, y: e.clientY, value: k.value };
            });
            dial.addEventListener("wheel", function (e) { e.preventDefault(); setKnob(k, k.value + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
            dial.addEventListener("dblclick", function () { setKnob(k, k.def); });
            card.addEventListener("contextmenu", function (e) { e.preventDefault(); openDialog("knob", k.slot); });
            panel.appendChild(card);
            cards[k.slot] = card;
            drawKnob(k);
        });
        // Nhiều knob có thể cao hơn màn hình => cho cuộn để không bị cắt mất.
        document.body.classList.toggle("cb-scroll", knobs.length > 0);
    }

    function closeDialog() {
        clearInterval(holdTimer);
        var d = document.getElementById("cbDialog");
        if (d) d.remove();
    }

    // kind: "button" (sửa nút) | "knob" (sửa knob) | "new" (thêm mới, chọn kiểu trong hộp)
    function openDialog(kind, slot) {
        closeDialog();
        keepOpen();
        flushKnobs();
        var list = load(), knobList = loadKnobs();
        var existing = kind === "button" ? list.find(function (b) { return b.slot === slot; })
            : kind === "knob" ? knobList.find(function (k) { return k.slot === slot; }) : null;
        if (kind !== "new" && !existing) return;
        var btnSlot = kind === "button" ? slot : freeSlot(list);
        var knobSlot = kind === "knob" ? slot : freeSlot(knobList);
        var allowButton = kind !== "knob" && btnSlot >= 0;
        var allowKnob = kind !== "button" && knobSlot >= 0;
        if (!allowButton && !allowKnob) return;
        var cur = existing || { name: "", type: allowButton ? "toggle" : "knob", channel: DEFAULT_CHANNEL,
            cc: allowButton ? DEFAULT_CC + btnSlot : DEFAULT_KNOB_CC + knobSlot, invert: false, on: false };
        var curType = kind === "knob" ? "knob" : cur.type;

        var wrap = document.createElement("div");
        wrap.id = "cbDialog";
        wrap.setAttribute("data-i18n-skip", "");
        // Nội dung cố định; dữ liệu người dùng được gán qua .value / .textContent bên dưới.
        wrap.innerHTML =
            '<form novalidate><strong class="cb-wide" data-k="title"></strong>' +
            '<label class="cb-wide"><span data-k="name"></span><input type="text" name="n"></label>' +
            '<label class="cb-wide"><span data-k="type"></span><select name="y">' + (allowButton ? '<option value="toggle" data-k="toggle"></option><option value="trigger" data-k="trigger"></option>' : "") +
            (allowKnob ? '<option value="knob" data-k="knob"></option>' : "") + "</select></label>" +
            '<label><span data-k="channel"></span><input type="number" name="h" min="1" max="16"></label>' +
            '<label><span>CC</span><input type="number" name="c" min="0" max="127"></label>' +
            '<label class="cb-wide cb-check" data-for="button"><input type="checkbox" name="i"><span data-k="invert"></span></label>' +
            '<label class="cb-wide" data-for="knob"><span data-k="def"></span><input type="number" name="d" min="0" max="100"></label>' +
            '<div id="cbMsg" class="cb-wide"></div>' +
            '<button type="button" name="test" class="cb-wide" data-k="test"></button>' +
            '<button type="submit" data-k="save"></button>' +
            '<button type="button" name="close" data-k="cancel"></button>' +
            (existing ? '<button type="button" name="del" class="cb-wide" data-k="del"></button>' : "") +
            "</form>";
        wrap.querySelectorAll("[data-k]").forEach(function (el) { el.textContent = t(el.getAttribute("data-k")); });
        document.body.appendChild(wrap);
        holdTimer = setInterval(keepOpen, 5000);

        var f = wrap.querySelector("form"), msg = wrap.querySelector("#cbMsg"), el = f.elements;
        el.n.value = cur.name; el.y.value = curType; el.h.value = cur.channel; el.c.value = cur.cc;
        el.i.checked = !!cur.invert; el.d.value = kind === "knob" ? cur.def : 50;
        var title = wrap.querySelector("strong");
        if (kind === "knob") { title.textContent = t("knobTitle"); if (el.del) el.del.textContent = t("delKnob"); }

        function isKnob() { return el.y.value === "knob"; }
        function showFields() {
            var knob = isKnob();
            // label có style flex trong CSS nên ẩn bằng style.display (thuộc tính hidden không đủ).
            wrap.querySelector('[data-for="button"]').style.display = knob ? "none" : "";
            wrap.querySelector('[data-for="knob"]').style.display = knob ? "" : "none";
            el.n.maxLength = knob ? 12 : 18;
        }
        el.y.addEventListener("change", function () {
            showFields();
            if (!existing) el.c.value = isKnob() ? DEFAULT_KNOB_CC + knobSlot : DEFAULT_CC + btnSlot;
        });
        showFields();

        function read(requireName) {
            var name = el.n.value.trim(), ch = Number(el.h.value), cc = Number(el.c.value);
            if (requireName && !name) { msg.textContent = t("needName"); return null; }
            if (el.h.value === "" || el.c.value === "" || intIn(ch, 1, 16, null) === null || intIn(cc, 0, 127, null) === null) { msg.textContent = t("badNum"); return null; }
            if (isKnob()) {
                var def = intIn(Number(el.d.value), 0, 100, 50);
                return { slot: knobSlot, name: name.slice(0, 12), channel: ch, cc: cc, def: def, value: existing ? cur.value : def };
            }
            return { slot: btnSlot, name: name, type: el.y.value, channel: ch, cc: cc, invert: el.i.checked,
                     on: !!(existing && el.y.value === "toggle" && cur.on) };
        }

        // Ghi danh sách mới (nút hoặc knob) rồi vẽ lại. item = null nghĩa là xoá.
        function commit(item) {
            var knob = isKnob(), useSlot = knob ? knobSlot : btnSlot;
            var next = (knob ? loadKnobs() : load()).filter(function (x) { return x.slot !== useSlot; });
            if (item) next.push(item);
            if (!(knob ? saveKnobs(next) : save(next))) { msg.textContent = t("saveFail"); return; }
            closeDialog(); if (knob) renderKnobs(); render(); resizeWindow(); keepOpen();
        }

        var testOn = false;
        el.test.addEventListener("click", async function () {
            var b = read(false);
            if (!b) return;
            testOn = !testOn; // đổi qua lại 127/0 để DAW chắc chắn nhận thấy thay đổi
            var ok = await send(b, !isKnob() && b.type === "trigger" ? 127 : (testOn ? 127 : 0));
            msg.textContent = ok ? t("sent") : t("fail");
        });
        f.addEventListener("submit", function (e) {
            e.preventDefault();
            var b = read(true);
            if (b) commit(b);
        });
        el.close.addEventListener("click", closeDialog);
        if (el.del) {
            var armed = false;
            el.del.addEventListener("click", function () {
                if (!armed) { armed = true; el.del.textContent = t("confirm"); return; }
                commit(null);
            });
        }
        el.n.focus();
    }

    box.addEventListener("contextmenu", function (e) {
        if (e.target === box) { e.preventDefault(); openDialog("new", -1); }
    });

    window.electronAPI?.onSetupChanged?.(function () { renderKnobs(); render(); });
    renderKnobs();
    render();
})();

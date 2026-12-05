/* ============================================================================
   CUSTOM-BUTTONS-01 — Khu "Của tôi": người dùng tự thêm TỐI ĐA 5 nút gửi MIDI
   (bật/tắt plugin, hoặc bấm 1 phát để đổi preset).

   - Nằm dưới 6 núm, chỉ hiện khi bấm EXPAND. Chuột phải để thêm / sửa / xoá.
   - Mỗi nút gửi CC qua đúng đường MIDI sẵn có (sendMidiCC trong appSettings.js).
   - Mặc định: kênh 14, CC 20–24 (kênh này Menu chưa dùng cho việc gì khác).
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
        module.exports = { normalize: normalize, freeSlot: freeSlot, ccValue: ccValue, MAX: MAX };
    }
    if (typeof document === "undefined") return;

    var panel = document.getElementById("controlPanel");
    if (!panel) return;

    var TEXT = {
        vi: { add: "＋ Thêm nút", hint: "Chuột phải để sửa / xoá", title: "Nút của tôi", name: "Tên nút", type: "Kiểu",
              toggle: "Bật / Tắt (plugin)", trigger: "Bấm 1 phát (preset)", channel: "Kênh MIDI", invert: "Đảo giá trị (dùng khi gán vào Bypass)",
              save: "Lưu", del: "Xoá nút", cancel: "Đóng", test: "Gửi thử (MIDI Learn)", needName: "Hãy nhập tên nút.",
              badNum: "Kênh phải từ 1–16, CC phải từ 0–127.", sent: "Đã gửi.", fail: "Chưa gửi được MIDI. Kiểm tra cổng MIDI trong Cài đặt.",
              saveFail: "Không lưu được cài đặt.", confirm: "Bấm lần nữa để xoá" },
        en: { add: "＋ Add button", hint: "Right-click to edit / delete", title: "My button", name: "Button name", type: "Type",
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
        "#cbMsg{min-height:14px;color:#13dfff;}";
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
            el.addEventListener("contextmenu", function (e) { e.preventDefault(); openDialog(btn.slot); });
            box.appendChild(el);
        });
        if (list.length < MAX) {
            var add = makeButton(t("add") + " (" + list.length + "/" + MAX + ")", "cb-add");
            add.addEventListener("click", function () { openDialog(-1); });
            add.addEventListener("contextmenu", function (e) { e.preventDefault(); openDialog(-1); });
            box.appendChild(add);
        }
    }

    var holdTimer = null; // giữ bảng mở rộng không tự thu gọn khi hộp sửa nút đang mở (vd đang MIDI Learn trong DAW)
    function closeDialog() {
        clearInterval(holdTimer);
        var d = document.getElementById("cbDialog");
        if (d) d.remove();
    }

    function openDialog(slot) {
        closeDialog();
        keepOpen();
        var list = load();
        var existing = list.find(function (b) { return b.slot === slot; });
        var useSlot = existing ? slot : freeSlot(list);
        if (useSlot < 0) return;
        var cur = existing || { slot: useSlot, name: "", type: "toggle", channel: DEFAULT_CHANNEL, cc: DEFAULT_CC + useSlot, invert: false, on: false };

        var wrap = document.createElement("div");
        wrap.id = "cbDialog";
        wrap.setAttribute("data-i18n-skip", "");
        // Nội dung cố định; dữ liệu người dùng được gán qua .value / .textContent bên dưới.
        wrap.innerHTML =
            '<form novalidate><strong class="cb-wide" data-k="title"></strong>' +
            '<label class="cb-wide"><span data-k="name"></span><input type="text" name="n" maxlength="18"></label>' +
            '<label class="cb-wide"><span data-k="type"></span><select name="y"><option value="toggle" data-k="toggle"></option><option value="trigger" data-k="trigger"></option></select></label>' +
            '<label><span data-k="channel"></span><input type="number" name="h" min="1" max="16"></label>' +
            '<label><span>CC</span><input type="number" name="c" min="0" max="127"></label>' +
            '<label class="cb-wide cb-check"><input type="checkbox" name="i"><span data-k="invert"></span></label>' +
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
        el.n.value = cur.name; el.y.value = cur.type; el.h.value = cur.channel; el.c.value = cur.cc; el.i.checked = cur.invert;

        function read(requireName) {
            var name = el.n.value.trim(), ch = Number(el.h.value), cc = Number(el.c.value);
            if (requireName && !name) { msg.textContent = t("needName"); return null; }
            if (el.h.value === "" || el.c.value === "" || intIn(ch, 1, 16, null) === null || intIn(cc, 0, 127, null) === null) { msg.textContent = t("badNum"); return null; }
            return { slot: useSlot, name: name, type: el.y.value, channel: ch, cc: cc, invert: el.i.checked,
                     on: !!(existing && el.y.value === "toggle" && cur.on) };
        }

        var testOn = false;
        el.test.addEventListener("click", async function () {
            var b = read(false);
            if (!b) return;
            testOn = !testOn; // đổi qua lại 127/0 để DAW chắc chắn nhận thấy thay đổi
            var ok = await send(b, b.type === "trigger" ? 127 : (testOn ? 127 : 0));
            msg.textContent = ok ? t("sent") : t("fail");
        });
        f.addEventListener("submit", function (e) {
            e.preventDefault();
            var b = read(true);
            if (!b) return;
            var next = load().filter(function (x) { return x.slot !== useSlot; });
            next.push(b);
            if (!save(next)) { msg.textContent = t("saveFail"); return; }
            closeDialog(); render(); resizeWindow(); keepOpen();
        });
        el.close.addEventListener("click", closeDialog);
        if (el.del) {
            var armed = false;
            el.del.addEventListener("click", function () {
                if (!armed) { armed = true; el.del.textContent = t("confirm"); return; }
                if (!save(load().filter(function (x) { return x.slot !== useSlot; }))) { msg.textContent = t("saveFail"); return; }
                closeDialog(); render(); resizeWindow(); keepOpen();
            });
        }
        el.n.focus();
    }

    box.addEventListener("contextmenu", function (e) {
        if (e.target === box) { e.preventDefault(); openDialog(-1); }
    });

    window.electronAPI?.onSetupChanged?.(function () { render(); });
    render();
})();

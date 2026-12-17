/* ============================================================================
   MIC-SINGLE-02 — Công tắc "Dùng mic 2" nằm trong Cài đặt (tab DAW).
   Tắt (mặc định): ẩn MỌI thứ đi theo MIC 2. Bật: hiện lại đầy đủ.
     - Menu: nút MIC 2 (kèm popup âm lượng/INSERTS của nó), núm RETUNE 2.
     - Cài đặt: các dòng mapping MIDI của MIC 2 (danh sách + bảng tổng quan).
   Phần ẩn/hiện: KHÔNG đổi, KHÔNG xoá mapping MIDI, KHÔNG gửi lệnh MIDI nào.
   Kèm INSERTS-LOCK-01 (cuối file): tắt hết INSERTS thì khoá 6 nút preset.
   Lưu vào appSettings.useMic2. Dùng chung cho index.html và setup.html.
   ========================================================================== */
(function () {
    "use strict";
    // Các action chỉ thuộc MIC 2 (tên đúng theo DAW_MIDI_ACTIONS ở setup.js).
    var MIC2_ACTIONS = ["REMIX_PLUGIN_2", "MONITOR_MIC2", "MIC2_VOLUME", "KEY_SCALE_MAJOR_MIC2", "KEY_SCALE_MINOR_MIC2",
        "KEY_ROOT_MIC2", "RETUNE_SPEED_MIC2", "MIC2_ON", "MIC2_OFF", "INSERTS_MIC2", "MIC2_SELECT"];
    var HIDDEN = "mic2-hidden";

    function useMic2() { return typeof getSetting === "function" && getSetting("useMic2", false) === true; }
    function english() { return typeof getSetting === "function" && getSetting("language", "vi") === "en"; }

    var style = document.createElement("style");
    style.textContent =
        "body.mic-single #mic2Btn{display:none;}" +
        "body.mic-single:not(.vertical-mode) .control-grid{grid-template-columns:repeat(4,1fr);}" +
        "body.mic-single ." + HIDDEN + "{display:none !important;}";
    document.head.appendChild(style);

    /* ---------- Menu ---------- */
    var mic1 = document.getElementById("mic1Btn");
    var retune2 = document.getElementById("retune2");
    var retune2Card = retune2 && retune2.closest(".knob-card");
    if (retune2Card) retune2Card.classList.add(HIDDEN);

    /* ---------- Cài đặt ---------- */
    // Dòng mapping không mang tên action => đối chiếu theo THỨ TỰ của DAW_MIDI_ACTIONS (setup.js dựng đúng thứ tự này).
    function actionNames() {
        return typeof DAW_MIDI_ACTIONS !== "undefined" ? DAW_MIDI_ACTIONS.map(function (x) { return x.action; }) : [];
    }
    function markRows() {
        var names = actionNames();
        if (!names.length) return;
        var groups = {};
        [].forEach.call(document.querySelectorAll(".midiout-row, #mappingOverviewTable tbody tr"), function (row) {
            var key = row.tagName === "TR" ? "tr" : "row";
            (groups[key] = groups[key] || []).push(row);
        });
        Object.keys(groups).forEach(function (k) {
            if (groups[k].length !== names.length) return; // không khớp số dòng thì không đoán, để hiện nguyên
            groups[k].forEach(function (row, i) { row.classList.toggle(HIDDEN, MIC2_ACTIONS.indexOf(names[i]) >= 0); });
        });
    }

    var box = null, caption = null;
    function apply() {
        var two = useMic2();
        document.body.classList.toggle("mic-single", !two);
        if (mic1) {
            var label = two ? "🎙 MIC 1" : "🎙 MIC";
            if (mic1.textContent.trim() !== label) mic1.textContent = label;
        }
        if (box) box.checked = two;
        if (caption) {
            var text = english() ? "Use mic 2 (show everything that belongs to MIC 2)" : "Dùng mic 2 (hiện mọi thứ của MIC 2)";
            if (caption.textContent !== text) caption.textContent = text;
        }
    }

    // Thẻ công tắc trong Cài đặt > DAW (tạo bằng JS, đặt ngay sau thẻ Khóa Project).
    var anchor = document.getElementById("projectLockCard");
    if (anchor) {
        var card = document.createElement("div");
        card.className = "panel-card";
        card.id = "mic2Card";
        card.setAttribute("data-i18n-skip", "");
        card.innerHTML = '<div class="panel-card-title">🎙 MIC 2</div><label class="setup-checkbox"><input type="checkbox" id="useMic2Check"> <span></span></label>';
        anchor.insertAdjacentElement("afterend", card);
        box = card.querySelector("input");
        caption = card.querySelector("span");
        box.addEventListener("change", function () {
            if (typeof setSetting !== "function") return;
            setSetting("useMic2", box.checked);
            if (typeof notifySetupChanged === "function") notifySetupChanged(); // báo cho Menu đổi ngay
            apply();
        });

        // Danh sách mapping được setup.js dựng lại nhiều lần => đánh dấu lại mỗi khi nội dung đổi.
        var pending = false;
        new MutationObserver(function () {
            if (pending) return;
            pending = true;
            setTimeout(function () { pending = false; markRows(); }, 0);
        }).observe(document.body, { childList: true, subtree: true });
        window.addEventListener("load", markRows);
        markRows();
    }

    /* ---------- INSERTS-LOCK-01 ----------
       Khi INSERTS của MỌI mic đang dùng đều TẮT thì 6 nút NORM / RAP / REMIX / LOFI / TUNE / BÈ vô tác dụng
       (bấm, chuột phải, phím tắt đều bị chặn: không đổi trạng thái, không gửi MIDI). Chỉ cần 1 mic còn BẬT là dùng bình thường.
       Đang dùng 1 mic (mic 2 ẩn) thì chỉ xét INSERTS của MIC 1. */
    var harmony = document.getElementById("harmonyBtn");
    var locked = false;

    function lockedButtons() {
        return harmony ? [].slice.call(harmony.parentElement.querySelectorAll(":scope > .preset-btn")) : [];
    }
    function insertsOn(id) {
        var b = document.getElementById(id);
        return !b || b.classList.contains("active"); // chưa có nút INSERTS thì không khoá nhầm
    }
    var lockChangedAt = 0; // TUNE-INSERTS-KEEP-01: thời điểm INSERTS đổi gần nhất (để renderer.js bỏ qua tin phản hồi DAW dội về ngay sau đó)
    var anyOff = false, insertsSig = ""; // anyOff = có ÍT NHẤT 1 INSERTS (mic đang dùng) đang TẮT
    function updateLock() {
        var m1 = insertsOn("mic1InsertsBtn"), m2 = !useMic2() || insertsOn("mic2InsertsBtn");
        anyOff = !(m1 && m2);
        var sig = (m1 ? "1" : "0") + (m2 ? "1" : "0");
        if (sig !== insertsSig) { if (insertsSig !== "") lockChangedAt = Date.now(); insertsSig = sig; } // bất kỳ INSERTS nào đổi (kể cả chỉ MIC 1 khi MIC 2 còn bật)
        locked = !(insertsOn("mic1InsertsBtn") || (useMic2() && insertsOn("mic2InsertsBtn")));
        lockedButtons().forEach(function (b) {
            b.classList.toggle("inserts-locked", locked);
            b.setAttribute("aria-disabled", locked ? "true" : "false");
        });
    }
    // TUNE-INSERTS-KEEP-01 — chỉ ĐỌC trạng thái khoá cho renderer.js: tắt hết INSERTS chỉ là "không cho dùng", KHÔNG được làm nút TUNE đổi từ BẬT sang TẮT.
    window.__presetsInsertsLocked = function () { return locked; };
    window.__insertsAnyOff = function () { return anyOff; }; // có ít nhất 1 INSERTS tắt (kể cả khi mic kia còn bật)
    window.__insertsLockSettling = function () { return lockChangedAt > 0 && (Date.now() - lockChangedAt) < 1500; };
    function block(e) {
        if (!locked) return;
        var b = e.target && e.target.closest ? e.target.closest(".preset-btn") : null;
        if (!b || lockedButtons().indexOf(b) < 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
    }
    ["click", "dblclick", "contextmenu"].forEach(function (name) { window.addEventListener(name, block, true); });

    var lockStyle = document.createElement("style");
    lockStyle.textContent = ".preset-btn.inserts-locked{opacity:.35;cursor:not-allowed;}";
    document.head.appendChild(lockStyle);

    // Nút INSERTS được renderer.js tạo lúc window "load" => theo dõi sau đó.
    function watchInserts() {
        ["mic1InsertsBtn", "mic2InsertsBtn"].forEach(function (id) {
            var b = document.getElementById(id);
            if (b) new MutationObserver(updateLock).observe(b, { attributes: true, attributeFilter: ["class"] });
        });
        updateLock();
    }
    if (document.readyState === "complete") watchInserts();
    else window.addEventListener("load", function () { setTimeout(watchInserts, 0); });

    window.electronAPI?.onSetupChanged?.(function () { apply(); updateLock(); });
    apply();
})();

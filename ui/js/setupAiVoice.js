"use strict";

/* ==========================================================
   AI-VOICE-04 — Thẻ "Cài đặt giọng AI" trong Setup → tab AI (ui/setup.html, #asvCard).
   Chỉ nói chuyện với main.js qua window.electronAPI (app/preload.js). Mọi chữ hiển thị đặt bằng textContent.
   Dùng CHUNG cấu hình app-settings.json > aiVoice với Bảng AI Giọng (chuột phải nút EXPAND):
   đổi ở đây thì Bảng AI tự cập nhật (và ngược lại) sau tối đa ~2 giây.
   ========================================================== */
(function () {
    var api = window.electronAPI;
    var root = document.getElementById("asvCard");
    if (!root) return;
    var $ = function (id) { return document.getElementById(id); };
    var MAX_VOICES = 4;

    var needed = ["aiVoiceGetConfig", "aiVoiceSaveConfig", "aiVoiceStatus", "aiVoicePickExe", "aiVoiceOpenWeb", "aiVoiceResetVoices", "aiVoiceInstallEngine", "aiVoiceInstallCancel", "aiVoiceLoadModel", "onAiVoiceInstallProgress"];
    if (!api || needed.some(function (n) { return typeof api[n] !== "function"; })) {
        $("asvMsg").textContent = "Ứng dụng chưa nạp bản mới. Hãy tắt hẳn AUTO MENU AI (kể cả dưới khay hệ thống) rồi mở lại.";
        Array.prototype.forEach.call(root.querySelectorAll("button, input, select"), function (b) { b.disabled = true; });
        return;
    }

    function dv(g, n) { return { name: "Giọng " + n, slot: null, tune: g === "female" ? 12 : 0, formant: 0, index: 0 }; }
    var cfg = { exePath: "", autoConnect: false, voices: { male: [dv("male", 1)], female: [dv("female", 1)] }, active: { male: 0, female: 0 } };
    var st = { up: false };
    var sigLists = "", sigTable = "";
    var resetArmed = null;
    var loading = false;

    function say(text, ok) {
        var el = $("asvMsg");
        el.textContent = text || "";
        el.style.color = text ? (ok ? "#7fe0a8" : "#ff6b6b") : "";
    }
    function baseName(p) { var s = String(p || ""); var i = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/")); return i >= 0 ? s.slice(i + 1) : s; }
    function pill(id, text, kind) {
        var el = $(id);
        el.textContent = text;
        el.className = "status-pill status-pill--" + kind;
    }
    function slotName(index) {
        var list = Array.isArray(st.slots) ? st.slots : [];
        for (var i = 0; i < list.length; i++) if (list[i].index === index) return list[i].name || ("Ô " + index);
        return "Ô " + index;
    }
    function typing(box) {
        var ae = document.activeElement;
        return !!ae && box.contains(ae) && (ae.tagName === "INPUT" || ae.tagName === "SELECT");
    }

    function fillSlotSelect(sel, value) {
        var slots = Array.isArray(st.slots) ? st.slots : [];
        sel.textContent = "";
        var o0 = document.createElement("option");
        o0.value = ""; o0.textContent = "— chưa gán —";
        sel.appendChild(o0);
        var seen = {};
        slots.forEach(function (s) {
            seen[s.index] = true;
            var o = document.createElement("option");
            o.value = String(s.index);
            o.textContent = "Ô " + s.index + (s.name ? " · " + s.name : "");
            sel.appendChild(o);
        });
        if (value !== null && value !== undefined && !seen[value]) { // ô đã lưu nhưng engine đang tắt nên chưa đọc được
            var o1 = document.createElement("option");
            o1.value = String(value); o1.textContent = "Ô " + value;
            sel.appendChild(o1);
        }
        sel.value = value === null || value === undefined ? "" : String(value);
    }

    function renderStatus() {
        var running = !!(st.up && st.audioRunning);
        pill("asvServerPill", st.up ? (running ? "Đang chạy" : "Đã mở · chưa bật âm thanh") : "Không phản hồi", st.up ? (running ? "ready" : "soon") : "dim");
        if (running && !st.passThrough && st.slot !== null && st.slot !== undefined) pill("asvModelPill", slotName(st.slot), "ready");
        else pill("asvModelPill", running ? "Giọng thật (AI nghỉ)" : "—", "dim");
        pill("asvTunePill", running && !st.passThrough && st.tune !== null && st.tune !== undefined ? (st.tune > 0 ? "+" : "") + st.tune : "—", "dim");
        pill("asvChunkPill", st.up && st.chunkMs ? st.chunkMs + " ms" : "—", "dim");
    }

    function renderExe() {
        var el = $("asvExePath");
        el.textContent = cfg.exePath ? "✅ " + baseName(cfg.exePath) : "❌ Chưa thiết lập";
        el.title = cfg.exePath || "";
        var cb = $("asvAutoConnect");
        if (document.activeElement !== cb) cb.checked = !!cfg.autoConnect;
    }

    function renderLists() {
        var sig = JSON.stringify([cfg.voices, st.slots || []]);
        if (sig === sigLists || typing($("asvCard"))) return;
        sigLists = sig;
        ["male", "female"].forEach(function (g) {
            var box = $(g === "male" ? "asvListMale" : "asvListFemale");
            box.textContent = "";
            cfg.voices[g].forEach(function (v, i) {
                var row = document.createElement("div");
                row.style.cssText = "display:grid; grid-template-columns:1fr 150px 74px 34px; gap:6px; margin-bottom:6px; align-items:center;";
                var name = document.createElement("input"); name.type = "text"; name.maxLength = 16; name.value = v.name; name.title = "Tên mẫu giọng (tối đa 16 ký tự)";
                name.addEventListener("change", function () { editVoice(g, i, { name: name.value }); });
                var sel = document.createElement("select"); sel.title = "Ô giọng trong bộ đổi giọng";
                fillSlotSelect(sel, v.slot);
                sel.addEventListener("change", function () { editVoice(g, i, { slot: sel.value === "" ? null : Number(sel.value) }); });
                var load = document.createElement("button"); load.className = "setup-btn asv-load"; load.textContent = "📥 Nạp"; load.title = "Nạp file giọng (.pth) vào engine và gán cho mẫu này";
                load.disabled = loading;
                load.addEventListener("click", function () { loadModel(g, i); });
                var del = document.createElement("button"); del.className = "setup-btn"; del.textContent = "✕"; del.title = "Xoá mẫu giọng này";
                del.disabled = cfg.voices[g].length <= 1;
                del.addEventListener("click", function () { removeVoice(g, i); });
                row.appendChild(name); row.appendChild(sel); row.appendChild(load); row.appendChild(del);
                box.appendChild(row);
            });
            $(g === "male" ? "asvAddMale" : "asvAddFemale").disabled = cfg.voices[g].length >= MAX_VOICES;
        });
    }

    function assignedTo(slot) {
        var out = [];
        [["male", "Nam"], ["female", "Nữ"]].forEach(function (p) {
            cfg.voices[p[0]].forEach(function (v) { if (v.slot === slot) out.push(p[1] + ": " + v.name); });
        });
        return out.join(", ");
    }

    function renderTable() {
        var running = !!(st.up && st.audioRunning && !st.passThrough);
        var sig = JSON.stringify([cfg.voices, st.slots || [], st.up, running, st.slot]);
        if (sig === sigTable) return;
        sigTable = sig;
        var box = $("asvSlotTable");
        box.textContent = "";
        if (!st.up) {
            var p = document.createElement("div"); p.className = "hint-text";
            p.textContent = "Engine chưa chạy. Bấm KẾT NỐI trong Bảng AI Giọng (chuột phải nút EXPAND), hoặc bật \"Tự kết nối khi mở Menu\".";
            box.appendChild(p);
            return;
        }
        var slots = Array.isArray(st.slots) ? st.slots : [];
        if (!slots.length) {
            var q = document.createElement("div"); q.className = "hint-text";
            q.textContent = "Engine chưa nạp model nào. Bấm \"Mở trang cài engine / nạp model\".";
            box.appendChild(q);
            return;
        }
        var table = document.createElement("table");
        table.style.cssText = "width:100%; border-collapse:collapse; font-size:12px;";
        var head = document.createElement("tr");
        ["Ô", "Gán cho", "Model", "Trạng thái"].forEach(function (h) {
            var th = document.createElement("th"); th.textContent = h;
            th.style.cssText = "text-align:left; padding:4px 6px; color:var(--text-dim); border-bottom:1px solid rgba(0,180,255,.25);";
            head.appendChild(th);
        });
        table.appendChild(head);
        slots.forEach(function (s) {
            var tr = document.createElement("tr");
            var who = assignedTo(s.index);
            var cells = [String(s.index), who || "—", s.name || "—", running && st.slot === s.index ? "Đang chạy" : "Sẵn sàng"];
            cells.forEach(function (c) {
                var td = document.createElement("td"); td.textContent = c;
                td.style.cssText = "padding:4px 6px; border-bottom:1px solid rgba(0,180,255,.12);";
                tr.appendChild(td);
            });
            table.appendChild(tr);
        });
        box.appendChild(table);
    }

    function render() { renderStatus(); renderExe(); renderLists(); renderTable(); }

    function adopt(r) { if (r && r.config) cfg = r.config; }
    function resetSigs() { sigLists = ""; sigTable = ""; }

    var inflight = 0;
    function refresh() {
        if (document.hidden) return Promise.resolve();
        var pc = inflight === 0 && !typing($("asvCard")) ? api.aiVoiceGetConfig().then(function (r) { if (r && r.ok && r.config && inflight === 0) cfg = r.config; }).catch(function () {}) : Promise.resolve();
        return pc.then(function () { return api.aiVoiceStatus(); })
            .then(function (r) { if (r && r.ok) st = r; render(); })
            .catch(function () { st = { up: false }; render(); });
    }

    function saveVoices(g, list, active) {
        var patch = { voices: {} }; patch.voices[g] = list;
        if (active !== undefined) { patch.active = {}; patch.active[g] = active; }
        inflight++;
        return api.aiVoiceSaveConfig(patch).then(function (r) { inflight--; adopt(r); resetSigs(); render(); return r; }, function (e) { inflight--; throw e; });
    }
    function editVoice(g, i, change) {
        var list = cfg.voices[g].map(function (v, k) { return k === i ? Object.assign({}, v, change) : v; });
        saveVoices(g, list).then(function (r) { if (!r || !r.ok) say((r && r.error) || "Không lưu được.", false); else say("", true); }).catch(function () { say("Không lưu được.", false); });
    }
    function removeVoice(g, i) {
        if (cfg.voices[g].length <= 1) return;
        var list = cfg.voices[g].filter(function (v, k) { return k !== i; });
        var a = cfg.active[g];
        if (i < a) a -= 1;
        saveVoices(g, list, Math.max(0, Math.min(a, list.length - 1))).catch(function () { say("Không lưu được.", false); });
    }
    function addVoice(g) {
        if (cfg.voices[g].length >= MAX_VOICES) return;
        saveVoices(g, cfg.voices[g].concat([{}])).catch(function () { say("Không lưu được.", false); });
    }
    $("asvAddMale").addEventListener("click", function () { addVoice("male"); });
    $("asvAddFemale").addEventListener("click", function () { addVoice("female"); });

    $("asvPickExe").addEventListener("click", function () {
        api.aiVoicePickExe().then(function (r) {
            if (r && r.canceled) return;
            adopt(r);
            if (r && r.ok) say("Đã chọn engine đổi giọng.", true); else say((r && r.error) || "Không chọn được file.", false);
            render();
        }).catch(function () { say("Không chọn được file.", false); });
    });
    $("asvOpenWeb").addEventListener("click", function () {
        api.aiVoiceOpenWeb().then(function (r) {
            if (!r || !r.ok) say("Không mở được trang cài engine (engine đã chạy chưa?).", false);
        }).catch(function () {});
    });
    $("asvRefresh").addEventListener("click", function () {
        resetSigs();
        refresh().then(function () { say(st.up ? "Đã làm mới danh sách ô giọng." : "Engine chưa chạy nên chưa đọc được ô giọng.", !!st.up); });
    });
    $("asvAutoConnect").addEventListener("change", function () {
        var on = $("asvAutoConnect").checked;
        inflight++;
        api.aiVoiceSaveConfig({ autoConnect: on }).then(function (r) {
            inflight--; adopt(r);
            if (on && !cfg.exePath) say("Đã bật, nhưng cần chọn file engine thì Menu mới tự kết nối được.", false);
            else say(on ? "Đã bật: lần mở Menu sau sẽ tự kết nối." : "Đã tắt tự kết nối.", true);
            render();
        }).catch(function () { inflight--; say("Không lưu được.", false); });
    });

    // ---- Nạp giọng vào engine ----
    function loadModel(g, i) {
        if (loading) return;
        loading = true; resetSigs(); renderLists();
        say("Đang nạp giọng... chọn file trong hộp thoại, rồi chờ (có thể mất vài chục giây).", true);
        inflight++;
        api.aiVoiceLoadModel(g, i).then(function (r) {
            inflight--; loading = false;
            if (r && r.canceled) { say("", true); }
            else if (r && r.ok) { adopt(r); say("Đã nạp giọng \"" + r.name + "\" vào ô " + r.slot + (r.hasIndex ? " (kèm .index)" : "") + " và gán cho mẫu này.", true); }
            else say((r && r.error) || "Không nạp được giọng.", false);
            resetSigs(); render(); refresh();
        }).catch(function () { inflight--; loading = false; say("Không nạp được giọng.", false); resetSigs(); render(); });
    }

    // ---- Tự tải + cài bộ đổi giọng ----
    var installing = false;
    function setInstallUi(on) {
        installing = on;
        $("asvInstall").disabled = on;
        $("asvInstallCancel").style.display = on ? "" : "none";
    }
    function mb(n) { return Math.round(n / 1048576); }
    api.onAiVoiceInstallProgress(function (p) {
        if (!p || !installing) return;
        var t = p.text || "";
        if (p.phase === "download" && p.total) t = "Đang tải: " + Math.min(100, Math.floor((p.received / p.total) * 100)) + "% (" + mb(p.received) + "/" + mb(p.total) + " MB)";
        $("asvInstallProg").textContent = t;
    });
    $("asvInstall").addEventListener("click", function () {
        if (installing) return;
        setInstallUi(true); $("asvInstallProg").textContent = "Chọn thư mục để cài..."; say("");
        api.aiVoiceInstallEngine().then(function (r) {
            setInstallUi(false);
            if (r && r.canceled) { $("asvInstallProg").textContent = ""; return; }
            if (r && r.ok) { adopt(r); $("asvInstallProg").textContent = r.alreadyInstalled ? "Đã có sẵn bộ đổi giọng ở thư mục đó, đã chọn làm engine." : "Đã cài xong và chọn làm engine."; say("Xong. Giờ bấm KẾT NỐI trong Bảng AI Giọng.", true); }
            else { $("asvInstallProg").textContent = ""; say((r && r.error) || "Không cài được.", false); }
            resetSigs(); render();
        }).catch(function () { setInstallUi(false); $("asvInstallProg").textContent = ""; say("Không cài được.", false); });
    });
    $("asvInstallCancel").addEventListener("click", function () { api.aiVoiceInstallCancel().catch(function () {}); $("asvInstallProg").textContent = "Đang huỷ..."; });

    // Reset mẫu: bấm 2 lần (lần 2 trong 4 giây) để tránh xoá nhầm
    $("asvReset").addEventListener("click", function () {
        var btn = $("asvReset");
        if (!resetArmed) {
            btn.textContent = "⚠ Bấm lại để xác nhận Reset";
            resetArmed = setTimeout(function () { resetArmed = null; btn.textContent = "♻ Reset mẫu"; }, 4000);
            return;
        }
        clearTimeout(resetArmed); resetArmed = null; btn.textContent = "♻ Reset mẫu";
        inflight++;
        api.aiVoiceResetVoices().then(function (r) {
            inflight--; adopt(r); resetSigs(); render();
            if (r && r.ok) say("Đã reset: mỗi giới còn 1 mẫu mặc định, chế độ về Giọng thật.", true); else say((r && r.error) || "Không reset được.", false);
        }).catch(function () { inflight--; say("Không reset được.", false); });
    });

    render();
    api.aiVoiceGetConfig().then(function (r) { if (r && r.ok && r.config) cfg = r.config; render(); return refresh(); }).catch(function () { refresh(); });
    setInterval(refresh, 2000);
})();

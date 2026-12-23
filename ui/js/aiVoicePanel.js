"use strict";

/* ==========================================================
   AI-VOICE-02 — Logic của cửa sổ "Bảng AI Giọng" (ui/ai-voice.html).
   Chỉ nói chuyện với main.js qua window.electronAPI (xem app/preload.js). Mọi chữ hiển thị đều đặt bằng textContent.
   Trạng thái THẬT lấy từ bộ đổi giọng (hỏi lại mỗi 2 giây), không tự đoán.
   Mỗi giới có tối đa 4 mẫu giọng; 3 thanh trượt (Cao độ / Chất giọng / Độ giống) chỉnh mẫu đang chọn và nhớ riêng từng mẫu.
   ========================================================== */
(function () {
    var api = window.electronAPI;
    var $ = function (id) { return document.getElementById(id); };
    var msg = $("avMsg");
    var MAX_VOICES = 4;

    function say(text, ok) {
        msg.textContent = text || "";
        msg.className = "av-msg" + (ok ? " ok" : "");
    }

    var needed = ["aiVoiceGetConfig", "aiVoiceSaveConfig", "aiVoiceStatus", "aiVoiceConnect", "aiVoiceDisconnect", "aiVoiceSetMode", "aiVoiceSetParam", "aiVoiceSelectVoice", "aiVoiceSetSpeed", "aiVoicePickExe", "aiVoiceOpenWeb", "closeAiVoiceWindow"];
    if (!api || needed.some(function (n) { return typeof api[n] !== "function"; })) {
        $("avStatusText").textContent = "Ứng dụng chưa nạp bản mới. Hãy tắt hẳn AUTO MENU AI (kể cả dưới khay hệ thống) rồi mở lại.";
        $("avLed").className = "av-led err";
        Array.prototype.forEach.call(document.querySelectorAll("button, input, select"), function (b) { if (b.id !== "avCloseBtn") b.disabled = true; });
        $("avCloseBtn").addEventListener("click", function () { window.close(); });
        return;
    }

    function dv(g, n) { return { name: "Giọng " + n, slot: null, tune: g === "female" ? 12 : 0, formant: 0, index: 0 }; }
    var cfg = { exePath: "", speed: "balanced", mode: "real", outGain: 100, voices: { male: [dv("male", 1)], female: [dv("female", 1)] }, active: { male: 0, female: 0 } };
    var st = { up: false, connecting: false };
    var busy = false; // đang chờ kết nối/ngắt
    var lastError = "";
    var viewGender = "female"; // giới đang xem khi đang ở "Giọng thật"

    function modeName(m) { return m === "male" ? "AI Nam" : m === "female" ? "AI Nữ" : "Giọng thật"; }
    function fmtInt(n) { return (n > 0 ? "+" : "") + n; }
    function fmtFormant(n) { return (n > 0 ? "+" : "") + Number(n).toFixed(1); }
    function baseName(p) { var s = String(p || ""); var i = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/")); return i >= 0 ? s.slice(i + 1) : s; }
    function aiGender() { return cfg.mode === "male" || cfg.mode === "female" ? cfg.mode : null; }
    function activeVoice(g) { return cfg.voices[g][cfg.active[g]] || cfg.voices[g][0]; }

    function voiceLabelForSlot(slot) {
        if (slot === null || slot === undefined) return "";
        var g = aiGender();
        if (g && activeVoice(g).slot === slot) return activeVoice(g).name;
        var hit = "";
        ["male", "female"].forEach(function (k) {
            cfg.voices[k].forEach(function (v) { if (!hit && v.slot === slot) hit = v.name; });
        });
        return hit;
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
        if (value !== null && value !== undefined && !seen[value]) { // ô đã lưu nhưng chưa đọc được từ bộ đổi giọng (đang tắt)
            var o1 = document.createElement("option");
            o1.value = String(value); o1.textContent = "Ô " + value;
            sel.appendChild(o1);
        }
        sel.value = value === null || value === undefined ? "" : String(value);
    }

    // ---- vẽ lại từng phần (chỉ vẽ khi dữ liệu đổi, để không làm mất ô đang gõ / thanh đang kéo) ----
    var sigVoices = "", sigSetup = "";

    function renderVoices() {
        var g = aiGender();
        var show = g || viewGender;
        var sig = JSON.stringify([g, show, cfg.voices[show].map(function (v) { return [v.name, v.slot]; }), cfg.active[show]]);
        $("avVoicesLabel").textContent = g ? "Mẫu giọng " + modeName(g) : "Mẫu giọng";
        $("avVoicesHint").style.display = g ? "none" : "";
        $("avVoices").style.display = g ? "" : "none";
        if (sig === sigVoices) return;
        sigVoices = sig;
        var box = $("avVoices");
        box.textContent = "";
        cfg.voices[show].forEach(function (v, i) {
            var b = document.createElement("button");
            b.className = "preset-btn" + (g && cfg.active[show] === i ? " active" : "");
            b.appendChild(document.createTextNode(v.name));
            if (v.slot === null) { var sm = document.createElement("small"); sm.textContent = "chưa gán ô giọng"; b.appendChild(sm); }
            b.addEventListener("click", function () { pickVoice(show, i); });
            box.appendChild(b);
        });
    }

    function setSlider(id, valId, value, text, enabled) {
        var el = $(id);
        if (document.activeElement !== el) el.value = String(value);
        el.disabled = !enabled;
        $(valId).textContent = text;
    }

    function renderSliders() {
        var g = aiGender();
        var v = g ? activeVoice(g) : null;
        setSlider("avTune", "avTuneVal", v ? v.tune : 0, v ? fmtInt(v.tune) : "—", !!v);
        setSlider("avFormant", "avFormantVal", v ? v.formant : 0, v ? fmtFormant(v.formant) : "—", !!v);
        setSlider("avIndex", "avIndexVal", v ? v.index : 0, v ? v.index + "%" : "—", !!v);
        setSlider("avGain", "avGainVal", cfg.outGain, cfg.outGain + "%", true);
    }

    function renderSetup() {
        var setup = $("avSetup");
        var sig = JSON.stringify([cfg.voices, st.slots || [], cfg.exePath]);
        var ae = document.activeElement;
        var typing = !!ae && setup.contains(ae) && (ae.tagName === "INPUT" || ae.tagName === "SELECT"); // đang gõ tên / chọn ô: không vẽ lại giữa chừng
        if (sig === sigSetup || typing) return;
        sigSetup = sig;
        ["male", "female"].forEach(function (g) {
            var box = $(g === "male" ? "avListMale" : "avListFemale");
            box.textContent = "";
            cfg.voices[g].forEach(function (v, i) {
                var row = document.createElement("div"); row.className = "av-vrow";
                var name = document.createElement("input"); name.type = "text"; name.maxLength = 16; name.value = v.name; name.title = "Tên mẫu giọng (tối đa 16 ký tự)";
                name.addEventListener("change", function () { editVoice(g, i, { name: name.value }); });
                var sel = document.createElement("select"); sel.title = "Ô giọng trong bộ đổi giọng";
                fillSlotSelect(sel, v.slot);
                sel.addEventListener("change", function () { editVoice(g, i, { slot: sel.value === "" ? null : Number(sel.value) }); });
                var del = document.createElement("button"); del.className = "preset-btn"; del.textContent = "✕"; del.title = "Xoá mẫu giọng này";
                del.disabled = cfg.voices[g].length <= 1;
                del.addEventListener("click", function () { removeVoice(g, i); });
                row.appendChild(name); row.appendChild(sel); row.appendChild(del);
                box.appendChild(row);
            });
            $(g === "male" ? "avAddMale" : "avAddFemale").disabled = cfg.voices[g].length >= MAX_VOICES;
        });
        var pathEl = $("avExePath");
        pathEl.textContent = cfg.exePath ? baseName(cfg.exePath) : "(chưa chọn)";
        pathEl.title = cfg.exePath || "";
    }

    function render() {
        var led = $("avLed"), text = $("avStatusText"), btn = $("avConnectBtn");
        var connected = !!(st.up && st.audioRunning);
        if (busy || st.connecting) {
            led.className = "av-led wait"; text.textContent = "Đang kết nối... (lần đầu có thể mất vài chục giây)";
        } else if (!st.up) {
            led.className = "av-led" + (lastError ? " err" : ""); text.textContent = "Chưa kết nối bộ đổi giọng";
        } else if (!st.audioRunning) {
            led.className = "av-led wait"; text.textContent = "Bộ đổi giọng đã mở · chưa bật âm thanh";
        } else {
            led.className = "av-led run";
            var label = st.passThrough ? "Giọng thật" : (voiceLabelForSlot(st.slot) || ("AI (ô " + st.slot + ")"));
            text.textContent = "Đang chạy · " + label + (st.passThrough ? "" : " · cao độ " + fmtInt(st.tune === null || st.tune === undefined ? 0 : st.tune)) + (st.chunkMs ? " · " + st.chunkMs + " ms" : "");
        }
        btn.textContent = connected ? "NGẮT" : "KẾT NỐI";
        btn.disabled = busy || st.connecting;

        ["male", "female", "real"].forEach(function (m) {
            $(m === "male" ? "avModeMale" : m === "female" ? "avModeFemale" : "avModeReal").classList.toggle("active", cfg.mode === m);
        });
        ["fast", "balanced", "quality"].forEach(function (s) {
            $(s === "fast" ? "avSpeedFast" : s === "balanced" ? "avSpeedBalanced" : "avSpeedQuality").classList.toggle("active", cfg.speed === s);
        });
        if (aiGender()) viewGender = aiGender();
        renderVoices();
        renderSliders();
        renderSetup();
    }

    function adopt(r) { if (r && r.config) cfg = r.config; }

    function handleResult(r, okText) {
        if (r && r.ok) { lastError = ""; say(okText || "", true); return; }
        lastError = (r && r.error) || "Không áp dụng được.";
        say(lastError, false);
    }

    function refreshStatus() {
        if (document.hidden) return Promise.resolve();
        return api.aiVoiceStatus().then(function (r) { if (r && r.ok) { st = r; if (r.up) lastError = ""; } render(); }).catch(function () { st = { up: false }; render(); });
    }

    // ---- chọn chế độ ----
    [["avModeMale", "male"], ["avModeFemale", "female"], ["avModeReal", "real"]].forEach(function (p) {
        $(p[0]).addEventListener("click", function () {
            cfg.mode = p[1]; render();
            api.aiVoiceSetMode(p[1]).then(function (r) {
                adopt(r);
                if (r && r.ok && r.applied === false) say("Đã lưu. Sẽ áp dụng khi bấm KẾT NỐI.", true); else handleResult(r, "Đã chọn: " + modeName(p[1]));
                render(); refreshStatus();
            }).catch(function () { say("Không gửi được lệnh.", false); });
        });
    });

    // ---- chọn mẫu giọng ----
    function pickVoice(g, i) {
        cfg.mode = g; cfg.active[g] = i; render();
        api.aiVoiceSelectVoice(g, i).then(function (r) {
            adopt(r);
            if (r && r.ok && r.applied === false) say("Đã lưu. Sẽ áp dụng khi bấm KẾT NỐI.", true); else handleResult(r, "Đã chọn: " + activeVoice(g).name);
            render(); refreshStatus();
        }).catch(function () { say("Không gửi được lệnh.", false); });
    }

    // ---- thanh trượt (gộp khi đang kéo: 200 ms sau lần chỉnh cuối mới gửi) ----
    var timers = {};
    function bindSlider(id, name, parse, voiceKey) {
        var el = $(id);
        el.addEventListener("input", function () {
            var val = parse(el.value);
            var g = aiGender();
            if (name === "outGain") cfg.outGain = val;
            else if (g) activeVoice(g)[voiceKey] = val;
            else return;
            render();
            if (timers[name]) clearTimeout(timers[name]);
            timers[name] = setTimeout(function () {
                timers[name] = null;
                api.aiVoiceSetParam(name === "outGain" ? null : g, name, val).then(function (r) {
                    if (!timers[name]) adopt(r);
                    handleResult(r, ""); render(); refreshStatus();
                }).catch(function () { say("Không gửi được lệnh.", false); });
            }, 200);
        });
    }
    bindSlider("avTune", "tune", function (v) { return Math.round(Number(v)); }, "tune");
    bindSlider("avFormant", "formant", function (v) { return Math.round(Number(v) * 10) / 10; }, "formant");
    bindSlider("avIndex", "index", function (v) { return Math.round(Number(v)); }, "index");
    bindSlider("avGain", "outGain", function (v) { return Math.round(Number(v)); }, "");

    // ---- tốc độ ----
    [["avSpeedFast", "fast"], ["avSpeedBalanced", "balanced"], ["avSpeedQuality", "quality"]].forEach(function (p) {
        $(p[0]).addEventListener("click", function () {
            cfg.speed = p[1]; render();
            api.aiVoiceSetSpeed(p[1]).then(function (r) {
                if (r && r.ok && r.applied === false) say("Đã lưu. Sẽ áp dụng khi bấm KẾT NỐI.", true); else handleResult(r, "");
                refreshStatus();
            }).catch(function () { say("Không gửi được lệnh.", false); });
        });
    });

    // ---- kết nối / ngắt ----
    $("avConnectBtn").addEventListener("click", function () {
        var connected = !!(st.up && st.audioRunning);
        busy = true; say(""); render();
        var p = connected ? api.aiVoiceDisconnect() : api.aiVoiceConnect();
        p.then(function (r) { busy = false; handleResult(r, connected ? "Đã ngắt." : "Đã kết nối."); return refreshStatus(); })
            .catch(function () { busy = false; say("Không gửi được lệnh.", false); render(); });
    });

    // ---- Cài đặt: thêm / đổi tên / gán ô / xoá mẫu giọng ----
    function saveVoices(g, list, active) {
        var patch = { voices: {} }; patch.voices[g] = list;
        if (active !== undefined) { patch.active = {}; patch.active[g] = active; }
        return api.aiVoiceSaveConfig(patch).then(function (r) { adopt(r); sigVoices = ""; sigSetup = ""; render(); return r; });
    }
    function editVoice(g, i, change) {
        var list = cfg.voices[g].map(function (v, k) { return k === i ? Object.assign({}, v, change) : v; });
        saveVoices(g, list).then(function (r) { if (!r || !r.ok) handleResult(r, ""); }).catch(function () {});
    }
    function removeVoice(g, i) {
        if (cfg.voices[g].length <= 1) return;
        var list = cfg.voices[g].filter(function (v, k) { return k !== i; });
        var a = cfg.active[g];
        if (i < a) a -= 1;
        saveVoices(g, list, Math.max(0, Math.min(a, list.length - 1))).catch(function () {});
    }
    function addVoice(g) {
        if (cfg.voices[g].length >= MAX_VOICES) return;
        saveVoices(g, cfg.voices[g].concat([{}])).catch(function () {});
    }
    $("avAddMale").addEventListener("click", function () { addVoice("male"); });
    $("avAddFemale").addEventListener("click", function () { addVoice("female"); });

    $("avPickExe").addEventListener("click", function () {
        api.aiVoicePickExe().then(function (r) {
            if (r && r.canceled) return;
            adopt(r);
            handleResult(r, "Đã chọn bộ đổi giọng.");
            sigSetup = ""; render();
        }).catch(function () { say("Không chọn được file.", false); });
    });
    $("avOpenWeb").addEventListener("click", function () {
        api.aiVoiceOpenWeb().then(function (r) {
            if (!r || !r.ok) say("Không mở được trang cài đặt (bộ đổi giọng đã chạy chưa?).", false);
        }).catch(function () {});
    });

    $("avCloseBtn").addEventListener("click", function () { api.closeAiVoiceWindow(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") api.closeAiVoiceWindow(); });

    render();
    api.aiVoiceGetConfig().then(function (r) { if (r && r.ok && r.config) cfg = r.config; render(); return refreshStatus(); }).catch(function () { refreshStatus(); });
    setInterval(refreshStatus, 2000);
})();

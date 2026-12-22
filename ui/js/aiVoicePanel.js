"use strict";

/* ==========================================================
   AI-VOICE-01 — Logic của cửa sổ "Bảng AI Giọng" (ui/ai-voice.html).
   Chỉ nói chuyện với main.js qua window.electronAPI (xem app/preload.js). Mọi chữ hiển thị đều đặt bằng textContent.
   Trạng thái THẬT lấy từ bộ đổi giọng (hỏi lại mỗi 2 giây), không tự đoán.
   ========================================================== */
(function () {
    var api = window.electronAPI;
    var $ = function (id) { return document.getElementById(id); };
    var msg = $("avMsg");

    function say(text, ok) {
        msg.textContent = text || "";
        msg.className = "av-msg" + (ok ? " ok" : "");
    }

    var needed = ["aiVoiceGetConfig", "aiVoiceSaveConfig", "aiVoiceStatus", "aiVoiceConnect", "aiVoiceDisconnect", "aiVoiceSetMode", "aiVoiceSetTune", "aiVoiceSetSpeed", "aiVoicePickExe", "aiVoiceOpenWeb", "closeAiVoiceWindow"];
    if (!api || needed.some(function (n) { return typeof api[n] !== "function"; })) {
        $("avStatusText").textContent = "Ứng dụng chưa nạp bản mới. Hãy tắt hẳn AUTO MENU AI (kể cả dưới khay hệ thống) rồi mở lại.";
        $("avLed").className = "av-led err";
        Array.prototype.forEach.call(document.querySelectorAll("button"), function (b) { if (b.id !== "avCloseBtn") b.disabled = true; });
        $("avCloseBtn").addEventListener("click", function () { window.close(); });
        return;
    }

    var cfg = { exePath: "", slotMale: null, slotFemale: null, tuneMale: 0, tuneFemale: 12, speed: "balanced", mode: "real" };
    var st = { up: false, connecting: false };
    var busy = false; // đang chờ kết nối/ngắt
    var lastError = "";

    function modeName(m) { return m === "male" ? "AI Nam" : m === "female" ? "AI Nữ" : "Giọng thật"; }
    function fmtTune(n) { return (n > 0 ? "+" : "") + n; }
    function baseName(p) { var s = String(p || ""); var i = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/")); return i >= 0 ? s.slice(i + 1) : s; }
    function curTune() { return cfg.mode === "male" ? cfg.tuneMale : cfg.mode === "female" ? cfg.tuneFemale : 0; }

    function fillSlotSelect(sel, value) {
        var slots = Array.isArray(st.slots) ? st.slots : [];
        var keep = sel.value;
        sel.textContent = "";
        var o0 = document.createElement("option");
        o0.value = ""; o0.textContent = "— chưa chọn —";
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
        if (document.activeElement === sel) sel.value = keep; // đang chọn dở thì không giật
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
            var label = st.passThrough ? "Giọng thật" : (st.slot !== null && st.slot === cfg.slotMale ? "AI Nam" : st.slot !== null && st.slot === cfg.slotFemale ? "AI Nữ" : "AI (ô " + st.slot + ")");
            text.textContent = "Đang chạy · " + label + (st.passThrough ? "" : " · cao độ " + fmtTune(st.tune === null ? 0 : st.tune)) + (st.chunkMs ? " · " + st.chunkMs + " ms" : "");
        }
        btn.textContent = connected ? "NGẮT" : "KẾT NỐI";
        btn.disabled = busy || st.connecting;

        ["male", "female", "real"].forEach(function (m) {
            var b = $(m === "male" ? "avModeMale" : m === "female" ? "avModeFemale" : "avModeReal");
            b.classList.toggle("active", cfg.mode === m);
        });
        ["fast", "balanced", "quality"].forEach(function (s) {
            $(s === "fast" ? "avSpeedFast" : s === "balanced" ? "avSpeedBalanced" : "avSpeedQuality").classList.toggle("active", cfg.speed === s);
        });

        var isAi = cfg.mode === "male" || cfg.mode === "female";
        $("avTuneVal").textContent = isAi ? fmtTune(curTune()) : "—";
        $("avTuneMinus").disabled = !isAi || curTune() <= -12;
        $("avTunePlus").disabled = !isAi || curTune() >= 12;
        $("avTuneNote").textContent = isAi ? "Đang chỉnh cho: " + modeName(cfg.mode) + " (nhớ riêng từng giọng)" : "Chọn Nam AI hoặc Nữ AI để chỉnh cao độ";

        fillSlotSelect($("avSlotMale"), cfg.slotMale);
        fillSlotSelect($("avSlotFemale"), cfg.slotFemale);
        var pathEl = $("avExePath");
        pathEl.textContent = cfg.exePath ? baseName(cfg.exePath) : "(chưa chọn)";
        pathEl.title = cfg.exePath || "";
    }

    function handleResult(r, okText) {
        if (r && r.ok) { lastError = ""; say(okText || "", true); return; }
        lastError = (r && r.error) || "Không áp dụng được.";
        say(lastError, false);
    }

    function refreshStatus() {
        if (document.hidden) return Promise.resolve();
        return api.aiVoiceStatus().then(function (r) { if (r && r.ok) { st = r; if (r.up) lastError = ""; } render(); }).catch(function () { st = { up: false }; render(); });
    }

    // ---- chọn giọng ----
    [["avModeMale", "male"], ["avModeFemale", "female"], ["avModeReal", "real"]].forEach(function (p) {
        $(p[0]).addEventListener("click", function () {
            cfg.mode = p[1]; render();
            api.aiVoiceSetMode(p[1]).then(function (r) {
                if (r && r.config) cfg = r.config;
                if (r && r.ok && r.applied === false) say("Đã lưu. Sẽ áp dụng khi bấm KẾT NỐI.", true); else handleResult(r, "Đã chọn: " + modeName(p[1]));
                render(); refreshStatus();
            }).catch(function () { say("Không gửi được lệnh.", false); });
        });
    });

    // ---- cao độ (gộp các lần bấm liên tiếp, 250 ms sau lần cuối mới gửi) ----
    var tuneTimer = null;
    function nudge(delta) {
        if (cfg.mode !== "male" && cfg.mode !== "female") return;
        var key = cfg.mode === "male" ? "tuneMale" : "tuneFemale";
        cfg[key] = Math.max(-12, Math.min(12, cfg[key] + delta));
        render();
        if (tuneTimer) clearTimeout(tuneTimer);
        var mode = cfg.mode, val = cfg[key];
        tuneTimer = setTimeout(function () {
            tuneTimer = null;
            api.aiVoiceSetTune(mode, val).then(function (r) { handleResult(r, ""); refreshStatus(); }).catch(function () { say("Không gửi được lệnh.", false); });
        }, 250);
    }
    $("avTuneMinus").addEventListener("click", function () { nudge(-1); });
    $("avTunePlus").addEventListener("click", function () { nudge(1); });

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

    // ---- gán ô giọng / đường dẫn ----
    function onSlot(selId, key) {
        $(selId).addEventListener("change", function () {
            var v = $(selId).value === "" ? null : Number($(selId).value);
            var patch = {}; patch[key] = v;
            api.aiVoiceSaveConfig(patch).then(function (r) { if (r && r.config) cfg = r.config; render(); }).catch(function () {});
        });
    }
    onSlot("avSlotMale", "slotMale");
    onSlot("avSlotFemale", "slotFemale");

    $("avPickExe").addEventListener("click", function () {
        api.aiVoicePickExe().then(function (r) {
            if (r && r.canceled) return;
            if (r && r.config) cfg = r.config;
            handleResult(r, "Đã chọn bộ đổi giọng.");
            render();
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

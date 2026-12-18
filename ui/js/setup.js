(function loadAppSettingsModule() {
    if (typeof loadSetup === "function") {
        return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("GET", "appSettings.js", false);
    xhr.send();

    if (xhr.status >= 200 && xhr.status < 300) {
        Function(xhr.responseText)();
    }
})();

loadSetup?.();

function saveSetting(key, value) {
    // TASK A-SETUP: trả về kết quả lưu THẬT (true/false) — caller cũ bỏ qua giá trị trả về nên không bị ảnh hưởng.
    return setSetting(key, value);
}

function loadSetting(key, fallback = "Chưa chọn") {
    return getSetting(key, fallback);
}

/* Gọi notifySetupChanged() một cách an toàn (electronAPI có thể chưa sẵn sàng) */
function notifySetupChanged() {
    if (window.electronAPI?.notifySetupChanged) {
        window.electronAPI.notifySetupChanged();
    } else {
        console.warn("electronAPI.notifySetupChanged không khả dụng");
    }
}

function initModal(openId, modalId, closeId) {
    const openBtn = document.getElementById(openId);
    const modal = document.getElementById(modalId);
    const closeBtn = closeId ? document.getElementById(closeId) : null;

    if (openBtn && modal) {
        openBtn.addEventListener("click", () => {
            modal.classList.add("show");
        });
    }

    if (closeBtn && modal) {
        closeBtn.addEventListener("click", () => {
            modal.classList.remove("show");
        });
    }
}

function restoreRadioSelection(radioName, storageKey) {
    const saved = getSetting(storageKey);
    if (!saved) {
        return;
    }

    const radio = document.querySelector(
        `input[name="${radioName}"][value="${saved}"]`
    );
    if (radio) {
        radio.checked = true;
    }
}

function setupRadioSetting({
    openBtnId,
    modalId,
    closeBtnId,
    saveBtnId,
    radioName,
    storageKey,
    displayId,
    onSaved
}) {
    initModal(openBtnId, modalId, closeBtnId);
    const saveBtn = document.getElementById(saveBtnId);
    const display = document.getElementById(displayId);
    if (display) {
        display.textContent = loadSetting(storageKey);
    }
    if (saveBtn) {
        saveBtn.addEventListener("click", () => {
            const selected = document.querySelector(
                `input[name="${radioName}"]:checked`
            );
            if (!selected) {
                return;
            }

            saveSetting(storageKey, selected.value);
            updateSetupStatus();
            updateSetupProgress();
            notifySetupChanged();

            // C64 — callback tuỳ chọn SAU KHI đã lưu (chỉ DAW dùng): không làm hỏng việc lưu nếu callback lỗi.
            if (typeof onSaved === "function") {
                try { onSaved(selected.value); } catch (e) { console.warn("[setupRadioSetting] onSaved lỗi:", e); }
            }

            if (display) {
                display.textContent = selected.value;
            }

            document.getElementById(modalId)?.classList.remove("show");
        });
    }
}

function initSetupPage() {

    restoreRadioSelection("daw", "selectedDAW");
    restoreRadioSelection("autokey", "selectedAutoKey");
    restoreRadioSelection("autotune", "selectedAutoTune");
    restoreRadioSelection("beMethod", "selectedBeMethod");
    restoreRadioSelection("fixMethod", "selectedFixMethod");

    setupRadioSetting({
        openBtnId: "selectDawBtn",
        modalId: "dawModal",
        closeBtnId: "closeDawBtn",
        saveBtnId: "saveDawBtn",
        radioName: "daw",
        storageKey: "selectedDAW",
        displayId: "currentDaw",
        onSaved: (daw) => autoApplyDawMidi(daw)   // C64 — Lưu DAW => MIDI tự theo DAW
    });

    setupRadioSetting({
        openBtnId: "selectAutoKeyBtn",
        modalId: "autoKeyModal",
        closeBtnId: "closeAutoKeyBtn",
        saveBtnId: "saveAutoKeyBtn",
        radioName: "autokey",
        storageKey: "selectedAutoKey",
        displayId: "currentAutoKey"
    });

    setupRadioSetting({
        openBtnId: "selectAutoTuneBtn",
        modalId: "autoTuneModal",
        closeBtnId: "closeAutoTuneBtn",
        saveBtnId: "saveAutoTuneBtn",
        radioName: "autotune",
        storageKey: "selectedAutoTune",
        displayId: "currentAutoTune"
    });

    /* ================= BROWSER MODAL ================= */
    initModal("openBrowserModal", "browserModal", "closeBrowserBtn");

    const savedBrowser = getSetting("selectedBrowser");
    if (savedBrowser) {
        const radio = document.querySelector(
            `input[name="browser"][value="${savedBrowser}"]`
        );
        if (radio) {
            radio.checked = true;
        }
    }

    const savedYoutubeId = getSetting("youtubePwaId");
    if (savedYoutubeId) {
        const ytInput = document.getElementById("youtubeIdInput");
        if (ytInput) ytInput.value = savedYoutubeId;
    }

    const browserPathDisplay = document.getElementById("browserPathDisplay");
    if (browserPathDisplay) {
        const savedPath = getSetting("selectedBrowserPath");
        browserPathDisplay.textContent = savedPath || "❌ Chưa thiết lập";

        // TASK B30.2: re-validate đường dẫn đã lưu CÒN TỒN TẠI THẬT trên đĩa hay không mỗi khi mở
        // Setup — trước đây chỉ hiển thị lại chuỗi cũ, không biết file đã bị xoá/di chuyển hay chưa.
        if (savedPath && window.electronAPI?.checkPathExists) {
            window.electronAPI.checkPathExists(savedPath).then((exists) => {
                setBrowserPathAvailabilityHint(exists);
                if (!exists) {
                    browserPathDisplay.textContent = "⚠ " + savedPath + " (file không còn tồn tại — hãy chọn lại)";
                }
                updateSetupStatus();
                updateSetupProgress();
            }).catch((err) => {
                console.error("checkPathExists lỗi:", err);
            });
        }
    }

    // Tự động dò đường dẫn cài đặt ngay khi tích chọn 1 trình duyệt.
    // Không tìm thấy thì báo để bạn dùng nút "Chọn đường dẫn trình duyệt" bên dưới (thủ công).
    document.querySelectorAll('input[name="browser"]').forEach((radio) => {
        radio.addEventListener("change", async () => {
            if (!radio.checked) return;

            if (browserPathDisplay) {
                browserPathDisplay.textContent = "⏳ Đang dò đường dẫn...";
            }

            if (!window.electronAPI?.findBrowserPath) {
                if (browserPathDisplay) browserPathDisplay.textContent = "❌ Chưa thiết lập";
                return;
            }

            try {
                const found = await window.electronAPI.findBrowserPath(radio.value);

                if (found) {
                    saveSetting("selectedBrowserPath", found);
                    setBrowserPathAvailabilityHint(true); // TASK B30.2: main.js vừa fs.existsSync() xong mới trả về found
                    if (browserPathDisplay) browserPathDisplay.textContent = found;
                } else {
                    saveSetting("selectedBrowserPath", "");
                    setBrowserPathAvailabilityHint(null); // TASK B30.2: path rỗng, hint không còn ý nghĩa
                    if (browserPathDisplay) {
                        browserPathDisplay.textContent = '❌ Không tự tìm thấy — hãy bấm "Chọn đường dẫn trình duyệt" bên dưới';
                    }
                }
            } catch (err) {
                console.error("findBrowserPath lỗi:", err);
                if (browserPathDisplay) browserPathDisplay.textContent = "❌ Chưa thiết lập";
            }

            updateSetupStatus();
            updateSetupProgress();
        });
    });

    document.getElementById("btnSelectBrowserPath")?.addEventListener("click", async () => {
        if (!window.electronAPI?.selectFile) {
            console.warn("electronAPI.selectFile không khả dụng");
            alert("Chức năng chọn file chưa khả dụng");
            return;
        }

        try {
            const filePath = await window.electronAPI.selectFile({
                filters: [{ name: "Ứng dụng", extensions: ["exe"] }]
            });
            if (filePath) {
                saveSetting("selectedBrowserPath", filePath);
                setBrowserPathAvailabilityHint(true); // TASK B30.2: vừa chọn từ dialog file thật, chắc chắn tồn tại
                if (browserPathDisplay) browserPathDisplay.textContent = filePath;
                updateSetupStatus();
                updateSetupProgress();
                notifySetupChanged();
            }
        } catch (err) {
            console.error("Chọn đường dẫn trình duyệt lỗi:", err);
        }
    });

    document.getElementById("saveBrowserBtn")?.addEventListener("click", () => {
        const browser = document.querySelector('input[name="browser"]:checked');
        if (!browser) {
            return;
        }

        saveSetting("selectedBrowser", browser.value);
        saveSetting(
            "youtubePwaId",
            document.getElementById("youtubeIdInput")?.value ?? ""
        );

        if (!getSetting("selectedBrowserPath")) {
            alert('Đã lưu trình duyệt, nhưng CHƯA có đường dẫn — Browser sẽ chưa tính là "xong" trong Trạng thái Setup cho tới khi có đường dẫn (tự dò hoặc chọn tay).');
        }

        // Đồng bộ với DAW/Auto-Key/Auto-Tune: cập nhật status, progress và báo cho renderer
        updateSetupStatus();
        updateSetupProgress();
        notifySetupChanged();

        document.getElementById("browserModal")?.classList.remove("show");
    });

    /* ================= CÁC MODAL KHÁC ================= */
    initModal("openShortcutsBtn", "shortcutsModal", "closeShortcuts");
    initShortcutsSection();
    initModal("openProjectModal", "projectModal", "btnClosePj");
    initProjectSection();
    initProjectLockSection(); // PROJECT-LOCK-01
    initModal("openSoundcardModal", "soundcardModal", "closeSoundcardBtn");
    initSoundcardSection();
    initSystemAudioSection(); // TASK A71
    initMicSection(); // TASK A76-FIX
    initMasterInputSection(); // TASK MASTER-VU-01
    initOutputSection(); // TASK A76-FIX
    initModal("openMidiModal", "midiModal", "closeMidiBtn");
    initMidiSection();
    initLinkProSection();
    initModal("openBeModal", "beModal", "closeBeBtn");
    initModal("openFixMeoModal", "fixMeoModal", "closeFixMeoBtn");

    document.getElementById("beModal")?.classList.remove("show");
    document.getElementById("fixMeoModal")?.classList.remove("show");

    document.getElementById("saveBeBtn")?.addEventListener("click", () => {
        const selected = document.querySelector('input[name="beMethod"]:checked');
        if (!selected) {
            return;
        }

        saveSetting("selectedBeMethod", selected.value);
        updateSetupStatus();
        updateSetupProgress();
        notifySetupChanged();

        document.getElementById("beModal")?.classList.remove("show");
    });

    document.getElementById("saveFixMeoBtn")?.addEventListener("click", () => {
        const selected = document.querySelector('input[name="fixMethod"]:checked');
        if (!selected) {
            return;
        }

        saveSetting("selectedFixMethod", selected.value);
        updateSetupStatus();
        updateSetupProgress();
        notifySetupChanged();

        document.getElementById("fixMeoModal")?.classList.remove("show");
    });

    /* ================= NÚT CÀI ĐẶT (tự tải + tự mở trình cài đặt) ================= */
    setupDownloadInstallButton(
        "btnAutoTune11",
        "https://mega.nz/file/e1ZE1B4D#HkxyQVYtfKQ3GQ3p01NnWS-qVwAJXGoCpS6VIGA5jBg",
        "AutoTune11Setup"
    );
    setupDownloadInstallButton(
        "btnJbridge",
        "https://mega.nz/file/f9p03RpY#5QSPbICOXBSkIzEv5s8BI_ZATbR97zxTeSL0vKR8X3g",
        "jBridgeSetup"
    );

    // VST2: tải file .zip (đã nén cả bộ plugin) từ Mega rồi giải nén vào C:\Program Files\VstPlugins
    const VST2_ZIP_URL = "https://mega.nz/file/6l432ZgJ#yYDrbnGwBnf_BHwfI_eQTOSW3QliMF7oRZS5GUf0_zg";
    document.getElementById("btnVst2")?.addEventListener("click", async () => {
        if (!VST2_ZIP_URL) {
            alert("Chưa có link file .zip VST2 — gửi link cho Claude để hoàn thiện nút này.");
            return;
        }

        if (!window.electronAPI?.downloadVst2) {
            alert("Chức năng tải VST2 chưa khả dụng");
            return;
        }

        if (!confirm("Tải và cài Plugins VST2 vào C:\\Program Files\\VstPlugins?\nSẽ có popup xin quyền Admin, bấm Yes để tiếp tục.")) {
            return;
        }

        const btn = document.getElementById("btnVst2");
        const originalText = btn.textContent;
        btn.textContent = "⏳ Đang tải VST2...";
        btn.disabled = true;

        try {
            const result = await window.electronAPI.downloadVst2(VST2_ZIP_URL);
            if (result.success) {
                alert("Đã cài xong VST2 vào:\n" + result.path);
            } else {
                alert("Lỗi: " + result.error);
            }
        } catch (err) {
            console.error("downloadVst2 lỗi:", err);
            alert("Có lỗi xảy ra khi tải/cài VST2");
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    });

    document.getElementById("btnInstallBrave")?.addEventListener("click", async () => {
        if (!window.electronAPI?.downloadBrave) {
            alert("Chức năng tải Brave chưa khả dụng");
            return;
        }

        if (!confirm("Tải và cài Brave (trình duyệt không quảng cáo)?")) {
            return;
        }

        const btn = document.getElementById("btnInstallBrave");
        const originalText = btn.textContent;
        btn.textContent = "⏳ Đang tải Brave...";
        btn.disabled = true;

        try {
            const result = await window.electronAPI.downloadBrave();
            if (result.success) {
                alert("Đã tải xong, trình cài đặt Brave đang mở — làm theo hướng dẫn trên màn hình.");
            } else {
                alert("Lỗi: " + result.error);
            }
        } catch (err) {
            console.error("downloadBrave lỗi:", err);
            alert("Có lỗi xảy ra khi tải Brave");
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    });

    document.getElementById("btnInstallLoopMidi")?.addEventListener("click", async () => {
        if (!window.electronAPI?.openExternalUrl) {
            alert("Chức năng mở trang tải chưa khả dụng");
            return;
        }

        if (!confirm('Mở trang tải loopMIDI (phần mềm tạo cổng MIDI ảo, miễn phí)?\nSau khi trang mở ra, bấm "Download" trên đó rồi tự cài như bình thường.')) {
            return;
        }

        await window.electronAPI.openExternalUrl("https://www.tobias-erichsen.de/software/loopmidi.html");
    });

    document.getElementById("btnContactKhoi")?.addEventListener("click", async () => {
        const phone = "034.9644.194";
        try {
            await navigator.clipboard.writeText(phone.replace(/\./g, ""));
            alert("Đã copy số điện thoại: " + phone);
        } catch (err) {
            console.warn("Không copy được vào clipboard:", err);
            alert("Số điện thoại: " + phone);
        }
    });

    /* ================= NÚT LẤY TỌA ĐỘ ================= */
    // Lưu ý: mỗi nút chỉ được gắn DUY NHẤT một handler qua setupCaptureButton
    // (bản cũ có thêm 1 handler thủ công riêng cho btnAutoKey1 gây gọi capture 2 lần — đã bỏ)
    setupCaptureButton("btnAutoKey1", "autokey1");
    setupCaptureButton("btnAutoKey2", "autokey2");
    // SILENT-CLICK-01 — nút THỬ bấm ngầm (tạo bằng JS, không sửa HTML): bấm ngầm Auto-Key 1 (dò Key) hoặc Auto-Key 2 (Send), con trỏ chuột KHÔNG di chuyển.
    (function initSilentClickTest() {
        const anchor = document.getElementById("btnAutoKey2");
        if (!anchor || document.getElementById("btnTestSilentAk1")) return;
        const mk = (id, text, key, label) => {
            const b = document.createElement("button");
            b.id = id; b.className = "setup-btn"; b.textContent = text;
            b.addEventListener("click", async () => {
                const pts = (() => { const raw = getCoordinate(key); return (Array.isArray(raw) ? raw : (raw ? [raw] : [])).filter((q) => q && typeof q.x === "number"); })();
                if (!pts.length) { alert("Chưa lấy toạ độ " + label + ". Bấm nút \"Lấy tọa độ\" ở trên trước."); return; }
                if (!window.electronAPI?.clickAtPointSilent) { alert("Bản Menu này chưa có chức năng bấm ngầm."); return; }
                const out = [];
                for (const q of pts) { const r = await window.electronAPI.clickAtPointSilent(q); out.push((r && r.ok ? "OK: " : "LỖI: ") + (r && r.detail)); }
                alert("Thử bấm ngầm " + label + " (con trỏ chuột không di chuyển):\n" + out.join("\n") + "\n\nNếu nút của plugin Auto-Key có nhấn thì dùng được.");
            });
            return b;
        };
        const b1 = mk("btnTestSilentAk1", "🧪 Thử bấm ngầm Auto-Key 1 (dò Key)", "autokey1", "Auto-Key 1 (điểm dò Key)");
        const b2 = mk("btnTestSilentAk2", "🧪 Thử bấm ngầm Auto-Key 2 (Send)", "autokey2", "Auto-Key 2 (Send Auto-Tune)");
        anchor.insertAdjacentElement("afterend", b2);
        anchor.insertAdjacentElement("afterend", b1);
    })();
    setupCaptureButton("btnAutoTuneKey", "autotunekey");
    setupCaptureButton("btnChromatic", "chromatic");
    // Task B/B2 — DAW Action Mapping (Mục V/X): tái dùng ĐÚNG cơ chế setupCaptureButton +
    // coordinateProfiles[selectedDAW] đã có sẵn, chỉ thêm 3 key mới (daw_play/daw_stop/
    // daw_record), không đụng autokey1/autokey2/autotunekey/chromatic (Key/Tone Plugin).
    setupCaptureButton("btnCaptureDawPlay", "daw_play");
    setupCaptureButton("btnCaptureDawStop", "daw_stop");
    setupCaptureButton("btnCaptureDawRecord", "daw_record");
    initMouseControlToggle();
    initDawActionMappingStatus();
    initDawMidiOutputMappingSection();
    initAhkPathSection();

    updateSetupStatus();
    updateSetupProgress();

    /* ================= LAUNCH DAW CÙNG MENU ================= */
    const launchDawCheckbox = document.getElementById("launchDawOnStartup");
    if (launchDawCheckbox) {
        launchDawCheckbox.checked =
            getSetting("launchDAW", false) === true ||
            getSetting("launchDAW") === "true";

        launchDawCheckbox.addEventListener("change", () => {
            saveSetting("launchDAW", launchDawCheckbox.checked);
        });
    }

    /* ================= PRESET ================= */
    document.getElementById("savePresetBtn")?.addEventListener("click", savePreset);
    document.getElementById("loadPresetBtn")?.addEventListener("click", loadPreset);

    /* ================= ĐƯỜNG DẪN DAW ================= */
    // Sửa id cho khớp với setup.html: browseDawBtn / currentDawPath
    // (bản cũ trỏ tới btnSelectDawPath / displayDawPath — không tồn tại nên tính năng này chết hoàn toàn)
    const browseDawBtn = document.getElementById("browseDawBtn");
    const currentDawPath = document.getElementById("currentDawPath");

    if (browseDawBtn) {
        browseDawBtn.addEventListener("click", async () => {
            if (!window.electronAPI?.selectFile) {
                console.warn("electronAPI.selectFile không khả dụng");
                return;
            }

            try {
                const path = await window.electronAPI.selectFile();
                if (path) {
                    setSetting("selectedDAWPath", path);
                    if (currentDawPath) currentDawPath.textContent = path;
                }
            } catch (err) {
                console.error("Chọn đường dẫn DAW lỗi:", err);
            }
        });
    }

    if (currentDawPath) {
        currentDawPath.textContent = getSetting("selectedDAWPath", "❌ Chưa thiết lập");
    }
}

function addConfirmAction(btnId, message) {
    const btn = document.getElementById(btnId);
    if (!btn) {
        return;
    }

    btn.addEventListener("click", () => {
        if (confirm(message)) {
            alert("Đang thực hiện...");
        }
    });
}

// Nút "tự tải file từ Google Drive rồi tự mở trình cài đặt lên"
function setupDownloadInstallButton(btnId, driveUrl, label) {
    const btn = document.getElementById(btnId);
    if (!btn) return;

    btn.addEventListener("click", async () => {
        if (!window.electronAPI?.downloadAndInstall) {
            alert("Chức năng tải & cài đặt chưa khả dụng");
            return;
        }

        if (!confirm(`Tải và cài "${label}"?`)) {
            return;
        }

        const originalText = btn.textContent;
        btn.textContent = "⏳ Đang tải...";
        btn.disabled = true;

        try {
            const result = await window.electronAPI.downloadAndInstall(driveUrl, label);
            if (result.success) {
                alert("Đã tải xong, trình cài đặt đang mở — làm theo hướng dẫn trên màn hình.");
            } else {
                alert("Lỗi: " + result.error);
            }
        } catch (err) {
            console.error(`downloadAndInstall(${label}) lỗi:`, err);
            alert("Có lỗi xảy ra khi tải/cài đặt");
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    });
}

function setupCaptureButton(buttonId, captureName) {
    const btn = document.getElementById(buttonId);
    if (!btn) {
        return;
    }

    btn.addEventListener("click", async () => {
        if (!getSetting("selectedDAW")) {
            alert('Hãy chọn DAW ở mục "Thiết lập AutoMenu" trước — tọa độ được lưu riêng theo từng DAW.');
            return;
        }

        if (!window.electronAPI?.setupCapture) {
            console.warn("electronAPI.setupCapture không khả dụng");
            alert("Không lấy được tọa độ");
            return;
        }

        try {
            const result = await window.electronAPI.setupCapture({ name: captureName });
            setCoordinate(captureName, result);
            updateSetupStatus();
            updateSetupProgress();
            notifySetupChanged();
            alert(`Đã lưu tọa độ "${captureName}" cho ${getSetting("selectedDAW")}`);
        } catch (err) {
            console.error(err);
            alert("Không lấy được tọa độ");
        }
    });
}

/* ================= TASK B/B2 — MOUSE CONTROL ON/OFF + DAW ACTION MAPPING STATUS ================= */
// Mục VI (B2): Mouse Control ON/OFF. Đọc/ghi đúng key "mouseControlEnabled" đã thêm trong
// appSettings.js (mặc định true). CHỈ ảnh hưởng ActionRegistry.executeAction() (Task B) —
// không đụng gì tới clickAtPoint() gốc trong vocalCommandRouter.js (Key/Tone Plugin).
function initMouseControlToggle() {
    const btn = document.getElementById("btnMouseControlToggle");
    const badge = document.getElementById("mouseControlBadge");
    if (!btn || !badge) return;

    function render() {
        const enabled = getSetting("mouseControlEnabled");
        const isOn = enabled === undefined || enabled === null || enabled === "" ? true : !!enabled;
        badge.textContent = isOn ? "ON" : "OFF";
        badge.className = isOn ? "badge badge-live" : "badge badge-unwired";
        btn.textContent = isOn ? "Tắt Mouse Control" : "Bật Mouse Control";
    }

    btn.addEventListener("click", () => {
        const current = getSetting("mouseControlEnabled");
        const isOn = current === undefined || current === null || current === "" ? true : !!current;
        saveSetting("mouseControlEnabled", !isOn);
        render();
        notifySetupChanged();
    });

    render();
}

// Mục V/X (B2): hiển thị trạng thái THẬT (không đoán) của 3 action DAW_PLAY/STOP/RECORD cho
// DAW đang chọn — đọc trực tiếp coordinateProfiles + dawMidiOutMappings qua getSetting/
// getCoordinate đã có sẵn, không cần nạp actionRegistry.js vào cửa sổ Setup (tránh 2
// dispatcher MIDI song song — đúng cảnh báo Mục XI).
//
// S8/S9/S11 — MỞ RỘNG (không thay kiến trúc trên): thêm UI thật cho dawMidiOutMappings +
// bảng Mapping Overview đầy đủ 4 cột (MIDI Input / MIDI Output / Mouse Coordinate / Action
// Status). VẪN giữ quyết định KHÔNG load actionRegistry.js vào Setup — mọi logic Action
// Status ở đây được lặp lại NGUYÊN VĂN theo đúng thứ tự ưu tiên của getActionStatus() (MIDI
// output trước, rồi mouse coordinate, rồi NOT_CONFIGURED) và ĐÚNG 5 giá trị enum ACTION_STATUS
// (SUCCESS/NOT_CONFIGURED/NO_DEVICE/MOUSE_DISABLED/ERROR) — không tự bịa giá trị mới.

const DAW_MIDI_ACTIONS = [
    { action: "DAW_PLAY", label: "PLAY", coordKey: "daw_play", midiInputAction: "daw:play" },
    { action: "DAW_STOP", label: "STOP", coordKey: "daw_stop", midiInputAction: "daw:stop" },
    { action: "DAW_RECORD", label: "RECORD", coordKey: "daw_record", midiInputAction: "daw:record" },
    // MIDI-MASTER-01 / MENU-CONTROL-01 — mở rộng để nút Menu (renderer.js) có nơi thật để cấu
    // hình MIDI Output, TÁI SỬ DỤNG nguyên vẹn cơ chế setDawMidiOutMapping()/executeAction() đã
    // có, không tạo UI/schema thứ hai. Các action này chỉ dùng theo chiều OUTPUT (bấm nút Menu ->
    // gửi MIDI) — không có coordKey (chưa có cơ chế capture toạ độ chuột riêng cho nhóm này) và
    // không có midiInputAction (không phải nút nhận lệnh TỪ controller MIDI, đúng bản chất nút
    // Menu bấm tay) — cả 2 field để undefined, initDawMidiOutputMappingSection()/
    // renderMappingOverview() đã tự xử lý an toàn khi thiếu (đã kiểm tra: getCoordinate(undefined)
    // trả "" , .find(m => m.action === undefined) không khớp gì — không throw).
    { action: "PRESET_NORM", label: "PRESET NORM" },
    { action: "PRESET_LOFI", label: "PRESET LOFI" },
    { action: "PRESET_RAP", label: "PRESET RAP" },
    { action: "PRESET_REMIX", label: "PRESET REMIX" },
    // TASK A95 — REMIX bật 2 plugin Group Mic (mỗi plugin 1 CC riêng, kiểu bypass: 0 = plugin BẬT, 127 = TẮT). Mặc định kênh 15 CC 92/93.
    { action: "REMIX_PLUGIN_1", label: "REMIX — plugin Group Mic 1 (bypass: 0 = bật, 127 = tắt)" },
    { action: "REMIX_PLUGIN_2", label: "REMIX — plugin Group Mic 2 (bypass: 0 = bật, 127 = tắt)" },
    { action: "PRESET_TUNE_OFF", label: "PRESET TUNE OFF" },
    { action: "CLAP", label: "CLAP" },
    { action: "LAUGH", label: "LAUGH" },
    { action: "MONITOR_MIC1", label: "MONITOR MIC1" },
    { action: "MONITOR_MIC2", label: "MONITOR MIC2" },
    { action: "MONITOR_FX", label: "MONITOR FX" },
    // TASK B6 — Beat (input music level) và Master (final DAW output level) là 2 mapping
    // ĐỘC LẬP hoàn toàn — 2 dòng riêng, không gộp, đúng yêu cầu "phải có khả năng cấu hình
    // hai mapping độc lập". Không tự đặt CC — trống mặc định như mọi action khác ở đây.
    { action: "BEAT_INPUT_VOLUME", label: "BEAT INPUT VOLUME" },
    { action: "MASTER_OUTPUT_VOLUME", label: "MASTER OUTPUT VOLUME" },
    // MIC-VOLUME-KNOB-01 — âm lượng track Mic / Không Dây (núm hiện khi bấm chuột phải vào nút MIC 1 / MIC 2). Trống mặc định.
    { action: "MIC1_VOLUME", label: "MIC 1 VOLUME (fader Mic)" },
    { action: "MIC2_VOLUME", label: "MIC 2 VOLUME (fader Không Dây)" },
    // FX-BUS-KNOB-01 — Knob FX điều khiển volume 4 bus hiệu ứng (fader từng bus). Trống mặc định; điền nhanh bằng bộ "FX BUS VOLUME gợi ý".
    { action: "FX_BUS_DELAY_VOLUME", label: "FX BUS DELAY VOLUME (fader bus Delay)" },
    { action: "FX_BUS_VERB_SHORT_VOLUME", label: "FX BUS VERB NGẮN VOLUME (fader bus Verb ngắn)" },
    { action: "FX_BUS_VERB_LONG_VOLUME", label: "FX BUS VERB DÀI VOLUME (fader bus Verb dài)" },
    { action: "FX_BUS_COM_VERB_VOLUME", label: "FX BUS COM VERB VOLUME (fader bus Com Verb)" },
    // KEY-SCALE-CC-01 — CC chọn Scale Auto-Tune (gửi kèm mỗi lần đổi Key). Trống mặc định; điền nhanh bằng bộ "SCALE gợi ý".
    { action: "KEY_SCALE_MAJOR", label: "KEY SCALE MAJOR (Auto-Tune)" },
    { action: "KEY_SCALE_MINOR", label: "KEY SCALE MINOR (Auto-Tune)" },
    // KEY-ROOT-CC-01 — CC Key gốc Auto-Tune (giá trị CC do Menu tự tính theo nốt 0–11; cột Giá trị ở đây bị bỏ qua).
    { action: "KEY_ROOT", label: "KEY ROOT (Auto-Tune)" },
    // TASK A93 — Auto-Tune MIC 2 có CC riêng (mặc định kênh 15: CC 32 Scale, CC 33 Key gốc). Điền nhanh bằng bộ "KEY + SCALE gợi ý".
    { action: "KEY_SCALE_MAJOR_MIC2", label: "KEY SCALE MAJOR (Auto-Tune MIC 2)" },
    { action: "KEY_SCALE_MINOR_MIC2", label: "KEY SCALE MINOR (Auto-Tune MIC 2)" },
    { action: "KEY_ROOT_MIC2", label: "KEY ROOT (Auto-Tune MIC 2)" },
    // TASK A94 — Auto-Tune thứ 3 / thứ 4 (CC riêng kênh 15: 34-35 và 36-37).
    { action: "KEY_SCALE_MAJOR_AT3", label: "KEY SCALE MAJOR (Auto-Tune 3)" },
    { action: "KEY_SCALE_MINOR_AT3", label: "KEY SCALE MINOR (Auto-Tune 3)" },
    { action: "KEY_ROOT_AT3", label: "KEY ROOT (Auto-Tune 3)" },
    { action: "KEY_SCALE_MAJOR_AT4", label: "KEY SCALE MAJOR (Auto-Tune 4)" },
    { action: "KEY_SCALE_MINOR_AT4", label: "KEY SCALE MINOR (Auto-Tune 4)" },
    { action: "KEY_ROOT_AT4", label: "KEY ROOT (Auto-Tune 4)" },
    // TASK B12 — mở rộng thêm 3 action mới nối ở B12 (musicBtn + Retune×2), tái dùng nguyên
    // vẹn UI/schema đã có, không tạo cơ chế cấu hình thứ hai.
    { action: "MONITOR_BEAT_TOGGLE", label: "MONITOR BEAT" },
    { action: "RETUNE_SPEED_MIC1", label: "RETUNE SPEED MIC1" },
    { action: "RETUNE_SPEED_MIC2", label: "RETUNE SPEED MIC2" },
    // TASK AI-FX-01 — 2 Send do nút FX quản lý (Auto theo nhạc nền). Không có CC mặc định.
    { action: "FX_SEND_REVERB", label: "FX SEND REVERB" },
    { action: "FX_SEND_DELAY", label: "FX SEND DELAY" },
    // MIDI-DAW-CONTROL-01 — TÁM lệnh ON/OFF đặt trạng thái đích (Studio One 8). Mỗi hàng một mapping RIÊNG, không mặc định.
    // Khi đã lưu ÍT NHẤT một chiều (ON hoặc OFF) cho một nút, nút đó dùng chế độ "đặt đích danh" và KHÔNG còn gửi lệnh toggle cũ.
    { action: "MUSIC_ON", label: "MUSIC ON (Monitor Beat bật)" },
    { action: "MUSIC_OFF", label: "MUSIC OFF (Monitor Beat tắt)" },
    { action: "MIC1_ON", label: "MIC 1 ON (Monitor Mic bật)" },
    { action: "MIC1_OFF", label: "MIC 1 OFF (Monitor Mic tắt)" },
    { action: "MIC2_ON", label: "MIC 2 ON (Monitor Không Dây bật)" },
    { action: "MIC2_OFF", label: "MIC 2 OFF (Monitor Không Dây tắt)" },
    { action: "FX_ON", label: "FX ON (bỏ Mute 4 bus)" },
    { action: "FX_OFF", label: "FX OFF (Mute 4 bus)" },
    // FX-SENDS-01 — nút FX gửi THÊM 6 CC (kênh 15, CC 40..45; 127 = bật, 0 = tắt) cho 6 nút nguồn của hộp Sends trong Studio One. Lệnh FX_ON/FX_OFF cũ ở trên giữ NGUYÊN.
    { action: "INSERTS_MIC1", label: "INSERTS Mic 1 — nút Activate All của cụm Inserts Mic 1 (127 = bật, 0 = tắt)" },
    { action: "INSERTS_MIC2", label: "INSERTS Mic 2 — nút Activate All của cụm Inserts Mic 2 (127 = bật, 0 = tắt)" },
    { action: "INSERTS_ALL", label: "INSERTS (ô tích ở thẻ FX) — Activate All (127 = bật, 0 = tắt)" },
    { action: "FX_SENDS_1", label: "FX → SENDS 1 Verb ngắn (nút nguồn Send; gửi kèm FX ON/OFF)" },
    { action: "FX_SENDS_2", label: "FX → SENDS 2 Verb dài (nút nguồn Send; gửi kèm FX ON/OFF)" },
    { action: "FX_SENDS_3", label: "FX → SENDS 3 Main (nút nguồn Send; gửi kèm FX ON/OFF)" },
    { action: "FX_SENDS_4", label: "FX → SENDS 4 Delay (nút nguồn Send; gửi kèm FX ON/OFF)" },
    { action: "FX_SENDS_5", label: "FX → SENDS 5 Com Verb (nút nguồn Send; gửi kèm FX ON/OFF)" },
    { action: "FX_SENDS_6", label: "FX → SENDS 6 None (nút nguồn Send; gửi kèm FX ON/OFF)" },
    // TASK A79 — nút TUNE OFF: bypass Auto-Tune cả 2 mic (ON = bypass bật, OFF = bypass tắt). Trống mặc định, tự MIDI Learn.
    // 1 CC DUY NHẤT cho nút TUNE ON/OFF: Menu tự gửi giá trị 127 (nút thành TUNE OFF = bypass BẬT) hoặc 0 (về TUNE ON = bypass TẮT).
    { action: "TUNE_BYPASS", label: "TUNE ON/OFF — BYPASS Auto-Tune 1 (127 = bypass bật, 0 = tắt)" },
    { action: "TUNE_BYPASS_2", label: "TUNE ON/OFF — BYPASS Auto-Tune 2 (nút TUNE gửi cả 4)" },
    { action: "TUNE_BYPASS_3", label: "TUNE ON/OFF — BYPASS Auto-Tune 3 (nút TUNE gửi cả 4)" },
    { action: "TUNE_BYPASS_4", label: "TUNE ON/OFF — BYPASS Auto-Tune 4 (nút TUNE gửi cả 4)" },
    // TASK A94 — nút LOFI: ON/OFF độc lập, kết hợp được với NORM/RAP/REMIX. 1 CC kiểu bypass: 0 = LOFI bật (nút sáng), 127 = LOFI tắt (mặc định kênh 16 CC 118 / Cubase 119).
    { action: "LOFI_STATE", label: "LOFI ON/OFF kiểu bypass (nút sáng = LOFI bật = gửi 0; tắt = gửi 127) — kết hợp với preset khác" },
    // BE-BTN-01 — nút BÈ = Harmony Player của Auto-Tune: ON/OFF độc lập (sáng = bật = gửi 0; tắt = gửi 127). Mặc định kênh 15 CC 104.
    { action: "BE_STATE", label: "BÈ = Harmony Player Auto-Tune ON/OFF (nút sáng = bật = gửi 0; tắt = gửi 127) — kênh 15 CC 104" },
    // BE-MULTI-01 — nút BÈ gửi cả Auto-Tune 2/3/4 (giống nút TUNE): mỗi Auto-Tune 1 CC riêng, mặc định kênh 15 CC 105/106/107.
    { action: "BE_STATE_2", label: "BÈ ON/OFF — Harmony Player Auto-Tune 2 (nút BÈ gửi cả 4) — kênh 15 CC 105" },
    { action: "BE_STATE_3", label: "BÈ ON/OFF — Harmony Player Auto-Tune 3 (nút BÈ gửi cả 4) — kênh 15 CC 106" },
    { action: "BE_STATE_4", label: "BÈ ON/OFF — Harmony Player Auto-Tune 4 (nút BÈ gửi cả 4) — kênh 15 CC 107" },
    // TASK A96 — popup chuột phải MUSIC: nút AUDIO CHILL (sáng = bật = 127, tắt = 0) và knob AUDIO CHILL (CC 0..127). Mặc định kênh 15 CC 94 / 95.
    { action: "AUDIO_CHILL_STATE", label: "AUDIO CHILL — nút ON/OFF kiểu bypass (nút sáng = bật = gửi 0; tắt = gửi 127)" },
    { action: "AUDIO_CHILL_KNOB", label: "AUDIO CHILL — knob điều khiển 1 VST (CC 0..127)" },
    // AUTOKEY-MIDI-01 — chế độ "Tự dò bằng tay" (Auto-Key): MIDI thay cho bấm chuột. Mặc định kênh 15 CC 102 / 103, giá trị 127.
    { action: "AUTOKEY_DETECT", label: "AUTO-KEY — bấm điểm DÒ Key của plugin (kênh 15 CC 102, 127)" },
    { action: "AUTOKEY_SEND", label: "AUTO-KEY — bấm SEND sang Auto-Tune (kênh 15 CC 103, 127)" },
    // MENU-FIX-02 — TUỲ CHỌN: lệnh CHỌN TRACK (macro chỉ "Find Track") gửi TRƯỚC lệnh ON/OFF tương ứng để Monitor không đảo nhầm track cũ.
    { action: "MUSIC_SELECT", label: "MUSIC CHỌN TRACK (Find Track Beat — gửi trước ON/OFF)" },
    { action: "MIC1_SELECT", label: "MIC 1 CHỌN TRACK (Find Track Mic — gửi trước ON/OFF)" },
    { action: "MIC2_SELECT", label: "MIC 2 CHỌN TRACK (Find Track Không Dây — gửi trước ON/OFF)" },
];

// MIDI-DAW-CONTROL-01 — bộ CC GỢI Ý (kênh 16, giá trị 127) khớp 8 macro LIVE_* của LIVE-MIDI-FSP8-02.
// Đây là bộ thử nghiệm, KHÔNG tự áp dụng: chỉ được lưu khi người dùng bấm nút và xác nhận.
const DAW_STATE_SUGGESTED = Object.freeze({
    MUSIC_ON: 102, MUSIC_OFF: 103, MIC1_ON: 104, MIC1_OFF: 105, MIC2_ON: 106, MIC2_OFF: 107, FX_ON: 108, FX_OFF: 109,
});
const DAW_STATE_ACTION_SET = new Set(Object.keys(DAW_STATE_SUGGESTED));
const DAW_STATE_SUGGESTED_CHANNEL = 16;
const DAW_STATE_SUGGESTED_VALUE = 127;

// Hai action ON/OFF (hoặc bất kỳ cặp nào trong 8) KHÔNG được trùng cùng kind+channel+number — trùng sẽ làm Studio One chạy nhầm macro.
function findDawStateMappingConflict(action, mapping) {
    for (const other of DAW_STATE_ACTION_SET) {
        if (other === action) continue;
        const m = getDawMidiOutMapping(other);
        if (m && m.kind === mapping.kind && Number(m.channel) === Number(mapping.channel) && Number(m.number) === Number(mapping.number)) return other;
    }
    return null;
}

// MENU-KNOB-MIDI-COMPLETION-01 — 4 Knob MIDI + 8 lệnh LIVE ON/OFF là nhóm "bảo vệ": một CC/Note (cùng kind+kênh+số) KHÔNG được dùng chung giữa
// một trong 12 action này và BẤT KỲ action khác đã lưu (nếu không, một cú xoay Knob có thể kích hoạt macro hoặc ngược lại).
// Chỉ kiểm lúc LƯU mapping mới; không đổi/ghi đè mapping đã lưu, không đổi định dạng lưu.
const KNOB_MIDI_ACTION_SET = new Set(["BEAT_INPUT_VOLUME", "MASTER_OUTPUT_VOLUME", "RETUNE_SPEED_MIC1", "RETUNE_SPEED_MIC2", "MIC1_VOLUME", "MIC2_VOLUME", "FX_BUS_DELAY_VOLUME", "FX_BUS_VERB_SHORT_VOLUME", "FX_BUS_VERB_LONG_VOLUME", "FX_BUS_COM_VERB_VOLUME", "KEY_SCALE_MAJOR", "KEY_SCALE_MINOR", "KEY_ROOT"]);
const DAW_SELECT_ACTION_SET = new Set(["MUSIC_SELECT", "MIC1_SELECT", "MIC2_SELECT"]); // MENU-FIX-02
const MIDI_CONFLICT_GUARD_SET = new Set([...DAW_STATE_ACTION_SET, ...KNOB_MIDI_ACTION_SET, ...DAW_SELECT_ACTION_SET, "TUNE_BYPASS", "TUNE_BYPASS_2", "TUNE_BYPASS_3", "TUNE_BYPASS_4", "LOFI_STATE", "REMIX_PLUGIN_1", "REMIX_PLUGIN_2", "AUDIO_CHILL_STATE", "AUDIO_CHILL_KNOB"]); // A82: lệnh bypass Auto-Tune cũng là nhóm bảo vệ (không trùng CC)
MIDI_CONFLICT_GUARD_SET.add("BE_STATE"); // BE-BTN-01: nút BÈ cũng thuộc nhóm bảo vệ trùng CC
["BE_STATE_2", "BE_STATE_3", "BE_STATE_4"].forEach((a) => MIDI_CONFLICT_GUARD_SET.add(a)); // BE-MULTI-01
["INSERTS_MIC1", "INSERTS_MIC2", "INSERTS_ALL"].forEach((a) => MIDI_CONFLICT_GUARD_SET.add(a)); // INSERTS-01
["FX_SENDS_1", "FX_SENDS_2", "FX_SENDS_3", "FX_SENDS_4", "FX_SENDS_5", "FX_SENDS_6"].forEach((a) => MIDI_CONFLICT_GUARD_SET.add(a)); // FX-SENDS-01: 6 CC Sends cũng thuộc nhóm bảo vệ trùng CC
function findMidiOutMappingConflict(action, mapping) {
    for (const { action: other } of DAW_MIDI_ACTIONS) {
        if (other === action) continue;
        const m = getDawMidiOutMapping(other);
        if (m && m.kind === mapping.kind && Number(m.channel) === Number(mapping.channel) && Number(m.number) === Number(mapping.number)
            && !(typeof KEY_SCALE_SHARED_SET !== "undefined" && KEY_SCALE_SHARED_SET.has(action) && KEY_SCALE_SHARED_SET.has(other) && midiClashKey(action, mapping) !== midiClashKey(other, m))) return other;
    }
    return null;
}

function isMouseControlEnabledLocal() {
    const v = getSetting("mouseControlEnabled");
    return v === undefined || v === null || v === "" ? true : !!v;
}

// Đúng schema actionRegistry.js: dawMidiOutMappings[daw][action] = {kind, channel, number, value|velocity, source}
function getDawMidiOutMapping(action) {
    const daw = getSetting("selectedDAW");
    if (!daw) return null;
    const all = getSetting("dawMidiOutMappings") || {};
    if (all[daw] && all[daw][action]) return all[daw][action];
    // C63 — CUBASE (MIDI Remote "loopMIDI Port", kênh 1): bảng CC lấy từ file .midiremote thật của người dùng (Ảnh/PDL TOOL AI S1) + MAPPING.png.
    // Đứng TRƯỚC các preset mặc định bên dưới; mapping người dùng đã lưu vẫn thắng (dòng trên). Cột: [CC, value]. Chưa chạy thật trên Cubase = UNVERIFIED.
    if (/^cubase/i.test(String(daw).trim())) {
        const CUBASE_C63 = { BEAT_INPUT_VOLUME: [4, 127], MIC1_VOLUME: [5, 127], FX_BUS_DELAY_VOLUME: [1, 127], FX_BUS_VERB_LONG_VOLUME: [2, 127], FX_BUS_VERB_SHORT_VOLUME: [3, 127], FX_BUS_COM_VERB_VOLUME: [11, 127], RETUNE_SPEED_MIC1: [17, 127],
            KEY_ROOT: [15, 0], KEY_SCALE_MAJOR: [16, 0], KEY_SCALE_MINOR: [16, 5], LOFI_STATE: [20, 127], REMIX_PLUGIN_1: [21, 0], BE_STATE: [14, 127], TUNE_BYPASS: [22, 127], MIC1_ON: [24, 0], MIC1_OFF: [24, 127] };
        if (Object.prototype.hasOwnProperty.call(CUBASE_C63, action)) return { kind: "cc", channel: 1, number: CUBASE_C63[action][0], value: CUBASE_C63[action][1], source: "DEFAULT_PRESET" };
    }
    // C65 — CUBASE bổ sung ĐỦ nút như bộ Studio One, đặt ở KÊNH 2 (CC 20–61, bỏ CC 32/38) để không đụng 16 CC kênh 1 của file MIDI Remote (C63).
    // Cubase CHƯA có núm cho các CC này: phải thêm núm trong MIDI Remote (kênh 2) rồi gán. Chưa chạy thật trên Cubase = UNVERIFIED.
    if (/^cubase/i.test(String(daw).trim())) {
        const CUBASE_C65 = {
            MASTER_OUTPUT_VOLUME: [20, 127], RETUNE_SPEED_MIC2: [21, 127], MIC2_VOLUME: [22, 127], MUSIC_ON: [23, 127], MUSIC_OFF: [24, 127], MIC2_ON: [25, 127],
            MIC2_OFF: [26, 127], FX_ON: [27, 127], FX_OFF: [28, 127], MUSIC_SELECT: [29, 127], MIC1_SELECT: [30, 127], MIC2_SELECT: [31, 127],
            TUNE_BYPASS_2: [33, 127], TUNE_BYPASS_3: [34, 127], TUNE_BYPASS_4: [35, 127], BE_STATE_2: [36, 127], BE_STATE_3: [37, 127], BE_STATE_4: [39, 127],
            PRESET_NORM: [40, 127], PRESET_LOFI: [41, 127], PRESET_RAP: [42, 127], PRESET_REMIX: [43, 127], REMIX_PLUGIN_2: [44, 0], FX_SENDS_1: [45, 127],
            FX_SENDS_2: [46, 127], FX_SENDS_3: [47, 127], FX_SENDS_4: [48, 127], FX_SENDS_5: [49, 127], FX_SENDS_6: [50, 127], INSERTS_MIC1: [51, 127],
            INSERTS_MIC2: [52, 127], INSERTS_ALL: [53, 127], AUTOKEY_DETECT: [54, 127], AUTOKEY_SEND: [55, 127], KEY_SCALE_MAJOR_MIC2: [56, 0], KEY_SCALE_MINOR_MIC2: [56, 5],
            KEY_ROOT_MIC2: [57, 0], KEY_SCALE_MAJOR_AT3: [58, 0], KEY_SCALE_MINOR_AT3: [58, 5], KEY_ROOT_AT3: [59, 0], KEY_SCALE_MAJOR_AT4: [60, 0], KEY_SCALE_MINOR_AT4: [60, 5],
            KEY_ROOT_AT4: [61, 0], AUDIO_CHILL_STATE: [62, 127], AUDIO_CHILL_KNOB: [63, 64] };
        if (Object.prototype.hasOwnProperty.call(CUBASE_C65, action)) return { kind: "cc", channel: 2, number: CUBASE_C65[action][0], value: CUBASE_C65[action][1], source: "DEFAULT_PRESET" };
    }
    // TASK A81 — preset MIDI mặc định cho nút TUNE (khớp getDefaultPresetMapping() ở actionRegistry.js): Setup hiển thị đúng thứ Menu sẽ gửi.
    if (action === "TUNE_BYPASS") {
        const cubase = /^cubase/i.test(String(daw).trim());
        return { kind: "cc", channel: 16, number: cubase ? 118 : 113, value: 127, source: "DEFAULT_PRESET" };
    }
    if (/^REMIX_PLUGIN_[12]$/.test(String(action))) { // A95 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: 91 + Number(String(action).slice(-1)), value: 0, source: "DEFAULT_PRESET" };
    }
    if ((action === "PRESET_NORM" || action === "PRESET_RAP" || action === "PRESET_REMIX") && !/^cubase/i.test(String(daw).trim())) { // A95
        return { kind: "cc", channel: 16, number: action === "PRESET_NORM" ? 114 : (action === "PRESET_RAP" ? 116 : 117), value: 127, source: "DEFAULT_PRESET" };
    }
    if (/^TUNE_BYPASS_[234]$/.test(String(action))) { // A94 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: 87 + Number(String(action).slice(-1)), value: 127, source: "DEFAULT_PRESET" };
    }
    if (/^KEY_(SCALE_MAJOR|SCALE_MINOR|ROOT)_AT[34]$/.test(String(action)) && !/^cubase/i.test(String(daw).trim())) { // A94 — khớp getMidiOutMapping() ở actionRegistry.js
        const base = /_AT3$/.test(action) ? 34 : 36;
        return { kind: "cc", channel: 15, number: /^KEY_ROOT_/.test(action) ? base + 1 : base, value: /SCALE_MINOR/.test(action) ? 5 : 0, source: "DEFAULT_PRESET" };
    }
    if (action === "INSERTS_MIC1" || action === "INSERTS_MIC2" || action === "INSERTS_ALL") { // INSERTS-01 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: action === "INSERTS_MIC1" ? 46 : action === "INSERTS_MIC2" ? 47 : 48, value: 127, source: "DEFAULT_PRESET" };
    }
    if (/^FX_SENDS_[1-6]$/.test(String(action)) && !/^cubase/i.test(String(daw).trim())) { // FX-SENDS-01 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: 39 + Number(String(action).slice(-1)), value: 127, source: "DEFAULT_PRESET" };
    }
    if (action === "AUTOKEY_DETECT" || action === "AUTOKEY_SEND") { // AUTOKEY-MIDI-01 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: action === "AUTOKEY_DETECT" ? 102 : 103, value: 127, source: "DEFAULT_PRESET" };
    }
    if (action === "AUDIO_CHILL_STATE" || action === "AUDIO_CHILL_KNOB") { // A96 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: action === "AUDIO_CHILL_STATE" ? 94 : 95, value: action === "AUDIO_CHILL_STATE" ? 127 : 64, source: "DEFAULT_PRESET" };
    }
    if (action === "BE_STATE") { // BE-BTN-01 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: 104, value: 127, source: "DEFAULT_PRESET" };
    }
    if (/^BE_STATE_[234]$/.test(String(action)) && !/^cubase/i.test(String(daw).trim())) { // BE-MULTI-01 — khớp getMidiOutMapping() ở actionRegistry.js
        return { kind: "cc", channel: 15, number: 103 + Number(String(action).slice(-1)), value: 127, source: "DEFAULT_PRESET" };
    }
    { // FX-BUS-CC-02 — khớp getMidiOutMapping() ở actionRegistry.js
        const FXB = { FX_BUS_COM_VERB_VOLUME: 28, FX_BUS_VERB_LONG_VOLUME: 29, FX_BUS_VERB_SHORT_VOLUME: 30, FX_BUS_DELAY_VOLUME: 31 };
        if (Object.prototype.hasOwnProperty.call(FXB, action) && !/^cubase/i.test(String(daw).trim())) return { kind: "cc", channel: 15, number: FXB[action], value: 127, source: "DEFAULT_PRESET" };
    }
    if (action === "LOFI_STATE") { // A94 — khớp getMidiOutMapping() ở actionRegistry.js
        const cubase = /^cubase/i.test(String(daw).trim());
        return { kind: "cc", channel: 16, number: cubase ? 119 : 118, value: 127, source: "DEFAULT_PRESET" };
    }
    return null;
}
function setDawMidiOutMapping(action, mapping) {
    const daw = getSetting("selectedDAW");
    if (!daw) return false;
    const all = getSetting("dawMidiOutMappings") || {};
    if (!all[daw]) all[daw] = {};
    all[daw][action] = mapping ? { ...mapping, source: "USER_DEFINED" } : null;
    setSetting("dawMidiOutMappings", all);
    return true;
}

// DAW-SPECIFIC-MIDI-QUICK-FILL-01 — bộ CC "điền nhanh" THEO TỪNG DAW. Dữ liệu thuần (dễ thêm DAW/phiên bản mới), chỉ ghi vào
// dawMidiOutMappings[DAW đang chọn] khi người dùng bấm nút + xác nhận. Không gửi MIDI, không tự áp dụng lúc mở app/đổi DAW.
const DAW_QF_S1_LIVE = Object.freeze({
    MUSIC_ON: 102, MUSIC_OFF: 103, MIC1_ON: 104, MIC1_OFF: 105, MIC2_ON: 106, MIC2_OFF: 107, FX_ON: 108, FX_OFF: 109,
});
// KEY-SCALE-CC-02 — Scale Auto-Tune là DANH SÁCH 29 mục điều khiển bằng 1 CC: Major/Minor dùng CHUNG CC, khác GIÁ TRỊ.
// Chỉ 2 action này được phép trùng CC/Note (khi khác giá trị); mọi action khác vẫn phải có CC riêng.
const KEY_SCALE_SHARED_SET = new Set(["MIC1_ON", "MIC1_OFF", "KEY_SCALE_MAJOR", "KEY_SCALE_MINOR", "KEY_SCALE_MAJOR_MIC2", "KEY_SCALE_MINOR_MIC2", "KEY_SCALE_MAJOR_AT3", "KEY_SCALE_MINOR_AT3", "KEY_SCALE_MAJOR_AT4", "KEY_SCALE_MINOR_AT4"]); // A93/A94: Major/Minor của mỗi Auto-Tune dùng chung 1 CC (mic 2: 32, AT3: 34, AT4: 36)
function midiClashKey(action, m) {
    const base = `${m.kind}|${Number(m.channel)}|${Number(m.number)}`;
    return KEY_SCALE_SHARED_SET.has(action) ? `${base}|v${Number(m.kind === "note" ? m.velocity : m.value)}` : base;
}
function dawQfMake(channel, value, numbers) {
    const o = {};
    for (const [a, n] of Object.entries(numbers)) o[a] = Object.freeze({ kind: "cc", channel, number: n, value });
    return Object.freeze(o);
}
const DAW_MIDI_PROFILES = Object.freeze({
    "studio-one": Object.freeze({
        id: "studio-one",
        name: "Studio One / Fender Studio Pro",
        quickFillLabel: "Fender Studio Pro 8 MIDI", // QUICKFILL-ALL-01: có nhãn này => chỉ hiện 1 nút điền toàn bộ (gộp mọi bộ CC)
        match: /^(studio one|studio pro|fender)/i,
        origin: "Bộ CC gợi ý của AUTO_MENU_AI (LIVE-MIDI-FSP8-02 / MENU-KNOB-MIDI-COMPLETION-01). Cần gán CC vào macro/fader trong Control Surface (MIDI Learn).",
        versionStatus: Object.freeze({
            "studio pro 8": "DAW nền của project; CC Knob CHƯA kiểm chứng gán trong DAW",
            "studio one 5": "UNVERIFIED (cùng bộ CC với Studio One 6/7; chưa có bằng chứng riêng cho bản 5)",
        }),
        defaultStatus: "UNVERIFIED (cùng bộ CC với Studio Pro 8; chưa kiểm chứng gán Knob trong DAW)",
        bundles: Object.freeze({
            live: Object.freeze({ title: "LIVE ON/OFF", count: 8, mappings: dawQfMake(16, 127, DAW_QF_S1_LIVE) }),
            knob: Object.freeze({ title: "KNOB", count: 4, mappings: dawQfMake(15, 127, { BEAT_INPUT_VOLUME: 20, MASTER_OUTPUT_VOLUME: 21, RETUNE_SPEED_MIC1: 22, RETUNE_SPEED_MIC2: 23 }) }),
            select: Object.freeze({ title: "CHỌN TRACK", count: 3, mappings: dawQfMake(16, 127, { MUSIC_SELECT: 110, MIC1_SELECT: 111, MIC2_SELECT: 112 }) }),
            // MIC-VOLUME-KNOB-01 — 2 CC âm lượng Mic, kênh 15 như bộ KNOB, không trùng CC 20–23 (Knob) và 102–112 (LIVE/CHỌN TRACK).
            // TASK A82 — 1 CC Bypass Auto-Tune (nút TUNE ON/OFF: 127 = bypass bật, 0 = tắt), kênh 16 như LIVE, CC 113 (không trùng 102–112).
            tune: Object.freeze({ title: "TUNE BYPASS", count: 4, mappings: Object.freeze({ ...dawQfMake(16, 127, { TUNE_BYPASS: 113 }), TUNE_BYPASS_2: Object.freeze({ kind: "cc", channel: 15, number: 89, value: 127 }),
                TUNE_BYPASS_3: Object.freeze({ kind: "cc", channel: 15, number: 90, value: 127 }),
                TUNE_BYPASS_4: Object.freeze({ kind: "cc", channel: 15, number: 91, value: 127 }) }) }),
            lofi: Object.freeze({ title: "LOFI ON/OFF", count: 1, mappings: dawQfMake(16, 127, { LOFI_STATE: 118 }) }), // A94
            be: Object.freeze({ title: "BÈ ON/OFF", count: 4, mappings: dawQfMake(15, 127, { BE_STATE: 104, BE_STATE_2: 105, BE_STATE_3: 106, BE_STATE_4: 107 }) }), // BE-BTN-01 + BE-MULTI-01 (Auto-Tune 2/3/4)
            // PRESET-CC-01 — 4 CC (kênh 16, giá trị 127) cho 4 nút Preset NORM/LOFI/RAP/REMIX: mỗi nút gửi 1 CC riêng; trong Studio Pro gán từng CC vào macro/preset
            // (bật-tắt plugin hoặc đặt thông số cài sẵn). Dùng CC 114–117: không trùng LIVE 102–109, CHỌN TRACK 110–112, TUNE 113; tránh CC 120–127 (lệnh hệ thống MIDI).
            preset: Object.freeze({ title: "PRESET NORM/LOFI/RAP/REMIX", count: 6, mappings: Object.freeze({ ...dawQfMake(16, 127, { PRESET_NORM: 114, PRESET_LOFI: 115, PRESET_RAP: 116, PRESET_REMIX: 117 }), REMIX_PLUGIN_1: Object.freeze({ kind: "cc", channel: 15, number: 92, value: 0 }), REMIX_PLUGIN_2: Object.freeze({ kind: "cc", channel: 15, number: 93, value: 0 }) }) }), // A95: +2 CC plugin REMIX (kênh 15)
            micvol: Object.freeze({ title: "MIC VOLUME", count: 2, mappings: dawQfMake(15, 127, { MIC1_VOLUME: 24, MIC2_VOLUME: 25 }) }),
            // FX-BUS-KNOB-01 — 4 CC (kênh 15) cho fader 4 bus hiệu ứng, không trùng CC 20–27 (Knob/Mic/Scale/Root) và 102–113 (LIVE/CHỌN TRACK/TUNE).
            fxbus: Object.freeze({ title: "FX BUS VOLUME", count: 4, mappings: dawQfMake(15, 127, { FX_BUS_COM_VERB_VOLUME: 28, FX_BUS_VERB_LONG_VOLUME: 29, FX_BUS_VERB_SHORT_VOLUME: 30, FX_BUS_DELAY_VOLUME: 31 }) }), // FX-BUS-CC-01: khớp Studio One thật (CC28 Com Verb · CC29 Verb dài · CC30 Verb ngắn · CC31 Delay)
            // FX-SENDS-01 — 6 CC (kênh 15, CC 40..45) cho 6 nút nguồn Send; nút FX gửi kèm FX ON/OFF (giá trị 127 = bật, 0 = tắt do Menu tự quyết). Không trùng 20–37, 85–95, 102–104.
            fxsends: Object.freeze({ title: "FX → SENDS (6 nút nguồn)", count: 6, mappings: dawQfMake(15, 127, { FX_SENDS_1: 40, FX_SENDS_2: 41, FX_SENDS_3: 42, FX_SENDS_4: 43, FX_SENDS_5: 44, FX_SENDS_6: 45 }) }),
            // INSERTS-01 — 3 CC (kênh 15, CC 46 Mic 1 / 47 Mic 2 / 48 ô Inserts chung) gán vào nút "Activate All" của cụm Inserts trong Control Link.
            inserts: Object.freeze({ title: "INSERTS (Mic 1, Mic 2, chung)", count: 3, mappings: dawQfMake(15, 127, { INSERTS_MIC1: 46, INSERTS_MIC2: 47, INSERTS_ALL: 48 }) }),
            // AUTOKEY-MIDI-02 — 2 CC (kênh 15, CC 102 dò Key / 103 Send Auto-Tune) để chế độ Auto-Key chạy bằng MIDI, KHÔNG chiếm chuột; gán 2 nút của plugin Auto-Key trong Control Link.
            autokey: Object.freeze({ title: "AUTO-KEY (dò Key + Send)", count: 2, mappings: dawQfMake(15, 127, { AUTOKEY_DETECT: 102, AUTOKEY_SEND: 103 }) }),
            // KEY-SCALE-CC-02 — 1 CC (26, kênh 15) chọn Scale Auto-Tune theo GIÁ TRỊ: Major=0 (mục 1/29), Minor=5 (mục 2/29: 5/127×28≈1.1).
            // KEY-ROOT-CC-01 — CC 27 (kênh 15) cho Key gốc: Menu tự tính giá trị theo nốt (C=0 … B=127); giá trị 0 ở bộ này chỉ là chỗ giữ.
            // Danh sách Scale của Auto-Tune Pro: 29 mục, Major đầu, Minor thứ hai, Harmonic cuối (=127). Giá trị CHƯA kiểm chứng đủ trên máy thật.
            scale: Object.freeze({ title: "KEY + SCALE", count: 12, mappings: Object.freeze({
                KEY_SCALE_MAJOR: Object.freeze({ kind: "cc", channel: 15, number: 26, value: 0 }),
                KEY_SCALE_MINOR: Object.freeze({ kind: "cc", channel: 15, number: 26, value: 5 }),
                KEY_ROOT: Object.freeze({ kind: "cc", channel: 15, number: 27, value: 0 }),
                // A93 — Auto-Tune MIC 2: CC 32 Scale (Major=0/Minor=5), CC 33 Key gốc.
                KEY_SCALE_MAJOR_MIC2: Object.freeze({ kind: "cc", channel: 15, number: 32, value: 0 }),
                KEY_SCALE_MINOR_MIC2: Object.freeze({ kind: "cc", channel: 15, number: 32, value: 5 }),
                KEY_ROOT_MIC2: Object.freeze({ kind: "cc", channel: 15, number: 33, value: 0 }),
                // A94 — Auto-Tune 3: CC 34 Scale / 35 Key gốc; Auto-Tune 4: CC 36 Scale / 37 Key gốc.
                KEY_SCALE_MAJOR_AT3: Object.freeze({ kind: "cc", channel: 15, number: 34, value: 0 }),
                KEY_SCALE_MINOR_AT3: Object.freeze({ kind: "cc", channel: 15, number: 34, value: 5 }),
                KEY_ROOT_AT3: Object.freeze({ kind: "cc", channel: 15, number: 35, value: 0 }),
                KEY_SCALE_MAJOR_AT4: Object.freeze({ kind: "cc", channel: 15, number: 36, value: 0 }),
                KEY_SCALE_MINOR_AT4: Object.freeze({ kind: "cc", channel: 15, number: 36, value: 5 }),
                KEY_ROOT_AT4: Object.freeze({ kind: "cc", channel: 15, number: 37, value: 0 }),
            }) }),
        }),
    }),
    "cubase": Object.freeze({
        id: "cubase",
        name: "Cubase",
        quickFillLabel: "Cubase MIDI Remote (loopMIDI Port, kênh 1 + 2)", // QUICKFILL-ALL-01: 1 nút điền toàn bộ
        match: /^cubase/i,
        origin: "C63 — bảng CC lấy từ file .midiremote THẬT của người dùng (Ảnh/PDL TOOL AI S1): cổng 'loopMIDI Port', kênh 1, 19 núm CC (1-5, 8-12, 14-18, 20-22, 24). Kênh 1 = 16 núm Cubase ĐÃ có. C65: kênh 2 (CC 20–61) = các nút còn lại cho ĐỦ như Studio One (Master, Mic 2, Nhạc/FX on-off, chọn track, TUNE/BÈ 2-4, Preset, FX Sends, Inserts, Auto-Key, Key Mic 2/AT3/AT4) — Cubase CHƯA có núm, cần thêm trong MIDI Remote.",
        versionStatus: Object.freeze({ "cubase 13": "CC khớp file MIDI Remote; CHƯA chạy thật trên Cubase" }),
        defaultStatus: "UNVERIFIED",
        bundles: Object.freeze({
            // MIC 1 ON/OFF = nút Mute của track Mic (CC 24): ON = bỏ mute (0), OFF = mute (127). Cùng 1 CC, khác giá trị.
            live: Object.freeze({ title: "MIC 1 ON/OFF (Mute)", count: 2, mappings: Object.freeze({
                MIC1_ON: Object.freeze({ kind: "cc", channel: 1, number: 24, value: 0 }),
                MIC1_OFF: Object.freeze({ kind: "cc", channel: 1, number: 24, value: 127 }),
            }) }),
            knob: Object.freeze({ title: "KNOB (NHẠC, MIC, Retune Speed)", count: 3, mappings: dawQfMake(1, 127, { BEAT_INPUT_VOLUME: 4, MIC1_VOLUME: 5, RETUNE_SPEED_MIC1: 17 }) }),
            fxbus: Object.freeze({ title: "FX BUS VOLUME", count: 4, mappings: dawQfMake(1, 127, { FX_BUS_DELAY_VOLUME: 1, FX_BUS_VERB_LONG_VOLUME: 2, FX_BUS_VERB_SHORT_VOLUME: 3, FX_BUS_COM_VERB_VOLUME: 11 }) }),
            // Key gốc = CC 15 (Menu tự tính giá trị theo nốt); Scale = CC 16 (Major=0, Minor=5 — danh sách Scale của Auto-Tune, CHƯA kiểm chứng trên Cubase).
            scale: Object.freeze({ title: "KEY + SCALE", count: 3, mappings: Object.freeze({
                KEY_ROOT: Object.freeze({ kind: "cc", channel: 1, number: 15, value: 0 }),
                KEY_SCALE_MAJOR: Object.freeze({ kind: "cc", channel: 1, number: 16, value: 0 }),
                KEY_SCALE_MINOR: Object.freeze({ kind: "cc", channel: 1, number: 16, value: 5 }),
            }) }),
            tune: Object.freeze({ title: "TUNE BYPASS", count: 1, mappings: dawQfMake(1, 127, { TUNE_BYPASS: 22 }) }),
            lofi: Object.freeze({ title: "LOFI ON/OFF", count: 1, mappings: dawQfMake(1, 127, { LOFI_STATE: 20 }) }),
            preset: Object.freeze({ title: "REMIX (Bypass)", count: 1, mappings: dawQfMake(1, 0, { REMIX_PLUGIN_1: 21 }) }),
            be: Object.freeze({ title: "BÈ ON/OFF", count: 1, mappings: dawQfMake(1, 127, { BE_STATE: 14 }) }),
            // C65 — các bộ dưới đây bổ sung cho ĐỦ NÚT như Studio One, kênh 2 (xem CUBASE_C65 ở getDawMidiOutMapping). Cubase chưa có núm: thêm trong MIDI Remote rồi gán.
            knob2: Object.freeze({ title: "KNOB (Master, Retune 2, Mic 2)", count: 3, mappings: Object.freeze({
                MASTER_OUTPUT_VOLUME: Object.freeze({ kind: "cc", channel: 2, number: 20, value: 127 }),
                RETUNE_SPEED_MIC2: Object.freeze({ kind: "cc", channel: 2, number: 21, value: 127 }),
                MIC2_VOLUME: Object.freeze({ kind: "cc", channel: 2, number: 22, value: 127 }),
            }) }),
            live2: Object.freeze({ title: "LIVE ON/OFF (Nhạc, Mic 2, FX)", count: 6, mappings: Object.freeze({
                MUSIC_ON: Object.freeze({ kind: "cc", channel: 2, number: 23, value: 127 }),
                MUSIC_OFF: Object.freeze({ kind: "cc", channel: 2, number: 24, value: 127 }),
                MIC2_ON: Object.freeze({ kind: "cc", channel: 2, number: 25, value: 127 }),
                MIC2_OFF: Object.freeze({ kind: "cc", channel: 2, number: 26, value: 127 }),
                FX_ON: Object.freeze({ kind: "cc", channel: 2, number: 27, value: 127 }),
                FX_OFF: Object.freeze({ kind: "cc", channel: 2, number: 28, value: 127 }),
            }) }),
            select: Object.freeze({ title: "CHỌN TRACK", count: 3, mappings: Object.freeze({
                MUSIC_SELECT: Object.freeze({ kind: "cc", channel: 2, number: 29, value: 127 }),
                MIC1_SELECT: Object.freeze({ kind: "cc", channel: 2, number: 30, value: 127 }),
                MIC2_SELECT: Object.freeze({ kind: "cc", channel: 2, number: 31, value: 127 }),
            }) }),
            tune2: Object.freeze({ title: "TUNE BYPASS 2/3/4", count: 3, mappings: Object.freeze({
                TUNE_BYPASS_2: Object.freeze({ kind: "cc", channel: 2, number: 33, value: 127 }),
                TUNE_BYPASS_3: Object.freeze({ kind: "cc", channel: 2, number: 34, value: 127 }),
                TUNE_BYPASS_4: Object.freeze({ kind: "cc", channel: 2, number: 35, value: 127 }),
            }) }),
            be2: Object.freeze({ title: "BÈ ON/OFF 2/3/4", count: 3, mappings: Object.freeze({
                BE_STATE_2: Object.freeze({ kind: "cc", channel: 2, number: 36, value: 127 }),
                BE_STATE_3: Object.freeze({ kind: "cc", channel: 2, number: 37, value: 127 }),
                BE_STATE_4: Object.freeze({ kind: "cc", channel: 2, number: 39, value: 127 }),
            }) }),
            preset2: Object.freeze({ title: "PRESET NORM/LOFI/RAP/REMIX + REMIX 2", count: 5, mappings: Object.freeze({
                PRESET_NORM: Object.freeze({ kind: "cc", channel: 2, number: 40, value: 127 }),
                PRESET_LOFI: Object.freeze({ kind: "cc", channel: 2, number: 41, value: 127 }),
                PRESET_RAP: Object.freeze({ kind: "cc", channel: 2, number: 42, value: 127 }),
                PRESET_REMIX: Object.freeze({ kind: "cc", channel: 2, number: 43, value: 127 }),
                REMIX_PLUGIN_2: Object.freeze({ kind: "cc", channel: 2, number: 44, value: 0 }),
            }) }),
            fxsends: Object.freeze({ title: "FX → SENDS (6 nút nguồn)", count: 6, mappings: Object.freeze({
                FX_SENDS_1: Object.freeze({ kind: "cc", channel: 2, number: 45, value: 127 }),
                FX_SENDS_2: Object.freeze({ kind: "cc", channel: 2, number: 46, value: 127 }),
                FX_SENDS_3: Object.freeze({ kind: "cc", channel: 2, number: 47, value: 127 }),
                FX_SENDS_4: Object.freeze({ kind: "cc", channel: 2, number: 48, value: 127 }),
                FX_SENDS_5: Object.freeze({ kind: "cc", channel: 2, number: 49, value: 127 }),
                FX_SENDS_6: Object.freeze({ kind: "cc", channel: 2, number: 50, value: 127 }),
            }) }),
            inserts: Object.freeze({ title: "INSERTS (Mic 1, Mic 2, chung)", count: 3, mappings: Object.freeze({
                INSERTS_MIC1: Object.freeze({ kind: "cc", channel: 2, number: 51, value: 127 }),
                INSERTS_MIC2: Object.freeze({ kind: "cc", channel: 2, number: 52, value: 127 }),
                INSERTS_ALL: Object.freeze({ kind: "cc", channel: 2, number: 53, value: 127 }),
            }) }),
            autokey: Object.freeze({ title: "AUTO-KEY (dò Key + Send)", count: 2, mappings: Object.freeze({
                AUTOKEY_DETECT: Object.freeze({ kind: "cc", channel: 2, number: 54, value: 127 }),
                AUTOKEY_SEND: Object.freeze({ kind: "cc", channel: 2, number: 55, value: 127 }),
            }) }),
            scale2: Object.freeze({ title: "KEY + SCALE (Mic 2, Auto-Tune 3, 4)", count: 9, mappings: Object.freeze({
                KEY_SCALE_MAJOR_MIC2: Object.freeze({ kind: "cc", channel: 2, number: 56, value: 0 }),
                KEY_SCALE_MINOR_MIC2: Object.freeze({ kind: "cc", channel: 2, number: 56, value: 5 }),
                KEY_ROOT_MIC2: Object.freeze({ kind: "cc", channel: 2, number: 57, value: 0 }),
                KEY_SCALE_MAJOR_AT3: Object.freeze({ kind: "cc", channel: 2, number: 58, value: 0 }),
                KEY_SCALE_MINOR_AT3: Object.freeze({ kind: "cc", channel: 2, number: 58, value: 5 }),
                KEY_ROOT_AT3: Object.freeze({ kind: "cc", channel: 2, number: 59, value: 0 }),
                KEY_SCALE_MAJOR_AT4: Object.freeze({ kind: "cc", channel: 2, number: 60, value: 0 }),
                KEY_SCALE_MINOR_AT4: Object.freeze({ kind: "cc", channel: 2, number: 60, value: 5 }),
                KEY_ROOT_AT4: Object.freeze({ kind: "cc", channel: 2, number: 61, value: 0 }),
            }) }),
        }),
    }),
});
// QUICKFILL-ALL-01 — gộp MỌI bộ CC của 1 profile thành 1 preset duy nhất (id "all"). Không tạo CC mới: chỉ hợp các bộ có sẵn.
const DAW_QF_ALL = "all";
function dawProfileAllInOne(profile) {
    if (!profile || !profile.bundles) return profile;
    const mappings = {};
    for (const b of Object.values(profile.bundles)) for (const [a, m] of Object.entries(b.mappings || {})) mappings[a] = m;
    const all = Object.freeze({ title: profile.quickFillLabel || profile.name, count: Object.keys(mappings).length, mappings: Object.freeze(mappings) });
    return Object.freeze({ ...profile, bundles: Object.freeze({ [DAW_QF_ALL]: all }) });
}
// Nhận diện profile từ nhãn DAW đã lưu ("Studio One 7", "Studio Pro 8", "Cubase 13"...). DAW khác -> null (không dùng profile của DAW khác).
function resolveDawProfile(dawLabel, profiles) {
    const reg = profiles || DAW_MIDI_PROFILES;
    const label = String(dawLabel || "").trim();
    if (!label) return null;
    for (const key of Object.keys(reg)) if (reg[key] && reg[key].match && reg[key].match.test(label)) return reg[key];
    return null;
}
function dawProfileVersionStatus(profile, dawLabel) {
    if (!profile) return "";
    return (profile.versionStatus && profile.versionStatus[String(dawLabel || "").trim().toLowerCase()]) || profile.defaultStatus || "";
}
// Kiểm TOÀN BỘ bundle trước khi lưu. Trả về mảng lỗi (rỗng = hợp lệ).
function validateDawProfileBundle(bundle, validActions) {
    const errs = [];
    if (!bundle || !bundle.mappings || typeof bundle.mappings !== "object") return ["Bộ CC thiếu hoặc hỏng."];
    const keys = Object.keys(bundle.mappings);
    if (!keys.length) errs.push("Bộ CC rỗng.");
    if (bundle.count !== undefined && bundle.count !== keys.length) errs.push(`Số mapping (${keys.length}) khác khai báo (${bundle.count}).`);
    const seen = new Map();
    for (const a of keys) {
        const m = bundle.mappings[a];
        if (validActions && !validActions.includes(a)) errs.push(`Action không tồn tại: ${a}.`);
        if (!m || (m.kind !== "cc" && m.kind !== "note")) { errs.push(`${a}: kind không hợp lệ.`); continue; }
        const ch = Number(m.channel), nu = Number(m.number), v = Number(m.kind === "note" ? m.velocity : m.value);
        if (!Number.isInteger(ch) || ch < 1 || ch > 16) errs.push(`${a}: kênh phải 1–16.`);
        if (!Number.isInteger(nu) || nu < 0 || nu > 127) errs.push(`${a}: số phải 0–127.`);
        if (!Number.isInteger(v) || v < 0 || v > 127) errs.push(`${a}: giá trị phải 0–127.`);
        const k = midiClashKey(a, m);
        if (seen.has(k)) errs.push(`${a} trùng ${seen.get(k)} (cùng ${m.kind} ${nu} kênh ${ch}).`); else seen.set(k, a);
    }
    return errs;
}
// Lập kế hoạch (KHÔNG ghi). getMapping(action) đọc mapping đã lưu của DAW đang chọn.
function planDawProfileFill(profile, bundleId, getMapping, allActions) {
    const res = { ok: false, errors: [], conflicts: [], overwrite: [], writes: [] };
    const bundle = profile && profile.bundles && profile.bundles[bundleId];
    if (!bundle) { res.errors.push("Không có bộ CC này cho DAW đã chọn."); return res; }
    res.errors = validateDawProfileBundle(bundle, allActions);
    if (res.errors.length) return res;
    const inBundle = new Set(Object.keys(bundle.mappings));
    for (const [a, m] of Object.entries(bundle.mappings)) {
        for (const other of allActions) {
            if (inBundle.has(other)) continue;
            const o = getMapping(other);
            if (o && o.kind === m.kind && Number(o.channel) === Number(m.channel) && Number(o.number) === Number(m.number)
                && !(KEY_SCALE_SHARED_SET.has(a) && KEY_SCALE_SHARED_SET.has(other) && midiClashKey(a, m) !== midiClashKey(other, o))) res.conflicts.push([a, other]);
        }
        const cur = getMapping(a);
        const same = cur && cur.kind === m.kind && Number(cur.channel) === Number(m.channel) && Number(cur.number) === Number(m.number) && Number(cur.value) === Number(m.value);
        if (cur && !same) res.overwrite.push(a);
        res.writes.push([a, { ...m }]);
    }
    res.ok = res.conflicts.length === 0;
    return res;
}
// Ghi ALL-OR-NOTHING: một lần setAll duy nhất, chỉ vào khoá DAW đang chọn, giữ nguyên mọi mapping khác.
function applyDawProfileFill(dawLabel, plan, getAll, setAll) {
    if (!dawLabel || !plan || !plan.ok || !plan.writes.length) return false;
    const all = { ...(getAll() || {}) };
    const mine = { ...(all[dawLabel] || {}) };
    for (const [a, m] of plan.writes) mine[a] = { ...m, source: "USER_DEFINED" };
    all[dawLabel] = mine;
    setAll(all);
    return true;
}

// C64 — LƯU DAW => MIDI TỰ THEO DAW. Dùng đúng bộ "điền toàn bộ" (QUICKFILL-ALL-01) của DAW vừa lưu, không tạo CC mới.
// Quy tắc an toàn: mapping do người dùng đã lưu (khác bộ chuẩn) KHÔNG bị ghi đè âm thầm — hỏi 1 lần; mapping mặc định (DEFAULT_PRESET) thì thay thẳng.
// Action nào trùng CC với action ngoài bộ thì bỏ qua (không ghi nửa vời gây trùng). Hàm thuần, KHÔNG ghi, KHÔNG gửi MIDI.
function planAutoDawMidi(profile, getMapping, allActions) {
    const res = { ok: false, reason: "", errors: [], writes: [], overwrite: [], skippedConflicts: [] };
    if (!profile || !profile.quickFillLabel) { res.reason = "NO_PROFILE"; return res; }
    const plan = planDawProfileFill(dawProfileAllInOne(profile), DAW_QF_ALL, getMapping, allActions);
    if (plan.errors.length) { res.reason = "INVALID"; res.errors = plan.errors; return res; }
    const bad = new Set(plan.conflicts.map(([a]) => a));
    res.skippedConflicts = [...bad];
    res.writes = plan.writes.filter(([a]) => !bad.has(a));
    res.overwrite = plan.overwrite.filter((a) => !bad.has(a) && !((getMapping(a) || {}).source === "DEFAULT_PRESET"));
    res.ok = true;
    return res;
}
// io (tuỳ chọn, để test): { getAll, setAll, getMapping, confirmFn, notify }
function autoApplyDawMidi(dawLabel, io) {
    io = io || {};
    const daw = String(dawLabel || "").trim();
    const out = { status: "SKIPPED", daw, written: 0, keptManual: 0, skippedConflicts: [], message: "" };
    if (!daw) return out;
    const profile = resolveDawProfile(daw);
    const getMapping = io.getMapping || getDawMidiOutMapping;
    const plan = planAutoDawMidi(profile, getMapping, DAW_MIDI_ACTIONS.map((x) => x.action));
    if (!plan.ok) {
        out.status = plan.reason;
        out.message = plan.reason === "NO_PROFILE" ? `Chưa có bộ MIDI gợi ý cho ${daw} — hãy cấu hình MIDI thủ công.` : "Bộ MIDI của DAW này bị lỗi: " + plan.errors.join("; ");
        return out;
    }
    let writes = plan.writes;
    if (plan.overwrite.length) {
        const ask = (io.confirmFn || ((m) => confirm(m)))(`Có ${plan.overwrite.length} mapping MIDI bạn đã chỉnh tay khác bộ chuẩn của ${daw}:\n${plan.overwrite.join(", ")}\n\nOK = ghi đè bằng bộ chuẩn.  Hủy = giữ nguyên mapping của bạn.`);
        if (!ask) { writes = writes.filter(([a]) => !plan.overwrite.includes(a)); out.keptManual = plan.overwrite.length; }
    }
    const getAll = io.getAll || (() => getSetting("dawMidiOutMappings"));
    const setAll = io.setAll || ((all) => setSetting("dawMidiOutMappings", all));
    applyDawProfileFill(daw, { ok: true, writes }, getAll, setAll);
    out.status = "APPLIED"; out.written = writes.length; out.skippedConflicts = plan.skippedConflicts;
    out.message = `Đã tự áp bộ MIDI ${profile.name} cho ${daw}: ${writes.length} mapping` + (out.keptManual ? `, giữ ${out.keptManual} mapping bạn chỉnh tay` : "") + (out.skippedConflicts.length ? `, bỏ qua ${out.skippedConflicts.length} mapping bị trùng CC` : "") + ". Chưa gửi gì tới DAW.";
    (io.notify || notifySetupChanged)();
    try { (io.status || showAutoDawMidiNotice)(out); } catch (e) { /* thông báo không được làm hỏng việc lưu */ }
    return out;
}
// Thông báo nhỏ dưới nút Lưu DAW — tạo bằng JS (không đổi HTML), tự mất sau vài giây.
function showAutoDawMidiNotice(out) {
    const btn = typeof document !== "undefined" && document.getElementById("saveDawBtn");
    if (!btn) return;
    let el = document.getElementById("autoDawMidiNotice");
    if (!el) { el = document.createElement("div"); el.id = "autoDawMidiNotice"; el.className = "hint-text"; el.style.marginTop = "6px"; btn.insertAdjacentElement("afterend", el); }
    el.textContent = "🎛 " + out.message;
    clearTimeout(showAutoDawMidiNotice._t);
    showAutoDawMidiNotice._t = setTimeout(() => { el.textContent = ""; }, 12000);
}

// S8 — 3 hàng PLAY/STOP/RECORD, mỗi hàng: Type (CC/Note) + Channel + Number + Value/Velocity + Lưu + Xoá.
function initDawMidiOutputMappingSection() {
    const container = document.getElementById("dawMidiOutRows");
    const dawBadge = document.getElementById("dawMidiOutDawBadge");
    if (!container) return;

    function render() {
        const daw = getSetting("selectedDAW");
        if (dawBadge) {
            dawBadge.textContent = daw ? `DAW: ${daw}` : "Chưa chọn DAW";
            dawBadge.className = daw ? "badge badge-live" : "badge badge-warn";
        }
        if (!daw) {
            container.innerHTML = '<p class="hint-text">Chưa chọn DAW ở tab "Chọn DAW" — chưa thể cấu hình MIDI Output.</p>'
                + '<p class="hint-text"><button class="setup-btn" id="btnFillAllCcOff" disabled>Điền + lưu preset toàn bộ gợi ý</button> Cần chọn DAW trước khi điền bộ CC gợi ý.</p>';
            return;
        }

        container.innerHTML = "";

        // MIDI-DAW-CONTROL-01 + DAW-SPECIFIC-MIDI-QUICK-FILL-01 — ghi chú + nút điền nhanh THEO DAW (tạo bằng JS, không đổi HTML).
        const profile = resolveDawProfile(daw);
        const liveBox = document.createElement("div");
        liveBox.className = "hint-text";
        const verStatus = dawProfileVersionStatus(profile, daw);
        liveBox.innerHTML = `
            <b>8 lệnh ON/OFF điều khiển DAW (MUSIC / MIC 1 / MIC 2 / FX):</b> ở cuối danh sách. Mỗi nút Menu gửi lệnh theo <b>trạng thái đích sau cú bấm</b>.
            Menu chỉ <b>gửi</b> lệnh — <b>không đọc được trạng thái thật</b> của DAW, nên lúc mở app hoặc khi bạn đổi trực tiếp trong DAW, nút Menu có thể lệch DAW.
            <br>${profile ? `<span id="quickFillProfile">Bộ gợi ý: <b>${profile.name}</b>${verStatus ? ` — ${verStatus}` : ""}. ${profile.origin} Điền ở đây chỉ LƯU mapping của Menu — DAW chưa được điều khiển cho đến khi bạn gán trong DAW.</span>
            ${profile.quickFillLabel ? `<br><button class="setup-btn" id="btnFillAllCc">Điền + lưu preset toàn bộ — ${profile.quickFillLabel} (${dawProfileAllInOne(profile).bundles[DAW_QF_ALL].count} mapping)</button>
            <button class="setup-btn" id="btnClearAllCc">Xoá toàn bộ preset ${profile.quickFillLabel}</button>` : `<br><button class="setup-btn" id="btnFillLiveCc">Điền + lưu bộ LIVE gợi ý — ${profile.name}</button>
            <button class="setup-btn" id="btnFillKnobCc">Điền + lưu bộ KNOB gợi ý — ${profile.name}</button>
            ${profile.bundles.select ? `<button class="setup-btn" id="btnFillSelectCc">Điền + lưu bộ CHỌN TRACK gợi ý — ${profile.name}</button>` : ""}
            ${profile.bundles.tune ? `<button class="setup-btn" id="btnFillTuneCc">Điền + lưu bộ TUNE BYPASS gợi ý — ${profile.name}</button>` : ""}
            ${profile.bundles.lofi ? `<button class="setup-btn" id="btnFillLofiCc">Điền + lưu bộ LOFI ON/OFF gợi ý — ${profile.name}</button>` : ""}
            ${profile.bundles.be ? `<button class="setup-btn" id="btnFillBeCc">Điền + lưu bộ BÈ ON/OFF gợi ý — ${profile.name}</button>` : ""}
            ${profile.bundles.micvol ? `<button class="setup-btn" id="btnFillMicVolCc">Điền + lưu bộ MIC VOLUME gợi ý — ${profile.name}</button>` : ""}
            ${profile.bundles.preset ? `<button class="setup-btn" id="btnFillPresetCc">Điền + lưu bộ PRESET (NORM/LOFI/RAP/REMIX) gợi ý — ${profile.name}</button>` : ""}
            ${profile.bundles.fxbus ? `<button class="setup-btn" id="btnFillFxBusCc">Điền + lưu bộ FX BUS VOLUME gợi ý — ${profile.name}</button>` : ""}
            ${profile.bundles.scale ? `<button class="setup-btn" id="btnFillScaleCc">Điền + lưu bộ KEY + SCALE gợi ý — ${profile.name}</button>` : ""}`}`
                : `<span id="quickFillProfile">Chưa có bộ CC gợi ý cho DAW này — hãy cấu hình mapping thủ công.</span>`}
            <button class="setup-btn" id="btnClearLiveCc">Xoá 8 mapping ON/OFF (quay về lệnh toggle cũ)</button>
            <span id="liveCcStatus"></span>`;
        container.appendChild(liveBox);
        // Điền nhanh: kiểm cả bộ trước (xung đột/hợp lệ), xác nhận, rồi ghi MỘT LẦN vào đúng DAW đang chọn. Không gửi MIDI.
        function runQuickFill(bundleId) {
            const dawNow = getSetting("selectedDAW");
            if (!dawNow) { alert("Cần chọn DAW trước khi điền bộ CC gợi ý."); return; }
            const prof = resolveDawProfile(dawNow);
            if (!prof) { alert("Chưa có bộ CC gợi ý cho DAW này — hãy cấu hình mapping thủ công."); return; }
            const useProf = bundleId === DAW_QF_ALL ? dawProfileAllInOne(prof) : prof;
            const plan = planDawProfileFill(useProf, bundleId, getDawMidiOutMapping, DAW_MIDI_ACTIONS.map((x) => x.action));
            if (plan.errors.length) { alert("Không lưu bộ gợi ý (bộ CC lỗi): " + plan.errors.join("; ")); return; }
            const liveClash = plan.conflicts;
            if (liveClash.length) { alert("Không lưu bộ gợi ý: CC/Note đã dùng cho action khác — " + liveClash.map(([a, o]) => `${a} ↔ ${o}`).join(", ") + ". Đổi mapping của action kia trước."); return; }
            const b = useProf.bundles[bundleId];
            const msg = `Lưu ${plan.writes.length} mapping ${b.title} gợi ý cho ${dawNow} (${prof.name})? Chỉ lưu mapping Menu MIDI Output — bạn vẫn phải gán từng CC trong DAW.`
                + (plan.overwrite.length ? `\nSẽ GHI ĐÈ ${plan.overwrite.length} mapping đã lưu: ${plan.overwrite.join(", ")}.` : "");
            if (!confirm(msg)) return;
            applyDawProfileFill(dawNow, plan, () => getSetting("dawMidiOutMappings"), (all) => setSetting("dawMidiOutMappings", all));
            notifySetupChanged();
            render();
            renderMappingOverview();
        }
        if (profile && profile.quickFillLabel) {
            liveBox.querySelector("#btnFillAllCc").addEventListener("click", () => runQuickFill(DAW_QF_ALL));
            // Xoá CHỈ các mapping thuộc preset này (đúng danh sách action của preset); mapping khác không bị đụng.
            liveBox.querySelector("#btnClearAllCc").addEventListener("click", () => {
                const names = Object.keys(dawProfileAllInOne(profile).bundles[DAW_QF_ALL].mappings);
                const saved = names.filter((a) => { const m = getDawMidiOutMapping(a); return m && m.source === "USER_DEFINED"; });
                if (!saved.length) { alert("Chưa có mapping nào của preset này để xoá."); return; }
                if (!confirm(`Xoá ${saved.length} mapping của preset ${profile.quickFillLabel}? Mapping khác (PLAY/STOP/RECORD...) không bị đụng.`)) return;
                saved.forEach((a) => setDawMidiOutMapping(a, null));
                notifySetupChanged();
                render();
                renderMappingOverview();
            });
        } else if (profile) {
            liveBox.querySelector("#btnFillLiveCc").addEventListener("click", () => runQuickFill("live"));
            liveBox.querySelector("#btnFillKnobCc").addEventListener("click", () => runQuickFill("knob"));
            const selBtn = liveBox.querySelector("#btnFillSelectCc");
            if (selBtn) selBtn.addEventListener("click", () => runQuickFill("select"));
            const tuneBtn = liveBox.querySelector("#btnFillTuneCc");
            if (tuneBtn) tuneBtn.addEventListener("click", () => runQuickFill("tune"));
            const lofiBtn = liveBox.querySelector("#btnFillLofiCc");
            if (lofiBtn) lofiBtn.addEventListener("click", () => runQuickFill("lofi"));
            const beBtn = liveBox.querySelector("#btnFillBeCc"); // BE-BTN-01
            if (beBtn) beBtn.addEventListener("click", () => runQuickFill("be"));
            const micVolBtn = liveBox.querySelector("#btnFillMicVolCc");
            if (micVolBtn) micVolBtn.addEventListener("click", () => runQuickFill("micvol"));
            const presetBtn = liveBox.querySelector("#btnFillPresetCc");
            if (presetBtn) presetBtn.addEventListener("click", () => runQuickFill("preset"));
            const fxBusBtn = liveBox.querySelector("#btnFillFxBusCc");
            if (fxBusBtn) fxBusBtn.addEventListener("click", () => runQuickFill("fxbus"));
            const scaleBtn = liveBox.querySelector("#btnFillScaleCc");
            if (scaleBtn) scaleBtn.addEventListener("click", () => runQuickFill("scale"));
        }

        // Khôi phục: xoá CHỈ 8 mapping ON/OFF mới; mapping cũ (toggle MONITOR_*, Send, PLAY...) không bị đụng.
        liveBox.querySelector("#btnClearLiveCc").addEventListener("click", () => {
            const saved = [...DAW_STATE_ACTION_SET].filter((a) => getDawMidiOutMapping(a));
            if (!saved.length) { alert("Chưa có mapping ON/OFF nào để xoá."); return; }
            if (!confirm(`Xoá ${saved.length} mapping ON/OFF? Các nút MUSIC/MIC/FX sẽ quay về lệnh toggle cũ (nếu bạn đã cấu hình), mapping cũ không bị đụng.`)) return;
            DAW_STATE_ACTION_SET.forEach((a) => setDawMidiOutMapping(a, null));
            notifySetupChanged();
            render();
            renderMappingOverview();
        });

        DAW_MIDI_ACTIONS.forEach(({ action, label }) => {
            const existing = getDawMidiOutMapping(action);
            const row = document.createElement("div");
            row.className = "midiout-row";
            row.innerHTML = `
                <b>${label}</b>
                <select class="mo-kind">
                    <option value="cc" ${existing?.kind === "cc" ? "selected" : ""}>CC</option>
                    <option value="note" ${existing?.kind === "note" ? "selected" : ""}>Note</option>
                </select>
                <input class="mo-channel" type="number" min="1" max="16" placeholder="Ch" value="${existing?.channel ?? 1}">
                <input class="mo-number" type="number" min="0" max="127" placeholder="Số" value="${existing?.number ?? ""}">
                <input class="mo-value" type="number" min="0" max="127" placeholder="Value/Vel" value="${existing?.kind === "note" ? (existing?.velocity ?? "") : (existing?.value ?? "")}">
                <button class="setup-btn mo-save">💾 Lưu</button>
                <span class="badge ${existing ? "badge-live" : "badge-warn"} mo-status">${existing ? (DAW_STATE_ACTION_SET.has(action) ? "Đã lưu — chỉ gửi lệnh, DAW chưa xác nhận" : "Đã cấu hình") : "NOT_CONFIGURED"}</span>
            `;

            row.querySelector(".mo-save").addEventListener("click", () => {
                const kind = row.querySelector(".mo-kind").value;
                const channel = parseInt(row.querySelector(".mo-channel").value, 10) || 1;
                const number = parseInt(row.querySelector(".mo-number").value, 10);
                const val = parseInt(row.querySelector(".mo-value").value, 10);
                if (!Number.isFinite(number)) {
                    alert("Vui lòng nhập Số (CC number / Note number).");
                    return;
                }
                const mapping = { kind, channel, number };
                if (kind === "note") mapping.velocity = Number.isFinite(val) ? val : 100;
                else mapping.value = Number.isFinite(val) ? val : 127;

                if (MIDI_CONFLICT_GUARD_SET.has(action)) {
                    const clash = findMidiOutMappingConflict(action, mapping);
                    if (clash) {
                        alert(`Không lưu: ${kind === "note" ? "Note" : "CC"} ${number} kênh ${channel} đã dùng cho ${clash}. Mỗi lệnh ON/OFF phải có CC/Note riêng.`);
                        return;
                    }
                }
                setDawMidiOutMapping(action, mapping);
                notifySetupChanged();
                render();
                renderMappingOverview();
            });

            container.appendChild(row);
        });
    }

    render();
    document.getElementById("saveDawBtn")?.addEventListener("click", () => setTimeout(render, 300));
}

// S9/S11 — bảng Overview: PLAY/STOP/RECORD × {MIDI Input Mapping, MIDI Output Mapping,
// Mouse Coordinate, Action Status}. Action Status lặp lại ĐÚNG thứ tự ưu tiên của
// actionRegistry.js::getActionStatus() (không load file đó vào Setup — xem ghi chú đầu hàm).
function renderMappingOverview() {
    const el = document.getElementById("mappingOverviewTable");
    if (!el) return;

    const daw = getSetting("selectedDAW");
    if (!daw) {
        el.innerHTML = '<p class="hint-text">Chưa chọn DAW.</p>';
        return;
    }

    const midiInputMappings = getSetting("midiMappingsV1") || [];
    const mouseOn = isMouseControlEnabledLocal();

    const rows = DAW_MIDI_ACTIONS.map(({ action, label, coordKey, midiInputAction }) => {
        const inputMap = midiInputMappings.find((m) => m.action === midiInputAction);
        const inputText = inputMap ? `${inputMap.kind?.toUpperCase() ?? "?"} ${inputMap.number} ch${inputMap.channel}` : "— chưa Learn";

        const outputMap = getDawMidiOutMapping(action);
        const outputText = outputMap
            ? `${outputMap.kind === "note" ? "NOTE" : "CC"} ${outputMap.number} ch${outputMap.channel}`
            : "— chưa cấu hình";

        const coord = getCoordinate(coordKey);
        const coordText = coord || "— chưa capture";

        // Đúng thứ tự getActionStatus(): MIDI output trước, rồi mouse, rồi NOT_CONFIGURED.
        let status;
        if (outputMap) status = DAW_STATE_ACTION_SET.has(action) ? "ĐÃ LƯU (MIDI) — chỉ gửi lệnh, DAW chưa xác nhận" : "SUCCESS (MIDI)";
        else if (coord) status = mouseOn ? "SUCCESS (Mouse)" : "MOUSE_DISABLED";
        else status = "NOT_CONFIGURED";

        return `<tr><td><b>${label}</b></td><td>${inputText}</td><td>${outputText}</td><td>${coordText}</td><td>${status}</td></tr>`;
    }).join("");

    el.innerHTML = `
        <table class="overview-table">
            <thead><tr><th>Action</th><th>MIDI Input</th><th>MIDI Output</th><th>Mouse Coordinate</th><th>Action Status</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>
    `;
}

function initDawActionMappingStatus() {
    const el = document.getElementById("dawActionMappingStatus");
    if (!el) return;

    function render() {
        const daw = getSetting("selectedDAW");
        if (!daw) {
            el.textContent = "Chưa chọn DAW ở mục \"Thiết lập AutoMenu\" — chưa thể capture toạ độ.";
            return;
        }
        const keys = [
            ["DAW_PLAY", "daw_play"],
            ["DAW_STOP", "daw_stop"],
            ["DAW_RECORD", "daw_record"]
        ];
        const parts = keys.map(([label, key]) => `${label}: ${getCoordinate(key) ? "✅ đã capture" : "— chưa capture"}`);
        el.textContent = `DAW "${daw}" — ${parts.join(" · ")}`;
        renderMappingOverview();
    }

    render();
    // Cập nhật lại mỗi khi bấm xong 1 capture (setupCaptureButton tự alert rồi mới xong async,
    // nên poll nhẹ khi panel này active là đủ, không cần event riêng)
    document.getElementById("btnCaptureDawPlay")?.addEventListener("click", () => setTimeout(render, 500));
    document.getElementById("btnCaptureDawStop")?.addEventListener("click", () => setTimeout(render, 500));
    document.getElementById("btnCaptureDawRecord")?.addEventListener("click", () => setTimeout(render, 500));
    document.getElementById("saveDawBtn")?.addEventListener("click", () => setTimeout(render, 300));
}

/* ================= PHÍM TẮT ================= */
const SHORTCUT_FIELDS = [
    { id: "shortcutNormal", key: "normal" },
    { id: "shortcutLofi", key: "lofi" },
    { id: "shortcutRemix", key: "remix" },
    { id: "shortcutRap", key: "rap" },
    { id: "shortcutKeyDetect", key: "doTone" }
];

function initShortcutsSection() {
    const saved = getSetting("shortcuts") || {};

    SHORTCUT_FIELDS.forEach(({ id, key }) => {
        const input = document.getElementById(id);
        if (!input) return;

        input.value = saved[key] || "";

        // Chỉ nhận phím tắt qua bàn phím, không cho gõ tay trực tiếp vào ô
        input.addEventListener("keydown", (e) => {
            e.preventDefault();

            if (e.key === "Escape" || e.key === "Backspace" || e.key === "Delete") {
                input.value = "";
                return;
            }

            // Chờ phím chính đi kèm, chưa gán nếu chỉ mới nhấn Ctrl/Alt/Shift
            if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) {
                return;
            }

            input.value = formatKeyCombo(e);
        });
    });

    document.getElementById("saveShortcuts")?.addEventListener("click", () => {
        const data = {};
        SHORTCUT_FIELDS.forEach(({ id, key }) => {
            data[key] = document.getElementById(id)?.value || "";
        });

        saveSetting("shortcuts", data);
        notifySetupChanged();
        alert("Đã lưu phím tắt");
    });

    document.getElementById("clearShortcuts")?.addEventListener("click", () => {
        SHORTCUT_FIELDS.forEach(({ id }) => {
            const input = document.getElementById(id);
            if (input) input.value = "";
        });

        saveSetting("shortcuts", {});
        notifySetupChanged();
    });
}

/* ================= PROJECT MODAL ================= */
function initProjectSection() {
    const pjPathDisplay = document.getElementById("pjPathDisplay");
    const checkOpenPj = document.getElementById("checkOpenPj");
    const checkCopyPj = document.getElementById("checkCopyPj");
    const checkOpenYt = document.getElementById("checkOpenYt");

    // Khôi phục trạng thái đã lưu
    if (pjPathDisplay) {
        pjPathDisplay.value = getSetting("projectPath", "Chưa chọn project");
    }
    if (checkOpenPj) {
        checkOpenPj.checked = getSetting("projectOpenEnabled") === true || getSetting("projectOpenEnabled") === "true";
    }
    if (checkCopyPj) {
        checkCopyPj.checked = getSetting("projectCopyEnabled") === true || getSetting("projectCopyEnabled") === "true";
    }
    if (checkOpenYt) {
        checkOpenYt.checked = getSetting("projectOpenYoutube") === true || getSetting("projectOpenYoutube") === "true";
    }

    checkOpenPj?.addEventListener("change", () => saveSetting("projectOpenEnabled", checkOpenPj.checked));
    checkCopyPj?.addEventListener("change", () => saveSetting("projectCopyEnabled", checkCopyPj.checked));
    checkOpenYt?.addEventListener("change", () => saveSetting("projectOpenYoutube", checkOpenYt.checked));

    // COMPANION-01 — ô "Đóng DAW và Youtube cùng Menu" (tạo bằng JS, không sửa HTML). Mặc định TẮT; DAW hỏi lưu project luôn chọn No.
    if (checkOpenYt && !document.getElementById("checkCloseWithMenu")) {
        const lbl = document.createElement("label");
        lbl.className = "setup-checkbox";
        lbl.innerHTML = '<input type="checkbox" id="checkCloseWithMenu"> Đóng DAW và Youtube cùng Menu (DAW hỏi lưu project → tự chọn No, không lưu)';
        checkOpenYt.closest(".row-buttons").appendChild(lbl);
        const cb = lbl.querySelector("input");
        cb.checked = getSetting("closeCompanionWithMenu") === true || getSetting("closeCompanionWithMenu") === "true";
        cb.addEventListener("change", () => saveSetting("closeCompanionWithMenu", cb.checked));
    }

    document.getElementById("btnSelectPj")?.addEventListener("click", async () => {
        if (!window.electronAPI?.selectFile) {
            console.warn("electronAPI.selectFile không khả dụng");
            alert("Chức năng chọn file chưa khả dụng");
            return;
        }

        try {
            const path = await window.electronAPI.selectFile();
            if (path) {
                saveSetting("projectPath", path);
                if (pjPathDisplay) pjPathDisplay.value = path;
                window.__projectLockSync?.(); // PROJECT-LOCK-01: đang khóa Pj cũ -> chuyển khóa sang Pj mới
            }
        } catch (err) {
            console.error("Chọn project lỗi:", err);
        }
    });

    // Lưu ý: nút này chỉ lưu lại đường dẫn ĐANG HIỂN THỊ trong ô phía trên.
    // Vì Electron không có cách chuẩn để tự phát hiện project đang mở bên trong DAW,
    // nên đây thực chất là "xác nhận lưu" chứ chưa tự động đọc từ DAW.
    document.getElementById("btnSaveCurrentPj")?.addEventListener("click", () => {
        const current = pjPathDisplay?.value?.trim();

        if (!current || current === "Chưa chọn project") {
            alert('Chưa có project nào. Hãy dùng "Chọn PJ" trước.');
            return;
        }

        saveSetting("projectPath", current);
        alert("Đã lưu project hiện tại");
        window.__projectLockSync?.(); // PROJECT-LOCK-01
    });

    document.getElementById("btnOpenProjectBundle")?.addEventListener("click", async () => {
        const willOpenProject = checkOpenPj?.checked;
        const willOpenYoutube = checkOpenYt?.checked;

        if (!willOpenProject && !willOpenYoutube) {
            alert('Hãy tick "Mở Project" hoặc "Mở Youtube" trước.');
            return;
        }

        if (willOpenProject && (!pjPathDisplay?.value || pjPathDisplay.value === "Chưa chọn project")) {
            alert('Chưa chọn Project. Hãy dùng "Chọn PJ" trước.');
            return;
        }

        const result = await openProjectYoutubeBundle();

        if (result?.errors?.length) {
            alert("Có lỗi xảy ra:\n" + result.errors.join("\n"));
        } else if (!result?.skipped) {
            alert("Đã mở kèm Project/Youtube" + (result?.youtube?.via ? "\n(Youtube mở bằng: " + result.youtube.via + " — chi tiết: " + result.youtube.log + ")" : ""));  // A108
        }
    });
}

/* ================= PROJECT LOCK — PROJECT-LOCK-01 =================
   Công tắc "Khóa Project (Pj)" ở Setup > DAW (ngay dưới thẻ "DAW đang dùng"). Khóa/mở khóa THẬT do main process làm
   (electronAPI.projectLockSet -> core/integration/ProjectLock.js). Thứ tự an toàn: khóa/mở khóa file THÀNH CÔNG rồi mới lưu cờ
   projectLockEnabled, để cờ luôn khớp trạng thái thật trên ổ đĩa. Mọi chữ hiển thị là chuỗi tĩnh (để i18n dịch được). */
function initProjectLockSection() {
    const cb = document.getElementById("projectLockEnable");
    const badge = document.getElementById("projectLockBadge");
    const statusEl = document.getElementById("projectLockStatus");
    if (!cb) return;

    const MSG = {
        noProject: 'Chưa chọn Project. Hãy chọn ở mục DAW → "Mở kèm Project / Youtube" rồi bật lại.',
        noApi: "Chức năng khóa Project chưa khả dụng (chạy ngoài Menu).",
        missing: "File Project không còn tồn tại nên không khóa được.",
        notFile: "Đường dẫn Project không phải là file (có thể là thư mục) nên không khóa được.",
        stillWritable: "Không khóa được file (vẫn ghi được). Hãy chạy Menu bằng quyền Administrator hoặc kiểm tra quyền thư mục/ổ đĩa.",
        stillLocked: "Chưa mở khóa được file. Hãy chạy Menu bằng quyền Administrator rồi thử lại.",
        internal: "Không thực hiện được khóa/mở khóa Project (lỗi nội bộ).",
        saveFail: "Đã khóa/mở khóa file nhưng không lưu được cài đặt. Hãy bật/tắt lại công tắc.",
        readonlyOnly: "Chỉ khóa được mức Chỉ đọc (ổ không phải NTFS hoặc thiếu quyền) — kém chắc hơn khóa cứng."
    };
    const STATE = {
        off: "Trạng thái file: chưa khóa (ai cũng sửa được)",
        hard: "Trạng thái file: ĐÃ KHÓA CỨNG (Chỉ đọc + cấm ghi NTFS)",
        readonly: "Trạng thái file: ĐÃ KHÓA mức Chỉ đọc (chưa đặt được quyền NTFS)",
        missing: "Trạng thái file: không tìm thấy file Project",
        unknown: "Trạng thái file: không đọc được"
    };
    const BADGE = { off: "Đang tắt", hard: "Đã khóa cứng", readonly: "Khóa Chỉ đọc", warn: "Cần kiểm tra" };

    const api = window.electronAPI;
    const currentPj = () => {
        const v = String(getSetting("projectPath", "") || "").trim();
        return v === "Chưa chọn project" ? "" : v;
    };
    const isOn = () => getSetting("projectLockEnabled") === true || getSetting("projectLockEnabled") === "true";
    const reasonMsg = (r) => {
        switch (r && r.reason) {
            case "no_project": return MSG.noProject;
            case "missing": return MSG.missing;
            case "not_a_file": return MSG.notFile;
            case "still_writable": return MSG.stillWritable;
            case "unlock_failed": case "still_locked": return MSG.stillLocked;
            default: return MSG.internal;
        }
    };

    function setBadge(text, cls) {
        if (!badge) return;
        badge.textContent = text;
        badge.className = "badge " + cls;
    }
    function render(stateText, pj) {
        if (!statusEl) return;
        statusEl.textContent = "";
        const l1 = document.createElement("div");
        l1.textContent = stateText;
        const l2 = document.createElement("div");
        const lab = document.createElement("span");
        lab.textContent = "Project:";
        const val = document.createElement("span");
        val.textContent = " " + (pj || "—");
        l2.appendChild(lab);
        l2.appendChild(val);
        statusEl.appendChild(l1);
        statusEl.appendChild(l2);
    }

    // Đọc trạng thái THẬT của file trên ổ đĩa rồi vẽ lại badge + dòng trạng thái.
    async function refresh() {
        const pj = currentPj();
        if (!api?.projectLockStatus) { setBadge(BADGE.warn, "badge-soon"); render(STATE.unknown, pj); return; }
        let st = null;
        try { st = await api.projectLockStatus(pj); } catch (e) { st = null; }
        if (!st) { setBadge(BADGE.warn, "badge-soon"); render(STATE.unknown, pj); return; }
        if (pj && st.exists === false) { setBadge(BADGE.warn, "badge-soon"); render(STATE.missing, pj); return; }
        if (st.locked && st.level === "hard") { setBadge(BADGE.hard, "badge-live"); render(STATE.hard, pj); return; }
        if (st.locked) { setBadge(BADGE.readonly, "badge-live"); render(STATE.readonly, pj); return; }
        // Chưa khóa: nếu công tắc đang BẬT mà file chưa khóa -> báo "Cần kiểm tra" (vd file bị gỡ khóa từ bên ngoài).
        setBadge(isOn() ? BADGE.warn : BADGE.off, "badge-soon");
        render(STATE.off, pj);
    }

    cb.checked = isOn();
    refresh();
    window.addEventListener("focus", refresh);

    cb.addEventListener("change", async () => {
        const want = cb.checked;
        const pj = currentPj();
        if (want && !pj) { cb.checked = false; alert(MSG.noProject); return; }
        if (!api?.projectLockSet) { cb.checked = !want; alert(MSG.noApi); return; }
        cb.disabled = true;
        try {
            let r = null;
            try { r = await api.projectLockSet({ enabled: want, projectPath: pj }); } catch (e) { r = null; }
            if (!r || r.ok !== true) {
                cb.checked = !want; // việc khóa/mở khóa THẤT BẠI -> công tắc quay về đúng trạng thái thật
                alert(reasonMsg(r));
                return;
            }
            if (!saveSetting("projectLockEnabled", want)) { alert(MSG.saveFail); return; }
            if (want && r.level === "readonly") alert(MSG.readonlyOnly);
        } finally {
            cb.disabled = false;
            refresh();
        }
    });

    // Gọi khi người dùng đổi Pj (Chọn PJ / Lưu PJ): nếu đang bật khóa -> mở khóa Pj cũ, khóa Pj mới.
    window.__projectLockSync = async function () {
        if (!isOn() || !api?.projectLockSet) { refresh(); return; }
        let r = null;
        try { r = await api.projectLockSet({ enabled: true, projectPath: currentPj() }); } catch (e) { r = null; }
        if (!r || r.ok !== true) alert(reasonMsg(r));
        refresh();
    };
}

/* ================= SOUNDCARD (AUDIO INTERFACE) ================= */
// TASK A71 — tham số thứ 3 `placeholderText` (tuỳ chọn, mặc định "Chọn Soundcard..." như cũ) để
// hàm này dùng lại được cho SYSTEM_AUDIO select (mục 4 bên dưới) mà không đổi hành vi/lời gọi cũ.
// TASK A76-FIX — tham số thứ 4 `kind` (mặc định "audioinput" = hành vi cũ, các nơi gọi cũ không đổi).
// Truyền "audiooutput" cho Audio Output: liệt kê RIÊNG loa/tai nghe, KHÔNG lẫn với danh sách input.
async function populateSoundcardOptions(selectEl, selectedValue, placeholderText = "Chọn Soundcard...", kind = "audioinput", withLoopback = false) {
    if (!navigator.mediaDevices?.enumerateDevices) {
        return { foundInRealList: false };
    }

    try {
        // Cần xin quyền mic trước thì enumerateDevices mới trả về label thật
        // (nếu người dùng từ chối, vẫn liệt kê được device nhưng label rỗng)
        try {
            const tmpStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            tmpStream.getTracks().forEach(track => track.stop());
        } catch (permErr) {
            console.warn("Không có quyền mic, danh sách soundcard có thể thiếu tên:", permErr);
        }

        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter(d => d.kind === kind);

        selectEl.innerHTML = `<option value="">${placeholderText}</option>`;

        inputs.forEach((device, idx) => {
            const opt = document.createElement("option");
            opt.value = device.deviceId;
            opt.textContent = device.label || `${kind === "audiooutput" ? "Output" : "Soundcard"} ${idx + 1}`;
            selectEl.appendChild(opt);
        });

        // TASK A78 — chỉ SYSTEM_AUDIO: thêm lựa chọn loopback "Speaker01" (đường âm thanh phát ra của DAW).
        // Thêm bằng JS (không đổi HTML). Id đặc biệt "loopback:system" — khớp LOOPBACK_DEVICE_ID ở audioSource.js.
        if (withLoopback) {
            const lb = document.createElement("option");
            lb.value = "loopback:system";
            lb.textContent = "Speaker01 (loopback – đường âm thanh DAW)";
            selectEl.insertBefore(lb, selectEl.options[1] || null);
        }

        // S2 mục 9 — phải phân biệt được: selectedValue có thật sự nằm trong danh sách device
        // THẬT vừa liệt kê hay không (khác với việc UI có 1 <option> hiển thị cho nó hay không —
        // option fallback bên dưới KHÔNG tính là "tồn tại thật").
        const foundInRealList = !selectedValue ? false : (withLoopback && selectedValue === "loopback:system") || inputs.some((d) => d.deviceId === selectedValue);

        if (selectedValue) {
            const match = [...selectEl.options].find(o => o.value === selectedValue);
            if (match) {
                selectEl.value = selectedValue;
            } else {
                // Thiết bị đã lưu không còn trong danh sách hiện tại (đổi máy/rút dây...):
                // vẫn giữ lại lựa chọn cũ để KHÔNG MẤT setting (mục 6: không tự xoá), thêm vào
                // cuối danh sách chỉ để UI có gì đó hiển thị — KHÔNG coi đây là "device khả dụng".
                const fallbackOpt = document.createElement("option");
                fallbackOpt.value = selectedValue;
                fallbackOpt.textContent = `(Đã lưu trước đó) ${selectedValue}`;
                selectEl.appendChild(fallbackOpt);
                selectEl.value = selectedValue;
            }
        }

        return { foundInRealList };
    } catch (err) {
        console.error("Không thể liệt kê thiết bị audio:", err);
        return { foundInRealList: false };
    }
}

function updateSoundcardDisplays(foundInRealList = false) {
    const saved = getSetting("selectedSoundcard");
    const savedId = getSetting("selectedSoundcardId");
    const modalDisplay = document.getElementById("statusSoundcardModal");
    if (modalDisplay) {
        modalDisplay.textContent = saved || "Chưa chọn soundcard nào";
    }

    // S2 mục 3/4 — 3 trạng thái RÕ RÀNG, dựa DUY NHẤT vào selectedSoundcardId (không đổi tên
    // field, không tạo field song song). KHÔNG dùng chữ "Connected" — S2 chưa test stream thật,
    // đó là việc của S3 (AUDIO SIGNAL: OK/NO AUDIO SIGNAL).
    const badge = document.getElementById("soundcardStatusBadge");
    if (!badge) return;

    if (!savedId) {
        // A. Chưa chọn
        badge.textContent = "⚠ Chưa chọn Audio Interface";
        badge.className = "badge badge-warn";
    } else if (foundInRealList) {
        // B. Đã chọn và device vẫn tồn tại trong enumerateDevices() hiện tại
        badge.textContent = "● Đã chọn Audio Interface";
        badge.className = "badge badge-live";
    } else {
        // C. Đã lưu ID nhưng device hiện KHÔNG còn trong danh sách thật -> không giả vờ connected,
        // không tự xoá setting (mục 6), không tự fallback sang device khác.
        badge.textContent = "⚠ Audio Interface không khả dụng";
        badge.className = "badge badge-warn";
    }
}

function initMidiSection() {
    const select = document.getElementById("midiPortSelect");
    const saveBtn = document.getElementById("saveMidiBtn");
    const dashPill = document.getElementById("dashMidiPill");
    if (!select) return;

    // --- Cập nhật Dashboard MIDI pill theo cấu hình đã lưu ---
    // TASK B30.1 — logic tính trạng thái pill nay nằm DUY NHẤT ở getMidiDashboardPillState()
    // (appSettings.js), cả vị trí này và vị trí monkey-patch bên dưới (~dòng 1465) đều gọi hàm
    // đó, tránh 2 nguồn sự thật khác nhau.
    function updateDashboardMidiPill() {
        if (!dashPill) return;
        const state = getMidiDashboardPillState();
        dashPill.textContent = state.text;
        dashPill.className = state.className;
        dashPill.title = state.title;
    }

    async function populatePorts() {
        const saved = getSetting("midiOutputPort");
        const ports = await listMidiOutputs();

        select.innerHTML = '<option value="">Chọn cổng MIDI...</option>';
        ports.forEach((port) => {
            const opt = document.createElement("option");
            opt.value = port.name;
            opt.textContent = port.name;
            select.appendChild(opt);
        });

        if (saved) {
            const match = [...select.options].find((o) => o.value === saved);
            // TASK B30.1: cập nhật hint NGAY khi vừa so khớp xong với danh sách MIDI thật —
            // không thêm bất kỳ lệnh dò MIDI mới nào, chỉ dùng lại kết quả `match` đã có sẵn ở trên.
            setMidiPortAvailabilityHint(!!match);
            if (match) {
                select.value = saved;
            } else {
                const fallbackOpt = document.createElement("option");
                fallbackOpt.value = saved;
                fallbackOpt.textContent = "(Đã lưu trước đó) " + saved;
                fallbackOpt.dataset.stale = "true"; // TASK B30.1: đánh dấu để nơi khác (dòng ~1465) biết mà không cần dò lại MIDI
                select.appendChild(fallbackOpt);
                select.value = saved;
            }
        }

        if (ports.length === 0) {
            console.warn("Không tìm thấy cổng MIDI nào — kiểm tra đã tạo cổng ảo (vd loopMIDI) chưa.");
        }

        updateDashboardMidiPill();
    }

    populatePorts();

    document.getElementById("btnRefreshMidiPorts")?.addEventListener("click", populatePorts);

    document.getElementById("saveMidiBtn")?.addEventListener("click", () => {
        if (!select.value) {
            alert("Vui lòng chọn 1 cổng MIDI trước.");
            return;
        }

        saveSetting("midiOutputPort", select.value);
        // TASK B30.1: re-tính hint theo đúng option đang được chọn NGAY LÚC LƯU (dữ liệu dataset
        // đã có sẵn từ populatePorts(), không dò MIDI mới) — phòng trường hợp người dùng đổi
        // sang cổng khác trước khi bấm Lưu, khác với cổng lúc mở trang.
        const selectedOpt = select.options[select.selectedIndex];
        setMidiPortAvailabilityHint(!(selectedOpt && selectedOpt.dataset.stale === "true"));
        updateSetupStatus();
        updateSetupProgress();
        notifySetupChanged();
        updateDashboardMidiPill();

        // Phản hồi trực quan cho người dùng
        if (saveBtn) {
            const original = saveBtn.textContent;
            saveBtn.textContent = "✅ Đã lưu";
            saveBtn.disabled = true;
            setTimeout(() => {
                saveBtn.textContent = original;
                saveBtn.disabled = false;
            }, 1500);
        }

        // KHÔNG đóng modal nữa - Setup MIDI hiện tại là panel trực tiếp, không phải modal
        // document.getElementById("midiModal")?.classList.remove("show");
    });

    document.getElementById("btnTestMidiNote")?.addEventListener("click", async () => {
        if (!select.value) {
            alert("Chọn cổng MIDI trước khi test.");
            return;
        }
        saveSetting("midiOutputPort", select.value); // lưu tạm để hàm gửi MIDI dùng đúng cổng đang chọn lúc test
        notifySetupChanged(); // MIDI-RECOVERY-01 — báo main process mở lại driver theo cổng vừa chọn TRƯỚC khi gửi (IPC giữ đúng thứ tự)

        const note = parseInt(document.getElementById("midiTestNote")?.value, 10) || 0;
        const ok = await sendMidiNotePulse(note, 100, 0, 150);
        // MIDI-MASTER-01 Phase 1 — log vào Monitor SAU khi biết kết quả thật (sửa "PASS giả", xem
        // ghi chú trong setupMidiMonitor.js). Lưu ý: ok=true chỉ có nghĩa là lệnh gửi qua Web MIDI
        // API không bị từ chối ở tầng trình duyệt — KHÔNG xác nhận phần cứng/DAW đã nhận được.
        window.MidiMonitor?.logTestResult("NOTE", note, ok, ok ? null : "kiểm tra lại cổng MIDI đã chọn");
        if (!ok) {
            const r = window.getLastMidiSendResult?.();
            alert("Không gửi được" + (r && r.reason ? ` (${r.reason}${r.detail ? ": " + r.detail : ""})` : "") + " — xem dòng log trong Monitor để biết tầng lỗi.");
        }
    });

    document.getElementById("btnTestMidiCC")?.addEventListener("click", async () => {
        if (!select.value) {
            alert("Chọn cổng MIDI trước khi test.");
            return;
        }
        saveSetting("midiOutputPort", select.value);
        notifySetupChanged(); // MIDI-RECOVERY-01 — như nút Test Note

        const cc = parseInt(document.getElementById("midiTestCC")?.value, 10) || 0;
        const value = parseInt(document.getElementById("midiTestCCValue")?.value, 10) || 0;
        const ok = await sendMidiCC(cc, value, 0);
        window.MidiMonitor?.logTestResult(`CC${cc}`, value, ok, ok ? null : "kiểm tra lại cổng MIDI đã chọn");
        if (!ok) {
            const r = window.getLastMidiSendResult?.();
            alert("Không gửi được" + (r && r.reason ? ` (${r.reason}${r.detail ? ": " + r.detail : ""})` : "") + " — xem dòng log trong Monitor để biết tầng lỗi.");
        }
    });

    // MIDI-PCPB-01 — Pitch Bend + Program Change: tạo thêm 2 hàng test (bằng JS, không sửa HTML) và bật 2 badge "Sắp ra mắt".
    (function initPcPbTest() {
        const ccBtn = document.getElementById("btnTestMidiCC");
        const ccRow = ccBtn && ccBtn.closest(".midi-test-row");
        if (!ccRow || document.getElementById("btnTestMidiPC")) return;
        const mk = (html) => { const d = document.createElement("div"); d.className = "midi-test-row"; d.innerHTML = html; return d; };
        const pcRow = mk('<label>Program Change (0-127)</label><input type="number" id="midiTestPC" min="0" max="127" value="0"><button id="btnTestMidiPC" class="setup-btn">Gửi Program</button>');
        const pbRow = mk('<label>Pitch Bend (-8192…8191)</label><input type="number" id="midiTestPB" min="-8192" max="8191" value="0" style="width:90px;"><button id="btnTestMidiPB" class="setup-btn">Gửi Pitch Bend</button>');
        ccRow.after(pcRow); pcRow.after(pbRow);
        const card = ccRow.closest(".panel-card");
        if (card) {
            card.querySelectorAll(".badge-soon").forEach((b) => {
                if (/Pitch Bend|Program Change/.test(b.textContent)) b.className = b.className.replace("badge-soon", "badge-live");
            });
            const hint = card.querySelector("p.hint-text");
            if (hint) hint.textContent = "NOTE ON, CC, Program Change và Pitch Bend đều có nút gửi thật ở trên (echo thật khi bấm). Gửi thành công chỉ có nghĩa lệnh đã được đưa tới cổng MIDI — chưa xác nhận DAW đã nhận.";
        }
        async function sendTest(label, fn, shown) {
            if (!select.value) { alert("Chọn cổng MIDI trước khi test."); return; }
            saveSetting("midiOutputPort", select.value);
            notifySetupChanged();
            const ok = await fn();
            window.MidiMonitor?.logTestResult(label, shown, ok, ok ? null : "kiểm tra lại cổng MIDI đã chọn");
            if (!ok) {
                const r = window.getLastMidiSendResult?.();
                alert("Không gửi được" + (r && r.reason ? ` (${r.reason}${r.detail ? ": " + r.detail : ""})` : "") + " — xem dòng log trong Monitor để biết tầng lỗi.");
            }
        }
        document.getElementById("btnTestMidiPC").addEventListener("click", () => {
            const p = Math.max(0, Math.min(127, parseInt(document.getElementById("midiTestPC").value, 10) || 0));
            sendTest("PROGRAM", () => sendMidiProgramChange(p, 0), p);
        });
        document.getElementById("btnTestMidiPB").addEventListener("click", () => {
            const v = Math.max(-8192, Math.min(8191, parseInt(document.getElementById("midiTestPB").value, 10) || 0));
            sendTest("PITCH", () => sendMidiPitchBend(v + 8192, 0), v);
        });
    })();

    // --- Auto-refresh khi cắm/rút thiết bị MIDI (Web MIDI statechange) ---
    if (typeof getMidiAccess === "function") {
        getMidiAccess()
            .then((access) => {
                access.onstatechange = () => populatePorts();
            })
            .catch((err) => console.warn("Web MIDI statechange không khả dụng:", err));
    }
}

function initSoundcardSection() {
    const select = document.getElementById("soundcardSelect");
    if (!select) return;

    const savedId = getSetting("selectedSoundcardId");
    populateSoundcardOptions(select, savedId).then(({ foundInRealList }) => {
        // TASK B26.2 — chỉ cập nhật hint khi ĐÃ THỰC SỰ có deviceId đã lưu để so sánh; nếu chưa
        // từng chọn gì (savedId rỗng) thì để nguyên null, không tự kết luận "unavailable" sai.
        if (savedId) setSoundcardAvailabilityHint(foundInRealList);
        updateSoundcardDisplays(foundInRealList);
        updateSetupProgress();
    });

    // Làm mới danh sách mỗi lần mở modal (thiết bị có thể đã thay đổi)
    document.getElementById("openSoundcardModal")?.addEventListener("click", () => {
        const currentSavedId = getSetting("selectedSoundcardId");
        populateSoundcardOptions(select, currentSavedId).then(({ foundInRealList }) => {
            if (currentSavedId) setSoundcardAvailabilityHint(foundInRealList);
            updateSoundcardDisplays(foundInRealList);
            updateSetupProgress();
        });
    });

    document.getElementById("btnSelectSoundcard")?.addEventListener("click", () => {
        if (!select.value) {
            alert("Vui lòng chọn một soundcard trước.");
            return;
        }

        // Lưu TÊN để hiển thị (giống DAW/Auto-Tune), deviceId lưu riêng để dùng kỹ thuật sau này
        const label = select.selectedOptions[0]?.textContent || select.value;
        saveSetting("selectedSoundcard", label);
        saveSetting("selectedSoundcardId", select.value);
        // TASK A73-01 — PHÁT HIỆN REGRESSION: bản merge trước A73 đã làm mất dòng ghi
        // "selectedMicDeviceId" (key mà createMicSource()/getMicDeviceId() trong audioSource.js
        // THẬT SỰ đọc — đã audit + khoá bằng test ở A72AiLifecycle.verify.js mục A72.6, từng PASS
        // trên baseline trước). Thiếu dòng này = giao diện "đã chọn Soundcard" nhưng MIC runtime
        // vẫn dùng mic mặc định OS, y hệt GAP-3 mà A65/A70/A72 đã lần lượt ghi nhận. Khôi phục lại
        // ĐÚNG hành vi đã xác minh — không đổi UI, không đổi tên field nào khác.
        saveSetting("selectedMicDeviceId", select.value || "");

        // S2 mục 5 — chỉ cấu hình + lưu + refresh UI status, KHÔNG restart KeyEngine/BPM/MOD/VU,
        // KHÔNG tạo AudioContext/getUserMedia mới cho pipeline chính. Refresh lại đúng bằng cách
        // liệt kê danh sách thật lần nữa để biết chắc device vừa lưu có thật trong danh sách hay
        // không (an toàn hơn tự suy đoán từ select.value, tránh sai lệch nếu chọn nhầm option fallback).
        populateSoundcardOptions(select, select.value).then(({ foundInRealList }) => {
            setSoundcardAvailabilityHint(foundInRealList); // TASK B26.2
            updateSoundcardDisplays(foundInRealList);
            updateSetupProgress();
        });
        updateSetupStatus();
        updateSetupProgress();
        notifySetupChanged();
        alert("Đã lưu soundcard");
    });

    document.getElementById("btnClearAlert")?.addEventListener("click", () => {
        const modalDisplay = document.getElementById("statusSoundcardModal");
        if (modalDisplay) modalDisplay.classList.remove("status-missing");
    });
}

/* ================= SYSTEM_AUDIO (TASK A71 — độc lập hoàn toàn với MIC/Soundcard ở trên) ================= */
// Quy tắc bắt buộc A71: KHÔNG ghi đè selectedSoundcardId, KHÔNG tự chọn MIC làm SYSTEM_AUDIO,
// KHÔNG tự fallback khi thiết bị đã lưu không còn tồn tại (chỉ hiển thị "không khả dụng").
function updateSystemAudioStatusBadge(foundInRealList) {
    const savedId = getSetting("selectedSystemAudioDeviceId");
    const badge = document.getElementById("systemAudioStatusBadge");
    if (!badge) return;

    if (!savedId) {
        badge.textContent = "⚠ Chưa chọn SYSTEM_AUDIO";
        badge.className = "badge badge-warn";
    } else if (foundInRealList) {
        badge.textContent = "● Đã chọn SYSTEM_AUDIO";
        badge.className = "badge badge-live";
    } else {
        // Đã lưu deviceId nhưng KHÔNG còn trong danh sách audioinput hiện tại — vẫn giữ nguyên
        // giá trị đã lưu (không tự xoá, không tự chuyển thiết bị khác — đúng mục B đề bài A71).
        badge.textContent = "⚠ SYSTEM_AUDIO đã chọn không còn khả dụng";
        badge.className = "badge badge-warn";
    }
}

// TASK A71 — badge trạng thái RUNTIME (khác badge ở trên: badge trên = "đã LƯU gì", badge này =
// "cửa sổ Menu đang THẤY gì ngay lúc này"). Ánh xạ tối thiểu, không suy diễn thêm ý nghĩa.
function renderSystemAudioStateBadge(payload) {
    const el = document.getElementById("systemAudioStateBadge");
    if (!el) return;
    const state = payload?.state || "NO_DEVICE";
    const map = {
        NO_DEVICE: ["NO_DEVICE", "badge badge-warn"],
        STARTING: ["STARTING…", "badge badge-warn"],
        RUNNING: ["● RUNNING", "badge badge-live"],
        ERROR: ["✕ ERROR", "badge badge-unwired"],
        STOPPING: ["STOPPED", "badge badge-warn"],
    };
    const [text, cls] = map[state] || [state, "badge badge-warn"];
    el.textContent = text;
    el.className = cls;
}

function initSystemAudioSection() {
    const select = document.getElementById("systemAudioSelect");
    if (!select) return;

    const savedId = getSetting("selectedSystemAudioDeviceId");
    populateSoundcardOptions(select, savedId, "— None / Chưa chọn thiết bị —", "audioinput", true).then(({ foundInRealList }) => {
        updateSystemAudioStatusBadge(foundInRealList);
        // TASK A76-FIX-R1 (R1-05) — báo cho readiness biết thiết bị đã lưu còn thật hay không.
        if (savedId && typeof setSystemAudioAvailabilityHint === "function") setSystemAudioAvailabilityHint(foundInRealList);
        if (typeof updateSetupProgress === "function") updateSetupProgress();
    });

    document.getElementById("btnSelectSystemAudio")?.addEventListener("click", () => {
        // select.value === "" hợp lệ ở đây (chính là None) — KHÔNG chặn như soundcard cũ, vì
        // "chọn None" là 1 hành động hợp lệ tường minh của SYSTEM_AUDIO (mục A đề bài A71).
        saveSetting("selectedSystemAudioDeviceId", select.value || "");
        populateSoundcardOptions(select, select.value, "— None / Chưa chọn thiết bị —", "audioinput", true).then(({ foundInRealList }) => {
            updateSystemAudioStatusBadge(foundInRealList);
            if (typeof setSystemAudioAvailabilityHint === "function") setSystemAudioAvailabilityHint(select.value ? foundInRealList : null); // A76-FIX-R1
            if (typeof updateSetupProgress === "function") updateSetupProgress(); // A76-FIX-R1: Setup X/10 cập nhật ngay sau khi chọn
        });
        notifySetupChanged(); // cửa sổ Menu (nếu đang mở) tự stop()/start() lại với deviceId mới — cơ chế A65/C62 có sẵn
        alert(select.value ? "Đã lưu SYSTEM_AUDIO." : "Đã đặt SYSTEM_AUDIO về None (NO_DEVICE).");
    });

    document.getElementById("btnClearSystemAudio")?.addEventListener("click", () => {
        select.value = "";
        saveSetting("selectedSystemAudioDeviceId", "");
        updateSystemAudioStatusBadge(false);
        if (typeof setSystemAudioAvailabilityHint === "function") setSystemAudioAvailabilityHint(null); // A76-FIX-R1
        if (typeof updateSetupProgress === "function") updateSetupProgress();
        notifySetupChanged();
    });

    // TASK A71 — trạng thái RUNTIME sống: hỏi giá trị hiện có ngay khi mở Setup (phòng trường hợp
    // Menu đã RUNNING từ trước, không có transition mới nào để mà "push" sang), rồi lắng nghe mọi
    // thay đổi tiếp theo qua IPC (main.js relay từ renderer.js của cửa sổ Menu).
    window.electronAPI?.getSystemAudioState?.().then((payload) => renderSystemAudioStateBadge(payload));
    window.electronAPI?.onSystemAudioStateChange?.((payload) => renderSystemAudioStateBadge(payload));
}

/* ================= MIC INPUT (TASK A76-FIX) — route riêng: audioinput -> selectedMicDeviceId -> createMicSource() ================= */
// Không phụ thuộc selectedSoundcardId / selectedSystemAudioDeviceId, không fallback ngầm sang SYSTEM_AUDIO.
function updateMicStatusBadge(foundInRealList) {
    const savedId = getSetting("selectedMicDeviceId");
    const badge = document.getElementById("micStatusBadge");
    if (!badge) return;
    if (!savedId) {
        badge.textContent = "⚠ Dùng mic mặc định hệ thống";
        badge.className = "badge badge-warn";
    } else if (foundInRealList) {
        badge.textContent = "● Đã chọn MIC Input";
        badge.className = "badge badge-live";
    } else {
        // Giữ nguyên deviceId đã lưu, KHÔNG tự đổi sang thiết bị khác.
        badge.textContent = "⚠ MIC đã chọn không còn khả dụng";
        badge.className = "badge badge-warn";
    }
}

function renderMicStateBadge(payload) {
    const el = document.getElementById("micStateBadge");
    if (!el) return;
    const state = payload?.state || "NO_DEVICE";
    const map = {
        NO_DEVICE: ["NO_DEVICE", "badge badge-warn"],
        STARTING: ["STARTING…", "badge badge-warn"],
        RUNNING: ["● RUNNING", "badge badge-live"],
        ERROR: ["✕ ERROR", "badge badge-unwired"],
        STOPPING: ["STOPPED", "badge badge-warn"],
    };
    const [text, cls] = map[state] || [state, "badge badge-warn"];
    el.textContent = text;
    el.className = cls;
}

/* ================= MASTER INPUT (TASK MASTER-VU-01) — route riêng: audioinput -> selectedMasterDeviceId -> createDawMasterSource() ================= */
// Card dựng bằng JS ngay sau card "MIC Input" (KHÔNG đổi setup.html). Không dùng chung key với MIC/SYSTEM_AUDIO.
function updateMasterStatusBadge(foundInRealList) {
    const savedId = getSetting("selectedMasterDeviceId");
    const badge = document.getElementById("masterStatusBadge");
    if (!badge) return;
    if (!savedId) { badge.textContent = "⚠ Chưa chọn MASTER Input (MASTER VU đứng im)"; badge.className = "badge badge-warn"; }
    else if (foundInRealList) { badge.textContent = "● Đã chọn MASTER Input"; badge.className = "badge badge-live"; }
    else { badge.textContent = "⚠ MASTER đã chọn không còn khả dụng"; badge.className = "badge badge-warn"; }
}

function initMasterInputSection() {
    const micSel = document.getElementById("micSelect");
    if (!micSel || document.getElementById("masterSelect")) return; // thiếu card MIC, hoặc đã dựng rồi
    const anchor = micSel.closest(".panel-card");
    if (!anchor) return;
    const card = document.createElement("div");
    card.className = "panel-card";
    card.innerHTML = '<div class="panel-card-title">🎚 MASTER Input <span class="badge badge-live">Nguồn cho MASTER VU</span></div>'
        + '<p class="hint-text">Đường âm thanh <b>RIÊNG</b> cho thanh MASTER trên Menu — chọn đầu vào của soundcard đang nhận lại '
        + '<b>Output 1 + 2</b> (Main của DAW; thường là kênh Loopback/Return của soundcard). Tách biệt hoàn toàn khỏi MIC và SYSTEM_AUDIO. '
        + 'Chưa chọn = MASTER VU đứng im.</p>'
        + '<div style="margin-bottom:10px;"><span id="masterStatusBadge" class="badge badge-warn">⚠ Chưa chọn MASTER Input</span></div>'
        + '<select id="masterSelect" class="ph-select"><option value="">— None / Chưa chọn thiết bị —</option></select>'
        + '<div class="row-buttons"><button id="btnSelectMaster" class="setup-btn">Chọn MASTER Input</button>'
        + '<button id="btnClearMaster" class="setup-btn">Đặt về None</button></div>';
    anchor.insertAdjacentElement("afterend", card);

    const select = document.getElementById("masterSelect");
    const PLACEHOLDER = "— None / Chưa chọn thiết bị —";
    const refresh = (val) => populateSoundcardOptions(select, val, PLACEHOLDER, "audioinput").then(({ foundInRealList }) => updateMasterStatusBadge(foundInRealList));
    refresh(getSetting("selectedMasterDeviceId"));

    document.getElementById("btnSelectMaster")?.addEventListener("click", () => {
        saveSetting("selectedMasterDeviceId", select.value || ""); // chỉ ghi ĐÚNG 1 key (MASTER)
        refresh(select.value);
        notifySetupChanged(); // Menu tự mở lại MASTER VU với thiết bị mới
        alert(select.value ? "Đã lưu MASTER Input." : "Đã đặt MASTER về None (MASTER VU đứng im).");
    });
    document.getElementById("btnClearMaster")?.addEventListener("click", () => {
        select.value = "";
        saveSetting("selectedMasterDeviceId", "");
        updateMasterStatusBadge(false);
        notifySetupChanged();
    });
}

function initMicSection() {
    const select = document.getElementById("micSelect");
    if (!select) return;
    const MIC_PLACEHOLDER = "— None / Dùng mic mặc định hệ thống —";

    populateSoundcardOptions(select, getSetting("selectedMicDeviceId"), MIC_PLACEHOLDER, "audioinput").then(({ foundInRealList }) => {
        updateMicStatusBadge(foundInRealList);
    });

    document.getElementById("btnSelectMic")?.addEventListener("click", () => {
        // Chỉ ghi ĐÚNG 1 key (MIC); không đụng các route khác.
        saveSetting("selectedMicDeviceId", select.value || "");
        populateSoundcardOptions(select, select.value, MIC_PLACEHOLDER, "audioinput").then(({ foundInRealList }) => {
            updateMicStatusBadge(foundInRealList);
        });
        notifySetupChanged(); // Menu tự đổi MIC khi selectedMicDeviceId thay đổi (cơ chế B72 có sẵn)
        alert(select.value ? "Đã lưu MIC Input." : "Đã đặt MIC về None (dùng mic mặc định hệ thống).");
    });

    document.getElementById("btnClearMic")?.addEventListener("click", () => {
        select.value = "";
        saveSetting("selectedMicDeviceId", "");
        updateMicStatusBadge(false);
        notifySetupChanged();
    });

    window.electronAPI?.getMicState?.().then((payload) => renderMicStateBadge(payload));
    window.electronAPI?.onMicStateChange?.((payload) => renderMicStateBadge(payload));
}

/* ================= AUDIO OUTPUT (TASK A76-FIX) — route riêng: audiooutput -> selectedAudioOutputDeviceId -> applyAudioOutputSetting() ================= */
// Danh sách lấy từ kind === "audiooutput". KHÔNG bao giờ ghi vào selectedMicDeviceId /
// selectedSystemAudioDeviceId, KHÔNG đổi output mặc định của Windows.
function updateOutputStatusBadge(foundInRealList) {
    const savedId = getSetting("selectedAudioOutputDeviceId");
    const badge = document.getElementById("outputStatusBadge");
    if (!badge) return;
    if (!savedId) {
        badge.textContent = "⚠ Dùng output mặc định hệ thống";
        badge.className = "badge badge-warn";
    } else if (foundInRealList) {
        badge.textContent = "● Đã chọn Audio Output";
        badge.className = "badge badge-live";
    } else {
        badge.textContent = "⚠ Output đã chọn không còn khả dụng";
        badge.className = "badge badge-warn";
    }
}

// Payload từ Menu (applyAudioOutputSetting): { state: "DEFAULT" | "APPLIED" | "ERROR", requested, actual, error }
function renderOutputStateBadge(payload) {
    const el = document.getElementById("outputStateBadge");
    if (!el) return;
    const state = payload?.state;
    const map = {
        DEFAULT: ["DEFAULT (output hệ thống)", "badge badge-warn"],
        APPLIED: ["● APPLIED", "badge badge-live"],
        ERROR: ["✕ ERROR", "badge badge-unwired"],
    };
    const [text, cls] = map[state] || ["CHƯA XÁC NHẬN", "badge badge-warn"];
    el.textContent = text;
    el.className = cls;
}

function initOutputSection() {
    const select = document.getElementById("outputSelect");
    if (!select) return;
    const OUTPUT_PLACEHOLDER = "— None / Output mặc định hệ thống —";

    populateSoundcardOptions(select, getSetting("selectedAudioOutputDeviceId"), OUTPUT_PLACEHOLDER, "audiooutput").then(({ foundInRealList }) => {
        updateOutputStatusBadge(foundInRealList);
    });

    document.getElementById("btnSelectOutput")?.addEventListener("click", () => {
        saveSetting("selectedAudioOutputDeviceId", select.value || "");
        populateSoundcardOptions(select, select.value, OUTPUT_PLACEHOLDER, "audiooutput").then(({ foundInRealList }) => {
            updateOutputStatusBadge(foundInRealList);
        });
        notifySetupChanged(); // Menu gọi applyAudioOutputSetting() khi selectedAudioOutputDeviceId đổi
        alert(select.value ? "Đã lưu Audio Output." : "Đã đặt Audio Output về None (output mặc định hệ thống).");
    });

    document.getElementById("btnClearOutput")?.addEventListener("click", () => {
        select.value = "";
        saveSetting("selectedAudioOutputDeviceId", "");
        updateOutputStatusBadge(false);
        notifySetupChanged();
    });

    window.electronAPI?.getOutputState?.().then((payload) => renderOutputStateBadge(payload));
    window.electronAPI?.onOutputStateChange?.((payload) => renderOutputStateBadge(payload));
}

/* ================= LINK PRO: BACKUP / RESTORE ================= */
function initLinkProSection() {
    const checkAutoRestore = document.getElementById("checkAutoRestore");
    if (checkAutoRestore) {
        checkAutoRestore.checked =
            getSetting("autoRestoreOnDawStart") === true ||
            getSetting("autoRestoreOnDawStart") === "true";

        checkAutoRestore.addEventListener("change", () => {
            saveSetting("autoRestoreOnDawStart", checkAutoRestore.checked);
        });
    }

    document.getElementById("btnBackupLink")?.addEventListener("click", async () => {
        if (!window.electronAPI?.exportBackup) {
            console.warn("electronAPI.exportBackup không khả dụng");
            alert("Chức năng Backup chưa khả dụng");
            return;
        }

        try {
            // TASK A78: backup phải chứa bản MỚI NHẤT, không phải state cũ trong bộ nhớ cửa sổ Setup.
            if (refreshFromSharedFile?.() === false) {
                alert("Không đọc được cài đặt mới nhất — chưa tạo Backup");
                return;
            }
            const path = await window.electronAPI.exportBackup(appSettings);
            if (path) alert("Đã backup vào:\n" + path);
        } catch (err) {
            console.error("Backup lỗi:", err);
            alert("Backup thất bại");
        }
    });

    document.getElementById("btnRestoreLink")?.addEventListener("click", async () => {
        if (!window.electronAPI?.importBackup) {
            console.warn("electronAPI.importBackup không khả dụng");
            alert("Chức năng Restore chưa khả dụng");
            return;
        }

        try {
            const data = await window.electronAPI.importBackup();
            if (!data) return;

            if (!confirm("Restore sẽ ghi đè toàn bộ cài đặt hiện tại. Tiếp tục?")) {
                return;
            }

            // TASK A-SETUP: file restore phải là object thường; lưu thất bại thì hoàn tác + báo lỗi,
            // KHÔNG reload như thể đã thành công.
            if (data === null || typeof data !== "object" || Array.isArray(data)) {
                alert("File backup không hợp lệ");
                return;
            }
            // TASK A78 — hợp đồng HIỆN TẠI của Restore (theo code): MERGE — chỉ ghi các trường có trong
            // file backup, giữ các trường khác (dù hộp thoại ghi "ghi đè toàn bộ"). Không đổi hành vi
            // sản phẩm; chỉ bảo đảm merge trên bản MỚI NHẤT trong file, không phải state cũ trong bộ nhớ.
            if (refreshFromSharedFile?.() === false) {
                alert("Không đọc được cài đặt mới nhất — chưa Restore để tránh ghi đè");
                return;
            }
            const previous = appSettings;
            appSettings = { ...appSettings, ...data };
            if (saveSetup?.(Object.keys(data)) === false) {
                appSettings = previous;
                alert("Restore thất bại (không ghi được file cài đặt)");
                return;
            }
            notifySetupChanged();

            // Nạp lại trang để mọi ô hiển thị (radio, checkbox, input...) đồng bộ với dữ liệu vừa restore
            location.reload();
        } catch (err) {
            console.error("Restore lỗi:", err);
            alert("Restore thất bại");
        }
    });
}

function setStatus(id, ready, label) {
    const el = document.getElementById(id);
    if (!el) {
        return;
    }

    el.textContent = ready ? `🟢 ${label}` : `🔴 ${label}`;
    el.className = "status-item " + (ready ? "status-ready" : "status-missing");
}

function initAhkPathSection() {
    const display = document.getElementById("ahkPathDisplay");
    const downloadBtn = document.getElementById("btnDownloadAhk");

    async function refreshDisplay() {
        const saved = getSetting("ahkExePath");
        if (saved) {
            if (display) display.textContent = "✅ " + saved;
            if (downloadBtn) downloadBtn.style.display = "none";
            return;
        }

        if (display) display.textContent = "⏳ Đang dò AutoHotkey...";

        if (!window.electronAPI?.findAhkPath) {
            if (display) display.textContent = "❌ Chưa thiết lập";
            if (downloadBtn) downloadBtn.style.display = "";
            return;
        }

        try {
            const found = await window.electronAPI.findAhkPath();
            if (found) {
                saveSetting("ahkExePath", found);
                if (display) display.textContent = "✅ " + found;
                if (downloadBtn) downloadBtn.style.display = "none";
            } else {
                if (display) display.textContent = '❌ Chưa cài AutoHotkey — bấm "Tải & Cài AutoHotkey" bên dưới';
                if (downloadBtn) downloadBtn.style.display = "";
            }
        } catch (err) {
            console.error("findAhkPath lỗi:", err);
            if (display) display.textContent = "❌ Chưa thiết lập";
            if (downloadBtn) downloadBtn.style.display = "";
        }
    }

    refreshDisplay();

    downloadBtn?.addEventListener("click", async () => {
        if (!window.electronAPI?.downloadAhk) {
            alert("Chức năng tải AutoHotkey chưa khả dụng");
            return;
        }

        if (!confirm('Tải và cài AutoHotkey v2 (bắt buộc để dùng tính năng "Lấy tọa độ")?')) {
            return;
        }

        const originalText = downloadBtn.textContent;
        downloadBtn.textContent = "⏳ Đang tải...";
        downloadBtn.disabled = true;

        try {
            const result = await window.electronAPI.downloadAhk();
            if (result.success) {
                alert('Đã tải xong, trình cài đặt AutoHotkey đang mở — cài xong thì bấm lại nút này (hoặc mở lại Setup) để app tự nhận diện.');
                await refreshDisplay();
            } else {
                alert("Lỗi: " + result.error);
            }
        } catch (err) {
            console.error("downloadAhk lỗi:", err);
            alert("Có lỗi xảy ra khi tải AutoHotkey");
        } finally {
            downloadBtn.textContent = originalText;
            downloadBtn.disabled = false;
        }
    });

    document.getElementById("btnSelectAhkPath")?.addEventListener("click", async () => {
        if (!window.electronAPI?.selectFile) {
            alert("Chức năng chọn file chưa khả dụng");
            return;
        }

        try {
            const filePath = await window.electronAPI.selectFile({
                filters: [{ name: "Ứng dụng", extensions: ["exe"] }]
            });
            if (filePath) {
                saveSetting("ahkExePath", filePath);
                if (display) display.textContent = "✅ " + filePath;
                if (downloadBtn) downloadBtn.style.display = "none";
            }
        } catch (err) {
            console.error("Chọn đường dẫn AutoHotkey lỗi:", err);
        }
    });
}

function updateCoordDawLabel() {
    const label = document.getElementById("coordDawLabel");
    if (!label) return;

    const daw = getSetting("selectedDAW");
    if (!daw) {
        label.textContent = "⚠ Chưa chọn DAW — chọn DAW trước khi lấy tọa độ";
        label.style.color = "#ff5252";
    } else {
        label.textContent = `📍 Đang thiết lập tọa độ cho: ${daw}`;
        label.style.color = "";
    }
}

// Đã bỏ khối "TRẠNG THÁI SETUP" (checklist chấm xanh) vì dư thừa — Setup vẫn hoạt động
// bình thường, chỉ không hiển thị từng mục nữa. Giữ hàm rỗng thay vì xóa hết ~11 chỗ gọi
// updateSetupStatus() rải rác trong file, để không phải sửa từng nơi một cách rủi ro.
function updateSetupStatus() {
    // no-op — xem ghi chú phía trên
}

function updateSetupProgress() {
    const total = 10; // TASK A75-10 — 9 mục cũ + 1 mục SYSTEM_AUDIO mới (xem appSettings.js getSetupReadinessChecklist)
    const ready = countSetupReady();

    const percent = Math.round((ready / total) * 100);
    const text = document.getElementById("setupProgressText");
    const fill = document.getElementById("setupProgressFill");
    if (text) {
        text.textContent = `${ready}/${total} (${percent}%)`;
    }
    if (fill) {
        fill.style.width = percent + "%";
    }

    updateCoordDawLabel();
}

function isSetupComplete() {
    return isSetupFullyComplete();
}

// TASK A-SETUP — Preset: danh sách trường được lưu/nạp. Giữ NGUYÊN 10 trường cũ (preset cũ vẫn nạp
// được) và thêm các trường cấu hình thiết bị/đường dẫn thật đang có trong appSettings.
const PRESET_FIELDS = [
    "selectedDAW", "selectedAutoKey", "selectedAutoTune", "selectedBrowser", "selectedSoundcard",
    "autokey1", "autokey2", "autotunekey", "chromatic", "launchDAW",
    // bổ sung (preset cũ thiếu các trường này vẫn nạp bình thường — chỉ áp những trường có mặt)
    "selectedSoundcardId", "selectedSystemAudioDeviceId", "selectedMicDeviceId", "selectedMasterDeviceId",
    "selectedAudioOutputDeviceId", "midiOutputPort", "selectedBrowserPath", "selectedDAWPath"
];

function savePreset() {
    if (typeof appSettings === "undefined") {
        console.warn("appSettings chưa sẵn sàng");
        return;
    }

    if (refreshFromSharedFile?.() === false) {
        alert("Không đọc được cài đặt mới nhất — chưa lưu Preset để tránh ghi đè");
        return;
    }

    const preset = {};
    PRESET_FIELDS.forEach((key) => { preset[key] = getSetting(key); });
    appSettings.autoMenuPreset = preset;

    // TASK A-SETUP: chỉ báo "Đã lưu" khi ghi file THẬT sự thành công.
    if (saveSetup?.(["autoMenuPreset"]) === false) {
        alert("Lưu Preset thất bại (không ghi được file cài đặt)");
        return;
    }
    alert("Đã lưu Preset");
}

function loadPreset() {
    if (typeof appSettings === "undefined") {
        console.warn("appSettings chưa sẵn sàng");
        return;
    }

    if (refreshFromSharedFile?.() === false) {
        alert("Không đọc được cài đặt mới nhất — chưa tải Preset để tránh ghi đè");
        return;
    }
    const preset = appSettings.autoMenuPreset;

    if (!preset) {
        alert("Chưa có Preset");
        return;
    }
    if (typeof preset !== "object" || Array.isArray(preset)) {
        alert("Preset bị hỏng, không thể tải");
        return;
    }

    // Chỉ áp các trường thuộc danh sách; bỏ qua undefined/null/"" (không xoá cấu hình hiện có khi
    // preset thiếu giá trị) nhưng áp cả boolean false (trước đây launchDAW=false KHÔNG bao giờ được nạp).
    const before = {};
    const changes = {};
    PRESET_FIELDS.forEach((key) => {
        if (!Object.prototype.hasOwnProperty.call(preset, key)) return;
        const v = preset[key];
        if (v === undefined || v === null || v === "") return;
        if (v !== appSettings[key]) { before[key] = appSettings[key]; changes[key] = v; }
    });

    const keys = Object.keys(changes);
    if (keys.length === 0) {
        alert("Preset trùng cấu hình hiện tại — không có gì thay đổi");
        return;
    }

    keys.forEach((key) => { appSettings[key] = changes[key]; });

    if (saveSetup?.(keys) === false) {
        keys.forEach((key) => { appSettings[key] = before[key]; }); // hoàn tác, không để bộ nhớ lệch file
        alert("Tải Preset thất bại (không ghi được file cài đặt)");
        return;
    }

    updateSetupStatus();
    updateSetupProgress();
    notifySetupChanged();
    alert("Đã tải Preset (" + keys.length + " mục thay đổi). Mở lại Setup để thấy các ô được cập nhật.");
}

/* ==========================================================
   DB-SETUP-01 — Setup > Database: nối thẻ có sẵn với kênh IPC thật (song-db-op).
   Không đổi HTML: tìm phần tử theo thứ tự trong #panel-database. Logic thật ở core/reference/SongDbAdmin.js.
   ========================================================== */
(function setupDatabasePanel() {
    function init() {
        var panel = document.getElementById("panel-database");
        if (!panel) return;
        var api = window.electronAPI || {};
        var badge = panel.querySelector(".panel-card-title .badge");
        var hint = panel.querySelector(".hint-text");
        var vals = panel.querySelectorAll(".status-card .status-value");
        var btns = panel.querySelectorAll(".row-buttons .setup-btn"); // Import, Export, Rebuild, Cache
        if (vals.length < 6 || btns.length < 4) return;
        var syncBtn = document.createElement("button"); // DB-SYNC-01: nút thứ 5 (tạo bằng JS, không sửa HTML)
        syncBtn.className = "setup-btn";
        syncBtn.textContent = "🔄 Đồng bộ";
        btns[0].parentNode.appendChild(syncBtn);
        btns = panel.querySelectorAll(".row-buttons .setup-btn");
        var syncLine = document.createElement("div");
        syncLine.className = "hint-text";
        syncLine.style.minHeight = "16px";
        btns[0].parentNode.parentNode.appendChild(syncLine);
        var out = document.createElement("div");
        out.className = "hint-text";
        out.style.minHeight = "16px";
        btns[0].parentNode.parentNode.appendChild(out);
        var wired = typeof api.songDbOp === "function";

        function setBadge(ok) {
            if (!badge) return;
            badge.className = "badge " + (ok ? "badge-live" : "badge-unwired");
            badge.textContent = ok ? "Đã nối IPC" : "Chưa có IPC";
        }
        function say(t) { out.textContent = t || ""; }
        function setVal(i, text, real) {
            vals[i].textContent = text;
            vals[i].classList.toggle("status-value--dim", !real);
        }
        function dash() { for (var i = 0; i < 6; i++) setVal(i, "—", false); }
        function fmt(t, a) { return t.replace(/\{(\d+)\}/g, function (m, n) { return a[+n]; }); }

        function paintSync(r) {
            var y = r && r.sync;
            if (r && r.syncing) { syncLine.textContent = "Đang đồng bộ với server…"; return; }
            if (!y) { syncLine.textContent = "Đồng bộ server: chưa chạy lần nào (tự chạy sau khi mở app và mỗi 10 phút)."; return; }
            var t = new Date(y.at).toLocaleTimeString();
            syncLine.textContent = y.ok
                ? fmt("Đồng bộ server lúc {0}: kéo về {1} bài, điền Key {2}, đẩy lên {3}.", [t, y.pulled, y.filled, y.pushed]) + (y.pending ? fmt(" Còn {0} bài chờ lượt sau.", [y.pending]) : "")
                : fmt("Đồng bộ server lúc {0} lỗi: {1}", [t, y.error || "không rõ"]);
        }
        function paint(r) {
            if (!r || !r.ok) { dash(); say(fmt("Lỗi: {0}", [(r && r.error) || "Không đọc được dữ liệu."])); return; }
            paintSync(r);
            setVal(0, String(r.count), true);
            setVal(1, String(r.artists), true);
            setVal(2, r.count ? fmt("{0}/{1} có Key", [r.withKey, r.count]) : "0", true);
            setVal(3, r.withBpm ? fmt("{0}/{1} · TB {2}", [r.withBpm, r.count, r.bpmAvg]) : (r.count ? fmt("0/{0} có BPM", [r.count]) : "0"), true);
            setVal(4, fmt("{0} mục trong bộ nhớ đệm", [r.cache]), true);
            setVal(5, r.topKeys && r.topKeys.length ? fmt("Key nhiều nhất: {0} ({1} bài)", [r.topKeys[0].key, r.topKeys[0].count]) : "Chưa có dữ liệu", true);
        }
        function refresh() {
            if (!wired) { setBadge(false); dash(); return Promise.resolve(); }
            return Promise.resolve(api.songDbOp({ type: "stats" })).then(function (r) { setBadge(!!(r && r.ok)); paint(r); })
                .catch(function () { setBadge(false); dash(); });
        }
        function run(type, after) {
            if (!wired) { say("Không kết nối được với app (thiếu IPC)."); return; }
            Array.prototype.forEach.call(btns, function (b) { b.disabled = true; });
            Promise.resolve(api.songDbOp({ type: type })).then(function (r) {
                if (!r || !r.ok) say(fmt("Lỗi: {0}", [(r && r.error) || "Không thực hiện được."]));
                else if (r.canceled) say("Đã hủy.");
                else say(after(r));
                return refresh();
            }).catch(function () { say("Không thực hiện được."); }).then(function () {
                Array.prototype.forEach.call(btns, function (b) { b.disabled = !wired; });
            });
        }

        if (hint) hint.textContent = "Dữ liệu thật nằm ở data/songs.json. Số liệu đọc trực tiếp từ file — chưa có bài thì hiện 0, không bịa số.";
        btns[0].addEventListener("click", function () {
            run("import", function (r) { return fmt("Đã nhập: thêm {0}, trùng {1}, lỗi {2}.", [r.added, r.duplicates, r.invalid]); });
        });
        btns[1].addEventListener("click", function () {
            run("export", function (r) { return fmt("Đã xuất {0} bài ra file.", [r.count]); });
        });
        btns[2].addEventListener("click", function () {
            if (!confirm("Dựng lại Database? App sẽ bỏ bản ghi sai/trùng và lưu bản sao songs.json.bak.")) return;
            run("rebuild", function (r) {
                return r.changed ? fmt("Dựng lại xong: {0} → {1} bài (bỏ {2} bản sai, {3} bản trùng).", [r.before, r.after, r.invalid, r.duplicates])
                    : "Dữ liệu đã sạch, không có gì cần dựng lại.";
            });
        });
        btns[3].addEventListener("click", function () {
            run("clearCache", function (r) { return fmt("Đã xóa {0} mục bộ nhớ đệm.", [r.cleared]); });
        });
        btns[4].addEventListener("click", function () {
            run("sync", function (r) {
                return r.ok === false ? fmt("Lỗi: {0}", [r.error]) : fmt("Đồng bộ xong: kéo về {0} bài, điền Key {1}, đẩy lên {2}.", [r.pulled, r.filled, r.pushed]);
            });
        });

        Array.prototype.forEach.call(btns, function (b) { b.disabled = !wired; });
        refresh();
        window.addEventListener("focus", refresh);
        var nav = document.querySelector('[data-panel="panel-database"]');
        if (nav) nav.addEventListener("click", function () { setTimeout(refresh, 30); });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();

/* ==========================================================
   KHỞI TẠO KHI DOM SẴN SÀNG
   (thay vì chạy toàn bộ ở top-level, phụ thuộc vào vị trí <script>)
   ========================================================== */
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSetupPage);
} else {
    initSetupPage();
}

/* ==========================================================
   BỔ SUNG TÍNH NĂNG MỚI — KHÔNG SỬA GÌ PHẦN TRÊN
   ==========================================================
   1. Hoàn thiện MIDI Output (đã có cơ sở, bổ sung thêm)
   2. Thêm Tự động khởi động: lưu đường dẫn loopMIDI + Studio One
   ========================================================== */

/* --- Bổ sung hàm trợ giúp nếu chưa có --- */
if (typeof getSetting === "function" && !window._setupMidiPatched) {

  /* --- Hoàn thiện/Mở rộng: initMidiSection --- */
  const originalInitMidiSection = window.initMidiSection;
  window.initMidiSection = function() {
    if (originalInitMidiSection) originalInitMidiSection.apply(this, arguments);

    const portSelect = document.getElementById("midiPortSelect");
    const saveBtn = document.getElementById("saveMidiBtn");
    const dashMidiPill = document.getElementById("dashMidiPill");

    // Cập nhật Dashboard MIDI pill khi lưu
    // TASK B30.1 — dùng CHUNG getMidiDashboardPillState() với updateDashboardMidiPill() ở trên
    // (~dòng 1011), tránh 2 nguồn sự thật khác nhau. Hint đã được set bởi click handler chính
    // (~dòng 1068) ngay trước khi patch này chạy (setTimeout 50ms sau).
    if (saveBtn && !saveBtn._hasMidiPillPatch) {
      saveBtn._hasMidiPillPatch = true;
      const originalOnClick = saveBtn.onclick;
      saveBtn.addEventListener("click", function() {
        setTimeout(() => {
          if (dashMidiPill) {
            const state = getMidiDashboardPillState();
            dashMidiPill.textContent = state.text;
            dashMidiPill.className = state.className;
            dashMidiPill.title = state.title;
          }
        }, 50);
      });
    }
  };

  /* --- THÊM MỚI: initAutoLaunchSection --- */
  window.initAutoLaunchSection = function() {
    const selectLoopMidiBtn = document.getElementById("selectLoopMidiPath");
    const selectDawBtn = document.getElementById("selectDawPath");
    const loopMidiPathEl = document.getElementById("loopMidiPath");
    const dawPathEl = document.getElementById("dawExePath");
    const autoLaunchToggle = document.getElementById("autoLaunchToggle");
    const savePathsBtn = document.getElementById("saveAutoLaunchBtn");

    // Khôi phục giá trị đã lưu
    const savedLoopMidi = getSetting("loopMidiPath", "");
    const savedDawPath = getSetting("dawExePath", "");
    const autoLaunchEnabled = getSetting("autoLaunchEnabled", true);

    if (loopMidiPathEl) loopMidiPathEl.value = savedLoopMidi;
    if (dawPathEl) dawPathEl.value = savedDawPath;
    if (autoLaunchToggle) autoLaunchToggle.checked = autoLaunchEnabled;

    // Nút chọn loopMIDI
    if (selectLoopMidiBtn && window.electronAPI?.selectFilePath) {
      selectLoopMidiBtn.addEventListener("click", async () => {
        const path = await window.electronAPI.selectFilePath({
          title: "Chọn loopMIDI.exe",
          filters: [{ name: "Chương trình", extensions: ["exe"] }],
          defaultPath: "C:\\Program Files\\loopMIDI\\loopMIDI.exe"
        });
        if (path && loopMidiPathEl) loopMidiPathEl.value = path;
      });
    }

    // Nút chọn Studio One
    if (selectDawBtn && window.electronAPI?.selectFilePath) {
      selectDawBtn.addEventListener("click", async () => {
        const path = await window.electronAPI.selectFilePath({
          title: "Chọn Studio One.exe",
          filters: [{ name: "Chương trình", extensions: ["exe"] }],
          defaultPath: "C:\\Program Files\\PreSonus\\Studio One 6\\Studio One.exe"
        });
        if (path && dawPathEl) dawPathEl.value = path;
      });
    }

    // Nút Lưu đường dẫn
    if (savePathsBtn && !savePathsBtn._hasAutoLaunchSave) {
      savePathsBtn._hasAutoLaunchSave = true;
      savePathsBtn.addEventListener("click", () => {
        const loopPath = loopMidiPathEl ? loopMidiPathEl.value.trim() : "";
        const dawPath = dawPathEl ? dawPathEl.value.trim() : "";
        const autoLaunch = autoLaunchToggle ? autoLaunchToggle.checked : true;

        // TASK A-SETUP: trước đây luôn hiện "✅ Đã lưu" kể cả khi ghi file thất bại (báo thành công giả).
        const saveOk = [
          saveSetting("loopMidiPath", loopPath),
          saveSetting("dawExePath", dawPath),
          saveSetting("autoLaunchEnabled", autoLaunch)
        ].every((r) => r !== false);

        // Cập nhật tiến độ
        if (typeof updateSetupStatus === "function") updateSetupStatus();
        if (typeof updateSetupProgress === "function") updateSetupProgress();
        if (typeof notifySetupChanged === "function") notifySetupChanged();

        // Phản hồi trực quan
        const originalText = savePathsBtn.textContent;
        savePathsBtn.textContent = saveOk ? "✅ Đã lưu" : "❌ Lưu thất bại";
        savePathsBtn.disabled = true;
        setTimeout(() => {
          savePathsBtn.textContent = originalText;
          savePathsBtn.disabled = false;
        }, 1500);
      });
    }
  };

  /* --- Gọi tự động khi Setup tải xong --- */
  const originalInitSetupPage = window.initSetupPage;
  window.initSetupPage = function() {
    if (originalInitSetupPage) originalInitSetupPage.apply(this, arguments);
    setTimeout(() => {
      if (typeof window.initAutoLaunchSection === "function") {
        window.initAutoLaunchSection();
      }
    }, 150);
  };

  window._setupMidiPatched = true;
}
"use strict";

/**
 * TUNE-NEW-01 — KeyToneBridge nhúng vào Menu (chuột phải nút TUNE -> ô "Tune New").
 * KeyToneBridge.exe (nguyên bản, không sửa) đọc tiêu đề tab YouTube do extension ghi: [45s] {VIDEOID} <Am> Tên bài
 * rồi gửi MIDI CC (Key + Scale) qua loopMIDI xuống Auto-Tune. Module này CHỈ bật/tắt chương trình đó.
 *
 * - Chạy trong thư mục dữ liệu người dùng (…/KeyToneBridge) vì exe tự ghi keytone.ini cạnh nó
 *   (thư mục cài đặt có thể không cho ghi). keytone.ini CHỈ chép lần đầu -> không ghi đè chỉnh tay của người dùng.
 * - Chỉ Windows. Menu thoát -> tắt luôn tiến trình con của mình.
 */

const path = require("path");
const fs = require("fs");

function copyTree(fsx, src, dst) {
    fsx.mkdirSync(dst, { recursive: true });
    for (const e of fsx.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, e.name), d = path.join(dst, e.name);
        if (e.isDirectory()) copyTree(fsx, s, d);
        else if (e.isFile()) fsx.copyFileSync(s, d);
    }
}

function createBridge(opts) {
    const o = opts || {};
    const fsx = o.fs || fs;
    const spawnFn = o.spawn || require("child_process").spawn;
    const platform = o.platform || process.platform;
    const srcDir = o.srcDir;   // thư mục keytone/ đi kèm app
    const workDir = o.workDir; // thư mục chạy thật
    const log = o.log || (() => {});
    let child = null;

    function ensureFiles() {
        fsx.mkdirSync(workDir, { recursive: true });
        fsx.copyFileSync(path.join(srcDir, "KeyToneBridge.exe"), path.join(workDir, "KeyToneBridge.exe")); // luôn cập nhật theo bản đi kèm
        const ini = path.join(workDir, "keytone.ini");
        if (!fsx.existsSync(ini)) fsx.copyFileSync(path.join(srcDir, "keytone.ini"), ini); // mặc định đã nối sẵn MIDI; không ghi đè về sau
        else { // chuyển bản cũ: cổng mặc định cũ "loopMIDI Port 1" -> "AUTO MENU AI" (mọi MIDI đi qua cổng của Menu); cổng người dùng tự đặt thì giữ nguyên
            const cur = fsx.readFileSync(ini, "utf8");
            const fixed = cur.replace(/^(\s*port\s*=\s*)loopMIDI Port 1\s*$/mi, "$1AUTO MENU AI");
            if (fixed !== cur) fsx.writeFileSync(ini, fixed);
        }
        const xml = path.join(srcDir, "keymidi.xml");
        if (fsx.existsSync(xml)) fsx.copyFileSync(xml, path.join(workDir, "keymidi.xml"));
        const ext = path.join(srcDir, "extension");
        if (fsx.existsSync(ext)) copyTree(fsx, ext, path.join(workDir, "extension"));
    }

    function isRunning() { return !!(child && child.exitCode === null && !child.killed); }

    function start() {
        if (platform !== "win32") return { ok: false, running: false, message: "Tune New chỉ chạy trên Windows" };
        if (isRunning()) return { ok: true, running: true, message: "đang chạy" };
        try {
            ensureFiles();
            const ch = spawnFn(path.join(workDir, "KeyToneBridge.exe"), [], { cwd: workDir, stdio: "ignore", windowsHide: false });
            child = ch;
            ch.on("error", (e) => { log("lỗi chạy: " + e.message); if (child === ch) child = null; });
            ch.on("exit", (code) => { log("đã thoát mã " + code); if (child === ch) child = null; });
            return { ok: true, running: true, message: "đã bật" };
        } catch (e) {
            child = null;
            return { ok: false, running: false, message: "không bật được: " + (e && e.message ? e.message : e) };
        }
    }

    function stop() {
        const ch = child;
        child = null;
        if (ch) { try { ch.kill(); } catch (e) { /* đã thoát */ } }
        return { ok: true, running: false, message: "đã tắt" };
    }

    return { start, stop, isRunning, ensureFiles, status: () => ({ ok: true, running: isRunning() }) };
}

module.exports = { createBridge };

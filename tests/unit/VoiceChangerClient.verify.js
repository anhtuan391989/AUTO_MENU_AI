"use strict";

// AI-VOICE-04 — kiểm tra core/integration/VoiceChangerClient.js bằng MÁY CHỦ GIẢ (http thật trên 127.0.0.1, cổng ngẫu nhiên).
// Không cần bộ đổi giọng thật, không cần Electron. Chạy: node tests/unit/VoiceChangerClient.verify.js

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { EventEmitter } = require("events");

const root = path.join(__dirname, "..", "..");
const VC = require(path.join(root, "core", "integration", "VoiceChangerClient.js"));

let pass = 0;
let fail = 0;
function check(cond, name) {
    if (cond) { pass++; } else { fail++; console.log("FAIL:", name); }
}

// ---- máy chủ giả -------------------------------------------------------
function makeFakeServer(opts) {
    const o = opts || {};
    const calls = []; // { key, val } theo thứ tự nhận
    const state = {
        serverAudioStated: 0, passThrough: 0, modelSlotIndex: -1, tran: 0, serverReadChunkSize: 192, enableServerAudio: 0,
        modelSlots: [
            { slotIndex: 0, voiceChangerType: "RVC", name: "Nam" },
            { slotIndex: 1, voiceChangerType: "RVC", name: "Nu" },
            { slotIndex: 2, voiceChangerType: null, name: "" }
        ]
    };
    const server = http.createServer((req, res) => {
        if (o.hang) return; // không bao giờ trả lời
        if (req.method === "GET" && req.url === "/info") {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(Object.assign({ status: "OK" }, state)));
            return;
        }
        if (req.method === "POST" && req.url === "/update_settings") {
            let body = "";
            req.on("data", (c) => { body += c; });
            req.on("end", () => {
                const p = new URLSearchParams(body);
                const key = p.get("key");
                const val = p.get("val");
                calls.push({ key, val, ct: req.headers["content-type"] });
                if (o.failKeys && o.failKeys.indexOf(key) >= 0) { res.statusCode = 500; res.end("{}"); return; }
                state[key] = /^-?\d+$/.test(val) ? Number(val) : val;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(Object.assign({ status: "OK" }, state)));
            });
            return;
        }
        res.statusCode = 404;
        res.end("{}");
    });
    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, calls, state }));
    });
}

function freePortClosed() {
    return new Promise((resolve) => {
        const s = http.createServer();
        s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
    });
}

function closeServer(s) { return new Promise((r) => { try { s.server.close(() => r()); s.server.closeAllConnections && s.server.closeAllConnections(); } catch { r(); } }); }

function tmpExe(name) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aivoice-"));
    const p = path.join(dir, name || "MMVCServerSIO.exe");
    fs.writeFileSync(p, "x");
    return { dir, p };
}

class FakeChild extends EventEmitter {
    constructor() { super(); this.pid = 4242; this.killed = false; }
    kill() { this.killed = true; this.emit("exit"); }
}

(async () => {
    // ===== 1. hàm thuần ====================================================
    check(VC.clampTune(99) === 12 && VC.clampTune(-99) === -12 && VC.clampTune(4.6) === 5 && VC.clampTune("abc") === 0, "clampTune giới hạn -12..12, rác => 0");
    check(VC.sanitizeSlot(0) === 0 && VC.sanitizeSlot(3) === 3 && VC.sanitizeSlot(-1) === null && VC.sanitizeSlot("x") === null && VC.sanitizeSlot(1.5) === null, "sanitizeSlot chỉ nhận số nguyên không âm");
    check(VC.SPEED_PRESETS.fast.chunk * 128 / 48000 * 1000 === 128 && VC.SPEED_PRESETS.quality.chunk === 192 && VC.SPEED_PRESETS.balanced.ms === 256, "preset tốc độ khớp 128/256/512 ms");

    const sum = VC.summarizeInfo({ serverAudioStated: 1, passThrough: false, enableServerAudio: 1, modelSlotIndex: 1, tran: 7, formantShift: 0.5, indexRatio: 0.35, serverOutputAudioGain: 1.5, serverReadChunkSize: 96,
        modelSlots: [{ slotIndex: 0, voiceChangerType: "RVC", name: "Nam" }, { slotIndex: 1, voiceChangerType: "RVC", name: "" }, { slotIndex: 2, voiceChangerType: null }] });
    check(sum.audioRunning === true && sum.passThrough === false && sum.slot === 1 && sum.tune === 7 && sum.chunkMs === 256 && sum.formant === 0.5 && sum.index === 35 && sum.outGain === 150, "summarizeInfo đọc đúng trạng thái (kể cả chất giọng, độ giống, âm lượng ra)");
    check(sum.slots.length === 2 && sum.slots[0].name === "Nam" && sum.slots[1].index === 1, "summarizeInfo chỉ liệt kê ô có giọng");
    const sumBad = VC.summarizeInfo(null);
    check(sumBad.audioRunning === false && sumBad.slot === null && sumBad.slots.length === 0, "summarizeInfo(null) không ném lỗi");

    // ===== 2. isValidExePath ===============================================
    const exe = tmpExe();
    check(VC.isValidExePath(exe.p, fs).ok === true, "exe hợp lệ được chấp nhận");
    check(VC.isValidExePath(undefined, fs).ok === false && VC.isValidExePath("   ", fs).ok === false, "rỗng/không phải chuỗi bị từ chối");
    check(VC.isValidExePath(path.join(exe.dir, "a.bat"), fs).ok === false, "đuôi khác .exe bị từ chối");
    check(VC.isValidExePath(path.join(exe.dir, "khongco.exe"), fs).ok === false, "file không tồn tại bị từ chối");
    const dirAsExe = path.join(exe.dir, "thumuc.exe");
    fs.mkdirSync(dirAsExe);
    check(VC.isValidExePath(dirAsExe, fs).ok === false, "thư mục tên .exe bị từ chối");

    // ===== 3. client với máy chủ thật giả =================================
    const S = await makeFakeServer();
    const client = VC.createClient({ port: S.port });
    const gi = await client.getInfo();
    check(gi.ok === true && gi.info && gi.info.status === "OK", "getInfo đọc được /info");
    const us = await client.updateSetting("tran", 5);
    check(us.ok === true && S.calls.length === 1 && S.calls[0].key === "tran" && S.calls[0].val === "5", "updateSetting gửi đúng key/val");
    check(/application\/x-www-form-urlencoded/.test(S.calls[0].ct), "updateSetting dùng form-urlencoded (khớp Form(...) của máy chủ)");

    // máy chủ không chạy -> không ném lỗi
    const deadPort = await freePortClosed();
    const deadClient = VC.createClient({ port: deadPort });
    const gd = await deadClient.getInfo();
    check(gd.ok === false && typeof gd.error === "string", "máy chủ tắt => ok:false, không ném lỗi");
    const ud = await deadClient.updateSetting("tran", 1);
    check(ud.ok === false, "updateSetting khi máy chủ tắt => ok:false");

    // máy chủ treo -> hết giờ
    const H = await makeFakeServer({ hang: true });
    const hangClient = VC.createClient({ port: H.port, timeoutMs: 200 });
    const t0 = Date.now();
    const gh = await hangClient.getInfo();
    check(gh.ok === false && Date.now() - t0 < 2000, "máy chủ treo => hết giờ nhanh, ok:false");
    await closeServer(H);

    // ===== 4. controller: chế độ giọng ====================================
    S.calls.length = 0;
    const ctl = VC.createController({ client, fs, spawn: () => { throw new Error("không được spawn ở bước này"); }, log: () => {} });
    const V = (slot, tune, formant, index) => ({ name: "T", slot, tune, formant, index });
    const cfg = VC.sanitizeConfig({ speed: "fast", exePath: exe.p, outGain: 150, mode: "real", voices: { male: [V(0, 2, 0, 0)], female: [V(1, 12, 0.5, 35), V(2, 7, -1, 80)] }, active: { male: 0, female: 0 } });

    let r = await ctl.applyMode("female", cfg);
    check(r.ok === true, "applyMode female ok");
    check(S.calls.map((c) => c.key).join(",") === "modelSlotIndex,tran,formantShift,indexRatio,passThrough", "female: ĐỔI Ô GIỌNG TRƯỚC, rồi cao độ, chất giọng, độ giống, cuối cùng tắt passThrough");
    check(S.calls[0].val === "1" && S.calls[1].val === "12" && S.calls[2].val === "0.5" && S.calls[3].val === "0.35" && S.calls[4].val === "0", "female: ô 1, +12, chất giọng 0.5, độ giống 0.35, passThrough 0");
    check(S.state.modelSlotIndex === 1 && S.state.tran === 12 && S.state.passThrough === 0, "trạng thái máy chủ sau female đúng");

    // mẫu thứ 2 của giới nữ
    S.calls.length = 0;
    r = await ctl.applyMode("female", VC.mergeConfig(cfg, { active: { female: 1 } }));
    check(r.ok === true && S.calls[0].val === "2" && S.calls[1].val === "7" && S.calls[2].val === "-1" && S.calls[3].val === "0.8", "female mẫu 2: ô 2, +7, chất giọng -1, độ giống 0.8");

    S.calls.length = 0;
    r = await ctl.applyMode("male", VC.mergeConfig(cfg, { voices: { male: [{ slot: 0, tune: 50 }] } }));
    check(r.ok === true && S.calls[0].val === "0" && S.calls[1].val === "12", "male: ô 0, cao độ bị kẹp về +12");

    S.calls.length = 0;
    r = await ctl.applyMode("real", cfg);
    check(r.ok === true && S.calls.length === 1 && S.calls[0].key === "passThrough" && S.calls[0].val === "1", "real: chỉ bật passThrough, KHÔNG dừng âm thanh, không đổi ô giọng");

    S.calls.length = 0;
    r = await ctl.applyMode("female", VC.sanitizeConfig({}));
    check(r.ok === false && S.calls.length === 0 && /chưa gán/.test(r.error), "chưa gán ô giọng => từ chối, không gửi lệnh nào");
    r = await ctl.applyMode("khac", cfg);
    check(r.ok === false && S.calls.length === 0, "chế độ lạ bị từ chối");

    // setParam: chỉ nhận tên trong danh sách, kẹp giá trị, quy đổi % -> 0..1
    S.calls.length = 0;
    r = await ctl.setParam("tune", -30);
    check(r.ok === true && S.calls[0].key === "tran" && S.calls[0].val === "-12", "setParam tune kẹp -12");
    r = await ctl.setParam("formant", 0.30000000000000004);
    check(r.ok === true && S.calls[1].key === "formantShift" && S.calls[1].val === "0.3", "setParam formant làm tròn 0.3");
    r = await ctl.setParam("index", 250);
    check(r.ok === true && S.calls[2].key === "indexRatio" && S.calls[2].val === "1", "setParam index kẹp 100% => 1");
    r = await ctl.setParam("outGain", 150);
    check(r.ok === true && S.calls[3].key === "serverOutputAudioGain" && S.calls[3].val === "1.5", "setParam outGain 150% => 1.5");
    const nBefore = S.calls.length;
    r = await ctl.setParam("passThrough", 1);
    check(r.ok === false && S.calls.length === nBefore, "setParam từ chối tên lạ, không gửi lệnh");
    r = await ctl.setSpeed("quality");
    check(r.ok === true && S.calls[S.calls.length - 1].key === "serverReadChunkSize" && S.calls[S.calls.length - 1].val === "192", "setSpeed quality = 192");
    r = await ctl.setSpeed("xyz");
    check(r.ok === false, "setSpeed lạ bị từ chối");

    // ===== 4b. hàm thuần của mẫu giọng ====================================
    const g1 = VC.sanitizeConfig({ voices: { male: [{}, {}, {}, {}, {}, {}] } });
    check(g1.voices.male.length === VC.MAX_VOICES && VC.MAX_VOICES === 4, "tối đa 4 mẫu giọng mỗi giới");
    check(VC.sanitizeConfig({ voices: { male: [{ name: "  Rất dài rất dài rất dài rất dài  " }] } }).voices.male[0].name.length <= VC.NAME_MAX, "tên mẫu giọng bị cắt tối đa 16 ký tự");
    check(VC.sanitizeConfig({ voices: { male: [{ name: "\u0001\u0002  " }] } }).voices.male[0].name === "Giọng 1", "tên toàn ký tự điều khiển => tên mặc định");
    check(VC.sanitizeSlot(null) === null && VC.sanitizeSlot("") === null && VC.sanitizeSlot(0) === 0, "slot null/rỗng KHÔNG bị hiểu thành ô 0");
    check(VC.clampFormant(5) === 2 && VC.clampFormant(-5) === -2 && VC.clampFormant(0.14) === 0.1 && VC.clampFormant("x") === 0, "clampFormant -2..2, 1 chữ số thập phân");
    check(VC.clampIndex(150) === 100 && VC.clampIndex(-1) === 0 && VC.clampGain(500) === 200 && VC.clampGain("x") === 100, "clampIndex 0..100, clampGain 0..200 (rác => 100)");
    const pp = VC.voiceParamPatch(VC.mergeConfig(cfg, { active: { female: 1 } }), "female", "tune", 3);
    check(pp && pp.value === 3 && pp.patch.voices.female[1].tune === 3 && pp.patch.voices.female[0].tune === 12, "voiceParamPatch chỉ đổi mẫu đang chọn");
    check(VC.voiceParamPatch(cfg, "real", "tune", 1) === null && VC.voiceParamPatch(cfg, "male", "slot", 1) === null, "voiceParamPatch từ chối giới/thông số lạ");
    const mm = VC.mergeConfig(cfg, { voices: { male: [{ slot: 5 }] } });
    check(mm.voices.male[0].slot === 5 && mm.voices.female.length === 2, "mergeConfig đổi 1 giới, giữ nguyên giới kia");
    check(VC.mergeConfig(cfg, { active: { female: 9 } }).active.female === 0, "active vượt phạm vi => về 0");
    check(VC.getActiveVoice(cfg, "female").slot === 1 && VC.getActiveVoice(cfg, "real") === null, "getActiveVoice");

    // ===== 4c. tự kết nối khi mở Menu =====================================
    check(VC.shouldAutoConnect({ autoConnect: true, exePath: exe.p }, fs) === true, "shouldAutoConnect: bật + exe hợp lệ => true");
    check(VC.shouldAutoConnect({ autoConnect: false, exePath: exe.p }, fs) === false, "shouldAutoConnect: chưa bật => false");
    check(VC.shouldAutoConnect({ autoConnect: true, exePath: "" }, fs) === false && VC.shouldAutoConnect({ autoConnect: true, exePath: path.join(exe.dir, "khongco.exe") }, fs) === false, "shouldAutoConnect: chưa chọn / exe không tồn tại => false");
    check(VC.shouldAutoConnect(null, fs) === false, "shouldAutoConnect(null) không ném lỗi");

    // ===== 5. status =======================================================
    const st = await ctl.status();
    check(st.ok && st.up === true && Array.isArray(st.slots) && st.slots.length === 2, "status khi máy chủ chạy");
    const stDead = await VC.createController({ client: deadClient, fs, log: () => {} }).status();
    check(stDead.ok && stDead.up === false, "status khi máy chủ tắt => up:false");

    // ===== 6. connect: tự mở khi chưa chạy =================================
    const fakeSrv = await makeFakeServer();
    const lateClient = VC.createClient({ port: fakeSrv.port });
    // dùng máy chủ "chưa sẵn sàng" bằng cách cho client trỏ vào cổng đóng, rồi mở cổng đó khi spawn
    const lazyPort = await freePortClosed();
    let lazyServer = null;
    const spawned = [];
    const lazyClient = VC.createClient({ port: lazyPort });
    const spawnFake = (file, args, o) => {
        const ch = new FakeChild();
        spawned.push({ file, args, o, ch });
        // sau khoảng 150 ms "bộ đổi giọng" mới lắng nghe
        setTimeout(async () => {
            lazyServer = await makeFakeServerOnPort(lazyPort);
        }, 150);
        return ch;
    };
    function makeFakeServerOnPort(port) {
        const calls = [];
        const state = { serverAudioStated: 0, passThrough: 0, modelSlotIndex: -1, tran: 0, serverReadChunkSize: 192, enableServerAudio: 0, modelSlots: [] };
        const server = http.createServer((req, res) => {
            if (req.url === "/info") { res.end(JSON.stringify(state)); return; }
            let body = "";
            req.on("data", (c) => { body += c; });
            req.on("end", () => { const p = new URLSearchParams(body); calls.push({ key: p.get("key"), val: p.get("val") }); state[p.get("key")] = Number(p.get("val")); res.end(JSON.stringify(state)); });
        });
        return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, calls, state })));
    }

    const ctl2 = VC.createController({ client: lazyClient, fs, spawn: spawnFake, platform: "linux", startPollMs: 50, startWaitMs: 5000, log: () => {} });
    const cr = await ctl2.connect(cfg);
    check(cr.ok === true, "connect: máy chủ chưa chạy -> Menu tự mở -> kết nối được");
    check(spawned.length === 1 && spawned[0].file === exe.p && spawned[0].o.windowsHide === true, "spawn đúng file đã chọn, ẩn cửa sổ console");
    check(spawned[0].o.cwd === exe.dir, "chạy trong đúng thư mục của exe");
    check(ctl2.isLaunchedByMenu() === true, "ghi nhận tiến trình do Menu mở");
    const order = lazyServer.calls.map((c) => c.key).join(",");
    check(order === "serverReadChunkSize,serverOutputAudioGain,passThrough,enableServerAudio,serverAudioStated", "connect (chế độ real): tốc độ -> âm lượng ra -> passThrough -> chế độ server -> bật âm thanh | thực tế: " + order);
    check(lazyServer.calls[1].val === "1.5", "connect: âm lượng ra 150% => 1.5");
    check(lazyServer.calls[0].val === "48", "connect: tốc độ nhanh = 48");

    // connect đang chạy + gọi lần 2 cùng lúc
    const ctl3 = VC.createController({ client: lazyClient, fs, spawn: () => { throw new Error("không spawn khi đã chạy"); }, startPollMs: 20, log: () => {} });
    const [c1, c2] = await Promise.all([ctl3.connect(cfg), ctl3.connect(cfg)]);
    check((c1.ok && !c2.ok) || (!c1.ok && c2.ok) || (c1.ok && c2.ok), "connect đồng thời không làm treo (hai lời gọi đều trả lời)");
    check(ctl3.isLaunchedByMenu() === false, "máy chủ đã chạy sẵn => Menu không tự nhận là đã mở");

    // ===== 7. disconnect / shutdown chỉ tắt tiến trình do Menu mở =========
    const execCalls = [];
    const ctlWin = VC.createController({ client: lazyClient, fs, spawn: spawnFake, platform: "win32", execFile: (f, a) => { execCalls.push([f].concat(a)); }, startPollMs: 20, startWaitMs: 3000, log: () => {} });
    // máy chủ lazy đang chạy rồi => connect sẽ KHÔNG spawn; ép spawn bằng controller có client trỏ cổng đóng riêng
    const portB = await freePortClosed();
    let serverB = null;
    const spawnB = () => { const ch = new FakeChild(); ch.pid = 777; setTimeout(async () => { serverB = await makeFakeServerOnPort(portB); }, 100); return ch; };
    const ctlB = VC.createController({ client: VC.createClient({ port: portB }), fs, spawn: spawnB, platform: "win32", execFile: (f, a) => { execCalls.push([f].concat(a)); }, startPollMs: 20, startWaitMs: 3000, log: () => {} });
    const cb = await ctlB.connect(cfg);
    check(cb.ok === true && ctlB.isLaunchedByMenu() === true, "controller B kết nối, nhận tiến trình do Menu mở");
    const dc = await ctlB.disconnect();
    check(dc.ok === true && dc.closedProcess === true, "disconnect đóng tiến trình do Menu mở");
    check(execCalls.length === 1 && execCalls[0][0] === "taskkill" && execCalls[0].indexOf("777") > 0 && execCalls[0].indexOf("/T") > 0, "Windows: taskkill đúng PID 777 và cả cây con");
    check(serverB.calls[serverB.calls.length - 1].key === "serverAudioStated" && serverB.calls[serverB.calls.length - 1].val === "0", "disconnect dừng luồng âm thanh trước");
    check(ctlB.isLaunchedByMenu() === false && ctlB.shutdown() === false, "đóng rồi thì shutdown không làm gì thêm");

    // ngắt khi máy chủ do NGƯỜI DÙNG tự mở => không kill gì
    execCalls.length = 0;
    const ctlUser = VC.createController({ client, fs, spawn: () => { throw new Error("x"); }, platform: "win32", execFile: (f, a) => { execCalls.push([f].concat(a)); }, log: () => {} });
    const du = await ctlUser.disconnect();
    check(du.ok === true && du.closedProcess === false && execCalls.length === 0, "máy chủ người dùng tự mở: chỉ dừng luồng, KHÔNG tắt tiến trình");
    check(ctlUser.shutdown() === false && execCalls.length === 0, "shutdown không đụng tới máy chủ không phải do Menu mở");

    // ===== 8. connect lỗi: chưa chọn exe / exe sai / chưa chọn thiết bị ====
    const deadCtl = VC.createController({ client: deadClient, fs, spawn: () => { throw new Error("không được spawn"); }, log: () => {} });
    let cx = await deadCtl.connect({});
    check(cx.ok === false && /Chưa chọn/.test(cx.error), "chưa chọn exe => báo lỗi rõ, không spawn");
    cx = await deadCtl.connect({ exePath: path.join(exe.dir, "khongco.exe") });
    check(cx.ok === false && /Không tìm thấy/.test(cx.error), "exe không tồn tại => báo lỗi");

    const F = await makeFakeServer({ failKeys: ["serverAudioStated"] });
    const ctlF = VC.createController({ client: VC.createClient({ port: F.port }), fs, log: () => {} });
    cx = await ctlF.connect(cfg);
    check(cx.ok === false && cx.needDevices === true && /Cài đặt thiết bị/.test(cx.error), "bật âm thanh thất bại => hướng dẫn chọn thiết bị (needDevices)");

    // ===== 9. nạp giọng: tải file lên + /load_model ==========================
    check(VC.safeRemoteName("C:\\Giọng Của Tôi\\Nữ Đẹp (v2).PTH") === "Nu_Dep_v2_.pth" || /^[A-Za-z0-9._-]+\.pth$/.test(VC.safeRemoteName("C:\\x\\Nữ Đẹp (v2).PTH")), "safeRemoteName: bỏ dấu/ký tự lạ, giữ đuôi (chữ thường)");
    check(VC.safeRemoteName("///") === "model" && VC.safeRemoteName("a/../b.index") === "b.index", "safeRemoteName: không cho thư mục / tên rỗng");
    const mdir = fs.mkdtempSync(path.join(os.tmpdir(), "aivoice-model-"));
    const pth = path.join(mdir, "Nữ Ngọt.pth"), idx = path.join(mdir, "added.index"), junk = path.join(mdir, "a.txt");
    const pthBytes = Buffer.alloc(300000, 7); pthBytes.write("ĐẦU-CUỐI", 100, "utf-8");
    fs.writeFileSync(pth, pthBytes); fs.writeFileSync(idx, "index-bytes"); fs.writeFileSync(junk, "x");
    check(VC.classifyModelFiles([pth, idx], fs).ok === true && VC.classifyModelFiles([pth], fs).indexPath === null, "classify: 1 giọng (+ 1 index) hợp lệ");
    check(VC.classifyModelFiles([], fs).ok === false && VC.classifyModelFiles([idx], fs).ok === false && VC.classifyModelFiles([pth, junk], fs).ok === false && VC.classifyModelFiles([pth, pth.replace(".pth", "2.pth")], fs).ok === false, "classify: thiếu giọng / file lạ / 2 file giọng => từ chối");
    check(VC.classifyModelFiles([path.join(mdir, "khongco.pth")], fs).ok === false, "classify: file không tồn tại => từ chối");
    check(VC.pickFreeSlot({ modelSlots: [{ voiceChangerType: "RVC" }, { voiceChangerType: null }, { voiceChangerType: null }] }) === 1 && VC.pickFreeSlot({ modelSlots: [{ voiceChangerType: "RVC" }, { voiceChangerType: "None" }] }) === 1 && VC.pickFreeSlot({ modelSlots: [{ voiceChangerType: "RVC" }] }) === 1 && VC.pickFreeSlot({}) === null, "pickFreeSlot: ô trống đầu tiên; hết ô thì ô kế; không có danh sách => null");

    function makeLoaderServer(o) {
        const opt = o || {};
        const rec = { uploads: [], loads: [], order: [] };
        const slots = [{ slotIndex: 0, voiceChangerType: "RVC", name: "Cu" }, { slotIndex: 1, voiceChangerType: null, name: "" }, { slotIndex: 2, voiceChangerType: null, name: "" }];
        const server = http.createServer((req, res) => {
            const chunks = [];
            req.on("data", (c) => chunks.push(c));
            req.on("end", () => {
                const body = Buffer.concat(chunks);
                if (req.method === "GET" && req.url === "/info") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ status: "OK", modelSlots: slots })); return; }
                if (req.url === "/upload_file") {
                    const ct = req.headers["content-type"] || "";
                    const b = (ct.match(/boundary=(.+)$/) || [])[1];
                    const parts = body.toString("latin1").split("--" + b).filter((x) => /Content-Disposition/.test(x));
                    const rec1 = { ctLen: Number(req.headers["content-length"]), bodyLen: body.length };
                    parts.forEach((part) => {
                        const name = (part.match(/name="([^"]+)"/) || [])[1];
                        const data = part.slice(part.indexOf("\r\n\r\n") + 4, part.length - 2);
                        if (name === "filename") rec1.filename = Buffer.from(data, "latin1").toString("utf-8");
                        if (name === "file") { rec1.file = Buffer.from(data, "latin1"); rec1.fileFilename = (part.match(/filename="([^"]*)"/) || [])[1]; }
                    });
                    rec.uploads.push(rec1); rec.order.push("upload");
                    res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ status: "OK" })); return;
                }
                if (req.url === "/load_model") {
                    const p = new URLSearchParams(body.toString("utf-8"));
                    const params = JSON.parse(p.get("params"));
                    rec.loads.push({ slot: p.get("slot"), isHalf: p.get("isHalf"), params }); rec.order.push("load");
                    if (!opt.neverFill) setTimeout(() => { slots[Number(p.get("slot"))] = { slotIndex: Number(p.get("slot")), voiceChangerType: "RVC", name: opt.slotName || "Nu_Ngot" }; }, opt.fillDelay || 120);
                    res.setHeader("Content-Type", "application/json"); res.end("null"); return;
                }
                res.statusCode = 404; res.end("{}");
            });
        });
        return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, rec })));
    }
    const L = await makeLoaderServer();
    const ctlL = VC.createController({ client: VC.createClient({ port: L.port }), fs, loadPollMs: 40, loadWaitMs: 4000, log: () => {} });
    let lr = await ctlL.loadModel([pth, idx]);
    check(lr.ok === true && lr.slot === 1 && lr.name === "Nu_Ngot" && lr.hasIndex === true, "loadModel: nạp vào ô trống đầu tiên (1), trả tên model từ engine | " + JSON.stringify(lr));
    check(L.rec.order.join(",") === "upload,upload,load", "loadModel: tải giọng -> tải index -> /load_model");
    const u0 = L.rec.uploads[0];
    check(u0.filename === u0.fileFilename && /^[A-Za-z0-9._-]+\.pth$/.test(u0.filename) && u0.file.equals(pthBytes), "upload: tên file an toàn, nội dung đúng từng byte (300 KB), Content-Length khớp");
    check(u0.ctLen === u0.bodyLen, "upload: Content-Length đúng bằng dung lượng thực gửi");
    check(L.rec.uploads[1].filename.endsWith(".index") && L.rec.uploads[1].file.toString() === "index-bytes", "upload index đúng");
    const ld = L.rec.loads[0];
    check(ld.slot === "1" && ld.isHalf === "false" && ld.params.voiceChangerType === "RVC" && ld.params.slot === 1 && ld.params.isSampleMode === false && ld.params.sampleId === "", "load_model: slot, isHalf, voiceChangerType RVC, không phải chế độ mẫu");
    check(ld.params.files.length === 2 && ld.params.files[0].kind === "rvcModel" && ld.params.files[0].dir === "" && ld.params.files[1].kind === "rvcIndex" && ld.params.files[0].name === u0.filename, "load_model: danh sách file đúng kind/dir/tên đã tải");
    await closeServer(L);

    const L2 = await makeLoaderServer({ neverFill: true });
    const ctlL2 = VC.createController({ client: VC.createClient({ port: L2.port }), fs, loadPollMs: 30, loadWaitMs: 300, log: () => {} });
    lr = await ctlL2.loadModel([pth]);
    check(lr.ok === false && /chưa nạp xong/.test(lr.error) && L2.rec.loads[0].params.files.length === 1, "engine không nạp (trả 200 nhưng ô vẫn trống) => báo lỗi, chỉ gửi file giọng");
    await closeServer(L2);
    lr = await VC.createController({ client: deadClient, fs, log: () => {} }).loadModel([pth]);
    check(lr.ok === false && /chưa chạy/.test(lr.error), "engine chưa chạy => báo bấm KẾT NỐI trước");
    lr = await ctlL.loadModel([junk]);
    check(lr.ok === false, "file sai loại => từ chối trước khi gửi");
    fs.rmSync(mdir, { recursive: true, force: true });

    // ===== dọn ===========================================================
    await closeServer(S); await closeServer(fakeSrv); await closeServer(F);
    if (lazyServer) await closeServer(lazyServer);
    if (serverB) await closeServer(serverB);
    fs.rmSync(exe.dir, { recursive: true, force: true });

    console.log("VoiceChangerClient: " + pass + " pass, " + fail + " fail");
    process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("LỖI TEST:", e); process.exit(2); });

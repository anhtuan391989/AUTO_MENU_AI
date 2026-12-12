# -*- coding: utf-8 -*-
"""
tests/test_key_vote.py — Kiểm thử phần "bỏ phiếu theo thời lượng" của core/fast_key_detector.py (KEY-VOTE-01)
Chạy:  python tests/test_key_vote.py
Dùng WAV tổng hợp (không cần file nhạc thật, không cần librosa). KHÔNG đo độ đúng trên nhạc thật —
việc đó dùng tools/keybench/run_bench.py (xem báo cáo KEY-VOTE-01).
"""
import json, os, subprocess, sys, tempfile
import numpy as np
import soundfile as sf

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
from core import fast_key_detector as fk  # noqa: E402

SR = 44100
PASS, FAIL = 0, 0


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("  [PASS] " + name)
    else:
        FAIL += 1
        print("  [FAIL] %s  %s" % (name, detail))


def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12.0)


def tone(freq, t):
    return sum(a * np.sin(2 * np.pi * freq * k * t) for k, a in ((1, 1.0), (2, 0.35), (3, 0.15)))


# Mỗi hợp âm 1,5 giây (nhạc thật đổi hợp âm nhanh): một đoạn 12 giây thấy đủ vòng C-F-G-C, không bị nhầm sang key khác.
def render(progression, sec_per_chord=1.5, loops=1, shift=0):
    """progression: list of (bass_midi, [chord_midi...]) -> mảng float. shift = dịch cao độ (bán cung)."""
    parts = []
    for _ in range(loops):
        for bass, notes in progression:
            t = np.arange(int(SR * sec_per_chord)) / SR
            env = np.minimum(1.0, t * 20) * np.exp(-t * 0.15)
            y = 1.4 * tone(midi_hz(bass + shift), t)
            for n in notes:
                y = y + 0.8 * tone(midi_hz(n + shift), t)
            parts.append(y * env)
    return np.concatenate(parts)


def write_wav(path, y):
    sf.write(path, (y / np.abs(y).max() * 0.8).astype("float32"), SR)
    return path


def c_major_prog():   # C - F - G - C
    return [(36, [60, 64, 67]), (41, [65, 69, 72]), (43, [67, 71, 74]), (36, [60, 64, 67])]


def main():
    tmp = tempfile.mkdtemp()
    saved_switch = fk.VOTE_UPLOAD_ENABLED

    print("== Mặc định an toàn ==")
    check("VOTE_UPLOAD_ENABLED mặc định TẮT", saved_switch is False)

    print("== Bài C trưởng dài ~3 phút ==")
    p = write_wav(os.path.join(tmp, "c.wav"), render(c_major_prog(), loops=32))
    r = fk.analyze_file(p)
    check("key chính vẫn là C trưởng", r["key"] == "C" and r["scale"] == "major", r["key_label"])
    for f in ("vote_key", "vote_share", "vote_second", "vote_second_share", "vote_windows", "vote_windows_total",
              "vote_top3", "vote_agrees", "vote_gate_pass", "vote_ok"):
        check("có trường '%s'" % f, f in r)
    check("bỏ phiếu ra C, đồng ý với chấm cả bài", r["vote_key"] == "C" and r["vote_agrees"] is True, str(r.get("vote_key")))
    check("đủ đoạn bỏ phiếu (>= %d) và C chiếm đa số" % fk.VOTE_MIN_WINDOWS,
          r["vote_windows"] >= fk.VOTE_MIN_WINDOWS and r["vote_share"] >= 0.5, "%s đoạn, share=%s" % (r["vote_windows"], r["vote_share"]))
    check("TẮT công tắc: cổng qua nhưng KHÔNG nâng confidence (<= 0.54) và vote_ok = False",
          r["vote_gate_pass"] is True and r["vote_ok"] is False and r["confidence"] <= fk.MAX_CONFIDENCE, str(r["confidence"]))

    print("== BẬT công tắc (chỉ trong test) ==")
    fk.VOTE_UPLOAD_ENABLED = True
    try:
        r_on = fk.analyze_file(p)
        check("bài rõ ràng: vote_ok = True, confidence trong [0.55, 0.70]",
              r_on["vote_ok"] is True and 0.55 <= r_on["confidence"] <= 0.70, str(r_on["confidence"]))

        # nửa bài C trưởng, nửa bài D trưởng (lên tone) -> hai key chia đôi thời lượng -> KHÔNG được coi là chắc
        half = render(c_major_prog(), loops=16)
        mod = np.concatenate([half, render(c_major_prog(), loops=16, shift=2)])
        pm = write_wav(os.path.join(tmp, "mod.wav"), mod)
        rm = fk.analyze_file(pm)
        check("bài đổi key chia đôi (C -> D): hai key nhiều phiếu nhất là C và D",
              {rm["vote_key"], rm["vote_second"]} == {"C", "D"}, "%s / %s" % (rm["vote_key"], rm["vote_second"]))
        check("bài đổi key chia đôi: vote_ok = False, confidence <= 0.54 dù công tắc BẬT",
              rm["vote_ok"] is False and rm["confidence"] <= fk.MAX_CONFIDENCE, "%s share=%s 2nd=%s" % (rm["confidence"], rm["vote_share"], rm["vote_second_share"]))
    finally:
        fk.VOTE_UPLOAD_ENABLED = saved_switch

    print("== Đoạn im lặng không bỏ phiếu ==")
    seg = render(c_major_prog(), loops=16)
    gap = np.zeros(SR * 60, dtype=np.float64)
    ps = write_wav(os.path.join(tmp, "gap.wav"), np.concatenate([seg, gap, seg]))
    rs = fk.analyze_file(ps)
    check("có đoạn im lặng giữa bài: số đoạn có phiếu < tổng số đoạn", rs["vote_windows"] < rs["vote_windows_total"],
          "%s / %s" % (rs["vote_windows"], rs["vote_windows_total"]))
    check("đoạn im lặng không làm lệch key: vẫn ra C", rs["vote_key"] == "C" and rs["key"] == "C", "%s / %s" % (rs["vote_key"], rs["key"]))

    print("== Hàm phụ ==")
    check("C (0) và Am (21) là cặp trưởng/thứ song song", fk._is_relative_pair(0, 21) and fk._is_relative_pair(21, 0))
    check("C (0) và A trưởng (9) KHÔNG phải cặp song song", not fk._is_relative_pair(0, 9))
    check("C (0) và Cm (12) KHÔNG phải cặp song song", not fk._is_relative_pair(0, 12))
    check("_key_name: 0 -> C, 21 -> Am, 15 -> D#m", fk._key_name(0) == "C" and fk._key_name(21) == "Am" and fk._key_name(15) == "D#m")
    empty = fk._vote_keys([], 120.0)
    check("không có khung nào -> không có key bỏ phiếu, 0 đoạn hợp lệ", empty["key"] is None and empty["windows_valid"] == 0)

    print("== CLI --json có các trường bỏ phiếu ==")
    out = subprocess.run([sys.executable, os.path.join(ROOT, "core", "fast_key_detector.py"), p, "--json"], capture_output=True, text=True)
    j = json.loads(out.stdout) if out.returncode == 0 else {}
    check("CLI thoát 0, in vote_key = C", out.returncode == 0 and j.get("vote_key") == "C", out.stderr[-200:])

    print("\n%d PASS / %d FAIL" % (PASS, FAIL))
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())

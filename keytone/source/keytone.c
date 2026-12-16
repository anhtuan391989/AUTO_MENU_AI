/*
 * KeyTone Bridge
 * Doc tieu de tab YouTube (do extension "YouTube Bridge for ToolPro" ghi vao)
 * dang: [45s] {VIDEOID} <Am> Ten bai hat
 * roi gui MIDI CC (key + scale) qua loopMIDI de Cubase dieu khien Auto-Tune Pro.
 */
#include <wchar.h>
#include <wctype.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <ctype.h>

#ifndef TEST_PARSE
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmsystem.h>
#include <conio.h>
#endif

typedef struct {
    int found;
    char vid[32];
    char tone[8];
} TitleInfo;

static const char *NOTE_NAMES[12] = {"C","C#","D","D#","E","F","F#","G","G#","A","A#","B"};

/* Phan tich tieu de: tra ve 1 neu dung dinh dang cua extension */
static int parse_title(const wchar_t *t, TitleInfo *out) {
    const wchar_t *p = t;
    out->found = 0;
    out->vid[0] = 0;
    out->tone[0] = 0;
    if (*p != L'[') return 0;
    p++;
    if (!iswdigit(*p)) return 0;
    while (iswdigit(*p)) p++;
    if (p[0] != L's' || p[1] != L']') return 0;
    p += 2;
    while (*p == L' ') p++;
    if (*p == L'{') {
        int n = 0;
        p++;
        while (*p && *p != L'}' && n < 31) out->vid[n++] = (char)*p++;
        out->vid[n] = 0;
        if (*p != L'}') return 0;
        p++;
    }
    while (*p == L' ') p++;
    if (*p == L'<') {
        int n = 0;
        p++;
        while (*p && *p != L'>' && n < 6) out->tone[n++] = (char)*p++;
        out->tone[n] = 0;
        if (*p != L'>') out->tone[0] = 0;
    }
    out->found = 1;
    return 1;
}

/* "Am" -> idx=9, minor=1 ; "C#" -> idx=1, minor=0 */
static int tone_parse(const char *s, int *idx, int *minor) {
    static const int base[7] = {9, 11, 0, 2, 4, 5, 7}; /* A B C D E F G */
    int v, i = 1;
    char c = s[0];
    if (c < 'A' || c > 'G') return 0;
    v = base[c - 'A'];
    if (s[i] == '#') { v++; i++; }
    *minor = (s[i] == 'm');
    if (s[i] == 'm') i++;
    if (s[i] == ':' && s[i + 1] == '2' && s[i + 2] == 0) i += 2; /* lan do thu 2 */
    if (s[i] != 0) return 0;
    *idx = v % 12;
    return 1;
}

#ifdef TEST_PARSE
int main(void) {
    const wchar_t *tests[] = {
        L"[45s] {Vv2mtx5ZWW8} <Am> Ten bai - YouTube - Google Chrome",
        L"[3s] {abc-DEF_123} <F#m> x",
        L"[9s] {abc} <C> x",
        L"[9s] {abc} Ten bai chua co tone",
        L"YouTube",
        L"[12s] {abc} <H> loi", L"[5s] {abc} <dang-nghe-12> x", L"[5s] {abc} <ctx-suspended> x", L"[5s] {abc} <loi-TypeError> x",
    };
    for (int i = 0; i < 9; i++) {
        TitleInfo ti;
        int ok = parse_title(tests[i], &ti);
        int idx = -1, minor = -1;
        int tk = ok && ti.tone[0] ? tone_parse(ti.tone, &idx, &minor) : 0;
        printf("%d: ok=%d vid='%s' tone='%s' parsed=%d idx=%d(%s) minor=%d\n",
               i, ok, ti.vid, ti.tone, tk, idx, idx >= 0 ? NOTE_NAMES[idx] : "-", minor);
    }
    return 0;
}
#else

typedef struct {
    char port[128];
    int channel;
    int key_cc;
    int key_vals[12];
    int scale_cc;
    int scale_major;
    int scale_minor;
    int poll_ms;
} Config;

static Config cfg;
static HMIDIOUT hOut = NULL;

static int get_int(const char *sec, const char *key, int def, const char *path) {
    char buf[64];
    GetPrivateProfileStringA(sec, key, "", buf, sizeof buf, path);
    if (!buf[0]) return def;
    return atoi(buf);
}

static void write_default_ini(const char *path) {
    FILE *f = fopen(path, "w");
    if (!f) return;
    fprintf(f,
        "; KeyTone Bridge - file cau hinh\n"
        "[midi]\n"
        "port=loopMIDI Port 1\n"
        "channel=1\n"
        "poll_ms=300\n"
        "\n"
        "[key]\n"
        "cc=17\n"
        "; Gia tri CC cho 12 not: C,C#,D,D#,E,F,F#,G,G#,A,A#,B (can hieu chinh theo Auto-Tune cua ban)\n"
        "values=6,17,29,40,52,63,74,86,97,109,120,126\n"
        "\n"
        "[scale]\n"
        "cc=18\n"
        "; Dat so >= 0 de bat gui scale. De -1 = khong gui scale (chi gui key, tone thu se doi sang tone truong tuong ung)\n"
        "major=-1\n"
        "minor=-1\n");
    fclose(f);
}

static void load_config(const char *path) {
    char buf[256];
    char *tok;
    int i = 0;
    static const int defv[12] = {6, 17, 29, 40, 52, 63, 74, 86, 97, 109, 120, 126};

    if (GetFileAttributesA(path) == INVALID_FILE_ATTRIBUTES) write_default_ini(path);

    GetPrivateProfileStringA("midi", "port", "loopMIDI Port 1", cfg.port, sizeof cfg.port, path);
    cfg.channel = get_int("midi", "channel", 1, path) - 1;
    if (cfg.channel < 0) cfg.channel = 0;
    if (cfg.channel > 15) cfg.channel = 15;
    cfg.poll_ms = get_int("midi", "poll_ms", 300, path);
    if (cfg.poll_ms < 50) cfg.poll_ms = 50;

    cfg.key_cc = get_int("key", "cc", 17, path);
    memcpy(cfg.key_vals, defv, sizeof defv);
    GetPrivateProfileStringA("key", "values", "", buf, sizeof buf, path);
    if (strcmp(buf, "0,11,23,34,46,57,69,80,92,103,115,126") == 0) {
        strcpy(buf, "6,17,29,40,52,63,74,86,97,109,120,126");
        WritePrivateProfileStringA("key", "values", buf, path);
    }
    tok = strtok(buf, ", ");
    while (tok && i < 12) {
        cfg.key_vals[i++] = atoi(tok);
        tok = strtok(NULL, ", ");
    }

    cfg.scale_cc = get_int("scale", "cc", 18, path);
    cfg.scale_major = get_int("scale", "major", -1, path);
    cfg.scale_minor = get_int("scale", "minor", -1, path);
}

static int ieq(const char *a, const char *b) { return _stricmp(a, b) == 0; }

static int icontains(const char *hay, const char *needle) {
    char h[128], n[128];
    size_t i;
    strncpy(h, hay, 127); h[127] = 0;
    strncpy(n, needle, 127); n[127] = 0;
    for (i = 0; h[i]; i++) h[i] = (char)tolower((unsigned char)h[i]);
    for (i = 0; n[i]; i++) n[i] = (char)tolower((unsigned char)n[i]);
    return strstr(h, n) != NULL;
}

static int open_midi(char *openedName, size_t cap) {
    UINT n = midiOutGetNumDevs(), i;
    int pass;
    for (pass = 0; pass < 2; pass++) {
        for (i = 0; i < n; i++) {
            MIDIOUTCAPSA caps;
            if (midiOutGetDevCapsA(i, &caps, sizeof caps) != MMSYSERR_NOERROR) continue;
            if (pass == 0 ? ieq(caps.szPname, cfg.port) : icontains(caps.szPname, cfg.port)) {
                if (midiOutOpen(&hOut, i, 0, 0, CALLBACK_NULL) == MMSYSERR_NOERROR) {
                    strncpy(openedName, caps.szPname, cap - 1);
                    openedName[cap - 1] = 0;
                    return 1;
                }
                hOut = NULL;
            }
        }
    }
    return 0;
}

static void send_cc(int cc, int val) {
    DWORD msg;
    if (!hOut) return;
    if (val < 0) val = 0;
    if (val > 127) val = 127;
    msg = (DWORD)(0xB0 | cfg.channel) | ((DWORD)(cc & 0x7F) << 8) | ((DWORD)val << 16);
    midiOutShortMsg(hOut, msg);
}

static void apply_tone(const char *tone) {
    int idx, minor, keyIdx, scaleOn;
    if (!tone_parse(tone, &idx, &minor)) {
        printf("  ! Khong hieu tone '%s'\n", tone);
        return;
    }
    scaleOn = (cfg.scale_major >= 0 && cfg.scale_minor >= 0);
    keyIdx = idx;
    /* Khong gui scale -> Auto-Tune dang de Major, nen tone thu doi sang tone truong tuong ung */
    if (!scaleOn && minor) keyIdx = (idx + 3) % 12;

    send_cc(cfg.key_cc, cfg.key_vals[keyIdx]);
    if (scaleOn) {
        Sleep(40);
        send_cc(cfg.scale_cc, minor ? cfg.scale_minor : cfg.scale_major);
        printf("  >> Tone %-3s -> Key %s, Scale %s  (CC%d=%d, CC%d=%d)\n", tone, NOTE_NAMES[keyIdx],
               minor ? "Minor" : "Major", cfg.key_cc, cfg.key_vals[keyIdx], cfg.scale_cc,
               minor ? cfg.scale_minor : cfg.scale_major);
    } else {
        printf("  >> Tone %-3s -> Key %s (Scale giu nguyen Major)  (CC%d=%d)\n", tone,
               NOTE_NAMES[keyIdx], cfg.key_cc, cfg.key_vals[keyIdx]);
    }
}

static BOOL CALLBACK enum_proc(HWND h, LPARAM lp) {
    wchar_t t[512];
    TitleInfo *out = (TitleInfo *)lp;
    if (!IsWindowVisible(h)) return TRUE;
    if (GetWindowTextW(h, t, 512) <= 0) return TRUE;
    if (parse_title(t, out)) return FALSE; /* tim thay, dung duyet */
    out->found = 0;
    return TRUE;
}

int main(void) {
    char path[MAX_PATH], midiName[128] = "";
    char *slash;
    char lastVid[32] = "", lastTone[8] = "";
    int wasFound = 0, warnedMidi = 0, calTarget = 0, calVal = 0;
    DWORD lastTry = 0;

    SetConsoleOutputCP(CP_UTF8);
    SetConsoleTitleA("KeyTone Bridge");

    GetModuleFileNameA(NULL, path, MAX_PATH);
    slash = strrchr(path, '\\');
    if (slash) *(slash + 1) = 0;
    strcat(path, "keytone.ini");
    load_config(path);

    printf("=== KeyTone Bridge ===\n");
    printf("Cau hinh: %s\n", path);
    printf("Cong MIDI: %s | kenh %d | Key=CC%d | Scale=CC%d (%s)\n", cfg.port, cfg.channel + 1,
           cfg.key_cc, cfg.scale_cc,
           (cfg.scale_major >= 0 && cfg.scale_minor >= 0) ? "dang bat" : "chua bat");
    printf("Phim test: k = chinh Key, s = chinh Scale, + / - = tang/giam 1, ] / [ = tang/giam 10, q = thoat\n\n");

    for (;;) {
        TitleInfo ti;

        /* --- phim test / hieu chinh --- */
        while (_kbhit()) {
            int c = _getch();
            int changed = 0;
            if (c == 0 || c == 224) {
                int c2 = _getch();
                if (c2 == 72 || c2 == 77) { calVal++; changed = 1; }
                if (c2 == 80 || c2 == 75) { calVal--; changed = 1; }
            } else if (c == 'k' || c == 'K') {
                calTarget = 0;
                printf("[TEST] Dang chinh KEY (CC%d)\n", cfg.key_cc);
            } else if (c == 's' || c == 'S') {
                calTarget = 1;
                printf("[TEST] Dang chinh SCALE (CC%d)\n", cfg.scale_cc);
            } else if (c == '+' || c == '=') { calVal++; changed = 1; }
            else if (c == '-' || c == '_') { calVal--; changed = 1; }
            else if (c == ']') { calVal += 10; changed = 1; }
            else if (c == '[') { calVal -= 10; changed = 1; }
            else if (c == 'q' || c == 'Q') {
                if (hOut) midiOutClose(hOut);
                return 0;
            }
            if (changed) {
                if (calVal < 0) calVal = 0;
                if (calVal > 127) calVal = 127;
                send_cc(calTarget ? cfg.scale_cc : cfg.key_cc, calVal);
                printf("[TEST] CC%d = %d\n", calTarget ? cfg.scale_cc : cfg.key_cc, calVal);
            }
        }

        /* --- mo cong MIDI (thu lai moi 2 giay) --- */
        if (!hOut && GetTickCount() - lastTry > 2000) {
            lastTry = GetTickCount();
            if (open_midi(midiName, sizeof midiName)) {
                printf("[OK] Da ket noi MIDI: %s\n", midiName);
                lastTone[0] = 0; /* gui lai tone hien tai */
                warnedMidi = 0;
            } else if (!warnedMidi) {
                printf("[!] Chua thay cong MIDI '%s'. Hay bat loopMIDI (se tu thu lai)...\n", cfg.port);
                warnedMidi = 1;
            }
        }

        /* --- tim tab YouTube --- */
        memset(&ti, 0, sizeof ti);
        EnumWindows(enum_proc, (LPARAM)&ti);
        {
            int found = ti.found;
            if (found) {
                if (strcmp(ti.vid, lastVid) != 0) {
                    strcpy(lastVid, ti.vid);
                    lastTone[0] = 0;
                    printf("\n[BAI MOI] {%s} - dang nghe de do tone...\n", ti.vid);
                }
                if (ti.tone[0] && strcmp(ti.tone, lastTone) != 0) {
                    strcpy(lastTone, ti.tone);
                    if (hOut) apply_tone(ti.tone);
                    else printf("  (tone %s - cho ket noi MIDI)\n", ti.tone);
                }
                wasFound = 1;
            } else if (wasFound) {
                printf("[!] Khong thay tab YouTube nua.\n");
                wasFound = 0;
                lastVid[0] = 0;
                lastTone[0] = 0;
            }
        }

        Sleep((DWORD)cfg.poll_ms);
    }
}
#endif

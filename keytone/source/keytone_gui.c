/*
 * KeyTone Bridge (giao dien nho gon)
 * Doc tieu de tab YouTube do extension ghi:  [45s] {VIDEOID} <Am> Ten bai
 * roi gui MIDI CC (key + scale) qua loopMIDI -> Cubase Generic Remote -> Auto-Tune Pro.
 *
 * Build: x86_64-w64-mingw32-gcc -O2 -s -static -mwindows -o KeyToneBridge.exe keytone_gui.c -lwinmm -luser32 -lgdi32 -lshell32 -lkernel32
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmsystem.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include <wctype.h>
#include <ctype.h>

#define IDT_POLL 1
enum { IDB_RESEND = 101, IDB_TEST, IDB_TOP, IDB_TARGET, IDB_M10, IDB_M1, IDB_P1, IDB_P10, IDB_OPEN, IDB_RELOAD, IDB_WIZ, IDB_WIZX };

#define CW_LOGICAL 340
#define CH_SMALL 240
#define CH_BIG 402

static const char *NOTE_NAMES[12] = {"C","C#","D","D#","E","F","F#","G","G#","A","A#","B"};

/* ---------- mau sac ---------- */
#define C_BG    RGB(23,24,28)
#define C_CARD  RGB(32,34,42)
#define C_TXT   RGB(232,234,240)
#define C_MUTED RGB(138,144,160)
#define C_ACC   RGB(110,168,255)
#define C_OK    RGB(76,208,125)
#define C_BAD   RGB(255,107,107)
#define C_WARN  RGB(255,200,87)
#define C_BTN   RGB(44,47,58)
#define C_BTNP  RGB(70,76,94)
#define C_BTNON RGB(45,80,130)

/* ---------- cau hinh ---------- */
typedef struct {
    char port[128];
    int channel;
    int key_cc;
    int key_vals[12];
    int scale_cc;
    int scale_major;
    int scale_minor;
    int topmost;
} Config;

static Config cfg;
static char g_iniA[MAX_PATH];
static wchar_t g_iniW[MAX_PATH];

/* ---------- trang thai ---------- */
typedef struct { int found; char vid[32]; char token[40]; } TitleInfo;

static HINSTANCE g_inst;
static HWND g_hwnd;
static HMIDIOUT hOut = NULL;
static char g_midiName[128] = "";
static int g_dpi = 96;

static char g_lastVid[32] = "";
static char g_lastTone[16] = "";
static int g_phase = 0;
static int g_found = 0;
static wchar_t g_song[96] = L"Chưa thấy tab YouTube";
static wchar_t g_status[160] = L"Mở YouTube và phát nhạc, tone sẽ hiện sau ~10 giây";
static COLORREF g_statusColor = C_MUTED;
static wchar_t g_toneName[8] = L"–";
static int g_toneActive = 0;
static wchar_t g_dispKey[8] = L"–";
static wchar_t g_dispScale[24] = L"–";
static wchar_t g_ccText[64] = L"";

static int g_expanded = 0, g_calTarget = 0, g_calVal = 0;
static DWORD g_lastTry = 0;
static int g_wiz = 0;              /* 0 = tat, 1..14 = buoc hien tai */
static int g_wizVals[14];

static HFONT fBig, fMed, fTitle, fNorm, fSmall, fBtn;

#define S(x) MulDiv((x), g_dpi, 96)

/* ---------- tien ich chuoi ---------- */
static void widen(const char *src, wchar_t *dst, int n) {
    if (MultiByteToWideChar(CP_UTF8, 0, src, -1, dst, n) == 0) dst[0] = 0;
}

/* ---------- doc tieu de ---------- */
static int parse_title(const wchar_t *t, TitleInfo *out) {
    const wchar_t *p = t;
    memset(out, 0, sizeof *out);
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
        while (*p && *p != L'>' && n < 39) out->token[n++] = (char)*p++;
        out->token[n] = 0;
        if (*p != L'>') out->token[0] = 0;
    }
    out->found = 1;
    return 1;
}

static int tone_parse(const char *s, int *idx, int *minor) {
    static const int base[7] = {9, 11, 0, 2, 4, 5, 7};
    int v, i = 1;
    char c = s[0];
    if (c < 'A' || c > 'G') return 0;
    v = base[c - 'A'];
    if (s[i] == '#') { v++; i++; }
    *minor = (s[i] == 'm');
    if (s[i] == 'm') i++;
    if (s[i] != 0) return 0;
    *idx = v % 12;
    return 1;
}

static BOOL CALLBACK enum_proc(HWND h, LPARAM lp) {
    wchar_t t[512];
    TitleInfo *out = (TitleInfo *)lp;
    if (!IsWindowVisible(h)) return TRUE;
    if (GetWindowTextW(h, t, 512) <= 0) return TRUE;
    if (parse_title(t, out)) return FALSE;
    return TRUE;
}

/* ---------- cau hinh ini ---------- */
static int get_int(const char *sec, const char *key, int def) {
    char buf[64];
    GetPrivateProfileStringA(sec, key, "", buf, sizeof buf, g_iniA);
    if (!buf[0]) return def;
    return atoi(buf);
}

static void write_default_ini(void) {
    FILE *f = fopen(g_iniA, "w");
    if (!f) return;
    fprintf(f,
        "; KeyTone Bridge - file cau hinh\n"
        "[midi]\n"
        "port=loopMIDI Port 1\n"
        "channel=1\n"
        "\n"
        "[key]\n"
        "cc=17\n"
        "; Gia tri CC cho 12 not: C,C#,D,D#,E,F,F#,G,G#,A,A#,B (can hieu chinh theo Auto-Tune cua ban)\n"
        "values=6,17,29,40,52,63,74,86,97,109,120,126\n"
        "\n"
        "[scale]\n"
        "cc=18\n"
        "; Dat so >= 0 de bat gui scale. De -1 = khong gui scale (chi gui key, tone thu doi sang tone truong tuong ung)\n"
        "major=-1\n"
        "minor=-1\n"
        "\n"
        "[ui]\n"
        "topmost=0\n");
    fclose(f);
}

static void load_config(void) {
    char buf[256];
    char *tok;
    int i = 0;
    static const int defv[12] = {6, 17, 29, 40, 52, 63, 74, 86, 97, 109, 120, 126};

    if (GetFileAttributesA(g_iniA) == INVALID_FILE_ATTRIBUTES) write_default_ini();

    GetPrivateProfileStringA("midi", "port", "loopMIDI Port 1", cfg.port, sizeof cfg.port, g_iniA);
    cfg.channel = get_int("midi", "channel", 1) - 1;
    if (cfg.channel < 0) cfg.channel = 0;
    if (cfg.channel > 15) cfg.channel = 15;

    cfg.key_cc = get_int("key", "cc", 17);
    memcpy(cfg.key_vals, defv, sizeof defv);
    GetPrivateProfileStringA("key", "values", "", buf, sizeof buf, g_iniA);
    if (strcmp(buf, "0,11,23,34,46,57,69,80,92,103,115,126") == 0) {      /* bang mac dinh cu bi lech 1 not -> thay bang moi */
        strcpy(buf, "6,17,29,40,52,63,74,86,97,109,120,126");
        WritePrivateProfileStringA("key", "values", buf, g_iniA);
    }
    tok = strtok(buf, ", ");
    while (tok && i < 12) {
        cfg.key_vals[i++] = atoi(tok);
        tok = strtok(NULL, ", ");
    }

    cfg.scale_cc = get_int("scale", "cc", 18);
    cfg.scale_major = get_int("scale", "major", -1);
    cfg.scale_minor = get_int("scale", "minor", -1);
    cfg.topmost = get_int("ui", "topmost", 0);
}

/* ---------- MIDI ---------- */
static int icontains(const char *hay, const char *needle) {
    char h[128], n[128];
    size_t i;
    strncpy(h, hay, 127); h[127] = 0;
    strncpy(n, needle, 127); n[127] = 0;
    for (i = 0; h[i]; i++) h[i] = (char)tolower((unsigned char)h[i]);
    for (i = 0; n[i]; i++) n[i] = (char)tolower((unsigned char)n[i]);
    return strstr(h, n) != NULL;
}

static int open_midi(void) {
    UINT n = midiOutGetNumDevs(), i;
    int pass;
    for (pass = 0; pass < 2; pass++) {
        for (i = 0; i < n; i++) {
            MIDIOUTCAPSA caps;
            if (midiOutGetDevCapsA(i, &caps, sizeof caps) != MMSYSERR_NOERROR) continue;
            if (pass == 0 ? (_stricmp(caps.szPname, cfg.port) == 0) : icontains(caps.szPname, cfg.port)) {
                if (midiOutOpen(&hOut, i, 0, 0, CALLBACK_NULL) == MMSYSERR_NOERROR) {
                    strncpy(g_midiName, caps.szPname, sizeof g_midiName - 1);
                    g_midiName[sizeof g_midiName - 1] = 0;
                    return 1;
                }
                hOut = NULL;
            }
        }
    }
    return 0;
}

static void close_midi(void) {
    if (hOut) { midiOutClose(hOut); hOut = NULL; }
}

static void send_cc(int cc, int val) {
    DWORD msg;
    MMRESULT r;
    if (!hOut) return;
    if (val < 0) val = 0;
    if (val > 127) val = 127;
    msg = (DWORD)(0xB0 | cfg.channel) | ((DWORD)(cc & 0x7F) << 8) | ((DWORD)val << 16);
    r = midiOutShortMsg(hOut, msg);
    if (r != MMSYSERR_NOERROR) { close_midi(); g_lastTone[0] = 0; }
}

static void set_status(const wchar_t *s, COLORREF c) {
    wcsncpy(g_status, s, 159);
    g_status[159] = 0;
    g_statusColor = c;
}

/* ---------- ap dung tone ---------- */
static void apply_tone(const char *tone) {
    int idx, minor, keyIdx, scaleOn, scaleVal = 0;
    wchar_t w[8];
    if (!tone_parse(tone, &idx, &minor)) return;
    scaleOn = (cfg.scale_major >= 0 && cfg.scale_minor >= 0);
    keyIdx = idx;
    if (!scaleOn && minor) keyIdx = (idx + 3) % 12;

    send_cc(cfg.key_cc, cfg.key_vals[keyIdx]);
    if (scaleOn) {
        scaleVal = minor ? cfg.scale_minor : cfg.scale_major;
        Sleep(30);
        send_cc(cfg.scale_cc, scaleVal);
    }

    widen(NOTE_NAMES[keyIdx], w, 8);
    wcsncpy(g_dispKey, w, 7);
    if (scaleOn) {
        wcscpy(g_dispScale, minor ? L"Minor" : L"Major");
        _snwprintf(g_ccText, 63, L"CC%d=%d  CC%d=%d", cfg.key_cc, cfg.key_vals[keyIdx], cfg.scale_cc, scaleVal);
    } else {
        wcscpy(g_dispScale, L"Major (cố định)");
        _snwprintf(g_ccText, 63, L"CC%d=%d", cfg.key_cc, cfg.key_vals[keyIdx]);
    }
    g_ccText[63] = 0;
}

/* "A" -> base "A", phase 1 ; "F#m:2" -> base "F#m", phase 2 */
static int split_token(const char *tk, char *base, int *phase) {
    const char *c = strchr(tk, ':');
    size_t n = c ? (size_t)(c - tk) : strlen(tk);
    if (n == 0 || n > 3) return 0;
    memcpy(base, tk, n);
    base[n] = 0;
    *phase = 1;
    if (c) {
        if (strcmp(c, ":2") != 0) return 0;
        *phase = 2;
    }
    return 1;
}

/* dich trang thai extension sang tieng Viet */
static void token_status(const char *tk) {
    wchar_t buf[96], w[48];
    if (!tk[0]) { set_status(L"Chờ extension báo tone (~10 giây sau khi phát nhạc)", C_MUTED); return; }
    if (!strncmp(tk, "dang-nghe-", 10)) {
        _snwprintf(buf, 95, L"Đang nghe bài hát… %d giây", atoi(tk + 10));
        buf[95] = 0;
        set_status(buf, C_ACC);
    } else if (!strncmp(tk, "dang-chot-", 10)) {
        set_status(L"Đang chốt tone…", C_ACC);
    } else if (!strcmp(tk, "khong-co-tieng")) {
        set_status(L"Extension không nhận được âm thanh từ video", C_WARN);
    } else if (!strcmp(tk, "ctx-suspended")) {
        set_status(L"Chrome đang chặn âm thanh – bấm vào trang YouTube rồi phát lại", C_WARN);
    } else if (!strcmp(tk, "cho-bam-trang")) {
        set_status(L"Bấm vào trang YouTube một lần để cho phép âm thanh", C_WARN);
    } else if (!strcmp(tk, "loi-hook-am-thanh")) {
        set_status(L"Extension không gắn được vào video (F5 trang YouTube)", C_BAD);
    } else if (!strncmp(tk, "loi-", 4)) {
        widen(tk + 4, w, 48);
        _snwprintf(buf, 95, L"Lỗi extension: %ls", w);
        buf[95] = 0;
        set_status(buf, C_BAD);
    } else {
        widen(tk, w, 48);
        _snwprintf(buf, 95, L"Extension báo: %ls", w);
        buf[95] = 0;
        set_status(buf, C_MUTED);
    }
}

static void poll(void) {
    TitleInfo ti;

    /* ket noi MIDI (thu lai moi 2 giay) */
    if (!hOut && GetTickCount() - g_lastTry > 2000) {
        g_lastTry = GetTickCount();
        if (open_midi()) g_lastTone[0] = 0; /* gui lai tone hien tai */
    }

    memset(&ti, 0, sizeof ti);
    EnumWindows(enum_proc, (LPARAM)&ti);

    if (!ti.found) {
        if (g_found) { g_lastVid[0] = 0; g_lastTone[0] = 0; }
        g_found = 0;
        g_toneActive = 0;
        wcscpy(g_toneName, L"–");
        wcscpy(g_song, L"Chưa thấy tab YouTube");
        set_status(L"Mở YouTube trong Chrome (tab đang hiển thị) và phát nhạc", C_MUTED);
        return;
    }

    g_found = 1;
    {
        wchar_t id[40];
        widen(ti.vid, id, 40);
        _snwprintf(g_song, 95, L"Bài: %ls", ti.vid[0] ? id : L"(không có ID)");
        g_song[95] = 0;
    }
    if (strcmp(ti.vid, g_lastVid) != 0) {
        strcpy(g_lastVid, ti.vid);
        g_lastTone[0] = 0;
        g_toneActive = 0;
        wcscpy(g_toneName, L"–");
        wcscpy(g_dispKey, L"–");
        wcscpy(g_dispScale, L"–");
        g_ccText[0] = 0;
    }

    {
        int idx, minor, phase = 0;
        char base[8];
        if (ti.token[0] && split_token(ti.token, base, &phase) && tone_parse(base, &idx, &minor)) {
            widen(base, g_toneName, 8);
            g_toneActive = 1;
            g_phase = phase;
            if (!hOut) {
                set_status(L"Đã có tone – đang chờ kết nối cổng MIDI (bật loopMIDI)", C_WARN);
            } else {
                /* chi gui khi token doi (lan 1: "A", lan 2: "A:2") -> toi da 2 lan moi bai */
                if (strcmp(ti.token, g_lastTone) != 0) {
                    strncpy(g_lastTone, ti.token, sizeof g_lastTone - 1);
                    g_lastTone[sizeof g_lastTone - 1] = 0;
                    apply_tone(base);
                }
                if (phase == 1) set_status(L"Đã gửi key+scale lần 1 – đang nghe thêm để xác nhận", C_OK);
                else set_status(L"Đã gửi key+scale lần 2 – đã chốt tone bài này", C_OK);
            }
        } else {
            g_toneActive = 0;
            token_status(ti.token);
        }
    }
}

/* ---------- giao dien ---------- */
static void draw_text(HDC dc, HFONT f, COLORREF c, int x, int y, int w, int h, const wchar_t *s, UINT fmt) {
    RECT r;
    r.left = S(x); r.top = S(y); r.right = S(x + w); r.bottom = S(y + h);
    SelectObject(dc, f);
    SetTextColor(dc, c);
    DrawTextW(dc, s, -1, &r, fmt | DT_NOPREFIX);
}

static void fill_round(HDC dc, int x, int y, int w, int h, int rad, COLORREF c) {
    HBRUSH b = CreateSolidBrush(c);
    HPEN p = (HPEN)GetStockObject(NULL_PEN);
    HGDIOBJ ob = SelectObject(dc, b), op = SelectObject(dc, p);
    RoundRect(dc, S(x), S(y), S(x + w), S(y + h), S(rad), S(rad));
    SelectObject(dc, ob);
    SelectObject(dc, op);
    DeleteObject(b);
}

static void paint(HDC dc, int cw, int ch) {
    HBRUSH b;
    RECT rc;
    HGDIOBJ ob;
    HBRUSH dot;
    int ok = (hOut != NULL);

    rc.left = 0; rc.top = 0; rc.right = cw; rc.bottom = ch;
    b = CreateSolidBrush(C_BG);
    FillRect(dc, &rc, b);
    DeleteObject(b);
    SetBkMode(dc, TRANSPARENT);

    /* header */
    draw_text(dc, fTitle, C_TXT, 14, 10, 170, 24, L"KeyTone Bridge", DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    draw_text(dc, fSmall, ok ? C_OK : C_BAD, 150, 10, 160, 24,
              ok ? L"MIDI đã kết nối" : L"Chưa có cổng MIDI", DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
    dot = CreateSolidBrush(ok ? C_OK : C_BAD);
    ob = SelectObject(dc, dot);
    SelectObject(dc, GetStockObject(NULL_PEN));
    Ellipse(dc, S(318), S(18), S(326), S(26));
    SelectObject(dc, ob);
    DeleteObject(dot);

    /* the tone */
    fill_round(dc, 12, 44, 316, 90, 12, C_CARD);
    draw_text(dc, fSmall, C_MUTED, 28, 52, 120, 14, L"TONE", DT_LEFT | DT_SINGLELINE);
    draw_text(dc, fBig, g_toneActive ? C_ACC : C_MUTED, 28, 62, 130, 52, g_toneName, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    draw_text(dc, fSmall, C_MUTED, 28, 114, 140, 14, g_ccText, DT_LEFT | DT_SINGLELINE);

    draw_text(dc, fSmall, C_MUTED, 176, 52, 140, 14, L"GỬI KEY", DT_LEFT | DT_SINGLELINE);
    draw_text(dc, fMed, C_TXT, 176, 66, 140, 26, g_dispKey, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    draw_text(dc, fSmall, C_MUTED, 176, 94, 140, 14, L"SCALE", DT_LEFT | DT_SINGLELINE);
    draw_text(dc, fMed, C_TXT, 176, 106, 148, 24, g_dispScale, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);

    /* bai hat + trang thai */
    draw_text(dc, fNorm, g_found ? C_TXT : C_MUTED, 14, 142, 312, 18, g_song, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
    draw_text(dc, fNorm, g_statusColor, 14, 162, 312, 32, g_status, DT_LEFT | DT_WORDBREAK);

    /* bang thu CC */
    if (g_expanded) {
        wchar_t v[48];
        HPEN pen = CreatePen(PS_SOLID, 1, RGB(48,51,62));
        HGDIOBJ op = SelectObject(dc, pen);
        MoveToEx(dc, S(12), S(238), NULL);
        LineTo(dc, S(328), S(238));
        SelectObject(dc, op);
        DeleteObject(pen);
        _snwprintf(v, 47, L"CC%d = %d", g_calTarget ? cfg.scale_cc : cfg.key_cc, g_calVal);
        v[47] = 0;
        draw_text(dc, fMed, C_TXT, 112, 280, 116, 32, v, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    }
}

static void draw_button(DRAWITEMSTRUCT *d) {
    wchar_t t[96];
    HBRUSH b;
    HGDIOBJ ob, op;
    COLORREF bg = C_BTN;
    RECT r = d->rcItem;
    int id = (int)d->CtlID;

    if (d->itemState & ODS_SELECTED) bg = C_BTNP;
    else if ((id == IDB_TOP && cfg.topmost) || (id == IDB_TEST && g_expanded)) bg = C_BTNON;

    b = CreateSolidBrush(C_BG);
    FillRect(d->hDC, &r, b);
    DeleteObject(b);

    b = CreateSolidBrush(bg);
    ob = SelectObject(d->hDC, b);
    op = SelectObject(d->hDC, GetStockObject(NULL_PEN));
    RoundRect(d->hDC, r.left, r.top, r.right, r.bottom, S(8), S(8));
    SelectObject(d->hDC, ob);
    SelectObject(d->hDC, op);
    DeleteObject(b);

    GetWindowTextW(d->hwndItem, t, 96);
    SetBkMode(d->hDC, TRANSPARENT);
    SetTextColor(d->hDC, C_TXT);
    SelectObject(d->hDC, fBtn);
    DrawTextW(d->hDC, t, -1, &r, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
}

static HWND mkbtn(HWND parent, int id, const wchar_t *text, int x, int y, int w, int h) {
    HWND b = CreateWindowExW(0, L"BUTTON", text, WS_CHILD | WS_VISIBLE | BS_OWNERDRAW | WS_TABSTOP,
                             S(x), S(y), S(w), S(h), parent, (HMENU)(INT_PTR)id, g_inst, NULL);
    SendMessageW(b, WM_SETFONT, (WPARAM)fBtn, TRUE);
    return b;
}

static void set_client_height(HWND hwnd, int logicalH) {
    RECT r = {0, 0, S(CW_LOGICAL), S(logicalH)};
    DWORD style = (DWORD)GetWindowLongW(hwnd, GWL_STYLE);
    AdjustWindowRect(&r, style, FALSE);
    SetWindowPos(hwnd, NULL, 0, 0, r.right - r.left, r.bottom - r.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
}

static void show_panel(HWND hwnd, int show) {
    static const int ids[] = {IDB_TARGET, IDB_M10, IDB_M1, IDB_P1, IDB_P10, IDB_OPEN, IDB_RELOAD, IDB_WIZ};
    int i;
    for (i = 0; i < 8; i++) ShowWindow(GetDlgItem(hwnd, ids[i]), show ? SW_SHOW : SW_HIDE);
    ShowWindow(GetDlgItem(hwnd, IDB_WIZX), (show && g_wiz) ? SW_SHOW : SW_HIDE);
}

static void update_target_text(HWND hwnd) {
    wchar_t t[64];
    _snwprintf(t, 63, L"Đang thử: %ls (CC%d) – bấm để đổi", g_calTarget ? L"Scale" : L"Key",
               g_calTarget ? cfg.scale_cc : cfg.key_cc);
    t[63] = 0;
    SetWindowTextW(GetDlgItem(hwnd, IDB_TARGET), t);
}

static void update_top_text(HWND hwnd) {
    SetWindowTextW(GetDlgItem(hwnd, IDB_TOP), cfg.topmost ? L"Ghim: Bật" : L"Ghim: Tắt");
    SetWindowPos(hwnd, cfg.topmost ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

static const wchar_t *WIZ_NAMES[14] = {L"C", L"C# / Db", L"D", L"D# / Eb", L"E", L"F", L"F# / Gb",
                                       L"G", L"G# / Ab", L"A", L"A# / Bb", L"B", L"MAJOR", L"MINOR"};

static void wiz_layout(HWND hwnd) {
    HWND w = GetDlgItem(hwnd, IDB_WIZ);
    MoveWindow(w, S(12), S(360), S(g_wiz ? 212 : 316), S(30), TRUE);
    ShowWindow(GetDlgItem(hwnd, IDB_WIZX), (g_wiz && g_expanded) ? SW_SHOW : SW_HIDE);
    SetWindowTextW(w, g_wiz ? L"Ghi nhận & tiếp ▶" : L"Hiệu chỉnh Key/Scale (14 bước)");
    InvalidateRect(hwnd, NULL, TRUE);
}

static void wiz_show_step(HWND hwnd) {
    int s = g_wiz - 1, isScale = (s >= 12), guess;
    wchar_t t[96];
    if (s < 12) guess = cfg.key_vals[s];
    else if (s == 12) guess = cfg.scale_major >= 0 ? cfg.scale_major : 0;
    else guess = cfg.scale_minor >= 0 ? cfg.scale_minor : g_wizVals[12] + 1;
    if (guess > 127) guess = 127;
    g_calTarget = isScale;
    g_calVal = guess;
    send_cc(isScale ? cfg.scale_cc : cfg.key_cc, guess);
    _snwprintf(t, 95, L"Bước %d/14: chỉnh đến khi Auto-Tune hiện  %ls", g_wiz, WIZ_NAMES[s]);
    t[95] = 0;
    SetWindowTextW(GetDlgItem(hwnd, IDB_TARGET), t);
    InvalidateRect(hwnd, NULL, FALSE);
}

static void wiz_stop(HWND hwnd) {
    g_wiz = 0;
    update_target_text(hwnd);
    wiz_layout(hwnd);
}

static void wiz_finish(HWND hwnd) {
    char buf[128] = "", tmp[16];
    int i;
    for (i = 0; i < 12; i++) {
        cfg.key_vals[i] = g_wizVals[i];
        sprintf(tmp, i ? ",%d" : "%d", g_wizVals[i]);
        strcat(buf, tmp);
    }
    WritePrivateProfileStringA("key", "values", buf, g_iniA);
    cfg.scale_major = g_wizVals[12];
    cfg.scale_minor = g_wizVals[13];
    sprintf(tmp, "%d", cfg.scale_major);
    WritePrivateProfileStringA("scale", "major", tmp, g_iniA);
    sprintf(tmp, "%d", cfg.scale_minor);
    WritePrivateProfileStringA("scale", "minor", tmp, g_iniA);
    g_lastTone[0] = 0;
    wiz_stop(hwnd);
    set_status(L"Đã lưu bảng CC vào keytone.ini", C_OK);
}

static void wiz_next(HWND hwnd) {
    if (!g_wiz) {
        g_wiz = 1;
        wiz_layout(hwnd);
        wiz_show_step(hwnd);
        return;
    }
    g_wizVals[g_wiz - 1] = g_calVal;
    g_wiz++;
    if (g_wiz > 14) wiz_finish(hwnd);
    else wiz_show_step(hwnd);
}

static void cal_adjust(HWND hwnd, int delta) {
    g_calVal += delta;
    if (g_calVal < 0) g_calVal = 0;
    if (g_calVal > 127) g_calVal = 127;
    send_cc(g_calTarget ? cfg.scale_cc : cfg.key_cc, g_calVal);
    InvalidateRect(hwnd, NULL, FALSE);
}

static LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_CREATE:
        mkbtn(hwnd, IDB_RESEND, L"Gửi lại", 12, 198, 96, 30);
        mkbtn(hwnd, IDB_TEST, L"Test ▾", 122, 198, 96, 30);
        mkbtn(hwnd, IDB_TOP, L"Ghim: Tắt", 232, 198, 96, 30);
        mkbtn(hwnd, IDB_TARGET, L"", 12, 246, 316, 28);
        mkbtn(hwnd, IDB_M10, L"−10", 12, 282, 44, 30);
        mkbtn(hwnd, IDB_M1, L"−1", 62, 282, 44, 30);
        mkbtn(hwnd, IDB_P1, L"+1", 234, 282, 44, 30);
        mkbtn(hwnd, IDB_P10, L"+10", 284, 282, 44, 30);
        mkbtn(hwnd, IDB_OPEN, L"Mở file cấu hình", 12, 322, 154, 28);
        mkbtn(hwnd, IDB_RELOAD, L"Nạp lại cấu hình", 174, 322, 154, 28);
        mkbtn(hwnd, IDB_WIZ, L"Hiệu chỉnh Key/Scale (14 bước)", 12, 360, 316, 30);
        mkbtn(hwnd, IDB_WIZX, L"Hủy", 232, 360, 96, 30);
        update_target_text(hwnd);
        update_top_text(hwnd);
        show_panel(hwnd, 0);
        SetTimer(hwnd, IDT_POLL, 300, NULL);
        return 0;

    case WM_TIMER:
        if (wp == IDT_POLL) {
            poll();
            InvalidateRect(hwnd, NULL, FALSE);
        }
        return 0;

    case WM_COMMAND:
        switch (LOWORD(wp)) {
        case IDB_RESEND:
            g_lastTone[0] = 0;
            poll();
            InvalidateRect(hwnd, NULL, FALSE);
            break;
        case IDB_TEST: {
            wchar_t t[16];
            g_expanded = !g_expanded;
            _snwprintf(t, 15, g_expanded ? L"Test ▴" : L"Test ▾");
            t[15] = 0;
            SetWindowTextW(GetDlgItem(hwnd, IDB_TEST), t);
            show_panel(hwnd, g_expanded);
            set_client_height(hwnd, g_expanded ? CH_BIG : CH_SMALL);
            InvalidateRect(hwnd, NULL, TRUE);
            break;
        }
        case IDB_TOP: {
            char v[4];
            cfg.topmost = !cfg.topmost;
            sprintf(v, "%d", cfg.topmost);
            WritePrivateProfileStringA("ui", "topmost", v, g_iniA);
            update_top_text(hwnd);
            InvalidateRect(hwnd, NULL, TRUE);
            break;
        }
        case IDB_WIZ: wiz_next(hwnd); break;
        case IDB_WIZX: wiz_stop(hwnd); break;
        case IDB_TARGET:
            if (g_wiz) break;
            g_calTarget = !g_calTarget;
            update_target_text(hwnd);
            InvalidateRect(hwnd, NULL, FALSE);
            break;
        case IDB_M10: cal_adjust(hwnd, -10); break;
        case IDB_M1:  cal_adjust(hwnd, -1); break;
        case IDB_P1:  cal_adjust(hwnd, 1); break;
        case IDB_P10: cal_adjust(hwnd, 10); break;
        case IDB_OPEN:
            ShellExecuteW(hwnd, L"open", L"notepad.exe", g_iniW, NULL, SW_SHOW);
            break;
        case IDB_RELOAD:
            if (g_wiz) wiz_stop(hwnd);
            load_config();
            g_lastTone[0] = 0;
            close_midi();
            g_lastTry = 0;
            update_target_text(hwnd);
            update_top_text(hwnd);
            InvalidateRect(hwnd, NULL, TRUE);
            break;
        }
        return 0;

    case WM_DRAWITEM:
        draw_button((DRAWITEMSTRUCT *)lp);
        return TRUE;

    case WM_ERASEBKGND:
        return 1;

    case WM_PAINT: {
        PAINTSTRUCT ps;
        RECT cr;
        HDC dc = BeginPaint(hwnd, &ps);
        HDC mem;
        HBITMAP bmp, old;
        GetClientRect(hwnd, &cr);
        mem = CreateCompatibleDC(dc);
        bmp = CreateCompatibleBitmap(dc, cr.right, cr.bottom);
        old = (HBITMAP)SelectObject(mem, bmp);
        paint(mem, cr.right, cr.bottom);
        BitBlt(dc, 0, 0, cr.right, cr.bottom, mem, 0, 0, SRCCOPY);
        SelectObject(mem, old);
        DeleteObject(bmp);
        DeleteDC(mem);
        EndPaint(hwnd, &ps);
        return 0;
    }

    case WM_DESTROY:
        KillTimer(hwnd, IDT_POLL);
        close_midi();
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

static HFONT mkfont(int px, int weight) {
    return CreateFontW(-S(px), 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
                       CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR cmd, int show) {
    WNDCLASSW wc;
    HWND hwnd;
    MSG m;
    HDC sdc;
    char *slash;
    wchar_t *wslash;
    HANDLE mutex;
    (void)hPrev; (void)cmd;

    mutex = CreateMutexW(NULL, TRUE, L"KeyToneBridge_SingleInstance");
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        MessageBoxW(NULL, L"KeyTone Bridge đang chạy rồi.", L"KeyTone Bridge", MB_OK | MB_ICONINFORMATION);
        return 0;
    }

    SetProcessDPIAware();
    sdc = GetDC(NULL);
    g_dpi = GetDeviceCaps(sdc, LOGPIXELSX);
    ReleaseDC(NULL, sdc);
    if (g_dpi < 96) g_dpi = 96;

    g_inst = hInst;
    GetModuleFileNameA(NULL, g_iniA, MAX_PATH);
    slash = strrchr(g_iniA, '\\');
    if (slash) *(slash + 1) = 0;
    strcat(g_iniA, "keytone.ini");
    GetModuleFileNameW(NULL, g_iniW, MAX_PATH);
    wslash = wcsrchr(g_iniW, L'\\');
    if (wslash) *(wslash + 1) = 0;
    wcscat(g_iniW, L"keytone.ini");
    load_config();

    fBig = mkfont(46, 700);
    fMed = mkfont(20, 600);
    fTitle = mkfont(15, 600);
    fNorm = mkfont(13, 400);
    fSmall = mkfont(11, 600);
    fBtn = mkfont(13, 600);

    memset(&wc, 0, sizeof wc);
    wc.lpfnWndProc = wnd_proc;
    wc.hInstance = hInst;
    wc.hCursor = LoadCursor(NULL, IDC_ARROW);
    wc.hbrBackground = NULL;
    wc.lpszClassName = L"KeyToneBridgeWnd";
    RegisterClassW(&wc);

    hwnd = CreateWindowExW(0, L"KeyToneBridgeWnd", L"KeyTone Bridge",
                           WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_CLIPCHILDREN,
                           CW_USEDEFAULT, CW_USEDEFAULT, 100, 100, NULL, NULL, hInst, NULL);
    g_hwnd = hwnd;
    set_client_height(hwnd, CH_SMALL);

    {   /* thanh tieu de toi mau (Windows 10 20H1+/11) */
        HMODULE dwm = LoadLibraryW(L"dwmapi.dll");
        if (dwm) {
            typedef HRESULT (WINAPI *SetAttr)(HWND, DWORD, LPCVOID, DWORD);
            SetAttr f = (SetAttr)GetProcAddress(dwm, "DwmSetWindowAttribute");
            if (f) {
                BOOL on = TRUE;
                if (f(hwnd, 20, &on, sizeof on) != S_OK) f(hwnd, 19, &on, sizeof on);
            }
        }
    }

    ShowWindow(hwnd, show);
    UpdateWindow(hwnd);
    poll();

    while (GetMessageW(&m, NULL, 0, 0) > 0) {
        TranslateMessage(&m);
        DispatchMessageW(&m);
    }
    if (mutex) ReleaseMutex(mutex);
    return (int)m.wParam;
}

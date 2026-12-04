#!/usr/bin/env python3
"""Landscape 1920x1080 / 30fps long-form renderer for 2026-b2b-fatigue-long.

Output: <out>/2026-b2b-fatigue-long-capcut.mp4 (silent, no captions, no progress bar, no .srt).
Numbers come from data_long/final.json (run long_data.py first).  Card timings are in CARDS below.
Usage: python3 make_long.py [--out DIR] [--stills DIR] [--jobs N]
"""
import argparse, json, math, os, random, subprocess, sys, unicodedata, datetime as dt
from functools import lru_cache
from pathlib import Path
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_short as ms  # fonts only

W, H, FPS = 1920, 1080, 30
TOTAL = 410.0
ROOT = Path(__file__).resolve().parent
F = json.load(open(ROOT / "data_long/final.json"))
ms.ensure_fonts()

BG = (11, 15, 26)
INK = (245, 247, 250)
MUTED = (150, 163, 186)
FAINT = (38, 46, 66)
TILE = (22, 29, 46)
BLUE = (110, 150, 255)      # 平常 / 休息充足
AMBER = (255, 176, 32)      # 背靠背第二天
RED = (255, 90, 95)
GREEN = (56, 211, 159)
GRAY = (70, 78, 96)


def ascii_small(s):
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode() if s else s


# ------------------------------------------------------------------ helpers
def clamp(v, a=0.0, b=1.0): return max(a, min(b, v))
def prog(t, t0, d): return clamp((t - t0) / d) if d > 0 else (1.0 if t >= t0 else 0.0)
def eo(x): return 1 - (1 - x) ** 3
def ei(x): return x * x
def mix(c, a, bg=BG): return tuple(int(bg[i] + (c[i] - bg[i]) * a) for i in range(3))


def fnt(s, size, weight="Bold"):
    return ms.font("cjk" if ms.has_cjk(s) else "latin", size, weight)


def text(d, xy, s, size, fill=INK, weight="Bold", anchor="la", alpha=1.0, bg=BG):
    if alpha <= 0.01: return
    d.text(xy, s, font=fnt(s, size, weight), fill=mix(fill, alpha, bg) if alpha < 1 else fill, anchor=anchor)


def fadein(lt, t0, dur=0.35): return eo(prog(lt, t0, dur))


@lru_cache(maxsize=None)
def dot_sprite(r, color):
    S = 4; n = (r * 2 + 4) * S
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    ImageDraw.Draw(im).ellipse((2 * S, 2 * S, n - 2 * S, n - 2 * S), fill=color + (255,))
    return im.resize((n // S, n // S), Image.LANCZOS)


def dot(img, x, y, r, color, alpha=1.0):
    if alpha <= 0.01: return
    s = dot_sprite(r, mix(color, alpha) if alpha < 1 else color)
    img.paste(s, (int(x - s.width / 2), int(y - s.height / 2)), s)


@lru_cache(maxsize=None)
def rr_sprite(w, h, rad, color):
    S = 3
    im = Image.new("RGBA", (w * S, h * S), (0, 0, 0, 0))
    ImageDraw.Draw(im).rounded_rectangle((0, 0, w * S - 1, h * S - 1), rad * S, fill=color + (255,))
    return im.resize((w, h), Image.LANCZOS)


def rrect(img, box, rad, color, alpha=1.0):
    x0, y0, x1, y1 = [int(v) for v in box]
    if x1 - x0 < 2 or y1 - y0 < 2: return
    c = mix(color, alpha) if alpha < 1 else color
    s = rr_sprite(x1 - x0, y1 - y0, min(rad, (y1 - y0) // 2, (x1 - x0) // 2), c)
    img.paste(s, (x0, y0), s)


@lru_cache(maxsize=None)
def jersey_sprite(w, color, num_color=None):
    S = 4; h = int(w * 1.12)
    im = Image.new("RGBA", (w * S, h * S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    u = w * S / 100.0
    pts = [(30, 0), (42, 0), (50, 10), (58, 0), (70, 0), (100, 24), (88, 44), (76, 36), (76, 100), (24, 100), (24, 36), (12, 44), (0, 24)]
    d.polygon([(x * u, y * u * 1.0) for x, y in pts], fill=color + (255,))
    return im.resize((w, h), Image.LANCZOS)


def jersey(img, d, x, y, w, color, number=None, numcolor=BG):
    s = jersey_sprite(w, color)
    img.paste(s, (int(x - s.width / 2), int(y - s.height / 2)), s)
    if number is not None:
        text(d, (x, y + w * 0.12), str(number), int(w * 0.36), numcolor, "Black", "mm")


JERSEYS = json.load(open(ROOT / "data_long/jerseys.json")) if (ROOT / "data_long/jerseys.json").exists() else {}


def jicon(img, d, name, x, y, w=60, alpha=1.0):
    """Generic one-colour jersey icon with the player's real number (no team colours / logos)."""
    num = JERSEYS.get(name)
    if num is None or alpha <= 0.02: return
    s_ = jersey_sprite(w, mix((205, 214, 232), alpha) if alpha < 1 else (205, 214, 232))
    img.paste(s_, (int(x - s_.width / 2), int(y - s_.height / 2)), s_)
    text(d, (x, y + w * 0.12), str(num), int(w * 0.36), BG, "Black", "mm", alpha=alpha)


@lru_cache(maxsize=1)
def court_bg():
    """Very faint half-court line art (generic, no logos), larger than the frame so it can drift slowly."""
    CW, CH = 2000, 1160
    im = Image.new("RGB", (CW, CH), BG); g = ImageDraw.Draw(im)
    col = (22, 31, 50); wd = 4; sc = 21.0
    x0 = 330; y0 = (CH - 50 * sc) / 2; yc = CH / 2
    g.rectangle((x0, y0, x0 + 47 * sc, y0 + 50 * sc), outline=col, width=wd)
    g.rectangle((x0, yc - 8 * sc, x0 + 19 * sc, yc + 8 * sc), outline=col, width=wd)
    g.rectangle((x0, yc - 6 * sc, x0 + 19 * sc, yc + 6 * sc), outline=col, width=2)
    r = 6 * sc; fx = x0 + 19 * sc
    g.arc((fx - r, yc - r, fx + r, yc + r), -90, 90, fill=col, width=wd)
    g.arc((fx - r, yc - r, fx + r, yc + r), 90, 270, fill=col, width=2)
    bx = x0 + 5.25 * sc; br = 0.75 * sc
    g.ellipse((bx - br, yc - br, bx + br, yc + br), outline=col, width=wd)
    g.line((x0 + 4 * sc, yc - 3 * sc, x0 + 4 * sc, yc + 3 * sc), fill=col, width=wd + 2)
    R = 23.75 * sc; ang = math.degrees(math.asin(22 / 23.75))
    g.arc((bx - R, yc - R, bx + R, yc + R), -ang, ang, fill=col, width=wd)
    g.line((x0, yc - 22 * sc, bx + R * math.cos(math.radians(ang)), yc - 22 * sc), fill=col, width=wd)
    g.line((x0, yc + 22 * sc, bx + R * math.cos(math.radians(ang)), yc + 22 * sc), fill=col, width=wd)
    cr = 6 * sc; cx = x0 + 47 * sc
    g.arc((cx - cr, yc - cr, cx + cr, yc + cr), 90, 270, fill=col, width=wd)
    return im


def bg_frame(t):
    im = court_bg()
    dx = 40 + 28 * math.sin(t * 0.17); dy = 40 + 16 * math.cos(t * 0.11)
    return im.crop((int(dx), int(dy), int(dx) + W, int(dy) + H))


def kicker(d, s, lt=0):
    text(d, (80, 56), s, 34, MUTED, "Medium", alpha=fadein(lt, 0.05))


def foot(d, s, lt=0, size=26):
    text(d, (80, H - 56), s, size, MUTED, "Regular", "lm", alpha=fadein(lt, 0.3))


def cnt(v, lt, t0, dur=0.9): return v * eo(prog(lt, t0, dur))


def pct_s(v, dec=1): return f"{v:.{dec}f}%"


def sgn(v, dec=1): return f"{'+' if v >= 0 else '−'}{abs(v):.{dec}f}"


def bigleft(d, lt, items, x=80, y=150):
    """items: (text, size, color, t0, weight, gap_after)"""
    for s, size, col, t0, w, gap in items:
        a = fadein(lt, t0)
        text(d, (x, y + (1 - a) * 16), s, size, col, w, alpha=a)
        y += int(size * 1.12) + gap


# ------------------------------------------------------------------ calendar
def cal_layout(x0, y0, cw, ch, gap):
    first = dt.date(2026, 11, 1); off = (first.weekday() + 1) % 7  # Sunday first
    return first, off


def calendar(img, d, lt, x0, y0, cw, ch, gap, light0=0.3, step=0.14, label=False, dim=1.0, pair=None):
    gm = {day: k for day, k in F["cal"]["days"]}
    first, off = cal_layout(x0, y0, cw, ch, gap)
    for i, wd in enumerate("日一二三四五六"):
        text(d, (x0 + i * (cw + gap) + cw / 2, y0 - 26), wd, max(20, ch // 5), MUTED, "Medium", "mm", alpha=dim)
    b2bdays = sorted(k for k, v in gm.items() if v == "b2b")
    for day in range(1, 31):
        idx = day - 1 + off; r, c = divmod(idx, 7)
        x, y = x0 + c * (cw + gap), y0 + r * (ch + gap)
        k = gm.get(day)
        if k == "b2b":
            j = b2bdays.index(day); a = eo(prog(lt, light0 + j * step, 0.35))
            col = mix(AMBER, 0.35 + 0.65 * a) if a < 1 else mix(AMBER, 0.9 + 0.1 * math.sin(lt * 3.0 + day * 0.7))
            rrect(img, (x, y, x + cw, y + ch), 12, mix(col, dim)); text(d, (x + 12, y + 8), str(day), ch // 4, BG, "Black", alpha=1)
            if label: text(d, (x + cw / 2, y + ch * 0.68), "第 2 天", ch // 5, BG, "Bold", "mm")
        elif k:
            prev_b2b = (day + 1) in b2bdays
            rrect(img, (x, y, x + cw, y + ch), 12, mix((52, 86, 170), dim))
            if prev_b2b:
                a = eo(prog(lt, light0 + b2bdays.index(day + 1) * step, 0.35))
                if a > 0.3: rrect(img, (x - 4, y - 4, x + cw + 4, y + ch + 4), 14, mix(AMBER, dim * a)); rrect(img, (x, y, x + cw, y + ch), 11, mix((52, 86, 170), dim))
                if label: text(d, (x + cw / 2, y + ch * 0.68), "第 1 天", ch // 5, INK, "Bold", "mm", alpha=a)
            text(d, (x + 12, y + 8), str(day), ch // 4, INK, "Bold", alpha=dim)
        else:
            rrect(img, (x, y, x + cw, y + ch), 12, mix(TILE, dim)); text(d, (x + 12, y + 8), str(day), ch // 4, (84, 94, 118), "Medium", alpha=dim)


def legend(d, x, y, lt, t0=0.5):
    a = fadein(lt, t0)
    rrect_img = d._image
    rrect(rrect_img, (x, y - 12, x + 30, y + 12), 5, (52, 86, 170), a); text(d, (x + 42, y), "有比賽（前一天沒比賽 = 休息充足）", 26, INK, "Regular", "lm", alpha=a)
    rrect(rrect_img, (x + 560, y - 12, x + 590, y + 12), 5, AMBER, a); text(d, (x + 602, y), "背靠背第二天（前一天也有比賽）", 26, INK, "Regular", "lm", alpha=a)


# ------------------------------------------------------------------ cards
def c_cal_center(img, d, lt, dur):
    calendar(img, d, lt, 85, 215, 240, 138, 10, light0=0.2, step=0.09)
    legend(d, 85, 1010, lt, 0.2)
    a = eo(prog(lt, 0.05, 0.3))
    rrect(img, (230, 330, 1690, 770), 28, (8, 11, 20), 0.96 * a)
    text(d, (600, 520), f"{F['A']:.1f}%", 168, AMBER, "Black", "mm", alpha=a)
    text(d, (960, 520), "vs", 72, MUTED, "Bold", "mm", alpha=a)
    text(d, (1330, 520), f"{F['B']:.1f}%", 168, BLUE, "Black", "mm", alpha=a)
    text(d, (600, 668), "背靠背第二天 勝率", 42, AMBER, "Bold", "mm", alpha=a)
    text(d, (1330, 668), "休息充足 勝率", 42, BLUE, "Bold", "mm", alpha=a)
    text(d, (960, 40), f"以 BOS 2026 年 11 月賽程為例", 30, MUTED, "Medium", "mm")


def c_cal_pair(img, d, lt, dur):
    bigleft(d, lt, [("背靠背第二天", 44, AMBER, 0.1, "Bold", 0), (f"{F['A']:.1f}%", 200, AMBER, 0.15, "Black", 40),
                    ("休息充足", 44, BLUE, 0.9, "Bold", 0), (f"{F['B']:.1f}%", 200, BLUE, 0.95, "Black", 0)])
    calendar(img, d, lt, 840, 250, 140, 92, 8, light0=0.1, step=0.05, label=True)
    text(d, (840 + 3.5 * 148, 150), "同一個月，球隊的每一場比賽", 34, INK, "Bold", "mm", alpha=fadein(lt, 0.3))
    text(d, (840 + 3.5 * 148, 1010), "藍 = 前一天沒比賽（休息充足）　琥珀 = 連續第二天", 28, MUTED, "Regular", "mm", alpha=fadein(lt, 0.5))


def c_contra(img, d, lt, dur):
    kicker(d, "兩件事，同時成立", lt)
    L = fadein(lt, 0.3); R = fadein(lt, 3.2)
    rrect(img, (80, 170, 930, 880), 30, (24, 30, 48), L); rrect(img, (990, 170, 1840, 880), 30, (24, 30, 48), R)
    text(d, (505, 260), "球隊", 56, MUTED, "Bold", "mm", alpha=L)
    text(d, (505, 450), "▼", 190, RED, "Black", "mm", alpha=L)
    text(d, (505, 640), f"{F['A']:.1f}%  <  {F['B']:.1f}%", 82, INK, "Black", "mm", alpha=L)
    text(d, (505, 760), "第二天勝率比較低", 44, RED, "Bold", "mm", alpha=L)
    text(d, (1415, 260), "有上場的球員", 56, MUTED, "Bold", "mm", alpha=R)
    text(d, (1415, 450), "▲", 190, GREEN, "Black", "mm", alpha=R)
    text(d, (1415, 640), "得分沒有變少", 82, INK, "Black", "mm", alpha=R)
    text(d, (1415, 760), "反而多一點", 44, GREEN, "Bold", "mm", alpha=R)
    text(d, (960, 960), "怎麼可能同時成立？", 60, AMBER, "Black", "mm", alpha=fadein(lt, 5.2))


def c_scale(img, d, lt, dur):
    kicker(d, "這支影片用的資料（ESPN 逐場數據，去年到現在的例行賽）", lt)
    items = [(f"{F['games']:,}", "場比賽", 0.2), (f"{F['teamgames']:,}", "個球隊場次", 1.6), (f"{F['pool_n']}", "名球員（第二天出賽 10 場以上、每場 8 分以上）", 3.0)]
    for i, (n, lab, t0) in enumerate(items):
        y = 200 + i * 270; a = fadein(lt, t0)
        v = int(round(float(n.replace(",", "")) * eo(prog(lt, t0, 1.0))))
        text(d, (80, y), f"{v:,}", 230, INK if i < 2 else AMBER, "Black", alpha=a)
        text(d, (1000 if i < 2 else 560, y + 130), lab, 46 if i < 2 else 40, MUTED, "Bold", "lm", alpha=a)
    foot(d, "資料範圍：2025–26 球季＋2026–27 球季（到 12/4）例行賽", lt)


def hbars(img, d, lt, x0, y0, rows, vmax, bw=860, rowh=120, barh=62, label_w=0, fmt=lambda v: f"{v:.1f}", dur_in=0.9):
    """rows: dict(label, v, color, t0, sub)"""
    for i, r in enumerate(rows):
        y = y0 + i * rowh; a = fadein(lt, r["t0"], 0.25)
        text(d, (x0, y - 34), r["label"], 30, MUTED, "Bold", "lm", alpha=a)
        bx = x0 + label_w
        p = eo(prog(lt, r["t0"], dur_in))
        rrect(img, (bx, y, bx + bw, y + barh), 8, FAINT, a)
        if p > 0: d.rectangle((bx, y, bx + max(2, bw * r["v"] / vmax * p), y + barh), fill=r["color"])
        text(d, (bx + bw * r["v"] / vmax * p + 16, y + barh / 2), fmt(r["v"] * p) + r.get("unit", ""), 44, r["color"], "Black", "lm", alpha=a)
        if r.get("sub"): text(d, (bx, y + barh + 8), r["sub"], 26, MUTED, "Regular", alpha=a)


def c_bars_ab(img, d, lt, dur):
    kicker(d, "球隊勝率：背靠背第二天 vs 休息充足", lt)
    bigleft(d, lt, [("差", 56, MUTED, 2.2, "Bold", 0), (f"{abs(F['diff']):.1f}", 280, RED, 2.2, "Black", 0), ("個百分點", 56, MUTED, 2.4, "Bold", 0)], y=190)
    x0 = 880; vmax = 60.0; bw = 820
    for lab, val, col, t0, y, n, w in [("背靠背第二天", F["A"], AMBER, 0.3, 280, F["nA"], F["winsA"]), ("休息充足", F["B"], BLUE, 1.0, 560, F["nB"], F["winsB"])]:
        a = fadein(lt, t0, 0.25); p = eo(prog(lt, t0, 1.0))
        text(d, (x0, y - 60), lab, 40, INK, "Bold", alpha=a)
        rrect(img, (x0, y, x0 + bw, y + 130), 8, FAINT, a)
        d.rectangle((x0, y, x0 + max(2, bw * val / vmax * p), y + 130), fill=col)
        text(d, (x0 + 22, y + 65), f"{val * p:.1f}%", 76, BG, "Black", "lm", alpha=a)
        text(d, (x0, y + 150), f"{w:,} 勝 / {n:,} 場", 28, MUTED, "Regular", alpha=a)
    if lt > 3.0:  # gap bracket at the 50% line
        a = fadein(lt, 3.0)
        xa, xb = x0 + bw * F["A"] / vmax, x0 + bw * F["B"] / vmax
        d.rectangle((xb, 190, xb + 4, 760), fill=mix(RED, a)); d.rectangle((xa, 190, xa + 4, 440), fill=mix(RED, a))
        text(d, (xb + 20, 215), f"差 {abs(F['diff']):.1f}", 40, RED, "Black", "lm", alpha=a)
    foot(d, "橫軸 0–60%，從 0 開始畫", lt)


def waffle(img, d, x, y, filled, color, lt, t0, label, sub, cell=36, gap=7):
    for i in range(100):
        r_, c_ = divmod(i, 10)
        on = i < filled
        a = eo(prog(lt, t0 + i * 0.012, 0.3))
        col = (color if on else FAINT)
        if a > 0: rrect(img, (x + c_ * (cell + gap), y + (9 - r_) * (cell + gap), x + c_ * (cell + gap) + cell, y + (9 - r_) * (cell + gap) + cell), 6, col, a)
    text(d, (x + 5 * (cell + gap) - gap / 2, y - 52), label, 38, color, "Bold", "mm", alpha=fadein(lt, t0))
    text(d, (x + 5 * (cell + gap) - gap / 2, y + 10 * (cell + gap) + 18), sub, 28, MUTED, "Regular", "mm", alpha=fadein(lt, t0 + 1.0))


def c_waffle(img, d, lt, dur):
    kicker(d, "每 100 場，球隊贏幾場？", lt)
    bigleft(d, lt, [("每 100 場", 48, MUTED, 0.1, "Bold", 0), (f"{round(F['A'])}", 230, AMBER, 0.2, "Black", 0), ("vs", 48, MUTED, 0.9, "Bold", 0),
                    (f"{round(F['B'])}", 230, BLUE, 0.9, "Black", 0)], y=150)
    waffle(img, d, 890, 190, round(F["A"]), AMBER, lt, 0.3, "背靠背第二天", f"{F['nA']} 場裡贏 {F['winsA']}")
    waffle(img, d, 1400, 190, round(F["B"]), BLUE, lt, 0.9, "休息充足", f"{F['nB']:,} 場裡贏 {F['winsB']:,}")


def c_gap_big(img, d, lt, dur):
    kicker(d, "第二天會累：球隊勝率確實較低", lt)
    a = fadein(lt, 0.2)
    text(d, (80, 170), "背靠背第二天", 56, AMBER, "Bold", alpha=a)
    text(d, (80, 260), f"−{abs(F['diff']):.1f}", 330, RED, "Black", alpha=a)
    text(d, (80, 640), "個百分點", 70, INK, "Bold", alpha=a)
    b = fadein(lt, 2.4)
    rrect(img, (1050, 250, 1840, 770), 28, (24, 30, 48), b)
    text(d, (1100, 300), "但是要老實說：", 40, MUTED, "Bold", alpha=b)
    text(d, (1100, 380), f"背靠背樣本 {F['nA']} 場", 52, INK, "Black", alpha=b)
    text(d, (1100, 470), f"誤差範圍約 ±{F['ci95']:.1f} 個百分點", 52, INK, "Black", alpha=b)
    text(d, (1100, 580), "方向對，但差距不大", 46, AMBER, "Bold", alpha=fadein(lt, 4.2))
    text(d, (1100, 660), "（95% 信賴區間，兩組勝率之差）", 28, MUTED, "Regular", alpha=fadein(lt, 4.2))


def c_filter(img, d, lt, dur):
    kicker(d, "現在換個角度：只看有上場的球員", lt)
    a = fadein(lt, 0.1)
    text(d, (80, 200), "只看", 60, MUTED, "Bold", alpha=a)
    text(d, (80, 290), "有上場", 190, INK, "Black", alpha=a)
    text(d, (80, 510), "的球員", 100, INK, "Black", alpha=a)
    rows = [("第二天出賽 10 場以上", 0.8), ("平常每場 8 分以上", 1.8), (f"符合條件：{F['pool_n']} 人", 3.0)]
    for i, (s, t0) in enumerate(rows):
        b = fadein(lt, t0); y = 250 + i * 190
        rrect(img, (900, y, 1840, y + 150), 24, (24, 30, 48) if i < 2 else (60, 44, 10), b)
        text(d, (950, y + 75), s, 56 if i < 2 else 66, INK if i < 2 else AMBER, "Black", "lm", alpha=b)
    foot(d, "範圍：去年到現在（2025–26 + 2026–27 到 12/4 例行賽），全聯盟", lt)


def c_league_bars(img, d, lt, dur):
    kicker(d, f"全聯盟 {F['pool_n']} 人的平均得分（每場 8 分以上、第二天出賽 10 場以上）", lt)
    bigleft(d, lt, [("平常", 44, BLUE, 0.1, "Bold", 0), (f"{F['lg_norm']:.1f}", 220, BLUE, 0.15, "Black", 20), ("第二天", 44, AMBER, 1.0, "Bold", 0), (f"{F['lg_b2b']:.1f}", 220, AMBER, 1.05, "Black", 0)], y=170)
    rows = [dict(label="平常", v=F["lg_norm"], color=BLUE, t0=0.3, unit=" 分"), dict(label="背靠背第二天", v=F["lg_b2b"], color=AMBER, t0=1.1, unit=" 分")]
    hbars(img, d, lt, 860, 330, rows, 18.0, bw=760, rowh=210, barh=110, label_w=0)
    # label under bars handled by left numbers; move labels above bars
    foot(d, "每名球員先算自己的平常 / 第二天場均，再對全部球員平均", lt)


def c_plus(img, d, lt, dur):
    kicker(d, "第二天，有上場的球員", lt)
    v = F["lg_b2b"] - F["lg_norm"]
    a = fadein(lt, 0.2)
    text(d, (80, 190), "每場得分", 56, MUTED, "Bold", alpha=a)
    text(d, (80, 270), f"+{v * eo(prog(lt, 0.3, 0.9)):.1f}", 440, GREEN, "Black", alpha=a)
    text(d, (80, 760), "不但沒變少，還多了一點", 62, INK, "Bold", alpha=fadein(lt, 1.6))
    foot(d, f"去年到現在，每場 8 分以上的球員（第二天出賽 10 場以上，共 {F['pool_n']} 人）", lt)


def c_hist(img, d, lt, dur):
    kicker(d, f"{F['pool_n']} 名球員，每人一個點：第二天得分比平常 多 / 少 幾 %", lt)
    bigleft(d, lt, [("有人掉", 56, RED, 2.4, "Black", 0), (f"{F['n_down15']}", 150, RED, 2.4, "Black", 30), ("有人升", 56, GREEN, 3.0, "Black", 0), (f"{F['n_up15']}", 150, GREEN, 3.0, "Black", 0)], y=130)
    text(d, (80, 910), "（掉 / 升 15% 以上的人數）", 26, MUTED, "Regular", alpha=fadein(lt, 3.0))
    lo, hi, bw_ = -40, 60, 5; nb = (hi - lo) // bw_
    cx0, cx1, base = 860, 1840, 880; bwpx = (cx1 - cx0) / nb
    d.line((cx0, base + 8, cx1, base + 8), fill=GRAY, width=3)
    for v in range(lo, hi + 1, 20):
        x = cx0 + (v - lo) / bw_ * bwpx
        text(d, (x, base + 40), ("+" if v > 0 else "") + f"{v}%", 26, MUTED, "Regular", "mm")
    zx = cx0 + (0 - lo) / bw_ * bwpx; d.line((zx, 200, zx, base + 8), fill=(80, 90, 112), width=2)
    text(d, (zx, 180), "沒變", 26, MUTED, "Regular", "mm")
    order = sorted(F["pcts"]); stacks = {}
    for i, v in enumerate(order):
        b = int((clamp(v, lo, hi - 0.01) - lo) // bw_); stacks[b] = stacks.get(b, 0) + 1
        k = stacks[b] - 1; t0 = 0.2 + i * (1.8 / len(order))
        p = prog(lt, t0, 0.35)
        if p <= 0: continue
        x = cx0 + (b + 0.5) * bwpx; y = base - 9 - k * 13.5
        yy = y - (1 - eo(p)) * 360
        dot(img, x, yy, 6, GREEN if v > 0 else RED, 1.0)


def c_two_truth(img, d, lt, dur):
    kicker(d, "兩個事實放在一起", lt)
    for i, (s, col, t0) in enumerate([("球隊變弱了", RED, 0.3), ("球員沒變弱", GREEN, 2.0)]):
        a = fadein(lt, t0); y = 230 + i * 260
        rrect(img, (140, y, 1780, y + 210), 30, (24, 30, 48), a)
        text(d, (220, y + 105), "▼" if i == 0 else "▲", 110, col, "Black", "lm", alpha=a)
        text(d, (420, y + 105), s, 120, INK, "Black", "lm", alpha=a)
    text(d, (960, 880), "矛盾在哪？", 130, AMBER, "Black", "mm", alpha=fadein(lt, 3.8))


def c_question_big(img, d, lt, dur, lines=None):
    pass


def black_card(img, d, lt, dur, line1, accent):
    d.rectangle((0, 0, W, H), fill=(0, 0, 0))
    a = eo(prog(lt, 0.25, 0.4))
    f = fnt(line1, 210, "Black")
    w = d.textlength(line1, font=f)
    text(d, (960, 500 + (1 - a) * 20), line1, 210, INK, "Black", "mm", alpha=a, bg=(0, 0, 0))
    text(d, (960, 700), accent, 52, MUTED, "Medium", "mm", alpha=fadein(lt, 1.2), bg=(0, 0, 0))


def swarm(vals, ymap, r, maxhalf):
    key = (tuple(vals), r)
    return _swarm(key, ymap)


_sw = {}
def _swarm(key, ymap):
    vals, r = key
    if key in _sw: return _sw[key]
    placed = []; res = [0] * len(vals)
    for i in sorted(range(len(vals)), key=lambda i: vals[i]):
        y = ymap(vals[i]); k = 0
        while True:
            for off in ([0] if k == 0 else [k * r * 1.15, -k * r * 1.15]):
                if all((off - px) ** 2 + (y - py) ** 2 >= (2 * r + 1) ** 2 for px, py in placed):
                    placed.append((off, y)); res[i] = off; break
            else:
                k += 1; continue
            break
    _sw[key] = res
    return res


def dotchart(img, d, lt, p, cx_n, cx_b, y0, y1, ymax, r=9, t_in=0.15, avg_t=1.5, show_avg=True, fall=1.0, labels=True):
    ymap = lambda v: y1 - (v / ymax) * (y1 - y0)
    for g in range(0, int(ymax) + 1, 5):
        d.line((cx_n - 220, ymap(g), cx_b + 220, ymap(g)), fill=(30, 38, 58), width=2)
        text(d, (cx_n - 236, ymap(g)), str(g), 24, MUTED, "Regular", "rm")
    for cx, vals, col in [(cx_n, p["ptsN"], BLUE), (cx_b, p["ptsB"], AMBER)]:
        offs = _swarm((tuple(vals), r), ymap)
        n = len(vals)
        for i, v in enumerate(vals):
            t0 = t_in + (i / max(1, n - 1)) * fall
            pr = prog(lt, t0, 0.3)
            if pr <= 0: continue
            yy = ymap(v) - (1 - eo(pr)) * 330
            dot(img, cx + offs[i], yy, r, col, 1.0)
    if show_avg:
        for cx, avg, col in [(cx_n, p["norm"], BLUE), (cx_b, p["b2b"], AMBER)]:
            q = eo(prog(lt, avg_t, 0.6)); y = ymap(avg)
            if q > 0:
                d.line((cx - 200 * q, y, cx + 200 * q, y), fill=INK, width=5)
                text(d, (cx + 212, y), f"{avg:.1f}", 44, col, "Black", "lm", alpha=q)
    if labels:
        text(d, (cx_n, y1 + 56), f"平常　{p['nn']} 場", 34, BLUE, "Bold", "mm", alpha=fadein(lt, 0.2))
        text(d, (cx_b, y1 + 56), f"背靠背第二天　{p['nb']} 場", 34, AMBER, "Bold", "mm", alpha=fadein(lt, 0.2))


def getp(who): return F[who[0]][who[1]] if isinstance(who, tuple) else F[who]


def c_dots(img, d, lt, dur, who, sub=False, up=False, extra=None):
    p = getp(who); col = GREEN if up else RED
    kicker(d, f"{p['name']} 每一場比賽的得分（每個點 = 一場，{p['team']}）", lt)
    left = [(p["name"], 62, INK, 0.1, "Black", 6), ("平常 每場得分", 34, BLUE, 0.2, "Bold", 0), (f"{p['norm']:.1f}", 190, BLUE, 0.25, "Black", 4),
            ("第二天 每場得分", 34, AMBER, 1.6, "Bold", 0), (f"{p['b2b']:.1f}", 190, AMBER, 1.65, "Black", 0)]
    bigleft(d, lt, left, y=120)
    jicon(img, d, p["name"], 80 + fnt(p["name"], 62, "Black").getlength(p["name"]) + 70, 150, 92, fadein(lt, 0.2))
    if lt > 2.4:
        a = fadein(lt, 2.4); rrect(img, (80, 960, 560, 1040), 40, col, a)
        text(d, (320, 1000), f"{sgn(p['pct'], 0)}%", 52, BG, "Black", "mm", alpha=a)
    ymax = 35 if max(p["ptsN"] + p["ptsB"]) > 28 else 30
    if max(p["ptsN"] + p["ptsB"]) > 35: ymax = 40
    dotchart(img, d, lt, p, 1180, 1560, 150, 870, ymax)
    if extra: extra(img, d, lt, p)


def c_dots_note(img, d, lt, dur, who, up=False):
    p = getp(who)
    c_dots(img, d, 99, dur, who, up=up)  # chart fully drawn
    # replace left panel text bits that already show; add callouts
    a = fadein(lt, 0.3)
    rrect(img, (840, 985, 1840, 1060), 20, (24, 30, 48), a)
    text(d, (1340, 1022), f"第二天只有 {p['nb']} 場，平常有 {p['nn']} 場", 40, INK, "Bold", "mm", alpha=a)


def c_rank(img, d, lt, dur):
    kicker(d, "第二天得分掉最多的人（和平常相比）", lt)
    rows = F["bars_down"]
    bigleft(d, lt, [("少了", 52, MUTED, 0.1, "Bold", 0), ("20%", 260, RED, 0.15, "Black", 0), ("以上", 70, INK, 0.2, "Bold", 0)], y=190)
    text(d, (80, 800), f"（{F['pool_n']} 人中，這 5 人加 {F['lead_down']['name']} 是掉最多的 6 人）", 26, MUTED, "Regular", alpha=fadein(lt, 0.4))
    n = len(rows)
    gap = (dur - 1.2) / n
    for i, p in enumerate(rows):
        t0 = 0.8 + i * gap * 0.9; y = 180 + i * 150
        a = fadein(lt, t0, 0.25); q = eo(prog(lt, t0, 0.9))
        jicon(img, d, p["name"], 915, y + 51, 60, a)
        text(d, (965, y + 30), p["name"], 40, INK, "Black", "lm", alpha=a)
        text(d, (965, y + 78), f"{p['norm']:.1f} → {p['b2b']:.1f} 分　第二天 {p['nb']} 場", 26, MUTED, "Regular", "lm", alpha=a)
        bx = 1410; bwid = 270
        rrect(img, (bx, y + 6, bx + bwid, y + 96), 8, FAINT, a)
        if q > 0: d.rectangle((bx, y + 6, bx + max(2, bwid * (abs(p["pct"]) / 40) * q), y + 96), fill=RED)
        text(d, (bx + bwid + 20, y + 51), f"−{abs(p['pct']) * q:.0f}%", 54, RED, "Black", "lm", alpha=a)


def c_table(img, d, lt, dur):
    kicker(d, "掉最多的 6 人：平常 → 第二天 每場得分", lt)
    rows = [F["lead_down"]] + F["bars_down"]
    rows = sorted(rows, key=lambda p: p["pct"])
    text(d, (120, 140), "球員", 30, MUTED, "Bold", alpha=fadein(lt, 0.1)); text(d, (760, 140), "平常", 30, BLUE, "Bold", "rm", alpha=fadein(lt, 0.1))
    text(d, (1000, 140), "第二天", 30, AMBER, "Bold", "rm", alpha=fadein(lt, 0.1)); text(d, (1280, 140), "變化", 30, MUTED, "Bold", "rm", alpha=fadein(lt, 0.1))
    text(d, (1700, 140), "第二天場數", 30, MUTED, "Bold", "rm", alpha=fadein(lt, 0.1))
    for i, p in enumerate(rows):
        y = 190 + i * 125; t0 = 0.4 + i * 0.7; a = fadein(lt, t0)
        rrect(img, (80, y, 1840, y + 105), 16, (22, 29, 46), a)
        jicon(img, d, p["name"], 150, y + 52, 62, a)
        text(d, (205, y + 52), p["name"], 48, INK, "Black", "lm", alpha=a)
        text(d, (760, y + 52), f"{p['norm']:.1f}", 58, BLUE, "Black", "rm", alpha=a)
        text(d, (1000, y + 52), f"{p['b2b']:.1f}", 58, AMBER, "Black", "rm", alpha=a)
        text(d, (1280, y + 52), f"−{abs(p['pct']):.0f}%", 58, RED, "Black", "rm", alpha=a)
        text(d, (1700, y + 52), f"{p['nb']} 場", 40, MUTED, "Bold", "rm", alpha=a)
    foot(d, f"範圍：每場 8 分以上、第二天出賽 10 場以上，共 {F['pool_n']} 人；變化 = 第二天 ÷ 平常 − 1", lt)


def c_tally(img, d, lt, dur):
    kicker(d, f"{F['pool_n']} 人裡，第二天得分 差 15% 以上的人", lt)
    for i, (n, s, col, t0, x) in enumerate([(F["n_down15"], "掉 15% 以上", RED, 0.3, 80), (F["n_up15"], "升 15% 以上", GREEN, 1.8, 980)]):
        a = fadein(lt, t0); v = int(round(n * eo(prog(lt, t0, 0.9))))
        text(d, (x, 220), f"{v}", 400, col, "Black", alpha=a)
        text(d, (x, 650), "人" + s, 70, INK, "Bold", alpha=a)
    text(d, (960, 900), "有人掉、有人升，平均下來就看不到差別", 48, AMBER, "Bold", "mm", alpha=fadein(lt, 3.8))


def c_teaser_up(img, d, lt, dur):
    d.rectangle((0, 0, W, H), fill=BG)
    kicker(d, "反過來呢？", lt)
    text(d, (80, 220), "也有人", 110, INK, "Black", alpha=fadein(lt, 0.2))
    text(d, (80, 360), "變強", 330, GREEN, "Black", alpha=fadein(lt, 0.7))
    for i, p in enumerate([F["lead_up"]] + F["cards_up"]):
        y = 250 + i * 190; a = fadein(lt, 2.0 + i * 0.6)
        rrect(img, (1000, y, 1840, y + 160), 24, (24, 30, 48), a)
        jicon(img, d, p["name"], 1060, y + 80, 76, a)
        text(d, (1120, y + 80), p["name"], 44, INK, "Black", "lm", alpha=a)
        text(d, (1800, y + 80), f"+{p['pct']:.0f}%", 70, GREEN, "Black", "rm", alpha=a)


def c_up_cards(img, d, lt, dur):
    kicker(d, "第二天得分變多的人", lt)
    cards = F["cards_up"]
    for i, p in enumerate(cards):
        x = 80 + i * 930; a = fadein(lt, 0.3 + i * 1.6)
        rrect(img, (x, 150, x + 850, 900), 32, (24, 30, 48), a)
        text(d, (x + 50, 200), p["name"], 60, INK, "Black", alpha=a)
        jicon(img, d, p["name"], x + 780, 245, 100, a)
        text(d, (x + 50, 290), f"{p['team']}　第二天 {p['nb']} 場", 30, MUTED, "Regular", alpha=a)
        text(d, (x + 50, 370), "平常", 30, BLUE, "Bold", alpha=a); text(d, (x + 450, 370), "第二天", 30, AMBER, "Bold", alpha=a)
        text(d, (x + 50, 430), f"{p['norm']:.1f}", 150, BLUE, "Black", alpha=a); text(d, (x + 450, 430), f"{cnt(p['b2b'], lt, 0.6 + i * 1.6):.1f}", 150, AMBER, "Black", alpha=a)
        rrect(img, (x + 50, 740, x + 420, 850), 55, GREEN, a)
        text(d, (x + 235, 795), f"+{p['pct']:.0f}%", 70, BG, "Black", "mm", alpha=a)
    foot(d, f"每場得分，平常 → 第二天。範圍：每場 8 分以上、第二天出賽 10 場以上，共 {F['pool_n']} 人", lt)


def c_minutes_compare(img, d, lt, dur, show_pts=False, who="lead_up", fin=False):
    p = F[who]
    kicker(d, f"{p['name']}（{p['team']}）：第二天的上場時間和得分", lt)
    cols = [("上場時間（分鐘/場）", p["nmin"], p["bmin"], RED, "▼", 1.0, 0.3), ("得分（每場）", p["norm"], p["b2b"], GREEN, "▲", 1.0, 0.3 if not show_pts else 0.3)]
    for ci, (title, a0, b0, col, arrow, _, t0) in enumerate(cols):
        x = (100 + ci * 930) if show_pts else 560
        if ci == 1 and not show_pts: continue
        a = fadein(lt, t0 + ci * 0.0, 0.3)
        text(d, (x + 400, 150), title, 46, INK, "Bold", "mm", alpha=a)
        vmax = max(a0, b0) * 1.12; hh = 480; base = 800
        for k, (v, c, lab, xx) in enumerate([(a0, BLUE, "平常", x + 60), (b0, AMBER, "第二天", x + 450)]):
            q = eo(prog(lt, t0 + 0.2 + k * 0.7, 0.8))
            d.rectangle((xx, base - hh * v / vmax * q, xx + 280, base), fill=c)
            text(d, (xx + 140, base - hh * v / vmax * q - 52), f"{v * q:.1f}", 78, c, "Black", "mm", alpha=a)
            text(d, (xx + 140, base + 40), lab, 34, c, "Bold", "mm", alpha=a)
        if lt > t0 + 1.7:
            aa = fadein(lt, t0 + 1.7)
            text(d, (x + 400, 930), f"{arrow} {sgn(b0 - a0)}", 80, col, "Black", "mm", alpha=aa)


def c_p36(img, d, lt, dur):
    p = F["lead_up"]
    kicker(d, f"{p['name']}：每 36 分鐘得分（把上場時間拉平之後）", lt)
    bigleft(d, lt, [("每 36 分鐘", 44, MUTED, 0.1, "Bold", 0), (f"{p['p36N']:.1f}", 200, BLUE, 0.2, "Black", 10), ("→", 70, MUTED, 0.9, "Bold", 0), (f"{p['p36B']:.1f}", 200, AMBER, 1.0, "Black", 0)], y=170)
    rows = [dict(label="平常", v=p["p36N"], color=BLUE, t0=0.3, unit=" 分"), dict(label="第二天", v=p["p36B"], color=AMBER, t0=1.1, unit=" 分")]
    hbars(img, d, lt, 860, 330, rows, 30.0, bw=760, rowh=210, barh=110, label_w=0)
    text(d, (860, 190), "同樣的上場時間，得分更多", 44, INK, "Bold", alpha=fadein(lt, 1.8))
    foot(d, "每 36 分鐘 = 得分 ÷ 上場分鐘 × 36（不是每場）", lt)


def c_statement(img, d, lt, dur, lines, kick=None, foot_s=None):
    if kick: kicker(d, kick, lt)
    tot = sum(int(z[1] * 1.3) + 14 for z in lines) - 14
    y = max(110, (H - tot) // 2 - 10)
    for s, size, col, t0 in lines:
        a = fadein(lt, t0)
        text(d, (960, y + size / 2 + (1 - a) * 18), s, size, col, "Black", "mm", alpha=a)
        y += int(size * 1.3) + 14
    if foot_s: foot(d, foot_s, lt)


# ---- jersey board
@lru_cache(maxsize=None)
def board_orders():
    rnd = random.Random(7); idx = list(range(100)); rnd.shuffle(idx)
    nums = [rnd.randint(0, 99) for _ in range(100)]
    return idx, nums


def jersey_board(img, d, lt, n_grey_by, n_bench_by, show_bench=True, t_start=0.2):
    """n_grey_by(lt)->count of grey slots; bench lit count likewise."""
    order, nums = board_orders()
    x0, y0, cw, ch = 880, 150, 94, 74
    ng = n_grey_by(lt); nbn = n_bench_by(lt)
    greys = set(order[:ng])
    for i in range(100):
        r, c = divmod(i, 10)
        cx, cy = x0 + c * cw + 47, y0 + r * ch + 36
        jersey(img, d, cx, cy, 60, GRAY if i in greys else (205, 214, 232), nums[i], BG)
    if show_bench:
        text(d, (x0, 925), "頂替的替補", 26, MUTED, "Medium", "lm")
        for k in range(12):
            on = k < nbn
            cx = x0 + 190 + k * 63
            jersey(img, d, cx, 925, 40, AMBER if on else (36, 44, 64), None)


def c_jerseys(img, d, lt, dur, phase):
    C1, C2 = F["C1"][0], F["C2"][0]
    if phase == "def":
        kicker(d, "第 1 個地方：誰沒上場（以「主力」來算）", lt)
        bigleft(d, lt, [("主力 =", 56, MUTED, 0.1, "Bold", 0), ("平常每場", 70, INK, 0.3, "Black", 0), ("15 分以上", 120, AMBER, 0.5, "Black", 20), (f"共 {F['stars_n']} 人", 70, INK, 1.5, "Black", 0)], y=160)
        jersey_board(img, d, lt, lambda t: 0, lambda t: 0, show_bench=False)
        foot(d, "每個圖示 = 一個主力名額；共 100 個示意", lt)
    elif phase == "c1":
        kicker(d, "主力缺席比例：其他比賽（不是背靠背第二天）", lt)
        bigleft(d, lt, [("其他比賽", 50, BLUE, 0.1, "Bold", 0), (f"{C1:.1f}%", 250, BLUE, 0.2, "Black", 0), ("的主力缺席", 56, INK, 0.4, "Bold", 0)], y=230)
        g = round(C1)
        jersey_board(img, d, lt, lambda t: int(clamp((t - 0.5) / 1.5) * g + 0.001), lambda t: 0, show_bench=True)
        foot(d, f"{F['stars_n']} 名主力、{F['C1'][3]:,} 個球隊場次；扣掉連續缺 3 場以上與傷病；圖示以 100 個名額示意", lt)
    elif phase == "c2":
        kicker(d, "主力缺席比例：背靠背第二天", lt)
        bigleft(d, lt, [("背靠背第二天", 50, AMBER, 0.1, "Bold", 0), (f"{C2:.1f}%", 250, AMBER, 0.2, "Black", 0), ("的主力缺席", 56, INK, 0.4, "Bold", 0)], y=230)
        g1, g2 = round(F["C1"][0]), round(C2)
        def ng(t): return g1 + int(clamp((t - 0.6) / 4.0) * (g2 - g1) + 0.001)
        jersey_board(img, d, lt, ng, lambda t: ng(t) - g1, show_bench=True)
        foot(d, f"{F['stars_n']} 名主力、{F['C2'][3]:,} 個球隊場次；扣掉連續缺 3 場以上與傷病；圖示以 100 個名額示意", lt)
    elif phase == "diff":
        kicker(d, "第二天多出來的缺席 = 休息", lt)
        a = fadein(lt, 0.2)
        text(d, (80, 170), "多缺席", 56, MUTED, "Bold", alpha=a)
        text(d, (80, 250), f"+{F['Cdiff'] * eo(prog(lt, 0.3, 0.9)):.1f}", 270, RED, "Black", alpha=a)
        text(d, (80, 640), "個百分點", 64, INK, "Bold", alpha=a)
        text(d, (80, 740), f"約是平常的 {F['C2'][0] / F['C1'][0]:.1f} 倍", 56, AMBER, "Black", alpha=fadein(lt, 1.2))
        rows = [dict(label="其他比賽", v=F["C1"][0], color=BLUE, t0=0.4, unit="%"), dict(label="背靠背第二天", v=F["C2"][0], color=AMBER, t0=1.2, unit="%")]
        hbars(img, d, lt, 880, 330, rows, 15.0, bw=700, rowh=210, barh=110, label_w=0)
        foot(d, "缺席 = 該隊那場比賽沒上場（排除連續缺 3 場以上、有傷病原因的缺席）", lt)
    elif phase == "survivor":
        kicker(d, "為什麼平均看不出疲勞", lt)
        n = 10
        text(d, (80, 170), "10 個主力", 56, INK, "Black", alpha=fadein(lt, 0.1))
        for i in range(n):
            jersey(img, d, 160 + i * 150, 420, 100, (205, 214, 232) if i not in (7, 8) else mix(GRAY, 1), i * 7 + 3, BG)
            if i in (7, 8) and lt > 1.2: text(d, (160 + i * 150, 520), "休息", 30, MUTED, "Bold", "mm", alpha=fadein(lt, 1.2))
        text(d, (80, 640), "累的人，沒有出現在平均裡", 90, AMBER, "Black", alpha=fadein(lt, 2.2))
        text(d, (80, 790), "平均只算「有上場」的人，疲勞藏在沒上場的那幾個", 44, INK, "Bold", alpha=fadein(lt, 3.4))
    elif phase == "caveat":
        kicker(d, "這個數字怎麼算的", lt)
        lines = [("主力 = 平常每場得 15 分以上（出賽 15 場以上），共 %d 人" % F["stars_n"], 0.2), ("缺席 = 該隊那場比賽沒有上場", 1.0),
                 ("排除：連續缺 3 場以上、有傷病原因的缺席", 1.8), (f"其他比賽 {F['C1'][3]:,} 個名額 / 背靠背第二天 {F['C2'][3]:,} 個名額", 2.6),
                 (f"不排除的原始值：{F['C_raw']['C1'][0]:.1f}% → {F['C_raw']['C2'][0]:.1f}%（也是第二天較高）", 3.4)]
        for i, (s, t0) in enumerate(lines): text(d, (100, 220 + i * 130), s, 46, INK if i != 4 else MUTED, "Bold", alpha=fadein(lt, t0))


# ---- minutes board
def c_minutes_rows(img, d, lt, dur, rows, title, up=True, t_gap=1.8):
    kicker(d, title, lt)
    x_axis = 1050 if up else 1400; scale = 75.0  # px per minute
    d.line((x_axis, 170, x_axis, 900), fill=GRAY, width=3)
    text(d, (x_axis, 140), "0", 26, MUTED, "Regular", "mm")
    for i, p in enumerate(rows):
        t0 = 0.4 + i * t_gap; y = 200 + i * (700 // max(3, len(rows)))
        a = fadein(lt, t0); q = eo(prog(lt, t0, 0.9))
        lit = up
        namecol = INK if lit else MUTED
        jicon(img, d, p["name"], 135, y + 52, 70, a if up else a * 0.5)
        text(d, (195, y + 20), p["name"], 54, namecol, "Black", alpha=a)
        text(d, (195, y + 90), f"{p['team']}　{p['nmin']:.1f} → {p['bmin']:.1f} 分鐘/場　第二天 {p['nb']} 場", 28, MUTED, "Regular", alpha=a)
        v = p["dmin"] * q; col = GREEN if v >= 0 else RED
        if up: rrect(img, (x_axis, y + 10, x_axis + max(4, v * scale), y + 100), 8, GREEN, a)
        else: rrect(img, (x_axis + min(-4, v * scale), y + 10, x_axis, y + 100), 8, (120, 60, 70), a)
        text(d, ((x_axis + v * scale + (20 if v >= 0 else -20)), y + 55), sgn(v) + " 分鐘", 50, GREEN if up else (190, 110, 120), "Black", "lm" if v >= 0 else "rm", alpha=a)


def c_minutes_combo(img, d, lt, dur):
    kicker(d, "主力休息，替補補上：第二天 − 平常 的上場分鐘", lt)
    rows = F["min_up"] + F["min_down"]
    x_axis = 1230; sc = 60
    d.line((x_axis, 170, x_axis, 940), fill=GRAY, width=3)
    for i, p in enumerate(rows):
        t0 = 0.4 + i * 0.7; y = 190 + i * 150; a = fadein(lt, t0); q = eo(prog(lt, t0, 0.8)); v = p["dmin"] * q
        up = p["dmin"] >= 0
        jicon(img, d, p["name"], 130, y + 55, 64, a if up else a * 0.5)
        text(d, (190, y + 45), p["name"], 46, INK if up else MUTED, "Black", "lm", alpha=a)
        text(d, (190, y + 95), "替補，多打" if up else "主力，少打", 26, GREEN if up else MUTED, "Regular", "lm", alpha=a)
        if up: rrect(img, (x_axis, y + 6, x_axis + max(4, v * sc), y + 84), 8, GREEN, a)
        else: rrect(img, (x_axis + min(-4, v * sc), y + 6, x_axis, y + 84), 8, (120, 60, 70), a)
        text(d, (x_axis + v * sc + (16 if up else -16), y + 45), sgn(v) + " 分鐘", 44, GREEN if up else (190, 110, 120), "Black", "lm" if up else "rm", alpha=a)
    foot(d, f"分鐘 / 場，第二天 − 平常。範圍：每場 8 分以上、第二天出賽 10 場以上，共 {F['pool_n']} 人", lt)


def c_samples(img, d, lt, dur):
    kicker(d, "每個人第二天打了幾場？（琥珀 = 第二天，藍 = 平常）", lt)
    nb0, nb1 = F["nb_range"]
    bigleft(d, lt, [("第二天只有", 44, MUTED, 0.1, "Bold", 0), (f"{nb0}–{nb1}", 200, AMBER, 0.2, "Black", 0), ("場", 60, INK, 0.3, "Bold", 0)], y=210)
    rows = [F["lead_down"]] + F["bars_down"][:2] + [F["lead_up"], F["cards_up"][0], F["cards_up"][1], F["min_up"][0], F["min_up"][2]]
    for i, p in enumerate(rows):
        y = 150 + i * 106; t0 = 0.5 + i * 0.35; a = fadein(lt, t0)
        text(d, (800, y + 18), (p["name"] if len(p["name"]) <= 16 else p["name"][0] + ". " + p["name"].split()[-1]), 28, INK, "Bold", "lm", alpha=a)
        text(d, (800, y + 68), f"第二天 {p['nb']} 場 / 平常 {p['nn']} 場", 24, MUTED, "Regular", "lm", alpha=a)
        for k in range(p["nb"]):
            pr = prog(lt, t0 + k * 0.03, 0.2)
            if pr > 0: dot(img, 1160 + k * 22, y + 18, 8, AMBER, 1.0)
        for k in range(p["nn"]):
            pr = prog(lt, t0 + k * 0.01, 0.2)
            if pr > 0: dot(img, 1160 + k * 8.2, y + 62, 3, BLUE, 1.0)


def c_calendar_end(img, d, lt, dur, hold=False):
    calendar(img, d, lt, 85, 215, 240, 138, 10, light0=0.1, step=0.06)
    a = eo(prog(lt, 0.0 if hold else 0.2, 0.5))
    rrect(img, (230, 380, 1690, 740), 28, (8, 11, 20), 0.96 * a)
    text(d, (960, 520), "先看誰在休息", 190, INK, "Black", "mm", alpha=a)
    text(d, (960, 660), "不是誰會變弱", 52, AMBER, "Bold", "mm", alpha=fadein(lt, 1.0))
    text(d, (960, 40), "BOS 2026 年 11 月賽程（示意）", 30, MUTED, "Medium", "mm")


def c_cta(img, d, lt, dur):
    kicker(d, "留言告訴我", lt)
    text(d, (960, 330), "你的球隊，第二天", 90, INK, "Black", "mm", alpha=fadein(lt, 0.2))
    text(d, (960, 470), "誰最容易被冷落？", 140, AMBER, "Black", "mm", alpha=fadein(lt, 0.6))
    text(d, (960, 700), "留言告訴我，我挑幾個幫你查", 56, MUTED, "Bold", "mm", alpha=fadein(lt, 1.6))
    text(d, (960, 880), "追蹤我，每天算一個你不知道的 NBA 數字", 52, INK, "Bold", "mm", alpha=fadein(lt, 3.6))


# ------------------------------------------------------------------ timeline
# (start, end, fn, kwargs)
S = lambda m, s: m * 60 + s
CARDS = [
    # 0:00–0:30  賽程月曆
    (0, 7, c_cal_center, {}), (7, 15, c_cal_pair, {}), (15, 23, c_contra, {}), (23, 30, c_scale, {}),
    # 0:30–1:00  兩條長條
    (30, 37, c_bars_ab, {}), (37, 45, c_waffle, {}), (45, 53, c_gap_big, {}), (53, 60, c_filter, {}),
    # 1:00–1:40  全聯盟
    (60, 68, c_league_bars, {}), (68, 76, c_plus, {}), (76, 85, c_hist, {}), (85, 92, c_statement, dict(lines=[(f"有人掉：{F['n_down15']} 人", 100, RED, 0.2), (f"有人升：{F['n_up15']} 人", 100, GREEN, 1.6), ("加起來，平均沒有變少", 80, AMBER, 3.2)], foot_s=f"掉 / 升 15% 以上的人數；共 {F['pool_n']} 人")), (92, 100, c_two_truth, {}),
    # 1:40–2:30  Christie 圓點 + 排行條
    (100, 107, c_dots, dict(who="lead_down")), (107, 114, c_dots_note, dict(who="lead_down")), (114, 126, c_rank, {}),
    (126, 135, c_table, {}), (135, 142, c_tally, {}), (142, 150, c_teaser_up, {}),
    # 2:30–3:20  Holiday + 小卡
    (150, 157, c_dots, dict(who="lead_up", up=True)), (157, 164, c_dots_note, dict(who="lead_up", up=True)), (164, 173, c_up_cards, {}),
    (173, 181, c_minutes_compare, {}), (181, 191, c_statement, dict(lines=[("上場更少", 150, RED, 0.2), ("卻拿更多分？", 150, GREEN, 1.4)], kick="Jrue Holiday（POR）")), (191, 200, c_statement, dict(lines=[("答案不在他身上", 110, INK, 0.2), ("在「別人」身上", 120, AMBER, 1.6)])),
    # 3:20–3:40  問題卡
    (200, 207, black_card, dict(line1="疲勞去哪了？", accent="它沒有消失")), (207, 214, c_statement, dict(lines=[("疲勞藏在 3 個地方", 100, INK, 0.2), ("① 誰沒上場", 90, AMBER, 1.2), ("② 上場時間重新分配", 90, AMBER, 2.4), ("③ 球權", 90, AMBER, 3.6)])), (214, 220, black_card, dict(line1="第 1：誰沒上場", accent="")),
    # 3:40–4:30  缺席名單板
    (220, 228, c_jerseys, dict(phase="def")), (228, 236, c_jerseys, dict(phase="c1")), (236, 248, c_jerseys, dict(phase="c2")),
    (248, 256, c_jerseys, dict(phase="diff")), (256, 264, c_jerseys, dict(phase="survivor")), (264, 270, c_jerseys, dict(phase="caveat")),
    # 4:30–5:20  上場時間板
    (270, 277, c_statement, dict(lines=[("第 2：上場時間重新分配", 100, INK, 0.2), ("主力休息，替補補上", 80, AMBER, 1.6)], foot_s="第二天 − 平常，每場上場分鐘")),
    (277, 288, c_minutes_rows, dict(rows="min_up", title="替補亮起：第二天多打的分鐘", up=True, t_gap=3.0)),
    (288, 299, c_minutes_rows, dict(rows="min_down", title="主力變暗：第二天少打的分鐘", up=False, t_gap=4.5)),
    (299, 309, c_minutes_combo, {}), (309, 320, c_statement, dict(lines=[("主力休息", 120, MUTED, 0.2), ("替補補上", 120, GREEN, 2.5), ("球權也跟著轉手", 80, AMBER, 5.0)])),
    # 5:20–5:50  Holiday 兩欄對比
    (320, 328, c_minutes_compare, dict(show_pts=False)), (328, 337, c_minutes_compare, dict(show_pts=True)), (337, 344, c_p36, {}),
    (344, 350, c_statement, dict(lines=[("第 3：球權", 110, INK, 0.2), ("別人休息，球就交給他", 90, AMBER, 1.4)])),
    # 5:50–6:20  樣本
    (350, 358, c_samples, {}), (358, 365, c_statement, dict(lines=[("樣本不大", 190, AMBER, 0.2), ("每人第二天只有 10–17 場", 70, INK, 1.2)], foot_s="")), (365, 373, c_dots_note, dict(who=("bars_down", 3))),
    (373, 380, c_statement, dict(lines=[("能確定的只有一件事", 80, MUTED, 0.2), ("有上場的球員，第二天沒有比較差", 78, INK, 1.4), ("因為累的人，被休息了", 70, AMBER, 3.2)])),
    # 6:20–6:50  結論
    (380, 388, c_calendar_end, {}), (388, 396, c_statement, dict(lines=[("下次看背靠背", 90, MUTED, 0.2), ("先別問誰會變弱", 110, INK, 1.0), ("先看，誰在休息", 130, AMBER, 2.4)])), (396, 404, c_cta, {}), (404, 410, c_calendar_end, dict(hold=True)),
]


def add_bgm(video, out, style="soft"):
    """style "soft": bgm_long.synth_bgm (quiet, 84 BPM; current delivered file). style "shorts": make_short.synth_music beat
    (loud, ~-19 dB mean; no whoosh)."""
    if style == "shorts":
        sig = ms.synth_music(TOTAL, [{"start": 0.0, "kind": "seg"}])   # one entry only -> no whoosh / page-turn sounds
        import numpy as np
        sig = sig / (np.sqrt(np.mean(sig ** 2)) + 1e-9) * 0.04   # same beat, ~ -28 dBFS average (long video)
        sig = np.clip(sig, -0.9, 0.9)
    elif style == "tropical":
        from bgm_long import synth_tropical
        sig = synth_tropical(TOTAL)
    else:
        from bgm_long import synth_bgm
        sig = synth_bgm(TOTAL)
    wav = os.path.splitext(out)[0] + "_bgm.wav"
    ms.write_wav(wav, sig)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-i", wav, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                    "-shortest", "-movflags", "+faststart", out], check=True)
    os.remove(wav)


@lru_cache(maxsize=1)
def logo_sprite(size=64):
    """Tres NBA channel logo (shorts/assets/logo-tres.png), cropped to its circle."""
    S = 4; im = Image.open(ROOT / "assets/logo-tres.png").convert("RGB")
    w = im.width; pad = int(w * 0.03)
    im = im.crop((pad, pad, w - pad, w - pad)).resize((size * S, size * S), Image.LANCZOS).convert("RGBA")
    m = Image.new("L", im.size, 0); ImageDraw.Draw(m).ellipse((0, 0, im.width - 1, im.height - 1), fill=255); im.putalpha(m)
    return im.resize((size, size), Image.LANCZOS)


def render(t):
    for s, e, fn, kw in CARDS:
        if s <= t < e or (t >= TOTAL - 1e-6 and e == TOTAL):
            break
    else:
        s, e, fn, kw = CARDS[-1]
    lt = t - s; dur = e - s
    img = Image.new("RGB", (W, H), (0, 0, 0)) if fn is black_card else bg_frame(t).copy()
    d = ImageDraw.Draw(img); d._image = img; bgf = img.copy()
    kw = dict(kw)
    if fn is c_minutes_rows: kw["rows"] = F[kw["rows"]]
    fn(img, d, lt, dur, **kw)
    wm_bg = (0, 0, 0) if fn is black_card else BG
    text(d, (W - 60 - 64 - 16, 56), "@tresnba", 28, INK, "Bold", "rm", alpha=0.6, bg=wm_bg)
    lg = logo_sprite(); img.paste(lg, (W - 60 - 64, 56 - 32), lg)
    if lt < 0.4 and fn is not black_card:
        pr = eo(lt / 0.4); dxs = (1 - pr) * 170
        moved = img.transform((W, H), Image.AFFINE, (1, 0, -dxs, 0, 1, 0), fillcolor=BG)
        img = Image.blend(bg_frame(t), moved, pr)
    return img


def card_frame_times(): return [(s, e) for s, e, _, _ in CARDS]


def worker(args):
    a, b, out = args
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
           "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-g", "30", "-bf", "0", out]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i in range(a, b):
        p.stdin.write(render(i / FPS).tobytes())
    p.stdin.close(); p.wait()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "out"))
    ap.add_argument("--stills", default=None)
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--at", type=float, nargs="*")
    ap.add_argument("--bgm-style", default="shorts", choices=["soft", "shorts", "tropical"])
    ap.add_argument("--bgm", nargs=2, metavar=("IN_MP4", "OUT_MP4"), help="only add the BGM bed to an already rendered silent video")
    a = ap.parse_args()
    if a.bgm:
        add_bgm(*a.bgm, style=a.bgm_style); print(a.bgm[1]); return
    # sanity: contiguous cards, none over 12s
    prev = 0
    for s, e, fn, kw in CARDS:
        assert s == prev, (s, prev, fn.__name__); prev = e
        assert e - s <= 12, (s, e)
    assert prev == TOTAL
    if a.stills:
        os.makedirs(a.stills, exist_ok=True)
        ts = a.at or []
        if not ts:
            for s, e, fn, kw in CARDS: ts += [s + 0.5, s + min(e - s - 0.3, 3.0), e - 0.2]
        for t in ts: render(t).save(f"{a.stills}/t{t:07.2f}.png")
        return
    os.makedirs(a.out, exist_ok=True)
    n = int(TOTAL * FPS); k = a.jobs; step = math.ceil(n / (k * 4))
    chunks = [(i, min(n, i + step), f"{a.out}/chunk{i // step:03d}.mp4") for i in range(0, n, step)]
    import multiprocessing as mp
    with mp.Pool(k) as pool: files = pool.map(worker, chunks, chunksize=1)
    lst = f"{a.out}/list.txt"; open(lst, "w").write("".join(f"file '{os.path.abspath(f)}'\n" for f in files))
    final = f"{a.out}/2026-b2b-fatigue-long-capcut.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", "64k", "-shortest", "-movflags", "+faststart", final], check=True)
    for f in files: os.remove(f)
    os.remove(lst)
    print(final)


if __name__ == "__main__":
    main()

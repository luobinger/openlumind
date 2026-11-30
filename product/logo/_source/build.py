import json, os
from geom import *
from icons import icon_svg
from wordmark import wordmark
OUT = "/workspace/openlumind-brand"
def w(rel, s):
    p = os.path.join(OUT, rel); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "w").write(s)

RING, BAR = glyph_paths()
SQ = squircle_path(0, 0, 1000, 1000)

# ---------- 01 icon ----------
for t in ("light", "dark"):
    w(f"01_icon/openlumind-icon-{t}.svg", icon_svg(t))
    w(f"01_icon/macos/openlumind-icon-{t}-macos.svg", icon_svg(t, macos=True))
    w(f"_src/apple-touch-{t}.svg", icon_svg(t, square=True))

# ---------- 02 small-size mark (flat, bolder, pixel-fitted) ----------
SMALL = {
  # grid, body radius exponent; ring cx,cy,outer,inner; bar x,y,w,h
  32: dict(ring=(13, 16.5, 8.25, 4.25), bar=(23, 6, 4, 21)),
  16: dict(ring=(6.5, 8.25, 4.5, 2.25), bar=(12, 3, 2, 10.5)),
}
SMALL_COL = {
  "light": dict(bg1="#1BA585", bg2="#06574A", ring="#FFFFFF", bar="#C8FFE0"),
  "dark":  dict(bg1="#2A2E33", bg2="#16191C", ring="#2FCB93", bar="#8DFBBA"),
}
def small_svg(t, grid):
    s = SMALL[grid]; c = SMALL_COL[t]
    cx, cy, ro, ri = s["ring"]; bx, by, bw, bh = s["bar"]
    sq = squircle_path(0, 0, grid, grid, per_q=24)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{grid}" height="{grid}" viewBox="0 0 {grid} {grid}">
  <title>openlumind small-size mark {grid}px grid ({t})</title>
  <defs><linearGradient id="sb" x1="{grid}" y1="0" x2="0" y2="{grid}" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="{c['bg1']}"/><stop offset="1" stop-color="{c['bg2']}"/></linearGradient></defs>
  <path d="{sq}" fill="url(#sb)"/>
  <path d="{ring_path(cx, cy, ro, ri)}" fill="{c['ring']}"/>
  <path d="{bar_path(bx, by, bw, bh)}" fill="{c['bar']}"/>
</svg>
'''
for t in ("light", "dark"):
    for g in (16, 32):
        w(f"02_small-size/openlumind-small-{t}-{g}grid.svg", small_svg(t, g))

# ---------- 03 lockups ----------
def mark_ref(theme, x, y, size, uid):
    """Embed the full icon (own defs) at x,y,size via nested svg."""
    inner = icon_svg(theme, uid=uid).split("\n", 1)[1].rsplit("</svg>", 1)[0]
    return f'<svg x="{x}" y="{y}" width="{size}" height="{size}" viewBox="0 0 1024 1024">{inner}</svg>'

H = 240                        # icon height in lockup units
F = 0.60*H                     # wordmark font size
GAP = 0.30*H
def horiz(theme, bg=None, uid="lk"):
    d1, d2, tw, _ = wordmark(F, 0, 0)
    pad = 0.25*H
    W = pad + H + GAP + tw + pad; Ht = H + 2*pad
    base = pad + H/2 + (0.722*F)/2 - 0.03*F        # centre ascender band on icon, slight optical lift
    tx = pad + H + GAP
    col_open, col_lum = ((C["slate"], C["slate"]) if theme == "light" else ("#E8EEEB", "#FFFFFF"))
    bgr = f'<rect width="100%" height="100%" fill="{bg}"/>' if bg else ""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{Ht:.0f}" viewBox="0 0 {W:.1f} {Ht:.1f}">
  <title>openlumind horizontal lockup ({theme})</title>
  {bgr}
  {mark_ref(theme, pad, pad, H, uid)}
  <g transform="translate({tx:.2f} {base:.2f})"><path d="{d1}" fill="{col_open}"/><path d="{d2}" fill="{col_lum}"/></g>
</svg>
'''
def stacked(theme, bg=None, uid="st"):
    Fs = 0.52*H
    d1, d2, tw, _ = wordmark(Fs, 0, 0)
    pad = 0.3*H
    W = max(H, tw) + 2*pad
    base = pad + H + 0.30*H + 0.722*Fs
    Ht = base + 0.202*Fs + pad
    col_open, col_lum = ((C["slate"], C["slate"]) if theme == "light" else ("#E8EEEB", "#FFFFFF"))
    bgr = f'<rect width="100%" height="100%" fill="{bg}"/>' if bg else ""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{Ht:.0f}" viewBox="0 0 {W:.1f} {Ht:.1f}">
  <title>openlumind stacked lockup ({theme})</title>
  {bgr}
  {mark_ref(theme, (W-H)/2, pad, H, uid)}
  <g transform="translate({(W-tw)/2:.2f} {base:.2f})"><path d="{d1}" fill="{col_open}"/><path d="{d2}" fill="{col_lum}"/></g>
</svg>
'''
for t, bg in (("light", C["offwhite"]), ("dark", C["ink"])):
    w(f"03_lockup/openlumind-lockup-horizontal-{t}.svg", horiz(t))
    w(f"03_lockup/openlumind-lockup-horizontal-{t}-bg.svg", horiz(t, bg))
    w(f"03_lockup/openlumind-lockup-stacked-{t}.svg", stacked(t))
    w(f"03_lockup/openlumind-lockup-stacked-{t}-bg.svg", stacked(t, bg))

# ---------- 04 mono ----------
MONO = {"white": "#FFFFFF", "black": C["black"], "green": C["emerald"]}
MONO_BG = {"white": C["ink"], "black": C["offwhite"], "green": C["offwhite"]}
def knock(x, y, s, col):
    return f'<path transform="translate({x} {y}) scale({s/1000})" fill-rule="evenodd" fill="{col}" d="{SQ}{RING}{BAR}"/>'
def mono_mark(k, bg=False):
    b = f'<rect width="1024" height="1024" fill="{MONO_BG[k]}"/>' if bg else ""
    inset = 112 if bg else 0; s = 1024 - 2*inset
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <title>openlumind mark mono ({k})</title>{b}
  {knock(inset, inset, s, MONO[k])}
</svg>
'''
def mono_symbol(k):
    # glyph only (no container), cropped to glyph bounds + 10% margin
    x0, x1, y0, y1 = 240, 774, 204, 788; m = 60
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{x1-x0+2*m}" height="{y1-y0+2*m}" viewBox="{x0-m} {y0-m} {x1-x0+2*m} {y1-y0+2*m}">
  <title>openlumind symbol mono ({k})</title>
  <path fill-rule="evenodd" fill="{MONO[k]}" d="{RING}{BAR}"/>
</svg>
'''
def mono_lockup(k, bg=False):
    d1, d2, tw, _ = wordmark(F, 0, 0)
    pad = 0.25*H; W = pad + H + GAP + tw + pad; Ht = H + 2*pad
    base = pad + H/2 + (0.722*F)/2 - 0.03*F
    b = f'<rect width="100%" height="100%" fill="{MONO_BG[k]}"/>' if bg else ""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{Ht:.0f}" viewBox="0 0 {W:.1f} {Ht:.1f}">
  <title>openlumind horizontal lockup mono ({k})</title>{b}
  {knock(pad, pad, H, MONO[k])}
  <g transform="translate({pad+H+GAP:.2f} {base:.2f})" fill="{MONO[k]}"><path d="{d1}"/><path d="{d2}"/></g>
</svg>
'''
names = {"white": "white-on-dark", "black": "black-on-light", "green": "green"}
for k, n in names.items():
    w(f"04_mono/openlumind-mark-{n}.svg", mono_mark(k))
    w(f"04_mono/openlumind-mark-{n}-bg.svg", mono_mark(k, True))
    w(f"04_mono/openlumind-symbol-{n}.svg", mono_symbol(k))
    w(f"04_mono/openlumind-lockup-{n}.svg", mono_lockup(k))
    w(f"04_mono/openlumind-lockup-{n}-bg.svg", mono_lockup(k, True))

# ---------- 05 color ----------
PALETTE = [
  ("Lumind Emerald", "品牌主色 · 翡翠绿", C["emerald"], "primary"),
  ("Deep Teal", "深青 · 图标暗部/深色底", C["deep_teal"], "primary"),
  ("Teal", "青绿 · 辅助色/渐变中段", C["teal"], "secondary"),
  ("Mint Glow", "薄荷光 · 光标/高亮", C["mint"], "accent"),
  ("Mint Light", "浅薄荷 · 浅色高亮底", C["mint_light"], "accent"),
  ("Graphite", "石墨 · 深色主题界面", C["graphite"], "neutral"),
  ("Ink", "墨黑 · 深色背景", C["ink"], "neutral"),
  ("Off-white", "米白 · 浅色背景", C["offwhite"], "neutral"),
  ("Slate", "板岩 · 正文/字标", C["slate"], "neutral"),
  ("Slate Muted", "灰板岩 · 次要文字", C["slate_muted"], "neutral"),
]
def rgb(h): h = h.lstrip("#"); return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))
def lum(h):
    def ch(c):
        c /= 255; return c/12.92 if c <= 0.03928 else ((c+0.055)/1.055)**2.4
    r, g, b = rgb(h); return 0.2126*ch(r)+0.7152*ch(g)+0.0722*ch(b)
def contrast(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True); return (la+0.05)/(lb+0.05)
cj = {"brand": "openlumind", "version": "1.0", "colors": [
  dict(name=n, name_zh=z, hex=h, rgb=list(rgb(h)), role=r,
       contrast_on_white=round(contrast(h, "#FFFFFF"), 2), contrast_on_ink=round(contrast(h, C["ink"]), 2))
  for n, z, h, r in PALETTE],
  "gradients": {
    "icon-light-bg": ["#22AE8C", "#0C806A", "#033A30"],
    "icon-dark-bg": ["#2A2E33", "#14171A"],
    "ring-dark": ["#0C4C52", "#1F9E80", "#7FF3AD"],
  }}
w("05_color/colors.json", json.dumps(cj, ensure_ascii=False, indent=2))
css = ":root {\n" + "".join(f"  --ol-{n.lower().replace(' ', '-').replace('lumind-', '')}: {h};  /* {z} · rgb{rgb(h)} */\n" for n, z, h, _ in PALETTE)
css += "  --ol-gradient-icon-light: linear-gradient(225deg, #22AE8C 0%, #0C806A 45%, #033A30 100%);\n"
css += "  --ol-gradient-icon-dark: linear-gradient(180deg, #2A2E33 0%, #14171A 100%);\n"
css += "  --ol-gradient-ring: linear-gradient(45deg, #0C4C52 0%, #1F9E80 50%, #7FF3AD 100%);\n"
css += "  --ol-glow-mint: 0 0 24px rgba(126, 245, 174, .55);\n"
css += "  --ol-font-brand: 'Outfit', 'Noto Sans SC', sans-serif;\n  --ol-font-ui: 'Inter', 'Noto Sans SC', system-ui, sans-serif;\n  --ol-font-code: 'JetBrains Mono', ui-monospace, monospace;\n}\n"
w("05_color/openlumind-colors.css", css)
# swatch sheet SVG (text as outlines via wordmark font)
from wordmark import text_path
sw, sh, gx = 300, 300, 28
Wp = 5*sw + 6*gx; Hp = 2*(sh+150) + 3*gx + 120
parts = [f'<rect width="{Wp}" height="{Hp}" fill="#FFFFFF"/>']
d, _, _ = text_path("openlumind  color palette", 40, 500, gx, 72)
parts.append(f'<path d="{d}" fill="{C["slate"]}"/>')
for i, (n, z, h, r) in enumerate(PALETTE):
    cx = gx + (i % 5)*(sw+gx); cy = 120 + (i//5)*(sh+150+gx)
    stroke = ' stroke="#DADFDC" stroke-width="2"' if lum(h) > 0.85 else ""
    parts.append(f'<rect x="{cx}" y="{cy}" width="{sw}" height="{sh}" rx="28" fill="{h}"{stroke}/>')
    for j, (txt, sz, wt, col) in enumerate(((n, 30, 600, C["slate"]), (h, 26, 400, C["slate"]), ("RGB %d %d %d" % rgb(h), 22, 400, C["slate_muted"]))):
        d, _, _ = text_path(txt, sz, wt, cx+4, cy+sh+44+j*36)
        parts.append(f'<path d="{d}" fill="{col}"/>')
w("05_color/openlumind-palette.svg", f'<svg xmlns="http://www.w3.org/2000/svg" width="{Wp}" height="{Hp}" viewBox="0 0 {Wp} {Hp}">\n<title>openlumind palette</title>\n' + "\n".join(parts) + "\n</svg>\n")
print("built")

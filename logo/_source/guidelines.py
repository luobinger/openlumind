import json, os
from geom import *
from wordmark import wordmark
ROOT = "/workspace/openlumind-brand"
A = "file://" + ROOT
RING, BAR = glyph_paths()
SQ = squircle_path(0, 0, 1000, 1000)
pal = json.load(open(f"{ROOT}/05_color/colors.json"))["colors"]
FONTS = "/usr/share/fonts/truetype/sand-box/google"

css = f"""
@font-face {{ font-family: Outfit; src: url('file://{FONTS}/Outfit/Outfit-VariableFont_wght.ttf'); font-weight: 100 900; }}
@font-face {{ font-family: Inter; src: url('file://{FONTS}/Inter/Inter-VariableFont_opsz,wght.ttf'); font-weight: 100 900; }}
@font-face {{ font-family: JBM; src: url('file://{FONTS}/JetBrains Mono/JetBrainsMono-VariableFont_wght.ttf'); font-weight: 100 900; }}
@page {{ size: 297mm 210mm; margin: 0; }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
html {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
body {{ font-family: Inter, 'Noto Sans CJK SC', sans-serif; color: {C['slate']}; font-size: 10.5pt; }}
.page {{ width: 297mm; height: 210mm; position: relative; overflow: hidden; page-break-after: always; background: #FFFFFF; padding: 22mm 20mm 18mm 20mm; }}
.page.dark {{ background: {C['ink']}; color: #E8EEEB; }}
.hd {{ position: absolute; top: 9mm; left: 20mm; right: 20mm; display: flex; justify-content: space-between; font-size: 7.5pt; letter-spacing: .08em; color: {C['slate_muted']}; text-transform: uppercase; }}
.ft {{ position: absolute; bottom: 8mm; left: 20mm; right: 20mm; display: flex; justify-content: space-between; font-size: 7.5pt; color: {C['slate_muted']}; }}
.sec {{ font-family: Outfit; font-weight: 500; color: {C['emerald']}; font-size: 10pt; letter-spacing: .06em; }}
h1 {{ font-family: Outfit, 'Noto Sans CJK SC'; font-weight: 600; font-size: 26pt; letter-spacing: -.01em; margin: 2mm 0 1mm; color: {C['slate']}; }}
.dark h1 {{ color: #fff; }}
h1 small {{ font-family: Outfit; font-weight: 300; font-size: 15pt; color: {C['slate_muted']}; margin-left: 4mm; }}
h3 {{ font-family: 'Noto Sans CJK SC'; font-weight: 700; font-size: 11pt; margin-bottom: 2mm; }}
p {{ line-height: 1.7; font-family: 'Noto Sans CJK SC', Inter; font-weight: 400; }}
.lead {{ font-size: 11pt; color: {C['slate_muted']}; max-width: 175mm; margin-bottom: 7mm; }}
.grid {{ display: grid; gap: 7mm; }}
.card {{ border-radius: 4mm; display: flex; align-items: center; justify-content: center; position: relative; }}
.cap {{ font-size: 8pt; color: {C['slate_muted']}; margin-top: 2.5mm; line-height: 1.5; font-family: Inter, 'Noto Sans CJK SC'; }}
.cap b {{ color: {C['slate']}; font-weight: 600; }}
.mono {{ font-family: JBM; font-size: 8pt; }}
.tag {{ display: inline-block; font-size: 7.5pt; font-weight: 600; padding: .8mm 2.4mm; border-radius: 10mm; }}
.ok {{ background: #DDF7EB; color: #0B7A55; }} .no {{ background: #FDE3E1; color: #B42318; }}
ul.rules {{ list-style: none; }} ul.rules li {{ padding: 1.6mm 0 1.6mm 5mm; position: relative; line-height: 1.55; font-family: 'Noto Sans CJK SC'; border-bottom: .2mm solid #E8ECEA; }}
ul.rules li:before {{ content: ''; position: absolute; left: 0; top: 3.6mm; width: 1.6mm; height: 1.6mm; border-radius: 1mm; background: {C['emerald']}; }}
table {{ border-collapse: collapse; width: 100%; font-size: 8.5pt; }}
td, th {{ text-align: left; padding: 2mm 2mm; border-bottom: .2mm solid #E4E8E6; }}
th {{ font-weight: 600; color: {C['slate_muted']}; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .05em; }}
"""

def page(num, sec, title, en, body, dark=False, pg=None):
    return f"""<section class="page{' dark' if dark else ''}">
<div class="hd"><span>openlumind · Brand Guidelines</span><span>{sec}</span></div>
<div class="sec">{num}</div><h1>{title}<small>{en}</small></h1>
{body}
<div class="ft"><span>© 2026 openlumind · v1.0 · 2026-11</span><span>{pg:02d}</span></div></section>"""

def img(path, style=""):
    return f'<img src="{A}/{path}" style="{style}">'

def knock(col, size):
    return f'<svg width="{size}" height="{size}" viewBox="0 0 1000 1000"><path fill-rule="evenodd" fill="{col}" d="{SQ}{RING}{BAR}"/></svg>'

pages = []
# ---------- cover ----------
pages.append(f"""<section class="page dark" style="padding:0;background:radial-gradient(120% 90% at 78% 30%, #17332C 0%, {C['ink']} 55%);">
<div style="position:absolute;left:20mm;top:18mm;font-size:8pt;letter-spacing:.14em;color:{C['slate_muted']};">BRAND GUIDELINES · 品牌设计规范</div>
<div style="position:absolute;right:22mm;top:38mm;">{img('01_icon/macos/openlumind-icon-dark-macos-1024.png','width:118mm;')}</div>
<div style="position:absolute;left:20mm;top:84mm;">{img('03_lockup/openlumind-lockup-horizontal-dark.svg','height:0;display:none')}
  <svg width="140mm" viewBox="0 0 760 120"><g transform="translate(0 100)"><path fill="#E8EEEB" d="{wordmark(140,0,0)[0]}"/><path fill="#FFFFFF" d="{wordmark(140,0,0)[1]}"/></g></svg>
  <div style="font-family:'Noto Sans CJK SC';font-size:20pt;font-weight:300;color:#fff;margin-top:8mm;">品牌设计规范</div>
  <div style="font-family:Outfit;font-size:12pt;font-weight:300;color:{C['mint']};margin-top:2mm;letter-spacing:.04em;">Agent + IDE · Brand Identity System</div>
</div>
<div style="position:absolute;left:20mm;bottom:16mm;font-size:8pt;color:{C['slate_muted']};line-height:1.7;">Version 1.0 · 2026 年 11 月<br>Designed for 小卫 / openlumind</div>
</section>""")

pg = 2
# ---------- contents ----------
toc = ["01 品牌理念 Logo Concept", "02 主图标 Primary Icon", "03 小尺寸图标 Small-size Mark", "04 组合标志 Lockups",
       "05 安全空间与最小尺寸 Clear Space & Min Size", "06 单色版本 Monochrome", "07 品牌色彩 Color Palette",
       "08 字体 Typography", "09 错误使用 Misuse", "10 应用示例 Applications"]
toc_html = "".join(f'<div style="display:flex;gap:6mm;padding:3mm 0;border-bottom:.2mm solid #E4E8E6;font-family:Noto Sans CJK SC;font-size:11pt;"><span style="font-family:Outfit;color:{C["emerald"]};width:10mm;">{t[:2]}</span><span>{t[3:]}</span><span style="margin-left:auto;font-family:Outfit;color:{C["slate_muted"]}">{i+3:02d}</span></div>' for i, t in enumerate(toc))
pages.append(page("00", "Contents", "目录", "Contents", f"""
<div style="display:grid;grid-template-columns:1fr 1.1fr;gap:16mm;margin-top:6mm;">
<div><p class="lead">openlumind 是一款将 AI Agent 与 IDE 融为一体的桌面开发工具。本规范定义了品牌标志、色彩、字体与使用方式，确保在 App、网站、文档与周边物料中呈现一致、可信的品牌形象。</p>
<p style="font-size:9pt;color:{C['slate_muted']}">所有数值（尺寸、色值、比例）均来自交付的矢量源文件，可直接用于设计与开发。配套文件见各编号文件夹与 README.md。</p></div>
<div>{toc_html}</div></div>""", pg=pg)); pg += 1

# ---------- concept + construction ----------
g = G
ro, ri = g['ring_r']+g['ring_sw']/2, g['ring_r']-g['ring_sw']/2
con = f"""<svg width="112mm" height="112mm" viewBox="-60 -60 1120 1120" style="font-family:JBM">
<path d="{SQ}" fill="#F3F7F5" stroke="#C9D6D0" stroke-width="3"/>
<g stroke="#9AB3A9" stroke-width="2" stroke-dasharray="8 8" fill="none">
 <line x1="0" y1="{g['ring_cy']}" x2="1000" y2="{g['ring_cy']}"/><line x1="{g['ring_cx']}" y1="0" x2="{g['ring_cx']}" y2="1000"/>
 <line x1="0" y1="{g['bar_y']}" x2="1000" y2="{g['bar_y']}"/><line x1="0" y1="{g['bar_y']+g['bar_h']}" x2="1000" y2="{g['bar_y']+g['bar_h']}"/>
 <circle cx="{g['ring_cx']}" cy="{g['ring_cy']}" r="{g['ring_r']}"/>
</g>
<path d="{RING}" fill="{C['emerald']}" fill-opacity=".9"/><path d="{BAR}" fill="{C['mint']}" stroke="{C['teal']}" stroke-width="3"/>
<g fill="{C['slate']}" font-size="30">
 <line x1="{g['ring_cx']-ro}" y1="{g['ring_cy']+ro+50}" x2="{g['ring_cx']+ro}" y2="{g['ring_cy']+ro+50}" stroke="{C['slate']}" stroke-width="3"/>
 <text x="{g['ring_cx']}" y="{g['ring_cy']+ro+90}" text-anchor="middle">Ø{2*ro:.0f}</text>
 <line x1="{g['ring_cx']+ro}" y1="{g['bar_y']-30}" x2="{g['bar_x']}" y2="{g['bar_y']-30}" stroke="{C['slate']}" stroke-width="3"/>
 <text x="{(g['ring_cx']+ro+g['bar_x'])/2}" y="{g['bar_y']-45}" text-anchor="middle">{g['bar_x']-(g['ring_cx']+ro):.0f}</text>
 <text x="{g['bar_x']+g['bar_w']+18}" y="{g['ring_cy']}" >{g['bar_w']}×{g['bar_h']}</text>
 <text x="{g['ring_cx']-g['ring_r']}" y="{g['ring_cy']+9}" text-anchor="middle" font-size="26" fill="#FFFFFF">{g['ring_sw']}</text>
</g></svg>"""
pages.append(page("01", "Logo Concept", "品牌理念", "Logo Concept", f"""
<div style="display:grid;grid-template-columns:1fr 112mm;gap:14mm;">
<div>
<p class="lead">标志由两个字母构成：一个完整的圆环「o」与一根发光的竖条「l」。两者之间保持明确的间隙，组合读作 “ol”——openlumind 的首尾缩写。</p>
<div class="grid" style="grid-template-columns:1fr 1fr;gap:6mm;">
 <div><h3><span style="color:{C['emerald']}">o</span> · open 开放</h3><p style="font-size:9pt">闭合而完整的圆环，象征开放的生态、开源精神，以及 Agent 持续思考的循环。</p></div>
 <div><h3><span style="color:{C['emerald']}">l</span> · cursor / light / lumind</h3><p style="font-size:9pt">竖条既是编辑器里闪烁的文本光标，也是一束光（lumen），代表 lumind——被点亮的思维。</p></div>
</div>
<ul class="rules" style="margin-top:7mm;font-size:9pt">
 <li>结构基于 1000 × 1000 单位网格（下图数值均为网格单位）。</li>
 <li>圆环外径 {2*ro:.0f}、内径 {2*ri:.0f}、线宽 {g['ring_sw']}；竖条 {g['bar_w']} × {g['bar_h']}，两端全圆角。</li>
 <li>圆环与竖条间隙 {g['bar_x']-(g['ring_cx']+ro):.0f}，竖条高于圆环 {g['ring_cy']-ro-g['bar_y']:.0f}、低于圆环 {g['bar_y']+g['bar_h']-(g['ring_cy']+ro):.0f}，确保不会被读成字母「q」。</li>
 <li>容器为超椭圆（squircle, n = 4.8），与 macOS / iOS 图标轮廓协调。</li>
</ul></div>
<div>{con}<div class="cap">构造图 · Construction grid（单位：网格 unit，1000 = 图标边长）</div></div>
</div>""", pg=pg)); pg += 1

# ---------- primary icon ----------
pages.append(page("02", "Primary Icon", "主图标", "Primary App Icon", f"""
<p class="lead">主图标有浅色（翡翠玻璃）与深色（石墨霓虹）两个版本，内容完全一致，仅材质不同。浅色版用于默认与浅色主题，深色版用于深色主题与开发者场景。</p>
<div class="grid" style="grid-template-columns:1fr 1fr;gap:8mm;">
 <div><div class="card" style="height:98mm;background:{C['offwhite']};">{img('01_icon/macos/openlumind-icon-light-macos-1024.png','width:86mm')}</div>
  <div class="cap"><b>Light · 翡翠玻璃</b>　渐变 #22AE8C → #0C806A → #033A30；白色圆环；薄荷光竖条 + 柔光<br><span class="mono">01_icon/openlumind-icon-light.svg · .icns · .ico · png/16–1024</span></div></div>
 <div><div class="card" style="height:98mm;background:{C['ink']};">{img('01_icon/macos/openlumind-icon-dark-macos-1024.png','width:86mm')}</div>
  <div class="cap"><b>Dark · 石墨霓虹</b>　底色 #2A2E33 → #14171A；圆环 #0C4C52 → #1F9E80 → #7FF3AD；霓虹薄荷竖条<br><span class="mono">01_icon/openlumind-icon-dark.svg · .icns · .ico · png/16–1024</span></div></div>
</div>""", pg=pg)); pg += 1

# ---------- small size ----------
def pix(path, n, scale):
    return f'<img src="{A}/{path}" style="width:{n*scale}px;height:{n*scale}px;image-rendering:pixelated;">'
sm = ""
for t, bg in (("light", "#FFFFFF"), ("dark", C["graphite"])):
    sm += f'<div class="card" style="background:{bg};height:56mm;gap:6mm;border:.2mm solid #E4E8E6;">' + \
          "".join(f'<div style="text-align:center">{pix(f"02_small-size/png/openlumind-small-{t}-{n}.png", n, 1)}<div class="cap" style="margin-top:2mm;color:{"#8A969C"}">{n}px</div></div>' for n in (16, 20, 24, 32)) + \
          f'<div style="text-align:center"><img src="{A}/_src/px/{t}-16x6.png" style="width:96px"><div class="cap" style="margin-top:2mm">16px ×6</div></div>' + \
          f'<div style="text-align:center"><img src="{A}/_src/px/{t}-32x3.png" style="width:96px"><div class="cap" style="margin-top:2mm">32px ×3</div></div></div>'
pages.append(page("03", "Small-size Mark", "小尺寸图标", "Small-size Mark", f"""
<p class="lead">在 32px 及以下（favicon、标签页、任务栏、菜单栏），使用简化版小尺寸图标：去除玻璃高光与柔光，加粗圆环、加宽竖条，并按像素网格对齐（16px 与 32px 各有独立网格），保证清晰可读。</p>
<div class="grid" style="grid-template-columns:1fr 1fr;gap:8mm;">{sm}</div>
<div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:8mm;margin-top:8mm;font-size:9pt;">
 <div><h3>≤ 32 px</h3><p style="font-size:9pt">使用 <span class="mono">02_small-size</span>；16px 用 16grid 源文件，20–32px 用 32grid 源文件。</p></div>
 <div><h3>≥ 48 px</h3><p style="font-size:9pt">使用完整主图标 <span class="mono">01_icon</span>，保留光效与质感。</p></div>
 <div><h3>已内置</h3><p style="font-size:9pt">Windows .ico 与 favicon.ico 的 16/24/32 层已自动采用小尺寸版本。</p></div>
</div>""", pg=pg)); pg += 1

# ---------- lockups ----------
pages.append(page("04", "Lockups", "组合标志", "Horizontal & Stacked Lockups", f"""
<p class="lead">组合标志由图标与字标 “openlumind” 组成，字标全小写，“open” 用 Light、 “lumind” 用 SemiBold，强调 lumind。字标已转为曲线，请勿重新输入文字。</p>
<div class="grid" style="grid-template-columns:1.35fr 1fr;gap:7mm;">
 <div class="grid" style="gap:7mm;">
  <div><div class="card" style="height:48mm;background:{C['offwhite']};">{img('03_lockup/openlumind-lockup-horizontal-light.svg','width:118mm')}</div><div class="cap"><b>横版 · 浅色背景</b>　字标 Slate #2F3B42</div></div>
  <div><div class="card" style="height:48mm;background:{C['ink']};">{img('03_lockup/openlumind-lockup-horizontal-dark.svg','width:118mm')}</div><div class="cap"><b>横版 · 深色背景</b>　字标 #E8EEEB / #FFFFFF</div></div>
 </div>
 <div class="grid" style="grid-template-columns:1fr 1fr;gap:5mm;">
  <div><div class="card" style="height:103mm;background:{C['offwhite']};">{img('03_lockup/openlumind-lockup-stacked-light.svg','width:52mm')}</div><div class="cap"><b>竖版 · 浅色</b></div></div>
  <div><div class="card" style="height:103mm;background:{C['ink']};">{img('03_lockup/openlumind-lockup-stacked-dark.svg','width:52mm')}</div><div class="cap"><b>竖版 · 深色</b></div></div>
 </div>
</div>""", pg=pg)); pg += 1

# ---------- clear space ----------
H = 240; F = 0.6*H; GAP = 0.3*H; pad = 60; W = 1178.6; Ht = 360
cs = f"""<svg width="150mm" viewBox="-20 -20 {W+40} {Ht+40}" style="font-family:JBM">
<rect x="0" y="0" width="{W}" height="{Ht}" fill="none" stroke="{C['emerald']}" stroke-width="2" stroke-dasharray="7 6"/>
<rect x="{pad}" y="{pad}" width="{W-2*pad}" height="{Ht-2*pad}" fill="none" stroke="#C9D6D0" stroke-width="1.5"/>
<image href="{A}/03_lockup/openlumind-lockup-horizontal-light.svg" x="0" y="0" width="{W}" height="{Ht}"/>
<g fill="{C['emerald']}" fill-opacity=".14"><rect x="0" y="0" width="{pad}" height="{Ht}"/><rect x="{W-pad}" y="0" width="{pad}" height="{Ht}"/><rect x="{pad}" y="0" width="{W-2*pad}" height="{pad}"/><rect x="{pad}" y="{Ht-pad}" width="{W-2*pad}" height="{pad}"/></g>
<g font-size="22" fill="{C['teal']}" text-anchor="middle" font-weight="700"><text x="{pad/2}" y="{Ht/2+8}">X</text><text x="{W-pad/2}" y="{Ht/2+8}">X</text><text x="{pad+H/2}" y="{pad/2+8}">X</text><text x="{pad+H/2}" y="{Ht-pad/2+8}">X</text>
<text x="{pad+H+GAP/2}" y="{pad-12}" font-size="18">1.2X</text></g>
<line x1="{pad+H}" y1="{pad-6}" x2="{pad+H+GAP}" y2="{pad-6}" stroke="{C['teal']}" stroke-width="2"/>
</svg>"""
ics = f"""<svg width="62mm" viewBox="-130 -130 1284 1284" style="font-family:JBM">
<rect x="-128" y="-128" width="1280" height="1280" fill="{C['emerald']}" fill-opacity=".12" stroke="{C['emerald']}" stroke-width="4" stroke-dasharray="14 10"/>
<image href="{A}/01_icon/openlumind-icon-light.svg" x="0" y="0" width="1024" height="1024"/>
<g font-size="56" fill="{C['teal']}" text-anchor="middle" font-weight="700"><text x="512" y="-46">X</text><text x="-64" y="530">X</text><text x="1088" y="530">X</text><text x="512" y="1110">X</text></g></svg>"""
pages.append(page("05", "Clear Space & Minimum Size", "安全空间与最小尺寸", "Clear Space & Min Size", f"""
<p class="lead">X = 图标边长的 1/4。标志四周至少保留 X 的空白，不得放置文字、图形或裁切边缘。组合标志中图标与字标的间距固定为 1.2X（= 图标边长 × 0.30）。</p>
<div class="grid" style="grid-template-columns:150mm 1fr;gap:12mm;align-items:start;">
 <div>{cs}<div class="cap">横版组合：画布 = 内容 + 四周 X；交付 SVG 已内含该安全空间</div></div>
 <div>{ics}<div class="cap">图标：四周 X = 边长 × 0.25</div></div>
</div>
<table style="margin-top:7mm;">
<tr><th>元素</th><th>屏幕最小尺寸</th><th>印刷最小尺寸</th><th>说明</th></tr>
<tr><td>主图标（完整光效）</td><td>48 px</td><td>12 mm</td><td>小于 48px 改用小尺寸图标</td></tr>
<tr><td>小尺寸图标</td><td>16 px</td><td>5 mm</td><td>16px 使用 16grid 源文件</td></tr>
<tr><td>横版组合</td><td>宽 120 px（图标高 ≥ 24 px）</td><td>宽 30 mm</td><td>更小时只用图标</td></tr>
<tr><td>竖版组合</td><td>高 80 px</td><td>高 20 mm</td><td>—</td></tr>
</table>""", pg=pg)); pg += 1

# ---------- mono ----------
mono = ""
for n, col, bg, bd in (("white-on-dark", "#FFFFFF", C["ink"], ""), ("black-on-light", C["black"], C["offwhite"], ""), ("green", C["emerald"], "#FFFFFF", "border:.2mm solid #E4E8E6;")):
    mono += f"""<div><div class="card" style="height:46mm;background:{bg};{bd}">{img(f'04_mono/openlumind-mark-{n}.svg','width:30mm')}</div>
<div class="card" style="height:30mm;background:{bg};margin-top:4mm;{bd}">{img(f'04_mono/openlumind-lockup-{n}.svg','width:70mm')}</div>
<div class="cap"><b>{n}</b>　<span class="mono">{col}</span></div></div>"""
pages.append(page("06", "Monochrome", "单色版本", "Monochrome", f"""
<p class="lead">单色版本用于单色印刷、刺绣、激光雕刻、水印及无法呈现渐变与光效的场景。图标采用镂空形式（字形为负形）；另提供无容器的符号版 symbol 供特殊场景使用。</p>
<div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:7mm;">{mono}</div>""", pg=pg)); pg += 1

# ---------- color ----------
rows = ""
for c in pal:
    light = c["hex"] in ("#F5F6F3", "#D6FFE6")
    rows += f"""<div style="display:flex;flex-direction:column;"><div style="height:22mm;border-radius:3mm;background:{c['hex']};{'border:.2mm solid #DADFDC;' if light else ''}"></div>
<div style="font-family:Outfit;font-weight:600;font-size:10pt;margin-top:2.5mm;">{c['name']}</div>
<div style="font-family:'Noto Sans CJK SC';font-size:7.5pt;color:{C['slate_muted']};">{c['name_zh']}</div>
<div class="mono" style="margin-top:1.5mm;line-height:1.6;">{c['hex']}<br>RGB {' '.join(map(str, c['rgb']))}<br><span style="color:{C['slate_muted']}">对白 {c['contrast_on_white']}:1 · 对黑 {c['contrast_on_ink']}:1</span></div></div>"""
pages.append(page("07", "Color Palette", "品牌色彩", "Color Palette", f"""
<p class="lead" style="margin-bottom:5mm">色值取自定稿图标并经校准。翡翠绿为品牌主色；薄荷光仅用于光标、高亮与焦点状态，不宜大面积使用。对比度按 WCAG 2.x 计算（对黑 = 对 Ink #111417）。</p>
<div class="grid" style="grid-template-columns:repeat(5,1fr);gap:5mm 6mm;">{rows}</div>
<div style="display:flex;gap:6mm;margin-top:6mm;">
 <div style="flex:1;height:9mm;border-radius:2mm;background:linear-gradient(225deg,#22AE8C,#0C806A 45%,#033A30);"></div>
 <div style="flex:1;height:9mm;border-radius:2mm;background:linear-gradient(45deg,#0C4C52,#1F9E80 50%,#7FF3AD);"></div>
 <div style="flex:1;height:9mm;border-radius:2mm;background:linear-gradient(180deg,#2A2E33,#14171A);"></div></div>
<div style="display:flex;gap:6mm;" class="cap"><span style="flex:1">图标浅色渐变 #22AE8C → #0C806A → #033A30</span><span style="flex:1">圆环渐变 #0C4C52 → #1F9E80 → #7FF3AD</span><span style="flex:1">图标深色渐变 #2A2E33 → #14171A</span></div>
""", pg=pg)); pg += 1

# ---------- typography ----------
pages.append(page("08", "Typography", "字体", "Typography", f"""
<p class="lead">品牌字体全部为开源免费字体（SIL Open Font License），可商用。字标基于 Outfit 定制字重并已转曲。</p>
<div class="grid" style="grid-template-columns:1fr 1fr;gap:8mm 12mm;">
 <div><div style="font-family:Outfit;font-size:42pt;font-weight:600;line-height:1;">Aa Outfit</div>
  <div style="font-family:Outfit;font-size:13pt;font-weight:300;margin:3mm 0;">Light 300 · Regular 400 · SemiBold 600</div>
  <p style="font-size:9pt"><b>品牌 / 标题字体</b>　用于字标、标题、营销物料。几何圆形字怀与图标圆环呼应。</p></div>
 <div><div style="font-family:Inter;font-size:42pt;font-weight:600;line-height:1;letter-spacing:-.02em;">Aa Inter</div>
  <div style="font-family:Inter;font-size:13pt;font-weight:400;margin:3mm 0;">Regular 400 · Medium 500 · SemiBold 600</div>
  <p style="font-size:9pt"><b>界面 / 正文字体</b>　用于 App 界面、文档、网站正文，屏幕可读性优秀。</p></div>
 <div><div style="font-family:JBM;font-size:30pt;font-weight:500;line-height:1.1;">{{ }} JetBrains Mono</div>
  <div style="font-family:JBM;font-size:11pt;margin:3mm 0;color:{C['teal']}">&gt;_ const mind = await agent.think()</div>
  <p style="font-size:9pt"><b>代码字体</b>　用于编辑器、终端、代码示例与技术标注。</p></div>
 <div><div style="font-family:'Noto Sans CJK SC';font-size:36pt;font-weight:700;line-height:1.1;">思源黑体</div>
  <div style="font-family:'Noto Sans CJK SC';font-size:12pt;font-weight:300;margin:3mm 0;">Noto Sans SC · 点亮每一行代码</div>
  <p style="font-size:9pt"><b>中文字体</b>　思源黑体 / Noto Sans SC，与 Inter 搭配；标题 Bold，正文 Regular。</p></div>
</div>
<div style="margin-top:7mm;padding:5mm 6mm;background:{C['offwhite']};border-radius:3mm;display:flex;gap:10mm;align-items:baseline;">
 <span style="font-family:Outfit;font-weight:600;font-size:22pt;">H1 32/40</span><span style="font-family:Outfit;font-weight:600;font-size:16pt;">H2 24/32</span>
 <span style="font-family:Inter;font-weight:600;font-size:12pt;">H3 18/26</span><span style="font-family:Inter;font-size:10pt;">Body 14/22</span><span style="font-family:Inter;font-size:8pt;color:{C['slate_muted']}">Caption 12/18</span></div>
""", pg=pg)); pg += 1

# ---------- misuse ----------
def mis(svg_or_img, label, good=False, bg="#FFFFFF"):
    t = '<span class="tag ok">✓ 正确</span>' if good else '<span class="tag no">✕ 错误</span>'
    return f'<div><div class="card" style="height:46mm;background:{bg};border:.2mm solid #E4E8E6;overflow:hidden;">{svg_or_img}</div><div class="cap">{t}　{label}</div></div>'
ico = f"{A}/01_icon/openlumind-icon-light.svg"
qring = ring_path(442, 510, 202, 114)
qbar = bar_path(566, 330, 78, 560)
q = f'<svg width="22mm" viewBox="0 0 1000 1000"><defs><linearGradient id="qg" x1="1000" y1="0" x2="0" y2="1000" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#22AE8C"/><stop offset="1" stop-color="#033A30"/></linearGradient></defs><path d="{SQ}" fill="url(#qg)"/><path d="{qring}" fill="#fff"/><path d="{qbar}" fill="#D6FFE6"/></svg>'
d1, d2, tw, _ = wordmark(100, 0, 0)
wrongfont = '<div style="display:flex;align-items:center;gap:3mm;"><img src="%s" style="width:14mm"><span style="font-family:\'Noto Serif CJK SC\',serif;font-size:17pt;color:#2F3B42;font-weight:700">OpenLuMind</span></div>' % ico
grid = "".join([
  mis(f'<img src="{ico}" style="width:24mm">', "使用原始比例与官方文件", True),
  mis(f'<img src="{ico}" style="width:34mm;height:20mm">', "拉伸或压缩变形"),
  mis(f'<img src="{ico}" style="width:22mm;transform:rotate(-18deg)">', "旋转或倾斜"),
  mis(f'<img src="{ico}" style="width:24mm;filter:hue-rotate(150deg)">', "更改品牌色"),
  mis(q, "移动竖条使其贴合圆环（会被读成 “q”）"),
  mis(f'<img src="{ico}" style="width:24mm;filter:drop-shadow(3mm 3mm 0 #000)">', "添加描边、硬投影等额外效果"),
  mis(f'<img src="{ico}" style="width:24mm">', "放在花哨或低对比背景上", bg="repeating-linear-gradient(45deg,#1BA585 0 6mm,#7EF5AE 6mm 12mm)"),
  mis(wrongfont, "更换字体、大小写或重新排版字标"),
])
pages.append(page("09", "Misuse", "错误使用", "Do & Don't", f"""
<p class="lead" style="margin-bottom:5mm">为保证识别度，请始终使用交付的原始文件，不要重新绘制或修改标志。</p>
<div class="grid" style="grid-template-columns:repeat(4,1fr);gap:6mm;">{grid}</div>""", pg=pg)); pg += 1

# ---------- applications ----------
def dock(bg, plate, icons):
    return f'''<div class="card" style="height:68mm;background:{bg};align-items:flex-end;padding-bottom:6mm;">
<div style="display:flex;gap:4mm;padding:3mm 5mm;border-radius:6mm;background:{plate};backdrop-filter:blur(8px);border:.2mm solid rgba(255,255,255,.25)">{icons}</div></div>'''
def ghost(c): return f'<div style="width:15mm;height:15mm;border-radius:3.6mm;background:{c};"></div>'
light_dock = dock("linear-gradient(160deg,#E7EEF2,#C9D8E0)", "rgba(255,255,255,.55)", ghost("#4E8DF5")+ghost("#F2B33D")+f'<img src="{A}/01_icon/png/openlumind-icon-light-128.png" style="width:15mm">'+ghost("#E95C4B")+ghost("#8E7CF2"))
dark_dock = dock("linear-gradient(160deg,#1E2630,#0D1014)", "rgba(255,255,255,.08)", ghost("#2D3640")+ghost("#3A4450")+f'<img src="{A}/01_icon/png/openlumind-icon-dark-128.png" style="width:15mm">'+ghost("#3A4450")+ghost("#2D3640"))
tab = f'''<div class="card" style="height:54mm;background:#DEE3E1;flex-direction:column;align-items:stretch;justify-content:flex-start;padding:4mm 5mm;">
<div style="display:flex;gap:2mm;"><div style="background:#fff;border-radius:2.5mm 2.5mm 0 0;padding:2.5mm 4mm;display:flex;align-items:center;gap:2.5mm;font-size:8pt;width:62mm;">
<img src="{A}/01_icon/web/favicon-32.png" style="width:16px;height:16px;"> openlumind — Agent + IDE</div><div style="padding:2.5mm 4mm;font-size:8pt;color:#7A8580">GitHub</div></div>
<div style="background:#fff;flex:1;border-radius:0 2mm 2mm 2mm;display:flex;align-items:center;padding:0 6mm;"><img src="{A}/03_lockup/openlumind-lockup-horizontal-light.svg" style="height:14mm"></div></div>'''
ide = f'''<div class="card" style="height:54mm;background:#14171A;flex-direction:column;align-items:stretch;justify-content:flex-start;overflow:hidden;">
<div style="height:8mm;background:#1C1F23;display:flex;align-items:center;gap:2mm;padding:0 4mm;"><span style="width:2.6mm;height:2.6mm;border-radius:2mm;background:#FF5F57"></span><span style="width:2.6mm;height:2.6mm;border-radius:2mm;background:#FEBC2E"></span><span style="width:2.6mm;height:2.6mm;border-radius:2mm;background:#28C840"></span>
<img src="{A}/02_small-size/png/openlumind-small-dark-16.png" style="width:16px;margin-left:30mm;"><span style="font-size:7.5pt;color:#9AA5AB">openlumind — main.ts</span></div>
<div style="font-family:JBM;font-size:9pt;color:#C9D3CF;padding:6mm 7mm;line-height:2;"><span style="color:#6B777E">1</span>&nbsp; <span style="color:#7EF5AE">const</span> mind = <span style="color:#7EF5AE">await</span> agent.think(task)<br><span style="color:#6B777E">2</span>&nbsp; editor.apply(mind.patch)<span style="display:inline-block;width:1.4mm;height:3.6mm;background:#7EF5AE;box-shadow:0 0 6px #7EF5AE;vertical-align:middle;margin-left:1mm"></span></div></div>'''
pages.append(page("10", "Applications", "应用示例", "Icon in Context", f"""
<div class="grid" style="grid-template-columns:1fr 1fr;gap:6mm;">
 <div>{light_dock}<div class="cap"><b>浅色桌面 · Dock</b>　使用浅色主图标</div></div>
 <div>{dark_dock}<div class="cap"><b>深色桌面 · Dock</b>　使用深色主图标</div></div>
 <div>{tab}<div class="cap"><b>浏览器标签页 favicon（小尺寸版）与官网页头横版组合</b></div></div>
 <div>{ide}<div class="cap"><b>IDE 标题栏 16px 小尺寸图标</b>　薄荷光标呼应品牌「l」</div></div>
</div>""", pg=pg)); pg += 1

# ---------- back ----------
pages.append(f"""<section class="page dark" style="display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8mm;">
{img('03_lockup/openlumind-lockup-stacked-dark.svg','width:70mm')}
<div style="font-size:8.5pt;color:{C['slate_muted']};text-align:center;line-height:1.8;">Brand Guidelines v1.0 · 2026-11<br>文件清单见 README.md</div></section>""")

html = f"<!doctype html><html lang='zh'><head><meta charset='utf-8'><style>{css}</style></head><body>{''.join(pages)}</body></html>"
open(f"{ROOT}/_src/guidelines.html", "w").write(html)
print("pages", len(pages))

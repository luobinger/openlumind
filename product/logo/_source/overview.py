import json
from guidelines import A, FONTS, C, pal, wordmark
sw = "".join(f'<div style="flex:1"><div style="height:92px;border-radius:14px;background:{c["hex"]};{"border:1px solid #DADFDC;" if c["hex"] in ("#F5F6F3","#D6FFE6") else ""}"></div><div style="font:600 14px Outfit;margin-top:8px">{c["name"]}</div><div style="font:12px JBM;color:#6B777E">{c["hex"]}</div></div>' for c in pal)
html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
@font-face {{ font-family: Outfit; src: url('file://{FONTS}/Outfit/Outfit-VariableFont_wght.ttf'); font-weight: 100 900; }}
@font-face {{ font-family: Inter; src: url('file://{FONTS}/Inter/Inter-VariableFont_opsz,wght.ttf'); font-weight: 100 900; }}
@font-face {{ font-family: JBM; src: url('file://{FONTS}/JetBrains Mono/JetBrainsMono-VariableFont_wght.ttf'); font-weight: 100 900; }}
* {{ margin:0; padding:0; box-sizing:border-box; }}
body {{ width:1920px; height:1080px; background:#EEF1EF; font-family:Inter,'Noto Sans CJK SC'; color:{C['slate']}; padding:48px; display:grid; grid-template-columns:600px 1fr; gap:28px; }}
.p {{ border-radius:28px; background:#fff; position:relative; overflow:hidden; }}
.l {{ font:600 12px Inter; letter-spacing:.12em; text-transform:uppercase; color:#6B777E; position:absolute; left:28px; top:24px; }}
.d .l {{ color:#7D898F; }}
</style></head><body>
<div class="p d" style="background:radial-gradient(120% 80% at 70% 20%, #17332C, {C['ink']} 60%);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px;">
  <div class="l">openlumind · Brand Identity v1.0</div>
  <div style="display:flex;gap:10px;"><img src="{A}/01_icon/macos/openlumind-icon-light-macos-1024.png" style="width:270px"><img src="{A}/01_icon/macos/openlumind-icon-dark-macos-1024.png" style="width:270px"></div>
  <svg width="420" viewBox="0 0 760 130"><g transform="translate(0 102)"><path fill="#E8EEEB" d="{wordmark(140,0,0)[0]}"/><path fill="#fff" d="{wordmark(140,0,0)[1]}"/></g></svg>
  <div style="color:#fff;font:300 26px 'Noto Sans CJK SC';margin-top:-14px">品牌设计规范 · Agent + IDE</div>
  <div style="color:{C['mint']};font:400 14px JBM;">o = open　·　l = cursor / light / lumind</div>
</div>
<div style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:300px 220px 1fr;gap:28px;">
  <div class="p" style="background:{C['offwhite']};display:flex;align-items:center;justify-content:center;"><div class="l">Horizontal lockup · light</div><img src="{A}/03_lockup/openlumind-lockup-horizontal-light.svg" style="width:560px"></div>
  <div class="p" style="background:{C['ink']};display:flex;align-items:center;justify-content:center;"><div class="l">Horizontal lockup · dark</div><img src="{A}/03_lockup/openlumind-lockup-horizontal-dark.svg" style="width:560px"></div>
  <div class="p" style="display:flex;align-items:center;justify-content:space-around;padding:40px 30px 10px;"><div class="l">Small-size mark · 16 / 24 / 32 px</div>
    {''.join(f'<img src="{A}/02_small-size/png/openlumind-small-{t}-{n}.png" style="width:{n}px;height:{n}px">' for t in ('light','dark') for n in (16,24,32))}
    <img src="{A}/_src/px/light-32x3.png" style="width:96px"><img src="{A}/_src/px/dark-32x3.png" style="width:96px"></div>
  <div class="p" style="display:flex;align-items:center;justify-content:space-around;padding:40px 24px 10px;"><div class="l">Monochrome</div>
    <div style="background:{C['ink']};border-radius:18px;padding:22px"><img src="{A}/04_mono/openlumind-mark-white-on-dark.svg" style="width:96px;display:block"></div>
    <div style="background:{C['offwhite']};border-radius:18px;padding:22px"><img src="{A}/04_mono/openlumind-mark-black-on-light.svg" style="width:96px;display:block"></div>
    <div style="background:#fff;border:1px solid #E4E8E6;border-radius:18px;padding:22px"><img src="{A}/04_mono/openlumind-mark-green.svg" style="width:96px;display:block"></div></div>
  <div class="p" style="grid-column:1/3;padding:64px 28px 28px;display:grid;grid-template-columns:1.9fr 1fr;gap:36px;"><div class="l">Color palette · Typography</div>
    <div style="display:grid;grid-template-rows:1fr 1fr;gap:16px;"><div style="display:flex;gap:14px">{sw[:len(sw)//2] if False else ''.join(sw.split('</div></div>')[i]+'</div></div>' for i in range(5))}</div><div style="display:flex;gap:14px">{''.join(sw.split('</div></div>')[i]+'</div></div>' for i in range(5,10))}</div></div>
    <div style="display:flex;flex-direction:column;justify-content:center;gap:14px;">
      <div style="font:600 46px Outfit;line-height:1">Outfit <span style="font-weight:300;color:#6B777E;font-size:22px">brand · headline</span></div>
      <div style="font:600 34px Inter;letter-spacing:-.02em">Inter <span style="font-weight:400;color:#6B777E;font-size:20px">UI · body</span></div>
      <div style="font:500 26px JBM;color:{C['teal']}">&gt;_ JetBrains Mono</div>
      <div style="font:700 28px 'Noto Sans CJK SC'">思源黑体 <span style="font-weight:300;color:#6B777E;font-size:18px">Noto Sans SC</span></div>
    </div></div>
</div></body></html>"""
open("/workspace/openlumind-brand/_src/overview.html", "w").write(html)

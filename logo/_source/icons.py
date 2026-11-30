from geom import *

def body_group(theme, uid, square=False):
    """Return (defs, content) for the icon drawn in 1000x1000 body space."""
    ring, bar = glyph_paths()
    sq = "M0 0H1000V1000H0Z" if square else squircle_path(0, 0, 1000, 1000)
    g = G
    if theme == "light":
        defs = f'''
  <clipPath id="{uid}clip"><path d="{sq}"/></clipPath>
  <linearGradient id="{uid}bg" x1="1000" y1="0" x2="0" y2="1000" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#22AE8C"/><stop offset=".45" stop-color="#0C806A"/><stop offset="1" stop-color="#033A30"/></linearGradient>
  <radialGradient id="{uid}hl" cx="860" cy="90" r="620" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#9FFFE0" stop-opacity=".20"/><stop offset="1" stop-color="#9FFFE0" stop-opacity="0"/></radialGradient>
  <linearGradient id="{uid}gloss" x1="0" y1="0" x2="420" y2="420" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".20"/><stop offset="1" stop-color="#FFFFFF" stop-opacity=".04"/></linearGradient>
  <linearGradient id="{uid}rim" x1="0" y1="0" x2="0" y2="1000" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".45"/><stop offset=".35" stop-color="#FFFFFF" stop-opacity=".08"/>
    <stop offset=".8" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="1" stop-color="#FFFFFF" stop-opacity=".12"/></linearGradient>
  <linearGradient id="{uid}ring" x1="0" y1="{g['ring_cy']-202}" x2="0" y2="{g['ring_cy']+202}" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#FFFFFF"/><stop offset=".6" stop-color="#F7FAF9"/><stop offset="1" stop-color="#E2ECE8"/></linearGradient>
  <linearGradient id="{uid}bar" x1="{g['bar_x']}" y1="0" x2="{g['bar_x']+g['bar_w']}" y2="0" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#C4F7DD"/><stop offset=".5" stop-color="#F6FFFA"/><stop offset="1" stop-color="#B9F3D5"/></linearGradient>
  <filter id="{uid}sh" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="16"/></filter>
  <filter id="{uid}g1" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="22"/></filter>
  <filter id="{uid}g2" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="58"/></filter>'''
        body = f'''
  <g clip-path="url(#{uid}clip)">
    <path d="{sq}" fill="url(#{uid}bg)"/>
    <path d="{sq}" fill="url(#{uid}hl)"/>
    <path d="M0 0H560L0 640Z" fill="url(#{uid}gloss)"/>
    <path d="{bar}" fill="#86F8C0" opacity=".50" filter="url(#{uid}g2)"/>
    <path d="{bar}" fill="#B8FFDA" opacity=".85" filter="url(#{uid}g1)"/>
    <path d="{ring}" fill="#01241E" opacity=".42" transform="translate(6 16)" filter="url(#{uid}sh)"/>
    <path d="{ring}" fill="url(#{uid}ring)"/>
    <path d="{bar}" fill="url(#{uid}bar)"/>
    <path d="{bar}" fill="none" stroke="#FFFFFF" stroke-opacity=".75" stroke-width="2.5"/>
    <path d="{sq}" fill="none" stroke="url(#{uid}rim)" stroke-width="5"/>
  </g>'''
    else:
        defs = f'''
  <clipPath id="{uid}clip"><path d="{sq}"/></clipPath>
  <linearGradient id="{uid}bg" x1="0" y1="0" x2="0" y2="1000" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#2A2E33"/><stop offset="1" stop-color="#14171A"/></linearGradient>
  <radialGradient id="{uid}hl" cx="230" cy="80" r="700" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".07"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>
  <linearGradient id="{uid}rim" x1="0" y1="0" x2="0" y2="1000" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity=".16"/><stop offset=".3" stop-color="#FFFFFF" stop-opacity=".03"/><stop offset="1" stop-color="#FFFFFF" stop-opacity=".02"/></linearGradient>
  <linearGradient id="{uid}ring" x1="{g['ring_cx']-170}" y1="{g['ring_cy']+170}" x2="{g['ring_cx']+170}" y2="{g['ring_cy']-170}" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#0C4C52"/><stop offset=".5" stop-color="#1F9E80"/><stop offset="1" stop-color="#7FF3AD"/></linearGradient>
  <linearGradient id="{uid}bar" x1="{g['bar_x']}" y1="0" x2="{g['bar_x']+g['bar_w']}" y2="0" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#8CF8B6"/><stop offset=".5" stop-color="#E4FFEC"/><stop offset="1" stop-color="#86F6B1"/></linearGradient>
  <filter id="{uid}sh" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="14"/></filter>
  <filter id="{uid}g1" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="18"/></filter>
  <filter id="{uid}g2" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="62"/></filter>
  <filter id="{uid}g3" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="24"/></filter>'''
        fx = g['bar_x']+g['bar_w']/2; fy = g['bar_y']+g['bar_h']+18
        body = f'''
  <g clip-path="url(#{uid}clip)">
    <path d="{sq}" fill="url(#{uid}bg)"/>
    <path d="{sq}" fill="url(#{uid}hl)"/>
    <ellipse cx="{fx}" cy="{fy}" rx="86" ry="12" fill="#4FF29C" opacity=".40" filter="url(#{uid}g3)"/>
    <path d="{bar}" fill="#3FEF92" opacity=".42" filter="url(#{uid}g2)"/>
    <path d="{bar}" fill="#5CF5A4" opacity=".85" filter="url(#{uid}g1)"/>
    <path d="{ring}" fill="#000000" opacity=".55" transform="translate(0 14)" filter="url(#{uid}sh)"/>
    <path d="{ring}" fill="url(#{uid}ring)"/>
    <path d="{bar}" fill="url(#{uid}bar)"/>
    <path d="{sq}" fill="none" stroke="url(#{uid}rim)" stroke-width="4"/>
  </g>'''
    return defs, body

def icon_svg(theme, macos=False, size=1024, uid=None, square=False):
    uid = uid or ("ol" + theme[0] + ("m" if macos else ""))
    defs, body = body_group(theme, uid, square)
    if macos:   # Apple macOS icon grid: 824px body centred in 1024 canvas, soft drop shadow
        bx, by, bw = 100, 100, 824
        sq = squircle_path(0, 0, 1000, 1000)
        shadow = f'''<filter id="{uid}ds" x="0" y="0" width="1024" height="1024" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="14"/></filter>
  <path d="{sq}" transform="translate({bx} {by+12}) scale({bw/1000})" fill="#000" opacity=".30" filter="url(#{uid}ds)"/>'''
    else:
        bx, by, bw = 0, 0, 1024; shadow = ""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 1024 1024">
  <title>openlumind app icon ({theme})</title>
  <defs>{defs}
  </defs>
  {shadow}
  <g transform="translate({bx} {by}) scale({bw/1000})">{body}
  </g>
</svg>
'''

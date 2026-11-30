import math
# ---- Palette ----
C = dict(
  emerald="#14A382", emerald_light="#27B794", teal="#0B7A68", deep_teal="#04443A", deep_teal_2="#03332B",
  mint="#7EF5AE", mint_light="#D6FFE6", mint_core="#F2FFF7",
  graphite="#1C1F23", graphite_2="#25292E", ink="#111417",
  offwhite="#F5F6F3", slate="#2F3B42", slate_muted="#6B777E", white="#FFFFFF", black="#0E1113",
)

def squircle_path(x, y, w, h, n=4.8, per_q=48):
    """Superellipse |x|^n+|y|^n=1 sampled & converted to a smooth Catmull-Rom cubic path."""
    cx, cy, a, b = x + w/2, y + h/2, w/2, h/2
    N = per_q*4
    pts = []
    for i in range(N):
        t = 2*math.pi*i/N
        c, s = math.cos(t), math.sin(t)
        px = cx + a*math.copysign(abs(c)**(2/n), c)
        py = cy + b*math.copysign(abs(s)**(2/n), s)
        pts.append((px, py))
    d = "M%.2f %.2f" % pts[0]
    for i in range(N):
        p0, p1, p2, p3 = pts[i-1], pts[i], pts[(i+1)%N], pts[(i+2)%N]
        c1 = (p1[0]+(p2[0]-p0[0])/6, p1[1]+(p2[1]-p0[1])/6)
        c2 = (p2[0]-(p3[0]-p1[0])/6, p2[1]-(p3[1]-p1[1])/6)
        d += "C%.2f %.2f %.2f %.2f %.2f %.2f" % (c1+c2+p2)
    return d + "Z"

# ---- Glyph geometry in a 1000x1000 body space ----
G = dict(ring_cx=442, ring_cy=510, ring_r=158, ring_sw=88,   # outer 202 / inner 114
         bar_x=696, bar_y=204, bar_w=78, bar_h=584)          # gap ring->bar = 52

def ring_path(cx, cy, ro, ri):
    """Annulus as a single filled path (evenodd-free: two opposite-direction circles)."""
    return ("M{0} {1}a{2} {2} 0 1 0 {3} 0a{2} {2} 0 1 0 {4} 0Z"
            "M{5} {1}a{6} {6} 0 1 1 {7} 0a{6} {6} 0 1 1 {8} 0Z").format(
            cx-ro, cy, ro, 2*ro, -2*ro, cx-ri, ri, 2*ri, -2*ri)

def bar_path(x, y, w, h):
    r = w/2
    return "M{0} {1}a{2} {2} 0 0 1 {3} 0v{4}a{2} {2} 0 0 1 {5} 0Z".format(x, y+r, r, w, h-w, -w)

def glyph_paths(g=G):
    ro = g["ring_r"]+g["ring_sw"]/2; ri = g["ring_r"]-g["ring_sw"]/2
    return ring_path(g["ring_cx"], g["ring_cy"], ro, ri), bar_path(g["bar_x"], g["bar_y"], g["bar_w"], g["bar_h"])

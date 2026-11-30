import io, functools
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
FONT = "/usr/share/fonts/truetype/sand-box/google/Outfit/Outfit-VariableFont_wght.ttf"

@functools.lru_cache(None)
def inst(wght):
    f = instancer.instantiateVariableFont(TTFont(FONT), {"wght": wght})
    buf = io.BytesIO(); f.save(buf); data = buf.getvalue()
    return TTFont(io.BytesIO(data)), data

def text_path(text, size, wght, x=0, y=0, tracking=0.0):
    """Shape text with HarfBuzz, return (svg path d, advance width, metrics). y = baseline."""
    font, data = inst(wght)
    upem = font["head"].unitsPerEm
    hbf = hb.Font(hb.Face(data)); buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties()
    hb.shape(hbf, buf, {"kern": True, "liga": False})
    gs = font.getGlyphSet(); order = font.getGlyphOrder()
    s = size/upem; pen = SVGPathPen(gs, ntos=lambda v: ("%.2f" % v).rstrip("0").rstrip("."))
    cx = 0
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        name = order[info.codepoint]
        tp = TransformPen(pen, (s, 0, 0, -s, x + (cx + pos.x_offset)*s, y - pos.y_offset*s))
        gs[name].draw(tp)
        cx += pos.x_advance + tracking*upem
    cx -= tracking*upem
    os2 = font["OS/2"]
    return pen.getCommands(), cx*s, dict(xh=os2.sxHeight*s, cap=os2.sCapHeight*s, asc=font["hhea"].ascent*s, desc=-font["hhea"].descent*s)

def wordmark(size, x=0, y=0, w1=300, w2=600, tracking=-0.01):
    """'open' light + 'lumind' semibold, as outlines. Returns (d_open, d_lumind, total_width, metrics)."""
    d1, a1, m = text_path("open", size, w1, x, y, tracking)
    d2, a2, _ = text_path("lumind", size, w2, x + a1 + tracking*size, y, tracking)
    return d1, d2, a1 + tracking*size + a2, m

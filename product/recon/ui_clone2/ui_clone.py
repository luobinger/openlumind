"""ui_clone reconstruction: perceptual image diff for the design-clone loop.

Source of truth: `app/src-tauri/src/ui_clone.rs` (0.14.7). The module exists
because "looks close enough" is exactly the failure it must not produce — a
visually near-identical pair has to score below 100 so the agent keeps working,
and the low score has to be *localised* so the agent knows where to look.

Ported pieces (1:1 with the Rust where numbers matter):
  pixel_distance  alpha composited on white, 0.6*luma + 0.4*chroma, capped at 1
  mean_color / hex_of / edge_density    (edge threshold 24/255 luma)
  diff_images     16x16 grid, 1200px long-edge downscale, cells >=98 dropped,
                  regions sorted worst-first, capped at MAX_REGIONS, coordinates
                  reported in the ORIGINAL target size, size mismatch called out
Deviations, deliberately documented:
  * resampling is tent/area-average for downscales (Rust uses `image`'s Triangle);
    tests run at scale 1 so no resampling is exercised;
  * PNG only (8-bit RGB/RGBA, filters 0–4, no interlace) — the Rust decoder also
    takes JPEG; this port refuses what it cannot decode instead of guessing.
"""
from __future__ import annotations
import base64
import struct
import zlib

GRID = 16
MAX_REGIONS = 12
EDGE_THRESHOLD = 24.0


# ---------------------------------------------------------------- colour math
def _blend(p):
    """RGBA -> RGB floats, composited on white (screenshots carry alpha)."""
    a = p[3] / 255.0
    return [p[0] * a + 255.0 * (1.0 - a), p[1] * a + 255.0 * (1.0 - a),
            p[2] * a + 255.0 * (1.0 - a)]


def _luma(c):
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def pixel_distance(a, b):
    """Perceptual distance 0.0 (identical) .. 1.0."""
    ca, cb = _blend(a), _blend(b)
    dl = abs(_luma(ca) - _luma(cb)) / 255.0
    dc = (abs(ca[0] - cb[0]) + abs(ca[1] - cb[1]) + abs(ca[2] - cb[2])) / (3.0 * 255.0)
    return min(1.0, dl * 0.6 + dc * 0.4)


def mean_color(img, x0, y0, x1, y1):
    w, h, px = img
    r = g = b = 0.0
    n = 0
    for y in range(y0, y1):
        row = y * w
        for x in range(x0, x1):
            c = _blend(px[row + x])
            r += c[0]; g += c[1]; b += c[2]; n += 1
    if not n:
        return [0.0, 0.0, 0.0]
    return [r / n, g / n, b / n]


def hex_of(c):
    return "#%02x%02x%02x" % tuple(min(255, max(0, int(round(v)))) for v in c)


def edge_density(img, x0, y0, x1, y1):
    w, h, px = img
    edges = 0.0
    n = 0.0
    for y in range(y0, y1):
        row = y * w
        for x in range(x0, max(x0, x1 - 1)):
            if abs(_luma(_blend(px[row + x])) - _luma(_blend(px[row + x + 1]))) > EDGE_THRESHOLD:
                edges += 1.0
            n += 1.0
    return 0.0 if not n else edges / n


# ---------------------------------------------------------------- PNG codec
def decode_png(data: bytes):
    """Minimal PNG reader -> (w, h, [(r,g,b,a), ...]) row-major."""
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("不是 PNG")
    pos = 8
    width = height = None
    bit_depth = color_type = None
    idat = bytearray()
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", body)
            if bit_depth != 8 or color_type not in (2, 6) or interlace:
                raise ValueError("只支持 8-bit RGB/RGBA 非隔行 PNG")
        elif ctype == b"IDAT":
            idat += body
        elif ctype == b"IEND":
            break
    if width is None or height is None:
        raise ValueError("PNG 缺 IHDR")
    raw = zlib.decompress(bytes(idat))
    bpp = 4 if color_type == 6 else 3
    stride = width * bpp
    out = []
    prev = bytearray(stride)
    p = 0
    for _y in range(height):
        f = raw[p]; p += 1
        line = bytearray(raw[p:p + stride]); p += stride
        if f == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 0xFF
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                left = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        elif f != 0:
            raise ValueError(f"未知 PNG 过滤器 {f}")
        for x in range(width):
            if bpp == 4:
                out.append((line[x * 4], line[x * 4 + 1], line[x * 4 + 2], line[x * 4 + 3]))
            else:
                out.append((line[x * 3], line[x * 3 + 1], line[x * 3 + 2], 255))
        prev = line
    return width, height, out


def _chunk(tag: bytes, body: bytes) -> bytes:
    return (struct.pack(">I", len(body)) + tag + body
            + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF))


def encode_png(width: int, height: int, pixels) -> bytes:
    """RGBA8 PNG writer (filter 0) — the tests' fixture generator."""
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        for x in range(width):
            r, g, b, a = pixels[y * width + x]
            raw += bytes((r, g, b, a))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr)
            + _chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + _chunk(b"IEND", b""))


def from_data_url(s: str, label: str = "图") -> bytes:
    payload = s.split(";base64,", 1)[1] if ";base64," in s else s
    try:
        return base64.b64decode(payload.strip(), validate=True)
    except Exception:
        raise ValueError(f"{label}不是合法的 base64 图片数据")


# ---------------------------------------------------------------- resize
def resize(img, sw: int, sh: int):
    """Area-average downscale (Rust: image's Triangle). Only used when scale < 1."""
    w, h, px = img
    if (sw, sh) == (w, h):
        return img
    out = []
    for y in range(sh):
        y0 = y * h // sh
        y1 = max(y0 + 1, (y + 1) * h // sh)
        for x in range(sw):
            x0 = x * w // sw
            x1 = max(x0 + 1, (x + 1) * w // sw)
            r = g = b = a = 0.0
            n = 0
            for yy in range(y0, y1):
                row = yy * w
                for xx in range(x0, x1):
                    q = px[row + xx]
                    r += q[0]; g += q[1]; b += q[2]; a += q[3]; n += 1
            out.append((r / n, g / n, b / n, a / n))
    return sw, sh, out


# ---------------------------------------------------------------- diff
def diff_images(target_bytes: bytes, candidate_bytes: bytes) -> dict:
    tw, th, tpx = decode_png(target_bytes)
    cw, ch, cpx = decode_png(candidate_bytes)
    if tw == 0 or th == 0:
        raise ValueError("目标图尺寸为 0")
    scale = min(1200.0 / max(tw, th), 1.0)
    sw = max(1, int(round(tw * scale)))
    sh = max(1, int(round(th * scale)))
    target = resize((tw, th, tpx), sw, sh)
    cand = resize((cw, ch, cpx), sw, sh)

    total = 0.0
    exact = 0
    cells = [[0.0, 0.0] for _ in range(GRID * GRID)]   # [sum, n]
    for y in range(sh):
        row = y * sw
        for x in range(sw):
            d = pixel_distance(target[2][row + x], cand[2][row + x])
            total += d
            if d < 0.02:
                exact += 1
            col = min(x * GRID // sw, GRID - 1)
            r = min(y * GRID // sh, GRID - 1)
            cells[r * GRID + col][0] += d
            cells[r * GRID + col][1] += 1.0

    px = float(sw) * float(sh)
    similarity = max(0.0, min(100.0, (1.0 - total / px) * 100.0))
    exact_ratio = (exact / px) * 100.0

    regions = []
    for r in range(GRID):
        for col in range(GRID):
            s, n = cells[r * GRID + col]
            if n == 0:
                continue
            cell_sim = max(0.0, min(100.0, (1.0 - s / n) * 100.0))
            if cell_sim >= 98.0:
                continue
            x0, y0 = col * sw // GRID, r * sh // GRID
            x1 = max(x0 + 1, min((col + 1) * sw // GRID, sw))
            y1 = max(y0 + 1, min((r + 1) * sh // GRID, sh))
            tc = mean_color(target, x0, y0, x1, y1)
            cc = mean_color(cand, x0, y0, x1, y1)
            color_delta = (abs(tc[0] - cc[0]) + abs(tc[1] - cc[1]) + abs(tc[2] - cc[2])) / 3.0
            te = edge_density(target, x0, y0, x1, y1)
            ce = edge_density(cand, x0, y0, x1, y1)
            if te > 0.05 and ce < te * 0.35:
                kind = "missing"
            elif ce > 0.05 and te < ce * 0.35:
                kind = "extra"
            elif color_delta > 18.0:
                kind = "color"
            else:
                kind = "layout"
            regions.append({
                "col": col, "row": r,
                "x": int(round(x0 / sw * tw)), "y": int(round(y0 / sh * th)),
                "w": max(1, int(round((x1 - x0) / sw * tw))),
                "h": max(1, int(round((y1 - y0) / sh * th))),
                "similarity": cell_sim, "kind": kind,
                "target_color": hex_of(tc), "candidate_color": hex_of(cc),
            })
    regions.sort(key=lambda d: d["similarity"])
    total_bad = len(regions)
    regions = regions[:MAX_REGIONS]

    size_note = ""
    if (cw, ch) != (tw, th):
        size_note = (f"⚠️ 尺寸不一致：目标 {tw}×{th}，你的实现 {cw}×{ch}。已缩放后比较，"
                     "但**先把画布尺寸对上**——尺寸不同的情况下这个分数会系统性偏低，"
                     "改颜色改间距都救不回来。")
    if similarity >= 98.0:
        head = "已经非常接近。"
    elif similarity >= 92.0:
        head = "整体对了，剩下的是细节。"
    elif similarity >= 75.0:
        head = "大结构对得上，但有明显差异。"
    else:
        head = "差得还很远——先对结构和布局，不要先抠颜色。"
    verdict = (f"相似度 {similarity:.1f}%（完全一致像素 {exact_ratio:.1f}%）。{head}"
               f"共 {total_bad} 个网格区域低于 98%，下面列出最差的 {len(regions)} 个。{size_note}")

    return {
        "similarity": similarity, "exact_ratio": exact_ratio,
        "width": tw, "height": th, "candidate_width": cw, "candidate_height": ch,
        "worst_regions": regions, "verdict": verdict,
    }


def ui_diff(target: str, candidate: str) -> dict:
    return diff_images(from_data_url(target, "目标图"), from_data_url(candidate, "候选图"))

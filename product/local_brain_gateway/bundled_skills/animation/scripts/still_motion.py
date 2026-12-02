"""Bring still pictures to life the way filmed footage moves, then write the MP4. numpy + Pillow only.

A shot filmed for real has three kinds of motion (the animation skill's rule; video_check.py measures each):
  1. the camera moves                   -> Camera: push in, pull out, pan, eased, with depth (near slides past faster);
  2. something travels across the frame -> a Layer with a path: a cut-out (PNG with transparency) such as a bird, a
                                           falling leaf, a passer-by, a car, a hand putting a cup down;
  3. much of the picture keeps moving   -> Flow on the picture's own water, clouds, foliage, smoke or steam, over a
                                           good part of the frame; a camera move over a scene with texture near and far.
Two of the three per shot, at least. Steam (wisps the picture does not have), Dust (specks in the light) and Light
(one band of light crossing) add life but are too small or too brief to count on their own. Effects belong to a
Layer and are placed in that layer's own picture, so they stay on the cup / the window / the river while the
camera moves. Flow moves what is drawn there; where nothing is drawn (no steam above the cup), use Steam.

    import sys; sys.path.insert(0, "<this skill>/scripts")
    from still_motion import Shot, Layer, Camera, Flow, Steam, Dust, Light, encode
    cup = Layer("05-cup.jpg", effects=[
        Flow((0.33, 0.30, 0.28, 0.27), direction=(0, -1), speed=0.05),   # the steam painted above the cup rises
        Dust((0.0, 0.0, 0.70, 0.55)),                                     # specks glinting in the window light
    ])
    hand = Layer("04-hand.jpg", effects=[Steam((0.36, 0.30, 0.17, 0.30))])  # no steam drawn: wisps off the cup
    leaf = Layer("leaf.png", depth=1.3, width=0.07, path=[(0.12, 0.18), (0.27, 0.24), (0.42, 0.33)])
    shots = [Shot((1080, 1920), 4.5, [cup, leaf], Camera(zoom=(1.0, 1.08))), Shot((1080, 1920), 4.5, [hand])]
    encode(shots, "film-draft.mp4", ffmpeg=FF, crossfade=0.5, overlay=draw_subtitles, draft=True)  # quick look
    encode(shots, "film.mp4", ffmpeg=FF, crossfade=0.5, audio="music.wav", overlay=draw_subtitles)  # the real one

Positions are fractions of the layer's picture: (x, y) from its top-left corner; a region is (x, y, w, h). Write
the layout into the image prompt ("cup in the lower third, centred; steam rising into the middle; window upper
left") so you know where things are, and look at the picture before placing the boxes.

Calibrated 11-17 on generated 1440x2560 stills rendered at 1080x1920 and measured with video_check.py:
    push 1.0 -> 1.08 over 4.5 s, flat (no depth), nothing else        camera only                  -> 1 kind (slideshow)
    push with depth="ground" on a bar / a shop front                   camera + 18-19 % moving      -> 2 kinds
    push on a cup against a bright plain wall, steam Flow               camera + 7-9 % moving        -> 1 kind
    the same push + a leaf cut-out crossing 30 % of the width           camera + travel 6.4 %W/s      -> 2 kinds
  (on the plain wall the depth has no texture to show; steam covers too little: add something crossing.)
  0.1-0.4 s a frame at 1080x1920 on an M-series Mac: a 30-second film renders in one to three minutes; a draft in a
  fraction of that.
"""
import json
import math
import os
import subprocess

import numpy as np
from PIL import Image, ImageFilter


def smooth(x):
    """Ease in and out (smoothstep) on 0..1."""
    x = min(1.0, max(0.0, float(x)))
    return x * x * (3 - 2 * x)


def lerp(a, b, t):
    return a + (b - a) * t


def _box(region, W, H):
    x, y, w, h = region
    x0, y0 = max(0, int(round(x * W))), max(0, int(round(y * H)))
    x1, y1 = min(W, int(round((x + w) * W))), min(H, int(round((y + h) * H)))
    return x0, y0, x1, y1


def _value_noise(h, w, cell, seed):
    """Smooth noise in [0, 1] with features about cell pixels across."""
    rng = np.random.default_rng(seed)
    g = rng.random((max(2, h // cell + 2), max(2, w // cell + 2))).astype(np.float32)
    img = Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    return np.asarray(img, np.float32) / 255.0


def _feather_mask(h, w, feather):
    """1 inside, falling smoothly to 0 at the region's edges over `feather` of its smaller side."""
    f = max(1.0, feather * min(h, w))
    yy = np.arange(h, dtype=np.float32)[:, None]
    xx = np.arange(w, dtype=np.float32)[None, :]
    edge = np.minimum(np.minimum(xx + 0.5, w - xx - 0.5), np.minimum(yy + 0.5, h - yy - 0.5))
    m = np.clip(edge / f, 0, 1)
    return m * m * (3 - 2 * m)


def _bilinear(src, sx, sy):
    H, W = src.shape[:2]
    sx = np.clip(sx, 0, W - 1.001)
    sy = np.clip(sy, 0, H - 1.001)
    x0, y0 = sx.astype(np.int32), sy.astype(np.int32)
    fx, fy = (sx - x0)[..., None], (sy - y0)[..., None]
    a = src[y0, x0].astype(np.float32)
    b = src[y0, x0 + 1].astype(np.float32)
    c = src[y0 + 1, x0].astype(np.float32)
    d = src[y0 + 1, x0 + 1].astype(np.float32)
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


class Camera:
    """zoom: (start, end); 1.0 shows the whole picture, 1.08 is 8 % closer. pan: ((x0, y0), (x1, y1)), where the
    view centre sits relative to the picture centre, as fractions of the picture (0.03 = 3 % to the right / down).
    About 1-3 % of the frame per second reads as a deliberate camera move; eased in and out.

    depth makes a flat background picture behave like a filmed scene: near things slide past faster than far ones,
    which is what tells footage from a slideshow. "ground" (the default): the bottom of the picture is near, the top
    far — tables, floors, streets, landscapes. "centre": the middle is near — a subject in front of a backdrop.
    "flat": none. Or a greyscale image (path or PIL image) the size of the picture, white near, black far — the image
    generator can make one: pass the picture in images and ask for "a depth map of Image 1, white near, black far".
    near / far: how strongly the nearest and farthest parts follow the camera (1.0 = exactly)."""

    def __init__(self, zoom=(1.0, 1.06), pan=((0.0, 0.0), (0.0, 0.0)), depth="ground", near=1.6, far=0.5, ease=smooth):
        self.zoom, self.pan, self.depth, self.near, self.far, self.ease = zoom, pan, depth, near, far, ease
        self._maps = {}

    def at(self, t):
        e = self.ease(t)
        return (lerp(self.zoom[0], self.zoom[1], e),
                (lerp(self.pan[0][0], self.pan[1][0], e), lerp(self.pan[0][1], self.pan[1][1], e)))

    def depth_map(self, h, w):
        """How much each pixel of an h x w picture follows the camera (far .. near), or None for flat."""
        key = (h, w)
        if key in self._maps:
            return self._maps[key]
        d = self.depth
        if d is None or d == "flat":
            m = None
        else:
            if isinstance(d, str) and d == "ground":
                v = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None] * np.ones((1, w), np.float32)
                v = v ** 1.3
            elif isinstance(d, str) and d == "centre":
                yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
                r = np.sqrt(((xx + 0.5) / w - 0.5) ** 2 * 1.4 + ((yy + 0.5) / h - 0.55) ** 2)
                v = np.clip(1.0 - r / 0.55, 0, 1)
                v = v * v * (3 - 2 * v)
            else:
                im = d if isinstance(d, Image.Image) else Image.open(d)
                im = im.convert("L").resize((w, h), Image.BILINEAR).filter(ImageFilter.GaussianBlur(max(2, w // 60)))
                v = np.asarray(im, np.float32) / 255.0
            m = (self.far + (self.near - self.far) * v).astype(np.float32)
        self._maps[key] = m
        return m


class Layer:
    """A picture in the shot. Without width it fills the frame (the background plate). With width (a fraction of
    the frame width) it is a cut-out — a PNG with transparency — centred at `at`, or moving along `path`
    ([(x, y), ...] in frame fractions, spread evenly over the shot): something travelling across the frame.
    depth: 1.0 moves exactly with the camera; below 1 is farther and moves less; above 1 is nearer and moves more —
    give the background 0.5-0.8 and a foreground cut-out 1.2-1.6, and the camera move becomes parallax.
    effects run on this layer's own picture, positioned in its own fractions."""

    def __init__(self, image, depth=1.0, at=(0.5, 0.5), path=None, width=None, opacity=1.0, effects=()):
        im = image if isinstance(image, Image.Image) else Image.open(image)
        self.has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
        im = im.convert("RGBA" if self.has_alpha else "RGB")
        self.base = np.array(im)
        self.depth, self.at, self.path, self.width, self.opacity = depth, at, path, width, opacity
        self.effects = list(effects)

    def plate(self, size, t_sec):
        """This layer as a background for a frame of `size`: cropped to the frame's shape (centred), scaled once to
        1.15 x the frame (or kept smaller if the picture is smaller), effects applied for this moment."""
        if getattr(self, "_plate_for", None) != size:
            W, H = size
            ih, iw = self.base.shape[:2]
            aspect = W / H
            cw, ch = (ih * aspect, ih) if iw / ih > aspect else (iw, iw / aspect)
            ox, oy = (iw - cw) / 2, (ih - ch) / 2
            scale = min(1.15 * W / cw, 1.0) if cw > W else W / cw
            tw, th = max(2, int(round(iw * scale))), max(2, int(round(ih * scale)))
            # the whole picture is kept (a pan may look past the centred crop); effects' regions are fractions of it
            self._plate_base = np.array(Image.fromarray(self.base).resize((tw, th), Image.LANCZOS))
            self._crop = (ox * scale, oy * scale, cw * scale, ch * scale)
            self._plate_for = size
        if not self.effects:
            return self._plate_base
        arr = self._plate_base.copy()
        for e in self.effects:
            e.apply(arr, self._plate_base, t_sec)
        return arr

    def picture(self, t_sec):
        if not self.effects:
            return self.base
        arr = self.base.copy()
        for e in self.effects:
            e.apply(arr, self.base, t_sec)
        return arr

    def centre(self, t):
        if not self.path:
            return self.at
        pts = self.path
        if len(pts) == 1:
            return pts[0]
        f = min(1.0, max(0.0, t)) * (len(pts) - 1)
        i = min(int(f), len(pts) - 2)
        u = f - i
        return lerp(pts[i][0], pts[i + 1][0], u), lerp(pts[i][1], pts[i + 1][1], u)


class Flow:
    """The picture's own texture flowing inside region: steam or smoke rising, water running, clouds drifting, a
    pour falling, hair or grass stirring. It resamples this region of the still along `direction` and cross-fades two
    staggered copies (a flow map), so the motion keeps going without the picture tearing or drifting away.
    direction (dx, dy): (0, -1) up, (0, 1) down, (1, 0) right. speed: how far the texture travels per second, as a
    fraction of the picture's height (steam 0.04-0.08, a river 0.05-0.15, clouds 0.01-0.02, a pour 0.2-0.4).
    turbulence bends the direction locally (0 straight, 0.5 curling). Put the region over what should move and
    nothing else: everything inside it flows, the cup rim included if the box reaches it."""

    def __init__(self, region, direction=(0, -1), speed=0.05, period=1.0, turbulence=0.12, feather=0.25, seed=1):
        self.region, self.direction, self.speed, self.period = region, direction, speed, period
        self.turbulence, self.feather, self.seed = turbulence, feather, seed
        self._key = None

    def _prepare(self, H, W):
        x0, y0, x1, y1 = _box(self.region, W, H)
        h, w = y1 - y0, x1 - x0
        self._key = (H, W)
        self._roi = (x0, y0, x1, y1)
        if h < 2 or w < 2:
            return
        # 两张噪声都要大尺度：相位图格子小了，交替的两份在格子边上错开成一圈圈「大理石纹」（11-17 实拍蒸汽放大看到的）；
        # 方向图格子小了，相邻像素一个往左一个往右，纹理被挤成漩涡。
        cell = max(16, min(h, w) // 2)
        self._phase = _value_noise(h, w, cell, self.seed)
        ang = (_value_noise(h, w, cell, self.seed + 11) - 0.5) * math.pi * self.turbulence
        dx, dy = self.direction
        n = math.hypot(dx, dy) or 1.0
        dx, dy = dx / n, dy / n
        ca, sa = np.cos(ang), np.sin(ang)
        self._dx = dx * ca - dy * sa
        self._dy = dx * sa + dy * ca
        self._yy, self._xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
        self._mask = _feather_mask(h, w, self.feather)[..., None]
        self._reach = self.speed * H * self.period          # pixels the texture travels in one cycle

    def apply(self, arr, base, t_sec):
        H, W = arr.shape[:2]
        if self._key != (H, W):
            self._prepare(H, W)
        x0, y0, x1, y1 = self._roi
        if y1 - y0 < 2 or x1 - x0 < 2:
            return
        p1 = (t_sec / self.period + self._phase) % 1.0
        p2 = (p1 + 0.5) % 1.0
        w1 = (1.0 - np.abs(2.0 * p1 - 1.0))[..., None]
        # 只在框里取样：取到框外，杯沿的高光会顺着蒸汽往上飘成一道弧线（11-17 实拍放大看到的）
        lo_x, hi_x, lo_y, hi_y = x0, x1 - 1.001, y0, y1 - 1.001
        a = _bilinear(base, np.clip(self._xx - self._dx * self._reach * p1, lo_x, hi_x), np.clip(self._yy - self._dy * self._reach * p1, lo_y, hi_y))
        b = _bilinear(base, np.clip(self._xx - self._dx * self._reach * p2, lo_x, hi_x), np.clip(self._yy - self._dy * self._reach * p2, lo_y, hi_y))
        moved = a * w1 + b * (1.0 - w1)
        orig = base[y0:y1, x0:x1].astype(np.float32)
        arr[y0:y1, x0:x1] = np.clip(orig + (moved - orig) * self._mask, 0, 255).astype(np.uint8)


class Dust:
    """Specks drifting and twinkling inside region: dust in a sunbeam, pollen, embers; snow or rain with a white
    color and a larger fall. lit_only shows a speck only where the picture under it is bright, as dust is only seen
    where light falls on it. size is the speck's diameter as a fraction of the picture width; fall and drift are
    fractions of the region per second."""

    def __init__(self, region, count=160, size=(0.002, 0.005), color=(255, 242, 214), strength=0.85,
                 fall=0.03, drift=0.02, lit_only=True, seed=2):
        rng = np.random.default_rng(seed)
        self.region, self.color, self.strength, self.fall, self.drift, self.lit_only = region, color, strength, fall, drift, lit_only
        self.pos = rng.random((count, 2))
        self.size = rng.uniform(size[0], size[1], count)
        self.phase = rng.random(count) * 2 * math.pi
        self.rate = rng.uniform(0.5, 1.5, count)
        self._sprites = {}

    def _sprite(self, px):
        key = max(1, int(round(px)))
        if key not in self._sprites:
            n = key * 3 + 1 + (key * 3) % 2
            yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) - (n - 1) / 2
            self._sprites[key] = np.exp(-(xx ** 2 + yy ** 2) / (2 * (key * 0.5) ** 2))[..., None]
        return self._sprites[key]

    def apply(self, arr, base, t_sec):
        H, W = arr.shape[:2]
        x0, y0, x1, y1 = _box(self.region, W, H)
        rw, rh = x1 - x0, y1 - y0
        if rw < 2 or rh < 2:
            return
        col = np.array(self.color, np.float32)
        for i in range(len(self.size)):
            u = (self.pos[i, 0] + t_sec * self.drift * self.rate[i] + 0.015 * math.sin(t_sec * 0.8 + self.phase[i])) % 1.0
            v = (self.pos[i, 1] + t_sec * self.fall * self.rate[i]) % 1.0
            px, py = x0 + u * rw, y0 + v * rh
            spr = self._sprite(self.size[i] * W)
            n = spr.shape[0]
            ix, iy = int(px) - n // 2, int(py) - n // 2
            if ix < 0 or iy < 0 or ix + n > W or iy + n > H:
                continue
            lit = 1.0
            if self.lit_only:
                lum = float(base[min(H - 1, int(py)), min(W - 1, int(px)), :3].mean()) / 255.0
                lit = min(1.0, max(0.0, (lum - 0.5) / 0.25))
                if lit <= 0.0:
                    continue
            twinkle = 0.55 + 0.45 * math.sin(t_sec * 2.3 * self.rate[i] + self.phase[i])
            a = spr * (self.strength * twinkle * lit)
            roi = arr[iy:iy + n, ix:ix + n, :3].astype(np.float32)
            arr[iy:iy + n, ix:ix + n, :3] = np.clip(roi + (col - roi) * a, 0, 255).astype(np.uint8)


class Steam:
    """Steam, smoke or mist that the picture does not have: soft wisps rising from the bottom edge of region (put that
    edge on the rim of the cup, the spout, the chimney top), widening and swaying as they climb and fading out before
    the top edge. The picture underneath is not moved -- Flow can only move steam that is drawn in the picture, and
    put over a plain wall it smears the wall into a box that visibly crawls. size: a wisp's width where it starts, as
    a fraction of the picture width (it doubles on the way up); rise: region heights per second; opacity: how thick
    the densest wisp gets (0.08-0.18 reads as steam, more reads as fog)."""

    def __init__(self, region, count=16, size=(0.05, 0.11), rise=0.22, sway=0.05, opacity=0.13,
                 color=(255, 250, 244), seed=4):
        rng = np.random.default_rng(seed)
        self.region, self.rise, self.sway, self.opacity = region, rise, sway, opacity
        self.color = np.array(color, np.float32)
        self.u = np.clip(rng.normal(0.5, 0.12, count), 0.2, 0.8)   # where on the source line each wisp leaves
        self.v = rng.random(count)                                  # how far up it is at t = 0
        self.size = rng.uniform(size[0], size[1], count)
        self.rate = rng.uniform(0.75, 1.25, count)
        self.phase = rng.random(count) * 2 * math.pi
        self.side = rng.uniform(-1.0, 1.0, count)
        self._sprites, self._mask_for = {}, None

    def _sprite(self, w_px):
        key = max(4, int(round(w_px / 4)) * 4)
        if key not in self._sprites:
            # taller than wide: a rising column, not a ball (round blobs read as bubbles or bokeh)
            sx = key * 0.42
            sy = sx * 1.7
            hw, hh = int(sx * 3), int(sy * 3)
            yy, xx = np.mgrid[-hh:hh + 1, -hw:hw + 1].astype(np.float32)
            self._sprites[key] = np.exp(-(xx ** 2) / (2 * sx * sx) - (yy ** 2) / (2 * sy * sy))[..., None]
        return self._sprites[key]

    def apply(self, arr, base, t_sec):
        H, W = arr.shape[:2]
        x0, y0, x1, y1 = _box(self.region, W, H)
        rw, rh = x1 - x0, y1 - y0
        if rw < 2 or rh < 2:
            return
        if self._mask_for != (rh, rw):
            # 框边上淡出：不淡的话，宽的那几团被框边齐刷刷切掉，看得出一条竖直的边（11-17 标定时看到的）
            self._mask, self._mask_for = _feather_mask(rh, rw, 0.2)[..., None], (rh, rw)
        for i in range(len(self.u)):
            v = (self.v[i] + t_sec * self.rise * self.rate[i]) % 1.0      # 0 at the source line, 1 at the top
            fade = smooth(v / 0.18) * smooth((1.0 - v) / 0.45)
            if fade <= 0.01:
                continue
            # it leaves the rim nearly straight and curls more the higher it gets
            u = self.u[i] + self.sway * v * (self.side[i] + 0.6 * math.sin(t_sec * 0.9 + self.phase[i] + v * 4.0))
            px, py = x0 + u * rw, y1 - v * rh
            spr = self._sprite(self.size[i] * W * (1.0 + v))
            sh, sw = spr.shape[:2]
            ix, iy = int(round(px - sw / 2)), int(round(py - sh / 2))
            xa, ya, xb, yb = max(x0, ix), max(y0, iy), min(x1, ix + sw), min(y1, iy + sh)
            if xb <= xa or yb <= ya:
                continue
            pulse = 0.8 + 0.2 * math.sin(t_sec * 1.6 + self.phase[i])
            a = spr[ya - iy:yb - iy, xa - ix:xb - ix] * self._mask[ya - y0:yb - y0, xa - x0:xb - x0] * (self.opacity * fade * pulse)
            roi = arr[ya:yb, xa:xb, :3].astype(np.float32)
            arr[ya:yb, xa:xb, :3] = np.clip(roi + (self.color - roi) * a, 0, 255).astype(np.uint8)


class Light:
    """A soft band of light crossing the picture once over the shot: sun through a gap that moves, a sheen across
    glass, a car's headlights. angle from vertical in degrees; width as a fraction of the picture; sweep: where the
    band's centre starts and ends along its path (-0.3 .. 1.3 crosses fully)."""

    def __init__(self, angle=25, width=0.2, strength=0.18, color=(255, 232, 196), sweep=(-0.3, 1.3), seconds=None):
        self.angle, self.width, self.strength, self.color, self.sweep, self.seconds = angle, width, strength, color, sweep, seconds
        self._key = None

    def apply(self, arr, base, t_sec):
        H, W = arr.shape[:2]
        if self._key != (H, W):
            self._key = (H, W)
            a = math.radians(self.angle)
            yy, xx = np.mgrid[0:H:4, 0:W:4].astype(np.float32)
            self._d = xx / W * math.cos(a) + yy / H * math.sin(a)
        span = self.seconds or 4.0
        u = lerp(self.sweep[0], self.sweep[1], min(1.0, t_sec / span))
        band = np.exp(-((self._d - u) / self.width) ** 2) * self.strength
        band = np.asarray(Image.fromarray((band * 255).astype(np.uint8)).resize((W, H), Image.BILINEAR), np.float32)[..., None] / 255.0
        col = np.array(self.color, np.float32)
        f = arr[..., :3].astype(np.float32)
        arr[..., :3] = np.clip(f + (col - f) * band, 0, 255).astype(np.uint8)


class Shot:
    """One shot: the layers composited far to near under the camera, size (w, h) pixels, `seconds` long."""

    def __init__(self, size, seconds, layers, camera=None, fps=30):
        self.size, self.seconds, self.layers, self.fps = tuple(size), float(seconds), list(layers), fps
        self.camera = camera or Camera()
        W, H = self.size
        # the warp mesh: about 64 px cells; a depth map is smooth, so the piecewise warp between vertices is exact enough
        self._gx, self._gy = max(2, W // 64), max(2, H // 64)
        self._bx = [int(round(i * W / self._gx)) for i in range(self._gx + 1)]
        self._by = [int(round(j * H / self._gy)) for j in range(self._gy + 1)]
        self._gu = (np.array(self._bx, np.float32)[None, :] / W) * np.ones((self._gy + 1, 1), np.float32)
        self._gv = (np.array(self._by, np.float32)[:, None] / H) * np.ones((1, self._gx + 1), np.float32)
        self._dv = None
        for L in self.layers:
            for e in L.effects:
                if isinstance(e, Light) and e.seconds is None:
                    e.seconds = self.seconds

    def _depth_at_vertices(self):
        if self._dv is None:
            W, H = self.size
            dm = self.camera.depth_map(H, W)
            if dm is None:
                self._dv = False
            else:
                iy = np.clip((self._gv * H).astype(int), 0, H - 1)
                ix = np.clip((self._gu * W).astype(int), 0, W - 1)
                self._dv = dm[iy, ix]
        return None if self._dv is False else self._dv

    @property
    def count(self):
        return max(1, int(round(self.seconds * self.fps)))

    def frame(self, i):
        W, H = self.size
        n = self.count
        t = i / max(1, n - 1)
        t_sec = i / self.fps
        zoom, (px, py) = self.camera.at(t)
        out = Image.new("RGB", (W, H), (0, 0, 0))
        for L in sorted(self.layers, key=lambda l: l.depth):
            z = 1 + (zoom - 1) * L.depth
            cx, cy = 0.5 + px * L.depth, 0.5 + py * L.depth
            if L.width is None:
                pic = Image.fromarray(L.plate((W, H), t_sec))
                cx0, cy0, pw, ph = L._crop
                dm = self._depth_at_vertices()
                k = (np.full_like(self._gu, L.depth) if dm is None else dm * L.depth)
                zk = 1 + (zoom - 1) * k
                # each mesh vertex: where in the plate this point of the frame looks, given how near it is
                sx = cx0 + (0.5 + px * k) * pw + (self._gu - 0.5) * pw / zk
                sy = cy0 + (0.5 + py * k) * ph + (self._gv - 0.5) * ph / zk
                mesh = []
                for j in range(self._gy):
                    for i in range(self._gx):
                        box = (self._bx[i], self._by[j], self._bx[i + 1], self._by[j + 1])
                        quad = (sx[j, i], sy[j, i], sx[j + 1, i], sy[j + 1, i],
                                sx[j + 1, i + 1], sy[j + 1, i + 1], sx[j, i + 1], sy[j, i + 1])
                        mesh.append((box, tuple(float(q) for q in quad)))
                frame = pic.transform((W, H), Image.MESH, mesh, resample=Image.BICUBIC)
                if frame.mode == "RGBA":
                    out.paste(frame, (0, 0), frame)
                else:
                    out = frame
            else:
                pic = Image.fromarray(L.picture(t_sec))
                lx, ly = L.centre(t)
                lw = max(1, int(round(L.width * W * z)))
                lh = max(1, int(round(lw * pic.size[1] / pic.size[0])))
                sx = W / 2 + (lx - cx) * W * z
                sy = H / 2 + (ly - cy) * H * z
                spr = pic.resize((lw, lh), Image.BICUBIC).convert("RGBA")
                if L.opacity < 1:
                    spr.putalpha(spr.getchannel("A").point(lambda v: int(v * L.opacity)))
                out.paste(spr, (int(round(sx - lw / 2)), int(round(sy - lh / 2))), spr)
        return np.array(out)


def _even(x):
    return max(2, int(round(x / 2)) * 2)


def encode(shots, out, ffmpeg="ffmpeg", fps=30, crossfade=0.0, audio=None, overlay=None, crf=20, maxrate="8M",
           draft=False):
    """Render the shots back to back into an H.264 MP4 that plays everywhere (yuv420p, +faststart).
    crossfade: seconds each cut dissolves over (the film gets that much shorter per cut).
    overlay(frame, t): called with each finished frame (H x W x 3 uint8, always the full size) and its time in the
    film, returns the frame -- subtitles, titles, a logo. audio: a sound file muxed in, padded or cut to the picture.
    maxrate caps the bitrate (8 Mbit/s: a 30-second film stays under about 30 MB, which short-video platforms and
    chat apps take without crushing it again). Grain or noise added to every frame makes every frame different and
    fills the cap: the size holds, the noise costs sharpness. maxrate=None for a master file that will be edited on.
    draft=True: a quick look at half size and 12 frames a second, scaled back to full size before overlay (titles
    drawn for the full frame land where they will be) and encoded fast -- about a quarter of the time of the real one.
    Adjust with drafts, check them with video_check.py (it measures motion the same way), render the real one once.
    Prints one line, ENCODED {...}: length, size in MB, average Mbit/s. Returns the film's length in seconds."""
    W, H = shots[0].size
    if W % 2 or H % 2:
        raise ValueError(f"{W}x{H}: H.264 in yuv420p needs an even width and height (1080x1920, 1920x1080, 1080x1080)")
    if any(tuple(s.size) != (W, H) for s in shots):
        raise ValueError("every shot needs the same size: " + ", ".join(f"{s.size[0]}x{s.size[1]}" for s in shots))
    if draft:
        # 同一批图层、同一个机位，半尺寸、每秒 12 帧现算（video_check 按每秒 8 帧量，12 帧够它量）；图层按尺寸各缓存一份底图。
        # 11-17 实测 21 秒四个镜头、每帧叠颗粒：整片 70～99 秒、15 帧的预览 27 秒——省不下来的是整幅叠字幕 / 颗粒那一步
        fps = 12
        shots = [Shot((_even(W * 0.5), _even(H * 0.5)), s.seconds, s.layers, s.camera, fps=fps) for s in shots]
    cmd = [ffmpeg, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "-"]
    if audio:
        # apad + shortest: music shorter than the film is padded with silence instead of cutting the picture short
        cmd += ["-i", audio, "-map", "0:v", "-map", "1:a", "-af", "apad", "-c:a", "aac", "-b:a", "192k", "-shortest"]
    if draft:
        cmd += ["-c:v", "libx264", "-crf", "28", "-preset", "ultrafast"]
    else:
        # 11-17 重跑：模型给每帧加胶片颗粒、crf 18 不封顶，31 秒成片 98MB（基线 32MB）；封顶以后同一片子 8 Mbit/s 以内
        cmd += ["-c:v", "libx264", "-crf", str(crf), "-preset", "medium"]
        if maxrate:
            bits = float(str(maxrate).rstrip("Mm")) * 1e6 if str(maxrate)[-1:] in "Mm" else float(maxrate)
            cmd += ["-maxrate", str(int(bits)), "-bufsize", str(int(bits * 2))]
    cmd += ["-pix_fmt", "yuv420p", "-movflags", "+faststart", out]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    xf = int(round(crossfade * fps))
    written = 0
    pending = None                                   # the previous shot's last xf frames, to dissolve from

    def full(f):
        if f.shape[1] == W and f.shape[0] == H:
            return f
        return np.asarray(Image.fromarray(f).resize((W, H), Image.BILINEAR))

    try:
        for k, s in enumerate(shots):
            n = s.count
            last = k == len(shots) - 1
            hold = 0 if last else min(xf, n // 2)
            for i in range(n - hold):
                f = s.frame(i)
                if pending is not None and i < len(pending):
                    a = (i + 1) / (len(pending) + 1)
                    f = (pending[i].astype(np.float32) * (1 - a) + f.astype(np.float32) * a).astype(np.uint8)
                f = full(f)
                if overlay is not None:
                    f = overlay(f, written / fps)
                try:
                    proc.stdin.write(np.ascontiguousarray(f, dtype=np.uint8).tobytes())
                except BrokenPipeError:
                    break
                written += 1
            else:
                pending = [s.frame(i) for i in range(n - hold, n)] if hold else None
                continue
            break
    finally:
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass
    if proc.wait() != 0:
        raise RuntimeError(f"ffmpeg stopped after {written} frames (its message is printed above): " + " ".join(cmd))
    seconds = written / fps
    size = os.path.getsize(out)
    print("ENCODED " + json.dumps({"file": out, "seconds": round(seconds, 2), "size": f"{W}x{H}", "fps": fps,
                                   "mb": round(size / 1e6, 1), "mbps": round(size * 8 / max(seconds, 1e-6) / 1e6, 1),
                                   "draft": bool(draft)}, ensure_ascii=False), flush=True)
    return seconds

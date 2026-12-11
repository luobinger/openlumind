"""What moves in a sequence of frames, per shot, measured -- for a model that only gets the text of an image.

Shared by video_check.py (a rendered video) and frames.py --motion (a page's animation). Frames come in grey, about 256 px
wide, 8 per second. Each pair of frames a quarter second apart is compared:

  1. the camera's own move (pan + zoom about the centre): every 32 px cell's shift (phase correlation) and every pair of
     cells proposes one, the best few are tried on the pixels, the one that leaves least changed wins ("not moving" keeps
     near-ties), then it is refined on its cells' pixels (Gauss-Newton, brightness in the same solve);
  2. a brightness change the whole picture shares (a fade, light coming up) is taken out;
  3. what still differs is the picture's own motion: an 8 px block counts as changed when 5 % of its pixels moved by more
     than 5 % grey.

Pairs where a quarter of the picture changes even after that, in a burst over calmer pictures, are cuts and dissolves;
they split the video into shots. Per shot:
    camera   pan in % of the frame width per second (and which way), zoom in % per second (+ is pushing in)
    moving   share of the picture that keeps moving (a block changed in at least a quarter of the shot's pairs)
    still    share that basically never moves (changed in fewer than 1 in 20 pairs)
    speed    how fast something crosses the frame, % width per second -- the lower of two measures that fail in opposite
             places (see span_report): cells' own shifts, and the order in which blocks start changing
    regions  moving and still per ninth of the frame, in REGION_NAMES order (左上 … 右下)
and three kinds of motion -- the camera moves; something crosses the frame; a large part of the picture keeps moving.
Video-model footage has all three almost every second. A shot with fewer than two is reported.

Why measure instead of looking: a model that only receives OCR text cannot see that its 10-second shot moved one small
figure and nothing else. 10-22 the promo film (life.mp4, deepseek) shipped nine shots like that, and 晴天.mp4 was 45 s of
grass swaying in place under a locked camera; the owner's words were 「不能完全动起来」.

Calibration, 10-22 (frames at 256 px, 8 fps; the thresholds below sit between these):
    reference clips that move the way a good code animation does --
      parallax side-scroller   camera 8 %W/s (the nearest layer), speed 2.5, moving 41 %       -> 3 of 3
      push-in + walker         camera 0.9 %W/s + zoom 1.7 %/s, speed 3.5, moving 31 %             -> 3 of 3
      motion graphics          camera 0, speed 5.4, moving 23 %                                   -> 2 of 3
    and ones that do not --
      0.4 %/s zoom on a still  nothing over the lines (zoom 0.44)                                 -> 0
      static title card        nothing, 100 % still                                               -> 0
      晴天.mp4                  camera 0.03, speed 0.4, moving 63 % (grass in place)               -> 1
      life.mp4, 9 shots        camera ≤ 0.2 %W/s, zoom 0–0.75 %/s, speed ≤ 0.3 except the last shot (a walker,
                               5.2), moving ≤ 4 %, still 88–97 %                                   -> 0 or 1 each
    test scenes with known motion (test/fixtures/motion_cases.py): a 2 %W/s pan reads 2.00, a 1.5 %/s zoom 1.49, a
    5 %W/s walker 4.8; blades swaying in place, falling specks, a fade from black and a caption fading in read no speed.
    Without the pixel refinement a 1 %/s zoom read 0.46 (phase correlation locks to whole pixels); fitted by plain least
    squares over all cells, falling leaves in the push-in turned a 0.9 %W/s pan into 3.3 and a 1.8 %/s zoom into 0.5.

Cannot see: something crossing faster than about 12 % of the width per second (more than a quarter of a cell per quarter
second -- it shows as changed blocks, not as speed), or crossing through a part of the picture that is busy anyway (a
figure walking through swaying grass); motion inside a flat colour (only edges change); anything between samples.
"""
import warnings

import numpy as np

CELL = 32             # px: cells for shifts; phase correlation needs texture and sees shifts up to half a cell
BLOCK = 8             # px: blocks for where things change
GAP = 2               # pairs are (frame i, frame i + GAP): a quarter second at 8 fps
PIX = 0.05            # grey difference (0..1) that counts as a pixel changing
BLOCK_SHARE = 0.05    # share of a block's pixels that must change for the block to count
CUT = 0.25            # share of pixels changed after the camera and the light are taken out: a cut or a dissolve
TAU = 0.3             # px: a cell agrees with a camera candidate within this (or 15 % of the candidate's shift there)
KEEPS_MOVING = 0.25   # a block "keeps moving" when it changed in at least this share of the shot's pairs
NEVER = 0.05          # … and "basically never moves" below this share
OWN_MIN = 6           # pairs a cell must have moved on its own in (agreeing with the next pair) before its speed counts
SAME = 0.4            # % width (1 px at 256): two neighbouring pairs' shifts this close (or within 30 %) agree
REACH = 3             # blocks: neighbourhood whose change times must line up for something to count as crossing
CAMERA_MOVES = 0.5    # % width/s pan or % /s zoom
TRAVELS = 2.0         # % width/s
WIDE = 15             # % of the picture keeps moving
MIN_SHOT = 1.0        # s: shorter pieces between cuts are not shots
JUDGED = 2.0          # s: shorter shots are described, not judged (a one-second beat may well hold still)

REGION_NAMES = ("左上", "上中", "右上", "左中", "正中", "右中", "左下", "下中", "右下")   # regions lists are in this order


def _cells(img, gh, gw, cs=CELL):
    return img[: gh * cs, : gw * cs].reshape(gh, cs, gw, cs).transpose(0, 2, 1, 3)


def _shifts(a, b):
    """Per cell: shift of b against a (px), the correlation peak (how sure), the texture (std of grey), and the whole
    correlation surface (for _unique)."""
    gh, gw = a.shape[0] // CELL, a.shape[1] // CELL
    A, B = _cells(a, gh, gw), _cells(b, gh, gw)
    tex = np.minimum(A.std(axis=(2, 3)), B.std(axis=(2, 3)))
    win = np.outer(np.hanning(CELL), np.hanning(CELL)).astype(np.float32)
    A = (A - A.mean(axis=(2, 3), keepdims=True)) * win
    B = (B - B.mean(axis=(2, 3), keepdims=True)) * win
    R = np.fft.fft2(B) * np.conj(np.fft.fft2(A))
    R /= np.abs(R) + 1e-9
    surf = np.fft.ifft2(R).real
    flat = surf.reshape(gh, gw, -1)
    peak = flat.max(-1)
    dy, dx = np.unravel_index(flat.argmax(-1), (CELL, CELL))
    gy, gx = np.indices((gh, gw))

    def refine(d, lo, hi):   # parabola through the peak and its neighbours; only a starting point (see _refine)
        den = lo - 2 * peak + hi
        ok = np.abs(den) > 1e-9
        return d + np.where(ok, 0.5 * (lo - hi) / np.where(ok, den, 1.0), 0.0)

    fy = refine(dy.astype(np.float32), surf[gy, gx, (dy - 1) % CELL, dx], surf[gy, gx, (dy + 1) % CELL, dx])
    fx = refine(dx.astype(np.float32), surf[gy, gx, dy, (dx - 1) % CELL], surf[gy, gx, dy, (dx + 1) % CELL])
    return np.where(fx > CELL / 2, fx - CELL, fx), np.where(fy > CELL / 2, fy - CELL, fy), peak, tex, surf


def _unique(surf, fx, fy, peak, bx, by):
    """Cells whose shift is the only one that fits: no other peak of the correlation reaches 60 % of it, once the peak
    where the background sits (the camera's shift there, bx, by) is set aside -- a figure over a still backdrop has two
    honest peaks. Rows of blades, stripes and lines fit a shift plus any whole number of their spacing."""
    gh, gw = fx.shape
    yy, xx = np.indices((CELL, CELL))

    def away(cx, cy):   # farther than one pixel from (cx, cy) on the wrapped surface
        ddx = np.abs((xx[None, None] - np.rint(cx)[..., None, None] + CELL / 2) % CELL - CELL / 2)
        ddy = np.abs((yy[None, None] - np.rint(cy)[..., None, None] + CELL / 2) % CELL - CELL / 2)
        return (ddx > 1) | (ddy > 1)

    rest = np.where(away(fx, fy) & away(bx, by), surf, -1.0).reshape(gh, gw, -1).max(-1)
    return rest < 0.6 * peak


def _centres(gh, gw):
    py, px = np.indices((gh, gw)).astype(np.float32)
    return (px + 0.5) * CELL - gw * CELL / 2, (py + 0.5) * CELL - gh * CELL / 2


def _camera(fx, fy, ok, px, py, keep=3):
    """Candidate camera moves as (tx, ty, k, cells that agree), "not moving" first -- shift ≈ t + k·(position − centre).

    Least squares over all cells is what the first version did; a scene's own motion pulls it anywhere (the push-in's
    leaves: 0.9 → 3.3 %W/s). Here every cell and every pair of cells proposes a move and each proposal counts the cells
    that agree with it; a moving one must be agreed with in at least three of the nine regions (one big moving object is
    not the camera). The best few that do not share their cells are refitted and handed back; analyze() lets the pixels
    choose among them (see there)."""
    gh, gw = fx.shape
    idx = np.flatnonzero(ok.ravel())
    if len(idx) < 4:
        return []
    X, Y, Fx, Fy = px.ravel()[idx], py.ravel()[idx], fx.ravel()[idx], fy.ravel()[idx]
    ry, rx = np.indices((gh, gw))
    region = np.minimum(2, ry.ravel()[idx] * 3 // gh) * 3 + np.minimum(2, rx.ravel()[idx] * 3 // gw)
    i, j = np.triu_indices(len(idx), 1)
    dx, dy = X[j] - X[i], Y[j] - Y[i]
    k = (dx * (Fx[j] - Fx[i]) + dy * (Fy[j] - Fy[i])) / np.maximum(dx * dx + dy * dy, 1e-9)
    tx = (Fx[i] + Fx[j] - k * (X[i] + X[j])) / 2
    ty = (Fy[i] + Fy[j] - k * (Y[i] + Y[j])) / 2
    H = np.concatenate([np.zeros((1, 3)), np.stack([Fx, Fy, np.zeros_like(Fx)], 1), np.stack([tx, ty, k], 1)])
    ex, ey = H[:, :1] + H[:, 2:] * X[None], H[:, 1:2] + H[:, 2:] * Y[None]
    agree = np.hypot(Fx[None] - ex, Fy[None] - ey) <= np.maximum(TAU, 0.15 * np.hypot(ex, ey))
    score = agree.sum(1).astype(float)
    spread = ((agree.astype(np.float32) @ np.eye(9, dtype=np.float32)[region]) > 0).sum(1)
    score[1:] = np.where(spread[1:] >= 3, score[1:], -1)
    picked, taken = [0], agree[0].copy()
    for h in np.argsort(-score[1:], kind="stable") + 1:
        if len(picked) > keep or score[h] < 4:
            break
        if (agree[h] & ~taken).sum() >= 0.5 * agree[h].sum():   # a different group of cells, not the same one again
            picked.append(int(h))
            taken |= agree[h]
    out = []
    for h in picked:
        use = agree[h]
        n = int(use.sum())
        if n < 4:
            continue
        A = np.zeros((2 * n, 3))
        A[:n, 0] = 1
        A[:n, 2] = X[use]
        A[n:, 1] = 1
        A[n:, 2] = Y[use]
        t, *_ = np.linalg.lstsq(A, np.concatenate([Fx[use], Fy[use]]), rcond=None)
        cells = np.zeros((gh, gw), bool)
        cells.ravel()[idx[use]] = True
        out.append((float(t[0]), float(t[1]), float(t[2]), cells, h == 0))
    return out


def _warp(a, tx, ty, k, grid):
    """a moved by the camera (bilinear), and where that is defined."""
    h, w = a.shape
    yy, xx = grid
    sx = (xx - w / 2 - tx) / (1 + k) + w / 2
    sy = (yy - h / 2 - ty) / (1 + k) + h / 2
    x0 = np.clip(np.floor(sx).astype(np.int32), 0, w - 2)
    y0 = np.clip(np.floor(sy).astype(np.int32), 0, h - 2)
    ax, ay = np.clip(sx - x0, 0, 1), np.clip(sy - y0, 0, 1)
    out = (a[y0, x0] * (1 - ax) * (1 - ay) + a[y0, x0 + 1] * ax * (1 - ay)
           + a[y0 + 1, x0] * (1 - ax) * ay + a[y0 + 1, x0 + 1] * ax * ay)
    return out, (sx >= 0) & (sx <= w - 1) & (sy >= 0) & (sy <= h - 1)


def _refine(a, b, tx, ty, k, cells, grid, iters=3):
    """Gauss-Newton on the pixels of the agreeing cells, for the camera and the brightness together (b ≈ g·warped a + o).
    Phase correlation alone locks shifts to whole pixels: known zooms of 0.3 / 0.6 / 1.0 %/s read 0.12 / 0.24 / 0.46;
    refined 0.34 / 0.68 / 1.10. Brightness has to be in the same solve: refined for the camera alone, the promo's closing
    fade to black read as a 15–30 %/s zoom-out (darkening along edges looks like the picture shrinking)."""
    h, w = a.shape
    gh, gw = cells.shape
    sel = np.zeros((h, w), bool)
    sel[: gh * CELL, : gw * CELL] = np.repeat(np.repeat(cells, CELL, 0), CELL, 1)
    X, Y = grid[1] - w / 2, grid[0] - h / 2
    g, o = None, 0.0
    for _ in range(iters):
        aw, valid = _warp(a, tx, ty, k, grid)
        if g is None:   # start from the brightness change, or a fade leaves every pixel "far off" below
            s, d0 = aw[sel & valid], b[sel & valid]
            g, o = (np.polyfit(s, d0, 1) if s.size >= 200 and s.std() >= 0.01 else (1.0, 0.0))
        gy, gx = np.gradient(aw)
        r = b - (g * aw + o)
        m = sel & valid & (np.abs(r) < 0.15)   # pixels far off belong to something moving on its own
        if m.sum() < 200:
            break
        gxm, gym = g * gx[m], g * gy[m]
        J = np.stack([gxm, gym, (gxm * (X[m] - tx) + gym * (Y[m] - ty)) / (1 + k), -aw[m], -np.ones(int(m.sum()))], 1)
        A = J.T @ J
        if np.linalg.cond(A) > 1e10:
            break
        d = np.linalg.solve(A, -(J.T @ r[m]))
        # J here is −∂(prediction)/∂(tx, ty, k, g, o), so the step that brings the prediction onto b is +d. Written as −d
        # (10-22, first try) a known 0.3 %W/s pan read +1.34, the wrong way round.
        tx, ty, k, g, o = tx + d[0], ty + d[1], k + d[2], g + d[3], o + d[4]
        if abs(d[0]) + abs(d[1]) < 0.005 and abs(d[2]) < 1e-5:
            break
    return float(tx), float(ty), float(k)


QUANTILES = (10, 30, 50, 70, 90)


def _light(moved, b, valid):
    """Take out a brightness change the whole picture shares (a fade, light coming up): without it the promo's fade from
    black ran into its first shot and every block there counted as having moved.

    Fitted between the two frames' brightness percentiles, not pixel to pixel: on a flat background the only pixels that
    vary are the ones that change, and a pixel-to-pixel fit explains them away -- 10-22 a caption fading in over a plain
    page measured 0 % changed. A change in under a tenth of the picture does not move the 10–90 % percentiles."""
    s, d = moved[valid], b[valid]
    if s.size < 100:
        return moved
    qs, qd = np.percentile(s, QUANTILES), np.percentile(d, QUANTILES)
    if qs[-1] - qs[0] < 0.02:   # (nearly) one flat colour: only an offset can be told apart
        return moved + float(qd[2] - qs[2])
    g, o = np.polyfit(qs, qd, 1)
    return g * moved + o


def analyze(frames, fps):
    """frames: an iterable of (h, w) grey arrays (0..1), about 256 px wide, sampled at fps. One record per pair (i, i + GAP),
    kept small (block masks and cell shifts, no pixels) so a ten-minute film can stream through."""
    out, buf, geo = [], [], None
    dt = GAP / fps
    for n, f in enumerate(frames):
        buf.append(np.asarray(f, dtype=np.float32))
        if len(buf) > GAP + 1:
            buf.pop(0)
        if len(buf) < GAP + 1:
            continue
        a, b = buf[0], buf[-1]
        h, w = a.shape
        gh, gw = h // CELL, w // CELL
        if gh < 2 or gw < 2:
            return []
        if geo is None:
            geo = (_centres(gh, gw), np.indices((h, w)).astype(np.float32))
        (px, py), grid = geo
        with np.errstate(all="ignore"), warnings.catch_warnings():
            warnings.simplefilter("ignore")
            fx, fy, peak, tex, surf = _shifts(a, b)
            ok = (peak > 0.12) & (tex > 0.012)
            tx = ty = k = 0.0
            cands = _camera(fx, fy, ok, px, py)
            if cands:
                # Cells vote on shifts only; the pixels decide. Snow or dust over a soft sky gives many cells whose only
                # texture is the specks, and they outvote the ground (10-22 test: a 6.6 %W/s "pan" that was falling
                # specks). The move that leaves the fewest pixels changed is the camera; "not moving" keeps any near-tie
                # -- over a flat background only the moving shapes have texture, and they must not become the camera
                # (the motion-graphics reference read a 2–4 %W/s pan that was not there).
                left = []
                for c in cands:
                    moved, valid = _warp(a, c[0], c[1], c[2], grid)
                    left.append(float(((np.abs(b - moved) > PIX) & valid).sum()) / max(1, int(valid.sum())))
                pick = int(np.argmin(left))
                if cands[0][4] and left[0] <= 1.1 * left[pick] + 0.002:
                    pick = 0
                tx, ty, k, agree, _ = cands[pick]
                tx, ty, k = _refine(a, b, tx, ty, k, agree, grid)
            moved, valid = _warp(a, tx, ty, k, grid)
            moved = _light(moved, b, valid)
        H, W = gh * CELL, gw * CELL
        mask = ((np.abs(b - moved) > PIX) & valid)[:H, :W]
        blocks = mask.reshape(H // BLOCK, BLOCK, W // BLOCK, BLOCK).mean(axis=(1, 3)) >= BLOCK_SHARE
        changed_cell = _cells(mask.astype(np.float32), gh, gw).mean(axis=(2, 3))
        bx, by = tx + k * px, ty + k * py
        ox, oy = fx - bx, fy - by
        # A cell's own shift counts while its content visibly changes, when it is the one shift that fits, and up to a
        # quarter of the cell: further than that the window has cut most of the content away and the peak is a guess.
        own = ok & (changed_cell >= 0.05) & _unique(surf, fx, fy, peak, bx, by) & (np.hypot(ox, oy) <= CELL / 4)
        out.append({
            "t": round((n - GAP / 2) / fps, 3),
            "changed": float(mask.mean()),
            "blocks": blocks,
            "pan": (tx / dt / w * 100, ty / dt / w * 100),   # how the content slides, % width per second
            "zoom": k / dt * 100,                             # % per second, + is the picture growing
            "own": (np.where(own, ox, np.nan) / w * 100, np.where(own, oy, np.nan) / w * 100),   # % width per pair
            "dt": dt,
        })
    return out


def shots(ps, duration):
    """(shots, transitions) as (start, end) seconds. A transition is a run of pairs where more than CUT of the picture
    changes after the camera and the light are taken out, standing out from the second around it, widened over its tails:
    a dissolve's first and last pairs change less than that and still are not motion inside a shot (10-22 they took the
    promo's still share from 93 to 45 %)."""
    if not ps:
        return ([(0.0, round(duration, 2))] if duration >= MIN_SHOT else []), []
    ch = np.array([p["changed"] for p in ps])
    cut = ch > CUT
    # A busy shot -- heavy rain, dense grass in the wind, a camera move over lots of detail -- changes that much all the
    # time; a cut or a dissolve is a short burst over calmer pictures on both sides. Without this, a test scene with grass
    # swaying over 60 % of the frame was one long "transition" and never judged.
    per_s = max(1, int(round(GAP / ps[0]["dt"])))
    i = 0
    while i < len(ps):
        if not cut[i]:
            i += 1
            continue
        j = i
        while j + 1 < len(ps) and cut[j + 1]:
            j += 1
        around = np.concatenate([ch[max(0, i - per_s): i], ch[j + 1: j + 1 + per_s]])
        if j - i + 1 > 3 * per_s or (around.size and float(np.median(around)) >= 0.5 * float(ch[i: j + 1].max())):
            cut[i: j + 1] = False
        i = j + 1
    if cut.any():
        low = max(0.1, 3 * float(np.median(ch[~cut]))) if (~cut).any() else 0.1
        for i in np.flatnonzero(cut.copy()):
            for step in (-1, 1):
                j = i + step
                while 0 <= j < len(ps) and not cut[j] and ch[j] > low:
                    cut[j] = True
                    j += step
    for p, c in zip(ps, cut):
        p["cut"] = bool(c)
    half = ps[0]["dt"] / 2
    spans, trans, i = [], [], 0
    while i < len(ps):
        j = i
        while j + 1 < len(ps) and cut[j + 1] == cut[i]:
            j += 1
        a = 0.0 if i == 0 else ps[i]["t"]
        b = duration if j == len(ps) - 1 else ps[j]["t"] + half
        (trans if cut[i] else spans).append((round(a, 2), round(min(b, duration), 2)))
        i = j + 1
    return [s for s in spans if s[1] - s[0] >= MIN_SHOT], trans


def _own_speed(sel, dt):
    """How fast content moves on its own, % width per second, from each cell's own shifts (the camera taken out): a shift
    counts when the next pair saw about the same; per cell the mean of those (a sway's +v and −v cancel, a walker's add
    up); the second-fastest cell, so one bad cell cannot make a shot look alive."""
    ox = np.stack([p["own"][0] for p in sel])
    oy = np.stack([p["own"][1] for p in sel])
    steady = np.zeros(ox.shape, bool)
    if len(sel) > 1:
        with np.errstate(invalid="ignore"):
            near = np.hypot(ox[1:] - ox[:-1], oy[1:] - oy[:-1]) <= np.maximum(SAME, 0.3 * np.hypot(ox[:-1], oy[:-1]))
        steady[:-1] |= near
        steady[1:] |= near
    ox, oy = np.where(steady, ox, np.nan), np.where(steady, oy, np.nan)
    counted = np.sum(~np.isnan(ox), axis=0)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)   # cells that never moved on their own: all-NaN
        mx, my = np.nanmean(ox, axis=0), np.nanmean(oy, axis=0)
    speed = np.where(counted >= OWN_MIN, np.hypot(np.nan_to_num(mx), np.nan_to_num(my)) / dt, 0.0)
    ranked = np.sort(speed.ravel())[::-1]
    return float(ranked[1]) if len(ranked) > 1 else 0.0


def _crossing(blocks, step):
    """How fast things cross the frame, % of the width per second, from when each block's change happens: something
    crossing lights up the blocks along its path one after another, so within a few blocks of each other the moment a
    block is busiest rises steadily in one direction, and how steeply gives the speed. Something moving in place -- grass,
    a flag, a swaying figure -- keeps the same blocks busy all shot long; a caption fading in lights its blocks at once."""
    act = np.stack(blocks).astype(np.float32)          # (pairs, rows, cols), in time order
    pairs, rows, cols = act.shape
    if pairs < 8:
        return 0.0
    t = np.arange(pairs, dtype=np.float32) * step
    n = act.sum(0)
    when = (act * t[:, None, None]).sum(0) / np.maximum(n, 1)
    spread = np.sqrt((act * (t[:, None, None] - when) ** 2).sum(0) / np.maximum(n, 1))
    # Busy for a while, not all the time, and in one stretch rather than at scattered moments.
    passing = (n >= 3) & (n <= 0.6 * pairs) & (spread <= max(0.75, 0.2 * pairs * step))
    speeds = []
    for y, x in zip(*np.nonzero(passing)):
        y0, x0 = max(0, y - REACH), max(0, x - REACH)
        near = passing[y0: y + REACH + 1, x0: x + REACH + 1]
        if near.sum() < 6:
            continue
        yy, xx = np.nonzero(near)
        tw = when[y0: y + REACH + 1, x0: x + REACH + 1][near]
        if np.ptp(tw) < 0.5:   # all at once: something appearing, not crossing
            continue
        A = np.stack([xx + x0 - x, yy + y0 - y, np.ones(len(xx))], 1).astype(np.float64)
        coef, *_ = np.linalg.lstsq(A, tw, rcond=None)
        fit = 1 - float(((tw - A @ coef) ** 2).sum()) / max(float(((tw - tw.mean()) ** 2).sum()), 1e-12)
        slope = float(np.hypot(coef[0], coef[1]))   # seconds per block
        if fit >= 0.6 and slope > 1e-6:
            speeds.append(100 / cols / slope)
    return float(np.percentile(speeds, 75)) if len(speeds) >= 4 else 0.0


def _trimmed(v, cut=0.1):
    v = np.sort(np.asarray(v, dtype=np.float64))
    k = int(len(v) * cut)
    return float(v[k: len(v) - k].mean()) if len(v) > 2 * k else float(v.mean())


def _direction(vx, vy):
    """Which way the camera goes (the content slides the other way)."""
    horiz = "向右" if vx < 0 else "向左"
    vert = "向下" if vy < 0 else "向上"
    if abs(vx) >= 2 * abs(vy):
        return horiz
    if abs(vy) >= 2 * abs(vx):
        return vert
    return horiz + vert[1:]


def span_report(ps, t0, t1):
    """Motion facts for the pairs inside [t0, t1] (cuts and dissolves left out), or None when there are none."""
    sel = [p for p in ps if t0 <= p["t"] <= t1 and not p.get("cut")]
    if not sel:
        return None
    dt = sel[0]["dt"]
    share = np.mean([p["blocks"] for p in sel], axis=0)
    moving, never = share >= KEEPS_MOVING, share < NEVER
    # Averaged over the shot, trimmed: a few pairs at a scene's edge do not count, and a quantised (jerky) zoom averages
    # to its real rate where the median lands on one of its steps (the 0.4 %/s reference: median 0.74).
    vx, vy = _trimmed([p["pan"][0] for p in sel]), _trimmed([p["pan"][1] for p in sel])
    zoom = _trimmed([p["zoom"] for p in sel])
    # Two measures that go wrong in opposite places, and a shot travels only as fast as both agree on (the lower one).
    # Per-cell shifts are fooled by lines: blades and strokes fit any shift along their length, so blades swaying in place
    # read 3–14 %W/s (10-22 test scene) while change timing reads 0. Change timing is fooled by things revealed in a
    # sweep: the promo's captions and 晴天's lyrics came in letter by letter and read 2–14 %W/s, while their cells' own
    # shifts read under 0.5. A walker shows in both (the promo's last shot: 6.8 and 5.2).
    speed = min(_own_speed(sel, dt), _crossing([p["blocks"] for p in sel], dt / GAP))
    h, w = share.shape
    ninths = [(slice(ry * h // 3, (ry + 1) * h // 3), slice(rx * w // 3, (rx + 1) * w // 3)) for ry in range(3) for rx in range(3)]
    regions = {key: [round(float(m[ys, xs].mean()) * 100) for ys, xs in ninths] for key, m in (("moving", moving), ("still", never))}
    pan = float(np.hypot(vx, vy))
    r = {
        "from": round(t0, 2), "to": round(t1, 2),
        "pan": round(pan, 2), "pan_dir": _direction(vx, vy) if pan >= 0.05 else "", "zoom": round(zoom, 2),
        "moving": round(float(moving.mean()) * 100), "still": round(float(never.mean()) * 100),
        "speed": round(speed, 1), "regions": regions,
    }
    r["kinds"] = kinds(r)
    return r


def kinds(r):
    """Which of the three kinds of motion a shot has."""
    have = []
    if r["pan"] >= CAMERA_MOVES or abs(r["zoom"]) >= CAMERA_MOVES:
        have.append("camera")
    if r["speed"] >= TRAVELS:
        have.append("travel")
    if r["moving"] >= WIDE:
        have.append("wide")
    return have


def _camera_words(r):
    parts = []
    if r["pan"] >= 0.1:
        parts.append(f"{r['pan_dir']}平移 {r['pan']}%宽/秒")
    if abs(r["zoom"]) >= 0.1:
        parts.append(f"{'推近' if r['zoom'] > 0 else '拉远'} {abs(r['zoom'])}%/秒")
    if "camera" in r["kinds"]:
        return "镜头" + "、".join(parts)
    return f"镜头基本不动（{'、'.join(parts)}）" if parts else "镜头不动"


def where(r, key="moving", at_least=10, top=3):
    hits = sorted((v, n) for n, v in zip(REGION_NAMES, r["regions"][key]) if v >= at_least)[::-1][:top]
    return "、".join(f"{n} {v}%" for v, n in hits)


def describe(r):
    """One line of facts for a shot."""
    mv = where(r)
    return (f"{_camera_words(r)} · 一直在动的画面 {r['moving']}%{f'（{mv}）' if mv else ''} · 基本没动过的 {r['still']}%"
            f" · 画面里的东西最快每秒走 {r['speed']}% 画面宽")


KIND_WORDS = {"camera": "镜头在动", "travel": "有东西走过画面", "wide": "大片画面在原地动"}

# Said once under the problems, not once per shot: the promo's nine shots would repeat it nine times.
ADVICE = ("动得太少的镜头怎么补（三样里至少两样，视频模型拍出来的镜头三样都有）：镜头推近 / 拉远 / 平移 / 跟着主体走，每秒 1～3%；"
          "主体走、跑、飞、被风带过去，一个镜头里横移 20～40% 画面宽；前景、中景、背景分层用不同速度动，再铺满画面的环境运动"
          "（云、水、草、雨雪、粒子、光影）。改完重新量，看这几个数到了没有。")


def problem(r, style="cinematic"):
    """None when the shot has two or more kinds of motion (or is too short to judge); otherwise which kinds are missing,
    each with its number and the line it has to reach.

    `style="product"` is for clean Apple/Linear-grade 3D UI & typography product films where sleek negative space is
    deliberate rather than a frozen painting: a deliberate camera push/pan paired with focal UI interaction (`moving >= 3%`
    or cursor/element travel `speed >= 0.8`), or crisp kinetic typography + UI state change (`moving >= 8%` and `speed >= 1.2`),
    passes without forcing fake leaves or snow over a clean product interface."""
    have = r["kinds"]
    if len(have) >= 2 or r["to"] - r["from"] < JUDGED:
        return None
    if style == "product":
        if "camera" in have and (r["moving"] >= 3 or r["speed"] >= 0.8 or abs(r["zoom"]) >= 1.2):
            return None
        if r["moving"] >= 8 and (r["speed"] >= 1.2 or r["pan"] >= 0.25 or abs(r["zoom"]) >= 0.35):
            return None
    lacking = []
    if "camera" not in have:
        lacking.append(f"镜头不动（平移、推拉都不到每秒 {CAMERA_MOVES}%）")
    if "travel" not in have:
        lacking.append(f"没有东西走过画面（最快的每秒走 {r['speed']}% 画面宽，不到 {TRAVELS:g}%）")
    if "wide" not in have:
        lacking.append(f"一直在动的只有 {r['moving']}% 的画面（不到 {WIDE}%）")
    head = "几乎没动" if not have else f"只有一种运动（{KIND_WORDS[have[0]]}）"
    return f"{head}：" + "；".join(lacking) + "。"

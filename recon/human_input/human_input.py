"""Port of mdo v0.14.7 `human_input.rs` — deterministic human-like input synthesis.

SplitMix64 Rng (reproducible per seed), move_steps, ease-in-out path with
perpendicular arc + jitter landing exactly on target, step/hold delays, and
per-keystroke cadence (longer after space/punct/newline, occasional think-pause).
This is the primitive behind `browser_human`.

Verify: python test_human_input.py  (replays the Rust #[test] suite)
"""
from __future__ import annotations
import math

M = (1 << 64) - 1


class Rng:
    def __init__(self, seed):
        self.s = (seed ^ 0x9E3779B97F4A7C15) & M

    def next_u64(self):
        self.s = (self.s + 0x9E3779B97F4A7C15) & M
        z = self.s
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & M
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & M
        return z ^ (z >> 31)

    def unit(self):
        return (self.next_u64() >> 11) / float(1 << 53)

    def range(self, lo, hi):
        return lo + (hi - lo) * self.unit()

    def coin(self):
        return (self.next_u64() & 1) == 1


def _round(x):
    return int(math.floor(x + 0.5)) if x >= 0 else -int(math.floor(-x + 0.5))


def move_steps(dist):
    n = _round(dist / 12.0)
    return max(6, min(48, n))


def ease_in_out(t):
    if t < 0.5:
        return 4.0 * t * t * t
    u = -2.0 * t + 2.0
    return 1.0 - u * u * u / 2.0


def ease_path(frm, to, seed):
    dx = to[0] - frm[0]; dy = to[1] - frm[1]
    dist = math.hypot(dx, dy)
    steps = move_steps(dist)
    rng = Rng(seed)
    arc = min(dist * 0.08, 40.0) * rng.range(0.4, 1.0) * (1.0 if rng.coin() else -1.0)
    if dist > 1e-6:
        nx, ny = -dy / dist, dx / dist
    else:
        nx, ny = 0.0, 0.0
    out = []
    for i in range(1, steps + 1):
        t = i / steps
        e = ease_in_out(t)
        bx = frm[0] + dx * e; by = frm[1] + dy * e
        a = arc * math.sin(math.pi * t)
        jx = rng.range(-0.6, 0.6); jy = rng.range(-0.6, 0.6)
        out.append((bx + nx * a + jx, by + ny * a + jy))
    if out:
        out[-1] = to
    return out


def move_step_delay_ms(seed):
    return _round(Rng(seed).range(4.0, 12.0))


def press_hold_ms(seed):
    return _round(Rng(seed).range(55.0, 120.0))


_PUNCT = ".,!?;:，。！？；：、"


def keystroke_delays(text, seed):
    rng = Rng(seed)
    out = []
    prev = None
    for ch in text:
        d = rng.range(45.0, 110.0)
        if prev is not None:
            if prev == " " or prev in _PUNCT:
                d += rng.range(60.0, 160.0)
            if prev == "\n":
                d += rng.range(120.0, 280.0)
        if rng.unit() < 0.08:
            d += rng.range(140.0, 380.0)
        out.append(max(30, min(900, _round(d))))
        prev = ch
    return out

"""Batch reconstruction of hand-written / pure-logic T2 gap modules (batch 4).

Semantics inferred from module role + command surface (V1 static) + pure models
with tests. Not byte-verified against original.

Covers: tee(fanout), live_coalesce, chat_replay(slice), chat_mirror(roster),
vision_shrink(dims), update_prepare(version), login_codes(normalize),
core_zone(normalize root).

Verify: python test_gap_t2.py
"""
from __future__ import annotations
import os
import re


# ---- tee: fan a chunk out to multiple sinks ----
class Tee:
    def __init__(self, sinks):
        self.sinks = sinks

    def write(self, chunk):
        for s in self.sinks:
            s.append(chunk)
        return True


# ---- live_coalesce: merge deltas separated by <= window_ms ----
def coalesce(items, window_ms):
    out = []
    for t, text in items:
        if out and t - out[-1]["t1"] <= window_ms:
            out[-1]["text"] += text
            out[-1]["t1"] = t
        else:
            out.append({"t0": t, "t1": t, "text": text})
    return out


# ---- chat_replay: slice transcript events by sequence window [from,to) ----
def slice_events(events, from_seq, to_seq):
    return sorted([e for e in events if from_seq <= e["sequence"] < to_seq], key=lambda e: e["sequence"])


# ---- chat_mirror: roster mirror state ----
class MirrorState:
    def __init__(self):
        self.ids = []
        self.closed = []
        self.active_idx = 0

    def sync(self, ids, closed):
        self.ids = list(ids)
        self.closed = [c for c in closed if c in self.ids]
        self.active_idx = min(self.active_idx, max(0, len(self.ids) - 1))

    def set_active(self, idx):
        if 0 <= idx < len(self.ids):
            self.active_idx = idx

    def active(self):
        return self.ids[self.active_idx] if self.ids else None

    def to_roster(self, saved_at):
        return {"ids": list(self.ids), "activeIdx": self.active_idx,
                "closed": list(self.closed), "savedAt": saved_at}


# ---- vision_shrink: scale longest side down (no upscale) ----
def shrink_dims(w, h, max_side):
    if w <= 0 or h <= 0 or max_side <= 0:
        return (0, 0)
    longest = max(w, h)
    if longest <= max_side:
        return (w, h)
    scale = max_side / longest
    return (max(1, round(w * scale)), max(1, round(h * scale)))


# ---- update_prepare: version compare / needs update ----
def _vt(v):
    return tuple(int(x) for x in re.split(r"[.+-]", v.strip()) if x.isdigit())


def compare_versions(a, b):
    la, lb = _vt(a), _vt(b)
    n = max(len(la), len(lb))
    la = la + (0,) * (n - len(la)); lb = lb + (0,) * (n - len(lb))
    return (la > lb) - (la < lb)


def needs_update(current, latest):
    return compare_versions(latest, current) > 0


# ---- login_codes: normalize/validate one-time login code ----
def normalize_code(s):
    return re.sub(r"[\s\-]", "", s or "").upper()


def is_code(s):
    n = normalize_code(s)
    return 4 <= len(n) <= 12 and n.isalnum()


# ---- core_zone: normalize a root path ----
def normalize_root(path):
    p = os.path.normpath(os.path.expanduser(path or ""))
    return p

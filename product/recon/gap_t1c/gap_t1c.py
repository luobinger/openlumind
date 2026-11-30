"""Batch reconstruction of hand-written / pure-logic T1 gap modules (batch 3).

Semantics inferred from module role + command surface (V1 static) + pure state
models with tests. Not byte-verified against original.

Covers:
- session_registry: put/beat/list/remove + awakeUntil TTL prune; {sessionIds,awakeUntil} json.
- term_tree: terminal session tree (open/adopt/close, running ids, descendants).
- app_icons: content-addressed icon key/filename.

Verify: python test_gap_t1c.py
"""
from __future__ import annotations
import hashlib


# ---- session_registry ----
class SessionRegistry:
    def __init__(self):
        self.awake_until = {}  # sid -> expiry timestamp

    def put(self, sid, now, ttl=1800):
        self.awake_until[sid] = now + ttl

    def beat(self, sid, now, ttl=1800):
        self.awake_until[sid] = now + ttl

    def remove(self, sid):
        self.awake_until.pop(sid, None)

    def prune(self, now):
        for sid in [s for s, exp in self.awake_until.items() if exp <= now]:
            del self.awake_until[sid]

    def list(self, now):
        return sorted(sid for sid, exp in self.awake_until.items() if exp > now)

    def to_json(self):
        return {"sessionIds": sorted(self.awake_until), "awakeUntil": dict(self.awake_until)}

    @classmethod
    def from_json(cls, d):
        r = cls()
        r.awake_until = dict(d.get("awakeUntil", {}))
        return r


# ---- term_tree ----
class TermTree:
    def __init__(self):
        self.nodes = {}  # sid -> {parent, children:[], alive}

    def open(self, sid, parent=None):
        self.nodes[sid] = {"parent": parent, "children": [], "alive": True}
        if parent and parent in self.nodes:
            self.nodes[parent]["children"].append(sid)
        return sid

    def adopt(self, sid, parent):
        self.open(sid, parent=parent) if sid not in self.nodes else self._reparent(sid, parent)

    def _reparent(self, sid, parent):
        n = self.nodes[sid]
        old = n["parent"]
        if old and old in self.nodes and sid in self.nodes[old]["children"]:
            self.nodes[old]["children"].remove(sid)
        n["parent"] = parent
        if parent in self.nodes and sid not in self.nodes[parent]["children"]:
            self.nodes[parent]["children"].append(sid)

    def close(self, sid):
        n = self.nodes.get(sid)
        if not n:
            return
        n["alive"] = False
        p = n["parent"]
        if p and p in self.nodes and sid in self.nodes[p]["children"]:
            self.nodes[p]["children"].remove(sid)

    def running_ids(self):
        return sorted(sid for sid, n in self.nodes.items() if n["alive"])

    def descendants(self, sid):
        out = []
        stack = list(self.nodes[sid]["children"])
        while stack:
            c = stack.pop()
            out.append(c)
            stack.extend(self.nodes[c]["children"])
        return sorted(out)


# ---- app_icons ----
def icon_key(app_path: str) -> str:
    return hashlib.sha256(app_path.encode("utf-8")).hexdigest()[:16]


def icon_cache_filename(app_path: str, ext=".png") -> str:
    return icon_key(app_path) + ext

"""Batch reconstruction of hand-written / pure-logic T1 gap modules (batch 2).

Semantics inferred from module role + command surface (V1 static), implemented
as deterministic pure functions with tests (validating the reconstruction's own
spec; not byte-verified). OS/UI modules (webview_snapshot/new_window/browser_pane)
are documented at V1 identity only — no pure core to reconstruct offline.

Covers: project_sync (collect/describe), lan_transfer (pairing/chunking),
ui_diff (node diff), model_records (scan/plan), setup_sync (bundle manifest).

Verify: python test_gap_t1b.py
"""
from __future__ import annotations
import glob
import hashlib
import json
import os
import re


# ---- project_sync: content manifest (rel -> sha256/size), describe summary ----
def collect_manifest(root, rels):
    out = []
    for rel in rels:
        p = os.path.join(root, rel)
        with open(p, "rb") as f:
            data = f.read()
        out.append({"rel": rel, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    out.sort(key=lambda e: e["rel"])
    return out


def describe(manifest):
    total = sum(e["size"] for e in manifest)
    digest = hashlib.sha256("".join(e["sha256"] for e in manifest).encode()).hexdigest()
    return {"count": len(manifest), "total_bytes": total, "digest": digest}


# ---- lan_transfer: pairing code + chunk ranges ----
def pairing_code(seed: int) -> str:
    return f"{seed % 1_000_000:06d}"


def chunk_ranges(length: int, chunk: int):
    if chunk <= 0:
        return []
    return [(s, min(s + chunk, length)) for s in range(0, length, chunk)] if length > 0 else []


# ---- ui_diff: shallow keyed diff of two node maps ----
def diff_nodes(a: dict, b: dict) -> dict:
    a = a or {}
    b = b or {}
    return {
        "added": {k: b[k] for k in b if k not in a},
        "removed": {k: a[k] for k in a if k not in b},
        "changed": {k: {"from": a[k], "to": b[k]} for k in a if k in b and a[k] != b[k]},
    }


# ---- model_records: scan a dir of model JSON records; plan export diff ----
def scan_records(directory):
    out = []
    for path in glob.glob(os.path.join(directory, "*.json")):
        try:
            v = json.load(open(path, encoding="utf-8"))
        except Exception:  # noqa: BLE001
            continue
        rid = v.get("id") if isinstance(v, dict) and v.get("id") else os.path.splitext(os.path.basename(path))[0]
        out.append({"id": rid, "model": (v.get("model") if isinstance(v, dict) else None)})
    out.sort(key=lambda e: e["id"])
    return out


def plan_export(current_ids, target_ids):
    cur = set(current_ids); tgt = set(target_ids)
    return {"added": sorted(tgt - cur), "removed": sorted(cur - tgt), "kept": sorted(cur & tgt)}


# ---- setup_sync: bundle manifest over a fixed set of config files ----
def bundle_manifest(root, rels):
    out = []
    for rel in rels:
        p = os.path.join(root, rel)
        data = open(p, "rb").read()
        out.append({"rel": rel, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    out.sort(key=lambda e: e["rel"])
    return out

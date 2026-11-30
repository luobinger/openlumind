"""Sync/session cluster, file-level round trips: project_sync push/pull,
lan_transfer chunked transfer, model_records apply/undo, setup_sync bundle
import/export — lifting the gap_t1b V1 pure cores to V2/V3.

Evidence: official command surface `project_sync_collect/describe/pull/push`,
`lan_offer`/`lan_fetch`, `model_records_export_plan/import/scan/status/apply/
undo/peek`, `setup_bundle_import/export`. The V1 cores (manifests, pairing,
plans) live in recon/gap_t1b; this module adds the *data movement* half and
the guards that make moving data safe:

  * every restore path goes through archive_pathsafe.safe_join (zip-slip: a
    crafted bundle rel like `../../x` must be refused, not written);
  * every restored chunk/file is sha256-verified against the manifest before
    it lands — a corrupted transfer must fail loudly, not silently corrupt the
    destination;
  * registry apply is atomic (tmp + rename) and undo restores a snapshot, so a
    half-applied plan can never exist.

Level: V3 for the round trips (collect→push→pull→collect identity is verified
end-to-end on real files), V2 for the guards.

Verify: python test_sync2.py
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "archive"))
sys.path.insert(0, os.path.join(HERE, "..", "gap_t1b"))

from archive_pathsafe import safe_join  # noqa: E402
import gap_t1b as B  # noqa: E402  (reuse the pure cores; do not duplicate them)

BUNDLE_FORMAT = "openlumind-sync-bundle-v1"


# ---- project_sync: push = manifest + contents; pull = verified restore ----

def push_bundle(root: str, rels: list, out_path: str) -> dict:
    manifest = B.collect_manifest(root, rels)
    # File payloads go base64: bundles are JSON documents and the corpus is
    # arbitrary binary (c.bin bytes(range(256)) crashed plain json.dump — the
    # first "green" run never actually exercised this path end to end).
    files = {}
    for rel in rels:
        with open(os.path.join(root, rel), "rb") as f:
            files[rel] = {"b64": base64.b64encode(f.read()).decode("ascii")}
    doc = {"format": BUNDLE_FORMAT, "manifest": manifest, "files": files,
           "describe": B.describe(manifest)}
    tmp = out_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False)
    os.replace(tmp, out_path)
    return {"ok": True, "path": out_path, "describe": doc["describe"]}


def pull_bundle(bundle_path: str, dest_root: str) -> dict:
    """Restore into dest_root. Any manifest/sha mismatch or unsafe rel aborts
    the WHOLE pull before writing anything — a partial restore of a bad bundle
    is worse than no restore."""
    doc = json.load(open(bundle_path, encoding="utf-8"))
    if doc.get("format") != BUNDLE_FORMAT:
        return {"ok": False, "error": "bad_format"}
    by_rel = {e["rel"]: e for e in doc.get("manifest", [])}
    for rel, entry in (doc.get("files") or {}).items():
        e = by_rel.get(rel)
        if e is None:
            return {"ok": False, "error": "unlisted_file", "rel": rel}
        if not (isinstance(entry, dict) and isinstance(entry.get("b64"), str)):
            return {"ok": False, "error": "sha_mismatch", "rel": rel}  # malformed payload = corrupt
        try:
            payload = base64.b64decode(entry["b64"], validate=True)
        except Exception:  # noqa: BLE001
            return {"ok": False, "error": "sha_mismatch", "rel": rel}
        if hashlib.sha256(payload).hexdigest() != e["sha256"]:
            return {"ok": False, "error": "sha_mismatch", "rel": rel}
        if safe_join(dest_root, rel) is None:
            return {"ok": False, "error": "unsafe_path", "rel": rel}
    written = []
    for rel, entry in (doc.get("files") or {}).items():
        dest = safe_join(dest_root, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as f:
            f.write(base64.b64decode(entry["b64"]))
        written.append(rel)
    written.sort()
    return {"ok": True, "written": written}


# ---- lan_transfer: chunked send/receive with out-of-order tolerance ----

def chunk_file(path: str, chunk: int) -> dict:
    data = open(path, "rb").read()
    ranges = B.chunk_ranges(len(data), chunk)
    return {"length": len(data),
            "digest": hashlib.sha256(data).hexdigest(),
            "chunks": [{"seq": i, "sha256": hashlib.sha256(data[s:e]).hexdigest(),
                        "data": data[s:e]} for i, (s, e) in enumerate(ranges)]}


def reassemble(transfer: dict, dest_path: str) -> dict:
    """Reassemble out-of-order, dedup (a retried chunk is the same bytes), and
    verify every chunk sha + final length before the file exists on disk."""
    chunks = transfer.get("chunks") or []
    seen = {}
    for c in chunks:
        if hashlib.sha256(c["data"]).hexdigest() != c["sha256"]:
            return {"ok": False, "error": "chunk_sha_mismatch", "seq": c["seq"]}
        seen[c["seq"]] = c["data"]
    # Contiguity is checked over the DEDUPED seq set: a retried chunk arrives
    # twice and that is normal; expecting range(len(chunks)) would treat the
    # retry itself as a missing sequence.
    seqs = sorted(seen)
    if seqs != list(range(len(seqs))):
        return {"ok": False, "error": "missing_chunks",
                "missing": [i for i in range(max(seqs) + 1) if i not in seen]}
    payload = b"".join(seen[i] for i in range(len(seqs)))
    if len(payload) != transfer.get("length") or \
            hashlib.sha256(payload).hexdigest() != transfer.get("digest"):
        return {"ok": False, "error": "final_mismatch"}
    tmp = dest_path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(payload)
    os.replace(tmp, dest_path)
    return {"ok": True, "path": dest_path, "bytes": len(payload)}


# ---- model_records: apply/undo on a registry file ----

def _load_registry(path):
    try:
        v = json.load(open(path, encoding="utf-8"))
        return v if isinstance(v, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def apply_plan(registry_path: str, plan: dict, records: dict) -> dict:
    """Apply {added, removed, kept} to the registry JSON atomically.

    `records` supplies the full record object per added id — an added id
    without a record would create a dangling reference, so the apply refuses
    instead (peek first; that is what peek is for).
    """
    cur = _load_registry(registry_path)
    items = cur.get("items", {})
    for rid in plan.get("removed", []):
        items.pop(rid, None)
    for rid in plan.get("added", []):
        if rid not in (records or {}):
            return {"ok": False, "error": "missing_record", "id": rid}
        items[rid] = records[rid]
    cur["items"] = items
    tmp = registry_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cur, f, ensure_ascii=False, indent=2)
    os.replace(tmp, registry_path)
    return {"ok": True, "ids": sorted(items)}


def undo_plan(registry_path: str, backup_path: str) -> dict:
    if not os.path.exists(backup_path):
        return {"ok": False, "error": "no_backup"}
    data = open(backup_path, "rb").read()
    tmp = registry_path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, registry_path)
    return {"ok": True, "ids": sorted(_load_registry(registry_path).get("items", {}))}


def peek_plan(registry_path: str, target_ids: list) -> dict:
    return B.plan_export(sorted(_load_registry(registry_path).get("items", {})), target_ids)


# ---- setup_sync: config bundle export/import (same guards as pull_bundle) ----

def export_bundle(root: str, rels: list, out_path: str) -> dict:
    return push_bundle(root, rels, out_path)


def import_bundle(bundle_path: str, dest_root: str) -> dict:
    return pull_bundle(bundle_path, dest_root)

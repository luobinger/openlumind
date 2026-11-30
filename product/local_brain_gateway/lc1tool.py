#!/usr/bin/env python3
"""lc1tool — decrypt/export a Mr. Day One conversations.sqlite3 into readable JSON.

Envelope (verified): "lc1:" + base64url_nopad(nonce12 || ciphertext || tag16),
AES-256-GCM, key = raw 32 bytes of lck.bin, AAD = per-table context
({state, sessions, events, rendered}). Rendered-runs html is a raw
nonce||ct||tag BLOB whose plaintext is gzip-compressed HTML.

Usage:
    python lc1tool.py [--db PATH] (--key HEX|--key-b64 B64|--key-file PATH) [--out DIR]
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lc1  # noqa: E402

DEFAULT_DB = os.path.expanduser(
    "~/Library/Application Support/ai.devin.ide/conversations.sqlite3")
DEFAULT_KEY = os.path.expanduser(
    "~/Library/Application Support/ai.devin.ide/lck.bin")

# table -> (id column, [(payload column, AAD context, is_raw_blob)])
TABLES = {
    "conversation_state": ("scope", [("payload", "state", False)]),
    "conversation_state_history": ("scope", [("payload", "state", False)]),
    "conversation_sessions": ("session_id", [("session_json", "sessions", False)]),
    "conversation_transcript_events": ("session_id", [("payload", "events", False)]),
    "conversation_rendered_runs_z": ("session_id", [("html", "rendered", True)]),
}


def open_db_readonly(db_path: str) -> sqlite3.Connection:
    tmp = tempfile.mkdtemp(prefix="lc1tool.")
    base = os.path.basename(db_path)
    for suffix in ("", "-wal", "-shm"):
        src = db_path + suffix
        if os.path.exists(src):
            shutil.copy2(src, os.path.join(tmp, base + suffix))
    return sqlite3.connect(os.path.join(tmp, base))


def _decompress(pt: bytes) -> bytes:
    if pt[:2] == b"\x1f\x8b":
        return gzip.decompress(pt)
    return pt


def _blob_plaintext(key, body: bytes, aad: bytes):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if len(body) < 28:
        return None
    # verified AES-256-GCM (nonce12 || ct || tag16)
    try:
        return _decompress(AESGCM(key).decrypt(body[:12], body[12:], aad))
    except Exception:  # noqa: BLE001
        pass
    # CTR fallback (tag ignored) then decompress
    for pt in (lc1.gcm_ctr_open(key, body),
               lc1.ctr_keystream_xor(key, body[:12], body[12:])):
        try:
            return _decompress(pt)
        except Exception:  # noqa: BLE001
            continue
    return None


def try_decrypt(value, key, alg, context, is_blob=False):
    if value is None:
        return False, None, None, None
    aad = lc1.CONTEXTS.get(context, context.encode())
    raw = value.encode() if isinstance(value, str) else bytes(value)
    if isinstance(value, str) and raw.startswith(b"lc1:"):
        for a in (["aes-256-gcm"] if alg == "auto" else [alg]):
            try:
                aa, mode, pt = lc1.open_sealed(raw, key, alg=a, aad=aad)
                obj = _maybe_json(pt)
                if isinstance(obj, (dict, list)):
                    return True, obj, aa, mode
            except Exception:  # noqa: BLE001
                continue
        return False, None, None, None
    if isinstance(value, (bytes, bytearray)):
        if alg in ("auto", "aes-256-gcm"):
            dec = _blob_plaintext(key, bytes(value), aad)
            if dec is not None:
                try:
                    return True, json.loads(dec.decode("utf-8")), "aes-256-gcm", "blob"
                except Exception:  # noqa: BLE001
                    return True, dec.decode("utf-8", "replace"), "aes-256-gcm", "blob"
        return False, None, None, None
    return False, None, None, None


def _maybe_json(pt: bytes):
    try:
        return json.loads(pt.decode("utf-8"))
    except Exception:  # noqa: BLE001
        try:
            return pt.decode("utf-8", "replace")
        except Exception:  # noqa: BLE001
            return "hex:" + pt[:32].hex()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=DEFAULT_DB)
    ap.add_argument("--key", help="32-byte key as 64 hex chars")
    ap.add_argument("--key-b64", help="32-byte key base64")
    ap.add_argument("--key-file", default=None)
    ap.add_argument("--out", default="./lc1_export")
    ap.add_argument("--alg", default="auto", choices=["auto", "aes-256-gcm", "aes-256-gcm-siv"])
    args = ap.parse_args()

    if args.key:
        key = lc1.key_from_arg(args.key); key_src = "hex-arg"
    elif args.key_b64:
        key = lc1.key_from_arg(args.key_b64); key_src = "b64-arg"
    else:
        kp = args.key_file or DEFAULT_KEY
        key = open(kp, "rb").read(); key_src = kp
    print(f"[key] {key_src} -> {len(key)} bytes {key.hex()[:16]}...")

    con = open_db_readonly(args.db)
    cur = con.cursor()
    tables = [r[0] for r in cur.execute("select name from sqlite_master where type='table' order by name")]
    print(f"[db] {args.db}\n[tables] {tables}\n")

    os.makedirs(args.out, exist_ok=True)
    summary = {}
    for table, (idcol, encols) in TABLES.items():
        if table not in tables:
            continue
        cols = [r[1] for r in cur.execute(f"PRAGMA table_info('{table}')")]
        encols = [(c, ctx, blob) for (c, ctx, blob) in encols if c in cols]
        sel = [idcol] + [c for c, _, _ in encols]
        rows = list(cur.execute(f"select {','.join(sel)} from {table}"))
        ok = fail = 0
        outrows = []
        for row in rows:
            rec = {sel[0]: row[0]}
            for i, (col, ctx, blob) in enumerate(encols, start=1):
                good, obj, a, mode = try_decrypt(row[i], key, args.alg, ctx, blob)
                if good:
                    ok += 1; rec[col] = obj; rec["_alg"] = a; rec["_mode"] = mode
                else:
                    fail += 1; rec[col] = "<locked>"
            outrows.append(rec)
        summary[table] = {"rows": len(rows), "decrypted": ok, "locked": fail}
        with open(os.path.join(args.out, f"{table}.jsonl"), "w", encoding="utf-8") as f:
            for rec in outrows:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        print(f"[{table}] rows={len(rows)} decrypted={ok} locked={fail}")

    total_ok = sum(s["decrypted"] for s in summary.values())
    total_locked = sum(s["locked"] for s in summary.values())
    with open(os.path.join(args.out, "_summary.json"), "w", encoding="utf-8") as f:
        json.dump({"db": args.db, "key_source": key_src, "alg": args.alg,
                   "summary": summary, "decrypted": total_ok, "locked": total_locked,
                   "exported_at": time.time()}, f, ensure_ascii=False, indent=2)
    print(f"\n[done] decrypted={total_ok} locked={total_locked} -> {args.out}")
    if total_ok == 0:
        print("[!] nothing decrypted — wrong key, or key is not the one for this DB.")
    return 0 if total_ok else 2


if __name__ == "__main__":
    raise SystemExit(main())

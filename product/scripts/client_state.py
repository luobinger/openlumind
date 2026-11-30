#!/usr/bin/env python3
"""Read the running client's own state out of its WKWebView localStorage.

Why this exists: the app's UI state (login token, custom-model mirror, worklog
queue, net samples, desk settings) lives in
  ~/Library/WebKit/<bundle>/WebsiteData/Default/*/*/LocalStorage/localstorage.sqlite3
with values stored as UTF-16LE blobs. Reading it is the only way to answer
"what does the client actually hold right now" without pixels or devtools.

Usage:
  python3 client_state.py                      # summary: keys, sizes, total bytes, quota estimate
  python3 client_state.py --key michael_token   # one key (secrets are masked by default)
  python3 client_state.py --queue               # worklog queue: count, by kind, age span
  python3 client_state.py --json                # machine-readable summary
  python3 client_state.py --set key=value       # write one key (app must be closed)
"""
from __future__ import annotations
import argparse
import collections
import glob
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import time

DEFAULT_BUNDLE = "ai.openlumind"
SECRET_HINTS = ("token", "apiKey", "api_key", "secret", "password")
# WebKit 的 localStorage 配额按 origin 记，Safari/WKWebView 量级是 5 MiB。
QUOTA_BYTES = 5 * 1024 * 1024


def localstorage_path(bundle: str = DEFAULT_BUNDLE) -> str | None:
    pats = [
        os.path.expanduser(f"~/Library/WebKit/{bundle}/WebsiteData/Default/*/*/LocalStorage/localstorage.sqlite3"),
        os.path.expanduser(f"~/Library/Containers/{bundle}/Data/Library/WebKit/WebsiteData/Default/*/*/LocalStorage/localstorage.sqlite3"),
    ]
    for p in pats:
        hits = sorted(glob.glob(p), key=os.path.getmtime, reverse=True)
        if hits:
            return hits[0]
    return None


def load_items(path: str | None = None) -> dict[str, str]:
    """Copy the DB aside (the app keeps it open in WAL mode) and decode every value."""
    src = path or localstorage_path()
    if not src:
        raise FileNotFoundError("no WebKit localStorage for this bundle")
    tmp = tempfile.mkdtemp(prefix="client-state.")
    for f in glob.glob(os.path.join(os.path.dirname(src), "localstorage.sqlite3*")):
        shutil.copy(f, tmp)
    db = sqlite3.connect(os.path.join(tmp, "localstorage.sqlite3"))
    out = {}
    for key, blob in db.execute("select key, value from ItemTable"):
        if isinstance(blob, bytes):
            try:
                out[key] = blob.decode("utf-16-le")
            except UnicodeDecodeError:
                out[key] = blob.decode("utf-8", "replace")
        else:
            out[key] = str(blob)
    db.close()
    return out


def encode_value(text: str) -> bytes:
    """WebKit stores localStorage values as UTF-16LE blobs."""
    return text.encode("utf-16-le")


def set_item(key: str, value: str, path: str | None = None) -> None:
    src = path or localstorage_path()
    if not src:
        raise FileNotFoundError("no WebKit localStorage for this bundle")
    db = sqlite3.connect(src)
    db.execute("insert or replace into ItemTable(key, value) values(?, ?)", (key, encode_value(value)))
    db.commit()
    db.close()


def utf16_bytes(s: str) -> int:
    """localStorage counts UTF-16 code units; 2 bytes each here."""
    return len(s) * 2


def sizes(items: dict[str, str]) -> list[tuple[str, int]]:
    return sorted(((k, utf16_bytes(v)) for k, v in items.items()), key=lambda kv: -kv[1])


def summary(items: dict[str, str]) -> dict:
    rows = sizes(items)
    total = sum(b for _, b in rows)
    return {
        "keys": len(rows),
        "bytes": total,
        "quota_bytes": QUOTA_BYTES,
        "used_pct": round(100.0 * total / QUOTA_BYTES, 1),
        "top": rows[:8],
    }


def queue_stats(items: dict[str, str], now_ms: int | None = None) -> dict:
    now_ms = now_ms or int(time.time() * 1000)
    raw = items.get("michael-ide.work-log.queue") or "[]"
    try:
        q = json.loads(raw)
    except json.JSONDecodeError:
        return {"entries": -1, "error": "unparsable"}
    if not isinstance(q, list):
        return {"entries": -1, "error": "not a list"}
    kinds = collections.Counter(str(e.get("kind")) for e in q if isinstance(e, dict))
    ats = [int(e.get("at") or 0) for e in q if isinstance(e, dict) and e.get("at")]
    return {
        "entries": len(q),
        "bytes": utf16_bytes(raw),
        "kinds": dict(kinds),
        "oldest_min": round((now_ms - min(ats)) / 60000, 1) if ats else None,
        "newest_min": round((now_ms - max(ats)) / 60000, 1) if ats else None,
    }


def mask(key: str, value: str) -> str:
    if any(h in key for h in SECRET_HINTS) and value:
        return value[:6] + "…" if len(value) > 6 else "***"
    return value


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bundle", default=DEFAULT_BUNDLE)
    ap.add_argument("--key")
    ap.add_argument("--queue", action="store_true")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--no-mask", action="store_true")
    ap.add_argument("--set", metavar="KEY=VALUE", help="write one key (close the app first)")
    a = ap.parse_args(argv)

    path = localstorage_path(a.bundle)
    if not path:
        print(f"no localStorage for {a.bundle}", file=sys.stderr)
        return 2
    if a.set:
        k, _, v = a.set.partition("=")
        if not k:
            print("--set needs KEY=VALUE", file=sys.stderr)
            return 2
        set_item(k, v, path)
        print(f"set {k} = {mask(k, v) if not a.no_mask else v}")
        return 0

    items = load_items(path)

    if a.key:
        v = items.get(a.key)
        print("(absent)" if v is None else (v if a.no_mask else mask(a.key, v)))
        return 0 if v is not None else 1

    s = summary(items)
    if a.queue:
        s["queue"] = queue_stats(items)
    if a.json:
        print(json.dumps(s, ensure_ascii=False, indent=2))
        return 0
    print(f"db      {path}")
    print(f"keys    {s['keys']}   bytes {s['bytes']} / quota {s['quota_bytes']}  ({s['used_pct']}%)")
    for k, b in s["top"]:
        print(f"  {b:>9}  {k}")
    if "queue" in s:
        q = s["queue"]
        print(f"queue   entries={q.get('entries')} bytes={q.get('bytes')} "
              f"oldest={q.get('oldest_min')}min newest={q.get('newest_min')}min")
        print(f"        kinds={q.get('kinds')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

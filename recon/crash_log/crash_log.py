"""crash_log reconstruction (mdo 0.14.19): bounded JSONL crash/error log.

- append(path,msg,kind,at,max_lines): append one JSON record; keep last max_lines; atomic.
- since(path, ts_ms): records with t >= ts_ms, skipping half/corrupt lines.
- clear(path).

Verify: python test_crash_log.py
"""
from __future__ import annotations
import json
import os
import time


def _read_raw(path):
    try:
        return open(path, "r", encoding="utf-8").read().splitlines()
    except FileNotFoundError:
        return []


def append(path, message, kind="error", at=None, max_lines=500):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    rec = json.dumps({"t": int(at if at is not None else time.time() * 1000),
                      "kind": kind, "msg": message}, ensure_ascii=False)
    lines = _read_raw(path)
    lines.append(rec)
    if len(lines) > max_lines:
        lines = lines[-max_lines:]
    tmp = path + ".tmp"
    open(tmp, "w", encoding="utf-8").write("\n".join(lines) + "\n")
    os.replace(tmp, path)


def since(path, ts_ms):
    out = []
    for line in _read_raw(path):
        line = line.strip()
        if not line:
            continue
        try:
            v = json.loads(line)
        except Exception:  # noqa: BLE001
            continue
        if int(v.get("t", 0)) >= ts_ms:
            out.append(v)
    return out


def clear(path):
    try:
        os.remove(path)
    except OSError:
        pass

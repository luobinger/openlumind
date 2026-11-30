"""Final thin cores: write_file_bytes / system_list_apps / mcp_call_full
budget — the last 0.14.31 modules with offline-reconstructable decisions.

Evidence (official binary strings): `write_file_bytes`, `system_list_apps`,
`mcp_call_full`. Level: V2 reconstructed; rules documented per function.

Verify: python test_final2.py
"""
from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "archive"))

from archive_pathsafe import safe_join  # noqa: E402


# ---- write_file_bytes ----------------------------------------------------------
# Byte-exact write (the text write path mangles encodings — this command exists
# because agents write binaries and utf-8-safe-but-not-identical text files).

MAX_WRITE_BYTES = 32 * 1024 * 1024


def write_file_bytes_plan(workspace_root: str, rel: str, size: int,
                          exists_ok: bool = True) -> dict:
    if safe_join(workspace_root, rel) is None:
        return {"ok": False, "error": "unsafe_path", "rel": rel}
    if size < 0 or size > MAX_WRITE_BYTES:
        return {"ok": False, "error": "too_big", "size": size,
                "cap": MAX_WRITE_BYTES}
    dest = safe_join(workspace_root, rel)
    if os.path.exists(dest) and not exists_ok:
        return {"ok": False, "error": "exists_no_ack", "path": dest}
    return {"ok": True, "path": dest, "size": size, "mode": "bytes"}


# ---- system_list_apps -----------------------------------------------------------

def normalize_app_list(rows: list) -> dict:
    """lsappinfo/System-Events style listing → user-visible regular apps.
    Filters: pid > 0 (zombie launch registrations are not apps you can
    activate), a bundle id (agents target bundles, not bare process names),
    and background UI agents (`LSUIElement`-style flagged rows) which have no
    window to attach to."""
    out = []
    for r in (rows or []):
        if not isinstance(r, dict):
            continue
        pid, bundle = r.get("pid"), r.get("bundleId")
        if not (isinstance(pid, int) and pid > 0):
            continue
        if not str(bundle or "").strip():
            continue
        if r.get("background_agent"):
            continue
        out.append({"pid": pid, "bundleId": bundle,
                    "name": str(r.get("name") or bundle)})
    out.sort(key=lambda a: a["name"].lower())
    return {"ok": True, "apps": out}


# ---- mcp_call_full ---------------------------------------------------------------

MAX_ARGS_BYTES = 64 * 1024
DEFAULT_TIMEOUT_MS = 60_000


def call_full_plan(args_json_bytes: int, timeout_ms: int = None) -> dict:
    """Budget shaping for a full MCP tool call. Arguments over 64KB are a
    payload smuggle (a tool asking for a database dump inside `args` hangs the
    bridge's 8KB-frame world elsewhere); timeouts need a floor so a hung server
    surfaces as an error instead of an eternal pending call."""
    if args_json_bytes < 0 or args_json_bytes > MAX_ARGS_BYTES:
        return {"ok": False, "error": "args_too_big", "size": args_json_bytes,
                "cap": MAX_ARGS_BYTES}
    t = int(timeout_ms if timeout_ms is not None else DEFAULT_TIMEOUT_MS)
    if t < 1000 or t > 600_000:
        return {"ok": False, "error": "bad_timeout", "allowed": "1000..600000"}
    return {"ok": True, "timeout_ms": t, "args_bytes": args_json_bytes}

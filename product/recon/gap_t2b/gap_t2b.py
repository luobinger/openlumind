"""Batch reconstruction of remaining hand-written / pure-logic T2 gaps (batch 5).

Semantics inferred from module role + command surface (V1 static) + pure funcs
with tests; not byte-verified.

Covers: async_start(stagger), shell_snapshot(env snapshot), proxy_windows(proxy
env), mac_quit(quit plan), photo_search(query build).

Verify: python test_gap_t2b.py
"""
from __future__ import annotations
import shlex


# ---- async_start: stagger N async starters by interval_ms ----
def stagger(n, interval_ms):
    return [i * interval_ms for i in range(max(0, n))]


# ---- shell_snapshot: build a portable env snapshot (export KEY=value lines) ----
def build_env_snapshot(env: dict, keys=None):
    items = sorted(env.items())
    if keys is not None:
        ks = set(keys)
        items = [(k, v) for k, v in items if k in ks]
    return "\n".join(f"export {k}={shlex.quote(str(v))}" for k, v in items)


# ---- proxy_windows: proxy env vars for a local proxy ----
def proxy_env(host, port, bypass="localhost,127.0.0.1,::1"):
    url = f"http://{host}:{port}"
    return {"HTTP_PROXY": url, "HTTPS_PROXY": url, "ALL_PROXY": url, "NO_PROXY": bypass}


# ---- mac_quit: ordered quit plan given state ----
def quit_plan(active_tasks=0, pending_writes=0, force=False):
    if active_tasks and not force:
        return {"action": "block", "reason": "active_tasks", "steps": []}
    steps = []
    if pending_writes:
        steps.append("flush")
    steps += ["save_session", "stop_proxy", "quit"]
    return {"action": "quit", "steps": steps}


# ---- photo_search: build a query dict/url query ----
def build_query(text, limit=20, kind=None):
    q = {"q": (text or "").strip(), "limit": int(limit)}
    if kind:
        q["type"] = kind
    return q

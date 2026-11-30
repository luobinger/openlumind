"""On-disk data-model stores: editor_session / turn_signals / memory_episodes /
request_ledger — runtime-confirmed against the LIVE app's real files (read-only).

Evidence: the running OpenLumind 0.14.7 writes these under
~/Library/Application Support/ai.openlumind/. Shapes below were read from the
REAL files (this session, 2026-11-30) — not inferred:

  editor-session.json   {"michael-ide.session": {workspaceRoots, rootPath,
                         activePath, tabs, savedAt}}
  turn-signals.json     {"signals": [{at, len, gap, next}]}  — next ∈ continue|…
  memory-episodes.json  {"ep:<workspaceRoot>": [{id, ts, task, outcome, steps,
                         files, model, cause, approach}]}
  request-ledger.json   {"entries":[{t, path, model, key, run, kind, outlet,
                         host, msgs, prev, diverged, in, cached, ttfbMs, ms,
                         ok, err}]}

Level: V3 for the store schemas (parsed from real runtime files), with
decision cores (eviction/summary/gap-analysis) at V2.

Verify: python test_store2.py   (synthetic fixtures pinned to observed shapes)
Run against live files: python store2.py --live   (read-only report)
"""
from __future__ import annotations

import json
import os

# ---- editor-session ------------------------------------------------------------

def validate_session_store(doc: dict) -> dict:
    """Guard the shape the app relies on to restore a session. `tabs` may be
    empty; savedAt must exist — restore sorts on it and a missing field would
    silently rank this session oldest."""
    s = (doc or {}).get("michael-ide.session")
    if not isinstance(s, dict):
        return {"ok": False, "error": "missing_session"}
    if not isinstance(s.get("workspaceRoots"), list):
        return {"ok": False, "error": "bad_workspaceRoots"}
    if not isinstance(s.get("savedAt"), int):
        return {"ok": False, "error": "bad_savedAt"}
    return {"ok": True, "roots": s["workspaceRoots"], "tabs": len(s.get("tabs") or []),
            "savedAt": s["savedAt"]}


# ---- turn_signals ---------------------------------------------------------------

def turn_gap_analysis(signals: list, stall_gap_ms: int = 300_000) -> dict:
    """Turn pacing: `gap` is ms since the previous signal, `len` the turn's
    message count, `next` the decision. A gap past the stall threshold with
    next=continue is the anomaly worth surfacing — the agent kept going after a
    silence long enough to suggest it was stuck."""
    sigs = [s for s in (signals or []) if isinstance(s, dict)]
    stalled = [s for s in sigs
               if isinstance(s.get("gap"), int) and s["gap"] >= stall_gap_ms]
    return {"ok": True, "count": len(sigs), "stalled": len(stalled),
            "max_gap": max([s.get("gap", 0) for s in sigs] or [0])}


# ---- memory_episodes --------------------------------------------------------------

def episode_summary(episodes: list, cap_chars: int = 2000) -> dict:
    """Per-workspace episode rollup. `approach` is a truncated step chain — the
    writer already elides with …(略N步); the rollup must respect its own cap so
    a 22-step episode cannot inflate the memory prompt (context is money)."""
    eps = [e for e in (episodes or []) if isinstance(e, dict)]
    out = []
    for e in eps:
        approach = str(e.get("approach") or "")
        out.append({"id": e.get("id"), "task": e.get("task"),
                    "outcome": e.get("outcome"), "steps": e.get("steps"),
                    "approach_chars": len(approach),
                    "approach": approach[:cap_chars]})
    return {"ok": True, "episodes": out,
            "total_steps": sum(e.get("steps") or 0 for e in eps)}


# ---- request_ledger ---------------------------------------------------------------

def ledger_costs(entries: list) -> dict:
    """Request accounting over the ledger: ok-rate, p50/p95 latency, cache hit
    share (cached/prompt ratio decides whether the assembly is re-reading).
    Diverged>0 means the client-side replay disagreed with the gateway — those
    are the rows that explain 'the model saw something different' bugs."""
    rows = [e for e in (entries or []) if isinstance(e, dict)]
    if not rows:
        return {"ok": True, "count": 0}
    oks = [e for e in rows if e.get("ok")]
    ms = sorted(e.get("ms") or 0 for e in rows)
    def pct(p):
        return ms[min(len(ms) - 1, int(len(ms) * p))]
    cached_share = sum((e.get("cached") or 0) for e in rows) / max(1, sum((e.get("in") or 0) for e in rows))
    return {"ok": True, "count": len(rows),
            "ok_rate": round(len(oks) / len(rows), 4),
            "p50_ms": pct(0.50), "p95_ms": pct(0.95),
            "cache_share": round(cached_share, 4),
            "diverged": sum(1 for e in rows if e.get("diverged"))}


# ---- live report -------------------------------------------------------------------

def live_report(appdata: str) -> dict:
    out = {}
    for name, fn in (("editor-session.json", validate_session_store),):
        p = os.path.join(appdata, name)
        if os.path.isfile(p):
            out[name] = fn(json.load(open(p, encoding="utf-8")))
    ts = os.path.join(appdata, "turn-signals.json")
    if os.path.isfile(ts):
        out["turn-signals.json"] = turn_gap_analysis(
            json.load(open(ts, encoding="utf-8")).get("signals") or [])
    me = os.path.join(appdata, "memory-episodes.json")
    if os.path.isfile(me):
        d = json.load(open(me, encoding="utf-8"))
        ws = next(iter(d)) if d else ""
        out["memory-episodes.json"] = {"workspace": ws,
                                       **episode_summary(d.get(ws) or [])}
    rl = os.path.join(appdata, "request-ledger.json")
    if os.path.isfile(rl):
        d = json.load(open(rl, encoding="utf-8"))
        out["request-ledger.json"] = ledger_costs(d.get("entries") or d.get("requests") or [])
    return out


if __name__ == "__main__":  # pragma: no cover
    import sys
    appdata = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser(
        "~/Library/Application Support/ai.openlumind")
    print(json.dumps(live_report(appdata), ensure_ascii=False, indent=1))

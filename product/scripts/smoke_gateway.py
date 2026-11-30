#!/usr/bin/env python3
"""Live smoke test of a running OpenLumind gateway (HTTP, not TestClient).

Purpose: prove the *deployed* gateway (Docker container or host process) serves
the contracts the replica is built around — the same shapes `recon/localapi2`
pins at the app layer, but over real HTTP against whatever is actually running on
127.0.0.1:8787. That distinction matters: a code change is not "done" until the
running image carries it (e.g. `/api/help/grants` used to hit the catch-all and
return `{ok,local}` without the `grants` key until the image was rebuilt).

Stdlib only (urllib) so it runs with any python3.

Usage
  python3 scripts/smoke_gateway.py                    # defaults to http://127.0.0.1:8787
  python3 scripts/smoke_gateway.py --base http://127.0.0.1:8787
  python3 scripts/smoke_gateway.py --json
Exit: 0 all pass, 1 any check fails, 2 gateway unreachable.
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request

DEFAULT_BASE = "http://127.0.0.1:8787"


def get(base: str, path: str, timeout: float = 5.0):
    with urllib.request.urlopen(base + path, timeout=timeout) as r:
        raw = r.read()
        code = r.status
    try:
        body = json.loads(raw)
    except Exception:
        body = raw.decode("utf-8", "replace")
    return code, body


def checks():
    """(path, predicate(desc -> bool), description). Predicate returns (ok, note)."""
    def is_list(key):
        def f(body):
            v = body.get(key) if isinstance(body, dict) else None
            return (isinstance(v, list), f"{key}={'list' if isinstance(v, list) else type(v).__name__}")
        return f

    def has_key(key):
        def f(body):
            present = isinstance(body, dict) and key in body
            return (present, f"{key} present={present}")
        return f

    def wanted_falsy():
        def f(body):
            v = body.get("wanted") if isinstance(body, dict) else True
            return (v is False and not isinstance(v, list), f"wanted={v!r} (must be False, not [])")
        return f

    return [
        ("/health", lambda b: (isinstance(b, dict) and b.get("status") == "ok", f"status={b.get('status') if isinstance(b, dict) else '?'}")),
        ("/api/devices", is_list("devices")),
        ("/api/help/grants", is_list("grants")),   # the P5 fix: must carry `grants`
        ("/api/models", lambda b: (isinstance(b, list), f"models={'list' if isinstance(b, list) else type(b).__name__}")),
        ("/api/me", has_key("id")),
        ("/api/ide-prompts", has_key("prompts")),
        ("/api/model-windows", lambda b: (isinstance(b, dict) and isinstance(b.get("w"), dict), f"w={'dict' if isinstance(b, dict) and isinstance(b.get('w'), dict) else '?'}")),
        ("/api/office-link/wanted", wanted_falsy()),
        ("/api/skills", is_list("skills")),
        ("/api/usage", lambda b: (isinstance(b, dict) and "total_tokens" in b, "total_tokens present" if isinstance(b, dict) and "total_tokens" in b else "missing")),
    ]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--base", default=DEFAULT_BASE)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    # reachability probe first, so a dead gateway is exit 2 (not 10 failures)
    try:
        get(args.base, "/health", timeout=3)
    except Exception as e:
        print(f"gateway unreachable at {args.base}: {e}", file=sys.stderr)
        return 2

    results = []
    for path, pred in checks():
        try:
            code, body = get(args.base, path)
            ok, note = pred(body)
            ok = ok and code == 200
            results.append({"path": path, "code": code, "ok": bool(ok), "note": note})
        except Exception as e:  # noqa: BLE001
            results.append({"path": path, "code": None, "ok": False, "note": f"error: {e}"})

    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=1))
    else:
        for r in results:
            print(f"  {'PASS' if r['ok'] else 'FAIL'}  {r['path']:26} [{r['code']}] {r['note']}")
    npass = sum(1 for r in results if r["ok"])
    if not args.json:
        print(f"\n{npass}/{len(results)} passed")
    return 0 if npass == len(results) else 1


if __name__ == "__main__":
    raise SystemExit(main())

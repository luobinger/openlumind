"""Contract tests for the endpoints the REAL 0.14.31 client actually calls.

Source of truth: the captured startup traffic of the shipped app
(runtime capture, 2026-11-30 20:44 CST). Three things are pinned here:

1. Every path the app calls must resolve to an explicit handler, not the
   /api/{path} catch-all. The catch-all answering 200 with a generic object is
   how a shape mismatch stays invisible; this test makes it visible.
2. The captured request bodies are accepted (device heartbeat, desktop
   heartbeat, worklog batch, netstats batch) and land in the local sink.
3. The worklog batch keeps its contract: `events` must be an array.

Run: local_brain_gateway/.venv/bin/python recon/localapi2/test_local_api_shapes.py
"""
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "local_brain_gateway"))

import gateway  # real composition: gateway routes + local_api router + catch-all
from fastapi.testclient import TestClient

# --- capture-derived fixtures (verbatim shapes from the running client) ---
CAP_DEVICES_HEARTBEAT = {"device": "748fc8d4-50e9-4edc-a96f-5dfc62a7e2d1",
                         "name": "电脑", "card": {"level": "off"}, "control": "off"}
CAP_DESKTOP_HEARTBEAT = {"version": "0.14.31"}
CAP_WORKLOG = {
    "client": {"version": "0.14.31", "os": "macos",
               "engine": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
               "locale": "zh-CN", "level": "full"},
    "events": [
        {"id": "emx2pxxoen8urlj", "at": 1796009933246, "kind": "toast",
         "detail": {"text": "已连接 6 个 MCP 服务，发现 66 个工具"}},
        {"id": "emx2pyez4tqsxo8", "at": 1796009955664, "kind": "app_start", "name": "0.14.31",
         "code": "macos", "detail": {"where": "Mozilla/5.0 (Macintosh)"}},
    ],
}
CAP_NETSTATS = {"version": "0.14.31",
                "samples": [{"at": 1796024562904, "kind": "chat", "outcome": "ok", "total": 26}]}

# Every /api path observed in the app's real traffic, with its method.
OBSERVED = [
    ("GET", "/api/models"), ("GET", "/api/me"), ("GET", "/api/ide-prompts"),
    ("POST", "/api/devices/heartbeat"), ("POST", "/api/desktop/heartbeat"),
    ("POST", "/api/desktop/worklog"), ("POST", "/api/desktop/netstats"),
    ("GET", "/api/model-windows"), ("GET", "/api/office-link/wanted"),
    ("GET", "/api/i18n/pack"), ("POST", "/api/i18n/pack"),
]


def _app(data_root=""):
    old = os.environ.get("OPENLUMIND_APPDATA", "")
    if data_root:
        os.environ["OPENLUMIND_APPDATA"] = data_root
    else:
        os.environ.pop("OPENLUMIND_APPDATA", None)
    return gateway.app, old


def _sink_lines(root, name):
    path = os.path.join(root, "sink", name + ".jsonl")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def test_observed_paths_have_explicit_handlers():
    app, old = _app()
    try:
        _assert_explicit(app)
    finally:
        _restore(old)


def _flatten(routes):
    """This FastAPI keeps included routers nested; the app resolves them depth
    first, so the guard has to walk the same tree in the same order."""
    for route in routes:
        sub = getattr(route, "routes", None)
        if sub is None:
            inner = getattr(route, "original_router", None)
            sub = getattr(inner, "routes", None) if inner is not None else None
        if sub and not getattr(route, "endpoint", None):
            yield from _flatten(sub)
        else:
            yield route


def _assert_explicit(app):
    """The catch-all exists as a safety net; it must never be the route that
    answers a path the real client calls, or shape bugs hide behind `ok:true`."""
    routes = list(_flatten(app.router.routes))
    for method, target in OBSERVED:
        scope = {"type": "http", "method": method, "path": target,
                 "headers": [], "query_string": b"", "root_path": ""}
        full = [(i, getattr(r, "path", "")) for i, r in enumerate(routes)
                if r.matches(scope)[0].name == "FULL"]
        exact = [i for i, p in full if p == target]
        catch = [i for i, p in full if p == "/api/{path:path}"]
        assert exact, f"{method} {target}: no explicit route"
        assert not catch or min(exact) < min(catch), \
            f"{method} {target}: catch-all wins over the explicit handler"


def test_captured_bodies_are_accepted_and_persisted():
    root = tempfile.mkdtemp(prefix="sink.")
    app, old = _app(root)
    try:
        c = TestClient(app)
        r = c.post("/api/devices/heartbeat", json=CAP_DEVICES_HEARTBEAT)
        assert r.status_code == 200 and r.json()["ok"] is True, r.text
        assert r.json()["control"] == "off"

        r = c.post("/api/desktop/heartbeat", json=CAP_DESKTOP_HEARTBEAT)
        assert r.status_code == 200 and r.json()["version"] == "0.14.31", r.text

        r = c.post("/api/desktop/worklog", json=CAP_WORKLOG)
        body = r.json()
        assert r.status_code == 200 and body["accepted"] == 2 and body["persisted"] is True, r.text
        rows = _sink_lines(root, "worklog")
        assert len(rows) == 1 and rows[0]["client"]["locale"] == "zh-CN"
        assert [e["kind"] for e in rows[0]["events"]] == ["toast", "app_start"]

        r = c.post("/api/desktop/netstats", json=CAP_NETSTATS)
        body = r.json()
        assert r.status_code == 200 and body["accepted"] == 1 and body["persisted"] is True, r.text
        assert _sink_lines(root, "netstats")[0]["samples"][0]["kind"] == "chat"

        for m, path in (("GET", "/api/model-windows"), ("GET", "/api/office-link/wanted")):
            r = c.request(m, path)
            assert r.status_code == 200 and r.json()["ok"] is True, (path, r.text)
            assert isinstance(r.json().get("data"), list), path

        r = c.post("/api/i18n/pack", json={"language": "zh-CN"})
        assert r.status_code == 200 and r.json()["locale"] == "zh-CN", r.text
    finally:
        _restore(old)


def test_worklog_rejects_non_array_events():
    app, old = _app()
    try:
        c = TestClient(app)
        r = c.post("/api/desktop/worklog", json={"client": {}, "events": {"nope": 1}})
        assert r.status_code == 400 and "events" in r.json()["error"], r.text
    finally:
        _restore(old)


def test_sink_disabled_without_data_root():
    app, old = _app()
    # No OPENLUMIND_APPDATA: still 200, but nothing is written anywhere.
    try:
        assert not os.environ.get("OPENLUMIND_APPDATA")
        r = TestClient(app).post("/api/desktop/worklog", json=CAP_WORKLOG)
        body = r.json()
        assert r.status_code == 200 and body["persisted"] is False, r.text
    finally:
        _restore(old)


def _restore(old):
    if old:
        os.environ["OPENLUMIND_APPDATA"] = old
    else:
        os.environ.pop("OPENLUMIND_APPDATA", None)


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

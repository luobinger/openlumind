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
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "local_brain_gateway"))

# Deterministic registry for the contract tests: the handlers read the model
# store, and a developer's real store would make assertions machine-dependent.
_SEED = os.path.join(tempfile.mkdtemp(prefix="models."), "custom-models.json")
with open(_SEED, "w", encoding="utf-8") as _fh:
    json.dump({"items": [
        {"id": "custom:one", "name": "grok/grok-4.7@500k", "reportedContext": 500000,
         "baseUrl": "http://127.0.0.1:8787", "protocol": "openai"},
        {"id": "custom:two", "name": "claude-sonnet-4-5", "reportedContext": 200000,
         "efforts": ["low", "high"]},
        {"id": "custom:three", "name": "no-window", "reportedContext": 0},
    ], "active": "custom:one"}, _fh)
os.environ["OPENLUMIND_MODELS_JSON"] = _SEED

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
    ("GET", "/api/devices"), ("GET", "/api/help/grants"),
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
        if os.name == "posix":
            # 遥测里有工作区路径和请求摘要；默认 umask 会写成 0644。
            import stat
            sink_dir = os.path.join(root, "sink")
            assert stat.S_IMODE(os.stat(sink_dir).st_mode) == 0o700, "sink 目录不是 0700"
            assert stat.S_IMODE(os.stat(os.path.join(sink_dir, "worklog.jsonl")).st_mode) == 0o600, \
                "遥测文件不是 0600"

        # /api/model-windows: {"w": {model: [tokens]}, "e": {model: [levels]}}
        r = c.get("/api/model-windows")
        body = r.json()
        assert r.status_code == 200, r.text
        assert isinstance(body.get("w"), dict) and isinstance(body.get("e"), dict), body
        assert body["w"]["grok/grok-4.7@500k"] == [500000], body["w"]
        assert body["w"]["claude-sonnet-4-5"] == [200000], body["w"]
        assert body["e"]["claude-sonnet-4-5"] == ["low", "high"], body["e"]
        assert "no-window" not in body["w"], "a 0/tokenless report must not become a window"

        # /api/devices: the client polls it; it must not fall back to the catch-all
        r = c.get("/api/devices")
        assert r.status_code == 200 and isinstance(r.json().get("devices"), list), r.text

        # /api/help/grants: fetched right after /api/devices; `grants` must be a
        # list (the client merges resp.grants only when Array.isArray). Empty is
        # the honest local answer, but the key and its array type are pinned.
        r = c.get("/api/help/grants")
        assert r.status_code == 200, r.text
        assert isinstance(r.json().get("grants"), list), r.text

        # /api/office-link/wanted: `wanted` is a JS truthiness gate, so [] would
        # be truthy and keep the office-link poller running forever.
        r = c.get("/api/office-link/wanted")
        assert r.status_code == 200, r.text
        wanted = r.json()["wanted"]
        assert wanted is False, wanted
        assert not isinstance(wanted, list), "empty list is truthy in JS"

        r = c.post("/api/i18n/pack", json={"language": "zh-CN"})
        assert r.status_code == 200 and r.json()["locale"] == "zh-CN", r.text
    finally:
        _restore(old)


def _client_table_parse(payload):
    """Mirror of the client's Lt()/Rt() (package-CZlKYKMF.js): what the app keeps."""
    def norm(v):
        try:
            t = int(round(float(v)))
        except (TypeError, ValueError):
            return 0
        return t if 1024 <= t <= 20_000_000 else 0
    table, efforts = {}, {}
    if isinstance(payload.get("w"), dict):
        for mid, arr in payload["w"].items():
            windows = sorted({w for w in (norm(x) for x in (arr if isinstance(arr, list) else [])) if w})
            if mid and windows:
                table[mid] = windows
    if isinstance(payload.get("e"), dict):
        for mid, arr in payload["e"].items():
            levels = [x for x in (arr if isinstance(arr, list) else []) if isinstance(x, str) and x]
            if mid and levels:
                efforts[mid] = levels
    return table, efforts


def test_model_windows_survives_client_parser():
    app, old = _app(tempfile.mkdtemp(prefix="sink."))
    try:
        payload = TestClient(app).get("/api/model-windows").json()
    finally:
        _restore(old)
    table, efforts = _client_table_parse(payload)
    assert table.get("grok/grok-4.7@500k") == [500000], table
    assert efforts.get("claude-sonnet-4-5") == ["low", "high"], efforts


def test_office_link_wanted_is_js_falsy():
    """Cross-check the actual JS truthiness the client applies (`!!json.wanted`)."""
    app, old = _app()
    try:
        payload = TestClient(app).get("/api/office-link/wanted").json()
    finally:
        _restore(old)
    r = subprocess.run(["node", "-e",
                        "process.stdout.write(String(!!JSON.parse(process.argv[1]).wanted))",
                        json.dumps(payload)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "false", payload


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


def test_unknown_api_path_is_a_404_not_a_fake_success():
    """拼错端点时不能回 200：兜底“成功”会让前端进入空状态，排障时没有线索。"""
    app, old = _app()
    try:
        r = TestClient(app).get("/api/definitely-not-a-real-endpoint")
        assert r.status_code == 404, f"未知端点返回 {r.status_code}，兜底又把错误吞了"
        body = r.json()
        assert body.get("ok") is False and body.get("unhandled") is True, body
        assert body.get("local") is True, body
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

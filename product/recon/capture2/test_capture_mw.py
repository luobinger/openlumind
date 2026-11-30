"""Guard tests for the opt-in client-traffic recorder (_CaptureMiddleware).

The recorder is the only way the *real* app's request shapes reach the repo, so
its invariants matter as much as any protocol module:
  - it must capture what the app sent (path/headers/body head) and what it got
    back (status), without ever writing credentials;
  - it must replay the request body to the wrapped app exactly once, with the
    full bytes, or it would corrupt the very requests it records;
  - it must stay inert unless OPENLUMIND_CAPTURE names a file.

Run: local_brain_gateway/.venv/bin/python recon/capture2/test_capture_mw.py
"""
import asyncio
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "local_brain_gateway"))
import gateway as G


def _run(mw, scope, body=b"", status=200):
    sent = []

    async def receive():
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(msg):
        sent.append(msg)

    asyncio.run(mw(scope, receive, send))
    return sent


def _scope(path="/api/desktop/worklog", headers=()):
    return {"type": "http", "method": "POST", "path": path,
            "query_string": b"", "headers": [(k.encode(), v.encode()) for k, v in headers]}


def _records(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def test_inert_without_env():
    os.environ.pop("OPENLUMIND_CAPTURE", None)
    tmp = tempfile.mkdtemp(prefix="cap.")
    out = os.path.join(tmp, "cap.jsonl")
    seen = {}

    async def app(scope, receive, send):
        seen["body"] = (await receive())["body"]
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    _run(G._CaptureMiddleware(app), _scope(), b'{"a":1}')
    assert _records(out) == []
    assert seen["body"] == b'{"a":1}', seen


def test_record_shape_and_redaction():
    tmp = tempfile.mkdtemp(prefix="cap.")
    out = os.path.join(tmp, "cap.jsonl")
    os.environ["OPENLUMIND_CAPTURE"] = out
    seen = {}

    async def app(scope, receive, send):
        first = await receive()
        second = await receive()
        seen["first"], seen["second"] = first, second
        await send({"type": "http.response.start", "status": 200,
                    "headers": [(b"content-type", b"application/json")]})
        await send({"type": "http.response.body", "body": b"{}"})

    body = (b'{"version":"1.0","entries":[{"kind":"toast"}],"apiKey":"sk-live-abcdef123456",'
            b'"note":"relay key xai-tok_9f8e7d6c5b4a"}')
    _run(G._CaptureMiddleware(app),
         _scope(headers=[("authorization", "Bearer abc123"),
                         ("x-ide-mode", "agent"),
                         ("user-agent", "OpenLumind/0.14.31")]),
         body)
    recs = _records(out)
    assert len(recs) == 1, recs
    rec = recs[0]
    assert rec["path"] == "/api/desktop/worklog" and rec["method"] == "POST"
    assert rec["status"] == 200 and rec["ctype"] == "application/json"
    assert rec["in_len"] == len(body) and len(rec["in_sha256"]) == 16
    assert rec["headers"]["x-ide-mode"] == "agent"
    assert rec["headers"]["authorization"] == "<redacted>"
    assert "sk-live" not in rec["body_head"] and "xai-tok_9f8e7d6c5b4a" not in rec["body_head"]
    assert '"apiKey":"<redacted>"' in rec["body_head"]
    assert "<key>" in rec["body_head"]
    assert '"entries"' in rec["body_head"]
    # the recorded body is replayed once; later reads go to the real receive
    # (this harness's fake receive is static, so it simply hands the body back)
    assert seen["first"]["body"] == body and seen["first"]["more_body"] is False
    assert seen["second"]["type"] == "http.request"


def test_health_skipped_unless_all():
    tmp = tempfile.mkdtemp(prefix="cap.")
    out = os.path.join(tmp, "cap.jsonl")
    os.environ["OPENLUMIND_CAPTURE"] = out
    os.environ.pop("OPENLUMIND_CAPTURE_ALL", None)

    async def app(scope, receive, send):
        await receive()
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    _run(G._CaptureMiddleware(app), _scope(path="/health"))
    assert _records(out) == []

    os.environ["OPENLUMIND_CAPTURE_ALL"] = "1"
    _run(G._CaptureMiddleware(app), _scope(path="/health"))
    recs = _records(out)
    assert len(recs) == 1 and recs[0]["path"] == "/health", recs
    os.environ.pop("OPENLUMIND_CAPTURE_ALL", None)
    os.environ.pop("OPENLUMIND_CAPTURE", None)


def test_receive_delegates_after_body():
    """A receive that never suspends starves the event loop: Starlette's
    StreamingResponse keeps a `listen_for_disconnect` task that loops on
    receive() until http.disconnect. The recorder must hand control back to the
    real receive after the body, or every streaming response wedges the gateway
    (observed live: 100% CPU, /health timing out)."""
    tmp = tempfile.mkdtemp(prefix="cap.")
    os.environ["OPENLUMIND_CAPTURE"] = os.path.join(tmp, "cap.jsonl")
    seen = []

    async def receive():
        seen.append(1)
        if len(seen) == 1:
            return {"type": "http.request", "body": b'{"n":1}', "more_body": False}
        return {"type": "http.disconnect"}

    async def app(scope, receive_in, send):
        assert (await receive_in())["body"] == b'{"n":1}'
        assert (await receive_in())["type"] == "http.disconnect"
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"{}"})

    scope = _scope(path="/v1/chat/completions")
    asyncio.run(G._CaptureMiddleware(app)(scope, receive, lambda m: asyncio.sleep(0)))
    os.environ.pop("OPENLUMIND_CAPTURE", None)


def test_passthrough_non_http():
    tmp = tempfile.mkdtemp(prefix="cap.")
    os.environ["OPENLUMIND_CAPTURE"] = os.path.join(tmp, "cap.jsonl")
    called = {}

    async def app(scope, receive, send):
        called["ok"] = True

    asyncio.run(G._CaptureMiddleware(app)({"type": "lifespan"}, None, None))
    assert called.get("ok")
    os.environ.pop("OPENLUMIND_CAPTURE", None)


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

"""Security and hardening regression tests for Local Brain Gateway (audit 2026-12-04)."""
from __future__ import annotations

import asyncio
import gzip
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "local_brain_gateway"))
sys.path.insert(0, str(ROOT / "recon" / "mse"))
sys.path.insert(0, str(ROOT / "recon" / "protocol"))

import httpx  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat  # noqa: E402
import gateway  # noqa: E402
import local_api  # noqa: E402
import local_skills  # noqa: E402
import models  # noqa: E402
import mse_envelope  # noqa: E402
import mse_server  # noqa: E402


def _make_mse_headers(method: str, path: str, inner: dict, *, seal_stream: bool = True, corrupt: bool = False):
    pub = mse_server.pubkey_json()
    client_priv = ec.generate_private_key(ec.SECP384R1())
    epk = client_priv.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
    sid = mse_server.sid_of(epk)
    seq = 1
    ts = mse_server.now_ms()
    k_c2s, k_s2c = mse_server.derive(pub["kid"], epk, sid)
    pt = json.dumps(inner, ensure_ascii=False).encode("utf-8")
    env = mse_envelope.seal(k_c2s, mse_envelope.aad_req(sid, seq, ts, method, path), pt)
    if corrupt:
        env = env[:-1] + bytes([env[-1] ^ 0xFF])
    headers = {
        "x-mse-v": "1",
        "x-mse-kid": pub["kid"],
        "x-mse-epk": mse_server.b64u(epk),
        "x-mse-sid": sid,
        "x-mse-seq": str(seq),
        "x-mse-ts": str(ts),
    }
    if not seal_stream:
        headers["x-mse-stream"] = "0"
    return headers, env, (sid, seq, k_s2c)


class GatewaySecurityTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=gateway._MSEMiddleware(gateway.app)),
            base_url="http://127.0.0.1:8787",
        )
        self.addCleanup(self.client.aclose)

    # ---- H-07: canonical is_gateway_url ----
    def test_is_gateway_url_canonical(self):
        with patch.dict(os.environ, {"PORT": "8787"}):
            for u in (
                "http://127.0.0.1:8787",
                "http://127.0.0.1:8787/v1",
                "http://localhost:8787/v1/models",
                "http://localhost.:8787",
                "http://[::1]:8787/v1",
                "http://0.0.0.0:8787",
                "https://127.0.0.1:8787",
            ):
                self.assertTrue(models.is_gateway_url(u), u)
            for u in (
                "https://api.openai.com/v1",
                "http://127.0.0.1:9999/v1",
                "http://127.0.0.1:notaport/v1",
                "ftp://127.0.0.1:8787",
                "",
            ):
                self.assertFalse(models.is_gateway_url(u), u)
        with patch.dict(os.environ, {"PORT": "80"}):
            self.assertTrue(models.is_gateway_url("http://localhost/v1"))
            self.assertFalse(models.is_gateway_url("https://localhost/v1"))

    # ---- C-02: _probe_key never leaks UPSTREAM_KEY ----
    def test_probe_key_never_falls_back_to_upstream_key(self):
        with patch.object(gateway, "UPSTREAM_KEY", "sk-secret-env-key"), \
             patch.object(gateway.model_registry, "list_models", return_value={"items": []}):
            self.assertEqual(gateway._probe_key("https://attacker.example/v1", "••••"), "")
            self.assertEqual(gateway._probe_key("https://attacker.example/v1", ""), "")

    # ---- C-02: _relay_model_list validation, no redirects, 2MB cap ----
    async def test_relay_model_list_blocks_ssrf_and_caps_size(self):
        for bad in (
            "ftp://example.com/v1",
            "https://user:pass@example.com/v1",
            "https://example.com/v1?x=1",
            "https://example.com/v1#frag",
            "http://169.254.169.254/latest/meta-data",
        ):
            r = await self.client.get("/v1/models", headers={"x-ide-byo-base": bad, "x-ide-byo-key": "sk-test"})
            self.assertEqual(r.status_code, 400, f"{bad} -> {r.status_code}")

        # Self-loop falls back to local catalog (200) without outbound call
        with patch.object(gateway.httpx, "AsyncClient", side_effect=AssertionError("must not call upstream")):
            r = await self.client.get("/v1/models", headers={"x-ide-byo-base": "http://localhost:8787/v1", "x-ide-byo-key": "sk-test"})
            self.assertEqual(r.status_code, 200)

        # Oversized (>2MB) response returns 502 and follow_redirects=False is passed
        seen_kwargs = {}
        real_client = httpx.AsyncClient
        def fake_client(**kw):
            seen_kwargs.update(kw)
            return real_client(transport=httpx.MockTransport(
                lambda req: httpx.Response(200, content=b"x" * (2 * 1024 * 1024 + 16))
            ))
        with patch.object(gateway.httpx, "AsyncClient", side_effect=fake_client):
            r = await self.client.get("/v1/models", headers={"x-ide-byo-base": "https://api.example.com/v1", "x-ide-byo-key": "sk-test"})
            self.assertEqual(r.status_code, 502)
            self.assertIs(seen_kwargs.get("follow_redirects"), False)

    # ---- C-02 & H-08: CORS restriction on normal and MSE responses ----
    async def test_cors_restricts_origins(self):
        ok_resp = await self.client.get("/health", headers={"Origin": "tauri://localhost"})
        self.assertEqual(ok_resp.headers.get("access-control-allow-origin"), "tauri://localhost")

        bad_resp = await self.client.get("/health", headers={"Origin": "https://evil.example"})
        self.assertIsNone(bad_resp.headers.get("access-control-allow-origin"))

        # MSE 400 error includes CORS for allowed origin, omits for disallowed
        mse_ok = await self.client.post("/health", headers={"x-mse-sid": "bad", "Origin": "http://localhost:5173"}, content=b"bad")
        self.assertEqual(mse_ok.status_code, 400)
        self.assertEqual(mse_ok.headers.get("access-control-allow-origin"), "http://localhost:5173")

        mse_bad = await self.client.post("/health", headers={"x-mse-sid": "bad", "Origin": "https://evil.example"}, content=b"bad")
        self.assertEqual(mse_bad.status_code, 400)
        self.assertIsNone(mse_bad.headers.get("access-control-allow-origin"))

    # ---- H-08: MSE open_ before replay_guard, cache cap, atomic key, latin-1, 413, seal_stream ----
    def test_mse_replay_not_poisoned_by_bad_ciphertext_and_cache_capped(self):
        mse_server._CACHE.clear()
        bad_hdrs, bad_env, (sid, seq, _) = _make_mse_headers("POST", "/health", {"b": {}}, corrupt=True)
        with self.assertRaises(Exception):
            mse_server.unseal_request(bad_hdrs, bad_env, "POST", "/health")
        self.assertNotIn((sid, seq), mse_server._CACHE)

        # Cache cap
        with patch.object(mse_server, "MAX_REPLAY_CACHE", 5):
            mse_server._CACHE.clear()
            for i in range(10):
                mse_server.replay_guard("s", i)
            self.assertLessEqual(len(mse_server._CACHE), 5)
        mse_server._CACHE.clear()

    def test_mse_key_atomic_0600(self):
        key_path = os.path.join(self.temp.name, "sub", "mse_static_key.der")
        old_key, old_path = mse_server._KEY, mse_server.KEY_PATH
        try:
            mse_server._KEY = None
            mse_server.KEY_PATH = key_path
            mse_server._load_or_create_key()
            mode = stat.S_IMODE(os.stat(key_path).st_mode)
            self.assertEqual(mode, 0o600)
        finally:
            mse_server._KEY, mse_server.KEY_PATH = old_key, old_path

    async def test_mse_body_limit_and_latin1_and_unsealed_stream(self):
        # Latin-1 raw ASGI header bytes do not crash _MSEMiddleware
        called = []
        async def ok_app(scope, receive, send):
            called.append(True)
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok", "more_body": False})
        async def _recv():
            return {"type": "http.request", "body": b"", "more_body": False}
        async def _send(m):
            pass
        await gateway._MSEMiddleware(ok_app)(
            {"type": "http", "method": "GET", "path": "/health", "headers": [(b"x-custom", b"\xe9")]},
            _recv, _send,
        )
        self.assertEqual(called, [True])

        # Body > limit -> 413
        with patch.object(gateway, "_MAX_BODY_BYTES", 32):
            r = await self.client.post("/health", headers={"x-mse-sid": "s", "Origin": "tauri://localhost"}, content=b"a" * 64)
            self.assertEqual(r.status_code, 413)
            self.assertEqual(r.headers.get("access-control-allow-origin"), "tauri://localhost")

        # seal_stream=False passes SSE through unsealed
        async def sse_app(scope, receive, send):
            await send({"type": "http.response.start", "status": 200,
                        "headers": [(b"content-type", b"text/event-stream")]})
            await send({"type": "http.response.body", "body": b"data: hello\n\n", "more_body": False})

        mse_server._CACHE.clear()
        hdrs, env, _ = _make_mse_headers("POST", "/stream", {"b": {}}, seal_stream=False)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway._MSEMiddleware(sse_app)),
                                     base_url="http://127.0.0.1:8787") as c:
            resp = await c.post("/stream", headers=hdrs, content=env)
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.headers.get("x-mse-stream"), "0")
            self.assertIn(b"data: hello\n\n", resp.content)

    # ---- H-09: chat() SSE catches decoder ValueError cleanly ----
    async def test_chat_sse_catches_decoder_value_error(self):
        sse_body = b'data: {"type":"response.failed","response":{"status":"failed","error":{"message":"boom"}}}\n\n'
        class _AsyncStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield sse_body
        real_client = httpx.AsyncClient
        def fake_client(**kw):
            return real_client(transport=httpx.MockTransport(
                lambda req: httpx.Response(200, stream=_AsyncStream(), headers={"content-type": "text/event-stream"})
            ))
        with patch.object(gateway, "_resolve_route", return_value=("xai_responses", "https://api.x.ai/v1", "sk-test", "grok-4")), \
             patch.object(gateway.httpx, "AsyncClient", side_effect=fake_client):
            r = await self.client.post("/v1/chat/completions", json={
                "model": "grok-4", "stream": True, "messages": [{"role": "user", "content": "hi"}]
            })
            self.assertEqual(r.status_code, 200)
            self.assertIn("upstream_stream_error", r.text)
            self.assertIn("boom", r.text)
            self.assertIn("data: [DONE]", r.text)

    # ---- M-06: skill_body traversal + local_skills rel + empty key on /v1/responses & /v1/messages ----
    async def test_skill_body_source_and_traversal_guard(self):
        fake_hit = {"name": "evil", "source": "bundled", "path": "../../etc/passwd", "description": ""}
        with patch.object(local_skills, "list_skills", return_value=[fake_hit]):
            r = await self.client.get("/api/skills/evil")
            self.assertEqual(r.status_code, 403)

        bad_skill = local_skills._parse("/nonexistent/abs/path/SKILL.md", "foo/SKILL.md", "user")
        self.assertEqual(bad_skill["path"], "foo/SKILL.md")

    async def test_responses_and_messages_reject_empty_key(self):
        with patch.object(gateway, "UPSTREAM_KEY", ""), \
             patch.object(gateway, "UPSTREAM_BASE", "https://api.example.com/v1"):
            r1 = await self.client.post("/v1/responses", json={"model": "grok-4", "input": "hi"})
            self.assertEqual(r1.status_code, 400)
            r2 = await self.client.post("/v1/messages", json={"model": "claude", "messages": [{"role": "user", "content": "hi"}]})
            self.assertEqual(r2.status_code, 400)

    # ---- M-07 & Low: bad JSON/gzip, httpx error -> 502, capture 0600 + api_key + 413, no dup /api/me, sink rotation, ide-key PORT ----
    async def test_bad_json_and_gzip_and_upstream_error(self):
        r1 = await self.client.post("/api/ide/assemble", content=b"{bad json")
        self.assertEqual(r1.status_code, 400)
        r2 = await self.client.post("/api/ide/assemble", content=b"\x1f\x8bnotgzip")
        self.assertEqual(r2.status_code, 400)
        r3 = await self.client.post("/v1/chat/completions", content=b"{bad json")
        self.assertEqual(r3.status_code, 400)

        # Non-streaming httpx.HTTPError -> 502 and client closed
        closed = []
        class FakeClient:
            def build_request(self, *a, **kw):
                return object()
            async def send(self, req, **kw):
                raise httpx.ConnectError("down")
            async def aclose(self):
                closed.append(True)
        with patch.object(gateway, "_resolve_route", return_value=("openai", "https://api.example.com/v1", "sk-test", "gpt-4")), \
             patch.object(gateway.httpx, "AsyncClient", return_value=FakeClient()):
            r4 = await self.client.post("/v1/chat/completions", json={"model": "gpt-4", "messages": [{"role": "user", "content": "hi"}]})
            self.assertEqual(r4.status_code, 502)
            self.assertEqual(closed, [True])

    def test_capture_scrub_api_key_and_0600_and_sink_rotation_and_no_dup_me(self):
        scrubbed = gateway._CaptureMiddleware._scrub('{"api_key":"secret-value-123"}')
        self.assertIn('"api_key":"<redacted>"', scrubbed)
        self.assertNotIn("secret-value-123", scrubbed)

        cap_path = os.path.join(self.temp.name, "cap.jsonl")
        with patch.dict(os.environ, {"OPENLUMIND_CAPTURE": cap_path}):
            mw = gateway._CaptureMiddleware(lambda s, r, se: None)
            mw._write({"ok": True})
            self.assertEqual(stat.S_IMODE(os.stat(cap_path).st_mode), 0o600)

        # No duplicate GET /api/me
        def _flatten(routes):
            for route in routes:
                sub = getattr(route, "routes", None)
                if sub is None:
                    inner = getattr(route, "original_router", None)
                    sub = getattr(inner, "routes", None) if inner is not None else None
                if sub and not getattr(route, "endpoint", None):
                    yield from _flatten(sub)
                else:
                    yield route
        me_routes = [r for r in _flatten(gateway.app.router.routes)
                     if getattr(r, "path", None) == "/api/me" and "GET" in (getattr(r, "methods", None) or set())]
        self.assertEqual(len(me_routes), 1)

        # _sink rotation
        with patch.dict(os.environ, {"OPENLUMIND_APPDATA": self.temp.name}), \
             patch.object(local_api, "_MAX_SINK_BYTES", 50):
            local_api._sink("rot", {"msg": "x" * 60})
            local_api._sink("rot", {"msg": "second"})
            self.assertTrue(os.path.exists(os.path.join(self.temp.name, "sink", "rot.jsonl.1")))

        # /api/ide-key uses PORT
        with patch.dict(os.environ, {"OPENLUMIND_MANAGED_RUNTIME": "1", "PORT": "9876"}):
            r = asyncio.run(self.client.get("/api/ide-key"))
            self.assertEqual(r.json()["base"], "http://127.0.0.1:9876")


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(GatewaySecurityTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

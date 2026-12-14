#!/usr/bin/env python3
"""P0-1 断流字节续传回归夹具。

覆盖：
1. /v1/chat/completions、/v1/responses、/v1/messages 流式断流后经 POST /v1/stream/resume 从末字节续传，
   上游仅被调用一次（不重复计费）。
2. 单 run 最多续传 2 次，第 3 次返回 409 拒绝。
3. 不存在（404）、偏移越界（409）、TTL 过期与内存上限淘汰（410）。
4. 未带 x-ide-stream-resume 的正常完整流零额外开销（不进续传缓存）。
"""
import asyncio
import json
import os
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

_STATE = tempfile.TemporaryDirectory(prefix="openlumind-p01-resume-")
os.environ.setdefault("OPENLUMIND_DATA_DIR", _STATE.name)
os.environ.setdefault("OPENLUMIND_SKILLS_DIR", str(Path(_STATE.name) / "skills"))
os.environ.setdefault("OPENLUMIND_APPDATA", _STATE.name)
os.environ.setdefault("OPENLUMIND_MODELS_JSON", str(Path(_STATE.name) / "custom-models.json"))
os.environ["OPENLUMIND_MANAGED_RUNTIME"] = "0"
os.environ.pop("OPENLUMIND_RUNTIME_TOKEN", None)
os.environ.pop("PROMPTS_DIR", None)
os.environ.pop("KNOWLEDGE_DIR", None)

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "local_brain_gateway"))
sys.path.insert(0, str(ROOT / "recon" / "protocol"))

import httpx  # noqa: E402
import gateway  # noqa: E402
import models  # noqa: E402

P = 0
F = 0


def ok(cond, msg):
    global P, F
    if cond:
        P += 1
        print(f"  PASS  {msg}")
    else:
        F += 1
        print(f"  FAIL  {msg}")


class _ChunkedByteStream(httpx.AsyncByteStream):
    def __init__(self, chunks, *, delay_after_first=0.0):
        self._chunks = list(chunks)
        self._delay = delay_after_first

    async def __aiter__(self):
        for idx, ch in enumerate(self._chunks):
            yield ch
            if idx == 0 and self._delay > 0:
                await asyncio.sleep(self._delay)


class StreamingUpstream:
    def __init__(self):
        self.requests = []
        self.replies = []

    def queue_stream(self, chunks, *, status=200, delay_after_first=0.0):
        self.replies.append((status, list(chunks), delay_after_first))

    async def __call__(self, request):
        self.requests.append(request)
        if not self.replies:
            raise AssertionError(f"unexpected upstream request: {request.method} {request.url}")
        status, chunks, delay = self.replies.pop(0)
        return httpx.Response(
            status,
            stream=_ChunkedByteStream(chunks, delay_after_first=delay),
            headers={"content-type": "text/event-stream"},
            request=request,
        )


_UPSTREAM = None


async def _patched_transport(_transport, request):
    return await _UPSTREAM(request)


@contextmanager
def fake_upstream(upstream):
    global _UPSTREAM
    previous = _UPSTREAM
    _UPSTREAM = upstream
    try:
        with patch.object(httpx.AsyncHTTPTransport, "handle_async_request", _patched_transport):
            yield upstream
    finally:
        _UPSTREAM = previous


def _byo_headers(**extra):
    h = {
        "content-type": "application/json",
        "x-ide-byo-base": "https://upstream.example/v1",
        "x-ide-byo-key": "sk-test-fixture",
    }
    h.update(extra)
    return h


async def _read_n_bytes_then_drop(client, method, url, *, headers, json_body, cut_bytes):
    collected = bytearray()
    resp_headers = {}
    status_code = 0
    async with client.stream(method, url, headers=headers, json=json_body) as resp:
        status_code = resp.status_code
        resp_headers = dict(resp.headers)
        async for chunk in resp.aiter_bytes():
            collected.extend(chunk)
            if len(collected) >= cut_bytes:
                break
    return status_code, resp_headers, bytes(collected[:cut_bytes])


async def run_all():
    store = getattr(gateway, "_STREAM_RESUME_STORE", None)
    if store is not None:
        store.clear()
    try:
        os.unlink(models.STORE)
    except FileNotFoundError:
        pass
    models.update_model({
        "id": "custom:mock-openai",
        "name": "mock",
        "protocol": "openai",
        "responsesFirst": False,
        "baseUrl": "https://upstream.example/v1",
        "upstreamBase": "https://upstream.example/v1",
        "apiKey": "sk-test-fixture",
    })

    # 1. /v1/chat/completions 断流后从精确字节偏移续传，上游只调用 1 次
    chunks = [
        b'data: {"choices":[{"delta":{"content":"\xe4\xbd\xa0"}}]}\n\n',
        b'data: {"choices":[{"delta":{"content":"\xe5\xa5\xbd\xe4\xb8\x96\xe7\x95\x8c"}}]}\n\n',
        b"data: [DONE]\n\n",
    ]
    full_expected = b"".join(chunks)
    cut_n = len(chunks[0]) + 10  # 故意切在第二个 SSE 帧与多字节 UTF-8 字符中间

    up = StreamingUpstream()
    up.queue_stream(chunks, delay_after_first=0.05)
    with fake_upstream(up):
        transport = httpx.ASGITransport(app=gateway.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://gateway.local") as client:
            st1, hdr1, part1 = await _read_n_bytes_then_drop(
                client,
                "POST",
                "/v1/chat/completions",
                headers=_byo_headers(
                    **{
                        "x-ide-stream-resume": "1",
                        "x-ide-session-id": "sess-chat-1",
                        "x-ide-run-id": "run-chat-1",
                    }
                ),
                json_body={"model": "mock", "stream": True, "messages": [{"role": "user", "content": "hi"}]},
                cut_bytes=cut_n,
            )
            ok(st1 == 200, f"chat initial stream status=200 (got {st1})")
            ok(len(part1) == cut_n, f"initial client stopped at {cut_n} bytes (got {len(part1)})")
            ok(hdr1.get("x-ide-run-id") == "run-chat-1", "initial response echoes x-ide-run-id")

            r_res = await client.post(
                "/v1/stream/resume",
                json={"session": "sess-chat-1", "run": "run-chat-1", "offset": cut_n},
            )
            ok(r_res.status_code == 200, f"chat resume status=200 (got {r_res.status_code})")
            ok(part1 + r_res.content == full_expected, "resumed bytes reassemble exact full SSE stream")
            ok(len(up.requests) == 1, f"upstream invoked exactly once across resume (got {len(up.requests)})")

    # 2. /v1/responses 与 /v1/messages 均支持断流续传，且未传 run_id 时由响应头下发
    for path, extra_hdr, body, proto_chunks in (
        (
            "/v1/responses",
            {"x-ide-byo-proto": "xai_responses"},
            {"model": "mock", "stream": True, "input": [{"role": "user", "content": "hi"}]},
            [
                b'data: {"type":"response.output_text.delta","delta":"part1-"}\n\n',
                b'data: {"type":"response.output_text.delta","delta":"part2"}\n\n',
                b'data: {"type":"response.completed","response":{"status":"completed"}}\n\n',
            ],
        ),
        (
            "/v1/messages",
            {"x-ide-byo-proto": "anthropic"},
            {"model": "mock", "stream": True, "max_tokens": 64, "messages": [{"role": "user", "content": "hi"}]},
            [
                b'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"part1-"}}\n\n',
                b'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"part2"}}\n\n',
                b'data: {"type":"message_stop"}\n\n',
            ],
        ),
    ):
        proto_full = b"".join(proto_chunks)
        cut_p = len(proto_chunks[0])
        up = StreamingUpstream()
        up.queue_stream(proto_chunks, delay_after_first=0.05)
        with fake_upstream(up):
            transport = httpx.ASGITransport(app=gateway.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://gateway.local") as client:
                hdrs = _byo_headers(**{"x-ide-stream-resume": "1", "x-ide-session-id": "sess-proto"}, **extra_hdr)
                st, rh, p1 = await _read_n_bytes_then_drop(
                    client, "POST", path, headers=hdrs, json_body=body, cut_bytes=cut_p
                )
                run_tok = rh.get("x-ide-run-id", "")
                ok(st == 200 and bool(run_tok), f"{path} issued run_id header ({run_tok!r})")
                r2 = await client.post(
                    "/v1/stream/resume",
                    json={"session": "sess-proto", "run": run_tok, "offset": cut_p},
                )
                ok(r2.status_code == 200 and p1 + r2.content == proto_full, f"{path} resume exact remainder")
                ok(len(up.requests) == 1, f"{path} upstream invoked once (got {len(up.requests)})")

    # 3. 单 run 最多续传 2 次，第 3 次返回 409 且不重发上游
    c3 = [
        b'data: {"choices":[{"delta":{"content":"A"}}]}\n\n',
        b'data: {"choices":[{"delta":{"content":"B"}}]}\n\n',
        b'data: {"choices":[{"delta":{"content":"C"}}]}\n\n',
        b"data: [DONE]\n\n",
    ]
    full3 = b"".join(c3)
    up = StreamingUpstream()
    up.queue_stream(c3, delay_after_first=0.02)
    with fake_upstream(up):
        transport = httpx.ASGITransport(app=gateway.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://gateway.local") as client:
            _, _, p1 = await _read_n_bytes_then_drop(
                client,
                "POST",
                "/v1/chat/completions",
                headers=_byo_headers(
                    **{
                        "x-ide-stream-resume": "1",
                        "x-ide-session-id": "sess-cap",
                        "x-ide-run-id": "run-cap",
                    }
                ),
                json_body={"model": "mock", "stream": True, "messages": [{"role": "user", "content": "hi"}]},
                cut_bytes=len(c3[0]),
            )
            # 第 1 次续传，再截取一部分
            st_r1, _, p2 = await _read_n_bytes_then_drop(
                client,
                "POST",
                "/v1/stream/resume",
                headers={"content-type": "application/json"},
                json_body={"session": "sess-cap", "run": "run-cap", "offset": len(p1)},
                cut_bytes=len(c3[1]),
            )
            ok(st_r1 == 200, f"1st resume succeeded (got {st_r1})")
            # 第 2 次续传，拿到结尾
            r_r2 = await client.post(
                "/v1/stream/resume",
                json={"session": "sess-cap", "run": "run-cap", "offset": len(p1) + len(p2)},
            )
            ok(r_r2.status_code == 200 and p1 + p2 + r_r2.content == full3, "2nd resume succeeded with full stream")
            # 第 3 次续传 -> 必须拒绝（409）
            r_r3 = await client.post(
                "/v1/stream/resume",
                json={"session": "sess-cap", "run": "run-cap", "offset": len(p1) + len(p2)},
            )
            ok(r_r3.status_code == 409, f"3rd resume rejected with 409 (got {r_r3.status_code})")
            ok(len(up.requests) == 1, f"upstream still called once after 3 resume attempts (got {len(up.requests)})")

    # 4. 错误码：不存在 404、偏移越界 409、TTL 过期 410、内存上限淘汰 410
    transport = httpx.ASGITransport(app=gateway.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://gateway.local") as client:
        r404 = await client.post("/v1/stream/resume", json={"session": "no-such", "run": "no-run", "offset": 0})
        ok(r404.status_code == 404, f"unknown run returns 404 (got {r404.status_code})")

        r409_off = await client.post("/v1/stream/resume", json={"session": "sess-cap", "run": "run-cap", "offset": 999999})
        ok(r409_off.status_code == 409, f"out-of-range offset returns 409 (got {r409_off.status_code})")

    # TTL 过期 -> 410
    store = gateway._STREAM_RESUME_STORE
    orig_ttl = store.ttl_secs
    orig_total = store.max_total_bytes
    try:
        store.clear()
        store.ttl_secs = 0.05
        up = StreamingUpstream()
        up.queue_stream([b'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', b"data: [DONE]\n\n"])
        with fake_upstream(up):
            async with httpx.AsyncClient(transport=transport, base_url="http://gateway.local") as client:
                r = await client.post(
                    "/v1/chat/completions",
                    headers=_byo_headers(**{"x-ide-stream-resume": "1", "x-ide-session-id": "s-ttl", "x-ide-run-id": "r-ttl"}),
                    json={"model": "mock", "stream": True, "messages": [{"role": "user", "content": "hi"}]},
                )
                ok(r.status_code == 200, "ttl fixture initial stream 200")
                await asyncio.sleep(0.08)
                r410 = await client.post("/v1/stream/resume", json={"session": "s-ttl", "run": "r-ttl", "offset": 0})
                ok(r410.status_code == 410, f"expired run returns 410 (got {r410.status_code})")

        # 内存上限淘汰 -> 旧 run 返回 410
        store.clear()
        store.ttl_secs = 300.0
        store.max_total_bytes = 60
        up = StreamingUpstream()
        up.queue_stream([b'data: {"c":"' + b"x" * 25 + b'"}\n\n', b"data: [DONE]\n\n"])
        up.queue_stream([b'data: {"c":"' + b"y" * 25 + b'"}\n\n', b"data: [DONE]\n\n"])
        with fake_upstream(up):
            async with httpx.AsyncClient(transport=transport, base_url="http://gateway.local") as client:
                await client.post(
                    "/v1/chat/completions",
                    headers=_byo_headers(**{"x-ide-stream-resume": "1", "x-ide-session-id": "s-mem", "x-ide-run-id": "r-mem-1"}),
                    json={"model": "mock", "stream": True, "messages": [{"role": "user", "content": "hi"}]},
                )
                await client.post(
                    "/v1/chat/completions",
                    headers=_byo_headers(**{"x-ide-stream-resume": "1", "x-ide-session-id": "s-mem", "x-ide-run-id": "r-mem-2"}),
                    json={"model": "mock", "stream": True, "messages": [{"role": "user", "content": "hi"}]},
                )
                r_evicted = await client.post("/v1/stream/resume", json={"session": "s-mem", "run": "r-mem-1", "offset": 0})
                r_kept = await client.post("/v1/stream/resume", json={"session": "s-mem", "run": "r-mem-2", "offset": 0})
                ok(r_evicted.status_code == 410, f"evicted old run returns 410 (got {r_evicted.status_code})")
                ok(r_kept.status_code == 200, f"newest run stays resumable (got {r_kept.status_code})")
    finally:
        store.ttl_secs = orig_ttl
        store.max_total_bytes = orig_total
        store.clear()

    # 5. 正常完整流（不带 x-ide-stream-resume）零额外开销
    up = StreamingUpstream()
    up.queue_stream([b'data: {"choices":[{"delta":{"content":"plain"}}]}\n\n', b"data: [DONE]\n\n"])
    with fake_upstream(up):
        async with httpx.AsyncClient(transport=transport, base_url="http://gateway.local") as client:
            r_plain = await client.post(
                "/v1/chat/completions",
                headers=_byo_headers(**{"x-ide-session-id": "s-plain", "x-ide-run-id": "r-plain"}),
                json={"model": "mock", "stream": True, "messages": [{"role": "user", "content": "hi"}]},
            )
            ok(r_plain.status_code == 200 and b"plain" in r_plain.content, "normal stream without resume header succeeds")
            ok(store.active_count() == 0, f"normal stream leaves zero entries in resume store (got {store.active_count()})")
            ok("x-ide-stream-resume" not in r_plain.headers, "normal stream does not emit resume header")


if __name__ == "__main__":
    asyncio.run(run_all())
    print(f"\n==== RESULT: {P} passed, {F} failed ====")
    sys.exit(0 if F == 0 and P > 0 else 1)

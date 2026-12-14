"""A13/V12-V13 三协议续传与 StreamGuard 联合回归。

覆盖：
1. Chat / Responses / Anthropic 校验通过后，下游在 UTF-8 字符中间断流，
   /v1/stream/resume 从精确字节偏移续读；拼合字节与原始校验流一致，
   工具调用 ID 与 usage 各只出现一次，上游只调用一次。
2. 上游残缺参数、无终止帧、变号、传输截断、超过上限时返回 502
   [OL_STREAM_INCOMPLETE]，且续传缓存没有登记，/v1/stream/resume 返回 404。
3. 合法流超过旧 8 MiB 单条缓存上限时完整交付且仍可续传；
   缓存容量不足时完整交付但明确关闭续传（x-ide-stream-resume: 0），绝不 200 截断。
4. 续传错误码：400 非法/缺失标识、404 不存在、409 偏移冲突、410 过期。
"""
import asyncio
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx

state = tempfile.TemporaryDirectory(prefix="ol-a13-resume-")
root = Path(state.name)
os.environ.update(
    OPENLUMIND_DATA_DIR=str(root),
    OPENLUMIND_APPDATA=str(root),
    OPENLUMIND_SKILLS_DIR=str(root / "skills"),
    OPENLUMIND_MANAGED_RUNTIME="1",
    OPENLUMIND_MODELS_JSON=str(root / "models.json"),
    AUTO_KNOWLEDGE="0",
)
for key in ("OPENLUMIND_RUNTIME_TOKEN", "OPENLUMIND_CAPTURE", "OPENLUMIND_WALL_AUTO_ADVISOR"):
    os.environ.pop(key, None)
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "local_brain_gateway"))
import gateway  # noqa: E402
import models  # noqa: E402


def sse(event):
    payload = event if isinstance(event, str) else json.dumps(event, ensure_ascii=False)
    return f"data: {payload}\n\n".encode()


CHAT_START = {
    "choices": [{"index": 0, "delta": {"tool_calls": [{
        "index": 0, "id": "call_a13", "type": "function",
        "function": {"name": "write_file", "arguments": '{"path":"a'},
    }]}}],
}
CHAT_TAIL = {
    "choices": [{"index": 0, "delta": {"tool_calls": [{
        "index": 0, "function": {"arguments": '.txt","content":"你好"}'},
    }]}}],
}
CHAT_FINISH = {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}
CHAT_USAGE = {"choices": [], "usage": {"prompt_tokens": 11, "completion_tokens": 7}}

RESPONSES_ADDED = {
    "type": "response.output_item.added", "output_index": 0,
    "item": {"type": "function_call", "call_id": "call_a13", "name": "write_file"},
}
RESPONSES_DELTA_1 = {
    "type": "response.function_call_arguments.delta", "output_index": 0,
    "delta": '{"path":"a',
}
RESPONSES_DELTA_2 = {
    "type": "response.function_call_arguments.delta", "output_index": 0,
    "delta": '.txt","content":"你好"}',
}
RESPONSES_COMPLETED = {
    "type": "response.completed",
    "response": {"status": "completed", "usage": {"input_tokens": 11, "output_tokens": 7}},
}

ANTHROPIC_START = {
    "type": "content_block_start", "index": 0,
    "content_block": {"type": "tool_use", "id": "call_a13", "name": "write_file", "input": {}},
}
ANTHROPIC_DELTA_1 = {
    "type": "content_block_delta", "index": 0,
    "delta": {"type": "input_json_delta", "partial_json": '{"path":"a'},
}
ANTHROPIC_DELTA_2 = {
    "type": "content_block_delta", "index": 0,
    "delta": {"type": "input_json_delta", "partial_json": '.txt","content":"你好"}'},
}
ANTHROPIC_STOP = {"type": "content_block_stop", "index": 0}
ANTHROPIC_MESSAGE_DELTA = {
    "type": "message_delta", "delta": {"stop_reason": "tool_use"},
    "usage": {"output_tokens": 7},
}
ANTHROPIC_MESSAGE_STOP = {"type": "message_stop"}


def chat_stream():
    return [sse(CHAT_START), sse(CHAT_TAIL), sse(CHAT_FINISH), sse(CHAT_USAGE), sse("[DONE]")]


def responses_stream():
    return [
        sse(RESPONSES_ADDED), sse(RESPONSES_DELTA_1), sse(RESPONSES_DELTA_2),
        sse(RESPONSES_COMPLETED),
    ]


def anthropic_stream():
    return [
        sse(ANTHROPIC_START), sse(ANTHROPIC_DELTA_1), sse(ANTHROPIC_DELTA_2),
        sse(ANTHROPIC_STOP), sse(ANTHROPIC_MESSAGE_DELTA), sse(ANTHROPIC_MESSAGE_STOP),
    ]


class Provider(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length))
        self.server.calls.append((self.path, body))
        parts = list(self.server.parts)
        payload = b"".join(parts)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        # declared_extra > 0 模拟上游声明了比实际更长的正文后断连。
        self.send_header("Content-Length", str(len(payload) + self.server.declared_extra))
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            self.wfile.write(payload)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        self.close_connection = True


class ResumeGuard(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        gateway._STREAM_RESUME_STORE.clear()
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=gateway.app),
            base_url="http://gateway.local",
            timeout=15,
        )
        self.addAsyncCleanup(self.client.aclose)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        self.server.calls = []
        self.server.parts = []
        self.server.declared_extra = 0
        threading.Thread(target=self.server.serve_forever, args=(.01,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

        url = f"http://127.0.0.1:{self.server.server_port}/v1"
        for i, protocol in enumerate(("openai", "openai", "anthropic")):
            models.update_model(dict(
                id=f"m{i}", name=f"m{i}", protocol=protocol,
                upstreamBase=url, baseUrl=url, responsesFirst=False, context=128000,
            ))

    async def asyncTearDown(self):
        gateway._STREAM_RESUME_STORE.clear()

    def use(self, parts, *, declared_extra=0):
        self.server.calls.clear()
        self.server.parts = list(parts)
        self.server.declared_extra = declared_extra

    def body(self, i):
        messages = [{"role": "user", "content": "hi"}]
        if i == 0:
            return {"model": f"m{i}", "stream": True, "messages": messages}
        if i == 1:
            return {"model": f"m{i}", "stream": True, "input": messages}
        return {"model": f"m{i}", "stream": True, "max_tokens": 64, "messages": messages}

    def headers(self, session, run=None):
        headers = {
            "content-type": "application/json",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": session,
        }
        if run:
            headers["x-ide-run-id"] = run
        return headers

    async def read_then_drop(self, path, body, *, session, cut):
        collected = bytearray()
        async with self.client.stream(
            "POST", path, headers=self.headers(session), json=body
        ) as response:
            status = response.status_code
            headers = response.headers
            async for chunk in response.aiter_bytes():
                collected.extend(chunk)
                if len(collected) >= cut:
                    break
        return status, headers, bytes(collected[:cut])

    async def resume(self, session, run, offset):
        return await self.client.post(
            "/v1/stream/resume",
            json={"session": session, "run": run, "offset": offset},
        )

    async def test_verified_stream_resume_is_byte_exact_and_tool_usage_once(self):
        cases = (
            ("/v1/chat/completions", 0, chat_stream(), 'call_a13'),
            ("/v1/responses", 1, responses_stream(), 'call_a13'),
            ("/v1/messages", 2, anthropic_stream(), 'call_a13'),
        )
        for path, i, parts, call_id in cases:
            with self.subTest(path=path):
                full = b"".join(parts)
                cut = full.index("你".encode("utf-8")) + 1
                with self.assertRaises(UnicodeDecodeError):
                    full[:cut].decode("utf-8")
                self.use(parts)
                status, headers, first = await self.read_then_drop(
                    path, self.body(i), session=f"s-exact-{i}", cut=cut
                )
                self.assertEqual(status, 200)
                self.assertEqual(first, full[:cut])
                self.assertEqual(headers.get("x-ide-stream-resume"), "1")
                run = headers.get("x-ide-run-id")
                self.assertTrue(run)

                resumed = await self.resume(f"s-exact-{i}", run, cut)
                self.assertEqual(resumed.status_code, 200, resumed.text)
                joined = first + resumed.content
                self.assertEqual(joined, full)
                decoded = joined.decode("utf-8")
                self.assertIn("你好", decoded)
                self.assertEqual(decoded.count(call_id), 1)
                self.assertEqual(decoded.count('"usage"'), 1)
                self.assertEqual(len(self.server.calls), 1, "resume must not call upstream again")

    async def test_incomplete_or_malformed_upstream_never_registers_resume(self):
        cases = (
            # Chat: 残缺参数带 [DONE] / 完整工具但无终止帧 / 变号 / 传输截断
            ("/v1/chat/completions", 0, [sse(CHAT_START), sse(CHAT_FINISH), sse("[DONE]")], 0),
            ("/v1/chat/completions", 0, [sse(CHAT_START), sse(CHAT_TAIL), sse(CHAT_FINISH)], 0),
            ("/v1/chat/completions", 0, [
                sse(CHAT_START),
                sse({"choices": [{"index": 0, "delta": {"tool_calls": [{
                    "index": 0, "id": "call_other",
                    "function": {"arguments": '.txt","content":"你好"}'},
                }]}}]}),
                sse(CHAT_FINISH), sse("[DONE]"),
            ], 0),
            ("/v1/chat/completions", 0, [sse(CHAT_START)], 64),
            # Responses: 残缺参数带 completed / 无 completed / 重号 / 传输截断
            ("/v1/responses", 1, [sse(RESPONSES_ADDED), sse(RESPONSES_DELTA_1), sse(RESPONSES_COMPLETED)], 0),
            ("/v1/responses", 1, [sse(RESPONSES_ADDED), sse(RESPONSES_DELTA_1), sse(RESPONSES_DELTA_2)], 0),
            ("/v1/responses", 1, [
                sse(RESPONSES_ADDED),
                sse({**RESPONSES_ADDED, "item": {**RESPONSES_ADDED["item"], "call_id": "call_other"}}),
                sse(RESPONSES_DELTA_1), sse(RESPONSES_DELTA_2), sse(RESPONSES_COMPLETED),
            ], 0),
            ("/v1/responses", 1, [sse(RESPONSES_ADDED)], 64),
            # Anthropic: 残缺参数带 message_stop / 无 message_stop / 重号 / 传输截断
            ("/v1/messages", 2, [
                sse(ANTHROPIC_START), sse(ANTHROPIC_DELTA_1), sse(ANTHROPIC_STOP),
                sse(ANTHROPIC_MESSAGE_DELTA), sse(ANTHROPIC_MESSAGE_STOP),
            ], 0),
            ("/v1/messages", 2, [
                sse(ANTHROPIC_START), sse(ANTHROPIC_DELTA_1), sse(ANTHROPIC_DELTA_2),
                sse(ANTHROPIC_STOP), sse(ANTHROPIC_MESSAGE_DELTA),
            ], 0),
            ("/v1/messages", 2, [
                sse(ANTHROPIC_START),
                sse({**ANTHROPIC_START, "content_block": {
                    **ANTHROPIC_START["content_block"], "id": "call_other"}}),
                sse(ANTHROPIC_DELTA_1), sse(ANTHROPIC_DELTA_2), sse(ANTHROPIC_STOP),
                sse(ANTHROPIC_MESSAGE_DELTA), sse(ANTHROPIC_MESSAGE_STOP),
            ], 0),
            ("/v1/messages", 2, [sse(ANTHROPIC_START)], 64),
        )
        for index, (path, i, parts, declared_extra) in enumerate(cases):
            with self.subTest(path=path, case=index):
                self.use(parts, declared_extra=declared_extra)
                session = f"s-bad-{index}"
                run = f"r-bad-{index}"
                response = await self.client.post(
                    path, headers=self.headers(session, run), json=self.body(i)
                )
                self.assertEqual(response.status_code, 502, response.text[:240])
                detail = response.json().get("detail", "")
                self.assertTrue(detail.startswith("[OL_STREAM_INCOMPLETE]"), detail[:200])
                self.assertNotIn("call_a13", response.text)
                self.assertNotIn("call_other", response.text)

                resumed = await self.resume(session, run, 0)
                self.assertEqual(resumed.status_code, 404, resumed.text)
                self.assertEqual(resumed.json()["error"]["code"], "stream_resume_not_found")
                self.assertEqual(len(self.server.calls), 1, "incomplete stream must not be retried")
                self.assertEqual(gateway._STREAM_RESUME_STORE.active_count(), 0)

    async def test_stream_over_limit_is_502_and_not_cached(self):
        original = gateway._STREAM_MAX_BYTES
        self.assertEqual(original, 16 * 1024 * 1024)
        self.assertGreaterEqual(gateway._STREAM_RESUME_MAX_BYTES_PER_RUN, original)
        try:
            gateway._STREAM_MAX_BYTES = 1024
            parts = [sse({"choices": [{"delta": {"content": "x" * 2000}}]}), sse("[DONE]")]
            self.use(parts)
            response = await self.client.post(
                "/v1/chat/completions",
                headers=self.headers("s-oversize", "r-oversize"),
                json=self.body(0),
            )
            self.assertEqual(response.status_code, 502)
            self.assertIn("大小上限", response.json().get("detail", ""))
            resumed = await self.resume("s-oversize", "r-oversize", 0)
            self.assertEqual(resumed.status_code, 404)
            self.assertEqual(len(self.server.calls), 1)
        finally:
            gateway._STREAM_MAX_BYTES = original

    async def test_verified_stream_above_old_8mib_cache_is_full_and_resumable(self):
        blob = "x" * (8 * 1024 * 1024 + 256 * 1024)
        parts = [sse({"choices": [{"delta": {"content": blob}}]}), sse("[DONE]")]
        full = b"".join(parts)
        self.assertGreater(len(full), 8 * 1024 * 1024)
        self.use(parts)
        cut = len(full) // 2
        status, headers, first = await self.read_then_drop(
            "/v1/chat/completions", self.body(0), session="s-large", cut=cut
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("x-ide-stream-resume"), "1")
        self.assertEqual(first, full[:cut])
        run = headers.get("x-ide-run-id")
        resumed = await self.resume("s-large", run, cut)
        self.assertEqual(resumed.status_code, 200)
        self.assertEqual(first + resumed.content, full)
        self.assertEqual(len(self.server.calls), 1)

    async def test_cache_capacity_shortfall_still_delivers_verified_stream(self):
        store = gateway._STREAM_RESUME_STORE
        original = store.max_bytes_per_run
        try:
            store.max_bytes_per_run = 128
            parts = [sse({"choices": [{"delta": {"content": "y" * 300}}]}), sse("[DONE]")]
            full = b"".join(parts)
            self.use(parts)
            response = await self.client.post(
                "/v1/chat/completions",
                headers=self.headers("s-fallback", "r-fallback"),
                json=self.body(0),
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, full, "validated stream must not be truncated")
            self.assertEqual(response.headers.get("x-ide-stream-resume"), "0")
            resumed = await self.resume("s-fallback", "r-fallback", 0)
            self.assertEqual(resumed.status_code, 404)
            self.assertEqual(len(self.server.calls), 1)
        finally:
            store.max_bytes_per_run = original

    async def test_resume_error_codes_are_exact(self):
        parts = chat_stream()
        full = b"".join(parts)
        self.use(parts)
        response = await self.client.post(
            "/v1/chat/completions",
            headers=self.headers("s-codes", "r-codes"),
            json=self.body(0),
        )
        self.assertEqual(response.status_code, 200)

        missing = await self.client.post("/v1/stream/resume", json={"offset": 0})
        self.assertEqual(missing.status_code, 400)
        self.assertEqual(missing.json()["error"]["code"], "stream_resume_missing_identity")

        negative = await self.resume("s-codes", "r-codes", -1)
        self.assertEqual(negative.status_code, 400)
        self.assertEqual(negative.json()["error"]["code"], "stream_resume_invalid_offset")

        non_int = await self.client.post(
            "/v1/stream/resume",
            json={"session": "s-codes", "run": "r-codes", "offset": "1"},
        )
        self.assertEqual(non_int.status_code, 400)
        self.assertEqual(non_int.json()["error"]["code"], "stream_resume_invalid_offset")

        unknown = await self.resume("s-missing", "r-missing", 0)
        self.assertEqual(unknown.status_code, 404)
        self.assertEqual(unknown.json()["error"]["code"], "stream_resume_not_found")

        ahead = await self.resume("s-codes", "r-codes", len(full) + 1)
        self.assertEqual(ahead.status_code, 409)
        self.assertEqual(ahead.json()["error"]["code"], "stream_resume_conflict")

        store = gateway._STREAM_RESUME_STORE
        original_ttl = store.ttl_secs
        try:
            store.ttl_secs = 0.01
            await asyncio.sleep(0.02)
            expired = await self.resume("s-codes", "r-codes", 0)
            self.assertEqual(expired.status_code, 410)
            self.assertEqual(expired.json()["error"]["code"], "stream_resume_expired")
        finally:
            store.ttl_secs = original_ttl


if __name__ == "__main__":
    class Result(unittest.TextTestResult):
        passed = 0

        def addSuccess(self, test):
            super().addSuccess(test)
            self.passed += 1

    runner = unittest.TextTestRunner(stream=sys.stdout, verbosity=2, resultclass=Result)
    result = unittest.main(testRunner=runner, exit=False).result
    print(f"{result.passed}/{result.testsRun} passed")
    sys.exit(0 if result.testsRun and result.wasSuccessful() and not result.skipped
             and result.passed == result.testsRun else 1)

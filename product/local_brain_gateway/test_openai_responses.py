#!/usr/bin/env python3
"""P0 回归：OpenAI 兼容模型在 0.14.32 起是 Responses-first。

事故形状：0.14.32 前端把所有 `protocol=openai` 的模型先发到网关
`POST /v1/responses`，只有拿到 404/405/501 才退回 `/v1/chat/completions`。
网关 `/v1/responses` 沿用 0.14.31 之前的校验，只允许 `xai_responses`，
于是 openai 模型的第一跳被 400「请求协议与模型配置不一致」直接拒绝；
400 不在客户端的回退状态集合里，聊天与设置页「测试调用」对所有
OpenAI 兼容自定义模型全灭。

这些用例钉的是连接而不是源码文本：真实 ASGI 请求穿过路由，假传输层记录
上游 URL 与请求体，断言只看客户端最终能观察到什么。变异验证：把
`wire not in (P.XAI, P.OPENAI)` 改回 `wire != P.XAI`，前三条会红；把
`_responses_unsupported` 从回退条件里删掉，400/422 用例会红。
"""
import asyncio
import json
import os
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

_STATE = tempfile.TemporaryDirectory(prefix="openlumind-p0-responses-")
os.environ.setdefault("OPENLUMIND_DATA_DIR", _STATE.name)
os.environ.setdefault("OPENLUMIND_SKILLS_DIR", str(Path(_STATE.name) / "skills"))
os.environ.setdefault("OPENLUMIND_APPDATA", _STATE.name)
os.environ.setdefault("OPENLUMIND_MODELS_JSON", str(Path(_STATE.name) / "custom-models.json"))
# 与真机一致：托管运行时的协议校验只在 MANAGED 分支生效；非托管分支没有这条 400，
# 不打开就测不到事故本身。
os.environ["OPENLUMIND_MANAGED_RUNTIME"] = "1"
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


class Upstream:
    """假上游：按脚本逐条回包，并记录网关实际发出的请求。"""

    def __init__(self, replies=None):
        self.requests = []
        self.replies = list(replies or [])

    def queue(self, status, payload=None, *, content=None, content_type="application/json"):
        body = content if content is not None else json.dumps(payload or {}, ensure_ascii=False).encode()
        self.replies.append((status, body, content_type))

    async def __call__(self, request):
        self.requests.append(request)
        if not self.replies:
            raise AssertionError(f"unexpected upstream request: {request.method} {request.url}")
        status, body, content_type = self.replies.pop(0)
        return httpx.Response(status, content=body, headers={"content-type": content_type}, request=request)

    def paths(self):
        return [request.url.path for request in self.requests]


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


def reset_registry(*entries):
    try:
        os.unlink(models.STORE)
    except FileNotFoundError:
        pass
    for entry in entries:
        models.update_model(entry)


def model_entry(mid, name, protocol, base, **extra):
    entry = {
        "id": mid,
        "name": name,
        "protocol": protocol,
        "baseUrl": base,
        "upstreamBase": base,
    }
    entry.update(extra)
    return entry


async def post(path, payload, headers=None):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway.app), base_url="http://local") as client:
        return await client.post(path, json=payload, headers=headers or {})


def run(coro):
    return asyncio.run(coro)


def test_openai_protocol_responses_first_is_accepted():
    reset_registry(model_entry("wb-openai", "wb-openai", "openai", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(200, {"id": "resp_1", "object": "response", "output_text": "ok"})
    with fake_upstream(upstream):
        response = run(post("/v1/responses", {"model": "wb-openai", "input": "hi"}))
    ok(response.status_code == 200, f"protocol=openai 打 /v1/responses 放行（实得 {response.status_code}: {response.text[:160]}）")
    ok(upstream.paths() == ["/v1/responses"], f"上游收到 Responses 请求（实得 {upstream.paths()}）")
    if upstream.requests:
        body = json.loads(upstream.requests[0].content)
        ok("input" in body and "messages" not in body, "上游请求体是 Responses 形状（input 而非 messages）")


def test_aux_responses_translates_legacy_prompt_without_agent_injection():
    # 旧版「优化提示词」向 /responses 发送 messages；上游读不到 input 就会报 400。
    reset_registry(model_entry("wb-openai", "wb-openai", "openai", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(200, content=(
        b'data: {"type":"response.output_text.delta","delta":"improved"}\n\n'
        b'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'
    ), content_type="text/event-stream")
    messages = [{"role": "system", "content": "优化提示词"}, {"role": "user", "content": "检查工作区架构"}]
    with fake_upstream(upstream):
        response = run(post("/v1/responses", {
            "model": "wb-openai", "messages": messages, "stream": True, "max_tokens": 512,
            "tools": [{"type": "function", "function": {"name": "read_file"}}], "tool_choice": "auto",
        }, {"x-ide-aux": "enhance", "x-ide-mode": "agent", "x-ide-tools": ""}))
    ok(response.status_code == 200 and '"delta":"improved"' in response.text, "优化文本流返回客户端")
    ok(upstream.paths() == ["/v1/responses"], "辅助请求只向 Responses 上游发送一次")
    body = json.loads(upstream.requests[0].content)
    ok(body.get("input") == messages and "messages" not in body, "原始指令和草稿进入 input，无 Agent 注入")
    ok(body.get("max_output_tokens") == 512 and "max_tokens" not in body and body.get("stream") is True,
       "辅助请求转换输出预算，保留流式标记")
    ok("tools" not in body and "tool_choice" not in body, "辅助请求转换仍遵守显式禁用工具")


def test_upstream_404_is_relayed_for_client_fallback():
    reset_registry(model_entry("wb-openai", "wb-openai", "openai", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(404, {"error": {"message": "no responses endpoint here"}})
    with fake_upstream(upstream):
        response = run(post("/v1/responses", {"model": "wb-openai", "input": "hi"}))
    ok(response.status_code == 404, f"上游 404 原样透传，客户端可回退 chat（实得 {response.status_code}）")
    ok("no responses endpoint here" in response.text, "上游错误正文未被改写")


def test_byo_test_call_with_openai_placeholder_is_accepted():
    reset_registry()  # 设置页测试调用发生在模型落库之前：注册表可以是空的
    upstream = Upstream()
    upstream.queue(200, {"id": "resp_2", "object": "response", "output_text": "ok"})
    headers = {
        "x-ide-byo-base": "http://127.0.0.1:3425/v1",
        "x-ide-byo-proto": "openai",
        "x-ide-byo-key": "****",  # 已保存模型的密钥回显占位符
        "x-ide-byo-model": "workbuddy/placeholder",
    }
    with fake_upstream(upstream):
        response = run(post("/v1/responses", {"model": "workbuddy/placeholder", "input": "hi"}, headers))
    ok(response.status_code == 200, f"测试调用占位符打 /v1/responses 放行（实得 {response.status_code}: {response.text[:160]}）")
    ok(upstream.paths() == ["/v1/responses"], f"占位符测试调用上游路径正确（实得 {upstream.paths()}）")


def test_anthropic_protocol_still_rejected_on_responses():
    reset_registry(model_entry("claude", "claude", "anthropic", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    with fake_upstream(upstream):
        response = run(post("/v1/responses", {"model": "claude", "input": "hi"}))
    ok(response.status_code == 400, f"protocol=anthropic 打 /v1/responses 仍 400（实得 {response.status_code}）")
    ok("请求协议与模型配置不一致" in response.text, "anthropic 错位仍给出原始提示")
    ok(upstream.requests == [], "协议错位在发往上游前拦截")


def test_chat_responses_first_falls_back_on_unsupported_400():
    reset_registry(model_entry("wb-openai", "wb-openai", "openai", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(400, {"error": {"message": "Responses API is not supported by this upstream"}})
    upstream.queue(200, {"id": "chat_1", "choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}]})
    with fake_upstream(upstream):
        response = run(post("/v1/chat/completions", {"model": "wb-openai", "messages": [{"role": "user", "content": "hi"}]}))
    ok(response.status_code == 200, f"上游 400「responses 不支持」时回退 chat（实得 {response.status_code}: {response.text[:160]}）")
    ok(upstream.paths() == ["/v1/responses", "/v1/chat/completions"], f"回退顺序正确（实得 {upstream.paths()}）")
    if len(upstream.requests) == 2:
        body = json.loads(upstream.requests[1].content)
        ok("messages" in body and "input" not in body, "回退请求体是 chat 形状")


def test_chat_fallback_does_not_misfire_on_unrelated_400():
    reset_registry(model_entry("wb-openai", "wb-openai", "openai", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(400, {"error": {"message": "temperature is not supported for this model"}})
    with fake_upstream(upstream):
        response = run(post("/v1/chat/completions", {"model": "wb-openai", "messages": [{"role": "user", "content": "hi"}]}))
    ok(response.status_code == 400, f"与 responses 端点无关的 400 不回退（实得 {response.status_code}）")
    ok(upstream.paths() == ["/v1/responses"], f"只发一次请求（实得 {upstream.paths()}）")


def test_streaming_chat_falls_back_on_unsupported_400():
    reset_registry(model_entry("wb-openai", "wb-openai", "openai", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(400, {"error": {"message": "unknown endpoint: /responses (not implemented)"}})
    upstream.queue(200, content=b'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
                   content_type="text/event-stream")
    with fake_upstream(upstream):
        response = run(post("/v1/chat/completions", {
            "model": "wb-openai",
            "messages": [{"role": "user", "content": "hi"}],
            "stream": True,
        }))
    ok(response.status_code == 200, f"流式请求同样会回退（实得 {response.status_code}: {response.text[:160]}）")
    ok(upstream.paths() == ["/v1/responses", "/v1/chat/completions"], f"流式回退顺序正确（实得 {upstream.paths()}）")
    ok('"content":"ok"' in response.text, "回退后的 chat 流原样到达客户端")


def test_openai_protocol_responses_stream_is_relayed():
    reset_registry(model_entry("wb-openai", "wb-openai", "openai", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(
        200,
        content=(
            b'data: {"type":"response.output_text.delta","delta":"ok"}\n\n'
            b'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'
        ),
        content_type="text/event-stream",
    )
    with fake_upstream(upstream):
        response = run(post("/v1/responses", {"model": "wb-openai", "input": "hi", "stream": True}))
    ok(response.status_code == 200, f"openai 流式 /v1/responses 放行（实得 {response.status_code}: {response.text[:160]}）")
    ok("response.output_text.delta" in response.text, "上游 SSE 原样到达客户端")
    ok(upstream.paths() == ["/v1/responses"], f"流式上游路径正确（实得 {upstream.paths()}）")


def test_xai_responses_protocol_still_works():
    reset_registry(model_entry("grok", "grok", "xai_responses", "http://127.0.0.1:3425/v1"))
    upstream = Upstream()
    upstream.queue(200, {"id": "resp_3", "object": "response", "output_text": "ok"})
    with fake_upstream(upstream):
        response = run(post("/v1/responses", {"model": "grok", "input": "hi"}))
    ok(response.status_code == 200, f"protocol=xai_responses 原路径不回归（实得 {response.status_code}）")
    ok(upstream.paths() == ["/v1/responses"], f"xai 上游路径正确（实得 {upstream.paths()}）")


def main():
    tests = [value for name, value in sorted(globals().items()) if name.startswith("test_") and callable(value)]
    for test in tests:
        print(f"== {test.__name__} ==")
        try:
            test()
        except AssertionError as error:
            ok(False, f"{test.__name__} 断言失败: {error}")
        except Exception as error:  # 测试自身崩掉也要计入失败，不能静默吞掉
            ok(False, f"{test.__name__} 异常: {type(error).__name__}: {error}")
    print(f"\n{P}/{P + F} passed")
    return 0 if F == 0 else 1


if __name__ == "__main__":
    sys.exit(main())

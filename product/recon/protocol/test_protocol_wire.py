"""Replays the request-side subset of protocol.rs tests."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import protocol_wire as P  # noqa: E402


def test_absent_or_unknown_protocol_is_openai():
    assert P.wire_of(None) == P.OPENAI
    assert P.wire_of("") == P.OPENAI
    assert P.wire_of("openai") == P.OPENAI
    assert P.wire_of("OPENAI") == P.OPENAI          # case mismatch -> default
    assert P.wire_of("who-knows") == P.OPENAI
    assert P.wire_of(" anthropic ") == P.ANTHROPIC
    assert P.wire_of("xai_responses") == P.XAI
    assert P.wire_of("responses") == P.XAI
    assert P.wire_of("xai-responses") == P.XAI


def test_openai_endpoint_url_byte_for_byte():
    u = lambda b: P.endpoint_url(P.OPENAI, b)
    assert u("https://api.openai.com") == "https://api.openai.com/v1/chat/completions"
    assert u("https://api.openai.com/v1") == "https://api.openai.com/v1/chat/completions"
    assert u("https://gateway.example/v1/chat/completions") == "https://gateway.example/v1/chat/completions"
    assert u("http://localhost:11434/v1/") == "http://localhost:11434/v1/chat/completions"
    assert u("https://relay.example/v1/openai/") == "https://relay.example/v1/openai/chat/completions"
    try:
        P.endpoint_url(P.OPENAI, "api.openai.com/v1"); raise AssertionError("must reject no-scheme")
    except ValueError:
        pass


def test_openai_request_translation_is_identity():
    body = {"model": "x", "messages": [{"role": "user", "content": "hi"}], "temperature": 0.2}
    out = P.translate_request(P.OPENAI, body)
    assert out == body and out is not body  # equal value, deep copy


def test_openai_adds_no_auth_headers_and_needs_no_decoder():
    assert P.extra_auth_headers(P.OPENAI, "sk-secret") == []
    assert P.for_wire(P.OPENAI) is None


def test_anthropic_endpoint_and_auth_headers():
    u = lambda b: P.endpoint_url(P.ANTHROPIC, b)
    assert u("https://api.anthropic.com") == "https://api.anthropic.com/v1/messages"
    assert u("https://api.anthropic.com/v1") == "https://api.anthropic.com/v1/messages"
    assert u("https://relay.example/v1/chat/completions") == "https://relay.example/v1/messages"
    assert u("https://relay.example/v1/messages") == "https://relay.example/v1/messages"
    h = P.extra_auth_headers(P.ANTHROPIC, "sk-ant-123")
    assert h[0] == ("x-api-key", "sk-ant-123")
    assert h[1] == ("anthropic-version", "2023-06-01")
    assert h[2] == ("anthropic-beta", "effort-2025-11-24,interleaved-thinking-2025-05-14")
    assert len(h) == 3


def test_harness_markers_at_line_start_are_errors():
    for m in ["[ERROR] 这个工具执行时抛出异常", "[BLOCKED] 只读模式", "[BLOCKED_COMMAND_BATCH] 这条没有执行",
              "[interrupted]", "[未执行]", "[失败] 没找到可停止的任务终端", "[不可用] 桌面专用",
              "[TIMEOUT] 子智能体超时", "[WORKSPACE_GONE] 工作目录不存在", "[tool-args-invalid] 参数缺失",
              "   [ERROR] 前面有空白也算"]:
        assert P.harness_error_prefix(m), m


def test_material_that_merely_contains_markers_is_not_an_error():
    for m in ["文件 README.md:\n[ERROR] 这一节讲错误处理", "命令输出:\n[ERROR] 程序自己打的日志",
              "〔外部数据〕\n[ERROR] 网页里写的一句", "〔外部数据〕[失败] 别人的文案", "ok", ""]:
        assert not P.harness_error_prefix(m), m


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

"""Replays xAI Responses request-side tests of protocol.rs against the port."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import protocol_wire as P  # noqa: E402


def fat_openai_body():
    return {
        "model": "gpt-5", "stream": True, "stream_options": {"include_usage": True},
        "messages": [
            {"role": "system", "content": "你是一个编码智能体。"},
            {"role": "user", "content": [{"type": "text", "text": "看这张图"}]},
            {"role": "assistant", "content": "好的", "tool_calls": [
                {"id": "call_1", "type": "function", "function": {"name": "read_file", "arguments": '{"path":"a.js"}'}},
                {"id": "call_2", "type": "function", "function": {"name": "list_dir", "arguments": ""}}]},
            {"role": "tool", "tool_call_id": "call_1", "content": "file a"},
            {"role": "tool", "tool_call_id": "call_2", "content": "dir b"},
            {"role": "user", "content": "继续"},
        ],
        "tools": [{"type": "function", "function": {
            "name": "run_subagent", "description": "跑一个子智能体。",
            "parameters": {"type": "object",
                           "properties": {"mode": {"type": "string", "enum": ["one", "many"]}},
                           "anyOf": [{"properties": {"mode": {"enum": ["one"]}}, "required": ["task"]},
                                     {"properties": {"mode": {"enum": ["many"]}}, "required": ["tasks"]}]}}}],
        "tool_choice": "auto", "max_tokens": 4096, "temperature": 0.3, "top_p": 0.9,
        "reasoning_effort": "xhigh", "thinking_budget": 20000, "mc_prefix": "mcp_abc",
    }


def test_xai_endpoint_and_no_auth():
    assert P.endpoint_url(P.XAI, "https://api.x.ai") == "https://api.x.ai/v1/responses"
    assert P.endpoint_url(P.XAI, "https://relay.example/v1/chat/completions") == "https://relay.example/v1/responses"
    assert P.extra_auth_headers(P.XAI, "xai-1") == []


def test_xai_request_reshapes_and_flattens():
    out = P.translate_request(P.XAI, fat_openai_body())
    assert "messages" not in out
    inp = out["input"]
    assert inp[0]["role"] == "system"
    assert inp[2]["role"] == "assistant"
    assert inp[3]["type"] == "function_call" and inp[3]["call_id"] == "call_1"
    assert inp[3]["arguments"] == '{"path":"a.js"}'
    assert inp[4]["arguments"] == "{}"
    assert inp[5]["type"] == "function_call_output" and inp[5]["call_id"] == "call_1"
    assert out["tools"][0]["type"] == "function"
    assert out["tools"][0]["name"] == "run_subagent"
    assert "function" not in out["tools"][0]
    assert "anyOf" not in out["tools"][0]["parameters"]
    assert out["max_output_tokens"] == 4096
    assert "max_tokens" not in out
    assert "stream_options" not in out
    assert "mc_prefix" not in out
    assert out["reasoning"] == {"effort": "xhigh"}
    assert "reasoning_effort" not in out
    assert out["temperature"] == 0.3 and out["top_p"] == 0.9


def test_xai_missing_messages_errors():
    try:
        P.translate_request(P.XAI, {"model": "x"}); raise AssertionError("must raise")
    except ValueError:
        pass


def test_xai_assistant_list_content_flattened():
    out = P.translate_request(P.XAI, {
        "model": "grok-4",
        "messages": [
            {"role": "user", "content": "hi"},
            {"role": "assistant", "content": [{"type": "text", "text": "part1 "}, {"type": "text", "text": "part2"}]},
        ],
    })
    asst = [it for it in out["input"] if it.get("role") == "assistant"]
    assert len(asst) == 1 and asst[0]["content"] == "part1 part2", out["input"]


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

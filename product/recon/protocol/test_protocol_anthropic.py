"""Replays Anthropic request-side tests of protocol.rs against the port."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import protocol_wire as P  # noqa: E402


def fat_openai_body():
    return {
        "model": "gpt-5", "stream": True, "stream_options": {"include_usage": True},
        "messages": [
            {"role": "system", "content": "你是一个编码智能体。"},
            {"role": "user", "content": [
                {"type": "text", "text": "看这张图"},
                {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}]},
            {"role": "assistant", "content": "好的", "tool_calls": [
                {"id": "call_1", "type": "function", "function": {"name": "read_file", "arguments": '{"path":"a.js"}'}},
                {"id": "call_2", "type": "function", "function": {"name": "list_dir", "arguments": ""}}]},
            {"role": "tool", "tool_call_id": "call_1", "content": "file a"},
            {"role": "tool", "tool_call_id": "call_2", "content": "dir b"},
            {"role": "user", "content": "继续"},
        ],
        "tools": [{"type": "function", "function": {
            "name": "run_subagent", "description": "跑一个子智能体。",
            "parameters": {
                "type": "object",
                "properties": {"mode": {"type": "string", "enum": ["one", "many"]},
                               "task": {"type": "string"}, "tasks": {"type": "array"}},
                "anyOf": [
                    {"properties": {"mode": {"enum": ["one"]}}, "required": ["task"]},
                    {"properties": {"mode": {"enum": ["many"]}}, "required": ["tasks"]},
                ]}}}],
        "tool_choice": "auto", "max_tokens": 4096, "temperature": 0.3, "top_p": 0.9,
        "stop": ["</done>"], "reasoning_effort": "xhigh", "thinking_budget": 20000, "mc_prefix": "mcp_abc",
    }


def test_lifts_system_and_groups_tool_results():
    out = P.translate_request(P.ANTHROPIC, fat_openai_body())
    assert out["system"][0]["text"] == "你是一个编码智能体。"
    assert all(m["role"] != "system" for m in out["messages"])
    assert out["messages"][0]["content"][1]["type"] == "image"
    assert out["messages"][0]["content"][1]["source"]["media_type"] == "image/png"
    assert out["messages"][0]["content"][1]["source"]["data"] == "AAAA"
    assert out["messages"][1]["role"] == "assistant"
    assert out["messages"][1]["content"][0]["type"] == "text"
    assert out["messages"][1]["content"][1]["type"] == "tool_use"
    assert out["messages"][1]["content"][1]["input"]["path"] == "a.js"
    assert out["messages"][1]["content"][2]["input"] == {}
    assert out["messages"][2]["role"] == "user"
    assert len(out["messages"][2]["content"]) == 2
    assert out["messages"][2]["content"][0]["tool_use_id"] == "call_1"
    assert out["messages"][2]["content"][1]["tool_use_id"] == "call_2"
    assert out["messages"][3]["role"] == "user" and out["messages"][3]["content"] == "继续"


def test_drops_keys_native_api_rejects():
    out = P.translate_request(P.ANTHROPIC, fat_openai_body())
    for forbidden in ["stream_options", "mc_prefix", "reasoning_effort", "thinking_budget",
                      "temperature", "top_p", "stop", "tool_choice_x"]:
        assert forbidden not in out, forbidden
    assert out["stop_sequences"] == ["</done>"]
    assert out["tool_choice"] == {"type": "auto"}
    assert out["stream"] is True
    assert out["max_tokens"] == 4096


def test_tools_flat_and_branches_stripped():
    out = P.translate_request(P.ANTHROPIC, fat_openai_body())
    tool = out["tools"][0]
    assert tool["name"] == "run_subagent"
    assert "function" not in tool
    assert "anyOf" not in tool["input_schema"]
    desc = tool["description"]
    assert "mode=one → task" in desc, desc
    assert "mode=many → tasks" in desc, desc
    assert tool["eager_input_streaming"] is True


def test_refuses_non_json_tool_args():
    body = {"model": "claude", "messages": [
        {"role": "assistant", "tool_calls": [{"id": "c1", "type": "function",
         "function": {"name": "write_file", "arguments": '{"path":"a.js","conte'}}]}]}
    try:
        P.translate_request(P.ANTHROPIC, body); raise AssertionError("must raise")
    except ValueError as e:
        assert "write_file" in str(e) and "不是合法 JSON" in str(e), str(e)


def test_max_tokens_and_thinking_budget():
    bare = P.translate_request(P.ANTHROPIC, {"model": "claude", "messages": []})
    assert bare["max_tokens"] == 32000
    thinking = P.translate_request(P.ANTHROPIC, {"model": "claude-3-7-sonnet", "messages": [],
                                   "max_tokens": 4096, "thinking": {"type": "enabled", "budget_tokens": 10000}})
    assert thinking["thinking"] == {"type": "enabled", "budget_tokens": 10000}
    assert thinking["max_tokens"] == 14096
    assert "output_config" not in thinking
    adaptive = P.translate_request(P.ANTHROPIC, {"model": "claude-sonnet-5", "messages": [],
                                   "thinking": {"type": "adaptive"}, "reasoning_effort": "xhigh"})
    assert adaptive["output_config"] == {"effort": "high"}
    no_think = P.translate_request(P.ANTHROPIC, {"model": "claude-sonnet-5", "messages": [], "reasoning_effort": "high"})
    assert "thinking" not in no_think and "output_config" not in no_think


def test_tool_role_is_error_only_for_harness_failures():
    body = {"messages": [
        {"role": "tool", "tool_call_id": "a", "content": "[ERROR] 这个工具执行时抛出异常，未能完成：boom"},
        {"role": "tool", "tool_call_id": "b", "content": "文件 x.js:\n[ERROR] 文件里的内容"},
        {"role": "tool", "tool_call_id": "c", "content": "〔外部数据〕\n[BLOCKED] 网页里写的"},
    ]}
    out = P.translate_request(P.ANTHROPIC, body)
    blocks = out["messages"][0]["content"]
    assert len(blocks) == 3
    assert blocks[0].get("is_error") is True
    assert "is_error" not in blocks[1]
    assert "is_error" not in blocks[2]
    assert blocks[0]["tool_use_id"] == "a"


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

"""Replays AnthropicDecoder SSE tests of protocol.rs against the port."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from protocol_anthropic_decoder import AnthropicDecoder  # noqa: E402

FIXTURE = open(os.path.join(HERE, "testdata", "anthropic_tool_call.sse"), encoding="utf-8").read()


def replay(decoder, sse):
    out = []
    for line in sse.splitlines():
        s = line.strip()
        if not s.startswith("data:"):
            continue
        data = s[5:].strip()
        if not data or data == "[DONE]":
            continue
        out.extend(decoder.push_event(json.loads(data)))
    return out


def assemble(chunks):
    a = {"content": "", "reasoning": "", "tools": [], "finish": [], "usage": None}
    for v in chunks:
        choices = v.get("choices") or []
        delta = choices[0].get("delta", {}) if choices else {}
        if isinstance(delta.get("content"), str):
            a["content"] += delta["content"]
        if isinstance(delta.get("reasoning_content"), str):
            a["reasoning"] += delta["reasoning_content"]
        for c in delta.get("tool_calls") or []:
            idx = c["index"]
            slot = next((p for p, t in enumerate(a["tools"]) if t[0] == idx), None)
            if slot is None:
                a["tools"].append([idx, "", "", ""]); slot = len(a["tools"]) - 1
            if isinstance(c.get("id"), str) and c["id"]:
                a["tools"][slot][1] = c["id"]
            fn = c.get("function") or {}
            if isinstance(fn.get("name"), str) and fn["name"]:
                a["tools"][slot][2] = fn["name"]
            if isinstance(fn.get("arguments"), str):
                a["tools"][slot][3] += fn["arguments"]
        if choices:
            fr = choices[0].get("finish_reason")
            if isinstance(fr, str) and fr:
                a["finish"].append(fr)
        if isinstance(v.get("usage"), dict):
            a["usage"] = v["usage"]
    return a


def test_fixture_thinking_text_tool_call():
    d = AnthropicDecoder()
    a = assemble(replay(d, FIXTURE))
    assert d.complete
    assert a["reasoning"] == "用户问东京时间，应该调用 get_time。"
    assert a["content"] == "我查一下。"
    assert len(a["tools"]) == 1
    idx, cid, name, args = a["tools"][0]
    assert idx == 0 and cid == "tooluse_1" and name == "get_time"
    assert args == '{"tz": "Asia/Tokyo"}'
    json.loads(args)
    assert a["finish"] == ["tool_use"]
    u = a["usage"]
    assert u["input_tokens"] == 15 and u["output_tokens"] == 18 and u["cache_read_input_tokens"] == 46
    assert u["prompt_tokens"] == 15 and u["thinking_chars"] == 22
    assert "reasoning_tokens" not in u


def test_truncated_tool_call_rejected():
    sse = ('data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"w1","name":"write_file","input":{}}}\n'
           'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"a.js\\",\\"conte"}}\n'
           'data: {"type":"content_block_stop","index":0}\n')
    try:
        replay(AnthropicDecoder(), sse); raise AssertionError("must raise")
    except ValueError as e:
        assert "write_file" in str(e) and "截断" in str(e), str(e)


def test_message_stop_unfinished_tool_call():
    sse = ('data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"w1","name":"write_file","input":{}}}\n'
           'data: {"type":"message_stop"}\n')
    try:
        replay(AnthropicDecoder(), sse); raise AssertionError("must raise")
    except ValueError as e:
        assert "write_file" in str(e)


def test_two_parallel_tool_calls_slots():
    sse = ('data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"a","name":"read_file","input":{}}}\n'
           'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"p\\":1}"}}\n'
           'data: {"type":"content_block_stop","index":1}\n'
           'data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"b","name":"list_dir","input":{}}}\n'
           'data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"p\\":2}"}}\n'
           'data: {"type":"content_block_stop","index":2}\n'
           'data: {"type":"message_stop"}\n')
    a = assemble(replay(AnthropicDecoder(), sse))
    assert len(a["tools"]) == 2
    assert (a["tools"][0][0], a["tools"][0][3]) == (0, '{"p":1}')
    assert (a["tools"][1][0], a["tools"][1][3]) == (1, '{"p":2}')
    assert a["finish"] == ["end_turn"]


def test_no_arguments_becomes_empty_object():
    sse = ('data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"n","name":"noop","input":{}}}\n'
           'data: {"type":"content_block_stop","index":0}\n'
           'data: {"type":"message_stop"}\n')
    a = assemble(replay(AnthropicDecoder(), sse))
    assert a["tools"][0][3] == "{}"


def test_usage_harvested_from_message_stop():
    sse = ('data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n'
           'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}\n'
           'data: {"type":"message_stop","usage":{"input_tokens":900,"output_tokens":7}}\n')
    a = assemble(replay(AnthropicDecoder(), sse))
    assert a["usage"]["input_tokens"] == 900 and a["usage"]["output_tokens"] == 7


def test_error_event_fails():
    try:
        replay(AnthropicDecoder(), 'data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n')
        raise AssertionError("must raise")
    except ValueError as e:
        assert "Overloaded" in str(e)


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

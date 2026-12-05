"""Replays XaiResponsesDecoder SSE tests of protocol.rs against the port."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from protocol_xai_decoder import XaiResponsesDecoder  # noqa: E402

FIXTURE = open(os.path.join(HERE, "testdata", "xai_responses_tool_call.sse"), encoding="utf-8").read()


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


def test_fixture_thinking_and_tool_call():
    d = XaiResponsesDecoder()
    a = assemble(replay(d, FIXTURE))
    assert d.complete
    assert a["reasoning"] == "The user is asking about the weather in Beijing right now, and they want me to use the tool to check.\n"
    assert a["content"] == ""
    assert len(a["tools"]) == 1
    idx, cid, name, args = a["tools"][0]
    assert idx == 0
    assert cid == "call-702f91f8-a4be-4f6c-81f8-7b36038524d0-0"
    assert name == "get_weather"
    assert args == '{"city":"北京"}'
    assert a["finish"] == ["tool_calls"]
    u = a["usage"]
    assert u["prompt_tokens"] == 730 and u["completion_tokens"] == 89
    assert u["prompt_tokens_details"]["cached_tokens"] == 512
    assert u["completion_tokens_details"]["reasoning_tokens"] == 77


def test_truncated_reports_length():
    sse = ('data: {"type":"response.output_text.delta","delta":"half","output_index":0}\n'
           'data: {"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"usage":{"input_tokens":10,"output_tokens":4}}}\n')
    a = assemble(replay(XaiResponsesDecoder(), sse))
    assert a["content"] == "half"
    assert a["finish"] == ["length"]


def test_arguments_split_rejoined():
    sse = ('data: {"type":"response.output_item.added","output_index":0,"item":{"type":"function_call","call_id":"call_x","name":"write_file"}}\n'
           'data: {"type":"response.function_call_arguments.delta","delta":"{\\"path\\":","output_index":0}\n'
           'data: {"type":"response.function_call_arguments.delta","delta":"\\"a.rs\\"}","output_index":0}\n'
           'data: {"type":"response.completed","response":{"status":"completed"}}\n')
    a = assemble(replay(XaiResponsesDecoder(), sse))
    assert len(a["tools"]) == 1
    assert a["tools"][0][1] == "call_x" and a["tools"][0][2] == "write_file"
    assert a["tools"][0][3] == '{"path":"a.rs"}'
    json.loads(a["tools"][0][3])


def test_arguments_before_item_still_get_slot():
    sse = ('data: {"type":"response.function_call_arguments.delta","delta":"{\\"a\\":1}","output_index":3}\n'
           'data: {"type":"response.completed","response":{"status":"completed"}}\n')
    a = assemble(replay(XaiResponsesDecoder(), sse))
    assert len(a["tools"]) == 1
    assert a["tools"][0][3] == '{"a":1}'
    assert a["finish"] == ["tool_calls"]


def test_failed_response_fails():
    try:
        replay(XaiResponsesDecoder(),
               'data: {"type":"response.failed","response":{"status":"failed","error":{"message":"quota exceeded"}}}\n')
        raise AssertionError("must raise")
    except ValueError as e:
        assert "quota exceeded" in str(e)


def test_finish_closes_incomplete_stream():
    d = XaiResponsesDecoder()
    chunks = replay(d, 'data: {"type":"response.output_text.delta","delta":"partial","output_index":0}\n')
    assert not d.complete
    chunks.extend(d._finish())
    assert d.complete
    assert d._finish() == []
    a = assemble(chunks)
    assert a["content"] == "partial"
    assert a["finish"] == ["stop"]
    assert a["usage"] is not None


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

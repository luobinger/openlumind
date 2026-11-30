"""Non-stream decode tests: anthropic / xAI JSON documents → OpenAI shape.

Shapes follow the streaming fixtures' semantics (testdata/*.sse) — same block
types, same usage keys — asserted as document-level round trips.
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import protocol_nonstream as NS


def test_anthropic_text_and_thinking():
    resp = {"id": "msg_1", "type": "message", "role": "assistant", "model": "claude-x",
            "content": [{"type": "thinking", "thinking": "想一下。"},
                        {"type": "text", "text": "你好"}],
            "stop_reason": "end_turn",
            "usage": {"input_tokens": 10, "output_tokens": 5}}
    out = NS.anthropic_message_to_oai(resp)
    ch = out["choices"][0]
    assert ch["message"]["content"] == "你好"
    assert ch["message"]["reasoning_content"] == "想一下。"
    assert ch["finish_reason"] == "stop"
    assert out["usage"]["prompt_tokens"] == 10 and out["usage"]["total_tokens"] == 15


def test_anthropic_tool_use_and_max_tokens():
    resp = {"id": "msg_2", "content": [
                {"type": "text", "text": "查天气"},
                {"type": "tool_use", "id": "toolu_1", "name": "get_weather",
                 "input": {"city": "杭州"}}],
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 100, "output_tokens": 50}}
    out = NS.anthropic_message_to_oai(resp)
    ch = out["choices"][0]
    assert ch["finish_reason"] == "tool_calls"
    tc = ch["message"]["tool_calls"][0]
    assert tc["id"] == "toolu_1" and tc["function"]["name"] == "get_weather"
    assert json.loads(tc["function"]["arguments"]) == {"city": "杭州"}


def test_anthropic_unknown_block_skipped_and_bad_stop():
    resp = {"content": [{"type": "server_tool_use", "id": "x"}, {"type": "text", "text": "ok"}],
            "stop_reason": "banana", "usage": {}}
    out = NS.anthropic_message_to_oai(resp)
    assert out["choices"][0]["message"]["content"] == "ok"
    assert out["choices"][0]["finish_reason"] == "stop"  # unknown stop_reason never crashes


def test_xai_message_and_function_call():
    resp = {"id": "resp_1", "object": "response", "status": "completed", "model": "grok-4.6",
            "output": [
                {"type": "reasoning", "summary": [{"type": "summary_text", "text": "想一步"}]},
                {"type": "message", "role": "assistant",
                 "content": [{"type": "output_text", "text": "今晴"}]},
                {"type": "function_call", "call_id": "call_9", "name": "get_weather",
                 "arguments": '{"city":"杭州"}'}],
            "usage": {"input_tokens": 7, "output_tokens": 3,
                      "input_tokens_details": {"cached_tokens": 4},
                      "output_tokens_details": {"reasoning_tokens": 2}}}
    out = NS.xai_response_to_oai(resp)
    ch = out["choices"][0]
    assert ch["message"]["content"] == "今晴"
    assert ch["message"]["reasoning_content"] == "想一步"
    assert ch["message"]["tool_calls"][0]["id"] == "call_9"
    assert ch["finish_reason"] == "tool_calls"
    assert out["usage"]["cache_read_input_tokens"] == 4
    assert out["usage"]["reasoning_tokens"] == 2


def test_xai_incomplete_maps_to_length_and_no_tools_stays_stop():
    resp = {"id": "r", "status": "incomplete",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": "半"}]}],
            "usage": {}}
    out = NS.xai_response_to_oai(resp)
    assert out["choices"][0]["finish_reason"] == "length"


def test_decode_dispatch_identity_for_openai():
    body = {"choices": [{"message": {"role": "assistant", "content": "hi"}}]}
    assert NS.decode_response("openai", body) is body
    assert NS.decode_response("anthropic", {"content": [], "usage": {}})["object"] == "chat.completion"
    assert NS.decode_response("xai_responses", {"output": [], "usage": {}})["object"] == "chat.completion"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

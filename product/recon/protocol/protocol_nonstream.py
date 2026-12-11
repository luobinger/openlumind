"""Non-streaming upstream response decode: Anthropic / xAI Responses → OpenAI shape.

The streaming half of this job already lives in protocol_anthropic_decoder /
protocol_xai_decoder (event-by-event). The non-streaming half was never ported,
which left the gateway able to *send* translated requests to an Anthropic/xAI
relay but unable to hand the reply back to a client that only speaks OpenAI.
Shapes below follow the same frozen SSE fixtures (testdata/*.sse) — same
block/usage semantics, just read out of one JSON document instead of events.

Verify: python test_protocol_nonstream.py
"""
from __future__ import annotations

import json

_ANTHROPIC_STOP = {
    "end_turn": "stop",
    "stop_sequence": "stop",
    "tool_use": "tool_calls",
    "max_tokens": "length",
    "refusal": "stop",
}

_XAI_STATUS = {
    "completed": "stop",
    "incomplete": "length",
}


def _num(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else 0


def anthropic_message_to_oai(resp: dict, model: str = "") -> dict:
    """One Anthropic /messages JSON document → one OpenAI chat.completion.

    content blocks in order: thinking → reasoning_content (joined), text →
    content (joined), tool_use → indexed tool_calls with compacted arguments.
    Unknown block types are skipped, never guessed into text.
    """
    blocks = resp.get("content") if isinstance(resp.get("content"), list) else []
    text_parts, think_parts, tool_calls = [], [], []
    for b in blocks:
        if not isinstance(b, dict):
            continue
        t = b.get("type")
        if t == "text" and isinstance(b.get("text"), str):
            text_parts.append(b["text"])
        elif t == "thinking" and isinstance(b.get("thinking"), str):
            think_parts.append(b["thinking"])
        elif t == "tool_use":
            args = b.get("input")
            tool_calls.append({
                "id": str(b.get("id") or ""),
                "type": "function",
                "function": {
                    "name": str(b.get("name") or ""),
                    "arguments": json.dumps(args, ensure_ascii=False, separators=(",", ":"))
                    if args is not None else "{}",
                },
            })
    u = resp.get("usage") if isinstance(resp.get("usage"), dict) else {}
    inp, outp = _num(u.get("input_tokens")), _num(u.get("output_tokens"))
    message = {"role": "assistant", "content": "".join(text_parts)}
    if think_parts:
        message["reasoning_content"] = "".join(think_parts)
    if tool_calls:
        message["tool_calls"] = tool_calls
    return {
        "id": str(resp.get("id") or ""),
        "object": "chat.completion",
        "created": 0,
        "model": model or str(resp.get("model") or ""),
        "choices": [{
            "index": 0,
            "message": message,
            "finish_reason": _ANTHROPIC_STOP.get(resp.get("stop_reason"), "stop"),
        }],
        "usage": {
            "prompt_tokens": inp,
            "completion_tokens": outp,
            "total_tokens": inp + outp,
            "cache_read_input_tokens": _num(u.get("cache_read_input_tokens")),
            "cache_creation_input_tokens": _num(u.get("cache_creation_input_tokens")),
        },
    }


def _xai_output_text(item: dict) -> str:
    parts = item.get("content") if isinstance(item.get("content"), list) else []
    out = []
    for c in parts:
        if isinstance(c, dict) and isinstance(c.get("text"), str):
            out.append(c["text"])
    return "".join(out)


def xai_response_to_oai(resp: dict, model: str = "") -> dict:
    """One xAI /responses JSON document → one OpenAI chat.completion.

    output items: message → content; reasoning items ignored (their text was a
    summary channel); function_call → tool_calls keyed by item order, arguments
    passed through as the compact string the API already returns.
    """
    raw_items = resp.get("output", resp.get("responses_output"))
    items = raw_items if isinstance(raw_items, list) else []
    text_parts, think_parts, tool_calls = [], [], []
    for it in items:
        if not isinstance(it, dict):
            continue
        t = it.get("type")
        if t == "message":
            text_parts.append(_xai_output_text(it))
        elif t in ("reasoning", "reasoning_item"):
            summary = it.get("summary") if isinstance(it.get("summary"), list) else []
            for s in summary:
                if isinstance(s, dict) and isinstance(s.get("text"), str):
                    think_parts.append(s["text"])
        elif t == "function_call":
            tool_calls.append({
                "id": str(it.get("call_id") or it.get("id") or ""),
                "type": "function",
                "function": {
                    "name": str(it.get("name") or ""),
                    "arguments": str(it.get("arguments") or "{}"),
                },
            })
    u = resp.get("usage") if isinstance(resp.get("usage"), dict) else {}
    inp, outp = _num(u.get("input_tokens")), _num(u.get("output_tokens"))
    message = {"role": "assistant", "content": "".join(text_parts)}
    if think_parts:
        message["reasoning_content"] = "".join(think_parts)
    if tool_calls:
        message["tool_calls"] = tool_calls
    finish = _XAI_STATUS.get(resp.get("status"), "stop")
    if tool_calls and finish == "stop":
        finish = "tool_calls"
    return {
        "id": str(resp.get("id") or ""),
        "object": "chat.completion",
        "created": 0,
        "model": model or str(resp.get("model") or ""),
        "choices": [{
            "index": 0,
            "message": message,
            "finish_reason": finish,
        }],
        "usage": {
            "prompt_tokens": inp,
            "completion_tokens": outp,
            "total_tokens": inp + outp,
            "cache_read_input_tokens": _num((u.get("input_tokens_details") or {}).get("cached_tokens")),
            "reasoning_tokens": _num((u.get("output_tokens_details") or {}).get("reasoning_tokens")),
        },
    }


def decode_response(wire: str, resp: dict, model: str = "") -> dict:
    if wire == "openai":
        return resp  # identity: relay frames pass through untouched
    if wire == "anthropic":
        return anthropic_message_to_oai(resp, model)
    if wire == "xai_responses":
        return xai_response_to_oai(resp, model)
    raise NotImplementedError(wire)

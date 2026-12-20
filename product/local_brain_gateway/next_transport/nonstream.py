"""Non-streaming upstream response decoders (Anthropic / xAI Responses -> OpenAI)."""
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


def _num(value) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


def anthropic_message_to_oai(resp: dict, model: str = "") -> dict:
    """Convert one Anthropic /messages JSON response into an OpenAI chat.completion."""
    blocks = resp.get("content") if isinstance(resp.get("content"), list) else []
    text_parts, think_parts, tool_calls = [], [], []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        btype = block.get("type")
        if btype == "text" and isinstance(block.get("text"), str):
            text_parts.append(block["text"])
        elif btype == "thinking" and isinstance(block.get("thinking"), str):
            think_parts.append(block["thinking"])
        elif btype == "tool_use":
            args = block.get("input")
            tool_calls.append({
                "id": str(block.get("id") or ""),
                "type": "function",
                "function": {
                    "name": str(block.get("name") or ""),
                    "arguments": (
                        json.dumps(args, ensure_ascii=False, separators=(",", ":"))
                        if args is not None
                        else "{}"
                    ),
                },
            })
    usage = resp.get("usage") if isinstance(resp.get("usage"), dict) else {}
    inp, outp = _num(usage.get("input_tokens")), _num(usage.get("output_tokens"))
    message: dict = {"role": "assistant", "content": "".join(text_parts)}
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
            "cache_read_input_tokens": _num(usage.get("cache_read_input_tokens")),
            "cache_creation_input_tokens": _num(usage.get("cache_creation_input_tokens")),
        },
    }


def _xai_output_text(item: dict) -> str:
    parts = item.get("content") if isinstance(item.get("content"), list) else []
    return "".join(
        c["text"]
        for c in parts
        if isinstance(c, dict) and isinstance(c.get("text"), str)
    )


def xai_response_to_oai(resp: dict, model: str = "") -> dict:
    """Convert one xAI /responses JSON document into an OpenAI chat.completion."""
    raw_items = resp.get("output", resp.get("responses_output"))
    items = raw_items if isinstance(raw_items, list) else []
    text_parts, think_parts, tool_calls = [], [], []
    for item in items:
        if not isinstance(item, dict):
            continue
        itype = item.get("type")
        if itype == "message":
            text_parts.append(_xai_output_text(item))
        elif itype in ("reasoning", "reasoning_item"):
            summary = item.get("summary") if isinstance(item.get("summary"), list) else []
            for entry in summary:
                if isinstance(entry, dict) and isinstance(entry.get("text"), str):
                    think_parts.append(entry["text"])
        elif itype == "function_call":
            tool_calls.append({
                "id": str(item.get("call_id") or item.get("id") or ""),
                "type": "function",
                "function": {
                    "name": str(item.get("name") or ""),
                    "arguments": str(item.get("arguments") or "{}"),
                },
            })
    usage = resp.get("usage") if isinstance(resp.get("usage"), dict) else {}
    inp, outp = _num(usage.get("input_tokens")), _num(usage.get("output_tokens"))
    message: dict = {"role": "assistant", "content": "".join(text_parts)}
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
            "cache_read_input_tokens": _num((usage.get("input_tokens_details") or {}).get("cached_tokens")),
            "reasoning_tokens": _num((usage.get("output_tokens_details") or {}).get("reasoning_tokens")),
        },
    }


def decode_response(wire: str, resp: dict, model: str = "") -> dict:
    """Decode a non-streaming upstream JSON response for `wire` into OpenAI shape."""
    if wire == "openai":
        return resp
    if wire == "anthropic":
        return anthropic_message_to_oai(resp, model)
    if wire == "xai_responses":
        return xai_response_to_oai(resp, model)
    raise NotImplementedError(wire)

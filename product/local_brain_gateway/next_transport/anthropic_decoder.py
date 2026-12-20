"""Streaming Anthropic SSE -> OpenAI `chat.completion.chunk` decoder."""
from __future__ import annotations

import json


def _delta_chunk(delta: dict) -> dict:
    return {
        "object": "chat.completion.chunk",
        "choices": [{"index": 0, "delta": delta, "finish_reason": None}],
    }


def _finish_chunk(reason: str) -> dict:
    return {
        "object": "chat.completion.chunk",
        "choices": [{"index": 0, "delta": {}, "finish_reason": reason}],
    }


def _tool_chunk(index: int, call_id, name, arguments: str) -> dict:
    function: dict = {}
    if name is not None:
        function["name"] = name
    function["arguments"] = arguments
    call: dict = {"index": index}
    if call_id is not None:
        call["id"] = call_id
    call["type"] = "function"
    call["function"] = function
    return _delta_chunk({"tool_calls": [call]})


def _ptr(event, path: str):
    """Minimal JSON pointer lookup ('/a/b' -> nested value or None)."""
    cur = event
    for part in path.strip("/").split("/"):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def _compact(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


class AnthropicDecoder:
    """Stateful decoder converting Anthropic SSE events to OpenAI chunks."""

    def __init__(self):
        self.tool_blocks: dict[int, dict] = {}
        self.next_slot = 0
        self.input_tokens = 0
        self.output_tokens = 0
        self.cache_read = 0
        self.cache_create = 0
        self.thinking_chars = 0
        self.stop_reason = None
        self.complete = False

    def _harvest_usage(self, ev: dict) -> None:
        for pointer in ("/usage", "/message/usage"):
            usage = _ptr(ev, pointer)
            if not isinstance(usage, dict):
                continue
            for key, attr in (
                ("input_tokens", "input_tokens"),
                ("output_tokens", "output_tokens"),
                ("cache_read_input_tokens", "cache_read"),
                ("cache_creation_input_tokens", "cache_create"),
            ):
                val = usage.get(key)
                if isinstance(val, int) and not isinstance(val, bool):
                    setattr(self, attr, max(getattr(self, attr), val))

    def push_event(self, ev: dict) -> list[dict]:
        """Consume one parsed Anthropic SSE JSON event and emit OpenAI chunks."""
        self._harvest_usage(ev)
        out: list[dict] = []
        etype = ev.get("type")
        if etype == "content_block_start":
            cb = ev.get("content_block") or {}
            if cb.get("type") == "tool_use":
                idx = ev.get("index")
                if not isinstance(idx, int):
                    raise ValueError("Anthropic content_block_start 缺少数字 index")
                if idx in self.tool_blocks:
                    raise ValueError(f"Anthropic tool_use 重复占用 content block {idx}")
                slot = self.next_slot
                self.next_slot += 1
                cid = cb.get("id", "") or ""
                name = cb.get("name", "") or ""
                inp = cb.get("input")
                if inp is None:
                    initial = ""
                elif isinstance(inp, dict):
                    initial = "" if not inp else _compact(inp)
                else:
                    raise ValueError(f"Anthropic tool_use {name!r} 的 input 不是 JSON 对象")
                self.tool_blocks[idx] = {
                    "slot": slot,
                    "name": name,
                    "arguments": initial,
                    "stopped": False,
                }
                out.append(_tool_chunk(slot, cid, name, initial))
        elif etype == "content_block_delta":
            dtype = _ptr(ev, "/delta/type")
            if dtype == "text_delta":
                text = _ptr(ev, "/delta/text")
                if isinstance(text, str) and text:
                    out.append(_delta_chunk({"content": text}))
            elif dtype == "thinking_delta":
                thinking = _ptr(ev, "/delta/thinking")
                if isinstance(thinking, str) and thinking:
                    self.thinking_chars += len(thinking)
                    out.append(_delta_chunk({"reasoning_content": thinking}))
            elif dtype == "input_json_delta":
                idx = ev.get("index")
                if not isinstance(idx, int):
                    raise ValueError("Anthropic input_json_delta 缺少数字 index")
                pj = _ptr(ev, "/delta/partial_json")
                if not isinstance(pj, str):
                    raise ValueError(f"Anthropic input_json_delta（index {idx}）缺少 partial_json")
                block = self.tool_blocks.get(idx)
                if block is None:
                    raise ValueError(f"Anthropic input_json_delta 指向未知的 content block {idx}")
                if block["stopped"]:
                    raise ValueError(f"Anthropic input_json_delta 在 content_block_stop 之后到达（index {idx}）")
                if pj:
                    block["arguments"] += pj
                    out.append(_tool_chunk(block["slot"], None, None, pj))
        elif etype == "content_block_stop":
            idx = ev.get("index")
            if isinstance(idx, int):
                block = self.tool_blocks.get(idx)
                if block is not None:
                    if block["stopped"]:
                        raise ValueError(f"Anthropic content block {idx} 被结束了两次")
                    block["stopped"] = True
                    args = block["arguments"]
                    if args.strip() == "":
                        out.append(_tool_chunk(block["slot"], None, None, "{}"))
                    else:
                        try:
                            json.loads(args)
                        except Exception:
                            raise ValueError(
                                f"Anthropic 工具调用 {block['name']!r} 的参数在收尾时仍不是合法 JSON（很可能被截断），本轮已拒绝"
                            )
        elif etype == "message_delta":
            sr = _ptr(ev, "/delta/stop_reason")
            if isinstance(sr, str) and sr:
                self.stop_reason = sr
                out.append(_finish_chunk(sr))
        elif etype == "message_stop":
            out.extend(self._finish())
        elif etype == "error":
            msg = _ptr(ev, "/error/message") or "未知的 Anthropic 流式错误"
            raise ValueError(f"Anthropic 流式错误：{msg}")
        return out

    def _finish(self) -> list[dict]:
        for block in self.tool_blocks.values():
            if not block["stopped"]:
                raise ValueError(f"Anthropic 流在工具调用 {block['name']!r} 收尾之前就结束了，本轮已拒绝")
        self.complete = True
        out: list[dict] = []
        if self.stop_reason is None:
            out.append(_finish_chunk("end_turn"))
        out.append({
            "object": "chat.completion.chunk",
            "choices": [],
            "usage": {
                "input_tokens": self.input_tokens,
                "output_tokens": self.output_tokens,
                "cache_read_input_tokens": self.cache_read,
                "cache_creation_input_tokens": self.cache_create,
                "prompt_tokens": self.input_tokens,
                "completion_tokens": self.output_tokens,
                "thinking_chars": self.thinking_chars,
            },
        })
        return out

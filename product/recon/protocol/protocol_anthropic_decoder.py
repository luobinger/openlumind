"""Port of mdo v0.14.7 `protocol.rs` — AnthropicDecoder (streaming response side).

Turns upstream Anthropic SSE events into OpenAI `chat.completion.chunk`s:
thinking→reasoning_content, text→content, tool_use block→indexed tool_calls
with fragment rejoining and block-index→slot bridging, usage harvested from
wherever it lands, truncated/unfinished tool calls rejected, error events fail.

Verify: python test_protocol_anthropic_decoder.py  (replays the SSE tests)
"""
from __future__ import annotations

import json


def _delta_chunk(delta):
    return {"object": "chat.completion.chunk",
            "choices": [{"index": 0, "delta": delta, "finish_reason": None}]}


def _finish_chunk(reason):
    return {"object": "chat.completion.chunk",
            "choices": [{"index": 0, "delta": {}, "finish_reason": reason}]}


def _tool_chunk(index, call_id, name, arguments):
    function = {}
    if name is not None:
        function["name"] = name
    function["arguments"] = arguments
    call = {"index": index}
    if call_id is not None:
        call["id"] = call_id
    call["type"] = "function"
    call["function"] = function
    return _delta_chunk({"tool_calls": [call]})


def _ptr(ev, path):
    """Minimal JSON pointer: '/a/b' -> nested lookup, None if absent."""
    cur = ev
    for part in path.strip("/").split("/"):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def _compact(v):
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


class AnthropicDecoder:
    def __init__(self):
        self.tool_blocks = {}   # idx -> {slot,name,arguments,stopped}
        self.next_slot = 0
        self.input_tokens = 0
        self.output_tokens = 0
        self.cache_read = 0
        self.cache_create = 0
        self.thinking_chars = 0
        self.stop_reason = None
        self.complete = False

    def _harvest_usage(self, ev):
        for pointer in ("/usage", "/message/usage"):
            u = _ptr(ev, pointer)
            if not isinstance(u, dict):
                continue
            for key, attr in (("input_tokens", "input_tokens"), ("output_tokens", "output_tokens"),
                              ("cache_read_input_tokens", "cache_read"),
                              ("cache_creation_input_tokens", "cache_create")):
                v = u.get(key)
                if isinstance(v, int) and not isinstance(v, bool):
                    setattr(self, attr, max(getattr(self, attr), v))

    def push_event(self, ev):
        self._harvest_usage(ev)
        out = []
        t = ev.get("type")
        if t == "content_block_start":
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
                self.tool_blocks[idx] = {"slot": slot, "name": name, "arguments": initial, "stopped": False}
                out.append(_tool_chunk(slot, cid, name, initial))
        elif t == "content_block_delta":
            dt = _ptr(ev, "/delta/type")
            if dt == "text_delta":
                s = _ptr(ev, "/delta/text")
                if isinstance(s, str) and s:
                    out.append(_delta_chunk({"content": s}))
            elif dt == "thinking_delta":
                s = _ptr(ev, "/delta/thinking")
                if isinstance(s, str) and s:
                    self.thinking_chars += len(s)
                    out.append(_delta_chunk({"reasoning_content": s}))
            elif dt == "input_json_delta":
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
        elif t == "content_block_stop":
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
                        except Exception:  # noqa: BLE001
                            raise ValueError(f"Anthropic 工具调用 {block['name']!r} 的参数在收尾时仍不是合法 JSON（很可能被截断），本轮已拒绝")
        elif t == "message_delta":
            sr = _ptr(ev, "/delta/stop_reason")
            if isinstance(sr, str) and sr:
                self.stop_reason = sr
                out.append(_finish_chunk(sr))
        elif t == "message_stop":
            out.extend(self._finish())
        elif t == "error":
            msg = _ptr(ev, "/error/message") or "未知的 Anthropic 流式错误"
            raise ValueError(f"Anthropic 流式错误：{msg}")
        return out

    def _finish(self):
        for block in self.tool_blocks.values():
            if not block["stopped"]:
                raise ValueError(f"Anthropic 流在工具调用 {block['name']!r} 收尾之前就结束了，本轮已拒绝")
        self.complete = True
        out = []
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

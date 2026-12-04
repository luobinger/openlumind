"""Port of mdo v0.14.7 `protocol.rs` — XaiResponsesDecoder (streaming response side).

Turns xAI Responses SSE events into OpenAI `chat.completion.chunk`s: reasoning /
text deltas, function_call item→indexed tool_calls (output_index→slot bridging,
fragment rejoining, out-of-order tolerance), usage only at response.completed,
incomplete→length, failed→error.

Verify: python test_protocol_xai_decoder.py
"""
from __future__ import annotations

from protocol_anthropic_decoder import _ptr, _delta_chunk, _finish_chunk, _tool_chunk


class XaiResponsesDecoder:
    def __init__(self):
        self.tool_slots = {}   # output_index -> slot
        self.next_slot = 0
        self.saw_tool_call = False
        self.input_tokens = 0
        self.output_tokens = 0
        self.cache_read = 0
        self.reasoning_tokens = 0
        self.complete = False

    def _slot_for(self, output_index):
        if output_index in self.tool_slots:
            return self.tool_slots[output_index]
        slot = self.next_slot
        self.next_slot += 1
        self.tool_slots[output_index] = slot
        return slot

    def _harvest_usage(self, u):
        def num(v):
            return v if isinstance(v, int) and not isinstance(v, bool) else None
        for key, attr in (("input_tokens", "input_tokens"), ("output_tokens", "output_tokens")):
            v = num(u.get(key))
            if v is not None:
                setattr(self, attr, max(getattr(self, attr), v))
        v = _ptr(u, "/input_tokens_details/cached_tokens")
        if isinstance(v, int) and not isinstance(v, bool):
            self.cache_read = max(self.cache_read, v)
        v = _ptr(u, "/output_tokens_details/reasoning_tokens")
        if isinstance(v, int) and not isinstance(v, bool):
            self.reasoning_tokens = max(self.reasoning_tokens, v)

    def push_event(self, ev):
        out = []
        t = ev.get("type") or ""
        if t in ("response.reasoning_summary_text.delta", "response.reasoning_text.delta"):
            d = ev.get("delta")
            if isinstance(d, str) and d:
                out.append(_delta_chunk({"reasoning_content": d}))
        elif t == "response.output_text.delta":
            d = ev.get("delta")
            if isinstance(d, str) and d:
                out.append(_delta_chunk({"content": d}))
        elif t == "response.output_item.added":
            if _ptr(ev, "/item/type") == "function_call":
                oi = ev.get("output_index", 0)
                oi = oi if isinstance(oi, int) else 0
                known = oi in self.tool_slots
                slot = self._slot_for(oi)
                self.saw_tool_call = True
                if not known:
                    cid = _ptr(ev, "/item/call_id") or ""
                    name = _ptr(ev, "/item/name") or ""
                    out.append(_tool_chunk(slot, cid, name, ""))
        elif t == "response.function_call_arguments.delta":
            d = ev.get("delta")
            if isinstance(d, str) and d:
                oi = ev.get("output_index", 0)
                oi = oi if isinstance(oi, int) else 0
                slot = self._slot_for(oi)
                self.saw_tool_call = True
                out.append(_tool_chunk(slot, None, None, d))
        elif t in ("response.completed", "response.incomplete", "response.failed"):
            u = _ptr(ev, "/response/usage")
            if isinstance(u, dict):
                self._harvest_usage(u)
            if t == "response.failed":
                msg = _ptr(ev, "/response/error/message") or "未知的 xAI Responses 流式错误"
                raise ValueError(f"xAI Responses 流式错误：{msg}")
            if _ptr(ev, "/response/incomplete_details/reason") == "max_output_tokens":
                reason = "length"
            elif t == "response.incomplete":
                reason = "length"
            elif self.saw_tool_call:
                reason = "tool_calls"
            else:
                reason = "stop"
            out.append(_finish_chunk(reason))
            self.complete = True
            out.append({
                "object": "chat.completion.chunk",
                "choices": [],
                "usage": {
                    "prompt_tokens": self.input_tokens,
                    "completion_tokens": self.output_tokens,
                    "prompt_tokens_details": {"cached_tokens": self.cache_read},
                    "completion_tokens_details": {"reasoning_tokens": self.reasoning_tokens},
                },
            })
        return out

    def _finish(self):
        if self.complete:
            return []
        self.complete = True
        reason = "tool_calls" if self.saw_tool_call else "stop"
        return [
            _finish_chunk(reason),
            {
                "object": "chat.completion.chunk",
                "choices": [],
                "usage": {
                    "prompt_tokens": self.input_tokens,
                    "completion_tokens": self.output_tokens,
                    "prompt_tokens_details": {"cached_tokens": self.cache_read},
                    "completion_tokens_details": {"reasoning_tokens": self.reasoning_tokens},
                },
            },
        ]

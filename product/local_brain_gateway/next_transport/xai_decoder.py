"""Streaming xAI Responses SSE -> OpenAI `chat.completion.chunk` decoder."""
from __future__ import annotations

from .anthropic_decoder import _delta_chunk, _finish_chunk, _ptr, _tool_chunk


class XaiResponsesDecoder:
    """Stateful decoder converting xAI Responses SSE events to OpenAI chunks."""

    def __init__(self):
        self.tool_slots: dict[int, int] = {}
        self.next_slot = 0
        self.saw_tool_call = False
        self.input_tokens = 0
        self.output_tokens = 0
        self.cache_read = 0
        self.reasoning_tokens = 0
        self.complete = False

    def _slot_for(self, output_index: int) -> int:
        if output_index in self.tool_slots:
            return self.tool_slots[output_index]
        slot = self.next_slot
        self.next_slot += 1
        self.tool_slots[output_index] = slot
        return slot

    def _harvest_usage(self, usage: dict) -> None:
        def _as_int(value):
            return value if isinstance(value, int) and not isinstance(value, bool) else None

        for key, attr in (("input_tokens", "input_tokens"), ("output_tokens", "output_tokens")):
            val = _as_int(usage.get(key))
            if val is not None:
                setattr(self, attr, max(getattr(self, attr), val))
        cached = _ptr(usage, "/input_tokens_details/cached_tokens")
        if isinstance(cached, int) and not isinstance(cached, bool):
            self.cache_read = max(self.cache_read, cached)
        reasoning = _ptr(usage, "/output_tokens_details/reasoning_tokens")
        if isinstance(reasoning, int) and not isinstance(reasoning, bool):
            self.reasoning_tokens = max(self.reasoning_tokens, reasoning)

    def push_event(self, ev: dict) -> list[dict]:
        """Consume one parsed xAI Responses SSE event and emit OpenAI chunks."""
        out: list[dict] = []
        etype = ev.get("type") or ""
        if etype in ("response.reasoning_summary_text.delta", "response.reasoning_text.delta"):
            delta = ev.get("delta")
            if isinstance(delta, str) and delta:
                out.append(_delta_chunk({"reasoning_content": delta}))
        elif etype == "response.output_text.delta":
            delta = ev.get("delta")
            if isinstance(delta, str) and delta:
                out.append(_delta_chunk({"content": delta}))
        elif etype == "response.output_item.added":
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
        elif etype == "response.function_call_arguments.delta":
            delta = ev.get("delta")
            if isinstance(delta, str) and delta:
                oi = ev.get("output_index", 0)
                oi = oi if isinstance(oi, int) else 0
                slot = self._slot_for(oi)
                self.saw_tool_call = True
                out.append(_tool_chunk(slot, None, None, delta))
        elif etype in ("response.completed", "response.incomplete", "response.failed"):
            usage = _ptr(ev, "/response/usage")
            if isinstance(usage, dict):
                self._harvest_usage(usage)
            if etype == "response.failed":
                msg = _ptr(ev, "/response/error/message") or "未知的 xAI Responses 流式错误"
                raise ValueError(f"xAI Responses 流式错误：{msg}")
            if _ptr(ev, "/response/incomplete_details/reason") == "max_output_tokens":
                reason = "length"
            elif etype == "response.incomplete":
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

    def _finish(self) -> list[dict]:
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

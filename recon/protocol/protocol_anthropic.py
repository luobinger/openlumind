"""Port of mdo v0.14.7 `protocol.rs` — `oai_to_anthropic` (request: OpenAI → Anthropic).

Full request translation: system lifted to top-level, image parts → base64 source,
assistant tool_calls → tool_use (arguments string→object), consecutive tool
results merged into one user turn with is_error from harness markers, whitelist
rebuild (openai-only keys dropped), stop→stop_sequences, tools flattened with
top-level anyOf/oneOf/allOf stripped into description, thinking only when given,
max_tokens >= budget_tokens, tool_choice mapped.

Verify: python test_protocol_anthropic.py  (replays the request-side tests).
"""
from __future__ import annotations

import copy
import json

from protocol_wire import harness_error_prefix

ANTHROPIC_DEFAULT_MAX_TOKENS = 32000


def _as_i64(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def oai_content_text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        out = []
        for p in content:
            if isinstance(p, dict) and p.get("type") == "text" and isinstance(p.get("text"), str):
                out.append(p["text"])
        return "\n".join(out)
    return ""


def oai_content_to_anthropic(content):
    if isinstance(content, list):
        blocks = []
        for p in content:
            if not isinstance(p, dict):
                continue
            t = p.get("type")
            if t == "text" and isinstance(p.get("text"), str):
                blocks.append({"type": "text", "text": p["text"]})
            elif t == "image_url":
                u = (p.get("image_url") or {}).get("url") if isinstance(p.get("image_url"), dict) else None
                if isinstance(u, str):
                    if u.startswith("data:"):
                        rest = u[5:]
                        if "," in rest:
                            meta, data = rest.split(",", 1)
                            media = meta.split(";")[0] or "image/png"
                            blocks.append({"type": "image", "source": {"type": "base64", "media_type": media, "data": data}})
                    else:
                        blocks.append({"type": "image", "source": {"type": "url", "url": u}})
        return blocks if blocks else ""
    if isinstance(content, str):
        return content
    return ""


def strip_top_level_schema_branches(schema: dict):
    notes = []
    for key in ("anyOf", "oneOf", "allOf"):
        if key not in schema:
            continue
        branches = schema.pop(key)
        if not isinstance(branches, list):
            continue
        groups = []
        for branch in branches:
            required = []
            if isinstance(branch.get("required"), list):
                required = [r for r in branch["required"] if isinstance(r, str)]
            condition = None
            props = branch.get("properties")
            if isinstance(props, dict):
                for name, spec in props.items():
                    if isinstance(spec, dict) and isinstance(spec.get("enum"), list):
                        vals = [v for v in spec["enum"] if isinstance(v, str)]
                        if vals:
                            condition = f"{name}={'/'.join(vals)}"
                            break
            if condition is not None and required:
                groups.append(f"{condition} → {' + '.join(required)}")
            elif condition is not None and not required:
                groups.append(f"{condition} → no extra fields")
            elif condition is None and required:
                groups.append(" + ".join(required))
        if groups:
            notes.append("Provide exactly one of: " + "  |  ".join(groups) + ".")
    return " ".join(notes) if notes else None


def anthropic_stop_sequences(stop):
    if isinstance(stop, str):
        seqs = [stop]
    elif isinstance(stop, list):
        seqs = [s for s in stop if isinstance(s, str)]
    else:
        return None
    seqs = [s for s in seqs if s]
    return seqs or None


def oai_to_anthropic(body: dict) -> dict:
    system_parts = []
    messages = []
    for m in (body.get("messages") or []):
        if not isinstance(m, dict):
            continue
        role = m.get("role") or "user"
        if role in ("system", "developer"):
            s = oai_content_text(m.get("content"))
            if s:
                system_parts.append({"type": "text", "text": s})
        elif role == "tool":
            tcid = m.get("tool_call_id") or ""
            text = oai_content_text(m.get("content"))
            block = {"type": "tool_result", "tool_use_id": tcid, "content": text}
            if harness_error_prefix(block["content"]):
                block["is_error"] = True
            can_group = (messages and messages[-1].get("role") == "user"
                         and isinstance(messages[-1].get("content"), list)
                         and all(isinstance(b, dict) and b.get("type") == "tool_result"
                                 for b in messages[-1]["content"]))
            if can_group:
                messages[-1]["content"].append(block)
            else:
                messages.append({"role": "user", "content": [block]})
        elif role == "assistant":
            blocks = []
            s = oai_content_text(m.get("content"))
            if s:
                blocks.append({"type": "text", "text": s})
            for tc in (m.get("tool_calls") or []):
                fn = tc.get("function") or {}
                cid = tc.get("id") or ""
                name = fn.get("name") or ""
                if "arguments" not in fn:
                    raise ValueError(f'助手轮的工具调用 {name!r}（id {cid!r}）缺少 function.arguments')
                args = fn["arguments"]
                if isinstance(args, str):
                    if args.strip() == "":
                        inp = {}
                    else:
                        try:
                            inp = json.loads(args)
                        except Exception as e:  # noqa: BLE001
                            raise ValueError(f'助手轮的工具调用 {name!r}（id {cid!r}）的 function.arguments 不是合法 JSON：{e}')
                elif isinstance(args, dict):
                    inp = args
                else:
                    raise ValueError(f'助手轮的工具调用 {name!r}（id {cid!r}）的 function.arguments 不是对象')
                if not isinstance(inp, dict):
                    raise ValueError(f'助手轮的工具调用 {name!r}（id {cid!r}）的 function.arguments 必须解成 JSON 对象')
                blocks.append({"type": "tool_use", "id": cid, "name": name, "input": inp})
            if not blocks:
                blocks.append({"type": "text", "text": "(no content)"})
            messages.append({"role": "assistant", "content": blocks})
        else:
            messages.append({"role": "user", "content": oai_content_to_anthropic(m.get("content"))})

    out = {}
    if "model" in body:
        out["model"] = body["model"]
    out["messages"] = messages
    if system_parts:
        out["system"] = system_parts

    mt = _as_i64(body.get("max_tokens"))
    if mt is None:
        mt = _as_i64(body.get("max_completion_tokens"))
    if mt is None or mt <= 0:
        mt = ANTHROPIC_DEFAULT_MAX_TOKENS
    thinking = body.get("thinking")
    if isinstance(thinking, dict):
        enabled = thinking.get("type") != "disabled"
        if enabled:
            out["thinking"] = copy.deepcopy(thinking)
            budget = _as_i64(thinking.get("budget_tokens"))
            if budget is not None and mt <= budget:
                mt = budget + 4096
            if thinking.get("type") == "adaptive":
                effort = body.get("reasoning_effort")
                if isinstance(effort, str):
                    effort = effort.strip()
                    if effort and effort != "off":
                        if effort in ("xhigh", "max"):
                            effort = "high"
                        out["output_config"] = {"effort": effort}
    out["max_tokens"] = max(mt, 1)

    if "stream" in body:
        out["stream"] = body["stream"]
    stops = anthropic_stop_sequences(body.get("stop"))
    if stops:
        out["stop_sequences"] = stops

    tools = body.get("tools")
    if isinstance(tools, list):
        atools = []
        for t in tools:
            f = t.get("function") if isinstance(t, dict) else None
            if not isinstance(f, dict):
                continue
            name = f.get("name")
            if not isinstance(name, str):
                continue
            a = {"name": name}
            if "description" in f:
                a["description"] = f["description"]
            params = f.get("parameters")
            input_schema = copy.deepcopy(params) if params is not None else {"type": "object", "properties": {}}
            note = strip_top_level_schema_branches(input_schema)
            if note:
                existing = a.get("description")
                a["description"] = (existing + "\n\n" + note) if (isinstance(existing, str) and existing.strip()) else note
            a["input_schema"] = input_schema
            a["eager_input_streaming"] = True
            atools.append(a)
        if atools:
            out["tools"] = atools

    if "tool_choice" in body:
        tc = body["tool_choice"]
        atc = None
        if isinstance(tc, str):
            if tc == "auto":
                atc = {"type": "auto"}
            elif tc == "required":
                atc = {"type": "any"}
            # "none" / anything else -> None
        elif isinstance(tc, dict):
            nm = (tc.get("function") or {}).get("name") if isinstance(tc.get("function"), dict) else None
            if isinstance(nm, str):
                atc = {"type": "tool", "name": nm}
        if atc is not None:
            out["tool_choice"] = atc

    return out

"""OpenAI chat request -> Anthropic `/messages` request translation."""
from __future__ import annotations

import copy
import json

from .wire import harness_error_prefix

ANTHROPIC_DEFAULT_MAX_TOKENS = 32000


def _as_i64(value):
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def oai_content_text(content) -> str:
    """Extract concatenated plain text from string or multipart message content."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        out = []
        for part in content:
            if isinstance(part, dict) and part.get("type") == "text" and isinstance(part.get("text"), str):
                out.append(part["text"])
        return "\n".join(out)
    return ""


def oai_content_to_anthropic(content):
    """Convert OpenAI user message content into Anthropic content blocks."""
    if isinstance(content, list):
        blocks = []
        for part in content:
            if not isinstance(part, dict):
                continue
            ptype = part.get("type")
            if ptype == "text" and isinstance(part.get("text"), str):
                blocks.append({"type": "text", "text": part["text"]})
            elif ptype == "image_url":
                url = (part.get("image_url") or {}).get("url") if isinstance(part.get("image_url"), dict) else None
                if isinstance(url, str):
                    if url.startswith("data:"):
                        rest = url[5:]
                        if "," in rest:
                            meta, data = rest.split(",", 1)
                            media = meta.split(";")[0] or "image/png"
                            blocks.append({
                                "type": "image",
                                "source": {"type": "base64", "media_type": media, "data": data},
                            })
                    else:
                        blocks.append({"type": "image", "source": {"type": "url", "url": url}})
        return blocks if blocks else ""
    if isinstance(content, str):
        return content
    return ""


def strip_top_level_schema_branches(schema: dict):
    """Remove top-level anyOf/oneOf/allOf keywords and summarize them as prose."""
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
    """Normalize OpenAI `stop` string or list into Anthropic `stop_sequences`."""
    if isinstance(stop, str):
        seqs = [stop]
    elif isinstance(stop, list):
        seqs = [s for s in stop if isinstance(s, str)]
    else:
        return None
    seqs = [s for s in seqs if s]
    return seqs or None


def oai_to_anthropic(body: dict) -> dict:
    """Translate an OpenAI chat completion request into Anthropic `/messages` format."""
    system_parts = []
    messages = []
    for msg in (body.get("messages") or []):
        if not isinstance(msg, dict):
            continue
        role = msg.get("role") or "user"
        if role in ("system", "developer"):
            text = oai_content_text(msg.get("content"))
            if text:
                system_parts.append({"type": "text", "text": text})
        elif role == "tool":
            tcid = msg.get("tool_call_id") or ""
            text = oai_content_text(msg.get("content"))
            block = {"type": "tool_result", "tool_use_id": tcid, "content": text}
            if harness_error_prefix(block["content"]):
                block["is_error"] = True
            can_group = (
                messages
                and messages[-1].get("role") == "user"
                and isinstance(messages[-1].get("content"), list)
                and all(
                    isinstance(b, dict) and b.get("type") == "tool_result"
                    for b in messages[-1]["content"]
                )
            )
            if can_group:
                messages[-1]["content"].append(block)
            else:
                messages.append({"role": "user", "content": [block]})
        elif role == "assistant":
            blocks = []
            text = oai_content_text(msg.get("content"))
            if text:
                blocks.append({"type": "text", "text": text})
            for tc in (msg.get("tool_calls") or []):
                fn = tc.get("function") or {}
                cid = tc.get("id") or ""
                name = fn.get("name") or ""
                if "arguments" not in fn:
                    raise ValueError(f"助手轮的工具调用 {name!r}（id {cid!r}）缺少 function.arguments")
                args = fn["arguments"]
                if isinstance(args, str):
                    if args.strip() == "":
                        inp = {}
                    else:
                        try:
                            inp = json.loads(args)
                        except Exception as exc:
                            raise ValueError(
                                f"助手轮的工具调用 {name!r}（id {cid!r}）的 function.arguments 不是合法 JSON：{exc}"
                            )
                elif isinstance(args, dict):
                    inp = args
                else:
                    raise ValueError(f"助手轮的工具调用 {name!r}（id {cid!r}）的 function.arguments 不是对象")
                if not isinstance(inp, dict):
                    raise ValueError(f"助手轮的工具调用 {name!r}（id {cid!r}）的 function.arguments 必须解成 JSON 对象")
                blocks.append({"type": "tool_use", "id": cid, "name": name, "input": inp})
            if not blocks:
                blocks.append({"type": "text", "text": "(no content)"})
            messages.append({"role": "assistant", "content": blocks})
        else:
            messages.append({"role": "user", "content": oai_content_to_anthropic(msg.get("content"))})

    out: dict = {}
    if "model" in body:
        out["model"] = body["model"]
    out["messages"] = messages
    if system_parts:
        out["system"] = system_parts

    max_tokens = _as_i64(body.get("max_tokens"))
    if max_tokens is None:
        max_tokens = _as_i64(body.get("max_completion_tokens"))
    if max_tokens is None or max_tokens <= 0:
        max_tokens = ANTHROPIC_DEFAULT_MAX_TOKENS
    thinking = body.get("thinking")
    if isinstance(thinking, dict):
        enabled = thinking.get("type") != "disabled"
        if enabled:
            out["thinking"] = copy.deepcopy(thinking)
            budget = _as_i64(thinking.get("budget_tokens"))
            if budget is not None and max_tokens <= budget:
                max_tokens = budget + 4096
            if thinking.get("type") == "adaptive":
                effort = body.get("reasoning_effort")
                if isinstance(effort, str):
                    effort = effort.strip()
                    if effort and effort != "off":
                        if effort in ("xhigh", "max"):
                            effort = "high"
                        out["output_config"] = {"effort": effort}
    out["max_tokens"] = max(max_tokens, 1)

    if "stream" in body:
        out["stream"] = body["stream"]
    stops = anthropic_stop_sequences(body.get("stop"))
    if stops:
        out["stop_sequences"] = stops

    tools = body.get("tools")
    if isinstance(tools, list):
        atools = []
        for tool in tools:
            fn = tool.get("function") if isinstance(tool, dict) else None
            if not isinstance(fn, dict):
                continue
            name = fn.get("name")
            if not isinstance(name, str):
                continue
            entry: dict = {"name": name}
            if "description" in fn:
                entry["description"] = fn["description"]
            params = fn.get("parameters")
            input_schema = copy.deepcopy(params) if params is not None else {"type": "object", "properties": {}}
            note = strip_top_level_schema_branches(input_schema)
            if note:
                existing = entry.get("description")
                entry["description"] = (
                    (existing + "\n\n" + note)
                    if (isinstance(existing, str) and existing.strip())
                    else note
                )
            entry["input_schema"] = input_schema
            entry["eager_input_streaming"] = True
            atools.append(entry)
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
        elif isinstance(tc, dict):
            fn = tc.get("function")
            name = fn.get("name") if isinstance(fn, dict) else None
            if isinstance(name, str):
                atc = {"type": "tool", "name": name}
        if atc is not None:
            out["tool_choice"] = atc

    return out

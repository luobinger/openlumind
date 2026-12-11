"""Port of mdo v0.14.7 `protocol.rs` — `oai_to_xai_responses` (request: OpenAI → xAI Responses).

messages→input (system kept as plain item; assistant text and each tool_call are
flat sibling items; tool results become function_call_output items), tools
flattened + top-level anyOf stripped into description, reasoning_effort→reasoning.effort
(xhigh/max→high), max_tokens→max_output_tokens, stream_options dropped.

Verify: python test_protocol_xai.py
"""
from __future__ import annotations

import copy

from protocol_anthropic import strip_top_level_schema_branches


def _content_str(c):
    if isinstance(c, str):
        return c
    if c is None:
        return ""
    import json
    return json.dumps(c, ensure_ascii=False, separators=(",", ":"))


def oai_to_xai_responses(body: dict) -> dict:
    out = {}
    if "model" in body:
        out["model"] = body["model"]
    msgs = body.get("messages")
    if not isinstance(msgs, list):
        raise ValueError("请求体缺少 messages 数组")
    inp = []
    for m in msgs:
        if not isinstance(m, dict):
            continue
        role = m.get("role") or "user"
        if role == "tool":
            call_id = m.get("tool_call_id")
            if not isinstance(call_id, str):
                raise ValueError("role=tool 的消息缺少 tool_call_id")
            inp.append({"type": "function_call_output", "call_id": call_id,
                        "output": _content_str(m.get("content"))})
            continue
        if role == "assistant":
            txt = m.get("content")
            if isinstance(txt, list):
                parts = []
                for p in txt:
                    if isinstance(p, str):
                        parts.append(p)
                    elif isinstance(p, dict) and isinstance(p.get("text"), str):
                        parts.append(p["text"])
                txt = "".join(parts)
            if isinstance(txt, str) and txt:
                inp.append({"role": "assistant", "content": txt})
            for c in (m.get("tool_calls") or []):
                fn = c.get("function") or {}
                name = fn.get("name")
                if not (isinstance(name, str) and name):
                    raise ValueError("助手轮的工具调用缺少 function.name")
                cid = c.get("id")
                if not isinstance(cid, str):
                    raise ValueError("助手轮的工具调用缺少 id")
                args = fn.get("arguments")
                if not (isinstance(args, str) and args.strip()):
                    args = "{}"
                inp.append({"type": "function_call", "call_id": cid, "name": name, "arguments": args})
            continue
        content = copy.deepcopy(m.get("content", ""))
        if isinstance(content, list):
            converted = []
            for part in content:
                if isinstance(part, dict) and part.get("type") == "text":
                    converted.append({"type": "input_text", "text": part.get("text", "")})
                elif isinstance(part, dict) and part.get("type") == "image_url":
                    image = part.get("image_url") or {}
                    converted.append({"type": "input_image", "image_url": image.get("url", ""), "detail": image.get("detail", "auto")})
                else:
                    converted.append(part)
            content = converted
        inp.append({"role": role, "content": content})
    if not inp:
        raise ValueError("没有可用的输入条目")
    out["input"] = inp

    tools = body.get("tools")
    if isinstance(tools, list):
        flat = []
        for t in tools:
            f = t.get("function") if isinstance(t, dict) else None
            if not isinstance(f, dict):
                flat.append(t)
                continue
            name = f.get("name")
            if not (isinstance(name, str) and name):
                raise ValueError("工具缺少 function.name")
            params = copy.deepcopy(f["parameters"]) if f.get("parameters") is not None else {}
            note = strip_top_level_schema_branches(params)
            desc = f.get("description") if isinstance(f.get("description"), str) else ""
            if note:
                if desc:
                    desc += "\n"
                desc += note
            flat.append({"type": "function", "name": name, "description": desc, "parameters": params})
        if flat:
            out["tools"] = flat

    if "tool_choice" in body:
        out["tool_choice"] = copy.deepcopy(body["tool_choice"])
        if isinstance(out["tool_choice"], dict) and isinstance(out["tool_choice"].get("function"), dict):
            out["tool_choice"] = {"type": "function", "name": out["tool_choice"]["function"].get("name", "")}

    effort = body.get("reasoning_effort")
    if isinstance(effort, str):
        e = effort.strip()
        if e and e != "off":
            out["reasoning"] = {"effort": e}

    if "stream" in body:
        out["stream"] = body["stream"]

    v = body.get("max_tokens")
    if v is None:
        v = body.get("max_output_tokens")
    if v is not None:
        out["max_output_tokens"] = v
    for key in ("temperature", "top_p", "user", "prompt_cache_key", "provider"):
        if key in body:
            out[key] = body[key]
    return out

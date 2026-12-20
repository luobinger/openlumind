"""OpenAI chat request -> xAI Responses `/responses` request translation."""
from __future__ import annotations

import copy
import json

from .anthropic import strip_top_level_schema_branches


def _content_str(content) -> str:
    if isinstance(content, str):
        return content
    if content is None:
        return ""
    return json.dumps(content, ensure_ascii=False, separators=(",", ":"))


def oai_to_xai_responses(body: dict) -> dict:
    """Translate an OpenAI chat completion request into xAI Responses format."""
    out: dict = {}
    if "model" in body:
        out["model"] = body["model"]
    msgs = body.get("messages")
    if not isinstance(msgs, list):
        raise ValueError("请求体缺少 messages 数组")
    inp = []
    for msg in msgs:
        if not isinstance(msg, dict):
            continue
        role = msg.get("role") or "user"
        if role == "tool":
            call_id = msg.get("tool_call_id")
            if not isinstance(call_id, str):
                raise ValueError("role=tool 的消息缺少 tool_call_id")
            inp.append({
                "type": "function_call_output",
                "call_id": call_id,
                "output": _content_str(msg.get("content")),
            })
            continue
        if role == "assistant":
            text = msg.get("content")
            if isinstance(text, list):
                parts = []
                for part in text:
                    if isinstance(part, str):
                        parts.append(part)
                    elif isinstance(part, dict) and isinstance(part.get("text"), str):
                        parts.append(part["text"])
                text = "".join(parts)
            if isinstance(text, str) and text:
                inp.append({"role": "assistant", "content": text})
            for call in (msg.get("tool_calls") or []):
                fn = call.get("function") or {}
                name = fn.get("name")
                if not (isinstance(name, str) and name):
                    raise ValueError("助手轮的工具调用缺少 function.name")
                cid = call.get("id")
                if not isinstance(cid, str):
                    raise ValueError("助手轮的工具调用缺少 id")
                args = fn.get("arguments")
                if not (isinstance(args, str) and args.strip()):
                    args = "{}"
                inp.append({
                    "type": "function_call",
                    "call_id": cid,
                    "name": name,
                    "arguments": args,
                })
            continue
        content = copy.deepcopy(msg.get("content", ""))
        if isinstance(content, list):
            converted = []
            for part in content:
                if isinstance(part, dict) and part.get("type") == "text":
                    converted.append({"type": "input_text", "text": part.get("text", "")})
                elif isinstance(part, dict) and part.get("type") == "image_url":
                    image = part.get("image_url") or {}
                    converted.append({
                        "type": "input_image",
                        "image_url": image.get("url", ""),
                        "detail": image.get("detail", "auto"),
                    })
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
        for tool in tools:
            fn = tool.get("function") if isinstance(tool, dict) else None
            if not isinstance(fn, dict):
                flat.append(tool)
                continue
            name = fn.get("name")
            if not (isinstance(name, str) and name):
                raise ValueError("工具缺少 function.name")
            params = copy.deepcopy(fn["parameters"]) if fn.get("parameters") is not None else {}
            note = strip_top_level_schema_branches(params)
            desc = fn.get("description") if isinstance(fn.get("description"), str) else ""
            if note:
                if desc:
                    desc += "\n"
                desc += note
            flat.append({
                "type": "function",
                "name": name,
                "description": desc,
                "parameters": params,
            })
        if flat:
            out["tools"] = flat

    if "tool_choice" in body:
        out["tool_choice"] = copy.deepcopy(body["tool_choice"])
        if isinstance(out["tool_choice"], dict) and isinstance(out["tool_choice"].get("function"), dict):
            out["tool_choice"] = {
                "type": "function",
                "name": out["tool_choice"]["function"].get("name", ""),
            }

    effort = body.get("reasoning_effort")
    if isinstance(effort, str):
        trimmed = effort.strip()
        if trimmed and trimmed != "off":
            out["reasoning"] = {"effort": trimmed}

    if "stream" in body:
        out["stream"] = body["stream"]

    max_out = body.get("max_tokens")
    if max_out is None:
        max_out = body.get("max_output_tokens")
    if max_out is not None:
        out["max_output_tokens"] = max_out
    for key in ("temperature", "top_p", "user", "prompt_cache_key", "provider"):
        if key in body:
            out[key] = body[key]
    return out

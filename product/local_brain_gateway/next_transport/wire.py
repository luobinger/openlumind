"""Upstream wire selection, URL normalization, auth headers, and decoder dispatch.

Follows the OpenAI / Anthropic / xAI Responses contract defined in the
desktop host `protocol.rs` module.
"""
from __future__ import annotations

import copy

OPENAI, ANTHROPIC, XAI = "openai", "anthropic", "xai_responses"
PROTOCOLS = [OPENAI, ANTHROPIC, XAI]


def wire_of(protocol) -> str:
    """Map user/config protocol string to canonical wire identifier."""
    p = (protocol or "").strip()
    if p == "anthropic":
        return ANTHROPIC
    if p in ("xai_responses", "xai-responses", "responses"):
        return XAI
    return OPENAI


def _path(wire: str) -> str:
    return {
        OPENAI: "/chat/completions",
        ANTHROPIC: "/messages",
        XAI: "/responses",
    }[wire]


def endpoint_url(wire: str, base_url: str) -> str:
    """Normalize an upstream base URL to the concrete endpoint for `wire`."""
    base = base_url.strip().rstrip("/")
    if not (base.startswith("http://") or base.startswith("https://")):
        raise ValueError("AI base URL must start with http:// or https://")
    if wire == OPENAI:
        if base.endswith("/chat/completions"):
            return base
        api_base = base if (base.endswith("/v1") or "/v1/" in base) else base + "/v1"
        return api_base + "/chat/completions"
    for suffix in ("/chat/completions", "/messages", "/responses"):
        if base.endswith(suffix):
            return base[: -len(suffix)] + _path(wire)
    api_base = base if (base.endswith("/v1") or "/v1/" in base) else base + "/v1"
    return api_base + _path(wire)


def extra_auth_headers(wire: str, api_key: str) -> list[tuple[str, str]]:
    """Return additional authentication/version headers required by `wire`."""
    if wire in (OPENAI, XAI):
        return []
    return [
        ("x-api-key", api_key),
        ("anthropic-version", "2023-06-01"),
        ("anthropic-beta", "effort-2025-11-24,interleaved-thinking-2025-05-14"),
    ]


def translate_request(wire: str, body: dict) -> dict:
    """Translate an OpenAI-shaped chat request body to the target wire format."""
    if wire == OPENAI:
        return copy.deepcopy(body)
    if wire == ANTHROPIC:
        from .anthropic import oai_to_anthropic
        return oai_to_anthropic(body)
    if wire == XAI:
        from .xai import oai_to_xai_responses
        return oai_to_xai_responses(body)
    raise NotImplementedError("unknown wire")


def for_wire(wire: str):
    """Return None for OpenAI passthrough, or a streaming decoder for `wire`."""
    if wire == OPENAI:
        return None
    if wire == ANTHROPIC:
        from .anthropic_decoder import AnthropicDecoder
        return AnthropicDecoder()
    if wire == XAI:
        from .xai_decoder import XaiResponsesDecoder
        return XaiResponsesDecoder()
    raise NotImplementedError(wire)


_HARNESS_MARKS = [
    "[ERROR]",
    "[BLOCKED",
    "[DENIED",
    "[interrupted]",
    "[未执行]",
    "[失败]",
    "[不可用]",
    "[TIMEOUT]",
    "[WORKSPACE_GONE]",
    "[tool-args-invalid]",
]


_UNSUPPORTED = {
    OPENAI: [],
    ANTHROPIC: [
        "温度 / top_p 不会发送：新一代 Claude 即使关掉思考也会拒绝这两个参数，发了整轮 400。",
        "思考开关的形状是按你填的模型名猜的：3.7/4.x 收 thinking.budget_tokens，4.7 之后只收 thinking.type=adaptive + output_config.effort，两套互不兼容、发错是硬 400。名字带版本号（claude-sonnet-4-5）才猜得准；写成 sonnet-latest 这类别名时本机认不出代次，这条模型上就一律不发思考参数。",
        "最大输出必须有个数：Anthropic 要求 max_tokens，没填时按 32000 发；模型上限低于这个数的（例如 Haiku 一族 64000/8192）请自己填，否则上游会 400。",
    ],
    XAI: [
        "缓存明细只有读命中数：Responses 不报缓存写入量，缓存计量会比实际少一半。",
    ],
}


def wire_unsupported(wire: str) -> list[str]:
    """Return known capability caveats for the given wire protocol."""
    return list(_UNSUPPORTED[wire])


def wire_id(wire: str) -> str:
    """Return the canonical wire identifier string."""
    return wire


def harness_error_prefix(text: str) -> bool:
    """Detect whether tool result text starts with a harness error marker."""
    trimmed = text.lstrip()
    if trimmed.startswith("〔"):
        return False
    return any(trimmed.startswith(mark) for mark in _HARNESS_MARKS)

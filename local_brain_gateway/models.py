"""Custom-model registry for OpenLumind.

Stores mdo-compatible custom-model items in JSON under OPENLUMIND_APPDATA.
The client never connects directly to those endpoints: baseUrl is always the
local gateway. Upstream details are carried by gateway env or x-ide-byo-*.
"""
from __future__ import annotations
import json
import os
from typing import Any

APPDATA = os.environ.get("OPENLUMIND_APPDATA", os.path.expanduser("~/Library/Application Support/ai.openlumind"))
STORE = os.environ.get("OPENLUMIND_MODELS_JSON", os.path.join(APPDATA, "custom-models.json"))

PROVIDERS = {"openai", "anthropic", "xai", "xai_responses"}

DEFAULT_MODEL = {
    "id": "custom:magpie-local",
    "group": "magpie",
    "name": os.environ.get("UPSTREAM_MODEL", "grok/grok-4.7@500k"),
    "baseUrl": "http://127.0.0.1:8787",
    "apiKey": os.environ.get("UPSTREAM_KEY", "magpie"),
    "protocol": "openai",
    "reportedContext": 400000,
}


def _load_unlocked() -> dict:
    try:
        d = json.load(open(STORE, encoding="utf-8"))
        if isinstance(d, dict) and isinstance(d.get("items"), list):
            return d
    except Exception:
        pass
    return {"items": [dict(DEFAULT_MODEL)], "active": DEFAULT_MODEL["id"]}


def _save(data: dict):
    os.makedirs(os.path.dirname(STORE), exist_ok=True)
    tmp = STORE + ".tmp"
    json.dump(data, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    os.replace(tmp, STORE)


def list_models() -> dict:
    return _load_unlocked()


def update_model(model: dict) -> dict:
    data = _load_unlocked()
    mid = str(model.get("id") or "").strip()
    if not mid:
        raise ValueError("id required")
    if not str(model.get("baseUrl") or "").strip():
        raise ValueError("baseUrl required")
    proto = str(model.get("protocol") or "openai").strip().lower()
    if proto == "xai":
        # modelctl/UI legacy alias; the wire name is xai_responses and gateway
        # routes via protocol_wire.wire_of, which only knows that spelling.
        proto = "xai_responses"
    if proto not in PROVIDERS:
        proto = "openai"
    item = {
        "id": mid if mid.startswith("custom:") else "custom:" + mid,
        "group": str(model.get("group") or "自定义模型").strip(),
        "name": str(model.get("name") or model.get("id") or "").strip(),
        "baseUrl": "http://127.0.0.1:8787",  # client-facing invariant: always the local gateway
        "apiKey": str(model.get("apiKey") or ""),
        "protocol": proto,
        "reportedContext": int(model.get("reportedContext") or 200000),
    }
    # Real upstream, stored server-side only. The client-facing /api/custom-models
    # view redacts these (redact()), so the relay key never reaches the renderer.
    # Empty upstreamBase/Key means "fall back to gateway env UPSTREAM_*" — that is
    # how the seeded magpie entry keeps working without any upstream pinned.
    ub = str(model.get("upstreamBase") or "").strip()
    uk = str(model.get("upstreamKey") or "").strip()
    if ub:
        item["upstreamBase"] = ub
    if uk:
        item["upstreamKey"] = uk
    # Display name vs upstream model identity are separate: a relay may expose
    # the same upstream model under a different name (or one relay may serve a
    # model over two wires — openai + anthropic entries must coexist, which
    # forbids keying the registry by upstream name alone).
    um = str(model.get("upstreamModel") or "").strip()
    if um:
        item["upstreamModel"] = um
    replaced = False
    for i, old in enumerate(data["items"]):
        if old.get("id") == item["id"]:
            data["items"][i] = item; replaced = True; break
    if not replaced:
        data["items"].append(item)
    _save(data)
    return item


def set_active(model_id: str) -> dict:
    data = _load_unlocked()
    ids = [m.get("id") for m in data["items"]]
    if model_id not in ids:
        raise ValueError("unknown model id")
    data["active"] = model_id
    _save(data)
    return data


def remove_model(model_id: str) -> dict:
    data = _load_unlocked()
    data["items"] = [m for m in data["items"] if m.get("id") != model_id]
    if data.get("active") == model_id:
        data["active"] = data["items"][0]["id"] if data["items"] else ""
    _save(data)
    return data


def active_model() -> dict:
    data = _load_unlocked()
    for m in data["items"]:
        if m.get("id") == data.get("active"):
            return m
    return data["items"][0] if data["items"] else dict(DEFAULT_MODEL)


def find_by_name(name: str) -> dict | None:
    """Registry lookup for the gateway forwarder: match the *displayed* model
    name (what the client puts in body.model), not the custom: selector id —
    by the time the request arrives, _readyAiConfig has already swapped the id
    for the upstream-visible name."""
    if not name:
        return None
    for m in _load_unlocked()["items"]:
        if m.get("name") == name:
            return m
    return None


def redact(item: dict) -> dict:
    """Client-facing view: upstream relay credentials never leave the gateway."""
    out = {k: v for k, v in item.items() if k not in ("upstreamBase", "upstreamKey")}
    out["hasUpstream"] = bool(item.get("upstreamBase"))
    return out


def redacted_list() -> dict:
    data = _load_unlocked()
    return {"items": [redact(m) for m in data["items"]], "active": data.get("active")}

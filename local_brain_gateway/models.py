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

PROVIDERS = {"openai", "anthropic", "xai"}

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
    if proto not in PROVIDERS:
        proto = "openai"
    item = {
        "id": mid if mid.startswith("custom:") else "custom:" + mid,
        "group": str(model.get("group") or "自定义模型").strip(),
        "name": str(model.get("name") or model.get("id") or "").strip(),
        "baseUrl": "http://127.0.0.1:8787",  # local-only invariant
        "apiKey": str(model.get("apiKey") or ""),
        "protocol": proto,
        "reportedContext": int(model.get("reportedContext") or 200000),
    }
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

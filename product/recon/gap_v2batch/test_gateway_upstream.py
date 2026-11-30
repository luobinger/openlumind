"""Gateway upstream-route tests: registry entries now decide wire/base/key.

Defect this pins: /api/custom-models + modelctl wrote a JSON registry that
nothing in the forwarding chain ever read — an entry with an anthropic protocol
still went to env UPSTREAM_BASE + /chat/completions and 404'd. Guard the
*resolution chain* (byo headers > name match > active > env) and the redaction
boundary (upstream keys never reach /api/custom-models), not line-by-line code.
"""
import json, os, sys, tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "local_brain_gateway"))
sys.path.insert(0, os.path.join(ROOT, "recon", "protocol"))

import models
import gateway
import protocol_wire as P
import protocol_nonstream as PN


def _fresh_registry():
    d = tempfile.mkdtemp(prefix="olroute.")
    models.STORE = os.path.join(d, "custom-models.json")
    return models._load_unlocked()


def test_byo_headers_win_over_registry():
    _fresh_registry()
    h = {"x-ide-byo-base": "https://relay.example/v1", "x-ide-byo-key": "rk",
         "x-ide-byo-proto": "anthropic"}
    wire, base, key, _um = gateway._resolve_route("whatever", h)
    assert wire == P.ANTHROPIC and base == "https://relay.example/v1" and key == "rk"


def test_registry_name_match_decides_wire_and_upstream():
    _fresh_registry()
    models.update_model({"id": "claude-relay", "name": "claude-sonnet-relay", "protocol": "anthropic",
                         "baseUrl": "http://127.0.0.1:8787",
                         "upstreamBase": "https://relay.anthropic.example", "upstreamKey": "sk-ant-x"})
    wire, base, key, _um = gateway._resolve_route("claude-sonnet-relay", {})
    assert wire == P.ANTHROPIC
    assert base == "https://relay.anthropic.example"
    assert key == "sk-ant-x"


def test_entry_without_upstream_falls_back_to_env():
    _fresh_registry()
    wire, base, key, _um = gateway._resolve_route("grok/grok-4.7@500k", {})
    assert wire == P.OPENAI
    assert base == gateway.UPSTREAM_BASE and key == gateway.UPSTREAM_KEY


def test_unknown_model_falls_back_to_active_entry_then_env():
    _fresh_registry()
    models.update_model({"id": "x", "name": "xai-model", "protocol": "xai",
                         "baseUrl": "http://127.0.0.1:8787",
                         "upstreamBase": "https://api.x.ai/v1", "upstreamKey": "xk"})
    models.set_active("custom:x")
    wire, base, key, _um = gateway._resolve_route("no-such-model", {})
    assert wire == P.XAI and base == "https://api.x.ai/v1"  # active-entry fallback


def test_api_view_never_leaks_upstream_credentials():
    _fresh_registry()
    models.update_model({"id": "claude-relay", "name": "claude-sonnet-relay", "protocol": "anthropic",
                         "baseUrl": "http://127.0.0.1:8787",
                         "upstreamBase": "https://relay.anthropic.example", "upstreamKey": "sk-ant-x"})
    view = models.redacted_list()
    blob = json.dumps(view, ensure_ascii=False)
    assert "sk-ant-x" not in blob and "relay.anthropic.example" not in blob
    item = next(m for m in view["items"] if m["name"] == "claude-sonnet-relay")
    assert item["hasUpstream"] is True and "upstreamKey" not in item


def test_translation_roundtrip_anthropic_request_and_response():
    _fresh_registry()
    oai_body = {"model": "claude-sonnet-relay", "messages": [{"role": "user", "content": "hi"}],
                "max_tokens": 100}
    up = P.translate_request(P.ANTHROPIC, oai_body)
    assert up["max_tokens"] == 100 and "messages" in up
    back = PN.decode_response(P.ANTHROPIC, {"id": "m", "content": [{"type": "text", "text": "你好"}],
                                            "stop_reason": "end_turn", "usage": {"input_tokens": 3, "output_tokens": 2}},
                              "claude-sonnet-relay")
    assert back["choices"][0]["message"]["content"] == "你好"
    assert back["choices"][0]["finish_reason"] == "stop"


def test_self_loop_guard_and_ui_sync():
    """Two connection guards in one: (1) an entry whose upstreamBase is the
    gateway itself must fall back to env instead of forwarding to itself
    forever; (2) the shipped bootstrap must carry the poll-sync that copies UI
    dialog entries into the server registry — without it, UI-added local-http
    models silently route to the magpie entry. Mutation check: delete either
    piece and the matching assert goes red.
    """
    _fresh_registry()
    models.update_model({"id": "loop", "name": "loop-model", "protocol": "openai",
                         "baseUrl": "http://127.0.0.1:8787",
                         "upstreamBase": "http://127.0.0.1:8787", "upstreamKey": "k"})
    models.set_active("custom:loop")
    wire, base, key, _um = gateway._resolve_route("anything", {})
    assert base == gateway.UPSTREAM_BASE, "self-referencing upstreamBase not guarded → infinite self-forward"
    boot = open(os.path.join(ROOT, "app", "dist", "assets", "ol_bootstrap.js"), encoding="utf-8").read()
    assert "api/custom-models" in boot and "upstreamBase: it.baseUrl" in boot, \
        "bootstrap does not sync UI dialog entries into the server registry"
    assert "seenUi" in boot, "sync must be seen-scoped or UI polls would delete modelctl-managed entries"


def test_container_alias_rewrites_loopback_upstream():
    """Registry entries are authored on the host (UI sync / modelctl), so they
    carry 127.0.0.1 upstreams; inside the container that address is the
    container itself and every forward dies with ConnectError (observed live:
    docker logs httpx.ConnectError on the first real-wire e2e). With
    OPENLUMIND_HOST_ALIAS set, loopback hosts must rewrite to the alias while
    keeping the port — and the self-loop guard must run first, because
    aliasing the gateway's own published port would loop forever."""
    _fresh_registry()
    models.update_model({"id": "relay", "name": "host-relay", "protocol": "anthropic",
                         "baseUrl": "http://127.0.0.1:8787",
                         "upstreamBase": "http://127.0.0.1:3425", "upstreamKey": "k"})
    gateway.HOST_ALIAS = "host.docker.internal"
    try:
        _, base, _, _um = gateway._resolve_route("host-relay", {})
        assert base == "http://host.docker.internal:3425", base
        # Self-referencing entry still hits the env fallback, never the alias.
        models.update_model({"id": "loop", "name": "loop-model", "protocol": "openai",
                             "baseUrl": "http://127.0.0.1:8787",
                             "upstreamBase": "http://127.0.0.1:8787", "upstreamKey": "k"})
        _, base2, _, _um2 = gateway._resolve_route("loop-model", {})
        assert base2 == gateway.UPSTREAM_BASE, "aliased self-loop = infinite forward"
    finally:
        gateway.HOST_ALIAS = ""
    # No alias configured (host-native gateway): loopback passes through.
    _, base3, _, _um3 = gateway._resolve_route("host-relay", {})
    assert base3 == "http://127.0.0.1:3425"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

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


def test_local_private_no_key_allowed_and_public_400_avoids_retry_phrase():
    """缺陷 2 + 缺陷 5：本机/私网无密钥服务在 chat/responses/messages/models 全路径放行且不发空鉴权头；
    公网无密钥返回 400 且文案不含「没有可用」（避免触发前端 400 6 次重连）。
    """
    import asyncio
    from unittest.mock import patch
    import httpx
    import credentials
    import runtime

    _fresh_registry()

    class _Vault:
        def __init__(self): self.v = {}
        def get(self, k): return self.v.get(k)
        def set(self, k, val): self.v[k] = val
        def delete(self, k): self.v.pop(k, None)

    vault = _Vault()
    seen_headers = []

    async def fake_transport(_self, request):
        seen_headers.append((str(request.url), dict(request.headers)))
        if str(request.url).endswith("/models"):
            return httpx.Response(200, json={"object": "list", "data": [{"id": "qwen4-35b-a3b"}]})
        if str(request.url).endswith("/messages"):
            return httpx.Response(200, json={"id": "msg_1", "content": [{"type": "text", "text": "ok"}], "stop_reason": "end_turn"})
        if str(request.url).endswith("/responses"):
            return httpx.Response(200, json={"id": "resp_1", "output_text": "ok"})
        return httpx.Response(200, json={"id": "chat_1", "choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}]})

    async def drive():
        with patch.dict(os.environ, {"OPENLUMIND_MANAGED_RUNTIME": "1"}), \
             patch.object(runtime, "MANAGED", True), \
             patch.object(credentials, "_backend", vault), \
             patch.object(httpx.AsyncHTTPTransport, "handle_async_request", fake_transport):
            models.update_model({
                "id": "local-qwen", "name": "qwen4-35b-a3b", "protocol": "openai",
                "baseUrl": "http://127.0.0.1:11434/v1", "apiKey": "",
            })
            models.update_model({
                "id": "lan-ant", "name": "lan-claude", "protocol": "anthropic",
                "baseUrl": "http://192.168.1.50:8080/v1", "apiKey": "",
            })
            models.update_model({
                "id": "lan-xai", "name": "lan-grok", "protocol": "xai_responses",
                "baseUrl": "http://192.168.1.50:8081/v1", "apiKey": "",
            })
            # 构造一个历史遗留的公网空密钥条目，验证网关 400 拒绝且不含「没有可用」
            models.update_model({
                "id": "pub-cleared", "name": "pub-empty", "protocol": "openai",
                "baseUrl": "https://relay.example/v1", "apiKey": "sk-tmp",
            })
            models.update_model({"id": "pub-cleared", "clearUpstreamKey": True})

            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway.app), base_url="http://local") as client:
                # 1. /v1/models BYO 无密钥探测本机服务
                r_models = await client.get("/v1/models", headers={"x-ide-byo-base": "http://127.0.0.1:11434/v1"})
                assert r_models.status_code == 200, r_models.text
                assert r_models.json()["data"][0]["id"] == "qwen4-35b-a3b"
                # 2. /v1/chat/completions 无密钥本机模型（注册表 + BYO）
                r_chat = await client.post("/v1/chat/completions", json={"model": "qwen4-35b-a3b", "messages": [{"role": "user", "content": "hi"}]})
                assert r_chat.status_code == 200, r_chat.text
                r_byo_chat = await client.post(
                    "/v1/chat/completions",
                    headers={"x-ide-byo-base": "http://127.0.0.1:11434/v1", "x-ide-byo-proto": "openai"},
                    json={"model": "qwen4-35b-a3b", "messages": [{"role": "user", "content": "hi"}]},
                )
                assert r_byo_chat.status_code == 200, r_byo_chat.text
                # 3. /v1/messages 无密钥私网 Anthropic 模型
                r_msg = await client.post("/v1/messages", json={"model": "lan-claude", "max_tokens": 16, "messages": [{"role": "user", "content": "hi"}]})
                assert r_msg.status_code == 200, r_msg.text
                # 4. /v1/responses 无密钥私网 xAI 模型
                r_resp = await client.post("/v1/responses", json={"model": "lan-grok", "input": "hi"})
                assert r_resp.status_code == 200, r_resp.text
                # 5. 公网无密钥模型仍严格 400 且文案不含「没有可用」
                r_pub = await client.post("/v1/chat/completions", json={"model": "pub-empty", "messages": [{"role": "user", "content": "hi"}]})
                assert r_pub.status_code == 400, r_pub.text
                assert "没有可用" not in r_pub.text, f"400 文案含「没有可用」会触发冻结前端 6 次重连: {r_pub.text}"
                r_pub_models = await client.get("/v1/models", headers={"x-ide-byo-base": "https://relay.example/v1"})
                assert r_pub_models.status_code == 400
                assert "没有可用" not in r_pub_models.text

            # 确认无密钥本地/私网请求均未附带 Authorization 或 x-api-key
            assert len(seen_headers) == 5, seen_headers
            for url, hdrs in seen_headers:
                low = {k.lower(): v for k, v in hdrs.items()}
                assert "authorization" not in low, f"empty key leaked Authorization to {url}: {low}"
                assert "x-api-key" not in low, f"empty key leaked x-api-key to {url}: {low}"

    asyncio.run(drive())


def test_model_proxy_applied_to_remote_and_skipped_for_loopback():
    """缺陷 3：远程模型配置 proxy 时网关 AsyncClient 启用该代理；本机回环目标跳过代理避免自环/502。"""
    from unittest.mock import patch
    import httpx

    captured = []
    real_client = httpx.AsyncClient

    def spy_client(*args, **kwargs):
        captured.append(dict(kwargs))
        return real_client(*args, **kwargs)

    with patch.object(httpx, "AsyncClient", side_effect=spy_client):
        c1 = gateway._make_upstream_client("https://api.openai.com/v1", proxy="127.0.0.1:7890")
        c2 = gateway._make_upstream_client("http://127.0.0.1:11434/v1", proxy="http://127.0.0.1:7890")
        assert c1 is not None and c2 is not None
    assert captured[0].get("proxy") == "http://127.0.0.1:7890", captured[0]
    assert captured[0].get("trust_env") is False, captured[0]
    assert captured[0].get("follow_redirects") is False, captured[0]
    assert "proxy" not in captured[1], f"loopback target must not use proxy: {captured[1]}"
    assert captured[1].get("trust_env") is False, captured[1]


def test_x_openlumind_model_id_disambiguates_duplicate_names():
    """缺陷 4：同名模型挂在不同中转站/协议时，x-openlumind-model-id 精确路由，避免 400 名称重复。"""
    from unittest.mock import patch
    from fastapi import HTTPException
    import credentials
    import runtime

    _fresh_registry()

    class _Vault:
        def __init__(self): self.v = {}
        def get(self, k): return self.v.get(k)
        def set(self, k, val): self.v[k] = val
        def delete(self, k): self.v.pop(k, None)

    with patch.dict(os.environ, {"OPENLUMIND_MANAGED_RUNTIME": "1"}), \
         patch.object(runtime, "MANAGED", True), \
         patch.object(credentials, "_backend", _Vault()):
        models.update_model({
            "id": "relay-a", "name": "gpt-5", "protocol": "openai",
            "baseUrl": "https://a.example/v1", "apiKey": "sk-a", "proxy": "http://127.0.0.1:7890",
        })
        models.update_model({
            "id": "relay-b", "name": "gpt-5", "protocol": "anthropic",
            "baseUrl": "https://b.example/v1", "apiKey": "sk-b", "proxy": "http://127.0.0.1:7891",
        })
        # 无 x-openlumind-model-id 时同名冲突 -> 400
        try:
            gateway._resolve_route_full("gpt-5", {})
            assert False, "duplicate names without x-openlumind-model-id should raise 400"
        except HTTPException as exc:
            assert exc.status_code == 400
        # 携带 x-openlumind-model-id 时精确路由到对应中转站、协议与代理
        wire, base, key, um, proxy = gateway._resolve_route_full("gpt-5", {"x-openlumind-model-id": "custom:relay-b"})
        assert wire == P.ANTHROPIC and base == "https://b.example/v1" and key == "sk-b" and um == "gpt-5" and proxy == "http://127.0.0.1:7891"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")

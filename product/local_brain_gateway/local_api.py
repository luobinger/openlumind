"""Local /api/* surface — replaces the official cloud (auth/membership/sync/usage...).

The client talks to its configured gateway for ALL /api/* calls (login, me,
models, knowledge, skills, usage, heartbeat, ...). Pointing the client at this
local gateway means those calls are served locally: single local user, always
premium, no payment/orders, no cloud sync, no telemetry. Local capabilities
(chat/tools/knowledge/design) keep working through /v1/* and brain.

Shapes are best-effort local stubs; refine per feature when running the real UI.
"""
from __future__ import annotations
import os
import local_skills
import local_admin
import models as model_registry
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

LOCAL_USER = local_admin.ADMIN

import json
import threading
import time

_SINK_LOCK = threading.Lock()
_MAX_SINK_BYTES = 10 * 1024 * 1024


async def _json(req):
    """Best-effort JSON object body: telemetry endpoints are fire-and-forget and
    a malformed batch must never surface as a 500 in the client's console."""
    try:
        body = await req.json()
    except Exception:
        return {}
    return body if isinstance(body, dict) else {}


def _sink(name, payload) -> bool:
    """Append one JSONL record under <OPENLUMIND_APPDATA>/sink/<name>.jsonl.

    This is the local replacement for the cloud telemetry store: the app's own
    diagnostics (worklog batches, net samples) stay on this machine and become
    the evidence trail for "what did the UI actually do?". Returns False when no
    data root is configured, so a bare local run still answers 200.
    """
    root = os.environ.get("OPENLUMIND_APPDATA", "")
    if not root:
        return False
    try:
        out_dir = os.path.join(root, "sink")
        os.makedirs(out_dir, mode=0o700, exist_ok=True)
        path = os.path.join(out_dir, name + ".jsonl")
        line = json.dumps({"ts": int(time.time() * 1000), **payload}, ensure_ascii=False)
        with _SINK_LOCK:
            try:
                if os.path.exists(path) and os.path.getsize(path) >= _MAX_SINK_BYTES:
                    os.replace(path, path + ".1")
            except OSError:
                pass
            # 默认 umask 会给出 0644；遥测里有工作区路径和请求摘要，按 0600 落盘。
            # 文件已存在时 os.open 不会改它的权限，启动时的 data_permissions 负责迁移。
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            with os.fdopen(fd, "a", encoding="utf-8") as fh:
                fh.write(line + "\n")
        try:
            os.chmod(out_dir, 0o700)
        except OSError:
            pass
        return True
    except Exception:
        return False


def install(app):
    r = APIRouter()

    # ---- auth (local, no email/code needed) ----
    @r.get("/api/auth/check-email")
    def check_email(email: str = ""):
        return {"exists": True, "email": email}

    @r.post("/api/auth/send-code")
    async def send_code(req: Request):
        return {"ok": True, "sent": True, "cooldown": 0}

    async def _login(_req: Request):
        return local_admin.auth_response()

    for path in ("/api/auth/login", "/api/auth/verify-code", "/api/auth/register",
                 "/api/auth/exchange", "/api/auth/refresh"):
        r.add_api_route(path, _login, methods=["POST"])

    @r.post("/api/auth/handoff/offer")
    async def handoff_offer(_req: Request):
        return {"ok": True, "offer": None}

    @r.get("/api/auth-tokens/{rest:path}")
    def auth_tokens(rest: str = ""):
        return {"tokens": []}
    @r.post("/api/auth-tokens/{rest:path}")
    async def auth_tokens_post(rest: str = "", req: Request = None):
        return {"ok": True, "tokens": []}

    # ---- account / membership (always local premium) ----
    @r.get("/api/me")
    def me():
        return LOCAL_USER
    @r.get("/api/me/profile")
    def me_profile():
        return LOCAL_USER
    @r.post("/api/me/profile")
    async def me_profile_post(req: Request):
        return LOCAL_USER

    # ---- custom model registry (local-only; baseUrl always localhost gateway) ----
    @r.get("/api/custom-models")
    def custom_models_list():
        return model_registry.redacted_list()

    @r.post("/api/custom-models")
    async def custom_models_upsert(req: Request):
        try:
            body = await req.json()
            return {"ok": True, "model": model_registry.redact(model_registry.update_model(body))}
        except Exception as e:
            return JSONResponse({"ok": False, "error": str(e)}, status_code=400)

    @r.post("/api/custom-models/active")
    async def custom_models_active(req: Request):
        try:
            body = await req.json()
            model_registry.set_active(str(body.get("id") or ""))
            return {"ok": True, "data": model_registry.redacted_list()}
        except Exception as e:
            return JSONResponse({"ok": False, "error": str(e)}, status_code=400)

    @r.delete("/api/custom-models/{model_id:path}")
    async def custom_models_delete(model_id: str):
        try:
            model_registry.remove_model(model_id)
            return {"ok": True, "data": model_registry.redacted_list()}
        except ValueError as e:
            return JSONResponse({"ok": False, "error": str(e)}, status_code=400)
        except Exception as e:
            return JSONResponse({"ok": False, "error": str(e)}, status_code=500)

    # ---- provider key (expose local upstream key/base to client if asked) ----
    @r.get("/api/ide-key")
    def ide_key():
        m = model_registry.redact(model_registry.active_model())
        port = os.environ.get("PORT", "8787")
        return {"key": m.get("apiKey"),
                "base": f"http://127.0.0.1:{port}" if os.environ.get("OPENLUMIND_MANAGED_RUNTIME") == "1" else os.environ.get("UPSTREAM_BASE", ""),
                "model": m.get("name", ""), "local": True}

    # ---- usage / billing (all zero; no payment) ----
    @r.get("/api/usage")
    def usage():
        return {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0,
                "credits_cents": 0, "period": "local"}
    @r.post("/api/usage/settlement/{rest:path}")
    async def settlement(rest: str = "", req: Request = None):
        return {"ok": True, "settled": 0}
    @r.get("/api/invoices.ts")
    def invoices():
        return []
    @r.get("/api/v2/orders")
    def orders():
        return {"orders": []}

    # ---- knowledge / skills / corpus (served locally; chat knowledge comes via brain) ----
    def _knowledge_results(q, domain, top_k):
        q = (q or "").strip() if isinstance(q, str) else ""
        if not q:
            return {"results": [], "query": q}
        import brain
        idx = brain.knowledge_index()
        dom = domain.strip() if isinstance(domain, str) else ""
        # 未命中已知域就不按域过滤（等价于「全库检索」），而不是返回空。
        dom = dom if dom in idx.domains else None
        try:
            top_k = max(1, min(int(top_k), 20))
        except Exception:
            top_k = 6
        hits = idx.search(q, domain=dom, top_k=top_k)
        results = [{
            "domain": h["domain"], "topic": h["topic"], "section": h["section"],
            "text": h["text"], "score": h["score"],
            # 客户端按 source 渲染来源标签（curated/real_api/official_docs）；
            # 本地知识全部是经验/官方语料，mrdayone 手册标 official_docs。
            "source": "official_docs" if h["domain"] == "mrdayone" else "curated",
        } for h in hits]
        return {"results": results, "query": q}

    @r.post("/api/knowledge/search")
    async def knowledge_search(req: Request):
        # 真实 0.14.31 客户端用 POST {query,domain,top_k,corpus} 调这个端点。此前它是个
        # 只回 [] 的 GET 空桩——knowledge_search 工具因此永远「无结果」，连既有的 65 篇
        # 也检索不到。这里接真 BM25 索引（brain.knowledge_index）。
        body = await _json(req)
        return _knowledge_results(body.get("query", ""), body.get("domain", ""), body.get("top_k", 6))

    @r.get("/api/knowledge/search")
    def knowledge_search_get(q: str = "", k: int = 8, domain: str = ""):
        # 保留 GET 别名（冒烟/兼容）；语义与 POST 相同。
        return _knowledge_results(q, domain, k)
    @r.get("/api/skills")
    def skills():
        # Local single-user skills, never fetched from the cloud. Returning []
        # here used to make the client fall back to a "no skills" prompt.
        return {"skills": local_skills.list_skills()}
    @r.post("/api/code-corpus/search")
    async def corpus_search(req: Request):
        return {"results": []}

    # ---- heartbeat / telemetry / misc (no-op) ----
    @r.post("/api/devices/heartbeat")
    async def devices_heartbeat(req: Request):
        """Captured from the real 0.14.31 client (2026-11-30):
        {"device":"<uuid>","name":"电脑","card":{"level":"off"},"control":"off"}.
        The server's job is to answer what the device may do; a local install
        has no remote control, so `off` is the honest answer for both fields."""
        body = await _json(req)
        return {"ok": True, "control": str(body.get("control") or "off"),
                "card": {"level": "off"}}

    @r.post("/api/desktop/heartbeat")
    async def desktop_heartbeat(req: Request):
        """Captured body: {"version":"0.14.31"}."""
        body = await _json(req)
        return {"ok": True, "version": str(body.get("version") or ""), "retain": True}

    @r.get("/api/devices")
    def devices():
        """Device list for the account panel.

        The real client polls this about once a minute (observed 10x/10min in the
        gateway log, 2026-12-01) and it used to fall through to the /api/{path}
        catch-all — the same shape-masking pattern as model-windows (H-0025).

        Contract now confirmed from the bundle, not a probe (H-0036): the client
        does `Array.isArray(resp.devices) ? resp.devices : null` and, when the
        list is truthy, immediately GETs `/api/help/grants` and merges
        `resp.grants` in. Device objects are matched by `id` (exact) or `name`
        (case-insensitive) in the account panel. A local single-user install has
        no *other* devices, so `devices: []` is the honest, correct answer.
        Recovered with `scripts/decode_client_strings.py --around /api/devices`.
        """
        return {"ok": True, "local": True, "devices": []}

    @r.get("/api/help/grants")
    def help_grants():
        """Remote-help grants ("帮忙" devices) the account can drive.

        Fetched right after `/api/devices` whenever the device list is non-empty;
        the client maps each grant to a pseudo-device:
            {id: "help:"+g.grant, name: (g.device_name||"别人的电脑")+"（帮忙）",
             online: !!g.online, remote_ready: !!g.online,
             card:{level:"help"}, help:{until: Number(g.expires_ms)||0}}
        A local install never shares this machine with anyone, so there are no
        grants — `grants: []` keeps the merge a no-op and avoids the catch-all
        answering with a generic object (which would hide the shape). H-0036.
        """
        return {"ok": True, "local": True, "grants": []}

    @r.post("/api/desktop/worklog")
    async def desktop_worklog(req: Request):
        """Client diagnostics sink. Captured shape (87 kB real batch):
        {"client":{"version","os","engine","locale","level"},"events":[{id,at,kind,...}]}.
        Persisting it locally is what makes "what did the app see?" answerable
        after the fact; nothing is forwarded anywhere.
        """
        body = await _json(req)
        events = body.get("events") if isinstance(body, dict) else None
        if not isinstance(events, list):
            return JSONResponse({"ok": False, "error": "events must be an array"}, status_code=400)
        kept = _sink("worklog", {"client": body.get("client") or {}, "events": events[:2000]})
        return {"ok": True, "accepted": len(events), "persisted": kept}

    @r.post("/api/desktop/netstats")
    async def desktop_netstats(req: Request):
        """Network-telemetry batch (same fetch family as the worklog)."""
        body = await _json(req)
        samples = body.get("samples") if isinstance(body, dict) else None
        if not isinstance(samples, list):
            samples = []
        kept = _sink("netstats", {**{k: v for k, v in (body or {}).items() if k != "samples"},
                                  "samples": samples[:2000]})
        return {"ok": True, "accepted": len(samples), "persisted": kept}

    # ---- desktop surfaces queried once per start ----
    @r.get("/api/model-windows")
    def model_windows():
        """Context-window / reasoning-effort catalog.

        Contract recovered from the real client (package-CZlKYKMF.js, Wt/Ut/Lt/Rt):
            {"w": {modelId: [windowTokens, ...]}, "e": {modelId: ["low", ...]}}
        `Lt()` keeps only integers in [1024, 2e7] and sorts/uniques them; `Rt()`
        keeps non-empty strings. The client caches the table in localStorage
        `michael_model_windows_v1` for 6 h and uses it for the context ring — the
        previous empty-object stub silently fell back to a 128k guess.
        """
        w, e = {}, {}
        try:
            items = model_registry.list_models().get("items") or []
        except Exception:
            items = []
        for m in items:
            if not isinstance(m, dict):
                continue
            name = str(m.get("name") or "").strip()
            if not name:
                continue
            win = m.get("context") or m.get("reportedContext") or m.get("context_window")
            try:
                win = int(win)
            except (TypeError, ValueError):
                win = 0
            if 1024 <= win <= 20_000_000:
                w[name] = [win]
            efforts = m.get("efforts")
            if isinstance(efforts, list) and efforts:
                levels = [str(x) for x in efforts if isinstance(x, str) and x]
                if levels:
                    e[name] = levels
        return {"w": w, "e": e}

    @r.get("/api/office-link/wanted")
    def office_link_wanted():
        """`wanted` is a truthiness gate in the client (q9e → `!!json.wanted`).

        `[]` is truthy in JS, so the old `"wanted": []` stub made the client start
        polling the office-link loop forever. A local install has no cloud and no
        Office add-in, so the honest answer is `false`.
        """
        return {"ok": True, "local": True, "wanted": False}

    @r.post("/api/event")
    async def event(req: Request):
        return JSONResponse(status_code=204, content=None)
    @r.get("/api/i18n/pack")
    def i18n_pack():
        return {}

    @r.post("/api/i18n/pack")
    async def i18n_pack_post(req: Request):
        """The client reports its resolved locale here (captured 2026-11-30).
        Nothing to fetch: the bundle ships every locale pack."""
        body = await _json(req)
        return {"ok": True, "locale": str(body.get("language") or body.get("locale") or "")}

    app.include_router(r)

    # ---- catch-all: unknown /api/* is a 404, not a fake success ----
    # 以前这里对任何未命中的路径回 {"ok":true}：拼错的端点、后端缺的路由都会让前端
    # 进入“成功但空”的状态，排障时看不到任何错误。现在显式 404，并带上 unhandled
    # 标记与本机日志；确有必要的新端点必须加显式处理器，而不是靠兜底返回骗过客户端。
    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
    async def api_catchall(path: str, request: Request):
        print(f"[local_api] unhandled {request.method} /api/{path}", flush=True)
        return JSONResponse(
            {"ok": False, "local": True, "unhandled": True, "path": path},
            status_code=404,
        )

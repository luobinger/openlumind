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
            return {"ok": True, "data": model_registry.set_active(str(body.get("id") or ""))}
        except Exception as e:
            return JSONResponse({"ok": False, "error": str(e)}, status_code=400)

    @r.delete("/api/custom-models/{model_id:path}")
    async def custom_models_delete(model_id: str):
        return {"ok": True, "data": model_registry.remove_model(model_id)}

    # ---- provider key (expose local upstream key/base to client if asked) ----
    @r.get("/api/ide-key")
    def ide_key():
        m = model_registry.active_model()
        return {"key": m.get("apiKey"),
                "base": os.environ.get("UPSTREAM_BASE", ""),
                "model": os.environ.get("UPSTREAM_MODEL", ""), "local": True}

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
    @r.get("/api/knowledge/search")
    def knowledge_search(q: str = "", k: int = 8):
        return {"results": [], "query": q}
    @r.get("/api/skills")
    def skills():
        # Local single-user skills, never fetched from the cloud. Returning []
        # here used to make the client fall back to a "no skills" prompt.
        return {"skills": local_skills.list_skills()}
    @r.post("/api/code-corpus/search")
    async def corpus_search(req: Request):
        return {"results": []}

    # ---- heartbeat / telemetry / misc (no-op) ----
    @r.post("/api/desktop/heartbeat")
    async def heartbeat(req: Request):
        return {"ok": True}
    @r.post("/api/event")
    async def event(req: Request):
        return JSONResponse(status_code=204, content=None)
    @r.get("/api/i18n/pack")
    def i18n_pack():
        return {}

    app.include_router(r)

    # ---- catch-all: any other /api/* returns an empty local object (no 404 storms) ----
    _HANDLED = {"models", "ide-prompts", "me/profile", "ide/assemble"}
    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
    async def api_catchall(path: str, request: Request):
        # Let gateway.py's specific routes win even though this router is installed first.
        if path.strip("/") in _HANDLED:
            return JSONResponse({"ok": True, "local": True, "passthrough": path})
        return JSONResponse({"ok": True, "local": True})

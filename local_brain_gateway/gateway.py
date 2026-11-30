#!/usr/bin/env python3
"""Local Brain Gateway — thin FastAPI wrapper over brain.py (assemble_into reimpl).

Env: PROMPTS_DIR, KNOWLEDGE_DIR, UPSTREAM_BASE, UPSTREAM_KEY, UPSTREAM_MODEL, PORT.
Run: python gateway.py   -> http://127.0.0.1:8787 ; client base_url = http://127.0.0.1:8787/v1
"""
import os
import httpx
from fastapi import FastAPI, Request, Response
from fastapi.responses import StreamingResponse, JSONResponse
import brain
import local_api

UPSTREAM_BASE  = os.environ.get("UPSTREAM_BASE", "https://api.openai.com/v1").rstrip("/")
UPSTREAM_KEY   = os.environ.get("UPSTREAM_KEY", "")
UPSTREAM_MODEL = os.environ.get("UPSTREAM_MODEL", "gpt-4o-mini")
PORT = int(os.environ.get("PORT", "8787"))

app = FastAPI()

from fastapi.middleware.cors import CORSMiddleware
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False, allow_methods=["*"], allow_headers=["*"])

def _upstream(headers):
    return (headers.get("x-ide-byo-base") or UPSTREAM_BASE).rstrip("/"), (headers.get("x-ide-byo-key") or UPSTREAM_KEY)

@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    return {"status": "ok", "gateway": "local-brain", "prompts": str(brain.PROMPTS_DIR),
            "knowledge_chunks": len(brain.knowledge_index().docs), "tools": len(brain.TOOL_BY_NAME), "version": brain.VERSION}

@app.get("/api/models")
def models():
    return JSONResponse([{"id": UPSTREAM_MODEL, "object":"model", "owned_by":"local",
                          "context_window":200000, "display_name": UPSTREAM_MODEL, "billing_mode":"rate"}])

@app.get("/api/ide-prompts")
def ide_prompts(request: Request):
    # Local build: always return the FULL prompt/tool catalog. The cloud build
    # gates this on login/full=1, which made custom-model sessions fall back to
    # a simplified prompt with no task-planning / subagent tool descriptions.
    return {"version": brain.VERSION, "prompts": {n: brain._load(n+".txt") for n in brain.PROMPT_NAMES}, "tools": brain._TOOLS}

@app.get("/api/me")
def me():
    return {"id":"local","email":"local@local","plan":"local","credits_cents":0,"premium_unlocked":True}

@app.post("/v1/chat/completions")
async def chat(request: Request):
    body = await request.json(); h = request.headers
    body = brain.prepare(body, h)
    body["model"] = h.get("x-ide-byo-model") or body.get("model") or UPSTREAM_MODEL
    base, key = _upstream(h); url = base + "/chat/completions"
    stream = bool(body.get("stream"))
    client = httpx.AsyncClient(timeout=None, trust_env=os.environ.get('GATEWAY_TRUST_ENV','0')!='0')
    req = client.build_request("POST", url, json=body,
        headers={"Authorization": f"Bearer {key}", "Content-Type":"application/json"})
    if not stream:
        r = await client.send(req); await client.aclose()
        return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
    async def gen():
        r = await client.send(req, stream=True)
        try:
            async for chunk in r.aiter_raw(): yield chunk
        finally:
            await r.aclose(); await client.aclose()
    return StreamingResponse(gen(), media_type="text/event-stream")

@app.post("/v1/responses")
async def responses(request: Request):
    body = await request.json(); h = request.headers
    body = brain.prepare(body, h)
    base, key = _upstream(h)
    client = httpx.AsyncClient(timeout=None, trust_env=os.environ.get('GATEWAY_TRUST_ENV','0')!='0')
    req = client.build_request("POST", base + "/responses", json=body,
        headers={"Authorization": f"Bearer {key}", "Content-Type":"application/json"})
    r = await client.send(req); await client.aclose()
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))


@app.post("/v1/messages")
async def messages(request: Request):
    body = await request.json(); h = request.headers
    body = brain.prepare_anthropic(body, h)
    base, key = _upstream(h)
    client = httpx.AsyncClient(timeout=None, trust_env=os.environ.get('GATEWAY_TRUST_ENV','0')!='0')
    req = client.build_request("POST", base + "/messages", json=body,
        headers={"x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json"})
    if not body.get("stream"):
        r = await client.send(req); await client.aclose()
        return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
    async def gen():
        r = await client.send(req, stream=True)
        try:
            async for chunk in r.aiter_raw(): yield chunk
        finally:
            await r.aclose(); await client.aclose()
    return StreamingResponse(gen(), media_type="text/event-stream")

local_api.install(app)  # installed last: specific /api/* routes above win

if __name__ == "__main__":
    import uvicorn
    print(f"[local-brain-gateway] prompts={brain.PROMPTS_DIR} knowledge={brain.KNOWLEDGE_DIR} chunks={len(brain.knowledge_index().docs)} tools={len(brain.TOOL_BY_NAME)} ver={brain.VERSION}")
    uvicorn.run(app, host="127.0.0.1", port=PORT)

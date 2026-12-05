"""随包网关的进程身份和访问边界；开发直跑保持原有接口。"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import re
import sys
import stat
import threading

MANAGED = os.environ.get("OPENLUMIND_MANAGED_RUNTIME") == "1"
TOKEN = os.environ.get("OPENLUMIND_RUNTIME_TOKEN", "")


def identity(challenge: str = "") -> dict:
    """先向桌面证明持有启动密钥，避免将密钥发给占用同端口的陌生服务。"""
    result = {"managed": MANAGED, "runtime_protocol": 1, "pid": os.getpid()}
    if MANAGED and re.fullmatch(r"[a-f0-9-]{36}", challenge):
        result["proof"] = hashlib.sha256((TOKEN + ":" + challenge).encode()).hexdigest()
    return result


class RuntimeAuth:
    """在 MSE 解封后检查凭据；OPTIONS 只用于预检，不能调用业务路由。"""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if not MANAGED or scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        path = scope.get("path", "")
        method = scope.get("method", "GET")
        if method == "OPTIONS" or (method in ("GET", "HEAD") and path in ("/health", "/api/crypto/pubkey")):
            return await self.app(scope, receive, send)
        supplied = headers.get(b"x-openlumind-token", b"").decode("utf-8", "replace")
        bearer = headers.get(b"authorization", b"").decode("utf-8", "replace")
        if not supplied and bearer.startswith("Bearer "):
            supplied = bearer[7:]
        if TOKEN and hmac.compare_digest(supplied, TOKEN):
            return await self.app(scope, receive, send)
        body = json.dumps({"error": "local_runtime_unauthorized"}).encode()
        origin = headers.get(b"origin", b"").decode("latin-1")
        out_headers = [(b"content-type", b"application/json"), (b"vary", b"origin")]
        if origin and re.fullmatch(r"tauri://localhost|https?://(tauri\.localhost|localhost|127\.0\.0\.1|\[::1\])(:\d+)?", origin):
            out_headers.append((b"access-control-allow-origin", origin.encode("latin-1")))
        await send({"type": "http.response.start", "status": 401, "headers": out_headers})
        await send({"type": "http.response.body", "body": body})


async def watch_parent(server, parent: int):
    """桌面持有 stdin 管道写端；异常退出也产生 EOF，不依赖 onefile 的父 PID 层级。"""
    closed = threading.Event()
    def drain():
        try:
            while os.read(0, 4096):
                pass
        finally:
            closed.set()
    threading.Thread(target=drain, daemon=True).start()
    while not server.should_exit:
        if closed.is_set():
            server.should_exit = True
            return
        await asyncio.sleep(0.2)


def validate_environment():
    """正式入口缺少所有者或随机令牌就拒绝启动，不能退回开发鉴权。"""
    if MANAGED:
        if len(TOKEN) < 32:
            raise RuntimeError("managed runtime requires a per-launch token")
        parent = int(os.environ.get("OPENLUMIND_PARENT_PID", "0"))
        if parent <= 1 or not stat.S_ISFIFO(os.fstat(0).st_mode):
            raise RuntimeError("managed runtime requires its owner's stdin pipe")
        if not os.environ.get("OPENLUMIND_APPDATA"):
            raise RuntimeError("managed runtime requires an application data directory")

"""Assist-cluster pure cores: browser_upload_file / image_clipboard /
permission gate / mcp server lifecycle — 0.14.31-only modules.

Evidence (official binary strings): `browser_upload_file`, `image_clipboard`,
`permission_status` + `request_accessibility`,
`mcp_status / rediscover / cancel / disconnect / get_prompt / read_resource /
call_full / log`.

Level: V2 reconstructed deterministic behavior; decision rules documented per
function. Verify: python test_assist2.py
"""
from __future__ import annotations

import base64
import time

# ---- browser_upload_file ------------------------------------------------------
# CDP DOM.setFileInputFiles takes absolute paths; the app must resolve the
# picker target (a CSS selector / node ref) and the files list before the call.
# Guards: file exists, and NO more than the picker can hold (a multi-input has
# `multiple`; stuffing 10 files into a single-file input silently keeps one).

def upload_file_plan(selector: str, files: list, multiple: bool,
                     roots_exist: set = None) -> dict:
    if not str(selector or "").strip():
        return {"ok": False, "error": "bad_selector"}
    if not files:
        return {"ok": False, "error": "no_files"}
    if not multiple and len(files) > 1:
        return {"ok": False, "error": "not_multiple",
                "detail": f"输入框不接受多文件，却给了 {len(files)} 个——静默只留一个"}
    missing = [f for f in files
               if roots_exist is not None and f not in roots_exist]
    if missing:
        return {"ok": False, "error": "missing_files", "missing": missing}
    return {"ok": True, "selector": selector, "files": list(files),
            "op": "DOM.setFileInputFiles"}


# ---- image_clipboard -----------------------------------------------------------

def image_clipboard_plan(blob: bytes, dest_dir: str = "/data/clipboard-images") -> dict:
    """Pasted-image ingest: identify the format from magic bytes (never from
    the claimed mime type — clipboards lie), size-cap, and pick the extension.
    Unknown magic → refuse rather than save a .png that isn't one."""
    b = bytes(blob or b"")
    if len(b) < 12:
        return {"ok": False, "error": "too_small"}
    if len(b) > 25 * 1024 * 1024:
        return {"ok": False, "error": "too_big", "size": len(b)}
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        fmt, ext = "png", ".png"
    elif b[:2] == b"\xff\xd8":
        fmt, ext = "jpeg", ".jpg"
    elif b[:4] == b"GIF8":
        fmt, ext = "gif", ".gif"
    elif b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        fmt, ext = "webp", ".webp"
    else:
        return {"ok": False, "error": "unknown_format"}
    return {"ok": True, "format": fmt, "ext": ext, "size": len(b),
            "dest": f"{dest_dir}/{int(time.time() * 1000)}{ext}"}


# ---- permission gate (accessibility et al.) -------------------------------------

PROMPT_COOLDOWN_MS = 60_000


class PermissionGate:
    """unknown → (requesting) → granted/denied. A DENIED answer gets a re-prompt
    cooldown: macOS permission dialogs spam-suppress, and re-asking every turn
    trains the user to click through — the cooldown is the politeness budget."""

    def __init__(self):
        self.state = "unknown"
        self.last_prompt_at = None

    def request(self, now_ms: int) -> dict:
        if self.state == "granted":
            return {"ok": True, "state": "granted"}
        if self.last_prompt_at is not None and now_ms - self.last_prompt_at < PROMPT_COOLDOWN_MS:
            return {"ok": False, "state": self.state,
                    "reason": "cooldown", "retry_in_ms": PROMPT_COOLDOWN_MS - (now_ms - self.last_prompt_at)}
        self.state = "requesting"
        self.last_prompt_at = now_ms
        return {"ok": True, "state": "requesting"}

    def resolve(self, granted: bool) -> dict:
        self.state = "granted" if granted else "denied"
        return {"ok": True, "state": self.state}


# ---- mcp server lifecycle ---------------------------------------------------------

MCP_STATES = ("configured", "connecting", "ready", "failed", "disabled")


class McpServer:
    """Lifecycle per server. Invariants the tests pin:
      * rediscover resets the tool cache but NOT a healthy connection (tools
        are cheap to refetch; reconnecting is not);
      * cancel clears the in-flight call without touching state;
      * disconnect → disabled loses the tool list (nothing to call against)."""

    def __init__(self, name: str):
        self.name = name
        self.state = "configured"
        self.tools = []
        self.inflight = None

    def connect(self, now: float = 0):
        self.state = "connecting"
        return self

    def ready(self, tools: list):
        self.state = "ready"
        self.tools = list(tools or [])
        return self

    def fail(self, err: str):
        self.state = "failed"
        self.last_error = str(err or "")
        return self

    def rediscover(self) -> dict:
        if self.state != "ready":
            return {"ok": False, "error": "not_ready", "state": self.state}
        self.tools = []          # stale cache dropped; refetch on next list
        return {"ok": True, "tools_reset": True}

    def call(self, tool: str) -> dict:
        if self.state != "ready":
            return {"ok": False, "error": "not_ready"}
        if self.inflight is not None:
            return {"ok": False, "error": "busy", "inflight": self.inflight}
        self.inflight = tool
        return {"ok": True}

    def cancel(self) -> dict:
        tool = self.inflight
        self.inflight = None
        return {"ok": tool is not None, "cancelled": tool}

    def disconnect(self) -> dict:
        self.state = "disabled"
        self.tools = []
        self.inflight = None
        return {"ok": True, "state": self.state}

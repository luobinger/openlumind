"""Remaining 0.14.31 V0 modules — feasible pure parts + local identity.

Covers: firefox_bidi (WebDriver BiDi JSON command frames), safari
(safari_remote_automation AppleScript builders), account_inventory (local
capability inventory). agent_github/mail/pay/wallet are V1 identity (server/cloud
or financial → local stub/replace; no fake cloud implementation).

Verify: python test_gap_v0b.py
"""
from __future__ import annotations


# ---- firefox_bidi: WebDriver BiDi command/response frames ----
def cmd(msg_id, method, params=None):
    return {"id": int(msg_id), "method": method, "params": params or {}}


def session_new(msg_id=1, capabilities=None):
    return cmd(msg_id, "session.new", {"capabilities": capabilities or {}})


def navigate(msg_id, context, url):
    return cmd(msg_id, "browsingContext.navigate", {"context": context, "url": url, "wait": "complete"})


def call_function(msg_id, context, expression):
    return cmd(msg_id, "script.callFunction",
               {"functionDeclaration": expression, "target": {"context": context},
                "awaitPromise": True, "resultOwnership": "none"})


def parse_response(msg: dict):
    if "error" in msg:
        return {"id": msg.get("id"), "ok": False, "error": msg["error"]}
    return {"id": msg.get("id"), "ok": True, "result": msg.get("result", {})}


# ---- safari: safari_remote_automation AppleScript ----
def applescript_open(url: str) -> str:
    safe = url.replace('"', '\\"')
    return f'tell application "Safari"\n  activate\n  open location "{safe}"\nend tell'


def applescript_get_url() -> str:
    return 'tell application "Safari" to return URL of front document'


def applescript_run_js(js: str) -> str:
    safe = js.replace('"', '\\"')
    return f'tell application "Safari" to do JavaScript "{safe}" in front document'


# ---- account_inventory: local capability inventory (local build = all unlocked) ----
FEATURES = {
    "premium": True, "tools": True, "knowledge": True, "browser": True,
    "subagents": True, "design": True, "localCrypto": True,
}


def inventory(extra=None):
    inv = dict(FEATURES)
    if extra:
        inv.update(extra)
    inv["plan"] = "local"
    return inv

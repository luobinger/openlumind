"""Host-only event adapter for the A-track packaged Code Map CLI."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
from urllib.parse import unquote
import local_skills
import context_policy

EVENTS = {"SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"}
_SEEN = {}
_LOCK = threading.Lock()


def handle_event(event, headers=None):
    root = event.get("root")
    session = event.get("sessionId")
    if (event.get("event") not in EVENTS or not isinstance(root, str) or not Path(root).is_absolute()
            or not Path(root).is_dir() or not isinstance(session, str)
            or not re.fullmatch(r"[\w-]{1,128}", session)):
        return {"ok": False, "status": "invalid-host-event", "context": "", "diagnostics": []}
    targets = event.get("targets", [])
    if not isinstance(targets, list) or len(targets) > 100 or any(
        not isinstance(target, str) or Path(target).is_absolute() or ".." in Path(target).parts for target in targets):
        return {"ok": False, "status": "invalid-targets", "context": "", "diagnostics": []}
    canonical = Path(root).resolve()
    if canonical.parent == canonical or len(canonical.parts) < 3:
        return {"ok": False, "status": "invalid-root", "context": "", "diagnostics": []}
    if any(not (canonical / target).resolve().is_relative_to(canonical) for target in targets):
        return {"ok": False, "status": "invalid-targets", "context": "", "diagnostics": []}
    if "success" in event and not isinstance(event["success"], bool):
        return {"ok": False, "status": "invalid-success", "context": "", "diagnostics": []}
    if 'turnId' in event:
        turn = event['turnId']
        if not isinstance(turn, str) or not 1 <= len(turn) <= 128 or not turn.isascii() or not all(
                ch.isalnum() or ch in '_-' for ch in turn):
            return {'ok': False, 'status': 'invalid-turn', 'context': '', 'diagnostics': []}
    for name in ("prompt", "tool", "command"):
        if name in event and not isinstance(event[name], str):
            return {"ok": False, "status": "invalid-event-field", "context": "", "diagnostics": []}
    cli = Path(local_skills.BUNDLED_SKILLS_DIR) / "code-map" / "scripts" / "cli.mjs"
    node = shutil.which("node")
    if not node or not cli.is_file():
        return {"ok": False, "status": "code-map-unavailable", "context": "", "diagnostics": []}
    payload = {key: event[key] for key in ("root", "sessionId", "turnId", "event", "prompt", "targets", "tool", "success", "command") if key in event}
    payload["root"] = str(canonical)
    payload["dataRoot"] = str(context_policy.data_root())
    payload["flags"] = {name: context_policy.flag(name, True, headers) for name in (
        "commercialWriteNote", "fileBloatNote", "boundaryCaseNote")}
    if len(json.dumps(payload)) > 100_000:
        return {"ok": False, "status": "event-too-large", "context": "", "diagnostics": []}
    try:
        result = subprocess.run([node, str(cli)], input=json.dumps(payload), text=True, capture_output=True,
                                timeout=8, env={key: value for key, value in os.environ.items()
                                               if key in {"PATH", "HOME", "TMPDIR", "SYSTEMROOT"}})
        response = json.loads(result.stdout)
        if not isinstance(response, dict) or not isinstance(response.get("ok"), bool):
            raise ValueError("invalid CLI response")
        if result.returncode and response.get("ok"):
            raise ValueError("CLI exit contradicts response")
        return {**response, "root": str(canonical)}
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return {"ok": False, "status": "code-map-failed", "context": "", "diagnostics": []}


def prepare_context(request, headers):
    if headers.get("x-ide-context-events") == "host-v1":
        return None
    root = unquote(headers.get("x-ide-project-root") or "")
    session = headers.get("x-ide-session-id")
    if not root or not session:
        return None
    key = (root, session)
    fingerprint = hashlib.sha256((request or "").encode()).hexdigest()
    blocks = []
    with _LOCK:
        if _SEEN.get(key) == fingerprint:
            return None
        initial = key not in _SEEN
        if len(_SEEN) >= 512:
            _SEEN.pop(next(iter(_SEEN)))
        _SEEN[key] = fingerprint
    for kind in (["SessionStart"] if initial else []) + ["UserPromptSubmit"]:
        result = handle_event({"root": root, "sessionId": session, "event": kind, "prompt": request or ""}, headers=headers)
        if result.get("context"):
            blocks.append(str(result["context"])[:16000])
        if result.get("diagnostics"):
            blocks.append(json.dumps({"code_map_diagnostics": result["diagnostics"]}, ensure_ascii=False)[:12000])
        if not result.get("ok"):
            blocks.append("[code-map status] " + str(result.get("status", "event-failed")))
    return "\n".join(blocks) or None

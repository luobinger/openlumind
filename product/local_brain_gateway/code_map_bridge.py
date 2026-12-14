"""Host-only event adapter for the A-track packaged Code Map CLI."""
import glob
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

# node 的兜底搜索目录。桌面壳已经给网关注入登录 shell 的 PATH，但网关也会被单独
# 启动（开发脚本、旧安装包、手动排障）；2026-12-12 的线上 P0 里，GUI 启动的 App
# 只有 /usr/bin:/bin:/usr/sbin:/sbin，`which("node")` 找不到 Homebrew 的 node，
# 这里又没有任何兜底，于是每个 SessionStart 都回 code-map-unavailable，把整轮
# 对话打死。顺序按“最可能是用户真正在用的那份安装”排。
NODE_FALLBACK_DIRS = (
    "/opt/homebrew/bin",   # Apple Silicon Homebrew
    "/usr/local/bin",      # Intel Homebrew / nodejs.org 官方 pkg
    "~/.volta/bin",
)
# 版本管理器目录：同一管理器里取版本号最大的那个。不写死版本号，nvm 升级后
# 不需要改代码。
NODE_VERSION_PATTERNS = (
    "~/.nvm/versions/node/*/bin/node",
    "~/.local/share/fnm/node-versions/*/installation/bin/node",
    "~/.asdf/installs/nodejs/*/bin/node",
)


def _version_key(path):
    """把路径里的数字段当版本比较，避免 `v9` 按字符串排在 `v20` 后面。"""
    return tuple(int(part) for part in re.findall(r"\d+", str(path)))


def _node_candidates():
    """按优先级产出候选 node；前一个是固定目录，后一类是版本管理器。"""
    for raw in NODE_FALLBACK_DIRS:
        yield Path(raw).expanduser() / ("node.exe" if os.name == "nt" else "node")
    if os.name == "nt":
        for key in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
            base = os.environ.get(key)
            if base:
                yield Path(base) / "nodejs" / "node.exe"
    for raw in NODE_VERSION_PATTERNS:
        matches = sorted(glob.glob(os.path.expanduser(raw)), key=_version_key)
        if matches:
            yield Path(matches[-1])


def _resolve_node():
    """先查 PATH，再查常见安装位置。两者都没有才回空串。

    不做缓存：用户可能刚装完 node，下一轮对话就应该恢复 Code Map，而不是等到
    重启应用。失败路径上多几个 glob 的代价远小于“装好了还是不可用”。
    """
    found = shutil.which("node")
    if found:
        return found
    for candidate in _node_candidates():
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return ""


def _unavailable_diagnostics(node, cli):
    """`code-map-unavailable` 必须说清缺的是 node 还是随包 CLI。

    以前只回一个状态码，前端和用户都只能看到“不可用”，无法区分是没装 Node.js
    还是安装包资源缺失。message 里不写绝对路径：这段 JSON 会进告警，也可能被
    `prepare_context` 拼进模型上下文，用户的 HOME 路径没有理由外带。
    """
    items = []
    if not node:
        items.append({"code": "node-missing",
                      "message": "未找到 node（已检查 PATH 与 Homebrew/volta/nvm/fnm/asdf 常见位置）"})
    if not cli.is_file():
        items.append({"code": "cli-missing",
                      "message": "未找到随包 Code Map CLI（bundled_skills/code-map/scripts/cli.mjs）"})
    return items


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
    node = _resolve_node()
    if not node or not cli.is_file():
        return {"ok": False, "status": "code-map-unavailable", "context": "",
                "diagnostics": _unavailable_diagnostics(node, cli)}
    payload = {key: event[key] for key in (
        "root", "sessionId", "turnId", "event", "prompt", "targets", "tool", "success", "command"
    ) if key in event}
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

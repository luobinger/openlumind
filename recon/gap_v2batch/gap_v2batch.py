"""V1 -> V2 local behavior batch for the remaining 0.14.31-only modules.

These are deterministic local implementations/stubs with unit tests. They are
not cloud-equivalent (payment/mail/GitHub are deliberately local plans), but
each module now has observable behavior instead of identity-only V1.

Verify: python test_gap_v2batch.py
"""
from __future__ import annotations
import hashlib
import os
import re
from urllib.parse import urlsplit

# ---- agent_github ----
def repo_slug(value: str):
    m = re.search(r'github\.com[:/]([^/]+)/([A-Za-z0-9._-]+?)(?:\.git)?/?$', value.strip())
    if not m:
        return None
    return f"{m.group(1)}/{m.group(2)}"


def github_event_kind(event: str):
    e = event.strip().lower()
    if e in ("issues", "issue", "opened_issue"):
        return "issue"
    if e in ("pull_request", "pr", "review_requested"):
        return "pr"
    if e in ("check_run", "workflow_run", "ci"):
        return "ci"
    return "unknown"


# ---- agent_mail ----
def normalize_addr(addr: str):
    a = addr.strip()
    m = re.match(r'^(.+?)\s*<([^>]+)>$', a)
    email = m.group(2) if m else a
    if "@" not in email or "." not in email.split("@", 1)[1]:
        return None
    return email.lower()


def mail_plan(to: str, subject: str, contacts):
    addr = normalize_addr(to)
    if not addr:
        return {"ok": False, "reason": "bad-address"}
    auto_send = addr in {normalize_addr(c) or "" for c in contacts}
    return {"ok": True, "to": addr, "subject": subject.strip(),
            "send": auto_send, "note": "direct" if auto_send else "needs-user-send"}


# ---- agent_pay / agent_wallet (local stubs, no funds) ----
def payment_plan(amount, currency):
    return {"ok": False, "local": True, "amount": int(amount),
            "currency": currency.upper(), "note": "no cloud billing in local build"}


def wallet_address(address: str, network: str):
    a = address.strip()
    valid = bool(re.fullmatch(r'0x[a-fA-F0-9]{40}', a)) if network.lower() == "evm" else len(a) >= 20
    return {"address": a, "network": network, "valid": valid, "local": True}


# ---- bundled_mcp ----
def normalize_mcp_server(name: str, command: str, args=None, env=None):
    return {"id": "mcp:" + hashlib.sha256((name + command).encode()).hexdigest()[:12],
            "name": name.strip(), "command": command.strip(),
            "args": list(args or []), "env": dict(env or {}), "local": True}


# ---- bundled_skills ----
def skill_key(name: str):
    return "skill:" + re.sub(r'[^a-z0-9_-]+', '-', name.strip().lower()).strip('-')


def validate_skill(name: str, body: str):
    return {"ok": bool(name.strip()) and len(body.strip()) > 10,
            "key": skill_key(name), "chars": len(body)}


# ---- chat_dialect ----
def mode_for(label: str):
    l = label.strip().lower()
    return {"ask": "chat", "chat": "chat", "agent": "agent", "plan": "plan"}.get(l)


def message_shape(mode: str):
    if mode == "chat":
        return {"tools": False, "write": False, "note": "Ask: read-only"}
    if mode == "plan":
        return {"tools": True, "write": False, "note": "Plan: investigate then hand off"}
    return {"tools": True, "write": True, "note": "Agent: execute"}


# ---- debug / game / lsp / watcher (source-present; pure helpers) ----
def dap_config(adapter: str, program: str):
    return {"type": adapter, "request": "launch", "program": program, "local": True}


def game_scaffold_plan(engine: str):
    e = engine.strip().lower()
    files = ["README.md", "project.godot"] if e == "godot" else ["package.json", "src/main.js"]
    return {"engine": e, "files": files, "local": True}


def lsp_for(lang: str):
    return {"python": "pyright", "javascript": "typescript-language-server",
            "typescript": "typescript-language-server", "rust": "rust-analyzer"}.get(lang.lower())


def watch_paths(paths):
    return sorted({os.path.normpath(p) for p in paths if p})


# ---- git_remote ----
def parse_remote(url: str):
    u = url.strip()
    if u.startswith("git@"):
        host, _, path = u[4:].partition(":")
    else:
        p = urlsplit(u)
        host, path = p.netloc, p.path.lstrip("/")
    path = path[:-4] if path.endswith(".git") else path
    if "/" not in path:
        return None
    owner, repo = path.split("/", 1)
    return {"host": host, "owner": owner, "repo": repo, "slug": f"{owner}/{repo}"}


# ---- login_vault ----
def login_key(service: str, account: str):
    return "login:" + hashlib.sha256(f"{service}\0{account}".encode()).hexdigest()[:16]


# ---- lsp_install ----
def install_plan(lang: str):
    server = lsp_for(lang)
    return {"ok": bool(server), "lang": lang, "server": server,
            "command": f"install {server}" if server else None}


# ---- mcp_oauth ----
def oauth_state(client: str, redirect: str):
    return hashlib.sha256(f"{client}|{redirect}".encode()).hexdigest()[:24]


# ---- media_tools ----
def media_kind(ext: str):
    e = ext.lower().lstrip(".")
    if e in ("png", "jpg", "jpeg", "webp", "gif", "svg"):
        return "image"
    if e in ("mp3", "wav", "m4a", "flac"):
        return "audio"
    if e in ("mp4", "mov", "webm"):
        return "video"
    return None


# ---- mid_system ----
def sanitize_context(text: str):
    return re.sub(r'\s+', ' ', text).strip()[:4000]


# ---- mobile family ----
def device_kind(serial: str):
    return "simulator" if re.fullmatch(r'[0-9A-F-]{36}', serial) else "device"


def album_query(limit=20):
    return {"kind": "photos", "limit": max(1, min(int(limit), 200)), "local": True}


def helper_push(payload: str):
    return {"ok": bool(payload.strip()), "bytes": len(payload.encode()), "local": True}


def ios_target(kind: str, udid: str):
    k = kind.strip().lower()
    return {"target": "simulator" if k == "simulator" else "device", "udid": udid, "local": True}


# ---- music ----
def now_playing(title: str, artist: str):
    return {"title": title.strip(), "artist": artist.strip(), "status": "playing" if title else "idle"}


# ---- new_window ----
def window_config(label: str, w: int, h: int):
    return {"label": label or "main", "width": max(320, min(int(w), 4096)),
            "height": max(240, min(int(h), 4096)), "local": True}


# ---- office family / deck_pdf ----
def addin_manifest(name: str, url: str):
    return {"name": name.strip(), "url": url.strip(), "scheme": "file" if os.path.isfile(url) else "https"}


def preview_ext(ext: str):
    return "preview" if ext.lower().lstrip(".") in ("docx", "xlsx", "pptx", "pdf") else None


def deck_pdf_args(src: str, out: str):
    return ["--headless", "--print-to-pdf=" + out, os.path.abspath(src)]


# ---- ssh ----
def ssh_target(value: str):
    m = re.match(r'^(?:([^@]+)@)?([^:]+)(?::(\d+))?$', value.strip())
    if not m:
        return None
    return {"user": m.group(1) or "root", "host": m.group(2), "port": int(m.group(3) or 22)}


# ---- upstream_shape / web_process / webview_snapshot ----
def normalize_wire(name: str):
    n = name.strip().lower()
    return n if n in ("openai", "anthropic", "xai") else "openai"


def local_port(port, default=8787):
    p = int(port or default)
    return p if 1 <= p <= 65535 else default


def snapshot_path(path: str):
    return os.path.abspath(path or "/tmp/openlumind-snapshot.png")

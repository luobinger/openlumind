"""Remote/integration pure cores: ssh_config_read / git_fetch_incoming /
skills_fetch_file / local_discovery / firefox_bidi — 0.14.31-only modules.

Evidence (official binary strings): commands `ssh_config_read`, `git_fetch_incoming`,
`skills_fetch_file`, `local_discovery` (`radiusM` param), `firefox_bidi`,
`browser_firefox_attach`.

Level: V2 reconstructed deterministic behavior; per-function inference notes
inline. Path safety reuses archive_pathsafe (same zip-slip convention as the
sync2 bundles — one boundary, one implementation).

Verify: python test_remote2.py
"""
from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "archive"))

from archive_pathsafe import safe_join  # noqa: E402


# ---- ssh_config_read ----------------------------------------------------------

def parse_ssh_config(text: str) -> list:
    """~/.ssh/config → host blocks. `Host a b` patterns expand to one block per
    pattern (each is independently addressable); options are lower-cased keys
    with the first value wins (OpenSSH semantics: first obtained wins). Host *
    catch-alls parse like any block — the caller decides inheritance order."""
    hosts = []
    cur = None
    for raw in str(text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        key, _, val = line.partition("=") if "=" in line and line[:1] != "=" else (None, None, None)
        if key is None:
            parts = line.split(None, 1)
            if len(parts) != 2:
                continue
            key, val = parts[0].lower(), parts[1].strip()
        else:
            key = key.strip().lower()
            val = val.strip()
        if key == "host":
            cur = {"patterns": val.split(), "options": {}}
            for p in val.split():
                hosts.append({"pattern": p, "options": cur["options"]})
            continue
        if cur is None:
            continue
        if key not in cur["options"]:
            cur["options"][key] = val
    return hosts


# ---- git_fetch_incoming -------------------------------------------------------

def incoming_plan(local_log: str, remote_log: str) -> dict:
    """What a fetch would bring in, decided BEFORE fetching: commits present on
    the remote but not local (by hash), in remote order (oldest first — the
    order a merge/rebase will apply them). Uses the same %H…%D format as
    recon/git.git_log.parse_log_entries on both sides."""
    sys.path.insert(0, os.path.join(HERE, "..", "git"))
    import git_log
    local = {e["hash"] for e in git_log.parse_log_entries(local_log)}
    remote = git_log.parse_log_entries(remote_log)
    incoming = [e for e in reversed(remote) if e["hash"] not in local]
    return {"ok": True, "count": len(incoming), "commits": incoming}


# ---- skills_fetch_file --------------------------------------------------------

SKILL_FILE_EXTS = {".md", ".txt", ".json", ".yaml", ".yml"}


def fetch_file_plan(skill_root: str, rel: str) -> dict:
    """Path-safe read plan for a skill's bundled file. Two refusals matter:
    traversal (`../../etc/passwd` must never resolve) and non-skill extensions
    (a skill asking for a .dylib is an exploit attempt, not an asset)."""
    if safe_join(skill_root, rel) is None:
        return {"ok": False, "error": "unsafe_path", "rel": rel}
    ext = os.path.splitext(rel)[1].lower()
    if ext not in SKILL_FILE_EXTS:
        return {"ok": False, "error": "bad_ext", "ext": ext}
    return {"ok": True, "path": safe_join(skill_root, rel)}


# ---- local_discovery ----------------------------------------------------------

def discover_peers(peers: list, radius_m: float, self_pos: tuple) -> dict:
    """LAN discovery: filter peers to the discovery radius and dedupe by id
    (the same machine announces on every interface — dedupe keeps the lowest
    latency announcement, which is the one worth connecting to)."""
    out = {}
    for p in (peers or []):
        if not isinstance(p, dict) or not p.get("id"):
            continue
        dx = float(p.get("x", 0)) - float(self_pos[0])
        dy = float(p.get("y", 0)) - float(self_pos[1])
        dist = (dx * dx + dy * dy) ** 0.5
        if dist > float(radius_m):
            continue
        cur = out.get(p["id"])
        if cur is None or dist < cur["dist_m"]:
            out[p["id"]] = {"id": p["id"], "name": str(p.get("name") or ""),
                            "dist_m": round(dist, 3)}
    return {"ok": True, "peers": sorted(out.values(), key=lambda x: x["dist_m"])}


# ---- firefox_bidi -------------------------------------------------------------

def bidi_session_plan(port: int = 0) -> dict:
    """Firefox BiDi (WebDriver BiDi) attach plan. Firefox picks an ephemeral
    port when launched with -remote-activation-port 0 — the plan says so
    instead of guessing a fixed one; the ws URL arrives on the BiDi socket
    after launch and the per-tab attach goes through it (no CDP in Firefox)."""
    return {"ok": True, "browser": "firefox", "transport": "webDriverBiDi",
            "launch_args": ["-remote-activation-port", str(port or 0), "--headless" if port else "--new-instance"],
            "session": {"capabilities": {"acceptInsecureCerts": True},
                        "attach": "per-tab via biDi session after launch"},
            "ws_url": None}


if __name__ == "__main__":  # pragma: no cover
    import json
    print(json.dumps(bidi_session_plan(), indent=2))

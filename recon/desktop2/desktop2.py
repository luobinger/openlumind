"""Desktop-cluster pure cores: computer_lock / mac_quit / proxy_windows /
live_coalesce / shell_snapshot / update_prepare — 0.14.31-only modules.

Evidence (official binary strings, this round):
  * `computer_lock` command + `screen_locked` handling in the frontend: macOS
    drops synthetic pointer events while the screen is locked, so input-class
    actions must be gated, observation may pass.
  * `mac_quit: applicationShouldTerminate` — quit is intercepted and can veto.
  * `proxy_start` / `proxy_stop` / `proxy_set_system_proxy` (`enable` param) —
    a capture proxy whose system-proxy toggle must be restored on stop.
  * `coalesceMs` param next to the live_coalesce module path — a debounce
    window collapsing update bursts.
  * `shell_snapshot.rs` / `update_prepare.rs` — snapshot of the shell
    environment and pre-update preflight; command names exist, deeper
    semantics reconstructed from role (documented per function below).

Level: V2 (reconstructed local behavior, deterministic tests). Not byte-level
equivalent — semantics where the binary gave only role evidence are marked in
the docstring of each function.

Verify: python test_desktop2.py
"""
from __future__ import annotations

# ---- computer_lock -----------------------------------------------------------
# macOS drops synthetic pointer/keyboard events while the screen is locked.
# Observation (screenshot / wait_for) still works; input-class actions would
# silently no-op, so the gate refuses them up front with an unlock hint.

INPUT_ACTIONS = {"click", "type", "press", "scroll", "drag", "hotkey", "paste",
                 "human_steps", "batch", "autofill", "submit"}
OBSERVE_ACTIONS = {"screenshot", "observe", "wait_for", "read", "nodes", "find",
                   "performance_sample", "console"}


def lock_gate(screen_locked: bool, action: str) -> dict:
    a = str(action or "").strip().lower()
    if not screen_locked:
        return {"ok": True, "blocked": False}
    if a in OBSERVE_ACTIONS:
        return {"ok": True, "blocked": False}
    if a in INPUT_ACTIONS:
        return {"ok": False, "blocked": True,
                "code": "screen_locked",
                "hint": "屏幕是锁着的：系统把合成的指针事件丢掉了，这一步没有真正落到界面上。先解锁再重试。"}
    # Unknown action class: treat as input (safe side) — a mis-gated observation
    # costs one retry; a mis-passed input silently no-ops and corrupts the run.
    return {"ok": False, "blocked": True, "code": "screen_locked", "hint": "未知动作在锁屏下一律拦下。"}


# ---- mac_quit ----------------------------------------------------------------
# applicationShouldTerminate can veto termination. Reconstruction: quit is
# allowed unless background work would be cut short; unsaved buffers and live
# tasks veto with a concrete reason (the app shows one progress surface, so a
# single blocker string suffices — first blocker wins, order is deterministic).

def terminate_gate(tasks_running: int = 0, unsaved_buffers: int = 0,
                   downloads_running: int = 0) -> dict:
    if tasks_running > 0:
        return {"allow": False, "reason": f"task", "detail": f"{tasks_running} 个任务还在跑，退出会把它们拦腰截断"}
    if downloads_running > 0:
        return {"allow": False, "reason": "download", "detail": f"{downloads_running} 个下载进行中，退出后要重来"}
    if unsaved_buffers > 0:
        return {"allow": False, "reason": "unsaved", "detail": f"{unsaved_buffers} 个未保存的编辑缓冲"}
    return {"allow": True, "reason": "", "detail": ""}


# ---- proxy_windows -----------------------------------------------------------
# Capture proxy lifecycle. proxy_set_system_proxy(enable) flips the OS proxy;
# proxy_stop must restore it — but only if WE set it (the user may have had a
# proxy running before capture started; stomping that back to direct would
# silently break their network).

class ProxyState:
    def __init__(self):
        self.running = False
        self.port = None
        self.system_proxy_enabled = None   # None = untouched; True/False = we set it
        self.restore_to = None             # system proxy state before we touched it

    def start(self, port: int) -> dict:
        if self.running:
            return {"ok": False, "error": "already_running", "port": self.port}
        if not (isinstance(port, int) and 1 <= port <= 65535):
            return {"ok": False, "error": "bad_port"}
        self.running, self.port = True, port
        return {"ok": True, "port": port}

    def set_system_proxy(self, enable: bool, system_has_proxy: bool) -> dict:
        if not self.running:
            return {"ok": False, "error": "not_running"}
        if self.system_proxy_enabled is not None:
            return {"ok": False, "error": "already_set"}  # never double-claim
        self.restore_to = system_has_proxy
        self.system_proxy_enabled = bool(enable)
        return {"ok": True, "enabled": self.system_proxy_enabled}

    def stop(self) -> dict:
        if not self.running:
            return {"ok": False, "error": "not_running"}
        out = {"ok": True, "restored": None}
        if self.system_proxy_enabled is True:
            # We flipped the OS proxy on: turn it back off (that is the state we found).
            out["restored"] = bool(self.restore_to)
        self.running, self.port = False, None
        self.system_proxy_enabled, self.restore_to = None, None
        return out


# ---- live_coalesce -----------------------------------------------------------
# Update bursts (progress ticks, log lines) collapse into one pending payload
# per key within the coalesceMs window; a max-wait deadline prevents starvation
# when the burst never ends. Deterministic: caller supplies the clock.

class Coalescer:
    def __init__(self, coalesce_ms: int = 200, max_wait_ms: int = 1000):
        self.window = max(0, int(coalesce_ms))
        self.max_wait = max(self.window, int(max_wait_ms))
        self.pending = {}   # key -> {"payload":…, "first_at":t, "last_at":t}

    def push(self, key: str, payload, now: int) -> dict:
        """Returns {'emit': payload-or-None}: non-None means the caller must
        emit that coalesced payload right now (deadline hit)."""
        p = self.pending.get(key)
        if p is None:
            p = self.pending[key] = {"payload": payload, "first_at": now, "last_at": now}
        else:
            p["payload"] = payload          # last wins — bursts only need the latest state
            p["last_at"] = now
        if now - p["first_at"] >= self.max_wait:
            return {"emit": self.take(key, now)}
        return {"emit": None}

    def due(self, now: int) -> list:
        """Keys whose window elapsed — the steady-tick flush path."""
        out = [k for k, p in self.pending.items() if now - p["last_at"] >= self.window]
        return [self.take(k, now) for k in out]

    def take(self, key: str, now: int):
        p = self.pending.pop(key, None)
        return {"key": key, "payload": p["payload"], "span_ms": now - p["first_at"]} if p else None


# ---- shell_snapshot ----------------------------------------------------------
# Snapshot the user's shell environment for later restore. Volatile/per-session
# variables must not be captured: restoring them into a fresh shell either
# breaks IPC (XPC_*), leaks other sessions' state (SSH_*, TMUX_*), or pins
# stale paths (older __CF* hints).

VOLATILE_ENV = ("XPC_", "SSH_", "SSH_", "TMUX_", "STY_", "ITERM_SESSION_ID",
                "TERM_SESSION_ID", "__CF", "TMPDIR", "LaunchInstanceID",
                "SECURITYSESSIONID", "SHELL_SESSION")


def snapshot_env(env: dict) -> dict:
    out = {}
    for k, v in (env or {}).items():
        ku = str(k)
        if ku.upper().startswith(tuple(p.upper() for p in VOLATILE_ENV)):
            continue
        out[ku] = str(v)
    return out


def env_diff(before: dict, after: dict) -> dict:
    """What a snapshot restore would change: added/removed/changed keys."""
    b, a = set(before or {}), set(after or {})
    changed = [k for k in (b & a) if (before or {}).get(k) != (after or {}).get(k)]
    return {"added": sorted(a - b), "removed": sorted(b - a), "changed": sorted(changed)}


# ---- update_prepare ----------------------------------------------------------
# Pre-update preflight. Refuses to stage an update the running instance cannot
# survive: enough disk for the payload (download+unpack needs ~2x), a verifiable
# signature, and no pending work that a restart would truncate (same veto
# families as mac_quit — one gate, shared reasons).

def update_preflight(free_bytes: int, payload_bytes: int, signature_ok: bool,
                     tasks_running: int = 0) -> dict:
    blockers = []
    if payload_bytes > 0 and free_bytes < payload_bytes * 2:
        blockers.append({"code": "disk", "detail": f"需要至少 {payload_bytes * 2} 字节（下载+解包），当前 {free_bytes}"})
    if not signature_ok:
        blockers.append({"code": "signature", "detail": "更新包签名验证未通过，拒绝替换运行中的程序"})
    if tasks_running > 0:
        blockers.append({"code": "tasks", "detail": f"{tasks_running} 个任务还在跑，更新前要等它们收尾"})
    return {"ok": not blockers, "blockers": blockers}

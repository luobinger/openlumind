"""computer_lock reconstruction: when to lock the screen, and how.

Source of truth: `app/src-tauri/src/openlumind_ext6.rs` (0.14.7) — the module is
small but it sits in front of unattended automation, so the interesting part is
the *decision* (which modes count as "should lock") rather than the shell call.

  lock_command() -> ["pmset", "displaysleepnow"]
  should_lock(mode) -> manual | on_idle | idle | auto   (trimmed, case-insensitive)

The port keeps the decision pure and makes the actual command an explicit,
injectable side effect, so tests never sleep the display.
"""
from __future__ import annotations

LOCK_MODES = {"manual", "on_idle", "idle", "auto"}


def should_lock(mode: str | None) -> bool:
    """True when this mode means 'lock before acting'."""
    return (mode or "").strip().lower() in LOCK_MODES


def lock_command() -> list[str]:
    return ["pmset", "displaysleepnow"]


def lock(argv: list[str] | None = None, *, dry_run: bool = True) -> dict:
    """Run (or describe) the lock command.

    `dry_run=True` is the default on purpose: a reconstruction living in a test
    suite must not be able to sleep the display by accident. Callers that really
    want the side effect pass dry_run=False.
    """
    cmd = list(argv or lock_command())
    if dry_run:
        return {"ran": False, "cmd": cmd, "note": "dry-run：只返回将要执行的命令"}
    import subprocess
    r = subprocess.run(cmd, capture_output=True, text=True)
    return {"ran": True, "cmd": cmd, "returncode": r.returncode, "stderr": r.stderr.strip()}


def decide(mode: str | None, argv: list[str] | None = None, *, dry_run: bool = True) -> dict:
    """One call for the automation path: decide, then (maybe) act."""
    if not should_lock(mode):
        return {"locked": False, "reason": f"mode={mode!r} 不需要锁屏"}
    out = lock(argv, dry_run=dry_run)
    out["locked"] = bool(out.get("ran")) or dry_run
    return out

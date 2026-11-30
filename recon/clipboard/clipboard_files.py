"""clipboard_files reconstruction (mdo 0.14.30): put file references on the macOS pasteboard.

- copy_paths(paths): set clipboard to POSIX file ref(s) via AppleScript (real Finder-style copy).
- has_files(): clipboard info contains «class furl».
- read_single(): POSIX path of the single furl on the clipboard (or None).

Verify: python test_clipboard_files.py
"""
from __future__ import annotations
import subprocess
import time

# Last AppleScript failure, kept for diagnosis: the pasteboard is a single
# machine-wide resource, so a *concurrent* AppleScript (another tool, a system
# permission prompt) can fail this module transiently without the logic being
# wrong. That happened twice on 2026-11-30: the full recon suite failed here
# while the same test passed standalone seconds later.
_LAST = {"err": "", "rc": 0}


def _esc(p: str) -> str:
    return p.replace("\\", "\\\\").replace('"', '\\"')


def _osascript(*lines):
    r = subprocess.run(["osascript", *sum([["-e", ln] for ln in lines], [])],
                       capture_output=True, text=True, timeout=8)
    _LAST["err"] = (r.stderr or "").strip()
    _LAST["rc"] = r.returncode
    return r.stdout.strip(), r.returncode


def last_error() -> str:
    return _LAST["err"]


def _with_retry(fn, attempts=3, delay=0.25):
    """Run an AppleScript-backed operation again on contention, not on logic.

    A wrong script (bad escaping, wrong class code) fails every time, so the
    retries cannot hide a real defect; they only absorb the transient
    "another process owns the pasteboard" case.
    """
    out = fn()
    for _ in range(attempts - 1):
        if out:
            return out
        time.sleep(delay)
        out = fn()
    return out


def copy_paths(paths):
    paths = [p for p in paths if p]
    if not paths:
        return False
    if len(paths) == 1:
        script = f'set the clipboard to (POSIX file "{_esc(paths[0])}")'
    else:
        items = ", ".join(f'(POSIX file "{_esc(p)}")' for p in paths)
        script = f"set the clipboard to {{{items}}}"

    def attempt():
        _, rc = _osascript(script)
        return rc == 0

    return bool(_with_retry(attempt))


def clipboard_info() -> str:
    out, _ = _osascript("clipboard info")
    return out


def has_files() -> bool:
    return "furl" in clipboard_info().lower()


def read_single():
    def attempt():
        out, rc = _osascript("try", "set f to the clipboard as «class furl»",
                             "return POSIX path of f", "end try")
        return out if rc == 0 and out else None

    return _with_retry(attempt)

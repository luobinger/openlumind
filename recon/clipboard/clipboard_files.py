"""clipboard_files reconstruction (mdo 0.14.30): put file references on the macOS pasteboard.

- copy_paths(paths): set clipboard to POSIX file ref(s) via AppleScript (real Finder-style copy).
- has_files(): clipboard info contains «class furl».
- read_single(): POSIX path of the single furl on the clipboard (or None).

Verify: python test_clipboard_files.py
"""
from __future__ import annotations
import subprocess


def _esc(p: str) -> str:
    return p.replace("\\", "\\\\").replace('"', '\\"')


def _osascript(*lines):
    r = subprocess.run(["osascript", *sum([["-e", ln] for ln in lines], [])],
                       capture_output=True, text=True, timeout=8)
    return r.stdout.strip(), r.returncode


def copy_paths(paths):
    paths = [p for p in paths if p]
    if not paths:
        return False
    if len(paths) == 1:
        script = f'set the clipboard to (POSIX file "{_esc(paths[0])}")'
    else:
        items = ", ".join(f'(POSIX file "{_esc(p)}")' for p in paths)
        script = f"set the clipboard to {{{items}}}"
    _, rc = _osascript(script)
    return rc == 0


def clipboard_info() -> str:
    out, _ = _osascript("clipboard info")
    return out


def has_files() -> bool:
    return "furl" in clipboard_info().lower()


def read_single():
    out, rc = _osascript("try", "set f to the clipboard as «class furl»", "return POSIX path of f", "end try")
    return out if rc == 0 and out else None

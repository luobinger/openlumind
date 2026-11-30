"""Port of pure logic from mdo v0.14.7 `shell_env.rs` (Windows shell/PATH hygiene).

merge_path (case-insensitive dedupe, system first), expand_percent (%VAR% one-pass,
undefined kept), merge_env (user overrides but PATH merges), is_windows_apps_stub
(store alias stub), pick_shell (skip stubs/dead), shell_label, posix_shim_env.

Verify: python test_shell_env.py
"""
from __future__ import annotations

import re


def merge_path(system: str, user: str) -> str:
    seen = set()
    out = []
    for part in system.split(";") + user.split(";"):
        p = part.strip().rstrip("\\")
        if not p:
            continue
        key = p.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(p)
    return ";".join(out)


def expand_percent(value: str, table: dict) -> str:
    chars = list(value)
    out = []
    i = 0
    while i < len(chars):
        if chars[i] == "%":
            rest = chars[i + 1:]
            end = next((k for k, c in enumerate(rest) if c == "%"), None)
            if end is not None:
                name = "".join(chars[i + 1:i + 1 + end])
                v = table.get(name.upper())
                if v is not None:
                    out.append(v)
                    i += end + 2
                    continue
        out.append(chars[i])
        i += 1
    return "".join(out)


def merge_env(system, user, base: dict):
    m = {}
    for k, v in system:
        m[k.upper()] = v
    for k, v in user:
        ku = k.upper()
        if ku == "PATH":
            m[ku] = merge_path(m.get("PATH", ""), v)
        else:
            m[ku] = v
    table = dict(base)
    for k, v in m.items():
        table[k.upper()] = v
    return [(k, expand_percent(v, table)) for k, v in m.items()]


def is_windows_apps_stub(path: str) -> bool:
    return any(seg.lower() == "windowsapps" for seg in path.replace("/", "\\").split("\\"))


def pick_shell(candidates, runs):
    for c in candidates:
        if not is_windows_apps_stub(c) and runs(c):
            return c
    return None


def shell_label(program: str) -> str:
    base = re.split(r"[\\/]", program)[-1]
    if base.endswith(".exe") or base.endswith(".EXE"):
        base = base[:-4]
    return base


def posix_shim_env(kind: str, program: str):
    if kind != "posix" or not program.lower().endswith(".exe"):
        return []
    return [("MSYS_NO_PATHCONV", "1"), ("MSYS2_ARG_CONV_EXCL", "*"), ("MSYSTEM", "")]

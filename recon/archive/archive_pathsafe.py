"""Port of pure security helpers from mdo v0.14.7 `archive.rs`.

- safe_join(dest, name): reject absolute/".."/NUL/drive/"://" and any path that
  escapes dest (zip-slip guard).
- is_platform_metadata(name): skip __MACOSX sidecars / AppleDouble `._*` files.

Verify: python test_archive_pathsafe.py
"""
import os


def safe_join(dest, name):
    name = name.replace("\\", "/")
    if not name or name.startswith("/") or ":\\" in name or "://" in name:
        return None
    parts = []
    for part in name.split("/"):
        if part == "" or part == ".":
            continue
        if part == "..":
            return None
        if "\x00" in part:
            return None
        parts.append(part)
    out = os.path.join(dest, *parts) if parts else dest
    dest_n = os.path.normpath(dest)
    out_n = os.path.normpath(out)
    if out_n == dest_n or out_n.startswith(dest_n + os.sep):
        return out
    return None


def is_platform_metadata(name):
    if name.startswith("__MACOSX/") or name == "__MACOSX":
        return True
    base = ""
    for part in name.split("/"):
        if part:
            base = part
    return base.startswith("._")

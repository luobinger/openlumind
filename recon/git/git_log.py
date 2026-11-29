"""Port of pure `parse_log_entries` from mdo v0.14.7 `git.rs`.

Parses `--format=%H%n%h%n%an%n%ar%n%s%n%P%n%D` output into entries. 5 mandatory
lines (hash..subject); parents/refs optional because trailing newline is trimmed
so the oldest commit may lose its empty %P/%D lines.

Verify: python test_git_log.py
"""
from __future__ import annotations


def parse_log_entries(out: str):
    lines = out.splitlines()
    entries = []
    i = 0
    while i + 4 < len(lines):
        parents = lines[i + 5].split() if i + 5 < len(lines) else []
        refs = [s.strip() for s in lines[i + 6].split(",") if s.strip()] if i + 6 < len(lines) else []
        entries.append({
            "hash": lines[i], "short_hash": lines[i + 1], "author": lines[i + 2],
            "date": lines[i + 3], "message": lines[i + 4],
            "parents": parents, "refs": refs,
        })
        i += 7
    return entries

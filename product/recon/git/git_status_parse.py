"""Port of `git_status` porcelain parsing from mdo v0.14.7 `git.rs`.

parse_status(root, text, branch, exists_fn): parse `git status --porcelain=v1`
lines into GitFile list (code/rel/name/staged/deleted/label/path); rename
"old -> new" keeps the new path; octal-quoted paths unquoted; sorted by rel.

Verify: python test_git_status_parse.py
"""
from __future__ import annotations
import os
from git_status import unquote_git_path, label_for


def parse_status(root: str, text: str, branch: str, exists_fn=None) -> dict:
    exists_fn = exists_fn or os.path.exists
    files = []
    for line in text.splitlines():
        if len(line) < 4:
            continue
        code = line[:2]
        rel = line[3:]
        i = rel.find(" -> ")
        if i >= 0:
            rel = rel[i + 4:]
        rel = unquote_git_path(rel)
        staged = code[0] not in (" ", "?")
        abs_path = os.path.join(root, rel)
        deleted = not exists_fn(abs_path)
        name = os.path.basename(rel) or rel
        files.append({"path": abs_path, "name": name, "rel": rel, "code": code,
                      "label": label_for(code), "staged": staged, "deleted": deleted})
    files.sort(key=lambda f: f["rel"].lower())
    return {"is_repo": True, "branch": branch, "files": files}

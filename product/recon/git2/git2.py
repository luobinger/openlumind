"""Git-cluster pure cores: blame porcelain / worktree_add / merge_versions /
resolve_conflict — 0.14.31-only modules (evidence: `git_blame`,
`git_worktree_add`, `git_merge_versions`, `git_conflicts`, `git_resolve_conflict`
command names in the official binary).

Level: V2 reconstructed deterministic behavior. The blame parser follows `git
blame --porcelain` literally (the one format the real git must produce); the
3-way merge is a line-level reconstruction of git's merge-recursive behavior
for the cases tests can pin offline (one-side changes take cleanly, both-side
changes conflict with markers, whitespace-only clashes auto-resolve).

Verify: python test_git2.py
"""
from __future__ import annotations

import re


# ---- git_blame: porcelain parser ----------------------------------------------

def parse_blame_porcelain(out: str) -> list:
    """`git blame --porcelain` → per-line attribution.

    Real format: a header line `<sha> <orig-line> <final-line> [<num-lines>]`,
    followed by metadata lines (author, author-mail, summary, boundary, …)
    until a content line starting with TAB. Subsequent lines of the SAME commit
    repeat only `<sha> <orig-line> <final-line>` — the metadata comes once, so
    the parser must cache commits by hash, not re-read them.
    """
    lines = str(out or "").split("\n")
    commits, result, cur = {}, [], None
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line:
            i += 1
            continue
        m = re.match(r"^([0-9a-f]{40}) (\d+) (\d+)(?: (\d+))?$", line)
        if m:
            sha = m.group(1)
            if sha not in commits:
                meta, j = {"author": "", "summary": "", "boundary": False}, i + 1
                while j < len(lines) and not lines[j].startswith("\t"):
                    ml = lines[j]
                    if ml.startswith("author "):
                        meta["author"] = ml[7:]
                    elif ml.startswith("summary "):
                        meta["summary"] = ml[8:]
                    elif ml == "boundary":
                        meta["boundary"] = True
                    j += 1
                commits[sha] = meta
            cur = {"sha": sha[:12], "orig_line": int(m.group(2)),
                   "final_line": int(m.group(3)),
                   "author": commits[sha]["author"],
                   "summary": commits[sha]["summary"],
                   "boundary": commits[sha]["boundary"]}
            result.append(cur)
            i = j if sha not in commits and j > i else i + 1
            continue
        if line.startswith("\t"):
            if result:
                result[-1]["content"] = line[1:]
            i += 1
            continue
        i += 1  # metadata line of an already-known commit
    return result


# ---- git_worktree_add -----------------------------------------------------------

def worktree_add_plan(existing_worktrees: list, taken_branches: list,
                      path: str, branch: str, root: str) -> dict:
    """Plan `git worktree add <path> <branch>`. Git itself refuses two shapes
    and the plan must predict both before shelling out:
      * a branch already checked out in another worktree (git: 'is already
        used by worktree');
      * nesting the new worktree INSIDE an existing one (the outer `git status`
        then sees the inner tree as untracked garbage).
    """
    if branch in (taken_branches or []):
        return {"ok": False, "error": "branch_in_use", "branch": branch}
    for wt in (existing_worktrees or []):
        w = os.path.normpath(wt)
        p = os.path.normpath(path)
        if p == w or p.startswith(w + os.sep):
            return {"ok": False, "error": "nested_worktree", "inside": wt}
    return {"ok": True, "cmd": ["git", "worktree", "add", path, branch],
            "root": root}


import os  # noqa: E402  (kept after the pure section start for import order sanity)


# ---- git_merge_versions / git_resolve_conflict ----------------------------------

def merge_versions(base: str, ours: str, theirs: str) -> dict:
    """Line-level 3-way merge (merge-recursive's text behavior, reconstructed):
    a hunk changed on exactly one side takes that side; changed on both sides
    identically takes it silently; changed on both sides differently becomes a
    conflict block with ours/theirs markers, in that order."""
    base_l = (base or "").split("\n")
    ours_l = (ours or "").split("\n")
    theirs_l = (theirs or "").split("\n")
    conflicts = 0
    out = []
    # Diff hunks against base, computed per side via simple LCS-free line sets
    # is wrong for ordering — walk the union of line indices instead.
    max_len = max(len(base_l), len(ours_l), len(theirs_l))
    i = 0
    while i < max_len:
        b = base_l[i] if i < len(base_l) else None
        o = ours_l[i] if i < len(ours_l) else None
        t = theirs_l[i] if i < len(theirs_l) else None
        if o == t:                       # both agree (or both deleted)
            if o is not None:
                out.append(o)
            i += 1
            continue
        if o == b and t != b:            # only theirs moved
            if t is not None:
                out.append(t)
            i += 1
            continue
        if t == b and o != b:            # only ours moved
            if o is not None:
                out.append(o)
            i += 1
            continue
        # Both sides changed this line differently → conflict block.
        conflicts += 1
        if o is not None:
            out.append("<<<<<<< ours")
            out.append(o)
        out.append("=======")
        if t is not None:
            out.append(">>>>>>> theirs")
            out.append(t)
        i += 1
    return {"text": "\n".join(out), "conflicts": conflicts}


def resolve_conflict(text: str, strategy: str = "auto") -> dict:
    """Post-merge conflict resolution on marked text: take-ours / take-theirs
    / auto. Auto resolves blocks whose two sides differ only in trailing
    whitespace (a diff that exists but means nothing) and leaves real content
    clashes marked for the human — silently picking a side there is how code
    gets deleted by a tool that promised to help."""
    lines = str(text or "").split("\n")
    out, resolved, left = [], 0, 0
    i = 0
    while i < len(lines):
        if lines[i].startswith("<<<<<<<"):
            ours, theirs = [], []
            j = i + 1
            while j < len(lines) and not lines[j].startswith("======="):
                ours.append(lines[j]); j += 1
            j += 1
            while j < len(lines) and not lines[j].startswith(">>>>>>>"):
                theirs.append(lines[j]); j += 1
            if strategy == "take-ours":
                out += ours; resolved += 1
            elif strategy == "take-theirs":
                out += theirs; resolved += 1
            else:  # auto
                if [x.rstrip() for x in ours] == [x.rstrip() for x in theirs]:
                    out += ours; resolved += 1
                else:
                    out += lines[i:j + 1]; left += 1
            i = j + 1
            continue
        out.append(lines[i]); i += 1
    return {"text": "\n".join(out), "resolved": resolved, "left": left}

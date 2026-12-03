#!/usr/bin/env python3
"""Generate MANIFEST.md — the full on-repo file listing for the takeover index.

Run from anywhere:  python3 product/scripts/gen_manifest.py
Writes <repo-root>/MANIFEST.md with, per directory, tracked-file counts + bytes,
an extension breakdown, the complete tracked-file list (path + bytes), and the
currently untracked / in-progress files. Regenerate whenever the tree changes.
"""
from __future__ import annotations
import collections, datetime, os, subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def main() -> int:
    os.chdir(ROOT)
    # core.quotepath=false keeps non-ASCII / spaces unquoted so paths parse cleanly
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z"]).decode().split("\0")
    # The index still lists removed archive files until the user chooses to stage them.
    tracked = [path for path in tracked if path and os.path.lexists(path)]
    untracked = []
    for l in subprocess.check_output(
            ["git", "-c", "core.quotepath=false", "status", "--porcelain"]).decode().splitlines():
        if l.startswith("??"):
            untracked.append(l[3:].strip().strip('"'))

    def sz(p):
        try:
            return os.path.getsize(p)
        except OSError:
            return 0

    grp = collections.defaultdict(lambda: [0, 0])
    ext = collections.Counter()
    for p in tracked:
        parts = p.split("/")
        if len(parts) == 1:
            key = "（根目录文件）"
        elif parts[0] in ("product", "design") and len(parts) > 1:
            key = "/".join(parts[:2])
        else:
            key = parts[0]
        grp[key][0] += 1
        grp[key][1] += sz(p)
        ext[os.path.splitext(p)[1] or "(none)"] += 1

    L = []
    L.append("# MANIFEST — 全量文件清单（自动生成，勿手改）\n")
    L.append(f"> 生成 {datetime.datetime.now().isoformat(timespec='seconds')} · git 跟踪 **{len(tracked)}** 个文件 · 未跟踪/在办 **{len(untracked)}** 项。"
             f"重生成：`python3 product/scripts/gen_manifest.py`。说明与用途见根级 [INDEX.md](INDEX.md)。\n")
    L.append("\n## A. 按目录分组（git 跟踪文件数 / 体量）\n")
    L.append("| 目录 | 文件数 | 体积 |")
    L.append("|---|---:|---:|")
    for k in sorted(grp):
        n, b = grp[k]
        L.append(f"| `{k}` | {n} | {b/1024:.0f} KiB |")
    L.append("\n## B. 按扩展名（git 跟踪）\n")
    L.append("| 扩展名 | 数量 |")
    L.append("|---|---:|")
    for e, n in ext.most_common():
        L.append(f"| `{e}` | {n} |")
    L.append("\n## C. 全量清单（git 跟踪，路径 + 字节）\n")
    bytop = collections.defaultdict(list)
    for p in tracked:
        bytop[p.split("/")[0]].append(p)
    for top in sorted(bytop):
        L.append(f"\n### {top}/  ({len(bytop[top])} files)\n")
        L.append("```")
        for p in sorted(bytop[top]):
            L.append(f"{sz(p):>9}  {p}")
        L.append("```")
    L.append("\n## D. 未跟踪 / 在办（工作区存在但未版本化）\n")
    L.append("```")
    for p in sorted(untracked):
        L.append(f"{sz(p) if os.path.exists(p) else 0:>9}  {p}")
    L.append("```")
    open(os.path.join(ROOT, "MANIFEST.md"), "w", encoding="utf-8").write("\n".join(L))
    print(f"wrote MANIFEST.md · tracked={len(tracked)} untracked={len(untracked)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Independent code-review doc-sync gate: checks whether modified public functions
also updated their doc comments (or corresponding docs).

Deliberately decoupled from `reviewer.txt` so correctness/security review stays
low-noise while enforcing the DocAgent '改函数就同步改文档' rule.
"""
from __future__ import annotations

import argparse
import ast
import json
import pathlib
import re
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pipeline  # noqa: E402

_HUNK_RE = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", re.M)


def _python_doc_ranges(path: pathlib.Path) -> dict[str, tuple[int, int] | None]:
    """Return exact (start_line, end_line) of each top-level Python function's docstring."""
    out: dict[str, tuple[int, int] | None] = {}
    try:
        tree = ast.parse(path.read_text(encoding="utf-8", errors="ignore"))
    except SyntaxError:
        return out
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
            if (
                node.body
                and isinstance(node.body[0], ast.Expr)
                and isinstance(node.body[0].value, ast.Constant)
                and isinstance(node.body[0].value.value, str)
            ):
                ds = node.body[0]
                out[node.name] = (ds.lineno, getattr(ds, "end_lineno", ds.lineno))
            else:
                out[node.name] = None
    return out


def parse_changed_lines(diff_text: str) -> dict[str, set[int]]:
    changed: dict[str, set[int]] = {}
    cur_file: str | None = None
    cur_line = 0
    for line in diff_text.splitlines():
        if line.startswith("+++ b/"):
            cur_file = line[6:].strip()
            changed.setdefault(cur_file, set())
        elif line.startswith("@@ "):
            m = _HUNK_RE.match(line)
            if m:
                cur_line = int(m.group(1))
        elif cur_file is not None:
            if line.startswith("+") and not line.startswith("+++"):
                changed[cur_file].add(cur_line)
                cur_line += 1
            elif line.startswith("-") and not line.startswith("---"):
                pass
            else:
                cur_line += 1
    return changed


def check_diff(repo_root: pathlib.Path, diff_text: str) -> list[dict[str, object]]:
    """Return list of modified public functions whose signature/body changed without doc update."""
    changed_by_file = parse_changed_lines(diff_text)
    findings: list[dict[str, object]] = []
    for rel, lines in sorted(changed_by_file.items()):
        p = repo_root / rel
        if not p.is_file() or p.suffix not in (".py", ".rs", ".js", ".mjs"):
            continue
        if p.name.startswith("test_") or ".test." in p.name:
            continue
        syms = pipeline.extract_module_symbols(p)
        py_docs = _python_doc_ranges(p) if p.suffix == ".py" else {}
        for idx, sym in enumerate(syms):
            start = sym["line"]
            end = syms[idx + 1]["line"] - 1 if idx + 1 < len(syms) else start + 40
            body_touched = any(start <= ln <= end for ln in lines)
            if not body_touched:
                continue
            if p.suffix == ".py":
                doc_span = py_docs.get(sym["name"])
                doc_window = range(doc_span[0], doc_span[1] + 1) if doc_span else range(0, 0)
            else:
                doc_window = range(max(1, start - 8), start)
            doc_touched = any(ln in lines for ln in doc_window)
            has_doc = bool((sym["doc"] or "").strip())
            if not has_doc or not doc_touched:
                findings.append({
                    "file": rel,
                    "symbol": sym["name"],
                    "line": start,
                    "has_doc": has_doc,
                    "doc_touched": doc_touched,
                    "reason": "公开函数缺少文档注释" if not has_doc else "公开函数已修改，请确认相邻文档注释已同步更新",
                })
    return findings


def main() -> int:
    ap = argparse.ArgumentParser(description="Check doc-sync for modified public functions in git diff")
    ap.add_argument("--base", default="HEAD~1", help="Git base ref (default HEAD~1)")
    ap.add_argument("--head", default="HEAD", help="Git head ref (default HEAD)")
    ap.add_argument("--strict", action="store_true", help="Exit 1 when any unsynced function is found")
    args = ap.parse_args()
    repo = pathlib.Path(__file__).resolve().parents[3]
    diff = subprocess.check_output(
        ["git", "diff", "-U0", args.base, args.head],
        cwd=repo,
        text=True,
        errors="ignore",
    )
    findings = check_diff(repo, diff)
    print(json.dumps({"count": len(findings), "findings": findings}, ensure_ascii=False, indent=2))
    if args.strict and findings:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

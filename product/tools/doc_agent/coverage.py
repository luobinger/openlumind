#!/usr/bin/env python3
"""Scan public functions across Rust / Python / JS and produce a doc coverage baseline."""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pipeline  # noqa: E402


def classify_doc(doc: str) -> dict[str, bool]:
    txt = (doc or "").strip()
    lines = [l.strip() for l in txt.splitlines() if l.strip()]
    has_summary = bool(lines and len(lines[0]) >= 6)
    has_why = len(lines) >= 2 or any(k in txt.lower() for k in ("why", "因为", "为什么", "防止", "确保", "边界", "不变量"))
    has_example = "```" in txt or ">>>" in txt or "例：" in txt or "example" in txt.lower()
    return {
        "has_doc": bool(txt),
        "has_summary": has_summary,
        "has_why": has_why,
        "has_example": has_example,
        "complete": has_summary and has_why and has_example,
    }


def scan_roots(roots: list[tuple[str, pathlib.Path]]) -> dict[str, Any]:
    areas: list[dict[str, Any]] = []
    totals = {"total": 0, "has_doc": 0, "has_summary": 0, "has_why": 0, "has_example": 0, "complete": 0}
    for label, root in roots:
        counts = {"label": label, "root": str(root), "files": 0, "total": 0, "has_doc": 0, "has_summary": 0, "has_why": 0, "has_example": 0, "complete": 0}
        if root.is_dir():
            files = pipeline._iter_source_files(root)
            counts["files"] = len(files)
            for p in files:
                for sym in pipeline.extract_module_symbols(p):
                    c = classify_doc(sym["doc"])
                    counts["total"] += 1
                    totals["total"] += 1
                    for k in ("has_doc", "has_summary", "has_why", "has_example", "complete"):
                        if c[k]:
                            counts[k] += 1
                            totals[k] += 1
        areas.append(counts)
    return {"areas": areas, "totals": totals}


def format_markdown(report: dict[str, Any]) -> str:
    def pct(n: int, d: int) -> str:
        return f"{(n / d * 100):.1f}%" if d else "0.0%"

    lines = [
        "# OpenLumind 公开函数文档覆盖率基线（DocAgent Baseline）",
        "",
        "> 由 `product/tools/doc_agent/coverage.py` 自动扫描生成，作为后续按 DocAgent 五智能体流水线逐轮提升的基线。",
        "",
        "| 模块区域 | 源码文件数 | 公开函数总数 | 有文档注释 | 有摘要 | 含 WHY/边界 | 含示例 | 完整达标 |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for a in report["areas"]:
        t = a["total"]
        lines.append(
            f"| `{a['label']}` | {a['files']} | {t} | "
            f"{a['has_doc']} ({pct(a['has_doc'], t)}) | "
            f"{a['has_summary']} ({pct(a['has_summary'], t)}) | "
            f"{a['has_why']} ({pct(a['has_why'], t)}) | "
            f"{a['has_example']} ({pct(a['has_example'], t)}) | "
            f"{a['complete']} ({pct(a['complete'], t)}) |"
        )
    tot = report["totals"]
    t = tot["total"]
    lines.append(
        f"| **合计** | **{sum(a['files'] for a in report['areas'])}** | **{t}** | "
        f"**{tot['has_doc']} ({pct(tot['has_doc'], t)})** | "
        f"**{tot['has_summary']} ({pct(tot['has_summary'], t)})** | "
        f"**{tot['has_why']} ({pct(tot['has_why'], t)})** | "
        f"**{tot['has_example']} ({pct(tot['has_example'], t)})** | "
        f"**{tot['complete']} ({pct(tot['complete'], t)})** |"
    )
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    repo = pathlib.Path(__file__).resolve().parents[3]
    ap = argparse.ArgumentParser(description="Compute public-function documentation coverage baseline")
    ap.add_argument("--markdown-out", default="", help="Optional path to write Markdown report")
    ap.add_argument("--json", action="store_true", help="Print JSON summary")
    args = ap.parse_args()
    roots = [
        ("src-tauri (Rust)", repo / "product" / "app" / "src-tauri" / "src"),
        ("automation-framework (Rust)", repo / "product" / "app" / "automation-framework" / "src"),
        ("local_brain_gateway (Python)", repo / "product" / "local_brain_gateway"),
        ("app/src/agent (JS)", repo / "product" / "app" / "src" / "agent"),
    ]
    report = scan_roots(roots)
    md = format_markdown(report)
    if args.markdown_out:
        out = pathlib.Path(args.markdown_out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(md, encoding="utf-8")
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(md)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

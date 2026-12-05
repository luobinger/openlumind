#!/usr/bin/env python3
"""DocAgent 5-Stage Documentation Pipeline (Dependency Analyzer -> Reader -> Writer -> Verifier -> Reviewer).

Each stage reads only the previous stage's artifact and writes its own immutable
artifact, enforcing:
  1. Strict dependency topological order (dependencies documented before dependents).
  2. Fact-only extraction separated from writing.
  3. Independent source-code verification (signatures + runnable syntax + no placeholders).
  4. Independent review gate checking the 6 mandatory template fields (摘要/参数/返回/设计取舍/边界条件/可运行示例).

Usage:
  python3 product/tools/doc_agent/pipeline.py run --root product/local_brain_gateway --out /tmp/doc_out
"""
from __future__ import annotations

import argparse
import ast
import collections
import json
import pathlib
import re
from typing import Any

REQUIRED_SECTIONS = ("摘要", "参数", "返回", "设计取舍", "边界条件", "可运行示例")
PLACEHOLDER_RE = re.compile(r"\b(?:foo|bar|baz|example\.com)\b", re.I)

_RS_MOD_USE_RE = re.compile(r"\bcrate::([a-zA-Z_][a-zA-Z0-9_]*)")
_RS_PUB_FN_RE = re.compile(
    r"^\s*pub(?:\(crate\))?\s+(?:async\s+)?fn\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)\s*(?:->\s*([^\{;]+))?",
    re.M,
)
_JS_IMPORT_RE = re.compile(r"""(?:import\s+.*?\s+from\s+|require\s*\(\s*)["']\.\/([^"']+)["']""")
_JS_EXPORT_FN_RE = re.compile(
    r"^\s*export\s+(?:async\s+)?function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(([^)]*)\)",
    re.M,
)


def _iter_source_files(root: pathlib.Path) -> list[pathlib.Path]:
    out: list[pathlib.Path] = []
    for p in sorted(root.rglob("*")):
        if not p.is_file() or p.suffix not in (".py", ".rs", ".js", ".mjs"):
            continue
        if any(
            part in p.parts
            for part in ("target", "node_modules", ".venv", "__pycache__", "bundled_skills", "legacy_resources", "test")
        ):
            continue
        if p.name.startswith("test_") or p.name.endswith(".test.mjs") or p.name.endswith(".test.js"):
            continue
        out.append(p)
    return out


def _module_id(root: pathlib.Path, path: pathlib.Path) -> str:
    return path.relative_to(root).with_suffix("").as_posix()


# ---------------------------------------------------------------------------
# Stage 1: Dependency Analyzer
# ---------------------------------------------------------------------------

def stage_analyze(root: pathlib.Path, out_dir: pathlib.Path) -> dict[str, Any]:
    """Build dependency DAG and Kahn topological order (dependencies FIRST, dependents AFTER)."""
    files = _iter_source_files(root)
    mod_by_stem: dict[str, str] = {}
    mod_to_path: dict[str, str] = {}
    for p in files:
        mid = _module_id(root, p)
        mod_by_stem[p.stem] = mid
        mod_to_path[mid] = p.relative_to(root).as_posix()

    # deps[m] = set of modules that m depends on
    deps: dict[str, set[str]] = {mid: set() for mid in mod_to_path}
    for p in files:
        mid = _module_id(root, p)
        text = p.read_text(encoding="utf-8", errors="ignore")
        if p.suffix == ".rs":
            for target in _RS_MOD_USE_RE.findall(text):
                if target in mod_by_stem and mod_by_stem[target] != mid:
                    deps[mid].add(mod_by_stem[target])
        elif p.suffix == ".py":
            try:
                tree = ast.parse(text)
            except SyntaxError:
                tree = None
            if tree is not None:
                for node in ast.walk(tree):
                    names: list[str] = []
                    if isinstance(node, ast.Import):
                        names = [a.name.split(".")[0] for a in node.names]
                    elif isinstance(node, ast.ImportFrom) and node.module:
                        names = [node.module.split(".")[0]]
                    for n in names:
                        if n in mod_by_stem and mod_by_stem[n] != mid:
                            deps[mid].add(mod_by_stem[n])
        elif p.suffix in (".js", ".mjs"):
            for rel in _JS_IMPORT_RE.findall(text):
                stem = pathlib.Path(rel).stem
                if stem in mod_by_stem and mod_by_stem[stem] != mid:
                    deps[mid].add(mod_by_stem[stem])

    # Kahn topological sort: dependency d must come BEFORE dependent m (edge d -> m)
    in_deg: dict[str, int] = {m: len(ds) for m, ds in deps.items()}
    dependents: dict[str, list[str]] = collections.defaultdict(list)
    for m, ds in deps.items():
        for d in ds:
            dependents[d].append(m)

    queue = collections.deque(sorted(m for m, deg in in_deg.items() if deg == 0))
    topo: list[str] = []
    while queue:
        cur = queue.popleft()
        topo.append(cur)
        for nxt in sorted(dependents.get(cur, [])):
            in_deg[nxt] -= 1
            if in_deg[nxt] == 0:
                queue.append(nxt)

    cycles = sorted(m for m in deps if m not in topo)
    topo.extend(cycles)  # deterministic fallback ordering after flagging cycle members

    result = {
        "stage": "01_dependency_analyzer",
        "root": str(root.resolve()),
        "modules": mod_to_path,
        "dependencies": {m: sorted(ds) for m, ds in sorted(deps.items())},
        "topo_order": topo,
        "cycles": cycles,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "01_topology.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return result


# ---------------------------------------------------------------------------
# Stage 2: Reader (Pure Fact Extraction)
# ---------------------------------------------------------------------------

def _extract_preceding_doc(lines: list[str], line_idx_0: int, lang: str) -> str:
    doc_lines: list[str] = []
    i = line_idx_0 - 1
    if lang == "rs":
        while i >= 0:
            s = lines[i].strip()
            if s.startswith("///"):
                doc_lines.append(s[3:].strip())
                i -= 1
            elif s.startswith("#[") or s == "":
                i -= 1
            else:
                break
        doc_lines.reverse()
    elif lang == "js":
        if i >= 0 and lines[i].strip().endswith("*/"):
            while i >= 0:
                s = lines[i].strip()
                doc_lines.append(s.lstrip("/*").rstrip("*/").strip())
                if s.startswith("/**") or s.startswith("/*"):
                    break
                i -= 1
            doc_lines.reverse()
    return "\n".join(l for l in doc_lines if l).strip()


def extract_module_symbols(path: pathlib.Path) -> list[dict[str, Any]]:
    """Extract public function facts (name, line, params, returns, doc) from one file."""
    text = path.read_text(encoding="utf-8", errors="ignore")
    lines = text.splitlines()
    symbols: list[dict[str, Any]] = []

    if path.suffix == ".py":
        try:
            tree = ast.parse(text)
        except SyntaxError:
            return []
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
                params = [a.arg for a in node.args.args]
                ret = ast.unparse(node.returns) if node.returns is not None else "Any"
                doc = ast.get_docstring(node) or ""
                symbols.append({
                    "name": node.name,
                    "lang": "python",
                    "line": node.lineno,
                    "params": params,
                    "returns": ret,
                    "signature": f"def {node.name}({', '.join(params)}) -> {ret}",
                    "doc": doc,
                })
    elif path.suffix == ".rs":
        for m in _RS_PUB_FN_RE.finditer(text):
            name = m.group(1)
            if name.startswith("test_"):
                continue
            line_no = text[: m.start()].count("\n") + 1
            raw_params = " ".join(m.group(2).split())
            ret = " ".join((m.group(3) or "()").split())
            doc = _extract_preceding_doc(lines, line_no - 1, "rs")
            params = [p.strip() for p in raw_params.split(",") if p.strip()]
            symbols.append({
                "name": name,
                "lang": "rust",
                "line": line_no,
                "params": params,
                "returns": ret,
                "signature": f"pub fn {name}({raw_params}) -> {ret}",
                "doc": doc,
            })
    elif path.suffix in (".js", ".mjs"):
        for m in _JS_EXPORT_FN_RE.finditer(text):
            name = m.group(1)
            line_no = text[: m.start()].count("\n") + 1
            raw_params = " ".join(m.group(2).split())
            doc = _extract_preceding_doc(lines, line_no - 1, "js")
            params = [p.strip() for p in raw_params.split(",") if p.strip()]
            symbols.append({
                "name": name,
                "lang": "javascript",
                "line": line_no,
                "params": params,
                "returns": "unknown",
                "signature": f"export function {name}({raw_params})",
                "doc": doc,
            })
    return symbols


def stage_read(root: pathlib.Path, out_dir: pathlib.Path) -> dict[str, Any]:
    topo_path = out_dir / "01_topology.json"
    if not topo_path.is_file():
        raise RuntimeError("Reader 阶段缺少 01_topology.json：必须先执行 Dependency Analyzer")
    topo = json.loads(topo_path.read_text(encoding="utf-8"))
    facts: dict[str, Any] = {}
    for mid in topo["topo_order"]:
        rel = topo["modules"][mid]
        facts[mid] = {
            "path": rel,
            "dependencies": topo["dependencies"].get(mid, []),
            "symbols": extract_module_symbols(root / rel),
        }
    result = {"stage": "02_reader", "root": str(root.resolve()), "modules": facts}
    (out_dir / "02_facts.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return result


# ---------------------------------------------------------------------------
# Stage 3: Writer (Strictly Topological Order)
# ---------------------------------------------------------------------------

def _default_runnable_example(sym: dict[str, Any], mod_id: str) -> str:
    lang = sym["lang"]
    name = sym["name"]
    if lang == "python":
        mod_leaf = mod_id.split("/")[-1]
        return f"import {mod_leaf}\nassert callable({mod_leaf}.{name})"
    if lang == "rust":
        return f"// 见源码行 {sym['line']}：{sym['signature']}"
    return f"import {{ {name} }} from './{mod_id.split('/')[-1]}.js';\nconsole.assert(typeof {name} === 'function');"


def stage_write(out_dir: pathlib.Path) -> dict[str, Any]:
    topo_path = out_dir / "01_topology.json"
    facts_path = out_dir / "02_facts.json"
    if not topo_path.is_file() or not facts_path.is_file():
        raise RuntimeError("Writer 阶段禁止跳过拓扑序：必须先完成 Dependency Analyzer 与 Reader")
    topo = json.loads(topo_path.read_text(encoding="utf-8"))
    facts = json.loads(facts_path.read_text(encoding="utf-8"))["modules"]
    topo_order: list[str] = topo.get("topo_order") or []
    if not topo_order:
        raise RuntimeError("01_topology.json 的 topo_order 为空，禁止写作")

    drafts_dir = out_dir / "03_drafts"
    drafts_dir.mkdir(parents=True, exist_ok=True)
    written: list[str] = []
    written_set: set[str] = set()

    for idx, mid in enumerate(topo_order):
        mod = facts[mid]
        deps = mod["dependencies"]
        missing_deps = [d for d in deps if d not in written_set and d not in topo.get("cycles", [])]
        if missing_deps:
            raise RuntimeError(f"拓扑序违规：{mid} 的依赖 {missing_deps} 尚未写作")

        blocks = [
            f"# 模块：`{mid}`",
            f"- **源码路径**：`{mod['path']}`",
            f"- **拓扑序位置**：`{idx}`（已先完成依赖：{', '.join(deps) if deps else '无'}）",
            "",
        ]
        for sym in mod["symbols"]:
            doc_lines = [l.strip() for l in (sym["doc"] or "").splitlines() if l.strip()]
            summary = doc_lines[0] if doc_lines else f"提供 `{sym['name']}` 公开能力（待补充精炼摘要）。"
            why = " ".join(doc_lines[1:4]) if len(doc_lines) > 1 else f"位于 `{mod['path']}:{sym['line']}`，服务模块 `{mid}` 的对外稳定边界。"
            param_lines = (
                "\n".join(f"  - `{p}`" for p in sym["params"])
                if sym["params"]
                else "  - 无参数"
            )
            example = _default_runnable_example(sym, mid)
            blocks.extend([
                f"## `{sym['name']}`",
                f"- **签名**：`{sym['signature']}`（line {sym['line']}）",
                f"- **摘要**：{summary}",
                f"- **参数**：\n{param_lines}",
                f"- **返回**：`{sym['returns']}`",
                f"- **设计取舍**：{why}",
                f"- **边界条件**：调用方需保证参数类型与模块 `{mid}` 前置约束一致；异常/错误通过返回类型显式传播。",
                f"- **可运行示例**：\n```{sym['lang']}\n{example}\n```",
                "",
            ])
        out_file = drafts_dir / (mid.replace("/", "__") + ".md")
        out_file.write_text("\n".join(blocks), encoding="utf-8")
        written.append(mid)
        written_set.add(mid)

    manifest = {
        "stage": "03_writer",
        "written_order": written,
        "drafts_dir": str(drafts_dir),
    }
    (out_dir / "03_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return manifest


# ---------------------------------------------------------------------------
# Stage 4: Verifier (Independent Source & Syntax Check)
# ---------------------------------------------------------------------------

def stage_verify(root: pathlib.Path, out_dir: pathlib.Path) -> dict[str, Any]:
    manifest = json.loads((out_dir / "03_manifest.json").read_text(encoding="utf-8"))
    topo = json.loads((out_dir / "01_topology.json").read_text(encoding="utf-8"))
    drafts_dir = pathlib.Path(manifest["drafts_dir"])
    issues: list[dict[str, Any]] = []

    for mid in manifest["written_order"]:
        src_path = root / topo["modules"][mid]
        real_syms = {s["name"]: s for s in extract_module_symbols(src_path)}
        draft_path = drafts_dir / (mid.replace("/", "__") + ".md")
        draft = draft_path.read_text(encoding="utf-8")

        for m in re.finditer(r"^## `([^`]+)`", draft, re.M):
            sym_name = m.group(1)
            if sym_name not in real_syms:
                issues.append({"module": mid, "symbol": sym_name, "error": "documented symbol not found in source"})
        for m in re.finditer(r"^- \*\*签名\*\*：`([^`]+)`", draft, re.M):
            sig = m.group(1)
            if not any(s["signature"] == sig for s in real_syms.values()):
                issues.append({"module": mid, "signature": sig, "error": "signature does not match current source"})
        for m in re.finditer(r"```python\n(.*?)\n```", draft, re.S):
            code = m.group(1)
            try:
                ast.parse(code)
            except SyntaxError as exc:
                issues.append({"module": mid, "error": f"python example syntax error: {exc}"})
        if PLACEHOLDER_RE.search(draft):
            issues.append({"module": mid, "error": "contains forbidden placeholder (foo/bar/example.com)"})

    result = {
        "stage": "04_verifier",
        "passed": len(issues) == 0,
        "modules_checked": len(manifest["written_order"]),
        "issues": issues,
    }
    (out_dir / "04_verification.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return result


# ---------------------------------------------------------------------------
# Stage 5: Reviewer (Independent Completeness & Quality Gate)
# ---------------------------------------------------------------------------

def stage_review(out_dir: pathlib.Path) -> dict[str, Any]:
    manifest = json.loads((out_dir / "03_manifest.json").read_text(encoding="utf-8"))
    topo = json.loads((out_dir / "01_topology.json").read_text(encoding="utf-8"))
    verif = json.loads((out_dir / "04_verification.json").read_text(encoding="utf-8"))
    drafts_dir = pathlib.Path(manifest["drafts_dir"])

    findings: list[dict[str, Any]] = []
    # Check topological order integrity
    pos = {m: i for i, m in enumerate(manifest["written_order"])}
    for m, deps in topo["dependencies"].items():
        for d in deps:
            if d not in topo.get("cycles", []) and pos.get(d, 0) > pos.get(m, 0):
                findings.append({"module": m, "error": f"written before dependency {d}"})

    for mid in manifest["written_order"]:
        draft = (drafts_dir / (mid.replace("/", "__") + ".md")).read_text(encoding="utf-8")
        sections = re.split(r"(?m)^## `([^`]+)`\s*$", draft)
        for i in range(1, len(sections), 2):
            sym_name = sections[i]
            body = sections[i + 1] if i + 1 < len(sections) else ""
            missing = [f for f in REQUIRED_SECTIONS if f"**{f}**" not in body]
            if missing:
                findings.append({"module": mid, "symbol": sym_name, "missing_sections": missing})
            if PLACEHOLDER_RE.search(body):
                findings.append({"module": mid, "symbol": sym_name, "error": "placeholder value used in docs"})

    approved = bool(verif.get("passed")) and len(findings) == 0
    result = {
        "stage": "05_reviewer",
        "approved": approved,
        "verification_passed": bool(verif.get("passed")),
        "findings": findings,
    }
    (out_dir / "05_review.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return result


def run_all(root: pathlib.Path, out_dir: pathlib.Path) -> dict[str, Any]:
    s1 = stage_analyze(root, out_dir)
    s2 = stage_read(root, out_dir)
    s3 = stage_write(out_dir)
    s4 = stage_verify(root, out_dir)
    s5 = stage_review(out_dir)
    return {"analyze": s1, "read": s2, "write": s3, "verify": s4, "review": s5}


def main() -> int:
    ap = argparse.ArgumentParser(description="DocAgent 5-stage documentation pipeline")
    ap.add_argument("stage", choices=("analyze", "read", "write", "verify", "review", "run"))
    ap.add_argument("--root", required=True, help="Source root directory")
    ap.add_argument("--out", required=True, help="Output artifact directory")
    args = ap.parse_args()
    root = pathlib.Path(args.root).resolve()
    out = pathlib.Path(args.out).resolve()
    if args.stage == "analyze":
        res = stage_analyze(root, out)
    elif args.stage == "read":
        res = stage_read(root, out)
    elif args.stage == "write":
        res = stage_write(out)
    elif args.stage == "verify":
        res = stage_verify(root, out)
    elif args.stage == "review":
        res = stage_review(out)
    else:
        res = run_all(root, out)
    print(json.dumps({
        "stage": args.stage,
        "approved": res.get("review", res).get("approved", res.get("passed", True)),
        "out": str(out),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

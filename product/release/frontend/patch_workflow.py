#!/usr/bin/env python3
"""为发布前端（main-*.js）接入 OpenLumind 声明式 workflow 引擎。

将 L0t 委托给 ol_workflow.js（共享 src/agent/workflow-engine.js 与 workflow-parser.js），
支持声明式 JSON / YAML 多阶段编排（delegate / parallel / run / check / report），
遇到 `export const meta = ...` 原生 JS 工作流脚本时回落到 `__olNativeWorkflow`。

Usage:
  OPENLUMIND_DIST=... python3 patch_workflow.py
  OPENLUMIND_DIST=... python3 patch_workflow.py --check
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

IMPORT = "import { runOpenLumindWorkflow as __olRunWorkflow } from './ol_workflow.js';\n"
ANCHOR = "async function L0t(_0x565f11){"
PATCHED = "/*openlumind-workflow-v1*/async function L0t(_0x565f11){return __olRunWorkflow(_0x565f11,_0x471591,__olNativeWorkflow);}async function __olNativeWorkflow(_0x565f11){"


TEST_FLOW_IMPORT = "import { runOpenLumindTestFlow as __olRunTestFlow } from './ol_test_flow.js';\n"


def _insert_import(source: str) -> str:
    if TEST_FLOW_IMPORT in source:
        return source.replace(TEST_FLOW_IMPORT, TEST_FLOW_IMPORT + IMPORT, 1)
    return IMPORT + source


def is_patched(source: str) -> bool:
    return source.count(IMPORT) == 1 and source.count(PATCHED) == 1


def patch(source: str) -> str:
    """幂等应用 workflow 补丁；锚点缺失或重复即抛错拒绝。"""
    if IMPORT in source:
        if source.count(IMPORT) != 1 or source.count(PATCHED) != 1:
            raise ValueError("workflow patch incomplete or drifted")
        return source
    if source.count(ANCHOR) != 1 or PATCHED in source:
        raise ValueError(f"expected exactly 1 anchor for workflow rule: {ANCHOR}")
    return _insert_import(source.replace(ANCHOR, PATCHED, 1))


def verify_patched(source: str) -> None:
    if source.count(IMPORT) != 1:
        raise ValueError("workflow bridge import missing or duplicated")
    if source.count(PATCHED) != 1:
        raise ValueError("workflow wrapper missing or duplicated")


def find_main_bundle(dist: Path) -> Path:
    assets = dist / "assets"
    matches = [p for p in sorted(assets.glob("main-*.js")) if "L0t(_0x565f11)" in p.read_text(encoding="utf-8")]
    if len(matches) != 1:
        raise FileNotFoundError(f"expected 1 main-*.js with L0t in {assets}, found {len(matches)}")
    return matches[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    dist = Path(os.environ.get("OPENLUMIND_DIST", Path(__file__).resolve().parents[2] / "app/dist")).resolve()
    bundle = find_main_bundle(dist)
    source = bundle.read_text(encoding="utf-8")
    if args.check:
        verify_patched(source)
        print("dist workflow patches present:", bundle.name)
        return 0
    patched = patch(source)
    if patched != source:
        bundle.write_text(patched, encoding="utf-8")
    print("dist workflow patches OK:", bundle.name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

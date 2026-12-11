#!/usr/bin/env python3
"""为发布前端（main-*.js + desktop-mode-*.js）接入 OpenLumind test_flow 引擎并清理残留目录。

1. 将 main-*.js 的 X2t 委托给 ol_test_flow.js（共享 src/agent/test-flow.js 与 test-flow-image.js），
   兼容步进 flow（.openlumind/flows/，含 Stage 1-4 的 assert_text / assert_screenshot /
   baseline / run_all / gif）与原生驱动式测试用例（.openlumind/tests/）。
2. 将 test_flow 的默认用例目录从 .mrdayone/tests 收敛到 .openlumind/tests（含 desktop-mode chunk）。

Usage:
  OPENLUMIND_DIST=... python3 patch_test_flow.py
  OPENLUMIND_DIST=... python3 patch_test_flow.py --check
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

IMPORT = "import { runOpenLumindTestFlow as __olRunTestFlow } from './ol_test_flow.js';\n"

REPLACEMENTS = (
    (
        "_0x17ea76=_0x4c5363?'.mrdayone/tests/'+_0x4c5363+_0x21be4b(0x6622):'';",
        "_0x17ea76=_0x4c5363?'.openlumind/tests/'+_0x4c5363+_0x21be4b(0x6622):'';",
    ),
    (
        "'.mrdayone/tests/'+(String(_0x1e3d90['dir']||'')['trim']()||_0x21be4b(0x5e46))",
        "'.openlumind/tests/'+(String(_0x1e3d90['dir']||'')['trim']()||_0x21be4b(0x5e46))",
    ),
    (
        "_0x1caf81(_0xd74d4(0x1bdb))",
        "_0x1caf81('[失败] 没有打开项目：用例存在项目的 .openlumind/tests/ 里，先打开一个文件夹。')",
    ),
    (
        "async function X2t(_0x5683f8){",
        "/*openlumind-testflow-v1*/async function X2t(_0x5683f8){return __olRunTestFlow(_0x5683f8,_0x471591,__olNativeTestFlow);}async function __olNativeTestFlow(_0x5683f8){",
    ),
)

DESKTOP_MODE_REPLACEMENTS = (
    (
        "Ax=`.mrdayone/tests`",
        "Ax=`.openlumind/tests`",
    ),
    (
        r"\u4F1A\u5199 .mrdayone/tests\uFF09",
        r"\u4F1A\u5199 .openlumind/tests\uFF09",
    ),
)


def is_patched(source: str) -> bool:
    return source.count(IMPORT) == 1 and all(
        source.count(new) == 1 and (old in new or old not in source)
        for old, new in REPLACEMENTS
    )


def patch(source: str) -> str:
    """幂等应用全部 test_flow 补丁；锚点缺失或重复即抛错拒绝。"""
    if IMPORT in source:
        if source.count(IMPORT) != 1:
            raise ValueError("duplicate test_flow bridge import")
        for old, new in REPLACEMENTS:
            if source.count(new) != 1 or (old not in new and old in source):
                raise ValueError(f"test_flow patch incomplete or drifted: {new}")
        return source
    out = source
    for old, new in REPLACEMENTS:
        cnt = out.count(old)
        if cnt != 1 or (old not in new and new in out):
            raise ValueError(f"expected exactly 1 anchor for test_flow rule: {old}")
        out = out.replace(old, new, 1)
    return IMPORT + out


def verify_patched(source: str) -> None:
    if source.count(IMPORT) != 1:
        raise ValueError("test_flow bridge import missing or duplicated")
    for old, new in REPLACEMENTS:
        if source.count(new) != 1:
            raise ValueError(f"test_flow patch missing or duplicated: {new}")
        if old not in new and old in source:
            raise ValueError(f"unpatched test_flow anchor remains: {old}")


def patch_desktop_mode(source: str) -> str:
    """幂等替换 desktop-mode chunk 中的 .mrdayone/tests 默认目录。"""
    if all(
        source.count(new) == 1 and (old in new or old not in source)
        for old, new in DESKTOP_MODE_REPLACEMENTS
    ):
        return source
    out = source
    for old, new in DESKTOP_MODE_REPLACEMENTS:
        cnt = out.count(old)
        if cnt != 1 or (old not in new and new in out):
            raise ValueError(f"expected exactly 1 anchor for desktop-mode test_flow rule: {old}")
        out = out.replace(old, new, 1)
    return out


def verify_desktop_mode_patched(source: str) -> None:
    for old, new in DESKTOP_MODE_REPLACEMENTS:
        if source.count(new) != 1:
            raise ValueError(f"desktop-mode test_flow patch missing or duplicated: {new}")
        if old not in new and old in source:
            raise ValueError(f"unpatched desktop-mode test_flow anchor remains: {old}")


def find_main_bundle(dist: Path) -> Path:
    assets = dist / "assets"
    matches = [p for p in sorted(assets.glob("main-*.js")) if "X2t(_0x5683f8)" in p.read_text(encoding="utf-8")]
    if len(matches) != 1:
        raise FileNotFoundError(f"expected 1 main-*.js with X2t in {assets}, found {len(matches)}")
    return matches[0]


def find_desktop_mode_bundle(dist: Path) -> Path:
    assets = dist / "assets"
    matches = [
        p
        for p in sorted(assets.glob("desktop-mode-*.js"))
        if any(tok in p.read_text(encoding="utf-8") for tok in ("Ax=`.mrdayone/tests`", "Ax=`.openlumind/tests`"))
    ]
    if len(matches) != 1:
        raise FileNotFoundError(f"expected 1 desktop-mode-*.js with Ax test_flow dir in {assets}, found {len(matches)}")
    return matches[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    dist = Path(os.environ.get("OPENLUMIND_DIST", Path(__file__).resolve().parents[2] / "app/dist")).resolve()
    bundle = find_main_bundle(dist)
    dm_bundle = find_desktop_mode_bundle(dist)
    source = bundle.read_text(encoding="utf-8")
    dm_source = dm_bundle.read_text(encoding="utf-8")
    if args.check:
        verify_patched(source)
        verify_desktop_mode_patched(dm_source)
        print("dist test_flow patches present:", bundle.name, dm_bundle.name)
        return 0
    patched = patch(source)
    if patched != source:
        bundle.write_text(patched, encoding="utf-8")
    dm_patched = patch_desktop_mode(dm_source)
    if dm_patched != dm_source:
        dm_bundle.write_text(dm_patched, encoding="utf-8")
    print("dist test_flow patches OK:", bundle.name, dm_bundle.name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

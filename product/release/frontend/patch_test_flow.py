#!/usr/bin/env python3
"""为发布前端（main-*.js）接入 OpenLumind test_flow 引擎并清理残留目录与品牌字样。

1. 将 XYt 委托给 ol_test_flow.js（共享 src/agent/test-flow.js 与 test-flow-image.js），
   兼容步进 flow（.openlumind/flows/，含 Stage 1-4 的 assert_text / assert_screenshot /
   baseline / run_all / gif）与原生驱动式测试用例（.openlumind/tests/）。
2. 将 test_flow 的默认用例目录从 .mrdayone/tests 收敛到 .openlumind/tests，
   并清理 XYt 非桌面提示中 \\x20 转义残留的原品牌。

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
        "Lp=_0x5de526(0x67c9)",
        "Lp='.openlumind/tests'",
    ),
    (
        "_0x206136=_0x605d87?'.mrdayone/tests/'+_0x605d87+_0x48a5b8(0x6ac5):'';",
        "_0x206136=_0x605d87?'.openlumind/tests/'+_0x605d87+_0x48a5b8(0x6ac5):'';",
    ),
    (
        r"\u4F1A\u5199\x20.mrdayone/tests\uFF09",
        r"\u4F1A\u5199\x20.openlumind/tests\uFF09",
    ),
    (
        r"[\u4E0D\u53EF\u7528]\x20test_flow\x20\u53EA\u80FD\u5728\x20Mr.\x20Day\x20One\x20\u684C\u9762\x20App\x20\u91CC\u7528",
        r"[\u4E0D\u53EF\u7528]\x20test_flow\x20\u53EA\u80FD\u5728\x20OpenLumind\x20\u684C\u9762\x20App\x20\u91CC\u7528",
    ),
    (
        "async function XYt(_0x276e6c){",
        "/*openlumind-testflow-v1*/async function XYt(_0x276e6c){return __olRunTestFlow(_0x276e6c,_0x488334,__olNativeTestFlow);}async function __olNativeTestFlow(_0x276e6c){",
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


def find_main_bundle(dist: Path) -> Path:
    assets = dist / "assets"
    matches = [p for p in sorted(assets.glob("main-*.js")) if "XYt(_0x276e6c)" in p.read_text(encoding="utf-8")]
    if len(matches) != 1:
        raise FileNotFoundError(f"expected 1 main-*.js with XYt in {assets}, found {len(matches)}")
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
        print("dist test_flow patches present:", bundle.name)
        return 0
    patched = patch(source)
    if patched != source:
        bundle.write_text(patched, encoding="utf-8")
    print("dist test_flow patches OK:", bundle.name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

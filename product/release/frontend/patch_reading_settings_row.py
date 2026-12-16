#!/usr/bin/env python3
"""Expose the appearance settings tab render so the reading-settings runtime row can mount.

系统设置 → 外观页由打包后的主界面脚本渲染。这里在「外观」页签的两个注册点
（真实面板渲染与设置搜索的离线索引构建）上包一层：先执行原渲染函数，再调用
`globalThis.__olReadingSettingsRow`（由 ol-preferences.js 提供），把「正文字号」
设置行补进外观页，使设置搜索与点击跳转都能发现它。
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))

OLD = "'appearance':zor,"
NEW = (
    "'appearance':async function(..._olArgs){await zor(..._olArgs);"
    "globalThis['__olReadingSettingsRow']?.(..._olArgs)},"
)
EXPECTED_COUNT = 2


def patch_main(source: str) -> str:
    if source.count(NEW) == EXPECTED_COUNT:
        return source
    count = source.count(OLD)
    if count != EXPECTED_COUNT:
        raise ValueError(f"reading-settings-row: expected {EXPECTED_COUNT} anchors, found {count}")
    out = source.replace(OLD, NEW)
    if out.count(NEW) != EXPECTED_COUNT:
        raise ValueError("reading-settings-row: unexpected replacement count")
    return out


def find_main(dist: Path | None = None) -> Path:
    assets = (dist or DIST) / "assets"
    mains = [p for p in sorted(assets.glob("main-*.js"))
             if "function dKt(" in p.read_text(encoding="utf-8", errors="ignore")]
    if len(mains) != 1:
        raise ValueError(f"expected 1 main bundle with dKt, found {len(mains)}")
    return mains[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    raw = os.environ.get("OPENLUMIND_DIST", "")
    dist = Path(raw).resolve() if raw else DIST
    main_path = find_main(dist)
    source = main_path.read_text(encoding="utf-8")
    patched = patch_main(source)

    if args.check:
        if source != patched:
            parser.error("reading-settings-row patch missing or stale")
        print(f"reading-settings-row verified: {main_path.name}")
    else:
        if source != patched:
            main_path.write_text(patched, encoding="utf-8")
        print(f"reading-settings-row patched: {main_path.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

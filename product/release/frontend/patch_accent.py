#!/usr/bin/env python3
"""把官方前端里硬编码的信息蓝 #1a73e8 换成主题强调色。

为什么需要这一步：`--accent` 只覆盖了走变量的那部分界面。设置面板、登录页、
思考卡片标题、焦点环等组件把 #1a73e8 直接写在属性值里（dist 里共 78 处），
只换变量会留下橘色主界面 + 蓝色按钮和焦点框的混搭。

替换规则：
  #1a73e8        -> var(--accent)
  #1a73e8RR     -> rgba(217,119,87,RR/255)   （带透明度的底色/光圈）
两套主题的 --accent 都是 #d97757，所以 8 位 hex 直接折成固定 rgba 即可，
不需要 color-mix（WKWebView 对它的支持不如 rgba 稳）。

--check 模式：只要还有 #1a73e8 残留就非零退出，给 prepare_dist.sh 做闸。
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ACCENT = "var(--accent)"
RGBA = "rgba(217,119,87,{:.3f})"
EIGHT = re.compile(r"#1a73e8([0-9a-fA-F]{2})(?=[\s,;)}!])", re.IGNORECASE)
SIX = re.compile(r"#1a73e8(?![0-9a-fA-F])", re.IGNORECASE)


def patch_text(text: str) -> tuple[str, int]:
    count = 0

    def eight(m: re.Match[str]) -> str:
        nonlocal count
        count += 1
        return RGBA.format(int(m.group(1), 16) / 255)

    text = EIGHT.sub(eight, text)
    text, n = SIX.subn(ACCENT, text)
    return text, count + n


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("assets", type=Path, help="dist/assets directory")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    files = sorted(args.assets.glob("*.css"))
    if not files:
        print(f"no css under {args.assets}", file=sys.stderr)
        return 2

    total = 0
    remaining = 0
    for path in files:
        text = path.read_text(encoding="utf-8")
        if args.check:
            left = len(EIGHT.findall(text)) + len(SIX.findall(text))
            if left:
                print(f"{path.name}: {left} hardcoded #1a73e8 left", file=sys.stderr)
                remaining += left
            continue
        new, n = patch_text(text)
        if n:
            path.write_text(new, encoding="utf-8")
            total += n

    if args.check:
        if remaining:
            return 1
        print("accent sweep OK: no hardcoded #1a73e8")
        return 0
    print(f"accent sweep: {total} occurrence(s) replaced")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

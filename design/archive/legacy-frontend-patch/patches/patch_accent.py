#!/usr/bin/env python3
"""把官方前端里硬编码的信息蓝 #1a73e8 换成主题强调色。

为什么需要这一步：`--accent` 只覆盖了走变量的那部分界面。设置面板、登录页、
思考卡片标题、焦点环等组件把 #1a73e8 直接写在属性值里（dist 里共 78 处），
只换变量会留下橘色主界面 + 蓝色按钮和焦点框的混搭。

替换规则（青绿主色，与 ui/material.css 的 --ol-action / --ol-cool 同系）：
  *.css: #1a73e8 -> var(--accent), #1a73e8RR -> rgba(0,116,96,RR/255)
  *.js:  #1a73e8 -> #007460,      #1a73e8RR -> rgba(0,116,96,RR/255)
（JS 内联 HTML/SVG 字面量同时覆盖，保证 0.14.32 所有 chunk 无 #1a73e8 蓝色残留）
8 位 hex 直接折成固定 rgba，不需要 color-mix（WKWebView 对它的支持不如 rgba 稳）。

--check 模式：CSS/JS 里还有 #1a73e8 残留，或还留有上一版暖橘 rgba(217,119,87,…) 残留，就非零退出。
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ACCENT = "var(--accent)"
ACCENT_HEX = "#007460"
RGBA = "rgba(0,116,96,{:.3f})"
EIGHT = re.compile(r"#1a73e8([0-9a-fA-F]{2})(?=[\s,;)}!\"'\\])", re.IGNORECASE)
SIX = re.compile(r"#1a73e8(?![0-9a-fA-F])", re.IGNORECASE)


def patch_text(text: str, accent: str = ACCENT) -> tuple[str, int]:
    count = 0

    def eight(m: re.Match[str]) -> str:
        nonlocal count
        count += 1
        return RGBA.format(int(m.group(1), 16) / 255)

    text = EIGHT.sub(eight, text)
    text, n = SIX.subn(accent, text)
    return text, count + n


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("assets", type=Path, help="dist/assets directory")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    css_files = sorted(args.assets.glob("*.css"))
    js_files = sorted(args.assets.glob("*.js"))
    if not css_files:
        print(f"no css under {args.assets}", file=sys.stderr)
        return 2

    targets = [(p, ACCENT) for p in css_files] + [(p, ACCENT_HEX) for p in js_files]
    total = 0
    remaining = 0
    for path, accent_val in targets:
        text = path.read_text(encoding="utf-8", errors="ignore")
        if args.check:
            left = len(EIGHT.findall(text)) + len(SIX.findall(text))
            # 旧的暖橘 rgba 来自上一版 patch_accent；#d97757 本身是合法 token（--ol-copper），只查 rgba 形式。
            stale = len(re.findall(r"rgba\(217,\s*119,\s*87,", text))
            if left or stale:
                print(f"{path.name}: {left} hardcoded #1a73e8 left, {stale} stale warm rgba", file=sys.stderr)
                remaining += left + stale
            continue
        new, n = patch_text(text, accent_val)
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

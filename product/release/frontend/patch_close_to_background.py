#!/usr/bin/env python3
"""把主窗口的关闭改成隐藏到后台，真正退出只留给菜单 Quit / Cmd+Q。

基线是固定快照里的压缩前端。它的 `onCloseRequested` 处理器先 preventDefault，
落盘，最后调用 `win.destroy()`。窗口一旦销毁，Tauri 就发 ExitRequested，run()
里的处理器给前端 3 秒后 process::exit(0)——用户点一下红绿灯 App 就没了。

Rust 侧在 on_window_event 里拦了主窗口的 CloseRequested 并 hide，但拦不住前端
自己主动 destroy，所以这里把主窗口那一次 destroy 换成 hide。

`CH` 是前端自己的 `?w=sub` 判断：副窗口仍要 destroy，让 Rust 的 Destroyed
分支按窗口收掉它拉起的 MCP 子进程；不区分的话，关副窗口会留下没人用的
node / uvx。非 macOS 也保持 destroy：Windows/Linux 没有托盘，隐藏后用户
没有任何入口能把窗口拿回来。

锚点精确到关闭回调的收尾，基线一改就拒绝打包，不静默退回「点关闭就退出」。

Usage:
  OPENLUMIND_DIST=... python3 patch_close_to_background.py
  OPENLUMIND_DIST=... python3 patch_close_to_background.py --check
"""
from __future__ import annotations

import glob
import os
import sys
from pathlib import Path

# 关闭回调的收尾。前面的 destroy() 分支会保留在 PATCHED 里，所以锚点必须带上
# 回调自己的 `});`，否则补丁会把自己的输出再当成一次未打补丁的输入。
# 主窗口隐藏走 Rust 自定义命令 `hide_main_window`，避免 macOS 原生全屏下前端直接
# 调 `window.hide()` 抢先 `orderOut:` 把用户留在纯黑 Fullscreen Space 中。
ANCHOR = "await _0x459792[_0x3a07e1(0x104a)]();});"
PATCHED = (
    "await (CH||!/Mac/.test(navigator.platform||'')"
    "?_0x459792[_0x3a07e1(0x104a)]():window.__TAURI_INTERNALS__.invoke('hide_main_window'));});"
)


def patch(source: str) -> str:
    """只改主窗口那一次 destroy；已打过补丁时验证完整内容。"""
    if PATCHED in source:
        if source.count(PATCHED) != 1:
            raise ValueError("close-to-background patch appears more than once")
        return source
    if source.count(ANCHOR) != 1:
        raise ValueError("expected exactly one main-window close handler")
    return source.replace(ANCHOR, PATCHED, 1)


def main() -> int:
    raw = os.environ.get("OPENLUMIND_DIST", "").strip()
    if not raw:
        print("OPENLUMIND_DIST is required", file=sys.stderr)
        return 2
    dist = Path(raw).resolve()
    files = [Path(p) for p in glob.glob(str(dist / "assets" / "main-*.js"))]
    if not files:
        print("no assets/main-*.js found", file=sys.stderr)
        return 2
    check = "--check" in sys.argv[1:]

    present = [f for f in files if PATCHED in f.read_text(encoding="utf-8")]
    if check:
        if len(present) != 1:
            print("close-to-background patch missing (run prepare_dist.sh)", file=sys.stderr)
            return 1
        text = present[0].read_text(encoding="utf-8")
        if text.count(PATCHED) != 1 or ANCHOR in text:
            print(f"{present[0].name}: close-to-background patch malformed", file=sys.stderr)
            return 1
        print("close-to-background patch present")
        return 0

    if len(present) > 1:
        print("close-to-background patch appears in more than one bundle", file=sys.stderr)
        return 1
    if present:
        print(f"{present[0].name}: close-to-background patch already present")
        return 0
    candidates = [f for f in files if ANCHOR in f.read_text(encoding="utf-8")]
    if len(candidates) != 1:
        print(
            f"expected exactly one main-*.js with the close handler anchor, "
            f"found {len(candidates)}; baseline changed — update patch_close_to_background.py",
            file=sys.stderr,
        )
        return 1
    path = candidates[0]
    text = path.read_text(encoding="utf-8")
    patched = patch(text)
    if patched == text:
        print(f"{path.name}: close-to-background patch already present")
        return 0
    path.write_text(patched, encoding="utf-8")
    print(f"{path.name}: main window close now hides to background")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Classify the release termtask startup wait (not_started) apart from lost executions.

正式包 0.14.32 的 run_in_terminal（termtask）在命令已写入仍存活的 PTY、但等了
约 18.5–20.9 秒仍无命令回显时，走 `APt(entry) === 'not_started'` 分支。该分支
正文明确说“这不是命令失败……终端还在启动，过一会儿用 terminal(action=read)
看”，返回对象却只有 `running: false, completed: false`。冻结宿主 runtime.js 把
`completed === false && !running` 一律当成执行失联并 revoke('RESULT_UNKNOWN')，
把会话锁进 reconcile。

这个补丁只在该分支的返回对象上补充明确的状态字段：

  * `termtaskStarting: _0xdd9d56`  — 仅 not_started 为 true（命令已写入、等待回显）；
  * `shellExited: !_0xdd9d56`      — 仅 shell_exited 为 true（真正的异常提前退出）；
  * `ok: false`                    — 既不是成功也不是有效验证证据。

runtime.js / decision.js / evidence.js 据此把 not_started 与 result==null、
shell_exited、非 not_started 的 completed===false 区分开：not_started 不再触发
RESULT_UNKNOWN，也不计入完成或验证证据；shell_exited 与非启动等待的未完成结果
仍按失联处理。

定位方式：只匹配固定快照 main-*.js 中 not_started/shell_exited 分支返回对象的
唯一锚点；缺失、重复或已存在部分标记时直接报错拒绝打包。幂等：重复 apply 只报
already patched；`--check` 在未打补丁或标记被篡改时失败。
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

MARK = "/*openlumind-termtask-start-v1*/"
BRANCH_ANCHOR = "if(_0x36b3f6==='not_started'||_0x36b3f6===_0x23fded(0x86b3)){"
OLD = (
    "'running':!(-0x24a6+0x24fb*-0x1+-0x19*-0x2f2),"
    "'completed':!_0xdd9d56,"
    "'exitCode':"
)
NEW = (
    "'running':!(-0x24a6+0x24fb*-0x1+-0x19*-0x2f2),"
    "'completed':!_0xdd9d56,"
    f"{MARK}'termtaskStarting':_0xdd9d56,"
    "'shellExited':!_0xdd9d56,"
    "'ok':false,"
    "'exitCode':"
)


def verify_text(source: str) -> None:
    """Fail closed unless the exact startup-wait classification patch is present once."""
    if source.count(BRANCH_ANCHOR) != 1:
        raise ValueError("termtask not_started branch anchor missing or duplicated")
    if source.count(MARK) != 1:
        raise ValueError("termtask startup classification marker missing or duplicated")
    if source.count(NEW) != 1:
        raise ValueError("termtask startup classification fields incomplete or duplicated")
    if OLD in source:
        raise ValueError("termtask startup classification patch is stale or partial")


def patch_text(source: str) -> str:
    if source.count(NEW) == 1 and OLD not in source:
        verify_text(source)
        return source
    if source.count(OLD) != 1:
        raise ValueError(
            f"termtask startup classification anchor mismatch: expected 1, found {source.count(OLD)}"
        )
    if MARK in source:
        raise ValueError("termtask startup classification marker present without complete fields")
    patched = source.replace(OLD, NEW, 1)
    verify_text(patched)
    return patched


def find_bundle(dist: Path) -> Path:
    assets = dist / "assets"
    candidates = []
    for path in sorted(assets.glob("main-*.js")):
        text = path.read_text(encoding="utf-8", errors="ignore")
        if NEW in text or OLD in text:
            candidates.append(path)
    if len(candidates) != 1:
        raise ValueError(
            "expected exactly one main bundle carrying the termtask not_started branch, "
            f"found {len(candidates)}"
        )
    return candidates[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    raw = os.environ.get("OPENLUMIND_DIST", "")
    if not raw:
        parser.error("OPENLUMIND_DIST is required")
    dist = Path(raw).resolve()
    bundle = find_bundle(dist)
    source = bundle.read_text(encoding="utf-8")
    patched = patch_text(source)
    if args.check:
        verify_text(source)
        if source != patched:
            raise ValueError("termtask startup classification patch is stale")
        print("termtask startup classification verified")
    else:
        if patched == source:
            print("termtask startup classification already patched")
        else:
            bundle.write_text(patched, encoding="utf-8")
            print("termtask startup classification applied")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

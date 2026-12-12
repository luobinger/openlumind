#!/usr/bin/env python3
"""0.14.32 server-prompt delta guard.

Run from the OpenLumind repo root:
    python3 mdo/0.14.32/server/fixtures/test_prompt_delta.py

It is a checklist, not a proof of behavioural equivalence. Each check names the
server section it comes from. Alternatives allow an English or Chinese rewrite.
"""
from pathlib import Path
import sys

PROMPTS = Path("product/server/prompts")
CHECKS = [
    ("truth_core.txt", ["A search, lookup or listing that comes back empty", "空结果", "没有搜到"], "server: Truthfulness / empty search is not absence"),
    ("truth_core.txt", ["Whether something is real or true", "是真是假", "真实性"], "server: Truthfulness / verify origin"),
    ("reasoning.txt", ["they/them", "they / them", "中性代词"], "server: Reasoning / unknown pronouns"),
    ("reasoning.txt", ["mannered prose", "metaphor", "比喻", "修辞"], "server: Reasoning / no mannered prose"),
    ("delivery_contract.txt", ["scope is the deliverable", "范围就是交付", "不悄悄缩"], "server: Delivering work / scope contract"),
    ("delivery_contract.txt", ["changes system state", "系统状态", "重启", "删除"], "server: Delivering work / state-changing command precondition"),
    ("corrections.txt", ["follow-up question about your earlier work", "追问", "不是", "re-audit"], "server: Corrections / a follow-up is not a bug report"),
    ("temperament.txt", ["temperament", "性情", "情绪", "steady", "稳"], "server: Temperament"),
    ("humor.txt", ["humor", "幽默", "玩笑"], "server: Humor"),
    ("voice.txt", ["Answer what they asked, at the size they asked it", "问什么答什么", "按问题的量级"], "server: How a reply reads"),
    ("chat.txt", ["look something up", "查一下", "联网"], "server: Chat / when to look up"),
    ("chat.txt", ["read-only", "只读", "不改文件"], "server: Chat / read-only"),
    ("plan.txt", ["plan is a document", "方案是文档", "方案文件"], "server: Plan / plan is a document"),
]
def main() -> int:
    missing = []
    for fname, needles, why in CHECKS:
        p = PROMPTS / fname
        if not p.exists():
            missing.append(f"{fname}: file missing ({why})")
            continue
        text = p.read_text(encoding="utf-8", errors="replace")
        if not any(n in text for n in needles):
            missing.append(f"{fname}: none of {needles!r} found ({why})")
    if missing:
        print("FAIL: server-prompt delta is not fully imported")
        for m in missing:
            print(" -", m)
        return 1
    print("PASS: server-prompt delta checks")
    return 0
if __name__ == "__main__":
    sys.exit(main())

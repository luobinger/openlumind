#!/usr/bin/env python3
"""为发布前端（main-DJf8tMan.js）接入 REA 两条最小 MCP 钩子：
1. annotation-gated 按 ToolAnnotations 分级审批（仅接管 __michael.approve === 'annotation-gated'）；
2. discover_tools 同轮即时重发现（绕过 10s 冷却地板 Uqn，避免 hot-cold 同轮调用新工具撞 -32602）。

所有锚点均精确唯一匹配固定快照，基线变化或锚点漂移时立刻报错拒绝打包。

Usage:
  OPENLUMIND_DIST=... python3 patch_rea_mcp_hooks.py
  OPENLUMIND_DIST=... python3 patch_rea_mcp_hooks.py --check
"""
from __future__ import annotations

import glob
import os
import sys
from pathlib import Path

ANCHOR_APPROVE = (
    "'autoApprove':_0xdd0ba4,'root':_0x1da7f3,"
    "'descBody':u0n(_0x4d4456['description']||_0x4d4456[_0x2fd782(0x2da1)]),"
    "'readOnlyBy':_0x4d4456[_0x2fd782(0x26bf)]?.['readOnlyHint']==="
)
PATCHED_APPROVE = (
    "'autoApprove':(window.__OL_REA_MODULE__"
    "?window.__OL_REA_MODULE__.computeToolAutoApprove(_0x9aa8b1,_0x4d4456,_0xdd0ba4)"
    ":_0xdd0ba4),'root':_0x1da7f3,"
    "'descBody':u0n(_0x4d4456['description']||_0x4d4456[_0x2fd782(0x2da1)]),"
    "'readOnlyBy':_0x4d4456[_0x2fd782(0x26bf)]?.['readOnlyHint']==="
)

ANCHOR_KQN = (
    "async function Kqn(_0x2fe737,_0x49b507,_0x68c031){"
    "const _0x473a6a=_0x5de526;"
    "let _0x5bd276=Gqn(_0x49b507+'\\x00'+_0x2fe737);"
    "if(_0x5bd276[_0x473a6a(0x71aa)]||!_0x5bd276[_0x473a6a(0x73e3)]"
    "&&Date[_0x473a6a(0x402c)]()-_0x5bd276['at']<Uqn)"
)
PATCHED_KQN = (
    "async function Kqn(_0x2fe737,_0x49b507,_0x68c031,__olReaOpts){"
    "const _0x473a6a=_0x5de526;"
    "let _0x5bd276=Gqn(_0x49b507+'\\x00'+_0x2fe737);"
    "if(_0x5bd276[_0x473a6a(0x71aa)]||!(__olReaOpts&&__olReaOpts.bypassFloor)"
    "&&!_0x5bd276[_0x473a6a(0x73e3)]&&Date[_0x473a6a(0x402c)]()-_0x5bd276['at']<Uqn)"
)

ANCHOR_DISCOVER = (
    "let _0xd6017d=_0x450629(_0x41fae2),"
    "_0x1af441=!!(_0x41fae2&&typeof _0x41fae2==_0x67d4ee(0x8660)"
    "&&(_0x41fae2[_0x67d4ee(0x259c)]===!(0x2096+0x944+-0x29da)"
    "||_0x41fae2['is_error']===!(-0x1d2*-0x13+0x1c27+0x1*-0x3ebd))),_0x4268dc=["
)
DISCOVER_HOOK_PREFIX = (
    "/*ol-rea-discover-sync*/"
    "if(_0x5df7fb&&_0x5df7fb['tool']==='discover_tools'"
    "&&!(_0x41fae2&&(_0x41fae2['isError']===true||_0x41fae2['is_error']===true))){"
    "try{await Kqn(_0x5df7fb['server'],_0x5df7fb['mcpRoot']||'',null,{bypassFloor:true});}catch{}}"
)
PATCHED_DISCOVER = DISCOVER_HOOK_PREFIX + ANCHOR_DISCOVER

ANCHOR_FORCE_ASK = (
    "let _0x37939b=_0x583d62[_0x41a47a(0x5e3c)]===_0x41a47a(0x22c9)"
    "||_0x54e9c8===_0x41a47a(0x2f15)&&(BUn(_0x583d62)||_0x2a7985||_0x2e504d==='ask')"
    "||_0x3dc3ae||_0x56562d==='ask',"
)
# OpenLumind 默认全局权限模式为 auto（_0x54e9c8 !== 'approve'），仅把 mcpAutoApprove 置 false
# 只会跳过提前放行，最终仍会因 mode!=='approve' 被放行。这里对 rea 非自动放行工具强制置 mustAsk=true，
# 使 REA 卡片的「高风险操作每次确认」在默认 auto 模式下依然生效；静态分析工具在前一步因 mcpAutoApprove=true 已放行。
PATCHED_FORCE_ASK = (
    "let _0x37939b=_0x583d62[_0x41a47a(0x5e3c)]===_0x41a47a(0x22c9)"
    "||_0x54e9c8===_0x41a47a(0x2f15)&&(BUn(_0x583d62)||_0x2a7985||_0x2e504d==='ask')"
    "||_0x3dc3ae||_0x56562d==='ask'"
    "||!!(_0x583d62&&_0x583d62['type']==='mcp'&&_0x583d62['server']==='rea'&&!_0x583d62['mcpAutoApprove']),"
)

ANCHOR_RUN_SYNC = (
    "let _0x2a58de=await e3({'config':_0x2e5733,'messages':_0x2b3698,'toolSchemas':_0xa3afe6,"
)
# Kqn 就地重发现只更新了全局 X0(_mcpToolCache) 与 Z0(_mcpToolMap)，而当前 Agent 轮次
# 的 run.mcpToolMap / run._toolRegistry / toolSchemas(_0xa3afe6) 是开局拍的快照。
# 若不把新解锁的 mcp__rea__* 工具在下一跳 LLM 调用前同步进当前 run 与工具窗口，
# 模型只能从文本里盲猜名字（如少打下划线猜成 mcp_rea_inspect_artifact），进而报「未知工具」。
RUN_SYNC_PREFIX = (
    "/*ol-rea-sync-run-tools*/"
    "try{if(Array.isArray(X0)&&Z0 instanceof Map&&_0x45cf23&&Array.isArray(_0xa3afe6)){"
    "let __olLoaded=new Set(_0xa3afe6.map(__s=>String(__s&&__s.function&&__s.function.name||'')).filter(Boolean));"
    "let __olAdds=[];"
    "for(let __olS of X0){"
    "let __olN=String(__olS&&__olS.function&&__olS.function.name||'');"
    "if(!__olN.startsWith('mcp__rea__'))continue;"
    "if(!(_0x45cf23['mcpToolMap'] instanceof Map))_0x45cf23['mcpToolMap']=new Map();"
    "if(Z0.has(__olN))_0x45cf23['mcpToolMap'].set(__olN,Z0.get(__olN));"
    "if(_0x45cf23['_toolRegistry'] instanceof Map)_0x45cf23['_toolRegistry'].set(__olN,__olS);"
    "if(Array.isArray(_0x45cf23['mcpToolCache'])&&!_0x45cf23['mcpToolCache'].some(__x=>__x&&__x.function&&__x.function.name===__olN))_0x45cf23['mcpToolCache'].push(__olS);"
    "if(!__olLoaded.has(__olN)){__olAdds.push(__olS);__olLoaded.add(__olN);}"
    "}"
    "if(__olAdds.length)UE(_0xa3afe6,__olAdds,_0x45cf23['_toolCoreNames']);"
    "}}catch{}"
)
PATCHED_RUN_SYNC = RUN_SYNC_PREFIX + ANCHOR_RUN_SYNC

RULES = (
    ("annotation-gated-approve", ANCHOR_APPROVE, PATCHED_APPROVE),
    ("kqn-bypass-floor", ANCHOR_KQN, PATCHED_KQN),
    ("discover-tools-sync", ANCHOR_DISCOVER, PATCHED_DISCOVER),
    ("rea-force-must-ask", ANCHOR_FORCE_ASK, PATCHED_FORCE_ASK),
    ("run-sync-rea-tools", ANCHOR_RUN_SYNC, PATCHED_RUN_SYNC),
)


def is_patched(source: str) -> bool:
    return all(source.count(patched) == 1 for _, _, patched in RULES)


def patch(source: str) -> str:
    """幂等应用全部 3 条补丁；任一锚点缺失或重复即抛错拒绝。"""
    out = source
    for name, anchor, patched in RULES:
        if patched in out:
            if out.count(patched) != 1:
                raise ValueError(f"rea mcp hook '{name}' appears more than once")
            continue
        cnt = out.count(anchor)
        if cnt != 1:
            raise ValueError(f"expected exactly 1 anchor for '{name}', found {cnt}")
        out = out.replace(anchor, patched, 1)
    return out


def verify_patched(source: str) -> None:
    for name, anchor, patched in RULES:
        if source.count(patched) != 1:
            raise ValueError(f"rea mcp hook '{name}' missing or duplicated")
        # 注意 DISCOVER_HOOK_PREFIX + ANCHOR_DISCOVER 包含原串，只对替换类锚点校验原串已消失。
        if anchor not in patched and anchor in source:
            raise ValueError(f"unpatched anchor remains for '{name}'")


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

    if check:
        matched = [f for f in files if is_patched(f.read_text(encoding="utf-8"))]
        if len(matched) != 1:
            print("rea mcp hooks missing in shipped dist (run prepare_dist.sh)", file=sys.stderr)
            return 1
        verify_patched(matched[0].read_text(encoding="utf-8"))
        print("rea mcp hooks present:", matched[0].name)
        return 0

    candidates = [
        f
        for f in files
        if (ANCHOR_APPROVE in f.read_text(encoding="utf-8"))
        or (PATCHED_APPROVE in f.read_text(encoding="utf-8"))
    ]
    if len(candidates) != 1:
        print(
            f"expected exactly 1 main-*.js matching REA MCP hook target, found {len(candidates)}",
            file=sys.stderr,
        )
        return 1
    target = candidates[0]
    before = target.read_text(encoding="utf-8")
    after = patch(before)
    verify_patched(after)
    if after != before:
        target.write_text(after, encoding="utf-8")
        print(f"{target.name}: REA MCP hooks applied (approve + discover_tools immediate sync)")
    else:
        print(f"{target.name}: REA MCP hooks already present")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

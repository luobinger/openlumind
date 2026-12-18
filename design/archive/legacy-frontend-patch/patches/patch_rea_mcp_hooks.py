#!/usr/bin/env python3
"""为发布前端（main-CGE5mEQB.js）接入 REA 最小 MCP 钩子：
1. annotation-gated 按 ToolAnnotations 分级审批（仅接管 __michael.approve === 'annotation-gated'）；
2. discover_tools 同轮即时重发现（绕过 10s 冷却地板 d3n，避免 hot-cold 同轮调用新工具撞 -32602）。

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
    "'autoApprove':_0xc4e61b,'root':_0x338ce7,"
    "'descBody':Atr(_0x1fd39d[_0x1bba01(0x78d8)]||_0x1fd39d[_0x1bba01(0x79c1)]),"
    "'readOnlyBy':_0x1fd39d[_0x1bba01(0x158e)]?.['readOnlyHint']==="
)
PATCHED_APPROVE = (
    "'autoApprove':(window.__OL_REA_MODULE__"
    "?window.__OL_REA_MODULE__.computeToolAutoApprove(_0x252661,_0x1fd39d,_0xc4e61b)"
    ":_0xc4e61b),'root':_0x338ce7,"
    "'descBody':Atr(_0x1fd39d[_0x1bba01(0x78d8)]||_0x1fd39d[_0x1bba01(0x79c1)]),"
    "'readOnlyBy':_0x1fd39d[_0x1bba01(0x158e)]?.['readOnlyHint']==="
)

ANCHOR_KQN = (
    "async function m3n(_0x4d9910,_0x4d737b,_0x47ac69){"
    "const _0x3a057f=_0x19bce0;"
    "let _0x468012=p3n(_0x4d737b+'\\x00'+_0x4d9910);"
    "if(_0x468012[_0x3a057f(0x8411)]||!_0x468012[_0x3a057f(0x88c)]"
    "&&Date[_0x3a057f(0x10b0)]()-_0x468012['at']<d3n)"
)
PATCHED_KQN = (
    "async function m3n(_0x4d9910,_0x4d737b,_0x47ac69,__olReaOpts){"
    "const _0x3a057f=_0x19bce0;"
    "let _0x468012=p3n(_0x4d737b+'\\x00'+_0x4d9910);"
    "if(_0x468012[_0x3a057f(0x8411)]||!(__olReaOpts&&__olReaOpts.bypassFloor)"
    "&&!_0x468012[_0x3a057f(0x88c)]&&Date[_0x3a057f(0x10b0)]()-_0x468012['at']<d3n)"
)

ANCHOR_DISCOVER = (
    "let _0x1917b3=_0x45a781(_0x157fdd),"
    "_0x20313b=!!(_0x157fdd&&typeof _0x157fdd==_0x51b83e(0x6371)"
    "&&(_0x157fdd[_0x51b83e(0x3b11)]===!(-0x851+-0x6*0x3c7+-0x7*-0x46d)"
    "||_0x157fdd['is_error']===!(-0x10e1+0x164*-0x7+0x3*0x8df))),_0x3f5d6a=["
)
DISCOVER_HOOK_PREFIX = (
    "/*ol-rea-discover-sync*/"
    "if(_0x17e9d1&&_0x17e9d1['tool']==='discover_tools'"
    "&&!(_0x157fdd&&(_0x157fdd['isError']===true||_0x157fdd['is_error']===true))){"
    "try{await m3n(_0x17e9d1['server'],_0x17e9d1['mcpRoot']||'',null,{bypassFloor:true});}catch{}}"
)
PATCHED_DISCOVER = DISCOVER_HOOK_PREFIX + ANCHOR_DISCOVER

ANCHOR_FORCE_ASK = (
    "let _0x59e311=_0x51f828[_0x577a8(0x5d60)]===_0x577a8(0x26ad)"
    "||_0x26704c==='approve'&&(m1n(_0x51f828)||_0x1bbbf0||_0x252d06===_0x577a8(0x26ad))"
    "||_0xa691ed||_0x3ed023===_0x577a8(0x26ad),"
)
# OpenLumind 默认全局权限模式为 auto（_0x26704c !== 'approve'），仅把 mcpAutoApprove 置 false
# 只会跳过提前放行，最终仍会因 mode!=='approve' 被放行。这里对 rea 非自动放行工具强制置 mustAsk=true，
# 使 REA 卡片的「高风险操作每次确认」在默认 auto 模式下依然生效；静态分析工具在前一步因 mcpAutoApprove=true 已放行。
PATCHED_FORCE_ASK = (
    "let _0x59e311=_0x51f828[_0x577a8(0x5d60)]===_0x577a8(0x26ad)"
    "||_0x26704c==='approve'&&(m1n(_0x51f828)||_0x1bbbf0||_0x252d06===_0x577a8(0x26ad))"
    "||_0xa691ed||_0x3ed023===_0x577a8(0x26ad)"
    "||!!(_0x51f828&&_0x51f828['type']==='mcp'&&_0x51f828['server']==='rea'&&!_0x51f828['mcpAutoApprove']),"
)

ANCHOR_RUN_SYNC = (
    "let _0x1ca2f4=await G4({'config':_0x1fa70f,'messages':_0x2e9480,'toolSchemas':_0x57d473,"
)
# m3n 就地重发现只更新了全局 L0(_mcpToolCache) 与 R0(_mcpToolMap)，而当前 Agent 轮次
# 的 run.mcpToolMap / run._toolRegistry / toolSchemas(_0x57d473) 是开局拍的快照。
# 若不把新解锁的 mcp__rea__* 工具在下一跳 LLM 调用前同步进当前 run 与工具窗口，
# 模型只能从文本里盲猜名字（如少打下划线猜成 mcp_rea_inspect_artifact），进而报「未知工具」。
RUN_SYNC_PREFIX = (
    "/*ol-rea-sync-run-tools*/"
    "try{if(Array.isArray(L0)&&R0 instanceof Map&&_0xbfa675&&Array.isArray(_0x57d473)){"
    "let __olLoaded=new Set(_0x57d473.map(__s=>String(__s&&__s.function&&__s.function.name||'')).filter(Boolean));"
    "let __olAdds=[];"
    "for(let __olS of L0){"
    "let __olN=String(__olS&&__olS.function&&__olS.function.name||'');"
    "if(!__olN.startsWith('mcp__rea__'))continue;"
    "if(!(_0xbfa675['mcpToolMap'] instanceof Map))_0xbfa675['mcpToolMap']=new Map();"
    "if(R0.has(__olN))_0xbfa675['mcpToolMap'].set(__olN,R0.get(__olN));"
    "if(_0xbfa675['_toolRegistry'] instanceof Map)_0xbfa675['_toolRegistry'].set(__olN,__olS);"
    "if(Array.isArray(_0xbfa675['mcpToolCache'])&&!_0xbfa675['mcpToolCache'].some(__x=>__x&&__x.function&&__x.function.name===__olN))_0xbfa675['mcpToolCache'].push(__olS);"
    "if(!__olLoaded.has(__olN)){__olAdds.push(__olS);__olLoaded.add(__olN);}"
    "}"
    "if(__olAdds.length)ZT(_0x57d473,__olAdds,_0xbfa675['_toolCoreNames']);"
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

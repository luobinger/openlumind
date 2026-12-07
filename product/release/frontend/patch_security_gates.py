#!/usr/bin/env python3
"""为发布前端（main-*.js）固化五项安全门禁补丁：
1. I-1：外部数据标记 FZn 改为 fail-closed（除显式本地可信确认类型外一律打〔外部数据〕）；
2. T-0：F0(_autoAllowSandboxEscape) 默认关闭静默逃逸（仅显式 '1' 时放行）；
3. G-1：dangerous === true 不受 auto 模式影响，默认模式下同样必须弹窗确认；
4. T-2/T-3：透传 sandboxBroken、禁止沙箱申请失败走逃逸重跑，并在 sandboxBroken / sandbox==='none' 时提示用户；
5. T-1：termOpen 支持透传 sandbox 显式标记。

所有锚点均精确唯一匹配固定快照，基线变化或锚点漂移时立刻报错拒绝打包。

Usage:
  OPENLUMIND_DIST=... python3 patch_security_gates.py
  OPENLUMIND_DIST=... python3 patch_security_gates.py --check
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

ANCHOR_FZN = (
    "var NZn='\\u3014\\u5916\\u90E8\\u6570\\u636E\\u3015',"
    "PZn=new Set(_0x5de526(0x6ffb)['split']('.'));"
    "function FZn(_0x1a9dc9){const _0x37d523=_0x5de526;"
    "let _0x3e6aba=String(_0x1a9dc9||'');"
    "return PZn[_0x37d523(0x57df)](_0x3e6aba)||_0x3e6aba['endsWith'](_0x37d523(0x2d67));}"
)
PATCHED_FZN = (
    "var NZn='\\u3014\\u5916\\u90E8\\u6570\\u636E\\u3015',"
    "PZn=new Set(_0x5de526(0x6ffb)['split']('.'));"
    "const __olTrustedLocalTypes=new Set(['write','edit','multiedit','delete','move',"
    "'mkdir','copy','format','plan','think','askuser','saveskill','createproject',"
    "'worktree','memory','guide','current_time','search_tools','designboard','genimage',"
    "'office_write','office_edit','termlist','termstop','demostart','demostop',"
    "'vizcompare','screenshot']);"
    "function FZn(_0x1a9dc9){const _0x37d523=_0x5de526;"
    "let _0x3e6aba=String(_0x1a9dc9||'').trim();"
    "if(!_0x3e6aba)return false;"
    "if(PZn[_0x37d523(0x57df)](_0x3e6aba)||_0x3e6aba['endsWith'](_0x37d523(0x2d67)))return true;"
    "return !__olTrustedLocalTypes.has(_0x3e6aba);}"
)

ANCHOR_F0 = (
    "function F0(_0x291521=null){const _0x215e30=_0x5de526;"
    "if(_0x291521?.[_0x215e30(0x44ec)]?.[_0x215e30(0x2d12)])return!(-0x40*-0x23+0x5*-0x73f+0x1b7c);"
    "try{return localStorage[_0x215e30(0x428c)]('michael-ide.autoAllowSandbox')!=='0';}"
    "catch{return!(0x21*0x1f+0xeb7+-0x12b6);}}"
)
PATCHED_F0 = (
    "function F0(_0x291521=null){const _0x215e30=_0x5de526;"
    "if(_0x291521?.[_0x215e30(0x44ec)]?.[_0x215e30(0x2d12)])return false;"
    "try{return localStorage[_0x215e30(0x428c)]('openlumind.autoAllowSandbox')==='1'"
    "||localStorage[_0x215e30(0x428c)]('michael-ide.autoAllowSandbox')==='1';}"
    "catch{return false;}}"
)

# patch_rea_mcp_hooks.py 检查 PATCHED_FORCE_ASK 的字面完整性，因此不改 let _0x37939b=... 本身，
# 而是在紧随其后的 vje 参数与分支处将 dangerous(_0x2a7985) 强制并入 mustAsk(_0x37939b)。
ANCHOR_MUST_ASK_VJE = "'mustAsk':_0x37939b,'sessionApproved':x1,"
PATCHED_MUST_ASK_VJE = "'mustAsk':(_0x37939b||(_0x2a7985&&_0x54e9c8!=='full')),'sessionApproved':x1,"

ANCHOR_MUST_ASK_ASSIGN = "if(_0x2c60ef!==void(-0x11c0+0x255b+-0x139b))return _0x2c60ef;"
PATCHED_MUST_ASK_ASSIGN = "if(_0x2c60ef!==void(-0x11c0+0x255b+-0x139b))return _0x2c60ef;if(_0x2a7985&&_0x54e9c8!=='full')_0x37939b=true;"

ANCHOR_ESCAPE_GUARD = (
    "let _0x370211=_0x45027b[_0x38a6f7(0x611b)],"
    "_0x532485=_0x370211?.[_0x38a6f7(0x59ed)]&&!_0x370211?.[_0x38a6f7(0x5be9)]"
    "&&!ec(localStorage)&&!_0x20b0ab['requireSandbox'],"
)
PATCHED_ESCAPE_GUARD = (
    "let _0x370211=_0x45027b[_0x38a6f7(0x611b)],"
    "_0x532485=_0x370211?.[_0x38a6f7(0x59ed)]&&!_0x370211?.['sandboxBroken']&&!_0x370211?.[_0x38a6f7(0x5be9)]"
    "&&!ec(localStorage)&&!_0x20b0ab['requireSandbox'],"
)

ANCHOR_RESULT_PACK = (
    "'sandboxDenied':_0x370211?.[_0x38a6f7(0x59ed)]===!(0xf*0x281+-0x8e*0x26+-0x1*0x107b),"
)
PATCHED_RESULT_PACK = (
    "'sandboxDenied':_0x370211?.[_0x38a6f7(0x59ed)]===!(0xf*0x281+-0x8e*0x26+-0x1*0x107b),"
    "'sandboxBroken':_0x370211?.['sandboxBroken']===true,"
)

ANCHOR_SANDBOX_WARN = (
    "'exitTrace':_0x370211?.[_0x38a6f7(0x3a55)]||null,'outputCut':_0x370211?.[_0x38a6f7(0x7286)]||null},"
)
PATCHED_SANDBOX_WARN = (
    "'exitTrace':_0x370211?.[_0x38a6f7(0x3a55)]||null,'outputCut':_0x370211?.[_0x38a6f7(0x7286)]||null},"
    "((()=>{try{if(_0x5d0c71['sandboxBroken']&&!globalThis.__olSandboxBrokenWarned){"
    "globalThis.__olSandboxBrokenWarned=true;$('⚠️ 系统沙箱初始化失败，命令未能受沙箱保护',{'duration':6000});}"
    "else if(J&&_0x5d0c71['sandbox']==='none'&&!_0x5d0c71['sandboxRerun']&&!globalThis.__olSandboxNoneWarned){"
    "globalThis.__olSandboxNoneWarned=true;$('⚠️ 当前环境沙箱不可用，命令将在无沙箱下运行',{'duration':5000});}}catch{}})()),"
)

ANCHOR_SANDBOX_BROKEN_MSG = (
    ":_0x470a49[_0x28180c(0x59ed)]&&(_0x410b23='[SANDBOX_DENIED]"
)
PATCHED_SANDBOX_BROKEN_MSG = (
    ":_0x470a49['sandboxBroken']?(_0x410b23='[SANDBOX_BROKEN] 系统沙箱申请失败（'+_0x470a49[_0x28180c(0x365f)]+'），未进入沙箱保护；请检查运行环境。\\n'+_0x410b23)"
    ":_0x470a49[_0x28180c(0x59ed)]&&(_0x410b23='[SANDBOX_DENIED]"
)

ANCHOR_TERM_OPEN = (
    "'coalesceMs':jvt()||null,'onEvent':_0xcad1e9}"
)
PATCHED_TERM_OPEN = (
    "'coalesceMs':jvt()||null,'sandbox':_0x213984['sandbox']??null,'onEvent':_0xcad1e9}"
)

ANCHOR_PTY_SANDBOX_EVENT = (
    ":_0x288d9f[_0x1666cf(0x5625)]==='exit'&&(_0x48e939[_0x1666cf(0x63ed)]=Date['now']()"
)
PATCHED_PTY_SANDBOX_EVENT = (
    ":_0x288d9f[_0x1666cf(0x5625)]==='sandbox'?("
    "_0x48e939['sandbox']=_0x288d9f['sandbox']||'none',"
    "_0x48e939['sandboxRequested']=!!_0x288d9f['requested'],"
    "_0x48e939['sandboxBroken']=!!_0x288d9f['sandboxBroken'],"
    "((_0x48e939['sandboxBroken']||(_0x48e939['sandboxRequested']&&_0x48e939['sandbox']==='none'))&&("
    "u9(),"
    "!globalThis.__olPtySandboxWarned&&(globalThis.__olPtySandboxWarned=true,"
    "$(_0x48e939['sandboxBroken']?'⚠️ 终端沙箱启动异常，未能受沙箱保护':'⚠️ 当前环境终端沙箱不可用，命令将在无沙箱下运行',{'duration':6000})))))"
    ":_0x288d9f[_0x1666cf(0x5625)]==='exit'&&(_0x48e939[_0x1666cf(0x63ed)]=Date['now']()"
)

ANCHOR_P9_SANDBOX_OPT = (
    "'meta':_0x195c51[_0x11d290(0x5df4)]?fgn(_0x195c51[_0x11d290(0x5df4)]):null,"
    "'shell':_0x195c51['shell']||void(-0x7*0x44d+0x62*0x57+-0x333),"
)
PATCHED_P9_SANDBOX_OPT = (
    "'meta':_0x195c51[_0x11d290(0x5df4)]?fgn(_0x195c51[_0x11d290(0x5df4)]):null,"
    "'sandbox':_0x195c51['sandbox']??null,"
    "'shell':_0x195c51['shell']||void(-0x7*0x44d+0x62*0x57+-0x333),"
)

ANCHOR_TASK_TERM_SANDBOX = (
    "let _0x1cf681=await p9(_0x2c33c4,_0x38849b,{'shell':_0x47d195,'meta':{'agentCreated':!(-0x116a+-0x1bbc+0x2d26),'taskCommand':_0x55ff31},"
)
PATCHED_TASK_TERM_SANDBOX = (
    "let _0x1cf681=await p9(_0x2c33c4,_0x38849b,{'sandbox':true,'shell':_0x47d195,'meta':{'agentCreated':!(-0x116a+-0x1bbc+0x2d26),'taskCommand':_0x55ff31},"
)

ANCHOR_TERM_TAB_LABEL = (
    "_0x1b3709[_0x14a79c(0x3309)](_0x14a79c(0x5623))[_0x14a79c(0x217)]=_0x344319[_0x14a79c(0x56d3)],"
)
PATCHED_TERM_TAB_LABEL = (
    "_0x1b3709[_0x14a79c(0x3309)](_0x14a79c(0x5623))[_0x14a79c(0x217)]=_0x344319[_0x14a79c(0x56d3)]"
    "+(_0x344319['sandboxBroken']?' [沙箱异常]':(_0x344319['sandboxRequested']&&_0x344319['sandbox']==='none'?' [无沙箱]':'')),"
)

ANCHOR_TERMTASK_RESULT = (
    "{'type':'termtask','path':_0x34c487,'command':_0x5b636b,"
    "'cwd':_0x1b0056[_0x28180c(0x70c0)]['cwd']||_0x30fb45||'',"
    "'devServerUrl':_0x4bec3d,'running':!_0x1ce49a,'completed':_0x1ce49a,"
    "'exitCode':_0x1ce49a?PO(_0x1b0056[_0x28180c(0x70c0)]['exitCode']):null,"
    "'stdout':_0x18ea89,'stderr':'','content':_0x534035+"
)
PATCHED_TERMTASK_RESULT = (
    "{'type':'termtask','path':_0x34c487,'command':_0x5b636b,"
    "'cwd':_0x1b0056[_0x28180c(0x70c0)]['cwd']||_0x30fb45||'',"
    "'sandbox':_0x1b0056['entry']?.['sandbox']||'none',"
    "'sandboxBroken':_0x1b0056['entry']?.['sandboxBroken']===true,"
    "'devServerUrl':_0x4bec3d,'running':!_0x1ce49a,'completed':_0x1ce49a,"
    "'exitCode':_0x1ce49a?PO(_0x1b0056[_0x28180c(0x70c0)]['exitCode']):null,"
    "'stdout':_0x18ea89,'stderr':'','content':"
    "(_0x1b0056['entry']?.['sandboxBroken']?'[SANDBOX_BROKEN] 终端沙箱初始化异常，命令未能受沙箱保护。\\n':"
    "(_0x1b0056['entry']?.['sandboxRequested']&&(_0x1b0056['entry']?.['sandbox']||'none')==='none'?"
    "'[SANDBOX_NONE] 当前环境沙箱不可用，该终端在无沙箱保护下运行。\\n':''))+_0x534035+"
)

RULES = (
    ("external-data-fail-closed", ANCHOR_FZN, PATCHED_FZN),
    ("sandbox-escape-default-off", ANCHOR_F0, PATCHED_F0),
    ("dangerous-always-ask-vje", ANCHOR_MUST_ASK_VJE, PATCHED_MUST_ASK_VJE),
    ("dangerous-always-ask-in-auto", ANCHOR_MUST_ASK_ASSIGN, PATCHED_MUST_ASK_ASSIGN),
    ("sandbox-broken-skip-escape", ANCHOR_ESCAPE_GUARD, PATCHED_ESCAPE_GUARD),
    ("sandbox-broken-result-pack", ANCHOR_RESULT_PACK, PATCHED_RESULT_PACK),
    ("sandbox-none-or-broken-warn", ANCHOR_SANDBOX_WARN, PATCHED_SANDBOX_WARN),
    ("sandbox-broken-model-msg", ANCHOR_SANDBOX_BROKEN_MSG, PATCHED_SANDBOX_BROKEN_MSG),
    ("term-open-sandbox-param", ANCHOR_TERM_OPEN, PATCHED_TERM_OPEN),
    ("pty-sandbox-event", ANCHOR_PTY_SANDBOX_EVENT, PATCHED_PTY_SANDBOX_EVENT),
    ("pty-p9-sandbox-opt", ANCHOR_P9_SANDBOX_OPT, PATCHED_P9_SANDBOX_OPT),
    ("pty-task-sandbox-true", ANCHOR_TASK_TERM_SANDBOX, PATCHED_TASK_TERM_SANDBOX),
    ("pty-tab-sandbox-label", ANCHOR_TERM_TAB_LABEL, PATCHED_TERM_TAB_LABEL),
    ("pty-termtask-sandbox-result", ANCHOR_TERMTASK_RESULT, PATCHED_TERMTASK_RESULT),
)


def is_patched(source: str) -> bool:
    return all(source.count(patched) == 1 for _, _, patched in RULES)


def patch(source: str) -> str:
    """幂等应用全部安全门禁补丁；任一锚点缺失或重复即抛错拒绝。"""
    out = source
    for name, anchor, patched in RULES:
        if patched in out:
            if out.count(patched) != 1:
                raise ValueError(f"security gate patch '{name}' appears more than once")
            continue
        hits = out.count(anchor)
        if hits != 1:
            raise ValueError(f"security gate anchor '{name}' expected 1 match, got {hits}")
        out = out.replace(anchor, patched, 1)
    return out


def verify_patched(source: str) -> None:
    for name, _, patched in RULES:
        hits = source.count(patched)
        if hits != 1:
            raise ValueError(f"security gate patch '{name}' missing or duplicated (count={hits})")


def find_main_bundle(dist: Path) -> Path:
    candidates = [
        p for p in (dist / "assets").glob("main-*.js")
        if "function FZn(" in p.read_text(encoding="utf-8", errors="ignore")
    ]
    if len(candidates) != 1:
        raise RuntimeError(f"expected 1 main-*.js in {dist / 'assets'}, found {len(candidates)}")
    return candidates[0]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    dist = Path(os.environ.get("OPENLUMIND_DIST", root / "app/dist"))
    bundle = find_main_bundle(dist)
    src = bundle.read_text(encoding="utf-8")
    if args.check:
        verify_patched(src)
        print("OpenLumind security gates OK (check):", bundle.name)
        return
    out = patch(src)
    if out != src:
        bundle.write_text(out, encoding="utf-8")
    verify_patched(out)
    print("OpenLumind security gates OK (applied):", bundle.name)


if __name__ == "__main__":
    main()

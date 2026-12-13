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

HEALTH_IMPORT = "import { runWithHealing as __olRunWithHealing, includeAdvisor as __olIncludeAdvisor } from './ol_model_dialog.js';\n"

ANCHOR_FZN = (
    "var $5n='\\u3014\\u5916\\u90E8\\u6570\\u636E\\u3015',"
    "e7n=new Set(_0x19bce0(0x6bc5)['split']('.'));"
    "function t7n(_0x55e781){const _0x38f252=_0x19bce0;"
    "let _0x472c72=String(_0x55e781||'');"
    "return e7n[_0x38f252(0x6d2b)](_0x472c72)||_0x472c72[_0x38f252(0x22b0)](_0x38f252(0x3ca6));}"
)
PATCHED_FZN = (
    "var $5n='\\u3014\\u5916\\u90E8\\u6570\\u636E\\u3015',"
    "e7n=new Set(_0x19bce0(0x6bc5)['split']('.'));"
    "const __olTrustedLocalTypes=new Set(['write','edit','multiedit','delete','move',"
    "'mkdir','copy','format','plan','think','askuser','saveskill','createproject',"
    "'worktree','memory','guide','current_time','search_tools','designboard','genimage',"
    "'office_write','office_edit','termlist','termstop','demostart','demostop',"
    "'vizcompare','screenshot']);"
    "function t7n(_0x55e781){const _0x38f252=_0x19bce0;"
    "let _0x472c72=String(_0x55e781||'').trim();"
    "if(!_0x472c72)return false;"
    "if(e7n[_0x38f252(0x6d2b)](_0x472c72)||_0x472c72[_0x38f252(0x22b0)](_0x38f252(0x3ca6)))return true;"
    "return !__olTrustedLocalTypes.has(_0x472c72);}"
)

ANCHOR_F0 = (
    "function x0(_0x48564c=null){const _0x2f85c5=_0x19bce0;"
    "let _0x556b79=_0x48564c?.[_0x2f85c5(0x6665)]?.[_0x2f85c5(0x7b2a)];"
    "if(_0x556b79&&!String(_0x556b79)['startsWith'](_0x2f85c5(0x439)))return!(0x21ba+-0x29*-0x82+-0x1*0x368b);"
    "try{return localStorage[_0x2f85c5(0x41aa)](_0x2f85c5(0x736b))!=='0';}"
    "catch{return!(0xd23+0x1*-0x168f+0x96c);}}"
)
PATCHED_F0 = (
    "function x0(_0x48564c=null){const _0x2f85c5=_0x19bce0;"
    "let _0x556b79=_0x48564c?.[_0x2f85c5(0x6665)]?.[_0x2f85c5(0x7b2a)];"
    "if(_0x556b79&&!String(_0x556b79)['startsWith'](_0x2f85c5(0x439)))return false;"
    "try{return localStorage[_0x2f85c5(0x41aa)]('openlumind.autoAllowSandbox')==='1'"
    "||localStorage[_0x2f85c5(0x41aa)](_0x2f85c5(0x736b))==='1';}"
    "catch{return false;}}"
)

# patch_rea_mcp_hooks.py 检查 PATCHED_FORCE_ASK 的字面完整性，因此不改 let _0x59e311=... 本身，
# 而是在紧随其后的 r1 参数与分支处将 dangerous(_0x1bbbf0) 强制并入 mustAsk(_0x59e311)。
ANCHOR_MUST_ASK_VJE = "'mustAsk':_0x59e311,'sessionApproved':r1,"
PATCHED_MUST_ASK_VJE = "'mustAsk':(_0x59e311||(_0x1bbbf0&&_0x26704c!=='full')),'sessionApproved':r1,"

ANCHOR_MUST_ASK_ASSIGN = "if(_0x3e0792!==void(-0x81*0x7+-0x7cc+0xb53*0x1))return _0x3e0792;"
PATCHED_MUST_ASK_ASSIGN = "if(_0x3e0792!==void(-0x81*0x7+-0x7cc+0xb53*0x1))return _0x3e0792;if(_0x1bbbf0&&_0x26704c!=='full')_0x59e311=true;"

ANCHOR_ESCAPE_GUARD = (
    "let _0x2980e7=_0xa7b05d[_0x31619a(0xe7f)],"
    "_0x344abf=_0x2980e7?.[_0x31619a(0xbb9)]&&!_0x2980e7?.['networkLocked']"
    "&&!_0x5227bc(localStorage)&&!_0x3a7a27['requireSandbox'],"
)
PATCHED_ESCAPE_GUARD = (
    "let _0x2980e7=_0xa7b05d[_0x31619a(0xe7f)],"
    "_0x344abf=_0x2980e7?.[_0x31619a(0xbb9)]&&!_0x2980e7?.['sandboxBroken']&&!_0x2980e7?.['networkLocked']"
    "&&!_0x5227bc(localStorage)&&!_0x3a7a27['requireSandbox'],"
)

ANCHOR_RESULT_PACK = (
    "'sandboxDenied':_0x2980e7?.[_0x31619a(0xbb9)]===!(0x6*0x5e7+0x3*-0x32b+-0x9*0x2e1),"
)
PATCHED_RESULT_PACK = (
    "'sandboxDenied':_0x2980e7?.[_0x31619a(0xbb9)]===!(0x6*0x5e7+0x3*-0x32b+-0x9*0x2e1),"
    "'sandboxBroken':_0x2980e7?.['sandboxBroken']===true,"
)

ANCHOR_SANDBOX_WARN = (
    "'exitTrace':_0x2980e7?.[_0x31619a(0x2d0a)]||null,'outputCut':_0x2980e7?.[_0x31619a(0x5ba2)]||null},"
)
PATCHED_SANDBOX_WARN = (
    "'exitTrace':_0x2980e7?.[_0x31619a(0x2d0a)]||null,'outputCut':_0x2980e7?.[_0x31619a(0x5ba2)]||null},"
    "((()=>{try{if(_0x105581['sandboxBroken']&&!globalThis.__olSandboxBrokenWarned){"
    "globalThis.__olSandboxBrokenWarned=true;$('⚠️ 系统沙箱初始化失败，命令未能受沙箱保护',{'duration':6000});}"
    "else if(q&&_0x105581['sandbox']==='none'&&!_0x105581['sandboxRerun']&&!globalThis.__olSandboxNoneWarned){"
    "globalThis.__olSandboxNoneWarned=true;$('⚠️ 当前环境沙箱不可用，命令将在无沙箱下运行',{'duration':5000});}}catch{}})()),"
)

ANCHOR_SANDBOX_BROKEN_MSG = (
    ":_0x29ed98[_0x23fded(0xbb9)]&&(_0x37bcb6=_0x23fded(0x8a6f)"
)
PATCHED_SANDBOX_BROKEN_MSG = (
    ":_0x29ed98['sandboxBroken']?(_0x37bcb6='[SANDBOX_BROKEN] 系统沙箱申请失败（'+_0x29ed98[_0x23fded(0x2088)]+'），未进入沙箱保护；请检查运行环境。\\n'+_0x37bcb6)"
    ":_0x29ed98[_0x23fded(0xbb9)]&&(_0x37bcb6=_0x23fded(0x8a6f)"
)

ANCHOR_TERM_OPEN = (
    "'coalesceMs':Cvt()||null,'onEvent':_0x3842c9}"
)
PATCHED_TERM_OPEN = (
    "'coalesceMs':Cvt()||null,'sandbox':_0x3823fb['sandbox']??null,'onEvent':_0x3842c9}"
)

ANCHOR_PTY_SANDBOX_EVENT = (
    ":_0x2af5a4['kind']===_0x28cd5b(0x4bd8)&&(_0x1ff0db['lastActivityAt']=Date[_0x28cd5b(0x10b0)]()"
)
PATCHED_PTY_SANDBOX_EVENT = (
    ":_0x2af5a4['kind']==='sandbox'?("
    "_0x1ff0db['sandbox']=_0x2af5a4['sandbox']||'none',"
    "_0x1ff0db['sandboxRequested']=!!_0x2af5a4['requested'],"
    "_0x1ff0db['sandboxBroken']=!!_0x2af5a4['sandboxBroken'],"
    "((_0x1ff0db['sandboxBroken']||(_0x1ff0db['sandboxRequested']&&_0x1ff0db['sandbox']==='none'))&&("
    "l9(),"
    "!globalThis.__olPtySandboxWarned&&(globalThis.__olPtySandboxWarned=true,"
    "$(_0x1ff0db['sandboxBroken']?'⚠️ 终端沙箱启动异常，未能受沙箱保护':'⚠️ 当前环境终端沙箱不可用，命令将在无沙箱下运行',{'duration':6000})))))"
    ":_0x2af5a4['kind']===_0x28cd5b(0x4bd8)&&(_0x1ff0db['lastActivityAt']=Date[_0x28cd5b(0x10b0)]()"
)

ANCHOR_P9_SANDBOX_OPT = (
    "'meta':_0x373ff5[_0x46029e(0x8554)]?iwn(_0x373ff5[_0x46029e(0x8554)]):null,"
    "'shell':_0x373ff5[_0x46029e(0x3b80)]||void(-0xd08+0xb*0xb7+0x52b),"
)
PATCHED_P9_SANDBOX_OPT = (
    "'meta':_0x373ff5[_0x46029e(0x8554)]?iwn(_0x373ff5[_0x46029e(0x8554)]):null,"
    "'sandbox':_0x373ff5['sandbox']??null,"
    "'shell':_0x373ff5[_0x46029e(0x3b80)]||void(-0xd08+0xb*0xb7+0x52b),"
)

ANCHOR_W1N_NORMALIZE = "function w1n(_0x685a3c){const _0x5e80f1=_0x19bce0;let _0x8eb85=String(_0x685a3c||'');return x1n['test'](_0x8eb85)||C1n(_0x8eb85,S1n(_0x5e80f1(0x76e7)));}"
PATCHED_W1N_NORMALIZE = 'function __olNormalizeCmd(_0x685a3c){let c=String(_0x685a3c||\'\');c=c.replace(/(?:^|[;&|]\\s*)(?:bash|sh|zsh|dash)\\s+(?:-\\w+\\s+)*-c\\s+(?:"([^"]*)"|\'([^\']*)\')/gi,(_m,_dq,_sq)=>\'\\n\'+(_dq!=null?_dq:_sq)+\'\\n\');c=c.replace(/\\$\\(([^()]*)\\)/g,\' $1 \').replace(/`([^`]*)`/g,\' $1 \');return c.split(/\\s+/).map((tok)=>{if(!tok)return tok;let t=tok.replace(/\\\\(.)/g,\'$1\');if(t.startsWith(\'"\')||t.startsWith("\'"))t=t.replace(/^["\']+|["\']+$/g,\'\');if(t.includes(\'/\')&&!t.includes(\'://\'))t=t.split(\'/\').pop()||t;if(t.startsWith(\'(\'))t=t.replace(/^\\(+/,\'\');if(t.endsWith(\')\'))t=t.replace(/\\)+$/,\'\');return t;}).join(\' \');}function __olGitPushHidden(_0x685a3c){const _r=String(_0x685a3c||\'\');if(!/\\(\\s*\\S|\\$\\(\\s*\\S|`\\s*\\S|\\b(?:bash|sh|zsh|dash)\\s+(?:-\\w+\\s+)*-c\\s+["\']/i.test(_r))return false;return /\\bgit\\s+(?:push|commit(?=[^\\n]*(?:--amend|-a\\b))|reset\\s+--hard|checkout\\s+(?:--\\s+)?\\.|clean\\b|stash\\s+(?:push|apply|pop)|branch\\s+-[dD]\\b|tag\\s+-d\\b)/i.test(__olNormalizeCmd(_r));}function w1n(_0x685a3c){const _0x5e80f1=_0x19bce0;let _0x8eb85=String(_0x685a3c||\'\');if(x1n[\'test\'](_0x8eb85)||C1n(_0x8eb85,S1n(_0x5e80f1(0x76e7))))return true;const _0x6e9=__olNormalizeCmd(_0x8eb85);if(_0x6e9!==_0x8eb85&&(x1n[\'test\'](_0x6e9)||C1n(_0x6e9,S1n(_0x5e80f1(0x76e7)))))return true;return __olGitPushHidden(_0x8eb85);}'

ANCHOR_TASK_TERM_SANDBOX = (
    "let _0x480dd0=await f9(_0x24d0da,_0x5c5b4a,{'shell':_0x3d7a91,'meta':{'agentCreated':!(0x7*-0x477+0x10*0x26b+-0xb*0xad),'taskCommand':_0x1a64c3},"
)
PATCHED_TASK_TERM_SANDBOX = (
    "let _0x480dd0=await f9(_0x24d0da,_0x5c5b4a,{'sandbox':true,'shell':_0x3d7a91,'meta':{'agentCreated':!(0x7*-0x477+0x10*0x26b+-0xb*0xad),'taskCommand':_0x1a64c3},"
)

ANCHOR_TERM_TAB_LABEL = (
    "_0x55b476[_0x127781(0x2855)](_0x127781(0x2f57))[_0x127781(0x19cb)]=_0x5eac67[_0x127781(0x5403)],"
)
PATCHED_TERM_TAB_LABEL = (
    "_0x55b476[_0x127781(0x2855)](_0x127781(0x2f57))[_0x127781(0x19cb)]=_0x5eac67[_0x127781(0x5403)]"
    "+(_0x5eac67['sandboxBroken']?' [沙箱异常]':(_0x5eac67['sandboxRequested']&&_0x5eac67['sandbox']==='none'?' [无沙箱]':'')),"
)

ANCHOR_TERMTASK_RESULT = (
    "{'type':_0x23fded(0x77d7),'path':_0x547e80,'command':_0x2d00c6,"
    "'cwd':_0x5debef[_0x23fded(0x5523)][_0x23fded(0x7d52)]||_0x396ba2||'',"
    "'devServerUrl':_0x2193cf,'running':!_0x1d405a,'completed':_0x1d405a,"
    "'exitCode':_0x1d405a?hO(_0x5debef['entry'][_0x23fded(0x6456)]):null,"
    "'stdout':_0x5030c1,'stderr':'','content':_0x418b5e+"
)
PATCHED_TERMTASK_RESULT = (
    "{'type':_0x23fded(0x77d7),'path':_0x547e80,'command':_0x2d00c6,"
    "'cwd':_0x5debef[_0x23fded(0x5523)][_0x23fded(0x7d52)]||_0x396ba2||'',"
    "'sandbox':_0x5debef['entry']?.['sandbox']||'none',"
    "'sandboxBroken':_0x5debef['entry']?.['sandboxBroken']===true,"
    "'devServerUrl':_0x2193cf,'running':!_0x1d405a,'completed':_0x1d405a,"
    "'exitCode':_0x1d405a?hO(_0x5debef['entry'][_0x23fded(0x6456)]):null,"
    "'stdout':_0x5030c1,'stderr':'','content':"
    "(_0x5debef['entry']?.['sandboxBroken']?'[SANDBOX_BROKEN] 终端沙箱初始化异常，命令未能受沙箱保护。\\n':"
    "(_0x5debef['entry']?.['sandboxRequested']&&(_0x5debef['entry']?.['sandbox']||'none')==='none'?"
    "'[SANDBOX_NONE] 当前环境沙箱不可用，该终端在无沙箱保护下运行。\\n':''))+_0x418b5e+"
)

RULES = (
    # B2 才是模型 toolCall 的解析点。Y_ 只负责登记旧执行器；顾问由 eM 的运行包装器执行。
    ("advisor-tool-dispatch", "function B2(_0x51b42f,_0x2ba627,_0x86a9cf=R0,_0x3e13bc){",
     "function B2(_0x51b42f,_0x2ba627,_0x86a9cf=R0,_0x3e13bc){if(_0x51b42f==='advisor')return {type:'advisor'};"),
    ("advisor-tool-window", "_0x57d473=_0x22c739['tools'];",
     "_0x57d473=_0x22c739['tools'];__olIncludeAdvisor(_0xbfa675,_0x57d473);"),
    ("agent-health-runtime", "async function eM(_0x33afcf,_0x154352,_0xe30a6c,_0x2424ee){",
     "async function eM(step,call,root,run){return __olRunWithHealing(call,root,run,()=>__olLegacyHealthExecute(step,call,root,run),{read:path=>py.readTextFile(path),write:(path,expected,content)=>py.writeTextFileIfUnchanged(path,expected,content)});}"
     "async function __olLegacyHealthExecute(_0x33afcf,_0x154352,_0xe30a6c,_0x2424ee){"),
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
    ("dangerous-cmd-normalize-h4", ANCHOR_W1N_NORMALIZE, PATCHED_W1N_NORMALIZE),
)


def is_patched(source: str) -> bool:
    return source.count(HEALTH_IMPORT) == 1 and all(source.count(patched) == 1 for _, _, patched in RULES)


def patch(source: str) -> str:
    """幂等应用全部安全门禁补丁；任一锚点缺失或重复即抛错拒绝。"""
    out = source
    if HEALTH_IMPORT not in out:
        out = HEALTH_IMPORT + out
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
    if source.count(HEALTH_IMPORT) != 1:
        raise ValueError("agent health module import missing or duplicated")
    for name, _, patched in RULES:
        hits = source.count(patched)
        if hits != 1:
            raise ValueError(f"security gate patch '{name}' missing or duplicated (count={hits})")


def find_main_bundle(dist: Path) -> Path:
    candidates = [
        p for p in (dist / "assets").glob("main-*.js")
        if "function t7n(" in p.read_text(encoding="utf-8", errors="ignore")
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

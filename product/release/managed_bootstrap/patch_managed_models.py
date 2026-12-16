#!/usr/bin/env python3
"""0.14.32 发布前端定点接线；锚点漂移即失败，重复运行不重复注入。"""
from pathlib import Path
import argparse
import os
import re

PRODUCT = Path(__file__).resolve().parents[2]
MARK = '/*openlumind-managed-models-v1*/'
DIALOG_IMPORT = ("import { modelDialogMarkup as __olModelDialogMarkup, "
                 "saveModelsAndRefresh as __olSaveModelsAndRefresh } from './ol_model_dialog.js';\n")
DIALOG_ANCHOR_RE = re.compile(
    r"_0x38f696\[_0xacec1d\(0x396d\)\]='<div\\x20class=\\x22cm-card\\x20is-form\\x22(?:[^'\\]|\\.)*'"
)
DIALOG_ENTRY = "_0x38f696[_0xacec1d(0x396d)]=__olModelDialogMarkup"
SAVE_INLINE = "let _0x283d8f=await Kzn(_0x1be3a4);if(_0x283d8f!==false)MZ()[_0x4e2729(0x69a0)]();return _0x283d8f;"
SAVE_SOURCE = "return __olSaveModelsAndRefresh(_0x1be3a4,Kzn,()=>MZ()[_0x4e2729(0x69a0)]());"
DISCOVERY_ENTRY = (
    "import { wireModelDiscovery as __olWireModelDiscovery } from './ol_model_discovery.js';\n"
    "const {createClient:jPe,discover:Nf}=__olWireModelDiscovery("
    "__olLegacyModelClient,__olLegacyModelDiscovery,window.__OPENLUMIND_RUNTIME__,window.fetch.bind(window));\n"
)
DISCOVERY_BINDINGS = (('jPe', '__olLegacyModelClient', 2), ('Nf', '__olLegacyModelDiscovery', 3))
COMPACT_CEILING_OLD = (
    "return typeof _0x3322fe==_0x3e304f(0x316b)?Math[_0x3e304f(0x2b7f)](_0x512784,_0x3322fe):"
    "_0x274cac===!(-0x1bde+-0x1f31+0x1*0x3b0f)?_0x512784:"
    "Math[_0x3e304f(0x7cb6)](_0x512784>=0x1ef21*-0xd+0x14d831+-0x4*-0x4e3af?"
    "Math[_0x3e304f(0x2b7f)](_0x512784,xrn):_0x512784,JN(_0x274cac));"
)
# v1 曾把所有 auto 窗口硬压到 128k；它同时卡死了 ceiling/roof 的 wide 分支，
# 让 1M 模型在约 95k 就压缩且 thrashing 后无法抬线。v2 必须显式拒绝旧标记，避免
# prepare_dist --check 把旧产物误判为已修。
COMPACT_CEILING_V1_MARK = "/*openlumind-compact-ceiling-v1*/"
COMPACT_CEILING_V1 = (
    COMPACT_CEILING_V1_MARK + "return typeof _0x3322fe==_0x3e304f(0x316b)?"
    "Math[_0x3e304f(0x2b7f)](_0x512784,_0x3322fe):"
    "Math[_0x3e304f(0x2b7f)](_0x512784,128000);"
)
# 显式数字设置仍优先；wide===true 返回完整窗口，供 after-compact/lift/thrashing 抬线；
# 默认 auto 对超过 128k 的窗口取 35% 并夹在 128k~320k，128k 及以下保持原窗口。
COMPACT_CEILING_NEW = (
    "/*openlumind-compact-window-v2*/return typeof _0x3322fe==_0x3e304f(0x316b)?"
    "Math[_0x3e304f(0x2b7f)](_0x512784,_0x3322fe):"
    "_0x274cac===!(-0x1bde+-0x1f31+0x1*0x3b0f)?_0x512784:"
    "Math[_0x3e304f(0x2b7f)](_0x512784,JN(_0x274cac)||"
    "Math[_0x3e304f(0x2b7f)](320000,Math[_0x3e304f(0x7cb6)](128000,"
    "Math[_0x3e304f(0x40d1)](_0x512784*0.35))));"
)
L4_CEILING_OLD = (
    "'ceiling':ZN(E$(_0x171b6a,_0x16aabc||_0x2aabcc||null),c4(_0x171b6a),"
    "{'wide':!(-0xf17+-0x1c10+0x2b27)})"
)
L4_CEILING_NEW = "'ceiling':ZN(E$(_0x171b6a,_0x16aabc||_0x2aabcc||null),c4(_0x171b6a))"

POST_COMPACT_BUDGET_MARK = '/*openlumind-post-compact-budget-v1*/'
BEFORE_APPLY_CALL_OLD = (
    "typeof _0x157b7a==_0x411c00(0x5e05)&&_0x157b7a(_0x310c92);"
)
BEFORE_APPLY_CALL_NEW = (
    "typeof _0x157b7a==_0x411c00(0x5e05)&&_0x157b7a(_0x310c92,_0x3102ba());"
)
L4_BEFORE_APPLY_OLD = "'beforeApply':_0x565b47=>{"
L4_BEFORE_APPLY_NEW = "'beforeApply':(_0x565b47,_0xolCompactWindow)=>{"
PST_CALL_OLD = (
    "PSt(_0xa71e7f,_0x1cd0f9,Jrn(_0x565b47[_0x4a4f21(0x626f)]),_0x3457ab=>"
    "K4(j3(_0x3457ab,_0x4e005a),_0x4e005a)||_0x3457ab);"
)
PST_CALL_NEW = (
    "PSt(_0xa71e7f,_0x1cd0f9,Jrn(_0x565b47[_0x4a4f21(0x626f)]),_0x3457ab=>"
    "K4(j3(_0x3457ab,_0x4e005a),_0x4e005a)||_0x3457ab,_0xolCompactWindow);"
)
PST_SIG_OLD = "function PSt(_0x765888,_0x4932d0,_0x29c319,_0x368e34){"
PST_SIG_NEW = (
    "function PSt(_0x765888,_0x4932d0,_0x29c319,_0x368e34,_0xolCompactWindow=0){"
)
PST_STATE_OLD = (
    "{'paths':jSt(_0x4932d0,_0x29c319,{'normalize':_0x368e34})}"
)
PST_STATE_NEW = (
    "{'paths':jSt(_0x4932d0,_0x29c319,{'normalize':_0x368e34}),"
    "'_olWindow':_0xolCompactWindow}"
)
FST_MST_OLD = "let _0x586702=MSt(_0xfc7cb);"
FST_MST_NEW = (
    "let _0x586702=MSt(_0xfc7cb,{'window':JN(_0x15ff4a['_olWindow'])});"
)
MST_SIG_OLD = (
    "function MSt(_0x5211e1,{fileTokens:_0xdb354c=DSt,"
    "totalTokens:_0x214d5c=OSt}={}){const _0x4c007f=_0x19bce0;"
)
MST_SIG_NEW = (
    f"{POST_COMPACT_BUDGET_MARK}"
    "function MSt(_0x5211e1,{fileTokens:_0xdb354c=DSt,"
    "totalTokens:_0x214d5c=OSt,window:_0xolWindow=0}={}){const _0x4c007f=_0x19bce0;"
    "if(_0xolWindow){"
    "_0xdb354c=Math['max'](1000,Math['min'](_0xdb354c,Math['round'](_0xolWindow*0.03)));"
    "_0x214d5c=Math['max'](_0xdb354c,Math['min'](_0x214d5c,Math['round'](_0xolWindow*0.15)));"
    "}"
)
POST_COMPACT_REPLACEMENTS = (
    (BEFORE_APPLY_CALL_OLD, BEFORE_APPLY_CALL_NEW),
    (L4_BEFORE_APPLY_OLD, L4_BEFORE_APPLY_NEW),
    (PST_CALL_OLD, PST_CALL_NEW),
    (PST_SIG_OLD, PST_SIG_NEW),
    (PST_STATE_OLD, PST_STATE_NEW),
    (FST_MST_OLD, FST_MST_NEW),
    (MST_SIG_OLD, MST_SIG_NEW),
)


def patch(source: str) -> str:
    """只替换模型存储与选择的调用边界，保留其余发布界面。"""
    if MARK in source:
        required = ["nH=window.__OPENLUMIND_MODELS__.wrap(nH,_0x19bce0(0x8865))",
                    "window.__OPENLUMIND_MODELS__.settings(rH())",
                    "window.__OPENLUMIND_MODELS__.config(_0x1a4baa,m)"]
        if (source.count(SAVE_INLINE), source.count(SAVE_SOURCE)) not in ((1, 0), (0, 1)):
            raise ValueError('expected exactly one model settings save callback')
        if any(anchor not in source for anchor in required) or source.count('await _0x488ae8(_0x383040(') != 3:
            raise ValueError('managed patch is incomplete or corrupted')
        return source
    def once(old, new):
        nonlocal source
        if source.count(old) != 1:
            raise ValueError(f'patch anchor count != 1: {old[:90]}')
        source = source.replace(old, new)
    once('function Gzn(){', MARK + "if(window.__OPENLUMIND_MODELS__)nH=window.__OPENLUMIND_MODELS__.wrap(nH,_0x19bce0(0x8865));function Gzn(){")
    start = source.index('function bg(')
    end = source.index('var KYe=', start)
    av = source[start:end]
    local_key = re.search(r'localKey:(\w+)', av).group(1)
    cas = re.search(r"BYe\[\w+\(0x14be\)\]\?\.\['at'\]\?\.\(\w+\)\|\|null", av)
    if not cas:
        raise ValueError('bg CAS anchor missing')
    once(cas.group(), f"(window.__OPENLUMIND_MODELS__&&{local_key}===Uzn?null:({cas.group()}))")
    once("'loadCustomModels':rH,'saveCustomModels':", "'loadCustomModels':()=>window.__OPENLUMIND_MODELS__?window.__OPENLUMIND_MODELS__.settings(rH()):rH(),'saveCustomModels':")
    once("'saveCustomModels':_0x1be3a4=>{const _0x4e2729=_0x445703;let _0x283d8f=Kzn(_0x1be3a4);return MZ()[_0x4e2729(0x69a0)](),_0x283d8f;}", "'saveCustomModels':async _0x1be3a4=>{const _0x4e2729=_0x445703;let _0x283d8f=await Kzn(_0x1be3a4);if(_0x283d8f!==false)MZ()[_0x4e2729(0x69a0)]();return _0x283d8f;}")
    # 三处删除均处于 async 事件处理器；失败抛出后不能继续显示成功或清空表单。
    if source.count('_0x488ae8(_0x383040(') != 3:
        raise ValueError('delete handlers changed')
    source = source.replace('_0x488ae8(_0x383040(', 'await _0x488ae8(_0x383040(')
    once('function Ljn(_0x1a4baa,_0x3076e7){', "function Ljn(_0x1a4baa,_0x3076e7){if(window.__OPENLUMIND_MODELS__){let m=typeof _0x3076e7==='function'?_0x3076e7(_0x1a4baa?.customModelId||_0x1a4baa?.model):null;if(m)return window.__OPENLUMIND_MODELS__.config(_0x1a4baa,m);}")
    return source


def wire_model_dialog(source: str) -> str:
    """Keep the manager's store and listeners; hand markup and save acknowledgement to source."""
    counts = (
        len(DIALOG_ANCHOR_RE.findall(source)),
        source.count(DIALOG_ENTRY),
        source.count(DIALOG_IMPORT),
        source.count(SAVE_INLINE),
        source.count(SAVE_SOURCE),
    )
    if counts == (0, 1, 1, 0, 1):
        return source
    if counts != (1, 0, 0, 1, 0):
        raise ValueError('expected exactly one pinned model manager markup and save entry')
    patched = DIALOG_ANCHOR_RE.sub(DIALOG_ENTRY, source, count=1)
    return DIALOG_IMPORT + patched.replace(SAVE_INLINE, SAVE_SOURCE, 1)


def wire_model_discovery(source: str) -> str:
    """让现有按钮和结果界面继续工作，只替换受支持的发现请求。"""
    count = source.count(DISCOVERY_ENTRY)
    for original, renamed, expected_calls in DISCOVERY_BINDINGS:
        anchor = rf'\b((?:async\s+)?function\s+){original}(?=\s*\()'
        old = len(re.findall(anchor, source))
        new = len(re.findall(rf'\b(?:async\s+)?function\s+{renamed}(?=\s*\()', source))
        calls = len(re.findall(rf'\b{original}\s*\(', source)) - old
        legacy_uses = len(re.findall(rf'\b{renamed}\b', source))
        # 现有调用点必须全部经过适配器；旧函数只用于适配器内部回退。
        if calls != expected_calls or legacy_uses != new + count:
            raise ValueError('model discovery call sites must pass through the compatibility entry')
        if (count, old, new) == (1, 0, 1):
            continue
        if (count, old, new) != (0, 1, 0):
            raise ValueError('expected exactly one model discovery compatibility entry')
        source = re.sub(anchor, rf'\1{renamed}', source, count=1)
    return source if count else DISCOVERY_ENTRY + source


def wire_compact_ceiling(source: str) -> str:
    """恢复 wide 完整窗口，并让 l4 的 ceiling 走默认 auto、roof 继续可抬到完整窗口。"""
    if COMPACT_CEILING_V1_MARK in source:
        raise ValueError('stale openlumind-compact-ceiling-v1 patch must be rebuilt from baseline')
    old = source.count(COMPACT_CEILING_OLD)
    new = source.count(COMPACT_CEILING_NEW)
    if (old, new) == (1, 0):
        source = source.replace(COMPACT_CEILING_OLD, COMPACT_CEILING_NEW, 1)
    elif (old, new) != (0, 1):
        raise ValueError('expected exactly one auto-compact ceiling expression in compact helper')
    ceiling_old = source.count(L4_CEILING_OLD)
    ceiling_new = source.count(L4_CEILING_NEW)
    if (ceiling_old, ceiling_new) == (1, 0):
        source = source.replace(L4_CEILING_OLD, L4_CEILING_NEW, 1)
    elif (ceiling_old, ceiling_new) != (0, 1):
        raise ValueError('expected exactly one l4 auto-compact ceiling call')
    return source


def verify_post_compact_budget(source: str) -> None:
    """校验有效窗口从 win 一路传到 MSt，且旧固定预算路径没有残留。"""
    if source.count(POST_COMPACT_BUDGET_MARK) != 1:
        raise ValueError('post-compact budget marker missing or duplicated')
    for old, new in POST_COMPACT_REPLACEMENTS:
        if source.count(new) != 1 or (old not in new and source.count(old) != 0):
            raise ValueError(f'post-compact budget anchor mismatch: {new[:80]}')


def wire_post_compact_budget(source: str) -> str:
    """把 win 当前有效压缩窗口传到 PSt/FSt/MSt，动态限制压后文件恢复预算。"""
    if POST_COMPACT_BUDGET_MARK in source:
        verify_post_compact_budget(source)
        return source
    for old, new in POST_COMPACT_REPLACEMENTS:
        if source.count(old) != 1:
            raise ValueError(f'post-compact budget anchor count != 1: {old[:80]}')
        source = source.replace(old, new, 1)
    verify_post_compact_budget(source)
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    dist = Path(os.environ.get('OPENLUMIND_DIST', PRODUCT / 'app/dist'))
    candidates = [p for p in (dist / 'assets').glob('main-*.js') if 'function bg(' in p.read_text() and 'function Ljn(' in p.read_text()]
    if len(candidates) != 1:
        raise SystemExit('expected one 0.14.32 main bundle')
    path = candidates[0]
    source = path.read_text()
    result = wire_post_compact_budget(
        wire_compact_ceiling(wire_model_discovery(wire_model_dialog(patch(source))))
    )
    if args.check:
        if source != result or MARK not in source:
            raise SystemExit('managed model patch or model manager source entry missing')
    else:
        path.write_text(result)
    print('managed model patch OK:', path.name)


if __name__ == '__main__':
    main()

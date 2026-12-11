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
# 默认自动压缩上限收紧到 128k（触发点约 108k、后台预压缩约 96k），避免 1M 窗口模型
# 一路攒到 50 万～98 万 token 都不压缩；用户手动指定的数字上限仍完全尊重。
COMPACT_CEILING_NEW = (
    "/*openlumind-compact-ceiling-v1*/return typeof _0x3322fe==_0x3e304f(0x316b)?"
    "Math[_0x3e304f(0x2b7f)](_0x512784,_0x3322fe):"
    "Math[_0x3e304f(0x2b7f)](_0x512784,128000);"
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
    """将 1M 大窗口模型的默认自动摘要压缩上限从 500k/1M 收紧到 128k（显式数字设置不变）。"""
    counts = (source.count(COMPACT_CEILING_OLD), source.count(COMPACT_CEILING_NEW))
    if counts == (0, 1):
        return source
    if counts != (1, 0):
        raise ValueError('expected exactly one auto-compact ceiling expression in compact helper')
    return source.replace(COMPACT_CEILING_OLD, COMPACT_CEILING_NEW, 1)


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
    result = wire_compact_ceiling(wire_model_discovery(wire_model_dialog(patch(source))))
    if args.check:
        if source != result or MARK not in source:
            raise SystemExit('managed model patch or model manager source entry missing')
    else:
        path.write_text(result)
    print('managed model patch OK:', path.name)


if __name__ == '__main__':
    main()

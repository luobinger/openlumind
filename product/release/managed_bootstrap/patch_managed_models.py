#!/usr/bin/env python3
"""0.14.31 发布前端定点接线；锚点漂移即失败，重复运行不重复注入。"""
from pathlib import Path
import argparse
import os
import re

PRODUCT = Path(__file__).resolve().parents[2]
MARK = '/*openlumind-managed-models-v1*/'
DIALOG_IMPORT = ("import { modelDialogMarkup as __olModelDialogMarkup, "
                 "saveModelsAndRefresh as __olSaveModelsAndRefresh } from './ol_model_dialog.js';\n")
DIALOG_ANCHOR = "_0x3b031b['innerHTML']=_0x11c247(0x407a)"
DIALOG_ENTRY = "_0x3b031b['innerHTML']=__olModelDialogMarkup"
SAVE_INLINE = "let _0x3dcf3f=await xAn(_0x4bd7cb);if(_0x3dcf3f!==false)NZ()[_0x427ec0(0x3e1)]();return _0x3dcf3f;"
SAVE_SOURCE = "return __olSaveModelsAndRefresh(_0x4bd7cb,xAn,()=>NZ()[_0x427ec0(0x3e1)]());"
DISCOVERY_ENTRY = (
    "import { wireModelDiscovery as __olWireModelDiscovery } from './ol_model_discovery.js';\n"
    "const {createClient:nVe,discover:SVe}=__olWireModelDiscovery("
    "__olLegacyModelClient,__olLegacyModelDiscovery,window.__OPENLUMIND_RUNTIME__,window.fetch.bind(window));\n"
)
DISCOVERY_BINDINGS = (('nVe', '__olLegacyModelClient'), ('SVe', '__olLegacyModelDiscovery'))
COMPACT_CEILING_OLD = (
    "return typeof _0x35cae0=='number'?Math[_0x42128d(0x3914)](_0x18f390,_0x35cae0):"
    "_0x465056===!(0x4*-0x58b+0x10b2+0x57a)?_0x18f390:"
    "Math[_0x42128d(0x436d)](_0x18f390>=-0x53a16*0x2+-0x75ed2+0x21153e?"
    "Math[_0x42128d(0x3914)](_0x18f390,Y6t):_0x18f390,aP(_0x465056));"
)
# 默认自动压缩上限收紧到 128k（触发点约 108k、后台预压缩约 96k），避免 1M 窗口模型
# 一路攒到 50 万～98 万 token 都不压缩；用户手动指定的数字上限仍完全尊重。
COMPACT_CEILING_NEW = (
    "/*openlumind-compact-ceiling-v1*/return typeof _0x35cae0=='number'?"
    "Math[_0x42128d(0x3914)](_0x18f390,_0x35cae0):"
    "Math[_0x42128d(0x3914)](_0x18f390,128000);"
)


def patch(source: str) -> str:
    """只替换模型存储与选择的调用边界，保留其余发布界面。"""
    if MARK in source:
        required = ["sH=window.__OPENLUMIND_MODELS__.wrap(sH,_0x5de526(0x7919))",
                    "window.__OPENLUMIND_MODELS__.settings(cH())",
                    "window.__OPENLUMIND_MODELS__.config(_0x2bf36a,m)"]
        if (source.count(SAVE_INLINE), source.count(SAVE_SOURCE)) not in ((1, 0), (0, 1)):
            raise ValueError('expected exactly one model settings save callback')
        if any(anchor not in source for anchor in required) or source.count('await _0x11eaa7(_0x58709d()') != 3:
            raise ValueError('managed patch is incomplete or corrupted')
        return source
    def once(old, new):
        nonlocal source
        if source.count(old) != 1:
            raise ValueError(f'patch anchor count != 1: {old[:90]}')
        source = source.replace(old, new)
    once('function bAn(){', MARK + "if(window.__OPENLUMIND_MODELS__)sH=window.__OPENLUMIND_MODELS__.wrap(sH,_0x5de526(0x7919));function bAn(){")
    start = source.index('function Av(')
    end = source.index('var f1e=', start)
    av = source[start:end]
    local_key = re.search(r'localKey:(\w+)', av).group(1)
    cas = re.search(r"o1e\[\w+\(0x741\)\]\?\.\['at'\]\?\.\(\w+\)\|\|null", av)
    if not cas:
        raise ValueError('Av CAS anchor missing')
    once(cas.group(), f"(window.__OPENLUMIND_MODELS__&&{local_key}===vAn?null:({cas.group()}))")
    once("'loadCustomModels':cH,'saveCustomModels':", "'loadCustomModels':()=>window.__OPENLUMIND_MODELS__?window.__OPENLUMIND_MODELS__.settings(cH()):cH(),'saveCustomModels':")
    once("'saveCustomModels':_0x4bd7cb=>{const _0x427ec0=_0x2049fc;let _0x3dcf3f=xAn(_0x4bd7cb);return NZ()[_0x427ec0(0x3e1)](),_0x3dcf3f;}", "'saveCustomModels':async _0x4bd7cb=>{const _0x427ec0=_0x2049fc;let _0x3dcf3f=await xAn(_0x4bd7cb);if(_0x3dcf3f!==false)NZ()[_0x427ec0(0x3e1)]();return _0x3dcf3f;}")
    # 三处删除均处于 async 事件处理器；失败抛出后不能继续显示成功或清空表单。
    if source.count('_0x11eaa7(_0x58709d()') != 3:
        raise ValueError('delete handlers changed')
    source = source.replace('_0x11eaa7(_0x58709d()', 'await _0x11eaa7(_0x58709d()')
    once('function qCn(_0x2bf36a,_0x48c9aa){', "function qCn(_0x2bf36a,_0x48c9aa){if(window.__OPENLUMIND_MODELS__){let m=typeof _0x48c9aa==='function'?_0x48c9aa(_0x2bf36a?.customModelId||_0x2bf36a?.model):null;if(m)return window.__OPENLUMIND_MODELS__.config(_0x2bf36a,m);}")
    return source


def wire_model_dialog(source: str) -> str:
    """Keep the manager's store and listeners; hand markup and save acknowledgement to source."""
    counts = tuple(source.count(fragment) for fragment in (
        DIALOG_ANCHOR, DIALOG_ENTRY, DIALOG_IMPORT, SAVE_INLINE, SAVE_SOURCE))
    if counts == (0, 1, 1, 0, 1):
        return source
    if counts != (1, 0, 0, 1, 0):
        raise ValueError('expected exactly one pinned model manager markup and save entry')
    return DIALOG_IMPORT + source.replace(DIALOG_ANCHOR, DIALOG_ENTRY, 1).replace(SAVE_INLINE, SAVE_SOURCE, 1)


def wire_model_discovery(source: str) -> str:
    """让现有按钮和结果界面继续工作，只替换受支持的发现请求。"""
    count = source.count(DISCOVERY_ENTRY)
    for original, renamed in DISCOVERY_BINDINGS:
        anchor = rf'\bfunction\s+{original}(?=\s*\()'
        old = len(re.findall(anchor, source))
        new = len(re.findall(rf'\bfunction\s+{renamed}(?=\s*\()', source))
        calls = len(re.findall(rf'\b{original}\s*\(', source)) - old
        legacy_uses = len(re.findall(rf'\b{renamed}\b', source))
        # 两个现有调用点必须继续经过适配器；旧函数只用于适配器内部回退。
        if calls != 2 or legacy_uses != new + count:
            raise ValueError('model discovery call sites must pass through the compatibility entry')
        if (count, old, new) == (1, 0, 1):
            continue
        if (count, old, new) != (0, 1, 0):
            raise ValueError('expected exactly one model discovery compatibility entry')
        source = re.sub(anchor, f'function {renamed}', source, count=1)
    return source if count else DISCOVERY_ENTRY + source


def wire_compact_ceiling(source: str) -> str:
    """将 1M 大窗口模型的默认自动摘要压缩上限从 500k/1M 收紧到 128k（显式数字设置不变）。"""
    counts = (source.count(COMPACT_CEILING_OLD), source.count(COMPACT_CEILING_NEW))
    if counts == (0, 1):
        return source
    if counts != (1, 0):
        raise ValueError('expected exactly one auto-compact ceiling expression in cP')
    return source.replace(COMPACT_CEILING_OLD, COMPACT_CEILING_NEW, 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    dist = Path(os.environ.get('OPENLUMIND_DIST', PRODUCT / 'app/dist'))
    candidates = [p for p in (dist / 'assets').glob('main-*.js') if 'function Av(' in p.read_text() and 'function qCn(' in p.read_text()]
    if len(candidates) != 1:
        raise SystemExit('expected one 0.14.31 main bundle')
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

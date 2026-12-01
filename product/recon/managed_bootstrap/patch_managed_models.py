#!/usr/bin/env python3
"""0.14.31 发布前端定点接线；锚点漂移即失败，重复运行不重复注入。"""
from pathlib import Path
import argparse
import os
import re

PRODUCT = Path(__file__).resolve().parents[2]
MARK = '/*openlumind-managed-models-v1*/'


def patch(source: str) -> str:
    """只替换模型存储与选择的调用边界，保留其余发布界面。"""
    if MARK in source:
        required = ["sH=window.__OPENLUMIND_MODELS__.wrap(sH,_0x5de526(0x7919))",
                    "window.__OPENLUMIND_MODELS__.settings(cH())",
                    "window.__OPENLUMIND_MODELS__.config(_0x2bf36a,m)",
                    "let _0x3dcf3f=await xAn(_0x4bd7cb)"]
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
    result = patch(source)
    if args.check:
        if source != result or MARK not in source:
            raise SystemExit('managed model patch missing')
    else:
        path.write_text(result)
    print('managed model patch OK:', path.name)


if __name__ == '__main__':
    main()

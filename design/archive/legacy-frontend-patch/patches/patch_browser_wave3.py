#!/usr/bin/env python3
"""Bind the pinned browser executor to host conversation scopes and explicit cookie reads."""
import argparse
import os
from pathlib import Path

OLD = '_0xaa8347=(_0x4eb730,_0x194c65)=>{'
NEW = (OLD + 'if(_0x4eb730==="browser_cookies"&&_0x4200fe==="cookies"&&_0x160a32.url)'
       '{_0x194c65={url:_0x160a32.url,includeValues:_0x160a32.includeValues===true};}')
SCOPE_OLD = 'sjt(_0x160a32);let _0x4200fe='
SCOPE_BIND = ('const __olBrowserConv=IC(_0x34949c);'
              'if(!__olBrowserConv)throw Error("browser requires a real run conversation");'
              'const __olBrowserPage=await _0x4b7125.invoke("browser_page",{op:"get",conv:__olBrowserConv});'
              'if(!Number.isSafeInteger(__olBrowserPage?.on)||__olBrowserPage.on<=0)'
              'throw Error("invalid host browser scope");'
              '_0x160a32={..._0x160a32,on:__olBrowserPage.on,session:__olBrowserPage.on,onSession:__olBrowserPage.on};')
SCOPE_NEW = SCOPE_BIND + SCOPE_OLD
BOUND_NEW = NEW + ('_0x194c65=_0x4eb730==="browser_set_marks"?'
                   '{..._0x194c65,session:__olBrowserPage.on}:'
                   '{..._0x194c65,on:__olBrowserPage.on};'
                   'return _0x4b7125.invoke(_0x4eb730,_0x194c65);')
STOP_OLD = '_0x528466[_0x576972(0x12af)](_0x576972(0x58d))'
STOP_NEW = '_0x528466[_0x576972(0x12af)](_0x576972(0x58d),{token:_0x3a1ed9.token})'


def patch(source):
    if source.count(OLD) != 1 or source.count(SCOPE_OLD) != 1:
        raise ValueError("browser tool executor anchor changed")
    if SCOPE_NEW not in source:
        source = source.replace(SCOPE_OLD, SCOPE_NEW, 1)
    if BOUND_NEW not in source:
        source = source.replace(NEW if NEW in source else OLD, BOUND_NEW, 1)
    if STOP_NEW not in source:
        if source.count(STOP_OLD) != 1:
            raise ValueError("browser mirror stop anchor changed")
        source = source.replace(STOP_OLD, STOP_NEW, 1)
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    dist = Path(os.environ.get('OPENLUMIND_DIST', Path(__file__).resolve().parents[2] / 'app/dist'))
    paths = [path for path in (dist / 'assets').glob('main-*.js')
             if OLD in path.read_text() or NEW in path.read_text()]
    if len(paths) != 1:
        parser.error('expected one pinned browser tool executor')
    path = paths[0]
    source = path.read_text()
    output = patch(source)
    if options.check and output != source:
        parser.error('browser cookie tool wiring missing')
    if not options.check and output != source:
        path.write_text(output)
    print('Wave3 scoped browser tool wiring OK:', path.name)


if __name__ == '__main__':
    main()

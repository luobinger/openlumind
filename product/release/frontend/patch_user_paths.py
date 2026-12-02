#!/usr/bin/env python3
"""Wire the pinned frontend into the OpenLumind user directory without relocating projects."""
import argparse
import os
from pathlib import Path

IMPORT = ("import { userStateDir as __olUserStateDir, settingsRelativePath as __olSettingsPath"
          ", npmInstallPrefix as __olNpmPrefix } from './ol_user_paths.js';\n")
REPLACEMENTS = (
    ("_0x561362(_0x36eecb,'.mrdayone/settings.json')",
     "_0x561362(_0x36eecb,__olSettingsPath(_0x4fa790))"),
    ("var w1=_0x5de526(0x8800),ZUn=", "var w1=__olUserStateDir,ZUn="),
    # E1 is also used by the project settings editor; preserve its two lookup paths.
    ("E1=_0x1d111c=>[w1+'/'+_0x1d111c,ZUn+'/'+_0x1d111c]",
     "E1=_0x1d111c=>['.mrdayone/'+_0x1d111c,ZUn+'/'+_0x1d111c]"),
    *((f"D1({home},E1({decoder}(0x7683)))", f"D1({home},[__olSettingsPath('user_settings')])")
      for home, decoder in (("_0xae3ccf", "_0x49cb4c"), ("_0x12ee58", "_0x5415ca"),
                            ("_0x4ff34c", "_0x2a52c9"), ("_0x52f8d0", "_0x2eb8bb"))),
    ("_0x4f8475+_0x3a45e9(0x25dd)", "_0x4f8475+'/'+__olSettingsPath('user_settings')"),
    ("B9+_0x5de526(0x25dd)", "B9+'/'+__olSettingsPath('user_settings')"),
    ("stateDirs:_0x369579=[_0x5de526(0x8800)]", "stateDirs:_0x369579=[__olUserStateDir]"),
    ("'stateDirs':[w1,ZUn]", "'stateDirs':[w1]"),
    (r"/[\\/]\.mrdayone[\\/]settings\.json$/", r"/[\\/]\.(?:openlumind|mrdayone)[\\/]settings\.json$/"),
    ("settingsLabel:_0xcc02a='~/.mrdayone/settings.json'", "settingsLabel:_0xcc02a='~/'+__olSettingsPath('user_settings')"),
    ("let _0x36e02b=_0x37e05a(0x3efc)", "let _0x36e02b='~/'+__olSettingsPath('user_settings')"),
    (r"\uFF08~/.mrdayone/settings.json\x20", r"\uFF08~/.openlumind/settings.json\x20"),
    ("_0xc321f9+_0x1872ca(0x85ad)", "_0xc321f9+'/'+__olUserStateDir+'/skill-runtime'"),
    ("+_0x156385+_0x6d9a5f(0x8800)+_0x156385+'skill-runtime'",
     "+_0x156385+__olUserStateDir+_0x156385+'skill-runtime'"),
    (r"/\/\.mrdayone\/skill-runtime$/", r"/\/\.openlumind\/skill-runtime$/"),
    ("I8n=T8?_0x5de526(0x75f8):_0x5de526(0x523c)", "I8n=__olNpmPrefix(T8)"),
)


def patch(source: str) -> str:
    """Check every user-side attachment; reject a partly applied or changed bundle."""
    if source.count(IMPORT) == 1:
        if any(source.count(new) != 1 or old in source for old, new in REPLACEMENTS):
            raise ValueError('OpenLumind user path patch is incomplete')
        return source
    if IMPORT in source:
        raise ValueError('duplicate OpenLumind user path import')
    for old, new in REPLACEMENTS:
        if source.count(old) != 1 or new in source:
            raise ValueError(f'user path anchor changed: {old}')
        source = source.replace(old, new, 1)
    return IMPORT + source


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    dist = Path(os.environ.get('OPENLUMIND_DIST', root / 'app/dist'))
    candidates = [p for p in (dist / 'assets').glob('main-*.js') if 'function tYe(' in p.read_text()]
    if len(candidates) != 1:
        parser.error('expected one release bundle with a user settings loader')
    path = candidates[0]
    source = path.read_text()
    result = patch(source)
    if args.check and result != source:
        parser.error('OpenLumind user path wiring is missing')
    if not args.check and result != source:
        path.write_text(result)
    print('OpenLumind user paths OK:', path.name)


if __name__ == '__main__':
    main()

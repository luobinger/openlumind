#!/usr/bin/env python3
"""Wire the pinned 0.14.32 frontend into the OpenLumind user directory without relocating projects."""
import argparse
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import patch_brand_table as pbt  # noqa: E402

IMPORT = ("import { userStateDir as __olUserStateDir, settingsRelativePath as __olSettingsPath"
          ", npmInstallPrefix as __olNpmPrefix } from './ol_user_paths.js';\n")
REPLACEMENTS = (
    ("[_0x2efa1a,'user_settings',_0x4e6f10(0x6e65)]",
     "[_0x2efa1a,'user_settings',__olSettingsPath('user_settings')]"),
    ("var o1=_0x19bce0(0x1aa9),T1n=", "var o1=__olUserStateDir,T1n="),
    # c1 is also used by the project settings editor; preserve its two lookup paths.
    ("c1=_0x341dae=>[o1+'/'+_0x341dae,T1n+'/'+_0x341dae]",
     "c1=_0x341dae=>['.mrdayone/'+_0x341dae,T1n+'/'+_0x341dae]"),
    *((f"l1({home},c1({decoder}(0x6d62)))", f"l1({home},[__olSettingsPath('user_settings')])")
      for home, decoder in (("_0x45890c", "_0x5a1596"), ("_0x4ac416", "_0x14f629"),
                            ("_0x5cecb1", "_0x5e2ade"), ("_0x8ceafc", "_0x481ff7"))),
    ("_0x3273dc+'/.mrdayone/settings.json'", "_0x3273dc+'/'+__olSettingsPath('user_settings')"),
    ("z9+'/.mrdayone/settings.json'", "z9+'/'+__olSettingsPath('user_settings')"),
    ("stateDirs:_0x1f4a66=[_0x19bce0(0x1aa9)]", "stateDirs:_0x1f4a66=[__olUserStateDir]"),
    ("'stateDirs':[o1,T1n]", "'stateDirs':[o1]"),
    (r"/[\\/]\.(?:mrdayone|claude)[\\/]settings\.json$/", r"/[\\/]\.(?:openlumind|mrdayone|claude)[\\/]settings\.json$/"),
    ("settingsLabel:_0x382b7f=_0x19bce0(0x4b70)", "settingsLabel:_0x382b7f='~/'+__olSettingsPath('user_settings')"),
    ("let _0x29a5f9='~/.mrdayone/settings.json'", "let _0x29a5f9='~/'+__olSettingsPath('user_settings')"),
    ("'" + pbt.encode("（~/.mrdayone/settings.json 读不出来：") + "'",
     "'" + pbt.encode("（~/.openlumind/settings.json 读不出来：") + "'"),
    ("_0x576b73+'/.mrdayone/skill-runtime'", "_0x576b73+'/'+__olUserStateDir+'/skill-runtime'"),
    ("+_0x2c4329+_0x537517(0x1aa9)+_0x2c4329+_0x537517(0x4847)",
     "+_0x2c4329+__olUserStateDir+_0x2c4329+_0x537517(0x4847)"),
    (r"/\/\.mrdayone\/skill-runtime$/", r"/\/\.openlumind\/skill-runtime$/"),
    ("lsr=b8?'%USERPROFILE%\\x5c.mrdayone\\x5cnpm-global':'$HOME/.mrdayone/npm-global'", "lsr=__olNpmPrefix(b8)"),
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
    candidates = [p for p in (dist / 'assets').glob('main-*.js') if 'function dWe(' in p.read_text()]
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

#!/usr/bin/env python3
"""Exercise the published settings reader up to its file-read boundary."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from patch_user_paths import REPLACEMENTS

PRODUCT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PRODUCT / 'scripts'))
from decode_client_strings import _extract

NODE = r'''
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { decoder, moduleUrl, reader, oldReader, root } = JSON.parse(fs.readFileSync(0, 'utf8'));

async function check(code, pathFor) {
  const stop = new Error('settings files read');
  const calls = [];
  const context = vm.createContext({ __olSettingsPath: pathFor, Ym() { throw stop; } });
  const makeLoader = vm.runInContext(decoder + ';var _0x19bce0=_0x55b2;\n' + code + '\ndWe;', context);
  await assert.rejects(makeLoader({
    home: () => root + '/home',
    readText(path) {
      const text = fs.readFileSync(path, 'utf8');
      calls.push([path, JSON.parse(text).sentinel]);
      return text;
    },
  }).load(root + '/project'), error => error === stop);
  assert.deepEqual(calls, [
    [root + '/home/.openlumind/settings.json', 'private'],
    [root + '/project/.mrdayone/settings.json', 'project'],
  ]);
}

(async () => {
  const { settingsRelativePath, npmInstallPrefix } = await import(moduleUrl);
  await check(reader, settingsRelativePath);
  assert.equal(npmInstallPrefix(false), '$HOME/.openlumind/npm-global');
  assert.equal(npmInstallPrefix(true), '%USERPROFILE%\\.openlumind\\npm-global');
  // Putting the shared path back must change the real file read by the loader.
  await assert.rejects(check(oldReader, settingsRelativePath), { code: 'ERR_ASSERTION' });
  console.log('PASS actual release configuration reads OpenLumind HOME and project settings');
  console.log('KILLED settings loader using the shared HOME');
})().catch(error => { console.error(error); process.exitCode = 1; });
'''


def main():
    dist = Path(os.environ.get('OPENLUMIND_DIST', PRODUCT / 'app/dist')).resolve()
    (bundle,) = [p for p in (dist / 'assets').glob('main-*.js') if 'function dWe(' in p.read_text()]
    source = bundle.read_text()
    # Keep the real loop and callbacks intact. Stop before interpreting the settings.
    start = source.index('function dWe(')
    end = source.index('let _0x1f0ecd=Ym(', start)
    reader = source[start:end] + 'Ym();}return {load:_0x1ac0af};}'
    old, new = REPLACEMENTS[0]
    assert reader.count(new) == 1, 'settings reader is not wired to the release module'
    with tempfile.TemporaryDirectory(prefix='ol-settings-') as temporary:
        root = Path(temporary)
        for rel, sentinel in (
            ('home/.openlumind/settings.json', 'private'),
            ('home/.mrdayone/settings.json', 'shared'),
            ('project/.mrdayone/settings.json', 'project'),
        ):
            path = root / rel
            path.parent.mkdir(parents=True)
            path.write_text(json.dumps({'sentinel': sentinel}), encoding='utf-8')
        payload = dict(decoder='\n'.join(_extract(source)), reader=reader,
                       oldReader=reader.replace(new, old, 1), root=temporary,
                       moduleUrl=(dist / 'assets' / 'ol_user_paths.js').as_uri())
        subprocess.run(['node', '-e', NODE], input=json.dumps(payload), text=True, check=True)
        print('1/1 passed')


if __name__ == '__main__':
    main()

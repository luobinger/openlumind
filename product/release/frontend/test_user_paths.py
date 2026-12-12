#!/usr/bin/env python3
"""Exercise the published settings reader up to its file-read boundary."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from patch_user_paths import REPLACEMENTS, patch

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

HELPERS = r'''
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { moduleUrl } = JSON.parse(fs.readFileSync(0, 'utf8'));

(async () => {
  const mod = await import(moduleUrl);
  const snapshot = {
    appDir: '/home/u/.openlumind',
    settingsExists: true,
    settingsText: '{"tools":[]}',
    settingsError: '',
    agents: [{ name: 'reviewer.md', text: 'agent', error: null }],
    agentsErrors: [],
    ccPlugins: [{
      dirName: 'demo',
      root: '/home/u/.openlumind/skills/demo',
      record: { name: 'demo', hooks: 'hooks/hooks.json' },
      readme: '# Demo',
      hooksText: '{"hooks":{}}',
      agentFiles: [{ name: 'helper.md', text: 'helper', error: null }],
    }],
  };
  let reads = 0;
  const invoke = async (command) => {
    assert.equal(command, 'plugin_user_config_read');
    reads += 1;
    return snapshot;
  };
  const noFallback = () => { throw new Error('denied file API fallback was used'); };

  mod.invalidatePluginUserConfigCache();
  assert.equal(
    await mod.readUserSettingsForPlugin(invoke, noFallback, '/home/u/.openlumind/settings.json'),
    '{"tools":[]}',
  );
  assert.equal(reads, 1);
  assert.equal(
    await mod.readUserSettingsForPlugin(invoke, noFallback, '/home/u/.openlumind/settings.json'),
    '{"tools":[]}',
  );
  assert.equal(reads, 1, 'snapshot should be cached inside the refresh window');

  mod.invalidatePluginUserConfigCache();
  const entry = await mod.readUserSettingsEntry(invoke, noFallback, '/home/u', ['.openlumind/settings.json']);
  assert.deepEqual(entry, { text: '{"tools":[]}', rel: '.openlumind/settings.json' });

  mod.invalidatePluginUserConfigCache();
  const broken = { ...snapshot, settingsExists: true, settingsText: '', settingsError: '读不出来' };
  await assert.rejects(
    mod.readUserSettingsForPlugin(async () => broken, noFallback, '/home/u/.openlumind/settings.json'),
    /读不出来/,
    'a failed read must surface instead of pretending settings are empty',
  );

  mod.invalidatePluginUserConfigCache();
  const readFile = mod.createUserScopedFileReader(invoke, (path) => {
    if (path.endsWith('/project/.mrdayone/settings.json')) return 'project';
    throw new Error(`unexpected fallback read: ${path}`);
  });
  assert.equal(await readFile('/home/u/.openlumind/settings.json'), '{"tools":[]}');
  assert.equal(await readFile('/home/u/project/.mrdayone/settings.json'), 'project');

  mod.invalidatePluginUserConfigCache();
  const agentsIo = mod.createUserAgentsIo(invoke, noFallback, noFallback, '/home/u');
  assert.deepEqual(await agentsIo.readDir('/home/u/.openlumind/agents'), ['reviewer.md']);
  assert.equal(await agentsIo.readTextFile('/home/u/.openlumind/agents/reviewer.md'), 'agent');
  await assert.rejects(agentsIo.readTextFile('/home/u/.openlumind/agents/missing.md'), /not found/);
  assert.deepEqual(await agentsIo.readDir('/home/u/.openlumind/skills/demo/agents'), ['helper.md']);
  assert.equal(await agentsIo.readTextFile('/home/u/.openlumind/skills/demo/agents/helper.md'), 'helper');

  mod.invalidatePluginUserConfigCache();
  const plugins = await mod.readCcPluginsList(invoke, noFallback);
  assert.deepEqual(plugins.map((plugin) => plugin.dirName), ['demo']);
  assert.equal(
    await mod.readCcPluginFile(invoke, noFallback, plugins[0], 'README.md'),
    '# Demo',
  );
  assert.equal(
    await mod.readCcPluginFile(invoke, noFallback, plugins[0], 'hooks/hooks.json'),
    '{"hooks":{}}',
  );
  assert.equal(
    await mod.readPluginHookFile(invoke, noFallback, '/home/u/.openlumind/skills/demo/hooks/hooks.json'),
    '{"hooks":{}}',
  );
  assert.equal(
    await mod.readPluginHookFile(invoke, () => 'fallback', '/home/u/.openlumind/skills/demo/notes.txt'),
    'fallback',
    'a non-hooks file must not borrow the plugin hooks text',
  );

  assert.equal(mod.settingsRelativePath(), '.openlumind/settings.json');
  assert.equal(mod.settingsRelativePath('project_settings'), '.mrdayone/settings.json');
  console.log('PASS plugin user config helpers read through the snapshot');
})().catch((error) => { console.error(error); process.exitCode = 1; });
'''


WIRING = (
    "'readText':__olCreateUserScopedFileReader(",
    "__olCreateUserAgentsIo(",
    "__olReadCcPluginsList(",
    "__olReadCcPluginFile(",
    "__olReadPluginHookFile(",
    "__olReadUserSettingsEntry(",
    "__olReadUserSettingsForPlugin(",
    "__olInvalidateUserConfig(),",
)


def check_bundle(source: str, dist: Path) -> None:
    """The bundle must not contain any user-path copy left on the denied API."""
    for needle in WIRING:
        assert needle in source, f'user config read is not routed through ol_user_paths.js: {needle}'
    assert '~/.mrdayone' not in source, 'user-visible copy still points at ~/.mrdayone'
    # 空态必须由"没有插件/扩展/组装/读取错误"决定：用户只在自己 settings 里声明了
    # 工具时，页面也要说"还没有插件。"，不能因为 ownConfig.items 有内容就一片空白。
    empty_state = source[source.index('_0x1ead55='):source.index('_0x1ead55=') + 400]
    assert '_0x1acf31' not in empty_state, 'own settings items still suppress the honest empty state'
    for kept in ('_0x491cc6', '_0x547e92', '_0x45cc1a', '_0x2dc966', '_0x3ca15c'):
        assert kept in empty_state, f'empty state no longer considers {kept}'
    helper = (dist / 'assets' / 'ol_user_paths.js').read_text()
    assert 'plugin_user_config_read' in helper, 'the read-only IPC command is not wired'


def check_patch_rejects_dropped_route(source: str) -> None:
    """Mutation: putting the settings read back on the denied file API must fail the gate."""
    needle = "'readText':__olCreateUserScopedFileReader(J?.['invoke'],"
    assert needle in source
    broken = source.replace(needle, "'readText':_0x23c8c9=>J[_0x19bce0(0x7bb1)](", 1)
    try:
        patch(broken)
    except ValueError as error:
        assert 'incomplete' in str(error), error
    else:
        raise AssertionError('patch accepted a bundle with the settings read routed back to the denied file API')


def main():
    dist = Path(os.environ.get('OPENLUMIND_DIST', PRODUCT / 'app/dist')).resolve()
    (bundle,) = [p for p in (dist / 'assets').glob('main-*.js') if 'function dWe(' in p.read_text()]
    source = bundle.read_text()
    check_bundle(source, dist)
    check_patch_rejects_dropped_route(source)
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
        helper_payload = json.dumps({'moduleUrl': (dist / 'assets' / 'ol_user_paths.js').as_uri()})
        subprocess.run(['node', '-e', HELPERS], input=helper_payload, text=True, check=True)
        print('2/2 passed')


if __name__ == '__main__':
    main()

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runWithHealing, saveModelsAndRefresh } from '../../../design/archive/legacy-frontend-patch/scripts/ol_model_dialog.js';
import { extractGroupRatios, discoverLocalModels, localModelPorts } from '../../../design/archive/legacy-frontend-patch/scripts/ol_model_discovery.js';

test('D1 frontend discovery uses the authenticated local gateway without login or keys', async () => {
  const seen = [];
  const items = await discoverLocalModels({ baseUrl: 'http://127.0.0.1:8787', token: 'fixture' }, async (url, init) => {
    seen.push({ url: String(url), init }); return { ok: true, json: async () => ({ items: [{ name: 'local' }] }) };
  });
  assert.equal(items[0].name, 'local'); assert.equal(seen[0].url, 'http://127.0.0.1:8787/api/custom-models/discover-local');
  assert.equal(seen[0].init.redirect, 'error'); assert.deepEqual(localModelPorts, [11434, 1234, 8000, 8080, 1337]);
});

test('D1 desktop discovery reaches Rust and maps results into selectable models', async () => {
  const previous = globalThis.__TAURI_INTERNALS__;
  const commands = [];
  globalThis.__TAURI_INTERNALS__ = { invoke: async command => {
    commands.push(command);
    return [{ id: 'qwen-local', service: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' }];
  } };
  try {
    const items = await discoverLocalModels(undefined, () => assert.fail('desktop discovery used HTTP'));
    assert.deepEqual(commands, ['local_models_discover']);
    assert.deepEqual(items, [{ id: 'custom:local-11434-qwen-local', name: 'qwen-local',
      group: 'Ollama :11434', baseUrl: 'http://127.0.0.1:11434/v1', protocol: 'openai' }]);
    globalThis.__TAURI_INTERNALS__.invoke = async () => [];
    assert.deepEqual(await discoverLocalModels(), []);
    globalThis.__TAURI_INTERNALS__.invoke = async () => { throw new Error('IPC unavailable'); };
    await assert.rejects(discoverLocalModels(undefined, () => assert.fail('IPC failure was hidden')), /IPC unavailable/);
  } finally {
    if (previous === undefined) delete globalThis.__TAURI_INTERNALS__;
    else globalThis.__TAURI_INTERNALS__ = previous;
  }
});

test('D3 sub2api group multipliers retain finite positive values', () => {
  assert.deepEqual(extractGroupRatios({ groups: [{ name: 'standard', rate_multiplier: 1.25 }, { name: 'invalid', ratio: -1 }] }), [{ name: 'standard', ratio: 1.25 }]);
  assert.deepEqual(extractGroupRatios({ data: { groups: { discount: 0.8 } } }), [{ name: 'discount', ratio: 0.8 }]);
});

test('A3 invalid verification becomes a failure and detects server crashes', async () => {
  const run = { mode: 'agent', _devServer: { url: 'http://localhost:3000' } };
  const empty = await runWithHealing({ command: 'pytest' }, '/project', run, async () => ({ content: '0 tests ran', exitCode: 0 }), {});
  assert.equal(empty.failure.code, 'false_success'); assert.equal(empty.ok, false);
  const port = await runWithHealing({ type: 'browser' }, '/project', run, async () => ({ content: 'page', actualUrl: 'http://localhost:3001' }), {});
  assert.equal(port.failure.code, 'false_success');
  await runWithHealing({ type: 'termread' }, '/project', run, async () => ({ content: 'ECONNREFUSED' }), {});
  assert.equal(run._olDevServerState, 'crashed');
});

test('D3 saving one group preserves other groups and persisted preferences', async () => {
  const previous = globalThis.document;
  const values = { '.cm-in-group': { value: 'one' } };
  globalThis.document = { querySelector: () => ({ dataset: {}, querySelector: key => values[key] }) };
  try {
    const first = { group: 'one', provider: { allow_fallbacks: false, data_collection: 'deny', order: ['preferred'] }, groupRatio: 1.25 };
    const second = { group: 'two', provider: { order: ['other'] } };
    let stored, refreshed = 0;
    await saveModelsAndRefresh([first, second], async models => { stored = models; return true; }, () => refreshed++);
    assert.deepEqual(stored[0].provider, first.provider); assert.equal(stored[0].groupRatio, 1.25);
    assert.equal(stored[1], second); assert.equal(refreshed, 1);
  } finally { globalThis.document = previous; }
});

test('A2 real executor restores only task-owned files after two error rises', async () => {
  const files = new Map([['/project/a.js', 'base'], ['/project/user.js', 'user']]);
  const io = { read: async path => files.get(path), write: async (path, expected, text) => {
    assert.equal(files.get(path), expected); files.set(path, text);
  } };
  const run = { mode: 'agent' };
  const write = value => runWithHealing({ type: 'write', path: '/project/a.js', content: value }, '/project', run, async () => {
    files.set('/project/a.js', value); return { mutated: true, content: 'written' };
  }, io);
  const check = errors => runWithHealing({ type: 'cmd', command: 'npm test' }, '/project', run,
    async () => ({ content: `${errors} failed`, exitCode: 1 }), io);
  await write('best'); await check(1); await write('worse'); await check(2); await write('worst');
  const result = await check(3);
  assert.match(result.content, /auto-rollback/);
  assert.equal(result.mutated && result.rolledBack && result.recheckRequired, true);
  assert.equal(result.ok, false);
  assert.equal(files.get('/project/a.js'), 'best'); assert.equal(files.get('/project/user.js'), 'user');
});

test('A2 concurrent user edit survives rollback CAS conflict', async () => {
  let disk = 'base';
  const io = { read: async () => disk, write: async (path, expected, text) => {
    if (disk !== expected) throw new Error('conflict'); disk = text;
  } };
  const run = { mode: 'agent' };
  const write = value => runWithHealing({ type: 'edit', path: '/project/a', oldString: disk, newString: value }, '/project', run, async () => {
    disk = value; return { content: 'ok' };
  }, io);
  const check = count => runWithHealing({ type: 'cmd', command: 'pytest' }, '/project', run, async () => ({ content: `${count} errors`, exitCode: 1 }), io);
  await write('one'); await check(1); await write('two'); await check(2); await write('three');
  disk = 'user edit'; const result = await check(3);
  assert.equal(disk, 'user edit'); assert.match(result.content, /rollback-conflict/);
});

// 写入已返回、首次回读前的用户保存，不能因后来比较时内容一致而被当作本轮写入。
for (const type of ['edit', 'multiedit']) {
  test(`A07 ${type} 只恢复有明确归属的版本，保留回读前的用户保存`, async () => {
    for (const race of [true, false]) {
      let disk = 'base', writes = 0;
      const run = {mode:'agent'};
      const io = {read:async()=>disk, write:async(_,expected,next)=>{
        assert.equal(disk,expected); disk=next; writes++;
      }};
      for (let n=1;n<=3;n++) {
        const text=`edit${n}`;
        const edit = type==='edit' ? {oldString:disk,newString:text} :
          {edits:[{old_string:disk,new_string:'step'}, {old_string:'step',new_string:text}]};
        await runWithHealing({type,path:'a.js',...edit},'/project',run,async()=>{
          disk=text;
          if (race && n===3) disk='user save';
          return {ok:true,mutated:true};
        },io);
        await runWithHealing({type:'cmd',command:'npm test'},'/project',run,
          async()=>({content:`${n} failed`,exitCode:1}),io);
      }
      assert.equal(disk,race?'user save':'edit1');
      assert.equal(writes,race?0:1);
    }
  });
}

test('A07 Node 零取消允许比较，真实取消、跳过和发现数变化不触发写入', async () => {
  for (const variant of ['normal','cancelled','skipped','changed','stop']) {
    const controller = new AbortController(), run = {_olSignal:controller.signal};
    let disk = 'base', writes = 0;
    const io = {read:async()=>disk, write:async(_,expected,next)=>{
      assert.equal(disk,expected); disk=next; writes++;
    }};
    for (let n=1;n<=3;n++) {
      await runWithHealing({type:'write',path:'a',content:String(n)},'/p',run,
        async()=>{disk=String(n);return {mutated:true};},io);
      const cancelled=Number(n===2 && variant==='cancelled'), skipped=Number(n===2 && variant==='skipped');
      const tests=3+Number(n===2 && variant==='changed');
      if (n===3 && variant==='stop') controller.abort();
      await runWithHealing({type:'cmd',command:'node --test a.mjs'},'/p',run,async()=>({exitCode:1,
        content:`ℹ tests ${tests}\nℹ pass ${tests-n-cancelled-skipped}\nℹ fail ${n}\nℹ cancelled ${cancelled}\nℹ skipped ${skipped}\nℹ todo 0`}),io);
    }
    assert.equal(writes,variant==='normal'?1:0,variant);
  }
});

test('A07 目标、工作树、检查范围或完整性变化都切断恶化趋势', async () => {
  for (const change of [{target:'other'}, {scope:['b']}, {worktree:'new'}, {truncated:true}, {reportComplete:false}, {exitCode:null}]) {
    const run = {}; let disk = 'base'; let writes = 0;
    const io = { read: async () => disk, write: async () => { writes++; } };
    for (let n = 1; n <= 3; n++) {
      await runWithHealing({type:'write', path:'a', content:String(n)}, '/p', run,
        async () => { disk = String(n); return {mutated:true}; }, io);
      await runWithHealing({type:'cmd', command:'npm test'}, '/p', run,
        async () => ({content:`${n} failed`, exitCode:1, ...(n === 2 ? change : {})}), io);
    }
    assert.equal(writes, 0, JSON.stringify(change));
  }
});

test('published bundle and source executor both reach the shared health hook', () => {
  const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(source, /return runWithHealing\(call, root, run/);
  assert.throws(() => assert.match(source.replace('return runWithHealing(call, root, run', 'return missing(call, root, run'), /return runWithHealing\(call, root, run/));
  const patch = readFileSync(new URL('../../../design/archive/legacy-frontend-patch/patches/patch_security_gates.py', import.meta.url), 'utf8');
  assert.match(patch, /__olRunWithHealing\(call,root,run/);
});

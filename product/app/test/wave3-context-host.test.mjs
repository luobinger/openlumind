import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(app, '../..');
const require = createRequire(path.join(app, 'package.json'));
const acorn = require('acorn');
const mutant = process.env.OPENLUMIND_WAVE3_HOST_MUTANT;
function mutate(source, name, before, after) {
  if (mutant !== name) return source;
  assert.equal(source.split(before).length - 1, 1, 'mutation anchor: ' + name);
  return source.replace(before, after);
}
// 全新 worktree 里 npm test 可能先于任何 cargo 构建，target/ 还不存在。
// 这里自建父目录；依赖“上一个 cargo 构建恰好建过 target/”会让门禁顺序敏感。
const scratchParent = path.join(app, 'target/wave3-context');
fs.mkdirSync(scratchParent, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchParent, 'host-harness-'));
fs.mkdirSync(path.join(scratch, 'assets'));
const baselineZip = path.join(root, 'design/archive/legacy-frontend-patch/frontend-baseline.zip');
const extractRes = spawnSync(
  'python3',
  [
    '-c',
    "import importlib.util, sys, zipfile, pathlib; spec=importlib.util.spec_from_file_location('s', sys.argv[3]); sec=importlib.util.module_from_spec(spec); spec.loader.exec_module(sec); z=zipfile.ZipFile(sys.argv[1]); out=pathlib.Path(sys.argv[2]); n=next(n for n in z.namelist() if '/main-' in n and n.endswith('.js') and sec.RULES[0][1] in z.read(n).decode('utf8')); (out/pathlib.Path(n).name).write_bytes(z.read(n))",
    baselineZip,
    path.join(scratch, 'assets'),
    path.join(root, 'design/archive/legacy-frontend-patch/patches/patch_security_gates.py'),
  ],
  { encoding: 'utf8' },
);
assert.equal(extractRes.status, 0, extractRes.stderr);
for (const patch of ['patch_security_gates.py', 'patch_context_wave3.py']) {
  const result = spawnSync(
    'python3',
    [
      '-c',
      "import importlib.util, pathlib, sys; spec=importlib.util.spec_from_file_location('p', sys.argv[1]); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m); [p.write_text(m.patch(p.read_text(encoding='utf8')), encoding='utf8') for p in pathlib.Path(sys.argv[2]).glob('main-*.js')]",
      path.join(root, 'design/archive/legacy-frontend-patch/patches', patch),
      path.join(scratch, 'assets'),
    ],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
}
{
  const result = spawnSync('python3', [path.join(root, 'design/archive/legacy-frontend-patch/patches/patch_skill_fallback.py')], { cwd: root, env: { ...process.env, OPENLUMIND_DIST: scratch }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}
const bundlePath = fs.readdirSync(path.join(scratch, 'assets')).map(name => path.join(scratch, 'assets', name)).find(file => /main-.*\.js$/.test(file) && fs.readFileSync(file, 'utf8').includes('async function eM(step,call,root,run)'));
assert.ok(bundlePath, 'the real pinned release executor must exist');
let bundle = fs.readFileSync(bundlePath, 'utf8');
bundle = mutate(bundle, 'native-scan', 'if(!__olContextHost().skillAllowed(_0x3ffb3b))return;', '');
bundle = mutate(bundle, 'native-read', "if(!window.__OPENLUMIND_SKILL_ALLOWED__||!await window.__OPENLUMIND_SKILL_ALLOWED__(_0x155607.name))", 'if(false)');
bundle = mutate(bundle, 'steer-sync', '__olContextHost().steer(_0xbfa675,_0x5b9473);', '');
const tree = acorn.parse(bundle, { ecmaVersion: 'latest', sourceType: 'module' });
const nodes = new Map(tree.body.filter(node => node.type === 'FunctionDeclaration').map(node => [node.id.name, node]));
const code = name => { const node = nodes.get(name); assert.ok(node, name); return bundle.slice(node.start, node.end); };
const rotation = tree.body.find(node => node.type === 'ExpressionStatement' && bundle.slice(node.start, node.end).startsWith('(function('));
const decoder = code('_0x148d') + code('_0x55b2') + bundle.slice(rotation.start, rotation.end) + ';var _0x19bce0=_0x55b2;';
let moduleSource = fs.readFileSync(path.join(root, 'design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js'), 'utf8');
moduleSource = mutate(moduleSource, 'commit-cancel', 'if (!automaticAllowed(snapshot, kind)) return Promise.reject', 'if (false) return Promise.reject');
moduleSource = mutate(moduleSource, 'event-dispatch', 'await event(snapshot, "PreToolUse", details);', '');
moduleSource = mutate(moduleSource, 'host-steer', 'const update = snapshot.runtime.steer(items);', 'const update = { changed: false, goalRev: 0 };');
// 变异：恢复核查退回原生 confirm（模态不出现）；或模态按钮不真正收敛核查；或插话包装丢掉原条目。
moduleSource = mutate(moduleSource, 'recovery-native-confirm',
  'if (!doc) return globalThis.confirm?.(RECOVERY_ABANDON_TEXT) === true ? "abandon" : null;',
  'return globalThis.confirm?.(RECOVERY_ABANDON_TEXT) === true ? "abandon" : null;');
moduleSource = mutate(moduleSource, 'recovery-no-reconcile',
  'await snapshot.runtime?.reconcileStep({ resolution: action, mutated: action === "verified_applied" });',
  'void snapshot.runtime;');
// 变异：关闭弹窗被误当成“放弃”，未核查就解除阻塞。
moduleSource = mutate(moduleSource, 'recovery-close-abandons',
  'if (action === "abandon") return recovered?.canAbandon === true;',
  'return recovered?.canAbandon === true;');
moduleSource = mutate(moduleSource, 'steer-no-source',
  'notice: false,\n            source: item',
  'notice: false');
// 变异测试通过 data URL 载入宿主，必须显式恢复相对依赖的源码基址。
moduleSource = moduleSource.replaceAll("from './agent/", `from '${pathToFileURL(path.join(root,'product/release/frontend/agent')).href}/`);
const { createContextHost, contextHeaders } = await import('data:text/javascript;base64,' + Buffer.from(moduleSource).toString('base64'));

function fixture(overrides = {}) {
  const events = [], notices = [], writes = [];
  const values = { productDocs: true, autoSkillCrystallize: false };
  let rea = false;
  const host = createContextHost({
    setting: name => values[name], memoryEnabled: () => true, refreshSettings: async () => {},
    invoke: async command => { assert.equal(command, 'rea_module_state'); return { enabled: rea }; },
    notify: text => notices.push(text), manualPersistence: () => true,
    toolName: call => call.type, succeeded: (_, result) => result?.ok === true,
    request: async (endpoint, body, headers) => {
      events.push({ ...body, headers, endpoint });
      return { ok: true, context: '', root: body.root, diagnostics: [], ...overrides.response?.(body) };
    }, ...overrides
  });
  const session = { id: 'real-conversation-123', project: '/临时 项目/root', _runGen: 4, memory: { push: message => writes.push(message) } };
  const config = { baseUrl: 'http://127.0.0.1:8787/v1', model: 'test-model', ideSessionId: session.id };
  return { host, events, notices, writes, values, session, config, setRea: value => { rea = value; } };
}

function frozenFunctions(unit, extra = {}) {
  const context = vm.createContext({ __olContextHost: () => unit.host, ...extra });
  vm.runInContext(decoder + code('eM') + code('__olExecuteContextTool') + ';var __olWave3HealthExecute=eM;eM=__olExecuteContextTool;' + code('lnr') + code('m2') + code('n$'), context);
  return context;
}

// The former bridge had no desktop caller: execute the patched release wrappers.
test('frozen run/tool wrappers deliver five events in actual execution order', async () => {
  const unit = fixture();
  await unit.host.prepare(unit.session, '修改泵接口', {}, unit.config);
  let executed = 0;
  const context = frozenFunctions(unit, {
    __olRunWithHealing: async (_, __, ___, execute) => execute(),
    __olLegacyHealthExecute: async () => { executed++; return { ok: true }; },
    __olWave3LegacyRun: async options => {
      const run = { session: options.session };
      unit.host.bind(run);
      await context.eM(null, { type: 'edit', path: '/临时 项目/root/src/泵.py' }, options.root, run);
    }
  });
  await context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] });
  assert.deepEqual(unit.events.map(event => event.event), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  assert.equal(executed, 1);
  assert.deepEqual(unit.events[2].targets, ['src/泵.py']);
  assert.equal(unit.events[3].success, true);
  assert.equal(decodeURIComponent(unit.events[0].headers['x-ide-project-root']), unit.session.project);
});

// 同一轮的第二次 lnr 曾覆盖已有 runtime，并再次请求模型、写摘要。
for (const independent of [false,true]) {
  test(`同轮只能提交一次，其他会话和停止后新一轮可执行 independent=${independent}`, async () => {
    const entered=Promise.withResolvers(), release=Promise.withResolvers();
    const calls=[], summaries=[], closed=[];
    async function model(session) {
      calls.push(session.id);
      if (calls.length===1) { entered.resolve(); await release.promise; }
      return [{kind:'token',delta:'答复'},{kind:'finishReason',reason:'stop'},{kind:'done'}];
    }
    const unit=fixture({
      roundDriver:independent ? ({session})=>({model:()=>model(session),maxRounds:1,authorize:()=>true,perform:()=>assert.fail()}) : undefined,
      summary:record=>summaries.push(record.sessionId),closeRound:session=>closed.push(session.id)
    });
    const {host,session}=unit, other={...session,id:'other'};
    const context=frozenFunctions(unit,{__olWave3LegacyRun:opts=>model(opts.session)});
    const send=s=>context.lnr({session:s,root:s.project,config:{},mode:'agent'});
    await host.prepare(session,'首轮',{},{});
    const first=send(session);
    await entered.promise;
    try {
      await assert.rejects(send(session),/RUN_CONFLICT/);
      await send(other);
      assert.deepEqual(calls,[session.id,other.id]);
      host.cancel(session);
      session._runGen++;
      await host.prepare(session,'重发',{},{});
      await send(session);
      await assert.rejects(send(session),/RUN_CONFLICT/);
    } finally { release.resolve(); await first; }
    assert.deepEqual(calls,[session.id,other.id,session.id]);
    assert.deepEqual(summaries,[other.id,session.id]);
    assert.deepEqual(closed,independent ? [other.id,session.id] : []);
    assert.equal(unit.events.filter(e=>e.event==='UserPromptSubmit').length,3);
  });
}

test('明确未执行的工具保留宿主拒绝原因，不要求核对落盘',async()=>{
  for(const [name,code] of [['memory','persistent_write_not_authorized'],['saveskill','persistent_write_not_authorized'],['skill','rea_disabled']]) {
    let executed=0;
    const unit=fixture({manualPersistence:()=>false,roundDriver:()=>({maxRounds:1,authorize:()=>true,
      perform:()=>{executed++;},model:()=>[{kind:'toolCall',index:0,id:'a',name,arguments:JSON.stringify({name:'rea-reverse-engineering'})},
        {kind:'finishReason',reason:'tool_calls'},{kind:'done'}]})});
    const {session,config}=unit;
    const context=frozenFunctions(unit,{__olWave3LegacyRun:()=>assert.fail('legacy')});
    const result=await context.lnr({session,root:session.project,config,mode:'agent',typed:'只读'});
    assert.equal(result.reason,code);
    assert.equal(result.outcome,'incomplete');
    assert.equal(executed,0);
    assert.equal(unit.events.some(e=>e.event==='PreToolUse'),false);
  }
});

test('frozen Stop rejects a queued write before actual execution', async () => {
  const unit = fixture();
  let executed = 0;
  await unit.host.prepare(unit.session, '修改接口', {}, unit.config);
  const context = frozenFunctions(unit, { __olRunWithHealing: async () => { executed++; }, Z$: () => {} });
  const run = { session: unit.session };
  unit.host.bind(run);
  const pending = context.eM(null, { type: 'edit', path: 'src/a.js' }, unit.session.project, run);
  context['n$'](unit.session);
  await assert.rejects(pending, /取消/);
  assert.equal(executed, 0);
});

test('Stop missing group reaches conversation memory and UI', async () => {
  const unit = fixture({ response: event => event.event === 'Stop' ? { ok: false, missing: ['配套测试'] } : {} });
  await unit.host.prepare(unit.session, '修改接口', {}, unit.config);
  const context = frozenFunctions(unit, { __olWave3LegacyRun: async () => {} });
  await context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] });
  assert.match(unit.notices.join('\n'), /Stop.*校验失败/);
  assert.match(unit.writes.at(-1).content, /配套测试/);
});

test('unattended, filler and corrected turns never arm automatic save or recall', async () => {
  for (const [text, options] of [['以后必须使用测试', { unattended: true }], ['继续！', {}], ['你记错了，之前的系数不对', {}]]) {
    const unit = fixture();
    await unit.host.prepare(unit.session, text, options, unit.config);
    let armed = 0;
    const automatic = unit.host.automaticFactory(() => ({ afterRun() { armed++; } }), {}, 'memory');
    assert.equal(automatic.afterRun(unit.session, {}), 'skip:context-policy');
    assert.equal(armed, 0);
    assert.equal(unit.host.recallAllowed(unit.session), false);
  }
});

test('automatic writes recheck cancellation and explicit skill switch at commit time', async () => {
  const unit = fixture();
  await unit.host.prepare(unit.session, '以后必须先查源码再修复', {}, unit.config);
  let guarded, written = 0;
  const automatic = unit.host.automaticFactory(deps => { guarded = deps; return { afterRun: () => 'armed' }; }, { writeSkillFile: async () => { written++; } }, 'skill');
  assert.equal(automatic.afterRun(unit.session), 'skip:context-policy');
  unit.values.autoSkillCrystallize = true;
  assert.equal(automatic.afterRun(unit.session), 'armed');
  await guarded.writeSkillFile('fixture', 'SKILL.md', 'fixture');
  assert.equal(written, 1);
  unit.host.cancel(unit.session);
  await assert.rejects(guarded.writeSkillFile('fixture', 'SKILL.md', 'fixture'), /取消/);
  assert.equal(written, 1);
});

test('REA uses native state and protects local catalog before any body read', async () => {
  const unit = fixture();
  await unit.host.refreshRea();
  const context = frozenFunctions(unit, { p2: new Set() });
  assert.equal(context.m2({ id: 'file:/tmp/skills/cyber-defense/SKILL.md', name: 'fixture' }), false);
  assert.equal(context.m2({ id: 'repo_guard', name: 'repo_guard' }), true);
  unit.setRea(true);
  await unit.host.refreshRea();
  assert.equal(context.m2({ id: 'file:/tmp/skills/cyber-defense/SKILL.md' }), true);
});

test('new turns deduplicate SessionStart and preserve same conversation across compact', async () => {
  const unit = fixture();
  const context = frozenFunctions(unit, { __olWave3LegacyRun: async () => {} });
  for (let turn = 0; turn < 2; turn++) {
    await unit.host.prepare(unit.session, '修改接口 ' + turn, {}, unit.config);
    await context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] });
  }
  assert.equal(unit.events.filter(event => event.event === 'SessionStart').length, 1);
  const turns = unit.events.filter(event => event.event === 'UserPromptSubmit').map(e => e.turnId);
  assert.equal(turns.length, 2);
  assert.ok(turns.every(id => typeof id === 'string' && id.length > 0));
  assert.notEqual(turns[0], turns[1]);
  assert.deepEqual(unit.events.map(e => e.turnId), [turns[0], turns[0], turns[0], turns[1], turns[1]]);
  assert.equal(contextHeaders(unit.config)['x-ide-context-events'], 'host-v1');
});

// A local user skill used to bypass the gateway's REA gate before fallback.
test('frozen native skill scanner does no restricted body read while REA is off', async () => {
  let context;
  const unit = fixture({ skillsChanged: () => { if (context) context.d2 = ''; } });
  const reads = [];
  context = vm.createContext({
    __olContextHost: () => unit.host, q: true, u2: [], d2: '', V3n: 0,
    _2: async () => '/tmp/skills', a6n: () => {},
    Q3n: () => ['/tmp/skills/cyber-defense'], XGe: rows => rows, f1: new Set(), v2: () => {},
    J: { homeDir: async () => '/tmp', readDir: async () => [], readTextFile: async name => { reads.push(name); return 'fixture'; } },
    um: () => ({ name: 'cyber-defense' }), k1n: async () => '{}'
  });
  vm.runInContext(decoder + code('b2'), context);
  await context.b2();
  assert.equal(reads.length, 0);
  unit.setRea(true);
  await context.b2();
  assert.deepEqual(reads, ['/tmp/skills/cyber-defense/SKILL.md']);
});

test('frozen native read_skill gates local bodies before lookup and preserves local precedence', async () => {
  const anchor = "if(_0x155607['type']===_0x1176cc(0x600e)){";
  const offset = bundle.indexOf(anchor);
  let branch;
  function visit(node) {
    if (!node || typeof node !== 'object' || node.start > offset || node.end <= offset) return;
    if (node.type === 'IfStatement' && node.start === offset) branch = node;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(tree);
  assert.ok(branch);
  const unit = fixture();
  let lookups = 0, fallback = 0, bodyReads = 0;
  const skill = { name: 'cyber-defense', baseDir: '/tmp/skills/cyber-defense', get body() { bodyReads++; return 'LOCAL_BODY_SENTINEL'; } };
  const context = vm.createContext({
    window: {
      __OPENLUMIND_SKILL_ALLOWED__: async name => { await unit.host.refreshRea(); return unit.host.skillAllowed(name); },
      __OPENLUMIND_READ_SKILL__: async () => { fallback++; return null; }
    },
    _0x501384: () => [skill], _0x471591: { skills: [] }, _0x454a8f: () => true,
    Mw: () => false, qc: () => [], _0x266899: { session: { id: 'fixture-session' } }, _0x2d42ab: null,
    _0xde22e8: rows => { lookups++; return rows[0]; }, Wmt: new Set(),
    _0x369cd2: {}, _0x29f730: null, _0x2b3c43: '/tmp/project',
    dm: value => value, tBe: value => value, n5e: () => {}, r5e: () => '', Y8e: async () => '',
    _0x5c1d18: new Set(), QT: {}, _0x4c24d1: (_, content) => content
  });
  vm.runInContext(decoder + ';async function readNative(_0x155607){const _0x1176cc=_0x55b2;' + bundle.slice(branch.consequent.start + 1, branch.consequent.end - 1) + '}', context);
  context._0x471591[vm.runInContext('_0x55b2(0x3e16)', context)] = [];
  Object.defineProperty(skill, vm.runInContext('_0x55b2(0x690f)', context), { get() { bodyReads++; return 'LOCAL_BODY_SENTINEL'; } });
  const blocked = await context.readNative({ type: 'skill', name: skill.name });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.failure.code, 'rea_disabled');
  assert.equal(lookups + fallback + bodyReads, 0);
  unit.setRea(true);
  const allowed = await context.readNative({ type: 'skill', name: skill.name });
  assert.equal(allowed.ok, true);
  assert.match(allowed.content, /LOCAL_BODY_SENTINEL/);
  assert.ok(bodyReads > 0);
  assert.equal(fallback, 0);
  unit.setRea(false);
  const revoked = await context.readNative({ type: 'skill', name: skill.name });
  assert.equal(revoked.ok, false);
});

test('cancellation during a pending PreToolUse prevents the native write', async () => {
  let release, entered;
  const pending = new Promise(resolve => { release = resolve; });
  const reached = new Promise(resolve => { entered = resolve; });
  const unit = fixture({ request: async (_, body) => {
    if (body.event === 'PreToolUse') { entered(); await pending; }
    return { ok: true };
  } });
  await unit.host.prepare(unit.session, '修改接口', {}, unit.config);
  const run = { session: unit.session };
  unit.host.bind(run);
  let executed = 0;
  const result = unit.host.tool(null, { type: 'edit', path: 'src/a.js' }, unit.session.project, run, () => { executed++; });
  await reached;
  unit.host.cancel(unit.session);
  release();
  await assert.rejects(result, /取消/);
  assert.equal(executed, 0);
});

test('automatic memory commit rejects superseded turns without cancelling another session', async () => {
  const unit = fixture();
  const another = { id: 'another-session', _runGen: 1, project: '/tmp/another-project' };
  const guarded = [];
  let written = 0;
  const automatic = unit.host.automaticFactory(deps => { guarded.push(deps); return { afterRun() {} }; }, { writeText: async () => { written++; } }, 'memory');
  await unit.host.prepare(unit.session, '记录流量计算约束', {}, unit.config);
  automatic.afterRun(unit.session);
  await unit.host.prepare(another, '记录材料约束', {}, {});
  automatic.afterRun(another);
  await unit.host.prepare(unit.session, '新一轮修改约束', {}, unit.config);
  await assert.rejects(guarded[0].writeText('fixture'), /取消/);
  await guarded[1].writeText('fixture');
  assert.equal(written, 1);
});

function bootstrap() {
  const sent = [], native = [];
  const storage = new Map();
  const window = {
    __OPENLUMIND_RUNTIME__: { managed: true, baseUrl: 'http://127.0.0.1:8787', token: 'host-runtime-fixture' },
    __TAURI_INTERNALS__: { invoke: async (command, args) => { native.push({ command, args }); return {}; } },
    fetch: async (input, init) => { sent.push({ url: String(input), init }); return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }); },
    location: { href: 'http://localhost/' }, alert() {}, __OL_INSTALL_MODEL_STORE__() {}, WebSocket: class {}
  };
  const context = vm.createContext({ window, URL, Request, Response, Headers, console, setInterval() {}, clearInterval() {}, localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } });
  vm.runInContext(fs.readFileSync(path.join(root, 'design/archive/legacy-frontend-patch/scripts/ol_bootstrap.js'), 'utf8'), context);
  return { window, sent, native };
}

test('real bootstrap authenticates explicit host events and rejects generic tool event forgery', async () => {
  const unit = bootstrap();
  await unit.window.__OPENLUMIND_CONTEXT_REQUEST__('/api/ide/context-event', { event: 'Stop' }, { 'x-ide-context-events': 'host-v1' });
  const event = unit.sent.at(-1);
  assert.equal(event.url, 'http://127.0.0.1:8787/api/ide/context-event');
  assert.equal(event.init.headers.get('x-openlumind-token'), 'host-runtime-fixture');
  assert.equal(event.init.redirect, 'error');
  const count = unit.sent.length;
  await assert.rejects(unit.window.fetch(event.url, { method: 'POST', body: '{}' }), /宿主事件/);
  await assert.rejects(unit.window.__TAURI_INTERNALS__.invoke('http_request', { url: event.url, body: '{}' }), /宿主事件/);
  assert.equal(unit.sent.length, count);
});

test('real bootstrap strips private metadata from external provider fetch and native config', async () => {
  const unit = bootstrap();
  const headers = { 'x-ide-project-root': '/private/project', 'x-ide-task-origin': 'scheduled', 'x-ide-feature-flags': '{"productDocs":true}', 'x-ide-context-events': 'host-v1' };
  await unit.window.fetch('https://provider.invalid/v1/chat', { headers, body: '{}' });
  const outgoing = unit.sent.at(-1).init.headers;
  for (const key of Object.keys(headers)) assert.equal(outgoing.has(key), false);
  await unit.window.__TAURI_INTERNALS__.invoke('ai_chat', { config: { baseUrl: 'https://provider.invalid/v1', apiKey: 'provider-fixture', ideProjectRoot: '/private/project', ideTaskOrigin: 'scheduled', ideFeatureFlags: {}, ideContextEvents: 'host-v1' } });
  const config = unit.native.at(-1).args.config;
  for (const key of ['ideProjectRoot', 'ideTaskOrigin', 'ideFeatureFlags', 'ideContextEvents']) assert.equal(Object.hasOwn(config, key), false);
});

// 2026-12-12 线上 P0：网关找不到 node → SessionStart 回 code-map-unavailable，
// 这里直接 throw，用户一开口对话就中断。环境缺失要告警并降级继续；它不携带任何
// “必改组未闭合”语义，也不该被写进对话记忆。
test('code-map-unavailable warns visibly but never blocks the conversation', async () => {
  const unit = fixture({ response: () => ({ ok: false, status: 'code-map-unavailable', context: '', diagnostics: [{ code: 'node-missing', message: 'fixture' }] }) });
  await unit.host.prepare(unit.session, '修改接口', {}, unit.config);
  let executed = 0, toolExecuted = 0, toolResult;
  const result = await unit.host.run({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] }, async () => {
    executed++;
    const run = { session: unit.session };
    unit.host.bind(run);
    toolResult = await unit.host.tool(null, { type: 'edit', path: 'src/a.js' }, unit.session.project, run, async () => { toolExecuted++; return { ok: true, mutated: true }; });
    return 'continued';
  });
  assert.equal(result, 'continued');
  assert.equal(executed, 1, '环境缺失时对话主流程必须照常执行');
  assert.equal(toolResult.mutated, true);
  assert.equal(toolExecuted, 1, '环境缺失不能阻断工具执行');
  assert.equal(unit.events.length, 1, '确认缺失后同一轮不再逐事件打网关');
  assert.match(unit.notices.join('\n'), /Code Map 不可用.*未找到 Node\.js/);
  assert.equal(unit.writes.length, 0, '环境缺失不能写成必改组结论');
  assert.equal(unit.notices.length, 1, '降级告警每轮只出现一次');
});

test('frozen run executes the conversation when Code Map is unavailable', async () => {
  const unit = fixture({ response: () => ({ ok: false, status: 'code-map-unavailable', context: '', diagnostics: [{ code: 'cli-missing' }] }) });
  let executed = 0;
  const context = frozenFunctions(unit, { __olWave3LegacyRun: async () => { executed++; return 'continued'; } });
  const result = await context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] });
  assert.equal(result, 'continued');
  assert.equal(executed, 1);
  assert.match(unit.notices.join('\n'), /安装包缺少 Code Map 资源/);
});

test('non-environment Code Map failures still stop the conversation', async () => {
  for (const status of ['invalid-targets', 'event-too-large', 'code-map-failed']) {
    const unit = fixture({ response: () => ({ ok: false, status, context: '', diagnostics: [] }) });
    await unit.host.prepare(unit.session, '修改接口', {}, unit.config);
    await assert.rejects(unit.host.run({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] }, async () => assert.fail('must not execute')), new RegExp(status));
    assert.match(unit.notices.join('\n'), /校验失败/);
  }
});

test('host CLI failure and thrown run still produce explicit failure semantics', async () => {
  const unit = fixture();
  await unit.host.prepare(unit.session, '修改接口', {}, unit.config);
  const context = frozenFunctions(unit, { __olWave3LegacyRun: async () => { throw new Error('fixture exception'); } });
  await assert.rejects(context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] }), /fixture exception/);
  assert.equal(unit.events.at(-1).event, 'Stop');
  const failed = fixture({ request: async () => { throw new Error('CLI unavailable'); } });
  await failed.host.prepare(failed.session, '修改接口', {}, failed.config);
  await assert.rejects(failed.host.run({ session: failed.session, root: failed.session.project, config: failed.config }, async () => assert.fail('must not execute')), /CLI unavailable/);
  assert.match(failed.notices.join('\n'), /未完成/);
});

test('首条消息的目录错误只交给聊天入口显示一次，不调用模型', async () => {
  const unit = fixture({response: () => ({ok:false, missing:[], diagnostics:[{
    code:'code_map_error', message:'private directory ancestor must not be a symlink'
  }]})});
  await assert.rejects(unit.host.run({session:unit.session,root:unit.session.project,config:unit.config,typed:'你好呀'},
    async () => assert.fail('must not execute')), /Code Map.*符号链接/);
  assert.deepEqual(unit.events.map(e => e.event), ['SessionStart']);
  assert.deepEqual(unit.notices, []);
});

test('Code Map 允许 macOS 系统临时目录别名，并在创建文件夹前拒绝其他链接', async t => {
  const {handleEvent} = await import('../../local_brain_gateway/bundled_skills/code-map/scripts/engine.mjs');
  const project = fs.mkdtempSync(path.join(scratch, 'project-'));
  const start = dataRoot => handleEvent({root:project, sessionId:'first',event:'SessionStart',git:false,dataRoot});
  if (process.platform === 'darwin') {
    const os = await import('node:os');
    const temp = fs.realpathSync(os.tmpdir());
    const alias = temp.replace(/^\/private\/(var|tmp)\//, '/$1/');
    const base = fs.mkdtempSync(path.join(alias !== temp ? alias : '/tmp', 'ol-map-'));
    t.after(() => fs.rmSync(base, {recursive:true, force:true}));
    assert.notEqual(base,fs.realpathSync(base));
    const first = await start(path.join(base,'.openlumind'));
    const second = await start(path.join(fs.realpathSync(base),'.openlumind'));
    assert.equal(first.ok,true);
    assert.equal(first.mapDir,second.mapDir);
    await assert.rejects(handleEvent({root:base, sessionId:'first',event:'SessionStart',dataRoot:path.join(base,'nested')}), /outside project/);
    assert.equal(fs.existsSync(path.join(base,'nested')),false);
  }
  const dest = fs.mkdtempSync(path.join(scratch,'dest-'));
  const linked = path.join(scratch,'private-alias');
  fs.symlinkSync(dest, linked, 'junction');
  await assert.rejects(start(path.join(linked,'.openlumind')), /symlink/);
  assert.deepEqual(fs.readdirSync(dest),[]);
});

test('real packaged A CLI receives frozen host events and rejects an incomplete required group', async testContext => {
  const resource = process.env.OPENLUMIND_WAVE3_A_RESOURCES;
  if (!resource) { testContext.skip('requires explicit read-only A-track resource path'); return; }
  const project = fs.mkdtempSync(path.join(scratch, '中文 项目-'));
  fs.mkdirSync(path.join(project, 'docs/code-map'), { recursive: true });
  fs.mkdirSync(path.join(project, 'src'));
  fs.writeFileSync(path.join(project, 'src/pump.py'), 'def flow():\n    return 1\n');
  fs.writeFileSync(path.join(project, 'src/pump.test.py'), 'assert True\n');
  fs.writeFileSync(path.join(project, 'docs/code-map/flow.md'), '# 流量\n范围：src/**\n叫法：流量\n命令：\n\n## 一起改\n- 〔必改〕 `src/pump.py` + `src/pump.test.py`\n\n## 雷\n无\n## 拍板\n无\n## 验证\npython3 src/pump.test.py\n');
  const replies = [];
  const unit = fixture({ request: async (_, body) => {
    const result = spawnSync(process.execPath, [path.join(resource, 'code-map/scripts/cli.mjs')], { input: JSON.stringify({ ...body, dataRoot: path.join(scratch, 'cli-state') }), encoding: 'utf8', cwd: root });
    const reply = JSON.parse(result.stdout);
    replies.push({ event: body.event, reply });
    assert.equal(typeof reply.ok, 'boolean');
    return reply;
  } });
  unit.session.project = project;
  await unit.host.prepare(unit.session, '修改流量计算', {}, unit.config);
  const context = frozenFunctions(unit, {
    __olRunWithHealing: async (_, __, ___, execute) => execute(),
    __olLegacyHealthExecute: async () => ({ ok: true }),
    __olWave3LegacyRun: async options => {
      const run = { session: options.session };
      unit.host.bind(run);
      await context.eM(null, { type: 'edit_file', path: 'src/pump.py' }, project, run);
    }
  });
  await context.lnr({ session: unit.session, root: project, config: unit.config, messages: [] });
  assert.deepEqual(replies.map(item => item.event), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  assert.equal(replies.at(-1).reply.ok, false);
  assert.ok(replies.at(-1).reply.missing.length);
  assert.match(unit.notices.join('\n'), /Stop/);
});

// 停止按钮可以绕过 n$/Z$ 补丁直达旧循环。实测 sleep 120 中途点停止时命令被杀、正文停住，
// 但日记里只有 begin/intent/receipt/finish INCOMPLETE，分不清是用户停止还是失败。
test('旧循环点停止时日记记 cancel，不写成普通收尾', async () => {
  const ops = [];
  const unit = fixture({
    recordRuns: true,
    invoke: async (command, payload) => {
      if (command !== 'agent_journal') return { enabled: false };
      const request = payload.request;
      ops.push(request.op);
      if (request.op === 'begin') return { pending: false, runId: 'r-cancel', generation: 1, seq: 1 };
      if (request.op === 'recover') return { pending: false };
      if (request.op === 'sync_ledger') return { pending: false, runId: 'r-cancel', generation: 1, seq: request.expectedSeq };
      const seq = request.expectedSeq + 1;
      if (request.op === 'cancel') return { pending: false, state: 'cancelled', seq };
      return { pending: false, seq };
    }
  });
  await unit.host.prepare(unit.session, '改一行', {}, unit.config);
  await unit.host.run({ session: unit.session, root: unit.session.project, config: {}, messages: [] }, async () => {
    const run = { session: unit.session };
    unit.host.bind(run);
    await unit.host.tool(null, { type: 'edit', path: 'note.md' }, unit.session.project, run,
      async () => ({ ok: true, mutated: true, changedFiles: 1 }), true);
    // 旧循环的停止键只置 _stopRequested，不经过宿主 cancel。
    unit.session._stopRequested = true;
    return { ok: true };
  });
  assert.ok(ops.includes('intent'), '受跟踪的写入应先记意图');
  assert.ok(ops.includes('cancel'), '被停止的轮次必须写入 cancel');
  assert.ok(!ops.includes('finish'), '停止后不再写成普通 finish');
});

test('正式宿主冻结补丁在旧循环插话出队时同步 goalRev 与必检项（4 场景 + dist 一致性）', async () => {
  for (const name of ['runtime.js', 'decision.js', 'evidence.js', 'journal.js']) {
    assert.ok(
      fs.readFileSync(path.join(root, 'product/release/frontend/agent', name), 'utf8').length > 0,
      `product/release/frontend/agent/${name} must exist`,
    );
  }
  const drainAnchor = 'let _0x5b9473=_0xf9cf77[_0x51eb35(0x5716)][_0x51eb35(0x3d7b)](-0x125*-0x21+0x18ee*0x1+-0x3eb3);SAn(_0xf9cf77,_0x5b9473);';
  const expectedSteerPatch = drainAnchor + '__olContextHost().steer(_0xbfa675,_0x5b9473);';
  assert.equal(bundle.split(expectedSteerPatch).length - 1, 1, 'real dist bundle must contain steer-sync hook');
  const patchStart = bundle.indexOf(drainAnchor);
  const slicedSteerPatch = bundle.slice(patchStart, patchStart + expectedSteerPatch.length);

  const npmPass = { ok: true, exitCode: 0, content: 'ℹ tests 1\nℹ pass 1\nℹ fail 0' };

  // 1) 通过真实提取的旧循环 steer 片段 + lnr/eM 验证：开始插话、中途插话、纯解释插话
  const unit = fixture();
  const context = frozenFunctions(unit, {
    __olRunWithHealing: async (_, __, ___, execute) => execute(),
    __olLegacyHealthExecute: async () => npmPass,
    __olWave3LegacyRun: async options => {
      const run = { session: options.session, mode: 'agent' };
      unit.host.bind(run);
      const drainCtx = vm.createContext({
        __olContextHost: () => unit.host,
        _0xf9cf77: options.session,
        _0xbfa675: run,
        SAn: () => {},
        Array
      });
      vm.runInContext(decoder + ';var _0x51eb35=_0x55b2;', drainCtx);
      const runSteerDrain = () => vm.runInContext('{' + slicedSteerPatch + '}', drainCtx);
      runSteerDrain();
      // 场景 2：开始时插话要求 `npm test`，0 次执行必须拒绝完成
      assert.equal((await unit.host.beforeStop(run)).reason, 'CHECK_MISSING');
      assert.equal(run._goalRev, 1);
      // 执行 `npm test` 并通过后允许完成
      await context.eM(null, { type: 'bash', command: 'npm test' }, options.root, run);
      assert.equal((await unit.host.beforeStop(run)).outcome, 'success');
      // 场景 3：中途再次插话要求 `node --test sum.test.mjs`，0 次执行拒绝，执行后通过
      options.session._steerQueue = [{ text: '再运行 `node --test sum.test.mjs`', semanticText: '再运行 `node --test sum.test.mjs`' }];
      runSteerDrain();
      assert.equal(run._goalRev, 2);
      assert.equal((await unit.host.beforeStop(run)).reason, 'CHECK_MISSING');
      await context.eM(null, { type: 'bash', command: 'node --test sum.test.mjs' }, options.root, run);
      assert.equal((await unit.host.beforeStop(run)).outcome, 'success');
      // 场景 4：纯补充解释插话，不递增 goalRev，0 次额外测试直接成功
      options.session._steerQueue = [{ text: '补充说明：只解释原因，不要运行测试', semanticText: '补充说明：只解释原因，不要运行测试' }];
      runSteerDrain();
      assert.equal(run._goalRev, 2);
      assert.equal((await unit.host.beforeStop(run)).outcome, 'success');
    }
  });
  unit.session._steerQueue = [{ text: '再运行 `npm test`', semanticText: '再运行 `npm test`' }];
  await unit.host.prepare(unit.session, '修改 sum.mjs', {}, unit.config);
  await context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, messages: [] });

  // 2) 通过独立驱动 roundDriver + frozen lnr 验证 4 场景一致性
  for (const scenario of ['initial-missing', 'start-steer-pass', 'mid-steer-fail', 'explain-only']) {
    let round = 0, cmdCalls = 0;
    const u = fixture({
      roundDriver: () => ({
        maxRounds: 6,
        authorize: () => true,
        perform: async call => {
          cmdCalls++;
          assert.equal(call.command, 'npm test');
          return npmPass;
        },
        model: async () => {
          round++;
          if (scenario === 'start-steer-pass' && round === 1) {
            return [{ kind: 'toolCall', index: 0, id: 't1', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) },
              { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
          }
          if (scenario === 'mid-steer-fail' && round === 1) {
            u.session._steerQueue = [{ text: '再运行 `npm test`', semanticText: '再运行 `npm test`' }];
          }
          if (scenario === 'explain-only' && round === 1) {
            u.session._steerQueue = [{ text: '补充说明：只解释一下即可', semanticText: '补充说明：只解释一下即可' }];
          }
          return [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        }
      })
    });
    const ctx = frozenFunctions(u, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
    if (scenario === 'start-steer-pass') u.session._steerQueue = [{ text: '再运行 `npm test`', semanticText: '再运行 `npm test`' }];
    const typed = scenario === 'initial-missing' ? '修改说明并运行 `npm test`' : '说明 sum.mjs';
    await u.host.prepare(u.session, typed, {}, u.config);
    const decision = await ctx.lnr({ session: u.session, root: u.session.project, config: u.config, mode: 'agent', messages: [] });
    if (scenario === 'initial-missing' || scenario === 'mid-steer-fail') {
      assert.equal(decision.outcome, 'incomplete', scenario);
      assert.equal(decision.reason, 'CHECK_MISSING', scenario);
      assert.equal(cmdCalls, 0, scenario);
    } else {
      assert.equal(decision.outcome, 'success', scenario);
      assert.equal(cmdCalls, scenario === 'start-steer-pass' ? 1 : 0, scenario);
    }
  }
});

function createFileJournalDb(dbPath) {
  const load = () => {
    try { return JSON.parse(fs.readFileSync(dbPath, 'utf8')); }
    catch { return { runs: {} }; }
  };
  const save = db => fs.writeFileSync(dbPath, JSON.stringify(db));
  return owner => async (command, payload = {}) => {
    if (command === 'rea_module_state') return { enabled: false };
    if (command !== 'agent_journal') return {};
    const req = payload.request || {};
    const db = load();
    const key = `${req.root}\0${req.sessionId}`;
    const list = db.runs[key] ||= [];
    const latest = list.at(-1) || null;
    if (req.op === 'recover') {
      if (!latest) return { pending: false, goalRev: 0, ledger: null };
      const pendingStep = latest.steps.find(s => s.state === 'intent' || s.state === 'unknown') || null;
      const pending = Boolean(pendingStep) || latest.state === 'cancelling' || latest.state === 'reconcile';
      return {
        pending, canAbandon: pending && latest.owner !== owner,
        runId: latest.runId, generation: latest.generation, seq: latest.seq,
        changeRev: latest.changeRev, goalRev: latest.goalRev, state: latest.state,
        outcome: latest.outcome, reason: latest.reason,
        stepId: pendingStep ? pendingStep.stepId : null,
        pendingSteps: pendingStep ? [{ stepId: pendingStep.stepId, effect: pendingStep.effect, state: pendingStep.state }] : [],
        ledger: latest.ledger ? structuredClone(latest.ledger) : null
      };
    }
    if (req.op === 'begin') {
      const pending = latest && (latest.steps.some(s => s.state === 'intent' || s.state === 'unknown') || latest.state === 'cancelling' || latest.state === 'reconcile');
      if (pending) throw new Error('RESULT_UNKNOWN');
      const generation = (latest?.generation || 0) + 1;
      const entry = { runId: `r_${generation}`, generation, owner, seq: 1, changeRev: 0, goalRev: 0, state: 'running', outcome: null, reason: null, steps: [], ledger: null };
      list.push(entry);
      save(db);
      return { pending: false, runId: entry.runId, generation, seq: 1, changeRev: 0 };
    }
    if (!latest || latest.runId !== req.runId || latest.generation !== req.generation) throw new Error('STALE_GENERATION');
    // 放弃由新持有者在核查窗口确认；与 Rust 一致，不要求 owner 相同。
    if (req.op === 'abandon') {
      if (req.confirmed !== true) throw new Error('USER_CONFIRMATION_REQUIRED');
      latest.steps = latest.steps.map(step => step.state === 'intent' || step.state === 'unknown' ? { ...step, state: 'abandoned' } : step);
      latest.state = 'terminal';
      latest.outcome = 'incomplete';
      latest.reason = 'USER_ABANDONED';
      save(db);
      return { pending: false, runId: latest.runId, generation: latest.generation, seq: latest.seq, changeRev: latest.changeRev, state: latest.state };
    }
    if (req.op === 'reconcile_step') {
      const { stepId, resolution, mutated, reason } = req.data || {};
      const step = latest.steps.find(s => s.stepId === String(stepId) && (s.state === 'unknown' || s.state === 'intent'));
      if (!step) throw new Error('STEP_NOT_FOUND');
      if (resolution !== 'needs_user') {
        step.state = 'received';
        if (mutated === true) latest.changeRev += 1;
        if (!latest.steps.some(s => s.state === 'unknown' || s.state === 'intent')) {
          latest.state = 'terminal'; latest.outcome = 'incomplete'; latest.reason = reason || 'CHECK_STALE';
        }
      }
      save(db);
      return { pending: latest.state === 'reconcile', runId: latest.runId, generation: latest.generation, seq: latest.seq, changeRev: latest.changeRev, goalRev: latest.goalRev, state: latest.state, ledger: latest.ledger ? structuredClone(latest.ledger) : null };
    }
    if (latest.owner !== owner) throw new Error('STALE_GENERATION');
    if (req.expectedSeq !== latest.seq) throw new Error('STALE_SEQUENCE');
    // 与 journal.rs append 一致：只有 running 状态允许 cancel；reconcile/terminal
    // 收到 cancel 会回 STALE_GENERATION，用来抓 prepare() 对阻塞态旧运行重发 cancel 的回归。
    if (req.op === 'cancel' && latest.state !== 'running') throw new Error('STALE_GENERATION');
    if (req.op === 'sync_ledger') {
      const d = req.data || {};
      latest.goalRev = Number.isSafeInteger(d.goalRev) ? d.goalRev : latest.goalRev;
      latest.ledger = { taskId: d.taskId, goalRev: d.goalRev, baselineRev: d.baselineRev, workState: d.workState, verdict: d.verdict, reason: d.reason, checks: structuredClone(d.checks || []), evidence: structuredClone(d.evidence || []) };
      save(db);
      return { pending: latest.state === 'reconcile' || latest.state === 'cancelling', runId: latest.runId, generation: latest.generation, seq: latest.seq, changeRev: latest.changeRev, goalRev: latest.goalRev, ledger: structuredClone(latest.ledger) };
    }
    latest.seq += 1;
    if (req.op === 'intent') latest.steps.push({ stepId: String(req.data.stepId), effect: req.data.effect, state: 'intent' });
    else if (req.op === 'receipt') {
      const step = latest.steps.find(s => s.stepId === String(req.data.stepId) && s.state === 'intent');
      const unknown = req.data.attempted && (req.data.mutated == null || req.data.reason === 'RESULT_UNKNOWN');
      const workspaceMutated = req.data.workspaceMutated === undefined ? req.data.mutated === true : req.data.workspaceMutated === true;
      if (workspaceMutated) latest.changeRev += 1;
      if (step) step.state = unknown ? 'unknown' : 'received';
      if (unknown) { latest.state = 'reconcile'; latest.reason = 'RESULT_UNKNOWN'; }
    } else if (req.op === 'finish') {
      latest.state = 'terminal'; latest.outcome = req.data.outcome; latest.reason = req.data.reason ?? null;
    } else if (req.op === 'cancel') {
      const stillPending = latest.steps.some(s => s.state === 'intent' || s.state === 'unknown');
      latest.state = stillPending ? 'cancelling' : 'cancelled';
      if (!stillPending) latest.outcome = 'cancelled';
    }
    save(db);
    return { pending: latest.state === 'reconcile' || latest.state === 'cancelling' || latest.steps.some(s => s.state === 'intent' || s.state === 'unknown'), runId: latest.runId, generation: latest.generation, seq: latest.seq, changeRev: latest.changeRev, goalRev: latest.goalRev };
  };
}

test('冻结宿主 lnr/eM 跨重启恢复4场景：改后未验、插话追加、缺回执核查、已完成不误拦', async t => {
  const dir = fs.mkdtempSync(path.join(scratch, 'restart-host-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const npmPass = { ok: true, exitCode: 0, content: 'ℹ tests 1\nℹ pass 1\nℹ fail 0' };
  const runTurn = async (dbInvoke, sessionId, typed, driverFactory, closeHook) => {
    const unit = fixture({ recordRuns: true, invoke: dbInvoke, roundDriver: driverFactory, closeRound: closeHook });
    unit.session.id = sessionId;
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy') });
    await unit.host.prepare(unit.session, typed, {}, unit.config);
    const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
    return { unit, decision };
  };

  // 场景 1：改后未验 → 中断 → 重启恢复直接结束被拒绝（CHECK_MISSING），补跑后通过
  {
    const db = createFileJournalDb(path.join(dir, 'c1.json'));
    const r1 = await runTurn(db('p1'), 's-c1', '修改 sum.mjs', () => ({
      maxRounds: 1, authorize: () => true,
      perform: async () => ({ ok: true, mutated: true }),
      model: async () => [{ kind: 'toolCall', index: 0, id: 'e1', name: 'edit', arguments: JSON.stringify({ path: 'sum.mjs' }) }, { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }]
    }));
    assert.equal(r1.decision.reason, 'ROUND_LIMIT');
    const r2 = await runTurn(db('p2'), 's-c1', '继续', () => ({
      maxRounds: 4, authorize: () => true, perform: async () => assert.fail('no tools'),
      model: async () => [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }]
    }));
    assert.equal(r2.decision.outcome, 'incomplete');
    assert.equal(r2.decision.reason, 'CHECK_MISSING');
    const r3 = await runTurn(db('p3'), 's-c1', '补跑测试', () => {
      let n = 0;
      return {
        maxRounds: 4, authorize: () => true, perform: async () => npmPass,
        model: async () => (++n === 1
          ? [{ kind: 'toolCall', index: 0, id: 't1', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) }, { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }]
          : [{ kind: 'token', delta: '已验证' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }])
      };
    });
    assert.equal(r3.decision.outcome, 'success');
  }

  // 场景 2：插话追加 `npm test` 后中断 → 重启恢复保留 goalRev=1 与必检项
  {
    const db = createFileJournalDb(path.join(dir, 'c2.json'));
    let steered = false;
    const unit1 = fixture({
      recordRuns: true, invoke: db('p1'),
      roundDriver: () => ({
        maxRounds: 1, authorize: () => true, perform: async () => assert.fail('no tools'),
        model: async () => {
          if (!steered) { steered = true; unit1.session._steerQueue = [{ text: '再运行 `npm test`', semanticText: '再运行 `npm test`' }]; }
          return [{ kind: 'token', delta: '收到' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        }
      })
    });
    unit1.session.id = 's-c2';
    const ctx1 = frozenFunctions(unit1, { __olWave3LegacyRun: () => assert.fail('legacy') });
    await unit1.host.prepare(unit1.session, '修改 sum.mjs', {}, unit1.config);
    const d1 = await ctx1.lnr({ session: unit1.session, root: unit1.session.project, config: unit1.config, mode: 'agent', messages: [] });
    assert.equal(d1.reason, 'ROUND_LIMIT');

    const r2 = await runTurn(db('p2'), 's-c2', '继续', () => ({
      maxRounds: 4, authorize: () => true, perform: async () => assert.fail('no tools'),
      model: async () => [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }]
    }));
    assert.equal(r2.decision.outcome, 'incomplete');
    assert.equal(r2.decision.reason, 'CHECK_MISSING');

    const r3 = await runTurn(db('p3'), 's-c2', '补跑', () => {
      let n = 0;
      return {
        maxRounds: 4, authorize: () => true, perform: async () => npmPass,
        model: async () => (++n === 1
          ? [{ kind: 'toolCall', index: 0, id: 't2', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) }, { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }]
          : [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }])
      };
    });
    assert.equal(r3.decision.outcome, 'success');
  }

  // 场景 3：写入缺回执中断 → 重开不重放（实际写入次数严格为 1），经 reconcileStep('verified_applied') 收敛并使旧证据过期
  {
    const db = createFileJournalDb(path.join(dir, 'c3.json'));
    let writes = 0;
    const r1 = await runTurn(db('p1'), 's-c3', '先验证基线再修改', () => {
      let n = 0;
      return {
        maxRounds: 4, authorize: () => true,
        perform: async call => {
          if (call.type === 'bash') return npmPass;
          writes++;
          return { ok: true, completed: false };
        },
        model: async () => {
          n++;
          if (n === 1) return [{ kind: 'toolCall', index: 0, id: 'v1', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) }, { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
          return [{ kind: 'toolCall', index: 0, id: 'w1', name: 'write', arguments: JSON.stringify({ path: 'sum.mjs' }) }, { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
        }
      };
    });
    assert.equal(r1.decision.reason, 'RESULT_UNKNOWN');
    assert.equal(writes, 1);

    const closed = [];
    const unit2 = fixture({
      recordRuns: true, invoke: db('p2'),
      closeRound: s => closed.push(s.id),
      roundDriver: () => ({ maxRounds: 2, authorize: () => true, perform: async () => { writes++; return { ok: true }; }, model: async () => assert.fail('must not call model while pending') })
    });
    unit2.session.id = 's-c3';
    const ctx2 = frozenFunctions(unit2, { __olWave3LegacyRun: () => assert.fail('legacy') });
    await unit2.host.prepare(unit2.session, '恢复', {}, unit2.config);
    await assert.rejects(ctx2.lnr({ session: unit2.session, root: unit2.session.project, config: unit2.config, mode: 'agent', messages: [] }), /RESULT_UNKNOWN/);
    assert.equal(writes, 1);
    assert.deepEqual(closed, ['s-c3']);
    const rec = await unit2.host.reconcileStep(unit2.session, { resolution: 'verified_applied', mutated: true });
    assert.equal(rec.pending, false);
    assert.equal(rec.changeRev, 1);
    assert.equal(unit2.host.ledgerSnapshot(unit2.session).reason, 'CHECK_STALE');
  }

  // 场景 4：已完成任务重开新对话不误拦
  {
    const db = createFileJournalDb(path.join(dir, 'c4.json'));
    const r1 = await runTurn(db('p1'), 's-c4', '修改 sum.mjs', () => {
      let n = 0;
      return {
        maxRounds: 4, authorize: () => true,
        perform: async call => call.type === 'bash' ? npmPass : { ok: true, mutated: true },
        model: async () => {
          n++;
          if (n === 1) return [{ kind: 'toolCall', index: 0, id: 'e4', name: 'edit', arguments: JSON.stringify({ path: 'sum.mjs' }) }, { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
          if (n === 2) return [{ kind: 'toolCall', index: 0, id: 'v4', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) }, { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
          return [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        }
      };
    });
    assert.equal(r1.decision.outcome, 'success');

    const r2 = await runTurn(db('p2'), 's-c4', '只做原理说明', () => ({
      maxRounds: 2, authorize: () => true, perform: async () => assert.fail('no tools'),
      model: async () => [{ kind: 'token', delta: '说明完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }]
    }));
    assert.equal(r2.decision.outcome, 'success');
    assert.equal(r2.decision.reason, null);
  }
});

test('冻结宿主 lnr/eM：.slides.html 触发补救后经 devpreview check 收敛，纯文档写入直接通过', async () => {
  const url = 'http://127.0.0.1:62445/2026年底工作汇报.slides.html';
  // 1) 写 .slides.html 后未检查 -> beforeStop 返回 continue 并附清晰提示；模型补跑 devpreview check 后成功
  {
    const prompts = [];
    let round = 0;
    const unit = fixture({
      roundDriver: () => ({
        maxRounds: 6,
        authorize: () => true,
        perform: async call => call.type === 'devpreview'
          ? { type: 'devpreview', action: 'check', path: url, browserUrl: url, checkIssues: 0, content: '首屏无报错', ok: true }
          : { ok: true, mutated: true },
        model: async messages => {
          round++;
          prompts.push(messages.at(-1)?.content || '');
          if (round === 1) {
            return [{ kind: 'toolCall', index: 0, id: 'w1', name: 'write', arguments: JSON.stringify({ path: '2026年底工作汇报.slides.html', content: '<html/>' }) },
              { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
          }
          if (round === 2) {
            return [{ kind: 'token', delta: '已生成幻灯片' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
          }
          if (round === 3) {
            return [{ kind: 'toolCall', index: 0, id: 'p1', name: 'devpreview', arguments: JSON.stringify({ action: 'check', url }) },
              { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
          }
          return [{ kind: 'token', delta: '已通过预览验收' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        }
      })
    });
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy') });
    await unit.host.prepare(unit.session, '生成 2026年底工作汇报.slides.html', {}, unit.config);
    const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
    assert.equal(decision.outcome, 'success');
    assert.equal(round, 4);
    assert.match(prompts[2], /\[CHECK_MISSING\].*preview\(action="check"\)/);
    const snap = unit.host.ledgerSnapshot(unit.session);
    assert.equal(snap.checks[0].kind, 'preview');
    assert.equal(snap.evidence[0].verdict, 'verified');
  }

  // 2) 纯 Markdown 文档写入在无必检命令时无需强制跑测试
  {
    let round = 0;
    const unit = fixture({
      roundDriver: () => ({
        maxRounds: 4,
        authorize: () => true,
        perform: async () => ({ ok: true, mutated: true }),
        model: async () => (++round === 1
          ? [{ kind: 'toolCall', index: 0, id: 'd1', name: 'write', arguments: JSON.stringify({ path: 'docs/SUMMARY.md', content: '# 总结' }) },
             { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }]
          : [{ kind: 'token', delta: '文档已保存' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }])
      })
    });
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy') });
    await unit.host.prepare(unit.session, '整理项目总结文档', {}, unit.config);
    const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
    assert.equal(decision.outcome, 'success');
    assert.equal(round, 2);
  }
});

// ---------- 应用内恢复核查（A14/A15） ----------
// 产品弹窗依赖真实 DOM。这里用最小节点树执行真实点击、Esc 与遮罩路径：
// 不断言节点结构本身，而是断言“从这个动作能到达哪次 reconcile/abandon”。
function createRecoveryDom() {
  class MiniNode {
    constructor(tag) {
      this.tagName = String(tag || '').toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this._text = '';
    }
    get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
    set textContent(value) { this._text = String(value == null ? '' : value); this.children = []; }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index >= 0) { this.children.splice(index, 1); child.parentNode = null; }
      return child;
    }
    remove() { this.parentNode?.removeChild(this); }
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
      if (name === 'id') this.id = String(value);
      if (name === 'class') this.className = String(value);
    }
    getAttribute(name) {
      if (name === 'id' && this.id) return this.id;
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    addEventListener(name, fn) {
      const list = this.listeners.get(name) || [];
      list.push(fn);
      this.listeners.set(name, list);
    }
    removeEventListener(name, fn) {
      const list = this.listeners.get(name) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    }
    dispatchEvent(event) {
      let last;
      const payload = { preventDefault() {}, stopPropagation() {}, ...event, type: event.type, target: this };
      for (const fn of (this.listeners.get(event.type) || []).slice()) last = fn(payload);
      return last;
    }
    click(event = {}) { return this.dispatchEvent({ ...event, type: 'click' }); }
    focus() { doc.activeElement = this; }
  }
  const docListeners = new Map();
  const doc = {
    activeElement: null,
    createElement: tag => new MiniNode(tag),
    addEventListener(name, fn) {
      const list = docListeners.get(name) || [];
      list.push(fn);
      docListeners.set(name, list);
    },
    removeEventListener(name, fn) {
      const list = docListeners.get(name) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(name, event = {}) {
      let last;
      const payload = { preventDefault() {}, stopPropagation() {}, ...event, type: name };
      for (const fn of (docListeners.get(name) || []).slice()) last = fn(payload);
      return last;
    },
    getElementById(id) {
      const stack = [doc.head, doc.body].filter(Boolean);
      while (stack.length) {
        const node = stack.pop();
        if (node.id === id || node.getAttribute('id') === id) return node;
        stack.push(...(node.children || []));
      }
      return null;
    }
  };
  doc.head = new MiniNode('head');
  doc.body = new MiniNode('body');
  return doc;
}

function recoveryBackdrop(doc) {
  return doc.body.children.find(node => node.getAttribute?.('data-ol-recovery') === '') || null;
}

function recoveryActionButton(doc, action) {
  const stack = [...doc.body.children];
  while (stack.length) {
    const node = stack.pop();
    if (node.getAttribute?.('data-ol-recovery-action') === action) return node;
    stack.push(...(node.children || []));
  }
  return null;
}

async function waitForDialog(doc) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const backdrop = recoveryBackdrop(doc);
    if (backdrop) return backdrop;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('recovery dialog did not appear');
}

function modalUnit(dbPath, owner, dom, overrides = {}) {
  const requests = [];
  const base = createFileJournalDb(dbPath)(owner);
  const invoke = async (command, payload = {}) => {
    if (command === 'agent_journal') requests.push(structuredClone(payload.request));
    return base(command, payload);
  };
  const unit = fixture({ recordRuns: true, invoke, document: dom, ...overrides });
  unit.session.container = { getClientRects: () => [1] };
  unit.requests = requests;
  return unit;
}

/** 造一轮真实待核查状态：写入 → 验证 → 丢失回执的写入。 */
async function createPendingRecovery(dbPath) {
  const db = createFileJournalDb(dbPath);
  const npmPass = { ok: true, exitCode: 0, content: 'ℹ tests 1\nℹ pass 1\nℹ fail 0' };
  const tool = (id, name, args) => ({ kind: 'toolCall', index: 0, id, name, arguments: JSON.stringify(args) });
  const done = [{ kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];
  let round = 0;
  const unit = fixture({
    recordRuns: true,
    invoke: db('owner-1'),
    roundDriver: () => ({
      maxRounds: 4,
      authorize: () => true,
      perform: async call => {
        if (call.type === 'bash') return npmPass;
        if (call.type === 'edit') return { ok: true, mutated: true };
        return { ok: true, completed: false };
      },
      model: async () => {
        round += 1;
        if (round === 1) return [tool('e1', 'edit', { path: 'sum.mjs' }), ...done];
        if (round === 2) return [tool('t1', 'bash', { command: 'node --test sum.test.mjs' }), ...done];
        return [tool('w1', 'write', { path: 'sum.mjs', content: 'export const x = 2;' }), ...done];
      }
    })
  });
  const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await unit.host.prepare(unit.session, '修改并验证 sum.mjs', {}, unit.config);
  const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  assert.equal(decision.reason, 'RESULT_UNKNOWN');
}

test('应用内恢复核查：确认已生效提交 verified_applied，旧证据 CHECK_STALE 且不调用原生 confirm', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'recovery-verified-'));
  const dbPath = path.join(dir, 'pending.json');
  await createPendingRecovery(dbPath);
  const dom = createRecoveryDom();
  const confirmCalls = [];
  const originalConfirm = globalThis.confirm;
  globalThis.confirm = (...args) => { confirmCalls.push(args); return true; };
  try {
    const unit = modalUnit(dbPath, 'owner-2', dom, {
      roundDriver: () => ({
        maxRounds: 4,
        authorize: () => true,
        perform: async () => assert.fail('核查收敛后不应执行工具'),
        model: async () => [{ kind: 'token', delta: '继续完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }]
      })
    });
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
    await unit.host.prepare(unit.session, '继续完成', {}, unit.config);
    const turn = ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
    const backdrop = await waitForDialog(dom);
    assert.match(backdrop.textContent, /上次运行需要核对/);
    assert.match(backdrop.textContent, /待核查步骤/);
    assert.match(backdrop.textContent, /1 项（写入文件）/);
    assert.match(backdrop.textContent, /RESULT_UNKNOWN/);
    assert.match(backdrop.textContent, /changeRev 1/);
    assert.ok(recoveryActionButton(dom, 'verified_applied'), '必须有确认已生效');
    assert.ok(recoveryActionButton(dom, 'not_applied'), '必须有确认未生效');
    assert.ok(recoveryActionButton(dom, 'abandon'), '必须有放弃旧任务');
    assert.ok(recoveryActionButton(dom, 'cancel'), '必须有暂不处理');
    assert.equal(confirmCalls.length, 0, '应用内核查不得调用 window.confirm');

    recoveryActionButton(dom, 'verified_applied').click();
    const decision = await turn;
    const reconcile = unit.requests.find(request => request.op === 'reconcile_step');
    assert.ok(reconcile, '必须提交 reconcile_step');
    assert.equal(reconcile.data.resolution, 'verified_applied');
    assert.equal(reconcile.data.mutated, true);
    assert.equal(unit.requests.filter(request => request.op === 'begin').length, 1, '同一轮只能开一份运行日记');
    assert.equal(decision.outcome, 'incomplete');
    assert.equal(decision.reason, 'CHECK_STALE');
    const snapshot = unit.host.ledgerSnapshot(unit.session);
    assert.equal(snapshot.changeRev, 2);
    assert.equal(snapshot.reason, 'CHECK_STALE');
    assert.equal(recoveryBackdrop(dom), null, '核查完成后弹窗必须卸载');
  } finally {
    if (originalConfirm === undefined) delete globalThis.confirm;
    else globalThis.confirm = originalConfirm;
  }
});

test('应用内恢复核查：Esc、取消与遮罩只关闭弹窗，保持 RESULT_UNKNOWN 阻塞且零执行', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'recovery-cancel-'));
  const dbPath = path.join(dir, 'pending.json');
  await createPendingRecovery(dbPath);
  const attempts = [
    ['esc', dom => dom.dispatch('keydown', { key: 'Escape' })],
    ['cancel', dom => recoveryActionButton(dom, 'cancel').click()],
    ['backdrop', dom => recoveryBackdrop(dom).click()]
  ];
  for (const [label, close] of attempts) {
    const dom = createRecoveryDom();
    const unit = modalUnit(dbPath, `owner-${label}`, dom, {
      roundDriver: () => ({
        maxRounds: 1,
        authorize: () => true,
        perform: async () => assert.fail('阻塞期间不得执行工具'),
        model: async () => assert.fail('阻塞期间不得调用模型')
      })
    });
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
    await unit.host.prepare(unit.session, '继续', {}, unit.config);
    const turn = ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
    await waitForDialog(dom);
    close(dom);
    await assert.rejects(turn, /RESULT_UNKNOWN/, label);
    assert.equal(unit.requests.some(request => request.op === 'reconcile_step'), false, label);
    assert.equal(unit.requests.some(request => request.op === 'abandon'), false, label);
    assert.equal(unit.host.recover(unit.session).pending, true, label);
    assert.equal(recoveryBackdrop(dom), null, label);
  }
});

test('应用内恢复核查：确认未生效不递增修订，核查收敛后本轮继续', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'recovery-not-applied-'));
  const dbPath = path.join(dir, 'pending.json');
  await createPendingRecovery(dbPath);
  const dom = createRecoveryDom();
  const unit = modalUnit(dbPath, 'owner-2', dom, {
    roundDriver: () => ({
      maxRounds: 2,
      authorize: () => true,
      perform: async () => assert.fail('not_applied 后不应执行工具'),
      model: async () => [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }]
    })
  });
  const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await unit.host.prepare(unit.session, '继续', {}, unit.config);
  const turn = ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  await waitForDialog(dom);
  recoveryActionButton(dom, 'not_applied').click();
  const decision = await turn;
  const reconcile = unit.requests.find(request => request.op === 'reconcile_step');
  assert.ok(reconcile);
  assert.equal(reconcile.data.resolution, 'not_applied');
  assert.equal(reconcile.data.mutated, false);
  assert.equal(decision.outcome, 'success');
  const snapshot = unit.host.ledgerSnapshot(unit.session);
  assert.equal(snapshot.changeRev, 1);
  assert.equal(snapshot.verdict, 'verified');
});

test('应用内恢复核查：放弃旧任务需二次确认，确认后结束旧运行且不重放', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'recovery-abandon-'));
  const dbPath = path.join(dir, 'pending.json');
  await createPendingRecovery(dbPath);
  const dom = createRecoveryDom();
  const unit = modalUnit(dbPath, 'owner-2', dom, {
    roundDriver: () => ({
      maxRounds: 1,
      authorize: () => true,
      perform: async () => assert.fail('放弃时不得执行工具'),
      model: async () => assert.fail('放弃时不得调用模型')
    })
  });
  const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await unit.host.prepare(unit.session, '继续', {}, unit.config);
  const turn = ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  await waitForDialog(dom);
  recoveryActionButton(dom, 'abandon').click();
  assert.equal(unit.requests.some(request => request.op === 'abandon'), false, '第一次点击不得放弃');
  assert.ok(recoveryActionButton(dom, 'abandon-confirm'), '放弃必须二次确认');
  recoveryActionButton(dom, 'abandon-confirm').click();
  await assert.rejects(turn, /RESULT_UNKNOWN/);
  const abandon = unit.requests.find(request => request.op === 'abandon');
  assert.ok(abandon, '确认后必须提交 abandon');
  assert.equal(abandon.confirmed, true);

  const nextDom = createRecoveryDom();
  const next = modalUnit(dbPath, 'owner-3', nextDom, {
    roundDriver: () => ({
      maxRounds: 1,
      authorize: () => true,
      perform: async () => assert.fail('无工具'),
      model: async () => [{ kind: 'token', delta: '重新开始' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }]
    })
  });
  const nextCtx = frozenFunctions(next, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await next.host.prepare(next.session, '重新开始', {}, next.config);
  const decision = await nextCtx.lnr({ session: next.session, root: next.session.project, config: next.config, mode: 'agent', messages: [] });
  assert.equal(decision.outcome, 'success');
  assert.equal(recoveryBackdrop(nextDom), null);
});

test('显式 confirmAbandon 优先于应用内弹窗，并保留放弃/拒绝两种语义', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'recovery-explicit-'));
  const dbPath = path.join(dir, 'pending.json');
  await createPendingRecovery(dbPath);
  const rejectedDom = createRecoveryDom();
  const calls = [];
  const rejected = modalUnit(dbPath, 'owner-2', rejectedDom, {
    confirmAbandon: async (session, recovered) => { calls.push(recovered.reason); return false; },
    roundDriver: () => ({
      maxRounds: 1, authorize: () => true,
      perform: async () => assert.fail('无工具'), model: async () => assert.fail('不得调用模型')
    })
  });
  const rejectedCtx = frozenFunctions(rejected, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await rejected.host.prepare(rejected.session, '继续', {}, rejected.config);
  await assert.rejects(rejectedCtx.lnr({ session: rejected.session, root: rejected.session.project, config: rejected.config, mode: 'agent', messages: [] }), /RESULT_UNKNOWN/);
  assert.deepEqual(calls, ['RESULT_UNKNOWN']);
  assert.equal(rejectedDom.body.children.length, 0, '显式确认函数存在时不得挂载弹窗');

  const abandonedDom = createRecoveryDom();
  const abandoned = modalUnit(dbPath, 'owner-3', abandonedDom, {
    confirmAbandon: async () => true,
    roundDriver: () => ({
      maxRounds: 1, authorize: () => true,
      perform: async () => assert.fail('无工具'), model: async () => assert.fail('不得调用模型')
    })
  });
  const abandonedCtx = frozenFunctions(abandoned, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await abandoned.host.prepare(abandoned.session, '继续', {}, abandoned.config);
  await assert.rejects(abandonedCtx.lnr({ session: abandoned.session, root: abandoned.session.project, config: abandoned.config, mode: 'agent', messages: [] }), /RESULT_UNKNOWN/);
  assert.ok(abandoned.requests.some(request => request.op === 'abandon'));
  assert.equal(abandonedDom.body.children.length, 0);
});

test('独立路径插话：工具前同步与轮次取走按同一条目只累计一次 goalRev', async () => {
  const session = { id: 'steer-dedup', project: '/tmp/steer-dedup', memory: [] };
  let queued = false, round = 0, performed = 0;
  const unit = fixture({
    request: async (_, body) => ({ ok: true, context: '', root: body.root, diagnostics: [] }),
    roundDriver: () => ({
      maxRounds: 6,
      authorize: () => true,
      perform: async () => {
        performed += 1;
        if (!queued) {
          queued = true;
          session._steerQueue = [{ text: '再运行 `npm test`', semanticText: '再运行 `npm test`' }];
        }
        return { ok: true, mutated: true };
      },
      model: async () => {
        round += 1;
        if (round === 1) return [
          { kind: 'toolCall', index: 0, id: 'a', name: 'edit', arguments: JSON.stringify({ path: 'a.js' }) },
          { kind: 'toolCall', index: 1, id: 'b', name: 'edit', arguments: JSON.stringify({ path: 'b.js' }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ];
        return [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
      }
    })
  });
  const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await unit.host.prepare(session, '修改两个文件', {}, unit.config);
  await ctx.lnr({ session, root: session.project, config: unit.config, mode: 'agent', messages: [] });
  assert.equal(performed, 2);
  assert.equal(unit.host.ledgerSnapshot(session).goalRev, 1, '同一插话不得重复递增 goalRev');
});

// 实测 run_id 327cc49f：验证脚本生成 __pycache__ 等副产物让执行器回报 mutated:true。
// 冻结宿主必须保留这次通过证据，并把一致的 changeRev 写入日记，不能自动重跑烧预算。
test('冻结宿主 lnr/eM：验证命令自身带 mutated 副产物不触发 CHECK_STALE 重跑', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'self-mutated-'));
  const dbPath = path.join(dir, 'self.json');
  const db = createFileJournalDb(dbPath);
  let round = 0;
  const unit = fixture({
    recordRuns: true,
    invoke: db('owner-1'),
    roundDriver: () => ({
      maxRounds: 6,
      authorize: () => true,
      perform: async call => call.type === 'bash'
        ? { ok: true, exitCode: 0, content: '722/722\nALL GREEN', mutated: true, changedFiles: 2 }
        : { ok: true, mutated: true },
      model: async () => {
        round += 1;
        if (round === 1) return [
          { kind: 'toolCall', index: 0, id: 'e1', name: 'edit', arguments: JSON.stringify({ path: 'sum.mjs' }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ];
        if (round === 2) return [
          { kind: 'toolCall', index: 0, id: 'v1', name: 'bash', arguments: JSON.stringify({ command: 'bash product/recon/run_offline.sh' }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ];
        return [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
      }
    })
  });
  const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await unit.host.prepare(unit.session, '修正 sum.mjs 并运行 `bash product/recon/run_offline.sh`', {}, unit.config);
  const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  assert.equal(decision.outcome, 'success');
  assert.equal(decision.reason, null);
  assert.equal(round, 3, '通过后不得再因 CHECK_STALE 自动重跑');
  const snap = unit.host.ledgerSnapshot(unit.session);
  assert.equal(snap.rev, 1);
  assert.equal(snap.changeRev, 1);
  assert.equal(snap.verdict, 'verified');
  assert.equal(snap.evidence[0].changeRev, 1);
  const stored = Object.values(JSON.parse(fs.readFileSync(dbPath, 'utf8')).runs)[0].at(-1);
  assert.equal(stored.changeRev, 1, 'Rust change_rev 与证据 rev 一致');
  assert.equal(stored.ledger.evidence[0].changeRev, 1);
});

// 真机 run 54da11e8：唯一写操作是 write_file 到 /var/folders/.../mrdayone-scratch/.../ocr.swift。
// 冻结宿主必须把真实写入记入回执/摘要，同时不推进账本修订、不武装验证义务、不自动重跑。
test('冻结宿主 lnr/eM：外部 scratch 写入不触发 CHECK_MISSING，工作区证据修订与 Rust change_rev 保持 0', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'external-scratch-'));
  const dbPath = path.join(dir, 'external.json');
  const base = createFileJournalDb(dbPath)('owner-1');
  const requests = [];
  const invoke = async (command, payload = {}) => {
    if (command === 'agent_journal') requests.push(structuredClone(payload.request));
    return base(command, payload);
  };
  const scratchFile = '/var/folders/ab/cd/T/mrdayone-scratch/mxnzlwt1450h/ocr.swift';
  const summaries = [];
  let round = 0;
  const unit = fixture({
    recordRuns: true,
    invoke,
    summary: record => summaries.push(record),
    roundDriver: () => ({
      maxRounds: 4,
      authorize: () => true,
      perform: async call => call.type === 'write_file' && call.path === scratchFile
        ? { ok: true, mutated: true, path: scratchFile }
        : { ok: true, mutated: true },
      model: async () => {
        round += 1;
        if (round === 1) return [
          { kind: 'toolCall', index: 0, id: 'w1', name: 'write_file', arguments: JSON.stringify({ path: scratchFile, content: 'print("ocr")' }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ];
        return [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
      }
    })
  });
  const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await unit.host.prepare(unit.session, '写一个临时 OCR 脚本读取图片文字', {}, unit.config);
  const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  assert.equal(decision.outcome, 'success');
  assert.equal(decision.reason, null);
  assert.equal(round, 2, '外部写入后不得因 CHECK_MISSING 自动重跑');
  const snap = unit.host.ledgerSnapshot(unit.session);
  assert.equal(snap.rev, 0);
  assert.equal(snap.changeRev, 0);
  assert.equal(snap.verdict, 'not_required');
  assert.equal(snap.reason, null);
  const receipt = requests.filter(request => request.op === 'receipt').at(-1).data;
  assert.equal(receipt.mutated, true, '外部写入仍如实记录 mutated');
  assert.equal(receipt.workspaceMutated, false);
  assert.equal(receipt.verification, 'not_required');
  assert.equal(receipt.changeRev, 0);
  const stored = Object.values(JSON.parse(fs.readFileSync(dbPath, 'utf8')).runs)[0].at(-1);
  assert.equal(stored.changeRev, 0, '外部写入不得推进 Rust change_rev');
  assert.equal(summaries.length, 1);
  assert.deepEqual(summaries[0].files, [scratchFile]);
  assert.match(summaries[0].did.join('\n'), /write_file/);
});

test('冻结宿主 lnr/eM：复现 a9ed46a3 说明文不误提取，隐式子目录与裸脚本匹配，补救提示透出期望 dir', async () => {
  const npmPass = { ok: true, exitCode: 0, content: 'ℹ tests 1\nℹ pass 1\nℹ fail 0' };
  const cargoPass = { ok: true, exitCode: 0, content: 'test result: ok. 907 passed; 0 failed;' };
  const offlinePass = { ok: true, exitCode: 0, content: '980/980\nALL GREEN' };
  const toolCall = (id, name, args) => ({ kind: 'toolCall', index: 0, id, name, arguments: JSON.stringify(args) });
  const doneCalls = [{ kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }];

  // 1) 复现 a9ed46a3：含“建议门槛：...”“还没在 `9dadbfa` 树上补全确认”说明文，另要求跑通三项；
  //    分别在 product/app、product/app/src-tauri 与根目录执行 bash product/recon/run_offline.sh 后一次收口成功。
  {
    let round = 0;
    const unit = fixture({
      roundDriver: () => ({
        maxRounds: 6,
        authorize: () => true,
        perform: async call => {
          if (call.command.includes('cargo')) return cargoPass;
          if (call.command.includes('run_offline.sh')) return offlinePass;
          return npmPass;
        },
        model: async () => {
          round += 1;
          if (round === 1) return [toolCall('c1', 'bash', { command: 'cargo test --locked --lib', cwd: 'product/app/src-tauri' }), ...doneCalls];
          if (round === 2) return [toolCall('c2', 'bash', { command: 'npm test', cwd: 'product/app' }), ...doneCalls];
          if (round === 3) return [toolCall('c3', 'bash', { command: 'bash product/recon/run_offline.sh' }), ...doneCalls];
          return [{ kind: 'token', delta: '全绿' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        }
      })
    });
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
    const prompt = '背景说明：建议门槛：Rust 单测（`cargo test --locked --lib`）、前端回归（`product/app` `npm test`）、完整 `run_offline.sh` 全绿，还没在 `9dadbfa` 树上补全确认。请跑通 `cargo test --locked --lib`、`npm test`、`run_offline.sh`。';
    await unit.host.prepare(unit.session, prompt, {}, unit.config);
    const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
    assert.equal(decision.outcome, 'success');
    assert.equal(decision.reason, null);
    assert.equal(round, 4);
  }

  // 2) 显式 cd product/app && npm test：先在 /tmp/fake 跑失败并被拒，补救提示必须明确带出期望目录，按提示补跑后成功
  {
    const prompts = [];
    let round = 0;
    const unit = fixture({
      roundDriver: () => ({
        maxRounds: 6,
        authorize: () => true,
        perform: async () => npmPass,
        model: async messages => {
          round += 1;
          prompts.push(messages.at(-1)?.content || '');
          if (round === 1) return [toolCall('f1', 'bash', { command: 'cd /tmp/fake && npm test' }), ...doneCalls];
          if (round === 2) return [{ kind: 'token', delta: '已完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
          if (round === 3) return [toolCall('p1', 'bash', { command: 'npm test', cwd: 'product/app' }), ...doneCalls];
          return [{ kind: 'token', delta: '已在正确目录通过' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        }
      })
    });
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
    await unit.host.prepare(unit.session, '在 `cd product/app && npm test` 通过前不要停', {}, unit.config);
    const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
    assert.equal(decision.outcome, 'success');
    assert.equal(round, 4);
    assert.match(prompts[2], /待通过必检项：cd "\/临时 项目\/root\/product\/app" && npm test。/);
  }
});

test('createContextHost 自动交接：仅在成功且无排队/交互/后台时触发，单次渲染且带首条 user 桥接', async () => {
  const longHistory = [
    { role: 'user', content: '请修复全部阻塞点并保持双协议合法。' },
    { role: 'assistant', content: '已检查 protocol.rs 与 brain.py。' },
    { role: 'user', content: '继续处理自动交接与前端接线。' },
    { role: 'assistant', content: '正在修复异步竞态与参数透传。' },
    { role: 'user', content: '补充单测。' },
    { role: 'assistant', content: '已完成。' },
  ];

  // 0) 默认未显式开启 autoHandoffEnabled 时，即使上下文到达 180k / 960k / 窗口上限且 >= 6 条消息，也绝不自动新建或切换会话
  for (const usedTotal of [180000, 960000, 1000000]) {
    let defaultHandoffs = 0;
    const unit = fixture({
      isCurrent: () => true,
      contextLimit: () => 960000,
      autoHandoff: async () => { defaultHandoffs++; return { id: 'never-created' }; },
      roundDriver: () => ({
        maxRounds: 2,
        authorize: () => true,
        perform: async () => ({ ok: true }),
        model: async () => [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }],
      }),
    });
    unit.session.name = '默认不重开';
    unit.session.memory = { recent: [...longHistory] };
    unit.session._ctxRealFloor = { total: usedTotal };
    await unit.host.prepare(unit.session, '修改并说明', {}, unit.config);
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
    await ctx.lnr({
      session: unit.session,
      root: unit.session.project,
      config: { ...unit.config, model: 'workbuddy/hy4flash-free', reportedContext: 960000 },
      mode: 'agent',
      messages: [],
    });
    assert.equal(defaultHandoffs, 0, `默认关闭时 total=${usedTotal} 绝不自动新建会话`);
  }

  // 1) roundDriver 成功路径（显式开启 autoHandoffEnabled）：正常触发；失败/incomplete/unattended/notice/排队消息/非当前会话均不触发
  for (const scenario of [
    { name: 'success', expectHandoff: true },
    { name: 'incomplete', outcome: 'incomplete', reason: 'CHECK_MISSING', expectHandoff: false },
    { name: 'unattended', unattended: true, expectHandoff: false },
    { name: 'notice', notice: { text: 'timer' }, expectHandoff: false },
    { name: 'pendingSends', pendingSends: [{ text: '下一条' }], expectHandoff: false },
    { name: 'followupDrain', followupDrain: true, expectHandoff: false },
    { name: 'steerQueue', steerQueue: [{ text: '插话' }], expectHandoff: false },
    { name: 'notCurrent', isCurrent: false, expectHandoff: false },
    { name: 'thrown', throwErr: true, expectHandoff: false },
  ]) {
    let handoffs = 0;
    let unit;
    unit = fixture({
      isCurrent: () => scenario.isCurrent ?? true,
      autoHandoff: async () => { handoffs++; return { id: 'next-1' }; },
      roundDriver: () => ({
        maxRounds: 2,
        authorize: () => true,
        perform: async () => ({ ok: true }),
        model: async () => {
          if (scenario.throwErr) throw new Error('network boom');
          if (scenario.steerQueue) unit.session._steerQueue = [{ text: '后插话' }];
          if (scenario.outcome === 'incomplete') {
            return [{ kind: 'token', delta: '未跑测试' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
          }
          return [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        },
      }),
    });
    unit.session.name = '会话A';
    unit.session.memory = { recent: [...longHistory] };
    unit.session._ctxRealFloor = { total: 950 };
    if (scenario.pendingSends) unit.session._pendingSends = scenario.pendingSends;
    if (scenario.followupDrain) unit.session._followupDrainInFlight = true;
    const typed = scenario.outcome === 'incomplete' ? '运行 `npm test` 后完成' : '修改并说明';
    await unit.host.prepare(unit.session, typed, { unattended: scenario.unattended, notice: scenario.notice }, unit.config);
    const runOpts = {
      session: unit.session,
      root: unit.session.project,
      config: { ...unit.config, autoHandoffEnabled: true, autoHandoffLimit: 1000, autoHandoffRatio: 0.75 },
      mode: 'agent',
      notice: scenario.notice,
      messages: [],
    };
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
    if (scenario.throwErr) {
      await assert.rejects(ctx.lnr(runOpts), /network boom/);
    } else {
      await ctx.lnr(runOpts);
    }
    assert.equal(handoffs, scenario.expectHandoff ? 1 : 0, scenario.name);
  }

  // 2) 旧循环路径：awaitingUserReply / planOffer / lastError / cancelledByUser 不触发；异步失败必须清理 _autoHandoffPending
  for (const badState of [
    { _lastRunState: { outcome: 'awaiting_user' } },
    { _lastRunState: { awaitingUserReply: true } },
    { _lastRunState: { mode: 'plan' } },
    { memoryExtra: { role: 'assistant', content: '方案', _ideMeta: { planOffer: true } } },
    { _lastRunState: { outcome: 'failed', error: 'boom' } },
    { _lastRunState: { cancelledByUser: true } },
    { lastError: 'err' },
  ]) {
    let handoffs = 0;
    const unit = fixture({
      isCurrent: () => true,
      autoHandoff: async () => { handoffs++; return { id: 'next-2' }; },
    });
    unit.session.name = '旧循环';
    unit.session.memory = { recent: [...longHistory, ...(badState.memoryExtra ? [badState.memoryExtra] : [])] };
    unit.session._ctxRealFloor = { total: 950 };
    if (badState._lastRunState) unit.session._lastRunState = badState._lastRunState;
    if (badState.lastError) unit.session.lastError = badState.lastError;
    await unit.host.prepare(unit.session, '继续', {}, unit.config);
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: async () => {} });
    await ctx.lnr({
      session: unit.session,
      root: unit.session.project,
      config: { ...unit.config, autoHandoffEnabled: true, autoHandoffLimit: 1000, autoHandoffRatio: 0.75 },
      messages: [],
    });
    assert.equal(handoffs, 0);
  }

  // _autoHandoffPending 在异步失败后必须被清理
  {
    const unit = fixture({
      isCurrent: () => true,
      autoHandoff: async () => { throw new Error('create failed'); },
    });
    unit.session.name = '失败清理';
    unit.session.memory = { recent: [...longHistory] };
    unit.session._ctxRealFloor = { total: 950 };
    await unit.host.prepare(unit.session, '继续', {}, unit.config);
    const ctx = frozenFunctions(unit, { __olWave3LegacyRun: async () => {} });
    await ctx.lnr({
      session: unit.session,
      root: unit.session.project,
      config: { ...unit.config, autoHandoffEnabled: true, autoHandoffLimit: 1000, autoHandoffRatio: 0.75 },
      messages: [],
    });
    assert.equal(unit.session._autoHandoffPending, false);
    assert.equal(Boolean(unit.session._autoHandoffDone), false);
  }

  // 3) 从已补丁 dist 提取真实 HOST（含 t$/QQ/XQ/q$ 异步竞态）：严格渲染 1 个助手气泡，且 memory 首条为 user 桥接
  const hostStart = bundle.indexOf('/* __OL_CONTEXT_HOST_START__ */');
  const hostEnd = bundle.indexOf('/* __OL_CONTEXT_HOST_END__ */');
  assert.ok(hostStart >= 0 && hostEnd > hostStart, 'dist main bundle must carry HOST anchors');
  const hostSection = bundle.slice(hostStart, hostEnd);
  let capturedDeps = null;
  const createdSessions = [];
  const tCalls = [];
  let pCalls = 0;
  let qqPromise = null;
  const simSessions = [];
  function renderMsg(role, content, sess) {
    sess.container.children.push({ role, content, className: 'msg ' + role });
  }
  async function simQQ(idx) {
    await Promise.resolve(); // 模拟 await EQ() 异步微任务
    const s = simSessions[idx];
    if (!s || s._rendered) return;
    s._rendered = true;
    for (const m of s.memory.recent) {
      if (m.role !== 'assistant' && m._ideMeta?.notice?.quiet) continue;
      renderMsg(m.role, m.content, s);
    }
  }
  const hostCtx = vm.createContext({
    __olCreateContextHost: d => { capturedDeps = d; return {}; },
    B3: () => true, G3: () => false, l1: async () => ({}), s1: () => ({}), z3: {}, d2: '',
    __olSettingsPath: () => 'settings.json', J: { homeDir: async () => '/tmp', invoke: async () => ({}) },
    eqe: c => c?.type, E4: () => true,
    Q: () => simSessions[0],
    $: () => {},
    p$: () => { pCalls++; },
    q$: (role, text, sess) => renderMsg(role, text, sess),
    t$: (title, mode, project, reuse) => {
      tCalls.push({ title, mode, project, reuse });
      const created = {
        id: 'created-1', name: title, mode, project,
        container: { children: [], querySelector: () => created.container.children[0] || null },
        memory: { recent: [], push(m) { this.recent.push(m); } },
      };
      simSessions.push(created);
      createdSessions.push(created);
      qqPromise = simQQ(simSessions.length - 1);
      return created;
    },
    E$: () => 1000, oZ: () => 1000,
    eM: async () => {}, N8e: () => {}, x5e: () => {}, C3e: { start: () => {} },
    window: {}, document: {}, console, Promise, JSON, Set, Array, Number, String, Boolean, Error, Date,
  });
  vm.runInContext(hostSection + ';__olContextHost();', hostCtx);
  assert.ok(capturedDeps && typeof capturedDeps.autoHandoff === 'function');
  const sourceSession = {
    id: 'orig-1', name: '原项目会话', mode: 'agent', project: '/tmp/my-repo',
    goal: { title: 'Keep Goal', steps: ['s1'] },
    _runGen: 1, memory: { recent: [...longHistory] }, _ctxRealFloor: { total: 950 },
  };
  simSessions.push(sourceSession);
  const host = createContextHost({
    setting: () => true, memoryEnabled: () => false, refreshSettings: async () => {},
    invoke: async () => ({ enabled: false }),
    request: async () => ({ ok: true, context: '', diagnostics: [] }),
    notify: () => {}, manualPersistence: () => false, toolName: c => c.type, succeeded: () => true,
    isCurrent: capturedDeps.isCurrent,
    autoHandoffEnabled: capturedDeps.autoHandoffEnabled,
    contextLimit: capturedDeps.contextLimit,
    autoHandoff: capturedDeps.autoHandoff,
  });
  await host.prepare(sourceSession, '继续', {}, {});
  await host.run({ session: sourceSession, root: sourceSession.project, config: { autoHandoffEnabled: true, autoHandoffLimit: 1000, autoHandoffRatio: 0.75 }, messages: [] }, async () => 'ok');
  await qqPromise;
  assert.equal(tCalls.length, 1);
  assert.deepEqual(tCalls[0], { title: '原项目会话 · 续', mode: 'agent', project: '/tmp/my-repo', reuse: false });
  const created = createdSessions[0];
  assert.deepEqual(created.goal, { title: 'Keep Goal', steps: ['s1'] });
  assert.equal(created.memory.recent.length, 2);
  assert.equal(created.memory.recent[0].role, 'user', '新会话首条必须是 user 桥接');
  assert.equal(created.memory.recent[0]._ideMeta?.notice?.quiet, true);
  assert.equal(created.memory.recent[1].role, 'assistant');
  assert.equal(created.container.children.length, 1, '异步 QQ/XQ 竞态下 DOM 只能渲染 1 次交接气泡');
  assert.equal(created.container.children[0].role, 'assistant');
  assert.equal(sourceSession._autoHandoffDone, true);
  assert.equal(sourceSession._lastRunState?.autoHandoffDone, true);
  assert.equal(pCalls, 1);
});

// 连续两轮会话回归（2026-12-16 线 2）：
// 第 1 轮写入丢失回执 → RESULT_UNKNOWN 进入 reconcile；第 2 轮 prepare() 接续时，
// 旧运行处于阻塞态，不得再向日记重发 cancel（journal.rs 以 STALE_GENERATION 拒绝，
// 旧实现把它误报成“无法保存运行记录，已暂停写入。”并覆盖既有阻塞），open() 只提示
// 一次；阻塞期间写入/外部脚本（app script）必须真实拦住，只读查询（app apps）可用。
test('连续两轮会话：RESULT_UNKNOWN 阻塞后 prepare 不重发无效 cancel、不误报存储不可用且脚本旁路被拦', async () => {
  const dir = fs.mkdtempSync(path.join(scratch, 'two-turn-reconcile-'));
  const dbPath = path.join(dir, 'session.json');
  const base = createFileJournalDb(dbPath)('owner-1');
  const requests = [];
  const invoke = async (command, payload = {}) => {
    if (command === 'agent_journal') requests.push(structuredClone(payload.request));
    return base(command, payload);
  };
  const notices = [];
  const dom = createRecoveryDom();
  const counts = { blockedScript: 0, allowedApps: 0, missingScript: 0, missingApps: 0 };
  const unit = fixture({
    recordRuns: true,
    invoke,
    document: dom,
    notify: text => notices.push(text)
  });
  unit.session.container = { getClientRects: () => [1] };
  let turnIndex = 0;
  const context = frozenFunctions(unit, {
    __olWave3LegacyRun: async options => {
      turnIndex += 1;
      const run = { session: options.session, mode: 'agent' };
      unit.host.bind(run);
      if (turnIndex === 1) {
        const lost = await unit.host.tool(null, { type: 'write', path: 'sum.mjs', content: 'x' }, options.root, run,
          async () => ({ ok: true, completed: false }));
        assert.equal(lost.failure?.code, 'RESULT_UNKNOWN', '写入丢失回执必须进入 RESULT_UNKNOWN');
        // 同一运行在阻塞态下继续调用外部脚本：必须拒绝且不执行。
        await assert.rejects(
          unit.host.tool(null, { type: 'app', app: 'Terminal', action: 'script', script: 'do shell script "touch x"' }, options.root, run,
            async () => { counts.blockedScript += 1; return { ok: true, content: 'script ran' }; }),
          /RESULT_UNKNOWN/
        );
        assert.equal(counts.blockedScript, 0, '阻塞后 app(script) 旁路必须被拦住');
        const apps = await unit.host.tool(null, { type: 'app', action: 'apps' }, options.root, run,
          async () => { counts.allowedApps += 1; return { ok: true, content: 'Finder' }; });
        assert.equal(apps.ok, true, '只读 app(apps) 查询保持可用');
        assert.equal(counts.allowedApps, 1);
        // 快照缺失时写入/脚本不得裸放行；只读查询按需保持可用。
        const unbound = { session: { id: 'unprepared-session' } };
        const missingScript = await unit.host.tool(null, { type: 'app', app: 'Terminal', action: 'script', script: 'x' }, options.root, unbound,
          async () => { counts.missingScript += 1; return { ok: true, content: 'ran' }; });
        assert.equal(missingScript.ok, false);
        assert.equal(missingScript.failure?.attempted, false);
        assert.equal(missingScript.failure?.code, 'RESULT_UNKNOWN');
        assert.equal(counts.missingScript, 0, '快照缺失时外部脚本不得裸放行');
        const missingWrite = await unit.host.tool(null, { type: 'write', path: 'a.js', content: 'x' }, options.root, unbound,
          async () => { counts.missingScript += 1; return { ok: true }; });
        assert.equal(missingWrite.failure?.code, 'RESULT_UNKNOWN');
        assert.equal(counts.missingScript, 0, '快照缺失时写入不得裸放行');
        const missingApps = await unit.host.tool(null, { type: 'app', action: 'apps' }, options.root, unbound,
          async () => { counts.missingApps += 1; return { ok: true, content: 'Finder' }; });
        assert.equal(missingApps.ok, true);
        assert.equal(counts.missingApps, 1, '只读查询在快照缺失时保持可用');
        return { phase: 'blocked' };
      }
      return { phase: 'recovered' };
    }
  });

  await unit.host.prepare(unit.session, '先改 sum.mjs 再运行 `npm test`', {}, unit.config);
  const first = await context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  assert.equal(first.phase, 'blocked');
  assert.equal(notices.filter(text => text.includes('无法保存运行记录')).length, 0);
  assert.equal(notices.filter(text => text.includes('上次操作结果未确认')).length, 1, '第 1 轮只提示一次阻塞');

  const beforeSecond = requests.length;
  await unit.host.prepare(unit.session, '继续核对并恢复', {}, unit.config);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(requests.slice(beforeSecond).some(request => request.op === 'cancel'), false,
    'prepare 不得对 reconcile 阻塞态旧运行重发 cancel');
  assert.equal(notices.filter(text => text.includes('无法保存运行记录')).length, 0,
    'prepare 不得误报“无法保存运行记录，已暂停写入。”');
  assert.equal(notices.filter(text => text.includes('上次操作结果未确认')).length, 1,
    'prepare 阶段不得重复弹出阻塞提示');

  const second = context.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  const backdrop = await waitForDialog(dom);
  assert.match(backdrop.textContent, /上次运行需要核对/);
  const during = notices.slice();
  assert.equal(during.filter(text => text.includes('无法保存运行记录')).length, 0);
  assert.equal(during.filter(text => text.includes('上次操作结果未确认')).length, 2,
    '第 2 轮 open() 只提示一次，不重复弹出两次');
  // 等待用户核查期间仍处于阻塞态，写入/脚本必须继续被拦住。
  const waitingRun = { session: unit.session };
  await assert.rejects(
    unit.host.tool(null, { type: 'app', app: 'Terminal', action: 'script' }, unit.session.project, waitingRun,
      async () => { counts.blockedScript += 1; return { ok: true }; }),
    /RESULT_UNKNOWN/
  );
  assert.equal(counts.blockedScript, 0, '核查等待期间 app(script) 仍被拦住');
  recoveryActionButton(dom, 'not_applied').click();
  const recovered = await second;
  assert.equal(recovered.phase, 'recovered', '核对收敛后第 2 轮恢复执行');
  assert.equal(requests.some(request => request.op === 'cancel'), false, '全程不得发送无效 cancel');
  assert.equal(requests.filter(request => request.op === 'reconcile_step').length, 1);
  assert.equal(requests.filter(request => request.op === 'reconcile_step')[0].data.resolution, 'not_applied');
  assert.equal(requests.filter(request => request.op === 'begin').length, 2, '第 2 轮核对收敛后开出新运行日记');
  assert.equal(notices.filter(text => text.includes('无法保存运行记录')).length, 0);
  assert.equal(notices.filter(text => text.includes('上次操作结果未确认')).length, 2,
    '两轮各一次阻塞提示，第 2 轮内部不重复');
});

test('冻结宿主：工具前同步功能插话 goalRev 一次，交互任务静态截图判 CHECK_MISSING，browser assert 后收敛', async () => {
  const url = 'http://127.0.0.1:62445/index.html';
  let round = 0;
  const unit = fixture({
    roundDriver: () => ({
      maxRounds: 6,
      authorize: () => true,
      perform: async call => {
        if (call.type === 'write_file') return { ok: true, mutated: true };
        if (call.type === 'browser' && call.action === 'screenshot') {
          return { type: 'browser', path: 'screenshot', browserUrl: url, ok: true, content: '截图' };
        }
        if (call.type === 'browser' && call.action === 'assert') {
          return {
            type: 'browser', path: 'assert', action: 'assert', browserUrl: url, ok: true,
            browserResult: '{"exists":true,"visible":true}', content: '{"exists":true,"visible":true}'
          };
        }
        assert.fail(`unexpected tool ${call.type}/${call.action || ''}`);
      },
      model: async () => {
        round++;
        if (round === 1) return [
          { kind: 'toolCall', index: 0, id: 'w1', name: 'write_file', arguments: JSON.stringify({
            path: 'index.html', content: '<html><body><div id="out">0</div></body></html>'
          }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ];
        if (round === 2) {
          unit.session._steerQueue = [{ text: '加上可拖动滑块并联动筛选', semanticText: '加上可拖动滑块并联动筛选' }];
          return [
            { kind: 'toolCall', index: 0, id: 's1', name: 'browser', arguments: JSON.stringify({ action: 'screenshot', url }) },
            { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
          ];
        }
        if (round === 3) return [{ kind: 'token', delta: '完成' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
        if (round === 4) return [
          { kind: 'toolCall', index: 0, id: 'a1', name: 'browser', arguments: JSON.stringify({
            action: 'assert', url, selector: '#out', text: '75'
          }) },
          { kind: 'finishReason', reason: 'tool_calls' }, { kind: 'done' }
        ];
        return [{ kind: 'token', delta: '已通过交互验证' }, { kind: 'finishReason', reason: 'stop' }, { kind: 'done' }];
      }
    })
  });
  const ctx = frozenFunctions(unit, { __olWave3LegacyRun: () => assert.fail('legacy selected') });
  await unit.host.prepare(unit.session, '修改页面', {}, unit.config);
  const decision = await ctx.lnr({ session: unit.session, root: unit.session.project, config: unit.config, mode: 'agent', messages: [] });
  assert.equal(decision.outcome, 'success');
  assert.equal(round, 5, '静态截图后必须收到 CHECK_MISSING 并补一次真实交互断言');
  const snap = unit.host.ledgerSnapshot(unit.session);
  assert.equal(snap.goalRev, 1, 'syncQueuedSteers 与轮次取走只能计一次');
  assert.equal(snap.interactionRequired, true);
  assert.equal(snap.verdict, 'verified');
  assert.equal(snap.evidence.some(item => item.facts?.strength === 'assert'), true);
});

test('M2: normal turn advance preserves automaticFactory instance and batch state without dropping', async () => {
  const unit = fixture();
  let created = 0, dropped = 0, turns = 0, written = 0;
  const automatic = unit.host.automaticFactory(deps => {
    created++;
    let batchTurns = 0;
    return {
      afterRun(session) {
        if (session._dropped) return 'skip:dropped';
        batchTurns++;
        turns = batchTurns;
        if (batchTurns >= 5) {
          deps.writeText('/tmp/mem/rule.md', '项目约定：统一使用 pnpm');
          return 'flushed';
        }
        return 'queued:' + batchTurns;
      },
      drop(session) {
        dropped++;
        session._dropped = true;
      }
    };
  }, { writeText: async () => { written++; } }, 'memory');

  for (let i = 1; i <= 5; i++) {
    await unit.host.prepare(unit.session, `第 ${i} 轮：正常开发讨论`, {}, unit.config);
    const res = automatic.afterRun(unit.session, {});
    assert.notEqual(res, 'skip:dropped');
    assert.equal(res, i < 5 ? `queued:${i}` : 'flushed');
  }
  assert.equal(created, 1);
  assert.equal(dropped, 0);
  assert.equal(turns, 5);
  assert.equal(written, 1);

  unit.session.project = '/tmp/other-project';
  await unit.host.prepare(unit.session, '新项目第一轮', {}, unit.config);
  const resOther = automatic.afterRun(unit.session, {});
  assert.equal(dropped, 1);
  assert.equal(created, 2);
  assert.equal(resOther, 'skip:dropped');
});

test('M1: explicit correction only affects current turn and never leaks to next turn', async () => {
  const unit = fixture();
  let armed = 0;
  const automatic = unit.host.automaticFactory(() => ({ afterRun() { armed++; return 'armed'; } }), {}, 'memory');

  await unit.host.prepare(unit.session, '你记错了，以后这个项目用格式乙', {}, unit.config);
  assert.equal(unit.host.recallAllowed(unit.session), false);
  assert.equal(automatic.afterRun(unit.session, {}), 'skip:context-policy');
  assert.equal(armed, 0);

  await unit.host.prepare(unit.session, '以后这个项目统一用 pnpm', {}, unit.config);
  assert.equal(unit.host.recallAllowed(unit.session), true);
  assert.equal(automatic.afterRun(unit.session, {}), 'armed');
  assert.equal(armed, 1);
});

test('M1: turn-only vs session-wide memory disable scopes', async () => {
  const unit = fixture();
  await unit.host.prepare(unit.session, '这轮不要使用记忆', {}, unit.config);
  assert.equal(unit.host.recallAllowed(unit.session), false);

  await unit.host.prepare(unit.session, '继续正常开发', {}, unit.config);
  assert.equal(unit.host.recallAllowed(unit.session), true);

  await unit.host.prepare(unit.session, '本次会话不要使用记忆', {}, unit.config);
  assert.equal(unit.host.recallAllowed(unit.session), false);

  await unit.host.prepare(unit.session, '以后这个项目统一用 pnpm', {}, unit.config);
  assert.equal(unit.host.recallAllowed(unit.session), false);

  const fresh = { id: 'fresh-session', _runGen: 1, project: unit.session.project };
  await unit.host.prepare(fresh, '继续正常开发', {}, unit.config);
  assert.equal(unit.host.recallAllowed(fresh), true);
});

test('M1: tightened CORRECTION regex avoids false positives on technical prose and code blocks', async () => {
  const nonCorrections = [
    '这个不是 bug，是设计如此',
    '把过时的依赖升级',
    '这个参数不再需要了',
    '别再用 var 了',
    'the docs look outdated',
    'why is the return type incorrect',
    '帮我纠正错别字',
    '是不是格式乙？',
    '这次临时用丙',
    '不要记住这件事',
    '看下这段日志：\n```\n[WARN] outdated config, incorrect value, don\'t use memory\n```'
  ];
  for (const text of nonCorrections) {
    const unit = fixture();
    await unit.host.prepare(unit.session, text, {}, unit.config);
    assert.equal(unit.host.recallAllowed(unit.session), true, `should not disable recall for: ${text}`);
  }

  for (const text of ['你记错了，之前的系数不对', '先前记的值错了', '之前记错了']) {
    const unit = fixture();
    await unit.host.prepare(unit.session, text, {}, unit.config);
    assert.equal(unit.host.recallAllowed(unit.session), false, `should detect correction for: ${text}`);
  }
});

test('M4: manualPersistenceAllowed distinguishes save, forget, prohibit, question, quote and target type', async () => {
  const unit = fixture();
  const allowedMemory = [
    '记住：内部评审代号为青枝',
    '请把这条存进记忆',
    'remember that we use pnpm',
    'save this to memory',
    '忘掉项目 A 的格式偏好',
    '忘了之前的约定',
    '忘记这条记忆',
    '删除项目记忆',
    'forget my formatting preference',
    'delete that memory'
  ];
  for (const text of allowedMemory) {
    assert.equal(unit.host.manualPersistenceAllowed(text, { type: 'memory' }), true, `memory should allow: ${text}`);
  }

  assert.equal(unit.host.manualPersistenceAllowed('记住：以后用 pnpm', { type: 'saveskill' }), false);
  assert.equal(unit.host.manualPersistenceAllowed('保存为技能', { type: 'saveskill' }), true);
  assert.equal(unit.host.manualPersistenceAllowed('存成技能', { type: 'saveskill' }), true);
  assert.equal(unit.host.manualPersistenceAllowed('save skill', { type: 'saveskill' }), true);

  const blocked = [
    '不要记住这件事',
    '别记住',
    "don't save this",
    'do not remember',
    '你还记得项目代号吗？',
    '用户说"记住"只是在举例'
  ];
  for (const text of blocked) {
    assert.equal(unit.host.manualPersistenceAllowed(text, { type: 'memory' }), false, `memory should block: ${text}`);
    assert.equal(unit.host.manualPersistenceAllowed(text, { type: 'saveskill' }), false, `saveskill should block: ${text}`);
  }
});

test('Secret guard, empty/dedup checks & withReceipt contract protect automatic and manual persistent writes', async () => {
  const unit = fixture();
  await unit.host.prepare(unit.session, '记住：保存配置', {}, unit.config);
  const fakeSk = 'sk-test-FAKECREDENTIAL123456';
  const fakeKv = 'api_key = "FAKE_KEY_VALUE_1234"';
  const fakePem = '-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBALe\n-----END RSA PRIVATE KEY-----';

  let writes = 0;
  let guarded;
  const automatic = unit.host.automaticFactory(deps => { guarded = deps; return { afterRun() {} }; }, {
    writeText: async () => { writes++; },
    writeSkillFile: async () => { writes++; }
  }, 'memory');
  automatic.afterRun(unit.session);

  for (const secret of [fakeSk, fakeKv, fakePem, 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig', 'ghp_FAKE12345678901234567890', 'AKIAIOSFODNN7EXAMPLE']) {
    await assert.rejects(
      () => guarded.writeText('/tmp/mem/item.md', `配置：${secret}`),
      err => /凭据/.test(err.message) && !err.message.includes(secret)
    );
    await assert.rejects(
      () => guarded.writeSkillFile('my-skill', 'SKILL.md', `key: ${secret}`),
      err => /凭据/.test(err.message) && !err.message.includes(secret)
    );
  }
  await assert.rejects(() => guarded.writeText('/tmp/mem/empty.md', '   '), /空|太短/);
  await assert.rejects(() => guarded.writeText('/tmp/mem/tiny.md', 'ok'), /空|太短/);
  assert.equal(writes, 0);

  await guarded.writeText('/tmp/mem/MEMORY.md', '');
  await guarded.writeText('/tmp/mem/rule.md', '项目约定：统一使用 pnpm');
  await guarded.writeText('/tmp/mem/rule.md', '项目约定：统一使用 pnpm');
  assert.equal(writes, 2);

  const run = { session: unit.session };
  unit.host.bind(run);
  let toolExecuted = 0;
  const memBlocked = await unit.host.tool(null, { type: 'memory', content: `token=${fakeSk}` }, unit.session.project, run, () => { toolExecuted++; });
  assert.equal(memBlocked.ok, false);
  assert.equal(memBlocked.failure.code, 'secret_in_persistent_write');
  assert.ok(!memBlocked.content.includes(fakeSk));

  const memReceipt = await unit.host.tool(null, { type: 'memory', content: `token=${fakeSk}` }, unit.session.project, run, () => { toolExecuted++; }, true);
  assert.equal(memReceipt.ok, false);
  assert.equal(memReceipt.attempted, false);
  assert.equal(memReceipt.mutated, false);
  assert.equal(memReceipt.result.failure.code, 'secret_in_persistent_write');

  const skillBlocked = await unit.host.tool(null, { type: 'saveskill', name: 'x', description: 'desc', body: fakePem }, unit.session.project, run, () => { toolExecuted++; });
  assert.equal(skillBlocked.ok, false);
  assert.equal(skillBlocked.failure.code, 'secret_in_persistent_write');
  assert.equal(toolExecuted, 0);
});

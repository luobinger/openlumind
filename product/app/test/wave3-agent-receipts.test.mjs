// A01/A03/A04/A05 正式链路的增量守卫。
//
// 这些用例刻意跑在**发布前端产物**上：main-*.js 由 prepare_dist.sh 从
// frontend-baseline.zip + release/frontend 生成，旧 src/main.js 里的同名逻辑
// 不进入正式包。这里既验我们新增的薄层（ol_model_dialog.js），也把冻结快照里
// 已有的接线（审批签名、search_tools 同轮同步、notebook_edit 编辑器、
// PermissionDenied 反馈）从 bundle 里抠出来真实执行，避免“代码在、没调用点”。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as dialogModule from '../../../design/archive/legacy-frontend-patch/scripts/ol_model_dialog.js';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(app, '../..');
const require = createRequire(path.join(app, 'package.json'));
const acorn = require('acorn');
const MUTANT = process.env.OPENLUMIND_AGENT_RECEIPTS_MUTANT;

function mutate(source, name, before, after) {
  if (MUTANT !== name) return source;
  assert.equal(source.split(before).length - 1, 1, 'mutation anchor: ' + name);
  return source.replace(before, after);
}

const baselineZip = path.join(root, 'design/archive/legacy-frontend-patch/frontend-baseline.zip');
const bundle = execFileSync(
  'python3',
  [
    '-c',
    "import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); srcs=[z.read(n).decode('utf8') for n in z.namelist() if '/main-' in n and n.endswith('.js')]; print(next(s for s in srcs if 'function t7n(' in s), end='')",
    baselineZip,
  ],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);
assert.ok(bundle.includes('function t7n('), 'the pinned release bundle must exist');
const tree = acorn.parse(bundle, { ecmaVersion: 'latest', sourceType: 'module' });
const nodes = new Map(tree.body.filter(node => node.type === 'FunctionDeclaration').map(node => [node.id.name, node]));
function code(name) {
  const node = nodes.get(name);
  assert.ok(node, 'missing bundle function ' + name);
  return bundle.slice(node.start, node.end);
}
const rotation = tree.body.find(node => node.type === 'ExpressionStatement' &&
  bundle.slice(node.start, node.end).startsWith('(function('));
const decoder = code('_0x148d') + code('_0x55b2') + bundle.slice(rotation.start, rotation.end) +
  ';var _0x19bce0=_0x55b2;';

async function loadContextHost() {
  const src = fs.readFileSync(path.join(root, 'design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js'), 'utf8')
    .replaceAll("from './agent/", `from '${pathToFileURL(path.join(root, 'product/release/frontend/agent')).href}/`);
  return import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
}

async function loadDialog() {
  if (!MUTANT) return dialogModule;
  let source = fs.readFileSync(path.join(root, 'design/archive/legacy-frontend-patch/scripts/ol_model_dialog.js'), 'utf8');
  source = mutate(source, 'receipt-cancel', 'return RECEIPT.cancelled;', 'return RECEIPT.executed;');
  source = mutate(source, 'advisor-cap', 'if (state.count >= 6)', 'if (state.count >= 99)');
  source = mutate(source, 'receipt-prefix', "if (typeof exitCode === 'number' && exitCode !== 0 || status === RECEIPT.failed) {", "if (typeof exitCode === 'number' && exitCode !== 0) {");
  source = mutate(source, 'receipt-blocked', "return RECEIPT_TEXT.blocked + (reason || '调用被拒绝，工具没有执行。');", "return RECEIPT_TEXT.failure + ' ' + (reason || '调用被拒绝，工具没有执行。');");
  source = mutate(source, 'write-bytes', 'if (encoder) return encoder.encode(value).length;', 'if (encoder) return value.length;');
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

// ── A04 · 共用回执状态 ───────────────────────────────────────────────────────

test('receipts keep refused, invalid, cancelled and failed outcomes distinct', async () => {
  const { classifyToolReceipt, callDigest, runWithHealing } = await loadDialog();
  assert.equal(classifyToolReceipt({ type: 'cmd' }, {
    ok: false, content: '[BLOCKED] 用户拒绝了这次调用。', blockedBy: 'user',
    failure: { attempted: false, code: 'user_denied' },
  }), 'denied');
  assert.equal(classifyToolReceipt({ type: 'bash' }, {
    ok: false, content: '[tool-args-invalid] 参数不是完整 JSON；这次调用没有执行。',
    failure: { attempted: false, code: 'invalid_arguments' },
  }), 'invalid_arguments');
  assert.equal(classifyToolReceipt({ type: 'cmd' }, { content: '0 tests ran\n[CANCELLED]' }), 'cancelled');
  assert.equal(classifyToolReceipt({ type: 'cmd' }, { ok: false, failure: { code: 'exit_1' } }), 'failed');
  assert.equal(classifyToolReceipt({ type: 'read' }, { ok: true, content: 'ok' }), 'executed');

  // 参数摘要排除 id/瞬态字段：重试同一调用得到同一 identity；不同参数不同。
  assert.equal(callDigest({ type: 'write', path: 'a', content: 'x', id: 'ignored', _execMs: 9 }),
    callDigest({ content: 'x', path: 'a', type: 'write' }));
  assert.notEqual(callDigest({ type: 'write', path: 'a', content: 'x' }),
    callDigest({ type: 'write', path: 'a', content: 'y' }));

  const run = { mode: 'agent', _runGen: 9 };
  const execute = async () => ({ ok: true, content: 'ok' });
  const first = await runWithHealing({ type: 'read', path: 'a', tool_call_id: 'call_a' }, '', run, execute, {});
  const second = await runWithHealing({ type: 'read', path: 'b', tool_call_id: 'call_b' }, '', run, execute, {});
  assert.equal(first.receipt.operationId, '9:call_a:1');
  assert.equal(second.receipt.operationId, '9:call_b:2');
  assert.equal(first.receipt.toolCallId, 'call_a');
  assert.notEqual(first.receipt.digest, second.receipt.digest);

  // 缺字段保留 null（未知），不要伪造成 0 或成功。
  const rich = await runWithHealing({ type: 'cmd', command: 'npm test', tool_call_id: 'tc_rich' }, '', run,
    async () => ({ content: '3 passed, 1 failed', exitCode: 1, artifactBytes: 2048,
      actualUrl: 'http://localhost:3000/x' }), {});
  assert.equal(rich.receipt.exitCode, 1);
  assert.equal(rich.receipt.testCount, 3);
  assert.equal(rich.receipt.artifactBytes, 2048);
  assert.equal(rich.receipt.port, '3000');
  assert.equal(rich.receipt.firstError, '3 passed, 1 failed');
  assert.equal(rich.receipt.businessOk, null);
});

test('cancelled and refused calls never become zero-test false successes', async () => {
  const { runWithHealing } = await loadDialog();
  const run = { mode: 'agent' };
  const cancelled = await runWithHealing({ type: 'cmd', command: 'pytest' }, '', run,
    async () => ({ content: '0 tests ran\n[CANCELLED]', exitCode: 0 }), {});
  assert.equal(cancelled.receipt.status, 'cancelled');
  assert.doesNotMatch(cancelled.content, /false-success/);
  assert.notEqual(cancelled.ok, false);
  const refused = await runWithHealing({ type: 'cmd', command: 'pytest' }, '', run,
    async () => ({ ok: false, content: '[BLOCKED] 用户拒绝\n0 tests ran',
      failure: { attempted: false, code: 'user_denied' } }), {});
  assert.equal(refused.receipt.status, 'denied');
  assert.doesNotMatch(refused.content, /false-success/);
  // 正常的 0 测试仍要报假成功：这条守卫不能把真信号一起关掉。
  const zero = await runWithHealing({ type: 'cmd', command: 'pytest' }, '', run,
    async () => ({ content: '0 tests ran', exitCode: 0 }), {});
  assert.equal(zero.failure.code, 'false_success');
});

test('long failing logs surface the first actionable error, ignoring success summaries', async () => {
  const { runWithHealing } = await loadDialog();
  const run = { mode: 'agent' };
  const failed = await runWithHealing({ type: 'cmd', command: 'pytest' }, '', run,
    async () => ({ ok: false, content: '0 failed, 12 passed\n' + 'x'.repeat(6500) + '\nError: pump.flow undefined', exitCode: 1 }), {});
  assert.match(failed.content, /\[first-error\] Error: pump\.flow undefined/);
  assert.doesNotMatch(failed.content, /\[first-error\] 0 failed/);
  const passed = await runWithHealing({ type: 'cmd', command: 'pytest' }, '', run,
    async () => ({ ok: true, content: 'Error: harmless note\n' + 'x'.repeat(6500) }), {});
  assert.doesNotMatch(passed.content, /\[first-error\]/);
});

test('advisor respects wallAutoAdvisor, caps at six and does not bill unchanged evidence', async () => {
  const { runWithHealing } = await loadDialog();
  const previousFetch = globalThis.fetch;
  const previousRuntime = globalThis.__OPENLUMIND_RUNTIME__;
  const calls = [];
  globalThis.__OPENLUMIND_RUNTIME__ = { baseUrl: 'http://127.0.0.1:8787', token: 'fixture' };
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, json: async () => ({ advice: 'inspect the first error' }) };
  };
  try {
    const off = await runWithHealing({ type: 'advisor' }, '', { mode: 'agent', wallAutoAdvisor: false, messages: [] },
      async () => assert.fail('advisor must not execute as a normal tool'), {});
    assert.match(off.content, /wallAutoAdvisor=false/);
    assert.equal(calls.length, 0);

    const run = { mode: 'agent', config: { model: 'worker' }, messages: [{ role: 'user', content: 'fix 0' }] };
    for (let index = 0; index < 6; index++) {
      run.messages = [{ role: 'user', content: 'fix ' + index }];
      const advice = await runWithHealing({ type: 'advisor' }, '', run, async () => ({}), {});
      assert.equal(advice.type, 'advisor');
      assert.equal(advice.content, 'inspect the first error');
    }
    assert.equal(calls.length, 6);
    run.messages = [{ role: 'user', content: 'fix 6' }];
    const capped = await runWithHealing({ type: 'advisor' }, '', run, async () => ({}), {});
    assert.match(capped.content, /上限/);
    assert.equal(calls.length, 6);

    const fresh = { mode: 'agent', config: { model: 'worker' }, messages: [{ role: 'user', content: 'same' }] };
    await runWithHealing({ type: 'advisor' }, '', fresh, async () => ({}), {});
    const duplicate = await runWithHealing({ type: 'advisor' }, '', fresh, async () => ({}), {});
    assert.match(duplicate.content, /没有新证据/);
    assert.equal(calls.length, 7);

    globalThis.fetch = async () => ({ ok: true, json: async () => ({ advice: '' }) });
    const emptyRun = { mode: 'agent', config: { model: 'worker' }, messages: [{ role: 'user', content: 'empty' }] };
    const empty = await runWithHealing({ type: 'advisor' }, '', emptyRun, async () => ({}), {});
    assert.match(empty.content, /没有返回可核验/);
    assert.equal(emptyRun._olAdvisor.count, 0);
    assert.equal(calls[0].init.headers['x-ide-session-id'], '');
    assert.equal(calls[0].init.headers['x-ide-mode'], 'agent');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousRuntime === undefined) delete globalThis.__OPENLUMIND_RUNTIME__;
    else globalThis.__OPENLUMIND_RUNTIME__ = previousRuntime;
  }
});

test('rollback keeps the pre-rollback version as a task-scoped backup', async () => {
  const { runWithHealing } = await loadDialog();
  const files = new Map([['/project/a.js', 'base'], ['/project/user.js', 'user']]);
  const io = { read: async file => files.get(file), write: async (file, expected, text) => {
    assert.equal(files.get(file), expected); files.set(file, text);
  } };
  const run = { mode: 'agent' };
  const write = value => runWithHealing({ type: 'write', path: '/project/a.js', content: value }, '/project', run, async () => {
    files.set('/project/a.js', value); return { mutated: true, content: 'written' };
  }, io);
  const check = errors => runWithHealing({ type: 'cmd', command: 'npm test' }, '/project', run,
    async () => ({ content: `${errors} failed`, exitCode: 1 }), io);
  await write('best'); await check(1); await write('worse'); await check(2); await write('worst');
  const result = await check(3);
  assert.equal(files.get('/project/a.js'), 'best');
  assert.equal(files.get('/project/user.js'), 'user');
  assert.match(result.content, /\[rollback-backup\]/);
  assert.deepEqual(run._olHealth.backups.get('/project/a.js'), ['worst']);
});

// ── A04 · PermissionDenied 反馈只附回原工具结果 ────────────────────────────

test('PermissionDenied hook feedback is labeled and stays on the tool result', () => {
  const context = vm.createContext({ console, globalThis: {} });
  vm.runInContext(decoder + code('Zm') + code('d0n') + ';this.label=Zm;this.refuse=d0n;', context);
  const labeled = context.label('PermissionDenied', 'fixture feedback');
  assert.match(labeled, /^<system-reminder>/);
  assert.match(labeled, /PermissionDenied/);
  assert.match(labeled, /fixture feedback/);
  assert.match(labeled, /<\/system-reminder>$/);
  const refusal = context.refuse({ type: 'cmd', command: 'rm -rf /' }, { by: 'user', detail: '用户拒绝' });
  assert.equal(refusal.ok, false);
  assert.equal(refusal.failure.attempted, false);
  assert.equal(refusal.failure.code, 'user_denied');
  assert.equal(Object.hasOwn(refusal, 'role'), false, 'a denied tool result is not a user message');
  // The hook context is appended to the denial result object's content, not pushed to messages.
  assert.ok(bundle.includes("_0x30e440[_0x4fe000(0x67bc)]=String(_0x30e440['content']||'')+'\\x0a\\x0a'+Zm('PermissionDenied',_0x5d8068[_0x4fe000(0x25db)])"),
    'PermissionDenied feedback must stay on the tool result content');
});

// ── A01 · 插话/停止让旧队列作废 ──────────────────────────────────────────────

test('a new instruction invalidates the previous turn\'s undispatched write', async () => {
  const { createContextHost } = await loadContextHost();
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const reached = new Promise(resolve => { entered = resolve; });
  const host = createContextHost({
    setting: () => true, memoryEnabled: () => true, refreshSettings: async () => {},
    invoke: async () => ({ enabled: false }), notify: () => {}, manualPersistence: () => true,
    toolName: call => call.type, succeeded: () => true,
    request: async (endpoint, body) => {
      if (body.event === 'PreToolUse') { entered(); await gate; }
      return { ok: true, context: '', root: body.root };
    },
  });
  const session = { id: 'interrupt-session', project: '/project', _runGen: 1 };
  const config = { model: 'fixture' };
  await host.prepare(session, 'first instruction', {}, config);
  const run = { session };
  host.bind(run);
  let executed = 0;
  const pending = host.tool(null, { type: 'edit', path: 'src/a.js' }, session.project, run, () => { executed++; });
  await reached;
  await host.prepare(session, 'new instruction', {}, config);
  release();
  await assert.rejects(pending, /取消/);
  assert.equal(executed, 0);
});

// ── A01 · 审批签名（冻结快照）────────────────────────────────────────────────

test('approval signature is bound to the normalized command, not a stale value', () => {
  const varStart = bundle.indexOf('var _Ae=');
  const varEnd = bundle.indexOf(';function yAe', varStart);
  assert.ok(varStart > 0 && varEnd > varStart);
  const context = vm.createContext({ console });
  vm.runInContext(decoder + bundle.slice(varStart, varEnd + 1) + code('yAe') + code('h1n') +
    ';this.askKey=h1n;', context);
  const run = { root: '/project', session: { id: 's' } };
  const spaced = context.askKey({ type: 'cmd', command: 'rm  -rf /tmp/x' }, run);
  const normal = context.askKey({ type: 'cmd', command: 'rm -rf /tmp/x' }, run);
  assert.equal(spaced, normal, 'same command with different spacing must reuse the same approval');
  assert.notEqual(normal, context.askKey({ type: 'cmd', command: 'rm -rf /tmp/y' }, run),
    'a different command must not inherit the old approval');
  const mcp = context.askKey({ type: 'mcp', server: 'docs', tool: 'read', path: '/project' }, run);
  assert.match(mcp, /mcp:/);
  assert.match(mcp, /docs/);
});

// ── A04 · search_tools 同会话窗口同步（冻结快照）────────────────────────────

test('search_tools admits a loaded schema into the current request window', () => {
  const context = vm.createContext({
    console, performance: { now: () => 0 }, dxt: 1 << 20, fxt: 1 << 20,
    mxt: () => () => false, IT: text => String(text).length, gxt: () => '', _0x4497de: {},
  });
  const kxt = mutate(code('Kxt'), 'search-sync', 'function Kxt(',
    'function Kxt(_0x217baa,_0x4a9111,_0x2d6c6f){return \'\';}function __olUnusedKxt(');
  vm.runInContext(decoder + code('XT') + code('ZT') + kxt + ';this.admit=Kxt;', context);
  // Registry/Set must live in the vm realm: the executor checks `instanceof Map`,
  // and a host-realm Map would fail that check even though the real app keeps both
  // in the same realm.
  context.schema = name => ({ type: 'function', function: { name, parameters: { type: 'object', properties: {} } } });
  const run = vm.runInContext(`({ _toolRegistry: new Map([['notebook_edit', schema('notebook_edit')]]), _toolCoreNames: new Set() })`, context);
  const toolSchemas = vm.runInContext(`[schema('read_file')]`, context);
  const note = context.admit({ admitTools: ['notebook_edit'] }, toolSchemas, run);
  assert.match(note, /notebook_edit/);
  assert.ok(toolSchemas.some(tool => tool.function.name === 'notebook_edit'),
    'loaded tool must be spliced into the same request tool list');
  // 未注册、未知、或当前窗口已有的名字不得凭空出现。
  const unknownWindow = vm.runInContext(`[schema('read_file')]`, context);
  const emptyRun = vm.runInContext(`({ _toolRegistry: new Map(), _toolCoreNames: new Set() })`, context);
  assert.equal(context.admit({ admitTools: ['notebook_edit'] }, unknownWindow, emptyRun), '');
  assert.equal(unknownWindow.length, 1);
  assert.equal(context.admit({ admitTools: ['no_such_tool'] }, unknownWindow, run), '');
  assert.equal(unknownWindow.length, 1);
});

// ── A04 · notebook_edit 单元格编辑（冻结快照）────────────────────────────────

test('notebook_edit replaces, inserts and deletes one cell without touching the rest', () => {
  const varStart = bundle.indexOf('var Mzt=');
  const varEnd = bundle.indexOf(';function Nzt', varStart);
  assert.ok(varStart > 0 && varEnd > varStart);
  const context = vm.createContext({ console });
  vm.runInContext(decoder + bundle.slice(varStart, varEnd + 1) + code('Nzt') + code('Pzt') +
    code('Fzt') + code('Izt') + code('Lzt') + ';this.editNotebook=Lzt;', context);
  const notebook = JSON.stringify({
    nbformat: 4, nbformat_minor: 5,
    cells: [
      { cell_type: 'code', id: 'a', metadata: {}, execution_count: 3, outputs: [{ output_type: 'stream', text: '1' }], source: ['print(1)\n'] },
      { cell_type: 'markdown', id: 'b', metadata: {}, source: ['# title\n'] },
    ],
  }, null, 1) + '\n';
  const replaced = context.editNotebook(notebook, { cellId: 'b', mode: 'replace', source: '# new' });
  assert.equal(replaced.error, undefined);
  const replacedDoc = JSON.parse(replaced.text);
  assert.equal(replacedDoc.cells[0].source.join(''), 'print(1)\n');
  assert.equal(replacedDoc.cells[0].execution_count, 3, 'editing another cell must not clear this one\'s output');
  assert.deepEqual(replacedDoc.cells[0].outputs, [{ output_type: 'stream', text: '1' }]);
  assert.equal(replacedDoc.cells[1].source.join(''), '# new');

  const edited = JSON.parse(context.editNotebook(notebook,
    { cellIndex: 0, mode: 'replace', source: 'print(2)' }).text);
  assert.deepEqual(edited.cells[0].outputs, [], 'editing a code cell clears only its own output');
  assert.equal(edited.cells[0].execution_count, null);
  assert.equal(edited.cells[1].source.join(''), '# title\n');

  const inserted = JSON.parse(context.editNotebook(notebook,
    { mode: 'insert', cellIndex: 0, cellType: 'code', source: 'x = 1' }).text);
  assert.equal(inserted.cells.length, 3);
  assert.equal(inserted.cells[0].id, 'a', 'insert after the named index, keep the original cells');
  assert.equal(inserted.cells[1].cell_type, 'code');
  assert.equal(inserted.cells[2].id, 'b');
  assert.match(String(inserted.cells[1].id || ''), /^[0-9a-z]{8}$/);

  const deleted = JSON.parse(context.editNotebook(notebook, { cellId: 'a', mode: 'delete' }).text);
  assert.equal(deleted.cells.length, 1);
  assert.equal(deleted.cells[0].id, 'b');

  assert.match(context.editNotebook(notebook, { cellId: 'missing', mode: 'replace', source: 'x' }).error, /找不到/);
  assert.match(context.editNotebook('not json', {}).error, /合法的 \.ipynb/);
  assert.match(context.editNotebook(notebook, { mode: 'insert' }).error, /cell_type/);
  assert.match(context.editNotebook('{"nbformat":4,"nbformat_minor":5}', { mode: 'replace', cellIndex: 0, source: 'x' }).error, /没有 cells/);
});

// ── P0-3 · 三态前缀与文件写入字节口径 ───────────────────────────────────────
//
// 真实缺陷的形状：模型看到 `[ERROR] run_cmd 退出 1（未成功）:` 时，分不清
// 「命令跑了并失败」和「策略拒绝、根本没执行」；写文件回执按**行数**报，而
// 同一份内容在不同换行/编码下字节数完全不同，下游核对落盘大小只能靠猜。
// 这一节把三态（成功 / 执行后失败 / 没执行）和「新建 / 改写 + UTF-8 字节」
// 钉成一套固定文本，并确保假成功仍是失败而不是成功。

test('command receipts speak exactly three states: success, failure, not executed', async () => {
  const { runWithHealing } = await loadDialog();
  const call = (command = 'npm test') => ({ type: 'cmd', command, tool_call_id: 'tc-' + command });
  const run = () => ({ mode: 'agent' });

  const succeeded = await runWithHealing(call(), '', run(), async () => ({ content: 'done\n', exitCode: 0 }), {});
  assert.equal(succeeded.content, '[exit 0]\ndone\n');
  assert.equal(succeeded.receipt.status, 'executed');
  assert.equal(succeeded.receipt.attempted, true);

  const failed = await runWithHealing(call(), '', run(), async () => ({ content: 'boom\n', exitCode: 2, ok: false }), {});
  assert.equal(failed.content, '[ERROR] [exit 2]\nboom\n');
  assert.equal(failed.receipt.status, 'failed');
  assert.equal(failed.receipt.attempted, true);

  const refused = await runWithHealing(call('rm -rf /'), '', run(), async () => ({
    ok: false, content: '[BLOCKED] 用户拒绝了这次调用。', blockedBy: 'user',
    failure: { attempted: false, code: 'user_denied' },
  }), {});
  assert.equal(refused.content, '[BLOCKED] 没执行：用户拒绝了这次调用。');
  assert.equal(refused.receipt.status, 'denied');
  assert.equal(refused.receipt.attempted, false);
  assert.equal(refused.failure.attempted, false);

  // Rust fail-closed 沙箱拒绝是「没执行」，不能渲染成执行后失败。
  const policy = await runWithHealing(call('npm install -g x'), '', run(), async () => ({
    ok: false, content: '[BLOCKED] 没执行：当前环境无法启用网络隔离沙箱，已拒绝执行该命令',
    failure: { code: 'sandbox_unavailable' },
  }), {});
  assert.equal(policy.receipt.status, 'denied');
  assert.match(policy.content, /^\[BLOCKED\] 没执行：当前环境无法启用网络隔离沙箱/);
  assert.doesNotMatch(policy.content, /\[ERROR\]/);

  // 文件系统权限错误是「执行了但失败」，必须和拒绝分开。
  const deniedByOs = await runWithHealing(call('cp a /root/a'), '', run(), async () => ({
    content: 'cp: Permission denied', exitCode: 1, ok: false,
  }), {});
  assert.equal(deniedByOs.receipt.status, 'failed');
  assert.match(deniedByOs.content, /^\[ERROR\] \[exit 1\]\ncp: Permission denied/);

  // 旧写法被规范化，不会叠出两个头。
  const legacy = await runWithHealing(call(), '', run(), async () => ({
    content: '[ERROR] run_cmd 退出 1（未成功）:\nold failure', exitCode: 1, ok: false,
  }), {});
  assert.equal(legacy.content, '[ERROR] [exit 1]\nold failure');
});

test('false successes keep the executed exit code but are never painted as success', async () => {
  const { runWithHealing } = await loadDialog();
  const run = { mode: 'agent', _devServer: { url: 'http://localhost:3000' } };
  const cases = [
    ['空跑测试', { type: 'cmd', command: 'pytest' }, { content: '0 tests ran', exitCode: 0 }],
    ['空产物', { type: 'cmd', command: 'npm run build' }, { content: '', exitCode: 0 }],
    ['旧页面', { type: 'browser' }, { content: 'page opened', stalePage: true }],
    ['错端口', { type: 'browser' }, { content: 'page opened', actualUrl: 'http://localhost:3001' }],
    ['打开但业务失败', { type: 'browser' }, { content: 'HTTP 200', businessOk: false }],
  ];
  for (const [name, call, result] of cases) {
    const output = await runWithHealing(call, '/project', run, async () => ({ ...result }), {});
    assert.equal(output.receipt.status, 'failed', name + ' 必须记为失败');
    assert.equal(output.receipt.attempted, true, name + ' 实际执行过');
    assert.match(output.content, /^\[ERROR\]/, name + ' 文本必须以 [ERROR] 开头');
    assert.match(output.content, /\[false-success\]/, name + ' 必须保留假成功标记');
    assert.doesNotMatch(output.content, /\[BLOCKED\] 没执行/, name + ' 不能把执行后的失败画成拒绝');
    if (typeof result.exitCode === 'number') assert.match(output.content, /^\[ERROR\] \[exit 0\]\n/);
  }
});

test('file writes count UTF-8 bytes and say created or rewritten exactly', async () => {
  const { runWithHealing } = await loadDialog();
  const run = { mode: 'agent' };
  const newFile = await runWithHealing({ type: 'write', path: 'a.js', content: 'abc中文' }, '/project', run,
    async () => ({ mutated: true, content: '已新建 a.js（1 行）。' }),
    { read: async () => { throw new Error('ENOENT'); }, write: async () => {} });
  // 基线读不到时仍按执行结果说「新建」，但 evidence-unknown 的诚实提示要留着。
  assert.match(newFile.content, /^新建了 a\.js（9 字节）\n\[evidence-unknown\]/);

  const files = new Map([['/project/b.js', 'old'], ['/project/c.js', 'base']]);
  const io = { read: async file => files.get(file), write: async (file, expected, text) => {
    assert.equal(files.get(file), expected); files.set(file, text);
  } };
  const rewritten = await runWithHealing({ type: 'write', path: 'b.js', content: 'new' }, '/project', run,
    async () => { files.set('/project/b.js', 'new'); return { mutated: true, content: '已修改 b.js（+1/-1 行）。' }; }, io);
  assert.equal(rewritten.content, '改写了 b.js（3 字节）');

  const edited = await runWithHealing({ type: 'edit', path: 'c.js', oldString: 'base', newString: '改' }, '/project', run,
    async () => { files.set('/project/c.js', '改'); return { mutated: true, content: 'ok' }; }, io);
  assert.equal(edited.content, '改写了 c.js（3 字节）');

  // 被拒绝的写入仍然走「没执行」，绝不能被写成「新建了」。
  const refusedWrite = await runWithHealing({ type: 'write', path: 'd.js', content: 'x' }, '/project', run,
    async () => ({ ok: false, content: '[BLOCKED] 用户拒绝', failure: { attempted: false, code: 'user_denied' } }), io);
  assert.equal(refusedWrite.content, '[BLOCKED] 没执行：用户拒绝');
  assert.equal(refusedWrite.receipt.status, 'denied');
});

test('receipt text is idempotent and counts bytes, not UTF-16 units', async () => {
  const { commandReceiptText, writeReceiptText, utf8ByteLength } = await loadDialog();
  assert.equal(utf8ByteLength('abc中文'), 9);
  assert.equal(utf8ByteLength('😀'), 4);
  const once = commandReceiptText({ status: 'failed', exitCode: 1, output: 'boom' });
  assert.equal(once, '[ERROR] [exit 1]\nboom');
  assert.equal(commandReceiptText({ status: 'failed', exitCode: 1, output: once }), once);
  assert.equal(commandReceiptText({ status: 'executed', exitCode: 0, output: '[exit 0]\ndone' }), '[exit 0]\ndone');
  assert.equal(writeReceiptText('a.js', true, 0), '新建了 a.js（0 字节）');
  assert.equal(writeReceiptText('a.js', false, 9), '改写了 a.js（9 字节）');
});

test('release receipt text and the Rust text layer share the same literals', () => {
  // Rust 侧的任务结果 combined 与文件诊断回执是另一条真实出口；两处措辞必须逐字一致，
  // 否则同一件事在模型上下文和 IPC 回执里会变成两种说法。先剥注释再断言，避免注释
  // 里引用旧写法让守卫永远绿着。
  const strip = source => {
    let out = '', i = 0;
    while (i < source.length) {
      const ch = source[i], next = source[i + 1];
      if (ch === '/' && next === '/') {
        while (i < source.length && source[i] !== '\n') i++;
      } else if (ch === '/' && next === '*') {
        let depth = 1; i += 2;
        while (i < source.length && depth > 0) {
          if (source[i] === '/' && source[i + 1] === '*') { depth++; i += 2; }
          else if (source[i] === '*' && source[i + 1] === '/') { depth--; i += 2; }
          else i++;
        }
      } else if (ch === 'r' && (next === '"' || next === '#')) {
        let j = i + 1; while (source[j] === '#') j++;
        if (source[j] === '"') {
          const hashes = '#'.repeat(j - i - 1), close = '"' + hashes;
          const end = source.indexOf(close, j + 1);
          if (end !== -1) { out += source.slice(i, end + close.length); i = end + close.length; continue; }
        }
        out += ch; i++;
      } else if (ch === '"') {
        let j = i + 1;
        while (j < source.length && source[j] !== '"') { j += source[j] === '\\' ? 2 : 1; }
        out += source.slice(i, j + 1); i = j + 1;
      } else if (ch === "'") {
        const m = /^'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]+\}|.)|[^'\\])'/.exec(source.slice(i, i + 16));
        if (m) { out += m[0]; i += m[0].length; } else { out += ch; i++; }
      } else {
        out += ch; i++;
      }
    }
    return out;
  };
  const tasks = strip(fs.readFileSync(path.join(root, 'product/app/src-tauri/src/tasks.rs'), 'utf8'));
  const files = strip(fs.readFileSync(path.join(root, 'product/app/src-tauri/src/files.rs'), 'utf8'));
  assert.match(tasks, /"\[exit 0\]"/, 'tasks.rs 成功前缀');
  assert.match(tasks, /format!\("\[ERROR\] \[exit \{code\}\]"\)/, 'tasks.rs 失败前缀');
  assert.match(tasks, /"\[BLOCKED\] 没执行：/, 'tasks.rs 未执行前缀');
  assert.match(files, /"新建了 \{path\}（\{bytes\} 字节）"/, 'files.rs 新建回执');
  assert.match(files, /"改写了 \{path\}（\{bytes\} 字节）"/, 'files.rs 改写回执');
});

// ── A05 · productDocs 只读状态注入的关闭守卫 ────────────────────────────────

test('productDocs=false sends no product request; enabled mode sends only prompt and model', async () => {
  const { createContextHost } = await loadContextHost();
  const requests = [];
  let values = { productDocs: false };
  const host = createContextHost({
    setting: name => values[name], memoryEnabled: () => true, refreshSettings: async () => {},
    invoke: async () => ({ enabled: false }), notify: () => {}, manualPersistence: () => true,
    toolName: call => call.type, succeeded: () => true,
    request: async (endpoint, body, headers) => {
      requests.push({ endpoint, body, headers });
      return { ok: true, context: '[OpenLumind productDocs] fixture' };
    },
  });
  const session = { id: 'product-session', project: '/project' };
  const config = { model: 'fixture-model' };
  const off = await host.productBlock({ session, userText: 'OpenLumind 当前版本是什么？', config });
  assert.deepEqual(off, { text: '', why: '' });
  assert.equal(requests.length, 0);
  values = { productDocs: true };
  const on = await host.productBlock({ session, userText: 'OpenLumind 当前版本是什么？', config });
  assert.match(on.text, /productDocs/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].endpoint, '/api/ide/product-context');
  assert.equal(requests[0].body.model, 'fixture-model');
  assert.match(requests[0].headers['x-ide-feature-flags'], /"productDocs":true/);
  const irrelevant = await host.productBlock({ session, userText: '写一个齿轮泵流量计算函数', config });
  assert.equal(irrelevant.text, '');
  assert.equal(requests.length, 1, 'ordinary coding prompts must not pay for product context');
});

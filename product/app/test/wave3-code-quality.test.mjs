import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { handleEvent, parseMap, checkMaps, scanProject, gitCochange } from '../../tools/code-map/engine.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = path.join(app, 'target', 'wave3-code-quality-fixtures');
fs.mkdirSync(fixtures, { recursive: true });
const cli = path.join(app, '../tools/code-map/cli.mjs');
const engine = path.join(app, '../local_brain_gateway/bundled_skills/code-map/scripts/engine.mjs');
function fixture() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(fixtures, 'case-')));
  const root = path.join(directory, 'repo');
  const dataRoot = path.join(directory, 'private');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'a.js'), 'export const alpha = 1;\n');
  fs.writeFileSync(path.join(root, 'b.js'), 'export const beta = 2;\n');
  return { root, dataRoot, sessionId: 'one', directory, git: false };
}
function shared(input, extra = '') {
  fs.mkdirSync(path.join(input.root, 'docs/code-map'), { recursive: true });
  fs.writeFileSync(path.join(input.root, 'docs/code-map/pair.md'), `# Pair\n范围：a.js\n叫法：pump link, 泵联动\n命令：npm test\n## 一起改\n- 〔必改〕 \`a.js\` + \`b.js\`\n## 雷\n不要删除alpha连接\n## 拍板\n此连接已确认\n## 验证\n检查 \`a.js#alpha\` 与 [beta](b.js#L1)\n${extra}`);
}
function git(root, args) {
  const result = spawnSync('/usr/bin/git', ['-C', root, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('cold CLI is reachable, leaves repository/index untouched and writes only private data', () => {
  const input = fixture();
  git(input.root, ['init', '-q']);
  const before = git(input.root, ['status', '--porcelain=v1', '--untracked-files=all']);
  const result = spawnSync(process.execPath, [cli], { input: JSON.stringify({ ...input, event: 'SessionStart' }), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout);
  const response = JSON.parse(result.stdout);
  assert.equal(response.ok, true);
  assert.ok(fs.existsSync(path.join(response.mapDir, 'overview.md')));
  assert.ok(response.activityPath.startsWith(input.dataRoot + path.sep));
  assert.equal(git(input.root, ['status', '--porcelain=v1', '--untracked-files=all']), before);
  assert.deepEqual(fs.readdirSync(path.join(input.root, '.git')).filter(name => name.includes('code-map')), []);
});

test('exact aliases and edit targets wake maps; session dedup survives process restart', async () => {
  const input = fixture(); shared(input);
  const request = { ...input, event: 'UserPromptSubmit', prompt: 'pump linkage' };
  assert.equal((await handleEvent(request)).context, '');
  const first = await handleEvent({ ...request, prompt: '检查 pump link' });
  assert.match(first.context, /alpha连接/);
  assert.equal((await handleEvent({ ...request, prompt: 'pump link' })).context, '');
  const restarted = spawnSync(process.execPath, [cli], { input: JSON.stringify({ ...request, prompt: 'pump link' }), encoding: 'utf8' });
  assert.equal(JSON.parse(restarted.stdout).context, '');
  assert.match((await handleEvent({ ...request, sessionId: 'two', prompt: '泵联动' })).context, /alpha连接/);
  assert.equal((await handleEvent({ ...input, sessionId: 'three', event: 'PreToolUse', targets: ['not-a.js'] })).context, '');
  assert.match((await handleEvent({ ...input, sessionId: 'three', event: 'PreToolUse', targets: ['a.js'] })).context, /alpha连接/);
});

test('Stop checks only successful edits in this session; compact resets injection only', async () => {
  const input = fixture(); shared(input);
  await handleEvent({ ...input, event: 'PreToolUse', targets: ['a.js'] });
  await handleEvent({ ...input, event: 'PostToolUse', success: false, targets: ['a.js'] });
  assert.deepEqual((await handleEvent({ ...input, event: 'Stop' })).missing, []);
  await handleEvent({ ...input, event: 'PostToolUse', success: true, targets: ['a.js'] });
  await handleEvent({ ...input, event: 'SessionStart' });
  const stop = await handleEvent({ ...input, event: 'Stop' });
  assert.equal(stop.ok, false);
  assert.deepEqual(stop.missing, ['b.js']);
  assert.deepEqual((await handleEvent({ ...input, sessionId: 'two', event: 'Stop' })).missing, []);
  await handleEvent({ ...input, event: 'PostToolUse', success: true, targets: ['b.js'] });
  assert.equal((await handleEvent({ ...input, event: 'Stop' })).ok, true);
});

test('同会话两轮独立验收，迟到回执与重复提交不能替新轮补改或清空记录', async () => {
  const input = fixture(); shared(input);
  const send = (turnId, event, targets = []) => handleEvent({ ...input, turnId, event, targets, success: true });
  await send('first', 'UserPromptSubmit');
  await send('first', 'PostToolUse', ['a.js','b.js']);
  assert.equal((await send('first','Stop')).ok, true);
  await send('second','UserPromptSubmit');
  await send('second','PostToolUse',['a.js']);
  await send('first','PostToolUse',['b.js']);
  await send('second','UserPromptSubmit');
  assert.deepEqual((await send('second','Stop')).missing, ['b.js']);
  assert.equal((await send('first','Stop')).ok, true);
  await send('second','PostToolUse',['b.js']);
  assert.equal((await send('second','Stop')).ok, true);
  await assert.rejects(send('unseen','Stop'), /unknown code-map turn/);
});

test('无轮次编号的旧客户端按用户提交分轮，普通共改提示不阻塞', async () => {
  const input = fixture(); shared(input);
  const send = (event, targets = []) => handleEvent({...input, event, targets, success:true});
  await send('UserPromptSubmit');
  await send('PostToolUse',['a.js','b.js']);
  await send('UserPromptSubmit');
  await send('PostToolUse',['a.js']);
  assert.deepEqual((await send('Stop')).missing, ['b.js']);
  const file = path.join(input.root,'docs/code-map/pair.md');
  fs.writeFileSync(file, fs.readFileSync(file,'utf8').replace('〔必改〕','建议'));
  assert.equal((await send('Stop')).ok, true);
});

test('read-only --check catches missing paths, lines and symbols without cold writes', async () => {
  const input = fixture(); shared(input, '\n- `missing.js`\n- `a.js:99`\n- `b.js#absent`\n');
  const result = spawnSync(process.execPath, [cli, '--check'], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).diagnostics.filter(item => item.code === 'bad_anchor').length, 3);
  assert.equal(fs.existsSync(input.dataRoot), false);
  assert.equal(checkMaps(input.root, [parseMap('## 一起改\n`a.js#alpha`', 'test')])[0].code, 'map_sections');
});

test('budgets skip dependency/build trees, bound context and do not execute map commands', async () => {
  const input = fixture(); shared(input);
  for (const name of ['node_modules', 'target', 'dist', 'build', '.git']) {
    fs.mkdirSync(path.join(input.root, name)); fs.writeFileSync(path.join(input.root, name, 'hidden.js'), 'hidden');
  }
  assert.deepEqual(scanProject(input.root).files, ['a.js', 'b.js']);
  const response = await handleEvent({ ...input, event: 'UserPromptSubmit', prompt: '泵联动', limits: { maxFiles: 1, maxEntries: 2, maxContext: 10 } });
  assert.equal(response.context, '');
  assert.ok(response.diagnostics.some(item => item.code === 'context_budget'));
  assert.equal(response.budget.scannedFiles, 1);
  assert.equal(response.budget.truncated, true);
});

test('danger warning has independent session dedup and private activity omits raw prompts', async () => {
  const input = fixture(); shared(input);
  await handleEvent({ ...input, event: 'UserPromptSubmit', prompt: '泵联动 private prompt' });
  const dangerous = { ...input, event: 'PreToolUse', targets: ['a.js'], command: 'rm a.js' };
  const first = await handleEvent(dangerous);
  assert.match(first.context, /雷区/);
  assert.equal((await handleEvent(dangerous)).context, '');
  const activity = fs.readFileSync(first.activityPath, 'utf8');
  assert.ok(!activity.includes('private prompt') && !activity.includes('rm a.js'));
});

test('private writes and project reads reject symlink escapes and traversal', async () => {
  const input = fixture();
  await assert.rejects(handleEvent({ ...input, dataRoot: path.join(input.root, 'data'), event: 'SessionStart' }), /outside project/);
  await assert.rejects(handleEvent({ ...input, event: 'PreToolUse', targets: ['../outside.js'] }), /outside project/);
  fs.symlinkSync(input.directory, path.join(input.root, 'escape'));
  await assert.rejects(handleEvent({ ...input, event: 'PreToolUse', targets: ['escape/outside.js'] }), /symlink/);
});

test('Git cochange ignores executable fsmonitor, signature, pager and diff configuration', () => {
  const input = fixture();
  git(input.root, ['init', '-q']);
  git(input.root, ['config', 'user.name', 'Fixture']); git(input.root, ['config', 'user.email', 'fixture@example.invalid']);
  git(input.root, ['add', 'a.js', 'b.js']); git(input.root, ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'initial']);
  for (let count = 0; count < 2; count++) {
    fs.appendFileSync(path.join(input.root, 'a.js'), `\n// ${count}`); fs.appendFileSync(path.join(input.root, 'b.js'), `\n// ${count}`);
    git(input.root, ['add', 'a.js', 'b.js']); git(input.root, ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'pair']);
  }
  const marker = path.join(input.directory, 'executed');
  const executable = path.join(input.directory, 'trap.sh');
  fs.writeFileSync(executable, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o700 });
  for (const key of ['core.fsmonitor', 'core.pager', 'diff.external', 'gpg.program']) git(input.root, ['config', key, executable]);
  git(input.root, ['config', 'log.showSignature', 'true']);
  const result = gitCochange(input.root);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.pairs[0], { paths: ['a.js', 'b.js'], count: 3 });
  assert.equal(fs.existsSync(marker), false);
});

test('mutation proof: disabling successful-edit accounting makes real Stop guard fail', async () => {
  const input = fixture(); shared(input);
  const mutant = path.join(input.directory, 'mutant.mjs');
  const source = fs.readFileSync(engine, 'utf8');
  const changed = source.replace("input.event === 'PostToolUse' && input.success === true", "input.event === 'DISABLED' && input.success === true");
  assert.notEqual(changed, source);
  fs.writeFileSync(mutant, changed);
  const implementation = await import('file://' + mutant);
  await implementation.handleEvent({ ...input, event: 'PostToolUse', targets: ['a.js'], success: true });
  const broken = await implementation.handleEvent({ ...input, event: 'Stop' });
  assert.throws(() => assert.deepEqual(broken.missing, ['b.js']), assert.AssertionError);
  await handleEvent({ ...input, event: 'PostToolUse', targets: ['a.js'], success: true });
  assert.deepEqual((await handleEvent({ ...input, event: 'Stop' })).missing, ['b.js']);
});

test('diagnostic and real write IPC stay registered; missing registration mutation is caught', () => {
  const source = fs.readFileSync(path.join(app, 'src-tauri/src/lib.rs'), 'utf8');
  const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const guard = text => {
    const code = stripComments(text);
    const start = code.indexOf('tauri::generate_handler![');
    assert.ok(start >= 0, 'tauri::generate_handler![ must exist in lib.rs');
    const end = code.indexOf('];', start);
    assert.ok(end > start, 'tauri::generate_handler![ must close in lib.rs');
    const handler = code.slice(start, end + 2);
    assert.match(code, /\.invoke_handler\(\s*invoke_handler\s*\)/);
    assert.match(handler, /codebase_health::codebase_write_diagnostics\s*,/);
    assert.match(handler, /files::write_text_file_diagnosed\s*,/);
  };
  guard(source);
  for (const registration of ['codebase_health::codebase_write_diagnostics,', 'files::write_text_file_diagnosed,']) {
    const mutant = source.replace(registration, `// ${registration}`);
    assert.notEqual(mutant, source);
    assert.throws(() => guard(mutant), assert.AssertionError);
  }
});

test('mutation proof: bypassing --check makes the bad-anchor guard fail', async () => {
  const input = fixture(); shared(input, '\n- `absent.js`\n');
  const mutant = path.join(input.directory, 'mutant-check.mjs');
  const source = fs.readFileSync(engine, 'utf8');
  const changed = source.replace('const diagnostics = checkMaps(root, loadMaps(root, mapDir));', 'const diagnostics = [];');
  assert.notEqual(changed, source);
  fs.writeFileSync(mutant, changed);
  const implementation = await import('file://' + mutant);
  const broken = await implementation.handleEvent({ ...input, event: 'Check' });
  assert.throws(() => assert.equal(broken.ok, false), assert.AssertionError);
  assert.equal((await handleEvent({ ...input, event: 'Check' })).ok, false);
});

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const hash = value => createHash('sha256').update(value).digest('hex');
const sections = ['一起改', '雷', '拍板', '验证'];
const excluded = new Set(['.git', 'node_modules', 'target', 'dist', 'build', 'out', 'vendor', '.venv', 'venv', '__pycache__', '.next', 'coverage', '.cache']);
const sourceExtension = /\.(?:[cm]?js|jsx|tsx?|py|rs|go|java|kt|swift|[ch](?:pp)?|vue|svelte)$/;
const inside = (root, candidate) => candidate === root || candidate.startsWith(root + path.sep);
const bounded = (value, fallback, maximum, minimum = 0) => Number.isFinite(value) ? Math.max(minimum, Math.min(maximum, Math.floor(value))) : fallback;
const exists = filename => fs.existsSync(filename);
const read = (filename, limit = 131072) => {
  const stat = fs.lstatSync(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('file exceeds read budget or is not a regular file');
  return fs.readFileSync(filename, 'utf8');
};

function relativeTarget(root, value) {
  if (typeof value !== 'string' || !value || value.length > 1024 || value.includes('\0')) throw new Error('invalid target');
  const absolute = path.resolve(root, value);
  if (!inside(root, absolute) || absolute === root) throw new Error('target outside project');
  let ancestor = absolute;
  while (!exists(ancestor)) ancestor = path.dirname(ancestor);
  if (!inside(root, fs.realpathSync(ancestor))) throw new Error('target symlink outside project');
  return path.relative(root, absolute).split(path.sep).join('/');
}

/** 项目根已取真实路径。只展开 macOS 自带的顶层别名，保留其下每一级供私有目录检查。 */
function privateDataRoot(requested) {
  const absolute = path.resolve(requested);
  if (process.platform !== 'darwin') return absolute;
  for (const alias of ['/var', '/tmp']) {
    if (inside(alias, absolute) && fs.realpathSync(alias) === '/private' + alias) {
      return '/private' + absolute;
    }
  }
  return absolute;
}

/** 先验证最近的已有祖先，避免在拒绝链接之前就向链接目标创建目录。 */
function ensurePrivate(directory) {
  if (!exists(directory)) {
    const parent = path.dirname(directory);
    if (parent !== directory) ensurePrivate(parent);
    try { fs.mkdirSync(directory, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('private directory must not be a symlink');
  if (fs.realpathSync(directory) !== directory) throw new Error('private directory ancestor must not be a symlink');
}

function save(filename, contents) {
  if (exists(filename) && fs.lstatSync(filename).isSymbolicLink()) throw new Error('private file symlink rejected');
  const temporary = `${filename}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, contents, { flag: 'wx', mode: 0o600 });
  fs.renameSync(temporary, filename);
}

export function scanProject(root, limits = {}) {
  const maxFiles = bounded(limits.maxFiles, 1000, 2000, 1);
  const maxEntries = bounded(limits.maxEntries, 10000, 20000, 1);
  const pending = [root];
  const files = [];
  let visited = 0;
  while (pending.length && files.length < maxFiles && visited < maxEntries) {
    const directory = pending.shift();
    for (const name of fs.readdirSync(directory).sort()) {
      if (++visited > maxEntries || files.length >= maxFiles) break;
      if (excluded.has(name) || name.startsWith('.')) continue;
      const full = path.join(directory, name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) pending.push(full);
      else if (stat.isFile() && stat.size <= 131072 && sourceExtension.test(name)) files.push(path.relative(root, full).split(path.sep).join('/'));
    }
  }
  return { files, visited, truncated: pending.length > 0 || visited >= maxEntries || files.length >= maxFiles };
}

export function gitCochange(root) {
  const executable = process.platform === 'win32' ? null : ['/usr/bin/git', '/opt/homebrew/bin/git'].find(exists);
  if (!executable) return { pairs: [], status: 'unavailable' };
  const environment = { PATH: '/usr/bin:/bin', HOME: os.tmpdir(), LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_COUNT: '0', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_SSH_COMMAND: '' };
  const settings = ['core.fsmonitor=', 'core.hooksPath=' + os.devNull, 'core.pager=cat', 'core.sshCommand=', 'credential.helper=', 'protocol.ext.allow=never', 'log.showSignature=false', 'diff.external=', 'core.attributesFile=' + os.devNull, 'diff.submodule=short'];
  const argumentsFor = settings.flatMap(setting => ['-c', setting]);
  const result = spawnSync(executable, [...argumentsFor, '-C', root, 'log', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-show-signature', '--format=COMMIT:%H', '--name-only', '-n', '80', '--', '.'], { env: environment, encoding: 'utf8', timeout: 2000, maxBuffer: 524288, windowsHide: true });
  if (result.error || result.status !== 0) return { pairs: [], status: 'unavailable' };
  const counts = new Map();
  for (const commit of result.stdout.split(/^COMMIT:/m).slice(1)) {
    const names = [...new Set(commit.split('\n').slice(1).filter(name => sourceExtension.test(name) && !name.split('/').some(part => excluded.has(part)) && !name.startsWith('"')))];
    if (names.length > 20) continue;
    for (let first = 0; first < names.length; first++) for (let second = first + 1; second < names.length; second++) {
      const pair = [names[first], names[second]].sort();
      const key = JSON.stringify(pair);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return { status: 'ok', pairs: [...counts].filter(([, count]) => count >= 3).sort((first, second) => second[1] - first[1]).slice(0, 12).map(([pair, count]) => ({ paths: JSON.parse(pair), count })) };
}

function anchorsIn(text) {
  const anchors = [];
  for (const match of text.matchAll(/`([^`\n]+)`|\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
    const raw = match[1] ?? match[2];
    if (/^[a-z]+:\/\//i.test(raw)) continue;
    const parsed = /^(.*?)(?:#L(\d+)(?:-L?\d+)?|:(\d+)|#([\w$.-]+))?$/.exec(raw);
    if (parsed && /\.[\w]+$/.test(parsed[1])) anchors.push({ path: parsed[1], line: Number(parsed[2] ?? parsed[3]) || null, symbol: parsed[4] ?? null });
  }
  return anchors;
}

export function parseMap(text, id) {
  const fields = {};
  const body = Object.fromEntries(sections.map(name => [name, '']));
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const field = /^(范围|叫法|命令)\s*[:：]\s*(.*)$/.exec(line);
    if (field) fields[field[1]] = field[2].split(/[,，、;；]/).map(value => value.trim().replace(/^`|`$/g, '')).filter(Boolean);
    const heading = /^#{1,4}\s+(一起改|雷|拍板|验证)\s*$/.exec(line);
    if (heading) current = heading[1];
    else if (current) body[current] += line + '\n';
  }
  const required = body['一起改'].split('\n').filter(line => line.includes('〔必改〕')).map(line => [...new Set(anchorsIn(line).map(anchor => anchor.path))]).filter(group => group.length > 1);
  return { id, fields, body, anchors: anchorsIn(text), required, valid: sections.every(name => new RegExp(`^#{1,4}\\s+${name}\\s*$`, 'm').test(text)) };
}

function loadMaps(root, mapDir) {
  const maps = [];
  for (const directory of [path.join(root, 'docs', 'code-map'), mapDir]) {
    if (!exists(directory)) continue;
    if (fs.realpathSync(directory) !== directory) throw new Error('map directory symlink rejected');
    for (const name of fs.readdirSync(directory).sort().filter(name => name.endsWith('.md')).slice(0, 32)) {
      try { maps.push(parseMap(read(path.join(directory, name)), path.join(directory, name))); }
      catch (error) { throw new Error(`cannot read map ${name}: ${error.message}`); }
    }
  }
  return maps;
}

export function checkMaps(root, maps) {
  const diagnostics = [];
  for (const map of maps) {
    if (!map.valid) diagnostics.push({ code: 'map_sections', map: map.id, message: '地图必须含一起改、雷、拍板、验证四节' });
    for (const anchor of map.anchors) {
      try {
        const relative = relativeTarget(root, anchor.path);
        const text = read(path.join(root, relative));
        if (anchor.line && anchor.line > text.split('\n').length) throw new Error('line does not exist');
        if (anchor.symbol && !new RegExp(`(?:^|[^\\w$])${anchor.symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\w$])`).test(text)) throw new Error('symbol does not exist');
      } catch (error) { diagnostics.push({ code: 'bad_anchor', map: map.id, ...anchor, message: error.message }); }
    }
  }
  return diagnostics;
}

function matchesScope(target, scope) {
  const normalized = scope.replace(/^\.\//, '').replace(/\/$/, '');
  return target === normalized || target.startsWith(normalized + '/');
}

/** 上下文去重属于会话，必改检查只接受本轮写入。丢失轮次时拒绝验收，不能当作没有改动。 */
function editScope(state, { turnId, event }) {
  if (turnId === undefined) {
    // 旧宿主没有轮次号，SessionStart 也可能只是压缩重载。
    if (event === 'UserPromptSubmit') state.edited = [];
    return state;
  }
  const id = hash(turnId);
  const turns = state.turns ??= [];
  let turn = turns.find(item => item.id === id);
  if (!turn) {
    if (event !== 'UserPromptSubmit' && event !== 'SessionStart') throw new Error('unknown code-map turn');
    turn = { id, edited: [] };
    turns.push(turn);
    if (turns.length > 16) turns.shift();
  }
  return turn;
}

export async function handleEvent(input) {
  if (!path.isAbsolute(input.root ?? '')) throw new Error('absolute project root required');
  const root = fs.realpathSync(input.root);
  if (!fs.statSync(root).isDirectory()) throw new Error('project root must be a directory');
  const requestedDataRoot = input.dataRoot ?? process.env.OPENLUMIND_DATA_DIR ?? path.join(os.homedir(), '.openlumind');
  if (!path.isAbsolute(requestedDataRoot)) throw new Error('absolute private data root required');
  const dataRoot = privateDataRoot(requestedDataRoot);
  if (inside(root, dataRoot)) throw new Error('private data root must be outside project');
  const projectDir = path.join(dataRoot, 'projects', hash(root).slice(0, 24));
  const mapDir = path.join(projectDir, 'code-map');
  const sessionId = input.sessionId;
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 512) throw new Error('stable sessionId required');
  if (input.turnId !== undefined && (typeof input.turnId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.turnId))) throw new Error('invalid code-map turn');
  const events = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'Check']);
  if (!events.has(input.event)) throw new Error('unknown code-map event');
  const targets = [...new Set((input.targets ?? []).slice(0, 100).map(target => relativeTarget(root, target)))];
  const activityPath = path.join(projectDir, 'activity.jsonl');
  if (input.event === 'Check') {
    const diagnostics = checkMaps(root, loadMaps(root, mapDir));
    return { ok: diagnostics.length === 0, context: '', diagnostics, missing: [], mapDir, activityPath, budget: {} };
  }
  ensurePrivate(path.join(projectDir, 'sessions'));
  ensurePrivate(mapDir);
  const lock = path.join(projectDir, '.event-lock');
  let locked = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { fs.mkdirSync(lock, { mode: 0o700 }); locked = true; break; }
    catch (error) { if (error.code !== 'EEXIST') throw error; await new Promise(resolve => setTimeout(resolve, 20)); }
  }
  if (!locked) throw new Error('code-map busy; retry event');
  try {
    let budget = {};
    if (!fs.readdirSync(mapDir).some(name => name.endsWith('.md'))) {
      const scan = scanProject(root, input.limits);
      const cochange = input.git === false ? { status: 'disabled', pairs: [] } : gitCochange(root);
      budget = { scannedFiles: scan.files.length, visited: scan.visited, truncated: scan.truncated, git: cochange.status };
      const entries = scan.files.slice(0, 24);
      const inventory = entries.map(name => `- \`${name}\``).join('\n');
      const pairs = cochange.pairs.map(pair => `- 候选共改（${pair.count} 次，需人工拍板）：${pair.paths.map(name => `\`${name}\``).join(' + ')}`).join('\n');
      save(path.join(mapDir, 'overview.md'), `# 项目代码地图\n范围：${entries.join(', ')}\n叫法：项目代码地图\n命令：\n\n## 一起改\n${inventory}\n${pairs}\n\n## 雷\n自动扫描只是入口清单，Git 共改不自动升级为必改组。\n\n## 拍板\n确认真实连接后，用同一行 〔必改〕 和反引号路径声明必须同步修改的文件。\n\n## 验证\n由项目声明验证命令；地图不会执行仓库命令。\n`);
    }
    const maps = loadMaps(root, mapDir);
    const statePath = path.join(projectDir, 'sessions', hash(sessionId) + '.json');
    const state = exists(statePath) ? JSON.parse(read(statePath, 524288)) : { injected: [], edited: [], warned: [] };
    if (input.event === 'SessionStart') state.injected = [];
    const scope = editScope(state, input);
    if (input.event === 'PostToolUse' && input.success === true) {
      const edited = [...new Set([...scope.edited, ...targets])];
      if (edited.length > 2000 || Buffer.byteLength(JSON.stringify(edited)) > 262144) throw new Error('turn edit budget exceeded; start a new turn');
      scope.edited = edited;
    }
    const prompt = String(input.prompt ?? '').slice(0, 32768);
    const selected = maps.filter(map => targets.some(target => (map.fields['范围'] ?? []).some(scope => matchesScope(target, scope)) || map.anchors.some(anchor => target === anchor.path)) || (input.event === 'UserPromptSubmit' && (map.fields['叫法'] ?? []).some(alias => alias && (/[\u3400-\u9fff]/.test(alias) ? prompt.includes(alias) : new RegExp(`(?:^|[^\\w])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\w])`, 'i').test(prompt)))));
    const diagnostics = [];
    const chunks = [];
    let used = 0;
    const maxContext = bounded(input.limits?.maxContext, 6000, 12000);
    for (const map of selected) {
      const fingerprint = hash(JSON.stringify(map));
      const dangerous = input.event === 'PreToolUse' && /(?:\brm\b|\breset\b|\bforce\b|\bdrop\b)/i.test(input.command ?? '');
      const dedup = dangerous ? state.warned : state.injected;
      if (dedup.includes(fingerprint)) continue;
      const content = dangerous ? `代码地图雷区\n${map.body['雷']}` : `代码地图\n${sections.map(name => `## ${name}\n${map.body[name]}`).join('\n')}`;
      if (used + content.length > maxContext) { diagnostics.push({ code: 'context_budget', message: '地图注入达到预算，未注入条目可显式读取' }); continue; }
      chunks.push(content); used += content.length;
      dedup.push(fingerprint);
      if (dedup.length > 512) dedup.shift();
    }
    const edited = new Set(scope.edited);
    const missing = input.event === 'Stop' ? [...new Set(maps.flatMap(map => map.required.filter(group => group.some(target => edited.has(target))).flatMap(group => group.filter(target => !edited.has(target)))))].sort() : [];
    if (missing.length) diagnostics.push({ code: 'required_group_missing', severity: 'error', message: '〔必改〕组尚未同步；需补改或明确说明不适用', paths: missing });
    // 与 read 的字节上限一致。先淘汰其他轮，保留本轮和旧客户端仍可能需要的记录。
    let serialized = JSON.stringify(state);
    while (Buffer.byteLength(serialized) > 524288) {
      const oldest = state.turns?.findIndex(turn => turn !== scope) ?? -1;
      if (oldest < 0) throw new Error('session edit budget exceeded; start a new session');
      state.turns.splice(oldest, 1);
      serialized = JSON.stringify(state);
    }
    save(statePath, serialized);
    const record = { at: new Date().toISOString(), session: hash(sessionId).slice(0, 24), event: input.event, targets, success: input.success === true, injected: chunks.length, missing };
    const previous = exists(activityPath) ? read(activityPath, 1048576).trim().split('\n').slice(-199) : [];
    const records = [...previous, JSON.stringify(record)].filter(Boolean);
    while (Buffer.byteLength(records.join('\n')) > 524288) records.shift();
    save(activityPath, records.join('\n') + '\n');
    return { ok: !missing.length, context: chunks.join('\n'), diagnostics, missing, mapDir, activityPath, budget: { ...budget, contextChars: used, maxContext } };
  } finally { fs.rmdirSync(lock); }
}

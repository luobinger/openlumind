/** 从执行器回执提取事实。命令、路径只用于匹配，绝不作为脚本执行或写入日志。 */
const commands = new Set(['cmd','bash','pwsh','run_cmd','termtask','docker_compose_up','browser','devpreview']);
const PURE_DOC_EXT = /\.(?:md|markdown|txt|csv|tsv|rst|rtf|pptx|docx|xlsx|pdf|png|jpe?g|webp|gif|bmp|ico|svg)$/i;
const FILE_WRITE_TYPES = new Set(['write','edit','multiedit','write_file','edit_file','multi_edit','delete','move','copy','genimage','download','download_asset']);
const TEST_WRAPPER_FLAGS = new Set(['-y','--yes','--no-install','--no','-q','--quiet','--bun','--frozen','--no-sync','--no-dev','--']);
const PYTHON_FLAG_ARGS = new Set(['-W','-X']);
const PYTHON_FLAGS = new Set(['-B','-u','-O','-OO','-E','-s','-S','-I','-v','-q','-3','-2']);
const NODE_VERIFY_SCRIPT = /^(?:test(?:[-_.][\w.-]*)?|[\w.-]+[-_.](?:test|spec)|verify(?:[-_.][\w.-]*)?|check(?:[-_.][\w.-]*)?|run[-_.]tests?)\.(?:mjs|cjs|js)$/i;
const PYTHON_VERIFY_SCRIPT = /^(?:test_[\w.-]+|[\w.-]+_test|verify(?:[-_.][\w.-]*)?|check(?:[-_.][\w.-]*)?)\.py$/i;
const SHELL_VERIFY_SCRIPT = /^(?:run_offline|run[-_.]tests?|test(?:[-_.][\w.-]*)?|verify(?:[-_.][\w.-]*)?|check(?:[-_.][\w.-]*)?)\.(?:sh|bash|zsh)$/i;
// 归一化后的 type（_mapToolCall）：notebook=notebook_edit、createproject=create_project、
// genimage=generate、download=download_file、*_scaffold=scaffold。这些都会改磁盘，
// 旧名单只认文件编辑和 fs，于是它们执行前后不记意图、中断后不进待核对状态。
// 名字以正式包 dist 的映射为准，src/main.js 只服务旧回归、两者已分叉：
// preview→devpreview、download_file(带 asset_type)→download_asset、save_skill→saveskill。
const writes = new Set(['write','edit','multiedit','delete','move','copy','mkdir','format','write_file','edit_file','multi_edit',
  'notebook','createproject','genimage','download','download_asset','game_scaffold','web_scaffold','saveskill']);

// git/worktree 的 type 本身既可能是只读也可能是变更：git status 不改仓库，git commit 改。
// 按 type 一刀切会把只读 git 记成变更，也会漏掉 git push；op/action 才是判据。
// 这份集合与 main.js 的 _GIT_MUTATING_OPS 同步，避免两处判定漂移。
const gitMutations = new Set(['clone','commit','push','pull','stash','stash_pop','merge','merge_abort']);
// 正式包的 gh 只读操作；其余（含 pr_merge_auto、pr_reply）都按写处理。
const ghReads = new Set(['pr_view','pr_review_comments','pr_checks','actions_log','pr_diff','pr_list','issue_list','release_list','run_list']);
// 正式包把 app（后台操作应用）与 system/automation/uiclick 作为独立类型，
// 不在这张写入名单里；其中 app(action="script") 能执行任意脚本并改文件。
// 只把明确无副作用的只读查询动作排除在外，其余一律按写入/外部副作用追踪，
// 否则 RESULT_UNKNOWN 已暂停写入时仍可借 app(script) 绕过阻塞。
const appReadOnlyActions = new Set(['apps', 'windows', 'read', 'find', 'menus', 'screenshot']);
const systemReadOnlyOps = new Set(['frontmost', 'apps', 'windows', 'menu_items']);
const automationReadOnlyMethod = /(?:^|\.)(?:get|read|list|status|inspect|nodes|check|screenshot|capture|position|info|wait|ocr|resolve|probe|elements|marked|displays)$/i;
const callAction = call => String(call?.action || call?.args?.action || call?.op || '').trim().toLowerCase();
export const isWriting = call => {
  const type = call?.type;
  if (type === 'git') return gitMutations.has(call.op) || (call.op === 'branch' && !!call.branch);
  if (type === 'worktree') return call.action !== 'list';
  // 正式包把 enter/exit/sync 三个 worktree 工具都归成 sessionworktree（没有 worktree
  // 这个 type），只判 worktree 会让进出工作树永远不记写入。sync 会动分支，必须记。
  if (type === 'sessionworktree') return call.action !== 'list';
  // MCP 的只读标记由映射层给出；缺标记时按会写处理，宁可多记一次也不漏。
  if (type === 'mcp') return call.mcpReadOnly !== true;
  // gh 的写判定按只读白名单反判：正式包合并 PR 的 op 是 pr_merge_auto，
  // 用“动词结尾”匹配会漏掉它。未知 op 宁可多记，只把明确的读操作排除。
  if (type === 'gh') return !ghReads.has(String(call.op || ''));
  if (type === 'app') return !appReadOnlyActions.has(callAction(call));
  if (type === 'system') return !systemReadOnlyOps.has(callAction(call));
  if (type === 'automation' || type === 'computer') return !automationReadOnlyMethod.test(String(call?.method || call?.action || '').trim());
  if (type === 'uiclick') return true;
  return writes.has(type);
};
/**
 * 记入日记的写入里，哪些不改被验证的内容。正式包只有文件类执行器的回执带 `mutated`，
 * 下面这些都不带；按“没说没改就是改了”推定，会让刚通过的检查全部作废——
 * “改完 → 测试通过 → 提交”每次多跑一轮，“测试 → 退出工作树”直接判未完成。
 * 判据是副作用落在哪，不是算不算写入：提交和推送只动 `.git` 和远端，gh 只动 GitHub
 * （上游把它的写操作都归为 remote），退出且保留工作树只切回原目录，存技能写的是用户
 * 目录下的技能库。拉取、暂存、切换分支、把基础分支合进来、删除工作树仍会让证据作废。
 */
export const keepsEvidence = call => {
  const type = call?.type;
  if (type === 'git') return call.op === 'commit' || call.op === 'push';
  if (type === 'gh') return true;
  if (type === 'sessionworktree') return call.action === 'exit' && call.mode !== 'remove';
  return type === 'saveskill';
};
/**
 * 文件路径规范化与工作区边界判定。
 * 口径对齐 product/app/src/agent/paths.js 与 Rust files::require_inside_workspace：
 * 字符串规范化只用于生成候选绝对路径；真正是否落在工作区由宿主解析器（符号链接/规范化）
 * 判定；无宿主解析器时在 Node 环境用同口径 fs 回退，浏览器最后才按组件边界比较，绝不使用
 * 前缀字符串匹配。
 */
function toPosixPath(value) { return typeof value === 'string' ? value.replace(/\\/g, '/') : value; }
function normalizeFsPath(path) {
  if (typeof path !== 'string') return path;
  let value = toPosixPath(path);
  if (!value) return value;
  let prefix = '';
  if (/^[A-Za-z]:\//.test(value)) { prefix = value.slice(0, 2) + '/'; value = value.slice(3); }
  else if (value.startsWith('//')) { prefix = '//'; value = value.replace(/^\/+/, ''); }
  else if (value.startsWith('/')) { prefix = '/'; value = value.replace(/^\/+/, ''); }
  const parts = [];
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!prefix) parts.push(part);
      continue;
    }
    parts.push(part);
  }
  return prefix + parts.join('/');
}
function isAbsoluteFsPath(path) {
  const normalized = normalizeFsPath(String(path || ''));
  return !!normalized && (normalized.startsWith('/') || normalized.startsWith('//') || /^[A-Za-z]:\//.test(normalized));
}
function pathIdentity(path) {
  const normalized = normalizeFsPath(String(path || ''));
  const caseInsensitive = /^[A-Za-z]:\//.test(normalized) || normalized.startsWith('//') ||
    (typeof navigator !== 'undefined' && /Mac|Win/i.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`));
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}
function pathIsAtOrUnder(candidate, parent) {
  const child = pathIdentity(candidate);
  const base = pathIdentity(parent);
  if (!child || !base) return false;
  return child === base || child.startsWith(base.endsWith('/') ? base : `${base}/`);
}
function normalizeWorkspaceRoot(root) {
  const normalized = normalizeFsPath(String(root || ''));
  if (!normalized || !isAbsoluteFsPath(normalized)) return '';
  return normalized === '/' ? normalized : normalized.replace(/\/+$/, '');
}
function resolveMutationCandidate(raw, roots) {
  const text = String(raw || '').trim();
  if (!text) return { path: '', relative: false, unresolved: true };
  // `~` 的展开依赖 HOME，无法仅凭字符串证明是否位于工作区：保守按工作区变更处理。
  if (/^~((\/|\\)|$)/.test(text)) return { path: '', relative: true, unresolved: true };
  const normalized = normalizeFsPath(text);
  if (isAbsoluteFsPath(normalized)) return { path: normalized, relative: false, unresolved: false };
  const clean = normalized.replace(/^\.\//, '').replace(/^\/+/, '');
  if (!clean) return { path: '', relative: true, unresolved: true };
  if (!roots.length) return { path: '', relative: true, unresolved: true };
  const head = clean.split('/', 1)[0] || '';
  for (const root of roots) {
    const base = root.split('/').pop() || '';
    if (base && (head === base || head.toLowerCase() === base.toLowerCase())) {
      const rest = clean.slice(head.length).replace(/^\/+/, '');
      return { path: normalizeFsPath(rest ? `${root}/${rest}` : root), relative: true, unresolved: false };
    }
  }
  return { path: normalizeFsPath(`${roots[0]}/${clean}`), relative: true, unresolved: false };
}

function nodeFsModule() {
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') return null;
  try { return process.getBuiltinModule('node:fs'); } catch { return null; }
}
/** 与 Rust files::resolve_path_with_dangling_symlinks 同口径的 Node 测试/本地回退。 */
function resolveWithSymlinks(fs, target, depth = 0) {
  if (depth > 16) throw new Error('ELOOP');
  let meta = null;
  try { meta = fs.lstatSync(target); } catch { meta = null; }
  if (meta) {
    try { return normalizeFsPath(fs.realpathSync(target)); } catch { /* dangling symlink */ }
    if (meta.isSymbolicLink()) {
      const link = String(fs.readlinkSync(target));
      const parent = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) || '/' : '.';
      const next = isAbsoluteFsPath(link) ? link : normalizeFsPath(`${parent}/${link}`);
      return resolveWithSymlinks(fs, next, depth + 1);
    }
    return normalizeFsPath(fs.realpathSync(target));
  }
  let base = target;
  const pending = [];
  for (;;) {
    let exists = false;
    try { fs.lstatSync(base); exists = true; } catch { exists = false; }
    if (exists) break;
    const name = base.slice(base.lastIndexOf('/') + 1);
    if (name) pending.push(name);
    const cut = base.lastIndexOf('/');
    if (cut <= 0) { base = '/'; break; }
    base = base.slice(0, cut);
  }
  let resolved;
  try {
    const baseMeta = fs.lstatSync(base);
    resolved = baseMeta.isSymbolicLink() ? resolveWithSymlinks(fs, base, depth + 1) : normalizeFsPath(fs.realpathSync(base));
  } catch { resolved = normalizeFsPath(base); }
  for (const seg of pending.reverse()) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { resolved = resolved.replace(/\/[^/]*$/, '') || '/'; continue; }
    resolved = resolved.endsWith('/') ? resolved + seg : `${resolved}/${seg}`;
  }
  return normalizeFsPath(resolved);
}
function nodeResolveTargets(roots, paths) {
  const fs = nodeFsModule();
  if (!fs) return null;
  const resolvedRoots = roots.map(root => {
    try { return resolveWithSymlinks(fs, root); } catch { return normalizeWorkspaceRoot(root); }
  });
  return paths.map(path => {
    try {
      const resolved = resolveWithSymlinks(fs, path);
      return { inside: resolvedRoots.some(root => pathIsAtOrUnder(resolved, root)), known: true };
    } catch {
      return { inside: true, known: false };
    }
  });
}

/** 写入类工具真正指向的路径参数（move/copy 的源与目标都在内）。 */
export function mutationTargets(call) {
  if (!call || typeof call !== 'object') return [];
  const values = [];
  const add = value => { if (typeof value === 'string' && value.trim()) values.push(value); };
  add(call.path); add(call.from); add(call.to); add(call.dest);
  if (Array.isArray(call.paths)) for (const value of call.paths) add(value);
  return [...new Set(values)];
}

/**
 * 判定一次真实写入是否改变了工作区受验证内容。
 * 只有全部目标都经解析器证明位于工作区之外时才返回 false；命令、worker、未知/空目标、
 * 解析失败、相对路径逃逸等一律返回 true（严格触发验证）。实际写入事实仍由调用方单独记账。
 */
export async function workspaceMutationFor(call, mutated, { roots = [], resolveTargets } = {}) {
  if (!mutated) return false;
  if (!call || typeof call !== 'object') return true;
  if (isCommand(call)) return true;
  if (keepsEvidence(call)) return true;
  if (call.type === 'worker' || call.type === 'workflow') return true;
  if (!isWriting(call)) return true;
  const rawTargets = mutationTargets(call);
  if (!rawTargets.length) return true;
  const cleanRoots = [...new Set((Array.isArray(roots) ? roots : []).map(normalizeWorkspaceRoot).filter(Boolean))];
  if (!cleanRoots.length) return true;
  const candidates = rawTargets.map(raw => ({ raw, ...resolveMutationCandidate(raw, cleanRoots) }));
  if (candidates.some(item => item.unresolved || !item.path)) return true;
  // 相对路径按工作区语义解析；逃逸到根外时无法按外部写入放行，保守按工作区变更处理。
  if (candidates.some(item => item.relative && !cleanRoots.some(root => pathIsAtOrUnder(item.path, root)))) return true;
  const targetPaths = candidates.map(item => item.path);
  if (typeof resolveTargets === 'function') {
    let resolved;
    try { resolved = await resolveTargets(cleanRoots, targetPaths); }
    catch { return true; }
    if (!Array.isArray(resolved) || resolved.length !== candidates.length) return true;
    for (const item of resolved) {
      if (!item || item.known !== true || item.inside !== false) return true;
    }
    return false;
  }
  const nodeResolved = nodeResolveTargets(cleanRoots, targetPaths);
  if (nodeResolved) {
    for (const item of nodeResolved) {
      if (!item || item.known !== true || item.inside !== false) return true;
    }
    return false;
  }
  for (const item of candidates) {
    if (cleanRoots.some(root => pathIsAtOrUnder(item.path, root))) return true;
    // 没有解析器时，相对路径逃逸无法证明真实落点在外部；按工作区变更保守处理。
    if (item.relative) return true;
  }
  return false;
}

export const isCommand = call => {
  const type = call?.type;
  if (type === 'git') return !isWriting(call); // status/log/diff 只读，不算待核对命令
  if (type === 'worktree') return false;
  return commands.has(type);
};
const INTERACTION_FILE = /\.(?:html?|js|jsx|ts|tsx|vue|svelte)$/i;
const INTERACTION_CONTENT = /(?:<script\b|addEventListener\s*\(|\bon(?:click|input|change|drag|drop|mousedown|mouseup|mousemove|touchstart|touchmove|keydown|keyup|submit)\s*=|\bon:(?:click|input|change|drag\w*)\s*=|\bv-on:|\b@(?:click|input|change)\s*=|\bdraggable\s*=|\btype\s*=\s*["']range["']|\brole\s*=\s*["']slider["']|\buseState\s*\(|\brequestAnimationFrame\s*\(|\bsetInterval\s*\(|document\.querySelector)/i;
const CONTENT_FIELDS = ['content', 'new_string', 'newString', 'new_str', 'new_text', 'newText', 'replacement', 'replaceString', 'replaceWith', 'text'];

function callContentTexts(call) {
  const texts = [];
  for (const key of CONTENT_FIELDS) {
    if (typeof call?.[key] === 'string') texts.push(call[key]);
  }
  for (const item of (Array.isArray(call?.edits) ? call.edits : [])) {
    for (const key of CONTENT_FIELDS) {
      if (typeof item?.[key] === 'string') texts.push(item[key]);
    }
  }
  return texts;
}

/** 写入真实前端文件且新增了明确的脚本/事件/滑块信号时，也要进入交互验收，而不能只看静态截图。 */
export function callRequiresInteraction(call, targets = []) {
  if (!call || typeof call !== 'object' || !isWriting(call)) return false;
  const paths = [...(Array.isArray(targets) ? targets : []), call.path, call.to, call.dest, ...(Array.isArray(call.paths) ? call.paths : [])]
    .filter(value => typeof value === 'string' && value.trim());
  if (!paths.length) return false;
  if (paths.some(value => /\.slides\.html?$/i.test(value.trim()))) return false;
  if (!paths.some(value => INTERACTION_FILE.test(value.trim()))) return false;
  return callContentTexts(call).some(text => INTERACTION_CONTENT.test(text));
}
/** 仅当所有写入目标都明确是非执行文档/素材时才免除默认测试门槛；未知路径或源码一律严格校验。 */
export function isDocOnlyWrite(call, targets = []) {
  if (!call || !isWriting(call) || keepsEvidence(call)) return false;
  const list = Array.isArray(targets) && targets.length
    ? targets.filter(v => typeof v === 'string' && v.trim())
    : [call.path, call.to, call.from, call.dest, ...(Array.isArray(call.paths) ? call.paths : [])]
        .filter(v => typeof v === 'string' && v.trim())
        .filter(v => !/^(?:\/|[A-Za-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(v));
  if (call.type === 'genimage') return !list.length || list.every(p => PURE_DOC_EXT.test(p.trim()));
  if (!FILE_WRITE_TYPES.has(call.type) || !list.length) return false;
  return list.every(p => PURE_DOC_EXT.test(p.trim()));
}

/** 拆开开头的 `cd <目录> &&`，目录和命令都要保留：目录要进证据键，命令用来匹配。 */
function splitCd(command) {
  const text = String(command || '').trim();
  const m = text.match(/^cd\s+(?:"([^"]*)"|'([^']*)'|([^&;&\n]+?))\s*&&\s*([\s\S]+)$/);
  if (!m) return { dir: '', command: text };
  return { dir: (m[1] ?? m[2] ?? m[3] ?? '').trim(), command: m[4].trim() };
}
function stripCwd(command) {
  return splitCd(command).command;
}

/** 把相对目录按基准解析成绝对路径。只做字符串归一，不碰文件系统。 */
function normalizeDir(path, win = /^[A-Za-z]:[\\/]/.test(String(path || ''))) {
  const sep = win ? '\\' : '/';
  // POSIX 上反斜杠是文件名字符，不是分隔符；把 `product\\app` 当成分隔会把
  // 一个真实目录名折成 `product/app`，换目录冒充又能对上。
  const text = String(path || '').replace(win ? /[\\/]+/g : /\/+/g, sep);
  const drive = win ? text.slice(0, 2) : '';
  const parts = [];
  for (const seg of (win ? text.slice(2) : text).split(sep)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { parts.pop(); continue; }
    parts.push(seg);
  }
  return drive + sep + parts.join(sep);
}

const isWinDir = path => /^[A-Za-z]:[\\/]/.test(String(path || '')) || String(path || '').startsWith('\\\\');

function dirIdentity(path) {
  const win = isWinDir(path);
  const normalized = normalizeDir(String(path || ''), win);
  const caseInsensitive = win ||
    (typeof navigator !== 'undefined' && /Mac|Win/i.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`));
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

function isUnexpandedHome(path) {
  const text = String(path || '').trim();
  return /^~(?:[\\/]|$)/.test(text) || /^\/~(?:\/|$)/.test(text);
}

/** 解析命令/脚本真实路径（保留 POSIX 反斜杠文件名语义，防符号链接逃逸与 macOS /tmp 别名偏差）。 */
function resolveRealCommandPath(target) {
  const win = isWinDir(target);
  const normalized = normalizeDir(String(target || ''), win);
  if (win || !normalized || isUnexpandedHome(normalized)) return normalized;
  const fs = nodeFsModule();
  if (!fs) return normalized;
  const resolvePosix = (p, depth = 0) => {
    if (depth > 16) throw new Error('ELOOP');
    let meta = null;
    try { meta = fs.lstatSync(p); } catch { meta = null; }
    if (meta) {
      try { return normalizeDir(fs.realpathSync(p), false); } catch { /* dangling symlink */ }
      if (meta.isSymbolicLink()) {
        const link = String(fs.readlinkSync(p));
        const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) || '/' : '.';
        const next = link.startsWith('/') ? normalizeDir(link, false) : normalizeDir(`${parent}/${link}`, false);
        return resolvePosix(next, depth + 1);
      }
      return normalizeDir(fs.realpathSync(p), false);
    }
    let base = p;
    const pending = [];
    for (;;) {
      let exists = false;
      try { fs.lstatSync(base); exists = true; } catch { exists = false; }
      if (exists) break;
      const name = base.slice(base.lastIndexOf('/') + 1);
      if (name) pending.push(name);
      const cut = base.lastIndexOf('/');
      if (cut <= 0) { base = '/'; break; }
      base = base.slice(0, cut);
    }
    let resolved;
    try {
      const baseMeta = fs.lstatSync(base);
      resolved = baseMeta.isSymbolicLink() ? resolvePosix(base, depth + 1) : normalizeDir(fs.realpathSync(base), false);
    } catch { resolved = normalizeDir(base, false); }
    for (const seg of pending.reverse()) {
      if (!seg || seg === '.') continue;
      if (seg === '..') { resolved = resolved.replace(/\/[^/]*$/, '') || '/'; continue; }
      resolved = resolved.endsWith('/') ? resolved + seg : `${resolved}/${seg}`;
    }
    return normalizeDir(resolved, false);
  };
  try { return resolvePosix(normalized); } catch { return normalized; }
}

function dirIsAtOrUnder(candidate, parent) {
  if (!candidate || !parent || isUnexpandedHome(candidate) || isUnexpandedHome(parent)) return false;
  const realChild = resolveRealCommandPath(candidate);
  const realBase = resolveRealCommandPath(parent);
  const child = dirIdentity(realChild);
  const base = dirIdentity(realBase);
  if (!child || !base) return false;
  const sep = isWinDir(realBase) ? '\\' : '/';
  return child === base || child.startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
}

export function parseSubjectKey(key, fallbackDir = '') {
  try {
    const parsed = JSON.parse(key);
    if (Array.isArray(parsed) && parsed.length >= 2) {
      return { dir: String(parsed[0] || ''), command: String(parsed[1] || '') };
    }
  } catch { /* 兼容非 JSON 键 */ }
  return { dir: String(fallbackDir || ''), command: String(key || '') };
}

function isBareShellVerifyScript(command) {
  const text = String(command || '').trim();
  if (!text || /[\s/\\]/.test(text)) return false;
  return SHELL_VERIFY_SCRIPT.test(text);
}

function shellScriptMatchesBareCheck(actualCommand, actualDir, bareScript, root) {
  const cmd = String(actualCommand || '').trim();
  if (!cmd || /[;&|<>`$\n]/.test(cmd)) return false;
  const tokens = tokenizeHead(stripEnvPrefix(cmd), 12);
  if (tokens.length < 2) return false;
  const bin = baseBin(tokens[0]);
  if (bin !== 'bash' && bin !== 'sh' && bin !== 'zsh') return false;
  let scriptIdx = -1;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '-c' || tok.startsWith('-c')) return false;
    if (tok.startsWith('-')) continue;
    scriptIdx = i;
    break;
  }
  if (scriptIdx === -1 || scriptIdx !== tokens.length - 1) return false;
  const scriptArg = tokens[scriptIdx];
  if (!scriptArg || isUnexpandedHome(scriptArg)) return false;
  const scriptBase = scriptArg.replace(/^.*[/\\]/, '');
  if (scriptBase !== bareScript) return false;
  const resolved = resolveDir(actualDir, scriptArg);
  if (!dirIsAtOrUnder(resolved, root)) return false;
  const realResolved = resolveRealCommandPath(resolved);
  const realBase = realResolved.replace(/^.*[/\\]/, '');
  return realBase === bareScript;
}

/** 判断实际执行的检查回执是否满足期望必检项；显式目录与回退重验保持严格精确匹配。 */
export function checkMatchesEvidence(expected, evidenceKey, root) {
  if (!expected || !evidenceKey) return false;
  const expectedDir = String(expected.dir || '');
  const expectedCmd = String(expected.command || '');
  if (!expectedCmd) return false;
  const actual = parseSubjectKey(evidenceKey, root);
  if (dirIdentity(actual.dir) === dirIdentity(expectedDir) && actual.command === expectedCmd) {
    return true;
  }
  if (expected.explicitDir !== false) return false;
  if (!dirIsAtOrUnder(actual.dir, root)) return false;
  if (actual.command === expectedCmd) return true;
  if (isBareShellVerifyScript(expectedCmd) && dirIsAtOrUnder(expectedDir, root)) {
    return shellScriptMatchesBareCheck(actual.command, actual.dir, expectedCmd, root);
  }
  return false;
}

/** 格式化待通过必检项提示：若期望目录与工作区根不同，明确带出 `cd <dir> && <command>`。 */
export function formatExpectedCommand(expected, root, kind) {
  const command = String(expected?.command || '').trim();
  if (!command) return '';
  if (kind === 'preview' || /^(?:devpreview|browser):/.test(command)) return command;
  const dir = expected?.dir ? normalizeDir(expected.dir) : '';
  const baseRoot = normalizeDir(root);
  if (dir && baseRoot && dirIdentity(dir) !== dirIdentity(baseRoot)) {
    const quoted = /[\s"'\\]/.test(dir) ? `"${dir.replace(/["\\]/g, '\\$&')}"` : dir;
    return `cd ${quoted} && ${command}`;
  }
  return command;
}

/**
 * 把 `cd` 的目标解析成绝对路径。**不能只剥掉前缀**：那会让 `cd /tmp/fake && npm test`
 * 与用户要求的 `cd product/app && npm test` 产生同一个键，换目录跑同名命令就冒充了原检查；
 * 反过来模型把 cwd 设到 product/app 直接跑 `npm test`，又会对不上。
 */
function resolveDir(base, target) {
  const raw = String(target || '').trim();
  if (!raw) return normalizeDir(base);
  if (raw.startsWith('~')) return normalizeDir(raw);
  const win = /^[A-Za-z]:[\\/]/.test(raw) || /^[A-Za-z]:[\\/]/.test(String(base || ''));
  const sep = win ? '\\' : '/';
  const absolute = /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/') || (win && raw.startsWith('\\'));
  return normalizeDir(absolute ? raw : `${base}${sep}${raw}`, win);
}

/** 剥离前导 `env` 与 `NAME=VALUE` 环境变量赋值；未加引号的值若含控制元字符则停止，防止绕过。 */
function stripEnvPrefix(command) {
  let s = String(command || '').trimStart();
  for (let i = 0; i < 32; i++) {
    const envCmd = s.match(/^(?:\/usr\/bin\/env|env)(?:\s+-[iu0]+)*\s+([\s\S]+)$/);
    if (envCmd) { s = envCmd[1].trimStart(); continue; }
    const assign = s.match(/^[A-Za-z_][A-Za-z0-9_]*=/);
    if (!assign) break;
    let pos = assign[0].length;
    const ch = s[pos];
    if (ch === '"' || ch === "'") {
      pos++;
      while (pos < s.length && s[pos] !== ch) {
        if (ch === '"' && s[pos] === '\\' && pos + 1 < s.length) pos += 2;
        else pos++;
      }
      if (pos >= s.length) break;
      pos++;
    } else {
      while (pos < s.length && !/\s/.test(s[pos])) {
        if (/[;&|<>`$\n]/.test(s[pos])) return s;
        pos++;
      }
    }
    if (pos >= s.length || !/\s/.test(s[pos])) break;
    s = s.slice(pos).trimStart();
  }
  return s;
}

/** 切出命令头部若干词元，支持外层成对引号，不执行任何 shell 展开。 */
function tokenizeHead(text, limit = 10) {
  const tokens = [];
  let i = 0;
  const s = String(text || '');
  while (i < s.length && tokens.length < limit) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    const quote = s[i] === '"' || s[i] === "'" ? s[i] : '';
    if (quote) {
      let end = i + 1;
      while (end < s.length && s[end] !== quote) {
        if (quote === '"' && s[end] === '\\' && end + 1 < s.length) end += 2;
        else end++;
      }
      tokens.push(s.slice(i + 1, end));
      i = end + (end < s.length ? 1 : 0);
    } else {
      let end = i;
      while (end < s.length && !/\s/.test(s[end])) end++;
      tokens.push(s.slice(i, end));
      i = end;
    }
  }
  return tokens;
}

const baseBin = tok => String(tok || '').replace(/^.*[/\\]/, '').replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();

/** 识别独立验证命令及其细分类别（test / build / typecheck）。管道和组合命令仍可报告失败。 */
function classifyCheck(command) {
  let tokens = tokenizeHead(stripEnvPrefix(stripCwd(command)), 12);
  for (let step = 0; step < 3 && tokens.length; step++) {
    const head = baseBin(tokens[0]);
    const second = String(tokens[1] || '').toLowerCase();
    if (head === 'npx' || head === 'bunx') {
      let idx = 1;
      while (idx < tokens.length && TEST_WRAPPER_FLAGS.has(tokens[idx].toLowerCase())) idx++;
      tokens = tokens.slice(idx);
      continue;
    }
    if ((head === 'npm' || head === 'pnpm' || head === 'yarn' || head === 'bundle') && second === 'exec' ||
        head === 'pnpm' && second === 'dlx' ||
        (head === 'uv' || head === 'poetry' || head === 'pipenv' || head === 'pdm' || head === 'rye') && second === 'run') {
      let idx = 2;
      while (idx < tokens.length && TEST_WRAPPER_FLAGS.has(tokens[idx].toLowerCase())) idx++;
      tokens = tokens.slice(idx);
      continue;
    }
    break;
  }
  if (!tokens.length) return null;
  const bin = baseBin(tokens[0]);
  const args = tokens.slice(1);
  const first = String(args[0] || '').toLowerCase();

  if (bin === 'node') {
    for (const a of args) {
      const low = a.toLowerCase();
      if (low === '-e' || low === '--eval' || low === '-p' || low === '--print') return null;
      if (low === '--test') return 'test';
      if (low === '--check' || low === '-c') return 'typecheck';
      if (!a.startsWith('-')) return NODE_VERIFY_SCRIPT.test(a.replace(/^.*[/\\]/, '')) ? 'test' : null;
    }
    return null;
  }
  if (bin === 'npm' || bin === 'pnpm' || bin === 'yarn' || bin === 'bun') {
    if (bin === 'npm' && first === 't') return 'test';
    if ((bin === 'pnpm' || bin === 'yarn' || bin === 'bun') && ['vitest','jest','tsc','eslint','playwright'].includes(first)) {
      if (first === 'tsc') return args.some(a => a.toLowerCase() === '--noemit') ? 'typecheck' : 'build';
      if (first === 'eslint') return 'typecheck';
      if (first === 'playwright') return String(args[1] || '').toLowerCase() === 'test' ? 'test' : null;
      return 'test';
    }
    const script = (first === 'run' || first === 'run-script') ? String(args[1] || '').toLowerCase() : first;
    if (/^test(?:[:_-][\w.-]+)?$/.test(script)) return 'test';
    if (/^(?:build|compile)(?:[:_-][\w.-]+)?$/.test(script)) return 'build';
    if (/^(?:typecheck|lint|check)(?:[:_-][\w.-]+)?$/.test(script)) return 'typecheck';
    return null;
  }
  if (bin === 'cargo') {
    const sub = first.startsWith('+') ? String(args[1] || '').toLowerCase() : first;
    if (sub === 'test') return 'test';
    if (sub === 'build') return 'build';
    if (sub === 'check' || sub === 'clippy') return 'typecheck';
    return null;
  }
  if (/^python[\d.]*$/.test(bin) || bin === 'py') {
    let idx = 0;
    while (idx < args.length) {
      const flag = args[idx];
      if (flag === '-c' || flag === '-') return null;
      if (PYTHON_FLAG_ARGS.has(flag)) { idx += 2; continue; }
      if (PYTHON_FLAGS.has(flag) || /^-[BuOEIsSvq]+$/.test(flag)) { idx++; continue; }
      break;
    }
    const arg = args[idx] || '';
    if (arg === '-m') {
      const mod = String(args[idx + 1] || '').toLowerCase();
      if (mod === 'unittest' || mod === 'pytest') return 'test';
      if (mod === 'py_compile' || mod === 'compileall' || mod === 'mypy' || mod === 'pyright' || mod === 'flake8') return 'typecheck';
      if (mod === 'ruff') return String(args[idx + 2] || '').toLowerCase().startsWith('format') ? null : 'typecheck';
      return null;
    }
    if (arg && !arg.startsWith('-')) return PYTHON_VERIFY_SCRIPT.test(arg.replace(/^.*[/\\]/, '')) ? 'test' : null;
    return null;
  }
  if (bin === 'go') {
    if (first === 'test') return 'test';
    if (first === 'build') return 'build';
    if (first === 'vet') return 'typecheck';
    return null;
  }
  if (bin === 'deno') {
    if (first === 'test') return 'test';
    if (first === 'check' || first === 'lint') return 'typecheck';
    return null;
  }
  if (bin === 'swift') {
    if (first === 'test') return 'test';
    if (first === 'build') return 'build';
    return null;
  }
  if (bin === 'mvn' || bin === 'mvnw') {
    const goals = new Set(args.map(a => a.toLowerCase()));
    if (goals.has('test') || goals.has('verify') || goals.has('integration-test')) return 'test';
    if (goals.has('compile') || goals.has('test-compile') || goals.has('package')) return 'build';
    return null;
  }
  if (bin === 'gradle' || bin === 'gradlew') {
    const tasks = new Set(args.map(a => a.toLowerCase()));
    if (tasks.has('test') || tasks.has('check') || tasks.has('connectedcheck')) return 'test';
    if (tasks.has('build') || tasks.has('assemble') || tasks.has('classes') || tasks.has('testclasses') || tasks.has('compilejava') || tasks.has('compilekotlin')) return 'build';
    return null;
  }
  if (bin === 'dotnet') {
    if (first === 'test') return 'test';
    if (first === 'build') return 'build';
    return null;
  }
  if (bin === 'php') return first === 'artisan' && String(args[1] || '').toLowerCase() === 'test' ? 'test' : null;
  if (bin === 'rake') return first === 'test' ? 'test' : null;
  if (['pytest','py.test','unittest','vitest','jest','rspec','phpunit','ctest'].includes(bin)) return 'test';
  if (bin === 'playwright') return first === 'test' ? 'test' : null;
  if (bin === 'tsc') return args.some(a => a.toLowerCase() === '--noemit') ? 'typecheck' : 'build';
  if (['mypy','pyright','eslint','flake8','shellcheck','oxlint'].includes(bin)) return 'typecheck';
  if (bin === 'ruff') return first.startsWith('format') ? null : 'typecheck';
  if (bin === 'biome') return ['check','lint','ci'].includes(first) ? 'typecheck' : null;
  if (bin === 'bash' || bin === 'sh' || bin === 'zsh') {
    for (const a of args) {
      if (a === '-c' || a.startsWith('-c')) return null;
      if (a.startsWith('-')) continue;
      return SHELL_VERIFY_SCRIPT.test(a.replace(/^.*[/\\]/, '')) ? 'test' : null;
    }
    return null;
  }
  if (SHELL_VERIFY_SCRIPT.test(bin) || PYTHON_VERIFY_SCRIPT.test(bin)) return 'test';
  return null;
}

function subject(command) {
  const kind = classifyCheck(command);
  return kind === 'typecheck' ? 'build' : kind;
}
export const checkKind = command => subject(command) || 'command';

const STEER_PREFIX = '[MICHAEL_USER_STEERING]';
const LEGACY_STEER_PREFIX = '【用户在你工作时发来一条新消息】';
const LEGACY_STEER_SUFFIX = '\n（这是他在本轮进行中发来的，不是新的一轮任务：**在继续手上这一轮的同时**处理它。要不要因此调整方向由你判断——他没有要求你放弃已经做到一半的工作。）';
const PLAIN_VERIFY_CMD = /(?:^|[\s，,；;：:])(?:请|再|同时|顺便|并|还要|需要|帮我|帮忙|重新)?(?:执行|运行|跑|验收|验证|\b(?:run|execute|verify|test)\b)\s*(?:一下|一遍|一次)?\s+((?:cd\s+(?:"[^"]*"|'[^']*'|[^&;\n]+?)\s*&&\s*)?(?:node\s+(?:--test|--check)(?:\s+[\w./-]+)*|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|check|typecheck|lint)|(?:npx|bunx)\s+(?:vitest|jest|tsc(?:\s+--noEmit)?|playwright\s+test)(?:\s+[\w./-]+)*|cargo\s+(?:test|build|check|clippy)|(?:python[\d.]*\s+(?:-B\s+)?-m\s+)?(?:unittest|pytest)(?:\s+[\w./-]+)*|go\s+(?:test|build|vet)(?:\s+[\w./-]+)*|(?:deno|swift|dotnet|mvn|gradle|\.\/gradlew)\s+(?:test|build|check)|vitest(?:\s+[\w./-]+)*|jest(?:\s+[\w./-]+)*|tsc(?:\s+--noEmit)?|mypy(?:\s+[\w./-]+)*|pyright(?:\s+[\w./-]+)*|ruff\s+check(?:\s+[\w./-]+)*|eslint(?:\s+[\w./-]+)*|flake8(?:\s+[\w./-]+)*))(?=\s|$)/ig;

/** 从排队/插话条目提取用户真实意图；后台通知与系统提示不视为用户需求变更。 */
export function extractSteerText(item) {
  if (!item) return '';
  if (typeof item === 'object' && item.notice) return '';
  let text = typeof item === 'string'
    ? item
    : String(item.userText ?? item.semanticText ?? item.memory?.content ?? item.text ?? item.content ?? '');
  text = text.trim();
  if (text.startsWith(STEER_PREFIX)) text = text.slice(STEER_PREFIX.length).trim();
  if (text.startsWith(LEGACY_STEER_PREFIX)) {
    text = text.slice(LEGACY_STEER_PREFIX.length);
    if (text.endsWith(LEGACY_STEER_SUFFIX)) text = text.slice(0, -LEGACY_STEER_SUFFIX.length);
    text = text.trim();
  }
  return text;
}

const PROHIBITED_RUN = /(?:不要|不用|不需要|无需|别|请勿|禁止)\s*(?:执行|运行|跑)|\b(?:do not|don't)\s+(?:run|execute)\b/i;
const THRESHOLD_OR_STATUS_LABEL = /(?:门槛|标准|清单|基线|规范|红线|检查项|(?:参考|标准回归|常用|示例)命令)\s*[：:]|(?:^|[\s(（【\[“"「])(?:背景|现状|当前状态|当前进展|状态|进展|历史|历史记录|回顾|复盘|复现|复现场景|实测|实测结果|验证记录|检查记录|日志|报错|补充说明|说明文|注释|示例|举例|例如|比如|suggested\s+gate|gate|checklist|criteria|standard|baseline|status|history|note|example|background)\s*[：:]/i;
const UNFINISHED_STATUS = /(?:还没|尚未|还未|暂未|未曾|仍未|没能|未能|来不及|还缺)(?:来得及|在[^，。；\n]{0,36})?(?:执行|运行|跑|验收|验证|测试|补全|确认|通过)|(?:^|[\s(（【\[“"「，,])(?:未|没)(?:能|曾)?(?:在[^，。；\n]{0,36})?(?:执行|运行|跑过?|验收|验证|测试|补全|确认|通过)|待(?:补全|确认|验证)|\b(?:not\s+yet|haven't|hasn't|didn't|did\s+not|have\s+not|has\s+not|never|unverified|unconfirmed)\b/i;
const HISTORICAL_REPORT = /(?:之前|刚才|刚刚|上次|昨天|历史|原本|本来|实测|上轮|上一轮|上一次|已经?|曾|曾经)\s*(?:在[^\s，。；\n]{1,36}\s*)?(?:已)?(?:执行|运行|跑|验收|验证|测试|通过)|(?:跑过|跑了|跑通了|运行过|运行了|执行过|执行了|验证过|验证了|测试过|测试了|通过了|全绿了|失败了|挂了)|\b(?:previously|earlier|already|just)\s+(?:ran|executed|verified|tested|passed)\b/i;
const EXPLANATORY_CONTEXT = /(?:只|仅|先)?(?:解释|介绍|阐述|梳理|总结|描述)(?:一下)?|(?:^|[\s，,；;：:、])(?:说明文|说明一下|解释说明|补充说明)|(?:类似|例如|比如|譬如|诸如|仿照|举例|示例|例子)\s*[“"「`]?|命令的(?:作用|含义|用法|区别|参数|意思)|(?:日志|输出|报错|文档|消息)(?:里|中)?(?:带了|写了|写着|提到|显示|包含)|\b(?:explain|describe|meaning|for\s+example|such\s+as)\b/i;
const LEADING_ACTION = /(?:执行|运行|验收|验证|测试|跑|\b(?:run|execute|verify|test)\b)/i;
const TRAILING_ACTION = /(?:跑一下|跑一遍|运行一下|执行一下)/;
const TRAILING_PASS = /(?:通过|确认|确保|直到|\b(?:pass|until)\b)/i;
const QUESTIONING_END = /(?:吗|呢|多少|如何|怎么)\s*$/;
const QUESTIONING_BODY = /(?:是否|有没有|为什么|为何|通不通过|行不行)/;

function segmentIsRejected(seg) {
  return PROHIBITED_RUN.test(seg)
    || THRESHOLD_OR_STATUS_LABEL.test(seg)
    || UNFINISHED_STATUS.test(seg)
    || HISTORICAL_REPORT.test(seg)
    || EXPLANATORY_CONTEXT.test(seg);
}

/** 解析必检项及其目录是否显式指定（`cd <dir> && ...` 严格锁目录，未写 `cd` 允许工作区根或子目录）。 */
export function parseRequiredChecks(prompt, root) {
  const byKey = new Map();
  const request = String(prompt);
  // 否定只作用于它所在的分句：整段出现“不要运行 X”不应连带清空同一句里
  // “只要跑 `npm test`”这条必检项；同时顿号分片避免未完成状态/说明语境向相邻反引号传染。
  for (const clause of request.split(/[。！？\n;；,，]/)) {
    const text = clause.trim();
    if (!text || segmentIsRejected(text)) continue;

    const segments = text.split('、');
    let hadBacktick = false;
    let inheritedAction = false;

    for (let segIdx = 0; segIdx < segments.length; segIdx++) {
      const seg = segments[segIdx].trim();
      if (!seg) continue;
      if (segmentIsRejected(seg)) {
        inheritedAction = false;
        continue;
      }

      const matches = [...seg.matchAll(/`([^`\n]{1,1024})`/g)];
      if (!matches.length) {
        inheritedAction = false;
        continue;
      }
      hadBacktick = true;

      const firstLead = seg.slice(0, matches[0].index).trim();
      const pureListContinuation = segIdx > 0 && /^(?:[（(]?|(?:和|与|及|以及)\s*)$/.test(firstLead);

      let sharedTrailingPass = false;
      for (let j = segIdx + 1; j < segments.length; j++) {
        const nextSeg = segments[j].trim();
        if (!nextSeg || segmentIsRejected(nextSeg)) break;
        const nextMatches = [...nextSeg.matchAll(/`([^`\n]{1,1024})`/g)];
        if (!nextMatches.length) break;
        const nextLead = nextSeg.slice(0, nextMatches[0].index).trim();
        if (!/^(?:[（(]?|(?:和|与|及|以及)\s*)$/.test(nextLead)) break;
        const nextTail = nextSeg.slice(nextMatches.at(-1).index + nextMatches.at(-1)[0].length);
        if (TRAILING_PASS.test(nextTail)) {
          sharedTrailingPass = true;
          break;
        }
      }

      let segAction = false;
      for (let mIdx = 0; mIdx < matches.length; mIdx++) {
        const match = matches[mIdx];
        const cmd = match[1].trim();
        const nextStart = mIdx + 1 < matches.length ? matches[mIdx + 1].index : seg.length;
        const prefix = seg.slice(0, match.index);
        const localSuffix = seg.slice(match.index + match[0].length, nextStart);
        const { dir, command: body } = splitCd(cmd);

        const ownAction = LEADING_ACTION.test(prefix)
          || (TRAILING_ACTION.test(localSuffix) && !/(?:解释|说明|介绍|怎么|如何|为什么|为何)/.test(prefix));
        const action = ownAction || (inheritedAction && (pureListContinuation || mIdx > 0));
        if (ownAction) segAction = true;

        const questioning = !action && (QUESTIONING_END.test(seg) || QUESTIONING_BODY.test(seg));
        const tailBetween = seg.slice(match.index + match[0].length, matches.at(-1).index + matches.at(-1)[0].length);
        const tailAfterAll = seg.slice(matches.at(-1).index + matches.at(-1)[0].length);
        const between = seg.slice(match.index + match[0].length).trim();
        const tailPass = TRAILING_PASS.test(localSuffix)
          || (mIdx < matches.length - 1 && /^\s*(?:(?:和|与|及|以及|or|and)\s*`[^`\n]+`\s*)+$/i.test(tailBetween) && TRAILING_PASS.test(tailAfterAll))
          || (sharedTrailingPass && !between.replace(/`[^`\n]*`/g, '').replace(/[（()）\s和与及以及]/g, ''));

        const asked = !questioning && (action || tailPass);
        if (subject(body) && asked) {
          const explicitDir = Boolean(dir);
          const resolvedDir = dir ? resolveDir(root, dir) : normalizeDir(root);
          const key = JSON.stringify([resolvedDir, body]);
          const prev = byKey.get(key);
          byKey.set(key, {
            key,
            dir: resolvedDir,
            command: body,
            explicitDir: prev ? (prev.explicitDir || explicitDir) : explicitDir
          });
        }
      }
      inheritedAction = segAction || (inheritedAction && pureListContinuation);
    }

    if (!hadBacktick && !/(?:刚才|之前|为什么|为何|解释|说明|介绍|含义|报错|挂了|失败了|通过率|是否|有没有|吗|呢|多少|如何|怎么)/.test(text)) {
      for (const match of text.matchAll(PLAIN_VERIFY_CMD)) {
        const { dir, command: body } = splitCd(match[1].trim());
        if (subject(body)) {
          const explicitDir = Boolean(dir);
          const resolvedDir = dir ? resolveDir(root, dir) : normalizeDir(root);
          const key = JSON.stringify([resolvedDir, body]);
          const prev = byKey.get(key);
          byKey.set(key, {
            key,
            dir: resolvedDir,
            command: body,
            explicitDir: prev ? (prev.explicitDir || explicitDir) : explicitDir
          });
        }
      }
    }
  }
  return [...byKey.values()];
}

/** 只采集用户在本轮明确给出的命令，模型补充的成功记录不能替换它们。 */
export function requiredChecks(prompt, root) {
  return new Set(parseRequiredChecks(prompt, root).map(item => item.key));
}

// 目标变更判据只认可落地的改动，不认“好看一点/优化一下”这类主观语气词：
// 每来一句评价就递增 goalRev，会让旧预览永远作废并陷入自动重跑死循环。
const GOAL_NEGATION = /(?:不要|不用|不需要|无需|不必|请勿|禁止|禁用|忽略|跳过|撤回|取消|算了|不用管|别管|先不改|保持不变|保持原样|维持原样|不涉及|无关|不做|不加|不改|不实现|不换|不动)|(?:^|[^特区分类])别(?:再|动|加|改|重跑|管|弄|碰|调|换|误|忘|写|实现)|\b(?:don't|do not|no need to|skip|ignore|cancel|revert|leave (?:it|that|this)|keep (?:it|that|this) as is)\b/i;
const GOAL_PRESERVE = /^(?:请|麻烦)?(?:先)?(?:保留|保持|维持|沿用|继续用|继续保留)/;
const GOAL_QUESTION = /[?？]|(?:吗|呢|么)\s*[。.!！]*$|(?:为什么|为何|怎么|如何|怎么样|怎样|什么|是否|有没有|是不是|行不行|能否|能不能|可不可以|多少|哪里|哪个|哪种)|^(?:why|how|what|which|when|where|who|is|are|am|was|were|do|does|did|can|could|would|will|should|may|might)\b|\b(?:does|do we|is it)\b/i;
const GOAL_POLITE_START = /^(?:你?能|可以|能否|可不可以|能不能|麻烦|请|帮我|帮忙|(?:can|could|would|will)\s+you\b|please\b)/i;
const GOAL_POLITE_END = /(?:可以吗|行吗|好吗|好不好|可不可以)[？?]?\s*$/;
const GOAL_EXPLANATION = /^(?:你?能|可以|能否|可不可以|能不能|麻烦|请|帮我|帮忙)?\s*(?:解释|说明|介绍|分析|讲讲|讲一下|说一下)(?:一下|下)?|(?:只|仅)(?:做|做的是|进行)?(?:解释|说明|介绍)|^补充说明[:：]\s*(?:这里|以下)?(?:只|仅)?(?:做)?(?:解释|说明)|^说明[:：]\s*(?:这里|以下)?(?:只|仅)?(?:做)?(?:解释|说明)|^(?:(?:can|could|would|will)\s+you\s+|please\s+)?(?:explain|describe)\b|\b(?:what does|what is|how does|why does)\b/i;
const GOAL_HISTORY = /^已(?:经)?[^，。！？]{0,24}(?:加上|添加|新增|增加|实现|改成|改为|换成|做成|做|写|完成|修复|更新|加|改)[^，。！？]{0,24}(?:了|过|$)|(?:已经|刚才|刚刚|之前|上次|此前)[^，。！？]{0,24}(?:加上|添加|新增|增加|实现|改成|改为|换成|做成|做|写|完成|修复|更新|加|改)[^，。！？]{0,24}(?:了|过|$)|^(?:目前|现在|当前)(?:已经|有|是|已有|存在|可以|能|已)|(?:现在|目前|当前)[^，。！？]{0,24}(?:已经|已能|已可|已正常|正常|生效|好了|完成|通过|可用|可以了)[^，。！？]{0,8}(?:了|。|$)|\b(?:already|just|previously|earlier)\s+(?:added|implemented|changed|made|updated|fixed|did)\b/i;
const GOAL_VAGUE_ONLY = /^(?:请|麻烦|帮我|帮忙)?(?:(?:把|将)?(?:这个|它|整体|整个|界面|页面|样式|视觉|外观|颜色|配色|布局|按钮|卡片|动画|滑块|组件)?(?:再|稍微|尽量|整体)?(?:优化|美化|调整|改进|润色|完善|提升|打磨|改|弄|做)(?:一下|一点|一些|得|得再)?(?:更|再)?(?:好看|漂亮|美观|优雅|高级|干净|简洁|现代|大气|协调|精致|舒服|自然|流畅|丝滑|有质感|不错|更好|好)?(?:一点|一些|些|吧|下)?|(?:优化|美化|调整|改进|润色|完善|提升|打磨|改|弄|做)(?:一下|一点|一些)?(?:这个|它|整体|整个|界面|页面|样式|视觉|外观|颜色|配色|布局|按钮|卡片|动画|滑块|组件)?)[。.!！]*$/;
const GOAL_SUBJECTIVE_ONLY = /^(?:请|麻烦)?(?:再)?(?:更|有点)?(?:好看|漂亮|美观|优雅|高级|干净|简洁|现代|大气|协调|精致|舒服|自然|流畅|丝滑|有质感|不错|更好)(?:一点|一些|些)?[。.!！]*$/;
const GOAL_ACTION_CUE = /(?:加上|添加|新增|增加|加个|加一个|再加|加一点|加些|加入|补上|补个|补一个|补一点|补充(?!说明|解释)|实现|支持|接入|做成|做|写(?:一个|个)?|弄(?:一个|个)?|改成|改为|改用|换成|换为|换个|替换为|变成|设置为|设成|切换成|切换到|启用|开放|导出为|保存为|重构为|升级为|调整为|调成|调整|修改|优化|改进|完善|增强|去掉|移除|删除|修复|修正|修好|绑定|连接起来|关联起来|联动起来|联动|改一下|改一改|改改|改个|改一个|(?:直接|先|再|重新|只)改|实时(?:更新|刷新|联动|搜索|筛选|过滤|计算)|自动(?:更新|刷新|联动)|状态同步|(?:点击(?!率)|拖动|拖拽|滑动|滚动|悬停|hover|切换|输入)[^，。！？]{0,16}(?:时|后|就|会|控制|驱动|更新|改变|切换|调整|显示|计算|变色|展开|放大))|(?:把|将)[^，。！？]{0,40}(?:改|加|换|变|做|设|删|移|修|调|联动|绑定)|\b(?:add|implement|support|enable|make|build|create|change|replace|convert|switch|set|expose|turn|remove|delete|fix|wire|hook|allow|animate)\b/i;
const GOAL_REQUIREMENT_CUE = /(?:需要|要求|必须|应该|(?<![觉记显免获值懂使])得|(?<![主重只])要)(?:能|可以|可|支持|有)?|(?:让|使(?!用))[^，。！？]{0,24}(?:能|可以|可|支持|有|变成|变为|变|更)|\b(?:need(?:s|ed)?|should|must|require(?:s|d)?)\b/i;
const GOAL_ONLY_REQUEST = /^(?:只要|只需|只需要|仅需|仅要|仅保留|只(?:改|加|做|更新|调整|保留))/;
const GOAL_INTERACTION = /(?:动画|动效|过渡|交互|拖动|拖拽|拖放|滑块|滑杆|滑条|滑动|滚动|筛选|过滤|联动|状态(?:切换|同步|更新|联动)|实时(?:更新|刷新|联动|数据)|悬停|缩放|排序|播放|暂停|折叠|展开|轮播|手风琴|标签页|弹窗|模态|对话框|下拉|输入框|表单|键盘|快捷键|可点击|点击(?!率)|\b(?:interactive|draggable|drag(?:ging)?|slider|filter(?:ing|able)?|link(?:age)?|animation|animate|motion|transition|hover|scroll|sortable|clickable|keyboard|shortcut|state\s*(?:sync|switch)|real-?time)\b)/i;
const GOAL_LIVE_INTERACTION = /(?:交互|拖动|拖拽|拖放|滑块|滑杆|滑条|滑动|滚动|筛选|过滤|联动|状态(?:切换|同步|更新|联动)|实时(?:更新|刷新|联动|数据)|悬停|缩放|排序|播放|暂停|轮播|手风琴|标签页|弹窗|模态|对话框|下拉|输入框|表单|键盘|快捷键|可点击|点击(?:后|时|触发|控制|切换|展开|折叠|放大|跳转)|\b(?:interactive|draggable|drag(?:ging)?|slider|filter(?:ing|able)?|link(?:age)?|hover|scroll|sortable|clickable|keyboard|shortcut|state\s*(?:sync|switch)|real-?time)\b)/i;
const GOAL_SLIDES = /(?:\.slides\.html|\bpptx?\b|幻灯片|演示稿|演示文稿|课件|路演|汇报\s*PPT|\bdeck\b)/i;
const GOAL_BEHAVIOR = /(?:可?点击|可?拖动|可?拖拽|可?滑动|可?筛选|可?过滤|筛选|过滤|联动|同步|实时(?:更新|刷新)|状态(?:切换|同步|更新)|悬停|缩放|排序|播放|暂停|折叠|展开|轮播|切换|交互|拖动|拖拽|滚动|跟随|驱动|配合|更新|刷新|导出|导入|上传|下载|搜索|分页|\b(?:interactive|draggable|filter(?:ing|able)?|link|sync|update|animate|play|pause|toggle|sort|search|export|import|clickable|scroll)\b)/i;
const GOAL_SYMPTOM = /(?:拖不动|拖不了|点不动|点不了|没反应|无响应|无法(?:拖动|点击|滑动|筛选|联动|播放)|不联动|没有?动画|失效|卡住|错位|溢出|白屏)/;
const GOAL_CONCRETE_TARGET = /(?:动画|动效|交互|滑块|滑杆|滑条|筛选|过滤|联动|按钮|弹窗|模态|对话框|表单|输入框|下拉|菜单|导航|卡片|列表|图表|表格|标签页|播放器|标题|文字|字体|字号|颜色|配色|主题|深色|暗色|浅色|亮色|布局|样式|图标|图片|页面|网页|界面|组件|模块|功能|状态|数据|接口|路由|文件|字段|导出|导入|下载|上传|排序|搜索|分页|响应式|移动端|桌面端|两栏|三栏|居中|报错|错误|异常|bug|测试|性能|键盘|快捷键|本地存储|持久化|缓存|`[^`\n]+`|[^\s/]+\.(?:html|htm|js|jsx|ts|tsx|mjs|cjs|vue|svelte|css|scss|json|csv|md)|\b(?:button|slider|filter|filtering|filterable|chart|table|card|nav|menu|header|title|color|theme|layout|style|font|icon|image|modal|dialog|form|input|select|dropdown|tab|tabs|page|website|webpage|ui|ux|component|module|feature|export|import|download|upload|search|sort|pagination|json|csv|excel|pdf|api|route|data|state|animation|motion|transition|interaction|interactive|drag|dragging|droppable|draggable|clickable|scroll|keyboard|shortcut|file|bug|error|test|readme)\b)/i;
const GOAL_CONCRETE_VALUE = /(?:红色|蓝色|绿色|黑色|白色|灰色|紫色|橙色|黄色|粉色|青色|透明|深色|暗色|亮色|浅色|两栏|三栏|左对齐|右对齐|居中|响应式|移动端|桌面端|JSON|CSV|Excel|PDF|本地存储|服务端|实时|异步|可访问|无障碍|\b\d+(?:\.\d+)?\s*(?:ms|s|px|fps|%|秒|毫秒|像素|帧|倍)\b)/i;
const GOAL_SUBJECTIVE = /(?:好看|漂亮|美观|优雅|高级|干净|简洁|现代|大气|协调|精致|舒服|自然|流畅|丝滑|有质感|不错|更好)/;
const GOAL_EXPLICIT_REVERIFY = /(?:(?:重新|再(?:次|去)?)(?:验证|验收|检查|确认|测试|跑(?:一遍|一次|一下)?(?:测试|验收)?|预览|运行(?:测试)?|看(?:一下)?(?:页面|预览|效果))|re-?verify|re-?run\s+(?:the\s+)?(?:tests?|checks?)|(?:verify|check)\s+again)/i;

function goalClauses(text) {
  const out = [];
  for (const part of String(text || '').split(/[。！？!?；;\n，,]+/)) {
    const chunks = part.split(/(?:但是|(?<!不)但|不过|可是|而是|同时|另外|并且|然后|(?<!合)并(?!行|联|发|列))/);
    for (const chunk of chunks) {
      const trimmed = chunk.trim();
      if (!trimmed) continue;
      if (GOAL_NEGATION.test(trimmed)) {
        out.push(...trimmed.split(/(?=(?:直接|改为|转而|只(?:需|要)))/).map(value => value.trim()).filter(Boolean));
      } else {
        out.push(trimmed);
      }
    }
  }
  return out;
}

function goalClauseIgnored(clause, { initial = false } = {}) {
  if (!clause) return true;
  if (GOAL_NEGATION.test(clause) || GOAL_PRESERVE.test(clause)) return true;
  if (GOAL_SUBJECTIVE_ONLY.test(clause) || GOAL_VAGUE_ONLY.test(clause)) return true;
  if (GOAL_SUBJECTIVE.test(clause) && !GOAL_ACTION_CUE.test(clause) && !GOAL_BEHAVIOR.test(clause) && !GOAL_CONCRETE_VALUE.test(clause)) return true;
  if (GOAL_EXPLANATION.test(clause) || GOAL_HISTORY.test(clause)) return true;
  if (GOAL_QUESTION.test(clause)) {
    const polite = GOAL_POLITE_START.test(clause) || GOAL_POLITE_END.test(clause);
    if (!polite || !GOAL_ACTION_CUE.test(clause)) return true;
  }
  if (/^(?:解释|说明|介绍|分析|讲一下|说一下)/.test(clause) && !GOAL_ACTION_CUE.test(clause)) return true;
  return false;
}

function analyzeGoalChange(text, { initial = false } = {}) {
  let goalChange = false;
  let interaction = false;
  let liveInteraction = false;
  for (const clause of goalClauses(text)) {
    if (goalClauseIgnored(clause, { initial })) continue;
    const hasInteraction = GOAL_INTERACTION.test(clause);
    const hasSymptom = GOAL_SYMPTOM.test(clause);
    const hasTarget = GOAL_CONCRETE_TARGET.test(clause);
    const hasValue = GOAL_CONCRETE_VALUE.test(clause);
    const hasBehavior = GOAL_BEHAVIOR.test(clause);
    const action = GOAL_ACTION_CUE.test(clause);
    const requirement = GOAL_REQUIREMENT_CUE.test(clause) || GOAL_ONLY_REQUEST.test(clause);
    const symptomInteraction = hasSymptom && /(?:拖动|拖拽|点击|滑块|筛选|联动|动画|交互|按钮)/.test(clause);
    const hasLiveInteraction = GOAL_LIVE_INTERACTION.test(clause);
    const changed = (action && (hasTarget || hasValue || hasInteraction)) || (requirement && (hasBehavior || hasValue || hasTarget)) || hasSymptom;
    if (!changed) continue;
    goalChange = true;
    if (hasInteraction || symptomInteraction) interaction = true;
    if (hasLiveInteraction || symptomInteraction) liveInteraction = true;
  }
  return { goalChange, interaction, liveInteraction };
}

/** 初始目标是否明确包含交互/动效/状态联动，完成前不能只拿静态截图充数。 */
export function goalRequiresInteraction(prompt) {
  const text = String(prompt || '');
  const analysis = analyzeGoalChange(text, { initial: true });
  // 标准演示稿的 data-build-in/data-transition 属于导出安全的版式动画，不要求浏览器
  // 点击验证；只有明确要求可点击/拖动/联动等现场交互时，才按独立交互网页验收。
  if (GOAL_SLIDES.test(text) && !analysis.liveInteraction) return false;
  // 只索取方案/说明/评审文档而非可运行页面时，不应在收尾阶段强制跑浏览器交互。
  if (/(?:方案|计划|设计稿|需求文档|规格|思路|选型|评审|评估|调研|教程|文章|博客|报告|\bplan\b|\bproposal\b|\bspec\b|\bdesign doc\b|\btutorial\b|\breview\b|\breport\b)/i.test(text)
      && !/(?:实现|落地|写(?:代码|页面)|开发|编码|做成|做出来|搭建|运行|测试|验收|原型|prototype|\bimplement\b|\bbuild\b|\bmake it\b|\bship\b)/i.test(text)) return false;
  return analysis.interaction;
}

/** 演示稿上下文里，纯动画文案不强制浏览器交互，除非插话提出了真实交互行为。 */
export function isSlidesDeckPrompt(prompt) {
  return GOAL_SLIDES.test(String(prompt || ''));
}

/** 解析插话是否新增必检项、推进目标修订或改变交互验收要求。 */
export function goalUpdate(items, root, options = {}) {
  const list = Array.isArray(items) ? items : [items];
  const specs = new Map();
  let reverify = false;
  let interaction = false;
  let liveInteraction = false;
  for (const item of list) {
    const text = extractSteerText(item);
    if (!text) continue;
    const parsed = parseRequiredChecks(text, root);
    for (const spec of parsed) {
      const prev = specs.get(spec.key);
      specs.set(spec.key, {
        ...spec,
        explicitDir: prev ? (prev.explicitDir || spec.explicitDir) : spec.explicitDir
      });
    }
    const analysis = analyzeGoalChange(text);
    if (analysis.goalChange) {
      reverify = true;
      const slidesOnly = (options?.slidesContext === true || GOAL_SLIDES.test(text)) && !analysis.liveInteraction;
      interaction = interaction || (analysis.interaction && !slidesOnly);
      liveInteraction = liveInteraction || analysis.liveInteraction;
    }
    if (!parsed.length) {
      for (const clause of goalClauses(text)) {
        if (goalClauseIgnored(clause)) continue;
        if (GOAL_EXPLICIT_REVERIFY.test(clause)) {
          reverify = true;
          const live = GOAL_LIVE_INTERACTION.test(clause);
          if ((live || GOAL_INTERACTION.test(clause)) && (live || options?.slidesContext !== true)) {
            interaction = true;
            liveInteraction = liveInteraction || live;
          }
          break;
        }
      }
    }
  }
  const checks = new Set(specs.keys());
  return { changed: checks.size > 0 || reverify, checks, checkSpecs: [...specs.values()], reverify, interaction, liveInteraction };
}

/** 测试框架输出具有优先权，0 次执行、全跳过或截断的输出都不能证明通过。 */
function testReport(result) {
  const text = String(result.combined || result.content || result.stdout || '') + '\n' + String(result.stderr || '');
  const report = result.testReport;
  if (report?.failed > 0 || /\bFAILED\s*\(|\b[1-9]\d*\s+(?:fail|failed|errors?|failures?)\b|(?:^|\n)\s*[#ℹ]?\s*fail\s+[1-9]\d*\b|\b(?:failures|errors|failed)\s*[:=]\s*[1-9]\d*\b/im.test(text)) return 'TEST_FAILED';
  for (const [,passed,total] of text.matchAll(/\b(\d+)\/(\d+)\s+passed\b/gi)) {
    if (+passed < +total) return 'TEST_FAILED';
  }
  if (report) {
    const {discovered,passed,failed,skipped=0,reportComplete} = report;
    if (reportComplete !== true || ![discovered,passed,failed,skipped].every(n=>Number.isSafeInteger(n)&&n>=0) || passed+failed+skipped!==discovered) return 'CHECK_UNAVAILABLE';
    return passed ? null : 'EMPTY_SUITE';
  }
  if (result.truncated) return 'CHECK_UNAVAILABLE';
  // Cargo 为每个包和文档各发一行。某个包没有示例不代表全部测试为空。
  const cargo = [...text.matchAll(/^test result: ok\. (\d+) passed; 0 failed;/gm)];
  if (cargo.length) return cargo.some(m=>Number(m[1])>0) ? null : 'EMPTY_SUITE';
  if (/\b(?:0 tests? ran|Ran 0 tests?|no tests? (?:ran|found|collected)|0 passed|0 pass|passed\s*[:=]\s*0|0\/0 passed|Tests run:\s*0|0 examples?|Executed 0 tests?)\b|^\s*[ℹ#]?\s*(?:tests|pass)\s+0\s*$/im.test(text)) return 'EMPTY_SUITE';
  if (/\bNO-SOURCE\b/i.test(text) && !/\b[1-9]\d*\s+passed\b/i.test(text)) return 'EMPTY_SUITE';
  const python = /\bRan ([1-9]\d*) tests? in [^\n]+\s+OK(?:\s+\(skipped=(\d+)\))?/i.exec(text);
  if (python && Number(python[2]||0)>=Number(python[1])) return 'EMPTY_SUITE';
  if (python ||
      /^\s*[ℹ#]?\s*pass\s+[1-9]\d*\s*$/im.test(text) && /^\s*[ℹ#]?\s*fail\s+0\s*$/im.test(text) ||
      /^\s*[1-9]\d*\s+pass\b/im.test(text) && /^\s*0\s+fail\b/im.test(text) ||
      /\b[1-9]\d* passed\b|\bpassed\s*[:=]\s*[1-9]\d*\b|\b[1-9]\d*\/[1-9]\d* passed\b|^ok\s+\S+\s+\d+\.\d+s|\b[1-9]\d*\s+examples?,\s*0\s+failures?\b|\bTests run:\s*[1-9]\d*,\s*Failures:\s*0,\s*Errors:\s*0\b|\bExecuted\s+[1-9]\d*\s+tests?,\s+with\s+0\s+failures?\b/im.test(text) ||
      /^\s*(?:ALL GREEN|OK(?:\s*\([^)]*\))?|BUILD SUCCESSFUL(?:\s+in\s+\S+)?)\s*$/m.test(text)) return null;
  return 'CHECK_UNAVAILABLE';
}

/** 静态检查无需产物标记，构建命令在缺 artifactVerified 时仍要求有效编译摘要而非空退出 0。 */
function buildReport(result, checkType) {
  if (result.artifactVerified === false || result.truncated) return 'CHECK_UNAVAILABLE';
  const raw = String(result.combined || result.content || result.stdout || '') + '\n' + String(result.stderr || '');
  const body = raw.replace(/^\s*\[exit\s+0\]\s*/i, '').trim();
  if (/\[false-success\]/i.test(raw)) return 'CHECK_UNAVAILABLE';
  if (/(?:^|:\s*)(?:error(?:\[E\d+\]|\s+TS\d+)|(?:Syntax|Indentation)Error):|\b[1-9]\d*\s+errors?\b|\bFound\s+[1-9]\d*\s+errors?\b/im.test(body)) return 'BUILD_FAILED';
  if (result.artifactVerified === true || checkType === 'typecheck') return null;
  if (!body) return 'CHECK_UNAVAILABLE';
  if (/\b(?:built in|modules transformed|compiled successfully|successfully compiled|finished|build succeeded|build complete|build successful|bundled|emitted|0 errors?)\b|\bDone in\s+\d/i.test(body)) return null;
  return 'CHECK_UNAVAILABLE';
}

const PREVIEW_INTERACTION_ACTIONS = new Set([
  'click','dblclick','rightclick','longpress','type','clear','append','autofill','fill',
  'hover','drag','slide','swipe','wheel','toggle','uncheck','select','focus','blur','press','scroll'
]);
const PREVIEW_EXPECT_FIELDS = [
  'expect','expectText','expect_text','assertText','assert_text','expectSelector','expect_selector',
  'assertSelector','assert_selector','expectUrl','expect_url','expectValue','expect_value','expectAbsent','expect_absent'
];
const BROWSER_ACTIONS = new Set(['check','screenshot','assert','batch',...PREVIEW_INTERACTION_ACTIONS]);

function previewAction(call, r) {
  const direct = call?.action || r?.action;
  if (typeof direct === 'string' && direct.trim()) return direct.trim().toLowerCase();
  if (call?.type === 'browser' && typeof r?.path === 'string') {
    const candidate = r.path.trim().toLowerCase();
    if (BROWSER_ACTIONS.has(candidate)) return candidate;
  }
  return '';
}

function hasBrowserExpectation(node) {
  if (!node || typeof node !== 'object') return false;
  return PREVIEW_EXPECT_FIELDS.some(key => {
    const value = node[key];
    return value !== undefined && value !== null && value !== '' && value !== false;
  });
}

function executedBatchSteps(call) {
  if (Array.isArray(call?._executedSteps)) return call._executedSteps;
  return Array.isArray(call?.steps) ? call.steps : [];
}

function meaningfulBrowserAssertion(call) {
  const selector = String(call?.selector || '').trim().toLowerCase();
  const genericSelector = !selector || /^(?:html|body|html\s+body|\*|:root)$/.test(selector);
  return Boolean(String(call?.text || call?.target || '').trim()) || !genericSelector
    || call?.node != null || call?.index != null;
}

function previewStrength(call, r, action) {
  if (call?.type === 'browser') {
    if (action === 'assert') return meaningfulBrowserAssertion(call) ? 'assert' : 'health';
    if (action === 'batch') return executedBatchSteps(call).some(hasBrowserExpectation) ? 'assert' : 'action';
    if (PREVIEW_INTERACTION_ACTIONS.has(action) && hasBrowserExpectation(call)) return 'assert';
    if (action === 'screenshot') return 'static';
    return action === 'check' ? 'health' : 'action';
  }
  if (call?.type === 'devpreview') return action === 'screenshot' ? 'static' : 'health';
  return 'static';
}

function isPreviewCheck(call, r) {
  const type = call?.type;
  const action = previewAction(call, r);
  if (type === 'devpreview') return action === 'check' || action === 'screenshot';
  if (type === 'browser') {
    if (action === 'check' || action === 'screenshot' || action === 'assert') return true;
    if (action === 'batch') return executedBatchSteps(call).some(hasBrowserExpectation);
    if (PREVIEW_INTERACTION_ACTIONS.has(action)) return hasBrowserExpectation(call);
  }
  return false;
}

function browserReceiptText(r) {
  const value = r?.browserResult ?? r?.content ?? '';
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    try { return JSON.stringify(value); } catch { return ''; }
  }
  return String(value ?? '');
}

/** 页面回执里的健康/断言失败不能靠外层 ok:true 洗白。 */
function previewFailure(call, r, action, strength) {
  if (!r || r.cancelled || r.timedOut || r.running || r.completed===false) return 'CHECK_UNAVAILABLE';
  if (r.stalePage || r.businessOk===false || (Array.isArray(r.assertions) && r.assertions.some(item=>item&&(item.ok===false||item.passed===false)))) return 'ARTIFACT_MISMATCH';
  if (call?.type === 'browser') {
    if (call._batchBroken || Number(call._batchDropped) > 0) return 'ARTIFACT_MISMATCH';
    const raw = browserReceiptText(r);
    const expectsAbsence = call.expectAbsent === true
      || executedBatchSteps(call).some(step => step?.expectAbsent === true || step?.expect_absent === true);
    if (action === 'check' && (Number(r.checkIssues) > 0 || /"healthy"\s*:\s*false\b/i.test(raw))) return 'ARTIFACT_MISMATCH';
    if ((action === 'assert' || strength === 'assert') && !expectsAbsence) {
      if (/"(?:exists|visible)"\s*:\s*false\b/i.test(raw)) return 'ARTIFACT_MISMATCH';
      if (/"error"\s*:\s*"[^"]+"/i.test(raw) && !/"(?:exists|visible)"\s*:\s*true\b/i.test(raw)) return 'ARTIFACT_MISMATCH';
    }
    if (action === 'batch' && (/\[false-success\]|\[失败\]|\[未执行完\]|"ok"\s*:\s*false\b/i.test(raw))) return 'ARTIFACT_MISMATCH';
  }
  if (call?.type === 'devpreview' && action === 'check' && Number(r.checkIssues) > 0) return 'ARTIFACT_MISMATCH';
  return null;
}

/** 只提取回执中实际通过的用例数；普通 OK、编译成功不能证明回归覆盖。 */
function passedCases(result) {
  if (result.testReport) return result.testReport.passed;
  const text = String(result.combined || result.content || result.stdout || '') + '\n' + String(result.stderr || '');
  const count = /^\s*[ℹ#]?\s*pass\s+(\d+)\s*$/im.exec(text) || /\b(\d+)\s+pass(?:ed)?\b/i.exec(text) || /\bpassed\s*[:=]\s*(\d+)/i.exec(text);
  if (count) return Number(count[1]);
  const python = /\bRan (\d+) tests? in [^\n]+\s+OK(?:\s+\(skipped=(\d+)\))?/i.exec(text);
  return python ? Number(python[1]) - Number(python[2] || 0) : 0;
}

/** 只认本次真实进程或页面回执。没有证据和明确失败必须分开。 */
export function inspectReceipt(call, r, root, server) {
  if (r?.failure?.attempted===false || r?.attempted===false) return null;
  const command=String(call.command || call.cmd || '').trim();
  const checkType=isCommand(call) ? classifyCheck(command) : null;
  const kind=checkType === 'typecheck' ? 'build' : checkType;
  const previewCheck=isPreviewCheck(call, r);
  if (!kind && !previewCheck) {
    if (r?.stalePage) return {reason:'ARTIFACT_MISMATCH'};
    const pageUrl=r?.actualUrl || r?.browserUrl;
    if (server?.url && pageUrl) {
      try {
        const a=new URL(pageUrl), b=new URL(server.url);
        if (a.origin!==b.origin || (b.pathname!=='/' && a.pathname!==b.pathname) || (server.buildId && server.buildId!==r.buildId)) return {reason:'ARTIFACT_MISMATCH'};
      } catch { return {reason:'CHECK_UNAVAILABLE'}; }
    }
    return null;
  }
  const base = call.cwd && call.cwd !== '.' ? resolveDir(root, call.cwd) : normalizeDir(root);
  if (previewCheck) {
    const action = previewAction(call, r) || 'check';
    const strength = previewStrength(call, r, action);
    const rawTarget = String(r?.actualUrl || r?.browserUrl || call.url || call.path || r?.path || '').trim();
    const target = rawTarget.length > 400 ? rawTarget.slice(0, 400) : rawTarget;
    const label = target ? `${call.type}:${action}:${target}` : `${call.type}:${action}`;
    let reason = previewFailure(call, r, action, strength);
    if (!reason) {
      const pageUrl = r?.actualUrl || r?.browserUrl;
      if (server?.url && pageUrl) {
        try {
          const a=new URL(pageUrl), b=new URL(server.url);
          if (a.origin!==b.origin || (b.pathname!=='/' && a.pathname!==b.pathname) || (server.buildId && server.buildId!==r.buildId)) reason='ARTIFACT_MISMATCH';
        } catch { reason='CHECK_UNAVAILABLE'; }
      }
      if (!reason && (r.failure || r.ok===false)) reason='ARTIFACT_MISMATCH';
    }
    if (!rawTarget && reason) return {kind:'preview', strength, reason};
    return {key:JSON.stringify([base, label]), kind:'preview', strength, reason, interaction: strength === 'assert'};
  }
  // 键的目录部分保持区分：产品要求“回退后必须在原目录重跑原检查”，把目录抹平
  // 会让别的目录里同名命令冒充原检查（test/agent-runtime-evidence 钉这条）。
  // 带 `cd <目录> &&` 的命令把目标解析成绝对路径留在键里——只剥前缀等于把
  // `cd /tmp/fake && npm test` 当成 `cd product/app && npm test`。
  const { dir, command: body } = splitCd(command);
  const key = JSON.stringify(dir ? [resolveDir(base, dir), body] : [base, body]);
  const code=r?.exitCode ?? r?.code;
  let reason=null;
  // 终端启动等待中的命令没有回显、没有退出码，不能构成有效验证证据，
  // 也不能被记成 TEST_FAILED/CHECK_MISSING；按不可用处理，等真正跑完再取证。
  const termtaskStarting = r?.termtaskStarting === true || r?.starting === true;
  if (!r || r.cancelled || r.timedOut || r.running || termtaskStarting || r.completed===false) reason='CHECK_UNAVAILABLE';
  else if (r.failure || r.ok===false || (Number.isInteger(code) && code!==0)) reason=kind==='test'?'TEST_FAILED':'BUILD_FAILED';
  else if (kind==='test') reason=testReport(r);
  else reason=buildReport(r, checkType);
  // 组合命令（&&、管道、重定向）默认不算可靠证据；但 `cd <目录> && <测试>` 的
  // 首个 cd 只是切换目录，剥掉后再判断，否则在子目录跑测试永远记成不可用。
  if (!reason && (code!==0 || /[;&|<>`$\n]/.test(stripCwd(command)))) reason='CHECK_UNAVAILABLE';
  const passed = kind==='test' && !reason && !r.truncated ? passedCases(r) : 0;
  return {key,kind,reason,...(passed>0 ? {passed} : {})};
}

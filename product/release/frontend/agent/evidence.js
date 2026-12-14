/** 从执行器回执提取事实。命令、路径只用于匹配，绝不作为脚本执行或写入日志。 */
const runner = /^(?:node\s+--test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test|cargo\s+test|(?:python[\d.]*\s+(?:-B\s+)?-m\s+)?(?:unittest|pytest)|python[\d.]*\s+(?:-B\s+)?(?:[\w./-]+\/)?test_[\w.-]+\.py|go\s+test|vitest|jest)(?=\s|$)/;
const commands = new Set(['cmd','bash','pwsh','run_cmd','termtask','docker_compose_up','browser','devpreview']);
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
export const isCommand = call => {
  const type = call?.type;
  if (type === 'git') return !isWriting(call); // status/log/diff 只读，不算待核对命令
  if (type === 'worktree') return false;
  return commands.has(type);
};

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

/** 只把独立验证命令当作正向证明。管道和组合命令仍可报告失败。 */
function subject(command) {
  const text = stripCwd(command);
  if (runner.test(text)) return 'test';
  if (/^(?:(?:npm|yarn|pnpm)\s+(?:run\s+)?build|cargo build|tsc|go build)(?:\s|$)/.test(text)) return 'build';
  return null;
}
export const checkKind = command => subject(command) || 'command';

const STEER_PREFIX = '[MICHAEL_USER_STEERING]';
const LEGACY_STEER_PREFIX = '【用户在你工作时发来一条新消息】';
const LEGACY_STEER_SUFFIX = '\n（这是他在本轮进行中发来的，不是新的一轮任务：**在继续手上这一轮的同时**处理它。要不要因此调整方向由你判断——他没有要求你放弃已经做到一半的工作。）';
const PLAIN_VERIFY_CMD = /(?:^|[\s，,；;：:])(?:请|再|同时|顺便|并|还要|需要|帮我|帮忙|重新)?(?:执行|运行|跑|验收|验证|\b(?:run|execute|verify|test)\b)\s*(?:一下|一遍|一次)?\s+((?:cd\s+(?:"[^"]*"|'[^']*'|[^&;\n]+?)\s*&&\s*)?(?:node\s+--test(?:\s+[\w./-]+)*|(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|build)|cargo\s+(?:test|build)|(?:python[\d.]*\s+(?:-B\s+)?-m\s+)?(?:unittest|pytest)(?:\s+[\w./-]+)*|go\s+(?:test|build)(?:\s+[\w./-]+)*|vitest(?:\s+[\w./-]+)*|jest(?:\s+[\w./-]+)*|tsc))(?=\s|$)/ig;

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

/** 只采集用户在本轮明确给出的命令，模型补充的成功记录不能替换它们。 */
export function requiredChecks(prompt, root) {
  const items = new Set();
  const request = String(prompt);
  // 否定只作用于它所在的分句：整段出现“不要运行 X”不应连带清空同一句里
  // “只要跑 `npm test`”这条必检项。旧实现一票否决，验收会比用户要求松。
  for (const clause of request.split(/[。！？\n;；,，]/)) {
    const text = clause.trim();
    if (!text) continue;
    if (/(?:不要|不用|不需要|无需|别|请勿|禁止)\s*(?:执行|运行|跑)|\b(?:do not|don't)\s+(?:run|execute)\b/i.test(text)) continue;
    let hadBacktick = false;
    for (const match of text.matchAll(/`([^`\n]{1,1024})`/g)) {
      hadBacktick = true;
      const cmd = match[1].trim();
      const prefix = text.slice(0, match.index);
      const suffix = text.slice(match.index + match[0].length);
      // 命令前的“运行/测试”或命令后的“通过前/确认/确保”都表示用户要求它跑成功。
      // 只认 prefix 会漏掉“在 `cd x && npm test` 通过前不要停”这种说法。
      // 问句不是要求，但“能跑一下 `npm test` 吗”明确让跑，仍要登记——先看动作词，
      // 再判问句；“通过率是多少”“为什么没通过”“通不通过”这类才排除。
      const action = /(?:执行|运行|验收|验证|测试|跑|\b(?:run|execute|verify|test)\b)/i.test(prefix)
        || (/(?:跑一下|跑一遍|运行一下|执行一下)/.test(suffix) && !/(?:解释|说明|介绍|怎么|如何|为什么|为何)/.test(prefix));
      const questioning = !action && (/(?:吗|呢|多少|如何|怎么)\s*$/.test(text)
        || /(?:是否|有没有|为什么|为何|通不通过|行不行)/.test(text));
      const asked = !questioning && (action
        || /(?:通过|确认|确保|直到|\b(?:pass|until)\b)/i.test(suffix));
      const { dir, command: body } = splitCd(cmd);
      if (subject(body) && asked)
        items.add(JSON.stringify([dir ? resolveDir(root, dir) : normalizeDir(root), body]));
    }
    if (!hadBacktick && !/(?:刚才|之前|为什么|为何|解释|说明|介绍|含义|报错|挂了|失败了|通过率|是否|有没有|吗|呢|多少|如何|怎么)/.test(text)) {
      for (const match of text.matchAll(PLAIN_VERIFY_CMD)) {
        const { dir, command: body } = splitCd(match[1].trim());
        if (subject(body))
          items.add(JSON.stringify([dir ? resolveDir(root, dir) : normalizeDir(root), body]));
      }
    }
  }
  return items;
}

/** 解析插话是否新增必检项或明确要求重验，普通补充解释不递增 goalRev。 */
export function goalUpdate(items, root) {
  const list = Array.isArray(items) ? items : [items];
  const checks = new Set();
  let reverify = false;
  for (const item of list) {
    const text = extractSteerText(item);
    if (!text) continue;
    const parsed = requiredChecks(text, root);
    for (const key of parsed) checks.add(key);
    if (!parsed.size &&
        !/(?:不要|不用|不需要|无需|别|请勿|禁止|解释|说明|介绍|为什么|为何|吗|呢|？|\?)/.test(text) &&
        /(?:(?:重新|再(?:次|去)?)(?:验证|验收|跑一遍测试|运行测试|测试一遍|检查一遍)|re-?verify|re-?run\s+tests?)/i.test(text)) {
      reverify = true;
    }
  }
  return { changed: checks.size > 0 || reverify, checks, reverify };
}

/** 测试框架输出具有优先权，0 次执行、全跳过或截断的输出都不能证明通过。 */
function testReport(result) {
  const text = String(result.combined || result.content || result.stdout || '') + '\n' + String(result.stderr || '');
  const report = result.testReport;
  if (report?.failed > 0 || /\bFAILED\s*\(|\b[1-9]\d*\s+(?:failed|errors?|failures?)\b|(?:^|\n)\s*[#ℹ]?\s*fail\s+[1-9]\d*\b|\b(?:failures|errors|failed)\s*[:=]\s*[1-9]\d*\b/im.test(text)) return 'TEST_FAILED';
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
  if (/\b(?:0 tests? ran|Ran 0 tests?|no tests? (?:ran|found|collected)|0 passed|passed\s*[:=]\s*0|0\/0 passed)\b|^\s*[ℹ#]?\s*(?:tests|pass)\s+0\s*$/im.test(text)) return 'EMPTY_SUITE';
  const python = /\bRan ([1-9]\d*) tests? in [^\n]+\s+OK(?:\s+\(skipped=(\d+)\))?/i.exec(text);
  if (python && Number(python[2]||0)>=Number(python[1])) return 'EMPTY_SUITE';
  if (python || /^\s*[ℹ#]?\s*pass\s+[1-9]\d*\s*$/im.test(text) && /^\s*[ℹ#]?\s*fail\s+0\s*$/im.test(text) || /\b[1-9]\d* passed\b|\b[1-9]\d*\/[1-9]\d* passed\b|^ok\s+\S+\s+\d+\.\d+s/m.test(text)) return null;
  return 'CHECK_UNAVAILABLE';
}

/** 只认本次真实进程或页面回执。没有证据和明确失败必须分开。 */
export function inspectReceipt(call, r, root, server) {
  if (r?.failure?.attempted===false || r?.attempted===false) return null;
  const command=String(call.command || call.cmd || '').trim();
  const kind=isCommand(call) ? subject(command) : null;
  if (!kind) {
    if (r?.stalePage) return {reason:'ARTIFACT_MISMATCH'};
    if (server?.url && r?.actualUrl) {
      try {
        const a=new URL(r.actualUrl), b=new URL(server.url);
        if (a.origin!==b.origin || (b.pathname!=='/' && a.pathname!==b.pathname) || (server.buildId && server.buildId!==r.buildId)) return {reason:'ARTIFACT_MISMATCH'};
      } catch { return {reason:'CHECK_UNAVAILABLE'}; }
    }
    return null;
  }
  // 键的目录部分保持区分：产品要求“回退后必须在原目录重跑原检查”，把目录抹平
  // 会让别的目录里同名命令冒充原检查（test/agent-runtime-evidence 钉这条）。
  // 带 `cd <目录> &&` 的命令把目标解析成绝对路径留在键里——只剥前缀等于把
  // `cd /tmp/fake && npm test` 当成 `cd product/app && npm test`。
  const { dir, command: body } = splitCd(command);
  const base = call.cwd && call.cwd !== '.' ? resolveDir(root, call.cwd) : normalizeDir(root);
  const key = JSON.stringify(dir ? [resolveDir(base, dir), body] : [base, body]);
  const code=r?.exitCode ?? r?.code;
  let reason=null;
  if (!r || r.cancelled || r.timedOut || r.running || r.completed===false) reason='CHECK_UNAVAILABLE';
  else if (r.failure || r.ok===false || (Number.isInteger(code) && code!==0)) reason=kind==='test'?'TEST_FAILED':'BUILD_FAILED';
  else if (kind==='test') reason=testReport(r);
  else if (r.artifactVerified!==true) reason='CHECK_UNAVAILABLE';
  // 组合命令（&&、管道、重定向）默认不算可靠证据；但 `cd <目录> && <测试>` 的
  // 首个 cd 只是切换目录，剥掉后再判断，否则在子目录跑测试永远记成不可用。
  if (!reason && (code!==0 || /[;&|<>`$\n]/.test(stripCwd(command)))) reason='CHECK_UNAVAILABLE';
  return {key,kind,reason};
}

/** 从执行器回执提取事实。命令、路径只用于匹配，绝不作为脚本执行或写入日志。 */
const runner = /^(?:node\s+--test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test|cargo\s+test|(?:python[\d.]*\s+(?:-B\s+)?-m\s+)?(?:unittest|pytest)|python[\d.]*\s+(?:-B\s+)?(?:[\w./-]+\/)?test_[\w.-]+\.py|go\s+test|vitest|jest)(?=\s|$)/;
const commands = new Set(['cmd','bash','pwsh','run_cmd','termtask','docker_compose_up','browser']);
// 归一化后的 type（_mapToolCall）：notebook=notebook_edit、createproject=create_project、
// genimage=generate、download=download_file、*_scaffold=scaffold。这些都会改磁盘，
// 旧名单只认文件编辑和 fs，于是它们执行前后不记意图、中断后不进待核对状态。
const writes = new Set(['write','edit','multiedit','delete','move','copy','mkdir','format','write_file','edit_file','multi_edit',
  'notebook','createproject','genimage','download','game_scaffold','web_scaffold']);

// git/worktree 的 type 本身既可能是只读也可能是变更：git status 不改仓库，git commit 改。
// 按 type 一刀切会把只读 git 记成变更，也会漏掉 git push；op/action 才是判据。
// 这份集合与 main.js 的 _GIT_MUTATING_OPS 同步，避免两处判定漂移。
const gitMutations = new Set(['clone','commit','push','pull','stash','stash_pop','merge','merge_abort']);
export const isWriting = call => {
  const type = call?.type;
  if (type === 'git') return gitMutations.has(call.op) || (call.op === 'branch' && !!call.branch);
  if (type === 'worktree') return call.action !== 'list';
  return writes.has(type);
};
export const isCommand = call => {
  const type = call?.type;
  if (type === 'git') return !isWriting(call); // status/log/diff 只读，不算待核对命令
  if (type === 'worktree') return false;
  return commands.has(type);
};

/** 剥掉开头的 `cd <目录> &&`：模型常在子目录里跑同一条测试，键要能对上。 */
function stripCwd(command) {
  const text = String(command || '').trim();
  const m = text.match(/^cd\s+[^&;&\n]+\s*&&\s*(.+)$/);
  return m ? m[1].trim() : text;
}

/** 只把独立验证命令当作正向证明。管道和组合命令仍可报告失败。 */
function subject(command) {
  const text = stripCwd(command);
  if (runner.test(text)) return 'test';
  if (/^(?:(?:npm|yarn|pnpm)\s+(?:run\s+)?build|cargo build|tsc|go build)(?:\s|$)/.test(text)) return 'build';
  return null;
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
    if (/(?:不要|不用|别|请勿|禁止)\s*(?:执行|运行|跑)|\b(?:do not|don't)\s+(?:run|execute)\b/i.test(text)) continue;
    for (const match of text.matchAll(/`([^`\n]{1,1024})`/g)) {
      const cmd = match[1].trim();
      const prefix = text.slice(0, match.index);
      const suffix = text.slice(match.index + match[0].length);
      // 命令前的“运行/测试”或命令后的“通过前/确认/确保”都表示用户要求它跑成功。
      // 只认 prefix 会漏掉“在 `cd x && npm test` 通过前不要停”这种说法。
      const asked = /(?:执行|运行|验收|验证|测试|跑|\b(?:run|execute|verify|test)\b)/i.test(prefix)
        || /(?:通过|确认|确保|直到|\b(?:pass|until)\b)/i.test(suffix);
      if (subject(cmd) && asked)
        items.add(JSON.stringify([root, stripCwd(cmd)]));
    }
  }
  return items;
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
  // 键的目录部分保持区分：产品要求“回退后必须在原目录重跑原检查”，把 cwd 抹平
  // 会让别的目录里同名命令冒充原检查（test/agent-runtime-evidence 钉这条）。
  // 只有显式带 `cd <目录> &&` 的命令才归一化到根目录 + 剥掉前缀的命令，
  // 因为那种写法本身已经把真实工作目录写在命令里了。
  const cdPrefix = String(command).match(/^cd\s+[^&;&\n]+\s*&&\s*(.+)$/);
  const key=JSON.stringify(cdPrefix
    ? [root, stripCwd(command)]
    : [call.cwd && call.cwd!=='.' ? call.cwd : root, command]);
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

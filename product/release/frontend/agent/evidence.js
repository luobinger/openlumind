/** 从执行器回执提取事实。命令、路径只用于匹配，绝不作为脚本执行或写入日志。 */
const runner = /^(?:node\s+--test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test|cargo\s+test|(?:python[\d.]*\s+(?:-B\s+)?-m\s+)?(?:unittest|pytest)|python[\d.]*\s+(?:-B\s+)?(?:[\w./-]+\/)?test_[\w.-]+\.py|go\s+test|vitest|jest)(?=\s|$)/;
const commands = new Set(['cmd','bash','pwsh','run_cmd','termtask']);
const writes = new Set(['write','edit','multiedit','delete','move','copy','mkdir','format','write_file','edit_file','multi_edit']);
export const isWriting = call => writes.has(call?.type);
export const isCommand = call => commands.has(call?.type);

/** 只把独立验证命令当作正向证明。管道和组合命令仍可报告失败。 */
function subject(command) {
  const text = String(command || '').trim();
  if (runner.test(text)) return 'test';
  if (/^(?:(?:npm|yarn|pnpm)\s+(?:run\s+)?build|cargo build|tsc|go build)(?:\s|$)/.test(text)) return 'build';
  return null;
}

/** 只采集用户在本轮明确给出的命令，模型补充的成功记录不能替换它们。 */
export function requiredChecks(prompt, root) {
  const items = new Set();
  const request = String(prompt);
  if (/(?:不要|不用|别|请勿|禁止)\s*(?:执行|运行|跑)|\b(?:do not|don't) (?:run|execute)\b/i.test(request)) return items;
  for (const match of request.matchAll(/`([^`\n]{1,1024})`/g)) {
    const text = match[1].trim();
    const prefix = request.slice(0,match.index).split(/[。！？\n,，]/).pop();
    if (subject(text) && /(?:执行|运行|验收|验证|测试|跑|\b(?:run|execute|verify|test)\b)/i.test(prefix)) items.add(JSON.stringify([root, text]));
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
  const key=JSON.stringify([call.cwd && call.cwd!=='.' ? call.cwd : root, command]);
  const code=r?.exitCode ?? r?.code;
  let reason=null;
  if (!r || r.cancelled || r.timedOut || r.running || r.completed===false) reason='CHECK_UNAVAILABLE';
  else if (r.failure || r.ok===false || (Number.isInteger(code) && code!==0)) reason=kind==='test'?'TEST_FAILED':'BUILD_FAILED';
  else if (kind==='test') reason=testReport(r);
  else if (r.artifactVerified!==true) reason='CHECK_UNAVAILABLE';
  if (!reason && (code!==0 || /[;&|<>`$\n]/.test(command))) reason='CHECK_UNAVAILABLE';
  return {key,kind,reason};
}

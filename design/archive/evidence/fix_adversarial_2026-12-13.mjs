#!/usr/bin/env node
/** 对抗性测试（前端侧）：验证 2026-12-13 对 F-05 / F-06 的修复。
 *  F-05：日记/证据要覆盖变更类和命令类工具；git/worktree 按 op/action 区分读写。
 *        名字以正式包 dist 为准（src/main.js 不进正式包，两者已分叉）。
 *  F-06：必检项——否定只作用于本分句、带 cd 的命令能识别、目录必须进证据键。
 *  第三方复核：记入日记的写入不一定改被验证的内容，“记日记”和“证据作废”分开判。
 *  只 import 产品自己的 release 模块，不改任何文件。 */
import { requiredChecks, inspectReceipt, isWriting, isCommand, keepsEvidence } from '/Users/luobinger/projects/10.openlumind/product/release/frontend/agent/evidence.js';
import { createContextHost } from '/Users/luobinger/projects/10.openlumind/product/release/frontend/ol_context_wave3.js';

const root = '/work/app';
const fails = [];
const check = (label, cond, detail = '') => {
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${label}${detail ? '  ' + detail : ''}`);
  if (!cond) fails.push(label);
};
const pass = { ok: true, exitCode: 0, completed: true, content: 'ℹ tests 1\nℹ pass 1\nℹ fail 0' };

console.log('===== F-05 日记/证据覆盖 =====');
check('F-05 git commit 记为写入', isWriting({ type: 'git', op: 'commit' }) === true);
check('F-05 git push 记为写入', isWriting({ type: 'git', op: 'push' }) === true);
check('F-05 git status 不记为写入', isWriting({ type: 'git', op: 'status' }) === false);
check('F-05 git status 计为只读命令', isCommand({ type: 'git', op: 'status' }) === true);
check('F-05 worktree add 记为写入', isWriting({ type: 'worktree', action: 'add' }) === true);
check('F-05 worktree list 不记为写入', isWriting({ type: 'worktree', action: 'list' }) === false);
// 正式包把 enter/exit/sync 都归成 sessionworktree，没有 worktree 这个 type。
check('F-05 sessionworktree sync 记为写入', isWriting({ type: 'sessionworktree', action: 'sync' }) === true);
check('F-05 sessionworktree list 不记为写入', isWriting({ type: 'sessionworktree', action: 'list' }) === false);
check('F-05 notebook_edit（notebook）记为写入', isWriting({ type: 'notebook' }) === true);
check('F-05 create_project 记为写入', isWriting({ type: 'createproject' }) === true);
check('F-05 generate 记为写入', isWriting({ type: 'genimage' }) === true);
check('F-05 download_file 记为写入', isWriting({ type: 'download' }) === true);
// 带 asset_type 的下载在正式包里是 download_asset，不是 download。
check('F-05 带 asset_type 的下载记为写入', isWriting({ type: 'download_asset' }) === true);
check('F-05 save_skill 记为写入', isWriting({ type: 'saveskill' }) === true);
check('F-05 scaffold 记为写入', isWriting({ type: 'web_scaffold' }) === true && isWriting({ type: 'game_scaffold' }) === true);
check('F-05 MCP 缺只读标记按会写处理', isWriting({ type: 'mcp' }) === true);
check('F-05 MCP 只读工具不记为写入', isWriting({ type: 'mcp', mcpReadOnly: true }) === false);
// 正式包没有 pr_merge 这个 op；留它是为了钉住“未知 op 按写处理”。
check('F-05 gh 未知 op（如不存在的 pr_merge）按写处理', isWriting({ type: 'gh', op: 'pr_merge' }) === true);
check('F-05 gh pr_merge_auto（正式包真实 op）记为写入', isWriting({ type: 'gh', op: 'pr_merge_auto' }) === true);
check('F-05 gh pr_reply 记为写入', isWriting({ type: 'gh', op: 'pr_reply' }) === true);
check('F-05 gh pr_review_comments 不记为写入', isWriting({ type: 'gh', op: 'pr_review_comments' }) === false);
check('F-05 gh pr_view 不记为写入', isWriting({ type: 'gh', op: 'pr_view' }) === false);
check('F-05 docker_compose_up 记为命令', isCommand({ type: 'docker_compose_up' }) === true);
check('F-05 preview（正式包 devpreview）记为命令', isCommand({ type: 'devpreview' }) === true);
check('F-05 terminal 归一化的 cmd 记为命令', isCommand({ type: 'cmd', command: 'npm test' }) === true);

console.log('\n===== F-06 必检项 =====');
const keys = (p) => [...requiredChecks(p, root)];
check('F-06 否定只作用本分句：别运行X，只要跑Y', keys('别运行 dev server，只要跑 `npm test`').length === 1);
check('F-06 只解释不登记', keys('只解释 `npm test` 命令，请勿执行').length === 0);
check('F-06 问句不登记：通过率是多少', keys('`npm test` 通过率是多少？').length === 0);
check('F-06 问句不登记：为什么没通过', keys('`npm test` 为什么没通过？').length === 0);
check('F-06 礼貌请求仍登记：能跑一下吗', keys('能跑一下 `npm test` 吗？').length === 1);
check('F-06 带 cd 的命令能识别', keys('在 `cd product/app && npm test` 通过前不要停').length === 1);
check('F-06 普通命令识别', keys('跑一下 `cargo test --locked --lib`').length === 1);

console.log('\n===== F-06 证据键与目录区分 =====');
// 必检项在 product/app 里：目录必须进键，不能只留根目录 + 命令。
const want = keys('在 `cd product/app && cargo test --locked --lib` 通过前不要停')[0];
const mk = (command, cwd) => inspectReceipt({ type: 'bash', command, cwd }, pass, root);
check('F-06 带 cd 的命令能对上必检项', mk('cd product/app && cargo test --locked --lib', '.').key === want);
check('F-06 cwd 设到同一目录也能对上', mk('cargo test --locked --lib', 'product/app').key === want);
check('F-06 换目录同名命令不能冒充', mk('cd /tmp/fake && cargo test --locked --lib', '.').key !== want);
check('F-06 POSIX 反斜杠不当分隔符', mk('cd "product\\app" && cargo test --locked --lib', '.').key !== want);
check('F-06 根目录同名命令不能冒充', mk('cargo test --locked --lib', '.').key !== want);
check('F-06 真正组合命令仍判不可用', mk('cd product/app && cargo test && rm -rf x', '.').reason === 'CHECK_UNAVAILABLE');

console.log('\n===== 第三方复核：记日记 ≠ 证据作废 =====');
// 正式包只有文件类执行器的回执带 mutated。提交、推送、PR 操作、退出工作树、存技能被记成
// 写入后，按“没说没改就是改了”推定会让刚通过的检查作废：每次收尾多跑一轮，模型不重跑
// 就判未完成。副作用不落在工作区的写入只留痕，不作废证据。
/** 走真实运行控制器：改文件 → 测试通过 → 执行 tail → 收尾。日记经 invoke 入参留下记录。 */
async function verdictAfter(tail, result = { ok: true }) {
  const session = { id: 'adv', project: root, memory: [] }, run = { session, mode: 'agent' };
  const records = [];
  const host = createContextHost({
    request: async (_, e) => ({ ok: true }),
    setting: () => undefined, memoryEnabled: () => false, refreshSettings: async () => {}, notify: () => {},
    manualPersistence: () => true, toolName: c => c.type, succeeded: (_, r) => r.ok === true, recordRuns: true,
    invoke: async (op, { request } = {}) => {
      if (op !== 'agent_journal') return {};
      records.push(request);
      return { seq: records.length, generation: 1, runId: 'x', pending: false };
    }
  });
  const decision = await host.run({ session, root, config: {}, typed: '修正 sum.mjs 并运行 `node --test sum.test.mjs`' }, async () => {
    host.bind(run);
    const step = (call, r) => host.tool({}, call, root, run, async () => r);
    await step({ type: 'edit', path: 'sum.mjs' }, { ok: true, mutated: true });
    await step({ type: 'cmd', command: 'node --test sum.test.mjs' }, pass);
    await step(tail, result);
    return host.beforeStop(run);
  });
  return { decision, records };
}
const journalOnly = [
  ['git commit', { type: 'git', op: 'commit', message: 'x' }],
  ['git push', { type: 'git', op: 'push' }],
  ['gh pr_merge_auto', { type: 'gh', op: 'pr_merge_auto', number: 1 }],
  ['gh pr_reply', { type: 'gh', op: 'pr_reply', number: 1 }],
  ['退出工作树（保留）', { type: 'sessionworktree', action: 'exit', mode: 'keep' }],
  ['save_skill', { type: 'saveskill', slug: 'x' }]
];
for (const [label, call] of journalOnly) {
  check(`${label} 记为写入`, isWriting(call) === true);
  check(`${label} 不作废证据`, keepsEvidence(call) === true);
  const { decision } = await verdictAfter(call);
  check(`测试通过 → ${label} → 收尾判成功`, decision.outcome === 'success', `实际 ${decision.action}/${decision.reason || '-'}`);
}
const stillStale = [
  ['git pull', { type: 'git', op: 'pull' }],
  ['git stash', { type: 'git', op: 'stash' }],
  ['进入工作树', { type: 'sessionworktree', action: 'enter', name: 'w' }],
  ['合并基础分支', { type: 'sessionworktree', action: 'sync' }],
  ['退出并删除工作树', { type: 'sessionworktree', action: 'exit', mode: 'remove' }]
];
for (const [label, call] of stillStale) {
  check(`${label} 仍会让证据作废`, keepsEvidence(call) === false);
  const { decision } = await verdictAfter(call);
  check(`测试通过 → ${label} → 收尾要求重验`, decision.reason === 'CHECK_STALE', `实际 ${decision.reason || decision.outcome}`);
}
{
  // 宿主收尾后会再追加一条 finish，所以按 op 取，不按下标取。
  const { records } = await verdictAfter({ type: 'git', op: 'commit', message: 'x' });
  const ops = records.map(r => r.op);
  check('提交进了日记：意图与回执各一条', ops.join() === 'recover,begin,intent,receipt,intent,receipt,intent,receipt,finish', ops.join());
  const intent = records.filter(r => r.op === 'intent').at(-1), receipt = records.filter(r => r.op === 'receipt').at(-1);
  check('提交的意图按写入登记', intent?.data.effect === 'write');
  check('提交的回执如实记未改动', receipt?.data.mutated === false && receipt.data.verification === 'verified');
  const { decision } = await verdictAfter({ type: 'git', op: 'commit', message: 'x' }, { ok: true, mutated: true });
  check('回执明说改了文件时，提交仍让证据作废', decision.reason === 'CHECK_STALE');
}

console.log(`\n===== 前端侧对抗结果：${fails.length} 项失败 =====`);
for (const f of fails) console.log('  FAILED:', f);
process.exit(fails.length ? 1 : 0);

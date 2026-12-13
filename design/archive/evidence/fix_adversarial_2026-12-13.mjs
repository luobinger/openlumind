#!/usr/bin/env node
/** 对抗性测试（前端侧）：验证 2026-12-13 对 F-05 / F-06 的修复。
 *  F-05：日记/证据要覆盖变更类和命令类工具；git/worktree 按 op/action 区分读写。
 *  F-06：必检项——否定只作用于本分句、带 cd 的命令能识别、原目录重跑仍区分。
 *  只 import 产品自己的 release 模块，不改任何文件。 */
import { requiredChecks, inspectReceipt, isWriting, isCommand } from '/Users/luobinger/projects/10.openlumind/product/release/frontend/agent/evidence.js';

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
check('F-05 notebook_edit 记为写入', isWriting({ type: 'notebook' }) === true);
check('F-05 create_project 记为写入', isWriting({ type: 'createproject' }) === true);
check('F-05 generate 记为写入', isWriting({ type: 'genimage' }) === true);
check('F-05 download_file 记为写入', isWriting({ type: 'download' }) === true);
check('F-05 scaffold 记为写入', isWriting({ type: 'web_scaffold' }) === true && isWriting({ type: 'game_scaffold' }) === true);
check('F-05 docker_compose_up 记为命令', isCommand({ type: 'docker_compose_up' }) === true);
check('F-05 preview 记为命令', isCommand({ type: 'browser' }) === true);
check('F-05 terminal 归一化的 cmd 记为命令', isCommand({ type: 'cmd', command: 'npm test' }) === true);

console.log('\n===== F-06 必检项 =====');
const keys = (p) => [...requiredChecks(p, root)];
check('F-06 否定只作用本分句：别运行X，只要跑Y', keys('别运行 dev server，只要跑 `npm test`').length === 1);
check('F-06 只解释不登记', keys('只解释 `npm test` 命令，请勿执行').length === 0);
check('F-06 带 cd 的命令能识别', keys('在 `cd product/app && npm test` 通过前不要停').length === 1);
check('F-06 普通命令识别', keys('跑一下 `cargo test --locked --lib`').length === 1);

console.log('\n===== F-06 证据键与目录区分 =====');
const want = keys('跑一下 `cargo test --locked --lib`')[0];
const mk = (command, cwd) => inspectReceipt({ type: 'bash', command, cwd }, pass, root);
check('F-06 原目录执行能对上必检项', mk('cargo test --locked --lib', '.').key === want);
check('F-06 带 cd 的命令能对上必检项', mk('cd product/app && cargo test --locked --lib', '.').key === want);
check('F-06 cd 命令剥前缀后不算组合命令', mk('cd product/app && cargo test --locked --lib', '.').reason === null);
check('F-06 别的目录仍区分（安全设计）', mk('cargo test --locked --lib', 'other').key !== want);
check('F-06 别的目录同名命令不冒充原检查', mk('cargo test --locked --lib', 'elsewhere').key !== want);
check('F-06 真正组合命令仍判不可用', mk('cargo test && rm -rf x', '.').reason === 'CHECK_UNAVAILABLE');

console.log(`\n===== 前端侧对抗结果：${fails.length} 项失败 =====`);
for (const f of fails) console.log('  FAILED:', f);
process.exit(fails.length ? 1 : 0);

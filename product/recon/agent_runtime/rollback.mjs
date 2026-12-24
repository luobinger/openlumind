import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Phase 4-B2 已退役旧补丁链，活动测试不得再加载归档区的旧前端脚本（P2-9）。
// 这里改为针对实际受维护的 Next 账本与工具循环（src-next/features/agent）验证回退契约：
// 前四个用例是**回执层契约**：dispatch 夹具注入回退/冲突回执，验证 Next 账本与工具循环
// 如何裁决——回退回执触发原命令重验（CHECK_STALE → TEST_FAILED → 通过才放行）、用户
// 抢先保存/并发写入冲突回执不得计入成功或推进修订、取消后不得继续派发。
// 它们不覆盖自动最佳版本回退算法（快照归属、1→2→3 恶化判定、全量预检、CAS 回写、备份上限），
// 也不覆盖宿主 acceptance/checkedAcceptance/beforeStop/settleStop 验收包装：这些能力尚未迁移
// 到 Next，留待交接补齐，本文件不发明或实现它们，也不把夹具模拟的回执当成算法已恢复。
// 末尾第五个用例是正向回归守卫：不注入回退回执，直接驱动真实 Next 账本/工具循环与真实子进程
// 检查，钉住修改后未验拒绝完成、失败判 TEST_FAILED、通过后再次修改使旧证据作废并强制重验。
// 注意：本套件只验证账本/回退契约，dispatch 与审批均由夹具接管；D 组把 runToolLoop 缺省
// 审批模式收紧为 default（普通命令缺省会要求审批），因此这里必须显式传 `mode: 'auto'`，
// 否则夹具里的 `cmd` 会在门禁处被 USER_DENIED，根本走不到账本断言。
const PRODUCT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const APP = join(PRODUCT, 'app');

// tsx 是 product/app 的开发依赖；本文件位于 product/recon，按 app/package.json 解析，
// 避免依赖当前工作目录或向主检出写依赖。
const appRequire = createRequire(join(APP, 'package.json'));
const { register } = await import(pathToFileURL(appRequire.resolve('tsx/esm/api')).href);
register();
const nextAgent = await import(pathToFileURL(join(APP, 'src-next/features/agent/index.ts')).href);
const { createEvidenceLedger, runToolLoop } = nextAgent;

const SUITE = `import {test} from 'node:test';import v from './value.mjs';
  for(let i=1;i<=3;i++)test(String(i),()=>{if(v>=i)throw Error('bad')});`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ol-rollback-next-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'value.mjs');
  writeFileSync(file, 'export default 0');
  writeFileSync(join(root, 'value.test.mjs'), SUITE);
  return { root, file };
}

const call = (id, name, args) => ({ id, name, args });

function runCheck(root) {
  const p = spawnSync(process.execPath, ['--test', 'value.test.mjs'], {
    cwd: root, encoding: 'utf8', timeout: 10000,
    env: { PATH: process.env.PATH, NO_COLOR: '1' },
  });
  const fail = Number(/^[#ℹ] fail (\d+)$/m.exec(p.stdout)?.[1] ?? NaN);
  assert.equal(p.status, fail ? 1 : 0, p.stdout);
  return { ok: p.status === 0, exitCode: p.status, content: p.stdout, combined: p.stdout, fail };
}

/** 前三轮固定为 编辑→检查 的 0→1、1→2、2→3 恶化序列，第三轮检查失败数为 3；之后交给 tail。 */
function threeEdits(file, tail) {
  return async ({ round }) => {
    const r = round + 1;
    if (r === 1 || r === 3 || r === 5) {
      const n = (r + 1) / 2;
      return { text: '', calls: [call(`e${n}`, 'edit', {
        path: file, oldString: `export default ${n - 1}`, newString: `export default ${n}`,
      })] };
    }
    if (r === 2 || r === 4 || r === 6) {
      return { text: '', calls: [call(`c${r / 2}`, 'cmd', { command: 'node --test value.test.mjs' })] };
    }
    return tail(round);
  };
}

test('A07 normal（Next 回退契约）：失败数 1→2→3 的回退回执触发必填重验，重验失败与修复通过正确裁决', async (t) => {
  const { root, file } = fixture(t);
  const ledger = createEvidenceLedger(root);
  const gates = [];
  const checks = [];
  const edits = [];
  let modelRounds = 0;
  let rollbackRestores = 0;
  let rolled = false;
  const tail = async (round) => {
    if (round === 6) return { text: '尝试结束', calls: [] };
    if (round === 7) return { text: '', calls: [call('c4', 'cmd', { command: 'node --test value.test.mjs' })] };
    if (round === 8) return { text: '', calls: [call('e4', 'edit', {
      path: file, oldString: 'export default 1', newString: 'export default 0',
    })] };
    if (round === 9) return { text: '', calls: [call('c5', 'cmd', { command: 'node --test value.test.mjs' })] };
    return { text: '完成', calls: [] };
  };
  const model = threeEdits(file, tail);
  const result = await runToolLoop('修正计算', {
    root, ledger, mode: 'auto', maxRounds: 20,
    model: async (args) => {
      modelRounds += 1;
      gates.push([modelRounds, ledger.evaluateCompletionGate().status, ledger.rev()]);
      return model(args);
    },
    dispatch: async (c) => {
      if (c.type === 'edit') {
        edits.push(c.newString);
        writeFileSync(file, c.newString);
        return { ok: true, mutated: true };
      }
      assert.equal(c.type, 'cmd');
      const out = runCheck(root);
      checks.push(out.fail);
      if (out.fail === 3 && !rolled) {
        rolled = true;
        // 旧 runWithHealing 在 1→2→3 连续恶化后恢复最佳版本并返回该回退契约回执；
        // 生产侧快照/恢复算法尚未迁移到 Next（见缺口登记用例），夹具只负责模拟该回执。
        writeFileSync(file, 'export default 1');
        rollbackRestores += 1;
        return { ...out, ok: false, mutated: true, rolledBack: true, recheckRequired: true,
          rollback: { restored: [file], backedUp: [], conflicts: [], untouched: [] },
          content: out.content + '\n[auto-rollback] 已恢复：' + file };
      }
      return out;
    },
  });
  assert.equal(result.outcome, 'success');
  assert.equal(result.gate.allow, true);
  assert.equal(result.gate.status, 'pass');
  assert.equal(readFileSync(file, 'utf8'), 'export default 0');
  assert.deepEqual(edits, ['export default 1', 'export default 2', 'export default 3', 'export default 0']);
  assert.deepEqual(checks, [1, 2, 3, 1, 0]);
  assert.equal(rolled, true);
  assert.equal(rollbackRestores, 1);
  // 回退回执记入账本后必须先判 CHECK_STALE 并强制同命令重验；重验仍失败判 TEST_FAILED；
  // 修复后重验通过才允许完成（与旧 normal 场景同口径）。
  assert.deepEqual(gates.find(([n]) => n === 7), [7, 'CHECK_STALE', 4]);
  assert.deepEqual(gates.find(([n]) => n === 9), [9, 'TEST_FAILED', 4]);
  assert.deepEqual(gates.at(-1), [11, 'pass', 5]);
  const rollbackReceipt = result.receipts.find((r) => r.recheckRequired === true);
  assert.ok(rollbackReceipt, 'rollback receipt must be recorded');
  assert.equal(rollbackReceipt.mutated, true);
  assert.equal(rollbackReceipt.ok, false);
  assert.equal(result.receipts.at(-1).passedTests, 3);
  // 无工具调用时账本仍拒绝完成并注入 CHECK_STALE 重验提示，而不是跳过重验直接成功。
  assert.match(result.history.filter((m) => m.role === 'user').at(-1).content, /CHECK_STALE/);
  assert.equal(modelRounds, 11);
});

test('A07 user-save（Next 冲突契约）：用户抢先保存后的冲突回执不改写用户版本，不计成功或修订', async (t) => {
  const { root, file } = fixture(t);
  const ledger = createEvidenceLedger(root);
  const checks = [];
  let modelRounds = 0;
  const model = threeEdits(file, async () => ({ text: '结束', calls: [] }));
  const result = await runToolLoop('修正计算', {
    root, ledger, mode: 'auto', maxRemediationRetries: 0, maxRounds: 8,
    model: async (args) => {
      modelRounds += 1;
      return model(args);
    },
    dispatch: async (c) => {
      if (c.type === 'edit') {
        writeFileSync(file, c.newString);
        return { ok: true, mutated: true };
      }
      const out = runCheck(root);
      checks.push(out.fail);
      if (out.fail === 3) {
        // 用户抢先保存：第 3 次编辑后磁盘已是用户版本，自动回退预检即冲突，不写任何内容。
        writeFileSync(file, 'export default 3 // user');
        return { ...out, ok: false, mutated: false, rolledBack: false,
          rollback: { restored: [], backedUp: [], conflicts: [file], untouched: [file] },
          content: out.content + '\n[rollback-conflict] 冲突：' + file + '；未写入：' + file };
      }
      return out;
    },
  });
  assert.equal(result.outcome, 'incomplete');
  assert.equal(result.gate.allow, false);
  assert.equal(result.gate.status, 'TEST_FAILED');
  assert.equal(readFileSync(file, 'utf8'), 'export default 3 // user');
  assert.equal(ledger.rev(), 3, '冲突回执不得推进修订');
  assert.deepEqual(checks, [1, 2, 3]);
  assert.equal(modelRounds, 7);
  const conflict = result.receipts.find((r) => r.raw?.rollback?.conflicts?.length);
  assert.ok(conflict, 'conflict receipt must be recorded');
  assert.equal(conflict.ok, false);
  assert.equal(conflict.mutated, false);
  assert.deepEqual(conflict.raw.rollback.conflicts, [file]);
  assert.deepEqual(conflict.raw.rollback.restored, []);
  assert.deepEqual(conflict.raw.rollback.untouched, [file]);
});

test('A07 cancel（Next）：第 3 次检查失败后取消，停止派发、保留待核查锁且不再写入或回退', async (t) => {
  const { root, file } = fixture(t);
  const ledger = createEvidenceLedger(root);
  const controller = new AbortController();
  const checks = [];
  let modelRounds = 0;
  const model = threeEdits(file, async () => ({ text: '不应继续', calls: [] }));
  const result = await runToolLoop('修正计算', {
    root, ledger, mode: 'auto', signal: controller.signal, maxRounds: 12,
    model: async (args) => {
      modelRounds += 1;
      return model(args);
    },
    dispatch: async (c) => {
      if (c.type === 'edit') {
        writeFileSync(file, c.newString);
        return { ok: true, mutated: true };
      }
      const out = runCheck(root);
      checks.push(out.fail);
      if (out.fail === 3) {
        // 与旧 cancel 场景一致：第 3 次检查失败后宿主取消；Next 不得再派发任何回退写入。
        controller.abort('USER_STOP');
      }
      return out;
    },
  });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(result.gate.allow, false);
  assert.equal(readFileSync(file, 'utf8'), 'export default 3');
  assert.equal(checks.at(-1), 3);
  assert.equal(modelRounds, 6, '取消后不得再请求模型');
  // 第 3 次真实分发后宿主才取消；该命令可能产生副作用，必须保留待核查锁，
  // 但不得据此重放检查或触发回退写入。
  assert.equal(ledger.rev(), 4);
  assert.equal(ledger.blockedReason(), 'RESULT_UNKNOWN');
  assert.equal(result.receipts.at(-1)?.recheckRequired, true);
});

test('A07 conflict（Next CAS 契约）：回退写窗口内用户并发保存，CAS 失败立即停写并保留用户版本', async (t) => {
  const { root, file } = fixture(t);
  const ledger = createEvidenceLedger(root);
  const checks = [];
  let modelRounds = 0;
  let casFailures = 0;
  let rollbackWrites = 0;
  const model = threeEdits(file, async () => ({ text: '结束', calls: [] }));
  const result = await runToolLoop('修正计算', {
    root, ledger, mode: 'auto', maxRemediationRetries: 0, maxRounds: 8,
    model: async (args) => {
      modelRounds += 1;
      return model(args);
    },
    dispatch: async (c) => {
      if (c.type === 'edit') {
        writeFileSync(file, c.newString);
        return { ok: true, mutated: true };
      }
      const out = runCheck(root);
      checks.push(out.fail);
      if (out.fail === 3) {
        // 回退预检时文件仍匹配；写入窗口内用户并发保存 `user`，CAS 写失败后立即停写，不碰用户版本。
        const expected = readFileSync(file, 'utf8');
        writeFileSync(file, 'user');
        const cas = (path, want, next) => {
          if (readFileSync(path, 'utf8') !== want) return false;
          writeFileSync(path, next);
          rollbackWrites += 1;
          return true;
        };
        if (!cas(file, expected, 'export default 1')) casFailures += 1;
        return { ...out, ok: false, mutated: false, rolledBack: false,
          rollback: { restored: [], backedUp: [], conflicts: [file], untouched: [file] },
          content: out.content + '\n[rollback-conflict] 冲突：' + file + '；未写入：' + file };
      }
      return out;
    },
  });
  assert.equal(result.outcome, 'incomplete');
  assert.equal(result.gate.allow, false);
  assert.equal(result.gate.status, 'TEST_FAILED');
  assert.equal(casFailures, 1);
  assert.equal(rollbackWrites, 0);
  assert.equal(readFileSync(file, 'utf8'), 'user');
  assert.equal(ledger.rev(), 3, '冲突回执不得推进修订');
  assert.deepEqual(checks, [1, 2, 3]);
  assert.equal(modelRounds, 7);
  const conflict = result.receipts.find((r) => r.raw?.rollback?.conflicts?.length);
  assert.ok(conflict, 'conflict receipt must be recorded');
  assert.equal(conflict.ok, false);
  assert.equal(conflict.mutated, false);
  assert.deepEqual(conflict.raw.rollback.conflicts, [file]);
  assert.deepEqual(conflict.raw.rollback.restored, []);
  assert.deepEqual(conflict.raw.rollback.untouched, [file]);
});

test('A07 ledger（Next 正向回归）：修改后未验拒绝完成，失败判 TEST_FAILED，通过后再改旧证据作废并强制重验', async (t) => {
  const { root, file } = fixture(t);
  const ledger = createEvidenceLedger(root);
  const gates = [];
  const checks = [];
  const edits = [];
  const turns = [
    { text: '', calls: [call('e1', 'edit', { path: file, oldString: 'export default 0', newString: 'export default 1' })] },
    { text: '', calls: [call('c1', 'cmd', { command: 'node --test value.test.mjs' })] },
    { text: '', calls: [call('e2', 'edit', { path: file, oldString: 'export default 1', newString: 'export default 0' })] },
    { text: '', calls: [call('c2', 'cmd', { command: 'node --test value.test.mjs' })] },
    { text: '', calls: [call('e3', 'edit', { path: file, oldString: 'export default 0', newString: 'export default 1' })] },
    { text: '', calls: [call('c3', 'cmd', { command: 'node --test value.test.mjs' })] },
    { text: '', calls: [call('e4', 'edit', { path: file, oldString: 'export default 1', newString: 'export default 0' })] },
    { text: '', calls: [call('c4', 'cmd', { command: 'node --test value.test.mjs' })] },
    { text: '完成', calls: [] },
  ];
  let modelRounds = 0;
  const result = await runToolLoop('修正计算', {
    root, ledger, mode: 'auto', maxRounds: 12,
    model: async () => {
      const gate = ledger.evaluateCompletionGate();
      gates.push([modelRounds, gate.status, ledger.rev()]);
      const turn = turns[modelRounds];
      assert.ok(turn, `unexpected model round ${modelRounds}`);
      modelRounds += 1;
      return turn;
    },
    dispatch: async (c) => {
      if (c.type === 'edit') {
        edits.push(c.newString);
        writeFileSync(file, c.newString);
        return { ok: true, mutated: true };
      }
      assert.equal(c.type, 'cmd');
      const out = runCheck(root);
      checks.push(out.fail);
      return out;
    },
  });
  assert.equal(result.outcome, 'success');
  assert.equal(result.gate.allow, true);
  assert.equal(result.gate.status, 'pass');
  assert.equal(result.gate.verification, 'verified');
  assert.equal(readFileSync(file, 'utf8'), 'export default 0');
  assert.deepEqual(edits, ['export default 1', 'export default 0', 'export default 1', 'export default 0']);
  assert.deepEqual(checks, [1, 0, 1, 0]);
  assert.equal(modelRounds, 9);
  // 前四轮是真实账本裁决：修改未验 CHECK_MISSING → 失败 TEST_FAILED → 修复后旧证据 CHECK_STALE
  // → 通过后放行；第二轮修改再把已验证证据作废（CHECK_STALE）并再次强制重验。
  assert.deepEqual(gates, [
    [0, 'pass', 0],
    [1, 'CHECK_MISSING', 1],
    [2, 'TEST_FAILED', 1],
    [3, 'CHECK_STALE', 2],
    [4, 'pass', 2],
    [5, 'CHECK_STALE', 3],
    [6, 'TEST_FAILED', 3],
    [7, 'CHECK_STALE', 4],
    [8, 'pass', 4],
  ]);
  const byId = new Map(result.receipts.map((r) => [r.operationId, r]));
  assert.equal(byId.get('c1').status, 'failed');
  assert.equal(byId.get('c1').failure.code, 'TEST_FAILED');
  assert.equal(byId.get('c2').status, 'executed');
  assert.equal(byId.get('c2').passedTests, 3);
  assert.equal(byId.get('c3').failure.code, 'TEST_FAILED');
  assert.equal(byId.get('c4').status, 'executed');
  assert.equal(byId.get('c4').passedTests, 3);
  assert.equal(result.history.filter((m) => m.role === 'user').length, 1, '只有正向重验，不应注入补救提示');
});

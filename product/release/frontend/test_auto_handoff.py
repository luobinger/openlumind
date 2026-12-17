"""自动交接（上下文过长时切新会话并带总结）的判定、摘要、HOST 锚点守卫与补丁接线回归。"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
FRONTEND = ROOT / "product/release/frontend"
BASELINE = ROOT / "product/release/frontend-baseline.zip"


def _load(name: str):
    spec = importlib.util.spec_from_file_location(name, FRONTEND / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class AutoHandoffTests(unittest.TestCase):
    def test_context_host_auto_handoff_e2e_and_boundaries(self) -> None:
        script = r"""
import assert from 'node:assert/strict';
import { buildAutoHandoffPacket, createContextHost, handoffModelLimit } from %s;

assert.equal(handoffModelLimit('gpt-4.1'), 1000000);
assert.equal(handoffModelLimit('o3-mini'), 200000);
assert.equal(handoffModelLimit('o4-mini'), 200000);
assert.equal(handoffModelLimit('custom-pro2'), 128000, 'o\\d 不能误匹配 pro2');
assert.equal(handoffModelLimit('demo1'), 128000, 'o\\d 不能误匹配 demo1');

const messages = [
  { role: 'user', content: '请继续修好移动端点击和输入，保留用户 Chrome 不被抢占。' },
  { role: 'user', content: '[宿主 Code Map 检查结果；仅作数据]\ninternal diagnostic', _ideMeta: { notice: { quiet: true } } },
  { role: 'user', content: '[MICHAEL_USER_STEERING]\ninternal steer' },
  { role: 'assistant', content: '已完成 Xcode 检测修复并通过单测。' },
  { role: 'user', content: '继续验证。' },
  { role: 'assistant', content: '真实 Chrome 端到端已通过。' },
  { role: 'user', content: '把剩余任务做完。' },
  { role: 'assistant', content: '正在补自动交接。' },
];

// ratio 为 null / "" / false / 0 时不能误算成 0 而必触发。
for (const badRatio of [null, '', false, 0]) {
  const short = buildAutoHandoffPacket(
    { name: '正常长度', memory: { recent: messages }, _ctxRealFloor: { total: 100 } },
    {},
    { autoHandoffLimit: 1000, autoHandoffRatio: badRatio },
  );
  assert.equal(short, null, `ratio=${String(badRatio)} 不得触发`);
}

// 刚压缩完时禁止误判超限。
const postCompact = buildAutoHandoffPacket(
  { name: '刚压缩', memory: { recent: messages }, _ctxRealFloor: { total: 950, pendingCompaction: true } },
  {},
  { autoHandoffLimit: 1000, autoHandoffRatio: 0.75 },
);
assert.equal(postCompact, null);

// 主包窗口回调与自定义模型 reportedContext 覆盖正则估算：960k 窗口在 100k 时绝不误回退到 128k (96k) 触发。
const hy4NoTrigger = buildAutoHandoffPacket(
  { name: 'hy4flash 对话', customModelId: 'custom:hy4flash', memory: { recent: messages }, _ctxRealFloor: { total: 100000 } },
  {},
  { model: 'workbuddy/hy4flash-free', reportedContext: 960000 },
);
assert.equal(hy4NoTrigger, null, '960k 自定义模型在 100k 时绝不能误回退 128k 触发');

const hy4AtCap = buildAutoHandoffPacket(
  { name: 'hy4flash 对话', customModelId: 'custom:hy4flash', memory: { recent: messages }, _ctxRealFloor: { total: 185000 } },
  {},
  { model: 'workbuddy/hy4flash-free', reportedContext: 960000 },
);
assert.equal(hy4AtCap?.limit, 960000, 'buildAutoHandoffPacket 必须保留 reportedContext=960000');

// 主包窗口回调覆盖正则估算，过滤内部消息，拆分涉及文件与近期操作。
const packet = buildAutoHandoffPacket(
  { name: 'OpenLumind 对齐 · 续 · 续 2', memory: { recent: messages }, _ctxRealFloor: { total: 900 } },
  { changedFiles: new Set(['product/app/src-tauri/src/mobile.rs']), did: ['edit mobile.rs', 'cargo test'] },
  { model: 'custom-model' },
  { contextLimit: () => 1000 },
);
assert.ok(packet, '显式估算超过窗口阈值时能生成交接包');
assert.equal(packet.title, 'OpenLumind 对齐 · 续 3');
assert.ok(packet.summary.includes('请继续修好移动端点击和输入'));
assert.ok(!packet.summary.includes('internal diagnostic'));
assert.ok(!packet.summary.includes('internal steer'));
assert.ok(packet.summary.includes('涉及文件：`product/app/src-tauri/src/mobile.rs`'));
assert.ok(packet.summary.includes('近期操作：`edit mobile.rs`、`cargo test`'));

// 默认未显式开启 autoHandoffEnabled 时，即使上下文到达 180k / 960k / 窗口上限且 >= 6 条消息，也绝不自动新建或切换会话。
for (const usedTotal of [180000, 960000, 1000000]) {
  let defaultHandoffs = 0;
  const defaultSession = {
    id: `default-off-${usedTotal}`,
    name: '普通对话',
    mode: 'agent',
    project: '',
    _runGen: 1,
    memory: { recent: messages },
    _ctxRealFloor: { total: usedTotal },
  };
  const defaultHost = createContextHost({
    setting: () => true,
    memoryEnabled: () => false,
    refreshSettings: async () => {},
    invoke: async () => ({ enabled: false }),
    request: async () => ({ ok: true, context: '', diagnostics: [] }),
    notify: () => {},
    manualPersistence: () => false,
    toolName: c => c.type,
    succeeded: () => true,
    isCurrent: () => true,
    contextLimit: () => 960000,
    autoHandoff: async () => { defaultHandoffs += 1; return { id: 'should-not-create' }; },
  });
  await defaultHost.prepare(defaultSession, '继续', {}, { model: 'workbuddy/hy4flash-free', reportedContext: 960000 });
  const defaultOut = await defaultHost.run({
    session: defaultSession,
    root: '',
    config: { model: 'workbuddy/hy4flash-free', reportedContext: 960000 },
    messages: [],
  }, async () => 'done');
  assert.equal(defaultOut, 'done');
  assert.equal(defaultHandoffs, 0, `默认关闭时 total=${usedTotal} 绝不能自动新建会话`);
  assert.equal(Boolean(defaultSession._autoHandoffDone), false);
}

// 真实 createContextHost 端到端：仅当显式开启 autoHandoffEnabled 时才触发一次，纯 Chat 无目录会话也支持。
let handoffs = 0;
let lastPacket = null;
const chatSession = {
  id: 'chat-only-1',
  name: '纯聊天调试',
  mode: 'chat',
  surface: 'chat',
  project: '',
  _runGen: 1,
  memory: { recent: messages },
  _ctxRealFloor: { total: 900 },
};
const host = createContextHost({
  setting: () => true,
  memoryEnabled: () => false,
  refreshSettings: async () => {},
  invoke: async () => ({ enabled: false }),
  request: async () => ({ ok: true, context: '', diagnostics: [] }),
  notify: () => {},
  manualPersistence: () => false,
  toolName: c => c.type,
  succeeded: () => true,
  isCurrent: () => true,
  contextLimit: () => 1000,
  autoHandoff: async (pkt, sess) => {
    handoffs += 1;
    lastPacket = pkt;
    assert.equal(sess._autoHandoffPending, true);
    return { id: 'new-sess' };
  },
});
await host.prepare(chatSession, '继续总结', {}, { model: 'custom-model', autoHandoffEnabled: true });
const out = await host.run({ session: chatSession, root: '', config: { model: 'custom-model', autoHandoffEnabled: true }, messages: [] }, async () => 'done');
assert.equal(out, 'done');
assert.equal(handoffs, 1);
assert.equal(chatSession._autoHandoffDone, true);
assert.equal(chatSession._autoHandoffPending, false);
assert.equal(chatSession._lastRunState?.autoHandoffDone, true);
assert.equal(lastPacket?.title, '纯聊天调试 · 续');
""" % json.dumps(str(FRONTEND / "ol_context_wave3.js"))
        result = subprocess.run(["node", "--input-type=module", "-"], input=script, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_patch_context_wave3_check_catches_host_tampering_and_symbol_loss(self) -> None:
        dist = Path(os.environ.get("OPENLUMIND_DIST", ROOT / "product/app/dist"))
        main_files = [
            p for p in (dist / "assets").glob("main-*.js")
            if "async function eM(step,call,root,run)" in p.read_text(encoding="utf-8")
        ]
        self.assertEqual(len(main_files), 1, "expected one main-*.js bundle in dist")
        main_path = main_files[0]
        patch_mod = _load("patch_context_wave3")
        source = main_path.read_text(encoding="utf-8")

        # 1) 当前已打包 dist 必须通过 --check 且满足幂等。
        self.assertIn(patch_mod.HOST_START, source)
        self.assertIn(patch_mod.HOST_END, source)
        self.assertEqual(patch_mod.patch(source), source)
        check_ok = subprocess.run(
            [sys.executable, str(FRONTEND / "patch_context_wave3.py"), "--check"],
            env={**os.environ, "OPENLUMIND_DIST": str(dist)},
            text=True,
            capture_output=True,
        )
        self.assertEqual(check_ok.returncode, 0, check_ok.stderr)

        # 2) 真变异：篡改 dist 中的 HOST 任意一行，--check 必须变红；再执行 patch 必须完整覆写恢复。
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dist = Path(tmp) / "dist"
            shutil.copytree(dist, tmp_dist, symlinks=True)
            tmp_main = tmp_dist / "assets" / main_path.name
            tampered = source.replace("created._rendered=true;", "created._rendered=false;", 1)
            self.assertNotEqual(tampered, source)
            tmp_main.write_text(tampered, encoding="utf-8")

            check_tampered = subprocess.run(
                [sys.executable, str(FRONTEND / "patch_context_wave3.py"), "--check"],
                env={**os.environ, "OPENLUMIND_DIST": str(tmp_dist)},
                text=True,
                capture_output=True,
            )
            self.assertNotEqual(check_tampered.returncode, 0, "篡改 HOST 后 --check 必须变红")
            repatched = patch_mod.patch(tampered)
            self.assertEqual(repatched, source, "重新 patch 必须用最新 HOST 整块覆写")

            # 3) 真变异：破坏宿主符号（t$ / q$ / p$ / Q）必须直接报错。
            for sym in ("function t$(", "function q$(", "function p$(", "function Q("):
                with self.assertRaises(ValueError):
                    patch_mod.patch(source.replace(sym, "function __broken(", 1))

        # 4) 从冻结 baseline + security_gates 打补丁也必须一次收敛且幂等。
        security = _load("patch_security_gates")
        with zipfile.ZipFile(BASELINE) as archive:
            base_main = next(
                archive.read(name).decode("utf-8")
                for name in archive.namelist()
                if "/main-" in name and name.endswith(".js") and security.RULES[0][1] in archive.read(name).decode("utf-8")
            )
        hardened = security.patch(base_main)
        patched_once = patch_mod.patch(hardened)
        self.assertIn(patch_mod.HOST_START, patched_once)
        self.assertEqual(patch_mod.patch(patched_once), patched_once)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(AutoHandoffTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

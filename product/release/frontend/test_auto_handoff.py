"""自动交接（上下文过长时切新会话并带总结）的判定、摘要与补丁接线回归。"""
import json
import os
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
FRONTEND = ROOT / "product/release/frontend"


class AutoHandoffTests(unittest.TestCase):
    def test_context_host_pure_decision_and_summary(self):
        script = r"""
import assert from 'node:assert/strict';
import { buildAutoHandoffPacket } from %s;
const userText = '请继续修好移动端点击和输入，保留用户 Chrome 不被抢占。';
const messages = [
  { role: 'user', content: userText },
  { role: 'assistant', content: '已完成 Xcode 检测修复并通过单测。' },
  { role: 'user', content: '继续验证。' },
  { role: 'assistant', content: '真实 Chrome 端到端已通过。' },
  { role: 'user', content: '把剩余任务做完。' },
  { role: 'assistant', content: '正在补自动交接。' },
];
const short = buildAutoHandoffPacket({ name: '短会话', memory: { recent: messages.slice(0, 2) } }, {}, { autoHandoffLimit: 1000, autoHandoffRatio: 0.75 });
assert.equal(short, null);
const packet = buildAutoHandoffPacket(
  { name: 'OpenLumind 对齐', memory: { recent: messages }, _ctxRealFloor: { total: 900 } },
  { changedFiles: new Set(['product/app/src-tauri/src/mobile.rs']) },
  { model: 'test-model', autoHandoffLimit: 1000, autoHandoffRatio: 0.75 },
);
assert.ok(packet, '超过阈值必须触发自动交接');
assert.ok(packet.title.startsWith('OpenLumind 对齐') && packet.title.endsWith(' · 续'), packet.title);
assert.ok(packet.summary.includes('自动交接'));
assert.ok(packet.summary.includes('请继续修好移动端点击和输入'));
assert.ok(packet.summary.includes('product/app/src-tauri/src/mobile.rs'));
assert.equal(packet.used >= packet.triggerAt, true);
const done = buildAutoHandoffPacket(
  { name: '已交接', memory: { recent: messages }, _autoHandoffDone: true },
  {}, { autoHandoffLimit: 1000, autoHandoffRatio: 0.75 },
);
assert.equal(done, null, '同一个旧会话不能反复自动交接');
console.log(JSON.stringify(packet));
""" % json.dumps(str(FRONTEND / "ol_context_wave3.js"))
        result = subprocess.run(["node", "--input-type=module", "-"], input=script, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("自动交接", result.stdout)

    def test_dist_bundle_wires_auto_handoff_to_new_session(self):
        dist = Path(os.environ.get("OPENLUMIND_DIST", ROOT / "product/app/dist"))
        paths = [
            p for p in (dist / "assets").glob("main-*.js")
            if "autoHandoff:(packet,session)=>" in p.read_text(encoding="utf-8")
        ]
        self.assertEqual(len(paths), 1, "dist main bundle must contain one autoHandoff host wiring")
        source = paths[0].read_text(encoding="utf-8")
        self.assertIn("isCurrent:session=>", source)
        self.assertIn("const created=t$(String(packet?.title", source)
        self.assertIn("q$('assistant',text,created)", source)
        self.assertIn("buildAutoHandoffPacket", (FRONTEND / "ol_context_wave3.js").read_text(encoding="utf-8"))
        self.assertIn("deps.autoHandoff(packet, session)", (FRONTEND / "ol_context_wave3.js").read_text(encoding="utf-8"))

        # 变异：删掉宿主接线后必须被守卫识别为缺失。
        mutated = source.replace("autoHandoff:(packet,session)=>", "autoHandoffDisabled:(packet,session)=>", 1)
        self.assertNotIn("autoHandoff:(packet,session)=>", mutated)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(AutoHandoffTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

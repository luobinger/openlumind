#!/usr/bin/env python3
"""回归 + 变异验证：保证发布包 main-*.js 上的五项安全门禁补丁持续生效。"""
from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
import patch_security_gates as sg  # noqa: E402


class SecurityGatesReleaseTests(unittest.TestCase):
    def _dist_main_text(self) -> str:
        dist = Path(os.environ.get("OPENLUMIND_DIST", ROOT / "product/app/dist"))
        return sg.find_main_bundle(dist).read_text(encoding="utf-8")

    def test_dist_bundle_has_all_security_gate_patches(self) -> None:
        text = self._dist_main_text()
        sg.verify_patched(text)
        # 语法校验：确保补丁没有把 JS 语法改坏
        dist = Path(os.environ.get("OPENLUMIND_DIST", ROOT / "product/app/dist"))
        bundle = sg.find_main_bundle(dist)
        res = subprocess.run(["node", "--check", str(bundle)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)

    def test_idempotence_from_unpatched_anchors(self) -> None:
        text = self._dist_main_text()
        unpatched = text
        for _, anchor, patched in reversed(sg.RULES):
            self.assertIn(patched, unpatched)
            unpatched = unpatched.replace(patched, anchor, 1)
        once = sg.patch(unpatched)
        self.assertEqual(once, text)
        self.assertEqual(sg.patch(once), text)

    def test_mutation_dropping_any_gate_turns_guard_red(self) -> None:
        text = self._dist_main_text()
        for name, anchor, patched in sg.RULES:
            mutated = text.replace(patched, anchor, 1)
            with self.assertRaises(ValueError, msg=f"mutation for {name} was not caught"):
                sg.verify_patched(mutated)

    def test_runtime_behavior_of_fzn_and_f0_in_dist_bundle(self) -> None:
        """提取正式包中的 FZn 与 F0 到 Node 执行，证实 fail-closed 标记与默认关闭沙箱逃逸在运行时成立。"""
        text = self._dist_main_text()
        fzn_start = text.index("var NZn=")
        fzn_end = text.index("function IZn(", fzn_start)
        fzn_snippet = text[fzn_start:fzn_end]

        f0_start = text.index("function F0(")
        f0_end = text.index("function LKn(", f0_start)
        f0_snippet = text[f0_start:f0_end]

        script = f"""
        const _0x5de526 = (k) => ({{
          0x6ffb: 'read.list.cmd.termtask.termread.http.mcp.search.web.websearch',
          0x57df: 'has',
          0x2d67: '_search',
          0x44ec: '_panelConfig',
          0x2d12: 'apiKeyId',
          0x428c: 'getItem',
        }})[k];
        let _store = {{}};
        const localStorage = {{ getItem: (k) => (k in _store ? _store[k] : null) }};
        {fzn_snippet}
        {f0_snippet}
        const assert = require('node:assert/strict');
        for (const t of ['read', 'skill', 'recall', 'remote', 'schedule', 'office_read', 'learndesign', 'readscreen', 'figma', 'uiclick', 'system', 'future_unregistered_tool']) {{
          assert.equal(FZn(t), true, t + ' must be tagged as external data');
        }}
        for (const t of ['write', 'edit', 'plan', 'think']) {{
          assert.equal(FZn(t), false, t + ' must remain untagged local confirmation');
        }}
        assert.equal(F0(), false, 'F0 must default to false when unset');
        _store['michael-ide.autoAllowSandbox'] = '0';
        assert.equal(F0(), false);
        _store['openlumind.autoAllowSandbox'] = '1';
        assert.equal(F0(), true, 'explicit 1 allows sandbox escape');
        console.log('RUNTIME_OK');
        """
        res = subprocess.run(["node", "-e", script], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr + res.stdout)
        self.assertIn("RUNTIME_OK", res.stdout)

    def test_dist_bundle_handles_pty_sandbox_events_and_bootstrap_alerts_crypto_init_fail(self) -> None:
        text = self._dist_main_text()
        self.assertIn("[SANDBOX_NONE]", text)
        self.assertIn("[SANDBOX_BROKEN]", text)
        self.assertIn("_0x1b0056['entry']?.['sandboxBroken']", text)
        bootstrap = (ROOT / "product/release/frontend/ol_bootstrap.js").read_text(encoding="utf-8")
        self.assertIn("local-crypto-init-failed", bootstrap)
        self.assertIn("local_crypto_init_error", bootstrap)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(SecurityGatesReleaseTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

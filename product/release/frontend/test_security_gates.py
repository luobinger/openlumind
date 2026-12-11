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
        res = subprocess.run(
            ["node", "--input-type=module", "--check"],
            input=bundle.read_text(encoding="utf-8"),
            capture_output=True,
            text=True,
        )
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
        """提取正式包中的 t7n 与 x0 到 Node 执行，证实 fail-closed 标记与默认关闭沙箱逃逸在运行时成立。"""
        text = self._dist_main_text()
        fzn_start = text.index("var $5n=")
        fzn_end = text.index("function n7n(", fzn_start)
        fzn_snippet = text[fzn_start:fzn_end]

        f0_start = text.index("function x0(")
        f0_end = text.index("function S0(", f0_start)
        f0_snippet = text[f0_start:f0_end]

        script = f"""
        const _0x19bce0 = (k) => ({{
          0x6bc5: 'read.list.cmd.termtask.termread.http.mcp.search.web.websearch',
          0x6d2b: 'has',
          0x22b0: 'endsWith',
          0x3ca6: '_search',
          0x6665: '_panelConfig',
          0x7b2a: 'apiKeyId',
          0x439: 'device:',
          0x41aa: 'getItem',
          0x736b: 'michael-ide.autoAllowSandbox',
        }})[k];
        let _store = {{}};
        const localStorage = {{ getItem: (k) => (k in _store ? _store[k] : null) }};
        {fzn_snippet}
        {f0_snippet}
        const assert = require('node:assert/strict');
        for (const t of ['read', 'skill', 'recall', 'remote', 'schedule', 'office_read', 'learndesign', 'readscreen', 'figma', 'uiclick', 'system', 'future_unregistered_tool']) {{
          assert.equal(t7n(t), true, t + ' must be tagged as external data');
        }}
        for (const t of ['write', 'edit', 'plan', 'think']) {{
          assert.equal(t7n(t), false, t + ' must remain untagged local confirmation');
        }}
        assert.equal(x0(), false, 'x0 must default to false when unset');
        assert.equal(x0({{ _panelConfig: {{ apiKeyId: 'cloud-key' }} }}), false, 'x0 must stay false for non-device key');
        _store['michael-ide.autoAllowSandbox'] = '0';
        assert.equal(x0(), false);
        _store['openlumind.autoAllowSandbox'] = '1';
        assert.equal(x0(), true, 'explicit 1 allows sandbox escape');
        console.log('RUNTIME_OK');
        """
        res = subprocess.run(["node", "-e", script], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr + res.stdout)
        self.assertIn("RUNTIME_OK", res.stdout)

    def test_runtime_w1n_normalizes_quoted_and_nested_dangerous_cmds(self) -> None:
        """H4: dist 侧 w1n 必须认引号藏名与嵌套执行，明文 git push 不误报。"""
        text = self._dist_main_text()
        x_start = text.index("var x1n=")
        w_end = text.index("var o1=", x_start)
        snippet = text[x_start:w_end]
        script = f"""
        const _0x19bce0 = (k) => ({{ 0x639a: 'parse', 0x41aa: 'getItem', 0xdff: 'some', 0x76e7: 'lumind-ide.deny-cmds' }})[k];
        const localStorage = {{ getItem: () => '[]' }};
        {snippet}
        const assert = require('node:assert/strict');
        for (const c of ['""rm"" -rf /', "'rm' -rf /", '"/bin/rm" -rf /', '$(rm -rf /)', 'bash -c "rm -rf /"',
                         '$(git push)', '(git push)', '`git push origin main`', 'bash -c "git push"']) {{
          assert.equal(w1n(c), true, c + ' must be dangerous in dist');
        }}
        for (const c of ['ls -la', 'git status', 'git push origin main', 'rm -rf node_modules']) {{
          assert.equal(w1n(c), false, c + ' must not be dangerous in dist');
        }}
        console.log('W1N_OK');
        """
        res = subprocess.run(["node", "-e", script], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr + res.stdout)
        self.assertIn("W1N_OK", res.stdout)

    def test_dist_bundle_handles_pty_sandbox_events_and_bootstrap_alerts_crypto_init_fail(self) -> None:
        text = self._dist_main_text()
        self.assertIn("[SANDBOX_NONE]", text)
        self.assertIn("[SANDBOX_BROKEN]", text)
        self.assertIn("_0x5debef['entry']?.['sandboxBroken']", text)
        bootstrap = (ROOT / "product/release/frontend/ol_bootstrap.js").read_text(encoding="utf-8")
        self.assertIn("local-crypto-init-failed", bootstrap)
        self.assertIn("local_crypto_init_error", bootstrap)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(SecurityGatesReleaseTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

#!/usr/bin/env python3
"""Contract & mutation guard for REA MCP release-frontend hooks."""
from __future__ import annotations

import os
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import patch_rea_mcp_hooks as hooks  # noqa: E402


class ReaMcpHooksGuardTest(unittest.TestCase):
    def _dist_main_text(self) -> str:
        dist = pathlib.Path(
            os.environ.get("OPENLUMIND_DIST")
            or (HERE.parents[1] / "app" / "dist")
        )
        matches = [
            p
            for p in (dist / "assets").glob("main-*.js")
            if hooks.is_patched(p.read_text(encoding="utf-8"))
        ]
        self.assertEqual(len(matches), 1, "expected exactly one patched main-*.js in dist")
        return matches[0].read_text(encoding="utf-8")

    def test_shipped_dist_contains_all_three_hooks_and_is_idempotent(self) -> None:
        text = self._dist_main_text()
        hooks.verify_patched(text)
        self.assertEqual(hooks.patch(text), text)

    def test_mutation_dropping_any_hook_turns_guard_red(self) -> None:
        # 变异验证：把任意一条补丁退回原锚点，verify_patched 必须立刻失败。
        text = self._dist_main_text()
        for name, anchor, patched in hooks.RULES:
            mutated = text.replace(patched, anchor, 1)
            with self.assertRaises(ValueError, msg=f"mutation for {name} was not caught"):
                hooks.verify_patched(mutated)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ReaMcpHooksGuardTest)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

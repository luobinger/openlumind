#!/usr/bin/env python3
"""回归 + 变异验证：保证发布包 dist 同步接入 Stage 1-4 test_flow 引擎并消除残留目录与品牌。"""
from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
import patch_test_flow as ptf  # noqa: E402


class DistTestFlowReleaseTests(unittest.TestCase):
    def _dist(self) -> Path:
        return Path(os.environ.get("OPENLUMIND_DIST", ROOT / "product/app/dist")).resolve()

    def test_dist_bundle_and_assets_have_test_flow_sync(self) -> None:
        dist = self._dist()
        bundle = ptf.find_main_bundle(dist)
        text = bundle.read_text(encoding="utf-8")
        ptf.verify_patched(text)
        res = subprocess.run(
            ["node", "--input-type=module", "--check"],
            input=text,
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        dm_bundle = ptf.find_desktop_mode_bundle(dist)
        dm_text = dm_bundle.read_text(encoding="utf-8")
        ptf.verify_desktop_mode_patched(dm_text)
        dm_res = subprocess.run(
            ["node", "--input-type=module", "--check"],
            input=dm_text,
            capture_output=True,
            text=True,
        )
        self.assertEqual(dm_res.returncode, 0, dm_res.stderr)
        for mod in ("ol_test_flow.js", "test-flow.js", "test-flow-image.js"):
            mod_path = dist / "assets" / mod
            self.assertTrue(mod_path.is_file(), f"missing {mod_path}")
            chk = subprocess.run(
                ["node", "--input-type=module", "--check"],
                input=mod_path.read_text(encoding="utf-8"),
                capture_output=True,
                text=True,
            )
            self.assertEqual(chk.returncode, 0, chk.stderr)

    def test_idempotence_and_mutation_guards(self) -> None:
        dist = self._dist()
        text = ptf.find_main_bundle(dist).read_text(encoding="utf-8")
        unpatched = text.replace(ptf.IMPORT, "", 1)
        for old, new in reversed(ptf.REPLACEMENTS):
            self.assertIn(new, unpatched)
            unpatched = unpatched.replace(new, old, 1)
        once = ptf.patch(unpatched)
        self.assertEqual(once, text)
        self.assertEqual(ptf.patch(once), text)

        for old, new in ptf.REPLACEMENTS:
            mutated = text.replace(new, old, 1)
            with self.assertRaises(ValueError, msg=f"mutation dropping {new} was not caught"):
                ptf.verify_patched(mutated)

        dm_text = ptf.find_desktop_mode_bundle(dist).read_text(encoding="utf-8")
        dm_unpatched = dm_text
        for old, new in reversed(ptf.DESKTOP_MODE_REPLACEMENTS):
            self.assertIn(new, dm_unpatched)
            dm_unpatched = dm_unpatched.replace(new, old, 1)
        self.assertEqual(ptf.patch_desktop_mode(dm_unpatched), dm_text)
        self.assertEqual(ptf.patch_desktop_mode(dm_text), dm_text)
        for old, new in ptf.DESKTOP_MODE_REPLACEMENTS:
            mutated = dm_text.replace(new, old, 1)
            with self.assertRaises(ValueError, msg=f"desktop-mode mutation dropping {new} was not caught"):
                ptf.verify_desktop_mode_patched(mutated)

    def test_dist_test_flow_stages_1_to_4_end_to_end(self) -> None:
        dist = self._dist()
        env = dict(os.environ)
        env["OPENLUMIND_DIST"] = str(dist)
        res = subprocess.run(
            ["node", "--test", str(HERE / "test_test_flow.mjs")],
            capture_output=True,
            text=True,
            env=env,
        )
        self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(DistTestFlowReleaseTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

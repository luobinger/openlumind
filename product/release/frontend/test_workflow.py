#!/usr/bin/env python3
"""回归 + 变异验证：保证发布包 dist 同步接入声明式 workflow 引擎。"""
from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DIST = Path(os.environ.get("OPENLUMIND_DIST", REPO / "product/app/dist")).resolve()

sys.path.insert(0, str(HERE))
import patch_workflow as pw  # noqa: E402


class DistWorkflowReleaseTests(unittest.TestCase):
    def test_dist_bundle_and_assets_have_workflow_sync(self) -> None:
        assets = DIST / "assets"
        expected = {
            "ol_workflow.js": HERE / "ol_workflow.js",
            "workflow-engine.js": REPO / "product/app/src/agent/workflow-engine.js",
            "workflow-parser.js": REPO / "product/app/src/agent/workflow-parser.js",
        }
        for name, src in expected.items():
            dst = assets / name
            self.assertTrue(dst.is_file(), f"missing dist asset: {dst}")
            self.assertEqual(dst.read_bytes(), src.read_bytes(), f"{name} drifted from source")
        bundle = pw.find_main_bundle(DIST)
        pw.verify_patched(bundle.read_text(encoding="utf-8"))

    def test_dist_workflow_end_to_end(self) -> None:
        env = dict(os.environ)
        env["OPENLUMIND_DIST"] = str(DIST)
        res = subprocess.run(
            ["node", "--test", str(HERE / "test_workflow.mjs")],
            capture_output=True, text=True, env=env, timeout=30,
        )
        self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)

    def test_idempotence_and_mutation_guards(self) -> None:
        bundle = pw.find_main_bundle(DIST)
        src = bundle.read_text(encoding="utf-8")
        self.assertEqual(pw.patch(src), src, "patch_workflow must be idempotent")
        mutated = src.replace("/*openlumind-workflow-v1*/", "", 1)
        with self.assertRaises(ValueError):
            pw.verify_patched(mutated)
        mutated_imp = src.replace(pw.IMPORT, "", 1)
        with self.assertRaises(ValueError):
            pw.verify_patched(mutated_imp)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(DistWorkflowReleaseTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f"\n{result.testsRun - len(result.failures) - len(result.errors)}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

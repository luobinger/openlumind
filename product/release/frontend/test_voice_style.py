#!/usr/bin/env python3
"""Unit and mutation tests for patch_voice_style.py."""
from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import patch_voice_style as pvs  # noqa: E402

DIST = Path(os.environ.get("OPENLUMIND_DIST") or (HERE.parent.parent / "app" / "dist"))


class VoiceStylePatchTests(unittest.TestCase):
    def _sample_bundle(self) -> str:
        nat_b64 = pvs.encode(pvs.OLD_BKN_NATURAL)
        play_b64 = pvs.encode(pvs.OLD_BKN_PLAYFUL)
        return (
            "var x=1,"
            + pvs.OLD_LKN
            + f",Bkn=Object.freeze({{'natural':'{nat_b64}','playful':'{play_b64}'}});"
        )

    def test_patch_and_idempotence_and_check(self) -> None:
        raw = self._sample_bundle()
        patched, changes, issues, matched = pvs.patch_text(raw, check_only=False)
        self.assertTrue(matched)
        self.assertEqual(changes, 3)
        self.assertEqual(issues, [])
        self.assertNotIn("no markdown headings", pvs._unescape_js_literals(patched))
        self.assertNotIn("no **bold**", pvs._unescape_js_literals(patched))
        self.assertNotIn("this wins", pvs._unescape_js_literals(patched))

        # Idempotent second pass
        patched2, changes2, issues2, matched2 = pvs.patch_text(patched, check_only=False)
        self.assertTrue(matched2)
        self.assertEqual(changes2, 0)
        self.assertEqual(issues2, [])
        self.assertEqual(patched2, patched)

        # --check passes on patched
        _, check_changes, check_issues, _ = pvs.patch_text(patched, check_only=True)
        self.assertEqual(check_changes, 0)
        self.assertEqual(check_issues, [])

    def test_mutation_reintroducing_plain_or_b64_ban_fails_check(self) -> None:
        raw = self._sample_bundle()
        patched, _, _, _ = pvs.patch_text(raw, check_only=False)

        # Mutation 1: revert Lkn
        mut_plain = patched.replace(pvs.NEW_LKN, pvs.OLD_LKN)
        _, _, issues_plain, _ = pvs.patch_text(mut_plain, check_only=True)
        self.assertTrue(any("no markdown headings" in i for i in issues_plain), issues_plain)

        # Mutation 2: revert Bkn['natural']
        mut_nat = patched.replace(pvs.encode(pvs.NEW_BKN_NATURAL), pvs.encode(pvs.OLD_BKN_NATURAL))
        _, _, issues_nat, _ = pvs.patch_text(mut_nat, check_only=True)
        self.assertTrue(any("b64:no markdown headings" in i for i in issues_nat), issues_nat)

        # Mutation 3: revert Bkn['playful']
        mut_play = patched.replace(pvs.encode(pvs.NEW_BKN_PLAYFUL), pvs.encode(pvs.OLD_BKN_PLAYFUL))
        _, _, issues_play, _ = pvs.patch_text(mut_play, check_only=True)
        self.assertTrue(any("b64:no markdown headings" in i for i in issues_play), issues_play)

    def test_cli_check_on_temp_dist(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            assets = Path(tmp) / "assets"
            assets.mkdir(parents=True)
            bundle = assets / "main-TEST.js"
            bundle.write_text(self._sample_bundle(), encoding="utf-8")
            old_env = os.environ.get("OPENLUMIND_DIST")
            os.environ["OPENLUMIND_DIST"] = tmp
            try:
                self.assertEqual(pvs.main(["--check"]), 1)
                self.assertEqual(pvs.main([]), 0)
                self.assertEqual(pvs.main(["--check"]), 0)
            finally:
                if old_env is None:
                    os.environ.pop("OPENLUMIND_DIST", None)
                else:
                    os.environ["OPENLUMIND_DIST"] = old_env

    def test_real_dist_if_present_is_clean(self) -> None:
        if not (DIST / "assets").is_dir():
            self.skipTest("dist/assets not materialized")
        old_env = os.environ.get("OPENLUMIND_DIST")
        os.environ["OPENLUMIND_DIST"] = str(DIST)
        try:
            self.assertEqual(pvs.main(["--check"]), 0)
        finally:
            if old_env is None:
                os.environ.pop("OPENLUMIND_DIST", None)
            else:
                os.environ["OPENLUMIND_DIST"] = old_env


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(VoiceStylePatchTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

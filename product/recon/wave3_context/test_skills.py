"""Validate shipped assets without installing or running operational tools."""
import ast
import collections
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[3]
SKILLS = ROOT / "product/local_brain_gateway/bundled_skills"
MANIFEST = json.loads(Path(__file__).with_name("skill_snapshot.json").read_text())


class SkillTests(unittest.TestCase):
    def test_snapshot_assets_and_identity(self):
        for relative, hashes in MANIFEST["files"].items():
            with self.subTest(resource=relative):
                data = (SKILLS / relative).read_bytes()
                self.assertEqual(hashlib.sha256(data).hexdigest(), hashes["adapted_sha256"])
                self.assertNotIn(b"~/.mrdayone", data)
        self.assertNotIn("code-map/SKILL.md", MANIFEST["files"])
        for name in MANIFEST["added"]:
            if name != "code-map":
                self.assertIn(f"{name}/SKILL.md", MANIFEST["files"])
        for name in MANIFEST["updated"]:
            self.assertIn(f"{name}/SKILL.md", MANIFEST["files"])

    def test_resources_reached_by_real_bundle_collector(self):
        spec = importlib.util.spec_from_file_location("wave3_build_brain", ROOT / "product/scripts/build_brain.py")
        builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(builder)
        bundled = builder.collect_resources(None)
        names = {name.casefold(): name for name in bundled}
        for relative in MANIFEST["files"]:
            key = ("bundled_skills/" + relative).casefold()
            self.assertTrue(key in names, relative)
            self.assertEqual(bundled[names[key]], (SKILLS / relative).read_bytes(), relative)
        self.assertIn("prompts_v3/product_openlumind.json", bundled)

    def test_scripts_parse_without_execution(self):
        counts = collections.Counter()
        unavailable = []
        for relative in MANIFEST["files"]:
            source = SKILLS / relative
            suffix = source.suffix
            if suffix == ".py":
                ast.parse(source.read_text(), filename=relative)
                counts["python"] += 1
            elif suffix in {".js", ".mjs", ".cjs"}:
                result = subprocess.run(["node", "--check", str(source)], capture_output=True, text=True, timeout=15)
                self.assertEqual(result.returncode, 0, relative + ": " + result.stderr[:800])
                counts["node"] += 1
            elif suffix in {".rb", ".sh", ".ps1"}:
                executable = {".rb": "ruby", ".sh": "bash", ".ps1": "pwsh"}[suffix]
                if not shutil.which(executable):
                    unavailable.append(relative)
                    continue
                if suffix == ".ps1":
                    command = [executable, "-NoProfile", "-NonInteractive", "-Command",
                        "$parseErrors=$null; [System.Management.Automation.Language.Parser]::ParseFile($args[0], [ref]$null, [ref]$parseErrors) > $null; if ($parseErrors.Count) { exit 1 }", str(source)]
                else:
                    command = [executable, "-c" if suffix == ".rb" else "-n", str(source)]
                result = subprocess.run(command, capture_output=True, timeout=15)
                self.assertEqual(result.returncode, 0, relative)
                counts[executable] += 1
        print("script syntax:", json.dumps(dict(counts)), "unavailable:", json.dumps(unavailable))

    def test_safe_offline_artifact_audit_and_generated_hook(self):
        with tempfile.TemporaryDirectory(prefix="wave3-asset-") as directory:
            target = Path(directory)
            (target / "clean.js").write_text("export const fixture = 42;\n")
            result = subprocess.run(["node", str(SKILLS / "app-protection/scripts/artifact_guard.mjs"), str(target)],
                                    capture_output=True, text=True, timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(result.stdout)
            self.assertTrue(report["passed"])
            self.assertGreater(report["scannedFiles"], 0)
            hook = subprocess.run(["node", str(SKILLS / "market-hunter/scripts/live_market_probe.js"), "--print-install"],
                                  capture_output=True, text=True, timeout=15)
            self.assertEqual(hook.returncode, 0, hook.stderr)
            self.assertGreater(len(hook.stdout), 100)
            parsed = subprocess.run(["node", "--check"], input=hook.stdout, text=True, capture_output=True, timeout=15)
            self.assertEqual(parsed.returncode, 0, parsed.stderr)


if __name__ == "__main__":
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(SkillTests))
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    sys.exit(0 if result.wasSuccessful() else 1)

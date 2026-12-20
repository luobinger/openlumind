#!/usr/bin/env python3
"""Regression tests for product/scripts/build_next_app.sh sidecar provenance verification."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "product" / "scripts" / "build_next_app.sh"
BUILD_BRAIN_NEXT = ROOT / "product" / "scripts" / "build_brain_next.py"
TRIPLE = "aarch64-apple-darwin"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def make_stub_bin(dest: Path, body: str) -> None:
    dest.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
    dest.chmod(0o755)


class BuildNextSidecarProvenanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        out = subprocess.run(
            [sys.executable, str(BUILD_BRAIN_NEXT), "--check-inputs"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        cls.expected_stats = json.loads(out.stdout.strip())

    def setUp(self) -> None:
        work = ROOT / "product" / "app" / "target" / "test-build-next-app"
        work.mkdir(parents=True, exist_ok=True)
        self.tmp = tempfile.TemporaryDirectory(dir=work)
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.bin_dir = self.dir / "bins"
        self.stage_dir = self.dir / "sidecars"
        self.brain_work = self.dir / "brain-work"
        self.stub_tools = self.dir / "stub-tools"
        for d in (self.bin_dir, self.stage_dir, self.brain_work, self.stub_tools):
            d.mkdir(parents=True, exist_ok=True)

        # Stub lipo & codesign so tests verify provenance logic cleanly without signing Mach-O.
        make_stub_bin(self.stub_tools / "lipo", "echo arm64")
        make_stub_bin(self.stub_tools / "codesign", "exit 0")

        self.brain = self.bin_dir / f"openlumind-brain-{TRIPLE}"
        self.auto = self.bin_dir / f"automation-server-{TRIPLE}"
        self.host = self.bin_dir / f"openlumind-browser-host-{TRIPLE}"
        self._write_valid_fixture(self.expected_stats)

    def _write_valid_fixture(self, stats: dict) -> None:
        stats_json = json.dumps(stats, sort_keys=True)
        make_stub_bin(
            self.brain,
            f"if [ \"$1\" = \"--check-resources\" ]; then printf '%s\\n' '{stats_json}'; exit 0; fi\nexit 1",
        )
        make_stub_bin(
            self.auto,
            "# OPENLUMIND_AUTOMATION_TOKEN unauthorized mouse.move\nexit 0",
        )
        make_stub_bin(self.host, "exit 0")
        now = time.time() + 10
        for p in (self.brain, self.auto, self.host):
            os.utime(p, (now, now))
        self._write_receipts(stats)

    def _write_receipts(
        self,
        stats: dict,
        *,
        brain_builder: str = "product/scripts/build_brain_next.py",
        brain_track: str = "next",
        receipt_brain_source: str = "product/scripts/build_brain_next.py",
        brain_sha_override: str | None = None,
    ) -> None:
        brain_sha = brain_sha_override or sha256(self.brain)
        (self.brain_work / "next-brain-provenance.json").write_text(
            json.dumps(
                {
                    "schema": 1,
                    "track": brain_track,
                    "builder": brain_builder,
                    "binary_name": f"openlumind-brain-{TRIPLE}",
                    "binary_sha256": brain_sha,
                    "resource_version": stats["resource_version"],
                    "stats": stats,
                }
            ),
            encoding="utf-8",
        )
        (self.stage_dir / "next-sidecars-provenance.json").write_text(
            json.dumps(
                {
                    "schema": 1,
                    "track": "next",
                    "target_triple": TRIPLE,
                    "sidecars": {
                        "openlumind-brain": {
                            "source": receipt_brain_source,
                            "sha256": brain_sha,
                            "arch": "arm64",
                            "track": brain_track,
                            "resource_version": stats["resource_version"],
                            "stats": stats,
                        },
                        "automation-server": {
                            "source": "product/app/automation-framework",
                            "sha256": sha256(self.auto),
                            "arch": "arm64",
                        },
                        "openlumind-browser-host": {
                            "source": "product/openlumind_browser/native_host.py",
                            "sha256": sha256(self.host),
                            "arch": "arm64",
                        },
                    },
                }
            ),
            encoding="utf-8",
        )

    def _run_verify(self) -> subprocess.CompletedProcess[str]:
        env = dict(
            os.environ,
            PATH=f"{self.stub_tools}:{os.environ.get('PATH', '')}",
            OPENLUMIND_NEXT_BIN_DIR=str(self.bin_dir),
            OPENLUMIND_NEXT_BRAIN_WORK_DIR=str(self.brain_work),
            OPENLUMIND_NEXT_SIDECAR_STAGE=str(self.stage_dir),
        )
        return subprocess.run(
            ["bash", str(SCRIPT), "--verify-sidecars-only"],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
        )

    def test_valid_next_sidecars_pass(self) -> None:
        res = self._run_verify()
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("track=next", res.stdout)

    def test_rejects_legacy_brain_without_next_track(self) -> None:
        legacy_stats = {k: v for k, v in self.expected_stats.items() if k != "track"}
        legacy_stats["tools_v2"] = 142
        self._write_valid_fixture(legacy_stats)
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("expected track='next'", res.stderr)

    def test_rejects_brain_with_tools_v2_even_if_track_next(self) -> None:
        bad_stats = dict(self.expected_stats, tools_v2=142)
        self._write_valid_fixture(bad_stats)
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("tools_v2", res.stderr)

    def test_rejects_brain_resource_version_drift(self) -> None:
        bad_stats = dict(self.expected_stats, resource_version="0" * 64)
        self._write_valid_fixture(bad_stats)
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("resource stats mismatch", res.stderr)

    def test_rejects_wrong_builder_source_in_receipt(self) -> None:
        self._write_receipts(
            self.expected_stats,
            receipt_brain_source="product/scripts/build_brain.py",
        )
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("unexpected source for openlumind-brain", res.stderr)

    def test_rejects_missing_brain_provenance(self) -> None:
        (self.brain_work / "next-brain-provenance.json").unlink()
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("missing build_brain_next.py provenance", res.stderr)

    def test_rejects_tampered_brain_sha(self) -> None:
        self._write_receipts(self.expected_stats, brain_sha_override="a" * 64)
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("sha256 mismatch for openlumind-brain", res.stderr)

    def test_rejects_stale_automation_server(self) -> None:
        old = time.time() - 3600 * 24 * 365
        os.utime(self.auto, (old, old))
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("older than product/app/automation-framework/src", res.stderr)

    def test_rejects_unauthenticated_automation_server(self) -> None:
        make_stub_bin(self.auto, "# unauthorized mouse.move\nexit 0")
        now = time.time() + 10
        os.utime(self.auto, (now, now))
        self._write_receipts(self.expected_stats)
        res = self._run_verify()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("OPENLUMIND_AUTOMATION_TOKEN", res.stderr)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(BuildNextSidecarProvenanceTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if res.wasSuccessful() else 1)

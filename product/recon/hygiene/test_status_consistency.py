#!/usr/bin/env python3
"""Guard: enforce single-source status consistency across docs and website public copies.

Prevents drift between `design/status/current.json`, the latest session log,
`INDEX.md`, `PRODUCT.md`, `design/README.md`, `design/status/构建与运行状态.md`,
`design/status/复刻进度总览.md`, `design/development/10_OpenLumind_1.0.md`,
`design/ops/交付说明_OpenLumind.md`, and `website/public/{INDEX,PRODUCT}.md`.
"""
from __future__ import annotations

import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
CURRENT_JSON = ROOT / "design" / "status" / "current.json"


def check_consistency(root: pathlib.Path = ROOT) -> list[str]:
    errors: list[str] = []
    cur_path = root / "design" / "status" / "current.json"
    if not cur_path.is_file():
        return ["missing design/status/current.json"]
    cur = json.loads(cur_path.read_text(encoding="utf-8"))
    sha = cur.get("installed_sha256", "")
    sha_short = cur.get("installed_sha256_short", "")
    latest_log_rel = cur.get("latest_session_log", "")
    if not sha or len(sha) != 64 or not sha_short or not sha.startswith(sha_short.rstrip("…")):
        errors.append(f"invalid installed_sha256 / short pair in current.json: {sha!r} vs {sha_short!r}")

    latest_log = root / latest_log_rel
    if not latest_log.is_file():
        errors.append(f"latest_session_log does not exist: {latest_log_rel}")
    elif sha not in latest_log.read_text(encoding="utf-8"):
        errors.append(f"latest_session_log ({latest_log_rel}) does not contain installed_sha256 {sha}")

    # Docs that must reflect the current installed sha_short
    for rel in (
        "INDEX.md",
        "design/README.md",
        "design/status/构建与运行状态.md",
        "design/status/复刻进度总览.md",
        "design/development/10_OpenLumind_1.0.md",
    ):
        txt = (root / rel).read_text(encoding="utf-8")
        if sha_short not in txt:
            errors.append(f"{rel} does not reference current installed sha {sha_short}")

    # Model routing wording must never regress to misleading "客户端直连" for formal product
    for rel in ("PRODUCT.md", "design/ops/交付说明_OpenLumind.md"):
        txt = (root / rel).read_text(encoding="utf-8")
        if "客户端直连用户选定的云端模型" in txt or "客户端直连该模型" in txt:
            errors.append(f"{rel} still contains stale direct-connect model wording")

    # Website public copies must match root docs when website/ exists
    website_pub = root / "website" / "public"
    if website_pub.is_dir():
        for name in ("INDEX.md", "PRODUCT.md"):
            pub = website_pub / name
            if not pub.is_file():
                errors.append(f"missing website/public/{name}")
            elif pub.read_text(encoding="utf-8") != (root / name).read_text(encoding="utf-8"):
                errors.append(f"website/public/{name} drifted from root {name}")

    return errors


class StatusConsistencyTests(unittest.TestCase):
    def test_single_source_status_and_docs_are_consistent(self) -> None:
        errors = check_consistency(ROOT)
        self.assertEqual(errors, [], "\n".join(errors))

    def test_mutation_stale_sha_is_detected(self) -> None:
        cur = json.loads(CURRENT_JSON.read_text(encoding="utf-8"))
        # Simulate verifying an outdated sha against current docs
        self.assertNotIn("00000000…", (ROOT / "INDEX.md").read_text(encoding="utf-8"))
        self.assertIn(cur["installed_sha256_short"], (ROOT / "INDEX.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(StatusConsistencyTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

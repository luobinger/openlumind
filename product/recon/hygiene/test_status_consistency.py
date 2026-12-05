#!/usr/bin/env python3
"""Guard: enforce true Single-Source-of-Truth (SSOT) status consistency across docs and website public copies.

Design (SSOT Convergence):
- Volatile state (`installed_sha256`, `installed_sha256_short`, test counts) lives ONLY in
  `design/status/current.json`, the live status/handoff pages (`design/status/构建与运行状态.md`,
  `design/status/HANDOFF.md`), and `latest_session_log`.
- Router & contract docs (`INDEX.md`, `design/README.md`, `design/status/复刻进度总览.md`,
  `design/development/10_OpenLumind_1.0.md`) must delegate via link to `current.json` and
  MUST NOT duplicate volatile short SHAs (eliminating 6-place manual sync drift).
"""
from __future__ import annotations

import json
import pathlib
import tempfile
import shutil
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
CURRENT_JSON = ROOT / "design" / "status" / "current.json"

STATUS_TRUTH_DOCS = (
    "design/status/构建与运行状态.md",
    "design/status/HANDOFF.md",
)

DELEGATING_DOCS = (
    "INDEX.md",
    "design/README.md",
    "design/status/复刻进度总览.md",
    "design/development/10_OpenLumind_1.0.md",
)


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

    # Only live status & handoff pages carry the volatile installed sha_short
    for rel in STATUS_TRUTH_DOCS:
        p = root / rel
        if not p.is_file():
            errors.append(f"missing live status doc: {rel}")
            continue
        txt = p.read_text(encoding="utf-8")
        if sha_short not in txt:
            errors.append(f"{rel} does not reference current installed sha {sha_short}")

    # Router & contract pages must delegate to current.json rather than duplicating volatile sha_short
    for rel in DELEGATING_DOCS:
        p = root / rel
        if not p.is_file():
            errors.append(f"missing delegating doc: {rel}")
            continue
        txt = p.read_text(encoding="utf-8")
        if "current.json" not in txt:
            errors.append(f"{rel} must link/delegate to current.json")
        if sha_short in txt:
            errors.append(f"{rel} duplicates volatile sha {sha_short} (should delegate to current.json)")

    # Model routing wording must never regress to misleading "客户端直连" for formal product
    for rel in ("PRODUCT.md", "design/ops/交付说明_OpenLumind.md"):
        p = root / rel
        if not p.is_file():
            continue
        txt = p.read_text(encoding="utf-8")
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
        sha_short = cur["installed_sha256_short"]
        # Verify mutation against temp snapshot catches both live-doc drift and router duplication
        with tempfile.TemporaryDirectory() as td:
            tmp = pathlib.Path(td)
            for rel in (
                "design/status/current.json",
                cur["latest_session_log"],
                *STATUS_TRUTH_DOCS,
                *DELEGATING_DOCS,
                "PRODUCT.md",
                "design/ops/交付说明_OpenLumind.md",
            ):
                dst = tmp / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ROOT / rel, dst)

            # Baseline temp copy passes
            self.assertEqual(check_consistency(tmp), [])

            # Mutation 1: live status doc drifts to stale sha -> caught
            status_doc = tmp / "design/status/构建与运行状态.md"
            status_doc.write_text(
                status_doc.read_text(encoding="utf-8").replace(sha_short, "00000000…"),
                encoding="utf-8",
            )
            errs1 = check_consistency(tmp)
            self.assertTrue(any("构建与运行状态.md" in e for e in errs1), errs1)

            # Restore status_doc; Mutation 2: router doc INDEX.md duplicates volatile sha_short -> caught
            shutil.copy2(ROOT / "design/status/构建与运行状态.md", status_doc)
            idx_doc = tmp / "INDEX.md"
            idx_doc.write_text(idx_doc.read_text(encoding="utf-8") + f"\n{sha_short}\n", encoding="utf-8")
            errs2 = check_consistency(tmp)
            self.assertTrue(any("INDEX.md" in e and "duplicates volatile sha" in e for e in errs2), errs2)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(StatusConsistencyTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

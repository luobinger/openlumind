#!/usr/bin/env python3
"""Offline tests for the DocAgent 5-stage pipeline, coverage scanner, and doc-sync gate."""
from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest

PRODUCT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PRODUCT / "tools" / "doc_agent"))

import check_doc_sync  # noqa: E402
import coverage  # noqa: E402
import pipeline  # noqa: E402


class DocAgentTests(unittest.TestCase):
    def test_five_stage_pipeline_enforces_topological_order_and_passes(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td) / "src"
            out = pathlib.Path(td) / "out"
            root.mkdir()
            # app depends on service, service depends on core -> topo must be core, service, app
            (root / "core.py").write_text(
                'def calc_fee(cents: int) -> int:\n    """计算手续费（单位：分）。\n\n    采用整数分避免浮点舍入误差。\n    """\n    return max(0, cents // 100)\n',
                encoding="utf-8",
            )
            (root / "service.py").write_text(
                'import core\n\ndef settle(cents: int) -> int:\n    """结算净额。\n\n    依赖 core.calc_fee 保持口径唯一。\n    """\n    return cents - core.calc_fee(cents)\n',
                encoding="utf-8",
            )
            (root / "app.py").write_text(
                'import service\n\ndef run_order(cents: int) -> int:\n    """订单入口。\n\n    串联服务层结算逻辑。\n    """\n    return service.settle(cents)\n',
                encoding="utf-8",
            )

            res = pipeline.run_all(root, out)
            self.assertEqual(res["analyze"]["topo_order"], ["core", "service", "app"])
            self.assertEqual(res["write"]["written_order"], ["core", "service", "app"])
            self.assertTrue(res["verify"]["passed"], res["verify"])
            self.assertTrue(res["review"]["approved"], res["review"])

    def test_writer_refuses_to_run_without_topology(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            out = pathlib.Path(td) / "empty_out"
            out.mkdir()
            with self.assertRaises(RuntimeError):
                pipeline.stage_write(out)

    def test_verifier_catches_signature_drift_and_placeholders(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td) / "src"
            out = pathlib.Path(td) / "out"
            root.mkdir()
            (root / "alpha.py").write_text(
                'def charge(cents: int) -> int:\n    """按分扣费。\n\n    防止浮点误差。\n    """\n    return cents\n',
                encoding="utf-8",
            )
            pipeline.run_all(root, out)
            # Tamper draft with wrong signature & forbidden placeholder
            draft = out / "03_drafts" / "alpha.md"
            draft.write_text(
                draft.read_text(encoding="utf-8").replace("cents: int", "foo_arg") + "\nhttps://example.com\n",
                encoding="utf-8",
            )
            verif = pipeline.stage_verify(root, out)
            self.assertFalse(verif["passed"])
            self.assertTrue(any("placeholder" in i.get("error", "") for i in verif["issues"]))

    def test_coverage_scanner_runs_on_real_gateway(self) -> None:
        gw = PRODUCT / "local_brain_gateway"
        rep = coverage.scan_roots([("gateway", gw)])
        self.assertGreater(rep["totals"]["total"], 10)
        md = coverage.format_markdown(rep)
        self.assertIn("公开函数文档覆盖率基线", md)

    def test_doc_sync_gate_catches_unsynced_change_and_passes_when_doc_updated(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            repo = pathlib.Path(td)
            (repo / "mod.py").write_text(
                'def compute(x: int) -> int:\n    """计算结果。\n\n    使用整数运算。\n    """\n    return x * 2\n',
                encoding="utf-8",
            )
            # Only line 6 (body) changed, docstring untouched -> flagged
            diff_unsynced = (
                "+++ b/mod.py\n"
                "@@ -6,1 +6,1 @@\n"
                "-    return x + 1\n"
                "+    return x * 2\n"
            )
            findings = check_doc_sync.check_diff(repo, diff_unsynced)
            self.assertEqual(len(findings), 1)
            self.assertEqual(findings[0]["symbol"], "compute")

            # Both docstring (line 2) and body (line 6) updated -> clean
            diff_synced = (
                "+++ b/mod.py\n"
                "@@ -2,1 +2,1 @@\n"
                "+    \"\"\"计算两倍结果。\n"
                "@@ -6,1 +6,1 @@\n"
                "+    return x * 2\n"
            )
            findings2 = check_doc_sync.check_diff(repo, diff_synced)
            self.assertEqual(findings2, [])


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(DocAgentTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

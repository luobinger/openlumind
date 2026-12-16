#!/usr/bin/env python3
"""Contracts for the release termtask not_started classification patch and runtime split."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BASELINE = ROOT / "product" / "release" / "frontend-baseline.zip"
DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))
PATCH = HERE / "patch_termtask_not_started.py"

sys.path.insert(0, str(HERE))
import patch_termtask_not_started as termtask  # noqa: E402


def baseline_text() -> str:
    with zipfile.ZipFile(BASELINE) as archive:
        for name in archive.namelist():
            if re.fullmatch(r"assets/main-[^/]+\.js", name):
                text = archive.read(name).decode("utf-8")
                if termtask.OLD in text:
                    return text
    raise AssertionError("baseline main bundle with termtask not_started branch not found")


def actual_text() -> str:
    paths = []
    for path in (DIST / "assets").glob("main-*.js"):
        text = path.read_text(encoding="utf-8")
        if termtask.NEW in text or termtask.OLD in text:
            paths.append(path)
    if len(paths) != 1:
        raise AssertionError(f"expected one prepared main bundle, found {len(paths)}")
    return paths[0].read_text(encoding="utf-8")


def run_node(script: str) -> None:
    result = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if result.returncode:
        raise AssertionError(f"node contract failed:\n{result.stderr[:4000]}")


class TermtaskNotStartedPatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.baseline = baseline_text()
        cls.patched = termtask.patch_text(cls.baseline)

    def test_baseline_anchor_is_patched_with_explicit_classification(self) -> None:
        self.assertEqual(self.baseline.count(termtask.OLD), 1)
        self.assertNotIn(termtask.NEW, self.baseline)
        self.assertEqual(self.patched.count(termtask.NEW), 1)
        self.assertNotIn(termtask.OLD, self.patched)
        self.assertEqual(self.patched.count(termtask.MARK), 1)
        for field in (
            "'termtaskStarting':_0xdd9d56",
            "'shellExited':!_0xdd9d56",
            "'ok':false",
            "'completed':!_0xdd9d56",
        ):
            self.assertIn(field, self.patched)
        # 只改返回对象：not_started 的可读文案（“这不是命令失败”等）必须保留。
        self.assertIn("\\u8FD9\\u4E0D\\u662F\\u547D\\u4EE4\\u5931\\u8D25\\uFF1A", self.patched)

    def test_patch_is_idempotent_and_prepared_dist_is_current(self) -> None:
        self.assertEqual(termtask.patch_text(self.patched), self.patched)
        termtask.verify_text(self.patched)
        source = actual_text()
        self.assertIn(termtask.NEW, source, "prepare_dist must apply the termtask not_started patch")
        self.assertNotIn(termtask.OLD, source)
        self.assertEqual(termtask.patch_text(source), source)
        termtask.verify_text(source)

    def test_cli_apply_check_and_mutation_red_self_check(self) -> None:
        with tempfile.TemporaryDirectory(prefix="ol-termtask-patch-") as tmp:
            dist = Path(tmp)
            assets = dist / "assets"
            assets.mkdir()
            bundle = assets / "main-fixture.js"
            bundle.write_text(self.baseline, encoding="utf-8")
            env = {**os.environ, "OPENLUMIND_DIST": str(dist)}

            def run(flag: str = "") -> subprocess.CompletedProcess:
                args = [sys.executable, str(PATCH)] + ([flag] if flag else [])
                return subprocess.run(args, env=env, capture_output=True, text=True, timeout=30)

            # 未打补丁时 --check 必须红；apply 后绿。
            self.assertNotEqual(run("--check").returncode, 0)
            applied = run()
            self.assertEqual(applied.returncode, 0, applied.stderr)
            self.assertIn("applied", applied.stdout)
            checked = run("--check")
            self.assertEqual(checked.returncode, 0, checked.stderr)
            self.assertIn("verified", checked.stdout)
            again = run()
            self.assertEqual(again.returncode, 0, again.stderr)
            self.assertIn("already patched", again.stdout)
            self.assertEqual(bundle.read_text(encoding="utf-8"), self.patched)

            # 变异自检：删状态字段、翻转 not_started/shell_exited、去掉 ok:false、
            # 删除 marker 后，--check 都必须转红。
            mutations = (
                ("missing-termtaskStarting", "'termtaskStarting':_0xdd9d56,", ""),
                ("flip-starting", "'termtaskStarting':_0xdd9d56", "'termtaskStarting':!_0xdd9d56"),
                ("flip-shell", "'shellExited':!_0xdd9d56", "'shellExited':_0xdd9d56"),
                ("drop-ok", "'ok':false,", ""),
                ("drop-marker", termtask.MARK, ""),
            )
            for name, before, after in mutations:
                with self.subTest(name=name):
                    mutated = self.patched.replace(before, after, 1)
                    self.assertNotEqual(mutated, self.patched)
                    bundle.write_text(mutated, encoding="utf-8")
                    self.assertNotEqual(run("--check").returncode, 0, name)
                    with self.assertRaises(ValueError, msg=name):
                        termtask.verify_text(mutated)
            # 还原后重新 apply/check 均转绿。
            bundle.write_text(mutated := self.baseline, encoding="utf-8")
            self.assertEqual(run().returncode, 0)
            self.assertEqual(run("--check").returncode, 0)
            self.assertEqual(bundle.read_text(encoding="utf-8"), self.patched)

    def test_runtime_and_evidence_split_starting_from_unknown_and_completion(self) -> None:
        evidence = json.dumps(str(HERE / "agent" / "evidence.js"))
        decision = json.dumps(str(HERE / "agent" / "decision.js"))
        run_node(
            f"""
import assert from 'node:assert/strict';
import {{ isWriting, inspectReceipt }} from {evidence};
import {{ isTermtaskStarting, isExecutionUnknown }} from {decision};
const starting = {{
  type: 'termtask', command: 'npm test', running: false, completed: false,
  termtaskStarting: true, shellExited: false, ok: false,
  content: '命令已写进 IDE 终端，终端还在启动，过一会儿用 terminal(action=read) 看它起没起来。'
}};
assert.equal(isTermtaskStarting(starting), true);
assert.equal(isExecutionUnknown(starting), false, 'not_started 不能当执行失联');
assert.equal(isExecutionUnknown(null), true, '空回执仍是执行失联');
assert.equal(isExecutionUnknown({{ ...starting, termtaskStarting: false, shellExited: true, completed: true }}), true, 'shell_exited 仍是异常中断');
assert.equal(isExecutionUnknown({{ ...starting, termtaskStarting: false, shellExited: false, completed: false }}), true, '非 not_started 的 completed===false 仍是失联');
const startingCheck = inspectReceipt({{ type: 'termtask', command: 'npm test' }}, starting, '/work');
assert.equal(startingCheck.reason, 'CHECK_UNAVAILABLE', '启动等待不能当成有效验证证据');
const realPass = {{ ok: true, exitCode: 0, completed: true, content: '1/1 passed' }};
assert.equal(inspectReceipt({{ type: 'termtask', command: 'npm test' }}, realPass, '/work').reason, null, '真正完成的检查仍可验证');
for (const action of ['script', 'type', 'click', 'key', 'open', 'batch', 'perform']) {{
  assert.equal(isWriting({{ type: 'app', action }}), true, `app ${{action}} 是外部副作用`);
}}
for (const action of ['apps', 'windows']) {{
  assert.equal(isWriting({{ type: 'app', action }}), false, `app ${{action}} 是只读查询`);
}}
assert.equal(isWriting({{ type: 'system', op: 'run_applescript' }}), true);
assert.equal(isWriting({{ type: 'system', op: 'apps' }}), false);
assert.equal(isWriting({{ type: 'automation', method: 'keyboard.type' }}), true);
assert.equal(isWriting({{ type: 'automation', method: 'screen.capture' }}), false);
assert.equal(isWriting({{ type: 'uiclick' }}), true);
"""
        )


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

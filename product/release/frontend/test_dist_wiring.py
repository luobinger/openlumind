#!/usr/bin/env python3
"""Release contract tests for dist scaffold/Flet/PySide and auth_matrix wiring.

Verifies on the real shipped dist bundles:
1. `dKt(style, framework)` routes `flet` / `pyside` (with `material`, `apple`, `fluent`,
   or empty style) to `{ rust: ... }` instead of `{ kit: ... }`.
2. `msg-time-*.js` `scaffold` dispatcher respects `path` and `preset` on `create`/`web`/`game`.
3. `msg-time-*.js` `capture(action="auth_matrix", clear=true)` preserves `clear: true`.
4. Idempotency + real mutation check against `frontend-baseline.zip`: unpatched baseline
   fails both runtime checks and `--check`, and mutating any patched clause turns red.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import patch_dist_wiring as pdw  # noqa: E402

DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))


def _baseline_chunks() -> tuple[str, str]:
    main_src = msg_src = None
    with zipfile.ZipFile(ROOT / "product" / "release" / "frontend-baseline.zip") as archive:
        for name in archive.namelist():
            if re.fullmatch(r"assets/main-[^/]+\.js", name):
                text = archive.read(name).decode("utf-8")
                if "function dKt(" in text:
                    main_src = text
            elif re.fullmatch(r"assets/msg-time-[^/]+\.js", name):
                text = archive.read(name).decode("utf-8")
                if "if(e===`scaffold`)" in text:
                    msg_src = text
    if not main_src or not msg_src:
        raise AssertionError("baseline main/msg-time chunks not found")
    return main_src, msg_src


def _eval_dkt(main_source: str, cases: list[tuple[str, str]]) -> list[dict]:
    script = r"""
const fs = require('node:fs');
const vm = require('node:vm');
const acorn = require(%s);

const bundle = fs.readFileSync(0, 'utf8');
const tree = acorn.parse(bundle, { ecmaVersion: 'latest', sourceType: 'module' });
const nodes = new Map(tree.body.filter(n => n.type === 'FunctionDeclaration').map(n => [n.id.name, n]));
const code = name => bundle.slice(nodes.get(name).start, nodes.get(name).end);
const rotation = tree.body.find(n => n.type === 'ExpressionStatement' && bundle.slice(n.start, n.end).startsWith('(function('));
const ctx = vm.createContext({ Object, String });
vm.runInContext(code('_0x148d') + code('_0x55b2') + bundle.slice(rotation.start, rotation.end) + ';var _0x19bce0=_0x55b2;', ctx);
const uktStart = bundle.indexOf('var uKt=');
const dktNode = nodes.get('dKt');
const snippet = 'var Xk=["flet","pyside"];' + bundle.slice(uktStart, dktNode.end);
vm.runInContext(snippet, ctx);
const cases = %s;
console.log(JSON.stringify(cases.map(([style, framework]) => ctx.dKt(style, framework))));
""" % (
        json.dumps(str(ROOT / "product/app/node_modules/acorn")),
        json.dumps(cases),
    )
    proc = subprocess.run(["node", "-e", script], input=main_source, text=True, capture_output=True)
    if proc.returncode != 0:
        raise AssertionError(f"node dKt failed: {proc.stderr}")
    return json.loads(proc.stdout.strip())


def _eval_msg_mapper(msg_source: str, calls: list[tuple[str, dict]]) -> list[dict]:
    script = r"""
const fs = require('node:fs');
const vm = require('node:vm');
const acorn = require(%s);

const src = fs.readFileSync(0, 'utf8');
const tree = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' });
const nodes = new Map(tree.body.filter(n => n.type === 'FunctionDeclaration').map(n => [n.id.name, n]));
const code = name => src.slice(nodes.get(name).start, nodes.get(name).end);
const arIdx = src.indexOf('var ar=Object.freeze(');
const crIdx = src.indexOf('function cr(');
const brNode = nodes.get('br');
const ctx = vm.createContext({
  Object, Array, String, Number, Boolean, JSON, RegExp, Math,
  H: (type, name, msg) => ({ type, _error: msg, _toolName: name }),
  ur: () => ({}),
});
const helperSnippet = src.slice(arIdx, src.indexOf('function ', arIdx)) + code('cr') + src.slice(brNode.start, brNode.end);
vm.runInContext(helperSnippet, ctx);
const calls = %s;
console.log(JSON.stringify(calls.map(([tool, args]) => ctx.br(tool, args))));
""" % (
        json.dumps(str(ROOT / "product/app/node_modules/acorn")),
        json.dumps(calls),
    )
    proc = subprocess.run(["node", "-e", script], input=msg_source, text=True, capture_output=True)
    if proc.returncode != 0:
        raise AssertionError(f"node msg mapper failed: {proc.stderr}")
    return json.loads(proc.stdout.strip())


class DistWiringTests(unittest.TestCase):
    def test_dist_dkt_routes_flet_and_pyside_to_rust(self) -> None:
        main_path, _ = pdw.find_dist_chunks(DIST)
        main_src = main_path.read_text(encoding="utf-8")
        cases = [
            ("", "flet"),
            ("material", "flet"),
            ("apple", "flet"),
            ("fluent", "flet"),
            ("", "pyside"),
            ("material", "pyside"),
            ("apple", "pyside"),
            ("fluent", "pyside"),
            ("apple", "pyside6"),
            ("material", "html"),
            ("ant-design", "react"),
        ]
        got = _eval_dkt(main_src, cases)
        self.assertEqual(got[0], {"rust": ""})
        self.assertEqual(got[1], {"rust": "material"})
        self.assertEqual(got[2], {"rust": "apple"})
        self.assertEqual(got[3], {"rust": "fluent"})
        self.assertEqual(got[4], {"rust": ""})
        self.assertEqual(got[5], {"rust": "material"})
        self.assertEqual(got[6], {"rust": "apple"})
        self.assertEqual(got[7], {"rust": "fluent"})
        self.assertEqual(got[8], {"rust": "apple"})
        self.assertEqual(got[9], {"kit": "material"})
        self.assertEqual(got[10], {"kit": "ant-design"})

        # Unpatched baseline must fail (would return {kit: ...} for flet/pyside).
        base_main, _ = _baseline_chunks()
        base_got = _eval_dkt(base_main, [("apple", "flet"), ("", "pyside")])
        self.assertEqual(base_got[0], {"kit": "apple"})
        self.assertEqual(base_got[1], {"kit": "material"})

    def test_dist_scaffold_and_auth_matrix_parameters(self) -> None:
        _, msg_path = pdw.find_dist_chunks(DIST)
        msg_src = msg_path.read_text(encoding="utf-8")
        calls = [
            ("scaffold", {"action": "create", "path": "demo-app"}),
            ("scaffold", {"action": "web", "path": "web-app", "preset": "apple", "framework": "flet"}),
            ("scaffold", {"action": "web", "path": "vue-app", "preset": "tdesign"}),
            ("scaffold", {"action": "game", "path": "arena", "engine": "phaser"}),
            ("capture", {"action": "auth_matrix", "clear": True, "slots": ["user_a", "user_b"]}),
            ("capture", {"action": "auth_matrix", "url": "http://127.0.0.1:8080/me", "slots": ["user_a"]}),
        ]
        got = _eval_msg_mapper(msg_src, calls)
        self.assertEqual(got[0]["path"], "demo-app")
        self.assertEqual(got[0]["name"], "demo-app")
        self.assertEqual(got[1]["name"], "web-app")
        self.assertEqual(got[1]["style"], "apple")
        self.assertEqual(got[1]["framework"], "flet")
        self.assertEqual(got[2]["name"], "vue-app")
        self.assertEqual(got[2]["style"], "tdesign")
        self.assertEqual(got[2]["framework"], "")
        self.assertEqual(got[3]["name"], "arena")
        self.assertEqual(got[3]["engine"], "phaser")
        self.assertIs(got[4]["clear"], True)
        self.assertIs(got[5]["clear"], False)

        # Unpatched baseline must fail by dropping path/preset/clear.
        _, base_msg = _baseline_chunks()
        base_got = _eval_msg_mapper(base_msg, calls)
        self.assertEqual(base_got[0]["name"], "")
        self.assertEqual(base_got[1]["style"], "")
        self.assertNotIn("clear", base_got[4])

    def test_idempotency_and_mutation_guards(self) -> None:
        main_path, msg_path = pdw.find_dist_chunks(DIST)
        main_src = main_path.read_text(encoding="utf-8")
        msg_src = msg_path.read_text(encoding="utf-8")
        self.assertEqual(pdw.patch_main(main_src), main_src)
        self.assertEqual(pdw.patch_msg_time(msg_src), msg_src)

        base_main, base_msg = _baseline_chunks()
        self.assertNotEqual(pdw.patch_main(base_main), base_main)
        self.assertNotEqual(pdw.patch_msg_time(base_msg), base_msg)

        # Real mutations dropping any patched clause must fail patch/check.
        with self.assertRaises(ValueError):
            pdw.patch_main(main_src.replace("_0x5a276e==='pyside6'", "false", 1))
        with self.assertRaises(ValueError):
            pdw.patch_msg_time(msg_src.replace(pdw.AUTH_MATRIX_NEW, pdw.AUTH_MATRIX_NEW.replace("clear:!!r.clear", "clear:false"), 1))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(DistWiringTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

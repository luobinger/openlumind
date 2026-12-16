#!/usr/bin/env python3
"""Runtime contract for auto-compaction windows and wide anti-thrash lifting.

The shipped 0.14.32 bundle evaluates ZN() in its own minified context, so this
test extracts the real decoder-backed functions from the baseline/patched
bundle and executes them in Node.  It guards the regression where v1 replaced
wide===true with Math.min(window, 128000): a 1M model then compressed at 95k
and win()'s after-compact/lift/thrash roof could never rise above 128k.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PRODUCT = HERE.parents[1]
ROOT = HERE.parents[2]
BASELINE = ROOT / "product" / "release" / "frontend-baseline.zip"
DIST = Path(os.environ.get("OPENLUMIND_DIST") or (ROOT / "product" / "app" / "dist"))

sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "product" / "scripts"))
import decode_client_strings as decoder  # noqa: E402
import patch_managed_models as managed  # noqa: E402

WIDE_BRANCH = "_0x274cac===!(-0x1bde+-0x1f31+0x1*0x3b0f)?_0x512784:"
EXPECTED_CASES = {
    "auto_128k": 128000,
    "auto_256k": 128000,
    "auto_512k": 179200,
    "auto_1m": 320000,
    "explicit_500k": 500000,
    "explicit_200k": 200000,
    "explicit_clamped": 128000,
    "wide_1m": 1000000,
    "wide_1m_explicit": 500000,
    "wide_1m_numeric": 500000,
    "wide_1m_numeric_below_auto": 200000,
    "wide_512k_numeric_above_window": 512000,
    "wide_512k_numeric": 400000,
}
EXPECTED_THRESHOLDS = {
    "128000": {"effective": 128000, "irn": 86400, "frn": 95000},
    "256000": {"effective": 128000, "irn": 86400, "frn": 95000},
    "512000": {"effective": 179200, "irn": 127360, "frn": 146200},
    "1000000": {"effective": 320000, "irn": 240000, "frn": 287000},
}
EXPECTED_WIDE_THRESHOLD = {
    "effective": 1000000,
    "irn": 784000,
    "frn": 967000,
}
_DECODER_PARTS: tuple[str, str, str] | None = None
_TABLE_CACHE: dict[tuple[int, ...], dict[str, str]] = {}


def baseline_text() -> str:
    with zipfile.ZipFile(BASELINE) as archive:
        for name in archive.namelist():
            if re.fullmatch(r"assets/main-[^/]+\.js", name):
                text = archive.read(name).decode("utf-8")
                if "function ZN(" in text and "function Irn(" in text:
                    return text
    raise AssertionError("baseline main bundle with compact helpers not found")


def actual_text() -> str:
    paths = [
        path
        for path in (DIST / "assets").glob("main-*.js")
        if "function ZN(" in path.read_text(encoding="utf-8")
        and "function Irn(" in path.read_text(encoding="utf-8")
    ]
    if len(paths) != 1:
        raise AssertionError(f"expected one prepared main bundle, found {len(paths)}")
    return paths[0].read_text(encoding="utf-8")


def _slice(source: str, start: str, end: str) -> str:
    begin = source.index(start)
    finish = source.index(end, begin)
    return source[begin:finish]


def _decode_functions(source: str) -> str:
    """Return the real JN/jrn/ZN/Prn/Frn/Irn functions with decoder calls resolved."""
    global _DECODER_PARTS
    chunks = [
        _slice(source, "function jrn(", "function ZN("),
        _slice(source, "function ZN(", "function QN("),
        _slice(source, "function JN(", "function YN("),
        _slice(source, "function Prn(", "function Frn("),
        _slice(source, "function Frn(", "function Irn("),
        _slice(source, "function Irn(", "function Lrn("),
    ]
    code = "\n".join(chunks)
    assignments = re.findall(r"(\w+)=(_0x[0-9a-fA-F]+)", code)
    aliases = {"_0x19bce0"}
    changed = True
    while changed:
        changed = False
        for lhs, rhs in assignments:
            if rhs in aliases and lhs not in aliases:
                aliases.add(lhs)
                changed = True
    call_re = re.compile(
        r"\b(?:" + "|".join(map(re.escape, sorted(aliases))) + r")\((0x[0-9a-fA-F]+)\)"
    )
    indices = list(dict.fromkeys(int(match.group(1), 16) for match in call_re.finditer(code)))
    if _DECODER_PARTS is None:
        _DECODER_PARTS = decoder._extract(source)
        if not _DECODER_PARTS:
            raise AssertionError("could not extract obfuscator string decoder")
    key = tuple(sorted(indices))
    table = _TABLE_CACHE.get(key)
    if table is None:
        table = decoder._decode_indices(*_DECODER_PARTS, indices)
        _TABLE_CACHE[key] = table

    def replace(match: re.Match[str]) -> str:
        value = table.get("0x" + match.group(1)[2:].lower())
        return json.dumps(value, ensure_ascii=False) if value is not None else match.group(0)

    return call_re.sub(replace, code)


def evaluate_window(source: str) -> dict:
    functions = _decode_functions(source)
    node_source = (
        "const fs=require('fs');\n"
        "const payload=JSON.parse(fs.readFileSync(0,'utf8'));\n"
        "const _0x19bce0=()=>'';\n"
        "var xrn=500000,urn=20000,lrn=13000,drn=0.2;\n"
        + functions
        + "\n"
        "const cases={};\n"
        "for(const [name,args] of Object.entries(payload.cases))cases[name]=ZN(...args);\n"
        "const thresholds={};\n"
        "for(const window of payload.windows){const effective=ZN(window,'auto');"
        "thresholds[String(window)]={effective,irn:Irn(effective),frn:Frn(effective)};}\n"
        "const wide=ZN(1000000,'auto',{wide:true});\n"
        "console.log(JSON.stringify({cases,thresholds,wideThreshold:"
        "{effective:wide,irn:Irn(wide),frn:Frn(wide)}}));\n"
    )
    payload = {
        "cases": {
            "auto_128k": [128000, "auto"],
            "auto_256k": [256000, "auto"],
            "auto_512k": [512000, "auto"],
            "auto_1m": [1000000, "auto"],
            "explicit_500k": [1000000, 500000],
            "explicit_200k": [1000000, 200000],
            "explicit_clamped": [128000, 500000],
            "wide_1m": [1000000, "auto", {"wide": True}],
            "wide_1m_explicit": [1000000, 500000, {"wide": True}],
            "wide_1m_numeric": [1000000, "auto", {"wide": 500000}],
            "wide_1m_numeric_below_auto": [1000000, "auto", {"wide": 200000}],
            "wide_512k_numeric_above_window": [512000, "auto", {"wide": 900000}],
            "wide_512k_numeric": [512000, "auto", {"wide": 400000}],
        },
        "windows": [128000, 256000, 512000, 1000000],
    }
    with tempfile.TemporaryDirectory(prefix="ol-compact-window-") as tmp:
        script = Path(tmp) / "check.cjs"
        script.write_text(node_source, encoding="utf-8")
        result = subprocess.run(
            ["node", str(script)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            timeout=30,
        )
    if result.returncode:
        raise AssertionError(f"node harness failed: {result.stderr[:2000]}")
    return json.loads(result.stdout)


def assert_contract(result: dict) -> None:
    if result["cases"] != EXPECTED_CASES:
        raise AssertionError(f"ZN cases differ: {result['cases']}")
    if result["thresholds"] != EXPECTED_THRESHOLDS:
        raise AssertionError(f"compaction thresholds differ: {result['thresholds']}")
    if result["wideThreshold"] != EXPECTED_WIDE_THRESHOLD:
        raise AssertionError(f"wide lift threshold differs: {result['wideThreshold']}")


class CompactWindowTests(unittest.TestCase):
    def test_patched_runtime_contract_and_l4_roof_wiring(self) -> None:
        baseline = baseline_text()
        patched = managed.wire_compact_ceiling(baseline)
        self.assertEqual(managed.wire_compact_ceiling(patched), patched)
        result = evaluate_window(patched)
        assert_contract(result)

        # l4's ceiling must use the capped auto window; roof keeps wide:true so
        # after-compact / lift / thrashing can raise from 320k to the full model window.
        l4 = _slice(patched, "async function l4(", "async function f4(")
        self.assertIn(managed.L4_CEILING_NEW, l4)
        self.assertNotIn(managed.L4_CEILING_OLD, l4)
        self.assertIn(
            "'roof':ZN(Math[_0x2498eb(0x7cb6)](E$(_0x171b6a,_0x16aabc||_0x2aabcc||null),"
            "Math['min'](typeof QX==_0x2498eb(0x5e05)&&QX(_0x171b6a)"
            "[0x26bc+0x18a8+-0x3f64]||0xb*-0xc0+0x6d*-0x1+-0x1*-0x8ad,"
            "typeof rZ==_0x2498eb(0x5e05)&&rZ(_0x171b6a)||"
            "(-0x168f+0x1*-0x5af+0x1c3f)/(-0x102c+0x133d+-0x311))),"
            "c4(_0x171b6a),{'wide':!(0x2*-0x11af+-0x185*-0x9+0x15b1)})",
            l4,
        )

    def test_baseline_and_mutations_turn_runtime_red(self) -> None:
        baseline = baseline_text()
        with self.assertRaises(AssertionError):
            assert_contract(evaluate_window(baseline))

        patched = managed.wire_compact_ceiling(baseline)
        legacy_128k = patched.replace(
            managed.COMPACT_CEILING_NEW, managed.COMPACT_CEILING_V1, 1
        )
        self.assertNotEqual(legacy_128k, patched)
        with self.assertRaises(AssertionError):
            assert_contract(evaluate_window(legacy_128k))

        no_wide = patched.replace(WIDE_BRANCH, "", 1)
        self.assertNotEqual(no_wide, patched)
        with self.assertRaises(AssertionError):
            assert_contract(evaluate_window(no_wide))

        ignore_explicit = patched.replace(
            "Math[_0x3e304f(0x2b7f)](_0x512784,_0x3322fe)",
            "Math[_0x3e304f(0x2b7f)](_0x512784,128000)",
            1,
        )
        self.assertNotEqual(ignore_explicit, patched)
        with self.assertRaises(AssertionError):
            assert_contract(evaluate_window(ignore_explicit))

    def test_stale_v1_and_missing_l4_anchor_are_rejected(self) -> None:
        baseline = baseline_text()
        stale = baseline.replace(
            managed.COMPACT_CEILING_OLD, managed.COMPACT_CEILING_V1, 1
        )
        with self.assertRaisesRegex(ValueError, "stale"):
            managed.wire_compact_ceiling(stale)
        without_ceiling = baseline.replace(managed.L4_CEILING_OLD, "", 1)
        with self.assertRaisesRegex(ValueError, "l4"):
            managed.wire_compact_ceiling(without_ceiling)

    def test_prepared_dist_runtime_contract(self) -> None:
        source = actual_text()
        self.assertEqual(managed.wire_compact_ceiling(source), source)
        assert_contract(evaluate_window(source))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

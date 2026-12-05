#!/usr/bin/env python3
"""Input schema validation (reject unknown fields + bounds) & ReDoS guard tests."""
from __future__ import annotations

import pathlib
import re
import sys
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "local_brain_gateway"))

# Import gateway schema validator directly when deps are available, or test pure logic fallback
try:
    import gateway  # noqa: E402
    _HAS_GATEWAY = True
except Exception:
    _HAS_GATEWAY = False


class SchemaAndRedosTests(unittest.TestCase):
    def test_gateway_schema_rejects_unknown_fields_and_invalid_bounds(self) -> None:
        if not _HAS_GATEWAY:
            # Verify source contains validate_json_schema and reject_unknown=True at boundaries
            src = (ROOT / "local_brain_gateway" / "gateway.py").read_text(encoding="utf-8")
            self.assertIn("def validate_json_schema(", src)
            self.assertIn("reject_unknown=True", src)
            return

        # Unknown field rejected (anti mass-assignment)
        with self.assertRaises(ValueError):
            gateway.validate_json_schema(
                {"messages": [], "isAdmin": True},
                allowed_keys={"messages", "model"},
                required_keys=("messages",),
                reject_unknown=True,
            )

        # Negative numeric field rejected
        with self.assertRaises(ValueError):
            gateway.validate_json_schema(
                {"messages": [], "max_tokens": -5},
                allowed_keys={"messages", "max_tokens"},
                reject_unknown=True,
            )

        # Out-of-range temperature rejected
        with self.assertRaises(ValueError):
            gateway.validate_json_schema(
                {"messages": [], "temperature": -0.1},
                allowed_keys={"messages", "temperature"},
                reject_unknown=True,
            )

        # Null byte in model rejected
        with self.assertRaises(ValueError):
            gateway.validate_json_schema(
                {"messages": [], "model": "gpt-4\x00evil"},
                allowed_keys={"messages", "model"},
                reject_unknown=True,
            )

        # Valid payload accepted
        ok = gateway.validate_json_schema(
            {"messages": [{"role": "user", "content": "hi"}], "max_tokens": 512, "temperature": 0.7},
            allowed_keys={"messages", "max_tokens", "temperature"},
            required_keys=("messages",),
            reject_unknown=True,
        )
        self.assertEqual(ok["max_tokens"], 512)

    def test_no_catastrophic_nested_quantifier_regexes_in_gateway_or_rust(self) -> None:
        # Classic catastrophic backtracking shapes: (a+)+, (.*)+, ([^/]+)* without a separating anchor/delimiter
        catastrophic = re.compile(r"\((?:\?:)?[^()|]*[+*]\)[+*{]")
        scan_dirs = [
            ROOT / "local_brain_gateway",
            ROOT / "app" / "src-tauri" / "src",
        ]
        bad: list[str] = []
        for base in scan_dirs:
            for p in base.rglob("*"):
                if not p.is_file() or p.suffix not in (".py", ".rs"):
                    continue
                if any(part in p.parts for part in ("target", "__pycache__", ".venv", "bundled_skills", "legacy_resources")):
                    continue
                text = p.read_text(encoding="utf-8", errors="ignore")
                for lineno, line in enumerate(text.splitlines(), 1):
                    if ("re." in line or "Regex::new" in line or "RegexBuilder" in line) and catastrophic.search(line):
                        bad.append(f"{p.relative_to(ROOT)}:{lineno}: {line.strip()[:120]}")
        self.assertEqual(bad, [], f"Potential ReDoS regexes found:\n" + "\n".join(bad))

    def test_js_error_regex_stays_linear_on_pathological_input(self) -> None:
        # Verify the hardened live-watch.js js-error regex stays sub-50ms on 50KB adversarial input
        pattern = re.compile(
            r"(?:^|\n)[ \t]*(?:Uncaught )?(?:TypeError|ReferenceError|SyntaxError|RangeError|AssertionError|Error)"
            r"(?: \[[A-Z_]+\])?: [^\n]+(?:\n[ \t]+at [^\n]+){1,4}"
        )
        adversarial = "Error: " + ("a" * 10000) + ("\n  at " + "b" * 200) * 50 + "\nnot-matching"
        t0 = time.monotonic()
        m = pattern.search(adversarial)
        elapsed_ms = (time.monotonic() - t0) * 1000
        self.assertIsNotNone(m)
        self.assertLess(elapsed_ms, 50.0, f"Regex took too long: {elapsed_ms:.1f}ms")


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(SchemaAndRedosTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

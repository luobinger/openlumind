"""Guard the Wave3 B/C frozen-frontend patches against each other on the pinned baseline.

B (context host) and C (browser scope) both edit the same packaged main-*.js during
prepare_dist. A track delivered and verified alone is not enough: if either patch
assumes it owns the bundle, the second application can silently drop the first
track's wiring. This test starts from the actual frontend-baseline.zip, applies the
security-gates hardening first (both Wave3 patches anchor on its eM executor), then
applies B and C in both orders and requires byte-identical, idempotent, parseable
output with every frozen anchor still present.
"""
import importlib.util
import subprocess
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
FRONTEND = ROOT / "design/archive/legacy-frontend-patch/patches"
BASELINE = ROOT / "design/archive/legacy-frontend-patch/frontend-baseline.zip"


def load(name):
    spec = importlib.util.spec_from_file_location(name, FRONTEND / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


security = load("patch_security_gates")
context = load("patch_context_wave3")
browser = load("patch_browser_wave3")


def pinned_bundle():
    with zipfile.ZipFile(BASELINE) as archive:
        sources = [archive.read(name).decode() for name in archive.namelist()
                   if "/main-" in name and name.endswith(".js")]
    return next(source for source in sources
                if security.RULES[0][1] in source and browser.OLD in source)


def hardened():
    source = security.patch(pinned_bundle())
    assert security.is_patched(source), "security gates patch did not apply"
    return source


REQUIRED = [
    # B: module import + host lifecycle wiring
    context.IMPORT,
    "window.__OPENLUMIND_CONTEXT_HEADERS__",
    "async function lnr(options){return __olContextHost().run(options,__olWave3LegacyRun);}",
    "await __olContextHost().prepare(",
    # C: conversation scope + explicit cookie read + token-carrying stop
    browser.SCOPE_BIND,
    browser.BOUND_NEW,
    browser.STOP_NEW,
]


def verify_output(source):
    for anchor in REQUIRED:
        assert anchor in source, f"missing frozen anchor: {anchor[:60]}"
    result = subprocess.run(["node", "--input-type=module", "--check"], input=source,
                            text=True, capture_output=True, timeout=120)
    assert result.returncode == 0, result.stderr[:2000]


class PatchCompositionTests(unittest.TestCase):
    def test_both_orders_match_and_reapply_is_idempotent(self):
        base = hardened()
        context_first = browser.patch(context.patch(base))
        browser_first = context.patch(browser.patch(base))
        self.assertEqual(context_first, browser_first)
        self.assertEqual(context.patch(browser.patch(context_first)), context_first)
        self.assertEqual(browser.patch(context.patch(browser_first)), browser_first)
        verify_output(context_first)

    def test_dropping_either_track_turns_the_guard_red(self):
        combined = browser.patch(context.patch(hardened()))
        verify_output(combined)
        for anchor in (context.IMPORT, browser.SCOPE_BIND):
            mutant = combined.replace(anchor, "", 1)
            self.assertNotEqual(mutant, combined)
            with self.assertRaises(AssertionError):
                verify_output(mutant)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(PatchCompositionTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f"{result.testsRun - len(result.errors) - len(result.failures)}/{result.testsRun} passed")
    raise SystemExit(not result.wasSuccessful())

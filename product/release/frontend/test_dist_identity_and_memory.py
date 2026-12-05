#!/usr/bin/env python3
"""Direct materialized-dist verification for OpenLumind identity boundary & 0.14.31 memory wiring.

Prevents the 'fixed in src/ but missing in shipped dist/' blind spot by inspecting
the actual prepared `product/app/dist/` bundle and `product/server/prompts/`.
"""
from __future__ import annotations

import glob
import os
import pathlib
import re
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
PRODUCT = HERE.parents[1]
DIST = pathlib.Path(os.environ.get("OPENLUMIND_DIST") or (PRODUCT / "app" / "dist"))
LIB_RS = PRODUCT / "app" / "src-tauri" / "src" / "lib.rs"
PROMPTS_V3 = PRODUCT / "server" / "prompts"

sys.path.insert(0, str(HERE))
import patch_brand_table  # noqa: E402


def _decode_main_dist_strings(dist_dir: pathlib.Path) -> tuple[str, set[str]]:
    mains = sorted(
        (pathlib.Path(p) for p in glob.glob(str(dist_dir / "assets" / "main-*.js"))),
        key=lambda p: p.stat().st_size,
        reverse=True,
    )
    if not mains:
        raise AssertionError(f"missing main-*.js in {dist_dir / 'assets'}")
    raw = mains[0].read_text(encoding="utf-8", errors="ignore")
    decoded: set[str] = set()
    for m in re.finditer(r"'([A-Za-z0-9+/=]{8,120})'", raw):
        try:
            decoded.add(patch_brand_table.decode(m.group(1)))
        except Exception:
            continue
    return raw, decoded


class DistIdentityAndMemoryTests(unittest.TestCase):
    def test_materialized_dist_wires_openlumind_user_paths_and_memory_ipcs(self) -> None:
        raw, decoded = _decode_main_dist_strings(DIST)
        # User settings path patch must be active in shipped dist
        self.assertIn("__olSettingsPath", raw, "shipped dist missing __olSettingsPath patch")
        self.assertNotIn(
            "settingsLabel:_0xcc02a='~/.mrdayone/settings.json'",
            raw,
            "shipped dist still exposes ~/.mrdayone/settings.json label",
        )
        # 0.14.31 memory IPCs invoked by shipped dist must all be present in dist AND lib.rs
        lib_rs = LIB_RS.read_text(encoding="utf-8")
        m = re.search(r"tauri::generate_handler!\[(.*?)\]", lib_rs, re.S)
        self.assertIsNotNone(m)
        handlers = {
            line.split("//", 1)[0].strip().rstrip(",").split("::")[-1].strip()
            for line in m.group(1).splitlines()
            if line.split("//", 1)[0].strip().rstrip(",")
        }
        for cmd in (
            "personal_memory_dir",
            "auto_memory_dir",
            "model_records_place_memories",
            "path_mtimes",
            "session_memory_read",
            "session_memory_write",
            "session_memory_delete",
        ):
            self.assertIn(cmd, decoded | {cmd if cmd in raw else ""}, f"{cmd} not found in dist")
            self.assertIn(cmd, handlers, f"{cmd} missing from Rust generate_handler![]")

    def test_v3_prompts_establish_openlumind_identity_not_mrdayone(self) -> None:
        # Check core prompt text files bundled into openlumind-brain do not claim Mr. Day One identity
        core_files = sorted(PROMPTS_V3.glob("*.txt"))
        self.assertTrue(core_files, "missing product/server/prompts/*.txt")
        leaked = []
        for p in core_files:
            txt = p.read_text(encoding="utf-8", errors="ignore")
            if re.search(r"(?:You are|你是)\s+Mr\.?\s*Day\s*One", txt, re.I):
                leaked.append(p.name)
        self.assertEqual(leaked, [], f"Prompt files claim Mr. Day One identity: {leaked}")


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(DistIdentityAndMemoryTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

#!/usr/bin/env python3
"""Guard: verify shipped 0.14.31 frontend IPC commands are registered in Rust lib.rs.

Why this exists:
  In 2026-12-04 (`secret_vault_*`) and 2026-12-05 (`conversation_session_delete`,
  `conversation_deleted_sessions`), user-facing buttons failed with "Command ... not found"
  because the pinned 0.14.31 frontend bundle invoked Tauri commands that were missing from
  `product/app/src-tauri/src/lib.rs::generate_handler![]`.

How it works:
  1. Parses `generate_handler![]` in `product/app/src-tauri/src/lib.rs`.
  2. Extracts candidate IPC command identifiers from `product/app/dist/assets/*.js`,
     decoding both plain string literals and the custom-base64 obfuscator table in
     `main-*.js` (using `patch_brand_table.decode`).
  3. Fails on ANY unregistered command in the guarded families unless explicitly
     accounted for in `KNOWN_UNIMPLEMENTED_01431`, and fails if any allowlisted
     command has since been implemented (preventing stale exceptions).
  4. Runs an in-memory mutation test confirming that dropping registered commands
     (`conversation_session_delete`, `secret_vault_set`) turns the guard red.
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

sys.path.insert(0, str(HERE))
import patch_brand_table  # noqa: E402

GUARDED_PREFIXES = (
    "conversation_",
    "secret_vault_",
    "file_history_",
    "session_memory_",
    "session_registry_",
)
_CMD_RE = re.compile(r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$")

# 0.14.31 frontend commands explicitly audited on 2026-12-05 as not yet implemented
# in Rust. Each call site in the bundle is isolated behind try/catch or belongs to
# deferred multi-window / history features. Implementing any command below requires
# removing it from this dict (enforced by test_no_stale_allowlist_entries).
KNOWN_UNIMPLEMENTED_01431 = {
    "conversation_session_fork": "deferred 0.14.31 fork feature",
    "conversation_transcript_append_batch": "deferred 0.14.31 batch append optimization",
    "conversation_window_forget": "deferred 0.14.31 multi-window snapshot management",
    "conversation_window_snapshot_load": "deferred 0.14.31 multi-window snapshot management",
    "conversation_window_snapshot_save": "deferred 0.14.31 multi-window snapshot management",
    "conversation_windows_release": "deferred 0.14.31 multi-window snapshot management",
    "file_history_read": "deferred 0.14.31 file history timeline",
    "file_history_remove": "isolated try/catch in deleteSessions; deferred file history",
    "file_history_write": "deferred 0.14.31 file history timeline",
    "session_memory_delete": "isolated try/catch in deleteSessions; deferred session memory",
    "session_memory_read": "deferred 0.14.31 session memory",
    "session_memory_write": "deferred 0.14.31 session memory",
    "session_registry_awake": "deferred 0.14.31 multi-window session registry",
    "session_registry_beat": "deferred 0.14.31 multi-window session registry",
    "session_registry_list": "deferred 0.14.31 multi-window session registry",
    "session_registry_put": "deferred 0.14.31 multi-window session registry",
    "session_registry_remove": "deferred 0.14.31 multi-window session registry",
}


def parse_rust_handlers(lib_rs_text: str) -> set[str]:
    match = re.search(r"tauri::generate_handler!\[(.*?)\]", lib_rs_text, re.S)
    if not match:
        raise AssertionError("tauri::generate_handler![] not found in lib.rs")
    handlers: set[str] = set()
    for line in match.group(1).splitlines():
        cleaned = line.split("//", 1)[0].strip().rstrip(",")
        if cleaned:
            handlers.add(cleaned.split("::")[-1].strip())
    return handlers


def extract_dist_commands(dist_dir: pathlib.Path) -> set[str]:
    assets = dist_dir / "assets"
    if not assets.is_dir():
        raise AssertionError(f"missing dist assets dir: {assets}")
    found: set[str] = set()
    for path_str in sorted(glob.glob(str(assets / "*.js"))):
        path = pathlib.Path(path_str)
        text = path.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r'["\'`]([a-z][a-z0-9_]{3,64})["\'`]', text):
            cand = m.group(1)
            if _CMD_RE.match(cand) and cand.startswith(GUARDED_PREFIXES):
                found.add(cand)
        if path.name.startswith("main-"):
            for m in re.finditer(r"'([A-Za-z0-9+/=]{8,120})'", text):
                try:
                    cand = patch_brand_table.decode(m.group(1))
                except Exception:
                    continue
                if _CMD_RE.match(cand) and cand.startswith(GUARDED_PREFIXES):
                    found.add(cand)
    return found


def find_parity_gaps(dist_cmds: set[str], handlers: set[str]) -> tuple[list[str], list[str]]:
    unexpected_missing = sorted((dist_cmds - handlers) - set(KNOWN_UNIMPLEMENTED_01431))
    stale_allowlist = sorted(set(KNOWN_UNIMPLEMENTED_01431) & handlers)
    return unexpected_missing, stale_allowlist


class IpcCommandParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.handlers = parse_rust_handlers(LIB_RS.read_text(encoding="utf-8"))
        cls.dist_cmds = extract_dist_commands(DIST)

    def test_dist_contains_expected_critical_commands(self) -> None:
        for cmd in (
            "conversation_session_delete",
            "conversation_deleted_sessions",
            "secret_vault_set",
            "secret_vault_list",
        ):
            self.assertIn(cmd, self.dist_cmds, f"extractor missed {cmd} from dist")
            self.assertIn(cmd, self.handlers, f"{cmd} missing from lib.rs generate_handler!")

    def test_no_unexpected_unregistered_commands(self) -> None:
        unexpected, _ = find_parity_gaps(self.dist_cmds, self.handlers)
        self.assertEqual(
            unexpected,
            [],
            f"Shipped dist invokes unregistered Rust IPC command(s): {unexpected}",
        )

    def test_no_stale_allowlist_entries(self) -> None:
        _, stale = find_parity_gaps(self.dist_cmds, self.handlers)
        self.assertEqual(
            stale,
            [],
            f"Commands now implemented in lib.rs must be removed from KNOWN_UNIMPLEMENTED_01431: {stale}",
        )

    def test_mutation_dropping_registered_command_is_caught(self) -> None:
        for critical in ("conversation_session_delete", "secret_vault_set"):
            mutated = set(self.handlers) - {critical}
            unexpected, _ = find_parity_gaps(self.dist_cmds, mutated)
            self.assertIn(critical, unexpected, f"mutation removing {critical} survived!")


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(IpcCommandParityTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

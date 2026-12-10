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
    "personal_memory_",
    "auto_memory_",
    "model_records_place_",
    "path_mtimes",
    "core_zone_",
    "sandbox_available",
    "term_adopt",
    "term_attach",
    "term_cwd",
    "term_flow",
    "term_foreground_ids",
    "term_retag",
    "term_revive_take",
    "shell_capabilities",
    "task_cancel_stale_captures",
    "git_worktree_",
    "git_toplevel",
    "git_stage_paths",
    "git_commit_paths",
    "git_fetch_incoming",
    "git_archaeology",
    "git_kept_worktrees",
    "trash_path",
    "restore_trashed",
    "find_files_scan",
    "grant_read_path",
    "text_file_encoding",
    "clipboard_file_paths",
    "local_port_in_use",
    "local_crypto_key_lost",
    "confidential_set_mode",
    "confidential_set_company_hosts",
    "confidential_verify",
    "lsp_server_status",
    "lsp_install",
    "ssh_config_read",
    "ssh_key_files",
    "ssh_open",
    "ssh_probe",
    "ssh_secret_",
    "login_fill_",
    "login_mailbox_",
    "login_vault_",
    "browser_mirror_",
    "browser_firefox_",
    "browser_safari_",
    "browser_set_blocked_sites",
    "browser_permissions",
    "browser_close_session",
    "browser_pane_tabs",
    "browser_user_act",
    "browser_study_page",
    "deep_link_",
    "gateway_route",
    "open_privacy_settings",
    "teach_self_pid",
    "system_installed_apps",
    "system_run_applescript",
    "skills_fetch_file",
    "mdo_pack",
    "mdo_unpack",
    "software_inventory",
    "run_ffmpeg",
    "transform_image",
    "static_site_open",
    "test_report_open",
    "allow_media_preview",
    "avatar_cache_",
    "deck_print_pdf",
    "deck_snapshot_png",
    "design_export_png",
    "assembly_frame_capture",
    "office_preview",
    "webview_snapshot",
    "workflow_frame_",
    "visualize_frame_",
    "hide_main_window",
    "music_now",
    "photo_search",
    "rea_",
)

# Non-IPC string literals in main.js that share a guarded prefix.
NON_IPC_STRINGS = frozenset({
    "lsp_install_prompted_v2",
})
_CMD_RE = re.compile(r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$")

# 0.14.31 frontend commands explicitly audited as not yet implemented in Rust.
# All 17 originally audited commands (session_memory_*, file_history_*,
# conversation_session_fork / transcript_append_batch / window_*, and
# session_registry_*) are now implemented and registered in lib.rs.
KNOWN_UNIMPLEMENTED_01431: dict[str, str] = {}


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
    return found - NON_IPC_STRINGS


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
            "conversation_session_fork",
            "conversation_deleted_sessions",
            "conversation_transcript_append_batch",
            "conversation_window_snapshot_save",
            "conversation_window_snapshot_load",
            "conversation_window_forget",
            "conversation_windows_release",
            "session_registry_put",
            "session_registry_beat",
            "session_registry_remove",
            "session_registry_list",
            "session_registry_awake",
            "secret_vault_set",
            "secret_vault_list",
            "session_memory_read",
            "session_memory_write",
            "session_memory_delete",
            "personal_memory_dir",
            "auto_memory_dir",
            "model_records_place_memories",
            "path_mtimes",
            "core_zone_realpath",
            "core_zone_sync",
            "core_zone_absorb",
            "sandbox_available",
            "file_history_read",
            "file_history_write",
            "file_history_remove",
            "visualize_frame_reset",
            "visualize_frame_open",
            "visualize_frame_close",
            "hide_main_window",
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
        for critical in (
            "conversation_session_delete",
            "conversation_session_fork",
            "session_registry_put",
            "secret_vault_set",
            "personal_memory_dir",
            "auto_memory_dir",
            "path_mtimes",
            "core_zone_sync",
            "sandbox_available",
            "visualize_frame_open",
            "hide_main_window",
        ):
            mutated = set(self.handlers) - {critical}
            unexpected, _ = find_parity_gaps(self.dist_cmds, mutated)
            self.assertIn(critical, unexpected, f"mutation removing {critical} survived!")


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(IpcCommandParityTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

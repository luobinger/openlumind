#!/usr/bin/env python3
"""Guard: verify shipped 0.14.32 frontend IPC commands are governed against Rust lib.rs.

Why this exists:
  In 2026-12-04 (`secret_vault_*`) and 2026-12-05 (`conversation_session_delete`,
  `conversation_deleted_sessions`), user-facing buttons failed with "Command ... not found"
  because the pinned frontend bundle invoked Tauri commands missing from
  `product/app/src-tauri/src/lib.rs::generate_handler![]`.

How it works:
  1. Parses `generate_handler![]` in `product/app/src-tauri/src/lib.rs`.
  2. Extracts candidate IPC command identifiers across `product/app/dist/assets/*.js`
     (both `main-*.js` chunks in 0.14.32), decoding plain string literals and the
     custom-base64 obfuscator table (using `patch_brand_table.decode`).
  3. Enforces 3-tier 0.14.32 IPC governance:
     - Tier 1 (implemented in lib.rs): must be extracted from dist and registered.
     - Tier 2 (`TIER2_DEFERRED_B2`) & Tier 3 (`TIER3_COMMERCIAL_OR_UNCHOSEN`):
       explicitly documented in `KNOWN_UNIMPLEMENTED_01432`; unregistered commands
       outside that allowlist fail, and any newly implemented command in lib.rs that
       remains allowlisted fails `test_no_stale_allowlist_entries`.
  4. Runs an in-memory mutation test confirming that dropping registered commands
     (including Tier-1 commands) turns the guard red.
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
    "term_output_spool",
    "local_models_discover",
    "plugin_user_config_",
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
    # 0.14.32 Tier 1 (implemented in B1)
    "ui_geo_country",
    "ui_language_",
    "disk_free",
    "crash_log_since",
    "self_integrity_status",
    "ensure_and_register_workspace_root",
    "codebase_health_scan",
    "setup_bundle_",
    "office_addin_status",
    "prepare_update_install",
    # 0.14.32 Tier 2 & Tier 3 (governed in KNOWN_UNIMPLEMENTED_01432)
    "agent_github_",
    "agent_mail_",
    "agent_wallet_",
    "align_sprite_sheet",
    "app_shield_",
    "binary_sig_engine_cmd",
    "capture_replay_cmd",
    "cyber_defense_",
    "dissect_ui_skin_sheet",
    "ensure_capture_tool",
    "frida_probe_cmd",
    "frida_rpc_cmd",
    "lan_fetch",
    "lan_offer",
    "native_mem_engine_cmd",
    "oob_client_cmd",
    "product_armor_apply",
    "project_sync_",
    "proto_",
    "proxy_set_rules",
    "proxy_ws_send",
    "relay_topup_",
    "sandbox_vm_",
    "ssl_tap_",
    "wol_send",
)

# Non-IPC string literals in main.js that share a guarded prefix.
NON_IPC_STRINGS = frozenset({
    "lsp_install_prompted_v2",
    "rea_disabled",
})
_CMD_RE = re.compile(r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$")

# 0.14.32 Tier 2 (deferred to Phase B2)
TIER2_DEFERRED_B2: dict[str, str] = {
    "agent_github_check": "B2: GitHub integration polling bridge",
    "agent_github_notifications": "B2: GitHub notification poller",
    "agent_mail_check": "B2: agent mail inbox poll",
    "agent_mail_fetch": "B2: agent mail message fetch",
    "agent_mail_send": "B2: agent mail outbound send",
    "align_sprite_sheet": "B2: media sprite-sheet frame aligner",
    "dissect_ui_skin_sheet": "B2: media UI skin sheet dissector",
    "cyber_defense_triage_cmd": "B2: security alert triage bridge",
    "ensure_capture_tool": "B2: capture CLI tool provisioner",
    "proxy_set_rules": "B2: MITM proxy rewrite rule setter",
    "proxy_ws_send": "B2: MITM proxy WebSocket frame injector",
}

# 0.14.32 Tier 3 (mdo commercial / heavy unchosen modules)
TIER3_COMMERCIAL_OR_UNCHOSEN: dict[str, str] = {
    "agent_wallet_backup": "Tier3: commercial agent wallet module (not enabled in OpenLumind)",
    "agent_wallet_pay": "Tier3: commercial agent wallet payment",
    "agent_wallet_policy": "Tier3: commercial agent wallet policy reader",
    "agent_wallet_set_policy": "Tier3: commercial agent wallet policy writer",
    "agent_wallet_sign": "Tier3: commercial agent wallet signer",
    "agent_wallet_tx_status": "Tier3: commercial agent wallet tx query",
    "app_shield_audit_artifact": "Tier3: commercial app shield binary auditor",
    "app_shield_license": "Tier3: commercial app shield licensing",
    "product_armor_apply": "Tier3: commercial release binary armor mutator",
    "binary_sig_engine_cmd": "Tier3: reverse-engineering native signature engine",
    "capture_replay_cmd": "Tier3: heavy traffic replay engine",
    "frida_probe_cmd": "Tier3: dynamic Frida instrumentation probe",
    "frida_rpc_cmd": "Tier3: dynamic Frida instrumentation RPC bridge",
    "native_mem_engine_cmd": "Tier3: native process memory inspector engine",
    "oob_client_cmd": "Tier3: out-of-band callback listener module",
    "lan_fetch": "Tier3: commercial LAN peer asset pull",
    "lan_offer": "Tier3: commercial LAN peer asset offer",
    "wol_send": "Tier3: Wake-on-LAN packet emitter",
    "project_sync_collect": "Tier3: cloud project sync archive collector",
    "project_sync_describe": "Tier3: cloud project sync descriptor",
    "project_sync_pull": "Tier3: cloud project sync pull",
    "project_sync_push": "Tier3: cloud project sync push",
    "proto_diff_flows": "Tier3: binary protocol flow diff engine",
    "proto_dissect_payload": "Tier3: binary protocol payload dissector",
    "proto_mutate_payload": "Tier3: binary protocol fuzz mutator",
    "relay_topup_finish": "Tier3: commercial relay topup completion callback",
    "relay_topup_open": "Tier3: commercial relay topup checkout launcher",
    "sandbox_vm_acquire": "Tier3: isolated disposable VM provisioner",
    "sandbox_vm_exec": "Tier3: isolated disposable VM command exec",
    "sandbox_vm_probe": "Tier3: isolated disposable VM status probe",
    "sandbox_vm_release": "Tier3: isolated disposable VM tear-down",
    "sandbox_vm_screenshot": "Tier3: isolated disposable VM framebuffer grab",
    "sandbox_vm_sweep": "Tier3: isolated disposable VM reaper",
    "sandbox_vm_touch": "Tier3: isolated disposable VM lease touch",
    "ssl_tap_start": "Tier3: TLS keylog / SSL tap injector start",
    "ssl_tap_stop": "Tier3: TLS keylog / SSL tap injector stop",
}

KNOWN_UNIMPLEMENTED_01432: dict[str, str] = {
    **TIER2_DEFERRED_B2,
    **TIER3_COMMERCIAL_OR_UNCHOSEN,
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
    return found - NON_IPC_STRINGS


def find_parity_gaps(dist_cmds: set[str], handlers: set[str]) -> tuple[list[str], list[str]]:
    unexpected_missing = sorted((dist_cmds - handlers) - set(KNOWN_UNIMPLEMENTED_01432))
    stale_allowlist = sorted(set(KNOWN_UNIMPLEMENTED_01432) & handlers)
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
            "login_vault_list",
            "login_vault_forget",
            "login_mailbox_forget",
            "ui_geo_country",
            "ui_language_read",
            "ui_language_save",
            "disk_free",
            "crash_log_since",
            "self_integrity_status",
            "ensure_and_register_workspace_root",
            "codebase_health_scan",
            "setup_bundle_export",
            "setup_bundle_import",
            "office_addin_status",
            "prepare_update_install",
            "local_models_discover",
            "plugin_user_config_read",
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

    def test_wave2_terminal_and_model_commands_are_registered(self) -> None:
        for command in ("term_output_spool", "shell_capabilities", "local_models_discover"):
            self.assertIn(command, self.handlers)

    def test_no_stale_allowlist_entries(self) -> None:
        self.assertEqual(
            set(TIER2_DEFERRED_B2) & set(TIER3_COMMERCIAL_OR_UNCHOSEN),
            set(),
            "Tier 2 and Tier 3 IPC allowlists must not overlap",
        )
        dead_entries = sorted(set(KNOWN_UNIMPLEMENTED_01432) - self.dist_cmds)
        self.assertEqual(
            dead_entries,
            [],
            f"Allowlisted commands no longer present in 0.14.32 dist: {dead_entries}",
        )
        _, stale = find_parity_gaps(self.dist_cmds, self.handlers)
        self.assertEqual(
            stale,
            [],
            f"Commands now implemented in lib.rs must be removed from KNOWN_UNIMPLEMENTED_01432: {stale}",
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
            "login_vault_list",
            "ui_language_read",
            "ensure_and_register_workspace_root",
            "disk_free",
            "local_models_discover",
            "plugin_user_config_read",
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

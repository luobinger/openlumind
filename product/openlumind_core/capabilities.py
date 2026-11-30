# DEPRECATED: 本文件是 95%% 里程碑时代的手维护口径（V3=3/V2=122），与后来严格核算冲突。
# 覆盖矩阵请用 product/openlumind_core/recount.py（从证据推级别，可复算、有守卫）。
"""OpenLumind capability registry — track replication coverage vs official (0.14.31).

Status levels: V3 end-to-end, V2 behavioral, V1 static, V0 identity, None = not started.
This is the spine for "完整复刻与本地化替代": every official module is tracked and
mapped to our local implementation (recon/ or openlumind_core/).
"""
from __future__ import annotations
import os

HERE = os.path.dirname(os.path.abspath(__file__))
APP_SRC = os.path.normpath(os.path.join(HERE, "..", "app", "src-tauri", "src"))

def present_in_app():
    try:
        return {f[:-3] for f in os.listdir(APP_SRC) if f.endswith(".rs")}
    except OSError:
        return set()

PRESENT_IN_APP = present_in_app()

# Modules we've reconstructed (by highest level reached).
V3 = {"local_crypto", "mse", "protocol"}
V2 = {
    # client/browser/tool behavior
    "browser", "browser_ext", "browser_bridge", "browser_user_cdp", "browser_relay",
    "browser_human", "browser_watch", "browser_mirror", "browser_upload", "browser_pane",
    "handoff", "tabular", "stream_draft", "repos", "secret_vault", "proxy", "net", "git",
    "archive", "office_xlsx", "capture", "db", "human_input",
    # sysinfo / storage / io
    "machine_status", "disk_space", "fd_limit", "keep_awake", "store_heal", "crash_log",
    "clipboard_files", "static_site", "avatar_cache", "text_encoding", "session_registry",
    "term_tree", "app_icons", "image_region", "pixel_grid", "old_copies", "body_delta",
    "toolchains", "traffic_lights", "doc_text", "project_sync", "lan_transfer", "ui_diff",
    "model_records", "setup_sync", "tee", "live_coalesce", "chat_replay", "chat_mirror",
    "vision_shrink", "update_prepare", "login_codes", "core_zone", "async_start",
    "shell_snapshot", "proxy_windows", "mac_quit", "photo_search", "window_geometry",
    "image_fit", "app_run",
    "image_clipboard",
    "accessibility","automation","extensions","files","game_assets","image_location",
    "knowledge","lib","lint","local_discovery","location","process_util","public_data",
    "sandbox","sysctl","tasks","terminal","web_scaffold","ui_clone",
    "account_inventory","assembly_frame","computer_lock","deep_links","firefox_bidi",
    "gateway_route","safari","ui_language","mcp","conversation_store","ai",
    "agent_github",
    "agent_mail",
    "agent_pay",
    "agent_wallet",
    "bundled_mcp",
    "bundled_skills",
    "chat_dialect",
    "debug",
    "deck_pdf",
    "game",
    "git_remote",
    "login_vault",
    "lsp",
    "lsp_install",
    "mcp_oauth",
    "media_tools",
    "mid_system",
    "mobile",
    "mobile_album",
    "mobile_helper",
    "mobile_ios",
    "music",
    "new_window",
    "office_addin_install",
    "office_preview",
    "ssh",
    "upstream_shape",
    "watcher",
    "web_process",
    "webview_snapshot",
}
V1 = {
    "mid_system", "chat_dialect", "upstream_shape", "ssh", "mcp", "bundled_mcp", "mcp_oauth",
    "mobile", "mobile_ios", "mobile_album", "mobile_helper", "office_addin_install",
    "office_preview", "deck_pdf", "git_remote", "login_vault", "bundled_skills",
    "lsp_install", "music", "web_process", "webview_snapshot", "new_window", "media_tools",
    "computer_lock", "deep_links", "ui_language", "assembly_frame", "gateway_route",
    "account_inventory", "agent_github", "agent_mail", "agent_pay", "agent_wallet", "safari", "firefox_bidi",
}


def status_of(module: str) -> str:
    if module in V3:
        return "V3"
    if module in V2:
        return "V2"
    if module in V1:
        return "V1"
    if module in PRESENT_IN_APP:
        return "V1"   # source present in the v0.14.7 base app
    return "V0"


def official_modules():
    p = os.path.join(HERE, "official_modules.txt")
    if not os.path.exists(p):
        return []
    return [ln.strip() for ln in open(p) if ln.strip()]


def coverage():
    mods = official_modules()
    counts = {"V3": 0, "V2": 0, "V1": 0, "V0": 0}
    for m in mods:
        counts[status_of(m)] += 1
    counts["total"] = len(mods)
    return counts


if __name__ == "__main__":
    print(coverage())

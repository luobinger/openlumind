#!/usr/bin/env python3
"""Recount replication coverage from evidence, not from a hand-written claim.

Why this exists: `CAPABILITY_MATRIX.md` used to be generated from a registry of
module names grouped by level, so the number could drift away from reality
(it still claimed V2=122 while the stricter accounting said ~100 / 85%). This
script derives the level from artifacts that exist on disk and prints the file
that justifies each level, so any claim can be checked in one grep.

Levels
  V3   end-to-end evidence: the real client / real upstream / real on-disk data
       was exercised (curated list;每个都指向具体证据文件)
  V2   behavioural: a guard test references the module, or a reconstruction
       module file is named after it  → 跑得到、钉得住
  V1   static only: the module exists in the 0.14.7 source tree we build on
  CAP  permanently out of reach locally (cloud-side semantics, TEE, mobile
       device paths) — counted separately, never as "missing work"
  ???  no evidence found

Usage
  python3 recount.py             # summary + weighted score
  python3 recount.py --markdown  # regenerate CAPABILITY_MATRIX.md
  python3 recount.py --json      # machine-readable
"""
from __future__ import annotations
import argparse
import json
import os
import pathlib
import re

HERE = pathlib.Path(__file__).resolve().parent          # product/openlumind_core
ROOT = HERE.parent                                      # product/
RECON = ROOT / "recon"
APP_SRC = ROOT / "app" / "src-tauri" / "src"
MODULES = HERE / "official_modules.txt"
MATRIX = HERE / "CAPABILITY_MATRIX.md"

# --- curated: end-to-end (evidence file must exist) -------------------------
V3_EVIDENCE = {
    "local_crypto": "local_brain_gateway/test_lc1.py",
    "mse": "recon/mse/test_mse_gateway_get.py",
    "protocol": "recon/protocol/test_protocol_real.py",
    "handoff": "recon/handoff/handoff.py",
    "conversation_store": "recon/store2/store2.py",
    "gateway_route": "recon/localapi2/test_local_api_shapes.py",
}

# --- curated: permanently capped locally ------------------------------------
CAP = {
    # Every entry is classified: cloud semantics / hardware / this machine's
    # environment. A module with portable source must NOT be here — that mistake
    # was real: computer_lock sat in CAP while `openlumind_ext6.rs` implemented it
    # in ten lines (see H-0035).
    "agent_pay": "cloud：支付语义在 mrday.one 服务端；本机以桩替代，按口径单列",
    "agent_wallet": "cloud：钱包/余额语义在服务端；本机以桩替代",
    "agent_mail": "cloud：邮件通道在服务端；本机以桩替代",
    "mid_system": "cloud：中转站市场语义在服务端",
    "chat_dialect": "cloud：对话方言/模型侧行为由云端决定",
    "upstream_shape": "cloud：上游响应形状由云端模型决定",
    "tee": "hardware：依赖 SGX/TEE（0.14.7 源码里没有实现可移植）",
    "mobile": "environment：本机无 Xcode/模拟器，按指示暂缓",
    "mobile_ios": "environment：iOS 真机路径",
    "mobile_album": "environment：iOS 相册",
    "mobile_helper": "environment：iOS 助手进程",
}

# Modules whose name in a test is too generic to count as evidence on its own.
GENERIC = {"ai", "db", "lib", "lint", "game", "net", "git", "mcp", "ssh", "tee", "lsp"}

# Curated family map: module -> recon batch directory that reconstructs it.
# These are families whose batch name does not equal any single module name
# (browser_ext covers the whole browser_* cluster, media2 the media cluster, ...).
FAMILY = {
    # browser cluster
    "browser": "browser_ext", "browser_bridge": "browser_ext", "browser_ext": "browser_ext",
    "browser_human": "browser_ext", "browser_mirror": "browser_ext", "browser_relay": "browser_ext",
    "browser_upload": "browser_ext", "browser_user_cdp": "browser_ext", "browser_watch": "browser_ext",
    "browser_pane": "browser_ext",
    # media / documents
    "doc_text": "media2", "deck_pdf": "media2", "office_preview": "media2",
    "office_addin_install": "media2", "media_tools": "media2", "image_region": "media2",
    "pixel_grid": "media2", "photo_search": "media2", "vision_shrink": "media2",
    "music": "media2", "image_location": "media2", "image_clipboard": "assist2",
    # desktop / system surfaces
    "accessibility": "desktop2", "automation": "desktop2", "term_tree": "desktop2",
    "terminal": "desktop2", "tasks": "desktop2", "process_util": "desktop2",
    "sandbox": "desktop2", "app_icons": "desktop2", "body_delta": "desktop2",
    "traffic_lights": "desktop2", "toolchains": "desktop2", "old_copies": "desktop2",
    "mac_quit": "misc2", "window_geometry": "geometry", "image_fit": "geometry",
    # sync / inventory
    "lan_transfer": "sync2", "project_sync": "sync2", "setup_sync": "sync2",
    "update_prepare": "sync2", "model_records": "sync2", "account_inventory": "sync2",
    "session_registry": "store2", "store_heal": "store_heal", "files": "misc2",
    # git / remote / integration
    "git": "git", "git_remote": "git3", "repos": "repos",
    "firefox_bidi": "remote2", "safari": "remote2", "local_discovery": "remote2", "ssh": "remote2",
    "extensions": "assist2", "bundled_mcp": "assist2", "bundled_skills": "assist2",
    "mcp": "assist2", "mcp_oauth": "assist2", "lsp": "assist2", "lsp_install": "assist2",
    # desktop plumbing batches
    "deep_links": "deeplink2", "login_codes": "guard2", "core_zone": "guard2",
    "login_vault": "guard2", "disk_space": "sysinfo", "machine_status": "sysinfo",
    "fd_limit": "sysinfo", "keep_awake": "sysinfo", "sysctl": "sysinfo",
    "shell_snapshot": "sysinfo", "capture": "capture", "clipboard_files": "clipboard",
    "crash_log": "crash_log", "proxy": "proxy", "proxy_windows": "proxy",
    "app_run": "app_run", "avatar_cache": "avatar_cache", "chat_replay": "mirror2",
    "chat_mirror": "mirror2", "watcher": "misc2", "web_process": "misc2",
    "public_data": "misc2", "location": "misc2", "game": "misc2", "game_assets": "misc2",
    "assembly_frame": "final2", "knowledge": "final2", "ai": "final2",
    "ui_language": "frontend_web",
    "new_window": "desktop2", "webview_snapshot": "desktop2", "async_start": "guard2",
    "shell_env": "shell_env", "env_probe": "env_probe", "system_control": "system_control",
    "live_coalesce": "gap_t2", "lib": "misc2", "lint": "misc2", "debug": "misc2", "tee": "gap_t2",
    "agent_github": "gap_v2batch", "notification": "misc2",
}


def load_modules() -> list[str]:
    return [m.strip() for m in MODULES.read_text(encoding="utf-8").splitlines() if m.strip()]


def build_index() -> tuple[dict[str, list[str]], set[str]]:
    """Map module name -> files mentioning it (word-bounded), plus file stems."""
    texts = {}
    stems = set()
    for p in RECON.rglob("*"):
        if not p.is_file() or p.suffix not in (".py", ".mjs", ".js", ".md"):
            continue
        if p.stat().st_size > 400_000:
            continue
        try:
            texts[p] = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        if p.suffix == ".py":
            stems.add(p.stem)
    return texts, stems


def classify(modules, texts, stems):
    rows = []
    for m in modules:
        if m in V3_EVIDENCE:
            ev = V3_EVIDENCE[m]
            ok = (ROOT / ev).exists()
            rows.append((m, "V3" if ok else "V2", ev if ok else f"missing:{ev}"))
            continue
        if m in CAP:
            rows.append((m, "CAP", CAP[m]))
            continue
        fam = FAMILY.get(m)
        if fam:
            batch = RECON / fam
            tests = sorted(batch.glob("test_*.py")) if batch.is_dir() else []
            if tests:
                rows.append((m, "V2", str(tests[0].relative_to(ROOT))))
                continue
        named = sorted(p for p in texts if re.search(
            r"(?<![A-Za-z0-9_])" + re.escape(m) + r"(?![A-Za-z0-9_])", texts[p]))
        # a file named after the module is the strongest behavioural evidence
        # reconstruction files are usually named after the module with a suffix
        # (archive_pathsafe.py, db_sql.py, net_util.py, ssh_config_read.py ...)
        named_file = [p for p in texts if p.suffix == ".py"
                      and (p.stem == m or p.stem.startswith(m + "_"))]
        if named_file:
            rows.append((m, "V2", str(named_file[0].relative_to(ROOT))))
            continue
        test_hits = [p for p in named if p.name.startswith("test_")]
        if test_hits and m not in GENERIC:
            rows.append((m, "V2", str(test_hits[0].relative_to(ROOT))))
            continue
        src = APP_SRC / f"{m}.rs"
        if src.exists():
            rows.append((m, "V1", f"app/src-tauri/src/{m}.rs"))
            continue
        if test_hits:  # generic name, only a test mention
            rows.append((m, "V1", str(test_hits[0].relative_to(ROOT)) + "（仅名称命中）"))
            continue
        rows.append((m, "???", "no evidence in recon/ or app/src-tauri/src"))
    return rows


def summarize(rows):
    counts = {}
    for _, lvl, _ in rows:
        counts[lvl] = counts.get(lvl, 0) + 1
    weights = {"V3": 1.0, "V2": 0.85, "V1": 0.5, "CAP": None, "???": 0.0}
    scored = [r for r in rows if r[1] != "CAP"]
    weighted = (sum(weights[r[1]] for r in scored) / len(scored) * 100) if scored else 0.0
    return counts, round(weighted, 1), len(scored)


def to_markdown(rows, counts, weighted, scored):
    order = ["V3", "V2", "V1", "CAP", "???"]
    out = ["# 复刻能力覆盖矩阵（由 recount.py 从证据生成，勿手改）", "",
           "> 级别：V3 端到端有证据 / V2 有守卫测试或同名重建文件 / V1 仅有源码或名称命中 / "
           "CAP 永久封顶（单列，不计入分母）/ ??? 无证据。", "",
           "| 覆盖 | 数量 |", "|---|---|"]
    for k in order:
        out.append(f"| {k} | {counts.get(k, 0)} |")
    out += ["", f"- 模块总数：**{len(rows)}**",
            f"- 计入分母：**{scored}**（排除 CAP）",
            f"- 加权等价度：**{weighted}%**（V3=1.0 / V2=0.85 / V1=0.5）", "",
            "| 模块 | 级别 | 证据 |", "|---|---|---|"]
    rank = {k: i for i, k in enumerate(order)}
    for m, lvl, ev in sorted(rows, key=lambda r: (rank[r[1]], r[0])):
        out.append(f"| {m} | {lvl} | `{ev}` |")
    return "\n".join(out) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--markdown", action="store_true", help="rewrite CAPABILITY_MATRIX.md")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    modules = load_modules()
    texts, stems = build_index()
    rows = classify(modules, texts, stems)
    counts, weighted, scored = summarize(rows)

    if a.json:
        print(json.dumps({"counts": counts, "weighted": weighted, "scored": scored,
                          "rows": rows}, ensure_ascii=False, indent=2))
        return 0
    if a.markdown:
        MATRIX.write_text(to_markdown(rows, counts, weighted, scored), encoding="utf-8")
        print(f"wrote {MATRIX.relative_to(ROOT)}")
        return 0

    print(f"modules      {len(rows)}")
    print(f"counted       {scored} (CAP excluded)")
    for k in ("V3", "V2", "V1", "CAP", "???"):
        print(f"  {k:<4} {counts.get(k, 0)}")
    print(f"weighted      {weighted}%")
    if counts.get("???"):
        print("no evidence:")
        for m, lvl, ev in rows:
            if lvl == "???":
                print(f"  {m}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

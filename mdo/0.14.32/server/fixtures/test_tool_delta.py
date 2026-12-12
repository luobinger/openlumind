#!/usr/bin/env python3
"""0.14.32 tool/action delta guard for OL's tools_01431.json."""
from pathlib import Path
import json, sys

TOOLS = Path("product/server/prompts/tools_01431.json")
NEW_TOOLS = ["assembly", "assembly_ui", "assembly_task", "deploy_site", "docker_compose_up",
             "openapi_parser", "performance_profile", "probe_env", "run_cmd", "doc_reconcile"]
ACTIONS = {
    "machine": ["threat_hunt", "triage", "repo_guard", "self_integrity", "artifact_audit",
                "shield_license", "product_armor", "sig_scan", "sig_gen", "micro_emulate",
                "bindiff", "self_status", "self_updates", "self_capabilities"],
    "devices": ["matrix_plan", "matrix_test", "sandbox_sweep"],
    "browser": ["switch", "closeSession", "console", "downloads", "pdf", "emulate", "route",
                "init_script", "probe", "rpc", "api", "game", "extensions", "firefox",
                "safari", "mybrowser", "permissions", "gif_start", "gif_stop", "gif_export"],
    "remote": ["relay", "token", "list", "pay", "pause", "resume", "remove"],
}
def action_enum(t):
    props = (((t.get("function") or {}).get("parameters") or {}).get("properties") or {})
    return set((props.get("action") or {}).get("enum") or [])
def main() -> int:
    data = json.loads(TOOLS.read_text(encoding="utf-8"))
    by_name = {t["function"]["name"]: t for t in data}
    missing = [n for n in NEW_TOOLS if n not in by_name]
    missing_actions = []
    for name, wanted in ACTIONS.items():
        if name not in by_name:
            missing_actions.append(f"{name}: tool missing")
            continue
        have = action_enum(by_name[name])
        for a in wanted:
            if a not in have:
                missing_actions.append(f"{name}: action {a} missing")
    bash_props = (((by_name.get("bash", {}).get("function") or {}).get("parameters") or {}).get("properties") or {})
    if "cwd" not in bash_props:
        missing_actions.append("bash: cwd missing")
    if missing or missing_actions:
        print("FAIL: 0.14.32 tool delta incomplete")
        for x in missing: print(" - tool", x)
        for x in missing_actions: print(" -", x)
        return 1
    print("PASS: 0.14.32 tool/action delta")
    return 0
if __name__ == "__main__":
    sys.exit(main())

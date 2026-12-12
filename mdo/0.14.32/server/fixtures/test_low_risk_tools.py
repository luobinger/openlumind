#!/usr/bin/env python3
"""Focused guard for the three low-risk 0.14.32 tools.

Run from the OpenLumind repo root:
    python3 mdo/0.14.32/server/fixtures/test_low_risk_tools.py
"""
from pathlib import Path
import json, sys

ROOT = Path(".")
sys.path.insert(0, str(ROOT / "product" / "local_brain_gateway"))
import brain  # noqa: E402

TOOLS = ROOT / "product/server/prompts/tools_01431.json"
MAIN = ROOT / "product/app/src/main.js"
ENV = ROOT / "product/app/src-tauri/src/env_probe.rs"

def main() -> int:
    bad = []
    data = json.loads(TOOLS.read_text(encoding="utf-8"))
    by = {t["function"]["name"]: t["function"] for t in data}
    for name in ("probe_env", "openapi_parser", "docker_compose_up"):
        if name not in by:
            bad.append(f"catalog missing {name}")
    if "probe_env" in by:
        props = by["probe_env"].get("parameters", {}).get("properties", {})
        if props:
            bad.append("probe_env should take no parameters")
    if "openapi_parser" in by:
        req = by["openapi_parser"].get("parameters", {}).get("required", [])
        if "url" not in req:
            bad.append("openapi_parser must require url")
    if "docker_compose_up" in by:
        props = by["docker_compose_up"].get("parameters", {}).get("properties", {})
        for k in ("path", "services", "detach"):
            if k not in props:
                bad.append(f"docker_compose_up missing {k}")
    # policy: read-only plan allows probe/openapi, denies compose; chat only allows its list
    if not brain.allowed_static_tool_v3("plan", "probe_env"):
        bad.append("probe_env should be allowed in plan")
    if not brain.allowed_static_tool_v3("plan", "openapi_parser"):
        bad.append("openapi_parser should be allowed in plan")
    if brain.allowed_static_tool_v3("plan", "docker_compose_up"):
        bad.append("docker_compose_up must be denied in read-only plan")
    if brain.allowed_static_tool_v3("chat", "probe_env"):
        bad.append("probe_env must not be in chat allowlist")
    # execution path evidence
    main_txt = MAIN.read_text(encoding="utf-8", errors="replace")
    for needle in ('case "probe_env"', 'case "openapi_parser"', 'case "docker_compose_up"', 'call.type === "probeenv"'):
        if needle not in main_txt:
            bad.append(f"frontend dispatch missing {needle}")
    if "pub fn probe_env" not in ENV.read_text(encoding="utf-8", errors="replace"):
        bad.append("Rust env_probe::probe_env missing")
    if bad:
        print("FAIL: low-risk tools incomplete")
        for b in bad: print(" -", b)
        return 1
    print("PASS: probe_env / openapi_parser / docker_compose_up wired")
    return 0

if __name__ == "__main__":
    sys.exit(main())

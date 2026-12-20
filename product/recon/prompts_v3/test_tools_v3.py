"""Guards for the v3 tool catalog (144) + prompts.rs policy alignment (S6).

The v3 path must use the 0.14.31 `server/prompts/tools.json` (144 tools, incl.
load_guide/office_*) and the exact `prompts.rs::allowed_static_tool` policy — which
deliberately does NOT deny `automation`/`remote` in read-only modes and DOES deny
office_write/office_edit/stop_demo/visual_explain. The default v2 path (142 tools,
legacy policy) is untouched.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "local_brain_gateway"))

import brain  # noqa: E402


def test_tools_v3_catalog_144_and_membership():
    names = set(brain.TOOL_BY_NAME_V3)
    assert len(names) == 144, len(names)
    for must in ("load_guide", "office_read", "office_write", "office_edit"):
        assert must in names, f"{must} missing from v3 catalog"
    for gone in ("decode_qr", "tor_request"):
        assert gone not in names, f"{gone} should be 0908-only"


def test_policy_v3_matches_prompts_rs():
    a = brain.allowed_static_tool_v3
    # read-only: automation/remote allowed (per-call judged), mutating denied
    assert a("plan", "automation") is True
    assert a("plan", "remote") is True
    assert a("plan", "write_file") is False
    assert a("plan", "run_cmd") is False
    assert a("plan", "office_write") is False     # new in server deny list
    assert a("plan", "office_edit") is False
    assert a("plan", "stop_demo") is False
    assert a("plan", "visual_explain") is False
    assert a("plan", "web_search") is True        # read-only search allowed
    # chat: only the 14-name allow list
    assert a("chat", "web_search") is True
    assert a("chat", "write_file") is False
    # agent/ui: everything
    assert a("agent", "write_file") is True
    assert a("ui", "run_cmd") is True
    # subagent deny set
    assert a("subagent", "git_commit") is False
    assert a("subagent", "read_file") is True


def test_inject_v3_uses_144_and_policy():
    body = {}
    picked = ["automation", "remote", "write_file", "office_write", "web_search"]
    brain.inject_static_tools("plan", picked, body, brain.TOOL_BY_NAME_V3, brain.allowed_static_tool_v3)
    names = {(t.get("function", t)).get("name") for t in body.get("tools", [])}
    assert names == {"automation", "remote", "web_search"}, names


def test_v2_tool_map_still_142():
    # 默认入口（Next 独立资源）加载 next_resources/prompts_v3/tools.json (144)；
    # 历史 0908 目录 (142) 仅经非分发兼容启动器显式加载，两入口不得混用。
    import pathlib
    import subprocess

    gateway_dir = os.path.abspath(os.path.join(HERE, "..", "..", "local_brain_gateway"))
    next_prompts = pathlib.Path(gateway_dir, "next_resources", "prompts_v3").resolve()
    legacy_prompts = pathlib.Path(gateway_dir, "legacy_resources", "prompts").resolve()
    compat_launcher = pathlib.Path(HERE, "..", "..", "legacy-compat", "gateway_profile.py").resolve()

    assert pathlib.Path(brain.PROMPTS_DIR).resolve() == next_prompts, brain.PROMPTS_DIR
    assert len(brain.TOOL_BY_NAME) == 144, len(brain.TOOL_BY_NAME)

    base_env = {k: v for k, v in os.environ.items()
                if k not in ("OPENLUMIND_PROFILE", "PROMPTS_DIR", "KNOWLEDGE_DIR", "OPENLUMIND_PROMPTS_V3_DIR")}
    base_env["PYTHONDONTWRITEBYTECODE"] = "1"
    compat = subprocess.run(
        [sys.executable, str(compat_launcher), "--gateway-dir", gateway_dir, "--exec",
         sys.executable, "-c",
         "import pathlib, sys; sys.path.insert(0, sys.argv[1]); import brain; "
         "assert pathlib.Path(brain.PROMPTS_DIR).resolve() == pathlib.Path(sys.argv[2]).resolve(), brain.PROMPTS_DIR; "
         "assert len(brain.TOOL_BY_NAME) == 142, len(brain.TOOL_BY_NAME); "
         "assert len(brain.TOOL_BY_NAME_V3) == 144, len(brain.TOOL_BY_NAME_V3); "
         "assert len(brain.TOOL_BY_NAME_01431) == 92, len(brain.TOOL_BY_NAME_01431); "
         "print('COMPAT-142-OK')",
         gateway_dir, str(legacy_prompts)],
        env=base_env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert compat.returncode == 0 and "COMPAT-142-OK" in compat.stdout, compat.stderr or compat.stdout

    direct_legacy = subprocess.run(
        [sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); import brain", gateway_dir],
        env=dict(base_env, OPENLUMIND_PROFILE="legacy"),
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert direct_legacy.returncode != 0 and "PROMPTS_DIR" in direct_legacy.stderr, direct_legacy.stderr


def test_v3_default_on_with_escape():
    import os
    old = os.environ.pop("OPENLUMIND_PROMPT_GRAPH", None)
    try:
        assert brain._v3_enabled() is True, "default should be v3"
        os.environ["OPENLUMIND_PROMPT_GRAPH"] = "v2"
        assert brain._v3_enabled() is False, "v2 escape must work"
    finally:
        os.environ.pop("OPENLUMIND_PROMPT_GRAPH", None)
        if old is not None:
            os.environ["OPENLUMIND_PROMPT_GRAPH"] = old


def test_v3_dir_env_override_resolves():
    import os, importlib
    import prompt_graph_v3 as G
    old = os.environ.get("OPENLUMIND_PROMPTS_V3_DIR")
    os.environ["OPENLUMIND_PROMPTS_V3_DIR"] = G.DEFAULT_PROMPTS_V3
    try:
        g, d = G.load_default_graph()
        assert g["version"] == 3 and d == G.DEFAULT_PROMPTS_V3
    finally:
        os.environ.pop("OPENLUMIND_PROMPTS_V3_DIR", None)
        if old is not None:
            os.environ["OPENLUMIND_PROMPTS_V3_DIR"] = old


def test_tools_01431_consolidated_87_quality_and_priority():
    import json
    t87 = brain.TOOL_BY_NAME_01431
    assert len(t87) == 92, len(t87)
    assert "advisor" in t87
    assert brain.allowed_static_tool_v3("agent", "advisor")
    assert not brain.allowed_static_tool_v3("subagent", "advisor")
    assert t87["bash"]["function"]["parameters"]["properties"]["cwd"]["type"] == "string"
    assert t87["pwsh"]["function"]["parameters"]["properties"]["cwd"]["type"] == "string"
    machine_enum = t87["machine"]["function"]["parameters"]["properties"]["action"]["enum"]
    assert machine_enum == [
        "overview", "processes", "ports", "devices", "software", "network",
        "self_status", "self_capabilities",
    ], machine_enum
    for unimplemented in ("threat_hunt", "triage", "repo_guard", "sig_scan", "bindiff", "micro_emulate"):
        assert unimplemented not in machine_enum, unimplemented
    for name, entry in t87.items():
        fn = entry.get("function", entry)
        desc = (fn.get("description") or "").strip()
        assert len(desc) >= 20, f"tool {name} description too short: {desc!r}"
        blob = json.dumps(entry, ensure_ascii=False).lower()
        assert "mrdayone" not in blob and "mr. day one" not in blob, f"brand leak in {name}"
    # Consolidated aggregated tools must have real parameter properties (not empty {})
    for agg in ("git", "gh", "fs", "lsp", "terminal", "lookup", "repo", "generate", "capture", "design", "live", "scaffold", "worktree", "create_project"):
        props = ((t87[agg].get("function", t87[agg]).get("parameters") or {}).get("properties") or {})
        assert props, f"consolidated tool {agg} has empty parameters.properties"
    # TOOL_LOOKUP_V3 must prioritize 0.14.31 schemas while keeping legacy v3 fallback
    ask_props = (brain.TOOL_LOOKUP_V3["ask_user"]["function"]["parameters"]["properties"])
    assert "questions" in ask_props, f"ask_user should use 0.14.31 schema: {ask_props}"
    sched_props = (brain.TOOL_LOOKUP_V3["schedule"]["function"]["parameters"]["properties"])
    assert "cron" in sched_props and "action" in sched_props, f"schedule should use 0.14.31 schema: {sched_props}"
    assert "office_read" in brain.TOOL_LOOKUP_V3, "legacy v3 fallback must remain intact"
    # Wire schema bytes must be significantly leaner than legacy 144 catalog
    b87 = len(json.dumps(list(t87.values()), ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    b144 = len(json.dumps(list(brain.TOOL_BY_NAME_V3.values()), ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    assert b87 < b144 * 0.8, f"87 catalog ({b87}B) should be materially smaller than 144 ({b144}B)"


def test_active_catalog_defaults_to_87_with_legacy144_escape():
    old = os.environ.pop("OPENLUMIND_TOOL_CATALOG", None)
    try:
        assert len(brain.active_tool_catalog()) == 92
        body = {"model": "gpt-4.1", "messages": [{"role": "user", "content": "hi"}]}
        out = brain.prepare(body, {"x-ide-mode": "agent"})
        assert len(out.get("tools", [])) == 92, len(out.get("tools", []))
        # Read-only mode denies newly consolidated mutating tools
        assert brain.allowed_static_tool_v3("plan", "notebook_edit") is False
        assert brain.allowed_static_tool_v3("plan", "scaffold") is False
        assert brain.allowed_static_tool_v3("plan", "sync_with_base_branch") is False
        # Escape hatch restores 144
        os.environ["OPENLUMIND_TOOL_CATALOG"] = "legacy144"
        assert len(brain.active_tool_catalog()) == 144
    finally:
        os.environ.pop("OPENLUMIND_TOOL_CATALOG", None)
        if old is not None:
            os.environ["OPENLUMIND_TOOL_CATALOG"] = old



def test_new_low_risk_tools_present_and_policy():
    t = brain.TOOL_BY_NAME_01431
    for name in ("probe_env", "openapi_parser", "docker_compose_up", "performance_profile"):
        assert name in t, name
        assert len((t[name]["function"].get("description") or "")) >= 20, name
    assert brain.allowed_static_tool_v3("plan", "probe_env") is True
    assert brain.allowed_static_tool_v3("plan", "openapi_parser") is True
    assert brain.allowed_static_tool_v3("plan", "docker_compose_up") is False
    assert brain.allowed_static_tool_v3("agent", "docker_compose_up") is True
    assert brain.allowed_static_tool_v3("subagent", "docker_compose_up") is True  # devops role
    assert brain.allowed_static_tool_v3("chat", "docker_compose_up") is False
    assert brain.allowed_static_tool_v3("chat", "probe_env") is False


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

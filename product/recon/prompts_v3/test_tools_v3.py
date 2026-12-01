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
    # default path must remain the 0908 catalog (142) — not regressed by S6
    assert len(brain.TOOL_BY_NAME) == 142, len(brain.TOOL_BY_NAME)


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


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

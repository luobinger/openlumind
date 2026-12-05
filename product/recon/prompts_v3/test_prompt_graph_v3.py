"""Guards for the v3 prompt-graph engine (prompt_graph_v3.py).

Two kinds of coverage:
1. Port-fidelity — mirror the authoritative Rust unit tests in
   `product/server/src/prompt_modules.rs` (§tests) 1:1 against an identical synthetic
   graph. If the Python port diverges from Rust semantics, these fail.
2. Real-graph — load the actual `product/server/prompts/prompt_graph.json` (v3, 28
   modules) and assert structure + a real build + pullable ids + family mapping.

Run: product/local_brain_gateway/.venv/bin/python recon/prompts_v3/test_prompt_graph_v3.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "local_brain_gateway"))

import prompt_graph_v3 as G  # noqa: E402


# ---- identical to prompt_modules.rs::tests::graph() ----
def _synthetic_graph():
    return {
        "version": 3,
        "core": ["system_invariants"],
        "modes": {"chat": ["chat"], "plan": ["plan"], "explorer": ["explorer"], "reviewer": ["reviewer"]},
        "modules": [
            {"id": "engineering", "files": ["engineering_core"], "head": {"flags": ["engineering"], "unjudged_default": True}},
            {"id": "git", "files": ["git_guide"], "head": {"flags": ["git"]},
             "tail": {"tools": ["git_commit", "gh_*"], "commands": ["git commit"]}, "pull": "git"},
            {"id": "design", "files": ["design_core"], "head": {"modes": ["agent", "plan"], "flags": ["design"]},
             "tail": {"tools": ["write_file"], "files": ["*.tsx"]}, "pull": "ui"},
            {"id": "design_review", "files": ["design_verification"], "head": {"flags": ["design_review"], "requires": ["design"]},
             "tail": {"tools": ["browser"], "requires": ["design"]}, "pull": "verify"},
            {"id": "defects_write", "derived": "defect_classes_writing", "head": {"flags": ["defects_write"], "not_flags": ["defects"]}},
            {"id": "reasoning", "files": ["reasoning"], "pull": "full"},
        ],
    }


def _call(name, args):
    return {"role": "assistant", "content": "", "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": name, "arguments": G.json.dumps(args)}}]}


def _ids(specs):
    return [m["id"] for m in specs]


def test_head_follows_flags_modes_requires_and_exclusions():
    g = _synthetic_graph()
    G.validate(g)
    assert _ids(G.head_modules(g, "agent", {"engineering", "git"})) == ["engineering", "git"]
    assert _ids(G.head_modules(g, "agent", {"unjudged"})) == ["engineering"]
    assert _ids(G.head_modules(g, "agent", set())) == []
    assert _ids(G.head_modules(g, "agent", {"design_review"})) == []          # requires design first
    assert _ids(G.head_modules(g, "agent", {"design", "design_review"})) == ["design", "design_review"]
    assert _ids(G.head_modules(g, "plan", {"design", "git"})) == ["design"]   # git is agent-only
    assert _ids(G.head_modules(g, "agent", {"defects_write"})) == ["defects_write"]
    assert _ids(G.head_modules(g, "agent", {"defects_write", "defects"})) == []  # mutually exclusive


def test_tail_fires_once_at_end_of_first_matching_run():
    g = _synthetic_graph()
    msgs = [
        {"role": "user", "content": "提交一下"},
        {"role": "assistant", "content": "", "tool_calls": [
            {"id": "a", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"a.rs\"}"}},
            {"id": "b", "type": "function", "function": {"name": "git_commit", "arguments": "{\"message\":\"x\"}"}}]},
        {"role": "tool", "tool_call_id": "a", "content": "..."},
        {"role": "tool", "tool_call_id": "b", "content": "ok"},
        {"role": "user", "content": "〔系统编排提示〕facts"},
        _call("git_commit", {"message": "again"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    plans = G.plan_tail(g, "agent", msgs, set())
    assert plans == [G.TailPlan(anchor=4, modules=["git"], unknown=[])], plans
    assert G.plan_tail(g, "agent", msgs, {"git"}) == []            # already in head → no tail
    longer = msgs + [{"role": "assistant", "content": "done"}]
    assert G.plan_tail(g, "agent", longer, set()) == plans         # anchors stay byte-identical


def test_tail_matches_prefix_globs_commands_paths_requires():
    g = _synthetic_graph()

    def one(m):
        return [{"role": "user", "content": "x"}, m, {"role": "tool", "tool_call_id": "c1", "content": "ok"}]

    def ids(plans):
        return [mid for p in plans for mid in p.modules]

    assert ids(G.plan_tail(g, "agent", one(_call("gh_pr_create", {})), set())) == ["git"]          # gh_* prefix
    assert ids(G.plan_tail(g, "agent", one(_call("run_cmd", {"command": "cd x && GIT COMMIT -m hi"})), set())) == ["git"]
    assert ids(G.plan_tail(g, "agent", one(_call("run_cmd", {"command": "git status"})), set())) == []
    assert ids(G.plan_tail(g, "agent", one(_call("write_file", {"path": "src/App.TSX", "content": ""})), set())) == ["design"]
    assert ids(G.plan_tail(g, "agent", one(_call("write_file", {"path": "src/main.rs", "content": ""})), set())) == []
    assert ids(G.plan_tail(g, "agent", one(_call("browser", {"action": "navigate"})), set())) == []
    assert ids(G.plan_tail(g, "agent", one(_call("browser", {"action": "navigate"})), {"design"})) == ["design_review"]


def test_validate_rejects_bad_graph():
    g = _synthetic_graph()
    bad = dict(g); bad["version"] = 2
    try:
        G.validate(bad); raise AssertionError("must reject wrong version")
    except G.GraphError:
        pass
    g2 = dict(g); g2["modules"] = list(g["modules"]) + [{"id": "nodl", "files": ["x"]}]
    try:
        G.validate(g2); raise AssertionError("must reject undeliverable module")
    except G.GraphError:
        pass


def test_prompt_family_mapping():
    assert G.prompt_family("grok-4.7") == "grok"
    assert G.prompt_family("claude-sonnet-4-5") == "claude"
    assert G.prompt_family("gpt-6-astra") == "openai"
    assert G.prompt_family("deepseek-v4") == "deepseek"
    assert G.prompt_family("glm-5") == "glm"
    assert G.prompt_family("qwen-max") == "qwen"
    assert G.prompt_family("mystery-model") is None
    assert G.prompt_family(None) is None


def test_derived_defect_classes_writing_ported():
    g, pd = G.load_default_graph()
    txt = G.module_text({"id": "defects_write", "derived": "defect_classes_writing", "files": []}, None, pd)
    assert txt.startswith("# Loaded because this turn is WRITING a security-sensitive surface"), txt[:80]
    assert txt.count("\n## ") == 5, txt.count("\n## ")   # exactly the 5 WANTED classes
    try:
        G.module_text({"id": "x", "derived": "no_such_source", "files": []}, None, pd)
        raise AssertionError("unknown derived must raise")
    except G.DerivedUnsupported:
        pass
    bad_graph = {
        "version": 3,
        "core": ["core"],
        "modes": {"chat": ["c"], "plan": ["p"], "explorer": ["e"], "reviewer": ["r"]},
        "modules": [{"id": "bad_derived", "derived": "no_such_source", "head": {"flags": ["x"]}}],
    }
    try:
        G.validate(bad_graph)
        raise AssertionError("validate must reject unsupported derived id")
    except G.GraphError:
        pass


def test_real_graph_build_defects_write_includes_derived():
    g, pd = G.load_default_graph()
    sys_txt, blocks = G.build_system(g, "agent", {"defects_write"}, None, pd)
    assert "defect_classes_writing" in blocks, blocks
    assert "WRITING a security-sensitive surface" in sys_txt


# ---- real graph (product/server/prompts/prompt_graph.json v3) ----
def test_real_graph_validates_and_shape():
    g, prompts_dir = G.load_default_graph()        # loads + validates
    assert g["version"] == 3
    assert isinstance(g["core"], list) and g["core"]
    for mode in ("chat", "plan", "explorer", "reviewer"):
        assert g["modes"].get(mode), f"mode {mode} empty"
    ids = [m["id"] for m in g["modules"]]
    assert len(ids) == len(set(ids)), "duplicate module id"
    assert all(G._ID_RE.match(i) for i in ids), "bad module id charset"
    assert len(ids) >= 20, f"expected ~28 modules, got {len(ids)}"


def test_real_graph_build_agent_and_chat():
    g, prompts_dir = G.load_default_graph()
    agent_sys, agent_blocks = G.build_system(g, "agent", {"engineering"}, None, prompts_dir)
    assert "system_invariants" in agent_blocks and "agent_core" in agent_blocks, agent_blocks
    assert "engineering_core" in agent_blocks, agent_blocks
    assert "autonomous execution agent" in agent_sys                       # real agent_core content
    chat_sys, chat_blocks = G.build_system(g, "chat", set(), None, prompts_dir)
    assert "chat" in chat_blocks, chat_blocks
    assert G.MODEL_NOTES_MODULE not in chat_blocks                        # chat has no tool loop → no notes
    assert chat_sys.strip()


def test_real_graph_family_notes_appended():
    g, prompts_dir = G.load_default_graph()
    sys_grok, blocks = G.build_system(g, "agent", {"engineering"}, "grok-4.7", prompts_dir)
    # model_notes@grok.txt exists in server/prompts → footnote block added after base
    if os.path.isfile(os.path.join(prompts_dir, "model_notes@grok.txt")):
        assert G.MODEL_NOTES_MODULE in blocks, "grok family notes should be appended"


def test_real_graph_pullable_ids():
    g, _ = G.load_default_graph()
    ids = set(G.pullable_ids(g))
    # every pullable id must correspond to a module that declares pull
    declared = {m["id"] for m in g["modules"] if m.get("pull") is not None}
    assert ids == declared and ids, (ids, declared)


def test_honesty_rules_have_one_canonical_home():
    # 事故形状：同一条行为契约写在 truth_core 和 no_flattery 两处，改一处漏一处，
    # 模型收到的两条副本一旦措辞分叉就不知道以哪条为准。真源只放 truth_core（图 core
    # 里，所有模式都在场），no_flattery 只留一句指向；守卫钉住"只有一份完整规则"。
    g, d = G.load_default_graph()
    tc = open(os.path.join(d, "truth_core.txt"), encoding="utf-8").read()
    nf = open(os.path.join(d, "no_flattery.txt"), encoding="utf-8").read()
    for rule in ("Bad news goes first", "Partial work is not completion"):
        assert rule in tc, rule  # canonical copy lives in the core module
        assert rule not in nf, f"{rule} duplicated in no_flattery"
    for mode in ("agent", "chat", "plan", "explorer", "reviewer"):
        sys_txt, _ = G.build_system(g, mode, set(), None, d)
        assert sys_txt.count("Bad news goes first") == 1, mode
        assert sys_txt.count("Partial work is not completion") == 1, mode


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

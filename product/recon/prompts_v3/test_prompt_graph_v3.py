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
    # 子旗标先到时自动补齐 requires 依赖；否则 requires 链会把整个设计层永久卡死。
    assert _ids(G.head_modules(g, "agent", {"design_review"})) == ["design", "design_review"]
    assert _ids(G.head_modules(g, "agent", {"design", "design_review"})) == ["design", "design_review"]
    assert _ids(G.head_modules(g, "plan", {"design", "git"})) == ["design"]   # git is agent-only
    assert _ids(G.head_modules(g, "plan", {"design_review"})) == []           # 子层不允许该模式，不反向拉 design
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
    # browser 命中 design_review 且 design 未加载：requires 闭包自动把 design 补在同一批前面。
    assert ids(G.plan_tail(g, "agent", one(_call("browser", {"action": "navigate"})), set())) == ["design", "design_review"]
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
    g3 = _synthetic_graph()
    g3["signal_rules"] = {"ui": ["页面"]}
    g3["modules"] = list(g3["modules"]) + [{
        "id": "signal_unknown", "files": ["x"], "tail": {"signals": ["motion"]},
    }]
    try:
        G.validate(g3); raise AssertionError("must reject tail.signals without a matching rule")
    except G.GraphError:
        pass
    g4 = _synthetic_graph()
    g4["modules"] = list(g4["modules"]) + [{
        "id": "signal_no_rules", "files": ["x"], "tail": {"signals": ["ui"]},
    }]
    try:
        G.validate(g4); raise AssertionError("must reject tail.signals when signal_rules is absent")
    except G.GraphError:
        pass


def test_real_graph_design_tail_dependency_closure():
    g, _ = G.load_default_graph()
    # 空 loaded、无语义 hints，仅 browser 调用：design_review 命中后自动补齐 design，
    # 同一个 anchor 只投递一次，且父层在前。
    browser_only = [
        {"role": "user", "content": "检查页面"},
        _call("browser", {"action": "navigate", "url": "http://localhost:3000"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    alone_plans = G.plan_tail(g, "agent", browser_only, set())
    assert len(alone_plans) == 1 and alone_plans[0].anchor == 3, alone_plans
    alone_mods = alone_plans[0].modules
    assert alone_mods.count("design") == 1 and alone_mods.count("design_review") == 1, alone_mods
    assert alone_mods.index("design") < alone_mods.index("design_review"), alone_mods

    # 首轮语义没有 design 旗标，只写前端文件：文件尾触发 design，再按 requires 闭包补齐
    # motion/data/implementation，顺序必须是 design 在前。
    write_msgs = [
        {"role": "user", "content": "创建一个页面"},
        _call("write_file", {"path": "Demo.HTML", "content": "<input type=range>"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    plans = G.plan_tail(g, "agent", write_msgs, set())
    assert len(plans) == 1, plans
    first = plans[0].modules
    for mid in ("design", "design_implementation", "design_data", "design_motion"):
        assert mid in first, (mid, first)
    assert "design_review" not in first
    assert first.index("design") < min(first.index(mid) for mid in ("design_implementation", "design_data", "design_motion"))

    # 随后浏览器验收触发 design_review；此前已投递的设计模块不得重复。
    browser_msgs = write_msgs + [
        _call("browser", {"action": "navigate", "url": "http://localhost:3000"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    plans2 = G.plan_tail(g, "agent", browser_msgs, set())
    flat = [mid for plan in plans2 for mid in plan.modules]
    assert len(plans2) == 2 and "design_review" in plans2[1].modules, plans2
    assert flat.count("design") == 1 and flat.count("design_motion") == 1, flat
    assert plans2[0] == plans[0], "追加后续消息不得改变早先锚点"

    # 同一批工具调用里 browser 先于 write_file，仍要在本批做 requires 闭包。
    batch = [
        {"role": "user", "content": "创建并检查页面"},
        {"role": "assistant", "content": "", "tool_calls": [
            {"id": "a", "type": "function", "function": {"name": "browser", "arguments": G.json.dumps({"action": "navigate", "url": "http://localhost:3000"})}},
            {"id": "b", "type": "function", "function": {"name": "write_file", "arguments": G.json.dumps({"path": "index.html", "content": "<div/>"})}},
        ]},
        {"role": "tool", "tool_call_id": "a", "content": "ok"},
        {"role": "tool", "tool_call_id": "b", "content": "ok"},
    ]
    batch_plan = G.plan_tail(g, "agent", batch, set())[0]
    assert "design" in batch_plan.modules and "design_review" in batch_plan.modules, batch_plan
    assert batch_plan.modules.index("design") < batch_plan.modules.index("design_review")

    # 跨批次：前一批 browser 命中但 design 未投递，后一批写文件补上 design 后，
    # 先前的 design_review 必须在本批追补投递而不是被标成已交付却丢失正文。
    after_browser = [
        {"role": "user", "content": "检查页面后再写页面"},
        _call("browser", {"action": "navigate", "url": "http://localhost:3000"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
        _call("write_file", {"path": "index.html", "content": "<div/>"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    after_plans = G.plan_tail(g, "agent", after_browser, set())
    assert any("design_review" in p.modules for p in after_plans), after_plans
    assert all("design" not in p.modules or p.modules.index("design") <= p.modules.index("design_review")
               for p in after_plans if "design_review" in p.modules)


def test_real_graph_semantic_signals_and_steering_tail():
    g, _ = G.load_default_graph()
    text = "把当前页面加上可拖动滑块、筛选联动和动画效果"
    hits = G.signal_rule_hits(g, text)
    signals, ui_context = G.resolve_semantic_signals(hits)
    assert ui_context is True
    assert {"ui", "motion", "data", "interaction"} <= signals, signals

    plans = G.plan_tail(
        g, "agent", [{"role": "user", "content": text}], set(),
        signals_by_index={0: signals},
    )
    assert len(plans) == 1 and plans[0].anchor == 1, plans
    mods = plans[0].modules
    for mid in ("design", "design_data", "design_review", "design_motion"):
        assert mid in mods, (mid, mods)
    assert mods[0] == "design", "requires 依赖必须先于子层投递"
    assert mods.index("design_data") < mods.index("design_motion")
    plan_plans = G.plan_tail(
        g, "plan", [{"role": "user", "content": text}], set(),
        signals_by_index={0: signals},
    )
    assert plan_plans and plan_plans[0].modules[0] == "design", plan_plans

    # 已经由 head 或前一条消息投递过 design 时，不重复贴它。
    plans_loaded = G.plan_tail(
        g, "agent", [{"role": "user", "content": text}], {"design"},
        signals_by_index={0: signals},
    )
    assert "design" not in plans_loaded[0].modules
    assert {"design_data", "design_review", "design_motion"} <= set(plans_loaded[0].modules)

    # 中途插话只补新增层级；插话锚点之前已投递的 design 不再重复。
    first_text = "先做一个页面"
    steer_text = "[MICHAEL_USER_STEERING]\n\n再加筛选联动和动画效果"
    s0 = G.detect_semantic_signals(g, first_text)
    s1 = G.detect_semantic_signals(g, steer_text, ui_context=True)
    assert "ui" in s0 and {"data", "interaction", "motion", "ui"} <= s1, (s0, s1)
    steer_msgs = [
        {"role": "user", "content": first_text},
        {"role": "assistant", "content": "好的"},
        {"role": "user", "content": steer_text},
    ]
    steer_plans = G.plan_tail(g, "agent", steer_msgs, set(), signals_by_index={0: s0, 2: s1})
    assert [p.anchor for p in steer_plans] == [1, 3], steer_plans
    assert steer_plans[0].modules == ["design"], steer_plans
    assert set(steer_plans[1].modules) == {"design_data", "design_review", "design_motion"}, steer_plans

    # 防误报：只读查看、源文件读取、后端筛选、普通状态知识都不应挂设计套件。
    for neutral in (
        "查看页面样式",
        "读取 src/App.tsx",
        "给后端接口加筛选和数据状态",
        "React state management 是什么",
    ):
        assert G.detect_semantic_signals(g, neutral) == set(), neutral
    assert G.detect_semantic_signals(g, "改成深色模式") == {"ui"}
    assert "ui" in G.detect_semantic_signals(g, "再加筛选联动", ui_context=True)

    # 只读工具与后端源码写入不触发设计尾部（writing 仍可因写文件命中，但不能有 design*）。
    read_msgs = [
        {"role": "user", "content": "读取 src/App.tsx"},
        _call("read_file", {"path": "src/App.tsx"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    assert G.plan_tail(g, "agent", read_msgs, set()) == []
    rs_msgs = [
        {"role": "user", "content": "改后端接口"},
        _call("write_file", {"path": "src/main.rs", "content": "fn main() {}"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    assert not any(mid.startswith("design") for p in G.plan_tail(g, "agent", rs_msgs, set()) for mid in p.modules)

    # 语义尾部锚点不随后续消息漂移（前缀缓存不变）。
    extended = [{"role": "user", "content": text}, {"role": "assistant", "content": "好的"}]
    assert G.plan_tail(g, "agent", extended, set(), signals_by_index={0: signals}) == plans


def test_real_graph_head_and_tail_requires_do_not_stall():
    g, _ = G.load_default_graph()
    for child in ("design_implementation", "design_data", "design_review", "design_motion"):
        ids = _ids(G.head_modules(g, "agent", {child}))
        assert ids and ids[0] == "design" and child in ids, (child, ids)
    # 只给子层语义旗标（父层缺失）时，build_system 仍把 design core 先装配进去。
    sys_txt, blocks = G.build_system(g, "agent", {"design_motion"}, None, G.DEFAULT_PROMPTS_V3)
    assert "design_core" in blocks and "design_motion" in blocks, blocks
    assert sys_txt.index("openlumind-design core") < sys_txt.index("openlumind-design motion layer")
    # load_guide 是显式取指南，不能因父层未投递被 requires 拓扑过滤掉。
    guide_msgs = [
        {"role": "user", "content": "给我验收指南"},
        _call("load_guide", {"id": "design_review"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    assert [m for p in G.plan_tail(g, "agent", guide_msgs, set()) for m in p.modules] == ["design_review"]


def test_tail_requires_closure_does_not_force_blocked_dependencies():
    def graph_with(design_tail, review_tail):
        return {
            "version": 3,
            "core": ["core"],
            "modes": {"chat": ["chat"], "plan": ["plan"], "explorer": ["explorer"], "reviewer": ["reviewer"]},
            "modules": [
                {"id": "design", "files": ["design_core"], "tail": design_tail, "pull": "ui"},
                {"id": "design_review", "files": ["design_verification"], "tail": review_tail, "pull": "verify"},
            ],
        }

    def one(m):
        return [{"role": "user", "content": "x"}, m, {"role": "tool", "tool_call_id": "c1", "content": "ok"}]

    # 依赖被 not_called 挡住：即使 browser 命中 design_review，也绝不强行补 design。
    blocked = graph_with(
        {"modes": ["agent"], "tools": ["write_file"], "not_called": ["browser"]},
        {"modes": ["agent"], "tools": ["browser"], "requires": ["design"]},
    )
    G.validate(blocked)
    assert G.plan_tail(blocked, "agent", one(_call("browser", {"action": "navigate"})), set()) == []
    blocked_later = one(_call("browser", {"action": "navigate"})) + [
        _call("write_file", {"path": "a.html", "content": ""}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    # seen_tools 累积后 not_called 仍然永久挡住 design，design_review 继续等待。
    assert G.plan_tail(blocked, "agent", blocked_later, set()) == []

    # 依赖被显式 min_calls 挡住：browser 单独命中时不强行补；等 design 自己累计到阈值后，
    # 先前命中的 design_review 与 design 在同一批补齐，且 design 在前。
    gated = graph_with(
        {"modes": ["agent"], "tools": ["write_file"], "min_calls": 2},
        {"modes": ["agent"], "tools": ["browser"], "requires": ["design"]},
    )
    G.validate(gated)
    assert G.plan_tail(gated, "agent", one(_call("browser", {"action": "navigate"})), set()) == []
    gated_msgs = one(_call("browser", {"action": "navigate"})) + [
        {"role": "assistant", "content": "", "tool_calls": [
            {"id": "w1", "type": "function", "function": {"name": "write_file", "arguments": G.json.dumps({"path": "a.html", "content": ""})}},
            {"id": "w2", "type": "function", "function": {"name": "write_file", "arguments": G.json.dumps({"path": "b.html", "content": ""})}},
        ]},
        {"role": "tool", "tool_call_id": "w1", "content": "ok"},
        {"role": "tool", "tool_call_id": "w2", "content": "ok"},
    ]
    gated_plans = G.plan_tail(gated, "agent", gated_msgs, set())
    assert len(gated_plans) == 1 and gated_plans[0].anchor == 6, gated_plans
    assert gated_plans[0].modules == ["design", "design_review"], gated_plans


def test_real_graph_mixed_signal_file_browser_tail_has_no_duplicates():
    g, _ = G.load_default_graph()
    first = "先做一个页面"
    steer = "[MICHAEL_USER_STEERING]\n\n再加筛选联动和动画效果"
    hints = {
        0: G.detect_semantic_signals(g, first),
        5: G.detect_semantic_signals(g, steer, ui_context=True),
    }
    msgs = [
        {"role": "user", "content": first},
        _call("write_file", {"path": "demo.html", "content": "<input type=range>"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
        _call("browser", {"action": "navigate", "url": "http://localhost:3000"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
        {"role": "user", "content": steer},
    ]
    plans = G.plan_tail(g, "agent", msgs, set(), signals_by_index=hints)
    assert [p.anchor for p in plans] == [1, 3, 5], plans
    flat = [mid for p in plans for mid in p.modules]
    assert len(flat) == len(set(flat)), flat
    for mid in ("design", "writing", "design_implementation", "design_data",
                "design_motion", "automation", "design_review"):
        assert mid in flat, (mid, flat)
    # 追加不命中新规则的后续消息，既有锚点与内容逐字节不变。
    extended = msgs + [{"role": "assistant", "content": "好了"}]
    assert G.plan_tail(g, "agent", extended, set(), signals_by_index=hints) == plans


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


def test_repair_policy_is_resident_even_without_debug_routing():
    # 非 debug 任务中途也会遇到故障；不能等调试指南被选中后才告诉模型验收底线。
    g, d = G.load_default_graph()
    core = G.read_prompt_for("truth_core", None, d)
    start, end = "<repair_policy>", "</repair_policy>"
    assert core.count(start) == core.count(end) == 1, "missing or duplicate repair policy"
    policy = core.split(start)[1].split(end)[0]
    for concept in ("root cause", "Never mask", "original failure", "regression", "blockers"):
        assert concept in policy, concept
    for mode in ("agent", "chat", "plan", "explorer", "reviewer"):
        for flags in (set(), {"engineering", "debug"}):
            text, _ = G.build_system(g, mode, flags, "gpt-4o", d)
            assert text.count(start) == text.count(end) == text.count(start + policy + end) == 1, (mode, flags)


def test_repair_guides_preserve_verification_and_scope():
    # 曾经 debug 允许二选一、模型补充要求读三次就动手、交付指南允许顺手改无关问题。
    g, d = G.load_default_graph()
    text, blocks = G.build_system(g, "agent", {"engineering", "debug"}, "gpt-4o", d)
    assert "debugging" in blocks and "engineering_core" in blocks and G.MODEL_NOTES_MODULE in blocks
    assert "same failing path or a focused regression" not in text
    assert "Three reads without an edit" not in text
    delivery = G.read_prompt_for("delivery_contract", None, d)
    assert "Verify your work however you like" not in delivery
    assert "changing anyway, fix it" not in delivery


def test_tail_min_calls_and_not_called_guard_preserves_prefix_cache():
    g = _synthetic_graph()
    g["modules"].append({
        "id": "research_guard",
        "files": ["research_isolation"],
        "tail": {
            "modes": ["agent"],
            "tools": ["web_search", "web_fetch"],
            "min_calls": 2,
            "not_called": ["run_subagent", "run_worker"],
        },
    })
    G.validate(g)

    # 1 次外查不触发
    one_search = [
        {"role": "user", "content": "查一下行情"},
        _call("web_search", {"query": "x"}),
        {"role": "tool", "tool_call_id": "c1", "content": "res1"},
    ]
    assert G.plan_tail(g, "agent", one_search, set()) == []

    # 第 2 次外查触发，且后续哪怕追加 run_subagent 或第 3 次外查，早先锚点逐字节不变
    two_searches = one_search + [
        _call("web_fetch", {"url": "https://example.com"}),
        {"role": "tool", "tool_call_id": "c1", "content": "res2"},
    ]
    plans_2 = G.plan_tail(g, "agent", two_searches, set())
    assert plans_2 == [G.TailPlan(anchor=5, modules=["research_guard"], unknown=[])], plans_2

    after_subagent = two_searches + [
        _call("run_subagent", {"task": "deep dive"}),
        {"role": "tool", "tool_call_id": "c1", "content": "brief"},
        _call("web_fetch", {"url": "https://example.com/2"}),
        {"role": "tool", "tool_call_id": "c1", "content": "res3"},
    ]
    assert G.plan_tail(g, "agent", after_subagent, set()) == plans_2

    # 已先派子代理后再外查，不触发护栏
    dispatched_first = [
        {"role": "user", "content": "查一下行情"},
        _call("run_subagent", {"task": "survey"}),
        {"role": "tool", "tool_call_id": "c1", "content": "brief"},
        _call("web_search", {"query": "x"}),
        {"role": "tool", "tool_call_id": "c1", "content": "res1"},
        _call("web_fetch", {"url": "https://example.com"}),
        {"role": "tool", "tool_call_id": "c1", "content": "res2"},
    ]
    assert G.plan_tail(g, "agent", dispatched_first, set()) == []

    # 非 agent 模式不触发
    assert G.plan_tail(g, "plan", two_searches, set()) == []
    assert G.plan_tail(g, "explorer", two_searches, set()) == []

    # validate 拒绝 min_calls < 1
    bad = _synthetic_graph()
    bad["modules"].append({
        "id": "bad_min",
        "files": ["x"],
        "tail": {"tools": ["web_search"], "min_calls": 0},
    })
    try:
        G.validate(bad)
        raise AssertionError("validate must reject min_calls == 0")
    except G.GraphError:
        pass


def test_real_graph_research_before_action_contract_and_isolation_guard():
    g, d = G.load_default_graph()
    agent_sys, _ = G.build_system(g, "agent", {"engineering"}, None, d)
    # 常驻核心：三问门控（含反向跳过）+ 证据价序 + 子代理派发阈值
    assert "Research-before-Action gate" in agent_sys
    assert "local workspace evidence" in agent_sys and "local experiment" in agent_sys
    assert "run_subagent" in agent_sys
    # memory：调研结论落盘门槛（跨会话可复用 + 来源与日期）
    assert "跨会话可复用" in agent_sys and "抓取日期" in agent_sys

    # 按需 research 模块：Low/Medium/High 三档 + 场景映射 + 4 条反模式 + 子代理隔离
    research_sys, _ = G.build_system(g, "agent", {"research"}, None, d)
    for needle in ("Low", "Medium", "High", "Anchoring", "Procrastination test", "Confirmation bias", "Stakes mismatch"):
        assert needle in research_sys, f"missing {needle} in research_core"

    # 真实图硬护栏：第 1 次 web_search 只触发 research；第 2 次 web_fetch 触发 research_isolation
    msgs = [
        {"role": "user", "content": "做个海外 SaaS"},
        _call("web_search", {"query": "verified stripe saas leaderboard 2026"}),
        {"role": "tool", "tool_call_id": "c1", "content": "hits"},
        _call("web_fetch", {"url": "https://example.com/leaderboard"}),
        {"role": "tool", "tool_call_id": "c1", "content": "page"},
    ]
    plans = G.plan_tail(g, "agent", msgs, set())
    assert plans == [
        G.TailPlan(anchor=3, modules=["research"], unknown=[]),
        G.TailPlan(anchor=5, modules=["research_isolation"], unknown=[]),
    ], plans
    # research_isolation 不暴露到 pullable_ids（纯执行期护栏）
    assert "research_isolation" not in G.pullable_ids(g)


def test_rule_leverage_routing_and_safety_boundaries():
    g, d = G.load_default_graph()
    # head 仅按 network_capture 触发，不进入 engineering 或普通 research 默认前缀（节省 ~2.2k chars）
    _, eng_blocks = G.build_system(g, "agent", {"engineering"}, None, d)
    assert "rule_leverage" not in eng_blocks
    _, res_blocks = G.build_system(g, "agent", {"research"}, None, d)
    assert "rule_leverage" not in res_blocks

    sys_txt, blocks = G.build_system(g, "agent", {"network_capture"}, None, d)
    assert "rule_leverage" in blocks, blocks
    for marker in (
        "Read primary rules first",
        "Separate paper rules from actual enforcement",
        "Compliant leverage",
        "Fragile reliance",
        "Account/ban red line",
        "system_invariants",
        "CAPTCHAs",
    ):
        assert marker in sys_txt, f"missing {marker} for flag=network_capture"

    # tail 在 http_request / capture / capture_start 首次调用后挂载
    for tool_name in ("http_request", "capture", "capture_start"):
        msgs = [
            {"role": "user", "content": "查一下接口限制"},
            _call(tool_name, {}),
            {"role": "tool", "tool_call_id": "c1", "content": "429"},
        ]
        plans = G.plan_tail(g, "agent", msgs, set())
        assert any("rule_leverage" in p.modules for p in plans), (tool_name, plans)

    # pull + load_guide 目录一致
    assert "rule_leverage" in G.pullable_ids(g)
    for cat_name in ("tools.json", "tools_01431.json"):
        arr = G.json.load(open(os.path.join(d, cat_name), encoding="utf-8"))
        lg = next(t["function"] for t in arr if (t.get("function") or {}).get("name") == "load_guide")
        assert "rule_leverage" in lg["description"], cat_name


def test_images_pull_tail_and_prompt_char_budgets():
    g, d = G.load_default_graph()
    # images 不再占 unjudged 首轮前缀，改为 pull + tail(["generate"]) + generate 描述引导
    for flags in (set(), {"unjudged"}, {"engineering"}, {"design"}):
        _, blocks = G.build_system(g, "agent", flags, None, d)
        assert "images" not in blocks, (flags, blocks)

    msgs = [
        {"role": "user", "content": "做一张小红书封面"},
        _call("generate", {"kind": "image", "prompt": "cover", "dest": "cover.png"}),
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ]
    plans = G.plan_tail(g, "agent", msgs, set())
    assert any("images" in p.modules for p in plans), plans
    assert "images" in G.pullable_ids(g)

    arr87 = G.json.load(open(os.path.join(d, "tools_01431.json"), encoding="utf-8"))
    gen = next(t["function"] for t in arr87 if (t.get("function") or {}).get("name") == "generate")
    assert 'load_guide(id="images")' in gen["description"]

    # 统一按字符数设预算上限，防止 core / 重型模式继续无序膨胀
    budgets = [
        ("agent", set(), 16_800),
        ("agent", {"engineering"}, 21_300),
        ("agent", {"research"}, 26_000),
        ("agent", {"design"}, 26_000),
    ]
    for mode, flags, cap in budgets:
        txt, _ = G.build_system(g, mode, flags, None, d)
        assert len(txt) <= cap, f"{mode} {sorted(flags)} grew to {len(txt)} chars (cap {cap})"


def test_correction_discipline_in_agent_core():
    g, d = G.load_default_graph()
    agent_sys, agent_blocks = G.build_system(g, "agent", {"engineering"}, None, d)
    assert "agent_core" in agent_blocks
    for marker in (
        "Three request shapes",
        "Turn endings:",
        "shall I continue?",
        "Correction discipline",
        "change the user's code, conclusion, or decision",
        "no apology essay",
        "never bring up a settled mistake again",
        "are you sure?",
        "proof you were wrong",
    ):
        assert marker in agent_sys, f"missing correction marker: {marker}"
    for pull_id in ("delivery_contract", "corrections", "temperament", "humor", "lateral_craft"):
        assert pull_id in G.pullable_ids(g), f"missing pull-only module: {pull_id}"
        assert pull_id not in agent_blocks, f"pull-only module {pull_id} leaked into head"
    # 不与 truth_core 重复核心条款
    ac = open(os.path.join(d, "agent_core.txt"), encoding="utf-8").read()
    assert "Partial work is not completion" not in ac


def test_format_contract_is_explicit_and_never_suppressed():
    g, d = G.load_default_graph()
    agent_core = open(os.path.join(d, "agent_core.txt"), encoding="utf-8").read()
    answer_core = open(os.path.join(d, "answer_core.txt"), encoding="utf-8").read()
    voice = open(os.path.join(d, "voice.txt"), encoding="utf-8").read()
    professional = open(os.path.join(d, "answer_professional.txt"), encoding="utf-8").read()
    # "write plainly" reads as a ban on Markdown headers/bold/lists to light models;
    # keep the colleague tone but say explicitly that tone is not layout.
    assert "write plainly" not in agent_core
    assert "talk like a colleague at the desk" in agent_core
    assert "Plain speech is tone, not layout" in agent_core
    assert "Markdown structure below" in agent_core
    # The always-on contract must name the trigger, the mandatory markup, the four-color
    # markup mapping, the card syntaxes, and the short-reply exception.
    for needle in (
        "结构化输出（硬契约）",
        "口语简洁 ≠ 一整块无格式纯文本",
        "回复超过 3–4 行",
        "**必须**用 Markdown 分层",
        "`##` 小标题分层（标题蓝",
        "整行加粗只作子标题",
        "段首/列表首 `**加粗**` 导视词（导视绿）",
        "`**重点**`（重点红）",
        "链接或 `**导视词**（元信息）`（棕金）",
        "禁止输出多段 0 标记的纯文本墙",
        "简单问答不套卡",
        "寒暄保持简短",
        "格式示例",
        "```ol-compare",
        "`done/active/warn/pending|标题|阶段|说明`",
        "`pass/warn/fail/skip|项|备注`",
    ):
        assert needle in answer_core, f"answer_core missing format contract marker: {needle}"
    assert "口语只管措辞，不管版式" in answer_core, "answer_core missing tone-vs-layout decoupling clause: 口语只管措辞，不管版式"
    assert "「一是…二是…」" in answer_core, "answer_core missing explicit ban on 「一是…二是…」 prose"
    assert answer_core.index("口语只管措辞，不管版式") < answer_core.index("结构化输出（硬契约）"), (
        "answer_core tone-vs-layout decoupling clause must appear before 结构化输出（硬契约）"
    )
    for card in ("ol-compare", "ol-steps", "ol-cards", "ol-summary", "ol-kpi", "ol-spec", "ol-check"):
        assert f"`{card}`" in answer_core, f"answer_core missing card syntax: {card}"
    # Other surfaces must not contradict the contract for multi-point answers.
    assert "Do not add headings, bold, or a list to a short answer" not in voice
    assert "one-to-two-line answer" in voice
    assert "still uses the Markdown hierarchy" in voice
    assert "never deliver a bare multi-paragraph plain-text wall" in professional
    assert "`##` sub-headings" in professional


def test_hand_off_to_session_contract_and_no_auto_reopen():
    g, d = G.load_default_graph()
    agent_core = open(os.path.join(d, "agent_core.txt"), encoding="utf-8").read()
    assert "Never call hand_off_to_session unless the user explicitly asks" in agent_core
    assert "remaining_plan" in agent_core
    arr = G.json.load(open(os.path.join(d, "tools_01431.json"), encoding="utf-8"))
    handoff = next(t["function"] for t in arr if (t.get("function") or {}).get("name") == "hand_off_to_session")
    desc = handoff.get("description", "")
    assert "NEVER call" in desc
    assert "explicitly asks" in desc
    for req in ("original user goal", "constraints", "conclusions", "paths", "next steps"):
        assert req in desc, f"hand_off_to_session description missing {req}"


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")

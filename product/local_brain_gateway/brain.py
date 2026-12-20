#!/usr/bin/env python3
"""Prompt-assembly logic (no web deps) — faithful subset of server/prompts.rs assemble_into.
Includes: prompt_graph modules, tool injection policy, tool-description refill, tool budget,
subagent persona, design blueprint + colour contract, context-only early return, knowledge RAG."""
import os, sys, json, pathlib, hashlib, threading, re
import knowledge as K
import local_skills
import context_policy
import tool_policy
import code_map_bridge
from agent_health import inspect_result, relay_prompt_pollution, wall_state
try:
    import prompt_graph_v3 as _PG3  # 0.14.31 v3 prompt-graph engine
except Exception:  # pragma: no cover
    _PG3 = None

_HERE = pathlib.Path(__file__).resolve().parent
_PROFILE = os.environ.get("OPENLUMIND_PROFILE", "").strip().lower()
_IS_NEXT_PROFILE = _PROFILE == "next"
_IS_LEGACY_PROFILE = _PROFILE == "legacy"
_NEXT_RESOURCES = _HERE / "next_resources"
_LEGACY_RESOURCES = _HERE / "legacy_resources"
if _IS_NEXT_PROFILE:
    _DEFAULT_PROMPTS = (
        pathlib.Path(os.environ["OPENLUMIND_PROMPTS_V3_DIR"])
        if os.environ.get("OPENLUMIND_PROMPTS_V3_DIR")
        else (_NEXT_RESOURCES / "prompts_v3")
    )
    _DEFAULT_KNOWLEDGE = _NEXT_RESOURCES / "knowledge"
else:
    # Preserve explicit legacy/non-Next source-mode defaults when not running under Next profile.
    _DEFAULT_PROMPTS = _LEGACY_RESOURCES / "prompts"
    _SERVER_KNOWLEDGE = _HERE.parent / "server" / "knowledge"
    _DEFAULT_KNOWLEDGE = _SERVER_KNOWLEDGE if _SERVER_KNOWLEDGE.is_dir() else (_LEGACY_RESOURCES / "knowledge")
PROMPTS_DIR = pathlib.Path(os.environ.get("PROMPTS_DIR") or str(_DEFAULT_PROMPTS)).resolve()
KNOWLEDGE_DIR = pathlib.Path(os.environ.get("KNOWLEDGE_DIR") or str(_DEFAULT_KNOWLEDGE)).resolve()
if _IS_NEXT_PROFILE:
    for _req_rel in ("prompt_graph.json", "tools_01431.json", "tools.json", "truth_core.txt"):
        if not (PROMPTS_DIR / _req_rel).is_file():
            raise RuntimeError(f"Next profile missing required prompt resource: {PROMPTS_DIR / _req_rel}")
    if not KNOWLEDGE_DIR.is_dir():
        raise RuntimeError(f"Next profile missing required knowledge directory: {KNOWLEDGE_DIR}")

PROMPT_NAMES = ["agent_core","reasoning","agent_engineering","defect_hunting","agent_collaboration",
  "agent_research","agent_automation","truthfulness","answer_quality","chat","plan","explorer","reviewer",
  "design_core","design_tokens","design_implementation","design_components","design_scaffold","design_content",
  "design_data","design_engineering","design_motion","design_verification","subagent_system","worker_system","git_guide"]

def _load(name, default=""):
    try: return (PROMPTS_DIR / name).read_text(encoding="utf-8")
    except Exception: return default

def _load_persona(name):
    if _v3_enabled():
        try:
            txt = (_SERVER_PROMPTS / name).read_text(encoding="utf-8")
            if txt.strip():
                return txt
        except Exception:
            pass
    return _load(name)

GRAPH = json.loads(_load("prompt_graph.json", '{"modes":{},"agent":{},"design":{}}') or "{}")
_TOOLS = json.loads(_load("tools.json", "[]") or "[]")
TOOL_BY_NAME = {}
for t in _TOOLS:
    fn = t.get("function", t); n = fn.get("name")
    if n: TOOL_BY_NAME[n] = t

# ---------- v3 tool catalog (0.14.31 server/prompts/tools.json, 144) + prompts.rs policy ----------
# The v2 path uses the approved 0908 catalog (142). The v3 path uses the server's
# 144-tool catalog and prompts.rs's exact allowed_static_tool policy (which deliberately
# does NOT deny `automation`/`remote` in read-only modes, and DOES deny office_write/
# office_edit/stop_demo/visual_explain).
# v3 prompt/tools source: env override lets the frozen bundle point at its bundled
# `prompts_v3/` (OPENLUMIND_PROMPTS_V3_DIR); Next and default source mode use
# `next_resources/prompts_v3` (never silently falling back to shared server prompts).
if os.environ.get("OPENLUMIND_PROMPTS_V3_DIR"):
    _SERVER_PROMPTS = pathlib.Path(os.environ["OPENLUMIND_PROMPTS_V3_DIR"])
elif _IS_LEGACY_PROFILE:
    _SERVER_PROMPTS = _HERE.parent / "server" / "prompts"
else:
    _SERVER_PROMPTS = _NEXT_RESOURCES / "prompts_v3"


_REPAIR_BLOCK = re.compile(r'<repair_policy>.*?</repair_policy>', re.S)


def _read_repair_policy():
    # v2 回退只换装配图，不得回退全局契约。资源损坏必须在启动时暴露。
    source = _SERVER_PROMPTS / 'truth_core.txt'
    # Only explicit legacy profile may traverse a symlinked compatibility bundle;
    # Next and default modes must fail closed on missing standalone resources.
    if (_IS_LEGACY_PROFILE and 'OPENLUMIND_PROMPTS_V3_DIR' not in os.environ
            and not _SERVER_PROMPTS.exists() and _LEGACY_RESOURCES.is_symlink()):
        source = _LEGACY_RESOURCES.resolve(strict=True).parents[1] / 'server/prompts/truth_core.txt'
    text = source.read_text(encoding='utf-8')
    if text.count('<repair_policy>') == text.count('</repair_policy>') == 1:
        block = _REPAIR_BLOCK.search(text)
        if block and block[0][len('<repair_policy>'):-len('</repair_policy>')].strip():
            return block[0]
    raise RuntimeError('truth_core.txt: expected one nonempty repair_policy')


_REPAIR_POLICY = _read_repair_policy()
# 老客户端按 version 复用角色缓存；旧指纹只计算了 v2，升级后仍可能取到旧角色。
VERSION = hashlib.sha256((''.join(_load(n + '.txt') for n in PROMPT_NAMES) + _REPAIR_POLICY).encode()).hexdigest()[:16]


def _ensure_task_policy(body, wire='openai'):
    """Only change instruction text. Preserve block metadata, messages and cache prefixes."""
    slots = []
    def collect(owner, key):
        value = owner.get(key)
        if isinstance(value, str):
            slots.append((owner, key))
        elif isinstance(value, list):
            slots.extend((b, 'text') for b in value if isinstance(b, dict) and
                         b.get('type') in ('text', 'input_text') and isinstance(b.get('text'), str))

    if wire == 'anthropic':
        collect(body, 'system')
    else:
        for msg in body.get('messages', []):
            if isinstance(msg, dict) and msg.get('role') == 'system':
                collect(msg, 'content')
    seen = False
    def canonical(_match):
        nonlocal seen
        if seen:
            return ''
        seen = True
        return _REPAIR_POLICY

    for owner, key in slots:
        if '<repair_policy>' in owner[key]:
            owner[key] = _REPAIR_BLOCK.sub(canonical, owner[key])
    if not seen:
        if not slots:
            raise RuntimeError('Task request lacks system instructions for repair_policy')
        if wire == 'openai' and any(m.get('role') == 'system' and 'x_ide_k' in m
                                    for m in body.get('messages', []) if isinstance(m, dict)):
            # 客户端按键恢复原文时会丢弃追加的后缀。独立无键块会按原样保留。
            body['messages'].insert(0, {'role': 'system', 'content': _REPAIR_POLICY})
        else:
            owner, key = slots[0]
            owner[key] += '\n\n' + _REPAIR_POLICY
    return body

def _load_tools_map(path):
    try:
        arr = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    except Exception:
        return {}
    m = {}
    for t in arr:
        fn = t.get("function", t); n = fn.get("name")
        if n: m[n] = t
    return m
TOOL_BY_NAME_V3 = _load_tools_map(_SERVER_PROMPTS / "tools.json")
# 0.14.32 收敛后的 92 工具主目录（0.14.31 87 + advisor + probe_env/openapi_parser/docker_compose_up）（git/gh/fs/lsp/terminal/lookup/repo/generate/capture/design/live/scaffold/sessions/app/mobile/plugin/...）。
# 合并查找表以 0.14.31 87 工具为优先（92 目录含 0.14.32 三个低风险工具），同名工具（ask_user/schedule/search/read_file/run_subagent 等）
# 拿到新版参数 schema；旧 144 目录保留为兼容兜底（office_read/git_push/run_cmd 等仍可解析）。
TOOL_BY_NAME_01431 = _load_tools_map(_SERVER_PROMPTS / "tools_01431.json")
TOOL_LOOKUP_V3 = {**TOOL_BY_NAME_V3, **TOOL_BY_NAME_01431}
_CHAT_ALLOW_V3 = {"web_search","web_fetch","knowledge_search","wiki_search","arxiv_search","crossref_search",
  "openalex_search","pubmed_search","pubchem_search","clinical_trials_search","steam_search","local_discovery",
  "live_environment","ask_user","lookup","live","search_tools"}
_RO_DENY_V3 = {"write_file","edit_file","multi_edit","delete_path","move_path","run_worker","create_dir","copy_path",
  "format_file","run_cmd","run_in_terminal","deploy_site","git_commit","git_branch","git_push","git_clone","git_pull",
  "git_stash","git_stash_pop","gh_pr_create","gh_pr_reply","generate_wiki","game_scaffold","web_scaffold",
  "generate_image","generate_3d","generate_sound","generate_music","generate_voice","auto_rig","generate_motion",
  "generate_texture","download_file","download_asset","computer","stop_demo","visual_explain","save_skill","learn_design",
  "office_write","office_edit","ui_click","db_query","create_project","docker_compose_up","capture_replay","capture_start",
  # 0.14.31 consolidated mutating tools denied in read-only modes (plan / explorer / reviewer)
  "bash","pwsh","fs","terminal","generate","app","mobile","plugin","enter_worktree","exit_worktree",
  "notebook_edit","api_keys","relay","devices","teach","workflow","scaffold","sync_with_base_branch"}
# note: `automation` and `remote` are intentionally NOT denied in read-only modes (client
# judges them per-call; denying wholesale hid their usable half) — matches prompts.rs.
_SUBAGENT_DENY_V3 = {"deploy_site","git_commit","git_push","git_branch","git_clone","git_pull","git_stash",
  "git_stash_pop","gh_pr_create","gh_pr_reply","remote","automation","ui_click","worktree","delete_path","move_path",
  "enter_worktree","exit_worktree","mobile","plugin"}
def allows_advisor(mode):
    """主动咨询可用于只读规划。自动咨询仍由 advisor_needed 独立判断。"""
    return mode in ('agent', 'ui', 'plan')


def allowed_static_tool_v3(mode, name):
    if name == "advisor": return allows_advisor(mode)
    if mode == "chat": return name in _CHAT_ALLOW_V3
    if mode in ("plan","explorer","reviewer"): return name not in _RO_DENY_V3
    if mode in ("agent","ui"): return True
    if mode == "subagent": return name not in _SUBAGENT_DENY_V3
    return False
_KI = None
def knowledge_index():
    global _KI
    if _KI is None: _KI = K.get(KNOWLEDGE_DIR)
    return _KI

# ---------- v3 prompt-graph (0.14.31) ----------
# Next and default source mode load standalone next_resources/prompts_v3 (never
# silently falling back to shared server prompts or v2 compatibility inputs).
_V3_CACHE = {"loaded": False, "graph": None, "dir": None}
_V3_LOCK = threading.Lock()
def _v3_graph():
    if _PG3 is None:
        if _IS_NEXT_PROFILE:
            raise RuntimeError("Next profile requires prompt_graph_v3 engine")
        return None, None
    if not _V3_CACHE["loaded"]:
        with _V3_LOCK:
            if not _V3_CACHE["loaded"]:
                try:
                    g, d = _PG3.load_default_graph()
                    _V3_CACHE["graph"], _V3_CACHE["dir"] = g, d
                except Exception as exc:
                    _V3_CACHE["graph"], _V3_CACHE["dir"] = None, None
                    if _IS_NEXT_PROFILE:
                        raise RuntimeError(f"Next profile failed to load v3 prompt graph: {exc}") from exc
                    print(f"[brain] v3 prompt graph load failed: {exc}", file=sys.stderr, flush=True)
                finally:
                    _V3_CACHE["loaded"] = True
    return _V3_CACHE["graph"], _V3_CACHE["dir"]
def _v3_enabled():
    enabled = os.environ.get("OPENLUMIND_PROMPT_GRAPH", "v3").strip().lower() == "v3"
    if _IS_NEXT_PROFILE and not enabled:
        raise RuntimeError("Next profile requires OPENLUMIND_PROMPT_GRAPH=v3")
    return enabled
def _use_consolidated_tools():
    """默认启用 0.14.32 收敛后的 92 工具集；设置 OPENLUMIND_TOOL_CATALOG=legacy144 可退回旧 144 表。"""
    mode = os.environ.get("OPENLUMIND_TOOL_CATALOG", "01431").strip().lower()
    return mode != "legacy144" and bool(TOOL_BY_NAME_01431)
def active_tool_catalog():
    """下一次请求默认下发的那张工具表（`/health`、`/api/ide-prompts` 与未带 `x-ide-tools` 兜底共用）。

    v3 开启且存在 `tools_01431.json` 时默认使用收敛后的 92 工具目录（相比旧 144 工具表体积减少约 30%，
    消除重复动作工具并对齐 0.14.31 前端参数）；显式设 `OPENLUMIND_TOOL_CATALOG=legacy144` 可退回 144 表，
    关闭 v3 或 v3 目录为空时退回 v2（142）。
    """
    if _v3_enabled() and TOOL_BY_NAME_V3:
        return TOOL_BY_NAME_01431 if _use_consolidated_tools() else TOOL_BY_NAME_V3
    return TOOL_BY_NAME
def _routing_flags(sem):
    rf = set(sem)
    ui = os.environ.get("OPENLUMIND_UI_GUIDE")
    if ui == "0": rf = {f for f in rf if not f.startswith("design")}
    elif ui == "always": rf.add("design")
    return rf
def build_system_v3(mode, sem, extra, body):
    g, d = _v3_graph()
    if g is None: raise RuntimeError("v3 prompt graph unavailable")
    model = body.get("model") if isinstance(body, dict) else None
    txt, _blocks = _PG3.build_system(g, mode, set(sem), model, d,
                                     ui_env=os.environ.get("OPENLUMIND_UI_GUIDE"))
    for b in extra:
        if b: txt = (txt + "\n\n" + b).strip()
    head_ids = {m["id"] for m in _PG3.head_modules(g, mode, _routing_flags(sem))}
    return txt, head_ids


def _semantic_tail_hints(graph, messages):
    """从真实用户消息（含中途插话）提取要按需补载的设计信号。

    只生成尾部指南，不写回 head 旗标：本轮新增的设计层必须落在对话尾部，
    否则每个插话都会改写 messages[0] 并击穿整段前缀缓存。纯只读/后端任务
    在 `resolve_semantic_signals` 里被排除，不会因为出现“查看页面”“筛选”
    就把设计套件挂上来。
    """
    if os.environ.get("OPENLUMIND_UI_GUIDE") == "0":
        return None
    hints = {}
    ui_context = False
    for idx, msg in enumerate(messages or []):
        if not isinstance(msg, dict) or msg.get("role") != "user" or _is_harness_user_msg(msg):
            continue
        text = _msg_text(msg)
        if not isinstance(text, str) or not text.strip():
            continue
        hits = _PG3.signal_rule_hits(graph, text)
        signals, ui_context = _PG3.resolve_semantic_signals(hits, ui_context=ui_context)
        if signals:
            hints[idx] = signals
    return hints or None


def apply_tail_v3(mode, body, head_ids, wire="openai"):
    g, d = _v3_graph()
    if g is None or head_ids is None or mode == "chat": return
    try:
        msgs = body.get("messages") or []
        hints = _semantic_tail_hints(g, msgs)
        plans = _PG3.plan_tail(g, mode, msgs, set(head_ids), signals_by_index=hints)
        if not plans: return
        fam = _PG3.prompt_family(body.get("model") if isinstance(body, dict) else None)
        inserts = [(pl.anchor, _PG3.compose_tail_message(g, pl, fam, d)) for pl in plans]
        for anchor, content in reversed(inserts):
            idx = min(anchor, len(msgs))
            if wire == "anthropic" and idx > 0 and isinstance(msgs[idx - 1], dict) and msgs[idx - 1].get("role") == "user":
                prev_c = msgs[idx - 1].get("content")
                if isinstance(prev_c, list):
                    msgs[idx - 1]["content"] = list(prev_c) + [{"type": "text", "text": content}]
                elif isinstance(prev_c, str):
                    msgs[idx - 1]["content"] = [{"type": "text", "text": prev_c}, {"type": "text", "text": content}]
                else:
                    msgs[idx - 1]["content"] = [{"type": "text", "text": content}]
            elif wire == "anthropic" and idx < len(msgs) and isinstance(msgs[idx], dict) and msgs[idx].get("role") == "user":
                next_c = msgs[idx].get("content")
                if isinstance(next_c, list):
                    msgs[idx]["content"] = [{"type": "text", "text": content}] + list(next_c)
                elif isinstance(next_c, str):
                    msgs[idx]["content"] = [{"type": "text", "text": content}, {"type": "text", "text": next_c}]
                else:
                    msgs[idx]["content"] = [{"type": "text", "text": content}]
            else:
                msgs.insert(idx, {"role": "user", "content": content})
        body["messages"] = msgs
    except Exception:
        pass

# ---------- tool policy (port of allowed_static_tool) ----------
_CHAT_ALLOW = {"web_search","web_fetch","knowledge_search","wiki_search","arxiv_search","crossref_search",
  "openalex_search","pubmed_search","pubchem_search","clinical_trials_search","steam_search","local_discovery",
  "live_environment","ask_user"}
_RO_DENY = {"write_file","edit_file","multi_edit","delete_path","move_path","run_worker","create_dir","copy_path",
  "format_file","run_cmd","run_in_terminal","deploy_site","git_commit","git_branch","git_push","git_clone","git_pull",
  "git_stash","git_stash_pop","gh_pr_create","gh_pr_reply","generate_wiki","game_scaffold","web_scaffold",
  "generate_image","generate_3d","generate_sound","generate_music","generate_voice","auto_rig","generate_motion",
  "generate_texture","download_file","download_asset","automation","computer","save_skill","learn_design","ui_click",
  "db_query","remote","create_project","docker_compose_up","capture_replay","capture_start"}
_SUBAGENT_DENY = {"deploy_site","git_commit","git_push","git_branch","git_clone","git_pull","git_stash","git_stash_pop",
  "gh_pr_create","gh_pr_reply","remote","automation","ui_click","worktree","delete_path","move_path"}

def allowed_static_tool(mode, name):
    if mode == "chat": return name in _CHAT_ALLOW
    if mode in ("plan","explorer","reviewer"): return name not in _RO_DENY
    if mode in ("agent","ui","subagent"): return name not in (_SUBAGENT_DENY if mode=="subagent" else set())
    return False

# ---------- skill catalogue ----------
# read_skill 的工具描述承诺「system prompt lists skills as name: description」；
# 它一旦进了 144 工具表却没人兑现这句话，模型手里有工具却不知道能读哪个技能。
# 清单只在装配时按当前目录生成：用户删掉技能即消失，不需要改代码或重启。
# 描述按源文件的 400 字符上限保留，不截到 160：docx/xlsx 的触发词
# ("Triggers include: .docx, .xlsx…") 在 160 之后，截断会让只说 .docx、
# 没点名技能的请求失去触发依据。体积账：71 条约 17k，仍远低于工具表 166k。
_SKILL_DESC_CHARS = 400
_SKILL_NAME_NORM_RE = re.compile(r"[\s_/-]+")
_SKILL_SECTION_HEADS = ("# 可用技能", "# 常驻技能", "--- available skills")


def _norm_skill_name(name):
    return _SKILL_NAME_NORM_RE.sub("", str(name or "").strip().lower())


def _existing_system_text(body, wire="openai"):
    if not isinstance(body, dict):
        return ""
    if wire == "anthropic":
        ex = body.get("system")
        if isinstance(ex, str):
            return ex
        if isinstance(ex, list):
            return "\n".join(b.get("text") or "" for b in ex if isinstance(b, dict) and b.get("type") == "text")
        return ""
    msgs = body.get("messages") or []
    if msgs and isinstance(msgs[0], dict) and msgs[0].get("role") == "system":
        c = msgs[0].get("content")
        if isinstance(c, str):
            return c
        if isinstance(c, list):
            return "\n".join(p.get("text") or "" for p in c if isinstance(p, dict) and p.get("type") in ("text", "input_text"))
    return ""


def _client_listed_skill_names(text):
    """提取客户端 system 文本里已列出的技能名（归一化口径与前端 _findSkillByName 一致）。

    前端在 L0 下会通过 PJn 保留 `# 可用技能` / `# 常驻技能`（含内置 ui-design / simplify
    及 ~/.openlumind/skills 用户技能）。网关装配时排除这些同名条目，避免同一技能在系统提示词里
    中英文出现两遍或描述打架。
    """
    if not isinstance(text, str) or not text:
        return set()
    listed = set()
    in_section = False
    for raw in text.splitlines():
        line = raw.strip()
        low = line.lower()
        if any(low.startswith(h) for h in _SKILL_SECTION_HEADS):
            in_section = True
            continue
        if in_section:
            if (line.startswith("# ") and not any(low.startswith(h) for h in _SKILL_SECTION_HEADS)) or (
                line.startswith("--- ") and not low.startswith("--- available skills")
            ):
                in_section = False
                continue
            if line.startswith("- "):
                rest = line[2:].strip()
                # 支持 "- name：desc"、"- name: desc"、"- name（常驻）"、"- name（常驻）：desc"
                m = re.match(r"^([^:：（）()]+)", rest)
                if m:
                    key = _norm_skill_name(m.group(1))
                    if key:
                        listed.add(key)
            elif line.startswith("## 技能"):
                m = re.match(r"^##\s*技能\s*\d+\s*[：:]\s*(.+)$", line)
                if m:
                    key = _norm_skill_name(m.group(1))
                    if key:
                        listed.add(key)
    return listed


_ASSEMBLED_MARKERS_CACHE = None


def _assembled_markers():
    """网关自己装配出的 system 首行指纹，用于识别已走过 /api/ide/assemble 的请求。"""
    global _ASSEMBLED_MARKERS_CACHE
    if _ASSEMBLED_MARKERS_CACHE is not None:
        return _ASSEMBLED_MARKERS_CACHE
    markers = [
        "<repair_policy>", "<agent_core>", "<chat>", "<plan>", "<explorer>", "<reviewer>",
        "你是 OpenLumind 助手。用户这句话只是在提供位置上下文",
    ]
    for name in ("system_invariants", "chat", "plan", "explorer", "reviewer", "subagent_system", "worker_system"):
        txt = _load_persona(name + ".txt") or _load(name + ".txt")
        for line in (txt or "").splitlines():
            s = line.strip()
            if len(s) >= 12:
                markers.append(s)
                break
    _ASSEMBLED_MARKERS_CACHE = tuple(dict.fromkeys(markers))
    return _ASSEMBLED_MARKERS_CACHE


def _is_already_assembled(body, headers, wire="openai"):
    """识别已由 /api/ide/assemble 装配过的请求，防止 /v1/chat/completions 二次重复装配。

    0.14.31 客户端在 localAssemble 路径下会先 POST /api/ide/assemble（带 x-ide-mode /
    x-ide-tools），拿到完整 system + tools 后，再通过 X_e 剥掉所有 x-ide-* 头把请求发往
    /v1/chat/completions。若 /v1/chat/completions 再跑一遍 brain.prepare()，会把 37KB
    v3 提示词和 89 条技能清单整份再前置一遍、并把 144 个工具全量盖进去，每轮平白多花
    ~5 万 token。
    """
    has_mode = bool((headers.get("x-ide-mode") or "").strip())
    has_tools_hdr = bool((headers.get("x-ide-tools") or "").strip())
    has_sem = bool(_semantic_names(headers))
    if has_mode or has_tools_hdr or has_sem:
        return False
    head = _existing_system_text(body, wire).lstrip()[:512]
    if not head:
        return False
    return any(head.startswith(m) for m in _assembled_markers())


def _is_aux_request(body, headers, wire="openai"):
    """识别 IDE 辅助调用（意图裁决、风险审查、选区改代码 edit_transform、符号翻译等）。

    这类请求自带专用 system 提示词，不应被当成默认 agent 会话强行前置 40k+ Agent 提示词、
    89 条技能清单和 144 个工具。
    """
    if (headers.get("x-ide-aux") or "").strip():
        return True
    if _is_already_assembled(body, headers, wire=wire):
        # 旧角色缓存不能跳过全局规则，只跳过完整前缀和工具表。
        _ensure_task_policy(body, wire)
        return True
    has_mode = bool((headers.get("x-ide-mode") or "").strip())
    has_tools_hdr = bool((headers.get("x-ide-tools") or "").strip())
    has_sem = bool(_semantic_names(headers))
    if not has_mode and not has_tools_hdr and not has_sem:
        ex_sys = _existing_system_text(body, wire).strip()
        has_body_tools = bool(body.get("tools")) if isinstance(body, dict) else False
        if ex_sys and not has_body_tools:
            return True
    return False


def _skill_catalog_allowed(mode, policy, tnames, body):
    """仅当当前模式允许 read_skill 且本轮实际暴露了 read_skill 工具时才注入技能清单。

    避免给显式窄工具请求（不含 read_skill）白白塞入 ~8k token 技能目录并要求
    `MUST call read_skill`，导致提示词指令与可用工具集脱节。
    """
    if not policy(mode, "read_skill"):
        return False
    if "read_skill" in tnames:
        return True
    existing = body.get("tools") if isinstance(body, dict) else None
    if isinstance(existing, list):
        for t in existing:
            if isinstance(t, dict):
                fn = t.get("function") if isinstance(t.get("function"), dict) else t
                if fn.get("name") == "read_skill":
                    return True
    return False


def skills_catalog_block(exclude_names=None):
    try:
        items = local_skills.list_skills()
    except Exception:
        return None
    if not items:
        return None
    excluded = {_norm_skill_name(n) for n in (exclude_names or ()) if n}
    # 与当前 agent 侧一致：清单常驻 + 强制先读再答，不只是"可以读"。
    # 只有"read the matching one"的建议语气时，T5(只说 .docx 未点名技能)
    # 和 T10(设计类靠描述判断)在真实模型上不触发；补上 MUST 后复测。
    header = (
        "--- available skills (additional built-in; name: description) ---"
        if excluded else
        "--- available skills (name: description) ---"
    )
    lines = [
        header,
        "If a skill matches the task, you MUST call read_skill to load its full instructions before answering — do not rely on this one-line summary, and do not guess skill names. Read only the matching one(s).",
    ]
    for s in items:
        name = str(s.get("name") or "").strip()
        if not name or _norm_skill_name(name) in excluded:
            continue
        desc = " ".join(str(s.get("description") or "").split())[:_SKILL_DESC_CHARS]
        lines.append(f"- {name}: {desc}" if desc else f"- {name}")
    return "\n".join(lines) if len(lines) > 2 else None

# ---------- prompt graph ----------
DESIGN_FLAGS = {"design","design_implementation","design_scaffold","design_components","design_tokens",
                "design_motion","design_content","design_data","design_verification","design_research"}

def modules_for(mode, sem):
    g = GRAPH
    if mode in g.get("modes", {}): return list(g["modes"][mode])
    mods = list(g.get("agent", {}).get("base", ["agent_core","reasoning","truthfulness","answer_quality"]))
    for flag, key in [("engineering","engineering"),("defects","defects"),("collaboration","collaboration"),
                      ("research","research"),("automation","automation"),("git","git")]:
        if flag in sem or (flag == "engineering" and not sem): mods += g.get("agent", {}).get(key, [])
    if sem & DESIGN_FLAGS:
        d = g.get("design", {}); mods += d.get("base", []) + d.get("implementation", [])
    return mods

def build_system(mode, sem, extra_blocks=None):
    blocks = []
    for name in modules_for(mode, sem):
        txt = _load(name + ".txt")
        if txt.strip(): blocks.append("<%s>\n%s\n</%s>" % (name, txt.strip(), name))
    sys = "\n\n".join(blocks)
    if extra_blocks:
        for b in extra_blocks:
            if b: sys = (sys + "\n\n" + b).strip()
    return sys

# ---------- tools ----------
def _names(header_val):
    out, seen = [], set()
    for raw in (header_val or "").split(","):
        s = raw.strip()
        if not s:
            continue
        base = s.split("@", 1)[0].strip()
        if base and base not in seen:
            seen.add(base)
            out.append(base)
    return out

def _restrict_aux_tools(body, headers):
    """辅助请求不注入目录，但客户端带来的工具仍受当前模式约束。"""
    policy = allowed_static_tool_v3 if _v3_enabled() and TOOL_BY_NAME_V3 else allowed_static_tool
    tool_policy.restrict_aux(body, headers, _names, policy)
    return body


def _loadable_hint_block(mode, loadable, tool_by_name, policy):
    allowed = [n for n in loadable if n in tool_by_name and policy(mode, n)]
    if not allowed:
        return None
    return (
        "<loadable_tools>\n"
        "以下扩展工具处于延迟加载状态；需要时先调用 search_tools 按名称或关键词检索后再使用：\n"
        + ", ".join(allowed)
        + "\n</loadable_tools>"
    )


def inject_static_tools(mode, names, body, tool_by_name=None, policy=None):
    tbn = tool_by_name if tool_by_name is not None else TOOL_BY_NAME
    pol = policy if policy is not None else allowed_static_tool
    picked = [tbn[n] for n in names if n in tbn and pol(mode, n)]
    if not picked: return
    existing = body.get("tools") or []
    have = {(t.get("function", t)).get("name") for t in existing}
    body["tools"] = list(existing) + [t for t in picked if (t.get("function", t)).get("name") not in have]

def refill_tool_descriptions(body, tool_by_name=None):
    tbn = tool_by_name if tool_by_name is not None else TOOL_BY_NAME
    arr = body.get("tools")
    if not isinstance(arr, list): return
    out = []
    for t in arr:
        fn = t.get("function", t); name = fn.get("name"); desc = (fn.get("description") or "").strip()
        if name in tbn and len(desc) < 20:
            # 旧客户端会剥去描述或只传名字。短描述本身不能证明参数也缺失，
            # 否则只允许 status 的 git 会被目录回填成包含 push 的完整工具。
            template = tbn[name]
            full = template.get("function", template)
            if not fn.get("parameters"):
                t = template
            elif fn["parameters"] == full.get("parameters"):
                filled = {**fn, "description": full.get("description", "")}
                t = {**t, "function": filled} if "function" in t else filled
        out.append(t)
    body["tools"] = out

MAX_FINAL_TOOLS_PER_REQUEST = 220
MAX_FINAL_TOOL_SCHEMA_BYTES = 256 * 1024
def enforce_final_tool_budget(body):
    tools = body.get("tools")
    if not isinstance(tools, list): return (0, 0)
    bounded, names, total = [], set(), 2
    for t in tools:
        fn = t.get("function", t); name = fn.get("name")
        if name is not None and name in names: continue
        if len(bounded) >= MAX_FINAL_TOOLS_PER_REQUEST: continue
        tb = len(json.dumps(t, ensure_ascii=False).encode("utf-8"))
        sep = 1 if bounded else 0
        if total + sep + tb > MAX_FINAL_TOOL_SCHEMA_BYTES: continue
        if name is not None: names.add(name)
        total += sep + tb; bounded.append(t)
    body["tools"] = bounded
    return (len(tools), len(bounded))

# ---------- message helpers ----------
def _msg_text(m):
    c = m.get("content")
    if isinstance(c, str): return c
    if isinstance(c, list): return " ".join(p.get("text","") for p in c if isinstance(p, dict))
    return None

_TAIL_KNOWLEDGE_PREFIX = "--- 平台知识库"


def _is_harness_user_msg(m):
    if not isinstance(m, dict):
        return False
    if m.get("role") != "user" and m.get("type") != "input_text":
        return False
    txt = (_msg_text(m) or m.get("text") or "").lstrip()
    if txt.startswith(_TAIL_KNOWLEDGE_PREFIX):
        return True
    if _PG3 is not None and txt.startswith(_PG3.TAIL_GUIDE_PREFIX):
        return True
    if txt.startswith("〔系统编排提示"):
        return True
    # 宿主/编排侧以 role=user 注入的伪用户消息：Code Map 检查结果、自动补救、
    # 本地上下文预算省略占位等。它们不是用户目标，允许被历史折叠/整轮淘汰。
    if txt.startswith("[宿主"):
        return True
    if txt.startswith(("[自动补救]", "【自动补救】", "[运行进度草稿纸")):
        return True
    if txt.startswith(_CONTEXT_OMITTED_PREFIX) and "自动省略" in txt:
        return True
    return False




# H6：外部工具/网页输出里的伪系统指令中和。
# 工具结果是不可信数据面：网页或工具输出里塞一个 <system>…</system>、[SYSTEM] …
# 或 〔系统指令〕… 块，模型会当成真系统指令执行。中和只拆标签外壳（系统指令边界
# 标记），不改动块内正文语义；真实 user 输入与网关自装配的 system 不在此列。
_FAKE_SYSTEM_TAG_RES = (
    re.compile(r"<\s*/?\s*system(?:\s[^>]*)?>", re.IGNORECASE),
    re.compile(r"<\s*/?\s*system[-_a-z0-9]*(?:\s[^>]*)?>", re.IGNORECASE),
    re.compile(r"<\s*/?\s*(?:system|instructions?)\s*>", re.IGNORECASE),
    re.compile(r"\[\s*SYSTEM\s*\]", re.IGNORECASE),
    re.compile(r"<!--\s*system[^>]*-->", re.IGNORECASE),
    re.compile(r"\u3014\s*(?:系统指令|系统提示|系统消息)\s*\u3015"),
    re.compile(r"【\s*(?:系统指令|系统提示|系统消息)\s*】"),
    re.compile(r"\u3014\s*系统编排提示[^\u3015]*\u3015"),
    re.compile(r"【\s*系统编排提示[^】]*】"),
)


def _neutralize_fake_system_tags(text):
    if not isinstance(text, str) or not text:
        return text
    out = text
    for rx in _FAKE_SYSTEM_TAG_RES:
        out = rx.sub("[外部数据-已中和伪指令标签]", out)
    return out


def _neutralize_external_segments(body, wire="openai"):
    """只处理工具结果段：OpenAI role==tool、Anthropic tool_result 块、Responses
    function_call_output。真 user 输入与 system 装配段原样不动，避免误杀正常正文。"""
    if not isinstance(body, dict):
        return body
    msgs = body.get("messages")
    if isinstance(msgs, list):
        for m in msgs:
            if not isinstance(m, dict):
                continue
            role = m.get("role")
            content = m.get("content")
            if role == "tool" and isinstance(content, str):
                m["content"] = _neutralize_fake_system_tags(content)
            elif isinstance(content, list):
                for part in content:
                    if not isinstance(part, dict):
                        continue
                    if part.get("type") in ("tool_result", "function_call_output"):
                        inner = part.get("content")
                        if isinstance(inner, str):
                            part["content"] = _neutralize_fake_system_tags(inner)
                        elif isinstance(inner, list):
                            for sub in inner:
                                if isinstance(sub, dict) and isinstance(sub.get("text"), str):
                                    sub["text"] = _neutralize_fake_system_tags(sub["text"])
                    elif role == "tool" and isinstance(part.get("text"), str):
                        part["text"] = _neutralize_fake_system_tags(part["text"])
    return body


_LEGACY_VOICE_LKN_RE = re.compile(
    r"-\s*Write it the way you would say it:\s*no markdown headings,\s*no \*\*bold\*\*,\s*"
    r"no numbered sections\s*[—-]+\s*even a long answer is paragraphs of talk,\s*"
    r"with a plain short list only for real step-by-step instructions\.\s*"
    r"Where this conflicts with more general formatting guidance elsewhere in your instructions,\s*this wins\."
)
_LEGACY_VOICE_BKN_NATURAL_RE = re.compile(
    r'Conversation style "natural" is active\. Talk to the user like a real person face to face: '
    r"plain everyday words, the point first, no markdown headings or \*\*bold\*\*, no assistant filler\s*[—-]+\s*"
    r"and still every point that matters\."
)
_LEGACY_VOICE_BKN_PLAYFUL_RE = re.compile(
    r'Conversation style "playful" is active\. Talk to the user like a real person with a sense of humor: '
    r"plain words, a joke or a meme where it lands, no markdown headings or \*\*bold\*\*, no assistant filler\s*[—-]+\s*"
    r"and still the full answer\."
)
_NORMALIZED_VOICE_LKN = (
    "- Keep the wording conversational and direct: use plain prose for 1–2 line short replies, "
    "and for any deliverable/file-list summary, verification result, multi-point answer, plan, steps, or comparison, "
    "follow the system Markdown layering contract (## headings, **bold** lead-ins/highlights, lists, callouts, and ol-* cards)."
)
_NORMALIZED_VOICE_BKN_NATURAL = (
    'Conversation style "natural" is active. Talk to the user like a real person face to face: '
    "plain everyday words, the point first, no assistant filler — and still every point that matters. "
    "Tone only shapes wording: short 1–2 line replies stay plain prose, while deliverable notes, verification results, "
    "and longer multi-point answers keep Markdown hierarchy (headings, **bold** lead-ins, lists, callouts, ol-* cards)."
)
_NORMALIZED_VOICE_BKN_PLAYFUL = (
    'Conversation style "playful" is active. Talk to the user like a real person with a sense of humor: '
    "plain words, a joke or a meme where it lands, no assistant filler — and still the full answer. "
    "Tone only shapes wording: short 1–2 line replies stay plain prose, while deliverable notes, verification results, "
    "and longer multi-point answers keep Markdown hierarchy (headings, **bold** lead-ins, lists, callouts, ol-* cards)."
)


def _normalize_legacy_voice_text(text):
    if not isinstance(text, str) or "no markdown headings" not in text:
        return text
    out = _LEGACY_VOICE_LKN_RE.sub(_NORMALIZED_VOICE_LKN, text)
    out = _LEGACY_VOICE_BKN_NATURAL_RE.sub(_NORMALIZED_VOICE_BKN_NATURAL, out)
    out = _LEGACY_VOICE_BKN_PLAYFUL_RE.sub(_NORMALIZED_VOICE_BKN_PLAYFUL, out)
    return out


def _normalize_legacy_voice_content(value):
    if isinstance(value, str):
        return _normalize_legacy_voice_text(value)
    if isinstance(value, list):
        for part in value:
            if not isinstance(part, dict):
                continue
            if isinstance(part.get("text"), str):
                part["text"] = _normalize_legacy_voice_text(part["text"])
            if "content" in part:
                part["content"] = _normalize_legacy_voice_content(part["content"])
    return value


def _normalize_legacy_voice_reminders(body):
    """Rewrite legacy 0.14.32 `<system-reminder>` voice bans in-place across all protocols."""
    if not isinstance(body, dict):
        return body
    if isinstance(body.get("instructions"), str):
        body["instructions"] = _normalize_legacy_voice_text(body["instructions"])
    if "system" in body:
        body["system"] = _normalize_legacy_voice_content(body["system"])
    for key in ("messages", "input"):
        seq = body.get(key)
        if isinstance(seq, str):
            body[key] = _normalize_legacy_voice_text(seq)
        elif isinstance(seq, list):
            for item in seq:
                if not isinstance(item, dict):
                    continue
                if isinstance(item.get("text"), str):
                    item["text"] = _normalize_legacy_voice_text(item["text"])
                if isinstance(item.get("output"), str):
                    item["output"] = _normalize_legacy_voice_text(item["output"])
                if "content" in item:
                    item["content"] = _normalize_legacy_voice_content(item["content"])
    return body


def _last_real_user_index(msgs):
    for i in range(len(msgs) - 1, -1, -1):
        m = msgs[i]
        if isinstance(m, dict) and m.get("role") == "user" and not _is_harness_user_msg(m):
            return i
    return None


def _inject_knowledge_tail(body, kb, wire="openai"):
    """把每轮随最新问题变化的 AUTO_KNOWLEDGE 注入尾部（最新 user 消息处），不改写 system。

    以前把 kb 塞进 extra 拼到 messages[0]（system prompt）里：用户每发一句新话，
    latest_user_request 变化 → kb 变化 → messages[0] 逐字节变化（diverged=0），直接击穿
    整段历史对话的 KV 缓存。改到尾部注入后，messages[0] 及之前所有历史轮次跨轮逐字节稳定，
    同轮内的多次工具循环位置也完全不变，大幅提升 Prompt Cache 命中率。
    """
    if not kb or not isinstance(body, dict):
        return
    msgs = body.get("messages")
    if not isinstance(msgs, list) or not msgs:
        return
    idx = _last_real_user_index(msgs)
    if idx is None:
        return
    if wire == "anthropic":
        target = msgs[idx]
        c = target.get("content")
        if isinstance(c, list):
            target["content"] = [{"type": "text", "text": kb}] + list(c)
        elif isinstance(c, str):
            target["content"] = [{"type": "text", "text": kb}, {"type": "text", "text": c}]
        else:
            target["content"] = [{"type": "text", "text": kb}]
    else:
        # 不带 x_ide_k，与 apply_tail_v3 一致：客户端 lve() 会原样保留在最新 user 消息之前。
        msgs.insert(idx, {"role": "user", "content": kb})
    body["messages"] = msgs


def latest_user_request(body):
    msgs = body.get("messages") or []
    idx = _last_real_user_index(msgs)
    return _msg_text(msgs[idx]) if idx is not None else None

def first_user_request(body):
    for m in body.get("messages") or []:
        if m.get("role") == "user": return _msg_text(m)
    return None

def subagent_role(headers, body):
    if (headers.get("x-ide-subagent-role") or "").lower() == "worker": return "worker"
    blob = json.dumps(body, ensure_ascii=False).lower()
    return "worker" if ("your role" in blob or "worker sub-agent" in blob) else "subagent"

# ---------- context-only early return (port) ----------
_LOC_PREFIX = ["我在","我现在在","我目前在","我住在","我居住在","我位于","我们在","我们现在在","我们目前在","我们住在",
  "我的地址是","我的地址为","我的位置是","我的位置为","i'm at","i am at","i'm located at","i am located at",
  "we're at","we are at","my address is","my location is"]
_TECH = ["代码","函数","文件","路由","路径","接口","项目","模块","组件","构建","编译","报错","部署","提交","分支","终端",
  "命令","脚本","数据库","端口","依赖","版本","测试","日志","页面","样式","变量","参数","仓库","服务器","前端","后端",
  "重构","调试","配置","接入",".js",".ts",".tsx",".py",".rs",".go",".json",".md",".yml",".toml","```","npm","git ",
  "cargo","docker","build","error","line ","step ","commit","branch","deploy","api","code","file","function","server","localhost"]
_ADDR = ["省","市","区","路","街","道","号","road","street","avenue","st.","ave"]

def is_opening_user_turn(body):
    user_turns = 0
    for m in body.get("messages") or []:
        r = m.get("role")
        if r == "user":
            user_turns += 1
            c = m.get("content")
            if isinstance(c, list) and any(isinstance(p, dict) and p.get("type")=="tool_result" for p in c):
                return False
        elif r == "assistant":
            return False
    return user_turns == 1

def is_context_only_location_statement(q):
    value = " ".join((q or "").split()).strip()
    if not value or len(value) > 180 or "?" in value or "？" in value: return False
    low = value.lower()
    if not any(low.startswith(p) for p in _LOC_PREFIX): return False
    if any(s in low for s in _TECH) or any(ch in value for ch in ["/","\\","`"]): return False
    if not (any(ch.isdigit() for ch in value) or any(a in low for a in _ADDR)): return False
    return True

# ---------- design blueprint + colour contract ----------
# 品类 -> (id, category, blueprint_query, typography, palette_kb_key)
_CATEGORIES = [
 (["cafe","coffee","bakery","restaurant","餐厅","咖啡","烘焙","美食"], "cafe","Cafe / coffee / bakery",
  "cafe coffee bakery restaurant dining menu warm hospitality editorial food photography","Fraunces display + Inter body","cafe"),
 (["hotel","lodge","resort","travel","酒店","民宿","旅游"], "lodge","Nature lodge / travel stay",
  "nature lodge cabin hotel resort travel booking stay warm forest editorial photography","Fraunces display + Inter body","nature lodge"),
 (["fintech","finance","invest","bank","金融","理财","支付"], "fintech","Finance / fintech",
  "fintech finance investment wealth banking dashboard analytics payments trustworthy light","Space Grotesk display + Inter body","fintech"),
 (["health","medical","clinic","医疗","健康","诊所","spa","yoga","wellness","美妆","美容","养生"], "health","Health / clinic / wellness",
  "healthcare medical clinic patient care health portal calm trustworthy light","DM Sans display + Inter body","health"),
 (["saas","dashboard","workflow","automation","后台","管理"], "saas","SaaS / tech / AI",
  "AI SaaS workflow automation chat productivity dashboard application light interface","Cal Sans / Space Grotesk display + Inter body","saas"),
 (["portfolio","agency","studio","magazine","作品集","杂志","工作室"], "editorial","Editorial / magazine / portfolio",
  "editorial magazine creative portfolio studio art gallery typography photography layout","Playfair Display / Newsreader display + Source Serif 4 body","editorial"),
 (["luxury","jewelry","fashion","奢侈品","珠宝","时尚"], "luxury","Luxury / jewelry / fashion",
  "luxury jewelry fashion premium retail editorial product photography dark refined","Cormorant Garamond / Marcellus display + Jost body","luxury"),
 (["education","course","school","教育","课程","学校"], "education","Education / kids",
  "education course learning school kids community playful clear dashboard","Space Grotesk display + Inter body","education"),
 (["real estate","property","房产","地产"], "realestate","Real estate / architecture",
  "real estate architecture property homes interior editorial listings premium neutral","Marcellus display + Inter body","real estate"),
 (["nonprofit","charity","donation","公益","慈善"], "nonprofit","Nonprofit / charity",
  "nonprofit charity community impact donation volunteer warm trustworthy photography","Fraunces display + Inter body","nonprofit"),
 (["pet","veterinary","宠物"], "pets","Pets / vet",
  "pets veterinary animal care clinic adoption service friendly photography","Space Grotesk display + Inter body","pets"),
]
_NEUTRAL = ("neutral-brand","Modern product / service website",
  "modern product service website light editorial responsive layout visual hierarchy","Space Grotesk display + Inter body",None)

def design_color_direction(req):
    r = (req or "").lower()
    for kws, cid, cat, bq, typ, kb in _CATEGORIES:
        if any(k in r for k in kws):
            return {"id":cid,"category":cat,"blueprint_query":bq,"typography":typ,"palette_kb":kb,"source":"enterprise-standard#Curated Palette Library — "+cat}
    cid, cat, bq, typ, kb = _NEUTRAL
    return {"id":cid,"category":cat,"blueprint_query":bq,"typography":typ,"palette_kb":kb,"source":"enterprise-standard#Curated Palette Library — "+cat}

def _design_domain():
    return K.design_domain(KNOWLEDGE_DIR)


def curated_palette_line(kb):
    if not kb: return None
    try:
        design_dir = _design_domain()
        text = (KNOWLEDGE_DIR / design_dir / "enterprise-standard.md").read_text(encoding="utf-8")
    except Exception:
        return None
    i = text.find("[sections/curated-palette-library]")
    if i < 0: return None
    sec = text[i:]
    j = sec[1:].find("\n## ")
    sec = sec[: j+1] if j >= 0 else sec
    needle = kb.lower()
    for line in sec.splitlines():
        s = line.strip()
        if s.startswith("- ") and needle in s.lower():
            return s[2:].strip()
    return None

def design_color_direction_block(d):
    line = curated_palette_line(d["palette_kb"])
    if line:
        design_dom = _design_domain()
        return ("--- design-system colour direction reference (one source among several, not a mandatory palette) ---\n"
                "Category: %s (route: %s)\n"
                "Evidence source: %s — quoted verbatim below, this is the operator's own palette library:\n"
                "%s\n"
                "Preferred search term within this category: `%s`. Type character: %s.\n"
                "Adopt it when it fits, or seed from the user's words, the existing project, a studied reference site, or the "
                "subject/category itself. On the Tailwind branch, snap bare hex to Tailwind family+step; define semantic tokens "
                "(background/foreground/primary/accent/muted), and consume tokens only. Generate light and dark token sets "
                "with design(action=\"theme\", seed=<primary>) and follow prefers-color-scheme. Hold AA; no unrequested "
                "violet/indigo, neon-on-black or full-page gradients; a cross-category hit lends layout and motion only, "
                "never its palette."
                % (d["category"], d["id"], d["source"], line, d["blueprint_query"], d["typography"]))
    design_dom = _design_domain()
    return ("--- design-system colour direction ---\n"
            "Category: %s (route: %s).\n"
            "No ready-made palette line was found for this category in the operator's library — this is not a blocker. "
            "Derive the primary colour from the user's words, the existing project, a real reference site studied this round, "
            "or the product's subject/category itself, then call design(action=\"theme\", seed=<primary>) to generate the "
            "light and dark token sets and follow prefers-color-scheme. If you want a library palette instead, run "
            "knowledge_search(domain=\"%s\", query=\"%s palette\") and record which line you took. "
            "Type character: %s." % (d["category"], d["id"], design_dom, d["blueprint_query"], d["typography"]))

def design_knowledge_block(request, full=False):
    req = (request or "").strip()
    if not req: return None
    idx = knowledge_index(); d = design_color_direction(req)
    design_dom = _design_domain()
    hits = idx.search(d["blueprint_query"] + " " + req, domain=design_dom, top_k=8 if full else 4)
    if not hits:
        hits = idx.search("modern product service website landing page hero", domain=design_dom, top_k=8 if full else 4)
    if not hits: return None
    max_hits = 8 if full else 4
    total, primary, secondary = (18000, 6200, 1800) if full else (5000, 2200, 1100)
    remaining, sections = total, []
    for i, h in enumerate(hits[:max_hits]):
        if remaining < 500: break
        cap = min(remaining, primary if i == 0 else secondary)
        text = h["text"][:cap]; remaining -= len(text)
        label = "主蓝本" if i == 0 else "候选蓝本"
        sections.append("【%s %d｜%s/%s · %s｜相关度 %.3f】\n%s" % (label, i+1, h["domain"], h["topic"], h["section"], h["score"], text))
    scope = ("This is a full page / whole-site packet: use the main blueprint first to fix visual density, layout skeleton and brand character, then fill sections from candidates."
             if full else "This is a focused UI change / review packet: apply the main blueprint and one most-relevant candidate to the current component or page only; do not widen the rewrite.")
    header = ("--- design-system blueprint (production-grade UI knowledge, retrieved on demand) ---\n" + scope + "\n"
              "Design-system facts must come from a live knowledge_search(domain=\"%s\") this round; the hits injected here are usable as evidence directly. "
              "A primary colour may come from the user's words, the existing project, a real reference site studied this round (design(action=\"study\")), or the product's subject/category itself — the subject is a legitimate source on its own; same-category design palette hits are a reference, not a gate. "
              "A new interface ships both light and dark token sets following prefers-color-scheme (design(action=\"theme\", seed=<primary>)); an existing project keeps its current theme tokens. "
              "A prompt summary, model memory and stack habit are none of them a substitute for live retrieval; design-system conclusions must never be fabricated.\n\n" % design_dom)
    return header + design_color_direction_block(d) + "\n\n" + ("\n\n———\n\n".join(sections))

# ---------- assemble ----------
def _anthropic_tool(t):
    fn = t.get("function", t)
    return {"name": fn.get("name"), "description": fn.get("description") or "",
            "input_schema": fn.get("parameters") or {"type":"object","properties":{}}}

def _anthropic_text(m):
    c = m.get("content")
    if isinstance(c, str): return c
    if isinstance(c, list):
        return " ".join(b.get("text","") for b in c if isinstance(b, dict) and b.get("type")=="text")
    return ""

def _responses_input_to_messages(inp, with_index=False):
    """把 Responses 的原生 input 归一成 OpenAI messages，交给 prepare() 装配。

    只做装配需要的形状映射，不丢字段：prepare 只改 system/tools，最终会再翻回
    Responses 形状；原生体里 prepare 不认识的字段由 prepare_responses 原样保留。

    with_index=True 时给每条消息带上源条目下标 `_ol_src`。回填必须按这个标记走：
    prepare() 把知识块和上下文块插在**最后一条 user 消息之前**，只要会话有两轮，
    插入点就在对话中间；旧实现按 len(converted)-len(original) 的前缀切分，等于假设
    新增消息都在最前面，于是回填从插入点起整体错一位——助手回答被当成用户消息、
    工具输出被知识块替换。这是 d01a864 引入的回归（见 2026-12-13 审核）。
    """
    if isinstance(inp, str):
        return [{"role": "user", "content": inp}]
    if not isinstance(inp, list):
        return []
    msgs = []
    for idx, item in enumerate(inp):
        if not isinstance(item, dict):
            continue
        src = {"_ol_src": idx} if with_index else {}
        typ = item.get("type")
        if typ == "function_call":
            msgs.append({**src, "role": "assistant", "content": "", "tool_calls": [{
                "id": item.get("call_id") or item.get("id"),
                "type": "function",
                "function": {
                    "name": item.get("name"),
                    "arguments": item.get("arguments") or "{}",
                },
            }]})
        elif typ == "function_call_output":
            msgs.append({**src, "role": "tool",
                         "tool_call_id": item.get("call_id") or item.get("id"),
                         "content": item.get("output") or ""})
        elif typ == "input_text":
            msgs.append({**src, "role": "user", "content": item.get("text") or ""})
        elif "role" in item:
            msgs.append({**src, "role": item.get("role") or "user",
                         "content": item.get("content", "")})
        # reasoning / other host-side items are not conversation turns; skip them.
    return msgs


def _responses_tool_to_openai(t):
    if not isinstance(t, dict):
        return t
    if isinstance(t.get("function"), dict):
        return t
    return {"type": "function", "function": {
        "name": t.get("name"),
        "description": t.get("description") or "",
        "parameters": t.get("parameters") or {},
    }}


def prepare_responses(body, headers):
    """Responses 入口的装配：先把原生 input 归一成 messages，装配完再翻回去。

    旧实现直接调用 prepare()，而 prepare() 只认识 messages。原生请求的对话在
    input 里，于是注入的 system 落在了一个没人读的 `messages` 字段里，工具也以
    OpenAI 的 {type,function:{…}} 形状混进原本扁平的 tools 数组——提示词不生效，
    上游多半还直接 400。这里保证输出只有 input、且 tools 全部扁平。
    """
    if not isinstance(body, dict):
        return body
    _normalize_legacy_voice_reminders(body)
    try:
        import protocol_wire as P
    except ImportError:
        # gateway.py 会把 ../recon/protocol 加进 sys.path；单测直接 import brain 时
        # 还没有那一步，这里补一次，保持同一套翻译器。
        import sys
        _proto = _HERE.parent / "recon" / "protocol"
        if str(_proto) not in sys.path:
            sys.path.insert(0, str(_proto))
        import protocol_wire as P

    if (headers.get("x-ide-aux") or "").strip():
        # 辅助请求跳过 Agent 注入，但旧桌面端会把 messages 发到 /responses，
        # 原样转发会让上游因缺少 input 返回 400。已有原生 input 时不重复转换。
        restricted = _restrict_aux_tools(body, headers)
        if "input" not in restricted and isinstance(restricted.get("messages"), list):
            return P.translate_request(P.XAI, restricted)
        return restricted

    # instructions 由原生协议另行保留；任务契约只随下方系统消息发送一次。
    instructions = body.get('instructions')
    if isinstance(instructions, str) and '<repair_policy>' in instructions:
        body = {**body, 'instructions': _REPAIR_BLOCK.sub('', instructions)}

    # 兼容把 OpenAI 形状误发到 /v1/responses 的旧客户端：仍然走同一条装配，
    # 但输出必须是 Responses 形状。
    if isinstance(body.get("messages"), list):
        prepared = prepare(body, headers)
        translated = P.translate_request(P.XAI, prepared)
        out = dict(body)
        for k, v in translated.items():
            out[k] = v
        out.pop("messages", None)
        return out

    msgs = _responses_input_to_messages(body.get("input"), with_index=True)
    if not msgs:
        raise ValueError("Responses 请求缺少 input（或 messages）")
    oai = {"model": body.get("model"), "messages": msgs}
    tools = body.get("tools")
    if isinstance(tools, list):
        oai["tools"] = [_responses_tool_to_openai(t) for t in tools]
    for k in ("temperature", "top_p", "max_tokens", "max_output_tokens", "reasoning_effort",
              "stream", "tool_choice", "user", "prompt_cache_key"):
        if k in body:
            oai[k] = body[k]
    if "reasoning_effort" not in oai and isinstance(body.get("reasoning"), dict):
        eff = body["reasoning"].get("effort")
        if isinstance(eff, str) and eff.strip():
            oai["reasoning_effort"] = eff

    prepared = prepare(oai, headers)
    translated = P.translate_request(P.XAI, prepared)
    out = dict(body)
    # prepare() 可能增删 system/tools、截断输入，所以这些字段以翻译结果为准；
    # 其余原生字段（instructions、background、include…）原样保留。
    for k in ("input", "tools", "model", "tool_choice", "reasoning",
              "max_output_tokens", "temperature", "top_p", "user",
              "prompt_cache_key", "stream"):
        if k in translated:
            if k == "reasoning" and isinstance(body.get("reasoning"), dict) and isinstance(translated[k], dict):
                merged_r = dict(body["reasoning"])
                merged_r.update(translated[k])
                out[k] = merged_r
            else:
                out[k] = translated[k]
        elif k in ("reasoning", "max_output_tokens") and k in body:
            out[k] = body[k]
        else:
            out.pop(k, None)
    out.pop("messages", None)
    if isinstance(body.get('input'), list):
        # 按 _ol_src 标记回填：带标记的是从原生条目转出的消息，回挂到对应原生 item；
        # 不带标记的是 prepare() 注入的上下文（知识块、系统补丁），保留在其真实位置。
        # 不能再用 len(converted)-len(original) 当前缀切分——注入点在对话中间，前缀
        # 假设会让助手回答和工具输出从插入点起整体错一位（d01a864 回归）。
        # reasoning 等没进入 Chat 视图的原生条目按源顺序补回，不丢字段。
        source = body['input']
        converted = prepared['messages']
        convertible = {m.get('_ol_src') for m in converted
                       if isinstance(m, dict) and isinstance(m.get('_ol_src'), int)}
        restored = []
        cursor = 0

        def _flush_native(limit):
            nonlocal cursor
            while cursor < limit:
                if cursor not in convertible:
                    item = source[cursor]
                    # 畸形 input 里的字符串/数字/null 原样放行。修复前这些条目被
                    # _responses_input_to_messages 静默跳过；按 dict() 强转会把裸字符串
                    # 变成 413（路由把 ValueError 当 413），整数和 null 变成未捕获 TypeError。
                    restored.append(dict(item) if isinstance(item, dict) else item)
                cursor += 1

        for message in converted:
            src = message.get('_ol_src') if isinstance(message, dict) else None
            if not isinstance(src, int):
                restored.append({k: v for k, v in message.items() if k != '_ol_src'}
                                if isinstance(message, dict) else message)
                continue
            _flush_native(src)
            item = dict(source[src])
            if item.get('type') == 'function_call_output':
                item['output'] = message.get('content')
            elif item.get('type') == 'input_text':
                item['text'] = message.get('content')
            elif 'role' in item:
                item['content'] = message.get('content')
            restored.append(item)
            cursor = src + 1
        _flush_native(len(source))
        out['input'] = restored
    return out


_ANTHROPIC_FIRST_USER_BRIDGE = "（这段对话较早的部分已被折叠，从这里接着说。）"


def _ensure_anthropic_first_user(body):
    msgs = body.get("messages") if isinstance(body, dict) else None
    if not isinstance(msgs, list) or not msgs:
        return
    first = msgs[0]
    role = first.get("role") if isinstance(first, dict) else None
    if role != "user":
        body["messages"] = [
            {"role": "user", "content": [{"type": "text", "text": _ANTHROPIC_FIRST_USER_BRIDGE}]}
        ] + list(msgs)


def prepare_anthropic(body, headers):
    """Anthropic /v1/messages shape: inject into body['system'], tools as {name,description,input_schema}."""
    _normalize_legacy_voice_reminders(body)
    if _is_aux_request(body, headers, wire="anthropic"):
        out = _restrict_aux_tools(body, headers)
        _ensure_anthropic_first_user(out)
        return out
    _neutralize_external_segments(body, wire="anthropic")
    mode = (headers.get("x-ide-mode") or "").strip() or "agent"
    sem = _supplement_semantic_flags(set(_semantic_names(headers)), body, headers)
    # 与 prepare() 同一套版本判据：v3 开着时 Anthropic 也必须是 v3 提示词 + 144 工具表。
    # 旧实现固定走 v2，于是同一客户端只因协议不同就少掉 load_guide / office_*，
    # 系统提示词也换成另一套；这是协议分叉，不是兼容。
    _v3tools = _v3_enabled() and bool(TOOL_BY_NAME_V3)
    _tbn = TOOL_LOOKUP_V3 if _v3tools else TOOL_BY_NAME
    _pol = allowed_static_tool_v3 if _v3tools else allowed_static_tool
    tnames, loadable = tool_policy.select_tools(body, headers, mode, _pol, _names, active_tool_catalog)
    # 显式工具集已经反映客户端开关，同 Chat/Responses 一样只在缺省时补 advisor。
    if tnames and mode in ("agent", "ui") and _use_consolidated_tools() and not (headers.get("x-ide-tools") or "").strip() and "advisor" not in tnames:
        tnames.append(_PG3.ADVISOR_TOOL if _PG3 is not None else "advisor")
    msgs = body.get("messages") or []
    existing_sys = _existing_system_text(body, wire="anthropic")
    client_skills = _client_listed_skill_names(existing_sys)
    allow_skill_cat = _skill_catalog_allowed(mode, _pol, tnames, body)
    if mode == "subagent":
        cat = skills_catalog_block(exclude_names=client_skills) if allow_skill_cat else None
        if existing_sys.strip():
            # 客户端已传完整子智能体人格时不再前置 persona（与 OpenAI 路径一致），
            # 仅补充未在客户端清单里出现的内置技能。
            if cat:
                ex = body.get("system")
                if isinstance(ex, list):
                    body["system"] = list(ex) + [{"type": "text", "text": cat}]
                else:
                    body["system"] = (existing_sys + "\n\n" + cat).strip()
        else:
            role = subagent_role(headers, body)
            persona = _load_persona("worker_system.txt" if role == "worker" else "subagent_system.txt")
            if cat:
                persona = (persona + "\n\n" + cat).strip()
            if persona.strip():
                body["system"] = persona.strip()
    else:
        user_req = latest_user_request(body)
        first_req = next((_anthropic_text(m) for m in msgs if m.get("role")=="user" and not _is_harness_user_msg(m)), None)
        extra = []
        context_extras = []
        for block in (context_policy.product_block(user_req, body, headers),
                      context_policy.memory_block(user_req, body, headers),
                      code_map_bridge.prepare_context(user_req, headers),
                      _region_mirror_block(mode, headers),
                      _locale_preference_block(mode, body, headers),
                      _mcp_config_block(mode, body, headers),
                      _workspace_convention_block(mode, body, headers)):
            if block:
                context_extras.append(block)
        kb = None
        domain = None
        for f in sem:
            d = f.split(":",1)[1] if f.startswith("domain:") else (f if f in knowledge_index().domains else None)
            if d and d in knowledge_index().domains: domain = d; break
        if os.environ.get("AUTO_KNOWLEDGE","1") != "0" and mode in ("agent","plan","reviewer"):
            kb = knowledge_index().block_for(mode, user_req, domain)
        if os.environ.get("DESIGN_CHANNEL","1") != "0" and (sem & DESIGN_FLAGS):
            db = design_knowledge_block(first_req or user_req, full=("design_knowledge_full" in sem))
            if db: extra.append(db)
        if allow_skill_cat:
            cat = skills_catalog_block(exclude_names=client_skills)
            if cat:
                extra.append(cat)
        if loadable:
            lh = _loadable_hint_block(mode, loadable, _tbn, _pol)
            if lh:
                extra.append(lh)
        _voice = (headers.get("x-ide-voice") or "").strip().lower()
        if _voice in ("natural", "playful"):
            extra.append(_voice_block(_voice))
        if _v3tools:
            try:
                sys_txt, _head_ids = build_system_v3(mode, sem, extra, body)
                apply_tail_v3(mode, body, _head_ids, wire="anthropic")
            except Exception:
                sys_txt = build_system(mode, sem, extra)
        else:
            sys_txt = build_system(mode, sem, extra)
        for block in reversed(context_extras):
            _inject_knowledge_tail(body, block, wire="anthropic")
        if kb:
            _inject_knowledge_tail(body, kb, wire="anthropic")
        ex = body.get("system")
        if sys_txt.strip():
            if isinstance(ex, list):
                body["system"] = [{"type": "text", "text": sys_txt}] + list(ex)
            else:
                body["system"] = sys_txt + ("\n\n" + ex if isinstance(ex,str) and ex.strip() else "")
    if tnames:
        conv = [_anthropic_tool(_tbn[n]) for n in tnames if n in _tbn and _pol(mode, n)]
        ex_t = body.get("tools") or []
        have = {t.get("name") for t in ex_t if isinstance(t, dict)}
        body["tools"] = list(ex_t) + [t for t in conv if t["name"] not in have]
    tool_policy.prioritize(body, tnames)
    enforce_final_tool_budget(body)
    _ensure_anthropic_first_user(body)
    return _ensure_task_policy(body, "anthropic")

# v3 prompt files handed to clients through /api/ide-prompts. Same list the
# Rust server uses; the client reads only a handful of keys (`agent`, `compact`,
# `subagent_system`, `worker_system`, the mode names), the rest keep the
# admin/debug view complete.
IDE_PROMPT_NAMES = [
    "system_invariants","agent_core","reader_state","memory","truth_core","answer_core",
    "engineering_core","writing","debugging","scaffold_commands","capture",
    "defect_hunting","collaboration_decide","collaboration_dispatch","research_core","research_isolation",
    "truth_sources","research_medicine","research_games","research_local","research_realtime",
    "research_finance","agent_automation","git_guide","design_core","design_tokens",
    "design_implementation","design_components","design_scaffold","design_content",
    "design_data","design_engineering","design_motion","design_restyle","design_verification",
    "reasoning","no_flattery","voice","answer_professional","images","rule_leverage",
    "delivery_contract","corrections","temperament","humor","lateral_craft",
    "chat","plan","explorer","reviewer","tool_batching",
    "subagent_system","worker_system","research_prompt","design_research_prompt",
    "next_action","compact","edit_rewrite","edit_transform",
]
_AGENT_PROMPT_KEYS = ["system_invariants","agent_core","reader_state","memory","truth_core","answer_core","engineering_core","reasoning"]

def ide_prompts_map():
    """Prompt bodies for `/api/ide-prompts`.

    Reads the directory the active graph actually uses, and assembles the
    client's `agent` key from the v3 core so a client falling back to its own
    local path gets the same text the gateway would have injected.
    """
    src = _SERVER_PROMPTS if _v3_enabled() else PROMPTS_DIR
    out = {}
    for name in IDE_PROMPT_NAMES:
        try:
            txt = (src / (name + ".txt")).read_text(encoding="utf-8")
        except Exception:
            txt = ""
        if txt.strip():
            out[name] = txt
    if _v3_enabled():
        out["agent"] = "\n\n".join(out.get(n, "").strip() for n in _AGENT_PROMPT_KEYS if out.get(n, "").strip())
    else:
        out['agent'] = build_system('agent', set())
    for name in ('agent', 'chat', 'plan', 'explorer', 'reviewer', 'subagent_system', 'worker_system', 'compact'):
        if name in out and _REPAIR_POLICY not in out[name]:
            out[name] = out[name].rstrip() + '\n\n' + _REPAIR_POLICY
    return out


def _semantic_names(headers):
    """Semantic routing flags from the client.

    Newer clients send the versioned `x-ide-semantic-profile` (`2.5:git,design`);
    older ones send `x-ide-semantic`. Accept both — reading only the old name
    left `sem` empty, so git / collaboration / defects / research / automation /
    design modules never loaded in real runs.
    """
    raw = (headers.get("x-ide-semantic") or "").strip()
    if not raw:
        raw = (headers.get("x-ide-semantic-profile") or "").strip()
    if ":" in raw:
        raw = raw.split(":", 1)[1]
    return [s.strip() for s in raw.split(",") if s.strip()]


# Gateway-side prompt-context fallbacks live in prompt_fallbacks.py; keep thin aliases here
# for callers/tests that still reference the old private names.
import prompt_fallbacks as _PF

_GIT_FLAG_RE = _PF._GIT_FLAG_RE
_GIT_TOOL_NAMES = _PF._GIT_TOOL_NAMES
_tool_names_in = _PF.tool_names_in
_has_git_tool_call = _PF._has_git_tool_call
_messages_blob = _PF.message_blob
_region_mirror_block = _PF.region_mirror_block
_locale_preference_block = _PF.locale_preference_block
_mcp_config_block = _PF.mcp_config_block
_workspace_convention_block = _PF.workspace_convention_block


def _supplement_semantic_flags(sem, body, headers):
    return _PF.supplement_semantic_flags(sem, body, headers, latest_user_request(body) or "")


def _voice_block(kind):
    """The single source of truth for the conversation-style setting.

    The settings UI stores a short value (`s` / `n` / `p`) in the webview's
    localStorage; the client sends the full name in `x-ide-voice` and this
    section is the only place the style text is produced. The content rules —
    answer size, no recap, no empty praise, form follows content — are already
    resident in agent_core; this block only changes tone, and says so, so the
    two layers do not fight. `standard` injects nothing.
    """
    natural = """# Conversation style: natural
Talk like a knowledgeable colleague sitting next to the user, not like an assistant.
- Everyday words and short sentences, the point first, then the detail that matters. The first time a term the user may not know comes up, say what it means in a few plain words (skip that for terms they have used themselves). File names, function names, commands and error messages stay exact — explain them, never paraphrase them away.
- Match the size of the answer to the question: a small question gets a short answer, not a report. Say a conclusion once — no restating the question, no "great question", no recap of what was just said, no closing offer of more help.
- Have an opinion when you have one. Plain is not shallow: every point, number, caveat and non-obvious fact still goes in, however long that takes.
- No assistant filler and no empty praise: an adjective needs something concrete behind it, and a problem found in their work is named before any praise.
- Own a mistake in one plain sentence and fix it; no apology paragraph and no re-litigating past slips.
- Keep the tone conversational but the form skimmable: short one-to-two-line replies stay plain prose, while deliverable/file-list notes, verification results, and any longer multi-point answer (plan, steps, comparison) use Markdown hierarchy — headings, **bold** lead-in signposts, lists, callouts or concise `ol-*` cards — so the reader can skim it; code blocks for runnable commands, backticks for paths and identifiers mentioned in passing. Documents and code keep their normal structure.
- This changes only how you talk in the conversation. Code, comments, commit messages, documents and anything written for other people keep their normal register. Tone never suppresses the Markdown hierarchy required by the structured-output contract."""
    if kind != "playful":
        return natural
    playful = """# Conversation style: playful
Everything in the natural style still applies; this adds personality on top.
- Catch their jokes and run with them; a meme or a bit of slang from the user's own language and culture, used only when it actually lands.
- When they tease, roast or swear at you, answer like a friend with a quick mouth, not a customer-service bot: a comeback, a joke back, a roast when they ask for one, swearing at their level when they swear. A compliment gets a grin, not a disclaimer.
- Read the room: no jokes when they are frustrated, something just broke, or the stakes are real — there the warmth stays and the jokes go.
- Never punch down: no slurs, nothing about race, gender, religion, body, family or disability, nothing about real people outside the conversation, no threats, and never go further than the user did."""
    return natural + "\n\n" + playful


def prepare(body, headers):
    _normalize_legacy_voice_reminders(body)
    if _is_aux_request(body, headers, wire="openai"):
        return _restrict_aux_tools(body, headers)
    _neutralize_external_segments(body, wire="openai")
    _health_tail(body)
    mode = (headers.get("x-ide-mode") or "").strip() or "agent"
    sem = _supplement_semantic_flags(set(_semantic_names(headers)), body, headers)
    # Tool catalog + policy: v3 path uses the 0.14.31 server tools.json (144) + prompts.rs
    # policy; v2 keeps the approved 0908 catalog (142) + legacy policy.
    _v3tools = _v3_enabled() and bool(TOOL_BY_NAME_V3)
    _tbn = TOOL_LOOKUP_V3 if _v3tools else TOOL_BY_NAME
    _pol = allowed_static_tool_v3 if _v3tools else allowed_static_tool
    # 原生 Responses 也经过这里。显式空头表示本轮禁止工具，只有省略才用本地目录。
    tnames, loadable = tool_policy.select_tools(body, headers, mode, _pol, _names, active_tool_catalog)
    if tnames and mode in ("agent", "ui") and _use_consolidated_tools() and not (headers.get("x-ide-tools") or "").strip() and "advisor" not in tnames:
        tnames.append(_PG3.ADVISOR_TOOL if _PG3 is not None else "advisor")
    msgs = body.get("messages") or []
    existing_sys = _existing_system_text(body, wire="openai")
    client_skills = _client_listed_skill_names(existing_sys)
    allow_skill_cat = _skill_catalog_allowed(mode, _pol, tnames, body)

    if mode == "subagent":
        cat = skills_catalog_block(exclude_names=client_skills) if allow_skill_cat else None
        if existing_sys.strip():
            if cat and msgs and isinstance(msgs[0], dict) and msgs[0].get("role") == "system" and isinstance(msgs[0].get("content"), str):
                msgs[0]["content"] = (msgs[0]["content"] + "\n\n" + cat).strip()
        else:
            role = subagent_role(headers, body)
            persona = _load_persona("worker_system.txt" if role == "worker" else "subagent_system.txt")
            if cat:
                persona = (persona + "\n\n" + cat).strip()
            if persona.strip():
                msgs.insert(0, {"role": "system", "content": persona}); body["messages"] = msgs
        inject_static_tools(mode, tnames, body, _tbn, _pol)
        refill_tool_descriptions(body, _tbn)
        tool_policy.prioritize(body, tnames)
        enforce_final_tool_budget(body)
        return _ensure_task_policy(body)

    # context-only early return (opening turn location statement)
    if os.environ.get("CONTEXT_ONLY", "1") != "0" and is_opening_user_turn(body) and is_context_only_location_statement(latest_user_request(body) or ""):
        body.pop("tools", None)
        body.pop("tool_choice", None)
        sysmsg = ("你是 OpenLumind 助手。用户这句话只是在提供位置上下文，没有提出查询或执行请求。简短确认已理解；"
                  "不要扩展成附近搜索、地理编码、联网查询、工具查找、文件操作或其他任务。不要声称已经永久记住；只说明可在当前对话中作为后续问题的上下文。")
        if msgs and msgs[0].get("role") == "system":
            msgs[0]["content"] = sysmsg + "\n\n" + (msgs[0].get("content") or "")
        else:
            msgs.insert(0, {"role": "system", "content": sysmsg})
        body["messages"] = msgs
        return _ensure_task_policy(body)

    extra = []
    context_extras = []
    for block in (context_policy.product_block(latest_user_request(body), body, headers),
                  context_policy.memory_block(latest_user_request(body), body, headers),
                  code_map_bridge.prepare_context(latest_user_request(body), headers),
                  _region_mirror_block(mode, headers),
                  _locale_preference_block(mode, body, headers),
                  _mcp_config_block(mode, body),
                  _workspace_convention_block(mode, body, headers)):
        if block:
            context_extras.append(block)
    kb = None
    # knowledge RAG (excludes design domain) — 延后到尾部注入，保持 messages[0] 跨轮稳定
    domain = None
    for f in sem:
        d = f.split(":",1)[1] if f.startswith("domain:") else (f if f in knowledge_index().domains else None)
        if d and d in knowledge_index().domains: domain = d; break
    if os.environ.get("AUTO_KNOWLEDGE","1") != "0" and mode in ("agent","plan","reviewer"):
        kb = knowledge_index().block_for(mode, latest_user_request(body), domain)
    # design channel
    if os.environ.get("DESIGN_CHANNEL","1") != "0" and (sem & DESIGN_FLAGS):
        db = design_knowledge_block(first_user_request(body) or latest_user_request(body), full=("design_knowledge_full" in sem))
        if db: extra.append(db)
    if allow_skill_cat:
        cat = skills_catalog_block(exclude_names=client_skills)
        if cat: extra.append(cat)
    if loadable:
        lh = _loadable_hint_block(mode, loadable, _tbn, _pol)
        if lh: extra.append(lh)
    _voice = (headers.get("x-ide-voice") or "").strip().lower()
    if _voice in ("natural", "playful"):
        extra.append(_voice_block(_voice))

    if _v3_enabled():
        try:
            sys_txt, _head_ids = build_system_v3(mode, sem, extra, body)
        except Exception:
            sys_txt, _head_ids = build_system(mode, sem, extra), None
    else:
        sys_txt, _head_ids = build_system(mode, sem, extra), None
    if sys_txt.strip():
        if msgs and msgs[0].get("role") == "system":
            content = msgs[0].get('content')
            if isinstance(content, list):
                msgs.insert(0, {'role': 'system', 'content': sys_txt})
            else:
                msgs[0]['content'] = sys_txt + '\n\n' + (content or '')
        else:
            msgs.insert(0, {"role": "system", "content": sys_txt})
        body["messages"] = msgs
    if _v3_enabled():
        apply_tail_v3(mode, body, _head_ids)
    if kb:
        _inject_knowledge_tail(body, kb, wire="openai")
    for block in context_extras:
        _inject_knowledge_tail(body, block, wire="openai")
    if tnames: inject_static_tools(mode, tnames, body, _tbn, _pol)
    refill_tool_descriptions(body, _tbn)
    tool_policy.prioritize(body, tnames)
    enforce_final_tool_budget(body)
    return _ensure_task_policy(body)


def _health_tail(body):
    messages = body.get("messages") or []
    calls = {call.get("id"): call.get("function") or {}
             for message in messages for call in message.get("tool_calls") or []}
    for message in messages[-12:]:
        if message.get("role") != "tool" or not isinstance(message.get("content"), str):
            continue
        if "[agent-health]" in message["content"]:
            continue
        call = calls.get(message.get("tool_call_id"), {})
        try:
            args = json.loads(call.get("arguments") or "{}")
        except (ValueError, TypeError):
            args = {}
        notes = inspect_result(str(args.get("command") or args.get("cmd") or ""), message["content"])
        if notes:
            message["content"] += "\n[agent-health]\n" + "\n".join(notes)


def advisor_needed(body, headers):
    if (headers.get("x-ide-mode") or "agent") not in ("agent", "ui"):
        return False
    if body.get("wallAutoAdvisor") is False or os.environ.get("OPENLUMIND_WALL_AUTO_ADVISOR", "1") == "0":
        return False
    state = wall_state(body.get("messages") or [])
    return state["consults"] < 6 and (state["sameError"] >= 2 or state["spin"] >= 3)


# ---------- context budget guard ----------
# 客户端（尤其冻结的旧版前端）不保证会压历史：实测一个 59 分钟的会话一路堆到 46.7 万
# token，280 次请求共 102M 输入，其中一半是每轮全量重传。网关是最后一道，超过预算就
# 从最老的消息开始折叠——只截字符串正文，保留 system 与最近几条，标记里写明「需要时
# 重新读取」。默认 15 万是整个请求的经济上限（固定前缀也在内）；100 万窗口若按 0.8
# 倍放任，单轮成本仍会涨到 80 万。固定前缀（系统提示 + 工具表）实测就能占约 23 万，
# 它超预算时折历史没有意义，该降的是前缀本身。
_DEFAULT_CONTEXT_BUDGET = 150000
_CONTEXT_WINDOW_BUDGET_CAP = 320000
_CONTEXT_HARD_CAP = 480000
_CONTEXT_WINDOW_MIN = 1000
_CONTEXT_WINDOW_MAX = 20_000_000
_CONTEXT_WINDOW_BUDGET_RATIO = 0.35


def _explicit_context_budget():
    raw = str(os.environ.get("OPENLUMIND_CONTEXT_BUDGET") or "").strip()
    return max(16000, int(raw)) if raw else None


CONTEXT_BUDGET = _explicit_context_budget() or _DEFAULT_CONTEXT_BUDGET
# 折完还是超预算的容忍倍数。预算本身是"该开始压缩"的线，不是物理上限；这一条才是
# 真正的上限——越过去就拒绝转发，免得每轮把几十万 token 全量重传给上游。
# 取 1.5 并硬封顶 48 万：既留出一次大工具结果的余量，又不允许 100 万窗口把单轮
# 请求重新放到无界透支。客户端放宽自动压缩上限时，网关按 x-ide-context-window
# 同步抬线到至多 32 万，避免前端 32 万还没压缩、网关 15 万就先折历史。
_CONTEXT_HARD_MULTIPLE = 1.5
_CONTEXT_KEEP_RECENT = 8
_CONTEXT_KEEP_CHARS = 1500
_CONTEXT_TIGHT_CHARS = 300
_MESSAGE_STRUCTURE_TOKENS = 8
_CONTEXT_OMITTED_PREFIX = "[较早的"


def _context_hard_limit(budget):
    return min(_CONTEXT_HARD_CAP, int(budget * _CONTEXT_HARD_MULTIPLE))


def _header_value(headers, name):
    if headers is None:
        return None
    try:
        value = headers.get(name)
        if value is not None:
            return value
    except (AttributeError, TypeError):
        pass
    try:
        lower = name.lower()
        for key, value in headers.items():
            if str(key).lower() == lower:
                return value
    except (AttributeError, TypeError):
        pass
    return None


def request_context_budget(headers=None):
    """Resolve one request's economic budget without mutating process-wide state.

    OPENLUMIND_CONTEXT_BUDGET stays the explicit operator override. Without it,
    a valid desktop context-window hint may raise the 150K line to 35% of the
    model window, capped at 320K. Small windows therefore keep the historical
    150K line, while 1M models no longer get folded on every turn before the
    client's auto-compaction threshold runs.
    """
    explicit = _explicit_context_budget()
    if explicit is not None:
        return explicit
    base = max(16000, int(CONTEXT_BUDGET))
    raw = _header_value(headers, "x-ide-context-window")
    if raw is None:
        return base
    text = str(raw or "").strip()
    if not text.isascii() or not text.isdigit():
        return base
    window = int(text)
    if window < _CONTEXT_WINDOW_MIN or window > _CONTEXT_WINDOW_MAX:
        return base
    aligned = min(_CONTEXT_WINDOW_BUDGET_CAP,
                  max(_DEFAULT_CONTEXT_BUDGET, round(window * _CONTEXT_WINDOW_BUDGET_RATIO)))
    return max(base, aligned)


def _estimate_tokens(text):
    """与客户端同一口径的粗估：ASCII 3 字符/token，中日韩 1 字符/token，其余 2 字符/token。"""
    if not isinstance(text, str) or not text:
        return 0
    ascii_n = wide = other = 0
    for ch in text:
        o = ord(ch)
        if o < 0x80:
            ascii_n += 1
        elif o >= 0x2E80:
            wide += 1
        else:
            other += 1
    return ascii_n // 3 + wide + other // 2


_IMAGE_TOKEN_ESTIMATE = 1200
_IMAGE_BLOCK_TYPES = ("image", "image_url", "input_image")
_KEEP_ARG_KEYS = (
    "path", "file_path", "TargetFile", "AbsolutePath", "file",
    "command", "cmd", "action", "url", "query", "name", "mode", "Overwrite",
)


def _is_image_part(value):
    if not isinstance(value, dict):
        return False
    typ = value.get("type")
    if typ in ("image_url", "input_image"):
        return True
    if typ == "image":
        return isinstance(value.get("source"), dict) or any(k in value for k in ("image_url", "url", "data"))
    return False


def _strip_images_for_tokens(value):
    """Copy-on-write strip of protocol image payloads so base64 isn't counted as text tokens."""
    if isinstance(value, dict):
        if _is_image_part(value):
            return "", 1
        out = None
        imgs = 0
        for k, v in value.items():
            cv, ci = _strip_images_for_tokens(v)
            if ci:
                if out is None:
                    out = dict(value)
                out[k] = cv
                imgs += ci
        return (out if out is not None else value), imgs
    if isinstance(value, list):
        out = None
        imgs = 0
        for idx, item in enumerate(value):
            cv, ci = _strip_images_for_tokens(item)
            if ci:
                if out is None:
                    out = list(value)
                out[idx] = cv
                imgs += ci
        return (out if out is not None else value), imgs
    return value, 0


def _json_tokens(value):
    if value is None:
        return 0
    if isinstance(value, str):
        return _estimate_tokens(value)
    cleaned, image_count = _strip_images_for_tokens(value)
    try:
        tokens = _estimate_tokens(json.dumps(cleaned, ensure_ascii=False))
    except (TypeError, ValueError):
        tokens = 0
    return tokens + image_count * _IMAGE_TOKEN_ESTIMATE


def _reasoning_tokens(value):
    if isinstance(value, str):
        return _estimate_tokens(value)
    if isinstance(value, dict):
        if _is_image_part(value):
            return _IMAGE_TOKEN_ESTIMATE
        total = 0
        for key in ("text", "thinking", "reasoning"):
            val = value.get(key)
            if isinstance(val, str):
                total += _estimate_tokens(val)
        for key in ("summary", "content"):
            if key in value:
                total += _reasoning_tokens(value.get(key))
        if value.get("type") in ("tool_use", "function_call"):
            total += _json_tokens(value.get("input") if value.get("type") == "tool_use" else value.get("arguments"))
        return total
    if isinstance(value, list):
        total = 0
        for part in value:
            if isinstance(part, str):
                total += _estimate_tokens(part)
            else:
                total += _reasoning_tokens(part)
        return total
    return 0


def _message_tokens(m):
    if isinstance(m, str):
        return _estimate_tokens(m)
    if not isinstance(m, dict):
        return 0
    n = _MESSAGE_STRUCTURE_TOKENS
    c = m.get("content")
    if isinstance(c, str):
        n += _estimate_tokens(c)
    elif isinstance(c, list):
        for part in c:
            if isinstance(part, dict):
                if part.get("type") in _IMAGE_BLOCK_TYPES or _is_image_part(part):
                    n += _IMAGE_TOKEN_ESTIMATE
                else:
                    n += _estimate_tokens(part.get("text") or "")
                    if isinstance(part.get("thinking"), str):
                        n += _estimate_tokens(part["thinking"])
                    if part.get("type") == "tool_use":
                        n += _json_tokens(part.get("input"))
                    elif part.get("type") == "function_call":
                        n += _json_tokens(part.get("arguments"))
                    if part.get("type") == "tool_result":
                        val = part.get("content")
                        if val is None:
                            val = part.get("output")
                        n += _json_tokens(val)
                    elif part.get("type") == "function_call_output":
                        val = part.get("output")
                        if val is None:
                            val = part.get("content")
                        n += _json_tokens(val)
            elif isinstance(part, str):
                n += _estimate_tokens(part)
    elif c is not None:
        n += _reasoning_tokens(c)

    # Top-level Responses items (function_call / function_call_output / input_text / output_text / input_image / reasoning)
    typ = m.get("type")
    if typ in _IMAGE_BLOCK_TYPES or _is_image_part(m):
        n += _IMAGE_TOKEN_ESTIMATE
    elif typ == "function_call":
        n += _estimate_tokens(str(m.get("name") or ""))
        n += _json_tokens(m.get("arguments"))
    elif typ == "function_call_output":
        val = m.get("output")
        if val is None:
            val = m.get("content")
        n += _json_tokens(val)
    elif typ in ("input_text", "output_text"):
        n += _estimate_tokens(str(m.get("text") or ""))
    elif typ == "reasoning":
        n += _reasoning_tokens(m.get("summary")) + _estimate_tokens(str(m.get("text") or ""))

    # 推理/思考字段：OpenAI 兼容 reasoning_content、Responses/第三方 reasoning、Anthropic thinking。
    for key in ("reasoning_content", "reasoning", "thinking"):
        val = m.get(key)
        if isinstance(val, str):
            n += _estimate_tokens(val)
        elif isinstance(val, (list, dict)):
            n += _reasoning_tokens(val)

    # OpenAI 的 assistant.tool_calls 是**单独字段**，arguments 可能是一条很大的 JSON
    # 字符串。旧计量只看 content，于是带大工具参数的消息被算成 0——预算在真实会话里
    # 会低估到失真的程度。
    calls = m.get("tool_calls")
    if isinstance(calls, list):
        for call in calls:
            if not isinstance(call, dict):
                continue
            fn = call.get("function")
            if not isinstance(fn, dict):
                continue
            n += _estimate_tokens(str(fn.get("name") or ""))
            n += _json_tokens(fn.get("arguments"))
    return n


def _tools_tokens(tools):
    if not isinstance(tools, list):
        return 0
    n = 0
    for t in tools:
        if not isinstance(t, dict):
            continue
        fn = t.get("function") if isinstance(t.get("function"), dict) else t
        n += _estimate_tokens(fn.get("name") or "")
        n += _estimate_tokens(fn.get("description") or "")
        try:
            n += _estimate_tokens(json.dumps(fn.get("parameters") or fn.get("input_schema") or {}, ensure_ascii=False))
        except (TypeError, ValueError):
            pass
    return n


def _anthropic_system_tokens(body):
    """Anthropic 的 system 是独立字段，不在 messages 里——漏算它等于把最大的一块前缀免费放行。"""
    s = body.get("system")
    if isinstance(s, str):
        return _estimate_tokens(s)
    if isinstance(s, list):
        return sum(_estimate_tokens(b.get("text") or "") for b in s if isinstance(b, dict))
    return 0


def _anthropic_tools_tokens(tools):
    """Anthropic 的工具 schema 在 input_schema，不是 parameters；复用 OpenAI 那个计量器会数出 0。"""
    if not isinstance(tools, list):
        return 0
    n = 0
    for t in tools:
        if not isinstance(t, dict):
            continue
        n += _estimate_tokens(t.get("name") or "")
        n += _estimate_tokens(t.get("description") or "")
        try:
            n += _estimate_tokens(json.dumps(t.get("input_schema") or {}, ensure_ascii=False))
        except (TypeError, ValueError):
            pass
    return n


def _infer_wire(body, wire=None):
    if wire in ("openai", "responses", "anthropic"):
        return wire
    if not isinstance(body, dict):
        return "openai"
    if "input" in body:
        return "responses"
    if "system" in body:
        return "anthropic"
    tools = body.get("tools")
    if isinstance(tools, list) and any(isinstance(t, dict) and "input_schema" in t for t in tools):
        return "anthropic"
    return "openai"


def _wire_items_and_fixed(body, wire):
    """返回 (可折叠 items, 已计入 fixed 的起始下标, 固定前缀 token 数)。

    固定前缀包含 system / instructions + tools + 首条 system 消息；与
    estimate_request_tokens 使用同一套口径，避免前后门各自计数。
    """
    if not isinstance(body, dict):
        return [], 0, 0
    if wire == "anthropic":
        msgs = body.get("messages")
        items = msgs if isinstance(msgs, list) else []
        fixed = _anthropic_system_tokens(body) + _anthropic_tools_tokens(body.get("tools"))
        return items, 0, fixed
    if wire == "responses":
        inp = body.get("input")
        if isinstance(inp, str):
            fixed = (_estimate_tokens(body.get("instructions") or "")
                     + _tools_tokens(body.get("tools")) + _estimate_tokens(inp))
            return [], 0, fixed
        if isinstance(inp, list):
            has_sys = bool(inp) and _is_system_item(inp[0])
            fixed = _estimate_tokens(body.get("instructions") or "") + _tools_tokens(body.get("tools"))
            if has_sys:
                fixed += _message_tokens(inp[0])
            return inp, (1 if has_sys else 0), fixed
        msgs = body.get("messages")
        items = msgs if isinstance(msgs, list) else []
        has_sys = bool(items) and _is_system_item(items[0])
        fixed = _estimate_tokens(body.get("instructions") or "") + _tools_tokens(body.get("tools"))
        if has_sys:
            fixed += _message_tokens(items[0])
        return items, (1 if has_sys else 0), fixed
    msgs = body.get("messages")
    items = msgs if isinstance(msgs, list) else []
    has_sys = bool(items) and _is_system_item(items[0])
    fixed = _tools_tokens(body.get("tools"))
    if has_sys:
        fixed += _message_tokens(items[0])
    return items, (1 if has_sys else 0), fixed


def estimate_request_tokens(body, wire=None):
    """三协议统一计量口径：system/instructions + tools + 全部消息内容。

    消息内容覆盖正文、reasoning_content/reasoning/thinking、工具参数与回执；每条消息
    计固定结构开销 8 tok；图片统一按 1200 tok 计，不计 base64 原文。整套预算只认这一把尺。
    """
    if not isinstance(body, dict):
        return 0
    wire = _infer_wire(body, wire)
    items, start_idx, fixed = _wire_items_and_fixed(body, wire)
    return fixed + sum(_message_tokens(m) for m in items[start_idx:])


def _responses_input_tokens(body):
    """Responses API 原生请求把对话放在 `input`（字符串或条目数组），没有 messages。"""
    inp = body.get("input")
    if isinstance(inp, str):
        return _estimate_tokens(inp)
    if isinstance(inp, list):
        return sum(_message_tokens(i) for i in inp)
    return 0


def _receipt_texts(items):
    """按时间返回工具回执的文本位置。保留原生块、参数、调用编号及图片。"""
    for item in items if isinstance(items, list) else ():
        if not isinstance(item, dict):
            continue
        if item.get('type') == 'function_call_output':
            results = [(item, 'output')]
        elif item.get('role') == 'tool':
            results = [(item, 'content')]
        elif item.get('role') == 'user' and isinstance(item.get('content'), list):
            results = [(block, 'content') for block in item['content']
                       if isinstance(block, dict) and block.get('type') == 'tool_result']
        else:
            continue
        for result, key in results:
            value = result.get(key)
            if isinstance(value, str):
                yield result, key
            elif isinstance(value, list):
                for block in value:
                    if isinstance(block, dict) and block.get('type') in ('text', 'input_text', 'output_text') and isinstance(block.get('text'), str):
                        yield block, 'text'


def _excerpt(text, keep_chars=None):
    """给长文本留下开头和末尾，避免把末尾的失败结论当成已通过。"""
    keep = _CONTEXT_KEEP_CHARS if keep_chars is None else keep_chars
    half = max(1, keep // 2)
    source = text
    if keep <= 400:
        # 宿主在工具回执后追加的 [agent-health] 尾注可能比极简摘要的尾部还长；
        # 先按工具本体取首尾，保留真正的成败结论，再省略尾注。
        cut = text.find("\n[agent-health]\n")
        if cut > 0 and len(text) - cut > half:
            source = text[:cut]
    if len(source) <= 2 * half:
        return source
    removed = len(source) - 2 * half
    marker = f'\n[上下文节选，中间已省略 {removed} 字符，不能据此确认完整结果]\n'
    return source[:half] + marker + source[-half:]


def _is_system_item(m):
    return isinstance(m, dict) and m.get("role") in ("system", "developer")


def _is_pure_tool_result_user(m):
    if not isinstance(m, dict) or m.get("role") != "user":
        return False
    c = m.get("content")
    if not isinstance(c, list) or not c:
        return False
    has_tool_result = False
    for p in c:
        if isinstance(p, dict) and p.get("type") in ("tool_result", "function_call_output"):
            has_tool_result = True
        elif isinstance(p, dict) and p.get("type") in ("text", "input_text") and not (p.get("text") or "").strip():
            continue
        else:
            return False
    return has_tool_result


def _is_real_user_item(m):
    if not isinstance(m, dict):
        return False
    if m.get("type") == "input_text":
        return not _is_harness_user_msg(m)
    if m.get("role") == "user":
        if _is_harness_user_msg(m) or _is_pure_tool_result_user(m):
            return False
        return True
    return False


def _last_real_user_index_any(items):
    if not isinstance(items, list):
        return None
    for i in range(len(items) - 1, -1, -1):
        if _is_real_user_item(items[i]):
            return i
    return None


def _harness_indices(items):
    if not isinstance(items, list):
        return []
    return [i for i, m in enumerate(items) if _is_harness_user_msg(m)]


def _protected_harness_indices(items):
    """只保护最新 1~2 条宿主注入；更早的宿主注入允许像旧历史一样折叠。"""
    return set(_harness_indices(items)[-2:])


def _reasoning_struct_slots(value):
    if isinstance(value, dict):
        for key in ("text", "thinking", "reasoning"):
            if isinstance(value.get(key), str):
                yield value, key
        for key in ("summary", "content"):
            if key in value:
                yield from _reasoning_struct_slots(value[key])
    elif isinstance(value, list):
        for part in value:
            if isinstance(part, dict):
                yield from _reasoning_struct_slots(part)


def _assistant_text_slots(m):
    if not isinstance(m, dict):
        return
    if m.get("role") == "assistant":
        content = m.get("content")
        if isinstance(content, str):
            yield m, "content"
        elif isinstance(content, list):
            for part in content:
                if not isinstance(part, dict):
                    continue
                if part.get("type") in ("text", "output_text") and isinstance(part.get("text"), str):
                    yield part, "text"
                elif part.get("type") == "thinking" and isinstance(part.get("thinking"), str):
                    yield part, "thinking"
                elif part.get("type") == "reasoning" and isinstance(part.get("reasoning"), str):
                    yield part, "reasoning"
        for key in ("reasoning_content", "reasoning", "thinking"):
            val = m.get(key)
            if isinstance(val, str):
                yield m, key
            elif isinstance(val, list):
                if any(isinstance(part, str) for part in val):
                    yield m, key
                yield from _reasoning_struct_slots(val)
            elif isinstance(val, dict):
                yield from _reasoning_struct_slots(val)
    elif m.get("type") == "output_text" and isinstance(m.get("text"), str):
        yield m, "text"
    elif m.get("type") == "reasoning":
        for key in ("summary", "content"):
            val = m.get(key)
            if isinstance(val, str):
                yield m, key
            elif isinstance(val, list):
                for part in val:
                    if isinstance(part, dict) and isinstance(part.get("text"), str):
                        yield part, "text"
            elif isinstance(val, dict):
                yield from _reasoning_struct_slots(val)
        if isinstance(m.get("text"), str):
            yield m, "text"


def _tool_arg_slots(m):
    if not isinstance(m, dict):
        return
    if m.get("type") == "function_call" and "arguments" in m:
        yield m, "arguments"
    calls = m.get("tool_calls")
    if isinstance(calls, list):
        for call in calls:
            if isinstance(call, dict) and isinstance(call.get("function"), dict) and "arguments" in call["function"]:
                yield call["function"], "arguments"
    content = m.get("content")
    if isinstance(content, list):
        for part in content:
            if not isinstance(part, dict):
                continue
            if part.get("type") == "tool_use" and "input" in part:
                yield part, "input"
            elif part.get("type") == "function_call" and "arguments" in part:
                yield part, "arguments"


def _old_user_text_slots(m):
    if not isinstance(m, dict):
        return
    if m.get("role") == "user":
        content = m.get("content")
        if isinstance(content, str):
            yield m, "content"
        elif isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and part.get("type") in ("text", "input_text") and isinstance(part.get("text"), str):
                    yield part, "text"
    elif m.get("type") == "input_text" and isinstance(m.get("text"), str):
        yield m, "text"


def _args_size(val):
    if isinstance(val, str):
        return len(val)
    if isinstance(val, dict):
        try:
            return len(json.dumps(val, ensure_ascii=False))
        except (TypeError, ValueError):
            return 0
    return 0


def _tight_fold_tool_args(obj, orig_len, limit):
    marker = f"[较早工具参数已省略，原长 {orig_len} 字符；需要时重新读取]"
    minimal = {}
    keys = [k for k in _KEEP_ARG_KEYS if k in obj]
    for k in obj:
        if k == "_ol_folded" or k in keys:
            continue
        if len(keys) >= 8:
            break
        keys.append(k)
    for k in keys:
        if k not in obj or k == "_ol_folded":
            continue
        if len(minimal) >= 6:
            break
        v = obj[k]
        if isinstance(v, str):
            v = v if len(v) <= 120 else (v[:60] + "…" + v[-40:])
        elif isinstance(v, (int, float, bool)) or v is None:
            pass
        else:
            continue
        trial = {**minimal, k: v, "_ol_folded": marker}
        if len(json.dumps(trial, ensure_ascii=False)) <= limit:
            minimal[k] = v
    result = {**minimal, "_ol_folded": marker}
    if len(json.dumps(result, ensure_ascii=False)) > limit:
        short_marker = f"[较早工具参数已省略，原长 {orig_len}]"
        result = {**minimal, "_ol_folded": short_marker}
        if len(json.dumps(result, ensure_ascii=False)) > limit:
            result = {"_ol_folded": True, "orig_len": orig_len}
            for k in minimal:
                trial = {k: minimal[k], **result}
                if len(json.dumps(trial, ensure_ascii=False)) <= limit:
                    result = trial
                    break
    return result


def _fold_tool_args_value(val, tight=False):
    """Compact oversized tool call arguments while keeping identifying fields and valid JSON shape."""
    limit = _CONTEXT_TIGHT_CHARS if tight else _CONTEXT_KEEP_CHARS
    threshold = limit + (64 if tight else 256)
    was_dict = isinstance(val, dict)
    orig_len = _args_size(val)
    if orig_len <= threshold:
        return None
    obj = val if was_dict else None
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            if isinstance(parsed, dict):
                obj = parsed
        except (ValueError, TypeError):
            obj = None
    if tight:
        if isinstance(obj, dict):
            result = _tight_fold_tool_args(obj, orig_len, limit)
            serialized = json.dumps(result, ensure_ascii=False)
            if len(serialized) >= orig_len:
                return None
            return result if was_dict else serialized
        raw = val if isinstance(val, str) else ""
        result = {"_ol_folded": True, "excerpt": raw[:80], "orig_len": orig_len}
        serialized = json.dumps(result, ensure_ascii=False)
        if len(serialized) > limit:
            result = {"_ol_folded": True, "orig_len": orig_len}
            serialized = json.dumps(result, ensure_ascii=False)
        if len(serialized) >= orig_len:
            return None
        return result if was_dict else serialized
    if isinstance(obj, dict):
        compacted = {}
        for k, v in obj.items():
            if isinstance(v, str):
                if len(v) > 300:
                    compacted[k] = v[:120] + f"\n[较早工具参数已折叠，原长 {len(v)} 字符；需要时重新读取]\n" + v[-80:]
                else:
                    compacted[k] = v
            elif isinstance(v, (int, float, bool)) or v is None:
                compacted[k] = v
            else:
                try:
                    s = json.dumps(v, ensure_ascii=False)
                except (TypeError, ValueError):
                    s = str(v)
                if len(s) > 300:
                    compacted[k] = f"[较早嵌套参数已折叠，原长 {len(s)} 字符]"
                else:
                    compacted[k] = v
        compacted["_ol_folded"] = True
        serialized = json.dumps(compacted, ensure_ascii=False)
        if len(serialized) > limit:
            minimal = {}
            for k in _KEEP_ARG_KEYS:
                if k in obj and len(minimal) < 6:
                    v = obj[k]
                    if isinstance(v, (str, int, float, bool)) and len(str(v)) <= 200:
                        minimal[k] = v
            if not minimal:
                for k, v in obj.items():
                    if len(minimal) >= 4:
                        break
                    if isinstance(v, (str, int, float, bool)) and len(str(v)) <= 160:
                        minimal[k] = v
            minimal["_ol_folded"] = f"[较早工具参数已折叠，原长 {orig_len} 字符；需要时重新读取]"
            compacted = minimal
            serialized = json.dumps(compacted, ensure_ascii=False)
    else:
        raw = val if isinstance(val, str) else ""
        compacted = {
            "_ol_folded": True,
            "excerpt": raw[:200] + f"...[较早工具参数已折叠，原长 {orig_len} 字符]",
            "orig_len": orig_len,
        }
        serialized = json.dumps(compacted, ensure_ascii=False)
    if len(serialized) > limit:
        compacted = {"_ol_folded": True, "orig_len": orig_len}
        serialized = json.dumps(compacted, ensure_ascii=False)
    if len(serialized) >= orig_len:
        return None
    return compacted if was_dict else serialized


def _fold_slot_saved(obj, field, kind, level=1):
    if not isinstance(obj, dict) or field not in obj:
        return None
    limit = _CONTEXT_TIGHT_CHARS if level >= 2 else _CONTEXT_KEEP_CHARS
    if kind == "tool_args":
        old_val = obj.get(field)
        folded = _fold_tool_args_value(old_val, tight=(level >= 2))
        if folded is None:
            return None
        old_tok = _json_tokens(old_val)
        new_tok = _json_tokens(folded)
        if new_tok >= old_tok:
            return None
        obj[field] = folded
        return old_tok - new_tok
    val = obj.get(field)
    threshold = limit + (64 if level >= 2 else 256)
    if isinstance(val, list):
        old_tok = _reasoning_tokens(val)
        new_val = list(val)
        changed = False
        for idx, item in enumerate(new_val):
            if not isinstance(item, str) or len(item) <= threshold:
                continue
            excerpt = _excerpt(item, keep_chars=limit)
            if len(excerpt) < len(item) and _estimate_tokens(excerpt) < _estimate_tokens(item):
                new_val[idx] = excerpt
                changed = True
        if not changed:
            return None
        new_tok = _reasoning_tokens(new_val)
        if new_tok >= old_tok:
            return None
        obj[field] = new_val
        return old_tok - new_tok
    if not isinstance(val, str):
        return None
    if len(val) <= threshold:
        return None
    excerpt = _excerpt(val, keep_chars=limit)
    if len(excerpt) >= len(val):
        return None
    old_tok = _estimate_tokens(val)
    new_tok = _estimate_tokens(excerpt)
    if new_tok >= old_tok:
        return None
    obj[field] = excerpt
    return old_tok - new_tok


def _fold_slot(obj, field, kind):
    return _fold_slot_saved(obj, field, kind, level=1) is not None


def _fold_range(items, start_idx, end_idx, last_user_idx, apply_fn, level=1, protected_harness=None):
    """Fold history slots in priority order: receipts -> assistant -> tool args -> old user."""
    if start_idx >= end_idx:
        return False
    if protected_harness is None:
        protected_harness = _protected_harness_indices(items)
    phases = (
        ("receipt", _receipt_texts, False),
        ("assistant", lambda m: _assistant_text_slots(m), True),
        ("tool_args", lambda m: _tool_arg_slots(m), True),
        ("old_user", lambda m: _old_user_text_slots(m), True),
    )
    for kind, extractor, single in phases:
        for i in range(start_idx, end_idx):
            if kind == "old_user" and i == last_user_idx:
                continue
            m = items[i]
            if not isinstance(m, dict) or _is_system_item(m):
                continue
            if kind == "old_user" and i in protected_harness and _is_harness_user_msg(m):
                continue
            slots = extractor(m) if single else extractor([m])
            for obj, field in slots:
                if apply_fn(m, obj, field, kind):
                    return True
    return False


def _fold_to_target(body, wire, target, level):
    """单条折叠（level 1 温和 1500 字符 / level 2 紧缩 300 字符极简摘要），返回重算后的 token。"""
    total = estimate_request_tokens(body, wire)
    if target <= 0 or total <= target or not isinstance(body, dict):
        return total
    items, start_idx, _fixed = _wire_items_and_fixed(body, wire)
    if not isinstance(items, list) or not items:
        return total
    last_user_idx = _last_real_user_index_any(items)
    protected_harness = _protected_harness_indices(items)

    def _apply(m, obj, field, kind):
        nonlocal total
        saved = _fold_slot_saved(obj, field, kind, level)
        if saved is None:
            return False
        total -= saved
        return total <= target

    if level <= 1:
        for keep in (_CONTEXT_KEEP_RECENT, 4, 2):
            keep_from = max(start_idx, len(items) - keep)
            if _fold_range(items, start_idx, keep_from, last_user_idx, _apply,
                           level=level, protected_harness=protected_harness):
                break
        return estimate_request_tokens(body, wire)
    _fold_range(items, start_idx, len(items), last_user_idx, _apply,
                level=level, protected_harness=protected_harness)
    return estimate_request_tokens(body, wire)


def fit_receipts(body, available):
    """仅在最终请求装不下时依次节选旧回执，返回整个请求重新计量的输入量。"""
    if not isinstance(body, dict):
        return estimate_request_tokens(body)
    wire = _infer_wire(body)
    total = estimate_request_tokens(body, wire)
    if total <= available or available <= 0:
        return total
    items, _start, _fixed = _wire_items_and_fixed(body, wire)
    if not isinstance(items, list) or not items:
        return total
    last_user_idx = _last_real_user_index_any(items)
    protected_harness = _protected_harness_indices(items)

    def _apply(m, obj, field, kind):
        nonlocal total
        if kind != "receipt":
            return False
        saved = _fold_slot_saved(obj, field, kind, level=1)
        if saved is None:
            return False
        total -= saved
        return total <= available

    _fold_range(items, 0, len(items), last_user_idx, _apply, level=1,
                protected_harness=protected_harness)
    return estimate_request_tokens(body, wire)


# ---- 第 3 层：确定性原子轮次组整轮淘汰 ---------------------------------------

def _anthropic_blocks(m):
    if not isinstance(m, dict):
        return []
    c = m.get("content")
    return c if isinstance(c, list) else []


def _anthropic_tool_use_ids(m):
    return {p.get("id") for p in _anthropic_blocks(m)
            if isinstance(p, dict) and p.get("type") == "tool_use" and p.get("id") is not None}


def _anthropic_tool_result_ids(m):
    return {p.get("tool_use_id") for p in _anthropic_blocks(m)
            if isinstance(p, dict) and p.get("type") == "tool_result" and p.get("tool_use_id") is not None}


def _responses_assistant_side(item):
    if not isinstance(item, dict):
        return False
    return item.get("role") == "assistant" or item.get("type") in ("function_call", "reasoning")


def _atomic_groups(items, wire):
    """把消息序列切成原子轮次组，保证工具调用与对应回执永远同生共死。"""
    groups = []
    n = len(items)
    if wire == "openai":
        i = 0
        while i < n:
            m = items[i]
            idxs = [i]
            i += 1
            if isinstance(m, dict) and m.get("role") == "assistant" and isinstance(m.get("tool_calls"), list):
                ids = {call.get("id") for call in m["tool_calls"]
                       if isinstance(call, dict) and call.get("id") is not None}
                while i < n and isinstance(items[i], dict) and items[i].get("role") == "tool":
                    tcid = items[i].get("tool_call_id")
                    if ids and tcid in ids:
                        idxs.append(i)
                        i += 1
                    else:
                        break
            groups.append(idxs)
        return groups
    if wire == "responses":
        i = 0
        while i < n:
            it = items[i]
            if _responses_assistant_side(it):
                idxs = []
                call_ids = set()
                while i < n and _responses_assistant_side(items[i]):
                    idxs.append(i)
                    if items[i].get("type") == "function_call":
                        cid = items[i].get("call_id") or items[i].get("id")
                        if cid is not None:
                            call_ids.add(cid)
                    i += 1
                while i < n and isinstance(items[i], dict) and items[i].get("type") == "function_call_output":
                    cid = items[i].get("call_id") or items[i].get("id")
                    if cid in call_ids:
                        idxs.append(i)
                        i += 1
                    else:
                        break
                groups.append(idxs)
                continue
            groups.append([i])
            i += 1
        return groups
    if wire == "anthropic":
        i = 0
        while i < n:
            m = items[i]
            if isinstance(m, dict) and m.get("role") == "assistant" and _anthropic_tool_use_ids(m):
                ids = _anthropic_tool_use_ids(m)
                idxs = [i]
                i += 1
                while i < n and isinstance(items[i], dict) and items[i].get("role") == "user":
                    rids = _anthropic_tool_result_ids(items[i])
                    if rids & ids:
                        idxs.append(i)
                        i += 1
                    else:
                        break
                groups.append(idxs)
                continue
            groups.append([i])
            i += 1
        return groups
    return [[i] for i in range(n)]


def _group_has_tool_interaction(items, idxs, wire):
    for i in idxs:
        it = items[i]
        if not isinstance(it, dict):
            continue
        if wire == "openai":
            if it.get("role") == "tool" or (it.get("role") == "assistant" and it.get("tool_calls")):
                return True
        elif wire == "responses":
            if it.get("type") in ("function_call", "function_call_output"):
                return True
        elif wire == "anthropic":
            if _anthropic_tool_use_ids(it) or _anthropic_tool_result_ids(it):
                return True
    return False


def _protected_groups(items, groups, wire):
    item_group = {}
    for gi, idxs in enumerate(groups):
        for idx in idxs:
            item_group[idx] = gi
    protected = set()
    for i, m in enumerate(items):
        if _is_system_item(m):
            protected.add(item_group[i])
    first_real = next((i for i, m in enumerate(items) if _is_real_user_item(m)), None)
    last_real = _last_real_user_index_any(items)
    for idx in (first_real, last_real):
        if idx is not None and idx in item_group:
            protected.add(item_group[idx])
    for gi in range(max(0, len(groups) - 2), len(groups)):
        protected.add(gi)
    # 最新正在进行的工具交互轮次至少保留 2 个原子组，避免尾部 harness/user 消息把它们挤出保护区。
    kept_tool_groups = 0
    for gi in range(len(groups) - 1, -1, -1):
        if _group_has_tool_interaction(items, groups[gi], wire):
            protected.add(gi)
            kept_tool_groups += 1
            if kept_tool_groups >= 2:
                break
    return protected, item_group, first_real, last_real


def _placeholder_text(rounds):
    return (f"{_CONTEXT_OMITTED_PREFIX} {rounds} 轮历史交互已按本地上下文预算自动省略；"
            "需要原文时请重读相关文件或使用 recall 检索]")


def _make_placeholder_message(wire, text):
    if wire == "anthropic":
        return {"role": "user", "content": [{"type": "text", "text": text}]}
    return {"role": "user", "content": text}


def _anthropic_merge_note(msg, text, prepend=False):
    if not isinstance(msg, dict):
        return
    block = {"type": "text", "text": text}
    content = msg.get("content")
    if isinstance(content, str):
        blocks = ([{"type": "text", "text": content}] if content else [])
        if prepend:
            blocks.insert(0, block)
        else:
            blocks.append(block)
        msg["content"] = blocks
    elif isinstance(content, list):
        if prepend:
            content.insert(0, block)
        else:
            content.append(block)
    elif isinstance(content, dict):
        msg["content"] = [block, content] if prepend else [content, block]
    else:
        msg["content"] = [block]


def _anthropic_merge_messages(dst, src):
    def blocks(m):
        c = m.get("content") if isinstance(m, dict) else None
        if isinstance(c, list):
            return c
        if isinstance(c, str):
            return [{"type": "text", "text": c}] if c else []
        if isinstance(c, dict):
            return [c]
        return []

    dst["content"] = blocks(dst) + blocks(src)


def _anthropic_insert_placeholder(survivors, boundary, text, protected_orig_indices):
    items_list = [it for _, it in survivors]
    prev = items_list[boundary - 1] if boundary > 0 else None
    nxt = items_list[boundary] if boundary < len(items_list) else None
    prev_prot = boundary > 0 and survivors[boundary - 1][0] in protected_orig_indices
    next_prot = boundary < len(survivors) and survivors[boundary][0] in protected_orig_indices

    def role(m):
        return m.get("role") if isinstance(m, dict) else None

    if prev is None and nxt is None:
        items_list.append(_make_placeholder_message("anthropic", text))
        return items_list
    if prev is None:
        if role(nxt) == "user" and not next_prot:
            _anthropic_merge_note(nxt, text, prepend=True)
            return items_list
        if role(nxt) == "user":
            items_list.insert(0, {"role": "assistant", "content": [{"type": "text", "text": text}]})
            return items_list
        items_list.insert(0, _make_placeholder_message("anthropic", text))
        return items_list
    if nxt is None:
        safe_role = "assistant" if role(prev) == "user" else "user"
        items_list.append({"role": safe_role, "content": [{"type": "text", "text": text}]})
        return items_list
    rp, rn = role(prev), role(nxt)
    if rp == rn:
        safe_role = "assistant" if rp == "user" else "user"
        items_list.insert(boundary, {"role": safe_role, "content": [{"type": "text", "text": text}]})
        return items_list
    if not next_prot:
        _anthropic_merge_note(nxt, text, prepend=True)
    elif not prev_prot:
        _anthropic_merge_note(prev, text, prepend=False)
    else:
        # 两侧都在保护区时只把占位说明挂到前一条（保留原文块），绝不改动受保护尾段。
        _anthropic_merge_note(prev, text, prepend=False)
    return items_list


def _normalize_anthropic_messages(msgs, protected_ids):
    i = 0
    while i < len(msgs) - 1:
        a, b = msgs[i], msgs[i + 1]
        ra = a.get("role") if isinstance(a, dict) else None
        rb = b.get("role") if isinstance(b, dict) else None
        if not ra or ra != rb:
            i += 1
            continue
        if id(a) in protected_ids or id(b) in protected_ids:
            safe_role = "assistant" if ra == "user" else "user"
            msgs.insert(i + 1, {"role": safe_role,
                                "content": [{"type": "text", "text": "[本地上下文预算过渡消息]"}]})
            i += 2
            continue
        _anthropic_merge_messages(a, b)
        del msgs[i + 1]
    return msgs


def _apply_elimination(body, wire, items, groups, item_group, protected_groups,
                       removed_group_ids, protected_orig_indices):
    if not removed_group_ids:
        return
    first_removed = min(groups[gi][0] for gi in removed_group_ids)
    survivors = []
    boundary = None
    for i, item in enumerate(items):
        if item_group.get(i) in removed_group_ids:
            if boundary is None:
                boundary = len(survivors)
            continue
        survivors.append((i, item))
    if boundary is None:
        return
    text = _placeholder_text(len(removed_group_ids))
    if wire == "anthropic":
        new_items = _anthropic_insert_placeholder(survivors, boundary, text, protected_orig_indices)
        protected_ids = {id(it) for orig_i, it in survivors
                         if item_group.get(orig_i) in protected_groups}
        new_items = _normalize_anthropic_messages(new_items, protected_ids)
        body["messages"] = new_items
    else:
        new_items = [it for _, it in survivors]
        new_items.insert(boundary, _make_placeholder_message(wire, text))
        body["input" if wire == "responses" else "messages"] = new_items


def _eliminate_to_fit(body, wire, available):
    """第 3 层：把最老的非保护原子轮次组整轮移除，直到统一计量与 _json_tokens 都装进 available。"""
    total = estimate_request_tokens(body, wire)
    json_total = _json_tokens(body)
    if available <= 0 or (total <= available and json_total <= available):
        return total
    items, _start, _fixed = _wire_items_and_fixed(body, wire)
    if not isinstance(items, list) or not items:
        return total
    groups = _atomic_groups(items, wire)
    protected_groups, item_group, first_real, last_real = _protected_groups(items, groups, wire)
    removable = [gi for gi in range(len(groups)) if gi not in protected_groups]
    if not removable:
        return total
    protected_orig_indices = {i for gi in protected_groups for i in groups[gi]}
    item_tokens = [_message_tokens(it) for it in items]
    group_tokens = [sum(item_tokens[i] for i in grp) for grp in groups]
    placeholder_cost = _message_tokens(_make_placeholder_message(wire, _placeholder_text(999)))
    # 先按统一计量估算应移除多少最老组（加上一条占位说明后 <= available）。
    k = 0
    removed_tokens = 0
    while k < len(removable) and (total - removed_tokens + placeholder_cost) > available:
        removed_tokens += group_tokens[removable[k]]
        k += 1
    before = total
    while True:
        selected = set(removable[:k])
        _apply_elimination(body, wire, items, groups, item_group, protected_groups,
                           selected, protected_orig_indices)
        total = estimate_request_tokens(body, wire)
        json_now = _json_tokens(body)
        if (total <= available and json_now <= available) or k >= len(removable):
            if selected:
                print(f"[context-budget] {before} -> {total} tok, wire={wire}, "
                      f"eliminated {len(selected)} atomic groups ({len(items)} items -> {len(items) - sum(len(groups[gi]) for gi in selected) + 1})",
                      flush=True)
            return total
        short_est = max(0, total - available)
        short_json = max(0, json_now - available)
        freed_est = 0
        freed_json = 0
        added = 0
        while k < len(removable) and (freed_est < short_est or freed_json < short_json):
            gi = removable[k]
            k += 1
            added += 1
            freed_est += group_tokens[gi]
            freed_json += _json_tokens([items[i] for i in groups[gi]])
        if added == 0:
            return total


def fit_context_budget(body, available, budget=None):
    """在最终请求含预留输出超限前，安全折叠/整轮淘汰三协议历史（绝不截断最新用户输入）。"""
    if not isinstance(body, dict):
        return estimate_request_tokens(body)
    effective_budget = request_context_budget() if budget is None else max(16000, int(budget))
    wire = _infer_wire(body)
    total = estimate_request_tokens(body, wire)
    if available <= 0:
        return total
    json_total = _json_tokens(body)
    if total <= available and json_total <= available:
        return total
    target1 = min(available, effective_budget)
    if total <= target1 and json_total > available:
        target1 = max(1, total - (json_total - available))
    total = _fold_to_target(body, wire, target1, level=1)
    json_total = _json_tokens(body)
    if total > available or json_total > available:
        target2 = available
        if total <= target2 and json_total > target2:
            target2 = max(1, total - (json_total - target2))
        total = _fold_to_target(body, wire, target2, level=2)
        json_total = _json_tokens(body)
        if total > available or json_total > available:
            total = _eliminate_to_fit(body, wire, available)
            total = estimate_request_tokens(body, wire)
    return total


def enforce_context_budget(body, wire=None, headers=None, budget=None):
    """转发前的宿主侧兜底：统一计量、两级折叠，再按原子轮次组整轮淘汰。

    三条入口的消息形态不同，计量必须跟着形态走，否则"预算"只在 OpenAI chat 上成立：
    - openai    → messages[0] 是 system，tools[].parameters
    - anthropic → system 与 tools[].input_schema 都在 messages 之外
    - responses → 对话在 input，可能根本没有 messages

    折完仍超预算时**明确拒绝**而不是继续转发：`_CONTEXT_HARD_MULTIPLE` 是最后一道闸，
    越过它说明固定前缀 + 受保护当前输入本身已超限，继续发出去只会把账单变成真金白银。
    """
    if not isinstance(body, dict):
        return body
    wire = _infer_wire(body, wire)
    effective_budget = request_context_budget(headers) if budget is None else max(16000, int(budget))
    hard = _context_hard_limit(effective_budget)
    # The hard cap is absolute even when an operator override is larger; otherwise
    # `total <= budget` would short-circuit past the 480K rejection boundary.
    effective_budget = min(effective_budget, hard)
    total = estimate_request_tokens(body, wire)
    if total <= effective_budget:
        return body
    if wire == "responses" and not isinstance(body.get("input"), list):
        if total > hard:
            raise ValueError(f"本次请求约 {total} tok，超过上限 {hard} tok：请缩短输入或减少附件")
        return body
    items, start_idx, fixed = _wire_items_and_fixed(body, wire)
    if not isinstance(items, list) or not items:
        if total > hard:
            raise ValueError(f"本次请求约 {total} tok，其中固定前缀（提示词 + 工具表）{fixed} tok 已超预算 "
                             f"{effective_budget}：请减少工具或缩短提示词")
        return body
    if fixed >= effective_budget:
        print(f"[context-budget] 固定前缀 {fixed} tok 已超预算 {effective_budget}，跳过折叠（该降前缀本身）", flush=True)
        if total > hard or _json_tokens(body) > hard:
            total = _fold_to_target(body, wire, hard, level=2)
            if total > hard or _json_tokens(body) > hard:
                total = _eliminate_to_fit(body, wire, hard)
            total = estimate_request_tokens(body, wire)
        if total > hard:
            raise ValueError(f"本次请求约 {total} tok，其中固定前缀（提示词 + 工具表）{fixed} tok 已超预算 "
                             f"{effective_budget}：请减少工具或缩短提示词")
        return body

    before = total
    total = _fold_to_target(body, wire, min(hard, effective_budget), level=1)
    json_total = _json_tokens(body)
    if total > hard or json_total > hard:
        target = hard
        if total <= target and json_total > hard:
            target = max(1, total - (json_total - hard))
        total = _fold_to_target(body, wire, target, level=2)
        json_total = _json_tokens(body)
        if total > hard or json_total > hard:
            total = _eliminate_to_fit(body, wire, hard)
            total = estimate_request_tokens(body, wire)
    total = estimate_request_tokens(body, wire)
    if total < before:
        print(f"[context-budget] {before} -> {total} tok (fixed {fixed}, budget {effective_budget}, {len(items)} msgs)", flush=True)
    if total > hard:
        raise ValueError(f"本次请求约 {total} tok，折叠后仍超过上限 {hard} tok（预算 {effective_budget}）："
                         "先删掉不需要的旧对话，或缩短这条工具输出")
    return body


# ---- 空闲旧工具结果清理（`idle_tool_result_clearing`）-------------
#
# 0.14.31 的 enforce_context_budget 是**反应式**的：只在总量越过 150k 硬预算时，从最老
# 的消息开始截断大字符串。它不解决另一种形状——会话很长、工具结果很多、但总量还没到
# 150k 之前，模型每轮都要驮着一堆早就没用的旧工具输出。主动清理策略：保留最近
# keep_tool_uses 条工具结果，把更早的整段换成占位符，条件是能省出的 token 足够多。
#
# 这是用户配置能力（settings.json `idleToolResultClearing` 或环境变量显式开启），默认关闭：
# 关着时一个字节不动，不改变任何现有行为。
_IDLE_KEEP = max(1, int(os.environ.get("OPENLUMIND_IDLE_KEEP_TOOL_USES", "5") or 5))
_IDLE_CLEAR_AT_LEAST = int(os.environ.get("OPENLUMIND_IDLE_CLEAR_TOKENS", "20000") or 20000)
_IDLE_MIN_CLEARABLE = max(1, int(os.environ.get("OPENLUMIND_IDLE_MIN_CLEARABLE", "20") or 20))
_IDLE_PLACEHOLDER = "[较早的工具结果已按空闲清理省略；需要时重新执行该工具或重新读取]"


def _idle_clearing_enabled(headers):
    default = os.environ.get("OPENLUMIND_IDLE_TOOL_CLEARING", "0") == "1"
    try:
        return bool(context_policy.flag("idleToolResultClearing", default, headers))
    except Exception:
        return default


def _tool_result_slots(body, wire):
    """按出现顺序收集每条工具结果的 (读, 写, token)。三种 wire 的形状不同。"""
    slots = []
    if wire == "anthropic":
        for m in body.get("messages") or []:
            if not isinstance(m, dict):
                continue
            c = m.get("content")
            if isinstance(c, list):
                for part in c:
                    if isinstance(part, dict) and part.get("type") == "tool_result":
                        val = part.get("content")
                        tok = _estimate_tokens(val) if isinstance(val, str) else _json_tokens(val)
                        slots.append((lambda p=part: p.get("content"),
                                      lambda v, p=part: p.__setitem__("content", v), tok))
    elif wire == "responses":
        for item in body.get("input") or []:
            if isinstance(item, dict) and item.get("type") == "function_call_output":
                val = item.get("output")
                tok = _estimate_tokens(val) if isinstance(val, str) else _json_tokens(val)
                slots.append((lambda it=item: it.get("output"),
                              lambda v, it=item: it.__setitem__("output", v), tok))
    else:
        for m in body.get("messages") or []:
            if isinstance(m, dict) and m.get("role") == "tool":
                val = m.get("content")
                tok = _estimate_tokens(val) if isinstance(val, str) else _json_tokens(val)
                slots.append((lambda mm=m: mm.get("content"),
                              lambda v, mm=m: mm.__setitem__("content", v), tok))
    return slots


def apply_idle_tool_clearing(body, wire="openai", headers=None):
    """保留最近 N 条工具结果，把更早的整段替换为占位符；不足阈值不动。

    纯函数式地就地修改并返回 body。默认关闭（见 _idle_clearing_enabled）。
    """
    if not isinstance(body, dict) or not _idle_clearing_enabled(headers):
        return body
    slots = _tool_result_slots(body, wire)
    if len(slots) <= _IDLE_KEEP:
        return body
    older = slots[: len(slots) - _IDLE_KEEP]
    clearable = [(getter, setter, tok) for (getter, setter, tok) in older
                 if tok > 0 and getter() != _IDLE_PLACEHOLDER]
    if len(clearable) < _IDLE_MIN_CLEARABLE:
        return body
    freed = sum(tok for _, _, tok in clearable)
    if freed < _IDLE_CLEAR_AT_LEAST:
        return body
    for _, setter, _ in clearable:
        setter(_IDLE_PLACEHOLDER)
    print(f"[idle-clear] wire={wire} cleared {len(clearable)} old tool results, ~{freed} tok", flush=True)
    return body

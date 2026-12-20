#!/usr/bin/env python3
"""v3 prompt-graph engine — Python port of product/server/src/prompt_modules.rs (+ the
head/tail parts of prompts.rs::assemble_into).

Why: the running gateway (`brain.py`) still assembles prompts with the 0.14.7 **v2**
graph (26 modules, `modes/agent/design`). The current cloud (0.14.31) uses a **v3**
graph: every module is a record with `files / head / tail / pull`, and the assembler
runs one generic loop. This module is that loop, ported faithfully so the gateway can
consume `next_resources/prompts_v3/prompt_graph.json` by default (or an explicit
override via `OPENLUMIND_PROMPTS_V3_DIR`, or the legacy directory when
`OPENLUMIND_PROFILE=legacy` is explicitly set).

Ported 1:1 from `prompt_modules.rs`:
  - validate()            graph structural checks (reject bad graphs at load)
  - head_modules()        which modules enter the system prompt this turn (head conds)
  - plan_tail()           which modules get appended as a harness message after the
                          first matching tool run (execution facts), once per convo
  - pullable_ids()        ids exposed to load_guide
  - tail_matches()/calls_of()/is_tool_result_message()/path & command matching
And from `prompts.rs`: prompt_family(), read_prompt_for() (per-family variant
replacement), read_family_notes() (model_notes@<family> footnote), append order,
TAIL_GUIDE_PREFIX envelope.

Derived body support: `derived="defect_classes_writing"` is ported via
`derived_defect_classes_writing()` (matching `prompts.rs::defect_classes_for_writing`).
Other unsupported `derived` values raise `DerivedUnsupported` at `validate()`/`module_text()`.

Local gateway hardening beyond the Rust port:
  - requires 依赖闭包：子旗标/同批工具命中缺失父层时自动补齐并按拓扑排序，避免
    design_motion/data/review 因 design 不在场永久卡死；
  - `signal_rules` + `tail.signals`：运行中用户插话/语义信号在对应 user 消息后补载
    指南，不改写 messages[0]（前缀缓存稳定）；Rust 端会忽略这些可选字段。

Plaintext note: the standalone v3 prompt files and `prompt_graph.json` are
plaintext, so no prompt_crypto decryption is needed for local use.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Callable, Iterable

GRAPH_VERSION = 3
LOAD_GUIDE_TOOL = "load_guide"
ADVISOR_TOOL = "advisor"
# must match prompts.rs::TAIL_GUIDE_PREFIX byte-for-byte (client treats this envelope as harness)
TAIL_GUIDE_PREFIX = "〔系统编排提示——这不是用户发言，用户看不到；照做即可，不复述、不提及〕\n"
MODEL_NOTES_MODULE = "model_notes"
PATH_ARGS = ("path", "paths", "file", "files", "dest", "target", "filename")
SUPPORTED_DERIVED = frozenset({"defect_classes_writing"})
_ID_RE = re.compile(r"^[a-z0-9_]+$")
_INTERNAL_SIGNAL_NAMES = frozenset({"action", "backend"})


class GraphError(ValueError):
    pass


class DerivedUnsupported(NotImplementedError):
    pass


@dataclass
class TailPlan:
    anchor: int
    modules: list[str] = field(default_factory=list)
    unknown: list[str] = field(default_factory=list)


# ---------- load + validate (port of PromptGraph::validate) ----------
def load_graph(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def validate(graph: dict) -> None:
    if graph.get("version") != GRAPH_VERSION:
        raise GraphError(f"prompt graph version {graph.get('version')} (want {GRAPH_VERSION})")
    if not graph.get("core"):
        raise GraphError("prompt graph core is empty")
    modes = graph.get("modes") or {}
    for mode in ("chat", "plan", "explorer", "reviewer"):
        if not modes.get(mode):
            raise GraphError(f"prompt graph mode {mode} is missing or empty")
    signal_rules = graph.get("signal_rules")
    if signal_rules is not None:
        if not isinstance(signal_rules, dict):
            raise GraphError("prompt graph signal_rules must be an object")
        for name, terms in signal_rules.items():
            if not isinstance(name, str) or not _ID_RE.match(name):
                raise GraphError(f"prompt graph signal name is not [a-z0-9_]: {name!r}")
            if not isinstance(terms, list) or not terms or any(
                not isinstance(term, str) or not term.strip() for term in terms
            ):
                raise GraphError(f"prompt graph signal {name} must have a non-empty list of terms")
    seen = set()
    ids = {m.get("id") for m in graph.get("modules") or []}
    for m in graph.get("modules") or []:
        mid = m.get("id", "")
        if not mid or not _ID_RE.match(mid):
            raise GraphError(f"prompt module id is not [a-z0-9_]: {mid!r}")
        if mid in seen:
            raise GraphError(f"prompt module id repeated: {mid}")
        seen.add(mid)
        if not m.get("files") and not m.get("derived"):
            raise GraphError(f"prompt module {mid} has neither files nor derived")
        if m.get("derived") and m["derived"] not in SUPPORTED_DERIVED:
            raise GraphError(f"prompt module {mid} uses unsupported derived body: {m['derived']!r}")
        if not m.get("head") and not m.get("tail") and not m.get("pull"):
            raise GraphError(f"prompt module {mid} can never be delivered (no head, tail or pull)")
        tail = m.get("tail") or {}
        if "min_calls" in tail:
            mc = tail.get("min_calls")
            if not isinstance(mc, int) or isinstance(mc, bool) or mc < 1:
                raise GraphError(f"prompt module {mid} has invalid tail.min_calls: {mc!r}")
        tail_signals = tail.get("signals") or []
        if not isinstance(tail_signals, list) or any(
            not isinstance(sig, str) or not _ID_RE.match(sig) for sig in tail_signals
        ):
            raise GraphError(f"prompt module {mid} has invalid tail.signals: {tail_signals!r}")
        if tail_signals:
            if not isinstance(signal_rules, dict):
                raise GraphError(f"prompt module {mid} uses tail.signals but graph has no signal_rules")
            missing = [sig for sig in tail_signals if sig not in signal_rules]
            if missing:
                raise GraphError(f"prompt module {mid} uses unknown signal(s): {', '.join(missing)}")
        reqs = list((m.get("head") or {}).get("requires") or []) + list(tail.get("requires") or [])
        for req in reqs:
            if req not in ids:
                raise GraphError(f"prompt module {mid} requires unknown module {req}")


# ---------- head selection (port of head_modules + requires closure) ----------
def _mode_allowed(modes: Iterable[str], mode: str) -> bool:
    modes = list(modes or [])
    if not modes:
        return mode == "agent"
    return mode in modes


def _module_mode_allowed(spec: dict, mode: str) -> bool:
    head = spec.get("head") or {}
    tail = spec.get("tail") or {}
    if not head and not tail:
        return mode == "agent"
    return bool(
        (head and _mode_allowed(head.get("modes"), mode))
        or (tail and _mode_allowed(tail.get("modes"), mode))
    )


def _module_requires(spec: dict) -> list[str]:
    out: list[str] = []
    for field in ("head", "tail"):
        for req in (spec.get(field) or {}).get("requires") or []:
            if req not in out:
                out.append(req)
    return out


def _head_requested(m: dict, mode: str, flags: set[str]) -> bool:
    head = m.get("head")
    if not head:
        return False
    if not _mode_allowed(head.get("modes"), mode):
        return False
    if any(f in flags for f in (head.get("not_flags") or [])):
        return False
    by_flag = any(f in flags for f in (head.get("flags") or []))
    by_default = bool(head.get("unjudged_default")) and ("unjudged" in flags)
    return by_flag or by_default


def _head_dependency_allowed(m: dict, mode: str, flags: set[str]) -> bool:
    head = m.get("head")
    if not head:
        return False
    if not _mode_allowed(head.get("modes"), mode):
        return False
    return not any(f in flags for f in (head.get("not_flags") or []))


def _topo_ordered(
    modules: list[dict],
    selected: set[str],
    require_field: str,
    satisfied: set[str] | None = None,
) -> list[dict]:
    """Return selected modules with each `requires` dependency before its dependents.

    图里本来按目录顺序排好，但一旦靠行为信号/批次内多次调用触发，某个模块先命中、
    它要求的 `design` 后命中时，单遍遍历会永久跳过它。按依赖拓扑重排后，同一次投递里
    `design` 一定在前，且没有依赖的模块仍保持目录顺序（前缀缓存需要可复现的顺序）。
    """
    by_id = {m["id"]: m for m in modules}
    satisfied = set(satisfied or ())
    out: list[dict] = []
    state: dict[str, int] = {}
    emitted: set[str] = set()

    def visit(mid: str) -> bool:
        status = state.get(mid)
        if status == 2:
            return mid in emitted
        if status == 3:
            return False
        if status == 1:
            return False
        spec = by_id.get(mid)
        if spec is None:
            return False
        state[mid] = 1
        reqs = _module_requires(spec) if require_field == "all" else (
            (spec.get(require_field) or {}).get("requires") or []
        )
        ok = True
        for req in reqs:
            if req in selected:
                if not visit(req):
                    ok = False
                    break
            elif req not in satisfied:
                ok = False
                break
        state[mid] = 2 if ok else 3
        if ok:
            emitted.add(mid)
            out.append(spec)
        return ok

    for m in modules:
        if m["id"] in selected:
            visit(m["id"])
    return out


def head_modules(graph: dict, mode: str, flags: set[str]) -> list[dict]:
    modules = graph.get("modules") or []
    by_id = {m["id"]: m for m in modules}
    wanted = {m["id"] for m in modules if _head_requested(m, mode, flags)}
    changed = True
    while changed:
        changed = False
        for mid in list(wanted):
            spec = by_id.get(mid) or {}
            for req in (spec.get("head") or {}).get("requires") or []:
                if req in wanted:
                    continue
                dep = by_id.get(req)
                if dep is not None and _head_dependency_allowed(dep, mode, flags):
                    wanted.add(req)
                    changed = True
    selected = {mid for mid in wanted if mid in by_id and _head_dependency_allowed(by_id[mid], mode, flags)}
    return _topo_ordered(modules, selected, "head")


# ---------- tail matching (port of tail_matches + helpers) ----------
def _tool_matches(pattern: str, name: str) -> bool:
    if pattern.endswith("*"):
        return name.startswith(pattern[:-1])
    return pattern == name


def _path_matches(globs: list[str], path: str) -> bool:
    low = path.lower()
    for g in globs:
        if g.startswith("*"):
            if low.endswith(g[1:].lower()):
                return True
        elif low == g.lower():
            return True
    return False


def _call_paths(args: Any) -> list[str]:
    out: list[str] = []
    if not isinstance(args, dict):
        return out
    for key in PATH_ARGS:
        v = args.get(key)
        if isinstance(v, str):
            out.append(v)
        elif isinstance(v, list):
            out.extend(x for x in v if isinstance(x, str))
    return out


def _call_command(call: "CallView") -> str | None:
    if call.name not in ("run_cmd", "run_in_terminal", "bash", "terminal", "pwsh"):
        return None
    if not isinstance(call.args, dict):
        return None
    cmd = call.args.get("command")
    if not isinstance(cmd, str):
        cmd = call.args.get("cmd")
    return cmd.lower() if isinstance(cmd, str) else None


@dataclass
class CallView:
    name: str
    args: Any


def _tail_matches(tail: dict, call: CallView) -> bool:
    tool_hit = any(_tool_matches(p, call.name) for p in (tail.get("tools") or []))
    files = tail.get("files") or []
    if files:
        if (tail.get("tools") or []) and not tool_hit:
            return False
        return any(_path_matches(files, p) for p in _call_paths(call.args))
    if tool_hit:
        return True
    commands = tail.get("commands") or []
    if commands:
        cmd = _call_command(call)
        if cmd is not None:
            return any(c.lower() in cmd for c in commands)
    return False


@lru_cache(maxsize=None)
def _ascii_term_pattern(term: str) -> re.Pattern[str]:
    parts = [re.escape(part) for part in re.split(r"[\s_-]+", term) if part]
    return re.compile(r"(?<![a-z0-9])" + r"[\s_-]+".join(parts) + r"(?![a-z0-9])")


def _term_matches(text: str, term: str) -> bool:
    term = str(term or "").strip().casefold()
    if not term:
        return False
    if re.search(r"[a-z0-9]", term):
        # 英文词按词边界匹配，避免 `ui` 命中 build、`api` 命中 capital；连字符/空格
        # 视为可互换分隔符，覆盖 "front end" 与 "front-end" 两种写法。
        return _ascii_term_pattern(term).search(text) is not None
    return term in text


def signal_rule_hits(graph: dict, text: str) -> set[str]:
    rules = graph.get("signal_rules")
    if not isinstance(rules, dict) or not isinstance(text, str) or not text.strip():
        return set()
    haystack = text.casefold()
    return {
        name for name, terms in rules.items()
        if isinstance(terms, list) and any(_term_matches(haystack, term) for term in terms)
    }


def resolve_semantic_signals(hits: Iterable[str], ui_context: bool = False) -> tuple[set[str], bool]:
    """把词面命中收敛成可投递的设计信号，并返回下一轮的 UI 上下文。

    两个防误报边界：
    - 纯 Web 浏览/后端任务（只命中 review/backend/data）不得因为出现"筛选""状态"就挂设计层；
    - "查看页面样式"这类只读动作只继承 UI 上下文，本身不触发补载，避免每句只读对话都追加指南。
    """
    hit = set(hits or ())
    explicit_ui = "ui" in hit
    if "backend" in hit and not explicit_ui:
        return set(), False
    has_ui = explicit_ui or (ui_context and "backend" not in hit)
    next_ui_context = has_ui
    if not has_ui:
        return set(), next_ui_context
    if "action" not in hit and not (hit & {"motion", "data", "interaction", "review"}):
        return set(), next_ui_context
    signals = hit - _INTERNAL_SIGNAL_NAMES
    signals.add("ui")
    return signals, next_ui_context


def detect_semantic_signals(graph: dict, text: str, *, ui_context: bool = False) -> set[str]:
    signals, _ = resolve_semantic_signals(signal_rule_hits(graph, text), ui_context=ui_context)
    return signals


def _signal_module_ids(graph: dict, mode: str, signals: Iterable[str]) -> list[str]:
    sigs = set(signals or ())
    if not sigs:
        return []
    modules = graph.get("modules") or []
    by_id = {m["id"]: m for m in modules}
    selected = set()
    for m in modules:
        tail = m.get("tail") or {}
        if tail and _mode_allowed(tail.get("modes"), mode) and (set(tail.get("signals") or []) & sigs):
            selected.add(m["id"])
    if not selected:
        return []
    changed = True
    while changed:
        changed = False
        for mid in list(selected):
            spec = by_id.get(mid) or {}
            for req in _module_requires(spec):
                if req in selected or req not in by_id:
                    continue
                dep = by_id[req]
                head = dep.get("head") or {}
                tail = dep.get("tail") or {}
                if (head and _mode_allowed(head.get("modes"), mode)) or (
                    tail and _mode_allowed(tail.get("modes"), mode)
                ):
                    selected.add(req)
                    changed = True
    return [m["id"] for m in _topo_ordered(modules, selected, "all")]


def _calls_of(message: dict) -> list[CallView]:
    out: list[CallView] = []
    for c in message.get("tool_calls") or []:
        fn = (c or {}).get("function") or {}
        name = fn.get("name") or ""
        if not name:
            continue
        raw = fn.get("arguments")
        if isinstance(raw, str):
            try:
                args = json.loads(raw)
            except Exception:
                args = None
        else:
            args = raw
        out.append(CallView(name, args))
    content = message.get("content")
    if isinstance(content, list):
        for p in content:
            if isinstance(p, dict) and p.get("type") == "tool_use":
                name = p.get("name") or ""
                if name:
                    out.append(CallView(name, p.get("input")))
    return out


def _is_tool_result_message(message: dict) -> bool:
    role = message.get("role")
    if role == "tool":
        return True
    if role == "user":
        content = message.get("content")
        return isinstance(content, list) and len(content) > 0 and all(
            isinstance(p, dict) and p.get("type") == "tool_result" for p in content)
    return False


def plan_tail(
    graph: dict,
    mode: str,
    messages: list[dict],
    loaded: set[str],
    signals_by_index: dict[int, Iterable[str]] | None = None,
) -> list[TailPlan]:
    delivered = set(loaded)
    seen_tools: set[str] = set()
    match_counts: dict[str, int] = {}
    plans: list[TailPlan] = []
    modules = graph.get("modules") or []
    by_id = {m["id"]: m for m in modules}

    def _not_called_blocked(tail: dict) -> bool:
        not_called = tail.get("not_called") or []
        return bool(not_called and any(
            _tool_matches(p, t) for p in not_called for t in seen_tools
        ))

    def _tail_threshold(tail: dict) -> int:
        min_calls = tail.get("min_calls")
        return min_calls if isinstance(min_calls, int) and min_calls >= 1 else 1

    def _tail_trigger_satisfied(spec: dict) -> bool:
        tail = spec.get("tail") or {}
        if not tail or not _mode_allowed(tail.get("modes"), mode):
            return False
        if _not_called_blocked(tail):
            return False
        return match_counts.get(spec["id"], 0) >= _tail_threshold(tail)

    def _dependency_enterable(spec: dict) -> bool:
        tail = spec.get("tail") or {}
        if not _module_mode_allowed(spec, mode):
            return False
        if _not_called_blocked(tail):
            return False
        # 只有显式声明 min_calls 才构成依赖的硬门槛：design 这类兜底父层没有
        # min_calls，浏览器单独命中时仍应自动补进；带阈值的模块必须等自己的命中数够。
        if "min_calls" in tail and match_counts.get(spec["id"], 0) < _tail_threshold(tail):
            return False
        return True

    i = 0
    n = len(messages)
    while i < n:
        m = messages[i]
        if m.get("role") != "assistant":
            sigs = signals_by_index.get(i) if isinstance(signals_by_index, dict) else None
            if m.get("role") == "user" and sigs:
                here_sig: list[str] = []
                for mid in _signal_module_ids(graph, mode, sigs):
                    if mid in delivered:
                        continue
                    spec = by_id.get(mid) or {}
                    tail = spec.get("tail") or {}
                    if _not_called_blocked(tail):
                        continue
                    delivered.add(mid)
                    here_sig.append(mid)
                if here_sig:
                    plans.append(TailPlan(anchor=i + 1, modules=here_sig, unknown=[]))
            i += 1
            continue
        calls = _calls_of(m) if m.get("role") == "assistant" else []
        if not calls:
            i += 1
            continue
        anchor = i + 1
        while anchor < n and _is_tool_result_message(messages[anchor]):
            anchor += 1
        for call in calls:
            seen_tools.add(call.name)
        here: list[str] = []
        unknown: list[str] = []
        # load_guide 是模型的显式动作，仍按调用顺序立即投递；它也可以成为同一批其他
        # 尾部的 requires 依赖。
        for call in calls:
            if call.name == LOAD_GUIDE_TOOL:
                # Next 未受理时仅保留调用和配对回执。空参数不应触发未知 id 提示。
                if call.args == {}:
                    continue
                args = call.args if isinstance(call.args, dict) else {}
                rid = ""
                for k in ("id", "name", "guide"):
                    v = args.get(k)
                    if isinstance(v, str):
                        rid = v
                        break
                rid = rid.strip().lower().replace("-", "_")
                spec = by_id.get(rid)
                if spec and (spec.get("pull") or spec.get("head") or spec.get("tail")):
                    if rid not in delivered:
                        delivered.add(rid)
                        here.append(rid)
                else:
                    if rid not in unknown:
                        unknown.append(rid)
                continue
        # 先数这一批调用的命中次数，再在整批上做 requires 闭包。旧实现按调用逐条判断，
        # 浏览器先于 write_file 时 design_review 会被永久跳过；而且 `design` 须先到，
        # 才轮到 motion/data/review。闭包让同一批调用无论顺序都能满足依赖。
        matching_here: dict[str, int] = {}
        for call in calls:
            if call.name == LOAD_GUIDE_TOOL:
                continue
            for spec in modules:
                tail = spec.get("tail")
                if not tail or spec["id"] in delivered or not _mode_allowed(tail.get("modes"), mode):
                    continue
                if _not_called_blocked(tail):
                    continue
                if _tail_matches(tail, call):
                    mid = spec["id"]
                    matching_here[mid] = matching_here.get(mid, 0) + 1
        for mid, count in matching_here.items():
            match_counts[mid] = match_counts.get(mid, 0) + count
        # 已满足 tail 命中（含累计 match_counts 达标）的模块做 requires 闭包：
        # 父层若 mode 允许且未被 not_called/min_calls 明确挡住，自动补进本批并排在前；
        # 父层被挡住时子模块不投递但保留命中计数，等待后续批次父层解锁。
        roots = [
            spec["id"] for spec in modules
            if spec["id"] not in delivered and _tail_trigger_satisfied(spec)
        ]
        batch_added: set[str] = set()

        def _collect(mid: str, stack: frozenset[str]) -> set[str] | None:
            if mid in delivered or mid in batch_added:
                return set()
            if mid in stack:
                return None
            spec = by_id.get(mid)
            if spec is None or not _dependency_enterable(spec):
                return None
            needed: set[str] = set()
            for req in _module_requires(spec):
                if req in delivered or req in batch_added:
                    continue
                got = _collect(req, stack | {mid})
                if got is None:
                    return None
                needed |= got
            needed.add(mid)
            return needed

        for root in roots:
            needed = _collect(root, frozenset())
            if needed is not None:
                batch_added |= needed
        delivered.update(batch_added)
        newly_delivered = batch_added
        # 尾部触发必须满足 requires；load_guide 是模型显式取指南，保持旧契约直接投递，
        # 不能因为父层还没投递就被拓扑过滤掉。
        ordered_tail = [
            spec["id"] for spec in _topo_ordered(
                modules, newly_delivered, "all", satisfied=delivered
            )
        ]
        here = ordered_tail + [mid for mid in here if mid not in ordered_tail]
        if here or unknown:
            plans.append(TailPlan(anchor=anchor, modules=here, unknown=unknown))
        i = max(anchor, i + 1)
    return plans


def pullable_ids(graph: dict) -> list[str]:
    return [m["id"] for m in (graph.get("modules") or []) if m.get("pull") is not None]


# ---------- text assembly (port of prompt_family/read_prompt_for/append/model_notes) ----------
def prompt_family(body_model: str | None) -> str | None:
    if not body_model:
        return None
    m = body_model.lower()
    def has(*needles):
        return any(n in m for n in needles)
    if has("claude", "opus", "sonnet", "haiku", "fable", "mythos"):
        return "claude"
    if has("deepseek"):
        return "deepseek"
    if has("glm", "zhipu"):
        return "glm"
    if has("grok"):
        return "grok"
    if has("gemini"):
        return "gemini"
    if has("kimi", "moonshot"):
        return "kimi"
    if has("qwen"):
        return "qwen"
    if has("gpt", "codex", "o1-", "o3-", "o4-"):
        return "openai"
    return None


def read_prompt_for(name: str, family: str | None, prompts_dir: str) -> str:
    if family and re.match(r"^[A-Za-z0-9_]+$", name or "") and re.match(r"^[a-z]+$", family):
        vp = os.path.join(prompts_dir, f"{name}@{family}.txt")
        if os.path.isfile(vp):
            with open(vp, encoding="utf-8") as fh:
                return fh.read()
    p = os.path.join(prompts_dir, f"{name}.txt")
    if os.path.isfile(p):
        with open(p, encoding="utf-8") as fh:
            return fh.read()
    return ""


def read_family_notes(family: str | None, prompts_dir: str) -> str | None:
    if not family or not re.match(r"^[a-z]+$", family):
        return None
    p = os.path.join(prompts_dir, f"{MODEL_NOTES_MODULE}@{family}.txt")
    if os.path.isfile(p):
        with open(p, encoding="utf-8") as fh:
            return fh.read()
    return None


def _derived_text(module_id: str, derived: str, prompts_dir: str | None = None) -> str:
    if derived == "defect_classes_writing":
        if not prompts_dir:
            raise GraphError("defect_classes_writing needs prompts_dir")
        return derived_defect_classes_writing(prompts_dir)
    raise DerivedUnsupported(
        f"prompt module {module_id} uses derived body {derived!r}, which is generated from "
        f"Rust code and is not ported yet")


# ---- derived body: defect_classes_writing (port of prompts.rs::defect_classes_for_writing) ----
_DEFECT_WANTED = [
    "## Untrusted input reaching a powerful sink",
    "## Authentication, authorization, and session",
    "## Business abuse",
    "## Concurrency, resources, and failure paths",
    "## Secrets, crypto, and exposure",
]
_DEFECT_HEADER = (
    "# Loaded because this turn is WRITING a security-sensitive surface\n\n"
    "These are the holes that get written in, not a checklist to audit afterwards. "
    "For the code you are about to write, decide for each class below whether it applies; "
    "where it does, handle it in the code you write now rather than noting it for later. "
    "Say plainly which ones you handled and which you judged not to apply.\n")


def derived_defect_classes_writing(prompts_dir: str) -> str:
    with open(os.path.join(prompts_dir, "defect_hunting.txt"), encoding="utf-8") as fh:
        full = fh.read()
    out = _DEFECT_HEADER
    for section in full.split("\n## "):
        head = "## " + section.split("\n")[0]
        if any(head.startswith(w) for w in _DEFECT_WANTED):
            out += "\n## " + section.rstrip() + "\n"
    if sum(1 for ln in out.splitlines() if ln.startswith("## ")) != len(_DEFECT_WANTED):
        raise GraphError("defect_hunting.txt section titles changed; writing slice incomplete")
    return out


def module_text(spec: dict, family: str | None, prompts_dir: str,
                derived: Callable[..., str] = _derived_text) -> str:
    out = ""
    if spec.get("derived"):
        out = derived(spec["id"], spec["derived"], prompts_dir)
    for name in spec.get("files") or []:
        text = read_prompt_for(name, family, prompts_dir)
        if not text.strip():
            raise GraphError(f"prompt graph module {name} is empty")
        out = (out + "\n\n" + text) if out else text
    return out


def _append_texts(names: list[str], sys_text: str, blocks: list[str], family, prompts_dir) -> str:
    for name in names:
        if name in blocks:
            continue
        text = read_prompt_for(name, family, prompts_dir)
        if not text.strip():
            raise GraphError(f"prompt graph module {name} is empty")
        sys_text = (sys_text + "\n\n" + text) if sys_text else text
        blocks.append(name)
    return sys_text


def build_system(graph: dict, mode: str, flags: set[str], body_model: str | None,
                 prompts_dir: str, ui_env: str | None = None,
                 derived: Callable[[str, str], str] = _derived_text) -> tuple[str, list[str]]:
    """Return (system_text, blocks). Port of the head half of assemble_into.

    `ui_env` mirrors OPENLUMIND_UI_GUIDE: '0' drops design* flags, 'always' forces 'design'.
    """
    family = prompt_family(body_model)
    sys_text = ""
    blocks: list[str] = []
    if mode == "agent":
        sys_text = _append_texts(list(graph.get("core") or []), sys_text, blocks, family, prompts_dir)
    else:
        mods = (graph.get("modes") or {}).get(mode)
        if not mods:
            raise GraphError(f"unsupported IDE prompt mode: {mode}")
        sys_text = _append_texts(list(mods), sys_text, blocks, family, prompts_dir)
    if mode != "chat":
        notes = read_family_notes(family, prompts_dir)
        if notes:
            sys_text = (sys_text + "\n\n" + notes)
            blocks.append(MODEL_NOTES_MODULE)
    routing_flags = set(flags)
    if ui_env == "0":
        routing_flags = {f for f in routing_flags if not f.startswith("design")}
    elif ui_env == "always":
        routing_flags.add("design")
    for spec in head_modules(graph, mode, routing_flags):
        if spec.get("derived"):
            text = derived(spec["id"], spec["derived"], prompts_dir)
            if text and spec["derived"] not in blocks:
                sys_text = (sys_text + "\n\n" + text) if sys_text else text
                blocks.append(spec["derived"])
        sys_text = _append_texts(list(spec.get("files") or []), sys_text, blocks, family, prompts_dir)
    return sys_text, blocks


def compose_tail_message(graph: dict, plan: TailPlan, family: str | None, prompts_dir: str,
                        derived: Callable[[str, str], str] = _derived_text) -> str:
    """Build the harness message content for one TailPlan (port of the tail-insert block)."""
    by_id = {m["id"]: m for m in (graph.get("modules") or [])}
    titles: list[str] = []
    text = ""
    for mid in plan.modules:
        spec = by_id.get(mid)
        if not spec:
            continue
        bt = module_text(spec, family, prompts_dir, derived)
        text = (text + "\n\n" + bt) if text else bt
        titles.append(spec.get("title") or spec["id"])
    if plan.unknown:
        if text:
            text += "\n\n"
        text += f"〔没有名为 {' / '.join(plan.unknown)} 的指南。可用的指南 id：{', '.join(pullable_ids(graph))}〕"
    label = "〔按需指南〕" if not titles else f"〔按需指南·{'、'.join(titles)}〕"
    return f"{TAIL_GUIDE_PREFIX}{label}\n\n{text}"


_HERE = os.path.dirname(os.path.abspath(__file__))
NEXT_PROMPTS_V3 = os.path.abspath(os.path.join(_HERE, "next_resources", "prompts_v3"))
_LEGACY_PROMPTS_V3 = os.path.abspath(os.path.join(_HERE, "..", "server", "prompts"))
DEFAULT_PROMPTS_V3 = NEXT_PROMPTS_V3


def resolve_prompts_v3_dir() -> str:
    """Resolve the v3 graph + prompt directory.

    Precedence:
    1. Explicit `OPENLUMIND_PROMPTS_V3_DIR` override (caller/frozen bundle config).
    2. Explicit `OPENLUMIND_PROFILE=legacy` -> legacy shared prompts directory.
    3. Default / `OPENLUMIND_PROFILE=next` -> standalone `next_resources/prompts_v3`.
    Never silently falls back to the legacy shared directory when Next inputs are missing.
    """
    override = os.environ.get("OPENLUMIND_PROMPTS_V3_DIR")
    if override:
        return override
    if os.environ.get("OPENLUMIND_PROFILE", "").strip().lower() == "legacy":
        return _LEGACY_PROMPTS_V3
    return NEXT_PROMPTS_V3


def load_default_graph() -> tuple[dict, str]:
    """Load the active v3 graph + its prompts dir (default next_resources/prompts_v3)."""
    d = resolve_prompts_v3_dir()
    graph_path = os.path.join(d, "prompt_graph.json")
    if not os.path.isfile(graph_path):
        raise FileNotFoundError(f"missing v3 prompt_graph.json at {graph_path}")
    g = load_graph(graph_path)
    validate(g)
    return g, d

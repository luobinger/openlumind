#!/usr/bin/env python3
"""v3 prompt-graph engine — Python port of product/server/src/prompt_modules.rs (+ the
head/tail parts of prompts.rs::assemble_into).

Why: the running gateway (`brain.py`) still assembles prompts with the 0.14.7 **v2**
graph (26 modules, `modes/agent/design`). The current cloud (0.14.31) uses a **v3**
graph: every module is a record with `files / head / tail / pull`, and the assembler
runs one generic loop. This module is that loop, ported faithfully so the gateway can
consume `product/server/prompts/prompt_graph.json`.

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

NOT ported (documented gap): `derived="defect_classes_writing"` — its body is
generated from Rust code (defect_classes_for_writing). module_text() raises
DerivedUnsupported if such a module is actually appended; open behavior for a later
pass. This only affects the `defects_write` module.

Plaintext note: the repo's `product/server/prompts/*.txt` and `prompt_graph.json` are
plaintext (verified), so no prompt_crypto decryption is needed for local use.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

GRAPH_VERSION = 3
LOAD_GUIDE_TOOL = "load_guide"
# must match prompts.rs::TAIL_GUIDE_PREFIX byte-for-byte (client treats this envelope as harness)
TAIL_GUIDE_PREFIX = "〔系统编排提示——这不是用户发言，用户看不到；照做即可，不复述、不提及〕\n"
MODEL_NOTES_MODULE = "model_notes"
PATH_ARGS = ("path", "paths", "file", "files", "dest", "target", "filename")
SUPPORTED_DERIVED = frozenset({"defect_classes_writing"})
_ID_RE = re.compile(r"^[a-z0-9_]+$")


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
        reqs = list((m.get("head") or {}).get("requires") or []) + list(tail.get("requires") or [])
        for req in reqs:
            if req not in ids:
                raise GraphError(f"prompt module {mid} requires unknown module {req}")


# ---------- head selection (port of head_modules) ----------
def _mode_allowed(modes: Iterable[str], mode: str) -> bool:
    modes = list(modes or [])
    if not modes:
        return mode == "agent"
    return mode in modes


def head_modules(graph: dict, mode: str, flags: set[str]) -> list[dict]:
    out: list[dict] = []
    loaded: set[str] = set()
    for m in graph.get("modules") or []:
        head = m.get("head")
        if not head:
            continue
        if not _mode_allowed(head.get("modes"), mode):
            continue
        if any(f in flags for f in (head.get("not_flags") or [])):
            continue
        by_flag = any(f in flags for f in (head.get("flags") or []))
        by_default = bool(head.get("unjudged_default")) and ("unjudged" in flags)
        if not (by_flag or by_default):
            continue
        if not all(r in loaded for r in (head.get("requires") or [])):
            continue
        loaded.add(m["id"])
        out.append(m)
    return out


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


def plan_tail(graph: dict, mode: str, messages: list[dict], loaded: set[str]) -> list[TailPlan]:
    delivered = set(loaded)
    seen_tools: set[str] = set()
    match_counts: dict[str, int] = {}
    plans: list[TailPlan] = []
    by_id = {m["id"]: m for m in (graph.get("modules") or [])}
    i = 0
    n = len(messages)
    while i < n:
        m = messages[i]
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
        for call in calls:
            if call.name == LOAD_GUIDE_TOOL:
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
            for spec in graph.get("modules") or []:
                tail = spec.get("tail")
                if not tail:
                    continue
                if spec["id"] in delivered or not _mode_allowed(tail.get("modes"), mode):
                    continue
                not_called = tail.get("not_called") or []
                if not_called and any(_tool_matches(p, t) for p in not_called for t in seen_tools):
                    continue
                if not all(r in delivered for r in (tail.get("requires") or [])):
                    continue
                if _tail_matches(tail, call):
                    mid = spec["id"]
                    match_counts[mid] = match_counts.get(mid, 0) + 1
                    min_calls = tail.get("min_calls")
                    threshold = min_calls if isinstance(min_calls, int) and min_calls >= 1 else 1
                    if match_counts[mid] >= threshold:
                        delivered.add(mid)
                        here.append(mid)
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

    `ui_env` mirrors MICHAEL_UI_GUIDE: '0' drops design* flags, 'always' forces 'design'.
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


DEFAULT_PROMPTS_V3 = os.path.abspath(os.path.join(
    os.path.dirname(__file__), "..", "server", "prompts"))


def resolve_prompts_v3_dir() -> str:
    """Where the v3 graph + prompt files live. Override with OPENLUMIND_PROMPTS_V3_DIR
    (used when packaging: the frozen app points this at its bundled resources)."""
    return os.environ.get("OPENLUMIND_PROMPTS_V3_DIR") or DEFAULT_PROMPTS_V3


def load_default_graph() -> tuple[dict, str]:
    """Load the repo's v3 graph + its prompts dir (default product/server/prompts)."""
    d = resolve_prompts_v3_dir()
    g = load_graph(os.path.join(d, "prompt_graph.json"))
    validate(g)
    return g, d

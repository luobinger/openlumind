#!/usr/bin/env python3
"""Cross-layer contract parity gates (Frontend <-> Rust Shell <-> Local Brain Gateway).

Why this exists:
  Single-layer unit tests repeatedly stayed green while cross-layer seams broke silently:
    1. Header seam: frontend emitted `x-ide-loadable` and gateway consumed it, while
       Rust `ai.rs::with_ide_headers` dropped it.
    2. Custom-model field seam: the frontend model store dropped `context`/`price`
       and discovery dropped upstream context fields, while `models.py` fabricated
       `reportedContext: 200000` (short-circuiting frontend context sliders).
    3. Tool-consumer seam: converging the default catalog from 144 -> 87 (`tools_01431.json`)
       left `prompt_graph.json` tail triggers and `call_command()` matching only legacy
       tool names (`run_cmd`/`git_commit`/`web_search`), skipping `bash`/`git`/`lookup`/`live`.

  This test runs in `product/recon/run_offline.sh` as a source-only guard on maintained
  Next modules (`src-next/features/models`), gateway `models.py`, Rust shell and prompt
  graph. Phase 4-B2 retired the legacy obfuscated dist bundle; nothing here loads
  archived patch scripts or inspects retired dist assets (P2-9). Historical frontend
  fields that Next has not migrated yet are isolated in the archive tests directory.
"""
from __future__ import annotations

import copy
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent
PRODUCT = HERE.parents[1]
NEXT_APP = PRODUCT / "app"
AI_RS = PRODUCT / "app" / "src-tauri" / "src" / "ai.rs"
BRAIN_PY = PRODUCT / "local_brain_gateway" / "brain.py"
MODELS_PY = PRODUCT / "local_brain_gateway" / "models.py"
PROMPT_GRAPH_JSON = PRODUCT / "server" / "prompts" / "prompt_graph.json"
PROMPT_MODULES_RS = PRODUCT / "server" / "src" / "prompt_modules.rs"
PROMPT_GRAPH_V3_PY = PRODUCT / "local_brain_gateway" / "prompt_graph_v3.py"
TOOLS_01431_JSON = PRODUCT / "server" / "prompts" / "tools_01431.json"

sys.path.insert(0, str(PRODUCT / "local_brain_gateway"))

import brain  # noqa: E402
import credentials  # noqa: E402
import models  # noqa: E402
import prompt_graph_v3 as pg3  # noqa: E402

# Gateway-read headers that are explicitly legacy or not emitted by 0.14.31 frontend.
LEGACY_OR_UNUSED_GATEWAY_HEADERS = frozenset({
    "x-ide-semantic",       # legacy alias superseded by x-ide-semantic-profile
    "x-ide-subagent-role",  # fallback inferred from body; not emitted by 0.14.31
    "x-ide-voice",          # 0.14.31 sends style preferences in local system block
})

# 受维护 Next 模型层（src-next/features/models）在当前树实际持久化的用户字段。
# 归档旧前端还覆盖 price / responsesFirst / advisor，但 Next 的 modelStore/types 尚无对应字段；
# 旧口径已隔离保留在 design/archive/legacy-frontend-patch/tests/test_model_store_contract_historical.py，
# 不计入当前活动覆盖，也不拿伪造断言凑数（网关 models.py 侧继续由下方持久化检查保护）。
NEXT_MODEL_PERSISTED_FIELDS = (
    "provider",
    "groupRatio",
    "context",
    "reportedContext",
    "upstreamBase",
    "upstreamModel",
)
REQUIRED_DISCOVERY_CONTEXT_KEYS = (
    "context_length",
    "max_model_len",
    "max_context_length",
    "max_input_tokens",
    "inputTokenLimit",
    "input_token_limit",
    "context_window",
    "contextWindow",
)
REQUIRED_SHELL_COMMAND_TOOLS = ("run_cmd", "run_in_terminal", "bash", "terminal", "pwsh")
REQUIRED_CONSOLIDATED_TAIL_MAP = {
    "capture": ("capture",),
    "git": ("git", "gh"),
    "automation": ("app", "computer"),
    "images": ("generate",),
    "research": ("lookup",),
    "research_isolation": ("lookup",),
    "research_local": ("live",),
    "research_realtime": ("live",),
}

PROMPTS_RS = PRODUCT / "server" / "src" / "prompts.rs"
TOOLS_144_JSON = PRODUCT / "server" / "prompts" / "tools.json"
PROMPTS_DIR = PRODUCT / "server" / "prompts"
PROSE_ONLY_144_WORDS = frozenset({"system", "think", "automation", "debate"})
NON_TOOL_SNAKE_WORDS = frozenset({
    "published_date", "created_date", "updated_at", "last_activity_date", "source_statuses",
    "open_now", "opening_hours", "staged_roles", "parallel_roles", "owner_id", "user_id",
    "tenant_id", "is_admin", "node_modules", "package_json", "data_url", "font_sans",
    "font_display", "font_mono", "allow_empty", "allow_public", "read_only",
})


def find_144_only_references_in_text(text: str, only144: set[str]) -> list[str]:
    """Return sorted 144-only tool names referenced as tools in prompt/schema text."""
    hits: set[str] = set()
    # 1. Backticked identifiers or slash-separated tool lists or call forms `foo(`
    for m in re.finditer(r"`([a-z][a-z0-9_]{2,})`|([a-z][a-z0-9_]{2,})\(", text):
        tok = m.group(1) or m.group(2)
        if tok in only144:
            hits.add(tok)
    # 2. Bare snake_case identifiers with `_` (almost never natural English prose)
    for m in re.finditer(r"\b([a-z][a-z0-9]*_[a-z0-9_]+)\b", text):
        tok = m.group(1)
        if tok in only144 and tok not in NON_TOOL_SNAKE_WORDS:
            hits.add(tok)
    # 3. Slash-listed tool names like browser/automation/system/MCP
    for m in re.finditer(r"\b([a-z][a-z0-9_]+(?:/[a-z][a-z0-9_]+)+)\b", text):
        for part in m.group(1).split("/"):
            if part in only144:
                hits.add(part)
    return sorted(hits)


def collect_87_catalog_alignment_gaps(
    prompts_dir: pathlib.Path,
    graph: dict,
    catalog87: list[dict],
    catalog144: list[dict],
    prompts_rs_text: str,
    ide_prompt_names: list[str],
) -> list[str]:
    names87 = {(t.get("function") or t).get("name") for t in catalog87}
    names144 = {(t.get("function") or t).get("name") for t in catalog144}
    only144 = {n for n in (names144 - names87) if n}
    gaps: list[str] = []

    active_stems: set[str] = set(graph.get("core") or [])
    for lst in (graph.get("modes") or {}).values():
        active_stems.update(lst)
    for m in graph.get("modules") or []:
        active_stems.update(m.get("files") or [])
    active_stems.update({"subagent_system", "worker_system", "research_prompt", "design_research_prompt"})
    for p in sorted(prompts_dir.glob("model_notes@*.txt")):
        active_stems.add(p.stem)

    for stem in sorted(active_stems):
        fp = prompts_dir / f"{stem}.txt"
        if not fp.is_file():
            gaps.append(f"missing prompt file: {stem}.txt")
            continue
        hits = find_144_only_references_in_text(fp.read_text(encoding="utf-8"), only144)
        if hits:
            gaps.append(f"{stem}.txt references 144-only tool(s): {hits}")

    for entry in catalog87:
        fn = entry.get("function") or entry
        tname = fn.get("name", "<unknown>")
        desc = fn.get("description") or ""
        hits = find_144_only_references_in_text(desc, only144)
        if hits:
            gaps.append(f"tools_01431.json[{tname}].description references 144-only tool(s): {hits}")

    # load_guide must list every pullable module id in both 87 and 144 catalogs
    pull_ids = pg3.pullable_ids(graph)
    for cname, cat in (("tools_01431.json", catalog87), ("tools.json", catalog144)):
        lg = next(((t.get("function") or t) for t in cat if (t.get("function") or t).get("name") == "load_guide"), None)
        lg_desc = (lg or {}).get("description") or ""
        missing_ids = [pid for pid in pull_ids if pid not in lg_desc]
        if missing_ids:
            gaps.append(f"{cname} load_guide description missing pullable id(s): {missing_ids}")

    # Every graph module file must be listed in both brain.IDE_PROMPT_NAMES and prompts.rs PROMPT_NAMES
    graph_files = set(graph.get("core") or [])
    for lst in (graph.get("modes") or {}).values():
        graph_files.update(lst)
    for m in graph.get("modules") or []:
        graph_files.update(m.get("files") or [])
    missing_brain = sorted(graph_files - set(ide_prompt_names))
    if missing_brain:
        gaps.append(f"brain.IDE_PROMPT_NAMES missing graph file(s): {missing_brain}")

    m_pnames = re.search(r"const PROMPT_NAMES:\s*&\[&str\]\s*=\s*&\[(.*?)\];", prompts_rs_text, re.S)
    rs_pnames = set(re.findall(r'"([a-z0-9_]+)"', m_pnames.group(1))) if m_pnames else set()
    missing_rs = sorted(graph_files - rs_pnames)
    if missing_rs:
        gaps.append(f"prompts.rs PROMPT_NAMES missing graph file(s): {missing_rs}")

    # Head flags must all be in IDE_SEMANTIC_PROFILE_FLAGS (or domain_*)
    m_flags = re.search(r"const IDE_SEMANTIC_PROFILE_FLAGS:\s*&\[&str\]\s*=\s*&\[(.*?)\];", prompts_rs_text, re.S)
    wire_flags = set(re.findall(r'"([a-z0-9_]+)"', m_flags.group(1))) if m_flags else set()
    for mod in graph.get("modules") or []:
        head = mod.get("head") or {}
        for fl in list(head.get("flags") or []) + list(head.get("not_flags") or []):
            if fl not in wire_flags and not fl.startswith("domain_"):
                gaps.append(f"prompt_graph.json module {mod.get('id')} head flag {fl!r} not in IDE_SEMANTIC_PROFILE_FLAGS")

    return gaps


def extract_rust_relayed_headers(ai_rs_text: str) -> set[str]:
    return set(re.findall(r'header\("(x-ide-[a-z0-9-]+)"', ai_rs_text))


def extract_gateway_consumed_headers(brain_py_text: str) -> set[str]:
    """识别真正的 headers.get 调用，避免引号、注释或文档样例改变跨层检查结果。"""
    import ast
    return {
        call.args[0].value for call in ast.walk(ast.parse(brain_py_text))
        if isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)
        and call.func.attr == 'get' and isinstance(call.func.value, ast.Name)
        and call.func.value.id == 'headers' and call.args and isinstance(call.args[0], ast.Constant)
        and isinstance(call.args[0].value, str) and call.args[0].value.startswith('x-ide-')
    }


def find_header_gaps(
    gateway_headers: set[str],
    rust_headers: set[str],
) -> tuple[list[str], list[str]]:
    missing_in_rust = sorted((gateway_headers - rust_headers) - set(LEGACY_OR_UNUSED_GATEWAY_HEADERS))
    stale_exceptions = sorted(set(LEGACY_OR_UNUSED_GATEWAY_HEADERS) & rust_headers)
    return missing_in_rust, stale_exceptions


def _run_next_models_probe(script: str) -> dict:
    """在隔离 node 进程里执行受维护 Next 模型模块（tsx 只读加载，不写主树）。"""
    preamble = """
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
const root = process.cwd();
const req = createRequire(join(root, "package.json"));
const { register } = await import(pathToFileURL(req.resolve("tsx/esm/api")).href);
register();
"""
    result = subprocess.run(
        ["node", "--input-type=module", "-e", preamble + script],
        cwd=NEXT_APP,
        capture_output=True,
        text=True,
        timeout=60,
    )
    if result.returncode != 0:
        raise AssertionError(
            f"Next models probe exited {result.returncode}\nstdout:\n{result.stdout}\nstderr:\n{result.stderr}"
        )
    lines = [line for line in result.stdout.splitlines() if line.strip()]
    return json.loads(lines[-1])


def find_tool_consumer_gaps(
    graph: dict,
    py_cmd_tools: set[str],
    rs_cmd_tools: set[str],
    catalog_names: set[str],
) -> list[str]:
    gaps: list[str] = []
    for tool in REQUIRED_SHELL_COMMAND_TOOLS:
        if tool in catalog_names or tool in ("run_cmd", "run_in_terminal"):
            if tool not in py_cmd_tools:
                gaps.append(f"prompt_graph_v3._call_command missing {tool}")
            if tool not in rs_cmd_tools:
                gaps.append(f"prompt_modules.rs::call_command missing {tool}")
    by_id = {m["id"]: m for m in graph.get("modules") or []}
    for mod_id, needed in REQUIRED_CONSOLIDATED_TAIL_MAP.items():
        spec = by_id.get(mod_id)
        if not spec:
            gaps.append(f"prompt_graph.json missing module {mod_id}")
            continue
        tail_tools = set((spec.get("tail") or {}).get("tools") or [])
        for tool in needed:
            if tool in catalog_names and tool not in tail_tools:
                gaps.append(f"prompt_graph.json module {mod_id}.tail.tools missing 0.14.31 tool {tool}")
    return gaps


def _extract_command_tool_names_py(src: str) -> set[str]:
    m = re.search(r"def _call_command\([^)]*\)[^:]*:\s*if call\.name not in \((.*?)\):", src, re.S)
    assert m, "_call_command not found in prompt_graph_v3.py"
    return set(re.findall(r'"([a-z0-9_]+)"', m.group(1)))


def _extract_command_tool_names_rs(src: str) -> set[str]:
    m = re.search(r"fn call_command\(.*?\).*?matches!\(\s*call\.name\.as_str\(\),\s*(.*?)\)", src, re.S)
    assert m, "call_command not found in prompt_modules.rs"
    return set(re.findall(r'"([a-z0-9_]+)"', m.group(1)))


class CrossLayerContractTests(unittest.TestCase):
    def test_game_tool_contract(self):
        """正式前端能执行但模型无从选择的模板和动作，必须在发布前拦住。"""
        schema = {t['function']['name']: t['function']['parameters']
                  for t in json.loads(TOOLS_01431_JSON.read_text(encoding='utf-8'))}
        engine = schema['scaffold']['properties']['engine']['enum']
        self.assertTrue(set('godot godot2d godot-arena threejs threejs-arena phaser phaser-arena deckbuilder'.split()) <= set(engine))
        self.assertIn('game_assets', schema['lookup']['properties']['source']['enum'])
        browser = schema['browser']['properties']
        self.assertIn('game', browser['action']['enum'])
        self.assertTrue({'probe', 'input', 'autopilot', 'stop'} <= set(browser['op']['enum']))
        self.assertTrue(set('keys duration holdMs steps strategy continuous stopWhen'.split()) <= browser.keys())
        image = schema['generate']
        self.assertNotIn('prompt', image.get('required', []))
        self.assertTrue(set('images animations frame_size anchor pixel dest'.split()) <= image['properties'].keys())
        for module, command in [('game', 'game_scaffold'), ('game_assets', 'search_game_assets'),
                                ('sprite_sheet', 'align_sprite_sheet'), ('browser', 'browser_eval')]:
            src = AI_RS.parent
            def code(path):
                return re.sub(r'//[^\n]*|/\*[\s\S]*?\*/', '', path.read_text(encoding='utf-8'))
            self.assertRegex(code(src / 'lib.rs'), rf'\b{module}::{command}\b')
            self.assertRegex(code(src / (module + '.rs')), rf'\bfn\s+{command}\s*\(')

    def test_header_contract_rust_gateway(self) -> None:
        rust_headers = extract_rust_relayed_headers(AI_RS.read_text(encoding="utf-8"))
        gateway_headers = set()
        for source in (BRAIN_PY, BRAIN_PY.with_name('tool_policy.py')):
            gateway_headers.update(extract_gateway_consumed_headers(source.read_text(encoding='utf-8')))

        missing, stale = find_header_gaps(gateway_headers, rust_headers)
        self.assertEqual(missing, [], f"gateway consumes x-ide-* header(s) dropped by ai.rs: {missing}")
        self.assertEqual(stale, [], f"remove already-relayed header(s) from LEGACY_OR_UNUSED_GATEWAY_HEADERS: {stale}")
        self.assertIn("x-ide-loadable", rust_headers)

        # Mutation self-test: dropping a relayed header must turn the gate red.
        for critical in ("x-ide-loadable", "x-ide-semantic-profile", "x-ide-tools"):
            m_miss, _ = find_header_gaps(gateway_headers, rust_headers - {critical})
            self.assertIn(critical, m_miss, f"mutation dropping {critical} survived source check")

    def test_custom_model_field_contract_across_layers(self) -> None:
        # 活动链只验证受维护的 Next 模型层（modelStore/modelDiscovery/modelApiSync）；
        # 归档旧脚本的 price/responsesFirst/advisor 字段口径没有 Next 对应物，已隔离保留在归档测试。
        probe = _run_next_models_probe("""
const { createModelStore, sanitizeModelForCache } = await import(
  pathToFileURL(join(root, 'src-next/features/models/modelStore.ts')).href);
const { extractModelsAndContexts } = await import(
  pathToFileURL(join(root, 'src-next/features/models/modelDiscovery.ts')).href);
const { syncModelsFromGateway } = await import(
  pathToFileURL(join(root, 'src-next/features/models/modelApiSync.ts')).href);
const { MemoryStorage } = await import(
  pathToFileURL(join(root, 'src-next/core/storage/safeStorage.ts')).href);

const sanitized = sanitizeModelForCache({
  id: 'custom:probe', provider: 'probe-provider', displayName: 'Probe',
  baseUrl: 'https://api.example.com/v1', protocol: 'openai', hasSecret: false,
  reportedContext: 300000, context: 200000, upstreamBase: 'https://upstream.example.com/v1',
  upstreamModel: 'upstream-model', groupRatio: 1.25,
});
const store = createModelStore({ storage: new MemoryStorage() });
const saved = await store.saveCustomModel({
  id: 'probe-save', displayName: 'Probe Save', provider: 'probe-provider',
  baseUrl: 'https://upstream.example.com/v1', reportedContext: 300000, context: 200000,
  upstreamBase: 'https://upstream.example.com/v1', upstreamModel: 'upstream-model', groupRatio: 1.25,
});
const cacheModel = store.serializeForLocalCache().models[0];

const keys = [
  'context_length', 'max_model_len', 'max_context_length', 'max_input_tokens',
  'inputTokenLimit', 'input_token_limit', 'context_window', 'contextWindow',
];
const rows = keys.map((key, index) => ({ id: 'ctx-' + index, [key]: 100000 + index }));
const discovered = extractModelsAndContexts({ data: rows });
const rejected = extractModelsAndContexts({ data: [{ id: 'too-small', context_length: 10 }] });

const syncedStore = createModelStore({ storage: new MemoryStorage() });
const syncResult = await syncModelsFromGateway({
  client: {
    baseUrl: 'http://127.0.0.1:8787',
    async listModels() { return { data: [] }; },
    async listCustomModels() {
      return { active: 'custom:synced', items: [{
        id: 'custom:synced', name: 'Synced', baseUrl: 'http://127.0.0.1:8787',
        upstreamBase: 'https://api.example.com/v1', upstreamModel: 'synced-model',
        provider: 'synced-provider', reportedContext: 300000, context: 200000, groupRatio: 1.25,
      }] };
    },
  },
  store: syncedStore,
});

const pick = (item) => ({
  provider: item.provider ?? null,
  groupRatio: item.groupRatio ?? null,
  context: item.context ?? null,
  reportedContext: item.reportedContext ?? null,
  upstreamBase: item.upstreamBase ?? null,
  upstreamModel: item.upstreamModel ?? null,
});
console.log(JSON.stringify({
  sanitizeKeys: Object.keys(sanitized),
  saved: pick(saved),
  cache: pick(cacheModel),
  discovery: discovered,
  discoveryRejected: rejected,
  synced: pick(syncResult.models[0]),
}));
""")
        for field in NEXT_MODEL_PERSISTED_FIELDS:
            self.assertIn(field, probe["sanitizeKeys"], f"Next sanitizeModelForCache missing {field}")
        expected_saved = {
            "provider": "probe-provider",
            "groupRatio": 1.25,
            "context": 200000,
            "reportedContext": 300000,
            "upstreamBase": "https://upstream.example.com/v1",
            "upstreamModel": "upstream-model",
        }
        self.assertEqual(probe["saved"], expected_saved, "Next ModelStore.saveCustomModel dropped maintained fields")
        self.assertEqual(probe["cache"], expected_saved, "Next ModelStore local cache dropped maintained fields")

        self.assertIn("contexts", probe["discovery"])
        for index, key in enumerate(REQUIRED_DISCOVERY_CONTEXT_KEYS):
            self.assertEqual(
                probe["discovery"]["contexts"].get(f"ctx-{index}"),
                100000 + index,
                f"Next extractModelsAndContexts dropped upstream context key {key}",
            )
        self.assertEqual(probe["discoveryRejected"]["contexts"], {}, "invalid context window must be ignored")
        self.assertEqual(probe["synced"], {
            "provider": "synced-provider",
            "groupRatio": 1.25,
            "context": 200000,
            "reportedContext": 300000,
            "upstreamBase": "https://api.example.com/v1",
            "upstreamModel": "synced-model",
        }, "Next syncModelsFromGateway dropped custom-model maintained fields")

        # Live gateway persistence check: never fabricate reportedContext=200000; support context & price + clear.
        with tempfile.TemporaryDirectory() as tmp:
            store_path = os.path.join(tmp, "custom-models.json")
            vault_path = os.path.join(tmp, "credentials.json")
            with patch.dict(os.environ, {"OPENLUMIND_MANAGED_RUNTIME": "1"}), \
                 patch.object(models, "STORE", store_path), \
                 patch.object(credentials, "_backend", None), \
                 patch.object(credentials, "STORE", vault_path):
                item = models.update_model({
                    "id": "contract-opus",
                    "name": "claude-opus-5-5",
                    "baseUrl": "https://relay.example/v1",
                    "apiKey": "sk-contract",
                })
                self.assertNotIn("reportedContext", item, "models.py fabricated default reportedContext")
                saved = models.update_model({
                    "id": "contract-opus",
                    "context": 1000000,
                    "reportedContext": 1000000,
                    "price": {"in": 15, "out": 75, "cacheRead": None, "cacheWrite": None},
                })
                redacted = models.redact(saved)
                self.assertEqual(redacted.get("context"), 1000000)
                self.assertEqual(redacted.get("price", {}).get("in"), 15)
                cleared = models.update_model({
                    "id": "contract-opus",
                    "context": None,
                    "reportedContext": None,
                    "price": None,
                })
                self.assertNotIn("context", cleared)
                self.assertNotIn("reportedContext", cleared)
                self.assertNotIn("price", cleared)

    def test_tool_consumer_parity_with_01431_catalog(self) -> None:
        catalog = json.loads(TOOLS_01431_JSON.read_text(encoding="utf-8"))
        catalog_names = {(t.get("function") or t).get("name") for t in catalog}
        graph = pg3.load_graph(str(PROMPT_GRAPH_JSON))
        py_cmd_tools = _extract_command_tool_names_py(PROMPT_GRAPH_V3_PY.read_text(encoding="utf-8"))
        rs_cmd_tools = _extract_command_tool_names_rs(PROMPT_MODULES_RS.read_text(encoding="utf-8"))

        gaps = find_tool_consumer_gaps(graph, py_cmd_tools, rs_cmd_tools, catalog_names)
        self.assertEqual(gaps, [], f"0.14.31 tool consumer gaps: {gaps}")

        # Real plan_tail execution checks using 0.14.31 consolidated tool names.
        def call_msg(name: str, args: dict) -> list[dict]:
            return [
                {"role": "assistant", "content": "", "tool_calls": [
                    {"id": "c1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
                ]},
                {"role": "tool", "tool_call_id": "c1", "content": "ok"},
            ]

        for sh_tool in ("bash", "terminal", "pwsh"):
            plans = pg3.plan_tail(graph, "agent", [{"role": "user", "content": "init"}] + call_msg(sh_tool, {"command": "npm create vite@latest"}), set())
            mods = [m for p in plans for m in p.modules]
            self.assertIn("scaffold_commands", mods, f"{sh_tool} command did not trigger scaffold_commands")

        for tool, expected_mod in (("git", "git"), ("gh", "git"), ("capture", "capture"), ("live", "research_realtime")):
            plans = pg3.plan_tail(graph, "agent", [{"role": "user", "content": "run"}] + call_msg(tool, {"action": "status"}), set())
            mods = [m for p in plans for m in p.modules]
            self.assertIn(expected_mod, mods, f"0.14.31 tool {tool} did not trigger {expected_mod}")

        lookup_msgs = [{"role": "user", "content": "research"}] + call_msg("lookup", {"query": "a"}) + call_msg("lookup", {"query": "b"})
        lookup_mods = [m for p in pg3.plan_tail(graph, "agent", lookup_msgs, set()) for m in p.modules]
        self.assertIn("research", lookup_mods)
        self.assertIn("research_isolation", lookup_mods)

        # Mutation self-test: dropping `lookup` or `bash` must be caught.
        mutated_graph = copy.deepcopy(graph)
        for spec in mutated_graph["modules"]:
            if spec["id"] == "research_isolation":
                spec["tail"]["tools"] = [t for t in spec["tail"]["tools"] if t != "lookup"]
        m_gaps = find_tool_consumer_gaps(mutated_graph, py_cmd_tools - {"bash"}, rs_cmd_tools, catalog_names)
        self.assertTrue(any("lookup" in g for g in m_gaps), "mutation removing lookup survived")
        self.assertTrue(any("bash" in g for g in m_gaps), "mutation removing bash survived")

    def test_skill_catalog_read_skill_visibility_contract(self) -> None:
        self.assertIn("read_skill", brain.active_tool_catalog())

        # Both OpenAI and Anthropic: narrow toolset without read_skill must NOT inject skill catalog.
        oai_no = brain.prepare(
            {"messages": [{"role": "user", "content": "check"}]},
            {"x-ide-mode": "agent", "x-ide-tools": "read_file,list_dir"},
        )
        self.assertNotIn("available skills", oai_no["messages"][0].get("content") or "")
        ant_no = brain.prepare_anthropic(
            {"messages": [{"role": "user", "content": "check"}]},
            {"x-ide-mode": "agent", "x-ide-tools": "read_file,list_dir"},
        )
        self.assertNotIn("available skills", ant_no.get("system") or "")

        # With read_skill explicitly in x-ide-tools: both wires inject skill catalog.
        oai_yes = brain.prepare(
            {"messages": [{"role": "user", "content": "check"}]},
            {"x-ide-mode": "agent", "x-ide-tools": "read_file,read_skill"},
        )
        self.assertIn("available skills", oai_yes["messages"][0].get("content") or "")
        ant_yes = brain.prepare_anthropic(
            {"messages": [{"role": "user", "content": "check"}]},
            {"x-ide-mode": "agent", "x-ide-tools": "read_file,read_skill"},
        )
        self.assertIn("available skills", ant_yes.get("system") or "")

        # Chat mode forbids read_skill -> never injects catalog even if requested.
        oai_chat = brain.prepare(
            {"messages": [{"role": "user", "content": "hi"}]},
            {"x-ide-mode": "chat", "x-ide-tools": "web_search,read_skill"},
        )
        self.assertNotIn("available skills", oai_chat["messages"][0].get("content") or "")

    def test_prompts_and_schemas_aligned_with_01431_catalog(self) -> None:
        cat87 = json.loads(TOOLS_01431_JSON.read_text(encoding="utf-8"))
        cat144 = json.loads(TOOLS_144_JSON.read_text(encoding="utf-8"))
        graph = pg3.load_graph(str(PROMPT_GRAPH_JSON))
        prompts_rs_text = PROMPTS_RS.read_text(encoding="utf-8")

        gaps = collect_87_catalog_alignment_gaps(
            PROMPTS_DIR, graph, cat87, cat144, prompts_rs_text, brain.IDE_PROMPT_NAMES
        )
        self.assertEqual(gaps, [], "0.14.31 87-tool prompt/schema alignment gaps:\n  - " + "\n  - ".join(gaps))

        # Mutation self-tests: reintroducing a 144-only tool name or dropping a pull id must fail.
        only144 = {(t.get("function") or t).get("name") for t in cat144} - {(t.get("function") or t).get("name") for t in cat87}
        self.assertIn("run_in_terminal", find_144_only_references_in_text("Use run_in_terminal for TTY.", only144))
        self.assertIn("git_diff", find_144_only_references_in_text("Check `git_diff` before commit.", only144))
        self.assertIn("system", find_144_only_references_in_text("Call browser/automation/system/MCP.", only144))

    def test_http_capture_scaffold_schema_matches_rust_executors(self) -> None:
        """2026-12-15 P1：工具目录必须先声明且只声明 Rust/前端已真正接通的参数。
        抓到的历史缺陷：模型看到的 http_request 只有 cookie/session 三枚举，前端已发送
        concurrency_check/options/session slot；capture 缺 auth_matrix；scaffold 缺
        engine/framework/style，导致 HTTP 并发、越权矩阵和游戏/Flet/PySide 基座都调不出来。"""
        catalog = {t["function"]["name"]: t["function"] for t in json.loads(TOOLS_01431_JSON.read_text(encoding="utf-8"))}

        http_props = catalog["http_request"]["parameters"]["properties"]
        for key in ("session", "body_hex", "body_b64", "proxy", "impersonate", "follow_redirects", "concurrency_check"):
            self.assertIn(key, http_props, f"http_request schema 缺 {key}")
        self.assertNotIn("enum", http_props["session"], "session 必须允许 slot:<name>")
        self.assertEqual(http_props["concurrency_check"]["maximum"], 32)

        capture = catalog["capture"]["parameters"]["properties"]
        self.assertIn("auth_matrix", capture["action"]["enum"])
        self.assertIn("slots", capture)

        scaffold_props = catalog["scaffold"]["parameters"]["properties"]
        for key in ("engine", "framework", "style", "tokens_css"):
            self.assertIn(key, scaffold_props, f"scaffold schema 缺 {key}")
        for fw in ("flet", "pyside"):
            self.assertIn(fw, scaffold_props["framework"]["enum"])

        src_dir = PRODUCT / "app" / "src-tauri" / "src"
        net_src = (src_dir / "net.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        ext_src = (src_dir / "http_ext.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        self.assertIn("pub(crate) fn decode_body_text(", net_src)
        self.assertIn("pub async fn http_request(", ext_src)
        self.assertIn("pub async fn local_concurrency_qa(", ext_src)
        self.assertIn("options: Option<HttpRequestOptions>", ext_src)
        self.assertIn("set_cookies", ext_src)
        lib_src = (src_dir / "lib.rs").read_text(encoding="utf-8")
        self.assertIn("http_ext::local_concurrency_qa", lib_src)
        self.assertIn("mod http_ext;", lib_src)
        web_src = (src_dir / "web_scaffold_python.rs").read_text(encoding="utf-8")
        self.assertIn("const FLET_APP", web_src)
        self.assertIn("const PYSIDE_APP", web_src)
        self.assertIn("web_scaffold_python::build_python_scaffold", (src_dir / "web_scaffold.rs").read_text(encoding="utf-8"))

        browser_props = catalog["browser"]["parameters"]["properties"]
        for action in ("console", "network", "emulate", "init_script", "route", "downloads", "probe", "rpc", "extensions", "check"):
            self.assertIn(action, browser_props["action"]["enum"], f"browser schema 缺动作 {action}")
        for op_val in ("list", "new", "switch", "close", "add", "remove", "clear", "load", "install", "arm", "hits", "stop", "reset", "expose", "call"):
            self.assertIn(op_val, browser_props["op"]["enum"], f"browser.op schema 缺动作 {op_val}")
        self.assertNotIn("svelte", scaffold_props["framework"]["enum"], "scaffold.framework 不得声明未实现的 svelte")
        for key in ("scheme", "network", "timezone", "locale", "latitude", "longitude", "userAgent", "reset", "source", "world", "errorsOnly", "problemsOnly", "pick", "block", "body", "bodyPath", "requestHeaders", "contentType", "clear", "urlPattern", "xhrUrl", "line", "column", "condition", "expressions", "maxHits", "signHeader", "triggerExpr", "search", "exposeRpc", "expression", "args", "name", "rpcArgs"):
            self.assertIn(key, browser_props, f"browser schema 缺参数 {key}")
        ext_browser = (src_dir / "browser_ext.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        route_browser = (src_dir / "browser_route.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        probe_browser = (src_dir / "browser_probe.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        plugins_browser = (src_dir / "browser_plugins.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        for command in ("browser_console", "browser_network", "browser_emulate", "browser_init_script"):
            self.assertIn(f"pub async fn {command}(", ext_browser, f"browser_ext 缺命令 {command}")
            self.assertIn(f"browser::ext::{command}", lib_src, f"lib.rs 未注册 {command}")
        for command in ("browser_route", "browser_downloads"):
            self.assertIn(f"pub async fn {command}(", route_browser, f"browser_route 缺命令 {command}")
            self.assertIn(f"browser::route::{command}", lib_src, f"lib.rs 未注册 {command}")
        for command in ("browser_probe", "browser_rpc", "browser_check", "browser_peek", "browser_resolve_ref"):
            self.assertIn(f"pub async fn {command}(", probe_browser, f"browser_probe 缺命令 {command}")
            self.assertIn(f"browser::probe::{command}", lib_src, f"lib.rs 未注册 {command}")
        automation_src = (src_dir / "automation.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        for marker in ("fn guard_user_chrome(", "COMPUTER_CHROME_GUARD", "guard_user_chrome_with_pid(&method, &params", "local_sim_rpc(", "HID_UNSUPPORTED", "AX_UNAVAILABLE"):
            self.assertIn(marker, automation_src, f"automation.rs 缺 computer use Chrome 红线: {marker}")
        self.assertIn("pub async fn browser_extensions(", plugins_browser, "browser_plugins 缺命令 browser_extensions")
        self.assertIn("browser::plugins::browser_extensions", lib_src, "lib.rs 未注册 browser_extensions")
        browser_rs = (src_dir / "browser.rs").read_text(encoding="utf-8")
        for module in ("pub(crate) mod ext;", "pub(crate) mod route;", "pub(crate) mod probe;", "pub(crate) mod plugins;"):
            self.assertIn(module, browser_rs)
        mobile_src = (src_dir / "mobile.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
        for command in ("mobile_adb", "mobile_screencap", "mobile_sdk", "mobile_emulator_start", "mobile_emulator_status", "mobile_helper_push", "mobile_xcode", "mobile_simctl", "mobile_sim_screenshot", "mobile_sim_crashes", "mobile_push_image"):
            self.assertIn(f"pub async fn {command}(", mobile_src, f"mobile.rs 缺命令 {command}")
            self.assertIn(f"mobile::{command}", lib_src, f"lib.rs 未注册 {command}")
        catalog_mobile = catalog["mobile"]["parameters"]["properties"]
        for action in ("devices", "boot", "install", "launch", "screenshot", "tap", "swipe", "type", "key", "logs", "open_url", "shutdown", "batch", "album", "pull", "forward"):
            self.assertIn(action, catalog_mobile["action"]["enum"], f"mobile schema 缺动作 {action}")
        for key in ("remote_path", "dest_name", "port", "remote_port", "reverse", "clear", "reset"):
            self.assertIn(key, catalog_mobile, f"mobile schema 缺参数 {key}")
        for port_key in ("port", "remote_port"):
            self.assertEqual(catalog_mobile[port_key].get("minimum"), 1024, f"mobile.{port_key} 缺 minimum=1024")
            self.assertEqual(catalog_mobile[port_key].get("maximum"), 65535, f"mobile.{port_key} 缺 maximum=65535")

    def test_voice_style_prompt_does_not_suppress_markdown(self) -> None:
        """纯源码 voiceStylePrompt 承接旧语气补丁的契约：语气风格不得压制 Markdown 分层排版。"""
        prompt_ts = PRODUCT / "app" / "src-next" / "features" / "chat" / "markdown" / "voiceStylePrompt.ts"
        prompt_src = prompt_ts.read_text(encoding="utf-8")
        forbidden = (
            "no markdown headings",
            "no **bold**",
            "no numbered sections",
            "paragraphs of talk",
            "this wins",
        )
        # 旧补丁的核心事故是 natural/playful 注入了这些压制短语；检测清单本身也必须保留。
        forbidden_m = re.search(
            r"FORBIDDEN_VOICE_SUPPRESSION_PHRASES\s*=\s*\[(.*?)\]", prompt_src, re.S
        )
        self.assertIsNotNone(forbidden_m, "FORBIDDEN_VOICE_SUPPRESSION_PHRASES missing")
        for phrase in forbidden:
            self.assertIn(phrase, forbidden_m.group(1), f"suppression detector lost {phrase!r}")

        prompts_m = re.search(
            r"const VOICE_STYLE_PROMPTS[^=]*=\s*\{(.*?)\n\};", prompt_src, re.S
        )
        self.assertIsNotNone(prompts_m, "VOICE_STYLE_PROMPTS table missing")
        prompts_body = prompts_m.group(1)
        lowered = prompts_body.lower()
        for phrase in forbidden:
            self.assertNotIn(phrase, lowered, f"voice style prompt suppresses Markdown: {phrase!r}")
        natural = re.search(r"natural:\s*'([^']*)'", prompts_body, re.S)
        playful = re.search(r"playful:\s*'([^']*)'", prompts_body, re.S)
        self.assertIsNotNone(natural, "natural voice prompt missing")
        self.assertIsNotNone(playful, "playful voice prompt missing")
        for label, match in (("natural", natural), ("playful", playful)):
            self.assertIn(
                "Markdown layering contract",
                match.group(1),
                f"{label} prompt lost the Markdown layering contract",
            )


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(CrossLayerContractTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

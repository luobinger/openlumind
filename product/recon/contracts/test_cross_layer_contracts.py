#!/usr/bin/env python3
"""Cross-layer contract parity gates (Frontend <-> Rust Shell <-> Local Brain Gateway).

Why this exists:
  Single-layer unit tests repeatedly stayed green while cross-layer seams broke silently:
    1. Header seam: frontend emitted `x-ide-loadable` and gateway consumed it, while
       Rust `ai.rs::with_ide_headers` dropped it.
    2. Custom-model field seam: frontend `nn()` allowed `context` and `price` and
       `qt()` parsed 9 upstream context fields, while `ol_model_discovery.js` dropped
       `contexts`, `ol_model_store.js` dropped `context`/`price`, and `models.py`
       fabricated `reportedContext: 200000` (short-circuiting frontend `Kt()` sliders).
    3. Tool-consumer seam: converging the default catalog from 144 -> 87 (`tools_01431.json`)
       left `prompt_graph.json` tail triggers and `call_command()` matching only legacy
       tool names (`run_cmd`/`git_commit`/`web_search`), skipping `bash`/`git`/`lookup`/`live`.

  This test runs in `product/recon/run_offline.sh` both in CI (source-only) and locally
  (adding live checks against `product/app/dist/assets/*.js` when present).
"""
from __future__ import annotations

import copy
import glob
import json
import os
import pathlib
import re
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent
PRODUCT = HERE.parents[1]
AI_RS = PRODUCT / "app" / "src-tauri" / "src" / "ai.rs"
BRAIN_PY = PRODUCT / "local_brain_gateway" / "brain.py"
MODELS_PY = PRODUCT / "local_brain_gateway" / "models.py"
PROMPT_GRAPH_JSON = PRODUCT / "server" / "prompts" / "prompt_graph.json"
PROMPT_MODULES_RS = PRODUCT / "server" / "src" / "prompt_modules.rs"
PROMPT_GRAPH_V3_PY = PRODUCT / "local_brain_gateway" / "prompt_graph_v3.py"
TOOLS_01431_JSON = PRODUCT / "server" / "prompts" / "tools_01431.json"
MODEL_STORE_JS = PRODUCT / "release" / "frontend" / "ol_model_store.js"
MODEL_DISCOVERY_JS = PRODUCT / "release" / "frontend" / "ol_model_discovery.js"
DIST = pathlib.Path(os.environ.get("OPENLUMIND_DIST") or (PRODUCT / "app" / "dist"))

sys.path.insert(0, str(PRODUCT / "local_brain_gateway"))
sys.path.insert(0, str(PRODUCT / "release" / "frontend"))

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

REQUIRED_MODEL_USER_FIELDS = ("context", "reportedContext", "price", "upstreamBase", "upstreamModel")
REQUIRED_MODEL_CLEARABLE_FIELDS = ("reportedContext", "context", "price")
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
    "research": ("lookup",),
    "research_isolation": ("lookup",),
    "research_local": ("live",),
    "research_realtime": ("live",),
}


def extract_rust_relayed_headers(ai_rs_text: str) -> set[str]:
    return set(re.findall(r'header\("(x-ide-[a-z0-9-]+)"', ai_rs_text))


def extract_gateway_consumed_headers(brain_py_text: str) -> set[str]:
    return set(re.findall(r'headers\.get\("(x-ide-[a-z0-9-]+)"', brain_py_text))


def extract_dist_ide_headers(dist_dir: pathlib.Path) -> set[str]:
    import patch_brand_table  # noqa: E402

    assets = dist_dir / "assets"
    found: set[str] = set()
    alph = set(patch_brand_table.ALPHA)
    for path_str in sorted(glob.glob(str(assets / "main-*.js"))):
        text = pathlib.Path(path_str).read_text(encoding="utf-8", errors="ignore")
        found.update(re.findall(r"""['"`](x-ide-[a-z0-9-]+)['"`]""", text))
        for tok in re.finditer(r"'([^'\\]{8,120})'", text):
            raw = tok.group(1)
            if not all(c in alph for c in raw):
                continue
            try:
                dec = patch_brand_table.decode(raw)
            except Exception:
                continue
            if dec.startswith("x-ide-") and re.fullmatch(r"x-ide-[a-z0-9-]+", dec):
                found.add(dec)
    return found


def find_header_gaps(
    gateway_headers: set[str],
    rust_headers: set[str],
    dist_headers: set[str] | None = None,
) -> tuple[list[str], list[str], list[str]]:
    missing_in_rust = sorted((gateway_headers - rust_headers) - set(LEGACY_OR_UNUSED_GATEWAY_HEADERS))
    stale_exceptions = sorted(set(LEGACY_OR_UNUSED_GATEWAY_HEADERS) & rust_headers)
    missing_three_way = (
        sorted((dist_headers & gateway_headers) - rust_headers)
        if dist_headers is not None
        else []
    )
    return missing_in_rust, stale_exceptions, missing_three_way


def extract_store_field_sets(store_js_text: str) -> tuple[set[str], set[str], set[str]]:
    safe_m = re.search(r"function\s+safe\(it\)\s*\{(.*?)\n\s*\}", store_js_text, re.S)
    assert safe_m, "safe(it) not found in ol_model_store.js"
    safe_fields = set(re.findall(r"'([A-Za-z][A-Za-z0-9_]*)'", safe_m.group(1)))

    clear_m = re.search(r"\[([^\]]+)\]\.forEach\(function\s*\(k\)\s*\{[^}]*payload\[k\]\s*=\s*null", store_js_text, re.S)
    clear_fields = set(re.findall(r"'([A-Za-z][A-Za-z0-9_]*)'", clear_m.group(1))) if clear_m else set()

    changed_m = re.search(r"var\s+changed\s*=(.*?);\s*\n", store_js_text, re.S)
    changed_fields = set(re.findall(r"'([A-Za-z][A-Za-z0-9_]*)'", changed_m.group(1))) if changed_m else set()
    return safe_fields, clear_fields, changed_fields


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
    def test_header_contract_rust_gateway_and_dist(self) -> None:
        rust_headers = extract_rust_relayed_headers(AI_RS.read_text(encoding="utf-8"))
        gateway_headers = extract_gateway_consumed_headers(BRAIN_PY.read_text(encoding="utf-8"))
        dist_headers = extract_dist_ide_headers(DIST) if (DIST / "assets").is_dir() else None

        missing, stale, three_way = find_header_gaps(gateway_headers, rust_headers, dist_headers)
        self.assertEqual(missing, [], f"gateway consumes x-ide-* header(s) dropped by ai.rs: {missing}")
        self.assertEqual(stale, [], f"remove already-relayed header(s) from LEGACY_OR_UNUSED_GATEWAY_HEADERS: {stale}")
        self.assertEqual(three_way, [], f"frontend+gateway share header(s) missing from ai.rs: {three_way}")
        self.assertIn("x-ide-loadable", rust_headers)
        if dist_headers is not None:
            self.assertIn("x-ide-loadable", dist_headers)

        # Mutation self-test: dropping a relayed header must turn the gate red.
        for critical in ("x-ide-loadable", "x-ide-semantic-profile", "x-ide-tools"):
            m_miss, _, m_3way = find_header_gaps(gateway_headers, rust_headers - {critical}, dist_headers)
            self.assertIn(critical, m_miss, f"mutation dropping {critical} survived source check")
            if dist_headers is not None:
                self.assertIn(critical, m_3way, f"mutation dropping {critical} survived 3-way dist check")

    def test_custom_model_field_contract_across_layers(self) -> None:
        store_text = MODEL_STORE_JS.read_text(encoding="utf-8")
        safe_fields, clear_fields, changed_fields = extract_store_field_sets(store_text)
        for field in REQUIRED_MODEL_USER_FIELDS:
            self.assertIn(field, safe_fields, f"ol_model_store.safe() missing {field}")
            self.assertIn(field, changed_fields, f"ol_model_store.run() changed-diff missing {field}")
        for field in REQUIRED_MODEL_CLEARABLE_FIELDS:
            self.assertIn(field, clear_fields, f"ol_model_store.run() clear-to-null missing {field}")

        # Mutation self-test: dropping `context` or `price` from safe() must be caught.
        mutated_store = store_text.replace("'price', ", "")
        m_safe, _, _ = extract_store_field_sets(mutated_store)
        self.assertNotIn("price", m_safe)

        disc_text = MODEL_DISCOVERY_JS.read_text(encoding="utf-8")
        for key in REQUIRED_DISCOVERY_CONTEXT_KEYS:
            self.assertIn(key, disc_text, f"ol_model_discovery.js missing upstream context key {key}")
        self.assertIn("contexts", disc_text)

        # When dist is present, verify parity with shipped package-*.js native whitelists `nn()` & `qt()`.
        if (DIST / "assets").is_dir():
            pkg_files = sorted(glob.glob(str(DIST / "assets" / "package-*.js")))
            self.assertTrue(pkg_files, "expected package-*.js in dist/assets")
            pkg_text = pathlib.Path(pkg_files[0]).read_text(encoding="utf-8", errors="ignore")
            self.assertIn("t.context=", pkg_text)
            self.assertIn("t.reportedContext=", pkg_text)
            self.assertIn("t.price=", pkg_text)
            for key in REQUIRED_DISCOVERY_CONTEXT_KEYS:
                self.assertIn(key, pkg_text, f"upstream package chunk changed context key {key}")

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


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(CrossLayerContractTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

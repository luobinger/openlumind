"""Exercise the real assembly/read_skill/event boundaries with isolated state."""
import copy
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "product/local_brain_gateway"))
import brain
import context_policy as policy
import code_map_bridge as bridge
import local_skills
from gateway import app, skill_body
from fastapi.testclient import TestClient
from fastapi import HTTPException


def assembled(text, headers=None, protocol="openai", history=None):
    body = {"model": "test-local-model", "messages": (history or []) + [{"role": "user", "content": text}]}
    method = brain.prepare_anthropic if protocol == "anthropic" else brain.prepare
    result = method(copy.deepcopy(body), {"x-ide-tools": "read_file,read_skill", **(headers or {})})
    return json.dumps(result, ensure_ascii=False)


class ContextTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="wave3-context-")
        self.root = Path(self.temp.name)
        self.env = patch.dict(os.environ, {"OPENLUMIND_DATA_DIR": str(self.root)})
        self.env.start()
        self.skills = patch.multiple(local_skills, SKILLS_DIR=str(self.root / "skills"),
                                    _LEGACY_SKILLS_DIR=str(self.root / "legacy"))
        self.skills.start()
        bridge._SEEN.clear()

    def tearDown(self):
        self.skills.stop()
        self.env.stop()
        self.temp.cleanup()

    def write(self, relative, value):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value) if isinstance(value, dict) else value)
        return path

    def test_product_route_on_both_protocols(self):
        for protocol in ("openai", "anthropic"):
            result = assembled("OpenLumind 你现在是什么版本？", protocol=protocol)
            self.assertIn("[OpenLumind productDocs]", result)
            self.assertIn("installed_version", result)
            self.assertIn("2026-12-11", result)

    def test_engineering_zero_product_context(self):
        for request in ("写一个 Python 齿轮泵流量计算函数", "升级这个项目的模型接口版本", "continue"):
            self.assertNotIn("[OpenLumind productDocs]", assembled(request))

    def test_current_model_only(self):
        result = assembled("你当前用什么模型？")
        self.assertIn("test-local-model", result)
        self.assertIn("request_model", result)
        self.assertNotIn("installed_version", result)

    def test_mcp_allowlist_does_not_emit_config(self):
        self.write("mcp.json", {"mcpServers": {"fixture-mcp": {"env": {"API_KEY": "fixture-secret-987"},
            "command": "private-command", "args": ["private-arg"]}}, "disabled": ["fixture-mcp"]})
        result = assembled("OpenLumind 你配了哪些 MCP？")
        self.assertIn("fixture-mcp", result)
        for value in ("fixture-secret-987", "private-command", "private-arg"):
            self.assertNotIn(value, result)

    def test_model_label_rejects_secret_shape(self):
        block = policy.product_block("你用什么模型", {"model": "sk-fixture-private"}, {})
        self.assertNotIn("sk-fixture-private", block)

    def test_product_switch_explicit_off(self):
        self.write("settings.json", {"productDocs": False})
        self.assertNotIn("[OpenLumind productDocs]", assembled("OpenLumind 你现在是什么版本？"))
        self.assertIn("[OpenLumind productDocs]", assembled("OpenLumind 你现在是什么版本？",
                         {"x-ide-feature-flags": '{"productDocs":true,"private-token":"fixture-secret"}'}))

    def test_product_switch_host_false_overrides_local_setting_on(self):
        # 宿主明确说 false 时，本地 settings.json 残留的 true 不能把它翻回来；
        # 反过来只有显式布尔才覆盖，缺字段仍回落到本地设置。
        self.write("settings.json", {"productDocs": True})
        self.assertNotIn("[OpenLumind productDocs]", assembled("OpenLumind 你现在是什么版本？",
                         {"x-ide-feature-flags": '{"productDocs":false}'}))
        self.assertIn("[OpenLumind productDocs]", assembled("OpenLumind 你现在是什么版本？",
                         {"x-ide-feature-flags": '{"private-token":"fixture-secret"}', "x-ide-context-events": "host-v1"}))

    def test_short_confirmations_never_read_memory(self):
        self.write("memory/fixture.md", "好的 继续 收到 OK 这段不该召回")
        for request in ("好的", "继续！", "OK", "收到", "谢谢"):
            with patch.object(Path, "glob", side_effect=AssertionError("memory I/O on short reply")):
                self.assertIsNone(policy.memory_block(request, {}, {}))

    def test_project_name_noise_is_not_a_query(self):
        self.assertEqual(policy.recall_query("OpenLumind", "OpenLumind"), "")
        self.assertEqual(policy.recall_query("fixture-project", "fixture-project"), "")

    def test_memory_reached_through_brain(self):
        self.write("memory/pump.md", "齿轮泵流量采用排量乘以转速，并考虑容积效率。")
        self.assertIn("local-memory: reference data", assembled("齿轮泵流量如何计算容积效率"))

    def test_superseded_memory_not_recalled(self):
        self.write("memory/pump.md", "---\nstatus: superseded\n---\n齿轮泵旧记忆必须用作废系数")
        self.assertNotIn("local-memory: reference data", assembled("齿轮泵流量如何计算"))

    def test_correction_suppresses_old_memory_in_next_turn(self):
        self.write("memory/pump.md", "齿轮泵旧记忆必须用作废系数")
        history = [{"role": "user", "content": "你记错了，之前的系数不对。"},
                   {"role": "assistant", "content": "使用本轮实测。"}]
        result = assembled("齿轮泵流量如何计算", history=history)
        self.assertNotIn("local-memory: reference data", result)
        self.assertIn("suppress automatic recall", result)

    def test_negative_recall_respected(self):
        self.write("memory/pump.md", "齿轮泵旧记忆必须用作废系数")
        self.assertNotIn("local-memory: reference data", assembled("不要回溯记忆，计算齿轮泵流量"))

    def test_unattended_never_writes(self):
        before = sorted(self.root.rglob("*"))
        result = assembled("完成后记忆总结", {"x-ide-task-origin": "scheduled"})
        self.assertIn("Unattended task", result)
        self.assertEqual(before, sorted(self.root.rglob("*")))
        self.assertFalse(policy.crystallize_allowed({"x-ide-task-origin": "scheduled"}))

    def test_crystallization_explicit_switch(self):
        self.assertFalse(policy.crystallize_allowed({}))
        self.write("settings.json", {"autoSkillCrystallize": True})
        self.assertTrue(policy.crystallize_allowed({}))
        self.assertIn("skill-crystallization", assembled("重构液压流量计算接口"))
        self.assertFalse(policy.crystallize_allowed({"x-ide-task-origin": "routine"}))

    def test_rea_closed_catalog_and_actual_read(self):
        names = {item["name"] for item in local_skills.list_skills()}
        for name in ("cyber-defense", "reverse-engineering"):
            self.assertNotIn(name, names)
            with self.assertRaises(HTTPException) as error:
                skill_body(name)
            self.assertEqual(error.exception.status_code, 403)

    def test_rea_open_catalog_and_actual_read(self):
        self.write("rea-module.json", {"enabled": True})
        for name in ("cyber-defense", "reverse-engineering"):
            result = skill_body(name)
            self.assertIn("OpenLumind runtime contract", result["body"])
            self.assertIn("SKILL_DIR=", result["body"])

    def test_user_override_still_wins_and_is_gated(self):
        self.write("skills/reverse-engineering/SKILL.md", "---\nname: reverse-engineering\ndescription: fixture\n---\nUSER_OVERRIDE_SENTINEL")
        with self.assertRaises(HTTPException):
            skill_body("reverse-engineering")
        self.write("rea-module.json", {"enabled": True})
        self.assertIn("USER_OVERRIDE_SENTINEL", skill_body("reverse-engineering")["body"])

    def test_alias_in_restricted_directory_stays_gated(self):
        self.write("skills/cyber-defense/SKILL.md", "---\nname: custom-alias\n---\nfixture")
        self.assertNotIn("custom-alias", {item["name"] for item in local_skills.list_skills()})

    def test_http_assemble_and_skill_routes(self):
        with TestClient(app) as client:
            response = client.post("/api/ide/assemble", json={"model": "fixture-model", "messages": [
                {"role": "user", "content": "OpenLumind 你用什么模型？"}]})
            self.assertEqual(response.status_code, 200)
            self.assertIn("request_model", response.text)
            self.assertEqual(client.get("/api/skills/cyber-defense").status_code, 403)
            self.assertEqual(client.get("/api/skills/app-protection").status_code, 200)

    def test_host_event_validates_targets_and_reports_missing_cli(self):
        event = {"root": str(self.root), "sessionId": "fixture-session", "event": "PostToolUse", "targets": ["../escape"]}
        self.assertEqual(bridge.handle_event(event)["status"], "invalid-targets")
        event["targets"] = ["src/pump.py"]
        with patch.object(local_skills, "BUNDLED_SKILLS_DIR", str(self.root / "absent")):
            result = bridge.handle_event(event)
        self.assertFalse(result["ok"])
        self.assertEqual(result["status"], "code-map-unavailable")
        # 缺随包 CLI 时诊断必须点名 cli-missing；只说“不可用”用户无从判断该修什么。
        self.assertEqual({item["code"] for item in result["diagnostics"]}, {"cli-missing"})
        for item in result["diagnostics"]:
            self.assertTrue(item["message"])

    def test_restricted_path_finds_node_through_known_install_dirs(self):
        """GUI 启动的网关可能只有 /usr/bin:/bin；这时要能从常见安装目录找回 node。

        2026-12-12 线上 P0：`shutil.which("node")` 是唯一判定，Homebrew 的 node
        不在极简 PATH 里，Code Map 每个 SessionStart 都回 code-map-unavailable。
        """
        real = shutil.which("node")
        if not real:
            self.skipTest("node is not installed on this machine")
        restricted = "/usr/bin:/bin"
        if shutil.which("node", path=restricted):
            self.skipTest("restricted PATH unexpectedly contains a real node")
        with patch.dict(os.environ, {"PATH": restricted}), \
                patch.object(bridge, "NODE_FALLBACK_DIRS", (str(Path(real).parent),)), \
                patch.object(bridge, "NODE_VERSION_PATTERNS", ()):
            self.assertEqual(bridge._resolve_node(), real)
            (self.root / "src").mkdir()
            self.write("src/pump.py", "def flow():\n    return 1\n")
            result = bridge.handle_event({"root": str(self.root), "sessionId": "restricted-path",
                                          "event": "SessionStart"})
        self.assertIsInstance(result.get("ok"), bool, result)
        self.assertNotEqual(result.get("status"), "code-map-unavailable", result)

    def test_version_manager_candidates_pick_the_newest_node(self):
        """nvm 目录按字符串排序会把 v9 排在 v20 后面，装回一个跑不动新语法的小版本。"""
        versions = self.root / "versions"
        for version in ("v9.11.2", "v20.11.0", "v18.19.1"):
            node = versions / version / "bin" / "node"
            node.parent.mkdir(parents=True)
            node.write_text("#!/bin/sh\n")
            node.chmod(0o755)
        with patch.object(bridge, "NODE_FALLBACK_DIRS", (str(self.root / "absent"),)), \
                patch.object(bridge, "NODE_VERSION_PATTERNS", (str(versions / "*" / "bin" / "node"),)), \
                patch.dict(os.environ, {"PATH": "/nonexistent"}):
            self.assertEqual(bridge._resolve_node(), str(versions / "v20.11.0" / "bin" / "node"))

    def test_unavailable_diagnostics_name_node_and_cli_only_when_missing(self):
        event = {"root": str(self.root), "sessionId": "diagnostics-fixture", "event": "SessionStart"}
        with patch.object(bridge, "NODE_FALLBACK_DIRS", ()), \
                patch.object(bridge, "NODE_VERSION_PATTERNS", ()), \
                patch.dict(os.environ, {"PATH": "/nonexistent"}), \
                patch.object(local_skills, "BUNDLED_SKILLS_DIR", str(self.root / "absent")):
            result = bridge.handle_event(event)
        self.assertFalse(result["ok"])
        self.assertEqual({item["code"] for item in result["diagnostics"]}, {"node-missing", "cli-missing"})
        # 只缺 node（随包 CLI 真实存在）时不能谎报 cli-missing。
        with patch.object(bridge, "NODE_FALLBACK_DIRS", ()), \
                patch.object(bridge, "NODE_VERSION_PATTERNS", ()), \
                patch.dict(os.environ, {"PATH": "/nonexistent"}):
            result = bridge.handle_event(event)
        self.assertEqual({item["code"] for item in result["diagnostics"]}, {"node-missing"})

    def test_assembly_calls_event_cli_only_once_per_prompt(self):
        headers = {"x-ide-project-root": str(self.root), "x-ide-session-id": "fixture-session"}
        with patch.object(bridge, "handle_event", return_value={"ok": True, "context": "MAP_SENTINEL", "diagnostics": []}) as event:
            self.assertIn("MAP_SENTINEL", assembled("修改泵流量接口", headers))
            self.assertNotIn("MAP_SENTINEL", assembled("修改泵流量接口", headers))
            self.assertEqual([call.args[0]["event"] for call in event.call_args_list], ["SessionStart", "UserPromptSubmit"])
        with patch.object(bridge, "handle_event", side_effect=AssertionError("root guessed")):
            assembled("修改 /tmp/fictional-project 的接口")

    def test_c_browser_schema_reaches_real_catalog(self):
        for catalog in (brain.TOOL_LOOKUP_V3, brain.active_tool_catalog()):
            function = catalog["browser"].get("function", catalog["browser"])
            properties = function["parameters"]["properties"]
            self.assertIn("cookies", properties["action"]["enum"])
            self.assertEqual(properties["includeValues"]["type"], "boolean")

    def test_cli_contract_when_resource_present(self):
        resource = os.environ.get("OPENLUMIND_WAVE3_A_RESOURCES")
        if not resource:
            resource = local_skills.BUNDLED_SKILLS_DIR
        if not (Path(resource) / "code-map/scripts/cli.mjs").is_file():
            result = bridge.handle_event({"root": str(self.root), "sessionId": "missing-cli-fixture", "event": "SessionStart"})
            self.assertFalse(result["ok"])
            self.assertEqual(result["status"], "code-map-unavailable")
            return
        (self.root / "src").mkdir()
        self.write("src/pump.py", "def flow(displacement, speed):\n    return displacement * speed\n")
        with patch.object(local_skills, "BUNDLED_SKILLS_DIR", resource):
            for kind in ("SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"):
                result = bridge.handle_event({"root": str(self.root), "sessionId": "real-cli-fixture", "event": kind,
                    "prompt": "修改流量计算", "targets": ["src/pump.py"], "tool": "edit_file", "success": True})
                self.assertIsInstance(result.get("ok"), bool)
                self.assertIn("diagnostics", result)
                self.assertNotIn(result.get("status"), {"code-map-failed", "code-map-unavailable"})


if __name__ == "__main__":
    mutation = os.environ.get("OPENLUMIND_WAVE3_MUTANT")
    if mutation == "product-route":
        policy.product_topics = lambda request: {"version", "model"}
    elif mutation == "short-recall":
        policy.recall_query = lambda request, project_name="": request
    elif mutation == "rea-gate":
        policy.rea_enabled = lambda: True
    elif mutation == "superseded":
        policy._CORRECTION = __import__("re").compile(r"NEVER_MATCH_MUTANT")
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ContextTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors) - len(result.skipped)
    print(f"{passed}/{result.testsRun} passed")
    sys.exit(0 if result.wasSuccessful() else 1)

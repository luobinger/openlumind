"""发布入口必须拒绝缺损资源；通过实际启动脚本而非只测校验函数。"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

PRODUCT = Path(__file__).resolve().parents[2]
ENTRY = Path(os.environ.get("BRAIN_ENTRY_UNDER_TEST", PRODUCT / "local_brain_gateway" / "frozen_entry.py"))
WORK = Path(__file__).resolve().parent / ".build"


class ResourceStartupTests(unittest.TestCase):
    def setUp(self):
        WORK.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=WORK)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def start(self, *, missing=None, corrupt=None, bad_manifest=False):
        """把冻结器提供的目录和摘要注入真实入口，其余启动路径原样运行。"""
        files = {"prompts/tools.json": b"[]", "prompts/prompt_graph.json": b"{}",
                 "knowledge/example.md": b"# Knowledge\ntext", "LICENSE": b"MIT",
                 "zh_terms.json": b"[]"}
        hashes = {name: hashlib.sha256(raw).hexdigest() for name, raw in files.items()}
        manifest = json.dumps({"files": hashes, "stats": {"tools": 1}}).encode()
        for name, raw in files.items():
            if name == missing:
                continue
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"corrupt" if name == corrupt else raw)
        (self.root / "resource-manifest.json").write_bytes(b"{}" if bad_manifest else manifest)
        code = "import runpy,sys,types; sys._MEIPASS=sys.argv[1]; "
        code += "sys.modules['resource_pin']=types.SimpleNamespace(MANIFEST_SHA256=sys.argv[2]); "
        code += "entry=sys.argv[3]; sys.argv=[entry,'--check-resources']; runpy.run_path(entry,run_name='__main__')"
        env = dict(os.environ, OPENLUMIND_APPDATA=str(self.root / "appdata"),
                   OPENLUMIND_RUNTIME_TOKEN="resource-test-token-" + "0" * 32)
        return subprocess.run([sys.executable, "-c", code, str(self.root),
                               hashlib.sha256(manifest).hexdigest(), str(ENTRY)],
                              cwd=self.root, env=env, capture_output=True, text=True, timeout=10)

    def test_complete_resources_reach_check_command(self):
        result = self.start()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"tools": 1})

    def test_missing_resource_blocks_startup(self):
        # 曾经 brain._load 吞掉缺文件，/health 仍返回 ok；必须钉住入口调用。
        result = self.start(missing="prompts/tools.json")
        self.assertEqual(result.returncode, 78, result.stderr)
        self.assertIn("missing resource: prompts/tools.json", result.stderr)

    def test_corrupt_resource_blocks_startup(self):
        result = self.start(corrupt="knowledge/example.md")
        self.assertEqual(result.returncode, 78, result.stderr)
        self.assertIn("corrupt resource: knowledge/example.md", result.stderr)

    def test_modified_manifest_blocks_startup(self):
        result = self.start(bad_manifest=True)
        self.assertEqual(result.returncode, 78, result.stderr)
        self.assertIn("corrupt resource: resource-manifest.json", result.stderr)

    def test_build_rejects_missing_prompt_before_freezing(self):
        (self.root / "LICENSE").write_text("MIT")
        result = subprocess.run([sys.executable, str(PRODUCT / "scripts" / "build_brain.py"),
                                 "--resource-root", str(self.root), "--prepare-only"],
                                capture_output=True, text=True, timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("missing required resources:", result.stderr)
        self.assertIn("prompts/tools.json", result.stderr)


    def test_collect_resources_carries_authoritative_knowledge(self):
        # 冻结包和 docker 运行时必须同一套知识口径。collect_resources 曾只从 0908/legacy
        # 取知识，导致自包含 App 检索不到 server/knowledge 里的 mrdayone/office。这里钉住
        # 「随包 knowledge/ 来自 product/server/knowledge 的 26 域」。
        import importlib.util
        spec = importlib.util.spec_from_file_location("build_brain", PRODUCT / "scripts" / "build_brain.py")
        bb = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(bb)
        files = bb.collect_resources(None)
        kml = [n for n in files if n.startswith("knowledge/")]
        doms = {n.split("/")[1] for n in kml if n.count("/") >= 2}
        self.assertIn("mrdayone", doms)
        self.assertIn("office-ppt", doms)
        self.assertGreaterEqual(len(kml), 190)


if __name__ == "__main__":
    unittest.main()

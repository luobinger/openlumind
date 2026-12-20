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
        # 冻结包和 docker 运行时必须同一套知识口径。build_brain._authoritative_knowledge
        # 会把权威语料中的手册域和设计域分别映射为 openlumind 与 openlumind-design，
        # 同时完整携带其余域（含 office 三域）。这里验证：映射后字节与原件一致、
        # 域集合完整无漏、篇数达标，且 KnowledgeIndex 的动态域识别/排除/显式检索均可到达。
        import importlib.util
        import runpy
        spec = importlib.util.spec_from_file_location("build_brain", PRODUCT / "scripts" / "build_brain.py")
        bb = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(bb)
        files = bb.collect_resources(None)
        kml = [n for n in files if n.startswith("knowledge/")]
        doms = {n.split("/")[1] for n in kml if n.count("/") >= 2}

        src_root = PRODUCT / "server" / "knowledge"
        expected_files = {}
        expected_doms = set()
        mapped_sources = {}
        for src_path in sorted(src_root.rglob("*.md")):
            rel_parts = list(src_path.relative_to(src_root).parts)
            orig_dom = rel_parts[0]
            if (src_root / orig_dom / "enterprise-standard.md").is_file():
                target_dom = "openlumind-design"
                mapped_sources[target_dom] = orig_dom
                rel_parts[0] = target_dom
            elif (src_root / orig_dom / "agent-modes.zh.md").is_file():
                target_dom = "openlumind"
                mapped_sources[target_dom] = orig_dom
                rel_parts[0] = target_dom
            expected_doms.add(rel_parts[0])
            expected_files["knowledge/" + "/".join(rel_parts)] = src_path.read_bytes()

        self.assertEqual(set(mapped_sources.keys()), {"openlumind", "openlumind-design"})
        self.assertEqual(doms, expected_doms)
        self.assertEqual(len(doms), 26)
        self.assertIn("openlumind", doms)
        self.assertIn("openlumind-design", doms)
        self.assertIn("office-ppt", doms)
        self.assertIn("office-excel", doms)
        self.assertIn("office-word", doms)
        self.assertGreaterEqual(len(kml), 190)
        self.assertEqual(sorted(kml), sorted(expected_files.keys()))
        for key, raw in expected_files.items():
            self.assertEqual(files[key], raw, f"mapped knowledge content mismatch: {key}")
        for orig_dom in mapped_sources.values():
            if orig_dom not in ("openlumind", "openlumind-design"):
                self.assertNotIn(orig_dom, doms)

        knowledge_mod = runpy.run_path(str(PRODUCT / "local_brain_gateway" / "knowledge.py"))
        kdir = self.root / "knowledge"
        for key in kml:
            dest = self.root / key
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(files[key])
        idx = knowledge_mod["KnowledgeIndex"](kdir)
        self.assertEqual(idx.manual_dom, "openlumind")
        self.assertEqual(idx.design_dom, "openlumind-design")
        self.assertEqual(set(idx.domains), expected_doms)
        for excluded_dom in ("openlumind", "openlumind-design", "office-ppt", "office-excel", "office-word"):
            self.assertIn(excluded_dom, idx.auto_exclude)
        for dom, query in (
            ("openlumind", "agent modes"),
            ("openlumind-design", "enterprise standard palette"),
            ("office-ppt", "PPT 模板"),
            ("office-excel", "Excel 图表"),
            ("office-word", "Word 模板"),
        ):
            hits = idx.search(query, domain=dom, top_k=2)
            self.assertTrue(hits, f"expected hits for domain={dom!r} query={query!r}")
            self.assertTrue(all(h["domain"] == dom for h in hits))

    def test_relative_traversal_in_manifest_is_rejected(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("frozen_entry", PRODUCT / "local_brain_gateway" / "frozen_entry.py")
        fe = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fe)
        escape = self.root.parent / "escape.txt"
        escape.write_bytes(b"secret")
        self.addCleanup(lambda: escape.unlink(missing_ok=True))
        files = {"prompts/tools.json": b"[]", "prompts/prompt_graph.json": b"{}",
                 "knowledge/example.md": b"# K\ntext", "LICENSE": b"MIT", "zh_terms.json": b"[]"}
        hashes = {name: hashlib.sha256(raw).hexdigest() for name, raw in files.items()}
        hashes["../escape.txt"] = hashlib.sha256(b"secret").hexdigest()
        for name, raw in files.items():
            p = self.root / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(raw)
        manifest = json.dumps({"files": hashes, "stats": {"tools": 1}}).encode()
        (self.root / "resource-manifest.json").write_bytes(manifest)
        with self.assertRaises(fe.ResourceError) as ctx:
            fe.validate_resources(self.root, hashlib.sha256(manifest).hexdigest())
        self.assertIn("invalid resource path", str(ctx.exception))

    def test_manifest_tracks_v3_tools_and_bundled_skills(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("build_brain", PRODUCT / "scripts" / "build_brain.py")
        bb = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(bb)
        files = bb.collect_resources(None)
        bb.validate_inputs(files)
        manifest = json.loads(bb.make_manifest(files))
        self.assertEqual(manifest["stats"]["tools"], 92)
        self.assertEqual(manifest["stats"]["tools_legacy_v3"], 144)
        self.assertEqual(manifest["stats"]["tools_v2"], 142)
        self.assertGreaterEqual(manifest["stats"]["bundled_skills"], 60)
        # Code Map 事件依赖随包 CLI；真源缺了它，网关每个 SessionStart 都只能回
        # code-map-unavailable。打包必须带上这个文件，缺了要在构建期报错。
        self.assertIn("bundled_skills/code-map/scripts/cli.mjs", files)
        broken_cli = dict(files)
        broken_cli.pop("bundled_skills/code-map/scripts/cli.mjs")
        with self.assertRaisesRegex(ValueError, "code-map CLI"):
            bb.validate_inputs(broken_cli)
        # Missing v3 graph module must fail validation
        broken = dict(files)
        broken.pop("prompts_v3/agent_core.txt", None)
        with self.assertRaises(ValueError):
            bb.validate_inputs(broken)


class FreezeCacheTests(unittest.TestCase):
    """测冻结入口的真实分支；只替换昂贵的外部 freezer、签名工具与系统依赖目录。"""
    def setUp(self):
        import runpy
        from unittest.mock import patch
        WORK.mkdir(parents=True, exist_ok=True)
        self.tmp = tempfile.TemporaryDirectory(dir=WORK)
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.bb = runpy.run_path(str(PRODUCT / 'scripts/build_brain.py'))['freeze'].__globals__
        self.dep = self.root / 'installed-hook.py'
        self.dep.write_text('1')
        self.bb.update(WORK=self.root, OUTPUT=self.root, PRODUCT=self.root,
                       GATEWAY=self.root / 'local_brain_gateway',
                       toolchain_inputs=lambda: {'hook': self.dep.read_text()})
        self.files = {'prompts/p.txt': b'prompt'}
        self.sources = ['local_brain_gateway/frozen_entry.py', 'recon/mse/mse_envelope.py',
                        'recon/protocol/protocol_wire.py', 'scripts/brain.spec',
                        'scripts/brain-build-requirements.txt']
        for name in self.sources:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('one')
        self.binary = self.root / self.bb['NAME']
        self.calls = []
        def run(argv, **opts):
            if 'PyInstaller' in argv:
                self.calls.append('freeze')
                self.binary.write_bytes(b'good binary')
                self.binary.chmod(0o755)
            else:
                self.calls.append(Path(argv[0]).name)
        proc = patch.object(subprocess, 'run', side_effect=run)
        proc.start()
        self.addCleanup(proc.stop)

    def build(self):
        self.calls.clear()
        manifest = json.dumps({k: hashlib.sha256(v).hexdigest() for k, v in self.files.items()}).encode()
        self.bb['freeze'](self.files, manifest)
        return self.calls.copy()

    def test_unchanged_skips_only_freezer(self):
        self.assertEqual(self.build(), ['freeze', 'file', 'codesign'])
        self.assertEqual(self.build(), ['file', 'codesign'])

    def test_modified_output_rebuilds_even_with_valid_inputs(self):
        self.build()
        self.binary.write_bytes(b'evil binary')  # 同长度；大小/时间不能代替内容。
        self.assertEqual(self.build(), ['freeze', 'file', 'codesign'])

    def test_resource_source_recipe_and_dependency_changes_rebuild(self):
        self.build()
        for path in [self.root / name for name in self.sources] + [self.dep]:
            with self.subTest(path=path):
                path.write_text('two')
                self.assertIn('freeze', self.build())
        self.files['prompts/p.txt'] = b'changed'
        self.assertIn('freeze', self.build())

    def test_malformed_receipt_and_untracked_toolchain_never_skip(self):
        self.build()
        (self.root / 'freeze-receipt.json').write_text('{')
        self.assertIn('freeze', self.build())
        self.bb['toolchain_inputs'] = lambda: None
        self.assertIn('freeze', self.build())
        self.assertIn('freeze', self.build())


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = res.testsRun - len(res.failures) - len(res.errors)
    print(f"{passed}/{res.testsRun} passed")
    raise SystemExit(0 if res.wasSuccessful() else 1)

"""Isolated tests for OpenLumind Next standalone local gateway resources & build."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

GATEWAY = Path(__file__).resolve().parent
PRODUCT = GATEWAY.parent
REPO_ROOT = PRODUCT.parent
BUILD_NEXT = PRODUCT / "scripts" / "build_brain_next.py"
ENTRY_NEXT = GATEWAY / "frozen_entry_next.py"
ISOLATED_PARENT = PRODUCT / "app" / "target" / "test-next-resources"

# Runtime gateway modules copied into an isolated directory (no legacy_resources/, no server/).
RUNTIME_PY_MODULES = (
    "agent_health.py",
    "agent_policy.py",
    "brain.py",
    "code_map_bridge.py",
    "context_policy.py",
    "frozen_entry_next.py",
    "gateway.py",
    "knowledge.py",
    "local_admin.py",
    "local_api.py",
    "local_skills.py",
    "models.py",
    "mse_server.py",
    "prompt_fallbacks.py",
    "prompt_graph_v3.py",
    "runtime.py",
    "tool_policy.py",
)


def _load_mod(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod


class NextResourceBuilderTests(unittest.TestCase):
    def setUp(self):
        ISOLATED_PARENT.mkdir(parents=True, exist_ok=True)
        self.tmp = tempfile.TemporaryDirectory(dir=ISOLATED_PARENT)
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.bb = _load_mod("build_brain_next_test", BUILD_NEXT)

    def _copy_next_inputs(self) -> tuple[Path, Path, Path]:
        res = self.root / "next_resources"
        skills = self.root / "bundled_skills"
        zh = self.root / "zh_terms.json"
        shutil.copytree(GATEWAY / "next_resources", res)
        shutil.copytree(GATEWAY / "bundled_skills", skills)
        shutil.copy2(GATEWAY / "zh_terms.json", zh)
        return res, skills, zh

    def _refresh_manifest_entry(self, res: Path, rel: str, raw: bytes) -> None:
        mpath = res / "manifest.json"
        manifest = json.loads(mpath.read_text(encoding="utf-8"))
        target = res / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
        entry = {
            "path": rel,
            "sha256": hashlib.sha256(raw).hexdigest(),
            "bytes": len(raw),
            "source": "test-fixture",
            "transform": "authored",
            "category": "test",
            "license_status": "test",
        }
        manifest["files"] = [e for e in manifest["files"] if e["path"] != rel] + [entry]
        mpath.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def test_check_inputs_cli_passes(self):
        result = subprocess.run(
            [sys.executable, str(BUILD_NEXT), "--check-inputs"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        stats = json.loads(result.stdout)
        self.assertEqual(stats["track"], "next")
        self.assertEqual(stats["tools"], 92)
        self.assertEqual(stats["tools_legacy_v3"], 144)
        self.assertGreaterEqual(stats["bundled_skills"], 100)
        self.assertEqual(stats["knowledge_domains"], 22)
        self.assertGreater(stats["knowledge_chunks"], 200)

    def test_prepare_export_and_verified_zip_roundtrip_without_legacy_dirs(self):
        res, skills, zh = self._copy_next_inputs()
        work = self.root / "work"
        zip_path = self.root / "next-resources.zip"
        prep = subprocess.run(
            [
                sys.executable,
                str(BUILD_NEXT),
                "--resources-dir", str(res),
                "--skills-dir", str(skills),
                "--zh-terms", str(zh),
                "--work-dir", str(work),
                "--export-resources", str(zip_path),
                "--prepare-only",
            ],
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(prep.returncode, 0, prep.stderr)
        stage_line = next(line for line in prep.stdout.splitlines() if line.startswith("stage="))
        zip_line = next(line for line in prep.stdout.splitlines() if line.startswith("resources_zip="))
        stage = Path(stage_line.split("=", 1)[1])
        zip_sha = zip_line.split("sha256=", 1)[1].strip()

        # Verify stage integrity through the real frozen_entry_next validator.
        verify = subprocess.run(
            [sys.executable, str(BUILD_NEXT), "--verify-stage", str(stage)],
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(verify.returncode, 0, verify.stderr)
        stats = json.loads(verify.stdout)
        self.assertEqual(stats["track"], "next")
        self.assertEqual(stats["tools"], 92)

        # Verify no legacy v2 prompts/ or excluded files entered the manifest.
        manifest = json.loads((stage / "resources" / "resource-manifest.json").read_text(encoding="utf-8"))
        manifest_paths = set(manifest["files"].keys())
        self.assertFalse(any(p.startswith("prompts/") for p in manifest_paths))
        self.assertFalse(any(p.startswith("legacy_resources/") for p in manifest_paths))
        self.assertFalse(any(p.startswith("knowledge/office-") for p in manifest_paths))
        self.assertNotIn("knowledge/backend-api/delivery-red-lines.md", manifest_paths)
        self.assertIn("knowledge/openlumind-design/enterprise-standard.md", manifest_paths)
        self.assertIn("bundled_skills/code-map/scripts/cli.mjs", manifest_paths)

        # Verified ZIP import succeeds with matching SHA-256 and rejects mismatch.
        files, _ = self.bb.load_zip(zip_path, zip_sha)
        self.bb.validate_inputs(files)
        with self.assertRaisesRegex(ValueError, "SHA256 mismatch"):
            self.bb.load_zip(zip_path, "0" * 64)

        # Stage re-export produces byte-identical ZIP (deterministic).
        zip_path_2 = self.root / "next-resources-2.zip"
        export_files = dict(files)
        export_files["resource-manifest.json"] = (stage / "resources" / "resource-manifest.json").read_bytes()
        zip_sha_2 = self.bb.export_zip(zip_path_2, export_files)
        self.assertEqual(zip_sha, zip_sha_2)

    def test_missing_extra_corrupt_and_disallowed_inputs_block(self):
        res, skills, zh = self._copy_next_inputs()
        # Extra unlisted file blocks.
        (res / "prompts_v3" / "unlisted.txt").write_text("oops", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "unlisted files"):
            self.bb.collect_next_resources(res, skills, zh)
        (res / "prompts_v3" / "unlisted.txt").unlink()

        # Corrupt listed file blocks.
        target = res / "NOTICE.md"
        orig = target.read_bytes()
        target.write_bytes(orig + b"\ntamper")
        with self.assertRaisesRegex(ValueError, "sha256 mismatch"):
            self.bb.collect_next_resources(res, skills, zh)
        target.write_bytes(orig)

        # Missing required prompt / tool / skill / design anchor blocks validate_inputs.
        base_files, _ = self.bb.collect_next_resources(res, skills, zh)
        for drop in (
            "prompts_v3/agent_core.txt",
            "prompts_v3/tools_01431.json",
            "prompts_v3/tools.json",
            "prompts_v3/product_openlumind.json",
            "knowledge/openlumind-design/enterprise-standard.md",
            "bundled_skills/code-map/scripts/cli.mjs",
            "zh_terms.json",
            "NOTICE.md",
        ):
            with self.subTest(drop=drop):
                broken = dict(base_files)
                broken.pop(drop)
                with self.assertRaises(ValueError):
                    self.bb.validate_inputs(broken)

        # Disallowed legacy/excluded paths block validate_inputs even if hashed properly.
        for bad in (
            "prompts/tools.json",
            "legacy_resources/LICENSE",
            "knowledge/office-ppt/office-ppt.md",
            "knowledge/backend-api/delivery-red-lines.md",
        ):
            with self.subTest(bad=bad):
                poisoned = dict(base_files)
                poisoned[bad] = b"bad"
                with self.assertRaisesRegex(ValueError, "disallowed legacy or excluded"):
                    self.bb.validate_inputs(poisoned)

        # Also verify manifest injection via disk fails collect + validate.
        self._refresh_manifest_entry(res, "prompts/tools.json", b"[]")
        files_with_legacy, _ = self.bb.collect_next_resources(res, skills, zh)
        with self.assertRaisesRegex(ValueError, "disallowed legacy or excluded"):
            self.bb.validate_inputs(files_with_legacy)


class NextFrozenEntryTests(unittest.TestCase):
    def setUp(self):
        ISOLATED_PARENT.mkdir(parents=True, exist_ok=True)
        self.tmp = tempfile.TemporaryDirectory(dir=ISOLATED_PARENT)
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def _run_entry(self, *, missing=None, corrupt=None, bad_manifest=False, inject_legacy=False, track="next"):
        files = {
            "prompts_v3/prompt_graph.json": b'{"version":3}',
            "prompts_v3/tools_01431.json": b"[]",
            "prompts_v3/tools.json": b"[]",
            "prompts_v3/product_openlumind.json": b'{"product":"OpenLumind"}',
            "knowledge/openlumind-design/enterprise-standard.md": b"# Design\n",
            "bundled_skills/demo/SKILL.md": b"# Demo\n",
            "bundled_skills/code-map/scripts/cli.mjs": b"// cli\n",
            "zh_terms.json": b'[["\xe6\xb5\x8b\xe8\xaf\x95","test"]]',
            "NOTICE.md": b"# Notice\n",
        }
        if inject_legacy:
            files["prompts/tools.json"] = b"[]"
        hashes = {name: hashlib.sha256(raw).hexdigest() for name, raw in files.items()}
        manifest = json.dumps({"track": track, "files": hashes, "stats": {"track": track, "tools": 92}}).encode()
        for name, raw in files.items():
            if name == missing:
                continue
            p = self.root / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b"corrupt" if name == corrupt else raw)
        (self.root / "resource-manifest.json").write_bytes(b"{}" if bad_manifest else manifest)
        code = (
            "import runpy,sys,types; sys._MEIPASS=sys.argv[1]; "
            "sys.modules['resource_pin']=types.SimpleNamespace(MANIFEST_SHA256=sys.argv[2]); "
            "entry=sys.argv[3]; sys.argv=[entry,'--check-resources']; runpy.run_path(entry,run_name='__main__')"
        )
        env = dict(
            os.environ,
            OPENLUMIND_APPDATA=str(self.root / "appdata"),
            OPENLUMIND_RUNTIME_TOKEN="next-test-token-" + "0" * 32,
        )
        return subprocess.run(
            [sys.executable, "-c", code, str(self.root), hashlib.sha256(manifest).hexdigest(), str(ENTRY_NEXT)],
            cwd=self.root,
            env=env,
            capture_output=True,
            text=True,
            timeout=10,
        )

    def test_complete_next_resources_pass(self):
        r = self._run_entry()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), {"track": "next", "tools": 92})

    def test_missing_corrupt_legacy_and_wrong_track_block(self):
        self.assertEqual(self._run_entry(missing="prompts_v3/tools_01431.json").returncode, 78)
        self.assertEqual(self._run_entry(corrupt="knowledge/openlumind-design/enterprise-standard.md").returncode, 78)
        self.assertEqual(self._run_entry(bad_manifest=True).returncode, 78)
        self.assertEqual(self._run_entry(inject_legacy=True).returncode, 78)
        self.assertEqual(self._run_entry(track="legacy").returncode, 78)

    def test_configure_environment_points_only_at_next_resources(self):
        fe = _load_mod("frozen_entry_next_env_test", ENTRY_NEXT)
        env = {
            "OPENLUMIND_APPDATA": str(self.root / "appdata"),
            "OPENLUMIND_RUNTIME_TOKEN": "tok-" + "a" * 32,
            "OPENLUMIND_TOOL_CATALOG": "legacy144",
            "UPSTREAM_BASE": "https://example.invalid",
        }
        with mock.patch.dict(os.environ, env, clear=True):
            fe.configure_environment(self.root)
            self.assertEqual(os.environ["OPENLUMIND_PROFILE"], "next")
            self.assertEqual(os.environ["OPENLUMIND_PROMPT_GRAPH"], "v3")
            self.assertEqual(os.environ["PROMPTS_DIR"], str(self.root / "prompts_v3"))
            self.assertEqual(os.environ["OPENLUMIND_PROMPTS_V3_DIR"], str(self.root / "prompts_v3"))
            self.assertEqual(os.environ["KNOWLEDGE_DIR"], str(self.root / "knowledge"))
            self.assertEqual(os.environ["OPENLUMIND_BUNDLED_SKILLS_DIR"], str(self.root / "bundled_skills"))
            self.assertNotIn("OPENLUMIND_TOOL_CATALOG", os.environ)
            self.assertNotIn("UPSTREAM_BASE", os.environ)


class NextIsolatedRuntimeTests(unittest.TestCase):
    """Run real gateway runtime modules in a temp checkout with NO legacy_resources/ or server/."""

    def test_runtime_without_legacy_or_server_dirs(self):
        ISOLATED_PARENT.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=ISOLATED_PARENT) as tmp:
            root = Path(tmp)
            gw_dir = root / "gw"
            gw_dir.mkdir()
            for fname in RUNTIME_PY_MODULES:
                shutil.copy2(GATEWAY / fname, gw_dir / fname)
            shutil.copy2(GATEWAY / "zh_terms.json", gw_dir / "zh_terms.json")

            # Stage Next resources via build_brain_next.py into root/work.
            prep = subprocess.run(
                [sys.executable, str(BUILD_NEXT), "--work-dir", str(root / "work"), "--prepare-only"],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertEqual(prep.returncode, 0, prep.stderr)
            stage = Path(next(line for line in prep.stdout.splitlines() if line.startswith("stage=")).split("=", 1)[1])
            resources = stage / "resources"

            # Explicitly verify legacy_resources and server do not exist anywhere under root.
            self.assertFalse((gw_dir / "legacy_resources").exists())
            self.assertFalse((root / "server").exists())

            driver = r"""
import json, os, sys
gw_dir, res_dir, home_dir = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, gw_dir)
os.environ.update({
    "HOME": home_dir,
    "OPENLUMIND_DATA_DIR": os.path.join(home_dir, ".openlumind"),
    "OPENLUMIND_APPDATA": os.path.join(home_dir, "appdata"),
    "OPENLUMIND_PROFILE": "next",
    "OPENLUMIND_PROMPT_GRAPH": "v3",
    "OPENLUMIND_PROMPTS_V3_DIR": os.path.join(res_dir, "prompts_v3"),
    "PROMPTS_DIR": os.path.join(res_dir, "prompts_v3"),
    "KNOWLEDGE_DIR": os.path.join(res_dir, "knowledge"),
    "OPENLUMIND_BUNDLED_SKILLS_DIR": os.path.join(res_dir, "bundled_skills"),
    "OPENLUMIND_SKILLS_DIR": os.path.join(home_dir, ".openlumind", "skills"),
})
import brain, context_policy, knowledge, local_skills

assert len(brain.active_tool_catalog()) == 92, len(brain.active_tool_catalog())
assert len(brain.TOOL_BY_NAME_V3) == 144, len(brain.TOOL_BY_NAME_V3)
assert "deploy_site" not in brain.active_tool_catalog()

prompts_map = brain.ide_prompts_map()
assert len(prompts_map) >= 59, len(prompts_map)
for key in brain.IDE_PROMPT_NAMES:
    assert prompts_map.get(key, "").strip(), f"missing prompt {key}"
assert "<repair_policy>" in prompts_map["agent"]

# Prompt assembly across agent/plan/chat/reviewer + design palette.
sys_txt, head_ids = brain.build_system_v3("agent", {"design", "engineering", "git"}, [], {"model": "gpt-4o"})
assert sys_txt.strip() and "design" in head_ids and "git" in head_ids, head_ids
for mode in ("chat", "plan", "explorer", "reviewer"):
    m_txt, _ = brain.build_system_v3(mode, set(), [], {"model": "gpt-4o"})
    assert m_txt.strip(), mode

# Knowledge index, Chinese query expansion, palette extraction, and auto-exclude boundaries.
ki = brain.knowledge_index()
assert ki.design_dom == "openlumind-design", ki.design_dom
assert "openlumind-design" in ki.domains
assert "backend-api" in ki.domains
assert "web-frontend" in ki.domains
assert not any(d.startswith("office-") for d in ki.domains)
assert len(ki.domains) == 22, ki.domains
expanded = knowledge.expand_query("数据库索引")
assert "database" in expanded.lower() or "index" in expanded.lower(), expanded
assert ki.search("postgresql index query", domain="database", top_k=3)
assert ki.search("react component state", domain="web-frontend", top_k=3)
assert ki.search("palette typography tokens", domain="openlumind-design", top_k=3)
# Restricted & design domains stay excluded from auto-injection.
for dom in ("openlumind-design", "penetration-testing", "reverse-engineering"):
    assert dom in ki.auto_exclude
# Curated palette lookup works against migrated enterprise-standard.md.
palette_dir = brain.design_color_direction("build a healthcare dashboard")
assert palette_dir["palette_kb"], palette_dir
assert brain.curated_palette_line(palette_dir["palette_kb"]), palette_dir

# Product docs facts read from prompts_v3/product_openlumind.json.
pblock = context_policy.product_block("What version is OpenLumind?", {"model": "gpt-4o"}, {})
assert pblock and "OpenLumind" in pblock, pblock

# Bundled skills discovery (restricted skills stay gated while rea disabled).
skills = local_skills.list_skills()
skill_names = {s["name"].lower() for s in skills}
assert len(skills) >= 100, len(skills)
assert "code-map" in skill_names
assert "cyber-defense" not in skill_names
assert "reverse-engineering" not in skill_names

# Three-protocol request assembly / repair_policy preservation.
openai_body = brain._ensure_task_policy({"messages": [{"role": "system", "content": "sys"}]}, wire="openai")
assert "<repair_policy>" in openai_body["messages"][0]["content"]
anthropic_body = brain._ensure_task_policy({"system": [{"type": "text", "text": "sys"}]}, wire="anthropic")
assert "<repair_policy>" in anthropic_body["system"][0]["text"]
xai_body = brain._ensure_task_policy({"messages": [{"role": "system", "content": "sys"}]}, wire="xai")
assert "<repair_policy>" in xai_body["messages"][0]["content"]

print(json.dumps({
    "tools_active": len(brain.active_tool_catalog()),
    "tools_compat": len(brain.TOOL_BY_NAME_V3),
    "prompts": len(prompts_map),
    "knowledge_domains": len(ki.domains),
    "knowledge_chunks": len(ki.docs),
    "skills_visible": len(skills),
}))
"""
            home = root / "home"
            home.mkdir()
            env = {
                "PATH": os.environ.get("PATH", ""),
                "HOME": str(home),
                "TMPDIR": str(root),
                "PYTHONDONTWRITEBYTECODE": "1",
            }
            run = subprocess.run(
                [sys.executable, "-c", driver, str(gw_dir), str(resources), str(home)],
                cwd=root,
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(run.returncode, 0, run.stderr or run.stdout)
            summary = json.loads(run.stdout.strip().splitlines()[-1])
            self.assertEqual(summary["tools_active"], 92)
            self.assertEqual(summary["tools_compat"], 144)
            self.assertEqual(summary["knowledge_domains"], 22)
            self.assertGreaterEqual(summary["skills_visible"], 100)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if res.wasSuccessful() else 1)

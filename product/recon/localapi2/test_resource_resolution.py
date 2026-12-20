"""离线验证 /health 的资源选择不受归档快照或诱饵目录影响，并校验双入口隔离。"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

PRODUCT = Path(__file__).resolve().parents[2]
GATEWAY = PRODUCT / "local_brain_gateway"
COMPAT_LAUNCHER = PRODUCT / "legacy-compat" / "gateway_profile.py"
NEXT_MODULES = (
    "brain.py",
    "knowledge.py",
    "local_skills.py",
    "context_policy.py",
    "tool_policy.py",
    "code_map_bridge.py",
    "agent_health.py",
    "prompt_graph_v3.py",
    "prompt_fallbacks.py",
    "zh_terms.json",
)


def _clean_env(root, **overrides):
    env = dict(os.environ, PYTHONPATH=str(GATEWAY), PYTHONDONTWRITEBYTECODE="1",
               OPENLUMIND_APPDATA=str(root / "appdata"))
    for variable in ("OPENLUMIND_PROFILE", "PROMPTS_DIR", "KNOWLEDGE_DIR",
                     "OPENLUMIND_PROMPTS_V3_DIR", "OPENLUMIND_MODELS_JSON"):
        env.pop(variable, None)
    env.update({key: str(value) for key, value in overrides.items()})
    return env


def _run_health(cmd, cwd, env, check=True):
    return subprocess.run(cmd, cwd=cwd, env=env, check=check, capture_output=True, text=True, timeout=15)


_HEALTH_SNIPPET = """
import json
from fastapi.testclient import TestClient
from gateway import app
response = TestClient(app).get('/health')
response.raise_for_status()
print(json.dumps(response.json()))
"""


def request_health(root, **overrides):
    """在独立导入进程中请求真实 gateway app，避免复用模块级资源缓存。"""
    result = _run_health([sys.executable, "-c", _HEALTH_SNIPPET],
                         root / "local_brain_gateway", _clean_env(root, **overrides))
    return json.loads(result.stdout)


def request_health_compat(root, **overrides):
    """经非分发兼容启动器显式选择历史资源路径请求 /health。"""
    source = root / GATEWAY.name
    result = _run_health(
        [sys.executable, str(COMPAT_LAUNCHER), "--gateway-dir", str(source), "--exec",
         sys.executable, "-c", _HEALTH_SNIPPET],
        source, _clean_env(root, **overrides),
    )
    return json.loads(result.stdout)


def test_resource_resolution():
    """校验历史兼容入口的既定契约，以及默认 Next 入口的独立性与缺资源 fail-closed。"""
    # 1) 仅含 legacy_resources 的隔离目录：默认入口与直连 legacy 必须拒绝启动；显式兼容启动器保留历史行为。
    with tempfile.TemporaryDirectory(prefix="openlumind-resource-legacy-") as tmp:
        root = Path(tmp)
        source = root / GATEWAY.name
        source.mkdir()
        # brain resolves __file__ to find its resource root, so a symlink to brain.py would test the real checkout.
        shutil.copyfile(GATEWAY / "brain.py", source / "brain.py")
        legacy = GATEWAY / "legacy_resources"
        (source / "legacy_resources").symlink_to(legacy, target_is_directory=True)
        decoy_snapshot = Path("sources/Devin-Desktop-0908/server")
        (root / decoy_snapshot).mkdir(parents=True)

        default_missing = _run_health([sys.executable, "-c", _HEALTH_SNIPPET],
                                      source, _clean_env(root), check=False)
        assert default_missing.returncode != 0, "default mode must fail closed without next_resources"
        assert "truth_core.txt" in default_missing.stderr, default_missing.stderr

        direct_legacy = _run_health([sys.executable, "-c", _HEALTH_SNIPPET],
                                    source, _clean_env(root, OPENLUMIND_PROFILE="legacy"), check=False)
        assert direct_legacy.returncode != 0, "direct OPENLUMIND_PROFILE=legacy must fail closed"
        assert "OPENLUMIND_PROMPTS_V3_DIR" in direct_legacy.stderr, direct_legacy.stderr

        fallback_v2 = request_health_compat(root, OPENLUMIND_PROMPT_GRAPH="v2")
        assert fallback_v2["status"] == "ok"
        assert Path(fallback_v2["prompts"]) == legacy / "prompts", fallback_v2["prompts"]
        assert fallback_v2["tools"] == 142 and fallback_v2["knowledge_chunks"] > 0

        fallback = request_health_compat(root)
        assert fallback["status"] == "ok"
        assert Path(fallback["prompts"]) == legacy / "prompts", fallback["prompts"]
        assert fallback["tools"] == 92 and fallback["tools_legacy_v3"] == 144
        assert fallback["knowledge_chunks"] == fallback_v2["knowledge_chunks"]

        (root / "server").symlink_to(PRODUCT / "server", target_is_directory=True)
        default = request_health_compat(root)
        assert default["prompts"] == fallback["prompts"] and default["version"] == fallback["version"]
        assert default["knowledge_chunks"] > fallback["knowledge_chunks"]

        explicit = request_health_compat(root, PROMPTS_DIR=PRODUCT / "server" / "prompts", KNOWLEDGE_DIR=legacy / "knowledge")
        assert Path(explicit["prompts"]) == PRODUCT / "server" / "prompts", explicit["prompts"]
        assert explicit["tools"] == 92, explicit["tools"]
        assert explicit["tools_legacy_v3"] == 144, explicit["tools_legacy_v3"]
        assert explicit["knowledge_chunks"] == fallback["knowledge_chunks"]

    # 2) 仅含 next_resources 的隔离目录：默认入口正常启动且不受诱饵目录影响。
    with tempfile.TemporaryDirectory(prefix="openlumind-resource-next-") as tmp:
        root = Path(tmp)
        source = root / GATEWAY.name
        source.mkdir()
        for name in NEXT_MODULES:
            shutil.copy2(GATEWAY / name, source / name)
        shutil.copytree(GATEWAY / "next_resources", source / "next_resources")

        clean = request_health(root)
        assert clean["status"] == "ok"
        assert Path(clean["prompts"]).resolve() == (source / "next_resources" / "prompts_v3").resolve(), clean["prompts"]
        assert clean["tools"] == 92, clean["tools"]
        assert clean["tools_legacy_v3"] == 144, clean["tools_legacy_v3"]
        assert clean["knowledge_chunks"] > 0

        # 放入诱饵历史目录后，默认 Next 仍不得切换。
        (root / decoy_snapshot).mkdir(parents=True)
        (root / "server").symlink_to(PRODUCT / "server", target_is_directory=True)
        (source / "legacy_resources").symlink_to(GATEWAY / "legacy_resources", target_is_directory=True)
        with_decoys = request_health(root)
        assert with_decoys["prompts"] == clean["prompts"] and with_decoys["version"] == clean["version"]
        assert with_decoys["knowledge_chunks"] == clean["knowledge_chunks"]

        # 缺失 next_resources/knowledge 时 OPENLUMIND_PROFILE=next 必须拒绝启动。
        shutil.rmtree(source / "next_resources" / "knowledge")
        missing_k = _run_health([sys.executable, "-c", _HEALTH_SNIPPET],
                                source, _clean_env(root, OPENLUMIND_PROFILE="next"), check=False)
        assert missing_k.returncode != 0, "OPENLUMIND_PROFILE=next must fail closed when knowledge missing"


if __name__ == "__main__":
    test_resource_resolution()
    print("1/1 passed")

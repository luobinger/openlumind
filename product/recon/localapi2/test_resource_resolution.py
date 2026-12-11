"""离线验证 /health 的资源选择不受归档快照是否存在影响。"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

PRODUCT = Path(__file__).resolve().parents[2]
GATEWAY = PRODUCT / "local_brain_gateway"


def request_health(root, **overrides):
    """在独立导入进程中请求真实 gateway app，避免复用模块级资源缓存。"""
    env = dict(os.environ, PYTHONPATH=str(GATEWAY), PYTHONDONTWRITEBYTECODE="1",
               OPENLUMIND_APPDATA=str(root / "appdata"))
    for variable in ("PROMPTS_DIR", "KNOWLEDGE_DIR", "OPENLUMIND_PROMPTS_V3_DIR", "OPENLUMIND_MODELS_JSON"):
        env.pop(variable, None)
    env.update({key: str(value) for key, value in overrides.items()})
    result = subprocess.run([sys.executable, "-c", """
import json
from fastapi.testclient import TestClient
from gateway import app
response = TestClient(app).get('/health')
response.raise_for_status()
print(json.dumps(response.json()))
"""], cwd=root / "local_brain_gateway", env=env, check=True, capture_output=True, text=True, timeout=15)
    return json.loads(result.stdout)


def test_resource_resolution():
    """过去仅有旧快照目录就足以让 /health 选中无效路径，甚至仍返回 status=ok。"""
    with tempfile.TemporaryDirectory(prefix="openlumind-resource-test-") as tmp:
        root = Path(tmp)
        source = root / GATEWAY.name
        source.mkdir()
        # brain resolves __file__ to find its resource root, so a symlink to brain.py would test the real checkout.
        shutil.copyfile(GATEWAY / "brain.py", source / "brain.py")
        legacy = GATEWAY / "legacy_resources"
        (source / "legacy_resources").symlink_to(legacy, target_is_directory=True)
        (root / "sources" / "Devin-Desktop-0908" / "server").mkdir(parents=True)

        fallback = request_health(root)
        assert fallback["status"] == "ok"
        assert Path(fallback["prompts"]) == legacy / "prompts", fallback["prompts"]
        assert fallback["tools"] == 142 and fallback["knowledge_chunks"] > 0

        (root / "server").symlink_to(PRODUCT / "server", target_is_directory=True)
        default = request_health(root)
        assert default["prompts"] == fallback["prompts"] and default["version"] == fallback["version"]
        assert default["knowledge_chunks"] > fallback["knowledge_chunks"]

        explicit = request_health(root, PROMPTS_DIR=PRODUCT / "server" / "prompts", KNOWLEDGE_DIR=legacy / "knowledge")
        assert Path(explicit["prompts"]) == PRODUCT / "server" / "prompts", explicit["prompts"]
        assert explicit["tools"] == 88, explicit["tools"]
        assert explicit["tools_legacy_v3"] == 144, explicit["tools_legacy_v3"]
        assert explicit["knowledge_chunks"] == fallback["knowledge_chunks"]


if __name__ == "__main__":
    test_resource_resolution()
    print("1/1 passed")

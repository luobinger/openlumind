"""Verify the packaged skill, rather than only the development forwarding CLI."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

PRODUCT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("wave3_build_brain", PRODUCT / "scripts/build_brain.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def verify_packaged_cli():
    files = build.collect_resources(None)
    required = ["SKILL.md", "scripts/cli.mjs", "scripts/engine.mjs", "references/events.md"]
    for name in required:
        assert files["bundled_skills/code-map/" + name].strip(), name
    parent = PRODUCT / "app/target/wave3-verification"
    parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix="packaged-", dir=parent))
    for name in required:
        target = stage / "resources/bundled_skills/code-map" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(files["bundled_skills/code-map/" + name])
    root = stage / "repo"
    root.mkdir()
    (root / "entry.js").write_text("export const entry = 1;\n")
    node = shutil.which("node")
    assert node, "node is required for bundled CLI"
    request = {"root": str(root), "sessionId": "packaged", "event": "SessionStart", "dataRoot": str(stage / "private"), "git": False}
    result = subprocess.run([node, str(stage / "resources/bundled_skills/code-map/scripts/cli.mjs")], input=json.dumps(request), text=True, capture_output=True, check=False, timeout=10, env={"PATH": os.environ["PATH"]})
    assert result.returncode == 0, result.stdout
    response = json.loads(result.stdout)
    assert response["ok"] and Path(response["mapDir"]).is_dir()
    assert sorted(path.name for path in root.iterdir()) == ["entry.js"]
    print("1/1 passed")


if __name__ == "__main__":
    verify_packaged_cli()

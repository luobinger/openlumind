"""Frozen gateway bootstrap: validate release data before importing the service."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import sys


class ResourceError(RuntimeError):
    pass


def validate_resources(root: Path, expected_digest: str) -> dict:
    """清单摘要固化在可执行文件里，空清单或被改过的清单不能让空资源通过。"""
    manifest_path = root / "resource-manifest.json"
    try:
        raw = manifest_path.read_bytes()
    except OSError as exc:
        raise ResourceError(f"missing resource: {manifest_path.name}") from exc
    if hashlib.sha256(raw).hexdigest() != expected_digest:
        raise ResourceError("corrupt resource: resource-manifest.json")
    manifest = json.loads(raw)
    files = manifest["files"]
    required = {"prompts/tools.json", "prompts/prompt_graph.json", "zh_terms.json", "LICENSE"}
    if not required.issubset(files) or not any(p.startswith("knowledge/") for p in files):
        raise ResourceError("resource manifest lacks required prompts/knowledge/license")
    if any(p.startswith("prompts_v3/") for p in files):
        if not {"prompts_v3/tools.json", "prompts_v3/tools_01431.json", "prompts_v3/prompt_graph.json"}.issubset(files):
            raise ResourceError("resource manifest lacks required prompts_v3 files")
    if any(p.startswith("bundled_skills/") for p in files) or manifest.get("stats", {}).get("bundled_skills", 0) > 0:
        if not any(p.startswith("bundled_skills/") and p.endswith("/SKILL.md") for p in files):
            raise ResourceError("resource manifest lacks required bundled_skills")
    for name, digest in files.items():
        path = root / name
        if not path.resolve().is_relative_to(root.resolve()):
            raise ResourceError(f"invalid resource path: {name}")
        try:
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
        except OSError as exc:
            raise ResourceError(f"missing resource: {name}") from exc
        if actual != digest:
            raise ResourceError(f"corrupt resource: {name}")
    return manifest


def configure_environment(root: Path) -> None:
    """只读材料来自包；所有可写状态来自桌面传入的数据目录，不能串到开发卷。"""
    appdata = os.environ.get("OPENLUMIND_APPDATA", "")
    if not appdata or not Path(appdata).is_absolute():
        raise ResourceError("OPENLUMIND_APPDATA must be an absolute path")
    if not os.environ.get("OPENLUMIND_RUNTIME_TOKEN"):
        raise ResourceError("OPENLUMIND_RUNTIME_TOKEN is required")
    os.environ.update({
        "OPENLUMIND_MANAGED_RUNTIME": "1",
        "PROMPTS_DIR": str(root / "prompts"),
        "KNOWLEDGE_DIR": str(root / "knowledge"),
        # v3 prompt graph + 71 bundled skills (present in bundles built from 0.14.31);
        # absent in older bundles → brain falls back to the v2 prompts/ path above.
        "OPENLUMIND_PROMPTS_V3_DIR": str(root / "prompts_v3"),
        "OPENLUMIND_BUNDLED_SKILLS_DIR": str(root / "bundled_skills"),
        "OPENLUMIND_MODELS_JSON": str(Path(appdata) / "custom-models.json"),
        "OPENLUMIND_MSE_KEY_PATH": str(Path(appdata) / "mse_static_key.der"),
        # 技能库必须和桌面壳的 skills_root()（~/.openlumind/skills）是同一个目录：
        # save_skill 由 Rust 写那边，网关从这里读。以前指到 <appdata>/custom-skills，
        # 两边不是一处的直接结果是「保存成功、下一轮清单里没有」，且没有任何报错。
        "OPENLUMIND_SKILLS_DIR": str(Path(os.path.expanduser("~")) / ".openlumind" / "skills"),
        "HOST": "127.0.0.1",
        "GATEWAY_TRUST_ENV": "0",
    })
    for key in ("UPSTREAM_BASE", "UPSTREAM_KEY", "UPSTREAM_MODEL", "OPENLUMIND_HOST_ALIAS",
                "OPENLUMIND_CAPTURE", "OPENLUMIND_CAPTURE_ALL"):
        os.environ.pop(key, None)


def main() -> None:
    """先验证，再导入有模块级文件访问的 brain/models/mse_server。"""
    import resource_pin  # 构建时生成，摘要不接受运行时环境变量覆盖。

    root = Path(sys._MEIPASS)
    manifest = validate_resources(root, resource_pin.MANIFEST_SHA256)
    if sys.argv[1:] == ["--check-resources"]:
        print(json.dumps(manifest["stats"], sort_keys=True))
        return
    if sys.argv[1:]:
        raise ResourceError("usage: openlumind-brain [--check-resources]")
    configure_environment(root)
    import gateway

    gateway.serve()


if __name__ == "__main__":
    try:
        main()
    except ResourceError as exc:
        print(f"[openlumind-brain] {exc}", file=sys.stderr)
        raise SystemExit(78) from exc

"""Frozen Next gateway bootstrap: validate standalone Next inputs before importing the service."""
from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path
import sys


class ResourceError(RuntimeError):
    pass


RUNTIME_MANIFEST_KEYS = frozenset({
    "schema",
    "track",
    "version",
    "notice",
    "files",
    "stats",
})

RUNTIME_STATS_KEYS = frozenset({
    "track",
    "resource_version",
    "files",
    "tools",
    "tools_legacy_v3",
    "bundled_skills",
    "knowledge_domains",
    "knowledge_chunks",
})

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


REQUIRED_EXACT = frozenset({
    "prompts_v3/prompt_graph.json",
    "prompts_v3/tools_01431.json",
    "prompts_v3/tools.json",
    "prompts_v3/product_openlumind.json",
    "knowledge/openlumind-design/enterprise-standard.md",
    "bundled_skills/code-map/scripts/cli.mjs",
    "zh_terms.json",
    "NOTICE.md",
})

FORBIDDEN_EXACT = frozenset({
    "knowledge/_cloud_knowledge_manifest.json",
    "knowledge/backend-api/delivery-red-lines.md",
})

FORBIDDEN_PREFIXES = (
    "prompts/",
    "legacy_resources/",
    "knowledge/office-excel/",
    "knowledge/office-ppt/",
    "knowledge/office-word/",
)


def _is_safe_rel(name: str) -> bool:
    if not isinstance(name, str) or not name or "\\" in name:
        return False
    p = Path(name)
    if p.is_absolute() or ".." in p.parts:
        return False
    return True


def validate_resources(root: Path, expected_digest: str) -> dict:
    """Validate the pinned resource manifest and every listed member before gateway import."""
    manifest_path = root / "resource-manifest.json"
    try:
        raw = manifest_path.read_bytes()
    except OSError as exc:
        raise ResourceError(f"missing resource: {manifest_path.name}") from exc
    if hashlib.sha256(raw).hexdigest() != expected_digest:
        raise ResourceError("corrupt resource: resource-manifest.json")
    try:
        manifest = json.loads(raw)
    except ValueError as exc:
        raise ResourceError("corrupt resource: resource-manifest.json") from exc
    if not isinstance(manifest, dict) or manifest.get("track") != "next":
        raise ResourceError("resource manifest is not a valid Next track manifest")
    extra_keys = sorted(set(manifest.keys()) - RUNTIME_MANIFEST_KEYS)
    missing_keys = sorted(RUNTIME_MANIFEST_KEYS - set(manifest.keys()))
    if extra_keys:
        raise ResourceError("resource manifest contains disallowed fields: " + ", ".join(extra_keys))
    if missing_keys:
        raise ResourceError("resource manifest lacks required fields: " + ", ".join(missing_keys))
    if manifest.get("schema") != 1 or manifest.get("notice") != "NOTICE.md":
        raise ResourceError("resource manifest has invalid schema or notice field")
    version = manifest.get("version")
    if not isinstance(version, str) or not _SHA256_RE.match(version):
        raise ResourceError("resource manifest has invalid version digest")
    files = manifest.get("files")
    if not isinstance(files, dict) or not files:
        raise ResourceError("resource manifest has no files")
    for name, digest in files.items():
        if not isinstance(digest, str) or not _SHA256_RE.match(digest):
            raise ResourceError(f"invalid resource digest for: {name}")
    computed_version = hashlib.sha256(json.dumps(files, sort_keys=True).encode("utf-8")).hexdigest()
    if computed_version != version:
        raise ResourceError("resource manifest version digest mismatch")
    stats = manifest.get("stats")
    if not isinstance(stats, dict):
        raise ResourceError("resource manifest stats must be an object")
    extra_stats = sorted(set(stats.keys()) - RUNTIME_STATS_KEYS)
    missing_stats = sorted(RUNTIME_STATS_KEYS - set(stats.keys()))
    if extra_stats:
        raise ResourceError("resource manifest stats contains disallowed fields: " + ", ".join(extra_stats))
    if missing_stats:
        raise ResourceError("resource manifest stats lacks required fields: " + ", ".join(missing_stats))
    if stats.get("track") != "next" or stats.get("resource_version") != version or stats.get("files") != len(files):
        raise ResourceError("resource manifest stats do not match manifest payload")

    missing = sorted(REQUIRED_EXACT - set(files.keys()))
    if missing:
        raise ResourceError("resource manifest lacks required Next resources: " + ", ".join(missing))

    for name in sorted(files.keys()):
        if not _is_safe_rel(name):
            raise ResourceError(f"invalid resource path: {name}")
        if name in FORBIDDEN_EXACT or any(name.startswith(prefix) for prefix in FORBIDDEN_PREFIXES):
            raise ResourceError(f"disallowed legacy or excluded resource in Next manifest: {name}")

    if not any(p.startswith("knowledge/") and p.endswith(".md") for p in files):
        raise ResourceError("resource manifest lacks required knowledge/*.md files")
    if not any(p.startswith("bundled_skills/") and p.count("/") == 2 and p.endswith("/SKILL.md") for p in files):
        raise ResourceError("resource manifest lacks required bundled_skills/*/SKILL.md files")

    root_resolved = root.resolve()
    for name, digest in files.items():
        path = root / name
        if path.is_symlink() or not path.resolve().is_relative_to(root_resolved):
            raise ResourceError(f"invalid resource path: {name}")
        try:
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
        except OSError as exc:
            raise ResourceError(f"missing resource: {name}") from exc
        if actual != digest:
            raise ResourceError(f"corrupt resource: {name}")
    return manifest


def configure_environment(root: Path) -> None:
    """Point every gateway resource slot at the bundled Next inputs; never touch legacy defaults."""
    appdata = os.environ.get("OPENLUMIND_APPDATA", "")
    if not appdata or not Path(appdata).is_absolute():
        raise ResourceError("OPENLUMIND_APPDATA must be an absolute path")
    if not os.environ.get("OPENLUMIND_RUNTIME_TOKEN"):
        raise ResourceError("OPENLUMIND_RUNTIME_TOKEN is required")
    prompts_v3 = str(root / "prompts_v3")
    os.environ.update({
        "OPENLUMIND_PROFILE": "next",
        "OPENLUMIND_PROMPT_GRAPH": "v3",
        "OPENLUMIND_MANAGED_RUNTIME": "1",
        "PROMPTS_DIR": prompts_v3,
        "OPENLUMIND_PROMPTS_V3_DIR": prompts_v3,
        "KNOWLEDGE_DIR": str(root / "knowledge"),
        "OPENLUMIND_BUNDLED_SKILLS_DIR": str(root / "bundled_skills"),
        "OPENLUMIND_MODELS_JSON": str(Path(appdata) / "custom-models.json"),
        "OPENLUMIND_MSE_KEY_PATH": str(Path(appdata) / "mse_static_key.der"),
        "OPENLUMIND_SKILLS_DIR": str(Path(os.path.expanduser("~")) / ".openlumind" / "skills"),
        "HOST": "127.0.0.1",
        "GATEWAY_TRUST_ENV": "0",
    })
    for key in (
        "UPSTREAM_BASE",
        "UPSTREAM_KEY",
        "UPSTREAM_MODEL",
        "OPENLUMIND_HOST_ALIAS",
        "OPENLUMIND_CAPTURE",
        "OPENLUMIND_CAPTURE_ALL",
        "OPENLUMIND_TOOL_CATALOG",
    ):
        os.environ.pop(key, None)


def main() -> None:
    """Validate pinned Next resources before importing gateway modules."""
    import resource_pin  # Generated during staging; not overridable via env.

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
        print(f"[openlumind-brain-next] {exc}", file=sys.stderr)
        raise SystemExit(78) from exc

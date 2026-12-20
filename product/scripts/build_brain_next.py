#!/usr/bin/env python3
"""Build, validate, export, or stage OpenLumind Next local gateway resources.

Reads ONLY controlled Next inputs (`product/local_brain_gateway/next_resources/`,
`product/local_brain_gateway/zh_terms.json`, and `product/local_brain_gateway/bundled_skills/`).
Never reads `legacy_resources/`, `product/server/prompts/`, or `product/server/knowledge/`.
Never modifies release `install_app.sh` or `src-tauri/binaries/` unless explicitly targeted.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
from pathlib import Path
import platform
import runpy
import subprocess
import sys
import sysconfig
import tempfile
import zipfile

PRODUCT = Path(__file__).resolve().parents[1]
GATEWAY = PRODUCT / "local_brain_gateway"
DEFAULT_RESOURCES_DIR = GATEWAY / "next_resources"
DEFAULT_SKILLS_DIR = GATEWAY / "bundled_skills"
DEFAULT_ZH_TERMS = GATEWAY / "zh_terms.json"
DEFAULT_WORK_DIR = PRODUCT / "app" / "target" / "next-brain-build"
DEFAULT_OUTPUT_DIR = DEFAULT_WORK_DIR / "dist"
NAME = "openlumind-brain-aarch64-apple-darwin"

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


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _is_safe_rel(name: str) -> bool:
    if not isinstance(name, str) or not name or "\\" in name:
        return False
    p = Path(name)
    return not p.is_absolute() and ".." not in p.parts


def _load_ide_prompt_names() -> list[str]:
    tree = ast.parse((GATEWAY / "brain.py").read_text(encoding="utf-8"))
    return next(
        ast.literal_eval(node.value)
        for node in tree.body
        if isinstance(node, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "IDE_PROMPT_NAMES" for t in node.targets)
    )


def _walk_regular_files(root: Path) -> dict[str, Path]:
    out: dict[str, Path] = {}
    root_resolved = root.resolve()
    for folder, dirs, files in os.walk(root):
        base = Path(folder)
        dirs[:] = sorted(d for d in dirs if d != "__pycache__")
        for d in dirs:
            dp = base / d
            if dp.is_symlink():
                raise ValueError(f"symlink directory rejected in Next inputs: {dp.relative_to(root).as_posix()}")
        for name in sorted(files):
            if name == ".DS_Store":
                continue
            fp = base / name
            rel = fp.relative_to(root).as_posix()
            if fp.is_symlink() or not fp.resolve().is_relative_to(root_resolved):
                raise ValueError(f"unsafe symlink rejected in Next inputs: {rel}")
            out[rel] = fp
    return out


def collect_next_resources(
    resources_dir: Path = DEFAULT_RESOURCES_DIR,
    skills_dir: Path = DEFAULT_SKILLS_DIR,
    zh_terms_path: Path = DEFAULT_ZH_TERMS,
) -> tuple[dict[str, bytes], list[dict]]:
    """Collect controlled Next inputs strictly verified against next_resources/manifest.json."""
    if not resources_dir.is_dir():
        raise ValueError(f"missing Next resources directory: {resources_dir}")
    manifest_path = resources_dir / "manifest.json"
    if not manifest_path.is_file() or manifest_path.is_symlink():
        raise ValueError(f"missing Next resource manifest: {manifest_path}")

    source_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(source_manifest, dict) or source_manifest.get("track") != "next":
        raise ValueError("next_resources/manifest.json must declare track='next'")
    entries = source_manifest.get("files")
    if not isinstance(entries, list) or not entries:
        raise ValueError("next_resources/manifest.json must list non-empty files[]")

    files: dict[str, bytes] = {}
    listed_paths: set[str] = set()
    root_resolved = resources_dir.resolve()
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("invalid entry in next_resources/manifest.json")
        rel = entry.get("path", "")
        expected_sha = entry.get("sha256", "")
        if not _is_safe_rel(rel) or rel == "manifest.json":
            raise ValueError(f"invalid resource path in manifest: {rel!r}")
        if rel in listed_paths:
            raise ValueError(f"duplicate resource path in manifest: {rel}")
        path = resources_dir / rel
        if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(root_resolved):
            raise ValueError(f"missing or unsafe Next resource: {rel}")
        raw = path.read_bytes()
        if not expected_sha or digest(raw) != expected_sha:
            raise ValueError(f"corrupt Next resource (sha256 mismatch): {rel}")
        files[rel] = raw
        listed_paths.add(rel)

    on_disk = {rel for rel in _walk_regular_files(resources_dir) if rel != "manifest.json"}
    extra = sorted(on_disk - listed_paths)
    if extra:
        raise ValueError("unlisted files in Next resources directory: " + ", ".join(extra[:10]))

    if not zh_terms_path.is_file() or zh_terms_path.is_symlink():
        raise ValueError(f"missing zh_terms.json: {zh_terms_path}")
    files["zh_terms.json"] = zh_terms_path.read_bytes()

    if not skills_dir.is_dir():
        raise ValueError(f"missing bundled_skills directory: {skills_dir}")
    for rel, fp in _walk_regular_files(skills_dir).items():
        files["bundled_skills/" + rel] = fp.read_bytes()

    excluded = source_manifest.get("excluded")
    return files, excluded if isinstance(excluded, list) else []


def _validate_tools_array(raw: bytes, label: str) -> list[dict]:
    data = json.loads(raw)
    if not isinstance(data, list) or not data:
        raise ValueError(f"{label} must be a non-empty JSON array")
    seen: set[str] = set()
    for item in data:
        fn = item.get("function", item) if isinstance(item, dict) else {}
        name = fn.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"{label} contains a tool without a valid name")
        if name in seen:
            raise ValueError(f"{label} contains duplicate tool name: {name}")
        seen.add(name)
    return data


def validate_inputs(files: dict[str, bytes]) -> None:
    """Fail closed on missing, corrupt, disallowed, or inconsistent Next gateway inputs."""
    missing = sorted(REQUIRED_EXACT - files.keys())
    if missing:
        raise ValueError("missing required Next resources: " + ", ".join(missing))

    for name in sorted(files.keys()):
        if not _is_safe_rel(name):
            raise ValueError(f"invalid resource path: {name}")
        if name in FORBIDDEN_EXACT or any(name.startswith(prefix) for prefix in FORBIDDEN_PREFIXES):
            raise ValueError(f"disallowed legacy or excluded resource in Next build: {name}")

    for name in sorted(REQUIRED_EXACT):
        if not files[name].strip():
            raise ValueError(f"empty required Next resource: {name}")

    # Validate v3 prompt graph structurally using the real engine.
    v3_graph = json.loads(files["prompts_v3/prompt_graph.json"])
    if v3_graph.get("version") != 3:
        raise ValueError(f"prompts_v3/prompt_graph.json version must be 3, got {v3_graph.get('version')!r}")
    pg3 = runpy.run_path(str(GATEWAY / "prompt_graph_v3.py"))
    pg3["validate"](v3_graph)
    v3_refs = list(v3_graph.get("core") or [])
    for mode_mods in (v3_graph.get("modes") or {}).values():
        v3_refs.extend(mode_mods)
    for mod in (v3_graph.get("modules") or []):
        if isinstance(mod, dict):
            v3_refs.extend(mod.get("files") or [])
    v3_refs.extend(_load_ide_prompt_names())
    for name in sorted(set(v3_refs)):
        rel = f"prompts_v3/{name}.txt"
        if not files.get(rel, b"").strip():
            raise ValueError(f"missing or empty v3 prompt resource: {rel}")

    # Validate tool catalogs and product facts metadata.
    _validate_tools_array(files["prompts_v3/tools_01431.json"], "prompts_v3/tools_01431.json")
    _validate_tools_array(files["prompts_v3/tools.json"], "prompts_v3/tools.json")
    product_meta = json.loads(files["prompts_v3/product_openlumind.json"])
    if not isinstance(product_meta, dict) or product_meta.get("product") != "OpenLumind":
        raise ValueError("prompts_v3/product_openlumind.json must declare product='OpenLumind'")

    # Validate knowledge corpus & design palette anchor.
    knowledge_md = [n for n, b in files.items() if n.startswith("knowledge/") and n.endswith(".md") and b.strip()]
    if not knowledge_md:
        raise ValueError("missing required resources: knowledge/*.md")
    enterprise = files["knowledge/openlumind-design/enterprise-standard.md"].decode("utf-8")
    if "[sections/curated-palette-library]" not in enterprise:
        raise ValueError("knowledge/openlumind-design/enterprise-standard.md missing palette library section")

    # Validate zh_terms.json.
    zh_terms = json.loads(files["zh_terms.json"])
    if not isinstance(zh_terms, list) or not zh_terms:
        raise ValueError("zh_terms.json must be a non-empty JSON list")

    # Validate bundled skills and code-map CLI.
    top_skills = [
        n for n, b in files.items()
        if n.startswith("bundled_skills/") and n.count("/") == 2 and n.endswith("/SKILL.md") and b.strip()
    ]
    if not top_skills:
        raise ValueError("missing bundled_skills/*/SKILL.md entries")


def make_manifest(files: dict[str, bytes], excluded: list[dict] | None = None) -> bytes:
    """Emit deterministic Next resource manifest with content hashes and runtime index stats."""
    knowledge = runpy.run_path(str(GATEWAY / "knowledge.py"))
    chunks = sum(
        sum(bool(body.strip()) for _, body in knowledge["_chunks"](raw.decode("utf-8")))
        for name, raw in files.items()
        if name.startswith("knowledge/") and name.endswith(".md")
    )
    hashes = {name: digest(raw) for name, raw in sorted(files.items())}
    version = digest(json.dumps(hashes, sort_keys=True).encode("utf-8"))
    tools_active = len(json.loads(files["prompts_v3/tools_01431.json"]))
    tools_compat = len(json.loads(files["prompts_v3/tools.json"]))
    bundled_skills = sum(
        1 for n in files
        if n.startswith("bundled_skills/") and n.count("/") == 2 and n.endswith("/SKILL.md")
    )
    knowledge_domains = sorted({n.split("/")[1] for n in files if n.startswith("knowledge/") and n.count("/") >= 2})
    manifest = {
        "schema": 1,
        "track": "next",
        "version": version,
        "source": "OpenLumind Next standalone inputs (next_resources/, bundled_skills/, zh_terms.json)",
        "notice": "NOTICE.md",
        "files": hashes,
        "stats": {
            "track": "next",
            "resource_version": version,
            "files": len(files),
            "tools": tools_active,
            "tools_legacy_v3": tools_compat,
            "bundled_skills": bundled_skills,
            "knowledge_domains": len(knowledge_domains),
            "knowledge_chunks": chunks,
        },
        "excluded": excluded or [],
    }
    return (json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")


def export_zip(path: Path, files: dict[str, bytes]) -> str:
    """Deterministic ZIP export with fixed timestamps and member ordering."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, raw in sorted(files.items()):
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, raw)
    sha = digest(path.read_bytes())
    print(f"resources_zip={path} sha256={sha}")
    return sha


def load_zip(path: Path, expected_digest: str) -> tuple[dict[str, bytes], list[dict]]:
    """Verify archive digest and every member hash before use; never extractall."""
    if not path.is_file():
        raise ValueError(f"missing resources zip: {path}")
    if digest(path.read_bytes()) != expected_digest.strip().lower():
        raise ValueError("resource ZIP SHA256 mismatch")
    with zipfile.ZipFile(path) as archive:
        manifest = json.loads(archive.read("resource-manifest.json"))
        if not isinstance(manifest, dict) or manifest.get("track") != "next":
            raise ValueError("resource ZIP does not contain a Next track manifest")
        files: dict[str, bytes] = {}
        for name, expected in manifest["files"].items():
            if not _is_safe_rel(name):
                raise ValueError(f"invalid resource path: {name}")
            raw = archive.read(name)
            if digest(raw) != expected:
                raise ValueError(f"corrupt resource in ZIP: {name}")
            files[name] = raw
    excluded = manifest.get("excluded")
    return files, excluded if isinstance(excluded, list) else []


def stage_resources(stage: Path, files: dict[str, bytes], manifest: bytes) -> None:
    """Materialize staged resources and pinned manifest hash from one in-memory snapshot."""
    if stage.exists():
        raise ValueError(f"refusing to reuse non-empty stage directory: {stage}")
    resources = stage / "resources"
    for name, raw in sorted(files.items()):
        dest = resources / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw)
    (resources / "resource-manifest.json").write_bytes(manifest)
    (stage / "resource_pin.py").write_text(f"MANIFEST_SHA256 = {digest(manifest)!r}\n", encoding="utf-8")


def raise_walk_error(exc: OSError) -> None:
    raise exc


def toolchain_inputs() -> dict[str, str] | None:
    roots = {Path(sysconfig.get_path(k)) for k in ("purelib", "platlib", "stdlib")}
    stdlib = Path(sysconfig.get_path("stdlib"))
    known = {p.resolve() for p in (roots | {stdlib / "lib-dynload", Path(__file__).resolve().parent})}
    stdzip = stdlib.parent / f"python{sys.version_info.major}{sys.version_info.minor}.zip"
    if (
        sys.prefix == sys.base_prefix
        or any(Path(p).exists() and Path(p).resolve() not in known for p in sys.path if p and Path(p) != stdzip)
        or any(k.startswith(("DYLD_", "PYTHONPATH", "PYTHONHOME")) for k in os.environ)
    ):
        return None
    inputs = {
        "python": sys.version,
        "executable": sys.executable,
        "host": platform.platform(),
        "kernel": platform.version(),
    }
    for k, v in os.environ.items():
        if k in {"PATH", "SDKROOT", "DEVELOPER_DIR", "MACOSX_DEPLOYMENT_TARGET", "SOURCE_DATE_EPOCH"} or k.startswith(("PYTHON", "PYINSTALLER_")):
            inputs["env:" + k] = v
    for root in roots:
        for folder, dirs, names in os.walk(root, onerror=raise_walk_error):
            base = Path(folder)
            dirs[:] = [d for d in dirs if d != "__pycache__"]
            if any((base / d).is_symlink() for d in dirs):
                return None
            for name in names:
                with (base / name).open("rb") as f:
                    inputs[str(base / name)] = hashlib.file_digest(f, "sha256").hexdigest()
    return inputs


def freeze_key(manifest: bytes) -> str | None:
    try:
        inputs = toolchain_inputs()
    except OSError:
        return None
    if inputs is None:
        return None
    inputs["manifest"] = digest(manifest)
    scripts = PRODUCT / "scripts"
    paths = [Path(__file__), scripts / "brain_next.spec", scripts / "brain-build-requirements.txt"]
    for root in (GATEWAY, PRODUCT / "recon/mse", PRODUCT / "recon/protocol"):
        for folder, dirs, names in os.walk(root, onerror=raise_walk_error):
            base = Path(folder)
            dirs[:] = [
                d for d in dirs
                if not d.startswith(".") and d != "__pycache__"
                and not (base == GATEWAY and d in ("legacy_resources", "bundled_skills", "next_resources"))
            ]
            if any((base / d).is_symlink() for d in dirs):
                return None
            paths.extend(base / n for n in names if n.endswith((".py", ".pyc", ".so", ".dylib")))
    for path in paths:
        inputs[str(path)] = digest(path.read_bytes())
    return digest(json.dumps(inputs, sort_keys=True).encode("utf-8"))


def cached_binary(receipt: Path, key: str | None, binary: Path) -> str | None:
    if key is not None and binary.is_file() and not binary.is_symlink() and os.access(binary, os.X_OK):
        try:
            record = json.loads(receipt.read_bytes())
            if isinstance(record, dict) and record.get("inputs") == key and binary.stat().st_size:
                actual = digest(binary.read_bytes())
                if actual == record.get("binary"):
                    return actual
        except (OSError, ValueError):
            pass
    return None


def freeze(files: dict[str, bytes], manifest: bytes, work_dir: Path, output_dir: Path) -> None:
    work_dir.mkdir(parents=True, exist_ok=True)
    output_dir.mkdir(parents=True, exist_ok=True)
    receipt = work_dir / "freeze-receipt.json"
    binary = output_dir / NAME
    key = freeze_key(manifest)
    actual = cached_binary(receipt, key, binary)
    reused = actual is not None
    if actual is None:
        print("freezer=build", flush=True)
        with tempfile.TemporaryDirectory(dir=work_dir) as clean:
            stage = Path(clean) / "stage"
            stage_resources(stage, files, manifest)
            env = dict(
                os.environ,
                OPENLUMIND_BRAIN_STAGE=str(stage),
                PYINSTALLER_CONFIG_DIR=str(stage / "cache"),
            )
            subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "PyInstaller",
                    "--clean",
                    "--noconfirm",
                    "--distpath",
                    str(output_dir),
                    "--workpath",
                    str(stage / "pyinstaller"),
                    str(PRODUCT / "scripts" / "brain_next.spec"),
                ],
                env=env,
                cwd=stage,
                check=True,
            )
    else:
        print("freezer=skip (verified inputs and binary SHA256)", flush=True)
    subprocess.run(["/usr/bin/file", str(binary)], check=True)
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", str(binary)], check=True)
    if actual is None:
        actual = digest(binary.read_bytes())
        if key is not None and freeze_key(manifest) == key:
            with tempfile.NamedTemporaryFile(mode="w", dir=work_dir, delete=False) as tmp:
                json.dump({"inputs": key, "binary": actual, "track": "next"}, tmp)
            os.replace(tmp.name, receipt)
    manifest_obj = json.loads(manifest)
    provenance = {
        "schema": 1,
        "track": "next",
        "builder": "product/scripts/build_brain_next.py",
        "binary_name": NAME,
        "binary_sha256": actual,
        "resource_version": manifest_obj["version"],
        "stats": manifest_obj["stats"],
        "cache_reused": reused,
        "freeze_key_verified": key is not None,
    }
    prov_path = work_dir / "next-brain-provenance.json"
    with tempfile.NamedTemporaryFile(mode="w", dir=work_dir, delete=False) as tmp:
        json.dump(provenance, tmp, sort_keys=True, indent=2)
        tmp.write("\n")
    os.replace(tmp.name, prov_path)
    print(f"provenance={prov_path}")
    print(f"binary={binary} sha256={actual}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--resources-zip", type=Path)
    sources.add_argument("--check-inputs", action="store_true", help="validate standalone Next inputs without writing")
    sources.add_argument("--verify-stage", type=Path, help="verify an existing staged directory via frozen_entry_next")
    parser.add_argument("--resources-sha256", help="expected SHA256 for --resources-zip")
    parser.add_argument("--resources-dir", type=Path, default=DEFAULT_RESOURCES_DIR)
    parser.add_argument("--skills-dir", type=Path, default=DEFAULT_SKILLS_DIR)
    parser.add_argument("--zh-terms", type=Path, default=DEFAULT_ZH_TERMS)
    parser.add_argument("--work-dir", type=Path, default=DEFAULT_WORK_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--export-resources", type=Path)
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()

    if args.verify_stage:
        stage = args.verify_stage.resolve()
        pin = runpy.run_path(str(stage / "resource_pin.py"))
        fe = runpy.run_path(str(GATEWAY / "frozen_entry_next.py"))
        manifest = fe["validate_resources"](stage / "resources", pin["MANIFEST_SHA256"])
        print(json.dumps(manifest["stats"], sort_keys=True))
        return

    if args.resources_zip:
        if not args.resources_sha256:
            parser.error("--resources-zip requires --resources-sha256")
        files, excluded = load_zip(args.resources_zip, args.resources_sha256)
    else:
        files, excluded = collect_next_resources(args.resources_dir, args.skills_dir, args.zh_terms)

    validate_inputs(files)
    manifest = make_manifest(files, excluded)
    stats = json.loads(manifest)["stats"]

    if args.check_inputs:
        print(json.dumps(stats, sort_keys=True))
        return

    args.work_dir.mkdir(parents=True, exist_ok=True)
    stage = args.work_dir / f"stage-{digest(manifest)[:16]}"
    if not stage.exists():
        stage_resources(stage, files, manifest)
    else:
        expected_pin = f"MANIFEST_SHA256 = {digest(manifest)!r}\n"
        pin_path = stage / "resource_pin.py"
        if not pin_path.is_file() or pin_path.read_text(encoding="utf-8") != expected_pin:
            raise ValueError(f"corrupt cached stage resource_pin.py: {pin_path}")
        fe = runpy.run_path(str(GATEWAY / "frozen_entry_next.py"))
        fe["validate_resources"](stage / "resources", digest(manifest))
    print(f"stage={stage}", flush=True)
    print(f"manifest={stage / 'resources' / 'resource-manifest.json'}", flush=True)
    print(json.dumps(stats, sort_keys=True), flush=True)

    if args.export_resources:
        export_files = dict(files)
        export_files["resource-manifest.json"] = manifest
        export_zip(args.export_resources, export_files)

    if args.prepare_only:
        return

    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("this release target requires native macOS arm64 Python")
    import fcntl
    with (args.work_dir / "freeze.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        freeze(files, manifest, args.work_dir, args.output_dir)


if __name__ == "__main__":
    main()

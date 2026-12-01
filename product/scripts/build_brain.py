#!/usr/bin/env python3
"""构建 macOS arm64 网关；资源 ZIP 可交给没有 product/sources 的 CI 重建。

先安装 brain-build-requirements.txt；默认输出为 Tauri externalBin 的目标命名。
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
import zipfile

PRODUCT = Path(__file__).resolve().parents[1]
GATEWAY = PRODUCT / "local_brain_gateway"
WORK = PRODUCT / "recon" / "runtime_bundle" / ".build"
OUTPUT = PRODUCT / "app" / "src-tauri" / "binaries"
NAME = "openlumind-brain-aarch64-apple-darwin"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def release_v2_inputs() -> dict[str, bytes]:
    """按批准清单取字节；工作机多出的历史语料不能改变正式包。"""
    root = GATEWAY / "legacy_resources"
    files = {}
    for line in (root / "SHA256SUMS").read_text().splitlines():
        expected, name = line.split("  ", 1)
        path = (root / name).resolve()
        if not path.is_relative_to(root) or name in files:
            raise ValueError(f"invalid v2 resource: {name}")
        raw = path.read_bytes()
        if digest(raw) != expected:
            raise ValueError(f"corrupt v2 resource: {name}")
        files[name] = raw
    return files


def _authoritative_knowledge(files: dict[str, bytes]) -> None:
    """用 product/server/knowledge（权威 26 域）替换随包 knowledge/。

    为什么：冻结网关的 KNOWLEDGE_DIR 指向 resources/knowledge，而 collect_resources 原来
    只从 0908 快照或 legacy 子集取知识——于是自包含 App 检索不到云端已抓回、docker 运行时
    已接入的 mrdayone 手册(120 主题)与 office 三域。不改这里，两条运行形态的知识口径永远
    不一致。server/knowledge 缺失（极简 checkout）时保留原 root/legacy 的 knowledge 不动。
    """
    src = PRODUCT / "server" / "knowledge"
    if not src.is_dir():
        return
    for name in [n for n in files if n.startswith("knowledge/")]:
        del files[name]
    for p in sorted(src.rglob("*.md")):
        files["knowledge/" + p.relative_to(src).as_posix()] = p.read_bytes()


def collect_resources(root: Path | None) -> dict[str, bytes]:
    """只收集运行所需的静态材料，不把源码快照里的 .env/账户/测试件带进包。"""
    if root is None:
        files = release_v2_inputs()
    else:
        files = {}
        for subdir, patterns in (("prompts", ("*.txt", "*.json")), ("knowledge", ("*.md",))):
            for pattern in patterns:
                for path in sorted((root / subdir).rglob(pattern)):
                    files[path.relative_to(root).as_posix()] = path.read_bytes()
        license_path = root / "LICENSE"
        if not license_path.exists():
            license_path = root.parent / "LICENSE"
        files["LICENSE"] = license_path.read_bytes()
    # 知识：无论 v2 批准包还是自定义 root，都替换成权威 server/knowledge（26 域）。
    _authoritative_knowledge(files)
    # v3 prompt graph + 71 bundled skills (0.14.31). Bundled under separate dirs so the
    # runtime picks them up via OPENLUMIND_PROMPTS_V3_DIR / OPENLUMIND_BUNDLED_SKILLS_DIR,
    # leaving the v2 prompts/ + knowledge/ (from 0908) intact for the v2 fallback path.
    v3 = PRODUCT / "server" / "prompts"
    for p in sorted(v3.rglob("*")):
        if p.is_file():
            files["prompts_v3/" + p.relative_to(v3).as_posix()] = p.read_bytes()
    skills = GATEWAY / "bundled_skills"
    if skills.is_dir():
        for p in sorted(skills.rglob("*")):
            if p.is_file():
                files["bundled_skills/" + p.relative_to(skills).as_posix()] = p.read_bytes()
    files["zh_terms.json"] = (GATEWAY / "zh_terms.json").read_bytes()
    return files


def validate_inputs(files: dict[str, bytes]) -> None:
    """brain 的空值回退只适合开发；发布时每个目录和图引用必须实际存在。"""
    tree = ast.parse((GATEWAY / "brain.py").read_text())
    names = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
                 and any(isinstance(t, ast.Name) and t.id == "PROMPT_NAMES" for t in n.targets))
    required = {"LICENSE", "zh_terms.json", "prompts/tools.json", "prompts/prompt_graph.json"}
    required.update(f"prompts/{name}.txt" for name in names)
    missing = sorted(required - files.keys())
    if missing:
        raise ValueError("missing required resources: " + ", ".join(missing))
    graph = json.loads(files["prompts/prompt_graph.json"])
    for group in ("agent", "design", "modes"):
        for modules in graph[group].values():
            for name in modules:
                if not files.get(f"prompts/{name}.txt", b"").strip():
                    raise ValueError(f"missing graph resource: prompts/{name}.txt")
    if not any(n.startswith("knowledge/") and b.strip() for n, b in files.items()):
        raise ValueError("missing required resources: knowledge/*.md")
    if not json.loads(files["prompts/tools.json"]):
        raise ValueError("empty tools.json")
    if not json.loads(files["zh_terms.json"]):
        raise ValueError("empty zh_terms.json")
    for name in required:
        if not files[name].strip():
            raise ValueError(f"empty required resource: {name}")


def make_manifest(files: dict[str, bytes]) -> bytes:
    """清单记录内容版本和实际索引规模，启动冒烟可以逐项对照。"""
    knowledge = runpy.run_path(str(GATEWAY / "knowledge.py"))
    chunks = sum(sum(bool(body.strip()) for _, body in knowledge["_chunks"](raw.decode("utf-8")))
                 for name, raw in files.items() if name.startswith("knowledge/"))
    hashes = {name: digest(raw) for name, raw in sorted(files.items())}
    version = digest(json.dumps(hashes, sort_keys=True).encode())
    manifest = {
        "schema": 1, "version": version,
        "source": "prompts: Devin-Desktop-0908/server + 0.14.31 v3 (server/prompts); knowledge: product/server/knowledge (26 domains); gateway zh_terms.json",
        "license": "MIT; original copyright and terms included in LICENSE",
        "files": hashes,
        "stats": {"resource_version": version, "files": len(files),
                  "tools": len(json.loads(files["prompts/tools.json"])),
                  "knowledge_chunks": chunks},
    }
    return (json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def export_zip(path: Path, files: dict[str, bytes]) -> None:
    """固定成员顺序和 ZIP 时间戳，CI 可按 SHA256 固定这份资源输入。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, raw in sorted(files.items()):
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, raw)
    print(f"resources_zip={path} sha256={digest(path.read_bytes())}")


def load_zip(path: Path, expected_digest: str) -> dict[str, bytes]:
    """外部 ZIP 先核对发布摘要，再按清单读成员；从不 extractall。"""
    if digest(path.read_bytes()) != expected_digest:
        raise ValueError("resource ZIP SHA256 mismatch")
    with zipfile.ZipFile(path) as archive:
        manifest = json.loads(archive.read("resource-manifest.json"))
        files = {}
        for name, expected in manifest["files"].items():
            if Path(name).is_absolute() or ".." in Path(name).parts:
                raise ValueError(f"invalid resource path: {name}")
            raw = archive.read(name)
            if digest(raw) != expected:
                raise ValueError(f"corrupt resource: {name}")
            files[name] = raw
    return files


def main() -> None:
    """prepare-only 也执行完整输入校验，缺资源在调用 freezer 前报错。"""
    parser = argparse.ArgumentParser(description=__doc__)
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--resource-root", type=Path, help="显式指定开发资源目录；正式构建使用仓库校验清单")
    sources.add_argument("--resources-zip", type=Path)
    sources.add_argument("--check-legacy-inputs", action="store_true",
                         help="只校验仓库内的 v2 兼容输入；不收集技能、不写产物")
    parser.add_argument("--resources-sha256", help="--resources-zip 对应的发布 SHA256")
    parser.add_argument("--export-resources", type=Path)
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    if args.check_legacy_inputs:
        if args.resources_sha256 or args.export_resources or args.prepare_only:
            parser.error("--check-legacy-inputs is a standalone check")
        files = release_v2_inputs()
        files["zh_terms.json"] = (GATEWAY / "zh_terms.json").read_bytes()
        validate_inputs(files)
        stats = json.loads(make_manifest(files))["stats"]
        if stats["tools"] != 142:
            raise ValueError("expected 0908 v2 catalog with 142 tools")
        print(json.dumps(stats, sort_keys=True))
        return
    if args.resources_zip:
        if not args.resources_sha256:
            parser.error("--resources-zip requires --resources-sha256")
        files = load_zip(args.resources_zip, args.resources_sha256)
    else:
        files = collect_resources(args.resource_root)
    validate_inputs(files)
    manifest = make_manifest(files)
    files["resource-manifest.json"] = manifest
    stage = WORK / digest(manifest)
    resources = stage / "resources"
    for name, raw in files.items():
        path = resources / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
    (stage / "resource_pin.py").write_text(f"MANIFEST_SHA256 = {digest(manifest)!r}\n")
    print(f"manifest={resources / 'resource-manifest.json'}", flush=True)
    print(json.dumps(json.loads(manifest)["stats"], sort_keys=True), flush=True)
    if args.export_resources:
        export_zip(args.export_resources, files)
    if args.prepare_only:
        return
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("this release target requires native macOS arm64 Python")
    env = dict(os.environ, OPENLUMIND_BRAIN_STAGE=str(stage),
               PYINSTALLER_CONFIG_DIR=str(WORK / "cache"))
    subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm",
                    "--distpath", str(OUTPUT), "--workpath", str(stage / "pyinstaller"),
                    str(PRODUCT / "scripts" / "brain.spec")], env=env, check=True)
    binary = OUTPUT / NAME
    subprocess.run(["/usr/bin/file", str(binary)], check=True)
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", str(binary)], check=True)
    print(f"binary={binary} sha256={digest(binary.read_bytes())}")


if __name__ == "__main__":
    main()

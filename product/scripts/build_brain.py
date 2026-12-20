#!/usr/bin/env python3
"""从校验过的仓库资源构建 macOS arm64 网关；也可导入或导出固定资源 ZIP。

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
import sysconfig
import tempfile
import zipfile

PRODUCT = Path(__file__).resolve().parents[1]
GATEWAY = PRODUCT / "local_brain_gateway"
WORK = PRODUCT / "app" / "target" / "brain-build"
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
    只从旧快照或 legacy 子集取知识——于是自包含 App 检索不到本地手册与 office 三域。
    server/knowledge 缺失（极简 checkout）时保留原 root/legacy 的 knowledge 不动。
    """
    src = PRODUCT / "server" / "knowledge"
    if not src.is_dir():
        return
    for name in [n for n in files if n.startswith("knowledge/")]:
        del files[name]
    for p in sorted(src.rglob("*.md")):
        rel_parts = list(p.relative_to(src).parts)
        if rel_parts:
            if (src / rel_parts[0] / "enterprise-standard.md").is_file():
                rel_parts[0] = "openlumind-design"
            elif (src / rel_parts[0] / "agent-modes.zh.md").is_file():
                rel_parts[0] = "openlumind"
        files["knowledge/" + "/".join(rel_parts)] = p.read_bytes()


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
    if any(n.startswith("prompts_v3/") for n in files):
        for req_v3 in ("prompts_v3/tools.json", "prompts_v3/tools_01431.json", "prompts_v3/prompt_graph.json"):
            if not files.get(req_v3, b"").strip():
                raise ValueError(f"missing required v3 resource: {req_v3}")
        if not json.loads(files["prompts_v3/tools.json"]):
            raise ValueError("empty prompts_v3/tools.json")
        if not json.loads(files["prompts_v3/tools_01431.json"]):
            raise ValueError("empty prompts_v3/tools_01431.json")
        v3_graph = json.loads(files["prompts_v3/prompt_graph.json"])
        v3_refs = list(v3_graph.get("core") or [])
        for mode_mods in (v3_graph.get("modes") or {}).values():
            v3_refs.extend(mode_mods)
        for mod in (v3_graph.get("modules") or []):
            if isinstance(mod, dict):
                v3_refs.extend(mod.get("files") or [])
        for name in sorted(set(v3_refs)):
            if not files.get(f"prompts_v3/{name}.txt", b"").strip():
                raise ValueError(f"missing v3 graph resource: prompts_v3/{name}.txt")
    if any(n.startswith("bundled_skills/") for n in files):
        if not any(n.startswith("bundled_skills/") and n.count("/") == 2 and n.endswith("/SKILL.md") and b.strip()
                   for n, b in files.items()):
            raise ValueError("empty bundled_skills")
        # Code Map 宿主事件全部经由这个 CLI 执行。缺了它，运行时每个 SessionStart 都只能
        # 回 code-map-unavailable（用户侧表现为对话降级/报错），构建期是唯一能提前拦下的地方。
        if not files.get("bundled_skills/code-map/scripts/cli.mjs", b"").strip():
            raise ValueError("missing bundled code-map CLI: bundled_skills/code-map/scripts/cli.mjs")


def make_manifest(files: dict[str, bytes]) -> bytes:
    """清单记录内容版本和实际索引规模，启动冒烟可以逐项对照。"""
    knowledge = runpy.run_path(str(GATEWAY / "knowledge.py"))
    chunks = sum(sum(bool(body.strip()) for _, body in knowledge["_chunks"](raw.decode("utf-8")))
                 for name, raw in files.items() if name.startswith("knowledge/"))
    hashes = {name: digest(raw) for name, raw in sorted(files.items())}
    version = digest(json.dumps(hashes, sort_keys=True).encode())
    tools_v2 = len(json.loads(files["prompts/tools.json"]))
    tools_legacy_v3 = len(json.loads(files["prompts_v3/tools.json"])) if "prompts_v3/tools.json" in files else tools_v2
    tools = (
        len(json.loads(files["prompts_v3/tools_01431.json"]))
        if "prompts_v3/tools_01431.json" in files
        else tools_legacy_v3
    )
    bundled_skills = sum(1 for n in files if n.startswith("bundled_skills/") and n.count("/") == 2 and n.endswith("/SKILL.md"))
    manifest = {
        "schema": 1, "version": version,
        "source": "prompts: OpenLumind v3 (server/prompts); knowledge: product/server/knowledge (mapped domains); gateway zh_terms.json",
        "license": "MIT; original copyright and terms included in LICENSE",
        "files": hashes,
        "stats": {"resource_version": version, "files": len(files),
                  "tools": tools, "tools_legacy_v3": tools_legacy_v3, "tools_v2": tools_v2,
                  "bundled_skills": bundled_skills,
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


def raise_walk_error(exc: OSError) -> None:
    """os.walk 默认吞掉目录读取错误，不能为不完整的树签发指纹。"""
    raise exc


def toolchain_inputs() -> dict[str, str] | None:
    """只复用可枚举的隔离解释器。不能证明导入边界时仍可正常冻结，但不读写收据。"""
    roots = {Path(sysconfig.get_path(k)) for k in ('purelib', 'platlib', 'stdlib')}
    stdlib = Path(sysconfig.get_path('stdlib'))
    known = roots | {stdlib / 'lib-dynload', Path(__file__).resolve().parent}
    stdzip = stdlib.parent / f'python{sys.version_info.major}{sys.version_info.minor}.zip'
    known = {p.resolve() for p in known}
    if (sys.prefix == sys.base_prefix or any(Path(p).exists() and Path(p).resolve() not in known
                                            for p in sys.path if p and Path(p) != stdzip)
            or any(k.startswith(('DYLD_', 'PYTHONPATH', 'PYTHONHOME')) for k in os.environ)):
        return None
    # 不能只哈希锁文件或 RECORD：相同版本的 hook、bootloader 或 .so 也可在原地被换掉。
    inputs = {'python': sys.version, 'executable': sys.executable, 'host': platform.platform(),
              'kernel': platform.version(), 'cwd': str(Path.cwd())}
    for k, v in os.environ.items():
        if k in {'PATH', 'SDKROOT', 'DEVELOPER_DIR', 'MACOSX_DEPLOYMENT_TARGET', 'SOURCE_DATE_EPOCH'} or k.startswith(('PYTHON', 'PYINSTALLER_')):
            inputs['env:' + k] = v
    for root in roots:
        for folder, dirs, files in os.walk(root, onerror=raise_walk_error):
            base = Path(folder)
            dirs[:] = [d for d in dirs if d != '__pycache__']
            if any((base / d).is_symlink() for d in dirs):
                return None
            for name in files:
                path = base / name
                with path.open('rb') as f:
                    inputs[str(path)] = hashlib.file_digest(f, 'sha256').hexdigest()
    libdir, lib = (sysconfig.get_config_var(name) for name in ('LIBDIR', 'LDLIBRARY'))
    if not libdir or not lib or not (Path(libdir) / lib).is_file():
        return None
    dylib = Path(libdir) / lib
    for path in (Path(sys.executable), dylib, *([stdzip] if stdzip.exists() else [])):
        inputs[str(path)] = digest(path.read_bytes())
    return inputs


def freeze_key(manifest: bytes) -> str | None:
    """清单覆盖实际进入 spec 的资源字节；另外绑定本地导入路径、冻结配方和实际依赖。"""
    try:
        inputs = toolchain_inputs()
    except OSError:
        # 例如本地 venv 中无关的断链；宁可多冻结一次，也不以残缺指纹命中。
        return None
    if inputs is None:
        return None
    inputs['manifest'] = digest(manifest)
    scripts = PRODUCT / 'scripts'
    paths = [Path(__file__), scripts / 'brain.spec', scripts / 'brain-build-requirements.txt']
    for root in (GATEWAY, PRODUCT / 'recon/mse', PRODUCT / 'recon/protocol'):
        # 这些目录只以 collect_resources 选中的数据入包。其余包含 namespace package
        # 在内的 Python 源码/扩展均计入；不读取 .venv、凭据或本地测试数据。
        for folder, dirs, names in os.walk(root, onerror=raise_walk_error):
            base = Path(folder)
            dirs[:] = [d for d in dirs if not d.startswith('.') and d != '__pycache__'
                       and not (base == GATEWAY and d in ('legacy_resources', 'bundled_skills'))]
            if any((base / d).is_symlink() for d in dirs):
                return None
            paths.extend(base / n for n in names if n.endswith(('.py', '.pyc', '.so', '.dylib')))
    for path in paths:
        inputs[str(path)] = digest(path.read_bytes())
    return digest(json.dumps(inputs, sort_keys=True).encode())


def cached_binary(receipt: Path, key: str | None, binary: Path) -> str | None:
    """收据不可信作产物本身；破损收据、空文件、缺执行位都必须重新冻结。"""
    if key is not None and binary.is_file() and not binary.is_symlink() and os.access(binary, os.X_OK):
        try:
            record = json.loads(receipt.read_bytes())
            if isinstance(record, dict) and record.get('inputs') == key and binary.stat().st_size:
                actual = digest(binary.read_bytes())
                if actual == record.get('binary'):
                    return actual
        except (OSError, ValueError):
            pass
    return None


def stage_resources(stage: Path, files: dict[str, bytes], manifest: bytes) -> None:
    """pin 和资源必须来自同一份内存快照，不能再次读取可能已被修改的源材料。"""
    for name, raw in files.items():
        path = stage / 'resources' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
    (stage / 'resource_pin.py').write_text(f'MANIFEST_SHA256 = {digest(manifest)!r}\n')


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
    stage_resources(stage, files, manifest)
    print(f"manifest={resources / 'resource-manifest.json'}", flush=True)
    print(json.dumps(json.loads(manifest)["stats"], sort_keys=True), flush=True)
    if args.export_resources:
        export_zip(args.export_resources, files)
    if args.prepare_only:
        return
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("this release target requires native macOS arm64 Python")
    import fcntl  # 只在 macOS 冻结分支使用；资源 ZIP 与 prepare-only 仍可跨平台。
    # 不同清单也写同一个 externalBin；不能让另一个构建的字节配上本次收据。
    with (WORK / 'freeze.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        freeze(files, manifest)


def freeze(files: dict[str, bytes], manifest: bytes) -> None:
    """签名校验在快慢两条路径汇合后执行；仅成功的冻结能发布收据。"""
    receipt = WORK / 'freeze-receipt.json'
    binary = OUTPUT / NAME
    key = freeze_key(manifest)
    actual = cached_binary(receipt, key, binary)
    if actual is None:
        print('freezer=build', flush=True)
        # spec 用 rglob 收整个资源目录，不能让旧 stage 里残留的文件混入清单以外。
        with tempfile.TemporaryDirectory(dir=WORK) as clean:
            stage = Path(clean)
            stage_resources(stage, files, manifest)
            env = dict(os.environ, OPENLUMIND_BRAIN_STAGE=str(stage),
                       PYINSTALLER_CONFIG_DIR=str(stage / 'cache'))
            subprocess.run([sys.executable, '-m', 'PyInstaller', '--clean', '--noconfirm',
                            '--distpath', str(OUTPUT), '--workpath', str(stage / 'pyinstaller'),
                            str(PRODUCT / 'scripts' / 'brain.spec')], env=env, cwd=stage, check=True)
    else:
        print('freezer=skip (verified inputs and binary SHA256)', flush=True)
    subprocess.run(['/usr/bin/file', str(binary)], check=True)
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict', str(binary)], check=True)
    if actual is None:
        actual = digest(binary.read_bytes())
        if key is not None and freeze_key(manifest) == key:
            with tempfile.NamedTemporaryFile(mode='w', dir=WORK, delete=False) as tmp:
                json.dump({'inputs': key, 'binary': actual}, tmp)
            os.replace(tmp.name, receipt)
    print(f'binary={binary} sha256={actual}')


if __name__ == "__main__":
    main()

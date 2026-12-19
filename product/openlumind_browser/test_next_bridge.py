#!/usr/bin/env python3
"""Offline contract tests for the isolated Next browser bridge companion.

Uses only one-off temporary HOME directories, fake app bundles and manifests;
never touches real browser/system directories, real Chrome profiles, the real
OpenLumind app, network sockets outside loopback test ports, or user data.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import plistlib
import shutil
import socket
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

import bridge_registration as reg
import native_host as host
from test_native_host import exercise_protocol, recv_frame

NEXT_TOKEN = "a" * 64
RELEASE_TOKEN = "b" * 64
SOURCE_EXTENSION = HERE / "extension"


def snapshot_tree(path):
    root = Path(path)
    if not root.exists():
        return None
    return {
        str(item.relative_to(root)): item.read_bytes()
        for item in sorted(root.rglob("*"))
        if item.is_file()
    }


def make_bundle(base, name, identifier, extension_dir):
    app = Path(base) / name
    contents = app / "Contents"
    macos = contents / "MacOS"
    macos.mkdir(parents=True)
    host_path = macos / "openlumind-browser-host"
    host_path.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    host_path.chmod(0o755)
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleIdentifier": identifier,
        "CFBundleName": name.removesuffix(".app"),
    }))
    shutil.copytree(extension_dir, contents / "Resources" / "browser-extension")
    return app, host_path


def stage_next(base, name="next-extension"):
    return reg.prepare_next_extension(SOURCE_EXTENSION, Path(base) / name)


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def run_frozen(host_path, home, *args, extra_env=None):
    code = (
        "import sys\n"
        "sys.frozen = True\n"
        "sys.executable = sys.argv[1]\n"
        "sys.argv = ['openlumind-browser-host'] + sys.argv[2:]\n"
        "sys.path.insert(0, %r)\n"
        "import native_host\n"
        "native_host.main()\n"
    ) % str(HERE)
    env = {
        "HOME": str(home),
        "CFFIXED_USER_HOME": str(home),
        "PATH": os.environ.get("PATH", ""),
    }
    if extra_env:
        env.update(extra_env)
    return subprocess.run(
        [sys.executable, "-c", code, str(host_path), *args],
        cwd=str(home), env=env, capture_output=True, text=True, timeout=20,
    )


def expect_denied(port, token):
    with socket.create_connection(("127.0.0.1", port), timeout=3) as sock:
        sock.sendall(json.dumps({"op": "status", "token": token}).encode() + b"\n")
        line = sock.makefile("rb").readline()
    reply = json.loads(line.decode())
    assert reply.get("ok") is False and reply.get("error") == "unauthorized", reply


def run_next_host(home, extension_dir, origin, *, port=None, env_overrides=None, token=None,
                  exercise=True):
    port = port or free_port()
    env = {
        "HOME": str(home),
        "CFFIXED_USER_HOME": str(home),
        "PATH": os.environ.get("PATH", ""),
    }
    if env_overrides:
        env.update(env_overrides)
    command = [
        sys.executable, str(HERE / "native_host.py"),
        "--profile", "next",
        "--extension-dir", str(extension_dir),
        "--control-port", str(port),
    ]
    if origin is not None:
        command.append(origin)
    process = subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, env=env, cwd=str(home),
    )
    try:
        if exercise:
            exercise_protocol(process, port, token)
            expect_denied(port, RELEASE_TOKEN)
        else:
            assert recv_frame(process, timeout=15) == {"t": "ide", "up": True, "ext": "1.1.1"}
            expect_denied(port, RELEASE_TOKEN)
            expect_denied(port, token)
    except Exception:
        process.terminate()
        try:
            _, stderr = process.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            _, stderr = process.communicate()
        raise AssertionError(f"Next host protocol failed: {stderr.decode(errors='replace')}")
    finally:
        if process.stdin:
            try:
                process.stdin.close()
            except OSError:
                pass
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=5)
    assert process.returncode == 0, process.stderr.read().decode(errors="replace")
    return port


def test_contract_constants_and_paths():
    assert reg.HOST_NAME == "ai.openlumind.browser"
    assert reg.NEXT_HOST_NAME == "ai.openlumind.next.browser"
    assert reg.NEXT_HOST_NAME != reg.HOST_NAME
    assert reg.RELEASE_IDENTIFIER == "ai.openlumind"
    assert reg.NEXT_IDENTIFIER == "ai.openlumind.next"
    assert reg.NEXT_PRODUCT_NAME == "OpenLumind Next"
    assert reg.NEXT_HOME_DIR == ".openlumind-next"
    assert reg.RELEASE_CONTROL_PORT == 48630
    assert reg.NEXT_CONTROL_PORT == 18630
    assert host.DEFAULT_CTRL_PORT == 48630
    assert host.NEXT_CTRL_PORT == 18630

    # Rust 是 Next 应用契约的单一事实源；任一侧改端口、HOME 或令牌路径都会转红。
    rust = (ROOT / "product/app/src-tauri/src/runtime_profile.rs").read_text(encoding="utf-8")
    for literal in [
        'pub const NEXT_ID: &str = "ai.openlumind.next";',
        'pub const NEXT_PRODUCT_NAME: &str = "OpenLumind Next";',
        'pub const NEXT_HOME_DIR: &str = ".openlumind-next";',
        "pub const RELEASE_BROWSER_BRIDGE_PORT: u16 = 48630;",
        "pub const NEXT_BROWSER_BRIDGE_PORT: u16 = 18630;",
        'command.env("OPENLUMIND_NM_TOKEN_FILE", data.join("browser-bridge.token"));',
    ]:
        assert literal in rust, literal
    next_conf = json.loads((ROOT / "product/app/src-tauri/tauri.next.conf.json").read_text(encoding="utf-8"))
    release_conf = json.loads((ROOT / "product/app/src-tauri/tauri.browser-bridge.conf.json").read_text(encoding="utf-8"))
    assert "../../openlumind_browser/extension-next/" in next_conf["bundle"]["resources"]
    assert "../../openlumind_browser/extension/" not in next_conf["bundle"]["resources"]
    assert release_conf["bundle"]["resources"] == {
        "../../openlumind_browser/extension/": "browser-extension/"}
    build_next = (ROOT / "product/scripts/build_next_app.sh").read_text(encoding="utf-8")
    assert "prepare-extension --replace" in build_next
    assert "extension-next" in build_next
    wrapper = (HERE / "native_host_wrapper.sh").read_text(encoding="utf-8")
    assert "$HOME/.openlumind/logs" in wrapper
    assert "$HOME/.openlumind-next/.openlumind/logs" in wrapper

    with tempfile.TemporaryDirectory(prefix="ol-next-paths-") as tmp:
        base = Path(tmp).resolve()
        assert reg.profile_home("release", base) == base
        assert reg.token_path("release", base) == base / ".openlumind" / "browser-bridge.token"
        assert reg.logs_dir("release", base) == base / ".openlumind" / "logs"
        assert reg.profile_home("next", base) == base / ".openlumind-next"
        assert reg.token_path("next", base) == (
            base / ".openlumind-next" / ".openlumind" / "browser-bridge.token")
        assert reg.logs_dir("next", base) == base / ".openlumind-next" / ".openlumind" / "logs"
        assert reg.data_dir("next", base) == base / ".openlumind-next" / ".openlumind"

        isolated = base / ".openlumind-next"
        isolated.mkdir()
        assert reg.profile_home("next", isolated) == isolated
        assert reg.token_path("next", isolated) == isolated / ".openlumind" / "browser-bridge.token"
        assert not (isolated / ".openlumind-next").exists()

        assert reg.control_port("release") == 48630
        assert reg.control_port("next") == 18630

        bad = base / "bad-home"
        bad.mkdir()
        target = base / "target"
        target.mkdir()
        (bad / ".openlumind-next").symlink_to(target)
        try:
            reg.profile_home("next", bad)
            raise AssertionError("symlinked .openlumind-next must fail closed")
        except ValueError:
            pass
        file_home = base / "file-home"
        file_home.mkdir()
        (file_home / ".openlumind-next").write_text("occupied", encoding="utf-8")
        try:
            reg.profile_home("next", file_home)
            raise AssertionError("file .openlumind-next must fail closed")
        except ValueError:
            pass
        data_symlink_home = base / "data-symlink-home"
        (data_symlink_home / ".openlumind-next").mkdir(parents=True)
        (data_symlink_home / ".openlumind-next" / ".openlumind").symlink_to(target)
        try:
            reg.token_path("next", data_symlink_home)
            raise AssertionError("symlinked Next data dir must fail closed")
        except ValueError:
            pass
        for invalid in (base / "missing", Path("relative")):
            try:
                reg.profile_home("next", invalid)
                raise AssertionError(f"invalid Next HOME must fail: {invalid}")
            except ValueError:
                pass

        saved = {key: os.environ.get(key) for key in (
            "OPENLUMIND_NM_CONTROL_PORT", "OPENLUMIND_NM_TOKEN_FILE")}
        try:
            os.environ["OPENLUMIND_NM_CONTROL_PORT"] = "48630"
            os.environ["OPENLUMIND_NM_TOKEN_FILE"] = str(base / ".openlumind" / "browser-bridge.token")
            assert host.resolve_control_port("release") == 48630
            assert host.resolve_control_port("next") == 18630, "Next must ignore inherited release port"
            assert host.resolve_control_port("next", cli_value=54321) == 54321
            assert host.resolve_control_port("release", cli_value=54321) == 54321
            assert host.control_token_path("release", home=base) == str(
                base / ".openlumind" / "browser-bridge.token")
            assert host.control_token_path("next", home=base) == str(
                base / ".openlumind-next" / ".openlumind" / "browser-bridge.token"), (
                    "Next must ignore inherited OPENLUMIND_NM_TOKEN_FILE")
            assert host.read_control_token("next", home=base) is None
            os.environ.pop("OPENLUMIND_NM_CONTROL_PORT")
            os.environ.pop("OPENLUMIND_NM_TOKEN_FILE")
            assert host.resolve_control_port("release") == 48630
            assert host.resolve_control_port("next") == 18630
        finally:
            for key, value in saved.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value


def test_extension_preparation_guards():
    before = snapshot_tree(SOURCE_EXTENSION)
    with tempfile.TemporaryDirectory(prefix="ol-next-ext-") as tmp:
        base = Path(tmp).resolve()
        staged = stage_next(base)
        after = snapshot_tree(SOURCE_EXTENSION)
        assert before == after, "release extension source must stay byte-for-byte unchanged"
        assert reg.extension_host(SOURCE_EXTENSION) == reg.HOST_NAME
        assert reg.extension_host(staged) == reg.NEXT_HOST_NAME
        assert (staged / "manifest.json").read_bytes() == (SOURCE_EXTENSION / "manifest.json").read_bytes()
        source_background = (SOURCE_EXTENSION / "background.js").read_text(encoding="utf-8")
        expected = source_background.replace(
            reg.RELEASE_HOST_DECLARATION, reg.NEXT_HOST_DECLARATION, 1)
        assert (staged / "background.js").read_text(encoding="utf-8") == expected
        assert snapshot_tree(staged).keys() == before.keys()
        assert reg.validate_next_extension(staged) is True
        assert reg.verify_extension_target(staged, "next") == reg.NEXT_HOST_NAME
        for args in [
            (staged, "release"),
            (SOURCE_EXTENSION, "next"),
        ]:
            try:
                reg.verify_extension_target(*args)
                raise AssertionError(f"mixed extension target must fail: {args}")
            except ValueError:
                pass
        source_origin = reg.extension_origin(None)
        assert reg.extension_origin_for("next", extension_dir=staged, frozen=False) == source_origin
        try:
            reg.extension_origin_for("next", extension_dir=SOURCE_EXTENSION, frozen=False)
            raise AssertionError("Next must reject the release extension")
        except ValueError:
            pass

        # Refuse overwrites and browser/system/user-data destinations.
        existing_file = base / "existing"
        existing_file.write_text("keep", encoding="utf-8")
        for output in [
            staged,
            existing_file,
            base / "NativeMessagingHosts" / "staged",
            base / ".openlumind" / "staged",
            base / ".openlumind-next" / "staged",
            base / "OpenLumind Next.app" / "staged",
            base / "Library" / "Application Support" / "Google" / "Chrome" / "staged",
            SOURCE_EXTENSION,
        ]:
            try:
                reg.prepare_next_extension(SOURCE_EXTENSION, output)
                raise AssertionError(f"unsafe staging output must be refused: {output}")
            except ValueError:
                pass
        try:
            reg.prepare_next_extension(staged, base / "second-stage")
            raise AssertionError("already-Next source must not be restaged")
        except ValueError:
            pass
        # --replace refreshes only a recognizable staged Next copy; arbitrary dirs stay untouched.
        (staged / "stale.txt").write_text("old", encoding="utf-8")
        refreshed = reg.prepare_next_extension(SOURCE_EXTENSION, staged, replace=True)
        assert refreshed == staged and not (staged / "stale.txt").exists()
        assert reg.validate_next_extension(staged) is True
        arbitrary = base / "arbitrary-dir"
        arbitrary.mkdir()
        (arbitrary / "keep.txt").write_text("keep", encoding="utf-8")
        try:
            reg.prepare_next_extension(SOURCE_EXTENSION, arbitrary, replace=True)
            raise AssertionError("replace must refuse arbitrary directory")
        except ValueError:
            pass
        assert (arbitrary / "keep.txt").read_text(encoding="utf-8") == "keep"
        # A staged copy whose HOST was reverted to release is no longer a Next copy: replace refuses it.
        mut_back = base / "mut-back-replace"
        shutil.copytree(staged, mut_back)
        (mut_back / "background.js").write_text(
            (mut_back / "background.js").read_text(encoding="utf-8").replace(
                reg.NEXT_HOST_DECLARATION, reg.RELEASE_HOST_DECLARATION, 1), encoding="utf-8")
        try:
            reg.prepare_next_extension(SOURCE_EXTENSION, mut_back, replace=True)
            raise AssertionError("replace must refuse a directory that no longer targets Next")
        except ValueError:
            pass

        # Mutants: restoring the release host, adding a permission, extra file, missing file.
        mutants = []
        mut_back = base / "mut-back"
        shutil.copytree(staged, mut_back)
        (mut_back / "background.js").write_text(
            (mut_back / "background.js").read_text(encoding="utf-8").replace(
                reg.NEXT_HOST_DECLARATION, reg.RELEASE_HOST_DECLARATION, 1), encoding="utf-8")
        mutants.append(mut_back)
        mut_perm = base / "mut-perm"
        shutil.copytree(staged, mut_perm)
        manifest = json.loads((mut_perm / "manifest.json").read_text(encoding="utf-8"))
        manifest["permissions"].append("scripting")
        (mut_perm / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        mutants.append(mut_perm)
        mut_extra = base / "mut-extra"
        shutil.copytree(staged, mut_extra)
        (mut_extra / "injected.js").write_text("// extra", encoding="utf-8")
        mutants.append(mut_extra)
        mut_missing = base / "mut-missing"
        shutil.copytree(staged, mut_missing)
        (mut_missing / "popup.js").unlink()
        mutants.append(mut_missing)
        for mutant in mutants:
            try:
                reg.validate_next_extension(mutant)
                raise AssertionError(f"mutant extension must fail validation: {mutant.name}")
            except ValueError:
                pass


def test_bundle_identity_and_manifest_targets():
    with tempfile.TemporaryDirectory(prefix="ol-next-bundles-") as tmp:
        base = Path(tmp).resolve()
        staged = stage_next(base)
        next_app, next_host_path = make_bundle(base, "OpenLumind Next.app", reg.NEXT_IDENTIFIER, staged)
        release_app, release_host_path = make_bundle(base, "OpenLumind.app", reg.RELEASE_IDENTIFIER, SOURCE_EXTENSION)
        wrong_next_app, wrong_next_host = make_bundle(
            base / "bad", "OpenLumind Next.app", reg.NEXT_IDENTIFIER, SOURCE_EXTENSION)

        assert reg.detect_bundle_profile(next_host_path) == "next"
        assert reg.detect_bundle_profile(release_host_path) == "release"
        assert reg.detect_profile(None, frozen=True, executable=next_host_path) == "next"
        assert reg.detect_profile("next", frozen=True, executable=next_host_path) == "next"
        assert reg.detect_profile(None, frozen=True, executable=release_host_path) == "release"
        assert reg.detect_profile(None, frozen=False) == "release"
        assert reg.detect_profile("next", frozen=False) == "next"
        for kwargs in [
            dict(explicit="release", frozen=True, executable=next_host_path),
            dict(explicit="next", frozen=True, executable=release_host_path),
        ]:
            try:
                reg.detect_profile(**kwargs)
                raise AssertionError(f"profile/bundle mismatch must fail: {kwargs}")
            except ValueError:
                pass

        # Unknown identifier and missing Info.plist fail closed (no release fallback).
        unknown_app, unknown_host = make_bundle(
            base / "unknown", "OpenLumind Other.app", "ai.openlumind.other", SOURCE_EXTENSION)
        try:
            reg.detect_bundle_profile(unknown_host)
            raise AssertionError("unknown bundle identifier must fail")
        except ValueError:
            pass
        bare = base / "bare" / "Contents" / "MacOS"
        bare.mkdir(parents=True)
        bare_host = bare / "openlumind-browser-host"
        bare_host.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        try:
            reg.detect_bundle_profile(bare_host)
            raise AssertionError("missing Info.plist must fail closed")
        except ValueError:
            pass

        next_manifest = reg.build_host_manifest("next", next_host_path, frozen=True)
        release_manifest = reg.build_host_manifest("release", release_host_path, frozen=True)
        assert next_manifest == {
            "name": reg.NEXT_HOST_NAME,
            "description": "OpenLumind Next browser bridge",
            "path": str(next_host_path.resolve()),
            "type": "stdio",
            "allowed_origins": [reg.extension_origin_for("next", executable=next_host_path, frozen=True)],
        }
        assert release_manifest["name"] == reg.HOST_NAME
        assert release_manifest["description"] == "OpenLumind browser bridge"
        assert release_manifest["path"] == str(release_host_path.resolve())
        assert reg.validate_registration_manifest(next_manifest, "next", executable=next_host_path, frozen=True)
        assert reg.validate_registration_manifest(release_manifest, "release", executable=release_host_path, frozen=True)

        # Cross-version and wrong-extension builds fail closed.
        for profile, executable, extension_dir, frozen in [
            ("next", release_host_path, None, True),
            ("release", next_host_path, None, True),
            ("next", wrong_next_host, None, True),
            ("next", next_host_path, SOURCE_EXTENSION, False),
            ("release", release_host_path, staged, False),
            ("next", next_host_path, staged, True),  # bundled host rejects explicit dir
        ]:
            try:
                reg.build_host_manifest(profile, executable, extension_dir=extension_dir, frozen=frozen)
                raise AssertionError(f"mixed build must fail: {(profile, executable, extension_dir, frozen)}")
            except ValueError:
                pass
        try:
            reg.extension_origin_for("next", executable=wrong_next_host, frozen=True)
            raise AssertionError("Next bundle with release extension must fail closed")
        except ValueError:
            pass

        # Manifest validation mutants.
        wrong_origin = "chrome-extension://" + "a" * 32 + "/"
        for manifest, profile, executable in [
            ({**next_manifest, "name": reg.HOST_NAME}, "next", next_host_path),
            ({**next_manifest, "allowed_origins": [wrong_origin]}, "next", next_host_path),
            ({**next_manifest, "path": str(release_host_path.resolve())}, "next", next_host_path),
            ({**release_manifest, "name": reg.NEXT_HOST_NAME}, "release", release_host_path),
            (next_manifest, "release", next_host_path),
            (release_manifest, "next", release_host_path),
        ]:
            try:
                reg.validate_registration_manifest(manifest, profile, executable=executable, frozen=True)
                raise AssertionError(f"manifest mutant must fail: {manifest}")
            except ValueError:
                pass


def test_registration_writes_are_profile_scoped():
    with tempfile.TemporaryDirectory(prefix="ol-next-register-") as tmp:
        base = Path(tmp).resolve()
        staged = stage_next(base)
        next_app, next_host_path = make_bundle(base, "OpenLumind Next.app", reg.NEXT_IDENTIFIER, staged)
        release_app, release_host_path = make_bundle(base, "OpenLumind.app", reg.RELEASE_IDENTIFIER, SOURCE_EXTENSION)
        home = base / "home"
        home.mkdir()
        release_extension_before = snapshot_tree(SOURCE_EXTENSION)

        reg.register_bundled_host(next_host_path, profile="next", home=home, frozen=True)
        next_manifest = reg.build_host_manifest("next", next_host_path, frozen=True)
        next_bytes = (json.dumps(next_manifest, indent=2) + "\n").encode()
        for browser in reg.MAC_BROWSER_DIRS:
            directory = home / "Library" / "Application Support" / browser / "NativeMessagingHosts"
            assert (directory / (reg.NEXT_HOST_NAME + ".json")).read_bytes() == next_bytes
            assert not (directory / (reg.HOST_NAME + ".json")).exists(), "Next must not create release manifest"
        assert snapshot_tree(SOURCE_EXTENSION) == release_extension_before

        # A pre-existing release manifest must stay byte-for-byte untouched by Next registration.
        release_manifest = reg.build_host_manifest("release", release_host_path, frozen=True)
        release_origin = reg.extension_origin_for("release", executable=release_host_path, frozen=True)
        legacy_release = {
            "name": "ai.openlumind.browser",
            "description": "OpenLumind browser bridge",
            "path": str(release_host_path.resolve()),
            "type": "stdio",
            "allowed_origins": [release_origin],
        }
        assert release_manifest == legacy_release
        release_bytes = (json.dumps(legacy_release, indent=2) + "\n").encode()
        assert release_bytes == (json.dumps(release_manifest, indent=2) + "\n").encode()
        for browser in reg.MAC_BROWSER_DIRS:
            directory = home / "Library" / "Application Support" / browser / "NativeMessagingHosts"
            (directory / (reg.HOST_NAME + ".json")).write_bytes(b"release-sentinel-" + browser.encode())
        next_before = snapshot_tree(home)
        reg.register_bundled_host(next_host_path, profile="next", home=home, frozen=True)
        for browser in reg.MAC_BROWSER_DIRS:
            directory = home / "Library" / "Application Support" / browser / "NativeMessagingHosts"
            assert (directory / (reg.HOST_NAME + ".json")).read_bytes() == b"release-sentinel-" + browser.encode()
            assert (directory / (reg.NEXT_HOST_NAME + ".json")).read_bytes() == next_bytes
        # Release registration writes its own file and leaves the Next manifest untouched.
        next_after = {
            browser: (home / "Library" / "Application Support" / browser / "NativeMessagingHosts" /
                      (reg.NEXT_HOST_NAME + ".json")).read_bytes()
            for browser in reg.MAC_BROWSER_DIRS
        }
        reg.register_bundled_host(release_host_path, profile="release", home=home, frozen=True)
        for browser in reg.MAC_BROWSER_DIRS:
            directory = home / "Library" / "Application Support" / browser / "NativeMessagingHosts"
            assert (directory / (reg.HOST_NAME + ".json")).read_bytes() == release_bytes
            assert (directory / (reg.NEXT_HOST_NAME + ".json")).read_bytes() == next_after[browser]
        assert next_before is not None

        # Refuse a mismatched bundle before writing anything.
        before = snapshot_tree(home)
        for args in [
            (release_host_path, "next"),
            (next_host_path, "release"),
        ]:
            try:
                reg.register_bundled_host(args[0], profile=args[1], home=home, frozen=True)
                raise AssertionError(f"mismatched registration must fail: {args}")
            except ValueError:
                pass
        assert snapshot_tree(home) == before


def test_frozen_cli_register_and_check_extension():
    with tempfile.TemporaryDirectory(prefix="ol-next-frozen-") as tmp:
        base = Path(tmp).resolve()
        staged = stage_next(base)
        next_app, next_host_path = make_bundle(base, "OpenLumind Next.app", reg.NEXT_IDENTIFIER, staged)
        release_app, release_host_path = make_bundle(base, "OpenLumind.app", reg.RELEASE_IDENTIFIER, SOURCE_EXTENSION)
        wrong_next_app, wrong_next_host = make_bundle(
            base / "bad", "OpenLumind Next.app", reg.NEXT_IDENTIFIER, SOURCE_EXTENSION)
        home = base / "home"
        home.mkdir()
        origin = reg.extension_origin_for("next", executable=next_host_path, frozen=True)
        assert origin == reg.extension_origin(None)

        before = snapshot_tree(home)
        result = run_frozen(next_host_path, home, "--check-extension")
        assert result.returncode == 0, result.stderr
        assert result.stdout.strip() == origin
        assert snapshot_tree(home) == before, "check-extension must not write"

        result = run_frozen(release_host_path, home, "--check-extension")
        assert result.returncode == 0, result.stderr
        assert result.stdout.strip() == reg.extension_origin_for("release", executable=release_host_path, frozen=True)

        for host_path in (wrong_next_host,):
            result = run_frozen(host_path, home, "--check-extension")
            assert result.returncode == 2 and "expected" in result.stderr, result.stderr
        # Release bundle carrying the Next extension must fail closed too.
        release_with_next = base / "bad-release"
        shutil.copytree(release_app, release_with_next)
        shutil.rmtree(release_with_next / "Contents" / "Resources" / "browser-extension")
        shutil.copytree(staged, release_with_next / "Contents" / "Resources" / "browser-extension")
        result = run_frozen(release_with_next / "Contents" / "MacOS" / "openlumind-browser-host", home, "--check-extension")
        assert result.returncode == 2, result.stderr
        assert snapshot_tree(home) == before

        result = run_frozen(next_host_path, home, "--register")
        assert result.returncode == 0, result.stderr
        manifest = reg.build_host_manifest("next", next_host_path, frozen=True)
        expected = (json.dumps(manifest, indent=2) + "\n").encode()
        for browser in reg.MAC_BROWSER_DIRS:
            directory = home / "Library" / "Application Support" / browser / "NativeMessagingHosts"
            assert (directory / (reg.NEXT_HOST_NAME + ".json")).read_bytes() == expected
            assert not (directory / (reg.HOST_NAME + ".json")).exists()

        for args in [
            ("--profile", "release", "--register"),
            ("--extension-dir", str(staged), "--register"),
            ("--profile", "release", "--check-extension"),
        ]:
            before = snapshot_tree(home)
            result = run_frozen(next_host_path, home, *args)
            assert result.returncode == 2, (args, result.stdout, result.stderr)
            assert snapshot_tree(home) == before

        before = snapshot_tree(home)
        result = run_frozen(next_host_path, home, "--prepare-registration")
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout) == manifest
        assert snapshot_tree(home) == before
        manifest_file = base / "prepared.json"
        manifest_file.write_text(result.stdout, encoding="utf-8")
        result = run_frozen(next_host_path, home, "--validate-registration", str(manifest_file))
        assert result.returncode == 0 and result.stdout.strip() == "valid", result.stderr
        assert snapshot_tree(home) == before
        mutant = dict(manifest, name=reg.HOST_NAME)
        manifest_file.write_text(json.dumps(mutant), encoding="utf-8")
        result = run_frozen(next_host_path, home, "--validate-registration", str(manifest_file))
        assert result.returncode == 2, result.stderr
        assert snapshot_tree(home) == before


def test_source_next_host_roundtrip_and_fail_closed():
    with tempfile.TemporaryDirectory(prefix="ol-next-host-") as tmp:
        base = Path(tmp).resolve()
        staged = stage_next(base)
        origin = reg.extension_origin_for("next", extension_dir=staged, frozen=False)
        home = base / "home"
        (home / ".openlumind").mkdir(parents=True)
        (home / ".openlumind-next" / ".openlumind").mkdir(parents=True)
        release_token = home / ".openlumind" / "browser-bridge.token"
        release_token.write_text(RELEASE_TOKEN + "\n", encoding="utf-8")
        release_token.chmod(0o600)
        next_token = home / ".openlumind-next" / ".openlumind" / "browser-bridge.token"
        next_token.write_text(NEXT_TOKEN + "\n", encoding="utf-8")
        next_token.chmod(0o600)
        before = snapshot_tree(home)
        env_overrides = {
            # Decoys that would redirect a fallback host to the release app.
            "OPENLUMIND_NM_CONTROL_PORT": "48630",
            "OPENLUMIND_NM_TOKEN_FILE": str(release_token),
            "OPENLUMIND_DATA_DIR": str(home / ".openlumind"),
            "OPENLUMIND_GATEWAY": "http://127.0.0.1:8787/v1",
        }
        run_next_host(home, staged, origin, env_overrides=env_overrides, token=NEXT_TOKEN)
        assert snapshot_tree(home) == before, "Next host must not modify release or user files"

        # Wrong origin is rejected before serving.
        result = subprocess.run(
            [sys.executable, str(HERE / "native_host.py"), "--profile", "next",
             "--extension-dir", str(staged), "--control-port", str(free_port()),
             "chrome-extension://" + "a" * 32 + "/"],
            cwd=str(home), env={"HOME": str(home), "CFFIXED_USER_HOME": str(home),
                                "PATH": os.environ.get("PATH", "")},
            capture_output=True, text=True, timeout=15,
        )
        assert result.returncode == 2 and "unexpected extension origin" in result.stderr, result.stderr

        # Missing Next token: release token and env decoys are never accepted or created.
        home2 = base / "home2"
        (home2 / ".openlumind").mkdir(parents=True)
        release_token2 = home2 / ".openlumind" / "browser-bridge.token"
        release_token2.write_text(RELEASE_TOKEN + "\n", encoding="utf-8")
        before2 = snapshot_tree(home2)
        run_next_host(home2, staged, origin, env_overrides={
            "OPENLUMIND_NM_CONTROL_PORT": "48630",
            "OPENLUMIND_NM_TOKEN_FILE": str(release_token2),
        }, token=NEXT_TOKEN, exercise=False)
        assert snapshot_tree(home2) == before2, "missing Next config must not fall back or create release files"
        assert not (home2 / ".openlumind-next").exists()
        # A symlinked Next token pointing back at the release token is never followed.
        home3 = base / "home3"
        (home3 / ".openlumind").mkdir(parents=True)
        release_token3 = home3 / ".openlumind" / "browser-bridge.token"
        release_token3.write_text(RELEASE_TOKEN + "\n", encoding="utf-8")
        (home3 / ".openlumind-next" / ".openlumind").mkdir(parents=True)
        (home3 / ".openlumind-next" / ".openlumind" / "browser-bridge.token").symlink_to(release_token3)
        before3 = snapshot_tree(home3)
        port3 = free_port()
        env3 = {"HOME": str(home3), "CFFIXED_USER_HOME": str(home3),
                "PATH": os.environ.get("PATH", "")}
        process3 = subprocess.Popen(
            [sys.executable, str(HERE / "native_host.py"), "--profile", "next",
             "--extension-dir", str(staged), "--control-port", str(port3), origin],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            env=env3, cwd=str(home3),
        )
        try:
            assert recv_frame(process3, timeout=15) == {"t": "ide", "up": True, "ext": "1.1.1"}
            expect_denied(port3, RELEASE_TOKEN)
        finally:
            process3.stdin.close()
            process3.wait(timeout=5)
        assert process3.returncode == 0, process3.stderr.read().decode(errors="replace")
        assert snapshot_tree(home3) == before3

        # Missing Next extension directory / release-targeted extension fail closed.
        for args, expected in [
            (["--profile", "next", "--control-port", str(free_port()), origin],
             "requires an explicit --extension-dir"),
            (["--profile", "next", "--extension-dir", str(SOURCE_EXTENSION),
              "--control-port", str(free_port()), origin], "expected ai.openlumind.next.browser"),
        ]:
            result = subprocess.run(
                [sys.executable, str(HERE / "native_host.py"), *args],
                cwd=str(home), env={"HOME": str(home), "CFFIXED_USER_HOME": str(home),
                                    "PATH": os.environ.get("PATH", "")},
                capture_output=True, text=True, timeout=15,
            )
            assert result.returncode == 2 and expected in result.stderr, result.stderr

        # Relative HOME is rejected for Next (never resolves into current directory).
        result = subprocess.run(
            [sys.executable, str(HERE / "native_host.py"), "--profile", "next",
             "--extension-dir", str(staged), "--control-port", str(free_port()), origin],
            cwd=str(home), env={"HOME": "relative", "PATH": os.environ.get("PATH", "")},
            capture_output=True, text=True, timeout=15,
        )
        assert result.returncode == 2 and "Next HOME" in result.stderr, result.stderr


def test_cli_prepare_validate_entrypoints_side_effect_free():
    with tempfile.TemporaryDirectory(prefix="ol-next-cli-") as tmp:
        base = Path(tmp).resolve()
        staged = stage_next(base)
        next_app, next_host_path = make_bundle(base, "OpenLumind Next.app", reg.NEXT_IDENTIFIER, staged)
        release_app, release_host_path = make_bundle(base, "OpenLumind.app", reg.RELEASE_IDENTIFIER, SOURCE_EXTENSION)
        wrong_next_app, wrong_next_host = make_bundle(
            base / "bad", "OpenLumind Next.app", reg.NEXT_IDENTIFIER, SOURCE_EXTENSION)
        home = base / "home"
        (home / ".openlumind").mkdir(parents=True)
        (home / ".openlumind" / "browser-bridge.token").write_text(RELEASE_TOKEN, encoding="utf-8")
        before = snapshot_tree(home)
        env = {"HOME": str(home), "CFFIXED_USER_HOME": str(home), "PATH": os.environ.get("PATH", "")}

        prepared = subprocess.run(
            [sys.executable, str(HERE / "native_host.py"), "--profile", "next",
             "--executable", str(next_host_path), "--extension-dir", str(staged),
             "--prepare-registration"],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert prepared.returncode == 0, prepared.stderr
        manifest = json.loads(prepared.stdout)
        assert manifest == reg.build_host_manifest("next", next_host_path, extension_dir=staged, frozen=False)
        assert snapshot_tree(home) == before, "prepare-registration must not write"

        manifest_path = base / "manifest.json"
        manifest_path.write_text(prepared.stdout, encoding="utf-8")
        validated = subprocess.run(
            [sys.executable, str(HERE / "native_host.py"), "--profile", "next",
             "--executable", str(next_host_path), "--extension-dir", str(staged),
             "--validate-registration", str(manifest_path)],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert validated.returncode == 0 and validated.stdout.strip() == "valid", validated.stderr
        assert snapshot_tree(home) == before
        for mutant in [
            dict(manifest, name=reg.HOST_NAME),
            dict(manifest, path=str(release_host_path.resolve())),
            dict(manifest, allowed_origins=["chrome-extension://" + "a" * 32 + "/"]),
        ]:
            manifest_path.write_text(json.dumps(mutant), encoding="utf-8")
            result = subprocess.run(
                [sys.executable, str(HERE / "native_host.py"), "--profile", "next",
                 "--executable", str(next_host_path), "--extension-dir", str(staged),
                 "--validate-registration", str(manifest_path)],
                cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
            )
            assert result.returncode == 2, result.stderr
        assert snapshot_tree(home) == before

        # Release default in source mode still uses release host name/paths.
        release_prepared = subprocess.run(
            [sys.executable, str(HERE / "native_host.py"),
             "--executable", str(release_host_path), "--prepare-registration"],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert release_prepared.returncode == 0, release_prepared.stderr
        release_manifest = json.loads(release_prepared.stdout)
        assert release_manifest["name"] == reg.HOST_NAME
        assert release_manifest["allowed_origins"] == [reg.extension_origin(None)]
        assert snapshot_tree(home) == before

        script = str(HERE / "bridge_registration.py")
        manifest_result = subprocess.run(
            [sys.executable, script, "manifest", "--app", str(next_app)],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert manifest_result.returncode == 0, manifest_result.stderr
        assert json.loads(manifest_result.stdout) == reg.build_host_manifest(
            "next", next_host_path, frozen=True)
        assert snapshot_tree(home) == before
        cli_manifest_path = base / "cli-manifest.json"
        cli_manifest_path.write_text(manifest_result.stdout, encoding="utf-8")
        cli_validated = subprocess.run(
            [sys.executable, script, "validate-manifest", "--manifest", str(cli_manifest_path),
             "--app", str(next_app)],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert cli_validated.returncode == 0 and cli_validated.stdout.strip() == "valid", cli_validated.stderr
        assert snapshot_tree(home) == before
        for app in (release_app, wrong_next_app):
            result = subprocess.run(
                [sys.executable, script, "manifest", "--app", str(app)],
                cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
            )
            assert result.returncode == 2, (app, result.stderr)

        check_result = subprocess.run(
            [sys.executable, script, "check-extension", str(staged)],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert check_result.returncode == 0, check_result.stderr
        assert json.loads(check_result.stdout)["host"] == reg.NEXT_HOST_NAME
        mut_back = base / "mut-back"
        shutil.copytree(staged, mut_back)
        (mut_back / "background.js").write_text(
            (mut_back / "background.js").read_text(encoding="utf-8").replace(
                reg.NEXT_HOST_DECLARATION, reg.RELEASE_HOST_DECLARATION, 1), encoding="utf-8")
        bad_check = subprocess.run(
            [sys.executable, script, "check-extension", str(mut_back)],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert bad_check.returncode == 2, bad_check.stderr

        cli_stage = base / "cli-stage"
        source_before = snapshot_tree(SOURCE_EXTENSION)
        prepare_result = subprocess.run(
            [sys.executable, script, "prepare-extension", "--output", str(cli_stage)],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert prepare_result.returncode == 0, prepare_result.stderr
        assert reg.extension_host(cli_stage) == reg.NEXT_HOST_NAME
        assert snapshot_tree(SOURCE_EXTENSION) == source_before
        again = subprocess.run(
            [sys.executable, script, "prepare-extension", "--output", str(cli_stage)],
            cwd=str(home), env=env, capture_output=True, text=True, timeout=15,
        )
        assert again.returncode == 2, again.stderr
        assert snapshot_tree(home) == before


TESTS = [
    test_contract_constants_and_paths,
    test_extension_preparation_guards,
    test_bundle_identity_and_manifest_targets,
    test_registration_writes_are_profile_scoped,
    test_frozen_cli_register_and_check_extension,
    test_source_next_host_roundtrip_and_fail_closed,
    test_cli_prepare_validate_entrypoints_side_effect_free,
]


def main():
    passed = 0
    for test in TESTS:
        test()
        passed += 1
        print(f"PASS {test.__name__}")
    print(f"Next browser bridge isolation: {passed}/{len(TESTS)} passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

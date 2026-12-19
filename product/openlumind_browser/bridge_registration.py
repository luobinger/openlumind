"""Register the native messaging host using the extension shipped beside it.

Two profiles share this module:

- ``release``: host ``ai.openlumind.browser``, control port 48630, token
  ``~/.openlumind/browser-bridge.token``, extension ``extension/``. Behaviour
  and on-disk manifest bytes stay identical to the pre-Next implementation.
- ``next``: host ``ai.openlumind.next.browser``, control port 18630, isolated
  home ``~/.openlumind-next`` (data ``~/.openlumind-next/.openlumind``, token
  ``~/.openlumind-next/.openlumind/browser-bridge.token``). These values mirror
  ``product/app/src-tauri/src/runtime_profile.rs`` so the Next app and the
  browser-launched native host meet on the same port and credential file.

Why a distinct host name and extension target: Chrome allows only one
``NativeMessagingHosts/<host>.json`` per name. Reusing
``ai.openlumind.browser`` for Next would overwrite the release registration,
and an extension that still calls ``connectNative("ai.openlumind.browser")``
would start the release host (release port/token) from the trial. The Next
extension is therefore staged from the same source with only the ``HOST``
target rewritten (``prepare_next_extension``); the manifest key and
permissions stay byte-for-byte identical, so no permission is added.

The native host is launched by Chrome and cannot inherit the Next app's
environment. Its profile comes from the compiled bundle identity
(``CFBundleIdentifier`` in ``Contents/Info.plist``) for frozen hosts, or from
an explicit ``--profile next`` in source/test runs. Missing or invalid
configuration fails closed; nothing ever falls back to release paths, ports,
credentials, or manifests.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import plistlib
import re
import shutil
import sys
import tempfile
from pathlib import Path

HOST_NAME = "ai.openlumind.browser"
NEXT_HOST_NAME = "ai.openlumind.next.browser"
RELEASE_IDENTIFIER = "ai.openlumind"
NEXT_IDENTIFIER = "ai.openlumind.next"
NEXT_PRODUCT_NAME = "OpenLumind Next"
NEXT_HOME_DIR = ".openlumind-next"
DATA_DIR_NAME = ".openlumind"
TOKEN_FILE_NAME = "browser-bridge.token"
LOG_DIR_NAME = "logs"
RELEASE_CONTROL_PORT = 48630
NEXT_CONTROL_PORT = 18630
PROFILES = ("release", "next")
MAC_BROWSER_DIRS = (
    "Google/Chrome", "Chromium", "Google/Chrome for Testing", "Google/ChromeForTesting",
)

RELEASE_HOST_DECLARATION = 'const HOST = "ai.openlumind.browser";'
NEXT_HOST_DECLARATION = 'const HOST = "ai.openlumind.next.browser";'
_HOST_ASSIGNMENT = re.compile(r'(?m)^[ \t]*const[ \t]+HOST[ \t]*=[ \t]*"([^"]+)"[ \t]*;[ \t]*$')


def normalize_profile(profile):
    if profile is None:
        return "release"
    if profile not in PROFILES:
        raise ValueError(f"unknown browser bridge profile: {profile!r}")
    return profile


def host_name(profile="release"):
    return NEXT_HOST_NAME if normalize_profile(profile) == "next" else HOST_NAME


def bridge_description(profile="release"):
    return "OpenLumind Next browser bridge" if normalize_profile(profile) == "next" else "OpenLumind browser bridge"


def control_port(profile="release"):
    return NEXT_CONTROL_PORT if normalize_profile(profile) == "next" else RELEASE_CONTROL_PORT


def profile_home(profile="release", home=None):
    """Return the effective HOME for this profile.

    Release keeps the historical ``expanduser("~")`` result. Next follows the
    Rust ``plan_isolated_home`` rule: ``$HOME/.openlumind-next``, or ``$HOME``
    itself when already re-exec'd into the isolated directory, so it never
    nests ``.openlumind-next/.openlumind-next``. A symlink or non-directory at
    either isolation layer is rejected instead of silently following it.
    """
    profile = normalize_profile(profile)
    base = Path(home) if home is not None else Path(os.path.expanduser("~"))
    if profile == "release":
        return base
    if not base.is_absolute() or base.parent == base or not base.is_dir():
        raise ValueError("Next HOME 无效")
    isolated = base if base.name == NEXT_HOME_DIR else base / NEXT_HOME_DIR
    if isolated.exists() or isolated.is_symlink():
        if isolated.is_symlink() or not isolated.is_dir():
            raise ValueError(f"Next 隔离目录不可用：{isolated}")
    return isolated


def data_dir(profile="release", home=None):
    profile = normalize_profile(profile)
    isolated = profile_home(profile, home)
    data = isolated / DATA_DIR_NAME
    if profile == "next" and (data.exists() or data.is_symlink()):
        if data.is_symlink() or not data.is_dir():
            raise ValueError(f"Next 隔离目录不可用：{data}")
    return data


def token_path(profile="release", home=None):
    return data_dir(profile, home) / TOKEN_FILE_NAME


def logs_dir(profile="release", home=None):
    return data_dir(profile, home) / LOG_DIR_NAME


def _read_manifest(extension):
    manifest_path = Path(extension) / "manifest.json"
    try:
        with manifest_path.open(encoding="utf-8") as file:
            data = json.load(file)
    except (OSError, ValueError) as error:
        raise ValueError(f"OpenLumind browser extension manifest is unavailable: {manifest_path}") from error
    if not isinstance(data, dict):
        raise ValueError("OpenLumind browser extension manifest is not a JSON object")
    return data


def _origin_from_manifest(data):
    key = data.get("key")
    if not isinstance(key, str) or not key:
        raise ValueError("OpenLumind browser extension key is missing")
    digest = hashlib.sha256(base64.b64decode(key, validate=True)).hexdigest()[:32]
    return "chrome-extension://" + digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop")) + "/"


def extension_origin(executable=None):
    """Use the packaged extension key; the source entry uses its sibling manifest."""
    extension = (Path(executable).resolve().parents[1] / "Resources" / "browser-extension"
                 if executable else Path(__file__).with_name("extension"))
    return _origin_from_manifest(_read_manifest(extension))


def extension_host(extension_dir):
    """Read the explicit ``connectNative`` target from background.js."""
    path = Path(extension_dir) / "background.js"
    try:
        source = path.read_text(encoding="utf-8")
    except OSError as error:
        raise ValueError(f"browser extension background.js is unavailable: {path}") from error
    matches = _HOST_ASSIGNMENT.findall(source)
    if len(matches) != 1:
        raise ValueError(f"browser extension must declare exactly one HOST target: {path}")
    return matches[0]


def verify_extension_target(extension_dir, profile="release"):
    """Reject an extension whose host target or MV3 shape does not match the profile.

    Catches the mixed-version failure where Next.app still bundles the release
    extension (or release gets the Next copy): both would launch the other
    profile's host process.
    """
    profile = normalize_profile(profile)
    expected = host_name(profile)
    actual = extension_host(extension_dir)
    if actual != expected:
        raise ValueError(f"{profile} browser extension targets {actual}, expected {expected}")
    manifest = _read_manifest(extension_dir)
    if manifest.get("manifest_version") != 3:
        raise ValueError("browser extension must be MV3")
    background = manifest.get("background") or {}
    if background.get("service_worker") != "background.js":
        raise ValueError("browser extension service worker mismatch")
    return actual


def resolve_extension_dir(profile="release", executable=None, extension_dir=None, frozen=None):
    profile = normalize_profile(profile)
    if frozen is None:
        frozen = bool(executable)
    if frozen:
        if extension_dir is not None:
            raise ValueError("bundled browser host always uses the packaged extension")
        if not executable:
            raise ValueError("bundled browser host path is missing")
        extension = Path(executable).resolve().parents[1] / "Resources" / "browser-extension"
    elif extension_dir is not None:
        extension = Path(extension_dir).resolve()
    elif profile == "release":
        extension = Path(__file__).resolve().with_name("extension")
    else:
        # Source mode cannot guess a Next extension: the caller must point at the
        # staged copy so a missing Next build never silently uses release files.
        raise ValueError("Next source browser host requires an explicit --extension-dir")
    if not extension.is_dir():
        raise ValueError(f"browser extension directory is missing: {extension}")
    return extension


def extension_origin_for(profile="release", executable=None, extension_dir=None, frozen=None):
    profile = normalize_profile(profile)
    extension = resolve_extension_dir(profile, executable=executable, extension_dir=extension_dir, frozen=frozen)
    verify_extension_target(extension, profile)
    return _origin_from_manifest(_read_manifest(extension))


def detect_bundle_profile(executable):
    """Resolve the profile from the app bundle that contains the host binary."""
    contents = Path(executable).resolve().parents[1]
    info = contents / "Info.plist"
    if not info.is_file():
        raise ValueError(f"无法确定浏览器宿主所属应用：缺少 {info}")
    try:
        with info.open("rb") as file:
            data = plistlib.load(file)
    except Exception as error:  # plistlib raises several parse/OS errors
        raise ValueError(f"无法读取浏览器宿主应用身份：{info}") from error
    identifier = data.get("CFBundleIdentifier") if isinstance(data, dict) else None
    if identifier == NEXT_IDENTIFIER:
        return "next"
    if identifier == RELEASE_IDENTIFIER:
        return "release"
    raise ValueError(f"未知的浏览器宿主应用标识：{identifier!r}")


def detect_profile(explicit=None, frozen=None, executable=None):
    """Pick the profile without trusting inherited App environment variables.

    A frozen host's bundle identity is authoritative; an explicit flag may only
    agree with it. Source hosts keep release as the default for existing
    developer scripts, while ``--profile next`` is an explicit opt-in.
    """
    if frozen is None:
        frozen = bool(executable)
    if frozen:
        detected = detect_bundle_profile(executable)
        if explicit is not None and normalize_profile(explicit) != detected:
            raise ValueError(f"browser host profile {explicit!r} does not match bundle identity {detected!r}")
        return detected
    if explicit is not None:
        return normalize_profile(explicit)
    return "release"


def build_host_manifest(profile="release", executable=None, extension_dir=None, frozen=True):
    """Return the native messaging manifest for a profile without writing it."""
    profile = normalize_profile(profile)
    if not executable:
        raise ValueError("browser host executable is required")
    host = Path(executable).resolve(strict=True)
    # A host inside a macOS app bundle must carry that bundle's identifier, so
    # preparing a Next manifest against the release bundle (or vice versa) fails
    # even when an explicit extension directory is supplied.
    if len(host.parents) >= 3 and host.parents[1].name == "Contents":
        if detect_bundle_profile(host) != profile:
            raise ValueError(f"browser host bundle does not match {profile} profile")
    origin = extension_origin_for(
        profile,
        executable=host if frozen else None,
        extension_dir=extension_dir,
        frozen=frozen,
    )
    return {
        "name": host_name(profile),
        "description": bridge_description(profile),
        "path": str(host),
        "type": "stdio",
        "allowed_origins": [origin],
    }


def validate_registration_manifest(manifest, profile="release", executable=None, extension_dir=None,
                                   frozen=True):
    """Check a prepared manifest against one profile and reject cross-version targets."""
    profile = normalize_profile(profile)
    if not isinstance(manifest, dict):
        raise ValueError("registration manifest must be a JSON object")
    expected_name = host_name(profile)
    other_name = host_name("release" if profile == "next" else "next")
    if manifest.get("name") != expected_name:
        raise ValueError(f"registration manifest name {manifest.get('name')!r} != {expected_name!r}")
    if manifest.get("name") == other_name:
        raise ValueError("registration manifest targets the other profile")
    if manifest.get("type") != "stdio":
        raise ValueError("registration manifest type must be stdio")
    path_value = manifest.get("path")
    if not isinstance(path_value, str) or not path_value:
        raise ValueError("registration manifest path is missing")
    path = Path(path_value)
    if not path.is_file():
        raise ValueError(f"registration manifest host is missing: {path}")
    resolved = path.resolve(strict=True)
    if executable is not None and resolved != Path(executable).resolve(strict=True):
        raise ValueError("registration manifest points at a different host executable")
    # A manifest inside a macOS .app bundle must carry that bundle's identifier;
    # otherwise a release host can be registered under the Next name (or vice versa).
    if len(resolved.parents) >= 3 and resolved.parents[1].name == "Contents":
        if detect_bundle_profile(resolved) != profile:
            raise ValueError(f"registration manifest host bundle does not match {profile} profile")
    origin = extension_origin_for(
        profile,
        executable=resolved if frozen and len(resolved.parents) >= 3 and resolved.parents[1].name == "Contents" else None,
        extension_dir=extension_dir,
        frozen=frozen,
    )
    if manifest.get("allowed_origins") != [origin]:
        raise ValueError("registration manifest allowed_origins does not match the profile extension")
    if manifest.get("description") != bridge_description(profile):
        raise ValueError("registration manifest description does not match the profile")
    return True


def register_bundled_host(executable, profile="release", home=None, extension_dir=None, frozen=None):
    """Write only this profile's per-user Chrome manifest, atomically per browser.

    Release keeps the original filename ``ai.openlumind.browser.json``. Next
    uses ``ai.openlumind.next.browser.json`` in the same browser directories so
    Chrome can resolve both host names independently; the release manifest is
    never opened for writing here.
    """
    profile = normalize_profile(profile)
    if frozen is None:
        # Legacy single-argument callers passed a bundled host path and expected
        # the packaged extension beside it; explicit extension_dir means source.
        frozen = extension_dir is None
    manifest = build_host_manifest(profile, executable, extension_dir=extension_dir, frozen=frozen)
    filename = host_name(profile) + ".json"
    if profile == "next" and filename == HOST_NAME + ".json":
        raise ValueError("Next registration must not reuse the release manifest name")
    base_home = Path(home) if home is not None else Path.home()
    for browser in MAC_BROWSER_DIRS:
        directory = base_home / "Library" / "Application Support" / browser / "NativeMessagingHosts"
        directory.mkdir(parents=True, exist_ok=True)
        target = directory / filename
        # Chrome may read the manifest while registration runs; it must see a complete file.
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=directory, delete=False) as file:
            staged = Path(file.name)
            try:
                json.dump(manifest, file, indent=2)
                file.write("\n")
                file.close()
                os.replace(staged, target)
            finally:
                staged.unlink(missing_ok=True)
        print(f"registered {target}")


def _check_stage_target(output, replace=False):
    output = Path(output)
    # Check both the caller spelling and the resolved target so a symlinked
    # parent cannot redirect staging into a real browser or user-data directory.
    for candidate in (output, output.resolve()):
        lowered = [part.lower() for part in candidate.parts]
        if ("nativemessaginghosts" in lowered
                or any(part.endswith(".app") for part in lowered)
                or (".openlumind" in candidate.parts) or (NEXT_HOME_DIR in candidate.parts)
                or ("library" in lowered and "application support" in lowered)):
            raise ValueError(f"refusing to stage extension in a browser or user data directory: {output}")
    if output.is_symlink():
        raise ValueError(f"refusing to stage extension over a symlink: {output}")
    if output.exists() and not replace:
        raise ValueError(f"refusing to overwrite existing path: {output}")
    return output


def _can_replace_generated_extension(output, source):
    """Only replace a directory that is recognizably an earlier Next staging copy."""
    if not output.is_dir() or output.is_symlink():
        return False
    try:
        manifest = _read_manifest(output)
        source_manifest = _read_manifest(source)
    except ValueError:
        return False
    if manifest.get("key") != source_manifest.get("key"):
        return False
    try:
        return extension_host(output) == NEXT_HOST_NAME
    except ValueError:
        return False


def prepare_next_extension(source_dir=None, output_dir=None, replace=False):
    """Stage a Next-targeted extension copy from the shared release source.

    Writes only to a new, caller-chosen isolated directory and refuses browser,
    app-bundle, or user-data locations. The release source is only read; the
    copy differs from it solely in the ``HOST`` target line. ``replace=True``
    only refreshes an existing directory that already looks like a staged Next
    copy (same manifest key and Next host target); arbitrary paths are refused.
    """
    source = (Path(source_dir).resolve() if source_dir is not None
              else Path(__file__).resolve().with_name("extension"))
    if output_dir is None:
        raise ValueError("staging output directory is required")
    output = _check_stage_target(output_dir, replace=replace)
    if source == output.resolve() or source in output.resolve().parents or output.resolve() in source.parents:
        raise ValueError("staging output must be outside the source extension")
    source_manifest = _read_manifest(source)
    if extension_host(source) != HOST_NAME:
        raise ValueError(f"source extension targets {extension_host(source)}, expected {HOST_NAME}")
    source_background = (source / "background.js").read_text(encoding="utf-8")
    if source_background.count(RELEASE_HOST_DECLARATION) != 1:
        raise ValueError("source extension HOST declaration is not canonical")
    if output.exists():
        if not _can_replace_generated_extension(output, source):
            raise ValueError(f"refusing to replace a non-staged directory: {output}")
        shutil.rmtree(output)
    shutil.copytree(source, output)
    next_background = source_background.replace(RELEASE_HOST_DECLARATION, NEXT_HOST_DECLARATION, 1)
    target = output / "background.js"
    mode = target.stat().st_mode
    target.write_text(next_background, encoding="utf-8")
    os.chmod(target, mode & 0o777)
    validate_next_extension(output, source_dir=source)
    return output


def validate_next_extension(extension_dir, source_dir=None):
    """Verify a staged Next extension is byte-identical to release except HOST."""
    source = (Path(source_dir).resolve() if source_dir is not None
              else Path(__file__).resolve().with_name("extension"))
    extension = Path(extension_dir).resolve()
    if not extension.is_dir():
        raise ValueError(f"staged extension directory is missing: {extension}")
    verify_extension_target(extension, "next")
    if _read_manifest(extension) != _read_manifest(source):
        raise ValueError("Next extension manifest differs from release source")
    source_background = (source / "background.js").read_text(encoding="utf-8")
    if source_background.count(RELEASE_HOST_DECLARATION) != 1:
        raise ValueError("source extension HOST declaration is not canonical")
    expected = source_background.replace(RELEASE_HOST_DECLARATION, NEXT_HOST_DECLARATION, 1)
    if (extension / "background.js").read_text(encoding="utf-8") != expected:
        raise ValueError("Next extension background.js differs from source beyond the HOST target")
    source_files = {path.relative_to(source) for path in source.rglob("*") if path.is_file()}
    staged_files = {path.relative_to(extension) for path in extension.rglob("*") if path.is_file()}
    if source_files != staged_files:
        raise ValueError("Next extension file set differs from release source")
    for relative in source_files:
        if relative == Path("background.js"):
            continue
        if (extension / relative).read_bytes() != (source / relative).read_bytes():
            raise ValueError(f"Next extension file differs from source: {relative}")
    return True


def main(argv=None):
    """Side-effect-free prepare/validate CLI for the isolated Next extension.

    ``prepare-extension`` writes only to a new isolated output directory.
    ``manifest`` and ``check-extension`` never write.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    prepare = sub.add_parser("prepare-extension", help="Stage the Next extension in an isolated directory")
    prepare.add_argument("--output", required=True, type=Path)
    prepare.add_argument("--source", type=Path)
    prepare.add_argument("--replace", action="store_true",
                         help="Refresh an existing staged Next extension directory only")

    check = sub.add_parser("check-extension", help="Validate a staged Next extension without writing")
    check.add_argument("extension", type=Path)
    check.add_argument("--source", type=Path)

    manifest = sub.add_parser("manifest", help="Print the Next native messaging manifest without writing")
    manifest.add_argument("--app", required=True, type=Path, help="Next.app bundle path")
    manifest.add_argument("--extension", type=Path, help="Staged Next extension directory")

    validate = sub.add_parser("validate-manifest", help="Validate a manifest JSON file without writing")
    validate.add_argument("--manifest", required=True, type=Path)
    validate.add_argument("--app", required=True, type=Path)
    validate.add_argument("--extension", type=Path)

    args = parser.parse_args(argv)
    try:
        return _run_cli(args)
    except (OSError, ValueError) as error:
        parser.error(str(error))


def _run_cli(args):
    if args.command == "prepare-extension":
        output = prepare_next_extension(args.source, args.output, replace=args.replace)
        print(json.dumps({"profile": "next", "extension": str(output),
                          "host": extension_host(output)}, ensure_ascii=False))
        return 0
    if args.command == "check-extension":
        validate_next_extension(args.extension, source_dir=args.source)
        print(json.dumps({"profile": "next", "extension": str(args.extension),
                          "host": extension_host(args.extension)}, ensure_ascii=False))
        return 0
    app = Path(args.app)
    executable = app / "Contents" / "MacOS" / "openlumind-browser-host"
    if detect_bundle_profile(executable) != "next":
        raise ValueError(f"not an OpenLumind Next app bundle: {app}")
    if args.command == "manifest":
        extension = args.extension
        if extension is None:
            extension = app / "Contents" / "Resources" / "browser-extension"
        payload = build_host_manifest("next", executable, extension_dir=extension, frozen=False)
        json.dump(payload, sys.stdout, ensure_ascii=False, indent=2)
        sys.stdout.write("\n")
        return 0
    extension = args.extension
    if extension is None:
        extension = app / "Contents" / "Resources" / "browser-extension"
    with args.manifest.open(encoding="utf-8") as file:
        payload = json.load(file)
    validate_registration_manifest(
        payload,
        profile="next",
        executable=executable,
        extension_dir=extension,
        frozen=False,
    )
    print("valid")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

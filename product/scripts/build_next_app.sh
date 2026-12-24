#!/usr/bin/env bash
# Build and verify an isolated OpenLumind Next.app bundle (Phase 4 dual-track).
#
# Never touches ~/Applications/OpenLumind.app, ~/.openlumind/, prepare_dist.sh,
# or the default install_app.sh release pipeline.
#
# Dry-run (no npm/tauri/codesign, no writes):
#   OPENLUMIND_NEXT_DRY_RUN=1 bash product/scripts/build_next_app.sh
# or:
#   bash product/scripts/build_next_app.sh --dry-run
#
# Build fresh Next sidecars from this candidate's source (offline, isolated):
#   OPENLUMIND_NEXT_BUILD_PYTHON=/path/to/pyinstaller-venv/bin/python \
#     bash product/scripts/build_next_app.sh --build-sidecars --sidecars-only
#
# Verify staged Next sidecars (provenance + track=next + resource stats + freshness):
#   bash product/scripts/build_next_app.sh --verify-sidecars-only
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
APP_DIR="$ROOT/product/app"
TRIPLE="aarch64-apple-darwin"
TAURI_BIN_DIR="$APP_DIR/src-tauri/binaries"
BIN_DIR_RAW="${OPENLUMIND_NEXT_BIN_DIR:-$TAURI_BIN_DIR}"
TARGET_DIR_RAW="${CARGO_TARGET_DIR:-$APP_DIR/target}"
SIGN_IDENTITY="${OPENLUMIND_SIGNING_IDENTITY:-Lumind Local Signing}"
BUILD_MODE="${OPENLUMIND_NEXT_BUILD_MODE:-release}"
DRY_RUN="${OPENLUMIND_NEXT_DRY_RUN:-0}"
BUILD_SIDECARS=0
SIDECARS_ONLY=0
VERIFY_SIDECARS_ONLY=0
CALLER_PWD="$(pwd)"

say() { printf '[build_next_app] %s\n' "$*"; }

resolve_abs_path() {
  python3 - "$CALLER_PWD" "$1" <<'PY'
import os, sys
base, raw = sys.argv[1], sys.argv[2]
path = raw if os.path.isabs(raw) else os.path.join(base, raw)
print(os.path.realpath(path))
PY
}

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --build-sidecars) BUILD_SIDECARS=1 ;;
    --sidecars-only) SIDECARS_ONLY=1 ;;
    --verify-sidecars-only) VERIFY_SIDECARS_ONLY=1 ;;
    *)
      say "unknown argument: $arg"
      exit 2
      ;;
  esac
done

TARGET_DIR="$(resolve_abs_path "$TARGET_DIR_RAW")"
BIN_DIR="$(resolve_abs_path "$BIN_DIR_RAW")"
BRAIN_WORK_DIR="$(resolve_abs_path "${OPENLUMIND_NEXT_BRAIN_WORK_DIR:-$TARGET_DIR/next-brain-build}")"
SIDECAR_STAGE="$(resolve_abs_path "${OPENLUMIND_NEXT_SIDECAR_STAGE:-$TARGET_DIR/next-sidecars}")"
SIDECAR_RECEIPT="$SIDECAR_STAGE/next-sidecars-provenance.json"
BRAIN_PROVENANCE="$BRAIN_WORK_DIR/next-brain-provenance.json"

if [ "$DRY_RUN" != "1" ] && [ "$(uname -s)/$(uname -m)" != "Darwin/arm64" ]; then
  say "this script requires macOS arm64"
  exit 2
fi

if [ "$BUILD_MODE" != "release" ] && [ "$BUILD_MODE" != "debug" ]; then
  say "invalid OPENLUMIND_NEXT_BUILD_MODE: $BUILD_MODE (expected release or debug)"
  exit 2
fi

case "$TARGET_DIR" in
  "$HOME/Applications"|"$HOME/Applications/"*)
    say "refusing to build into $HOME/Applications (production install location)"
    exit 2
    ;;
esac

case "$BIN_DIR" in
  "$HOME/Applications"|"$HOME/Applications/"*)
    say "refusing to write sidecars into $HOME/Applications (production install location)"
    exit 2
    ;;
esac

# 构建前先核对身份/协议/侧车配置，避免只改一半（例如只换 bundle id 或沿用正式版
# openlumind:// 协议）的配置进入打包；运行期 lib.rs 还会再核对一次 productName 与
# identifier 成对。
validate_next_config() {
  python3 - "$APP_DIR/src-tauri/tauri.conf.json" "$APP_DIR/src-tauri/tauri.next.conf.json" <<'PY'
import json, sys

base_path, next_path = sys.argv[1], sys.argv[2]
try:
    with open(base_path, encoding="utf-8") as handle:
        base = json.load(handle)
    with open(next_path, encoding="utf-8") as handle:
        nxt = json.load(handle)
except (OSError, ValueError) as exc:
    print(f"[build_next_app] config error: {exc}", file=sys.stderr)
    sys.exit(3)

errors = []
def check(condition, message):
    if not condition:
        errors.append(message)

check(base.get("productName") == "OpenLumind", "base tauri.conf.json productName must stay OpenLumind")
check(base.get("identifier") == "ai.openlumind", "base tauri.conf.json identifier must stay ai.openlumind")
check(nxt.get("productName") == "OpenLumind Next", "Next productName must be OpenLumind Next")
check(nxt.get("identifier") == "ai.openlumind.next", "Next identifier must be ai.openlumind.next")
check((nxt.get("app") or {}).get("macOSPrivateApi") is True, "Next app.macOSPrivateApi must stay true")
schemes = (((nxt.get("plugins") or {}).get("deep-link") or {}).get("desktop") or {}).get("schemes")
check(schemes == ["openlumind-next"], "Next deep-link scheme must be only openlumind-next")
build = nxt.get("build") or {}
check(build.get("frontendDist") == "../dist-next", "Next frontendDist must be ../dist-next")
check(build.get("beforeBuildCommand") == "npm run build:next", "Next beforeBuildCommand must run build:next")
bundle = nxt.get("bundle") or {}
bins = bundle.get("externalBin") or []
for required in ["binaries/automation-server", "binaries/openlumind-brain", "binaries/openlumind-browser-host"]:
    check(required in bins, f"Next bundle missing sidecar {required}")
resources = bundle.get("resources") or {}
check("../../openlumind_browser/extension-next/" in resources,
      "Next bundle must use the Next-targeted browser extension resource")
check("../../openlumind_browser/extension/" not in resources,
      "Next bundle must not reuse the release browser extension resource")
if errors:
    for message in errors:
        print(f"[build_next_app] config error: {message}", file=sys.stderr)
    sys.exit(3)
PY
}

# Verify a brain executable's --check-resources output matches build_brain_next.py --check-inputs
# and declares track == "next". Rejects legacy build_brain.py artifacts even with the same filename.
verify_brain_runtime_stats() {
  local brain_bin="$1"
  local label="$2"
  local expected_json
  expected_json="$(python3 "$ROOT/product/scripts/build_brain_next.py" --check-inputs)"
  python3 - "$brain_bin" "$expected_json" "$label" <<'PY'
import json, os, secrets, subprocess, sys, tempfile

brain_bin, expected_raw, label = sys.argv[1], sys.argv[2], sys.argv[3]
expected = json.loads(expected_raw)
with tempfile.TemporaryDirectory(prefix="ol-next-brain-check-") as tmp:
    env = dict(
        os.environ,
        OPENLUMIND_APPDATA=os.path.join(tmp, "appdata"),
        OPENLUMIND_RUNTIME_TOKEN="next-check-token-" + secrets.token_hex(16),
    )
    proc = subprocess.run(
        [brain_bin, "--check-resources"],
        cwd=tmp,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
if proc.returncode != 0:
    print(f"[build_next_app] {label} --check-resources failed (rc={proc.returncode}): {proc.stderr.strip()}", file=sys.stderr)
    sys.exit(5)
try:
    actual = json.loads(proc.stdout.strip())
except ValueError as exc:
    print(f"[build_next_app] {label} --check-resources emitted invalid JSON: {exc}", file=sys.stderr)
    sys.exit(5)
if not isinstance(actual, dict) or actual.get("track") != "next":
    print(f"[build_next_app] {label} rejected: expected track='next', got {actual.get('track')!r}", file=sys.stderr)
    sys.exit(5)
if "tools_v2" in actual:
    print(f"[build_next_app] {label} rejected: legacy v2 catalog marker (tools_v2) present", file=sys.stderr)
    sys.exit(5)
if actual != expected:
    print(f"[build_next_app] {label} rejected: resource stats mismatch vs build_brain_next.py --check-inputs", file=sys.stderr)
    print(f"[build_next_app]   expected={json.dumps(expected, sort_keys=True)}", file=sys.stderr)
    print(f"[build_next_app]   actual  ={json.dumps(actual, sort_keys=True)}", file=sys.stderr)
    sys.exit(5)
print(f"[build_next_app] verified {label}: track=next resource_version={actual.get('resource_version')} files={actual.get('files')} tools={actual.get('tools')} skills={actual.get('bundled_skills')} chunks={actual.get('knowledge_chunks')}")
PY
}

build_next_sidecars() {
  local build_py="${OPENLUMIND_NEXT_BUILD_PYTHON:-}"
  if [ -z "$build_py" ] || [ ! -x "$build_py" ]; then
    say "missing OPENLUMIND_NEXT_BUILD_PYTHON (executable Python with PyInstaller and gateway build deps)"
    exit 2
  fi
  mkdir -p "$SIDECAR_STAGE" "$BIN_DIR" "$BRAIN_WORK_DIR"

  say "building openlumind-brain via product/scripts/build_brain_next.py (work=$BRAIN_WORK_DIR)"
  (
    cd "$ROOT"
    PYTHONDONTWRITEBYTECODE=1 \
      "$build_py" "$ROOT/product/scripts/build_brain_next.py" \
      --work-dir "$BRAIN_WORK_DIR" \
      --output-dir "$SIDECAR_STAGE"
  )

  local automation_target="$TARGET_DIR/automation-framework"
  say "building automation-server offline from product/app/automation-framework (target=$automation_target)"
  (
    cd "$APP_DIR"
    cargo build --manifest-path automation-framework/Cargo.toml --offline --locked --release \
      --features "system browser" --bin automation-server --target "$TRIPLE" --target-dir "$automation_target"
  )
  local automation_bin="$automation_target/$TRIPLE/release/automation-server"
  [ "$(lipo -archs "$automation_bin")" = "arm64" ] || { say "automation-server is not arm64"; exit 5; }
  cp "$automation_bin" "$SIDECAR_STAGE/automation-server-$TRIPLE"
  codesign --force --sign - "$SIDECAR_STAGE/automation-server-$TRIPLE"

  local host_build="$TARGET_DIR/next-browser-host-build"
  mkdir -p "$host_build"
  say "building openlumind-browser-host from product/openlumind_browser/native_host.py (work=$host_build)"
  (
    cd "$APP_DIR"
    PYTHONDONTWRITEBYTECODE=1 PYINSTALLER_CONFIG_DIR="$host_build/cache" \
      "$build_py" -m PyInstaller --clean --noconfirm --onefile \
      --name "openlumind-browser-host" --target-arch arm64 \
      --distpath "$host_build/dist" \
      --workpath "$host_build/work" \
      --specpath "$host_build" \
      "$ROOT/product/openlumind_browser/native_host.py"
  )
  cp "$host_build/dist/openlumind-browser-host" "$SIDECAR_STAGE/openlumind-browser-host-$TRIPLE"
  codesign --force --sign - "$SIDECAR_STAGE/openlumind-browser-host-$TRIPLE"

  for sidecar in openlumind-brain automation-server openlumind-browser-host; do
    cp "$SIDECAR_STAGE/$sidecar-$TRIPLE" "$BIN_DIR/$sidecar-$TRIPLE"
    chmod 755 "$BIN_DIR/$sidecar-$TRIPLE"
  done

  python3 - "$BRAIN_PROVENANCE" "$BIN_DIR" "$TRIPLE" "$SIDECAR_RECEIPT" <<'PY'
import hashlib, json, os, sys, tempfile, time

brain_prov_path, bin_dir, triple, receipt_path = sys.argv[1:5]
with open(brain_prov_path, encoding="utf-8") as handle:
    brain_prov = json.load(handle)

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

brain_bin = os.path.join(bin_dir, f"openlumind-brain-{triple}")
auto_bin = os.path.join(bin_dir, f"automation-server-{triple}")
host_bin = os.path.join(bin_dir, f"openlumind-browser-host-{triple}")

# Note: brain_prov["binary_sha256"] matches the freshly built brain binary copied into bin_dir.
brain_sha = sha256(brain_bin)
if brain_sha != brain_prov.get("binary_sha256"):
    print("[build_next_app] staged openlumind-brain SHA256 does not match build_brain_next.py provenance", file=sys.stderr)
    sys.exit(5)

receipt = {
    "schema": 1,
    "track": "next",
    "target_triple": triple,
    "created_at_ms": int(time.time() * 1000),
    "sidecars": {
        "openlumind-brain": {
            "source": "product/scripts/build_brain_next.py",
            "sha256": brain_sha,
            "arch": "arm64",
            "track": "next",
            "resource_version": brain_prov["resource_version"],
            "stats": brain_prov["stats"],
        },
        "automation-server": {
            "source": "product/app/automation-framework",
            "sha256": sha256(auto_bin),
            "arch": "arm64",
        },
        "openlumind-browser-host": {
            "source": "product/openlumind_browser/native_host.py",
            "sha256": sha256(host_bin),
            "arch": "arm64",
        },
    },
}
os.makedirs(os.path.dirname(receipt_path), exist_ok=True)
with tempfile.NamedTemporaryFile(mode="w", dir=os.path.dirname(receipt_path), delete=False) as tmp:
    json.dump(receipt, tmp, sort_keys=True, indent=2)
    tmp.write("\n")
os.replace(tmp.name, receipt_path)
print(f"[build_next_app] wrote provenance receipt: {receipt_path}")
PY
}

verify_next_sidecars() {
  for sidecar in openlumind-brain automation-server openlumind-browser-host; do
    local bin_path="$BIN_DIR/$sidecar-$TRIPLE"
    if [ -L "$bin_path" ] || [ ! -f "$bin_path" ] || [ ! -x "$bin_path" ]; then
      say "missing real executable sidecar: $bin_path"
      exit 5
    fi
    local archs
    archs="$(lipo -archs "$bin_path")"
    if [ "$archs" != "arm64" ]; then
      say "unexpected arch for $sidecar: $archs (expected arm64)"
      exit 5
    fi
    codesign --verify --strict "$bin_path" || { say "codesign verify failed for $bin_path"; exit 5; }
  done

  python3 - "$BIN_DIR" "$TRIPLE" "$BRAIN_PROVENANCE" "$SIDECAR_RECEIPT" "$APP_DIR/automation-framework/src" <<'PY'
import hashlib, json, os, sys

bin_dir, triple, brain_prov_path, receipt_path, auto_src = sys.argv[1:6]

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def newest_mtime(root):
    newest = 0.0
    for folder, _, names in os.walk(root):
        for name in names:
            t = os.path.getmtime(os.path.join(folder, name))
            if t > newest:
                newest = t
    return newest

def fail(msg):
    print(f"[build_next_app] sidecar provenance error: {msg}", file=sys.stderr)
    sys.exit(5)

if not os.path.isfile(brain_prov_path):
    fail(f"missing build_brain_next.py provenance: {brain_prov_path}")
if not os.path.isfile(receipt_path):
    fail(f"missing sidecars provenance receipt: {receipt_path}")

try:
    brain_prov = json.load(open(brain_prov_path, encoding="utf-8"))
    receipt = json.load(open(receipt_path, encoding="utf-8"))
except (OSError, ValueError) as exc:
    fail(f"invalid provenance JSON: {exc}")

if brain_prov.get("track") != "next" or brain_prov.get("builder") != "product/scripts/build_brain_next.py":
    fail("brain provenance is not from product/scripts/build_brain_next.py (track=next)")
if receipt.get("track") != "next" or receipt.get("target_triple") != triple:
    fail("sidecars receipt track/triple mismatch")

sidecars = receipt.get("sidecars") or {}
expected_sources = {
    "openlumind-brain": "product/scripts/build_brain_next.py",
    "automation-server": "product/app/automation-framework",
    "openlumind-browser-host": "product/openlumind_browser/native_host.py",
}
for name, expected_source in expected_sources.items():
    entry = sidecars.get(name)
    if not isinstance(entry, dict):
        fail(f"receipt missing entry for {name}")
    if entry.get("source") != expected_source:
        fail(f"unexpected source for {name}: {entry.get('source')!r} (expected {expected_source!r})")
    if entry.get("arch") != "arm64":
        fail(f"unexpected receipt arch for {name}: {entry.get('arch')!r}")
    bin_path = os.path.join(bin_dir, f"{name}-{triple}")
    actual_sha = sha256(bin_path)
    if actual_sha != entry.get("sha256"):
        fail(f"sha256 mismatch for {name}: binary={actual_sha} receipt={entry.get('sha256')}")
    if name == "openlumind-brain" and actual_sha != brain_prov.get("binary_sha256"):
        fail("openlumind-brain sha256 does not match build_brain_next.py provenance")

auto_bin = os.path.join(bin_dir, f"automation-server-{triple}")
if os.path.isdir(auto_src):
    if newest_mtime(auto_src) > os.path.getmtime(auto_bin):
        fail("automation-server binary is older than product/app/automation-framework/src")
raw = open(auto_bin, "rb").read()
for marker in (b"OPENLUMIND_AUTOMATION_TOKEN", b"unauthorized", b"mouse.move"):
    if marker not in raw:
        fail(f"automation-server missing required marker: {marker.decode()}")

print("[build_next_app] sidecar provenance receipt verified for all 3 sidecars")
PY

  verify_brain_runtime_stats "$BIN_DIR/openlumind-brain-$TRIPLE" "staged openlumind-brain"
}

validate_next_config

if [ "$VERIFY_SIDECARS_ONLY" != "1" ] && [ "$SIDECARS_ONLY" != "1" ] && [ "$BIN_DIR" != "$(resolve_abs_path "$TAURI_BIN_DIR")" ]; then
  say "OPENLUMIND_NEXT_BIN_DIR must match Tauri externalBin ($TAURI_BIN_DIR) for packaging. Custom directories require --sidecars-only or --verify-sidecars-only."
  exit 2
fi

if [ "$DRY_RUN" = "1" ] && { [ "$VERIFY_SIDECARS_ONLY" = "1" ] || [ "$SIDECARS_ONLY" = "1" ]; }; then
  say "dry-run: config validated, skipping sidecar build and verification (bin_dir=$BIN_DIR)"
  exit 0
fi

if [ "$BUILD_SIDECARS" = "1" ] && [ "$DRY_RUN" != "1" ]; then
  build_next_sidecars
fi

if [ "$VERIFY_SIDECARS_ONLY" = "1" ] || [ "$SIDECARS_ONLY" = "1" ]; then
  verify_next_sidecars
  say "sidecars verified cleanly (bin_dir=$BIN_DIR, receipt=$SIDECAR_RECEIPT)"
  exit 0
fi

for sidecar in automation-server openlumind-brain openlumind-browser-host; do
  bin_path="$BIN_DIR/$sidecar-$TRIPLE"
  if [ ! -x "$bin_path" ]; then
    say "missing sidecar: $bin_path"
    say "run with --build-sidecars (with OPENLUMIND_NEXT_BUILD_PYTHON) or stage verified Next sidecars before building"
    exit 2
  fi
done

EXTRA_TAURI_ARGS=()
if [ "$BUILD_MODE" = "debug" ]; then
  EXTRA_TAURI_ARGS+=(--debug)
  BUNDLE="$TARGET_DIR/debug/bundle/macos/OpenLumind Next.app"
else
  BUNDLE="$TARGET_DIR/release/bundle/macos/OpenLumind Next.app"
fi

if [ "$DRY_RUN" = "1" ]; then
  say "dry-run: config validated (identifier=ai.openlumind.next, scheme=openlumind-next, 3 sidecars)"
  say "dry-run: skipping sidecar provenance execution, npm run verify:next and tauri build"
  say "dry-run: would build OpenLumind Next.app ($BUILD_MODE, target=$TARGET_DIR)"
  say "dry-run: expected bundle: $BUNDLE"
  say "dry-run: ~/Applications/OpenLumind.app is never touched"
  exit 0
fi

if [ -z "${OPENLUMIND_INDEPENDENCE_RULES:-}" ]; then
  say "missing required external rules file: set OPENLUMIND_INDEPENDENCE_RULES to a valid rules JSON"
  exit 2
fi

RESOLVED_RULES="$(resolve_abs_path "$OPENLUMIND_INDEPENDENCE_RULES")"
if [ ! -f "$RESOLVED_RULES" ]; then
  say "external rules file not found or not a regular file: $RESOLVED_RULES"
  exit 2
fi

RULES_INTEGRITY_OUT="$(python3 - "$RESOLVED_RULES" "${OPENLUMIND_INDEPENDENCE_RULES_SHA256:-}" <<'PY'
import hashlib, os, re, sys

rules_path, env_sha = sys.argv[1], sys.argv[2].strip()
with open(rules_path, "rb") as handle:
    actual = hashlib.sha256(handle.read()).hexdigest()

expected = None
if env_sha:
    token = env_sha.split()[0]
    if not re.fullmatch(r"[0-9a-fA-F]{64}", token):
        print("[build_next_app] invalid OPENLUMIND_INDEPENDENCE_RULES_SHA256 (expected 64-hex sha256)", file=sys.stderr)
        sys.exit(2)
    expected = token.lower()
else:
    sidecar = f"{rules_path}.sha256"
    if os.path.isfile(sidecar):
        with open(sidecar, encoding="utf-8") as handle:
            token = (handle.read().strip().split() or [""])[0]
        if not re.fullmatch(r"[0-9a-fA-F]{64}", token):
            print("[build_next_app] invalid rules sha256 sidecar file", file=sys.stderr)
            sys.exit(2)
        expected = token.lower()

if expected is None:
    print("[build_next_app] missing rules integrity digest: set OPENLUMIND_INDEPENDENCE_RULES_SHA256 or place a <rules>.sha256 sidecar next to the rules file", file=sys.stderr)
    sys.exit(2)
if actual != expected:
    print("[build_next_app] external rules file integrity check failed (sha256 mismatch)", file=sys.stderr)
    sys.exit(2)
print(actual)
PY
)"
export OPENLUMIND_INDEPENDENCE_RULES="$RESOLVED_RULES"
export OPENLUMIND_INDEPENDENCE_RULES_SHA256="$RULES_INTEGRITY_OUT"
EXT_NEXT_DIR="$ROOT/product/openlumind_browser/extension-next"

say "running npm run verify:next (phase=source, verified rules)"
( cd "$APP_DIR" && npm run verify:next )

say "verifying staged Next sidecars provenance before bundling"
verify_next_sidecars

USE_IDENTITY="-"
if security find-identity -p codesigning 2>/dev/null | grep -Fq "$SIGN_IDENTITY"; then
  USE_IDENTITY="$SIGN_IDENTITY"
  say "using signing identity: $USE_IDENTITY"
else
  say "signing identity '$SIGN_IDENTITY' unavailable in active keychain; using ad-hoc signing (-)"
  EXTRA_TAURI_ARGS+=(--config '{"bundle":{"macOS":{"signingIdentity":"-"}}}')
fi

# Record build start timestamp before staging extension-next and building the
# bundle so post-build verification rejects stale pre-existing artifacts.
BUILD_START_MS="$(python3 -c 'import time; print(int(time.time() * 1000))')"

# Stage the Next-targeted extension copy (HOST=ai.openlumind.next.browser) from
# the shared source; the release bundle keeps its own release-targeted copy.
say "staging Next browser extension -> $EXT_NEXT_DIR"
python3 "$ROOT/product/openlumind_browser/bridge_registration.py" prepare-extension --replace \
  --output "$EXT_NEXT_DIR"

say "building OpenLumind Next.app ($BUILD_MODE, target=$TARGET_DIR)"
(
  cd "$APP_DIR"
  unset CARGO_BUILD_TARGET
  CI=true CARGO_TARGET_DIR="$TARGET_DIR" APPLE_SIGNING_IDENTITY="$USE_IDENTITY" \
    npx tauri build --config src-tauri/tauri.next.conf.json ${EXTRA_TAURI_ARGS[@]+"${EXTRA_TAURI_ARGS[@]}"} --bundles app -- --locked
)

if [ -L "$BUNDLE" ] || [ ! -d "$BUNDLE" ]; then
  say "expected real bundle directory missing: $BUNDLE"
  exit 3
fi

BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$BUNDLE/Contents/Info.plist")"
say "bundle id: $BUNDLE_ID"
[ "$BUNDLE_ID" = "ai.openlumind.next" ] || { say "unexpected bundle id: $BUNDLE_ID"; exit 3; }

for exe in lumind-ide automation-server openlumind-brain openlumind-browser-host; do
  if [ -L "$BUNDLE/Contents/MacOS/$exe" ] || [ ! -f "$BUNDLE/Contents/MacOS/$exe" ] || [ ! -x "$BUNDLE/Contents/MacOS/$exe" ]; then
    say "missing real executable in bundle: $exe"
    exit 4
  fi
  [ "$(lipo -archs "$BUNDLE/Contents/MacOS/$exe")" = "arm64" ] || { say "$exe is not arm64"; exit 5; }
done

codesign --verify --deep --strict "$BUNDLE"
AUTH="$(codesign -dvvv "$BUNDLE" 2>&1 | sed -n 's/^Authority=//p' | sed -n '1p' || true)"
SIG_INFO="$(codesign -dvvv "$BUNDLE" 2>&1 | grep -E '^(Signature|Authority|Identifier)=' || true)"
say "codesign verified (authority: ${AUTH:-ad-hoc})"
printf '%s\n' "$SIG_INFO"

verify_brain_runtime_stats "$BUNDLE/Contents/MacOS/openlumind-brain" "bundled openlumind-brain"
"$BUNDLE/Contents/MacOS/openlumind-browser-host" --check-extension

say "verifying staged extension and bundle independence (phase=bundle)"
EXTRA_AUDIT_ARGS=()
CODEGEN_ASSETS_DIR="$(python3 - "$TARGET_DIR/$BUILD_MODE/build" <<'PY'
import glob, os, sys
build_root = os.path.realpath(sys.argv[1])
candidates = []
for pattern in (
    os.path.join(build_root, "lumind-ide", "*", "out", "tauri-codegen-assets"),
    os.path.join(build_root, "lumind-ide-*", "out", "tauri-codegen-assets"),
):
    for p in glob.glob(pattern):
        if os.path.isdir(p) and not os.path.islink(p):
            try:
                newest = max(
                    (os.path.getmtime(os.path.join(p, name)) * 1000.0 for name in os.listdir(p)),
                    default=0.0,
                )
            except OSError:
                continue
            # Cargo 可复用旧资源。这里只排序，扫描器仍须解压、匹配当前 dist 摘要并复扫明文。
            if newest and os.path.realpath(p) == p:
                candidates.append((newest, p))
if candidates:
    candidates.sort(reverse=True)
    print(candidates[0][1])
PY
)"
if [ -n "$CODEGEN_ASSETS_DIR" ]; then
  say "using tauri-codegen Brotli assets dir: $CODEGEN_ASSETS_DIR"
  EXTRA_AUDIT_ARGS+=(--codegen-assets-dir "$CODEGEN_ASSETS_DIR")
fi
if [ -n "${OPENLUMIND_TRUSTED_RUNTIME_MANIFEST:-}" ]; then
  RESOLVED_RUNTIME_MANIFEST="$(resolve_abs_path "$OPENLUMIND_TRUSTED_RUNTIME_MANIFEST")"
  EXTRA_AUDIT_ARGS+=(--trusted-runtime-manifest "$RESOLVED_RUNTIME_MANIFEST")
  if [ -n "${OPENLUMIND_TRUSTED_RUNTIME_MANIFEST_SHA256:-}" ]; then
    EXTRA_AUDIT_ARGS+=(--trusted-runtime-manifest-sha256 "$OPENLUMIND_TRUSTED_RUNTIME_MANIFEST_SHA256")
  fi
fi
node "$APP_DIR/scripts/verify-next-independence.mjs" \
  --phase bundle \
  --require-integrity \
  --rules "$RESOLVED_RULES" \
  --rules-sha256 "$RULES_INTEGRITY_OUT" \
  --root "$ROOT" \
  --target-dir "$TARGET_DIR" \
  --binaries-dir "$BIN_DIR" \
  --build-mode "$BUILD_MODE" \
  --bundle "$BUNDLE" \
  --extension-dir "$EXT_NEXT_DIR" \
  --target-triple "$TRIPLE" \
  --min-mtime-ms "$BUILD_START_MS" \
  ${EXTRA_AUDIT_ARGS[@]+"${EXTRA_AUDIT_ARGS[@]}"}
say "built isolated bundle: $BUNDLE"

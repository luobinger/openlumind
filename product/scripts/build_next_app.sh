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
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_DIR="$ROOT/product/app"
TRIPLE="aarch64-apple-darwin"
BIN_DIR="$APP_DIR/src-tauri/binaries"
TARGET_DIR_RAW="${CARGO_TARGET_DIR:-$APP_DIR/target}"
SIGN_IDENTITY="${OPENLUMIND_SIGNING_IDENTITY:-Lumind Local Signing}"
BUILD_MODE="${OPENLUMIND_NEXT_BUILD_MODE:-release}"
DRY_RUN="${OPENLUMIND_NEXT_DRY_RUN:-0}"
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

TARGET_DIR="$(resolve_abs_path "$TARGET_DIR_RAW")"

if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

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

validate_next_config

for sidecar in automation-server openlumind-brain openlumind-browser-host; do
  bin_path="$BIN_DIR/$sidecar-$TRIPLE"
  if [ ! -x "$bin_path" ]; then
    say "missing sidecar: $bin_path"
    say "copy or symlink prebuilt $TRIPLE sidecars into $BIN_DIR before building"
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
  say "dry-run: skipping npm run verify:next and tauri build"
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
done

codesign --verify --deep --strict "$BUNDLE"
AUTH="$(codesign -dvvv "$BUNDLE" 2>&1 | sed -n 's/^Authority=//p' | sed -n '1p' || true)"
SIG_INFO="$(codesign -dvvv "$BUNDLE" 2>&1 | grep -E '^(Signature|Authority|Identifier)=' || true)"
say "codesign verified (authority: ${AUTH:-ad-hoc})"
printf '%s\n' "$SIG_INFO"
say "verifying staged extension and bundle independence (phase=bundle)"
node "$APP_DIR/scripts/verify-next-independence.mjs" \
  --phase bundle \
  --require-integrity \
  --rules "$RESOLVED_RULES" \
  --rules-sha256 "$RULES_INTEGRITY_OUT" \
  --root "$ROOT" \
  --target-dir "$TARGET_DIR" \
  --build-mode "$BUILD_MODE" \
  --bundle "$BUNDLE" \
  --extension-dir "$EXT_NEXT_DIR" \
  --target-triple "$TRIPLE" \
  --min-mtime-ms "$BUILD_START_MS"
say "built isolated bundle: $BUNDLE"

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
TARGET_DIR="${CARGO_TARGET_DIR:-$APP_DIR/target}"
SIGN_IDENTITY="${OPENLUMIND_SIGNING_IDENTITY:-Lumind Local Signing}"
BUILD_MODE="${OPENLUMIND_NEXT_BUILD_MODE:-release}"
DRY_RUN="${OPENLUMIND_NEXT_DRY_RUN:-0}"

say() { printf '[build_next_app] %s\n' "$*"; }

if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

if [ "$DRY_RUN" != "1" ] && [ "$(uname -s)/$(uname -m)" != "Darwin/arm64" ]; then
  say "this script requires macOS arm64"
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

if [ -z "${OPENLUMIND_INDEPENDENCE_RULES:-}" ] || [ ! -f "$OPENLUMIND_INDEPENDENCE_RULES" ]; then
  say "missing required external rules file: set OPENLUMIND_INDEPENDENCE_RULES to a valid rules JSON"
  exit 2
fi

say "running npm run verify:next"
( cd "$APP_DIR" && npm run verify:next )

USE_IDENTITY="-"
if security find-identity -p codesigning 2>/dev/null | grep -Fq "$SIGN_IDENTITY"; then
  USE_IDENTITY="$SIGN_IDENTITY"
  say "using signing identity: $USE_IDENTITY"
else
  say "signing identity '$SIGN_IDENTITY' unavailable in active keychain; using ad-hoc signing (-)"
  EXTRA_TAURI_ARGS+=(--config '{"bundle":{"macOS":{"signingIdentity":"-"}}}')
fi

# Stage the Next-targeted extension copy (HOST=ai.openlumind.next.browser) from
# the shared source; the release bundle keeps its own release-targeted copy.
say "staging Next browser extension -> $ROOT/product/openlumind_browser/extension-next"
python3 "$ROOT/product/openlumind_browser/bridge_registration.py" prepare-extension --replace \
  --output "$ROOT/product/openlumind_browser/extension-next"

say "building OpenLumind Next.app ($BUILD_MODE, target=$TARGET_DIR)"
(
  cd "$APP_DIR"
  unset CARGO_BUILD_TARGET
  CI=true CARGO_TARGET_DIR="$TARGET_DIR" APPLE_SIGNING_IDENTITY="$USE_IDENTITY" \
    npx tauri build --config src-tauri/tauri.next.conf.json ${EXTRA_TAURI_ARGS[@]+"${EXTRA_TAURI_ARGS[@]}"} --bundles app -- --locked
)

[ -d "$BUNDLE" ] || { say "expected bundle missing: $BUNDLE"; exit 3; }

BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$BUNDLE/Contents/Info.plist")"
say "bundle id: $BUNDLE_ID"
[ "$BUNDLE_ID" = "ai.openlumind.next" ] || { say "unexpected bundle id: $BUNDLE_ID"; exit 3; }

for exe in lumind-ide automation-server openlumind-brain openlumind-browser-host; do
  [ -x "$BUNDLE/Contents/MacOS/$exe" ] || { say "missing executable in bundle: $exe"; exit 4; }
done

codesign --verify --deep --strict "$BUNDLE"
AUTH="$(codesign -dvvv "$BUNDLE" 2>&1 | sed -n 's/^Authority=//p' | sed -n '1p' || true)"
SIG_INFO="$(codesign -dvvv "$BUNDLE" 2>&1 | grep -E '^(Signature|Authority|Identifier)=' || true)"
say "codesign verified (authority: ${AUTH:-ad-hoc})"
printf '%s\n' "$SIG_INFO"
say "verifying staged extension and bundle independence"
( cd "$APP_DIR" && node scripts/verify-next-independence.mjs --rules "$OPENLUMIND_INDEPENDENCE_RULES" )
say "built isolated bundle: $BUNDLE"

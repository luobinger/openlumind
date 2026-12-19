#!/usr/bin/env bash
# Build and verify an isolated OpenLumind Next.app bundle (Phase 4 dual-track).
#
# Never touches ~/Applications/OpenLumind.app, ~/.openlumind/, prepare_dist.sh,
# or the default install_app.sh release pipeline.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_DIR="$ROOT/product/app"
TRIPLE="aarch64-apple-darwin"
BIN_DIR="$APP_DIR/src-tauri/binaries"
TARGET_DIR="${CARGO_TARGET_DIR:-$APP_DIR/target}"
SIGN_IDENTITY="${OPENLUMIND_SIGNING_IDENTITY:-Lumind Local Signing}"
BUILD_MODE="${OPENLUMIND_NEXT_BUILD_MODE:-release}"

say() { printf '[build_next_app] %s\n' "$*"; }

if [ "$(uname -s)/$(uname -m)" != "Darwin/arm64" ]; then
  say "this script requires macOS arm64"
  exit 2
fi

for sidecar in automation-server openlumind-brain openlumind-browser-host; do
  bin_path="$BIN_DIR/$sidecar-$TRIPLE"
  if [ ! -x "$bin_path" ]; then
    say "missing sidecar: $bin_path"
    say "copy or symlink prebuilt $TRIPLE sidecars into $BIN_DIR before building"
    exit 2
  fi
done

say "running npm run verify:next"
( cd "$APP_DIR" && npm run verify:next )

EXTRA_TAURI_ARGS=()
if [ "$BUILD_MODE" = "debug" ]; then
  EXTRA_TAURI_ARGS+=(--debug)
  BUNDLE="$TARGET_DIR/debug/bundle/macos/OpenLumind Next.app"
else
  BUNDLE="$TARGET_DIR/release/bundle/macos/OpenLumind Next.app"
fi

USE_IDENTITY="-"
if security find-identity -p codesigning 2>/dev/null | grep -Fq "$SIGN_IDENTITY"; then
  USE_IDENTITY="$SIGN_IDENTITY"
  say "using signing identity: $USE_IDENTITY"
else
  say "signing identity '$SIGN_IDENTITY' unavailable in active keychain; using ad-hoc signing (-)"
  EXTRA_TAURI_ARGS+=(--config '{"bundle":{"macOS":{"signingIdentity":"-"}}}')
fi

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
say "built isolated bundle: $BUNDLE"

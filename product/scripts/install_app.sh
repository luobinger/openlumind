#!/usr/bin/env bash
# Build / install / verify the OpenLumind client app bundle.
#
# Why a script: the install step used to be ad-hoc in each session (copy the
# bundle, strip quarantine, sign, relaunch), which is exactly the kind of step
# that silently ships a stale or unsigned build. This pins the sequence and
# keeps a timestamped backup so a rollback is one `cp -R` away.
#
#   ./install_app.sh build     # pnpm tauri build --bundles app (release)
#   ./install_app.sh dev       # signed debug bundle in the workspace, existing sidecars
#   ./install_app.sh preview   # serve prepared dist on loopback (visual preview only)
#   ./install_app.sh install   # backup current app, copy the new one, de-quarantine
#   ./install_app.sh verify    # identity/signature/title check of the installed app
#   ./install_app.sh rollback  # restore the newest backup
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_DIR="$ROOT/product/app"
BUNDLE="$APP_DIR/target/release/bundle/macos/OpenLumind.app"
DEST="$HOME/Applications/OpenLumind.app"
EXPECT_ID="ai.openlumind"
EXPECT_AUTHORITY="Lumind Local Signing"

say() { printf '[install_app] %s\n' "$*"; }

case "${1:-verify}" in
  build)
    say "preparing release frontend and bundled brain"
    bash "$ROOT/product/scripts/prepare_dist.sh"
    BUILD_ENV="$ROOT/product/recon/runtime_bundle/.venv"
    if [ ! -x "$BUILD_ENV/bin/python" ]; then
      uv venv --python 3.12 "$BUILD_ENV"
    fi
    uv pip install --python "$BUILD_ENV/bin/python" -r "$ROOT/product/scripts/brain-build-requirements.txt"
    "$BUILD_ENV/bin/python" "$ROOT/product/scripts/build_brain.py"
    say "building (frontendDist = product/app/dist)"
    ( cd "$APP_DIR" && CI=true pnpm tauri build --bundles app )
    say "built: $BUNDLE"
    ;;

  dev)
    # 不复制进 Applications：旧 install 固定取 release，接在 debug 构建后会装回旧壳。
    bash "$ROOT/product/scripts/prepare_dist.sh"
    ( cd "$APP_DIR" && CI=true pnpm tauri build --debug --bundles app --config '{"identifier":"ai.openlumind.dev","productName":"OpenLumind Dev"}' )
    DEV_BUNDLE="$APP_DIR/target/debug/bundle/macos/OpenLumind Dev.app"
    codesign --verify --deep --strict "$DEV_BUNDLE"
    [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$DEV_BUNDLE/Contents/Info.plist")" = 'ai.openlumind.dev' ]
    "$DEV_BUNDLE/Contents/MacOS/openlumind-brain" --check-resources
    say "debug bundle (not installed): $DEV_BUNDLE"
    ;;

  preview)
    # 只看 dist。HTTP 页面没有托管令牌，不能代替在正式包上验证模型设置。
    bash "$ROOT/product/scripts/prepare_dist.sh"
    say 'dist preview: http://127.0.0.1:5174/ (Ctrl-C to stop)'
    exec python3 -m http.server 5174 --bind 127.0.0.1 --directory "$APP_DIR/dist"
    ;;

  install)
    [ -d "$BUNDLE" ] || { say "no bundle at $BUNDLE (run: $0 build)"; exit 2; }
    if [ -d "$DEST" ]; then
      BAK="$DEST.bak-$(date +%Y%m%d-%H%M%S)"
      say "backup -> $BAK"
      cp -R "$DEST" "$BAK"
    fi
    say "installing -> $DEST"
    rm -rf "$DEST"
    cp -R "$BUNDLE" "$DEST"
    xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
    "$0" verify
    ;;

  verify)
    [ -d "$DEST" ] || { say "not installed: $DEST"; exit 2; }
    id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$DEST/Contents/Info.plist")"
    say "bundle id: $id"
    [ "$id" = "$EXPECT_ID" ] || { say "unexpected bundle id (want $EXPECT_ID)"; exit 3; }
    auth="$(codesign -dvvv "$DEST" 2>&1 | sed -n 's/^Authority=//p' | head -1)"
    say "authority: ${auth:-<unsigned>}"
    [ "$auth" = "$EXPECT_AUTHORITY" ] || { say "unexpected signing authority"; exit 4; }
    codesign --verify --deep --strict "$DEST"
    BRAIN="$DEST/Contents/MacOS/openlumind-brain"
    if [ "${OPENLUMIND_VERIFY_LEGACY:-0}" != "1" ]; then
      [ -x "$BRAIN" ] || { say "bundled brain is missing"; exit 5; }
      codesign --verify --strict "$BRAIN"
      "$BRAIN" --check-resources
    fi
    codesign --verify --strict "$DEST/Contents/MacOS/automation-server"
    say "binary sha256: $(shasum -a 256 "$DEST/Contents/MacOS/michael-ide" | cut -d' ' -f1)"
    say "ok"
    ;;

  rollback)
    BAK="$(ls -dt "$DEST".bak-* 2>/dev/null | head -1 || true)"
    [ -n "$BAK" ] || { say "no backup found"; exit 2; }
    say "rolling back to $BAK"
    rm -rf "$DEST"
    cp -R "$BAK" "$DEST"
    # 旧包没有本次新增的侧车；回滚仍验证原身份及签名，不要求新版本文件。
    OPENLUMIND_VERIFY_LEGACY=1 "$0" verify
    ;;

  *)
    say "usage: $0 {build|dev|preview|install|verify|rollback}"
    exit 2
    ;;
esac

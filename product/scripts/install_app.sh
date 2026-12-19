#!/usr/bin/env bash
# Build / install / verify the OpenLumind client app bundle.
#
# Why a script: the install step used to be ad-hoc in each session (copy the
# bundle, strip quarantine, sign, relaunch), which is exactly the kind of step
# that silently ships a stale or unsigned build. This pins the sequence and
# keeps a timestamped backup so a rollback is one `cp -R` away.
#
#   ./install_app.sh build [--dmg] # release .app; optionally also produce a DMG
#   ./install_app.sh dev       # signed debug bundle in the workspace, existing sidecars
#   ./install_app.sh preview   # serve built dist-next on loopback port 5176 (visual preview only)
#   ./install_app.sh install   # backup current app, copy the new one, de-quarantine
#   ./install_app.sh verify    # identity/signature/title check of the installed app
#   ./install_app.sh rollback  # restore the newest backup
#
# Formal `build` / `install` target the pure-source Next frontend (src-next -> dist-next).
# Until real desktop closed-loop acceptance flips product/scripts/next_acceptance.txt from
# `pending` to `accepted`, both commands refuse before any side effect (including installing
# an already-built bundle). `verify` and `rollback` stay available for the installed formal app.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_DIR="$ROOT/product/app"
BUNDLE="$APP_DIR/target/release/bundle/macos/OpenLumind.app"
DEST="$HOME/Applications/OpenLumind.app"
EXPECT_ID="ai.openlumind"
EXPECT_AUTHORITY="${OPENLUMIND_SIGNING_IDENTITY:-Lumind Local Signing}"
PREVIEW_PORT=5176
NEXT_ACCEPTANCE_FILE="$ROOT/product/scripts/next_acceptance.txt"

say() { printf '[install_app] %s\n' "$*"; }

# 正式 build/install 的默认拒绝门禁。发布链已切到纯源码 Next，但真实桌面端闭环验收
# 尚未通过；一次误调用就会重编产物，甚至覆盖 ~/Applications 下的正式包，所以拒绝必须
# 在任何 mkdir、构建、备份、ditto、mv 或子进程登记之前发生。verify / rollback 不受此门禁
# 约束，保证已装正式版随时可校验和回退。只有显式验收标记才放行。
next_formal_accepted() {
    [ -r "$NEXT_ACCEPTANCE_FILE" ] || return 1
    local line
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            ''|'#'*) continue ;;
            accepted) return 0 ;;
            *) return 1 ;;
        esac
    done < "$NEXT_ACCEPTANCE_FILE"
    return 1
}

refuse_unaccepted_next() {
    local action="$1"
    {
        say "REFUSED: formal '$action' is blocked because the Next frontend has not passed acceptance."
        say "正式 '$action' 已切到未通过验收的纯源码 Next 前端（src-next -> dist-next），默认拒绝执行。"
        say "已在任何副作用前停止：未修改构建产物、安装包、备份或用户数据。"
        say "验收前请使用隔离的 OpenLumind Next.app 试用路径（bash product/scripts/build_next_app.sh）；通过验收后将 product/scripts/next_acceptance.txt 改为 accepted。"
    } >&2
    exit 6
}

verify_bundle() {
    local bundle="$1" legacy="${2:-0}" id auth brain req
    id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$bundle/Contents/Info.plist")"
    say "bundle id: $id"
    [ "$id" = "$EXPECT_ID" ] || { say "unexpected bundle id (want $EXPECT_ID)"; exit 3; }
    auth="$(codesign -dvvv "$bundle" 2>&1 | sed -n 's/^Authority=//p' | sed -n '1p')"
    say "authority: ${auth:-<unsigned>}"
    [ "$auth" = "$EXPECT_AUTHORITY" ] || { say "unexpected signing authority (want $EXPECT_AUTHORITY)"; exit 4; }
    codesign --verify --deep --strict "$bundle"
    req="$(codesign -d -r- "$bundle" 2>&1 | sed -n 's/^#\{0,1\} *designated => //p')"
    case "$req" in
      ''|cdhash*) say "missing stable designated requirement: $req"; exit 4 ;;
    esac
    brain="$bundle/Contents/MacOS/openlumind-brain"
    if [ "$legacy" != "1" ]; then
      [ -x "$brain" ] || { say "bundled brain is missing"; exit 5; }
      codesign --verify --strict "$brain"
      "$brain" --check-resources
      local host="$bundle/Contents/MacOS/openlumind-browser-host"
      [ -x "$host" ] || { say "bundled browser host is missing"; exit 5; }
      codesign --verify --strict "$host"
      "$host" --check-extension
    fi
    codesign --verify --strict "$bundle/Contents/MacOS/automation-server"
    local main_bin="$bundle/Contents/MacOS/lumind-ide"
    if [ ! -x "$main_bin" ] && [ -x "$bundle/Contents/MacOS/michael-ide" ]; then
      main_bin="$bundle/Contents/MacOS/michael-ide"
      say "note: verifying pre-rename binary name ($(basename "$main_bin"))"
    fi
    [ -x "$main_bin" ] || { say "main binary lumind-ide is missing"; exit 5; }
    say "binary sha256: $(shasum -a 256 "$main_bin" | cut -d' ' -f1)"
}

case "${1:-verify}" in
  build)
    if ! next_formal_accepted; then refuse_unaccepted_next build; fi
    case "$#:${2:-}" in
      1:) BUNDLES=app ;;
      2:--dmg) BUNDLES=app,dmg ;;
      *) say "usage: $0 build [--dmg]"; exit 2 ;;
    esac
    if [ "$(uname -s)/$(uname -m)" != "Darwin/arm64" ]; then
      say "this build requires native macOS arm64"
      exit 2
    fi

    # Only build hooks explicitly allowed by pnpm-workspace.yaml may run in CI.
    ( cd "$APP_DIR" && CI=true pnpm install --frozen-lockfile )

    # Keep release dependencies out of any running gateway's venv.
    BUILD_ENV="$APP_DIR/target/brain-build/.venv"
    if [ ! -x "$BUILD_ENV/bin/python" ]; then
      mkdir -p "$(dirname "$BUILD_ENV")"
      uv venv --managed-python --python 3.12 "$BUILD_ENV"
    fi
    uv pip sync --python "$BUILD_ENV/bin/python" "$ROOT/product/scripts/brain-build-requirements.txt"
    # 纯源码前端（src-next -> dist-next）：先跑 verify:next 门禁，再产出 dist-next/。
    ( cd "$APP_DIR" && npm run verify:next && npm run build:next )
    ( cd "$ROOT" && "$BUILD_ENV/bin/python" "$ROOT/product/scripts/build_brain.py" )

    # The source crate has its own Cargo workspace; don't retain a prebuilt sidecar by accident.
    TRIPLE=aarch64-apple-darwin
    AUTOMATION_TARGET="$APP_DIR/target/automation-framework"
    ( cd "$APP_DIR" && cargo build --manifest-path automation-framework/Cargo.toml --locked --release \
         --features "system browser" --bin automation-server --target "$TRIPLE" --target-dir "$AUTOMATION_TARGET" )
    SIDECAR="$AUTOMATION_TARGET/$TRIPLE/release/automation-server"
    test "$(lipo -archs "$SIDECAR")" = arm64
    cp "$SIDECAR" "$APP_DIR/src-tauri/binaries/automation-server-$TRIPLE"

    # Freeze the stdlib-only host with the same locked Python environment as the brain.
    # Chrome must be able to launch it without a checkout or a system Python.
    HOST_NAME=openlumind-browser-host
    HOST_BUILD="$APP_DIR/target/browser-host-build"
    ( cd "$APP_DIR" && PYINSTALLER_CONFIG_DIR="$HOST_BUILD/cache" \
         "$BUILD_ENV/bin/python" -m PyInstaller --noconfirm --onefile \
         --name "$HOST_NAME" --target-arch arm64 --distpath "$HOST_BUILD/dist" \
         --workpath "$HOST_BUILD/work" --specpath "$HOST_BUILD" \
         "$ROOT/product/openlumind_browser/native_host.py" )
    cp "$HOST_BUILD/dist/$HOST_NAME" "$APP_DIR/src-tauri/binaries/$HOST_NAME-$TRIPLE"

    say "building (frontendDist = product/app/dist-next, 纯源码前端)"
    ( cd "$APP_DIR"
      unset CARGO_BUILD_TARGET
      CI=true CARGO_TARGET_DIR="$APP_DIR/target" APPLE_SIGNING_IDENTITY="$EXPECT_AUTHORITY" \
        pnpm tauri build --config src-tauri/tauri.browser-bridge.conf.json --bundles "$BUNDLES" -- --locked )
    for exe in lumind-ide openlumind-brain automation-server openlumind-browser-host; do
      [ "$(lipo -archs "$BUNDLE/Contents/MacOS/$exe")" = arm64 ] || { say "$exe is not arm64"; exit 5; }
    done
    verify_bundle "$BUNDLE"
    "$BUILD_ENV/bin/python" "$ROOT/product/openlumind_browser/test_bundled_host.py" "$BUNDLE"
    say "built: $BUNDLE"
    # 打包完成后立刻回收一次性中间文件（brain stage / PyInstaller work /
    # automation cargo target / debug bundle）。保留 .app 产物、dist、侧车和
    # brain 复用凭据，所以下一次 build/install 不受影响。
    # 清理失败只警告：包已经验证通过，不能因为删临时文件失败把一次成功打包报红。
    if ! bash "$ROOT/product/scripts/clean_build_artifacts.sh" --yes; then
      say "WARNING: build artifact cleanup failed; run clean_build_artifacts.sh manually"
    fi
    ;;

  dev)
    # 不复制进 Applications：旧 install 固定取 release，接在 debug 构建后会装回旧壳。
    ( cd "$APP_DIR" && npm run build:next )
    ( cd "$APP_DIR" && CI=true pnpm tauri build --debug --bundles app --config '{"identifier":"ai.openlumind.dev","productName":"OpenLumind Dev"}' )
    DEV_BUNDLE="$APP_DIR/target/debug/bundle/macos/OpenLumind Dev.app"
    codesign --verify --deep --strict "$DEV_BUNDLE"
    [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$DEV_BUNDLE/Contents/Info.plist")" = 'ai.openlumind.dev' ]
    "$DEV_BUNDLE/Contents/MacOS/openlumind-brain" --check-resources
    say "debug bundle (not installed): $DEV_BUNDLE"
    ;;

  preview)
    # 只看 dist-next。HTTP 页面没有托管令牌，不能代替在正式包上验证模型设置。
    # 专用预览端口与 Tauri/Vite 开发服务器分开，两者可以同时运行。
    ( cd "$APP_DIR" && npm run build:next )
    say "dist-next preview: http://127.0.0.1:$PREVIEW_PORT/ (Ctrl-C to stop)"
    exec python3 -m http.server "$PREVIEW_PORT" --bind 127.0.0.1 --directory "$APP_DIR/dist-next"
    ;;

  install)
    # 同样覆盖“已有产物直接 install”：bundle 可能来自旧构建或绕过 build 的产物，
    # 必须在 verify_bundle、rm、ditto、mv、xattr 和 browser-host 登记之前拒绝。
    if ! next_formal_accepted; then refuse_unaccepted_next install; fi
    [ -d "$BUNDLE" ] || { say "no bundle at $BUNDLE (run: $0 build)"; exit 2; }
    verify_bundle "$BUNDLE"
    STAGE="$DEST.new"
    rm -rf "$STAGE"
    say "staging -> $STAGE"
    ditto "$BUNDLE" "$STAGE"
    xattr -dr com.apple.quarantine "$STAGE" 2>/dev/null || true
    verify_bundle "$STAGE"
    BAK="$DEST.bak-$(date +%Y%m%d-%H%M%S)"
    if [ -d "$DEST" ]; then
      say "swapping $DEST -> $BAK and $STAGE -> $DEST"
      mv "$DEST" "$BAK"
      if ! mv "$STAGE" "$DEST"; then
        say "ERROR: swap failed, restoring $BAK -> $DEST" >&2
        mv "$BAK" "$DEST" || true
        rm -rf "$STAGE" || true
        exit 1
      fi
    else
      say "installing -> $DEST"
      mv "$STAGE" "$DEST"
    fi
    "$0" verify
    "$DEST/Contents/MacOS/openlumind-browser-host" --register
    # install 刚生成一份备份作为回滚点；clean 默认保留最新一份，正好留它，
    # 只回收更早的备份和 build 遗留的中间文件。清理失败只警告，不改变安装结果。
    if ! bash "$ROOT/product/scripts/clean_build_artifacts.sh" --yes; then
      say "WARNING: post-install cleanup failed; run clean_build_artifacts.sh manually"
    fi
    ;;

  verify)
    [ -d "$DEST" ] || { say "not installed: $DEST"; exit 2; }
    verify_bundle "$DEST" "${OPENLUMIND_VERIFY_LEGACY:-0}"
    say "ok"
    ;;

  rollback)
    APPS_DIR="$(dirname "$DEST")"
    BAK="$(find "$APPS_DIR" -maxdepth 1 -type d -name "$(basename "$DEST").bak-*" 2>/dev/null | sort | tail -n 1 || true)"
    [ -n "$BAK" ] || { say "no backup found"; exit 2; }
    STAGE="$DEST.new"
    rm -rf "$STAGE"
    say "staging rollback from $BAK -> $STAGE"
    ditto "$BAK" "$STAGE"
    xattr -dr com.apple.quarantine "$STAGE" 2>/dev/null || true
    # 旧包没有本次新增的侧车；回滚仍验证原身份及签名，不要求新版本文件。
    verify_bundle "$STAGE" 1
    if [ -d "$DEST" ]; then
      PREV="$DEST.pre-rollback-$(date +%Y%m%d-%H%M%S)"
      mv "$DEST" "$PREV"
      if ! mv "$STAGE" "$DEST"; then
        say "ERROR: rollback swap failed, restoring $PREV -> $DEST" >&2
        mv "$PREV" "$DEST" || true
        rm -rf "$STAGE" || true
        exit 1
      fi
      rm -rf "$PREV" || true
    else
      mv "$STAGE" "$DEST"
    fi
    OPENLUMIND_VERIFY_LEGACY=1 "$0" verify
    if [ -x "$DEST/Contents/MacOS/openlumind-browser-host" ]; then
      "$DEST/Contents/MacOS/openlumind-browser-host" --register
    fi
    ;;

  *)
    say "usage: $0 {build [--dmg]|dev|preview|install|verify|rollback}"
    exit 2
    ;;
esac

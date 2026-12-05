#!/usr/bin/env bash
# 清掉打包产生的一次性中间文件；保留可复用的产物和回滚点。
#
# 为什么要它：一次 build 会在 target/ 下堆出十几个 GB 的中间目录
# （brain 冻结 stage、PyInstaller work/cache、automation 的 cargo target、
# debug bundle），install 还会在 ~/Applications 下留 85MB 一份的 .app.bak-*。
# 实测 2026-12-03：target 21G、旧备份 3 份共 255MB，而且没有任何步骤回收它们。
#
# 保留什么、为什么：
#   - target/release/bundle/macos/OpenLumind.app ：打包产物，下次 install 直接用；
#   - product/app/dist ：prepare_dist 产出的完整前端基线，build 的正式输入；
#   - brain-build/.venv + freeze-receipt.json + freeze.lock ：构建依赖与复用凭据。
#     删掉 .venv 会让下次 build 重新 uv venv + uv pip sync，纯属白付代价；
#     删掉 receipt 会让 build_brain.py 重编网关（freezer=build 而非 skip）。
#   - src-tauri/binaries/* ：已打进包的侧车，Tauri 构建输入，删了下次构建缺文件；
#   - ~/Applications 下最新一份 .app.bak-* ：回滚点，清掉就没有退路了。
#
# 默认试运行，只打印不删。确认后加 --yes 才真删。
# --all-backups 连最新那份回滚点一起删（一般不要）。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_DIR="$ROOT/product/app"
TARGET="$APP_DIR/target"
APPS="$HOME/Applications"
PREFIX="OpenLumind.app.bak-"
YES=0
ALL_BACKUPS=0

for arg in "$@"; do
  case "$arg" in
    --yes) YES=1 ;;
    --all-backups) ALL_BACKUPS=1 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '[clean_build] %s\n' "$*"; }

removed_kb=0
failed_paths=()
remove_path() {
  local p="$1" size
  [ -e "$p" ] || return 0
  size=$(du -sk "$p" 2>/dev/null | cut -f1 | tr -d ' ' || echo 0)
  if [ "$YES" -eq 1 ]; then
    chmod -R u+w "$p" 2>/dev/null || true
    rm -rf "$p" 2>/dev/null || true
    if [ -e "$p" ]; then
      say "FAILED to remove $p" >&2
      failed_paths+=("$p")
      return 0
    fi
    removed_kb=$((removed_kb + size))
    say "removed $p ($((size / 1024)) MB)"
  else
    say "[dry-run] would remove $p ($((size / 1024)) MB)"
  fi
}

echo "=== 构建中间文件 ==="

# brain 冻结的 stage：build_brain.py 用 MANIFEST_SHA256（32 字节 hex）命名，
# 冻结过程另有 tempfile.TemporaryDirectory 建的临时 stage。两者都是一次性资源副本。
# 只删这 64 位 hex 目录，.venv / freeze-receipt.json / freeze.lock 留下。
BRAIN_STAGE="$TARGET/brain-build"
if [ -d "$BRAIN_STAGE" ]; then
  while IFS= read -r d; do
    base="$(basename "$d")"
    if [[ "$base" =~ ^[0-9a-f]{64}$ ]]; then
      remove_path "$d"
    fi
  done < <(find "$BRAIN_STAGE" -mindepth 1 -maxdepth 1 -type d 2>/dev/null)
  if python3 - "$BRAIN_STAGE/freeze.lock" <<'PY'
import fcntl, os, sys
lock_path = sys.argv[1]
if not os.path.exists(lock_path):
    sys.exit(0)
with open(lock_path, "a+") as f:
    try:
        fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        fcntl.flock(f.fileno(), fcntl.LOCK_UN)
        sys.exit(0)
    except BlockingIOError:
        sys.exit(1)
PY
  then
    while IFS= read -r d; do
      remove_path "$d"
    done < <(find "$BRAIN_STAGE" -mindepth 1 -maxdepth 1 -type d -name 'tmp*' 2>/dev/null)
  else
    say "skipping tmp* cleanup: freeze.lock is held by an active build"
  fi
fi

# browser host：PyInstaller 的 work/cache/dist 与历史遗留的 chrome-for-testing
# 下载缓存。产物在 build 时已拷进 src-tauri/binaries，这里都是可再生或无用副本。
HOST_BUILD="$TARGET/browser-host-build"
if [ -d "$HOST_BUILD" ]; then
  for name in work cache dist chrome-for-testing chrome-for-testing-verified \
              chrome-mac-arm64-*.zip; do
    for p in "$HOST_BUILD"/$name; do
      remove_path "$p"
    done
  done
fi

# automation-server 的 cargo target：sidecar 已拷进 src-tauri/binaries。
remove_path "$TARGET/automation-framework"

# debug bundle 只用于 dev 预览；正式 install 固定取 release。
remove_path "$TARGET/debug/bundle"

# 注意：不碰 $TARGET/release/bundle/macos/OpenLumind.app（打包产物）
# 也不碰 $APP_DIR/dist（正式前端基线）和 $APP_DIR/src-tauri/binaries（侧车）。

echo
echo "=== 安装包备份 ==="
BACKUPS=()
while IFS= read -r line; do
  [ -n "$line" ] && BACKUPS+=("$line")
done < <(find "$APPS" -maxdepth 1 -type d -name "${PREFIX}*" 2>/dev/null | sort)

if [ "${#BACKUPS[@]}" -eq 0 ]; then
  say "no $PREFIX backups"
else
  # 按时间戳排序，最后一个是最新一份，留作回滚点。
  KEEP_FROM=$(( ${#BACKUPS[@]} - 1 ))
  [ "$ALL_BACKUPS" -eq 1 ] && KEEP_FROM=${#BACKUPS[@]}
  if [ "$KEEP_FROM" -lt "${#BACKUPS[@]}" ]; then
    # 保留的是索引 KEEP_FROM 那一份（循环只删 0..KEEP_FROM-1）。
    say "keeping rollback point: $(basename "${BACKUPS[$KEEP_FROM]}")"
  fi
  for ((i = 0; i < KEEP_FROM; i++)); do
    remove_path "${BACKUPS[$i]}"
  done
fi

echo
if [ "$YES" -eq 1 ]; then
  if [ "${#failed_paths[@]}" -gt 0 ]; then
    say "done with ${#failed_paths[@]} failure(s); reclaimed ~$((removed_kb / 1024)) MB" >&2
    for fp in "${failed_paths[@]}"; do
      say "  failed: $fp" >&2
    done
    exit 1
  fi
  say "done; reclaimed ~$((removed_kb / 1024)) MB"
else
  say "dry-run only; nothing removed. Rerun with --yes to actually clean."
fi

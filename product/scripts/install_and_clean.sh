#!/usr/bin/env bash
# 安装刚构建好的 OpenLumind 包到 ~/Applications。
#
# 为什么需要你手动跑：IDE 沙箱对 ~/Applications 的写入这次被拒了
# （cp: ...bak-...: Operation not permitted），而 install_app.sh 的备份步骤正好落在那里。
# 你在自己的终端里跑没有这个限制。
#
# 重复跑是安全的：install 会先备份当前包再覆盖，跑几次结果一样。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

CLEAN_BACKUPS=0
for arg in "$@"; do
  case "$arg" in
    --clean-backups) CLEAN_BACKUPS=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

echo "=== 构建产物 ==="
BUNDLE=product/app/target/release/bundle/macos/OpenLumind.app
[ -d "$BUNDLE" ] || { echo "没有构建产物：$BUNDLE" >&2; exit 2; }
echo "  存在：$BUNDLE"
shasum -a 256 "$BUNDLE/Contents/MacOS/lumind-ide" | sed 's/^/  新包 sha256: /'
if [ -f "$HOME/Applications/OpenLumind.app/Contents/MacOS/lumind-ide" ]; then
  shasum -a 256 "$HOME/Applications/OpenLumind.app/Contents/MacOS/lumind-ide" | sed 's/^/  当前已装  : /'
elif [ -f "$HOME/Applications/OpenLumind.app/Contents/MacOS/michael-ide" ]; then
  shasum -a 256 "$HOME/Applications/OpenLumind.app/Contents/MacOS/michael-ide" | sed 's/^/  当前已装(旧名): /'
else
  echo "  当前已装  : （未安装）"
fi

echo
echo "=== 安装 ==="
bash product/scripts/install_app.sh install

echo
echo "=== 安装后核对 ==="
shasum -a 256 "$HOME/Applications/OpenLumind.app/Contents/MacOS/lumind-ide" | sed 's/^/  已装 sha256: /'

echo
if [ "$CLEAN_BACKUPS" -eq 1 ]; then
  echo "=== 清理旧备份（显式授权；保留最新一份作回滚点）==="
  bash product/scripts/clean_app_backups.sh --yes
else
  echo "=== 旧备份未清理 ==="
  echo "  安装本身会留一份回滚点。要回收更早的备份，显式重跑："
  echo "    bash product/scripts/install_and_clean.sh --clean-backups"
  echo "  或先试运行：bash product/scripts/clean_app_backups.sh"
fi

echo
echo "完成。请退出并重新打开 OpenLumind，新网关才会生效。"
echo "重启后可以用这条确认技能端点在了："
echo '  curl -s http://127.0.0.1:8787/health'

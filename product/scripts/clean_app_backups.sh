#!/usr/bin/env bash
# 清理 ~/Applications 下累积的 OpenLumind.app.bak-* 备份。
#
# 为什么需要它：install_app.sh 的 install 每次都会先备份当前包再覆盖，每份 85MB，
# 一天装几次就堆几百 MB，而且没有任何东西会自己回收。实测 2026-12-03 一天就留了 6 份。
#
# 为什么要你在自己的终端里跑：删除 ~/Applications 下的文件在 IDE 沙箱里会被拒
# （每个文件都报 Operation not permitted）。install 能成功是因为 install_app.sh
# 内部有放行机制，普通 rm 没有。
#
# 默认是试运行，只打印不删。确认无误后加 --yes 才真删。
# 默认保留最新的一份备份作为回滚点；--all 连它一起删（删完就没有回滚点了）。
set -euo pipefail

APPS="$HOME/Applications"
PREFIX="OpenLumind.app.bak-"
YES=0
KEEP_ALL=0

for arg in "$@"; do
  case "$arg" in
    --yes)   YES=1 ;;
    --all)   KEEP_ALL=1 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

[ -d "$APPS" ] || { echo "没有 $APPS" >&2; exit 2; }

INSTALLED="$APPS/OpenLumind.app"
if [ -x "$INSTALLED/Contents/MacOS/lumind-ide" ]; then
  echo "当前安装包 lumind-ide sha256: $(shasum -a 256 "$INSTALLED/Contents/MacOS/lumind-ide" | cut -d' ' -f1)"
elif [ -x "$INSTALLED/Contents/MacOS/michael-ide" ]; then
  echo "当前安装包 lumind-ide (旧名 michael-ide) sha256: $(shasum -a 256 "$INSTALLED/Contents/MacOS/michael-ide" | cut -d' ' -f1)"
else
  echo "警告：$INSTALLED 下没有 lumind-ide，可能没装" >&2
fi
echo

# 按名字排序；时间戳后缀就是时间顺序，所以最后一个是最近的。
# 不用 mapfile —— macOS 自带的是 bash 3.2，没有这个内建命令。
BACKUPS=()
while IFS= read -r line; do
  [ -n "$line" ] && BACKUPS+=("$line")
done < <(find "$APPS" -maxdepth 1 -type d -name "${PREFIX}*" 2>/dev/null | sort)

if [ "${#BACKUPS[@]}" -eq 0 ]; then
  echo "没有备份可清理。"
  exit 0
fi

echo "发现 ${#BACKUPS[@]} 份备份："
i=0
for b in "${BACKUPS[@]}"; do
  i=$((i+1))
  sha=$(shasum -a 256 "$b/Contents/MacOS/lumind-ide" 2>/dev/null | cut -d' ' -f1 || shasum -a 256 "$b/Contents/MacOS/michael-ide" 2>/dev/null | cut -d' ' -f1 || echo "-")
  size=$(du -sh "$b" 2>/dev/null | cut -f1 || echo "?")
  printf '  %d) %s  %s  %s\n' "$i" "$(basename "$b")" "${sha:0:16}" "$size"
done
echo

# 保留最新一份作为回滚点，除非 --all。
# 要删的是**较旧**那一段（索引 0 .. END-1），最新那份（索引 len-1）留下。
if [ "$KEEP_ALL" -eq 0 ]; then
  KEEP_FROM=$(( ${#BACKUPS[@]} - 1 ))
  echo "保留最新一份作回滚点：$(basename "${BACKUPS[$KEEP_FROM]}")"
  echo "（要连它一起删，加 --all）"
  echo
else
  KEEP_FROM=${#BACKUPS[@]}
fi

if [ "$KEEP_FROM" -le 0 ]; then
  echo "没有需要删除的。"
  exit 0
fi

TOTAL=0
for ((i=0; i<KEEP_FROM; i++)); do
  b="${BACKUPS[$i]}"
  if [ "$YES" -eq 0 ]; then
    echo "[试运行] 将删除 $(basename "$b")"
  else
    echo "删除 $(basename "$b") ..."
    chmod -R u+w "$b" 2>/dev/null || true
    rm -rf "$b"
    if [ -d "$b" ]; then
      echo "  失败：$b 仍然存在" >&2
    else
      TOTAL=$((TOTAL+1))
    fi
  fi
done

echo
if [ "$YES" -eq 0 ]; then
  echo "试运行结束，什么都没删。确认后重跑：bash $0 --yes"
else
  echo "已删除 $TOTAL 份备份。"
  echo "剩余："
  find "$APPS" -maxdepth 1 -type d -name "${PREFIX}*" 2>/dev/null | sort | sed 's/^/  /' || true
  echo
  echo "提醒：正在运行的旧进程仍持有已删除的文件句柄，重启应用后才会用上新包。"
fi

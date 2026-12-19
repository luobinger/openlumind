#!/usr/bin/env bash
# OpenLumind Next 正式发布验收门禁（唯一判据）。
#
# 受支持的正式构建入口统一调用这里：
#   - product/scripts/install_app.sh build / install
#   - product/app/package.json build:signed（在求值签名配置之前）
#   - product/app/scripts/build-signed.sh（在解析签名身份/读取凭据之前）
#   - product/app/src-tauri/tauri.conf.json beforeBuildCommand（默认正式 Tauri 构建）
# 隔离 Next（tauri.next.conf.json / build_next_app.sh）、dev、纯前端 build:next、
# verify 与 rollback 不走此门禁。
#
# 判据（fail closed）：状态文件缺失/不可读、没有标记行、含任何非 accepted 的标记行
# （无效或互相矛盾）都拒绝。忽略空行与首字符为 # 的注释行；标记行去掉首尾空白后
# 必须精确等于 accepted，且至少有一条。
#
# 单独运行：bash product/scripts/next_acceptance_gate.sh <入口名>
# 放行退出 0；拒绝向 stderr 输出原因并退出 6。
if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
    set -euo pipefail
fi

_next_acceptance_gate_dir="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
_next_acceptance_gate_root="$(cd "$_next_acceptance_gate_dir/../.." && pwd)"
NEXT_ACCEPTANCE_FILE="$_next_acceptance_gate_root/product/scripts/next_acceptance.txt"

next_acceptance_reason() {
    local file="$NEXT_ACCEPTANCE_FILE"
    if [ ! -r "$file" ]; then
        printf 'missing or unreadable acceptance file: %s' "$file"
        return 1
    fi
    local line trimmed seen=0
    while IFS= read -r line || [ -n "$line" ]; do
        trimmed="${line#"${line%%[![:space:]]*}"}"
        trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
        if [ -z "$trimmed" ]; then
            continue
        fi
        case "$trimmed" in
            \#*) continue ;;
        esac
        if [ "$trimmed" != "accepted" ]; then
            printf 'invalid or contradictory acceptance marker: %s' "$trimmed"
            return 1
        fi
        seen=$((seen + 1))
    done < "$file"
    if [ "$seen" -eq 0 ]; then
        printf 'acceptance file has no marker line (expected accepted)'
        return 1
    fi
    return 0
}

next_acceptance_require() {
    local action="${1:-formal-build}"
    local reason=""
    if reason="$(next_acceptance_reason)"; then
        return 0
    fi
    {
        printf '[next_acceptance] REFUSED: formal %s is blocked because the Next frontend has not passed acceptance.\n' "$action"
        printf '[next_acceptance] 正式 %s 已切到未通过验收的纯源码 Next 前端（src-next -> dist-next），默认拒绝执行。\n' "$action"
        printf '[next_acceptance] 验收判据未满足：%s\n' "${reason:-unknown}"
        printf '[next_acceptance] 已在任何副作用前停止：未修改构建产物、安装包、备份或用户数据。\n'
        printf '[next_acceptance] 验收前请使用隔离的 OpenLumind Next.app 试用路径（bash product/scripts/build_next_app.sh）；通过验收后将 product/scripts/next_acceptance.txt 的标记改为 accepted。\n'
    } >&2
    return 1
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
    if next_acceptance_require "${1:-formal-build}"; then
        exit 0
    fi
    exit 6
fi

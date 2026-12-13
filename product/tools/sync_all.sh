#!/usr/bin/env bash
# sync_all.sh — 一条命令把 mrdayone-ppt 桶全量拉下来并按类目归好。
# 前提：QINIU_AK / QINIU_SK 已存进本机密钥库（macOS Keychain，service="Mr. Day One 密钥库"）。
#   入库（值交互输入，不回显、不进 argv/历史）：
#     security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_AK -w
#     security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_SK -w
set -euo pipefail
cd "$(dirname "$0")/../.."   # 仓库根
SVC="Mr. Day One 密钥库"
DEST="${DEST:-product/reference/office-templates}"
WORKERS="${WORKERS:-6}"
have(){ security find-generic-password -s "$SVC" -a "$1" >/dev/null 2>&1; }

if ! have QINIU_AK || ! have QINIU_SK; then
  echo "[缺凭据] 先把 AK/SK 存进密钥库（$SVC 的 QINIU_AK / QINIU_SK）："
  echo '  security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_AK -w'
  echo '  security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_SK -w'
  exit 2
fi

echo "[1/3] 自检签名器"; python3 product/tools/office_templates_sync.py --self-test
echo "[2/3] 看规模";     python3 product/tools/office_templates_sync.py --status --dest "$DEST"
echo "[3/3] 全量拉取 + 重建索引"
python3 product/tools/office_templates_sync.py --dest "$DEST" --workers "$WORKERS" --write-index
echo "[done] 目标目录：$DEST"

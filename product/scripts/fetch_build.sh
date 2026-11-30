#!/usr/bin/env bash
# 下载某历史版本的 macOS arm64 构建到本目录
# 用法: ./fetch_build.sh 0.14.6
set -euo pipefail
V="${1:?usage: fetch_build.sh <version like 0.14.6>}"
FN="Mr.Day.One_${V}_aarch64.dmg"
URL="https://code.mrday.one/api/ide/update/download/v${V}/${FN}"
OUT="$(cd "$(dirname "$0")" && pwd)"
echo "GET $URL"
curl -fL --retry 2 -o "$OUT/$FN" "$URL"
echo "saved $OUT/$FN ($(du -h "$OUT/$FN" | cut -f1))"
# 解出二进制（可选）: hdiutil attach -> 取出 Mr. Day One.app/Contents/MacOS/Mr. Day One -> hdiutil detach

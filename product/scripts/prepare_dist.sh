#!/usr/bin/env bash
# Make `product/app/dist` buildable: apply every patch the shipped client needs,
# then verify each one. This exists because `app/dist` is gitignored: the patched
# state lives only on disk, and forgetting one script (the brand string lives in
# the obfuscator's string table, not in the i18n pack) silently ships a regression.
#
#   product/scripts/prepare_dist.sh            # apply + verify
#   product/scripts/prepare_dist.sh --check    # verify only (CI / pre-commit)
#   OPENLUMIND_DIST=/tmp/dist product/scripts/prepare_dist.sh   # any copy
#
# Steps (all idempotent):
#   1. MSE exemption list  — /api/ide/assemble, /v1/models, /api/models, /api/me
#   2. brand, text level   — index.html + every dist html + every dist asset js
#   3. brand, string table — obfuscator array (custom base64), e.g. " — Mr. Day One"
#   4. bootstrap           — copy recon/frontend_extract/ol_bootstrap.js into assets/
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIST="${OPENLUMIND_DIST:-$ROOT/product/app/dist}"
PY="$ROOT/product/local_brain_gateway/.venv/bin/python"
PATCHES="$ROOT/product/recon/frontend_extract"
MODE="apply"
[ "${1:-}" = "--check" ] && MODE="check"

say() { printf '[prepare_dist] %s\n' "$*"; }
die() { printf '[prepare_dist] ERROR: %s\n' "$*" >&2; exit 1; }

[ -d "$DIST/assets" ] || die "no $DIST/assets — extract the official frontend first (recon/frontend_extract/unpack_final.py)"
command -v node >/dev/null || die "node not found (needed for node --check)"

# 首次选布局时图片来自本地 /assets。只拷 JS 会在三张卡片上留下问号。
"$PY" - "$DIST/assets" "$PATCHES/layout-previews" "$MODE" <<'PY'
from pathlib import Path
import re, sys, shutil
assets, originals = map(Path, sys.argv[1:3])
(picker,) = assets.glob('layout-picker-*.js')
names = re.findall(r'/assets/([\w-]+\.webp)`', picker.read_text())
variants = {f'{layout}-{theme}-{lang}' for layout in ('ide','desktop','game') for theme in ('light','dark') for lang in ('zh','en')}
if len(names) != 12 or {n.rsplit('-', 1)[0] for n in names} != variants:
    sys.exit('layout-picker: unexpected preview references')
for name in names:
    src, dest = originals / name, assets / name
    if sys.argv[3] == 'apply':
        shutil.copyfile(src, dest)
    if not dest.is_file() or dest.read_bytes() != src.read_bytes():
        sys.exit(f'layout-picker: missing or changed preview {name}')
PY

# 超级管理员的头像来自 /api/me 的 avatar 字段；前端按 /assets/superadmin-avatar.webp
# 取它。只放在源码树、不拷进 dist 的话，打出来的包里账号下拉会退回首字母。
SUPERADMIN_AVATAR="$PATCHES/superadmin-avatar.webp"
[ -f "$SUPERADMIN_AVATAR" ] || die "missing superadmin avatar source: $SUPERADMIN_AVATAR"
if [ "$MODE" = "apply" ]; then
  cp "$SUPERADMIN_AVATAR" "$DIST/assets/superadmin-avatar.webp"
fi
cmp -s "$SUPERADMIN_AVATAR" "$DIST/assets/superadmin-avatar.webp" || die "dist superadmin avatar differs from source"

if [ "$MODE" = "apply" ]; then
  say "1/4 MSE exemption list"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_mse_exempt.py"
  say "2/4 brand (text)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand.py" | tail -1
  say "3/4 brand (obfuscator string table)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand_table.py" | tail -1
  say "managed model store"
  OPENLUMIND_DIST="$DIST" "$PY" "$ROOT/product/recon/managed_bootstrap/patch_managed_models.py"
  say "4/4 bootstrap + agentbar"
  cp "$PATCHES/ol_bootstrap.js" "$DIST/assets/ol_bootstrap.js"
  cp "$PATCHES/ol_agentbar.js" "$DIST/assets/ol_agentbar.js"
  say "bootstrap copied ($(wc -c < "$DIST/assets/ol_bootstrap.js" | tr -d ' ') bytes)"
  say "agentbar copied ($(wc -c < "$DIST/assets/ol_agentbar.js" | tr -d ' ') bytes)"
fi

say "verify"
OPENLUMIND_DIST="$DIST" "$PY" "$ROOT/product/recon/managed_bootstrap/patch_managed_models.py" --check
# 1) MSE exemptions present in the shipped i18n chunk
I18N="$DIST/assets/i18n-Zx_10Oc8.js"
[ -f "$I18N" ] || die "missing $(basename "$I18N")"
grep -q 'e===\`/api/ide/assemble\`' "$I18N" || die "i18n chunk lacks the MSE exemption patch"
# 2) brand text
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand.py" --check >/dev/null || die "official brand still in dist text"
# 3) brand in the obfuscator table
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand_table.py" --check >/dev/null || die "official brand still in the obfuscator string table"
# 4) bootstrap + agentbar: present, identical to source, parses
cmp -s "$PATCHES/ol_bootstrap.js" "$DIST/assets/ol_bootstrap.js" || die "dist bootstrap differs from recon/frontend_extract/ol_bootstrap.js"
node --check "$DIST/assets/ol_bootstrap.js" || die "bootstrap has a syntax error (this exact failure shipped once: H-0028)"
cmp -s "$PATCHES/ol_agentbar.js" "$DIST/assets/ol_agentbar.js" || die "dist agentbar differs from recon/frontend_extract/ol_agentbar.js"
node --check "$DIST/assets/ol_agentbar.js" || die "agentbar has a syntax error"
# 6) 聊天媒体体积闸：大截图不压小，流式快照就会在 2MB 上限处把整张图换成
#    「图片太大，重启后没有保留」，重启恢复后图永久丢失（2026-12-01 用户截图）。
#    配额兜底同理：localStorage 镜像里的 base64 顶满 5MB 后，会话历史写不进去。
grep -q '__olMediaSlimmer' "$DIST/assets/ol_bootstrap.js" || die "bootstrap lacks the chat-media size guard (live snapshot will shed screenshots)"
grep -q '__olQuotaGuard' "$DIST/assets/ol_bootstrap.js" || die "bootstrap lacks the localStorage quota guard (chat mirror fails when the quota fills)"
# 5) shell wiring
grep -q '/assets/ol_bootstrap.js' "$DIST/index.html" || die "index.html does not load the bootstrap"
grep -q '<title>OpenLumind</title>' "$DIST/index.html" || die "index.html title is not the local brand"

say "OK — $DIST is buildable ($MODE)"

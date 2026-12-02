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
#   5. theme overrides     — copy ol-theme.css into assets/ and link it from index.html
#   6. accent sweep        — replace hardcoded #1a73e8 with var(--accent) in dist css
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
  say "conversation replay contract"
  cp "$PATCHES/ol_replay.js" "$DIST/assets/ol_replay.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_replay.py"
  "$PY" - "$DIST/index.html" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
html = p.read_text()
link = '<script src="/assets/ol_replay.js"></script>'
if link not in html:
    if '<head>' not in html:
        sys.exit('missing head: cannot wire conversation recovery')
    p.write_text(html.replace('<head>', '<head>\n' + link, 1))
PY
  say "4/5 bootstrap + agentbar"
  cp "$PATCHES/ol_bootstrap.js" "$DIST/assets/ol_bootstrap.js"
  cp "$PATCHES/ol_agentbar.js" "$DIST/assets/ol_agentbar.js"

  # 5) 强调色与正文排版的覆盖表。官方 CSS 是压缩产物、重新解包就回到蓝色，
  #    所以源码树里只留这一份可读的 ol-theme.css；link 必须排在 </head> 之前，
  #    否则同特异性的官方变量声明会把它压在下面。
  say "5/6 theme overrides"
  cp "$PATCHES/ol-theme.css" "$DIST/assets/ol-theme.css"
  "$PY" - "$DIST/index.html" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
html = p.read_text()
if 'ol-theme.css' not in html:
    html = html.replace('</head>', '    <link rel="stylesheet" href="/assets/ol-theme.css">\n  </head>', 1)
    p.write_text(html)
    print('[prepare_dist] theme link injected')
PY

  # 6) --accent 只管走变量的部分；设置面板、登录页、思考标题等 78 处把蓝色写死在
  #    属性值里，不扫掉就是橘色主界面配蓝色按钮。脚本幂等，重复跑只报 0 处。
  say "6/6 accent sweep"
  "$PY" "$PATCHES/patch_accent.py" "$DIST/assets" | tail -1
  say "bootstrap copied ($(wc -c < "$DIST/assets/ol_bootstrap.js" | tr -d ' ') bytes)"
  say "agentbar copied ($(wc -c < "$DIST/assets/ol_agentbar.js" | tr -d ' ') bytes)"
fi

say "verify"
OPENLUMIND_DIST="$DIST" "$PY" "$ROOT/product/recon/managed_bootstrap/patch_managed_models.py" --check
# 壳必须接住发布前端的整轮快照；只测旧 src 会漏掉重开后每段都带操作栏。
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_replay.py" --check
cmp -s "$PATCHES/ol_replay.js" "$DIST/assets/ol_replay.js" || die "dist replay helper differs from source"
node --check "$DIST/assets/ol_replay.js"
node "$PATCHES/test_replay.cjs"
"$PY" "$PATCHES/test_replay_contract.py"
"$PY" - "$DIST/index.html" <<'PY'
from pathlib import Path
import sys
html = Path(sys.argv[1]).read_text()
link = '<script src="/assets/ol_replay.js"></script>'
if html.count(link) != 1 or html.index(link) > html.index('type="module"'):
    sys.exit('conversation recovery must load once before the frontend module')
PY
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
grep -q '__OL_LOCAL_LINK_OPENER__' "$DIST/assets/ol_bootstrap.js" || die "bootstrap lacks the local-link opener hook (chat localhost links go down the browser_mirror rabbit hole without it)"
# 5) theme overrides: present, identical to source, linked from index.html
test -s "$PATCHES/ol-theme.css" || die "missing theme source: recon/frontend_extract/ol-theme.css"
cmp -s "$PATCHES/ol-theme.css" "$DIST/assets/ol-theme.css" || die "dist theme differs from recon/frontend_extract/ol-theme.css"
grep -q '/assets/ol-theme.css' "$DIST/index.html" || die "index.html does not load the theme overrides"
# 6) accent sweep: no hardcoded info-blue left in dist css
"$PY" "$PATCHES/patch_accent.py" "$DIST/assets" --check >/dev/null || die "hardcoded #1a73e8 left in dist css (accent not unified)"
# 7) shell wiring
grep -q '/assets/ol_bootstrap.js' "$DIST/index.html" || die "index.html does not load the bootstrap"
grep -q '<title>OpenLumind</title>' "$DIST/index.html" || die "index.html title is not the local brand"

say "OK — $DIST is buildable ($MODE)"

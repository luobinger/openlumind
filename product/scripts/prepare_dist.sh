#!/usr/bin/env bash
# Restore the pinned frontend before packaging, then apply and check the
# OpenLumind integrations. app/dist is generated; a release must not depend on
# a previous local build or on files in the historical archive.
#
#   product/scripts/prepare_dist.sh            # apply + verify
#   product/scripts/prepare_dist.sh --check    # verify only (CI / pre-commit)
#   OPENLUMIND_DIST=/path/to/dist product/scripts/prepare_dist.sh   # explicit test output
#
# Steps (all idempotent):
#   1. MSE exemption list  — /api/ide/assemble, /v1/models, /api/models, /api/me
#   2. brand, text level   — index.html + every dist html + every dist asset js
#   3. brand, string table — obfuscator array (custom base64), e.g. " — Mr. Day One"
#   4. bootstrap           — copy release/frontend/ol_bootstrap.js into assets/
#   5. theme overrides     — copy ol-theme.css into assets/ and link it from index.html
#   6. accent sweep        — replace hardcoded #1a73e8 with var(--accent) in dist css
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIST="${OPENLUMIND_DIST:-$ROOT/product/app/dist}"
PY="${OPENLUMIND_PYTHON:-$ROOT/product/local_brain_gateway/.venv/bin/python}"
RELEASE="$ROOT/product/release"
PATCHES="$RELEASE/frontend"
MANAGED="$RELEASE/managed_bootstrap"
MODE="apply"
[ "${1:-}" = "--check" ] && MODE="check"

say() { printf '[prepare_dist] %s\n' "$*"; }
die() { printf '[prepare_dist] ERROR: %s\n' "$*" >&2; exit 1; }

if [ "$MODE" = "apply" ]; then
  "$PY" "$RELEASE/frontend_snapshot.py" materialize "$DIST"
else
  "$PY" "$RELEASE/frontend_snapshot.py" verify "$DIST"
fi
[ -d "$DIST/assets" ] || die "no $DIST/assets — prepare the OpenLumind release frontend first"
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

# 顶栏 REA 逆向状态胶囊的像素风图标来自 /assets/rea-icon.png。
REA_ICON="$PATCHES/rea-icon.png"
[ -f "$REA_ICON" ] || die "missing REA badge icon source: $REA_ICON"
if [ "$MODE" = "apply" ]; then
  cp "$REA_ICON" "$DIST/assets/rea-icon.png"
fi
cmp -s "$REA_ICON" "$DIST/assets/rea-icon.png" || die "dist REA badge icon differs from source"

if [ "$MODE" = "apply" ]; then
  say "1/4 MSE exemption list"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_mse_exempt.py"
  say "2/4 brand (text)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand.py" | tail -1
  say "3/4 brand (obfuscator string table)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand_table.py" | tail -1
  say "about metadata (version + developer)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_about_metadata.py"
  say "managed model store"
  OPENLUMIND_DIST="$DIST" "$PY" "$MANAGED/patch_managed_models.py"
  say "skill fallback"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_skill_fallback.py"
  say "conversation replay contract"
  cp "$PATCHES/ol_replay.js" "$DIST/assets/ol_replay.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_replay.py"
  # 主窗口关闭=隐藏到后台。前端自己的 onCloseRequested 会主动 destroy，
  # 只拦 Rust 的 CloseRequested 拦不住它，所以这条必须跟着前端快照一起打。
  say "close to background"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_close_to_background.py"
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
  cp "$PATCHES/ol_model_store.js" "$DIST/assets/ol_model_store.js"
  cp "$PATCHES/ol_local_link_opener.js" "$DIST/assets/ol_local_link_opener.js"
  cp "$PATCHES/ol_chat_storage.js" "$DIST/assets/ol_chat_storage.js"
  cp "$PATCHES/ol_chat_media.js" "$DIST/assets/ol_chat_media.js"
  cp "$PATCHES/ol_rea_module.js" "$DIST/assets/ol_rea_module.js"
  cp "$PATCHES/ol_bootstrap.js" "$DIST/assets/ol_bootstrap.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_rea_mcp_hooks.py"
  say "security gates"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_security_gates.py"
  "$PY" - "$DIST/index.html" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
html = p.read_text()
bootstrap = '<script src="/assets/ol_bootstrap.js"></script>'
store = '<script src="/assets/ol_model_store.js"></script>'
opener = '<script src="/assets/ol_local_link_opener.js"></script>'
chat_storage = '<script src="/assets/ol_chat_storage.js"></script>'
chat_media = '<script src="/assets/ol_chat_media.js"></script>'
rea_module = '<script src="/assets/ol_rea_module.js"></script>'
if html.count(bootstrap) != 1:
    sys.exit('missing or duplicate bootstrap script')
missing = [tag for tag in (store, opener, chat_storage, chat_media, rea_module) if tag not in html]
if missing:
    p.write_text(html.replace(bootstrap, '\n    '.join([*missing, bootstrap]), 1))
PY
  cp "$PATCHES/ol_agentbar.js" "$DIST/assets/ol_agentbar.js"
  cp "$PATCHES/ol_model_dialog.js" "$DIST/assets/ol_model_dialog.js"
  cp "$PATCHES/ol_model_discovery.js" "$DIST/assets/ol_model_discovery.js"
  cp "$PATCHES/ol_user_paths.js" "$DIST/assets/ol_user_paths.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_user_paths.py"
  cp "$ROOT/product/app/src/agent/test-flow-image.js" "$DIST/assets/test-flow-image.js"
  cp "$ROOT/product/app/src/agent/test-flow.js" "$DIST/assets/test-flow.js"
  cp "$PATCHES/ol_test_flow.js" "$DIST/assets/ol_test_flow.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_test_flow.py"
  cp "$ROOT/product/app/src/agent/workflow-parser.js" "$DIST/assets/workflow-parser.js"
  cp "$ROOT/product/app/src/agent/workflow-engine.js" "$DIST/assets/workflow-engine.js"
  cp "$PATCHES/ol_workflow.js" "$DIST/assets/ol_workflow.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_workflow.py"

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
OPENLUMIND_DIST="$DIST" "$PY" "$MANAGED/patch_managed_models.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_skill_fallback.py" --check
# 壳必须接住发布前端的整轮快照；只测旧 src 会漏掉重开后每段都带操作栏。
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_replay.py" --check
cmp -s "$PATCHES/ol_replay.js" "$DIST/assets/ol_replay.js" || die "dist replay helper differs from source"
node --check "$DIST/assets/ol_replay.js"
node "$PATCHES/test_replay.cjs"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_replay_contract.py"
# 关闭回调和 Rust 壳必须同时成立：只改前端会留下「点关闭仍退出」，只改壳
# 会被前端自己的 destroy 绕过。
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_close_to_background.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_close_to_background.py"
"$PY" - "$DIST/index.html" <<'PY'
from pathlib import Path
import sys
html = Path(sys.argv[1]).read_text(encoding='utf-8')
head_scripts = [
    '<script src="/assets/ol_replay.js"></script>',
    '<script src="/assets/ol_model_store.js"></script>',
    '<script src="/assets/ol_local_link_opener.js"></script>',
    '<script src="/assets/ol_chat_storage.js"></script>',
    '<script src="/assets/ol_chat_media.js"></script>',
    '<script src="/assets/ol_rea_module.js"></script>',
    '<script src="/assets/ol_bootstrap.js"></script>',
]
agentbar = '<script src="/assets/ol_agentbar.js"></script>'
store_tag = '<script src="/assets/ol_model_store.js"></script>'
boot_tag = '<script src="/assets/ol_bootstrap.js"></script>'
if html.count(store_tag) != 1 or (html.count(boot_tag) == 1 and html.index(store_tag) > html.index(boot_tag)):
    sys.exit('published model store must load once before bootstrap')
for tag in [*head_scripts, agentbar]:
    if html.count(tag) != 1:
        sys.exit(f'index.html must load {tag} exactly once (found {html.count(tag)})')
module_pos = html.index('type="module"')
positions = [html.index(tag) for tag in head_scripts]
if positions != sorted(positions) or positions[-1] > module_pos:
    sys.exit('index.html injected head scripts are out of order before the frontend module')
if html.index(agentbar) < module_pos:
    sys.exit('ol_agentbar.js must load after the frontend module')
PY
# 1) MSE exemptions present in the shipped i18n chunk (single-source discovery)
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_mse_exempt.py" --check
# 1b) IPC command parity between shipped dist and Rust lib.rs generate_handler!
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_ipc_command_parity.py" >/dev/null || die "dist invokes unregistered Rust IPC commands"
# 2) brand text
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand.py" --check >/dev/null || die "official brand still in dist text"
# 3) brand in the obfuscator table
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand_table.py" --check >/dev/null || die "official brand still in the obfuscator string table"
# 3b) About dialog version (synced from app/package.json) & developer
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_about_metadata.py" --check || die "about metadata mismatch in dist"
# 4) bootstrap + agentbar: present, identical to source, parses
cmp -s "$PATCHES/ol_model_store.js" "$DIST/assets/ol_model_store.js" || die "dist model store differs from source"
node --check "$DIST/assets/ol_model_store.js"
node --test "$PATCHES/test_self_gateway_l0.mjs"
cmp -s "$PATCHES/ol_bootstrap.js" "$DIST/assets/ol_bootstrap.js" || die "dist bootstrap differs from release/frontend/ol_bootstrap.js"
node --check "$DIST/assets/ol_bootstrap.js" || die "bootstrap has a syntax error (this exact failure shipped once: H-0028)"
cmp -s "$PATCHES/ol_agentbar.js" "$DIST/assets/ol_agentbar.js" || die "dist agentbar differs from release/frontend/ol_agentbar.js"
node --check "$DIST/assets/ol_agentbar.js" || die "agentbar has a syntax error"
cmp -s "$PATCHES/ol_model_dialog.js" "$DIST/assets/ol_model_dialog.js" || die "model manager template differs from source"
node --input-type=module --check < "$DIST/assets/ol_model_dialog.js" || die "model manager source has a syntax error"
OPENLUMIND_DIST="$DIST" node "$MANAGED/test_managed.cjs"
OPENLUMIND_DIST="$DIST" "$PY" "$MANAGED/test_bundle_store.py"
cmp -s "$PATCHES/ol_model_discovery.js" "$DIST/assets/ol_model_discovery.js" || die "dist model discovery differs from source"
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_model_discovery.mjs"
OPENLUMIND_DIST="$DIST" "$PY" "$MANAGED/test_relay_discovery.py"
cmp -s "$PATCHES/ol_user_paths.js" "$DIST/assets/ol_user_paths.js" || die "dist user paths differ from source"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_user_paths.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_user_paths.py"
# 6) 聊天媒体体积闸：大截图不压小，流式快照就会在 2MB 上限处把整张图换成
#    「图片太大，重启后没有保留」，重启恢复后图永久丢失（2026-12-01 用户截图）。
#    配额兜底同理：localStorage 镜像里的 base64 顶满 5MB 后，会话历史写不进去。
cmp -s "$PATCHES/ol_chat_media.js" "$DIST/assets/ol_chat_media.js" || die "dist chat media differs from source"
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_chat_media.mjs"
cmp -s "$PATCHES/ol_chat_storage.js" "$DIST/assets/ol_chat_storage.js" || die "dist chat storage guard differs from source"
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_chat_storage.mjs"
cmp -s "$PATCHES/ol_local_link_opener.js" "$DIST/assets/ol_local_link_opener.js" || die "dist local-link opener differs from source"
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_local_link_opener.mjs"
cmp -s "$PATCHES/ol_rea_module.js" "$DIST/assets/ol_rea_module.js" || die "dist REA module differs from source"
node --check "$DIST/assets/ol_rea_module.js" || die "REA module has a syntax error"
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_rea_module.mjs"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_rea_mcp_hooks.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_rea_mcp_hooks.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_security_gates.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_security_gates.py"
cmp -s "$ROOT/product/app/src/agent/test-flow-image.js" "$DIST/assets/test-flow-image.js" || die "dist test-flow-image.js differs from source"
cmp -s "$ROOT/product/app/src/agent/test-flow.js" "$DIST/assets/test-flow.js" || die "dist test-flow.js differs from source"
cmp -s "$PATCHES/ol_test_flow.js" "$DIST/assets/ol_test_flow.js" || die "dist ol_test_flow.js differs from release source"
node --input-type=module --check < "$DIST/assets/test-flow-image.js" || die "test-flow-image.js has a syntax error"
node --input-type=module --check < "$DIST/assets/test-flow.js" || die "test-flow.js has a syntax error"
node --input-type=module --check < "$DIST/assets/ol_test_flow.js" || die "ol_test_flow.js has a syntax error"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_test_flow.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_test_flow.py"
cmp -s "$ROOT/product/app/src/agent/workflow-parser.js" "$DIST/assets/workflow-parser.js" || die "dist workflow-parser.js differs from source"
cmp -s "$ROOT/product/app/src/agent/workflow-engine.js" "$DIST/assets/workflow-engine.js" || die "dist workflow-engine.js differs from source"
cmp -s "$PATCHES/ol_workflow.js" "$DIST/assets/ol_workflow.js" || die "dist ol_workflow.js differs from release source"
node --input-type=module --check < "$DIST/assets/workflow-parser.js" || die "workflow-parser.js has a syntax error"
node --input-type=module --check < "$DIST/assets/workflow-engine.js" || die "workflow-engine.js has a syntax error"
node --input-type=module --check < "$DIST/assets/ol_workflow.js" || die "ol_workflow.js has a syntax error"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_workflow.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_workflow.py"
# 5) theme overrides: present, identical to source, linked from index.html
test -s "$PATCHES/ol-theme.css" || die "missing theme source: release/frontend/ol-theme.css"
cmp -s "$PATCHES/ol-theme.css" "$DIST/assets/ol-theme.css" || die "dist theme differs from release/frontend/ol-theme.css"
grep -q '/assets/ol-theme.css' "$DIST/index.html" || die "index.html does not load the theme overrides"
# 6) accent sweep: no hardcoded info-blue left in dist css
"$PY" "$PATCHES/patch_accent.py" "$DIST/assets" --check >/dev/null || die "hardcoded #1a73e8 left in dist css (accent not unified)"
# 7) shell wiring
grep -q '/assets/ol_bootstrap.js' "$DIST/index.html" || die "index.html does not load the bootstrap"
grep -q '<title>OpenLumind</title>' "$DIST/index.html" || die "index.html title is not the local brand"

say "OK — $DIST is buildable ($MODE)"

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
#   2. no simplified-prompt — localAssemble always true + i18n copy alignment (8 langs)
#   3. brand, text level   — index.html + every dist html/css + every dist asset js
#   4. brand, string table — obfuscator array (custom base64), e.g. " — Mr. Day One"
#   5. bootstrap           — copy release/frontend/ol_*.js into assets/ & inject into index.html
#   6. theme overrides     — copy ol-theme.css into assets/ and link it from index.html
#   7. accent sweep        — replace hardcoded #1a73e8 with theme accent in dist css + js
#   8. machine probe       — route the machine tool's basic actions to machine_probe_command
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

# 色板只剩 --brand，不再包 @layer olPalette（后声明的 layer 会高于 tailwind 原有层，与“低优先级”意图相反）。
assemble_ui() {
  cat "$PATCHES/ui/palette.css" || return 1
  cat "$PATCHES/ui/"{material,workspace,sidebar,reading,controls,preferences,cards,settings}.css
}

# 首次选布局时图片来自本地 /assets（0.14.32 起直接内置在 frontend-baseline.zip 中）。
# 校对 layout-picker-*.js 引用的 12 张 .webp 在 $DIST/assets 内完整存在且为合法 WebP。
"$PY" - "$DIST/assets" <<'PY'
from pathlib import Path
import re, sys
assets = Path(sys.argv[1])
pickers = list(assets.glob('layout-picker-*.js'))
if len(pickers) != 1:
    sys.exit(f'layout-picker: expected 1 chunk, found {len(pickers)}')
names = re.findall(r'/assets/([\w-]+\.webp)`', pickers[0].read_text(encoding='utf-8'))
variants = {f'{layout}-{theme}-{lang}' for layout in ('ide','desktop','game') for theme in ('light','dark') for lang in ('zh','en')}
if len(names) != 12 or {n.rsplit('-', 1)[0] for n in names} != variants:
    sys.exit('layout-picker: unexpected preview references')
for name in names:
    dest = assets / name
    if not dest.is_file():
        sys.exit(f'layout-picker: missing built-in preview {name}')
    data = dest.read_bytes()
    if len(data) == 0 or data[:4] != b'RIFF' or data[8:12] != b'WEBP':
        sys.exit(f'layout-picker: invalid webp preview {name}')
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

# 应用内品牌标志：index.html 的 i-logo 与设置 › 外观 的"软件图标"读快照里的
# /logo.png 与 assets/logo--*.png。快照带的是上游 "M" 标志，必须在每次 materialize
# 之后用 OL 品牌资产覆盖，否则界面里的旧标志会跟着正式包一起发出去。
# src/assets 与 src-tauri/icons 已经是正确的 OL "ol" 图标，不在这里重复处理。
LOGO="$ROOT/product/app/public/logo.png"
[ -f "$LOGO" ] || die "missing in-app brand logo source: $LOGO"
# 两个落点都要换：index.html 的 i-logo 直接读 /logo.png；设置 › 外观 的"软件图标"
# 与助手/登录页默认图读的是快照里带哈希的 assets/logo--*.png（new URL(..., import.meta.url)）。
# 只换 /logo.png 时插件页/侧栏会变，但设置预览仍是上游 M 标志——2026-12-12 真机复测抓到。
shopt -s nullglob
LOGO_ASSETS=("$DIST/logo.png" "$DIST"/assets/logo--*.png)
for target in "${LOGO_ASSETS[@]}"; do
  [ -f "$target" ] || continue
  if [ "$MODE" = "apply" ]; then
    cp "$LOGO" "$target"
  fi
  cmp -s "$LOGO" "$target" || die "dist brand logo differs from source: $target"
  "$PY" - "$target" <<'PY'
from pathlib import Path
import sys
data = Path(sys.argv[1]).read_bytes()
if len(data) < 24 or data[:8] != b'\x89PNG\r\n\x1a\n' or data[12:16] != b'IHDR':
    sys.exit(f'in-app logo is not a PNG: {sys.argv[1]}')
width = int.from_bytes(data[16:20], 'big')
height = int.from_bytes(data[20:24], 'big')
if (width, height) != (512, 512):
    sys.exit(f'in-app logo must stay 512x512 (found {width}x{height})')
PY
done
[ ${#LOGO_ASSETS[@]} -ge 2 ] || die "dist has no hashed in-app logo copy (assets/logo--*.png) to verify"

if [ "$MODE" = "apply" ]; then
  say "1/6 MSE exemption list"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_mse_exempt.py"
  say "no simplified-prompt path: full prompts/tools in both connection modes"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_no_simplified_prompt.py"
  say "2/6 brand (text)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand.py" | tail -1
  say "3/6 brand (obfuscator string table)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_brand_table.py" | tail -1
  say "voice style (decouple natural/playful from markdown suppression)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_voice_style.py" | tail -1
  say "about metadata (version + developer)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_about_metadata.py"
  say "managed model store"
  OPENLUMIND_DIST="$DIST" "$PY" "$MANAGED/patch_managed_models.py"
  say "compact runtime (lightweight aux request + bounded retry)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_compact_runtime.py"
  say "termtask not_started classification"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_termtask_not_started.py"
  say "skill fallback"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_skill_fallback.py"
  say "conversation replay contract"
  cp "$PATCHES/ol_replay.js" "$DIST/assets/ol_replay.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_replay.py"
  # 主窗口关闭=隐藏到后台。前端自己的 onCloseRequested 会主动 destroy，
  # 只拦 Rust 的 CloseRequested 拦不住它，所以这条必须跟着前端快照一起打。
  say "close to background"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_close_to_background.py"
  say "snapshot reliability (checkpoint race + bloat slimming)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_snapshot_reliability.py"
  say "4/6 bootstrap + agentbar + runtime modules"
  cp "$PATCHES/ol_model_store.js" "$DIST/assets/ol_model_store.js"
  cp "$PATCHES/ol_local_link_opener.js" "$DIST/assets/ol_local_link_opener.js"
  cp "$PATCHES/ol_chat_storage.js" "$DIST/assets/ol_chat_storage.js"
  cp "$PATCHES/ol_chat_media.js" "$DIST/assets/ol_chat_media.js"
  cp "$PATCHES/ol_rea_module.js" "$DIST/assets/ol_rea_module.js"
  cp "$PATCHES/ol_bootstrap.js" "$DIST/assets/ol_bootstrap.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_rea_mcp_hooks.py"
  say "security gates"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_security_gates.py"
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

  # Wave3 B/C 冻结前端补丁。必须在 security gates 之后：context host 包住的是
  # 已加固的 eM executor，锚点不存在时脚本会直接报错而不是安静跳过。
  #   B：宿主生命周期五事件、记忆/技能门控模块；
  #   C：浏览器执行器会话 scope 与显式 cookie 读取。
  # 两补丁锚点彼此独立；双序幂等由 recon/wave3_integration 单独守卫。
  say "wave3 context host (frozen host bridge)"
  cp "$PATCHES/ol_context_wave3.js" "$DIST/assets/ol_context_wave3.js"
  node --input-type=module --check < "$DIST/assets/ol_context_wave3.js"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_context_wave3.py"
  say "wave3 browser scope (frozen browser executor)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_browser_wave3.py"

  # machine 工具的基础动作必须落到 Rust 的只读执行层 machine_probe_command；
  # 0.14.32 原包调的是未注册的 machine_status。补丁只改 machine handler，
  # 高级/逆向动作与 app/system 桌面路径保持原样。
  say "machine probe routing (machine -> machine_probe_command)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_machine_probe.py"
  say "dist wiring (Flet/PySide dKt, scaffold path/preset, auth_matrix clear)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_dist_wiring.py"
  # 外观页渲染钩子：渲染后由 ol-preferences.js 挂上「正文字号」设置行，供设置搜索发现。
  say "reading settings row (appearance hook)"
  OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_reading_settings_row.py"

  # 5) 强调色与正文排版的覆盖表 + 从纯净上游 index.html 幂等注入全部运行时脚本与样式。
  #    ol_*.js 必须严格排在 <script type="module" ...> 之前，ol-theme.css 排在 </head> 之前，
  #    ol_agentbar.js 排在 </body> 之前。
  say "5/6 theme overrides + idempotent index.html wiring"
  cp "$PATCHES/ol-theme.css" "$DIST/assets/ol-theme.css"
  assemble_ui > "$DIST/assets/ol-workbench.css"
  cp "$PATCHES/ui/preferences.js" "$DIST/assets/ol-preferences.js"
  cp "$PATCHES/ui/icons.js" "$DIST/assets/ol-icons.js"
  cp "$PATCHES/ui/cards.js" "$DIST/assets/ol-cards.js"
  # macOS 主窗口原生材质：拿到宿主回执才切半透明外框，见 src-tauri/src/window_material.rs。
  cp "$PATCHES/ui/window-material.js" "$DIST/assets/ol-window-material.js"
  cp "$PATCHES/ui/sidebar.js" "$DIST/assets/ol-sidebar.js"
  cp "$PATCHES/ui/settings.js" "$DIST/assets/ol-settings.js"
  mkdir -p "$DIST/assets/ol-icons3d"
  cp "$PATCHES"/ui/icons3d/*.webp "$DIST/assets/ol-icons3d/"
  cp "$PATCHES/ui/SOLAR-LICENSE.txt" "$DIST/assets/SOLAR-LICENSE.txt"
  "$PY" - "$DIST/index.html" <<'PY'
from pathlib import Path
import re, sys

p = Path(sys.argv[1])
html = p.read_text(encoding='utf-8')

head_scripts = [
    '<script src="/assets/ol_replay.js"></script>',
    '<script src="/assets/ol_model_store.js"></script>',
    '<script src="/assets/ol_local_link_opener.js"></script>',
    '<script src="/assets/ol_chat_storage.js"></script>',
    '<script src="/assets/ol_chat_media.js"></script>',
    '<script src="/assets/ol_rea_module.js"></script>',
    '<script src="/assets/ol_bootstrap.js"></script>',
]
theme_link = '<link rel="stylesheet" href="/assets/ol-theme.css">'
agentbar = '<script src="/assets/ol_agentbar.js"></script>'

workbench = '<link rel="stylesheet" href="/assets/ol-workbench.css">'
preferences = '<script defer src="/assets/ol-preferences.js"></script>'
icons = '<script defer src="/assets/ol-icons.js"></script>'
cards = '<script defer src="/assets/ol-cards.js"></script>'
material = '<script defer src="/assets/ol-window-material.js"></script>'
sidebar = '<script defer src="/assets/ol-sidebar.js"></script>'
settings_ui = '<script defer src="/assets/ol-settings.js"></script>'
for tag in [*head_scripts, theme_link, workbench, icons, preferences, cards, material, sidebar, settings_ui, agentbar]:
    html = re.sub(rf'[ \t]*{re.escape(tag)}\n?', '', html)

m_mod = re.search(r'<script\s+type="module"(?=[\s>])', html)
if not m_mod:
    sys.exit('missing <script type="module" in index.html')
head_block = '\n'.join(f'    {tag}' for tag in head_scripts) + '\n    '
html = html[:m_mod.start()] + head_block + html[m_mod.start():]

if '</head>' not in html or '</body>' not in html:
    sys.exit('missing </head> or </body> in index.html')
html = html.replace('</head>', f'    {theme_link}\n    {workbench}\n    {icons}\n    {preferences}\n    {cards}\n    {material}\n    {sidebar}\n    {settings_ui}\n  </head>', 1)
html = html.replace('</body>', f'    {agentbar}\n  </body>', 1)
p.write_text(html, encoding='utf-8')
PY

  # 6) --accent 只管走变量的部分；设置面板、登录页、思考标题等把蓝色写死在
  #    属性值里，不扫掉就是橘色主界面配蓝色按钮。脚本幂等，重复跑只报 0 处。
  say "6/6 accent sweep"
  "$PY" "$PATCHES/patch_accent.py" "$DIST/assets" | tail -1
  say "bootstrap copied ($(wc -c < "$DIST/assets/ol_bootstrap.js" | tr -d ' ') bytes)"
  say "agentbar copied ($(wc -c < "$DIST/assets/ol_agentbar.js" | tr -d ' ') bytes)"
fi

# 直接调整简体中文语言表，搜索索引与设置页共用一份文案。
"$PY" - "$DIST/assets" "$MODE" <<'PY'
from pathlib import Path
import sys

texts = {
    'feature.settings.chatTimeline.label': ('时间线', '显示对话时间线'),
    'feature.settings.chatTimeline.hint': ('在智能体模式的对话右侧显示一条时间线，你每发一句话一格：指针移上去看是哪一句，点一下跳过去。', '在智能体模式的对话右侧显示时间线。悬停预览消息，点击跳转。'),
    'feature.settings.autoResumeRuns.label': ('意外退出后自动接着跑', '自动恢复未完成任务'),
    'feature.settings.autoResumeRuns.hint': ('软件崩溃、被系统结束，或者在 AI 干活时被退出、更新，重新打开后自动接着做没做完的那一轮（24 小时内）。接着跑时又连着被打断两次就停下，等你发话。', '退出或更新后重新打开，自动继续过去 24 小时内中断的那轮任务。连续两次恢复中断后暂停，等你发送消息再继续。'),
    'team.labs.brief': ('小戴将可拆分的任务分派给多个子智能体并行处理。', '开启后，OpenLumind 可将任务拆分给多个子智能体并行处理。'),
    'feature.appearance.light.desc': ('Google 风格的干净浅色界面，适合白天和长时间阅读。', '柔和的浅灰背景，适合明亮环境。'),
    'feature.appearance.dark.desc': ('接近 Cursor 的黑色专注风格，适合写代码和夜间使用。', '中性深灰背景，适合弱光环境。'),
    # 这个键只服务「编辑器」页的代码字号；改名避免与外观页的「正文字号」混淆。
    'feature.settings.fontSize.label': ('字号', '编辑器字号'),
}
for path in Path(sys.argv[1]).glob('i18n-*.js'):
    source = path.read_text(encoding='utf-8')
    if '"feature.settings.autoResumeRuns.label":`意外退出后自动接着跑`' not in source and '"feature.settings.autoResumeRuns.label":`自动恢复未完成任务`' not in source:
        continue
    updated = source
    for key, (before, after) in texts.items():
        expected = f'"{key}":`{after}`'
        updated = updated.replace(f'"{key}":`{before}`', expected)
        if expected not in updated:
            sys.exit(f'Settings text not found: {key}')
    if source != updated:
        if sys.argv[2] == 'check':
            sys.exit('Settings labels stale')
        path.write_text(updated, encoding='utf-8')
    break
else:
    sys.exit('Missing Simplified Chinese settings labels')

# 其余语言的「字号」也限定为编辑器作用域，避免同一个搜索结果里两种字号分不清。
labels = [
    ('Font size', 'Editor font size'),
    ('フォントサイズ', 'エディターのフォントサイズ'),
    ('Schriftgrad', 'Editor-Schriftgröße'),
    ('Tamaño de fuente', 'Tamaño de fuente del editor'),
    ('글꼴 크기', '편집기 글꼴 크기'),
    ('Tamanho da fonte', 'Tamanho da fonte do editor'),
    ('Размер шрифта', 'Размер шрифта редактора'),
]
key = 'feature.settings.fontSize.label'
for path in Path(sys.argv[1]).glob('i18n-*.js'):
    source = path.read_text(encoding='utf-8')
    if key not in source:
        continue
    updated = source
    for before, after in labels:
        old = f'"{key}":`{before}`'
        new = f'"{key}":`{after}`'
        if old in updated:
            updated = updated.replace(old, new)
    if updated != source:
        if sys.argv[2] == 'check':
            sys.exit(f'Settings labels stale in {path.name}')
        path.write_text(updated, encoding='utf-8')
PY

say "verify"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_voice_style.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_voice_style.py"
OPENLUMIND_DIST="$DIST" "$PY" "$MANAGED/patch_managed_models.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_compact_runtime.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_termtask_not_started.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_termtask_not_started.py"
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
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_snapshot_reliability.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_snapshot_reliability.py"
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
# 两种连接方式提示词/工具注入一致，简化降级两条路径（登录门、裸发回退）必须堵死：
# patch_no_simplified_prompt.py --check 钉住主 bundle 替换与 8 语 i18n 文案口径。
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_no_simplified_prompt.py" --check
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
OPENLUMIND_DIST="$DIST" "$PY" "$MANAGED/test_compact_window.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_compact_runtime.py"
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
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_bootstrap_redacted.mjs"
cmp -s "$PATCHES/ol_local_link_opener.js" "$DIST/assets/ol_local_link_opener.js" || die "dist local-link opener differs from source"
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_local_link_opener.mjs"
cmp -s "$PATCHES/ol_rea_module.js" "$DIST/assets/ol_rea_module.js" || die "dist REA module differs from source"
node --check "$DIST/assets/ol_rea_module.js" || die "REA module has a syntax error"
OPENLUMIND_DIST="$DIST" node --test "$PATCHES/test_rea_module.mjs"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_rea_mcp_hooks.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_rea_mcp_hooks.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_security_gates.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_security_gates.py"
# Wave3 B/C: 冻结模块与 bundle 补丁必须已经落盘且可解析；--check 同时证明重复执行幂等。
cmp -s "$PATCHES/ol_context_wave3.js" "$DIST/assets/ol_context_wave3.js" || die "dist context host module differs from release source"
node --input-type=module --check < "$DIST/assets/ol_context_wave3.js" || die "context host module has a syntax error"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_context_wave3.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_browser_wave3.py" --check
# machine 工具八动作的 IPC 路由：基础动作必须只 invoke machine_probe_command，
# 未打补丁的基线在 Node 桩里会立刻红（machine_status 未注册）。
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_machine_probe.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_machine_probe.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_dist_wiring.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_dist_wiring.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/patch_reading_settings_row.py" --check
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_reading_settings_row.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_auto_handoff.py"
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
assemble_ui | cmp -s - "$DIST/assets/ol-workbench.css" || die "workbench styles absent or stale"
cmp -s "$PATCHES/ui/preferences.js" "$DIST/assets/ol-preferences.js" || die "reading preferences absent or stale"
node --check "$DIST/assets/ol-preferences.js"
cmp -s "$PATCHES/ui/icons.js" "$DIST/assets/ol-icons.js" || die "Solar icons absent or stale"
cmp -s "$PATCHES/ui/SOLAR-LICENSE.txt" "$DIST/assets/SOLAR-LICENSE.txt" || die "Solar credits absent or stale"
node --check "$DIST/assets/ol-icons.js"
cmp -s "$PATCHES/ui/cards.js" "$DIST/assets/ol-cards.js" || die "info cards script absent or stale"
node --check "$DIST/assets/ol-cards.js"
cmp -s "$PATCHES/ui/window-material.js" "$DIST/assets/ol-window-material.js" || die "window material sync absent or stale"
node --check "$DIST/assets/ol-window-material.js"
cmp -s "$PATCHES/ui/sidebar.js" "$DIST/assets/ol-sidebar.js" || die "sidebar enhancer absent or stale"
node --check "$DIST/assets/ol-sidebar.js"
cmp -s "$PATCHES/ui/settings.js" "$DIST/assets/ol-settings.js" || die "settings enhancer absent or stale"
node --check "$DIST/assets/ol-settings.js"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_window_material.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_sidebar_refactor.py"
OPENLUMIND_DIST="$DIST" "$PY" "$PATCHES/test_settings_refactor.py"
"$PY" - "$PATCHES/ui/icons3d" "$DIST/assets/ol-icons3d" <<'PY'
from pathlib import Path
import sys
sources = sorted(Path(sys.argv[1]).glob('*.webp'))
dist = Path(sys.argv[2])
if len(sources) != 30:
    sys.exit(f'info cards: expected 30 source 3D icons, found {len(sources)}')
for source in sources:
    target = dist / source.name
    if not target.is_file():
        sys.exit(f'info cards: missing dist 3D icon {source.name}')
    source_bytes = source.read_bytes()
    target_bytes = target.read_bytes()
    if source_bytes != target_bytes:
        sys.exit(f'info cards: dist 3D icon differs from source {source.name}')
    if len(target_bytes) < 12 or target_bytes[:4] != b'RIFF' or target_bytes[8:12] != b'WEBP':
        sys.exit(f'info cards: invalid WebP header {source.name}')
PY
"$PY" - "$DIST/index.html" <<'PY'
from pathlib import Path
import re, sys
# 多次物化或样式顺序错误会让两种布局退回旧主题，重复执行还会挂上两份偏好入口。
html = re.sub(r'<!--.*?-->', '', Path(sys.argv[1]).read_text(), flags=re.S)
tags = ['<link rel="stylesheet" href="/assets/ol-theme.css">',
        '<link rel="stylesheet" href="/assets/ol-workbench.css">',
        '<script defer src="/assets/ol-icons.js"></script>',
        '<script defer src="/assets/ol-preferences.js"></script>',
        '<script defer src="/assets/ol-cards.js"></script>',
        '<script defer src="/assets/ol-window-material.js"></script>',
        '<script defer src="/assets/ol-sidebar.js"></script>',
        '<script defer src="/assets/ol-settings.js"></script>', '</head>']
if any(html.count(tag) != 1 for tag in tags) or any(html.index(a) >= html.index(b) for a, b in zip(tags, tags[1:])):
    sys.exit('workbench styles, preferences, info cards and window material must follow the base theme exactly once')
PY
# 6) accent sweep: no hardcoded info-blue left in dist css/js
"$PY" "$PATCHES/patch_accent.py" "$DIST/assets" --check >/dev/null || die "hardcoded #1a73e8 left in dist assets (accent not unified)"
# 6b) 0.14.32 patched ES module chunks parse cleanly
for chunk in "$DIST"/assets/main-*.js "$DIST"/assets/msg-time-*.js "$DIST"/assets/desktop-mode-*.js "$DIST"/assets/film-format-*.js "$DIST"/assets/i18n-*.js "$DIST"/assets/overlay-*.js "$DIST"/assets/package-*.js; do
  [ -f "$chunk" ] || continue
  node --input-type=module --check < "$chunk" || die "chunk has a syntax error: $(basename "$chunk")"
done
# 7) shell wiring
grep -q '/assets/ol_bootstrap.js' "$DIST/index.html" || die "index.html does not load the bootstrap"
grep -q '<title>OpenLumind</title>' "$DIST/index.html" || die "index.html title is not the local brand"

say "OK — $DIST is buildable ($MODE)"

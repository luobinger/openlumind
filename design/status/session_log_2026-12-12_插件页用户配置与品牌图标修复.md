# 2026-12-12 · 插件页用户配置读取修复与应用内品牌图标

- **日期**：2026-12-12
- **主题分支**：`kettu/google`
- **主线合入提交（`main`）**：`8006ca42283f2b3f9b872fb2560296fee0515ccb`（`8006ca4`，`--no-ff` 合入）
- **已装包**：`~/Applications/OpenLumind.app`，`lumind-ide` sha256 `7a31f4ec34d43618a06ec0868737e8011453b85ba62eed76ec20f3e0d575fcf8`（`7a31f4ec…`），回滚点 `OpenLumind.app.bak-20261212-220308`

## 1. 问题与根因

设置 › 插件页读取用户配置时全部走通用文件 IPC `read_text_file` / `read_dir`，而 `files.rs` 的敏感目录守卫把 `~/.openlumind` 整个目录列在 `BLOCKED_HOME_RELATIVE` 中，因此：

- `~/.openlumind/settings.json`、`~/.openlumind/agents/*.md`、`~/.openlumind/skills/*/.mrdayone-plugin.json` 的读取被拒绝，插件页出现 `access denied: '~/.openlumind' is a sensitive user directory` 或静默空列表；
- 兜底文案仍写 `~/.mrdayone`，与真实目录不一致；
- 应用内 `/logo.png` 仍是上游的彩色 “M” 标志。

修复没有放宽 `files.rs` 的敏感目录守卫：新增一个窄范围、只读、带路径/软链/体积上限的 IPC，插件页只通过它读取这几类用户配置；其余通用文件工具继续拒绝整个 `~/.openlumind`。

## 2. 改动

- **Rust `product/app/src-tauri/src/mcp.rs`**：新增 `plugin_user_config_read`（注册于 `lib.rs`）。
  - 只读 `~/.openlumind/settings.json`（上限 1 MiB）、`~/.openlumind/agents/*.md`（单文件 128 KiB、最多 128 个）、`~/.openlumind/skills/*/.mrdayone-plugin.json`（512 KiB）及该插件的 README / hooks / agents 文件（同类上限）。
  - `canonicalize` 后校验目标必须位于对应基准目录内；设置/agent/插件目录或文件本身是软链且解析到基准目录外时拒绝或跳过；`settings.json` 不存在返回 `settingsExists:false`；超限报“太大”而不是截断。
  - 不触碰 `~/.mrdayone` / `~/.lumind`，不把 `~/.openlumind` 加进通用工具白名单。
  - 单测：缺失目录、正常读取、大小上限、软链逃逸（settings/agents/插件目录）以及通用 `require_inside_workspace` 守卫仍拦截 `~/.openlumind`。
- **前端 `product/release/frontend/ol_user_paths.js`**：新增 `readPluginUserConfig`（1.2s 快照缓存 + 显式失效）、`readUserSettingsForPlugin` / `readUserSettingsEntry` / `createUserScopedFileReader`、`createUserAgentsIo`、`readCcPluginsList` / `readCcPluginFile` / `readPluginHookFile`；快照存在时不回落到被拒绝的文件 API，settings 读取失败抛错而不是伪装成空。
- **`patch_user_paths.py`**：把 `dWe` 用户设置、`cKe`/`Jar` 设置、`l1` 用户设置、agents `readDir`/`readTextFile`、cc plugins 列表 / README / hooks、`pluginHooks` 全部改接新命令，并在刷新路径调用缓存失效。用户可见文案与模型提示中的 `~/.mrdayone/assemblies`、`~/.mrdayone/skills/`、`~/.mrdayone/mcp.json` 统一为用户目录 `~/.openlumind`；项目级 `.mrdayone/`、legacy skill meta 与旧版迁移备份 `~/.mrdayone/assemblies/.backup` 保持原样。i18n literal 表同步更新，避免其他语言继续显示旧路径；`--check` 对未接线/旧文案直接失败。空态判断去掉 `ownConfig.items`：用户只在自己 settings 里声明工具、没装插件时显示诚实的「还没有插件。」，而不是一片空白。
- **`prepare_dist.sh`**：每次 materialize 后用 `product/app/public/logo.png` 覆盖 `dist/logo.png` 与 `dist/assets/logo--*.png`（设置 › 外观的“软件图标”和助手/登录页默认图读的是后者），并用 `cmp` + PNG 512×512 校验；`--check` 同样校验。
- **`product/app/public/logo.png`**：替换为 `product/logo/04_mono/png/openlumind-symbol-green.png` 居中缩放的 512×512 透明 “ol” mark；`src/assets/logo.png` 与 `src-tauri/icons/icon.png` 未改。
- **测试**：`test_user_paths.py` 新增快照读取/错误上抛/agents/cc plugins/hooks 契约用例与静态接线断言；`test_ipc_command_parity.py` 加入 `plugin_user_config_read`。

## 3. 验证

- `cargo test --locked --lib -- --test-threads=1`：**883 passed / 0 failed / 20 ignored**。
- `cd product/app && npm test`：**4056 pass / 0 fail / 2 skip（4058）**。
- `python3 product/release/frontend/test_user_paths.py`：**2/2 passed**（含 hook 精确匹配与失败上抛）。
- `python3 -B product/release/frontend/test_ipc_command_parity.py`：**5/5 passed**。
- `bash product/scripts/prepare_dist.sh` + `--check`：均 exit 0。
- `bash product/recon/run_offline.sh`：**117 文件，746 Python + 19 Node = 765/765 ALL GREEN**。
- 变异验证：
  - 把 `P3` 的 `readText` 改回被拒绝的 `J.readTextFile` → `test_user_paths.py` 与 `patch_user_paths.py --check` 均转红；
  - 把 `~/.openlumind/assemblies` 文案改回 `~/.mrdayone/assemblies` → `test_user_paths.py` 的文案守卫转红。

## 4. 构建与真机

- `install_app.sh build`：exit 0（5m20s）。
- `install_app.sh install`：exit 0，回滚点 `OpenLumind.app.bak-20261212-220308`。
- `install_app.sh verify`：exit 0；`lumind-ide` sha256 `7a31f4ec34d43618a06ec0868737e8011453b85ba62eed76ec20f3e0d575fcf8`（`7a31f4ec…`）。
- 真机复测：{"health": "HTTP 200; status ok; managed true; runtime_protocol 1; tools 92; tools_legacy_v3 144; knowledge_chunks 2046; version 0dc6858f668a08c5", "plugin_page": "设置 › 插件（已安装）：无 access denied；显示「还没有插件。」空态与「管理自定义配置 / 你在 ~/.openlumind 里写的员工、钩子、命令和工具。声明的工具 2」；截图已在会话中留证", "appearance": "设置 › 外观 › 应用图标：软件图标预览为 OL 绿色透明 mark（非上游 M）；截图已在会话中留证", "user_dirs": "~/.mrdayone mtime 2026-12-12 16:09:44 unchanged; ~/.lumind mtime 2026-12-10 10:10:02 unchanged; ~/.openlumind 只读核查，未创建 settings.json/agents；mcp.json sha256 4970fcfa… unchanged", "install": "install_app.sh build/install/verify exit 0; lumind-ide sha256 7a31f4ec…; rollback OpenLumind.app.bak-20261212-220308"}

## 5. 边界声明

- 未读取、未修改 `~/.mrdayone` / `~/.lumind`；`~/.openlumind` 只读核查，未改用户配置或插件。
- 未全局替换历史 `.mrdayone`：项目级 state、legacy skill meta、旧版迁移备份路径均保留。
- 未删除 Track 2 合入的 `term_history_page` / `conversation_checklist_*` / `TaskDiagnostics` / `new_persistent`。
- 活跃日志清理：新增本日志后把最旧的 `session_log_2026-12-12_01432_全量对齐与T09重装.md` `git mv` 至 `design/archive/sessions/`，保持 `design/status/` 只有最近 2 份主里程碑日志。

## 2026-12-14 交付补记

包含本次修复的验收合并 `8af97f6` 已推送到 `origin/dev`，其 `product/` 树与发布基线 `80504eb` 一致。后续开发交付和单笔发布快照按 [07 分支流程](../development/07_分支提交与交付流程.md) 执行。共享钩子已安装，临时 bare 仓回归通过。

# 2026-12-17 提示词硬契约修复覆盖安装与实包核验

## 范围与边界

- 打包源：用户指定 `kettu/hy4flashfree-deepseek` 上的 `2f7fa225524c9fa4bf3c10060edadfda93d32e93`（`fix(prompts): 强化 Markdown 排版硬契约并解除对四色结构的压制`），基线链为 `2f7fa225` → `4488bdaf` → `ae7e9e8d`。
- 隔离 worktree 分支：`kettu/openlumindapp-2f7fa22`。执行前工作区干净并按要求对齐到 `2f7fa22`；所有改动与构建均在本 worktree，未触碰主工作区 `/Users/luobinger/projects/10.openlumind` 的未提交改动。
- 已覆盖安装 `~/Applications/OpenLumind.app`：`lumind-ide` SHA-256 `a89af6316349f94ba6b15a5522269413e5554a040e390972663b581bf6a2318a`；回滚点 `OpenLumind.app.bak-20261217-124156`。
- 未执行 `git push`，未合并、推送或改动冻结的 `dev` / `main`。

## 构建前门禁

新 worktree 的忽略依赖仅在本目录准备：`CI=true pnpm install --frozen-lockfile` 成功；创建 `product/local_brain_gateway/.venv` 并安装 `requirements.txt`；复制被忽略的静态侧车到 `product/app/src-tauri/binaries/`。这些产物均不纳入 Git。

| 命令 | 结果 | 耗时 |
| --- | --- | --- |
| `bash product/scripts/prepare_dist.sh` | exit 0，`product/app/dist` 物化并验证可构建 | 30s |
| `bash product/scripts/prepare_dist.sh --check` | exit 0，全部 dist 补丁、资源与变异守卫通过 | 39s |
| `python3 product/release/frontend/test_reading_settings_row.py` | exit 0，13/13 passed，无跳过，真实 dist 浏览器场景执行 | 4s |
| `cd product/server && cargo test --locked prompt_modules` | exit 0，7 passed / 0 failed / 0 ignored（1166 filtered） | 50s |
| `cd product/app/src-tauri && cargo test --locked --lib agent_runtime::tests` | exit 0，14 passed / 0 failed / 0 ignored（981 filtered） | 26s |

说明：`agent_runtime` 首次运行因全新 worktree 缺少被忽略的 `aarch64` 侧车而停在 `build.rs` 资源预置校验；按既有 worktree 规程补齐侧车后重跑同一测试，代码测试 14/14 通过。

## 构建、覆盖安装与签名资源

- 先在旧版运行中条件下执行 `osascript -e 'tell application "OpenLumind" to quit'`，确认旧 `lumind-ide` / `openlumind-brain` 进程退出且 `:8787` 释放。
- `bash product/scripts/install_app.sh build`：exit 0（452s）。`install`：exit 0（3s）。`verify`：exit 0（1s）。
- 安装哈希：`lumind-ide` `a89af6316349f94ba6b15a5522269413e5554a040e390972663b581bf6a2318a`；`openlumind-brain` `2c42e5ebb936dc5431970a3bae678ac540bb3796c4083ab667c44ce1afec75a7`；`openlumind-browser-host` `377ac2968240f491d6dad60b39639d9f1756952581391e6abcf96d2cd22eabb5`；`automation-server` `34abed9de51251aa3fc268475095abd8a8793f45cade08d175f378ea2724dc05`。
- 签名/资源：`codesign --verify --deep --strict` 通过；bundle id `ai.openlumind`，authority `Lumind Local Signing`，arm64；`--check-resources` 为 1624 文件 / 116 技能 / 92 工具 / 2046 知识块 / `tools_legacy_v3:144` / `tools_v2:142` / `resource_version` `77bf97f130af72b4a167681feee07e9dd64662416803bd9fa0cdbc9c5608ef61`；扩展 `chrome-extension://fbeopeefklpncoppagkjephphmmjknfa/`。
- 回滚与清理：`install` 生成最新回滚点 `OpenLumind.app.bak-20261217-124156`，并清理旧 `OpenLumind.app.bak-20261217-110115`；`~/Applications` 仅留安装包与这一份最新回滚点。验证后清除 worktree 构建目录中的 `product/app/target/release/bundle/macos/OpenLumind.app`；LaunchServices 仅注册 `/Users/luobinger/Applications/OpenLumind.app`。

## 实包真机冒烟与植入核验

- 启动 `~/Applications/OpenLumind.app` 后 2s 内 `/health` 返回 HTTP 200：`status=ok`、`gateway=local-brain`、`managed=true`、`runtime_protocol=1`、`tools=92`、`tools_legacy_v3=144`、`knowledge_chunks=2046`、`version=0dc6858f668a08c5`。
- 从 `/health.prompts` 的父目录定位运行中的 `_MEI` 解压目录，核验同级 `prompts_v3/`。以下四个文件均以 `cmp` 与 `2f7fa22` 源码逐字节一致：
  - `answer_core.txt`：`3eba7c1231de2b5d8a2dbb9740027853fbf18691783defbf0e8fdeca46691ee4`
  - `agent_core.txt`：`8f1d02fcd4cc6ccd11dc52d83df6983fd4e666f241fa34c6147e6bb899cd88c6`
  - `answer_professional.txt`：`f79aedcd0a54b9f7df1ff24a70ddc7c909ff75e739389f37324a9f1e27d55492`
  - `voice.txt`：`f4c6cfc410e8f3c385625bac40f3e5802bf4acb564635d3b8c07114ccd07bbe4`
- 无令牌 `GET /api/custom-models` 返回 HTTP 401 `{"error": "local_runtime_unauthorized"}`。
- `~/.openlumind/crash.log` 保持 456 行 / 9809 B，`crash-events.jsonl` 保持 378 行 / 26961 B，安装、启动与退出全过程 0 新增。
- 优雅退出应用后无 `lumind-ide` / `openlumind-brain` / `automation-server` / `openlumind-browser-host` 残留进程，`:8787` 已释放。

## 用户数据保留核查

- `~/Library/Application Support/ai.openlumind/conversations.sqlite3` 安装前后 SHA-256 均为 `eabf1f5cfaf354af72372383bf1b4cb6f1c32d81175df60c7684106fc646ff18`（332316672 B），退出后 `PRAGMA quick_check` 返回 `ok`。
- `~/Library/Application Support/ai.openlumind/custom-models.json` 前后 SHA-256 均为 `bab08a336027019df480a724e86f7914a46bef99c2e14d6e8e86ed678d619a4a`（1774 B，5 条模型）。
- `settings.json` 按应用既有启动行为刷新 `custom-models.at` 时间戳；`ai-config`、`custom-models`（5 条）、`editor-prefs`、`trustedWorkspaces`、`approvedWorkspaceExecConfigs` 均完整保留。
- `~/.openlumind` 安装前、启动后均为 50035 个文件，无新增、无删除；应用正常启动刷新了 75 个会话注册/会话 JSON 与 chat-mirror 运行态文件，无用户数据丢失。

## 状态文档与边界

- 本日志随状态收口提交更新 `current.json`、`HANDOFF.md`、`README.md`、`构建与运行状态.md`、`复刻进度总览.md` 与根/官网索引；最旧的活跃日志已 `git mv` 到 `design/archive/sessions/`，活跃日志保持 2 份且相关链接同步。
- 真机冒烟覆盖安装身份、运行路径、`/health`、无令牌 401、崩溃日志、实包提示词逐字节对照、用户数据保留与退出清理；未做真实外部模型调用、Windows/Linux 或桌面窗口逐项交互 E2E。

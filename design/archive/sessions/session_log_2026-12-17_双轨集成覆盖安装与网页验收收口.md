# 2026-12-17 双轨集成、网页预览验收、全量门禁与覆盖安装收口

## 范围与边界

- 隔离 worktree 分支：`kettu/openlumindapp`。起点为干净的 `6dc2a70e`（main 快照），按用户明确指令先 `git reset --hard ee84a84e` 对齐最新已安装基线，再依次 `git cherry-pick 54b500db 6b909857`。
- 集成提交：`0f9c2385a97caef0dbf80d360be3888f5738d443`（Track 1，`fix(ui): 修复 0.14.32 正文四色、引用双线与原生 Callout 接管`）与 `ae7e9e8d9dcad28b0af218d874d57226199798da`（Track 2，`fix(agent): 补齐交互提示动态加载与插话重验闭环`）。构建源 HEAD 为 `ae7e9e8d9dcad28b0af218d874d57226199798da`。
- 已覆盖安装 `~/Applications/OpenLumind.app`：`lumind-ide` SHA-256 `c1f85c9a84c207906875a446ab0ac01549eb65ed5cf8f036363542a8aaf29ae7`；回滚点 `OpenLumind.app.bak-20261217-110115`。
- 未执行 `git push`，未合并或修改冻结的 `dev` / `main`，未触碰主工作区 `/Users/luobinger/projects/10.openlumind` 的未提交改动；所有改动仅留在本 worktree 分支。

## 双轨集成内容

- Track 1（`0f9c2385`）：0.14.32 正文四色与引用双线修复，原生 `.md-callout` 接管为 `.ol-callout`（保留安全子元素与自定义标题、屏蔽上游 `blockquote::before`），`a[href]` 统一使用第四色，`h3`–`h6` 层级收敛；同步 `cards.js` / `cards.css` / `reading.css`、`answer_core.txt`、`reading.html` 与发布守卫。
- Track 2（`ae7e9e8d`）：Prompt Graph V3 交互提示按语义动态补载（design / motion / data / interaction / review），网关与 Rust 提示词模块同步，插话重验闭环补齐；`agent/{decision,evidence,runtime}.js`、`ol_context_wave3.js`、`slides/SKILL.md` 与跨端单测同步更新。

## 网页预览验收（先于打包）

- `bash product/scripts/prepare_dist.sh` 与 `bash product/scripts/prepare_dist.sh --check` 均 exit 0；正式 `product/app/dist` 已由固定基线物化并校验。
- 系统 `python3 product/release/frontend/test_reading_settings_row.py`：**13/13 passed**（1.99s），其中 `test_real_dist_styles_and_native_callout_in_headless_browser` 真跑，覆盖真实 `dist` 全部 CSS、16 个模式/配色/明暗场景、原生 Callout 接管、`a[href]` 第四色、`blockquote::before` 屏蔽与 `h3`–`h6` 层级。
- 隔离 headless Chrome 经临时本地 HTTP 服务验收：
  - `product/recon/ui_clone2/reading.html`：桌面 1280、820 与窄屏 390 三档，旧存储值 `松烟赤铜` / `分层阅读` 共 6 组，全部 `PASS`、横向溢出 `0px`、四档配色与四档明暗切换正常、8 类信息卡片/11 个 Callout/10 个已加载 3D 图标正常，控制台错误 0、页面异常 0、HTTP 错误 0。
  - 真实 `product/app/dist/index.html`：1280、820、390 三档均完成真实阅读设置界面四档配色 × 明暗（每档 8 场景）与卡片 fixture 注入验收；7 类数据卡片 + 原生 Callout 正常渲染、3D 图标加载、页面与卡片横向溢出均为 0、控制台错误 0、页面异常 0。预览路由仅对无托管令牌的 `/api/*` 返回空目录夹具并处理自动 favicon 请求；真实无令牌 401 已在安装后真机冒烟单独验证。
- 临时预览服务（5197 / 5198）与 Kettu 内嵌预览标签均已关闭，端口已释放；未占用用户 Chrome。

## 全量门禁与跨端测试

| 命令 | 结果 | 耗时 |
| --- | --- | --- |
| `python3 product/recon/prompts_v3/test_prompt_graph_v3.py` | 22/22 passed | <1s |
| `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py` | 305/305 passed | 10s |
| `product/local_brain_gateway/.venv/bin/python product/recon/skills2/test_bundled_skills.py` | 8/8 passed | <1s |
| `node --test product/app/test/agent-runtime-evidence.test.mjs product/app/test/wave3-context-host.test.mjs` | 103 tests：102 pass / 0 fail / 1 skipped（显式需只读 A-track 资源） | 3s |
| `cd product/app && npm test` | 4149 tests：4147 pass / 0 fail / 2 skipped | 45s |
| `cargo test --manifest-path product/app/src-tauri/Cargo.toml --locked --lib agent_runtime` | 14 passed / 0 failed / 0 ignored（981 filtered） | 62s |
| `cargo test --manifest-path product/server/Cargo.toml --locked prompt_modules` | 7 passed / 0 failed / 0 ignored（1166 filtered） | 34s |
| `bash product/recon/run_offline.sh` | **ALL GREEN**：130 files / 1072 Python + 19 Node = **1091/1091**（floor 115/722） | 209s |

说明：`test_brain.py` 与 `test_bundled_skills.py` 使用项目网关 venv（系统 Python 缺 `httpx`，按项目既有规范执行）；`npm test` 的 2 条 skip 为未生成 Vite 预览 `dist-src` 的泄漏扫描和未设置 `OPENLUMIND_WAVE3_A_RESOURCES` 的打包 CLI 联调。

## 构建、覆盖安装与真机冒烟

- 构建/安装/校验：`bash product/scripts/install_app.sh build` exit 0（450s）；`install` exit 0（3s）；`verify` exit 0（1s）。安装前按既有方式优雅退出旧版 `OpenLumind.app`，确认旧 `lumind-ide` / `openlumind-brain` 进程退出且 `:8787` 释放。
- 安装哈希：`lumind-ide` `c1f85c9a84c207906875a446ab0ac01549eb65ed5cf8f036363542a8aaf29ae7`、`openlumind-brain` `d28b77b5d6fc45d380f12d6c84cb3c346a0ccd98d523f48fc52fbdeb4b92e13c`、`openlumind-browser-host` `24f47e009a5775f2ab9cd9aec6d39865f053fd73fbb421f5ac116825214950a3`；与构建产包逐项一致。回滚点 `OpenLumind.app.bak-20261217-110115`（旧 `OpenLumind.app.bak-20261216-222105` 已由 `clean_build_artifacts.sh --yes` 清理）。
- 签名/资源：`codesign --verify --deep --strict` 通过；bundle id `ai.openlumind`，authority `Lumind Local Signing`，arm64；`--check-resources` 1624 文件 / 116 技能 / 92 工具 / 2046 知识块 / `tools_legacy_v3:144` / `tools_v2:142` / `resource_version` `77f2d6948903f80474fedca26d701404f1d4663dd5bac04d0e69c8f062eda216`；扩展 `chrome-extension://fbeopeefklpncoppagkjephphmmjknfa/`。
- 嵌入式资源核验：Tauri codegen 394/395 个 `dist` 文件按内容哈希命中（唯一差异为 Tauri 重写的入口 HTML）；`ol-cards.js`、`ol-workbench.css`、`main-CGE5mEQB.js`、`agent/{decision,evidence,runtime}.js`、`ol_context_wave3.js` 均被 `lumind-ide.d` 列为编译依赖，已装二进制与构建产物哈希一致。运行中 `_MEI*/prompts_v3/prompt_graph.json` 与 `_MEI*/bundled_skills/slides/SKILL.md` 与当前源码逐字节一致，分别含 `signal_rules` / 动态 `signals` 与 `## Interactive pages vs. slide decks`。
- 真机冒烟：`open -a ~/Applications/OpenLumind.app` 后 2s 内 `/health` HTTP 200，返回 `status: ok`、`gateway: local-brain`、`managed: true`、`runtime_protocol: 1`、`tools: 92`、`tools_legacy_v3: 144`、`knowledge_chunks: 2046`、`version: 0dc6858f668a08c5`、`pid: 16062`；`lumind-ide`（PID 15967）与 `openlumind-brain`（PID 16058 / 16062）均运行于 `~/Applications/OpenLumind.app/Contents/MacOS/`。
- 鉴权与崩溃：无令牌 `GET /api/custom-models` 返回 HTTP 401 `{"error": "local_runtime_unauthorized"}`；`~/.openlumind/crash.log` 447 行 / 9656 B、`crash-events.jsonl` 369 行 / 26340 B 安装与冒烟前后一致（0 新增）。AppleScript 优雅退出后无残留进程，`:8787` 释放。
- 清理与注册：worktree 构建目录及仓库内 `.app` 残留已清零，`~/Applications/` 仅保留 `OpenLumind.app` 与 `OpenLumind.app.bak-20261217-110115`；LaunchServices 仅注册 `~/Applications/OpenLumind.app`。
- 用户数据：`~/.openlumind` 安装前后均为 375 个受核验文件、无新增/删除；`mcp.json`、`ui-language.json`、`rea-module.json`、`habits.md`、`rules.md` 逐字节不变；`custom-models.json` 与 `~/Library/Application Support/ai.openlumind/conversations.sqlite3` 逐字节不变。应用正常启动按既有逻辑刷新了 70 个会话 JSON 的进程心跳与 3 个 chat-mirror 归档，文件完整可读，无用户数据丢失。

## 状态文档门禁

- `python3 -m json.tool design/status/current.json` exit 0；`test_status_consistency.py` 2/2 passed；`test_doc_links.py` 3/3 passed；`INDEX.md` 与 `website/public/INDEX.md`、`PRODUCT.md` 与 `website/public/PRODUCT.md` 均逐字节一致。

## 未覆盖项与边界

- 真机冒烟覆盖安装身份、进程路径、网关 `/health`、无令牌 401、崩溃日志与资源实包核验，不代表真实桌面窗口逐项交互 E2E；前端交互与视觉矩阵由 `reading.html`、真实 `dist` 预览及发布守卫覆盖。
- 未验证 Windows/Linux 或真实外部模型调用。
- 主工作区 `/Users/luobinger/projects/10.openlumind` 的既有未提交改动未触碰、未纳入本次提交。

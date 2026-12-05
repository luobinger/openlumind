# 2026-12-04 全面审核修复、提示词/技能去重与重打包交付

> 分支：`fix/audit-2026-12-04`（基于 `main` `51a3131`）
> 已安装产物：`~/Applications/OpenLumind.app`（`michael-ide` SHA-256 `170d00676ca76efb9b42e8230541e8afad04d0797c387da485b7e14d4f6dee20`）

## 一、全面安全与可靠性审核修复

### 1. 桌面壳（`product/app/src-tauri/`）
- **C-01（`openlumind_compat.rs`）**：`append_file` / `apply_patch` / `create_directory` / `capture_screen` 补齐 `require_inside_workspace(..., true)` 校验，`capture_screen` 改用随机临时路径并传 `--`；`conversation_search` 改为异步并限读 16 MiB。
- **H-01（`openlumind_ext.rs` / `openlumind_ext6.rs`）**：`ol_copy_image` 补工作区校验并改为 `osascript` `on run argv` 传参，消除 AppleScript 注入；`safari_open` / `safari_run_js` 补齐反斜杠与引号转义。
- **H-02（`files.rs`）**：`require_inside_workspace`、`copy_path`、`import_path` 改用 `symlink_metadata` 阻断悬空符号链接写逃逸；`register_workspace_root` 封禁 `~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.openlumind`、`~/Library/LaunchAgents`、`~/Library/Application Support/ai.openlumind`。
- **H-03 / H-04 / H-05**：`net.rs::download_file` 禁用重定向；`net.rs` / `ai.rs` 补齐 IPv4-mapped IPv6 检查，`render_dom` 移除 macOS `--no-sandbox` 并加 `kill_on_drop(true)`；`tauri.conf.json` 从 `assetProtocol.scope` 移除 `$APPDATA/**`；`sandbox.rs` 收窄 `.rustup` 为 `.rustup/tmp` 与 `.rustup/downloads`。
- **M-01 ～ M-04 & Low**：`conversation_store.rs` 改用 `SqliteConnectOptions` 持久化连接级 PRAGMA；`local_brain.rs` 启动期检查 `STOPPING`；`lib.rs` / `terminal.rs` 退出时阻塞回收 PTY（2s 上限）、深链唤醒补齐 `show()`；`openlumind_browser.rs` / `openlumind_agent.rs` 异步化并修 UTF-8 截断、读上限与鉴权；`handoff.rs` 限制并发连接线程（16）；`local_crypto.rs` 原子 `0600` 创建主密钥；激活 `ai.rs::finish_reasons_are_normalized_onto_one_vocabulary` 漏标 `#[test]` 并去除重复 `#[test]` 与 Mutex 中毒 `.unwrap()`。

### 2. 本地大脑网关（`product/local_brain_gateway/`、`product/recon/protocol/`、`product/scripts/build_brain.py`）
- **C-02 / H-07**：`gateway.py` / `runtime.py` 收敛 CORS 到本地/Tauri 白名单，`_probe_key` 不再回退 `UPSTREAM_KEY`，`_relay_model_list` 补齐 URL/元数据/禁重定向/2 MiB 上限校验；`models.py` 提供统一 `is_gateway_url` 自环校验。
- **H-06 / H-08 / H-09 / H-12**：修复 `brain.py::enforce_context_budget` 的 4 处漏算/绕过（OpenAI `function` 包装工具、Anthropic `msgs[0]` 与列表型 `tool_result`、Responses 顶层 item 与 `instructions`）；`mse_server.py` 先 AEAD 验签再写防重放缓存（上限 10,000）并原子 `0600` 写私钥，网关 header 改 `latin-1` 解码并加 32 MiB 请求体上限；`XaiResponsesDecoder` 补 `_finish()`；`build_brain.py` 与 `frozen_entry.py` 纳入 `prompts_v3/` 与 `bundled_skills/` 校验并对齐清单 `tools: 144`。
- **M-05 ～ M-07**：修复 `prepare_responses` / `prepare_anthropic` 协议细节、`GET /api/skills/{name}` 多源根目录与路径穿越校验、`/v1/responses` 与 `/v1/messages` 空密钥守卫、`httpx.AsyncClient` 泄漏与超时、`_v3_graph()` 线程锁、`_sink()` 10 MiB 轮转。

### 3. 浏览器桥、发布前端补丁、脚本与 CI
- **H-10**：`native_host.py` 分离 RPC 与显式 `subscribe`、每连接写锁、`deque(maxlen=1000)`、1 MiB 行上限/30s 超时/并发上限 32；`extension/background.js` 强制 `isOurs(tab)` 与 URL 协议/敏感 CDP 过滤；`native_host_wrapper.sh` 去除硬编码路径。
- **H-11 / M-08 / M-09 / M-11 / M-12**：`ol_bootstrap.js` 外发请求遍历剥离任意含 `TOKEN` 的头、`fetchLocalPrompts` 校验 `r.ok`；修复 `ol_replay.js`、`patch_replay.py`、`ol_agentbar.js`、`ol_model_store.js`、`ol_local_link_opener.js` 及 `patch_*.py`；`install_app.sh` 改为 `ditto` 暂存校验后原子切换与按文件名时间戳回滚；`prepare_dist.sh --check` 补齐所有注入脚本顺序校验；`recon-offline.yml` 与 `Dockerfile` 完成门禁与非 root 容器加固。

## 二、提示词与技能注入去重（Agent / IDE / Plan / Chat / Subagent / Aux）
- **技能清单按名去重与模式过滤（`brain.py`）**：解析客户端 `system` 消息中已有的 `# 可用技能` / `# 常驻技能` 条目并自动排除同名项（Agent / Plan / Subagent 下 `ui-design`、`simplify` 及用户技能均只出现 1 次）；按 `_pol(mode, "read_skill")` 门控，`chat` 模式（Ask / Agent 布局对话面）不再错误注入 89 条不可用技能清单。
- **IDE 辅助调用透传（`brain.py`）**：`x-ide-aux`（风险审查、意图裁决等）及无 `x-ide-mode`/`x-ide-tools`/语义头且自带 `system`、无 `tools` 的辅助调用（行内 `edit_transform` 等）在 OpenAI / Anthropic / Responses 三条路径直接透传。
- **Subagent 双协议对齐（`brain.py`）**：Anthropic 与 OpenAI 统一在客户端已传本地人格时不再重复前置 `subagent_system`/`worker_system`，仅去重补充内置技能。
- **`agent_core.txt` 精简**：删除与 `system_invariants.txt` 完全重复的 4 条英文指令层级与下限规则，保留唯一一份指令层级声明。

## 三、验证与交付记录
- `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py`：**90 passed, 0 failed**
- `cd product/app && npm test`：**3974/3974 passed, 0 failed, 0 skipped**
- `cd product/app/src-tauri && cargo test --offline --lib`：**688 passed, 0 failed, 19 ignored**
- `bash product/recon/run_offline.sh`：**97 文件 / 435 项（416 Python + 19 Node）ALL GREEN**（含 `test_rust_oracle_parity.py`、`test_gateway_security.py`）
- `bash product/scripts/prepare_dist.sh --check`：PASS
- `bash product/scripts/install_app.sh build` → `install` → `verify`：
  - `bundle id: ai.openlumind`、`authority: Lumind Local Signing`
  - 随包资源校验：`{"bundled_skills": 89, "files": 1516, "knowledge_chunks": 2046, "resource_version": "44514b5ee4fac1041bfda83b9d06529085ee84ae3a2049571f75bfcfdfb75aec", "tools": 144, "tools_v2": 142}`
  - 已装 `michael-ide` SHA-256：`170d00676ca76efb9b42e8230541e8afad04d0797c387da485b7e14d4f6dee20`
  - 已按用户要求删除旧安装备份（`OpenLumind.app.bak-*`）与历史 `.build` 缓存目录（合计释放约 1.43 GB）。

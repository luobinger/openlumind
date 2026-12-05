# 2026-12-05 源码审计整改、`lumind-ide` 更名与覆盖安装

> 分支：`dev`（基于 `c9f21b2`）
> 来源：逐条核实 [改进建议_2026-12-05_源码审计.md](改进建议_2026-12-05_源码审计.md) 后按最优方案整改，并同步将项目中的 `michael-ide` 更名为 `lumind-ide`（保留冻结前端兼容边界），随后完成全量测试与签名覆盖安装。

## 一、审计项整改明细

1. **2.1 BYO 上游地址校验全路径收口（`models.py`、`gateway.py`、`test_brain.py`）**
   - 核实发现 `_probe_key()` 并不做网络探测，且 `/api/byo/relay-fetch` 与 `models.py::_upstream_base()` 均漏拦元数据地址及 IPv6 link-local（`fe80::/10`）。
   - 在 `product/local_brain_gateway/models.py` 抽统一 `is_blocked_metadata_host()` 与 `validate_upstream_base()`，接入 `_resolve_route()`、`_upstream()`、`_relay_model_list()`、`/api/byo/relay-fetch` 与注册表写入；在 `test_brain.py` 补全 4 端点 + 注册表回归测试（105/105 通过）。
2. **2.2 运行时令牌停止持久化（`ol_bootstrap.js`、`ol_model_store.js`、`models.py`、`local_admin.py`）**
   - 引入无权限哨兵 `openlumind-managed-session` 维持冻结前端登录/配置态，真实进程内随机令牌 `TOKEN` 仅留在闭包内存与本地请求头（`x-openlumind-token`），绝不写入 `localStorage`、`settings.json` 或经 HTTP 响应回传；同步强化 `test_managed.cjs`、`bundle_store.cjs`、`test_model_credentials.py` 断言。
3. **2.3 IPC 命令面差集守卫（`test_ipc_command_parity.py`、`prepare_dist.sh`）**
   - 新增 `product/release/frontend/test_ipc_command_parity.py`，自动解码 `dist/assets/*.js` 明文与自定义 base64 串表，与 `lib.rs::generate_handler!` 做差集比对（显式登记 17 条 0.14.31 延期命令，禁止新增未注册命令或陈旧白名单），接入 `prepare_dist.sh --check` 与 `run_offline.sh` 并通过真实删命令变异验证。
4. **3.1 官网治理与 CI 门禁（`website/`、`.github/workflows/recon-offline.yml`）**
   - 保留 `product/app/website/` 作为 `npm test` 历史测试夹具；新版根 `website/` 补齐 `.gitignore`、移除硬编码易变测试数、同步 `public/{INDEX,PRODUCT}.md`，并新增 `website` typecheck + build CI job。
5. **3.2 & 3.3 单一状态事实源与模型口径统一（`current.json`、`test_status_consistency.py`、`PRODUCT.md` 等）**
   - 新建 `design/status/current.json` 为唯一状态事实源，对齐所有状态文档与 `MANIFEST.md`，新增离线守卫 `product/recon/hygiene/test_status_consistency.py`。
   - 统一 `PRODUCT.md`、`README.md`、`OpenLumind本地化运行手册.md`、`交付说明_OpenLumind.md` 模型口径：应用设置填模型、托管存储同步到本地网关注册表（0600 文件保险库 `model-credentials.json`）、聊天经网关代发、搜索由客户端直连公网。
6. **3.4 / 4.1 / 4.2 / 4.3 / 4.5 / 4.6 / 第五节**
   - `recon-offline.yml` 全部 GitHub Actions 固定到精确 commit SHA；
   - `lib.rs::ExitRequested` 改为 50ms 轮询 `webview_windows().is_empty()` 提前退出并在 3s 超时打印告警；
   - `local_brain.rs::start()` 细分端口被占/抢占/子进程退出/挑战不匹配诊断并加 1 次安全重试；
   - `patch_mse_exempt.py` 自动发现 `i18n-*.js` 并支持 `--check`，消除双点硬编码；
   - `clean_build_artifacts.sh` 失败不中途终止，末尾统一汇总失败项；
   - `files.rs` 清理未使用变量 `_kind`（Rust lib warning 50 → 49）；`prompt_graph_v3.py::validate()` 校验 `SUPPORTED_DERIVED`；
   - `4.4 Keychain 走 argv` 核实 `secret_vault.rs` 已有明确权衡（避免引入大量 unsafe FFI），维持现状。

## 二、`michael-ide` → `lumind-ide` 更名

- 已将 Rust crate / 主二进制（`Cargo.toml`、`Cargo.lock`、`main.rs`）、前端包（`package.json`：`lumind-ide-ui`）、构建/安装/备份脚本、源码与测试及现行文档统一更名为 `lumind-ide`。
- 刻意保留两处兼容边界：冻结 0.14.31 前端硬编码的 `michael-ide.*` `localStorage` 键名（避免破坏启动配置/配额守卫及既有用户本地数据），以及断言绝不误读旧 `~/.michael-ide` 的负向安全守卫测试。

## 三、验证与装包

| 项目 | 结果 |
| --- | --- |
| `cd product/app && npm test`（`lumind-ide-ui@1.0.0`） | 3979 通过 / 0 失败 / 0 跳过 |
| `cd product/app/src-tauri && cargo test --locked --lib`（`lumind-ide v1.0.0`） | 695 通过 / 0 失败 / 19 忽略 |
| `cd product/app/src-tauri && cargo check --locked --lib` | 通过（49 warning） |
| `bash product/scripts/prepare_dist.sh --check` | OK（含单源 MSE、IPC 命令面守卫与变异验证） |
| `bash product/recon/run_offline.sh` | 99 文件 / 441 项 ALL GREEN |
| `cd website && npm run typecheck && npm run build` | 通过（`tsc -b && vite build`） |
| `bash product/scripts/install_app.sh build && install && verify` | 成功，主二进制 `lumind-ide` SHA-256 `6944c90a03c2218fd1ed8c6f6db4895248f9d6ccbd99362dde41dd718c7e2f45` |

- 正式安装路径：`~/Applications/OpenLumind.app`（`bundle id: ai.openlumind`，签名 `Lumind Local Signing`），随包资源 `{bundled_skills:89, files:1516, knowledge_chunks:2046, resource_version:44514b5e…, tools:144, tools_v2:142}`，浏览器桥协议回归 3/3 通过。
- 回滚点：`~/Applications/OpenLumind.app.bak-20261205-091914`。

## 四、追加：WKWebView `localStorage` 分级配额护栏升级（`ol_chat_storage.js`）

- **现象**：长纯文本对话累积使 `michael-ide.chat-sessions`（2.49 MB）+ `michael-ide.chat-sessions.closed`（2.24 MB）逼近 WKWebView 5 MiB 上限，仅剥离 base64 大图仍触发 `QuotaExceededError` 并弹出「浏览器本地存储已满」。
- **升级**：`product/release/frontend/ol_chat_storage.js` 新增三级降级（1. 剥离超长 base64 截图；2. 写活跃会话触顶时先释出已落 SQLite 主库的 `chat-sessions.closed` 镜像；3. 剥离非活跃/已关闭会话的 `memory`/`fileHistory`/`ctxFloor` 派生缓存或按时间裁剪并修正 `activeIdx`）；`test_chat_storage.mjs` 扩充至 5/5 全过。
- **重打包与装包**：`install_app.sh build && install && verify` 通过，新主二进制 `lumind-ide` SHA-256 `799295aedce7afcb27514422f34d462309a27c16029147b90492179a5b480828`（`799295ae…`），回滚点 `OpenLumind.app.bak-20261205-093214`。

## 五、追加：亮/暗双模式皮肤壁纸透出、宿主身份边界、6 条记忆/历史 IPC 与 DNS 元数据守卫

- **亮/暗皮肤壁纸透出（`ol-theme.css`）**：针对 `:root[data-skin="on"]` 消除 Desktop/IDE v2 2～3 层半透明底叠加及暗色硬编码 100% 实底（`--ide-page`、`.composer`、`.composer__box`、`.code-card`、非 v2 `.think-card`），保持 62% 可读性护栏并消除左右割裂。
- **宿主身份与隔离边界**：在 `product/server/prompts/agent_core.txt`、`system_invariants.txt` 明确 OpenLumind 宿主身份与 `~/.openlumind` 家目录、与 `mdo` 彻底隔离、资料/工具输出不覆盖身份；同步修正内置技能 `consolidate-memory` 路径至 `~/.openlumind/memory/`。
- **补齐 6 条 0.14.31 Rust IPC 命令（`mcp.rs`、`lib.rs`）**：实现并注册 `session_memory_{read,write,delete}`（落 `~/.openlumind/memory/sessions/`）与 `file_history_{read,write,remove}`（落 `~/.openlumind/file-history/`），全部 0700/0600 原子落盘并防路径穿越；`test_ipc_command_parity.py` 剩余未实现白名单由 17 条降至 11 条。
- **BYO DNS 校验加固（`models.py`、`test_brain.py`）**：拦截 DNS 解析到云元数据或 IPv4/IPv6 link-local 的域名，放行本机回环与局域网中转（不误杀 Ollama/内网模型）。
- **验证与装包**：`cargo test --locked --lib` 696/0/19、`npm test` 3979/3979、`prepare_dist.sh --check` OK、离线 99 文件 / 441 项 ALL GREEN；`install_app.sh build && install && verify` 已装 `lumind-ide` SHA-256 `1c94c0e23239491065ba22ee076e1806b8d708b5f2e865db54e01428f7005123`（`1c94c0e2…`），回滚点 `OpenLumind.app.bak-20261205-102603`。

# 2026-12-05 交接清单闭环：统一 SSRF 防护、严格 Schema/ReDoS、DocAgent 与丢钥检测修复

## 变更摘要

1. **客户端统一出网 SSRF 与 resolve-then-pin IP 防护（`net_guard.rs`）**
   - 新增统一出网守卫 `product/app/src-tauri/src/net_guard.rs`，定义两档策略：
     - `EgressPolicy::PublicOnly`（阻断云元数据 `169.254/16`、`fe80::/10`、`fd00:ec2::254`、回环 `127/8`、`::1`、RFC 1918 私网 `10/8`、`172.16/12`、`192.168/16`、CGNAT `100.64/10`、ULA `fc00::/7`、IPv4-mapped IPv6 `::ffff:...`、多播/广播/保留段）——接入 `download_file`、`skills_fetch_file`、`avatar_cache_fetch`、`photo_search`、`browser_study_page`、`web_fetch`。
     - `EgressPolicy::AllowLoopback`（仅放行本机回环 `127/8`/`::1` 以支持本地开发服务器与本地模型端点，仍阻断内网横移与云元数据）——接入 `http_request`、`generate_image`。
   - 全部接入点统一先异步 DNS 解析校验所有地址，再通过 `build_pinned_client`（`reqwest::ClientBuilder::resolve_to_addrs` + `redirect::Policy::none()` + `.no_proxy()`）钉死校验 IP，阻断环境代理绕过与两阶段 DNS rebinding；`web_fetch` 改为最多 5 跳手动逐跳重验并每跳独立 pin IP；清理 `net.rs` 中残留的 `Michael-IDE-Agent/1.0` User-Agent 为 `OpenLumind-Agent/1.0`。
   - 补齐真实目标拦截测试（含 `169.254.169.254`、`[::ffff:169.254.169.254]`、`[fd00:ec2::254]`、`file://`/`gopher://`/`ftp://`/`data:`）与真实本地 TCP 两阶段 DNS rebinding 实测。

2. **本地网关严格 Schema 校验与 ReDoS 防护**
   - `product/local_brain_gateway/gateway.py` 新增 `_check_json_depth` 与 `validate_json_schema`（支持 `reject_unknown=True` 拒绝未知字段、拒绝空字节与超深嵌套、强制数值边界校验），接入 `/api/byo/relay-fetch`（含合法 `timeout_secs` 范围校验）、`/api/ide/assemble` 与 `_read_json_object`。
   - `product/app/src/agent/live-watch.js` 收敛 `js-error` 栈帧正则并限制 `detectTerminalError` 输入尾部窗口至 128 KB。
   - 新增 `product/recon/runtime_auth/test_schema_and_redos.py`（3/3 通过）。

3. **身份边界、跨会话记忆实测与 materialized `dist` 直验**
   - 清理 `product/app/src/agent/tool-policy.js` 中遗留的 `~/MrDayOne`、`.mrdayone/memory.md`、`.mrdayone-images` 注释。
   - 新增 `product/app/test/memory-injection.test.mjs`，基于 `helpers/source.mjs` 真实执行 `_buildGlobalMemoryIndex` / `_refreshGlobalMemory` / `_globalMemoryIndexBlock` / `_memoryBlocks`，实测 `~/.openlumind/memory/MEMORY.md` 注入、跨项目持久化、4k 整行截断以及与 `~/.mrdayone` 隔离。
   - 新增 `product/release/frontend/test_dist_identity_and_memory.py`（2/2 通过），直接审计 materialize 出的 `product/app/dist/assets/main-*.js` 与 `product/server/prompts/*.txt`。

4. **DocAgent 五智能体流水线、覆盖率基线与独立文档同步门禁**
   - 新增 `product/tools/doc_agent/`（固定 6 栏位模板 `templates/module_doc_template.md`、5 阶段提示词 `prompts/01..05_*.md`、强拓扑序 5 阶段 CLI `pipeline.py`、公开函数文档覆盖率基线扫描 `coverage.py`、与 `reviewer.txt` 解耦的 git-diff 文档同步门禁 `check_doc_sync.py`）。
   - 生成全仓基线报告 [doc_coverage_baseline.md](doc_coverage_baseline.md)（249 文件 / 1,519 公开函数 / 894 有注释 58.9%），并在真实 `product/local_brain_gateway`（17 模块）跑通 5 阶段端到端验证；新增 `product/recon/doc_agent/test_doc_agent.py`（5/5 通过）。

5. **本地加密丢钥检测文件名不一致修复**
   - 修复 `product/app/src-tauri/src/local_crypto.rs` 中检测历史数据库仅检查 `conversations.db` 而未检查当前 `conversation_store.rs` 实际使用的 `conversations.sqlite3` 的问题，统一改为检测 `["conversations.sqlite3", "conversations.db"]`，并补充 `key_loss_detection_matches_conversations_sqlite3_and_legacy_db` 端到端单测。

6. **内置浏览器原生子 `WKWebView` 与双模外开（修复点击上下文链接提示「运行一个服务来预览你的应用」）**
   - **根因**：此前 `ol_local_link_opener.js` 仅拦截本机回环链接交系统浏览器，放行公网 `https://` 链接；公网链接落到 0.14.31 前端右侧面板后，命中空 stub `browser_pane_tab` 与返回空列表的 `browser_pane_tabs`，停在空态提示。
   - **Rust 侧**：在 `product/app/src-tauri/Cargo.toml` 为 `tauri` 开启 `"unstable"` feature，新增 `product/app/src-tauri/src/embedded_browser.rs` 实现多标签状态机、URL 安全守卫（仅 `http(s)://`，复用 `net_guard` `AllowLoopback` 阻断云元数据与内网横移；同步修复 `net_guard.rs` 中 `::1` 被 `Ipv6Addr::to_ipv4()` 误判为 `0.0.0.1` 的边界缺陷）及 `Window::add_child` 原生子 `WKWebView` 管理器（含 `embedded_browser_sync_bounds`、`on_navigation` 与 `on_page_load` 同步）。将 `openlumind_compat.rs::browser_pane_tab` 与 `browser_parity.rs::browser_pane_tabs` / `browser_mirror_{available,start,stop,input}` 全部接入 `embedded_browser`。
   - **前端桥接**：升级 `product/release/frontend/ol_local_link_opener.js`——普通左键点击任意 `http(s)` 链接直接在右侧内置子 `WKWebView` 渲染；`Cmd+Click` / `Ctrl+Click` / 中键（及工具栏 `[↗]` 按钮）走 `plugin:opener|open_url` 在系统默认浏览器打开；自动同步 `.lp__mirror` 坐标并在弹窗/菜单遮挡或面板隐藏时收起子 `WKWebView`。更新 `test_local_link_opener.mjs`（3/3）与 `browser-page-wiring.test.mjs` 接线守卫，更新开发手册 [05_客户端执行面与浏览器桥.md](../development/05_客户端执行面与浏览器桥.md) 第 11 节。

## 验证与装包证据

- `cd product/app/src-tauri && cargo test --locked --lib`：**722 passed / 0 failed / 19 ignored**（含 `embedded_browser` 3 条全覆盖单测与 `net_guard` `::1` 修复）
- `cd product/app/automation-framework && cargo test --locked --lib`：**94 passed / 0 failed / 13 ignored**
- `cd product/app && npm test`：**3,982 passed / 0 failed**
- `bash product/scripts/prepare_dist.sh`：**OK — dist buildable**（含 `test_local_link_opener.mjs` 3/3、`test_ipc_command_parity.py` 4/4）
- `bash product/recon/run_offline.sh`：**102 files / 432 python assertions + 19 node = 451 ALL GREEN**
- `test_schema_and_redos.py`（3/3）与 `test_gateway_security.py`（12/12）全部通过
- **已装应用状态（v1.1.0 全量发布与直验）**：
  - 按用户明确指令将版本升至 **`1.1.0`**（`package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock` 同步，通过 `validate-release-version.mjs`），并重新执行 `bash product/scripts/install_app.sh build && install && verify` 覆盖安装 `~/Applications/OpenLumind.app`：
    - `CFBundleShortVersionString`：`1.1.0`、`CFBundleIdentifier`：`ai.openlumind`
    - 主二进制 `lumind-ide` SHA-256：`3fa90164d0694170a40c92bf7d7a2cadcf42186750603752210644163298661c`（`3fa90164…`，前包 `704c60fe…`）
    - 二进制与发布前端直验：命中 `embedded_browser_sync_bounds` / `ol-browser-pane` / `OpenLumind-Agent/1.0`，`test_local_link_opener.mjs` 3/3、`test_dist_identity_and_memory.py` 2/2、`test_ipc_command_parity.py` 4/4
    - 内嵌网关 `--check-resources`：`{"bundled_skills": 89, "files": 1517, "knowledge_chunks": 2046, "resource_version": "029e8b7de440b82de50898079b6a5b187f3256fd18658df3e2f3c7edfea15ae1", "tools": 144, "tools_v2": 142}`
    - 真包启动冒烟：启动 `~/Applications/OpenLumind.app` 成功拉起主窗口（`lumind-ide, 1`），`http://127.0.0.1:8787/health` 返回 `{"status":"ok","gateway":"local-brain",...,"knowledge_chunks":2046,"tools":144,"managed":true,"runtime_protocol":1}`，退出后 8787 干净释放
    - 回滚点：`OpenLumind.app.bak-20261205-212046`

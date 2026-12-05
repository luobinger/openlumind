# OpenLumind Desktop App (`product/app`)

OpenLumind 桌面应用工程目录（Tauri v2 + Rust 壳 + 发布前端打包输入 + 历史前端源码回归测试）。

> 仓库总入口请见根级 [INDEX.md](../../INDEX.md)，单一状态事实源请见 [current.json](../../design/status/current.json)。

## 目录职责（避免误改错地方）

- `src-tauri/`：正式桌面壳（Rust / Tauri v2，crate 与二进制名均为 `lumind-ide`，bundle id 为 `ai.openlumind`），负责本机文件系统、终端、MCP、会话加密落盘、统一出网守卫（`net_guard.rs`）、原生内置浏览器子 `WKWebView`（`embedded_browser.rs`）及随包本地网关生命周期管理。
- `automation-framework/`：独立桌面/浏览器自动化框架 crate（`automation-server` 隐私遮罩与本地 RPC）。
- `dist/`：由 `bash product/scripts/prepare_dist.sh` 从 `product/release/frontend-baseline.zip` 与 `product/release/frontend/` 补丁模块生成的**正式打包前端**（不手工直接编辑）。
- `src/` + `test/`：历史源码与前端契约/回归测试套件（`npm test` 跑全量 3,980+ 条测试）；改发布界面行为时应修改 `product/release/frontend/` 与 `src-tauri/`，不能只改 `src/`。
- `source-release/`：极简源码前端候选实现，**不进入正式发布包**。
- `AGENT_LOOP_REBUILD.md`：保留于此供 `test/prefix-cache.test.mjs` 做文档-代码一致性守卫；其余上游历史诊断/审计报告已归档至 `design/archive/upstream_michael_docs/`。

## 常用验证命令

```bash
# 前端回归测试
cd product/app && npm test

# Rust 桌面壳测试
cd product/app/src-tauri && cargo test --locked --lib

# 自动化框架测试
cd product/app/automation-framework && cargo test --locked --lib

# 重新生成并验证正式前端 dist（不重装应用）
bash product/scripts/prepare_dist.sh

# 仅构建包 / 验证已装包（需要用户明确指令才执行 install）
bash product/scripts/install_app.sh build
bash product/scripts/install_app.sh verify
```

## 关键约定

- 桌面版采用**随包本地大脑网关**（`127.0.0.1:8787`，`openlumind-brain`），所有模型配置写入本机 `0600` 文件保险库，**绝不连接旧上游 `code.mrday.one`**。
- 运行时用户目录隔离在 `~/.openlumind` 与 `~/Library/Application Support/ai.openlumind`。
- 更多编码规范与测试守卫原则见 [AGENTS.md](AGENTS.md) 与 [开发文档集](../../design/development/README.md)。

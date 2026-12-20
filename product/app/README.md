# OpenLumind Desktop App (`product/app`)

OpenLumind 桌面应用工程目录（Tauri v2 + Rust 壳 + 发布前端打包输入 + 历史前端源码回归测试）。

> 仓库总入口请见根级 [INDEX.md](../../INDEX.md)，单一状态事实源请见 [current.json](../../design/status/current.json)。

## 目录职责（避免误改错地方）

- `src-tauri/`：正式桌面壳（Rust / Tauri v2，crate 与二进制名均为 `lumind-ide`，bundle id 为 `ai.openlumind`），负责本机文件系统、终端、MCP、会话加密落盘、统一出网守卫（`net_guard.rs`）、原生内置浏览器子 `WKWebView`（`embedded_browser.rs`）及随包本地网关生命周期管理。
- `automation-framework/`：独立桌面/浏览器自动化框架 crate（`automation-server` 隐私遮罩与本地 RPC）。
- `src-next/`：**正式打包前端纯源码**（React 19 + TS 6 + Vite 8），`npm run verify:next && npm run build:next` 输出 `dist-next/`，不手工直接编辑构建产物。
- `src/` + `test/`：历史源码与前端契约/回归测试套件（第五批 AV63 本地隔离候选 `b412d6ac`：AZ 本轮未重跑全量；AV63 外部回报（任务输入，与 AZ 实跑及旧总数分列、不累计）为工单 5050 项中 5048 通过 / 0 失败 / 2 跳过（缺 `dist-src`、A-track 资源），并集 219/219，负责人独立最终导出十一文件含 task 206/206（与并集重叠，不得加总）；历史第三至第四批 AP 候选 `68607622`：AQ 独立实跑 `npm test` 5022 项 5020 通过 / 0 失败 / 2 跳过，AQ 新增 2 项 AM 联测计入，真实 eslint 已执行，跳过 `dist-src` 与显式只读 A-track CLI；AP 交付回报（原 worktree 已回收，不宣称能查原日志）为 5020 项 5017 通过 / 0 失败 / 3 跳过（`dist-src`、隔离 HOME 的 eslint、需显式 A 轨 CLI 只读资源），分列不累计；历史第二批 AC `5a530d00` 记录 4915 项 4913 通过 / 0 失败 / 2 跳过；第一批候选 `a03db25c` 实测 4856 项：4854 通过 / 0 失败 / 2 跳过；历史 `2e35dbbd` 审核基线 4567 项：审核主仓 4566 通过 / 1 跳过，无 `dist-src` 干净树 4565 通过 / 2 跳过）；改发布界面行为时应修改 `src-next/` 与 `src-tauri/`，不能只改 `src/`。
- 旧补丁链（`product/release/frontend-baseline.zip`、`prepare_dist.sh`、`patch_*.py`、`ol_*.js`）与 `source-release/`：已归档至 `design/archive/` 并退役，**不进入正式发布包**；`product/release/frontend/ui/` 与 `agent/` 仍被 `src-next` 图标与测试引用，保留原位。
- `AGENT_LOOP_REBUILD.md`：保留于此供 `test/prefix-cache.test.mjs` 做文档-代码一致性守卫；其余上游历史诊断/审计报告已归档至 `design/archive/upstream_michael_docs/`。

## 常用验证命令

```bash
# 前端回归测试
cd product/app && npm test

# Rust 桌面壳测试
cd product/app/src-tauri && cargo test --locked --lib

# 自动化框架测试
cd product/app/automation-framework && cargo test --locked --lib

# 校验并生成纯源码前端 dist-next（不重装应用）
cd product/app && npm run verify:next && npm run build:next

# 仅构建包 / 验证已装包（需要用户明确指令才执行 install）
# 注意：product/scripts/next_acceptance.txt 当前 pending，正式 build/install、build:signed、
# build-signed.sh 与默认 Tauri beforeBuildCommand 会在任何副作用前被 next_acceptance_gate.sh 拒绝；
# 隔离 Next 配置检查用 bash product/scripts/build_next_app.sh --dry-run（无副作用）；预览端口 5176。
bash product/scripts/install_app.sh build
bash product/scripts/install_app.sh verify
```

## 关键约定

- 桌面版采用**随包本地大脑网关**（`127.0.0.1:8787`，`openlumind-brain`），所有模型配置写入本机 `0600` 文件保险库，**绝不连接旧上游 `code.mrday.one`**。
- 运行时用户目录隔离在 `~/.openlumind` 与 `~/Library/Application Support/ai.openlumind`。
- 更多编码规范与测试守卫原则见 [AGENTS.md](AGENTS.md) 与 [开发文档集](../../design/development/README.md)。

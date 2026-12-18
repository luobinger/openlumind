---
status: active
verified_at: 2026-12-18
source_of_truth: product/app/package.json
---

# 阶段硬门禁与安全联调/回退检查单

## 1. 通用自动化门禁（每阶段必跑）

每次向 `feat/frontend-pure-source` 提交变更前，必须在 `product/app/` 下执行并通过：

```bash
cd product/app
npm run verify:next
```

`verify:next` 串联四项硬门禁，任一失败即阻断合并：
1. `npm run typecheck:next`：`tsconfig.next.json` 严格模式 0 类型错误；
2. `npm run verify:ipc`：556 条 Rust IPC 契约与生成清单 100% 双向一致；
3. `npm run verify:arch`：AST 扫描 5 条架构边界红线 0 违规；
4. `node scripts/verify-next-build.mjs`：`vite.next.config.ts` 构建与首屏拆包隔离验证通过（重型依赖不打入首屏 entry chunk）。

同时运行离线文档与仓库门禁：

```bash
bash product/recon/run_offline.sh
```

## 2. 分阶段准出标准与变异验证

| 阶段 | 准出硬门禁 | 变异验证（Mutation Check）要求 |
| :--- | :--- | :--- |
| **Phase 0** | `verify:next` 全绿；`GatewayClient`、`EventBus`、`Registry`、`Disposable`、`firstFrame` 单测全过 | 故意破坏分层导入、跨 feature 导入、循环依赖、白名单外 Tauri 导入、超过 1200 行及 IPC 失配，确认 `verify:arch` 与 `verify:ipc` 全部转红拦截 |
| **Phase 1** | 2 × 4 × 3 网页预览矩阵全绿；`NSVisualEffectView` 回执门控、8 类卡片异常回退、`ErrorBoundary` 舱壁单测全过 | 破坏 `data-ol-material` 回执票据、卡片畸形输入保护与 `--ui-zoom` 首帧夹紧，确认对应测试必红 |
| **Phase 2** | 对话流式 SSE + `/v1/stream/resume` 续传、`compact` 轻量请求、记忆与工具卡片端到端打通 | 断流注入、未授权令牌拦截、高频流式渲染隔离压测通过 |
| **Phase 3** | Monaco / xterm / Three 懒加载 chunk 隔离验证通过；`ide` / `desktop` / `game` 三模式无内存泄漏（`Disposable` 计数归零） | 切换模式/卸载面板后验证订阅与定时器残留为 0 |
| **Phase 4** | 全量 `npm test`、`cargo test --locked --lib`、`run_offline.sh` 与隔离实包验收全绿；获用户明确授权后切流并归档旧补丁链 | 切流前验证旧轨回滚点可用，切流后验证 `~/Applications/OpenLumind.app` 用户数据与设置零丢失 |

## 3. `~/.openlumind/` 联调副本隔离规程

- 涉及桌面联调或实包启动核验时，**严禁直接污染用户日常使用的 `~/.openlumind/`、严禁触碰 `~/.mrdayone/` 或 `~/.lumind`**。
- 联调测试必须通过环境变量或临时 `HOME` / `OPENLUMIND_DATA_DIR` 指向隔离副本目录；若需对比真实配置结构，仅做**只读复制**到临时测试目录后运行。

## 4. 阶段异地备份与无损回退检查单

- **阶段备份**：每个 Phase 收口并验收通过后，经用户明确授权同步推送至 `origin/dev` 与 `origin/feat/frontend-pure-source`（`main` 保持冻结不触碰）。
- **无损回退**：
  - Phase 0–3 期间：新轨文件全部位于 `src-next/` 与 `dist-next/`，旧轨 `prepare_dist.sh` 与 `dist/` 毫发无损，可随时切回 `dev` 或旧轨构建；
  - 任何重装 `~/Applications/OpenLumind.app` 操作（仅限用户明确授权后）前必须保留 `.bak-*` 回滚点并清理旧 `.app` 构建残留。

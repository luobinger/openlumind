---
status: active
verified_at: 2026-12-20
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

> **离线门禁环境前提（2026-12-20 第二批候选 AC `5a530d00` 与第一批候选 S `a03db25c` 复核；基线 `2e35dbbd`）**：旧 `product/app/dist` 已被 `run_offline.sh` 静态忽略，无 dist 的干净树与临时占位旧 dist 分支均 **105 文件、Python 1061/1061 + Node 19 = 1080/1080、rc=0**（下限 105/1080；`test_runtime.py` 固定 7/7：`next 1/1` / `historical-archive 5/5` / `legacy-runtime 1/1`，**历史子套件不计为 Next 能力**）。AC 交付记录（注明来源，非本组复跑）：`verify:next` 通过（`verify:ipc` 556/556 生成契约、`verify:arch` 309 文件 0 违规、`verify-next-build` OK）、`npm test` 341 个测试文件 / 4915 项：4913 通过 / 0 失败 / 2 既有跳过（五组专项 4+13+8+9+9=43 已包含）、离线两态 105 文件 / 1080 断言一致、Rust 沿用 Z 1014/0/27 ignored（AC 未重跑）、Chromium 同源双页面交错/排队/取消/会话变化/缺 Web Locks 拒写保读、Web 390×800/1440×900 菜单间距 8px 与完整设置居中/键盘恢复（浏览器回归，非真机）；AD 本树独立复算：静态业务 IPC 238/556（剩余 318，较 S 234 +4、较基线 231 +7）、工具契约 92 = 10 完整/17 部分/65 缺失（Agent/Plan/Ask 27/14/0，`loadable=0`）、`verify:ipc` 556/556、`verify:arch` 309 文件 0 违规、正式门禁 `pending` rc=6。第一批 S `a03db25c` 复核（`verify:arch` 304 文件、`npm test` 4856 项 4854/0/2、隔离浏览器 9/9）保留为历史快照；候选均未合回/未推送/未安装，不能上线。F 组 `2e35dbbd` 单组审核基线保留作历史记录：干净无旧 dist 为 104 文件、1051/1051 + Node 19 = 1070/1070、rc=0（`test_runtime.py` 5/5）；物理残留旧 dist 为 rc=1、135 文件、1093/1102、25 个唯一失败文件；强制模拟无 dist 分支为 104 文件 1072/1072（物理旧 dist 使 `test_runtime.py` 跑 7/7）。历史基线不可写成候选或整合后现状。

## 2. 分阶段准出标准与变异验证

| 阶段 | 准出硬门禁 | 变异验证（Mutation Check）要求 |
| :--- | :--- | :--- |
| **Phase 0** | `verify:next` 全绿；`GatewayClient`、`EventBus`、`Registry`、`Disposable`、`firstFrame` 单测全过 | 故意破坏分层导入、跨 feature 导入、循环依赖、白名单外 Tauri 导入、超过 1200 行及 IPC 失配，确认 `verify:arch` 与 `verify:ipc` 全部转红拦截 |
| **Phase 1** | 2 × 4 × 2 网页预览矩阵全绿（明暗 × 4 配色 × IDE/Desktop 双模式；历史 2 × 4 × 3 含 Game 已移除）；`NSVisualEffectView` 回执门控、8 类卡片异常回退、`ErrorBoundary` 舱壁单测全过 | 破坏 `data-ol-material` 回执票据、卡片畸形输入保护与 `--ui-zoom` 首帧夹紧，确认对应测试必红。**现状（AC `5a530d00` 承接 S `a03db25c`）：已落地 `initLocale()`/`loadMonacoNls()` 与 Monaco 中文包，zh-CN/en-US 仅覆盖通用设置、设置页框架与工作台核心；其他设置页与部分面板仍为中文并如实标注（Phase 1 部分完成；历史 `2e35dbbd` 基线为空桩）** |
| **Phase 2** | 对话流式 SSE + `/v1/stream/resume` 续传、`compact` 轻量请求、记忆与工具卡片端到端打通 | 断流注入、未授权令牌拦截、高频流式渲染隔离压测通过。**现状：部分完成，AC 工具契约 92 = 10 完整 / 17 部分 / 65 缺失（Agent/Plan/Ask 默认静态下发 27/14/0；`task_create`/`task_update` 仍部分，`search_tools` 懒加载未接通 `loadable=0`）；静态业务 IPC 238/556（剩余 318，2 unresolved 排除）；审核时 `tool-parity` 13/92 与 S 的 8/15/69 为历史快照/不同口径** |
| **Phase 3** | Monaco / xterm / Three 懒加载 chunk 隔离验证通过；`ide` / `desktop` 双模式无内存泄漏（`Disposable` 计数归零） | 切换模式/卸载面板后验证订阅与定时器残留为 0。**现状：代码已合入，未真机验收**；W/W2 拆分懒加载面板/设置页签与 ModelDialog 生命周期、AB 修快速模型菜单定位，仅隔离浏览器/组件回归，非真机验收 |
| **Phase 4** | 全量 `npm test`、`cargo test --locked --lib`、`run_offline.sh` 与隔离实包验收全绿；获用户明确授权后切流并归档旧补丁链 | 切流前验证旧轨回滚点可用，切流后验证 `~/Applications/OpenLumind.app` 用户数据与设置零丢失。**现状：2026-12-19 切流后因演示桩已回滚；旧链已退役归档（23 `patch_*.py` / 14 `ol_*.js`）；未重新切流，禁止未经明确指令重装；S/Z/AC 均为本地隔离候选，正式门禁 pending，不能上线** |

## 3. `~/.openlumind/` 联调副本隔离规程

- 涉及桌面联调或实包启动核验时，**严禁直接污染用户日常使用的 `~/.openlumind/`、严禁触碰 `~/.mrdayone/` 或 `~/.lumind`**。
- 联调测试必须通过环境变量或临时 `HOME` / `OPENLUMIND_DATA_DIR` 指向隔离副本目录；若需对比真实配置结构，仅做**只读复制**到临时测试目录后运行。

## 4. 阶段异地备份与无损回退检查单

- **阶段备份（历史授权记录）**：2026-12-18 用户曾明确授权解冻 `dev`、快进合入并推送 `origin/dev`；该次授权不延续到后续轮次。本地 `dev` 与本地跟踪引用 `origin/dev` 同为 `b46392ec`（已含 Phase 4 切流提交 `8a793bd3`、`3f952e9a`），本地跟踪 `origin/feat/frontend-pure-source` 为 `901acaec`；这些只是本地跟踪引用，未联网 `fetch`，不代表远端实时。基线 `feat/frontend-pure-source` @ `2e35dbbd` 未合入 `dev`、未推送；第一批本地整合候选 `audit-S-1797697120` @ `a03db25c`（树 `daab614b…`）、第二批候选 `audit-Z-1797707243` @ `8edf499b`（树 `8d2f8e6b…`）与 AC 整合候选 `audit-AC-1797714276` @ `5a530d00`（树 `5deaebc9…`）为本地隔离分支，未合回 `feat`/`dev`/`main`、未推送、未安装，正式门禁 `pending`，不能上线；`main` 保持冻结不触碰。
- **无损回退**：
  - Phase 0–3 期间旧轨 `prepare_dist.sh` 与 `dist/` 的「双轨隔离」为历史方案；Phase 4-B2 已把旧链归档至 `design/archive/` 退役，旧 `product/app/dist` 不再是回退构建链，当前回退以应用备份 `.bak-*` 与已回滚的正式版为准；
  - 任何重装 `~/Applications/OpenLumind.app` 操作（仅限用户明确授权后）前必须保留 `.bak-*` 回滚点并清理旧 `.app` 构建残留；本组未执行任何重装/打包。

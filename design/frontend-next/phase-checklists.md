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

> **离线门禁环境前提（2026-12-20 第五批 AV63 候选 `b412d6ac`；承接 AS63/AU `24534679`、AT `264ec501`，经第三至第四批 AP `68607622`（历史快照）与第二批 AC `5a530d00`、第一批 S `a03db25c`；基线 `2e35dbbd`）**：旧 `product/app/dist` 已被 `run_offline.sh` 静态忽略。AZ 本树在 AV63 最终代码独立实跑两态（隔离 `HOME`/`TMPDIR`，临时路径不含 `.venv`，干净无 dist / 本组临时占位 dist 后移除）：**105 文件、Python 1061/1061 + Node 19 = 1080/1080、rc=0 ALL GREEN**（下限 105/1080）；`test_runtime.py` 7/7（`next 1/1`、`historical-archive 5/5`、`legacy-runtime 1/1`，**历史/旧运行时子套件不计 Next 能力**），`test_protocol_real.py` 真实上游跳过；定向回归 10 文件 167/167；静态业务 IPC 238/556（剩余 318，2 unresolved 排除，相对 AP 0 变化）；工具契约 92 = 15 完整/17 部分/60 缺失（无宿主 Agent 30 / 有宿主 31、Plan 17、Ask 0，`loadable=0`；`read_skill`/`task_update` 完整，`task_create` 仅缺 `scope`，**P0-3 未销账**）；正式门禁 `pending` rc=6；本次未重跑全量 `npm test`/`verify:next`（前端产品未变）。AV63 外部回报（任务输入，与 AZ 实跑分列、不累计）：工单全量 5050 中 5048 通过/0 失败/2 跳过（`dist-src`、A-track 资源）、并集 219/219、负责人独立最终导出十一文件含 task 206/206（与并集重叠不得加总）；此前离线临时路径含 `.venv` 1078/1080，换路径后 1080/1080。AP 交付回报（原 worktree 已回收，不宣称能查原日志，非 AZ 实跑，历史快照）：前端 5020 项 5017/0/3、两态离线各 105 文件 / 1080 断言、Rust server 1173/2、`src-tauri --lib` 1015/27、`automation-framework` 95/13、Web 预览通过、旧 AJ 三项已通过；负责人独立抽验 AP 原树 AO63/AL/AM/project-lint 共 59 过（含真实 eslint）。历史第二批 AC 与第一批 S 及 F 组 `2e35dbbd` 审核基线（干净无旧 dist 104 文件 1070/1070；旧 dist 135 文件 1093/1102 rc=1；模拟无 dist 104 文件 1072/1072）保留为历史快照，不可写成候选现状；候选均未合回/未推送/未安装，不能上线。

## 2. 分阶段准出标准与变异验证

| 阶段 | 准出硬门禁 | 变异验证（Mutation Check）要求 |
| :--- | :--- | :--- |
| **Phase 0** | `verify:next` 全绿；`GatewayClient`、`EventBus`、`Registry`、`Disposable`、`firstFrame` 单测全过 | 故意破坏分层导入、跨 feature 导入、循环依赖、白名单外 Tauri 导入、超过 1200 行及 IPC 失配，确认 `verify:arch` 与 `verify:ipc` 全部转红拦截 |
| **Phase 1** | 2 × 4 × 2 网页预览矩阵全绿（明暗 × 4 配色 × IDE/Desktop 双模式；历史 2 × 4 × 3 含 Game 已移除）；`NSVisualEffectView` 回执门控、8 类卡片异常回退、`ErrorBoundary` 舱壁单测全过 | 破坏 `data-ol-material` 回执票据、卡片畸形输入保护与 `--ui-zoom` 首帧夹紧，确认对应测试必红。**现状（AV63 `b412d6ac` 承接 AS63/AU、AT、AP 与 AC/S）：已落地 `initLocale()`/`loadMonacoNls()` 与 Monaco 中文包，zh-CN/en-US 仅覆盖通用设置、设置页框架与工作台核心；其他设置页与部分面板仍为中文并如实标注（Phase 1 部分完成；历史 `2e35dbbd` 基线为空桩）** |
| **Phase 2** | 对话流式 SSE + `/v1/stream/resume` 续传、`compact` 轻量请求、记忆与工具卡片端到端打通 | 断流注入、未授权令牌拦截、高频流式渲染隔离压测通过。**现状：部分完成，AV63 工具契约 92 = 15 完整 / 17 部分 / 60 缺失（无宿主 Agent 30 / 有宿主 31、Plan 17、Ask 0；`read_skill`/`task_update` 升为完整，`ask_user`/`knowledge_search`/`task_create` 等 17 项仍部分，`task_create` 仅缺 `scope`，`search_tools` 懒加载未接通 `loadable=0`）；静态业务 IPC 238/556（剩余 318，2 unresolved 排除，相对 AP 0 变化）；历史 AP 13/19/60 与 `tool-parity` 13/92、S 8/15/69、AC 10/17/65 为历史快照/不同口径；P0-3 未销账** |
| **Phase 3** | Monaco / xterm / Three 懒加载 chunk 隔离验证通过；`ide` / `desktop` 双模式无内存泄漏（`Disposable` 计数归零） | 切换模式/卸载面板后验证订阅与定时器残留为 0。**现状：代码已合入，未真机验收**；W/W2 拆分懒加载面板/设置页签与 ModelDialog 生命周期、AB 修快速模型菜单定位，仅隔离浏览器/组件回归，非真机验收 |
| **Phase 4** | 全量 `npm test`、`cargo test --locked --lib`、`run_offline.sh` 与隔离实包验收全绿；获用户明确授权后切流并归档旧补丁链 | 切流前验证旧轨回滚点可用，切流后验证 `~/Applications/OpenLumind.app` 用户数据与设置零丢失。**现状：2026-12-19 切流后因演示桩已回滚；旧链已退役归档（23 `patch_*.py` / 14 `ol_*.js`）；未重新切流，禁止未经明确指令重装；S/Z/AC/AD/AH/AO63/AP/AS63/AU/AT/AV63 均为本地隔离候选，正式门禁 pending，不能上线** |

## 3. `~/.openlumind/` 联调副本隔离规程

- 涉及桌面联调或实包启动核验时，**严禁直接污染用户日常使用的 `~/.openlumind/`、严禁触碰 `~/.mrdayone/` 或 `~/.lumind`**。
- 联调测试必须通过环境变量或临时 `HOME` / `OPENLUMIND_DATA_DIR` 指向隔离副本目录；若需对比真实配置结构，仅做**只读复制**到临时测试目录后运行。

## 4. 阶段异地备份与无损回退检查单

- **阶段备份（历史授权记录）**：2026-12-18 用户曾明确授权解冻 `dev`、快进合入并推送 `origin/dev`；该次授权不延续到后续轮次。本地 `dev` 与本地跟踪引用 `origin/dev` 同为 `b46392ec`（已含 Phase 4 切流提交 `8a793bd3`、`3f952e9a`），本地跟踪 `origin/feat/frontend-pure-source` 为 `901acaec`；这些只是本地跟踪引用，未联网 `fetch`，不代表远端实时。基线 `feat/frontend-pure-source` @ `2e35dbbd` 未合入 `dev`、未推送；第一批 S `a03db25c`（树 `daab614b…`）、第二批 Z `8edf499b`（树 `8d2f8e6b…`）、AC `5a530d00`（树 `5deaebc9…`）、AD `7ecc22c6`、第三批 AH `5a603f9c`、第四批 AO63 `c1a7dee2`、AP `68607622`（树 `07515ea3…`）、AS63/AU `24534679`、AT `264ec501` 与 AV63 `b412d6ac`（树 `e1076ee4…`）为本地隔离分支，未合回 `feat`/`dev`/`main`、未推送、未安装，正式门禁 `pending`，不能上线；`main` 保持冻结不触碰。
- **无损回退**：
  - Phase 0–3 期间旧轨 `prepare_dist.sh` 与 `dist/` 的「双轨隔离」为历史方案；Phase 4-B2 已把旧链归档至 `design/archive/` 退役，旧 `product/app/dist` 不再是回退构建链，当前回退以应用备份 `.bak-*` 与已回滚的正式版为准；
  - 任何重装 `~/Applications/OpenLumind.app` 操作（仅限用户明确授权后）前必须保留 `.bak-*` 回滚点并清理旧 `.app` 构建残留；本组未执行任何重装/打包。

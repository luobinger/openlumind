---
status: draft
verified_at: 2026-12-24
source_of_truth: design/status/current.json
---

# R07 四项 P0 复验与下一阶段计划

**本文记录早期专项。** 后续已修复超过 5 MB 的截图基准读取与跨根硬链接问题，完成大图保存、覆盖和 Linux 虚拟机沙箱专项。下表状态仅适用于各自候选。项目已暂时封存（2026-12-25），总览见 [ARCHIVE.md](../../ARCHIVE.md)，当前缺口及复工顺序见[交接看板](../status/HANDOFF.md)与[验收书](r07-r08-development-and-acceptance.md)。

## 1. 本轮完成范围

工作树基于 `999de6d4`，含未提交代码。此前 R06 双布局证据属于 `e9c255c1`。修复前候选 `parity-20261224-r07-620b4294` 共 16 组，6 通过、9 失败、1 阻塞。下表只记录新候选的四个专项，不能与旧结果相加，也不能推算剩余失败数。

| 专项 | 操作与实测 | 本地证据入口 |
|---|---|---|
| 默认会话落盘 | 空会话列表直接从面板启动，无需先发消息或新建会话。首跑从 0 变为 1，四步完成，未出现 `SESSION_NOT_SAVED` | `first-unsaved/`、`panel1/` |
| 双入口文件证据 | 同一流程读样本、写计数、读回、汇总。面板首跑、同会话复跑、复原样本后 Agent 各执行一次。声明 3 个目标，实际变化 2/1/2。dispatch.log 为 x/xx/x，count.txt 同内容覆盖未重复计变更，same.txt 始终不变 | `p0-dual.yaml`、`panel1/`、`panel2/`、`agent/` |
| 运行与 journal 对账 | 同会话代次 1/2/3，三个独立 `wf_` 标识。审批、界面、数据库及步骤操作摘要逐轮相符。每轮 begin → intent → receipt → finish，终态 terminal/success，agent_steps 只记副作用步骤 | `verified.json`、`agent/journal/` |
| 强杀及冷启动核查 | 分别在写入前后强杀隔离应用主进程。0.3、1、3、16 秒采样未发现残留组成员或延迟写入。冷启动进入 RESULT_UNKNOWN，换会话也不能重复写入。两种核查结论均需二次确认 | `before-kill/`、`before-cold/`、`before-reviewed/`、`blocked/`、`reviewed/`、`manual-retry/` |

核实已生效记录 `verified_applied`，changeRev 为 1。核实未生效记录 `not_applied`，changeRev 为 0。两者都以 `terminal/incomplete` 和 `USER_REVIEWED` 收束。已写入分支验证了显式新运行及再次重启无重放。缺回执或证据不足仍应保留未知状态。

**审批判据**　本样本两入口均出现 workflow 和 read-seed 审批，读回的 out/count.txt 已在顶层目标中。后续按授权覆盖范围逐项判断，不能写死弹窗次数。Agent 核对 changedFiles 和 mutatedPaths，面板核对摘要，最终比对磁盘与回执。

**证据边界**　macOS 27.3 arm64，独立 HOME，按 PID 通过辅助功能操作原生窗口，Agent 使用本机 3425 的 auto/deepseek-v4.1-flash。核查流程已实际操作，真人能否看懂、能否独立完成仍待签收。Linux 未测。

本地目录为 `product/app/target-next/parity-20261224-p0-00f4ef2d/evidence/`，从 REPORT.md、verified.json 和 evidence-manifest.json 复核。清单覆盖 292 份文件，含 29 张 PNG。构建时 4,820 文件清单与证据清单的 SHA-256 见[机器记录](../status/current.json)的 working_tree_2026_12_24.p0_candidate。目录不随 Git 分发，后续文档或代码改动不能沿用该摘要标识新包。

## 2. 下一阶段工单与验收顺序（建议）

### 第一批 · P0 · A1 未决阻断与审批失效

1. **先修误报（源码与单测已完成，待新隔离候选实机复验）。** [Rust 日志层](../../product/app/src-tauri/src/agent_runtime/journal.rs)返回 `PENDING_CONFLICT`，[前端解析](../../product/app/src-next/features/workflow/workflowJournal.ts)的 `resolveWorkflowJournalRpcCode` 已收敛为白名单并识别裸码与 IPC 包装错误，移除任意大写裸码拼接。已补裸码、带 IPC 前缀、存储不可用和未知错误四类测试与 `begin`/`intent` 冲突反查原运行标识。冲突展示 `WORKFLOW_JOURNAL_PENDING_CONFLICT`、原运行标识与「打开工作流核查」入口，真实存储故障单独说明并禁止执行。
2. **将检查提前到双入口顶层审批前（源码与单测已完成，待新隔离候选实机复验）。** 已通过 `checkWorkflowWorkspacePending` 与 `workflowRuntimeWiring.checkPendingConflict` 接入面板和 Agent 两个入口的审批前及 `beforeDispatch` 分发前复核；Rust `reconcile_step` 已补充 `closeAfterReview && !confirmed` 拒绝守卫。单测与 3/3 变异验证覆盖同项目原会话、新会话、不同项目隔离、等待期并发冲突、写锁 `PENDING_CONFLICT`、核查未完成/缺二次确认继续阻断；实机复验仍待重建签名隔离候选后完成。
3. **覆盖过期审批（源码与单测已完成，待新隔离候选实机复验）。** 用户已确认产品语义：**磁盘 YAML 修改或删除即作废旧确认与内存快照并提示重新加载，未批准的新内容不得执行**。已在 [workflowLoader.ts](../../product/app/src-next/features/workflow/workflowLoader.ts) 新增 `verifyWorkflowSourceFile`，并在 [workflowApproval.ts](../../product/app/src-next/app/workflowApproval.ts) 的审批前预检与 `beforeDispatch` 分发前（登记运行级授权前）双点校验磁盘 YAML 与内存草稿；[workflowRunRegistry.ts](../../product/app/src-next/app/workflowRunRegistry.ts) 新增 `trackPreparation` 随切项目/切会话自动中止等待中的审批弹窗；[WorkflowPanel.tsx](../../product/app/src-next/features/workflow/WorkflowPanel.tsx) 展示 `WORKFLOW_SOURCE_CHANGED` 与「重新加载」按钮并用 `runGenerationRef` 隔离旧轮回调。单测与 3/3 变异验证已覆盖修改、删除、草稿变更、切项目、切会话、收紧模式/策略、关闭 `agentTeam`、TTL 过期、取消与重复批准。实机复验仍待重建签名隔离候选后完成。
4. **回归退出条件。** 面板与 Agent 各跑批准、拒绝、冲突、恢复四条路径。重复第 1 节全部专项，补缺失回执、重复确认、并发启动及核查后再次冷启动。每轮提交审批树、运行标识、事件序列、前后文件摘要和进程采样，任何自动重放或重复写入均阻断下一候选。

### 第二批 · P0 · A2、取消与真人审批

| 工作项 | 最少覆盖 | 通过标准 | 当前进展 |
|---|---|---|---|
| A2 七动作 | save/list/show/run/run_all/baseline/remove，跨项目、重名、空批次、全跳过、混合批次、失败后清理 | 存取隔离，覆盖和删除有授权。统计与磁盘逐例一致，保留首个失败步骤，清理失败显示残留路径，不能报已清理 | 🟡 **新候选 `p0b2-188709eb` 实机部分通过（6 动作 + 跨项目隔离通过；`baseline` 暴露 Retina 大图 > 5 MB 缺陷）**：`testFlowStore` 回读校验与 `readBaseline` 经编辑器 `read_text_file`（5 MB 上限），10 MB 截屏已落盘却报 `TEST_FLOW_STORAGE_ERROR`（假失败且阻断后续比对/覆盖），待修复重验 |
| 取消与恢复 | 审批中、创建临时目录后、命令运行中、已写入未收到回执时取消，再重启 | 未派发零写入，在途无孤儿及迟写，证据不足进入核查。界面、日志、实际文件一致，旧回调不得覆盖新轮 | ✅ **新候选 `p0b2-188709eb` 实机通过**：Workflow 审批 Esc 拒（零写入，`runs 6→6`）、Workflow 运行中取消（`alive_counts=[0,0,0,0]`、`late/after` 无、`RESULT_UNKNOWN` + 核查入口）、`test_flow` 审批拒、慢 shell 取消（`TEST_FLOW_CANCELLED`、`0/2 通过，1 未运行，1 取消；临时目录已清理`、`residual_tmp_dirs=[]`） |
| 真人审批 | 两入口分别辨认发起方、本次授权范围、读写路径、完整命令、实际沙箱和网络权限。键盘执行拒绝、Esc、返回核查 | 面板不误标 Agent，长命令可完整查看，焦点可返回。体验者能独立解释授权和中断后果并完成拒绝与核查，记录逐项结论及失败截图 | 🟡 **新候选 `p0b2-188709eb` 客观取证完成，待真人签收**：四类发起方 AX 快照准确区分（面板顶层+二次步骤及 `test_flow` 均不含 Agent），初始焦点落「拒绝 (Esc)」，长命令折叠/展开切换「收起」，真实 Esc 关闭零写入（`AXPress`/点击触发后落回 `AXWebArea`，待真人以 `Tab+Enter` 验收）。详见 `product/app/target-next/parity-20261224-p0b2-188709eb/evidence/REPORT.md` |
| Linux 实机（可并行准备） | 记录发行版、内核、bwrap 版本。验证允许写、越界写、断网、启动器缺失或不可信、预存跨根硬链接、强杀与冷启动 | 允许项按预期生效，禁止项无外部变化，隔离失败不得静默降级。保留退出码、文件摘要和进程证据。无环境记阻塞，硬链接仍能越界则记失败 | ⏳ 待执行 |

## 3. 新签名隔离候选 `parity-20261224-p0b2-188709eb` 实机复验摘要（2026-12-24）

- **候选与签名**：`product/app/target-next/parity-20261224-p0b2-188709eb/OpenLumind Next.app`（基于 `HEAD=999de6d4`、`tree_files=4825`、`tree_sha256=188709eb…`、`diff_sha256=65912881…`），`Authority=Lumind Local Signing`、`codesign --verify --deep --strict` 通过；独立性扫描 `phase=source` / `phase=bundle`（显式传入复用 `dd9d03252a2fb245/out/tauri-codegen-assets`）均为 PASS / 0 blocking；证据清单 `510` 份（69.5 MB）`evidence_manifest.py --verify` 通过（`manifest_sha256=04b8b6c1…`）；停机后端口 `18787/13037/18630` 释放，真实 HOME 仅生成系统文件面板偏好 `ai.openlumind.next.plist` 并已备份恢复（`home-restored.json` 全部洁净）。
- **结论汇总**：原四项 P0 专项回归 **PASS**、P0-1 **PASS**、P0-2 **PASS**、P0-3 **PASS**（改写 A→B/删 YAML 均拦截 `WORKFLOW_SOURCE_CHANGED` 且零写入，切会话受模态框隔离无绕过）、P0-4 **部分通过（`baseline > 5 MB` 缺陷）**、P0-5 **PASS**、P0-6 **客观取证完成，真人签收待 lumind 确认**、P0-7 **待执行**。
- **附带观察**：① `build_next_app.sh` 两处脚本小瑕疵（`ROOT` 的 `pwd` 未带 `-P`；增量复用 `tauri-codegen-assets` 时 `newest >= BUILD_START_MS` 漏传 `--codegen-assets-dir`）；② 冷启动打开项目或切会话后 `WorkflowPanel` 需点一次「刷新」才加载 YAML 列表；③ `01-initial-collapsed.png` 目标路径下方多出一行 `-` 占位符。
- **证据入口**：`product/app/target-next/parity-20261224-p0b2-188709eb/evidence/REPORT.md` 与 `verified.json`。

### 后续集成与放行条件

- 首批同步准备 N1、N2 的窗口与原生交互样本。按[原排期](r07-r08-development-and-acceptance.md)继续 A3–A4、N1–N8、B1–B6，逐项记录完成、失败、阻塞或未执行。范围变更单独确认。
- 重建签名隔离候选，记录源码清单、包与侧车摘要、签名及两类扫描。复跑旧 16 组，保留原编号并单列新增用例。更换候选重新取证，禁止跨包拼接通过结果。
- R08 使用同一候选完成 S01–S18 的外观、交互、实际效果三列对照，每格附同场景图片或运行证据。真人签收、环境阻塞、未决范围及风险分别列明。正式放行需用户另行确认。

## 4. 开发回归与交付

修改前补失败用例，修复后先跑对应测试。候选构建前在仓库根目录执行以下检查，记录版本、退出码、跳过和忽略项。

```sh
(cd product/app && npm test && npm run verify:next && npm run build:next)
(cd product/app/src-tauri && cargo test --locked --lib)
(cd product/app/automation-framework && cargo test --locked --lib)
bash product/recon/run_offline.sh
git diff --check
```

每个用例记录候选、平台、入口、会话和运行 ID、前置状态、操作、期望、实测、证据相对路径、判定及复测结果。日志只保留必要字段，凭据和私人路径脱敏。同步[交接看板](../status/HANDOFF.md)与机器记录。正式门禁保持 pending，不覆盖已装应用。

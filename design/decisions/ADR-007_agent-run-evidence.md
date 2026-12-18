---
status: active
verified_at: 2026-12-14
source_of_truth: product/release/frontend/agent/runtime.js
---

# ADR-007：Agent 运行证据、取消与中断恢复

本文记录 2026-12-13 候选分支 `feat/skills-delivery-bundle` 的源码决策，不代表已安装版本。

## 背景与取舍

测试通过后又改了文件，原报告就不能证明当前版本通过。写入后若进程在回执落盘前退出，聊天记录也无法说明文件是否已经改变。仅靠模型总结或任务勾选会误判完成，重开后自动重试还可能重复写入。

候选分支将两个问题分开处理。前端按本次运行的修订判定证据是否有效，桌面端持久化操作意图和回执，供中断后核对。代价是存档不可用时要暂停受跟踪的操作，结果未知时需要人工核对。

## 决策

1. **验收绑定检查启动时的修订。** [回执解析](../../product/release/frontend/agent/evidence.js)区分明确失败、证据不足和通过。退出码为零仍须有有效测试结果或已核验的构建产物。零用例、全跳过不能证明通过。[证据账本](../../product/release/frontend/agent/decision.js)按工作目录与命令匹配检查，同一检查晚到的旧结果不能覆盖较新结果。无变更且无必检项时可判为 `not_required`，保留原生验收决定。
2. **变更后重验。** [运行控制器](../../product/release/frontend/agent/runtime.js)将已观察到的改动和委派报告中的变更计入修订。检查期间或之后发生变更，旧结果失效，本轮依赖它完成的任务可退回进行中。文件回退产生改动且回执带 `recheckRequired` 时，原检查成为必检项。即使用户没指定命令，也要在原目录重跑同一命令，其他目录的通过记录不能替代。

   记入日记不等于计入修订（2026-12-13 按第三方复核补充）。提交、推送、`gh` 写操作、保留工作树的退出和存技能照旧先记意图再收回执，但副作用不落在被检查的内容上：提交和推送只动 `.git` 与远端，`gh` 只动 GitHub，退出只切回原目录，技能写进用户目录的技能库（2026-12-13 用户确认 `save_skill` 归入只记日记）。[回执解析](../../product/release/frontend/agent/evidence.js)的 `keepsEvidence` 把它们排除在“回执没说没改就是改了”的推定之外。正式包只有文件类执行器的回执带 `mutated`，不拆开时，“改完 → 测试通过 → 提交”每次都要多跑一轮，“测试 → 退出工作树”会判未完成。回执明说 `mutated:true` 的仍计入修订；拉取、暂存、切换分支、合并基础分支、进入或删除工作树也照旧计入。丢失回执的写入仍进入 `reconcile`，不因这条放宽。
3. **先记意图，再执行并收回执。** 启用运行记录后，[前端日记](../../product/release/frontend/agent/journal.js)为受跟踪的写操作、命令和工作流按句柄串行提交事件。工具执行在事务外进行。[桌面端](../../product/app/src-tauri/src/agent_runtime/mod.rs)核对已保存会话和项目根目录，[日记事务](../../product/app/src-tauri/src/agent_runtime/journal.rs)校验持有者、运行代次和事件序号。重复意图不授权再次执行。事件明细保留步骤摘要、执行与变更标记、验证状态和原因码，不记录命令或路径原文。
4. **双持久化真相源分工。** [验收账本](../../product/release/frontend/agent/decision.js)与桌面端 [agent_runtime](../../product/app/src-tauri/src/agent_runtime/mod.rs) 运行日记共同作为任务完成态与验收裁决的唯一真相源；`conversation_checklist_steps` 仅承担 UI 步骤清单展示与用户手动覆盖视图，不反向替代或覆盖运行期验收裁决。运行期间用户插话变更任务范围或新增必检项时，须同步递增 `goalRev` 并合并更新验收账本。

## 取消与恢复边界

| 情况 | 处理 |
| :--- | :--- |
| 用户取消 | 停止派发新意图，允许已发出的操作交回回执。仍有未决步骤时进入 `cancelling`，收齐确定结果后才进入 `cancelled`。取消不撤销已发生的写入。 |
| 已尝试操作，副作用未知 | 回执标明 `RESULT_UNKNOWN` 或缺少变更判断时进入 `reconcile`。中断后仅留下意图的步骤也会阻止新运行，不能据此推断未执行。 |
| 重开会话 | `recover` 只读快照，不重放工具。原窗口在进程重启后，或同一持有者已进入 `reconcile` 且无在途意图时，才可获得放弃资格。交互式 Agent 经用户确认并复核快照后将旧运行记为 `incomplete`，继续工作需重新发起。 |

## 迁移边界

[正式前端补丁](../../design/archive/legacy-frontend-patch/patches/patch_context_wave3.py)保留 `__olWave3LegacyRun`，通过[上下文宿主](../../design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js)接入工具执行、任务验收、取消和收尾判断。原生验收的拒绝仍然有效。旧循环仍驱动模型轮次，处理自动续跑、等待作业和原生 Stop，随后才调用 `beforeStop`。新裁决返回 `continue` 时，仍由旧循环检查能否继续并发起下一轮。

[宿主](../../design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js)在准备发送时固定驱动，每轮准备完成后只允许一次进入，重复进入在加载策略前返回 `RUN_CONFLICT`。新一轮另建记录。原会话失效后，迟到的旧回复不得复位新一轮的按钮。任务状态由旧入口提交，宿主复核地图结果和修订，[运行时](../../product/release/frontend/agent/runtime.js)维护验证状态，写入后撤回过期完成。

仅隔离测试页注入[受限适配器](../../product/recon/agent_runtime/round_adapter.js)。独立循环归并模型事件，整批校验后调度工具。宿主负责事件、回执和摘要。授权前拦截返回 `attempted=false` 和拒绝原因。已尝试写入却缺失有效回执时，运行时在提交回执前标记 `RESULT_UNKNOWN`，由 Rust 日记保留待核对步骤。正常后台命令通过退出通知回报。取消后断流按停止处理，正常运行时的断流继续报错。

[新旧对照](../../product/recon/agent_runtime/batch_ui.py)分别在不同页面和临时项目执行，禁止出错后切到另一驱动重放。按[迁移工单 A14](../architecture/agent-runtime/tickets/A14.md)逐项切换职责，回退仅影响后续新运行。生产入口仍使用原循环。

## 回归入口

- [运行证据与验收测试](../../product/app/test/agent-runtime-evidence.test.mjs)和[文件回退测试](../../product/recon/agent_runtime/rollback.mjs)覆盖修订、回退与重验边界，包括只记日记、不作废证据的写入。
- [桌面端运行日记测试](../../product/app/src-tauri/src/agent_runtime/tests.rs)用于核对取消、中断恢复和旧句柄拒绝。

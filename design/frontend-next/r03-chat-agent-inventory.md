---
status: active
verified_at: 2026-12-23
source_of_truth: product/app/src-next/
---

# R03 对话与智能体清点与验收表

本清单按 [原 APP 全界面复刻方案与执行交接](original-app-parity.md) 第 3、6 节执行，对照 `main` `6dc2a70e` 的三份静态参照脚本，逐模块核查 `product/app/src-next/` 对话、会话存储、媒体压缩、上下文生命周期、工具执行循环、审批防骚扰与 Plan/Ask 执行链路，并登记 S04 / S05 / S08 与双布局六格验收状态。

> **基准与边界**：
> - 静态参照锁定本机 `main` `6dc2a70e8ca07cc82ccf044cbe9f8b25e1e6aa42`（`ol_chat_storage.js`、`ol_chat_media.js`、`ol_context_wave3.js`）。
> - 本机 `~/Applications/` 与 `/Applications/` 未检出日常正式版 `OpenLumind.app`（`83258131…`），缺失成对原版截图，因此**全部「外观」列统一标注「未执行」**，不得宣称像素级一致。
> - 本轮**不重编隔离包或安装包**；现有留存隔离包仍为 `ffa4e6e8`（源自 `eb64ae5e`）。

---

## 一、三份原版静态参照与 Next 架构对照表

| 原版参照（`6dc2a70e`） | 行数 | 原版职责 | Next 对应落点 | 差异与处理结论 | 外观 |
| --- | ---: | --- | --- | --- | --- |
| `ol_chat_storage.js` | 155 | 拦截 `Storage.prototype.setItem`，对 `michael-ide.chat-sessions(.closed)` 遇 `QuotaExceededError` 时分级裁剪大图与缓存字段，规避 5 MiB `localStorage` 溢出 | `features/sessions/sessionsStore.ts` + `app/chatOrchestratorHelpers.ts`（Rust `conversation_store` / `stream_draft`） | **架构差异（已登记）**：Next 全量走 SQLite 主存档（`conversations.sqlite3`），不再写 `localStorage` 会话应急镜像，天然规避 5 MiB 配额溢出与正文中段裁剪 | 未执行 |
| `ol_chat_media.js` | 91 | `MutationObserver` 监听已渲染 `<img>`，超 320 KB / 1600px 时经 Canvas 垫白底转 JPEG（0.72）降体积，避免爆草稿 | `features/chat/ui/attachments.ts` | Next 在**入队压缩阶段**用 `compressImageDataUrl` 按 `1280px` / `512 KB` 与批量 `1.5 MB` 预算压缩；**本轮补齐两处 `ctx.fillStyle = "#ffffff"; ctx.fillRect(...)` 垫白底**，防止透明 PNG 截图转 JPEG 变黑 | 未执行 |
| `ol_context_wave3.js` | 293 | `contextHeaders`、`publicConfig`、`flags`、`refreshRea`、`skillAllowed`、`prepare`（短句/纠正/禁召回）、`SessionStart`/`UserPromptSubmit`/`PreToolUse`/`PostToolUse`/`Stop`、`automaticFactory`、`productBlock` | `features/context/wave3Host.ts` + `defaultWave3Deps.ts` + `autoHandoff.ts` | 已完整迁入纯 TS `Wave3ContextHost`，并叠加宿主显式 `false` 覆盖、凭据扫描拦截与 `AbortSignal` / `generation` 防串轮 | 未执行 |

---

## 二、R03 全模块清点矩阵

| 模块 / 能力 | Next 核心源码落点 | 关键行为与约束 | 源码状态 | 差异 / 余项 | 外观 |
| --- | --- | --- | --- | --- | --- |
| 长历史窗口加载与无快照重放 | `features/sessions/sessionsStore.ts`、`features/chat/engine/replayEngine.ts` | SQLite 窗口分页 + 墓碑表过滤 + 多模态数组兼容文本抽取；缺渲染快照时从 `transcriptWindow` 重放 | 已实现 | 缺原版超长历史帧率对照 | 未执行 |
| 会话标签操作（重命名/分叉/关闭/删除） | `features/chat/ui/AssistantHeader.tsx`、`features/sidebar/Sidebar.tsx` | 右键/更多菜单提供重命名、分叉、关闭与删除**内联二次确认**，支持 Esc 与焦点归还 | 已实现 | 缺原版并排截图 | 未执行 |
| 附件与图片多模态 | `features/chat/ui/attachments.ts`、`ChatComposer.tsx` | 拖拽/粘贴/文件选择器，单批 ≤8 个 / ≤1.5 MB，文本截断保护，JPEG 垫白底防黑边（本轮修复） | 已实现 | 待新包复测透明截图粘贴与拖放 | 未执行 |
| Markdown、8 类信息卡、引用与 Callout | `features/chat/markdown/{markdownParser,MarkdownView,CodeBlockCard,codeBlockFold}.ts*`、`features/chat/cards/*` | 零 `dangerouslySetInnerHTML`，流式未闭合围栏防闪烁，长代码折叠与展开意图保留，复制结果态，`blockquote`/GFM Callout 递归解析 | 已实现 | 缺原版长回复逐字基线对照 | 未执行 |
| 输入栏、执行方式、语气与 IME | `features/chat/ui/{ChatComposer,ComposerOptions,ExecutionModeOptions,composerDraft}.ts*` | `Ask`/`Agent`/`Plan` 三档、4 档语气（与 R04 统一）、环形上下文指示与压缩入口、按 `ChatStore` 隔离草稿；**本轮补齐 `ComposerOptions` IME Esc 保护** | 已实现 | 语音输入按钮诚实标禁用「尚未接入」 | 未执行 |
| 阅读滚动位置记忆与搜索高亮跳转 | `features/chat/ui/{chatScrollMemory,ChatStreamView}.ts*` | 按 `ChatStore` 记录 `fromBottom` + `pinned`，IDE/Desktop 切换重建后精确恢复；内容增长不篡改用户上翻意图 | 已实现 | — | 未执行 |
| 流式停止、断流草稿恢复与重试 | `app/chatOrchestrator.ts`、`chatOrchestratorDrafts.ts`、`chatOrchestratorStream.ts` | `turnGeneration` + `AbortScope` 立即作废晚到分片；先清持久化再挂消息；并发恢复幂等；错消息可直接重试 | 已实现 | 缺原版断流恢复录屏对照 | 未执行 |
| Plan 只读模式与确认执行 | `app/chatOrchestratorPlan.ts`、`features/chat/ui/PlanExecutionAction.tsx` | `Plan` 严格白名单拦截写入/命令，`exit_plan_mode` 校验流完整性与唯一方案，确认后才转 `Agent` 执行 | 已实现 | — | 未执行 |
| AskUser 交互提问卡 | `features/chat/ui/AskUserDialog.tsx`、`features/agent/askUserTool.ts` | 不预选不自动提交，关闭/Esc 一律取消，子代理零交互权 | 已实现 | — | 未执行 |
| 工具回执卡与审批弹窗 | `features/chat/ui/{ToolCallCard,ApprovalDialog}.tsx`、`features/agent/receipts.ts` | 中文状态徽章 + 稳定 `data-ol-tool-card` 属性；**本轮区分「用户已拒绝审批」与真实安全门禁拦截，审批弹窗补充常见拦截原因中文说明（不改原 `gateReason` 字段）** | 已实现 | 缺原版弹窗阴影/间距叠图 | 未执行 |
| 工具调用循环与审批拒绝防骚扰 | `features/agent/{toolLoop,toolCallProfile,approvalDenialGuard,approvalPolicy}.ts` | 拆分 `toolCallProfile.ts` 使 `toolLoop.ts` 远低于 1200 行上限；**本轮新增 `approvalDenialGuard.ts`**：带真实路径目标的被拒写操作与被拒命令不再重复弹窗，按**跨轮连续拒绝轮数**（默认 2 轮）封顶并熔断连续全自动拒绝轮 | 已实现 | 同批不同目标仍逐次询问（兼容 `E2` 7/7）、不锁定无路径动态 MCP 工具（兼容 `AW63` 复批）、不缓存批准且放行只读查询；待下次集中打包真机复验 | 未执行 |
| 上下文压缩 | `features/chat/engine/compactionEngine.ts` | `x-ide-aux: compact` 预算计算与重试退避，压缩后保留文件恢复预算 | 已实现 | — | 未执行 |

---

## 三、本轮 R03 已修复缺陷表

| 编号 | 缺陷与复现依据 | 根因 | 修复落点与约束 | 验证 |
| --- | --- | --- | --- | --- |
| R03-FIX-1 | `ffa4e6e8` 真机实测：Desktop Agent 拒绝一次写审批后，模型连续重试 4 次审批才停止 | `toolLoop.ts` 对 `USER_DENIED` 未做单轮目标/命令记忆，也没有连续空转熔断，且回执未明确禁止模型换壳重试 | 拆出 `features/agent/toolCallProfile.ts`（保留 `toAgentToolCall` 与 `delete sanitized.mcpReadOnly` 在 `toolLoop.ts`）；新建 `features/agent/approvalDenialGuard.ts`（`normalizeTargetKey` + `createTurnApprovalDenialGuard`）并接入 `toolLoop.ts` 与 `toolLoopTypes.ts`（按跨轮连续拒绝轮数 `maxUserDenialsPerTurn` 默认 2 轮封顶，仅锁定带真实路径目标的写操作与命令，连续 2 轮全自动拒绝即熔断 `break`）。不缓存批准、不拦截只读、同批不同目标逐次询问（兼容 `E2` 7/7）、不锁定无路径动态 MCP 工具（兼容 `AW63` 复批） | 单测 + 2 项隔离变异转红，待新包复验 |
| R03-FIX-2 | 透明 PNG 截图经 Canvas 转 JPEG 压缩时透明区域会变黑（相对原版 `ol_chat_media.js:27-30` 缺白底填充） | `attachments.ts` 的 `compressImageDataUrl` 两处 `ctx.drawImage(...)` 前未垫 `#ffffff` | 在主尺寸画布与二次 `0.7` 缩放画布 `drawImage` 前均补 `ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h)` | 单测 mock Canvas + 隔离变异转红 |
| R03-FIX-3 | `ComposerOptions.tsx` 按 `Escape` 关闭弹层未检查中文输入法组合态 | `onKeyDown` 仅判断 `open && event.key === "Escape"` | 引入 `isImeComposing` 守卫（`!isImeComposing(event)`） | 源码静态断言通过 |
| R03-FIX-4 | `ToolCallCard` 将 `USER_DENIED` 标为「安全门禁拦截」，`ApprovalDialog` 直接显示英文原因码 | 展示层未区分人工拒绝与门禁硬拦截，也未提供原因码中文映射 | `ToolCallCard.tsx` 对 `USER_DENIED` 显示「用户已拒绝审批：」；`ApprovalDialog.tsx` 新增 `formatApprovalGateReason`（仅展示映射，不修改 `request.gateReason` 数据字段） | SSR/纯函数单测通过 |

---

## 四、S04 / S05 / S08 与双布局六格验收记录表

> 判定枚举仅使用「通过、失败、环境阻塞、未执行」。**缺失日常正式版原图，全部「外观」列保持「未执行」。**

| 场景 | 版本与检查方式 | 原版预期（静态参照） | Next 当前结果与证据 | 外观 | 交互 | 实效 | 负责人 / 余项 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S04 阅读 | 源码 + `next-ui-phase2.test.mjs` + 前序 `ffa4e6e8` 冒烟 | 长回复含表格/代码/引用/工具卡，上翻不回拉、折叠复制稳定 | `MarkdownView` / `CodeBlockCard` / `chatScrollMemory` 均已实现，卡片零闪烁与复制状态齐全；`USER_DENIED` 卡片语义已区分 | 未执行 | 通过（单测/SSR） | 部分通过（待新包实测） | R03 / 缺原版成对图 |
| S05 输入栏 | 源码 + `chat-attachments.test.mjs` + `next-r03-chat-agent-parity.test.mjs` | IME 组合 Enter/Esc 不误发不误关，附件透明截图不黑底 | `ChatComposer`、`MessageBubble` 与 `ComposerOptions` 均已接入 `isImeComposing`；`attachments.ts` 补齐 JPEG 垫白底 | 未执行 | 通过（单测） | 通过（单测，待新包实测） | R03 / 语音输入诚实禁用 |
| S08 智能体 | `next-r03-chat-agent-parity.test.mjs` + 审批/回环全套单测 + 前序 `ffa4e6e8` 实测 | Plan 只读、拒绝零副作用且不反复骚扰弹窗、批准后单次执行、重启零重放 | `ffa4e6e8` 已验双布局六格（Ask/Plan/Agent 3/3）及冷重启零重放；`R03-FIX-1` 已在源码根治同轮拒绝重试 4 次弹窗问题并保留 `AW63`/`ask` 兼容 | 未执行 | 通过（单测+变异，待新包复验） | 通过（单测+前序 `ffa4e6e8`，待新包复验） | R03 / 待下次集中打包真机复验拒绝链路 |

| 布局 | Ask | Plan | Agent |
| --- | --- | --- | --- |
| 对话 Desktop | 前序 `ffa4e6e8` 通过（只读零修改） | 前序 `ffa4e6e8` 通过（只读零写入） | 前序 `ffa4e6e8` 通过（3/3；当时拒绝后重试 4 次弹窗，源码已于本轮 R03 根治，待新包复验） |
| 编辑器 IDE | 前序 `ffa4e6e8` 通过（只读零修改） | 前序 `ffa4e6e8` 通过（只读零写入） | 前序 `ffa4e6e8` 通过（独立中文模型 3/3；跨工作区标签残留已于 R02 `2311a802` 修复，待新包复验） |

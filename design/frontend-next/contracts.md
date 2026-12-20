---
status: active
verified_at: 2026-12-20
source_of_truth: product/app/src-next/core/
---

# IPC、网关与存量数据兼容契约

## 1. 556 条 Rust IPC 强类型生成与校验链

纯源码前端禁止手写散落的 `invoke("cmd_name", ...)` 字符串，全部 Tauri 命令受自动生成与双向校验守卫约束：

- **解析与生成**：[`ipc-rust-parser.mjs`](../../product/app/scripts/ipc-rust-parser.mjs) 扫描 `product/app/src-tauri/src/` 下所有 `#[tauri::command]` 签名；[`gen-ipc-contracts.mjs`](../../product/app/scripts/gen-ipc-contracts.mjs) 生成：
  - [`manifest.generated.ts`](../../product/app/src-next/core/ipc/manifest.generated.ts)：覆盖 **77 个 Rust 模块、556 条 IPC 命令**的完整清单与通道描述；
  - [`types.generated.ts`](../../product/app/src-next/core/ipc/types.generated.ts)：命令入参/出参 TypeScript 类型定义。
- **领域封装**：[`core/ipc/domains/`](../../product/app/src-next/core/ipc/domains/) 按业务域（`ai`、`browser`、`conversation`、`delivery`、`git`、`knowledge`、`mcp`、`security`、`system`、`terminal`、`window`、`workspace`）暴露语义化强类型函数，经 [`invoke.ts`](../../product/app/src-next/core/ipc/invoke.ts) 与 [`transport.ts`](../../product/app/src-next/core/ipc/transport.ts) 透传至 Tauri 宿主。
- **双向一致性门禁**：[`verify-ipc-contracts.mjs`](../../product/app/scripts/verify-ipc-contracts.mjs)（`npm run verify:ipc`）在每次校验时比对 Rust 源码与生成清单：Rust 新增/删除/改名命令而未重新生成时直接报错阻断。
- **覆盖口径分列（2026-12-20 第五批 AV63 本地隔离候选 `b412d6ac`，树 `e1076ee4…`，父 `24534679` 与 `264ec501`，合并基 `91a91dbb`；经 AS63/AU `24534679`、AT `264ec501`，基线 `2e35dbbd`；历史 AP `68607622`、AC `5a530d00`、S `a03db25c` 保留为快照；本地隔离候选，未合回/未推送/未安装，正式门禁 `pending`，不能上线）**：`verify:ipc` 的 **556/556** 只证明契约注册与生成清单一致（77 模块、556 wrappers、0 环、0 drift），**不是 556 个业务调用**；AZ 本树独立实跑 `audit-next-ipc.mjs` 静态业务调用 **238/556（42.8%）**，剩余 **318**（`unresolved` 2 处动态转发不计入），相对 AP **0 新增/0 移除**；历史 AP `68607622` 仍为 238/556（较 AD/AH/AO63 0 变化）、第二批 AC `5a530d00` 为 238/556（较 S 234 +4、较基线 231 +7，含 `session_registry_beat`/`session_registry_put`/`session_registry_remove`/`watchdog_beat` 与 `git_stash*`）、第一批 S 为 234/556、审核基线为 231/556，均保留为历史快照；**238/556 不等于运行时、真机或全产品覆盖**。`tool-contract-report.mjs` 现行契约分级 **92 = 完整 15 + 部分 17 + 缺失 60**，静态下发：`interactiveQuestionHost=false` 时 **Agent 30（12 完整 + 18 部分，含 `advisor`）/ Plan 17（7 完整 + 10 部分）/ Ask 0**；`interactiveQuestionHost=true` 时 **Agent 31（12 完整 + 19 部分，增 `ask_user`）/ Plan 17 / Ask 0**；`loadable=0`。`load_guide`、`enter_plan_mode`、`exit_plan_mode`、`read_skill`、`task_update` 为完整项；`ask_user` 为部分项（仅标准 questions + 真实交互宿主 Agent，watch/preview 拒绝，Plan/Ask/子代理无权）；`knowledge_search` 为部分项（仅本地 `POST /api/knowledge/search` 的 `curated`/`official_docs`，无 `real_api` 代码语料腿）；`task_create` 仍部分（`activeForm`/`owner`/`metadata` 已接线，唯一缺口 `scope`，需产品决策，**P0-3 未销账**），`search_tools` 未接通（`loadable=0`）；审核时 `tool-parity` 13/92（14.1%）为不同口径，历史 S 234/556 与 8/15/69、AC 238/556 与 10/17/65、AP 13/19/60 不得与 AV63 15/17/60 混用。完整明细见 [parity-gap-audit.md](parity-gap-audit.md)。

## 2. 8787 本地网关 8 模块解耦客户端

[`core/gateway/`](../../product/app/src-next/core/gateway/) 将原混杂于页面中的 `:8787` 本地网关通信拆分为 8 个职责单一的纯 TypeScript 模块（经 `index.ts` 统一导出）：

| 模块 | 职责说明 |
| :--- | :--- |
| [`types.ts`](../../product/app/src-next/core/gateway/types.ts) | 网关请求/响应、SSE 事件、`GatewayHttpError` 与可选 MSE 适配器接口 |
| [`routes.ts`](../../product/app/src-next/core/gateway/routes.ts) | `DEFAULT_GATEWAY_BASE_URL`（`http://127.0.0.1:8787`）、路由常量 `GATEWAY_ROUTES`、`isLocalUrl` 校验与 URL 拼装 |
| [`headers.ts`](../../product/app/src-next/core/gateway/headers.ts) | 请求头构造（`x-ide-context-window`、`x-ide-aux`、本机鉴权令牌）与 `assertNoRedactedLeak` 脱敏防泄漏检查 |
| [`msePolicy.ts`](../../product/app/src-next/core/gateway/msePolicy.ts) | 依据本机/非本机 URL 与 `MseEnvelopeAdapter` 执行 MSE 信封加密策略 |
| [`promptAssembler.ts`](../../product/app/src-next/core/gateway/promptAssembler.ts) | `buildAssembleRequest`（对话上下文组装）与 `buildAuxCompactRequest`（轻量 `compact` 请求构造，剥离冗余工具与推理键） |
| [`sse.ts`](../../product/app/src-next/core/gateway/sse.ts) | 增量 SSE 行解析与事件反序列化 |
| [`streamResume.ts`](../../product/app/src-next/core/gateway/streamResume.ts) | `/v1/stream/resume` 断流续传执行器与最大重连次数控制（`DEFAULT_MAX_STREAM_RESUMES`） |
| [`client.ts`](../../product/app/src-next/core/gateway/client.ts) | 薄门面 `GatewayClient`，编排上述 7 个纯模块并注入 `fetch` 与 `tokenProvider` |

## 3. 存量数据与 `localStorage` / SQLite 1:1 兼容契约

纯源码前端升级必须对用户已有数据保持零迁移损失：

- **`localStorage` 键名 1:1 兼容**：保留既有全部持久化键名与结构（如首帧缩放键 `michael-ide.ui-zoom`、主题/阅读配色、布局与面板状态），不在无迁移脚本的情况下擅自更名或废弃已有键。
- **SQLite 会话历史与镜像**：通过 Rust IPC `conversation_*` 与 `chat_mirror_*` 命令族读写同一本机 SQLite 数据库与 `chat-mirror-recovery` 加密镜像，确保新旧版本切换后历史会话、消息树与工作区索引完整可读。
- **本机目录边界**：运行态配置与凭据继续沿用 `~/.openlumind/`（遵循 `0600` 凭据库规范 [ADR-003](../decisions/ADR-003_local-credential-vault-over-keychain.md)），严禁触碰 `~/.mrdayone/` 或 `~/.lumind`。

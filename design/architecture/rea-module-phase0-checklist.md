---
status: active
verified_at: 2026-12-06
source_of_truth: product/app/src-tauri/src/mcp.rs
---

# REA 模块集成：阶段 0 兼容性验证清单（Phase 0 Checklist）

> **目的**：在编写任何业务代码之前，以**零源码改动**的方式把 `morluto/rea`（`rea-agents@7.0.0`）与 OpenLumind 当前 [`mcp.rs`](../../product/app/src-tauri/src/mcp.rs) / 混淆发行前端之间最容易踩坑的 9 个协议、进程与锚点假设全部验透，避免编码阶段返工。  
> **适用基线**：OpenLumind `v1.2.0`（以 [`current.json`](../status/current.json) 为准）· 本机 Node `v26.13.0`  
> **硬性纪律**：**P0-1（协议版本协商）、P0-8（子进程树彻底回收）、P0-9（混淆前端补丁锚点核验）为「一票否决（Hard Blocker）」项**；三者任一不通过即触发 No-Go，禁止带着“应该能行”进入阶段 1 编码。  
> **关联文档**：[需求文档 PRD](rea-module-prd.md) · [开发者架构文档](rea-module-dev-guide.md)

---

## 0. 验证前置准备（隔离草稿目录，不污染仓库与常规配置）

1. **准备隔离草稿目录**（遵循工作区草稿目录约定，不默认使用 `/tmp`，测完清理）：
   - 设定显式草稿目录变量 `REA_PHASE0_DIR`（使用当前会话/工作区指定的 scratch 目录，如 `<scratch>/rea-phase0-check`），安装固定版本：`npm install --prefix "$REA_PHASE0_DIR" rea-agents@7.0.0`。
   - 核实真实 `package.json` 中的 `version`、`engines.node` 与入口脚本 `"$REA_PHASE0_DIR/node_modules/rea-agents/scripts/rea.mjs"`（把方案中引用的上游数字变成实测证据）。
2. **准备最小测试样本**（使用本机已有无害只读文件即可）：
   - 原生二进制样本：`/bin/ls` 或系统任意只读 Mach-O（只做静态只读检查）；
   - Web/JS 样本：本地任意静态 HTML/JS 测试文件。
3. **记录当前配置备份**：若需在 OpenLumind 窗口里实测，先备份 `~/.openlumind/mcp.json`（若存在），测完后恢复原状。

---

## 1. 九大核心高风险验证项

### P0-1：【Hard Blocker】MCP `initialize` 协议版本向下协商（单点命门）
- **风险点**：[`mcp.rs`](../../product/app/src-tauri/src/mcp.rs#L27) 仅接受 `["2025-06-18", "2025-03-26", "2024-11-05"]`；REA 文档已提及支持 `2026-07-28`。如果 REA 忽略客户端声明直接回 `2026-07-28`，`check_protocol_version` 会直接拒连。
- **验证动作**：
  - 用最小 JSON-RPC 脚本（或直接通过 OpenLumind MCP 面板）向 `node <rea.mjs> mcp` 发送 `initialize`（`protocolVersion: "2025-06-18"`）。
- **通过标准**：
  - 服务端返回 `result.protocolVersion === "2025-06-18"`（或支持列表内版本），握手耗时 `< 5s`，`stderr` 无异常报错。
- **若失败的应对**：
  - 评估在 `mcp.rs` 增加对新版本协议的兼容（需核对新版本 wire format 差异）或固定锁定兼容的 `rea-agents` 版本。

---

### P0-2：`hot-cold` 初始清单体积 & `full` 模式的上限实测
- **风险点**：[`mcp.rs`](../../product/app/src-tauri/src/mcp.rs#L55-L56) 硬性限制 `MAX_TOOLS_PER_SESSION = 256`、`MAX_TOOL_METADATA_BYTES = 1 MiB`。
- **验证动作**：
  1. 在 `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold` + `REA_MCP_OUTPUT_SCHEMA_PROFILE=off` 下执行 `tools/list`，记录工具数与 JSON 字节数；
  2. 对照测试默认 `full` + `off` 下的工具数与字节数，确认 `hot-cold` 的必要性及连续调用 `discover_tools` 的安全余量。
- **通过标准**：
  - `hot-cold` 初始仅返回 5 个入口工具（`binary_session`、`open_binary`、`close_binary`、`get_evidence_bundle`、`discover_tools`），元信息 `< 50 KB`；
  - 确认是否满足 OpenLumind “小体量 MCP 直接进开局窗口”条件。
- **若失败的应对**：
  - 若单个 `discover_tools` 返回或累计加载后可能逼近 256 个工具 / 1 MiB，需在开发者文档中补充「工具加载计数监控 + 超阈值提示重开会话」机制。

---

### P0-3：`discover_tools` 触发 `notifications/tools/list_changed` 与同轮可见性（核心架构假设）
- **风险点**：前端当前对 `mcp_rediscover` 有 `10s` 冷却地板（`_MCP_REDISCOVER_FLOOR_MS = 10_000`），且通常在轮次开局触发，可能导致**单轮多步工具调用中**新解锁的冷工具不可见或触发 `-32602`。
- **验证动作**：
  1. 连上 `hot-cold` 实例后，调用 `discover_tools` 加载 1 个只读分析工具（如 `inspect_artifact`）；
  2. 观察 stdio 是否立即收到 `notifications/tools/list_changed` 通知；
  3. 紧接着（间隔 `< 2s`）在同一轮对话内让模型直接调用刚加载的工具，再间隔 `< 3s` 二次调用 `discover_tools` 加载另一个工具。
- **通过标准**：
  - 验证 REA 确实发送 `notifications/tools/list_changed`；
  - 明确记录当前未打补丁的 OpenLumind 在同轮内是否会撞冷却或拿不到新工具——**用实测结果确认方案 B 中「补丁 1（同轮即时重发现）」的精确触发点**。
- **若失败的应对**：
  - 若 REA 某路径不发 `list_changed`，则前端补丁在 `discover_tools` 返回成功时**无条件**触发一次 `mcp_rediscover`，不依赖 `mcp_take_changes` 标志位。

---

### P0-4：MCP `ToolAnnotations` 字段完整度（决定安全护栏一能否落地）
- **风险点**：护栏一依赖 `annotations.readOnlyHint`、`destructiveHint`、`openWorldHint` 做自动放行与弹窗确认的分流。如果 `hot-cold` 动态加载出来的工具丢失或未填 `readOnlyHint`，会导致误弹窗或漏拦截。
- **验证动作**：
  - 分别抽检初始 5 工具 + 通过 `discover_tools` 加载出的静态只读工具（如 `inspect_artifact`、`inspect_analysis_view`）+ 外部/变更类工具（如 `browser`、`frida`、`adb` 家族代表工具）的 `tools/list` 元数据。
- **通过标准**：
  - 静态只读类工具稳定带有 `annotations.readOnlyHint: true`；
  - 进程/设备/浏览器变更类工具的 `readOnlyHint` 为 `false` 或未设置（在 fail-closed 策略下必然触发确认弹窗）。
- **若失败的应对**：
  - 若发现部分高危工具错误标成 `readOnlyHint: true`，需在前端审批层维护一份极小的高危工具名前缀强制拦截黑名单（如 `frida_*` / `adb_*` 写操作）作为兜底。

---

### P0-5：`structuredContent` 与大结果分页视图在 OpenLumind 内的真实表现
- **风险点**：REA 成功返回会同时携带 `structuredContent` 与等价文本块，超过预算时返回 `{"summary": ..., "delivery": ...}` 摘要。需要确认 OpenLumind 当前 `mcp_call_full` 转发给模型时不会重复塞两份导致 Token 翻倍，也不会截断关键的 `evidence_id`。
- **验证动作**：
  - 调用 `open_binary` / `inspect_artifact` 检查一个中等大小本地二进制；
  - 检查 [`mcp.rs`](../../product/app/src-tauri/src/mcp.rs#L1897) 实际返回给前端的数据结构，以及最终拼进模型 `tool_result` 的字符长度与可读性。
- **通过标准**：
  - 模型能准确读到 `evidence_id`、`normalized_result` 和分页指引，不出现“文本 + structuredContent 双倍重复塞入上下文”的问题。
- **若失败的应对**：
  - 若 `mcp_call` 把 `content` 和 `structuredContent` 原样双份拼接进 prompt，需在前端格式化层去重（优先保留单份紧凑文本或 `structuredContent`）。

---

### P0-6：慢操作超时、用户取消（`notifications/cancelled`）与会话保活
- **风险点**：[`mcp.rs`](../../product/app/src-tauri/src/mcp.rs#L126) 有 `MAX_CONSECUTIVE_TIMEOUTS = 3` 熔断；同时需要确认用户在对话中点「停止」时，取消请求不会把整个 REA 会话（及里面的 retained evidence）一起杀掉。
- **验证动作**：
  1. 触发一次较耗时的分析调用，运行中点击停止触发 `mcp_cancel`；
  2. 紧接着再发起一次轻量 `binary_session` 查询。
- **通过标准**：
  - 停止后 `<= 1s` 解除等待；
  - 紧随其后的 `binary_session` 在**同一进程**上正常返回，已有会话状态未丢失。
- **若失败的应对**：
  - 若 REA 对 `notifications/cancelled` 响应慢导致锁占用，在文档与 UI 中明确给出“取消中 / 重置会话”操作提示。

---

### P0-7：`rea doctor` 命令行契约与外部引擎探测耗时
- **风险点**：环境体检 UI 需要稳定读取 Node、REA 与外部引擎（Ghidra/Hopper/IDA/JADX/adb）状态；如果 `rea doctor` 耗时过长或无 JSON 格式，体检界面会卡顿或解析脆弱。
- **验证动作**：
  - 实测执行 `node <rea.mjs> doctor --json`（及不带 `--json` 时的输出）、退出码与执行耗时。
- **通过标准**：
  - 命令只读不改写任何配置文件（核查 `~/.claude`、`~/.cursor` 等目录无变动）；
  - 耗时 `< 10s`，输出结构清晰稳定。
- **若失败的应对**：
  - 若 `rea doctor` 默认会扫描其他客户端配置或无 `--json`，改用 `binary_session`（通过已连 MCP 查询 `tool_availability`）作为引擎体检数据源，既更快又 100% 结构化。

---

### P0-8：【Hard Blocker】关闭退场、退出应用与孤儿进程检查
- **风险点**：已核实 [`mcp.rs`](../../product/app/src-tauri/src/mcp.rs#L230-L235) 当前 `Wire::Stdio::shutdown()` 仅执行 `child.kill()` + `child.wait()`（单进程强杀，未做进程组回收）。而 REA 内部会派生 worker 子进程（如 `javascriptAnalysisWorkerProcess.js`、`webBundleAnalysisWorkerProcess.js`）或外部桥接进程（Ghidra/Playwright），若子进程未监听父进程 EOF 自退，只杀主进程会留孤儿常驻后台。
- **验证动作**：
  1. 启动 REA 并至少执行一次 JS/Electron 或会派生 worker 的分析后，模拟 `child.kill()` / `mcp_disconnect`；
  2. 立即用 `ps aux | grep -i -E "rea|playwright|ghidra"` 检查进程树与残留进程。
- **通过标准**：
  - 断开后 2 秒内主进程与所有派生 worker/桥接子进程全部退出，无残留进程、无端口泄漏。
- **若失败的应对**：
  - 若测出任何子进程残留，阶段 1 启动前必须在 [`mcp.rs`](../../product/app/src-tauri/src/mcp.rs) 升级为独立进程组托管（Unix `process_group(0)` + 关闭 stdin 短暂等待优雅退出 + `killpg` 进程组回收）并补齐 Rust 回归测试。

---

### P0-9：【Hard Blocker】混淆发行前端（`main-DJf8tMan.js`）补丁锚点可行性核验
- **风险点**：正式包前端是 Vite + `javascript-obfuscator` 混淆过的 14.9 MB 产物（固定快照 `main-DJf8tMan.js`）。初查已确认 `mcp_rediscover`（count=1）与 `readOnlyHint`（count=1）存在唯一明文，但 `mcp_take_changes` 已被混淆进字符串表（count=0）。如果 `discover_tools` 同轮重发现和 `annotation-gated` 审批分流找不到干净稳定的锚点（或会引入高脆弱耦合），阶段 1 前端补丁将极易翻车。
- **验证动作**：
  1. 提取 `product/app/dist/assets/main-DJf8tMan.js` 中 `mcp_rediscover`（唯一出现）与 `readOnlyHint`（唯一出现）及 `mcp_call`（3 处出现）的前后代码上下文；
  2. 对照 [`patch_close_to_background.py`](../../design/archive/legacy-frontend-patch/patches/patch_close_to_background.py) 和 [`patch_replay.py`](../../design/archive/legacy-frontend-patch/patches/patch_replay.py) 的包装模式，验证能否用**极窄函数包装/唯一锚点**或外层 `window.__TAURI_INTERNALS__.invoke` 拦截稳定实现两项能力。
- **通过标准**：
  - 两处补丁（或外层 invoke 拦截替代方案）均具备清晰、唯一、可 `--check` 校验且易单测的切入点，无需脆弱修改多处混淆内部变量。
- **若失败的应对**：
  - 若审批分流在混淆前端切入成本过高，评估将 `annotation-gated` 审批拦截前移到 `ol_bootstrap.js` 的 `invoke('mcp_call' / 'mcp_call_full')` 统一拦截层（零混淆锚点依赖），仅保留极简状态同步。

---

## 2. 阶段 0 实测结果记录表（2026-12-06 实测完成）

> **执行环境**：macOS Apple Silicon · Node `/opt/homebrew/bin/node v26.13.0` · npm `11.20.0` · `rea-agents@7.0.0`（隔离草稿目录安装，8s 完成，added 33 packages，核实 `engines.node = "^22.23.4 || ^24.22.1 || >=26.12.1"`，可选依赖 `frida@17.23.2` 安装脚本被 npm 11 默认跳过不影响主功能）。

| 编号 | 级别 | 验证项 | 实测状态 | 观测证据（退出码 / 关键字段 / 耗时） | 是否需调整方案 B 设计 |
| :--- | :---: | :--- | :---: | :--- | :--- |
| P0-1 | **Hard Blocker** | `initialize` 协议版本协商 | **PASS** | 发送 `protocolVersion: "2025-06-18"` → `0.35s` 返回协商版本 **`"2025-06-18"`**（`serverInfo: rea@7.0.0`），完全通过 `mcp.rs` 白名单 | 否（单点命门通过） |
| P0-2 | 关键 | `hot-cold` 初始 5 工具与体积 | **PASS** | `hot-cold + off`：`5` 工具、`8,707 B`、`0.002s`（`close_binary`/`binary_session`/`open_binary`/`get_evidence_bundle`/`discover_tools`）；对照 `FULL + off` 为 **`274` 工具（超 `mcp.rs` 256 上限！）**、`422.9 KB` | **强确认**：`hot-cold` 不是优化而是硬性刚需 |
| P0-3 | 关键 | `discover_tools` + `list_changed` 同轮可见性 | **PASS** | 调 `discover_tools`（`0.003s`）立刻发出 `notifications/tools/list_changed`（`count=1`），随后 `tools/list` 增至 8 工具；确认方案 B 补丁 1 绕开 `10s` 地板后即可同轮可见 | 否（按原计划实施补丁 1） |
| P0-4 | 关键 | `ToolAnnotations` 分级字段完整度 | **PASS（需调策略）** | 全库 274 工具均含完整注解（`missing=0`）：但 `readOnlyHint=true` 仅 **9** 个（`inspect_artifact`/`inspect_analysis_view`/`binary_session` 因写会话证据缓存均标 `readOnlyHint=false, destructiveHint=false`）；**`destructiveHint=true` 共 42 个**，精准覆盖 Frida/ADB 写入/浏览器与进程抓取/调试器命令/二进制句柄变更 | **是（重大修正）**：`annotation-gated` 必须改按 `destructiveHint === true`（及非幂等外部采集）拦截，不能按 `readOnlyHint !== true` 一刀切，否则静态分析步步弹窗 |
| P0-5 | 关键 | `structuredContent` 转发去重与分页 | **PASS（需补去重）** | `inspect_artifact(/bin/ls)`（`15.989s`）返回 `content[0].text = 13,020 chars` + 等价 `structuredContent = 13,636 chars`（含 `evidence_id`）；核实基线前端 `main.js:49455-49458` 会把两者双份拼接导致 Token 翻倍 | **是（重要优化）**：阶段 1 在 `mcp_call_full` 返回格式化处对等价 `structuredContent` 去重，省 50% Token |
| P0-6 | 关键 | 取消（`mcp_cancel`）与会话保活 | **PASS** | 发送 `notifications/cancelled` 后会话未崩溃，随后 `binary_session` 在 `0.048s` 正常返回 `ok=True` | 否 |
| P0-7 | 关键 | `rea doctor` 只读性与输出格式 | **PASS（注意 rc）** | `rea doctor --json` 耗时 `0.282s`，输出 `8,078 B` 完整 JSON（含 `providerInspections` 4 引擎与 `remediation`），**但未配 Ghidra 时返回 `rc=1, healthy:false`**；`rea mcp doctor --json` 返回 `rc=0, healthy:true`（`1.315s`） | **是（细节修正）**：`rea_run_doctor` 不能把 `rc=1` 视为命令失败，只要 stdout 为合法 JSON 即可正常解析 |
| P0-8 | **Hard Blocker** | 断开与退出后子进程树彻底回收 | **PASS** | `analyze_javascript_application` 确实派生独立 PGID 的 Node worker（`pid=20601, ppid=20553, pgid=20601`）；在执行中直接 `SIGKILL` 主进程模拟 `mcp.rs` `child.kill()`，2s 后实测残留进程为 **`[]`**（worker 监听管道断开干净自退） | 否（阶段 1 不被阻塞；后续接外部引擎可按需补进程组优雅关闭） |
| P0-9 | **Hard Blocker** | 混淆前端 `main-DJf8tMan.js` 补丁锚点核验 | **PASS** | 实查 14.9MB 产物：`mcp_rediscover` 唯一出现于 `Kqn`（offset `13218387`，紧邻 `Uqn` 10s 地板）；`readOnlyHint` 唯一出现于 `d2`（offset `13216183`，紧邻 `'autoApprove':_0xdd0ba4` 且入参 `_0x9aa8b1` 即服务配置）；`mcp_call_full` 唯一出现于 offset `5507868` | 否（3 处均为全局唯一锚点，可稳定复用 `patch_replay.py` 模式） |

---

## 3. 阶段 0 出口准入结论：**GO（放行阶段 1）**

1. **三大 Hard Blocker（P0-1 / P0-8 / P0-9）全部实测通过**，P0-1 ~ P0-9 九项均有真实观测证据，无未测项；
2. 阶段 0 提前暴露并修正了 3 处关键设计（已同步回写至 [PRD](rea-module-prd.md) 与 [开发者架构文档](rea-module-dev-guide.md)）：
   - `hot-cold` 经实测为**硬性刚需**（FULL 模式 274 工具会直接撞穿 `mcp.rs` 的 256 上限）；
   - `annotation-gated` 审批判定由 `readOnlyHint !== true` 修正为 **`destructiveHint === true` + 非幂等外部采集（fail-closed）**；
   - `mcp_call_full` 结果格式化增加等价 `structuredContent` 去重（省 50% 上下文 Token），`rea_run_doctor` 兼容 `rc=1` 合法 JSON；
3. 隔离草稿目录已清理完毕，未触碰 `~/.openlumind/mcp.json` 与仓库源码。 **准予从 `dev` 切出 `feat/rea-optional-module` 分支启动阶段 1。**

---
status: active
verified_at: 2026-12-06
source_of_truth: design/architecture/rea-module-dev-guide.md
---

# OpenLumind 内置可选模块：REA 逆向取证能力需求文档（PRD）

> **文档状态**：已实现并完成 `OpenLumind Dev.app` 真窗口验收（`active`，当前隔离在 `feat/rea-optional-module` 分支待进一步验证，决策记录见 [ADR-006](../decisions/ADR-006_optional-rea-mcp-module.md)）  
> **目标版本**：OpenLumind v1.3.x（规划）  
> **关联文档**：[开发者架构与实现文档](rea-module-dev-guide.md) · [阶段 0 兼容性验证清单](rea-module-phase0-checklist.md) · [OpenLumind 1.0 产品合同](../development/10_OpenLumind_1.0.md)

---

## 1. 背景与目标

### 1.1 背景

OpenLumind 当前已经具备完整的源码读写、联网检索、本地知识库、原生内置浏览器与标准 stdio MCP 客户端能力（见 [`mcp.rs`](../../product/app/src-tauri/src/mcp.rs)）。但在面对**无源码或已打包成品目标**（原生二进制 Mach-O/ELF/PE、Electron 桌面包、Web/Playwright Trace、APK、固件、模型文件 GGUF/safetensors 等）时，仅靠普通文件读取与 Shell 探针效率低、缺少结构化证据链，且容易产生未经验证的猜测。

开源项目 [`morluto/rea`](https://github.com/morluto/rea)（`rea-agents`，MIT 协议）提供了面向 AI Agent 的统一逆向与取证 MCP Server，核心优势包括：
- 覆盖 19 个分析家族（静态解析内置，深度反编译桥接本机已有引擎）；
- 支持 `hot-cold` 渐进式工具加载（初始仅 5 个入口工具，按需动态发现）；
- 规范化的 **Canonical Evidence（证据账本）** 与大结果按需分页视图，与 OpenLumind 的 `evidence-gate` 及 v1.2.0 调研前置隔离理念高度一致。

### 1.2 核心产品目标

将 REA 以 **「默认关闭、按需开启、全能力可用、风险受控、零包体膨胀」** 的内置可选模块形式集成到 OpenLumind 中：

1. **零侵入默认态**：未开启时零进程、零 Skill 注入、零上下文占用、不增大 `OpenLumind.app` 安装包体积。
2. **开启即全能力**：开启后提供 REA 完整分析能力（基于 `hot-cold` 按需加载），不强制用户反复切换零碎的能力子档位导致会话证据中断。
3. **三道轻护栏控风险**：
   - 运行时按 MCP `ToolAnnotations` 分级审批（静态只读自动放行，进程/注入/设备变更类操作弹窗确认）；
   - 防忘关机制（默认「退出应用后自动关闭」+ 开启期间主界面轻量状态徽章）；
   - 关闭即干净退场（立刻终止子进程、禁用 MCP 条目、移除 Skill，同时保留已下载运行时以便下次秒级重开）。

### 1.3 明确的非目标（Non-Goals）

以下事项明确**不在**本模块范围内：
- **不内置 Node.js 运行时**，不把 `rea-agents` 及 `playwright-core`/`node-pty` 等原生依赖打进 `OpenLumind.app`。
- **不自动安装或升级外部软件**：不替用户安装 Node.js、Homebrew、Java、Ghidra、IDA Pro、Hopper、JADX、Frida 或 adb。
- **不替代源码分析**：普通源码仓库开发/架构阅读场景禁止激活 REA，避免拖慢常规任务。
- **不提供任何商业反编译器的许可证、破解或绕过机制**。

---

## 2. 目标用户与典型场景

| 场景 | 用户诉求 | 期望体验 |
| :--- | :--- | :--- |
| **场景 A：Electron / 桌面应用行为核验** | 分析某个本地安装包或 Electron 成品的功能实现、资源结构、IPC/网络行为 | 开启 REA 开关 → 对话中指定目标路径 → 模型自动 `discover_tools` 拉起相关静态/应用工具 → 返回带 `evidence_id` 的观测报告 |
| **场景 B：原生二进制 / 固件 / 模型文件静态取证** | 查看 Mach-O/ELF/PE 符号、Go/Rust 构建元信息、GGUF/safetensors 结构或固件布局 | 静态只读工具零弹窗顺滑执行，大结果自动走摘要+分页视图，不刷爆对话上下文 |
| **场景 C：深度反编译（配合本机引擎）** | 结合本机已安装的 Ghidra / Hopper / IDA 反编译特定函数并跨版本对比 | 模块体检自动识别本机引擎可用性；长耗时反编译支持随时点击停止取消，且不误杀会话 |
| **场景 D：临时动态分析后快速收口** | 使用浏览器抓取/ADB/Frida 后结束任务，回到日常编码 | 高危工具执行前弹窗确认；任务完成后点主界面徽章一键关闭（或退出 App 自动关闭），彻底退回安全态 |

---

## 3. 功能需求清单

### FR-1：设置内独立模块开关（默认关闭）
- **入口**：在「设置 → MCP 服务器」面板顶部新增「内置可选能力模块」区块，提供「REA 逆向取证」独立卡片。
- **默认状态**：全新安装及老版本升级后均**默认关闭**。
- **首次开启合规确认**：用户首次拨开开关时，弹出一次性合规与风险告知弹窗，明确说明：
  1. 仅用于合法安全研究、互操作性分析、教育及已授权目标；
  2. REA 不含商业反编译器（IDA / Hopper / JEB）授权；
  3. 全能力模式包含静态解析与潜在的外部进程/设备交互工具，建议保持默认安全护栏开启。
  - 用户勾选确认后记录本地确认版本，后续再次开关不再重复弹窗（合规文案版本升级时重新确认）。

### FR-2：开启即全能力（强制 `hot-cold` 按需加载）
- 启用后默认不裁剪 `REA_MCP_TOOL_FAMILIES`（覆盖全部 19 个工具家族）。
- 强制锁定以下环境变量以保护模型上下文和客户端安全阈值：
  - `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold`（初始仅暴露 5 个入口工具：`binary_session`、`open_binary`、`close_binary`、`get_evidence_bundle`、`discover_tools`）；
  - `REA_MCP_OUTPUT_SCHEMA_PROFILE=off`（避免巨量 `outputSchema` 触发元数据上限）。
- **同轮动态工具可见性**：当模型在单轮对话内调用 `discover_tools` 加载冷工具后，前端必须在下一跳推理前就地刷新该服务的工具列表，不得要求用户手动重连或等到下一轮对话。

### FR-3：安全护栏一 — 按工具风险分级审批
- 模块卡片提供安全选项：**「进程 / 注入 / 设备类高风险操作每次确认」**（**默认开启**）。
- 开启该选项时，工具审批规则依据阶段 0 实测后的 MCP `ToolAnnotations` 真实语义分级（274 工具中仅 9 个标 `readOnlyHint: true`，静态分析类因写会话证据缓存普遍标 `readOnlyHint: false, destructiveHint: false`）：
  - **高风险变更/执行类（`destructiveHint === true`，或 `idempotentHint === false && openWorldHint === true` 的外部设备/环境采集，或缺失 `annotations` 的 fail-closed 兜底）**：每次调用前弹出标准确认卡片，清晰展示工具名、关键参数（目标路径/进程/设备/URL）与风险标签，支持「仅本次允许」「本会话允许此类工具」「拒绝」（覆盖 Frida 注入、ADB 写/装包/截屏、浏览器与进程抓取、调试器命令、二进制句柄变更等全部高危工具）；
  - **其余纯本地静态分析与会话只读查询（`destructiveHint === false` 且非外部非幂等采集，如 `inspect_artifact`、`analyze_javascript_application`、`inspect_analysis_view`、`binary_session`、`discover_tools`）**：免弹窗流畅放行。
- 即使关闭该选项，仍须保留 OpenLumind 既有的不可信数据隔离标记（工具返回内容被视为外部不可信数据，不得当作系统指令）。

### FR-4：安全护栏二 — 防忘关机制（退出自动关闭 + 轻状态徽章）
- **退出自动关闭**：模块卡片提供选项 **「退出应用后自动关闭」**（**默认开启**）。
  - 正常退出（`Cmd+Q` / 菜单退出）时，自动将 REA 切换为关闭状态并执行退场清理；
  - 异常崩溃/强杀兜底：若上次以「退出自动关闭」状态运行且未完成正常退场，下次启动应用连接 MCP 前自动恢复为关闭态。
- **主界面轻状态徽章**：
  - 仅在 REA 处于「已开启」状态时，在窗口顶栏或输入框工具条旁显示克制的 `REA` 状态徽章（带脉冲/色点区分已连接/连接中/异常）；
  - 点击徽章可展开迷你浮层：查看当前已加载工具数、查看环境状态、或**一键关闭 REA**。

### FR-5：安全护栏三 — 关闭即干净退场 + 秒级重开
用户手动关闭开关（或触发退出自动关闭）时，系统必须原子完成以下 4 项动作：
1. 立即调用 `mcp_disconnect` 终止运行中的 `rea` 子进程，确保无残留进程；
2. 在 `~/.openlumind/mcp.json` 中将 `rea` 写入 `disabled` 数组（保留其命令与路径配置，避免下次重配）；
3. 自动移除 `~/.openlumind/skills/rea-reverse-engineering/` 目录下的条件 Skill，使模型彻底失去 REA 调用引导；
4. **保留** `~/.openlumind/tools/rea/` 下已安装的本地包（磁盘清理放在单独的「卸载本地运行时」次级按钮中），确保下次开启无需等待联网下载。

### FR-6：运行来源管理（托管安装 + 自定义本地路径）
提供两种运行来源（单选切换）：
1. **OpenLumind 托管安装（默认推荐）**：
   - 使用宿主机已安装的 `node` / `npm`，将固定版本 `rea-agents@<pinned>` 安装到 `~/.openlumind/tools/rea/`；
   - 写入 `mcp.json` 时固定使用绝对路径（`<node_abs_path>` + `rea.mjs mcp`），禁止每次冷跑 `npx -y`；
   - 面板支持展示当前已装版本、一键「安装 / 升级 / 卸载本地运行时」。
2. **自定义本地路径（面向高阶/研发用户）**：
   - 允许指向本机已全局安装的 `rea` 可执行文件，或已 `git clone` 并构建好的本地 `morluto/rea` 仓库目录（自动校验入口脚本 `scripts/rea.mjs` 与 `dist/` 是否存在）。

### FR-7：只读环境体检（Doctor 透传）
卡片内提供可折叠的「环境体检」面板，支持手动点击「重新检测」：
- **必选前置检查**：检测本机 `node` 绝对路径与版本，校验是否满足 `^22.23.4 || ^24.22.1 || >=26.12.1`；若不满足，明确展示当前版本、最低要求及官方/Homebrew 安装指引，禁用“启用”按钮并说明原因。
- **REA 运行时状态**：显示当前来源、版本号、入口路径校验结果、最近一次连接/报错日志摘要。
- **可选深度引擎清单（只读，来自 `rea doctor`）**：列出 Ghidra、Hopper、IDA、JADX、adb、Frida 等本机可用状态，并明确标注“未安装不影响静态二进制、Electron、Web、模型文件分析”。

### FR-8：条件化 Skill 联动与上下文纪律
- 启用 REA 时自动写入适配版 Skill（`~/.openlumind/skills/rea-reverse-engineering/SKILL.md`），停用时自动删除。
- 该 Skill 必须内嵌以下 OpenLumind 专属约束：
  1. **触发禁区**：普通源码仓库架构分析、代码修改禁止调用 REA；
  2. **按需发现**：先用 `discover_tools` 加载确需工具，不盲猜未加载工具名；
  3. **分页克制**：默认保持摘要返回，按需调 `inspect_analysis_view` 分页，避免无节制传 `detail: "complete"`；
  4. **证据对齐**：结论必须按 `Observed / Deduced / Unknown` 标注，并与 `evidence-gate` 保持一致。

---

## 4. 交互状态机与页面布局

### 4.1 模块生命周期状态机

```mermaid
stateDiagram-v2
    [*] --> Disabled: 默认关闭
    Disabled --> CompliancePrompt: 首次点击开启
    Disabled --> EnvChecking: 已确认过合规文案，点击开启
    CompliancePrompt --> Disabled: 取消
    CompliancePrompt --> EnvChecking: 确认并继续
    EnvChecking --> BlockedNoNode: Node 缺失或版本过低
    BlockedNoNode --> EnvChecking: 点击「重新检测」
    EnvChecking --> NeedInstall: Node 合格但未装运行时 (托管模式)
    NeedInstall --> Installing: 点击「安装到本地扩展目录」
    Installing --> InstallFailed: 安装失败 (展示 stderr 摘要 + 重试)
    InstallFailed --> Installing: 重试
    Installing --> Connecting: 安装成功，写入 mcp.json + Skill
    EnvChecking --> Connecting: 运行时就绪，启用配置 + 写入 Skill
    Connecting --> Active: 握手成功 (hot-cold 5 工具就绪)
    Connecting --> ErrorState: 握手超时/协议不兼容 (展示诊断日志)
    ErrorState --> Connecting: 重试连接
    Active --> Disabled: 用户关闭 / 退出应用自动关闭
    ErrorState --> Disabled: 用户关闭
```

### 4.2 卡片信息架构（极简四段式）

1. **头部行**：模块名 `REA 逆向取证` + 状态标签（`未启用` / `已就绪` / `需安装 Node` / `连接异常`）+ **总开关（Toggle）**。
2. **说明行**：一句话定位说明 + 风险提示标签（`全能力 hot-cold · 按需加载`）。
3. **安全护栏区**（仅 2 个勾选项）：
   - `[✓] 进程 / 注入 / 设备类高风险操作每次确认`
   - `[✓] 退出应用后自动关闭`
4. **运行时与体检区（默认折叠，异常时自动展开）**：
   - 来源切换（`托管安装` / `自定义本地路径`）+ 版本与安装/升级/卸载操作；
   - 环境体检摘要（Node 版本 + `rea doctor` 引擎可用列表 + 「重新检测」按钮 + 「查看服务日志」入口）。

---

## 5. 非功能需求与边界指标

| 维度 | 要求 |
| :--- | :--- |
| **安装包体积增量** | `< 200 KB`（仅新增少量 Rust 代码、前端 JS/CSS 与 Skill 模板，严禁内置 Node/npm 包） |
| **默认态资源开销** | 关闭状态下新增常驻内存 `0 MB`、新增常驻进程 `0`、系统提示词新增 token `0` |
| **启动耗时** | 托管本地安装就绪后，开启开关到 `hot-cold` 握手完成目标 `<= 5s`（冷启动 `npx` 方案已废弃） |
| **超时容错** | 为 `rea` 自动写入合理超时预算（连接超时 120s / `MCP_TIMEOUT=120000`、单次工具调用超时 300s / `MCP_TOOL_TIMEOUT=300000`），避免首次启动预热或大型反编译误触发 3 次连续超时断连 |
| **安全与权限** | `~/.openlumind/mcp.json` 与 `~/.openlumind/rea-module.json` 权限保持 `0600`；不触碰 `~/.lumind`、`~/.mrdayone` 或其他 IDE 的全局配置 |
| **离线门禁兼容** | 全部新增 IPC 命令必须通过 `test_ipc_command_parity.py`；文档与代码必须通过 `run_offline.sh`、`cargo test --locked --lib` 与 `npm test` |

---

## 6. 验收标准（Acceptance Criteria）

1. **AC-1（默认关闭零侵入）**：全新启动应用，REA 为关闭态；`ps` 无 `rea` 进程，`list_skills()` 不含 `rea-reverse-engineering`，聊天工具列表不含 REA 工具。
2. **AC-2（合规与体检闭环）**：首次开启弹出合规确认；Node 版本不达标时明确阻断并给出指引，不报错崩溃；Node 达标后可一键安装到 `~/.openlumind/tools/rea/` 并成功连接。
3. **AC-3（全能力 `hot-cold` 同轮闭环）**：开启后首屏仅暴露 5 个入口工具；在单轮对话中分析一个本地二进制或 Electron 目录，模型调用 `discover_tools` 后**无需用户干预**即可在同轮继续调用刚加载的分析工具并输出带 `evidence_id` 的结果。
4. **AC-4（分级审批生效）**：默认护栏下，调用 `readOnlyHint: true` 的静态分析工具无弹窗；调用非只读工具（如浏览器/进程/设备变更工具）必须弹出确认框，用户点拒绝后工具不会执行。
5. **AC-5（防忘关与干净退场）**：点击徽章或设置开关关闭后，子进程立即退出、`mcp.json` 中 `rea` 进入 `disabled`、Skill 目录已删除、本地运行时文件仍保留；勾选「退出后自动关闭」后重启应用（含模拟强杀场景），REA 处于关闭态。
6. **AC-6（长任务可取消）**：慢分析过程中点击停止，底层发出 `notifications/cancelled`，UI 立即恢复响应，且不把健康会话误杀。

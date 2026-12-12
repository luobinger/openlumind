# MDO 与 OL 架构层面对照（2026-12-12）

> 这份对照只谈结构与职责边界，不抄任何提示词正文。证据来自：MDO 侧运行时可观察的持久层与能力目录（`~/.mrdayone/` 18 个一级目录、82MB 单二进制、Resources 仅含浏览器扩展与图标）；OL 侧 `design/development/01_架构与职责边界.md`、`product/app/src-tauri/src/` 90 个模块、`product/local_brain_gateway/` 23 个模块、`product/release/frontend/` 14 个补丁 JS、`automation-framework` 15 个模块。凡标「推断」的是从结构反推、未经运行时验证。

## 一句话结论

MDO 是**服务端为中心的能力平台**，客户端是薄壳加本地执行器；OL 是**本地为中心的运行时**，能力随包固化、装配在本地完成。两者不是同一架构的精细/粗糙版本，而是围绕不同的分发模型长出来的两套结构；OL 现在的多数架构债，都是「冻结基线 + 旁挂补丁」这个前提的必然产物。

## 一、运行形态与进程边界

| | MDO | OL |
| :--- | :--- | :--- |
| 进程 | 单个 82MB 二进制 + 按需拉起的子进程（MCP stdio、自带 Chromium、终端 PTY） | Tauri/Rust 壳 + 随包 Python 网关（127.0.0.1:8787）+ WebView 前端 + 可选 REA 模块 |
| 边界 | 进程内直接调用系统能力 | 进程间 HTTP（模型请求）+ Tauri IPC（工具执行） |
| 资源 | Resources 只有浏览器扩展与图标，其余全部编译进二进制 | 前端 dist、网关 Python、知识库、技能目录都是随包资源，可单独替换 |

关键差异：MDO 的能力都在这一个进程里，所以「模型看到什么」和「谁来执行」天然一致；OL 必须靠协议（`x-ide-tools`、`x-ide-loadable`、IPC 命令表）让三个进程对同一件事保持一致，这也是 OL 测试里大量「契约对齐」用例的由来。

## 二、谁决定工具表、谁执行

| | MDO | OL |
| :--- | :--- | :--- |
| 决定工具表 | 服务端装配，客户端只上报 `x-ide-tools` / `x-ide-loadable` | 网关 `brain.py` 按模式裁剪（`_CHAT_ALLOW_V3` / `_RO_DENY_V3` / `_SUBAGENT_DENY_V3`），默认下发 92 目录 |
| 执行 | 进程内适配器直连 | 壳 90 个模块里的具体实现，经 IPC 返回 |
| 延迟加载 | `search_tools` 按需装，未装的按其精确名可取 | 同构：`search_tools` + `x-ide-loadable` 的 `<loadable_tools>` 段 |

这一层两边是**同构**的，OL 基本照搬了 MDO 的做法（延迟加载、按模式裁剪、工具表由客户端上报而非服务端硬编码）。差别在目录规模：MDO 全量约 100+，OL 定型在 92 并保留了 144 的旧表可切。

## 三、能力分发与更新模型（最根本的分歧）

| | MDO | OL |
| :--- | :--- | :--- |
| 提示词 | 服务端版本化下发 | 随包 `product/server/prompts/` + `prompt_graph.json`，改一行要重新打包 |
| 技能 | 三层：内置（服务端通道）、用户目录、Marketplace | 两层：`bundled_skills` + `~/.openlumind/skills` |
| 知识库 | 服务端语料（office 模板数千、各行业域）+ 本地检索 | 随包 195 个 `.md`，BM25 本地索引 |
| 工具 schema | 服务端下发，客户端上报实际可用集 | 随包 `tools.json`(144) / `tools_01431.json`(92) |
| 应用更新 | 应用自更新 + 能力热更 | `createUpdaterArtifacts: false`，实际靠 `install_app.sh` 手工覆盖安装 |

这是两套架构所有其他差异的源头。MDO 能在不发版的情况下改提示词、加技能、换知识语料，代价是**能力不可离线复现、不可审计**——用户无法知道某一版到底注入了什么，只能看运行时的输出。OL 反过来：任何一版的行为都能从仓库里逐字复现，代价是每次能力演进都要走完打包、门禁、覆盖安装。

## 四、扩展机制

| | MDO | OL |
| :--- | :--- | :--- |
| 技能 | ✓（三层） | ✓（两层） |
| MCP | ✓ stdio + HTTP，托管登记（`mcp-bundled.json`） | ✓ 同构（本轮接入 5 个） |
| 子智能体角色 | ✓ 内置 13 角色 + `~/.mrdayone/agents/<name>.md` 自定义 | ✓ 14 role（多 verifier），但角色是枚举，没有自定义文件机制 |
| 钩子 | ✓ 用户可配「每次 X 之后跑 Y」 | ✗ 未见对应机制 |
| 插件/面板 | ✓ `plugin`（assemblies 目录，独立于工作区） | ✗ |
| 站点 API 配方 | ✓ `site-apis/` | ✗ |
| 工作流编排 | ✓ `workflow`（多阶段子代理） | ✓ `ol_workflow.js`（plan/explorer/reviewer 模式） |
| 计划/会话树 | ✓ `plans/` + `start_session` 多会话树 | 部分：`tasks` + 单会话 |

扩展面 MDO 是 7 种，OL 是 4 种。差距不在代码量，在**架构是否预留了「用户不改代码就能加能力」的位置**。OL 的技能和 MCP 做到了，钩子、插件、agents 文件没做。

## 五、状态与持久化

| | MDO | OL |
| :--- | :--- | :--- |
| 会话 | `sessions/*.json` 明文（实测：`mxiot0y082mp.json` 可直接读到 sessionId、name、cwd、model 与任务摘要，权限 `0644`，无任何加密字段） | `conversation_store`（SQLite）+ `local_crypto` 加密，`keychain_store` 管密钥 |
| 文件历史 | `file-history/` 56MB | `file-history/`（壳内实现） |
| 项目记忆 | `~/.mrdayone/projects/<hash>/memory/` | `~/.openlumind/projects/...`（同构） |
| 会话镜像 | `chat-mirror/` | `chat_mirror.rs`（同构） |
| 输出/草稿 | 进程内 | `output_spool.rs` + `stream_draft.rs`（流式草稿与落盘分离） |

OL 在持久化这一层比 MDO **更严格**：加密、Keychain、打码、`safelog`、`confidential`、`core_zone` 一整套，MDO 侧会话是明文 JSON。这是本地化必须付的成本，也是 OL 的架构优点。

## 六、上下文装配

| | MDO | OL |
| :--- | :--- | :--- |
| 策略 | 全量常驻（系统提示 65K 量级）+ `loadable` 延迟装 | `prompt_graph_v3` 的 head / tail / pull 三段投递 + 按模式裁剪 + `context_policy` 按需检索 |
| 预算 | 靠大窗口与订阅额度兜底 | 有显式预算测试（`test_prompt_graph_v3.py` 的字符上限断言） |
| 可观测 | 用户看不到本轮注入了什么 | 每个注入通道有测试钉住 |

这一层 OL 的设计更优，不是因为它更省，而是因为**它把「注入了什么」变成了可测的契约**。MDO 的全量常驻是在「窗口足够大、订阅付得起」前提下用钱换鲁棒性——它不知道你本地是什么状态，只能给全集加延迟加载兜底。

## 七、安全边界

| | MDO | OL |
| :--- | :--- | :--- |
| 审批 | 权限闸由代码判定，文本不能放宽；密钥库、登录态由系统钥匙串托管 | 同构：`permissions.rs` + `login_vault` + `secret_vault` + 危险命令归一化（`w1n`） |
| 网络 | 抓包、代理、SSRF 分层（`rule_leverage` 三档） | `net_guard.rs` fail-closed + `ADR-001` SSRF 分级放行 |
| 沙箱 | 终端沙箱 + 状态透传 | `sandbox.rs` + 终端页签 `[无沙箱]` / `[沙箱异常]` 标签 |
| 数据保护 | 打码渲染、零原文泄漏 | `confidential.rs`、`safelog`、`data_permissions`、`core_zone` 只读区 |

安全是两边**收敛度最高**的一层，因为 OL 直接把这一层当本地化的核心卖点来做了，做得比 MDO 会话明文那套更细。

## 八、OL 的架构债（按修复成本排）

这一节是给接手的人看的，不是批评。

1. **补丁式前端与扩展槽**。`product/release/frontend/` 14 个 `ol_*.js` 挂在冻结基线 dist 上；Rust 侧有 `openlumind_ext1..7` 七个扩展槽 + `openlumind_compat`。这套结构的根因是「基线是冻结快照、上游代码不可改」，所以每加一块能力就旁挂一处。它的成本随补丁数线性上升，最终会到「没人敢动基线」的地步。真正解法是等一次基线换代，把补丁内聚进源码，而不是继续加 ext8。
2. **双源前端**。`product/app/src`（历史，只跑测试）与 `product/release/frontend`（正式）并存，改错层的代价是「测试全绿但装机没变」。
3. **两条提示词装配通道**。`brain.py` 同时保留 v2 旧输入与 `prompt_graph_v3`，`OPENLUMIND_PROMPT_GRAPH` 可切。这在对齐期是必要的，长期是理解成本。
4. **工具表双份 + 三张白名单**。144/92 两套目录、chat / read-only / subagent 三张拒绝表，新增一个工具要改四处。
5. **网关与壳的职责有重叠**。`office_xlsx.rs`、`media_tools.rs`、`game_assets.rs` 这类既在壳里又在工具表里的模块，边界靠约定而非结构。
6. **没有自定义 agents 文件、钩子、插件位**。这是与 MDO 差距最大的一类扩展能力，也是「做交付物」技能在 OL 里跑不顺的结构原因——技能写的是「派一个 frontend 工程师」，但角色是硬枚举，无法按项目定制。

## 九、两边各自不该学的地方

- OL 不该学 MDO 的全量常驻：OL 的窗口预算和离线场景都不允许，head/tail/pull 是对的。
- OL 不该学 MDO 的服务端下发：那会把「可复现、可审计」这个优点丢掉。
- MDO 不该学 OL 的补丁式扩展：那是基线冻结的权宜之计，自己的代码没有这个约束。
- MDO 值得从 OL 学的是持久化那一层（加密、打码、core zone 只读）——它现在是明文 JSON。

## 十、如果要动架构，优先级

1. 先把扩展机制的缺口补上（agents 文件、钩子），因为它决定「技能能不能真的按角色派活」，成本小、收益直接。
2. 再考虑把 `openlumind_ext1..7` 与前端补丁在下一次基线换代时内聚，不要新增 ext8。
3. 工具表收敛成一份（92）+ 一张能力声明，三张白名单降成按能力标签推导。
4. 补丁、双源、双装配通道这三条，都属于「等一次大版本再说」，现在动收益低于风险。

---
status: archived
verified_at: 2026-12-25
source_of_truth: design/status/current.json
---

# OpenLumind 项目封存总览与经验沉淀

> **项目状态：已暂时封存（2026-12-25）**  
> 按用户决定，本项目自 2026-12-25 起暂时封存，不再继续开发、验收、安装或发布。本文是封存期的**第一阅读入口**，汇总项目全貌、演进主线、已证实成果、可复用架构决策、工程踩坑教训、未闭环风险、本地资产清单与未来重启指南。实时机器状态仍以 [current.json](design/status/current.json) 为单一事实源（SSOT）。

---

## 1. 封存基线快照

| 维度 | 封存时实况（2026-12-25 实查） |
| :--- | :--- |
| 项目周期 | `2026-11-30` → `2026-12-24`（跨度 25 天，共 **1,031** 次 Git 提交） |
| 仓库与远端 | `/Users/luobinger/projects/10.openlumind` · `origin: git@github.com:luobinger/openlumind.git` |
| 主开发分支 | `feat/frontend-pure-source`（整理前 HEAD `a27ad6a6`，产品代码停在 **`658815bf`**） |
| 远端同步差 | `feat/frontend-pure-source` 已推送至 `origin/feat/frontend-pure-source`（与远端同步）；`dev` / `origin/dev` 同为 `b46392ec`；`main` / `origin/main` 冻结于 `6dc2a70e` |
| 标签 | `openlumind-baseline`、`archive/self-improve-6bb178a` |
| 正式发布门禁 | `product/scripts/next_acceptance.txt` 保持 **`pending`**（`next_acceptance_gate.sh` 预期退出码 **6**，拒绝正式构建与安装） |
| 正式已装包 | `~/Applications/OpenLumind.app` 与 `/Applications/OpenLumind.app` 均**未检出**；`current.json` 中登记的正式包 SHA 仅为 2026-12-19 安全回滚历史记录 |
| 最新隔离候选 | `product/app/target-next/parity-20261224-a3a4-658815bf/OpenLumind Next.app`（`ai.openlumind.next`，v1.2.0，83M，`Authority=Lumind Local Signing`，实测结束已退出） |
| 源码规模（实测） | `src-next/` 451 文件 · `src-tauri/src/` 117 `.rs` 文件 · `local_brain_gateway/` 38 `.py` 文件 · `product/server/` 677 文件 |
| 资源与契约规模 | 559 条强类型 IPC 契约 · 92 工具目录 · 116 内置技能 · 510 知识块（Next 隔离资源口径） |
| 工作区体量 | 主仓约 **3.2 GiB**（含 `.git` 与保留资产）；本地分支 **35** 个（含 `feat/frontend-pure-source`、`dev`、`main` 及 32 个未合入 `kettu/*`）；无 stash |

> [!IMPORTANT]
> 封存阶段未执行任何代码改动、应用重装或正式门禁放行；随后经用户明确授权，已完成文档提交推送及第一档本地残留/失效 worktree/134 个已合入分支清理。

---

## 2. 项目定位与架构全貌

OpenLumind 是一个 **macOS 桌面 AI 工作台 / IDE 应用**（`v1.2.0`），核心目标是将桌面壳、随包本地大脑网关、工具/技能/知识语料与纯源码前端整合为不依赖 Docker 的独立桌面客户端：

- **桌面壳**：`product/app/src-tauri/`（Rust / Tauri v2，二进制 `lumind-ide`），负责本机文件系统/终端/Git/LSP/内置浏览器/凭据隔离与随包进程生命周期。
- **纯源码前端**：`product/app/src-next/`（React 19 + TS 6 + Vite 8 + 微内核架构），经 `verify:next` 与 `build:next` 输出 `dist-next/`。支持 `Desktop`（智能体对话）与 `IDE`（编辑器工作台）双布局模式，以及 `Ask` / `Agent` / `Plan` 三种执行方式。
- **随包本地网关**：`product/local_brain_gateway/`（Python / PyInstaller onefile → `openlumind-brain`，默认正式端口 `8787`，Next 隔离端口 `18787`），托管模型注册表、知识/提示词/技能与上游 API 代发；上游密钥存 `0600` 原子文件保险库，不走 macOS 钥匙串。
- **配套侧车**：`automation-server`（自动化框架 Rust）、`openlumind-browser-host`（Chrome 扩展 Native Messaging 桥）。
- **核心边界**：搜索与普通网页访问由桌面客户端本机命令直连公网（经分级 SSRF 防护），不经过本地网关；明确排除商业化账户、订阅、计费、广告、移动端、支付、钱包和邮件。

---

## 3. 演进主线（2026-11-30 → 2026-12-24）

```mermaid
flowchart LR
  S1["阶段1 (11-30~12-04)<br/>本地网关打通与 v1.0.0 基线"] --> S2["阶段2 (12-05~12-10)<br/>SSRF/WKWebView/凭据库/REA/调研前置"]
  S2 --> S3["阶段3 (12-11~12-18)<br/>0.14.32 换代与 B2 Wave1-3/记忆/排版"]
  S3 --> S4["阶段4 (12-18~12-19)<br/>纯源码微内核重构与切流回滚"]
  S4 --> S5["阶段5 (12-20~12-21)<br/>分批审计整合与独立化扫描门禁"]
  S5 --> S6["阶段6 (12-22~12-24)<br/>R00-R06 复刻、A3/A4 与暂停封存"]
```

| 阶段 | 时间 | 关键里程碑与产出 |
| :--- | :--- | :--- |
| 1. 网关打通与 v1.0.0 | 11-30 ~ 12-04 | 打通本地大脑网关 + 自定义模型 e2e；纠正极简 `source-release` 退化；确立完整基线五步合同（`openlumind-baseline`），并合入 `main` |
| 2. 安全、浏览器与能力底座 | 12-05 ~ 12-10 | 落地分级 SSRF + IP Pinning（ADR-001）、子 `WKWebView` 内置浏览（ADR-002）、`0600` 凭据库（ADR-003）、DocAgent 与四层文档生命周期（ADR-004）、调研前置双层驱动（ADR-005）、可选 REA 模块（ADR-006） |
| 3. 底座换代与体验对齐 | 12-11 ~ 12-18 | 完成 B1（0.14.32 基线换代）与 B2 Wave 1–3（安全加固、终端/代理/AI 传输、网关自愈、Code Map、宿主上下文、浏览器会话隔离）；完成 `main` 同步、记忆系统 M1–M4 修复、四色阅读排版与 8 类信息卡片、原生窗口材质（ADR-008）、游戏模板/资产对齐 |
| 4. 纯源码化重构与切流回滚 | 12-18 ~ 12-19 | 建立 `product/app/src-next/` 纯源码微内核（ADR-009），归档退役旧补丁链（23 个 `patch_*.py` + 14 个 `ol_*.js`）与 `source-release/`；初次切流正式包因仍含演示桩而安全回滚，正式门禁改为 `next_acceptance.txt=pending` fail-closed 拦截 |
| 5. 分批整合与独立化收口 | 12-20 ~ 12-21 | 连续完成 S/AC/AP/AV63 多批隔离整合（核心双语、会话名册与心跳、跟踪任务、`load_guide`、Plan 同批收紧与持久化、`ask_user`、`knowledge_search`、`read_skill`、`search_tools`）；完成 `audit-BV..CD` 独立化收口与 `verify-next-independence.mjs` source/bundle 扫描门禁（含精确豁免与 PyInstaller onefile 解析） |
| 6. 1:1 非商业复刻与暂停 | 12-22 ~ 12-24 | 完成 R00–R06 盘点与修复（MCP CAS、REA 事务补偿、SSH argv 白名单、Proxy 代次恢复）；拍板 `main@6dc2a70e` 非商业 1:1 UI 基准（ADR-010）；完成工作流双入口/测试流七动作/大图基准/Linux 沙箱专项、`5b50fbbd` A3/A4 与 `658815bf` 短密钥/幽灵模型/重复报错修复；12-24 完成双布局真实模型与冷启动专项后暂停，12-25 正式封存 |

---

## 4. 已验证成果 vs 未验收边界

以下严格区分**验证层级**，避免未来重启时把单测/专项证据误当作整机验收通过。

| 能力域 | 证据状态 | 实测结论（对应 `658815bf` 基线，详见 [current.json](design/status/current.json) 与[暂停日志](design/status/session_log_2026-12-24_Next阶段验收与开发暂停.md)） |
| :--- | :--- | :--- |
| 工程与离线门禁 | **已通过** | 前端 `5,616` 通过 / `0` 失败 / `1` 跳过；桌面 Rust `1,107` 通过 / `0` 失败 / `27` 忽略；自动化 Rust `95` 通过 / `0` 失败 / `13` 忽略；离线门禁 `1,093/1,093`；`verify:ipc` `559/559`；`verify:arch` `422` 文件 `0` 违规 |
| 签名隔离包与独立性扫描 | **仅候选包通过** | `parity-20261224-a3a4-658815bf/OpenLumind Next.app` 四可执行文件摘要与 17 份证据匹配，`codesign --verify --deep --strict` 通过，包级扫描 `0` 阻断 / `87` 非阻断 / `6` 豁免 |
| 双布局真实模型主流程 | **专项实测通过** | Desktop 与 IDE 各自完成真实模型 `Ask`、`Plan`（只读）、`Agent` 拒绝零写入、`Agent` 批准仅改目标文件，独立测试各 `3/3` 通过；冷启动后项目/会话/转录/模型/文件一致（仅 WebKit 存储有差异） |
| A3 MCP 配置无损编辑 | **部分实测通过** | 启用服务与冷重启磁盘回读保留 `$schema`/`meta`/`servers` 键名/桥接服务与未知字段；缺失模块错误去重只显示一次。**异常配置恢复、双窗口并发与失败写入**仍待实机 |
| 短密钥与缓存失败回滚 | **已实测 / 单测** | `magpie` 同名短密钥保存零误报、快捷菜单唯一显示；缓存写入失败前不提交内存并回滚新凭据（专项测试覆盖） |
| A4 回放附件与工具错误 | **仅自动化通过** | 合并组保留全部附件（含同名不同内容）与工具失败状态、尊重隐藏/受保护边界；**原生 UI 实机复验**尚未执行 |
| 工作流与测试流 | **分批专项通过** | 前期候选已完成双入口、强杀/冷启动核查、取消、七动作、13.9 MB 大图基准与 Linux 沙箱专项；**未在 `658815bf` 同包复跑** |
| R07 原生/异常 & R08 S01–S18 | **未验收** | 真人审批/UI 签收、原生拖放/通知/深链/真实 MCP/Skills/Extensions/SSH/代理、正式升级与回退演练均未完成 |

---

## 5. 可跨项目复用的架构沉淀（ADR-001 ~ ADR-010 精要）

| ADR | 核心问题 | 最终方案 | 可迁移工程原理 |
| :--- | :--- | :--- | :--- |
| [ADR-001](design/decisions/ADR-001_ssrf-tiered-egress-policy.md) | 本地 IDE 需连 `127.0.0.1` 又要防 SSRF / DNS Rebinding | 分级策略（`PublicOnly` / `AllowLoopback`）+ 先解析再 Pin IP + 禁代理绕过 | 校验URL与实际建连不能分两次 DNS 解析；安全边界按能力分级而非一刀切 |
| [ADR-002](design/decisions/ADR-002_native-wkwebview-embedded-browser.md) | 无上游视频镜像后台导致右侧内置浏览退化 | `Window::add_child` 原生子 `WKWebView` + `⌘+Click`/外开双模 | 缺上游重依赖时，用系统原生轻能力替代空壳 stub |
| [ADR-003](design/decisions/ADR-003_local-credential-vault-over-keychain.md) | PyInstaller onefile 每次解包进随机 `_MEIxxxx/` 使 macOS 钥匙串 ACL 反复弹窗 | 上游密钥改存本机 `0600` 原子文件保险库 `model-credentials.json` | 打包身份不稳定的子进程不适合依赖绑定二进制路径的 OS 钥匙串 ACL |
| [ADR-004](design/decisions/ADR-004_decoupled-doc-agent-and-lifecycle.md) | 文档要求与代码审查提示词混在一起拉高噪声；历史档案误导 Agent | DocAgent 独立工具化 + L1–L4 四层文档生命周期 + `.rgignore` 屏蔽归档区 | 把低噪声代码审查与文档流水线解耦；用目录和工具屏蔽代替“请别看旧文档”的口头约束 |
| [ADR-005](design/decisions/ADR-005_research-before-action-and-tail-isolation.md) | 主线程连搜把网页原文滚雪球式塞进上下文；关键词路由脆弱 | 提示词三问门控 + `plan_tail` 行为条件 + 连搜 2 次硬插只读隔离 | 软约束管判断，硬护栏管失控代价（上下文爆炸），同时保住前缀缓存 |
| [ADR-006](design/decisions/ADR-006_optional-rea-mcp-module.md) | 集成高风险/重依赖逆向工具链不能撑爆体积和工具上限 | 默认关闭、不内置 Node、外置 MCP 编排、崩溃/退出自愈与强制审批 | 可选重能力走外部受控进程与事务回滚，默认零负担 |
| [ADR-007](design/decisions/ADR-007_agent-run-evidence.md) | Agent 取消/强杀后容易重放有副作用的操作或误报验证通过 | 按运行标识落盘 `begin → intent → receipt → finish`；未知副作用暂停写入不自动重放 | 对有副作用动作，不确定状态必须 fail-closed 要求人工核查，禁止静默重试 |
| [ADR-008](design/decisions/ADR-008_macos-native-window-material.md) | macOS 透明窗口易导致白屏/黑边或内容发糊 | 仅代码开启 `Effect::Sidebar` + 宿主正回执门控 + 内容区/浮层保持实底 | 平台外观增强必须带能力回执与降级开关 |
| [ADR-009](design/decisions/ADR-009_pure-source-frontend-microkernel.md) | 在上游压缩包上打 20+ 补丁极脆、难以演进 | React 19 + TS 6 + Vite 8 微内核、四层单向依赖、AST 边界门禁与 559 强类型 IPC | 宁可重建可验证的源码与静态契约，不长期背负脆弱的产物补丁链 |
| [ADR-010](design/decisions/ADR-010_main-parity-noncommercial-ui.md) | 重构前端与基准实机风格漂移，验收争议不断 | 锁定 `main@6dc2a70e` 非商业界面为唯一外观基准，排除商业化入口 | UI 复刻必须先锁单一客观基准与明确排除边界 |

---

## 6. 高频工程坑与经验教训

1. **产物补丁链与“演示桩”切流风险**：旧 `prepare_dist.sh` 依赖 23 个补丁与 14 个注入脚本，换代成本高；而新源码首次切流因残留演示桩被迫回滚。**教训**：正式构建入口必须用独立验收文件（`next_acceptance_gate.sh`，`pending` 即在副作用前退出码 6 拒绝）做 fail-closed 门禁，禁止仅凭单测/Web 预览放行桌面正式版。
2. **环境残留让测试分叉**：早期 `run_offline.sh` 动态探测 `product/app/dist` 是否存在，导致开发者脏目录红、干净 CI 绿。改为静态忽略已退役的 `dist/` 后，两态完全一致。**教训**：门禁脚本不能依赖开发者机器上已废弃目录的存在状态。
3. **裸字符串匹配密钥误报 + 先改内存后落盘**：`modelStore.ts` 曾用 `json.includes(rawSecret)` 检查凭据泄漏，导致 `magpie`/`v1` 等短占位密钥误触发 ADR-003 违规；同时先 `setState` 后持久化报错产生重复幽灵模型。**教训**：脱敏检测要做结构化禁键与高置信度特征检查；状态变更应“先校验持久化、再提交内存、失败回滚副作用”。
4. **配置文件非无损重写与并发覆盖**：重写整个 MCP JSON 会抹掉未知字段、`servers` 键名和扩展元数据。**教训**：用户配置编辑应基于原始文档快照局部 patch，遇到非对象/非数组等异常结构 fail-closed 拒写。
5. **PyInstaller + macOS 构建细节**：
   - `pwd` 与 `pwd -P` 在 macOS `/var` 符号链接下路径不一致，导致构建校验失配（`eeedf57c` 修复）。
   - `tauri-codegen-assets` 复用校验不能只按构建开始时间戳筛选，否则会漏检有效资产。
   - 仅 `pkill -TERM` 主进程可能残留 `openlumind-brain` / WebKit 子进程，导致重启后窗口不出现（需连同子进程路径核查清理）。
6. **文档多处手写状态必然漂移**：早先 6 处手写 SHA 和测试数频繁不一致，后来收口到 `current.json` + `test_status_consistency.py` + `test_doc_links.py`（含 `design/status/` 最多保留 2 份 `session_log_*.md` 的防膨胀规则），再未失控。
7. **工具数量与真实能力不是一回事**：`verify:ipc` 559/559 衡量生成契约一致性，`audit-next-ipc` 276/559 衡量源码静态引用点，92 项工具目录中仅 25 完整 / 25 部分 / 42 缺失——这些分母各自独立，不能折算成一个虚高的“完成度百分比”。
8. **Mac 原生面板会写真实偏好目录**：即使隔离了 `HOME` 与业务数据，macOS `NSNavPanel` 仍会在 `~/Library/Preferences/ai.openlumind.next.plist` 留痕；后续若做严格隔离测试需同步检查系统偏好目录。

---

## 7. 未闭环事项与已知风险（封存留档）

| 优先级 | 事项 | 当前实况 |
| :--- | :--- | :--- |
| P0 | 跨项目切换会话显示保留 | 从 Desktop 项目 `sum-desktop` 切到 IDE 项目 `sum-ide` 后，助手栏曾保留前一会话直至新建会话；尚未证实跨项目误写 |
| P0 | A4 回放附件原生 UI 复验 | 自动化已过，缺“连续三条回复 + 同名不同内容附件 + 中途工具失败 + 回放零执行”的原生保存/冷重启复验 |
| P0 | 同包复跑与真人签收 | 工作流双入口、测试流七动作、>5MB 大图基准、取消与中断恢复未在 `658815bf` 同包复跑；缺 P0-6 真人审批与 UI 签收 |
| P1 | 工具契约缺口 | 92 项目录中 **25 完整 / 25 部分 / 42 缺失**（`loadable=0`）；`task_create.scope` 待产品决策；`confidential::deep_link_take` 仅声明无消费点 |
| P1 | R07 & R08 整机验收 | 缺异常 MCP 配置恢复/并发/失败写入、原生拖放/通知/深链/真实 MCP/Skills/Extensions/SSH/系统代理恢复，以及 S01–S18 三列验收 |
| P2 | 次要已知缺陷与平台限制 | 设置关闭按钮 `AXHelp` 重复 `(Esc) (Esc)`；智能体首页吉祥物与问候语间距偏宽；Linux `bwrap` 跨根预存硬链接边界未根治；`rustfmt` 未安装未做格式检查 |
| 风险 | 历史未推送提交 | 已于 2026-12-25 推送至 `origin/feat/frontend-pure-source`（原 26 笔 + 封存文档提交均已异地备份） |

---

## 8. 本地资产与封存核查清单（已完成第一档清理与远端备份）

经用户授权，2026-12-25 已清理第一档冗余目录与缓存（`10.openlumind-worktrees/` 124M、`product/app/dist/` 59M、`product/app/dist-src/` 24M、`website/dist/` 3.7M、`product/app/dist-release-source/` 20K、`product/app/src-tauri/target/`、`product/` 下 `__pycache__/` 及项目内 `.DS_Store`），执行 `git worktree prune` 并以 `git branch -d` 删除 134 个已合入历史分支；主仓体量由 **3.4G** 降至 **3.2G**，当前保留状态如下：

| 对象 | 路径 / 规模 | 说明 |
| :--- | :--- | :--- |
| 远端备份 | `origin/feat/frontend-pure-source` | 已与本地同步，历史提交与封存文档已异地备份 |
| 隔离候选包 | `product/app/target-next/parity-20261224-a3a4-658815bf/`（**83M**） | 含签名包（79M）与 17 份实测证据（4.0M）；长期封存保留 |
| 前端构建产物 | `product/app/dist-next/`（**33M**） | 可由 `npm run build:next` 随时重建 |
| 本地分支 | 共 **35** 个 | `feat/frontend-pure-source`、`dev`、`main` + 32 个未合入 `kettu/*` 分支 |
| 构建缓存 / 依赖 | `product/app/node_modules`、`product/app/target`、`product/local_brain_gateway/.venv` 不在工作区 | 已处于轻量化状态；复工跑测试前需重建依赖 |
| 未跟踪资产 | `product/reference/office-templates/`（580M）、`mdo/`（142M）、`product/app/src-tauri/binaries/`（84M） | 非 Git 完整托管，原样保留 |
| 禁动保留项 | `reverse-engineering/`（855M）、`.zcode-site.json`、`website/tutorial/*` | 依仓库规范原样保留，未修改、未纳入提交 |

---

## 9. 未来重启最小指南

若将来重新启用本项目，按以下顺序切入，避免踩重复坑：

1. **校验现场、门禁与重建依赖**：
   ```sh
   git status -sb
   git log -5 --oneline --decorate
   bash product/scripts/next_acceptance_gate.sh status   # 预期返回 6（pending）
   # 封存期工作区无 .venv / node_modules / target，复工需先重建依赖后再跑离线与前端回归：
   bash product/recon/run_offline.sh                     # 恢复 .venv 后预期 105 文件 / 1093/1093 ALL GREEN
   ```
2. **核对本地证据与分支**：先核对 `design/status/current.json` 中 `development_pause` / `archive_state` 与 `isolated_bundle_a3a4_658815bf` 的 4 个二进制 SHA-256 及 `evidence/SHA256SUMS.txt`；若隔离包已清理或失效，必须重新构建，不可拼接旧结果。
3. **从 P0 缺口起步**：优先排查「跨项目切换后助手栏保留前一会话」→ 补 A4 原生复验 → 在同一候选复跑工作流/测试流/大图/中断恢复并完成真人签收。
4. **按需裁剪范围**：重启前先重新审视工具目录的 42 项缺失、R04 设置页字段、Extensions/SSH/代理等重模块是否仍值得投入，避免在封存期后的重启中惯性铺大摊子。

---

## 10. 权威文档导航

- 产品范围与总入口：[README.md](README.md) · [PRODUCT.md](PRODUCT.md) · [INDEX.md](INDEX.md) · [AGENTS.md](AGENTS.md)
- 机器状态与交接看板：[current.json](design/status/current.json) · [HANDOFF.md](design/status/HANDOFF.md) · [构建与运行状态.md](design/status/构建与运行状态.md) · [复刻进度总览.md](design/status/复刻进度总览.md)
- 最近两份里程碑日志：[12-24 阶段验收与开发暂停](design/status/session_log_2026-12-24_Next阶段验收与开发暂停.md) · [12-21 独立化收口与隔离包](design/status/session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)
- 架构决策与现行规范：[design/decisions/README.md](design/decisions/README.md)（ADR-001 ~ ADR-010）· [design/development/README.md](design/development/README.md) · [design/frontend-next/README.md](design/frontend-next/README.md) · [R07–R08 验收书](design/frontend-next/r07-r08-development-and-acceptance.md)
- 历史归档与全量清单：[design/archive/README.md](design/archive/README.md) · [MANIFEST.md](MANIFEST.md)

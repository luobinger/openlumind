---
status: active
verified_at: 2026-12-24
source_of_truth: product/app/src-next/
---

# R06 扩展、自动化与远程集成清点与验收表

本清单按 [原 APP 全界面复刻方案与执行交接](original-app-parity.md) 第 3、6 节执行，覆盖 MCP、Skills、Extensions、Workflow、REA、Replay、`test_flow`、SSH、Proxy、Diagnostics 与 Memory 十一项，并登记本轮已落地的 R01 分组倍率修复及 MCP、REA、SSH、Proxy 修复。

> **基准与当前边界**
> - 原版静态基准锁定 `main@6dc2a70e8ca07cc82ccf044cbe9f8b25e1e6aa42`。本轮未取得本机日常正式版 `OpenLumind.app`，所有「外观」列统一写作「未执行（缺日常正式版对照）」。
> - 本轮 R01 分组倍率及 R06 MCP、REA、SSH、Proxy 整合改动已提交于 `feat/frontend-pure-source` @ `e9c255c1e0d0a0b58bd9c12b833b70ee407411b5`。
> - 已从该提交的干净副本全量重编隔离验证包，留存于 `product/app/target-next/parity-20261223-e9c255c1/OpenLumind Next.app`；旧包 `73c4aaa6` 与 `ffa4e6e8` 原样保留。新包签名、四个 arm64 可执行文件、资源统计与包级独立性扫描均通过，0 阻断。`product/scripts/next_acceptance.txt` 仍为 `pending`。
> - 真实模型双布局端到端验收已于 2026-12-24 完成并通过，证据与边界见第 5.1 节。真实 MCP/扩展进程、真实 SSH 主机、系统代理恢复和日常正式版外观对照仍未验收。本清单不宣称 R06 全部功能或整机复刻完成。

## 一、证据分类口径

| 分类 | 判定标准 | 使用限制 |
| --- | --- | --- |
| 原版已证实入口 | 锁定提交中存在主入口接线、渲染路径或已装配脚本，调用链可沿源码闭合 | 只证明该提交中的静态入口，默认不改写为日常正式版实机已通过 |
| 原版源码有但未接入或证据不足 | Helper、renderer、补丁脚本或局部协议代码存在，但未找到主入口注册、运行态装配证据或日常正式版画面 | 不得据此宣称原版用户可见，验收前须补实机入口截图或运行记录 |
| Next 新增能力 | 锁定原版中未找到等价入口，或 Next 新增了独立页面、重排布局、增强字段 | 是否保留、裁剪或回迁原版入口，须进入产品决策表 |

判定只分四类，源码与单测结果写「通过（源码/单测）」，真机结果写「通过」「失败」「环境阻塞」或「未执行」。外观列没有可接受的替代值。

## 二、MCP / Skills / Extensions 清点

| 编号 | 能力或入口 | 证据归类 | 原版 `main@6dc2a70e` 证据 | Next 当前落点与状态 | 外观 |
| --- | --- | --- | --- | --- | --- |
| A01 | MCP 全局配置、空工作区连接 | 原版已证实入口 | `product/app/src/main.js:69254-69256`、`69327-69328`、`69576-69580`、`69803-69809` 明确解除工作区前置条件，全局 `~/.openlumind/mcp.json` 可在空根下连接、重连和查看 | `features/mcp/mcpStore.ts` 与 `McpSettingsView.tsx` 已移除空根门禁，连接、重发现、取消和断开均允许 `root=""`。源码单测通过 | 未执行（缺日常正式版对照） |
| A02 | MCP 编辑、改名、断开与重连 | 原版已证实入口 | `main.js:69274-69317` 保留 `__michael` 元数据，编辑或改名时清理旧会话并重新连接 | `mcpStore.ts` 已实现先写配置成功，再断开旧会话并用新配置连接。保存失败时不中断旧会话。此顺序比原版静态实现更保守，需产品确认可接受 | 未执行（缺日常正式版对照） |
| A03 | MCP 停用、孤儿恢复与恢复启用 | 原版已证实入口 | `main.js:69351-69400` 按名称忽略大小写匹配停用记录，区分源仍存在与源已移除，停用面板置于空态提前返回之前 | `mcpStore.ts` 已按名称忽略大小写恢复并自动连接。Next 当前未找到原版式停用区与孤儿源恢复 UI，属于剩余缺口 | 未执行（缺日常正式版对照） |
| A04 | MCP 删除、禁用清理与迟到连接 | 原版已证实入口 | `main.js:69585-69597`、`69650-69665` 停用或删除后无条件调用 `mcp_disconnect` | `mcpStore.ts` 已无条件清理后端会话，并阻止连接中记录被删除或禁用后由迟到结果复活。禁用、启用和断开后同步重算审批与冻结钉扎状态 | 未执行（缺日常正式版对照） |
| A05 | MCP 服务日志与错误态 | 原版已证实入口 | `main.js:69695-69720` 仅在点击时读取有界日志，读取失败弹出明确错误 | `McpSettingsView.tsx` 已增加服务日志展开区，`mcpStore.ts` 保留 `serverLogError`，失败时展示真实错误，不伪装为暂无日志。源码单测通过 | 未执行（缺日常正式版对照） |
| A06 | MCP 坏配置保护、打开文件与确认重置 | 原版已证实入口 | `main.js:69339-69349`、`69535-69561` 对解析失败显示横幅，提供打开文件与确认后重置，并说明 `.bak` 备份 | 后端现保留损坏主文件、分别尝试恢复主文件与健康 `.bak` 并汇总错误；`mcpStore.ts` 可读取 `parseError`。Next 页面仍未找到原版式「打开这个文件修一下」「放弃内容并重置」操作，UI 仍为缺口 | 未执行（缺日常正式版对照） |
| A07 | MCP 全局与项目 `.mcp.json` 合并视图 | 原版已证实入口 | `main.js:69185-69195` 以全局加项目 `.mcp.json` 形成展示合并视图，而写入只落全局自有文件 | Next 当前 `mcpConfig.ts` 只读取 `McpUserConfig` 全局投影，未找到项目 `.mcp.json` 合并展示与来源标记，仍为缺口 | 未执行（缺日常正式版对照） |
| A08 | MCP 未知字段与旧品牌元数据无损往返 | 原版已证实入口 | `main.js:69274-69293` 编辑时保留 `__michael`，注册表安装与自定义安装均写入元数据 | `mcpConfig.ts` 仅序列化已知的 `type`、`command`、`args`、`env`、`cwd`、`url`、`headers` 与 `remote`，会丢失未知字段和 `__michael`/`__openlumind` 元数据，仍为缺口 | 未执行（缺日常正式版对照） |
| A09 | MCP OAuth 待授权、Elicitation 与工具钉扎 | 原版已证实入口 | `main.js:23023-23128` 实现 elicitation，`69420` 检查待授权，`69721-69740` 提供工具指纹复核与重批 | `features/mcp/mcpLifecycle.ts`、`McpLifecyclePanels.tsx` 与 `mcpStore.ts` 已接入待授权、Elicitation 和工具钉扎状态。真实后端交互仍待新隔离包复验 | 未执行（缺日常正式版对照） |
| A10 | MCP 热门注册表、搜索、分页与安装 | 原版已证实入口 | `main.js:69498-69531`、`69745-69778` 提供热门 MCP 列表、搜索分页缓存、安装与元数据 | Next 现有 MCP 页以本地配置与连接管理为主，未找到原版式热门注册表与安装入口，仍为缺口 | 未执行（缺日常正式版对照） |
| A11 | MCP 运行环境清单 | Next 新增能力 | 锁定 `main.js` 未找到 `environment_manifest` 等价入口 | `McpSettingsView.tsx` 与 `mcpLifecycle.ts` 已有环境清单读取和展示，属于 Next 增强能力，尚无新包真机验收 | 未执行（缺日常正式版对照） |
| A12 | Skills 用户目录发现与运行语义 | 原版已证实入口 | `main.js:34803-34868`、`34945-34976` 常驻技能目录与按需正文读取，`34980-35003` 将发现目录收敛到唯一的 `~/.openlumind/skills/` | `features/skills/skillsStore.ts` 只做管理侧 CRUD 与原文读取。Next 当前未找到目录常驻注入、常驻全文注入和按需读取的完整 Agent 接线，仍为缺口 | 未执行（缺日常正式版对照） |
| A13 | Skills 常驻、手动触发与市场能力 | 原版已证实入口 | `main.js:34771-34788`、`70375-70544` 支持常驻开关、来源、仓库星数、手动触发状态与已安装管理，`69816-70747` 支持官方与 GitHub 技能市场 | Next `SkillsSettingsView.tsx` 提供扫描、查看、编辑、新建与两步删除。尚未找到常驻/按需开关、手动 `/技能` 触发、来源与星数、官方/GitHub 市场入口，仍为缺口 | 未执行（缺日常正式版对照） |
| A14 | Skills frontmatter 约束语义 | 原版已证实入口 | `product/app/src/agent/skill-doc.js:20-125` 解析 `allowed-tools`、`disable-model-invocation`、`argument-hint`，`main.js:23783-24046` 实际收窄工具与拦截调用 | Next `skillsStore.ts` 仅解析 `name` 与 `description`，未解析或消费上述三项语义，仍为缺口 | 未执行（缺日常正式版对照） |
| A15 | 项目级 Skills 扫描 | Next 新增能力 | 原版 `main.js:34980-35003` 明确只扫描用户 Skills 目录，并移除项目与第三方 Agent 目录 | Next 扫描 `~/.openlumind/skills`、项目 `.openlumind/skills` 与 `.agents/skills`，项目项只读。该行为与原版相反，需产品决定是否保留 | 未执行（缺日常正式版对照） |
| A16 | 扩展 Worker 宿主、权限与命令贡献 | 原版已证实入口 | `product/app/src/ext/host.js:84-145` 为每项扩展创建隔离 Worker，执行权限字段与停用回收，`289-337` 实现命令调用和命令枚举，`main.js:81548-81551` 将扩展命令注册到命令面板 | Next `features/extensions/extensionsStore.ts` 仅看到扩展管理与 7 条 `ext_*` 存储 IPC。未找到等价 Worker 沙箱、权限门禁、命令贡献到命令面板与状态栏清理闭环，仍为缺口 | 未执行（缺日常正式版对照） |
| A17 | 扩展主面板与独立市场入口 | 原版已证实入口 | `product/app/src/ext/panel.js:6-26`、`110-188` 提供已安装/可用列表与本地文件安装，`main.js:73395-73584`、`81536-81539` 提供独立扩展市场命令入口 | Next 已具备本地 `.zip`、启用/停用和卸载能力，但原版主面板与独立市场入口的对照实机记录缺失。界面组织已有差异 | 未执行（缺日常正式版对照） |
| A18 | 扩展三页签、内置扩展与资源摘要 | Next 新增能力 | 锁定原版主面板为「已安装 / 可用」，在线市场走独立入口，未找到三页签与资源字节摘要 | Next `ExtensionsMarketView.tsx` 与 `MarketplaceSection.tsx` 将「已安装 / 内置扩展 / 在线市场」合并，并增加资源摘要与在线市场安全说明。属于布局重排与能力增强 | 未执行（缺日常正式版对照） |

## 三、Workflow / REA / Replay / `test_flow` 清点

| 编号 | 能力或入口 | 证据归类 | 原版 `main@6dc2a70e` 证据 | Next 当前落点与状态 | 外观 |
| --- | --- | --- | --- | --- | --- |
| B01 | 声明式 Workflow 引擎 | 原版已证实入口 | `product/app/src/agent/workflow-engine.js:45-252`、`426-566` 支持 `phases`、`parallel`、`steps`、`delegate`、`run`、`check`、`report`、`save_as`、变量与依赖，`ol_workflow.js:31-110` 提供发布桥接 | `features/workflow/workflowParser.ts` 要求顶层非空 `steps`，支持依赖、`writeScope`、条件与模板。未支持原版 `phases`、`parallel`、`save_as` 和完整变量语义，仍为缺口 | 未执行（缺日常正式版对照） |
| B02 | Workflow 原生 JS 兼容回落 | 原版已证实入口 | `ol_workflow.js:5-9`、`31-37` 检测 `export const meta` 脚本并回落 `__olNativeWorkflow`，`patch_workflow.py:18-23` 负责发布包接线 | Next 当前只加载并解析 YAML 工作流，未找到原生 JS 工作流加载与回落路径，仍为缺口 | 未执行（缺日常正式版对照） |
| B03 | Workflow 只读与审批安全边界 | 原版已证实入口 | `ol_workflow.js:39-40`、`54-58`、`83-86` 在 Plan 等只读模式阻断可写 worker 和命令 | Next `workflowExecutor.ts:203-250` 由 Workflow 面板直接调用 `desktopToolDispatch`，没有经过 Agent 工具审批链。Plan 只读和写范围检查存在，入口级审批仍需补 | 未执行（缺日常正式版对照） |
| B04 | `workflow` 与 `test_flow` 的 Agent 工具入口 | 原版已证实入口 | `patch_workflow.py` 与 `patch_test_flow.py` 将发布包原工具委托给声明式引擎，运行上下文包含工具调用、根目录与结果区 | Next 在 `desktopToolDispatch.ts` 未找到 `workflow` 或 `test_flow` 执行 case，`toolContract.ts` 也未找到对应声明。`LabsTab.tsx` 的「已接入」文案与生产分发状态不符，仍为阻断缺口 | 未执行（缺日常正式版对照） |
| B05 | `test_flow` 完整流程与生命周期 | 原版已证实入口 | `product/app/src/agent/test-flow.js:307`、`370-454`、`774-844` 与 `ol_test_flow.js:107-177` 支持 `save/list/show/run/run_all/baseline/remove`、步骤执行、截图比较、GIF 与清理 | Next `testFlowRunner.ts` 只有注入式 `setup → run → assert → cleanup` 四阶段骨架，未装配保存、列表、截图基线、图像比较、GIF 与真实清理目录。`App.tsx` 未向 `WorkflowPanel` 传入 `testFlowResult`，入口近乎不可达 | 未执行（缺日常正式版对照） |
| B06 | `test_flow` 原生驱动式用例回落 | 原版已证实入口 | `ol_test_flow.js:16-24`、`125-154` 识别 `tool` 为 `browser`、`app`、`computer` 或 `mobile` 的驱动式步骤与 `.openlumind/tests/` 原生用例并回落 | Next 未见原生驱动式 `test_flow` 类型与回落实现，仍为缺口 | 未执行（缺日常正式版对照） |
| B07 | REA 配置合并、来源与合规启用 | 原版已证实入口 | `ol_rea_module.js:50-115` 生成 REA MCP 条目与审批模式，`211-317` 校验合规、阻止坏配置、写入/停用 MCP 条目并同步 Skill 与状态，`prepare_dist.sh:138`、`193` 将模块注入发布包 | Next `reaStore.ts` 与 Rust 后端已实现托管/自定义来源、合规版本、MCP 合并、Skill 与策略同步、统一锁序和事务回滚，并保护坏 `mcp.json`。真实托管安装与重连链路仍待新包验收 | 未执行（缺日常正式版对照） |
| B08 | REA MCP 页内卡片与顶栏状态徽章 | 原版已证实入口 | `ol_rea_module.js:394-542` 生成徽章、状态弹层与合规模态框，`670-776` 渲染 MCP 页内卡片，`1038-1097` 挂载卡片与徽章 | Next `features/rea/ReaPanel.tsx` 是独立设置页/工作台页签，具备主要开关、来源、审批与体检能力。未找到原版式 MCP 页内卡片、顶栏徽章与快捷关闭弹层，仍为缺口 | 未执行（缺日常正式版对照） |
| B09 | REA 分级审批与 `discover_tools` 同轮热同步 | 原版源码有但未接入或证据不足 | `ol_rea_module.js:40-68` 有 annotation-gated 判定，`patch_rea_mcp_hooks.py:4`、`25-26`、`55` 描述审批钩子与同轮热同步补丁。发布包是否实际打入该补丁缺少日常正式版运行记录 | Next `reaMcpBridge.ts:89-220` 已实现风险分级、fail-closed 审批和 `createTurnToolSyncState`/`syncDiscoveredReaTools`；REA 启停、策略、启动 reconcile 与退出 teardown 均走统一事务命令。真实 Agent 同轮新增工具后的调用链仍待新包复验 | 未执行（缺日常正式版对照） |
| B10 | Replay 原始 transcript 重建 | 原版已证实入口 | `product/release/frontend/ol_replay.js:1-107` 从原始事件重建多轮消息、工具调用、工具结果、隐藏通知与受保护元数据 | Next `app/sessionHistory.ts:145-189` 已实现 transcript 重放和工具输出合并。`164` 仅从末条 assistant anchor 读取附件，组内较早 assistant 的附件可能丢失，仍为缺口 | 未执行（缺日常正式版对照） |
| B11 | 独立 Workflow 工作台页签 | Next 新增能力 | 锁定原版通过工具调用结果卡和进度区展示 Workflow，未找到独立工作台页签 | Next `WorkbenchCanvas.tsx` 与 `App.tsx` 增加中心区和右侧 Workflow 页签，加载 `.openlumind/workflows` 或 `workflows` YAML。布局和入口与原版不同，且运行器存在审批绕过问题 | 未执行（缺日常正式版对照） |
| B12 | 独立 REA 设置/工作台页签 | Next 新增能力 | 锁定原版 REA 是 MCP 页内卡片加顶栏徽章，没有独立 REA 页签 | Next 将 REA 注册为 `rea-module` 设置页和工作台页签。功能控件更集中，入口位置与原版不同 | 未执行（缺日常正式版对照） |

## 四、SSH / Proxy / Diagnostics / Memory 清点

| 编号 | 能力或入口 | 证据归类 | 原版 `main@6dc2a70e` 证据 | Next 当前落点与状态 | 外观 |
| --- | --- | --- | --- | --- | --- |
| C01 | SSH 输入校验与命令生成 | 原版已证实入口 | `main.js:77592-77655` 校验主机、用户名、端口、远程目录和危险字符，同时允许用户粘贴完整 `ssh ...` 命令 | Next `sshStore.ts` 对结构和兼容 `args` 使用严格 argv 白名单，拒绝控制字符、前导 `-` 与危险 OpenSSH 选项。安全强度更高，宽松完整命令粘贴未保留 | 未执行（缺日常正式版对照） |
| C02 | SSH 独立 xterm 浮层与口令自动填充 | 原版已证实入口 | `main.js:77681-77908` 创建独立 SSH 终端浮层，`78081-78194` 提供连接弹窗与远程目录流程 | Next `SshPanel.tsx` 当前是设置页内面板，已有主机列表、密钥枚举、四字段连接、钥匙串凭据与探测。未找到原版独立 xterm 浮层、登录命令直达、口令自动填充及完整 SSH 粘贴体验，仍为缺口 | 未执行（缺日常正式版对照） |
| C03 | SSH 设置面板与钥匙串凭据管理 | Next 新增能力 | 锁定原版以 SSH 弹窗和独立终端为主，未找到同形态设置页内综合管理面板 | Next 将 SSH 配置、密钥文件、探测、会话与钥匙串操作收敛到 `features/ssh/` 设置页。属于 Next 新布局，真实主机连接尚未验收 | 未执行（缺日常正式版对照） |
| C04 | 代理核心、流量缓冲与 Agent 抓包 | 原版已证实入口 | `main.js:68130-68145` 设置 3000 条环形缓冲，`68245-68297` 接收真实流量并触发错误监控，`68358-68373` 启动和停止代理运行时 | Next `proxyStore.ts` 与 `src-tauri/src/proxy.rs` 对接真实 `mitmdump`、实时流量通道、CA 路径和启停状态。缓存上限为 300，和原版 3000 存在差异，尚未见产品决定 | 未执行（缺日常正式版对照） |
| C05 | 抓包筛选、头查看、编辑重发与 CA 信任 | 原版源码有但未接入或证据不足 | `main.js:68419-68518` 有筛选、请求与响应头查看、编辑重发，`68536-68571` 有 `renderCaptureTool`。但 `70772-70871` 的 `FEATURE_TABS` 与 renderer 表未注册该工具，缺少原版可见入口证据 | Next `ProxyPanel.tsx` 展示状态、端口、系统代理、CA 路径与流量列表。尚未找到筛选、独立请求/响应头与体重放、CA 一键信任与完整清空体验，仍为缺口 | 未执行（缺日常正式版对照） |
| C06 | 系统代理备份、恢复与停止策略 | 原版源码有但未接入或证据不足 | `main.js:68300-68342` 会停止代理并在曾开启系统代理时尝试恢复。该路径随未注册的抓包面板存在，且前端 `proxyStop()` 后再次调用 `proxySetSystemProxy(false)`，真实正式版行为缺少实机证据 | Next 已将恢复责任收敛到后端，增加系统代理状态、备份保留、回滚、幂等关闭、运行代次绑定、停止失败回读、5 秒命令超时和 macOS 主服务 fail-closed 解析。解析失败前不创建备份、不写系统代理；源码与 Rust 单测已覆盖，macOS 实网恢复仍须隔离验收 | 未执行（缺日常正式版对照） |
| C07 | 系统诊断中心 | 原版源码有但未接入或证据不足 | 锁定原版存在编辑器/语言服务诊断与 `local_crypto_key_lost` 等运行检查，未找到与 Next「系统诊断」设置中心等价的完整页面 | Next `features/diagnostics/` 提供 TCC、加密钥匙、端口、错误、命令状态与日志尾。它属于 Next 新增综合页，原版是否保留同入口待产品拍板 | 未执行（缺日常正式版对照） |
| C08 | Memory 单页弹窗与统一保存 | 原版已证实入口 | `product/app/src/ui/memory-center.jsx:13-20` 明确禁止侧栏、标签页和文件列表，`93-240` 采用核心记忆、项目记忆、偏好设置三段纵向编辑区和单一保存按钮 | Next `MemoryRulesView.tsx` 采用「记忆条目 / 规则文件」标签页、作用域筛选、搜索、文件列表和逐项编辑器。布局、保存粒度与原版明显不同，仍为缺口 | 未执行（缺日常正式版对照） |
| C09 | Memory 入口与核心记忆能力 | 原版已证实入口 | `main.js:78218`、`80067`、`80109`、`81521` 提供 `/memory`、快捷键、菜单与命令面板入口，`memory-center.jsx:27-38`、`93-115` 接入核心记忆与统计 | Next 设置页与规则文件已接入真实 IPC 和凭据拦截，未找到 `core_memory_*`、核心用户/项目记忆编辑器、使用统计和统一保存消费者，仍为缺口 | 未执行（缺日常正式版对照） |
| C10 | Memory 记忆条目/规则文件增强模式 | Next 新增能力 | 锁定原版采用单页纵向编辑区，没有搜索、作用域筛选、独立文件列表与规则文件矩阵 | Next 增加作用域筛选、搜索、新建记忆表单、项目规则候选与单文件安全保存。属于增强工作流，若外观要求原版一致需另定保留策略 | 未执行（缺日常正式版对照） |
| C11 | Diagnostics 综合体检与日志尾 | Next 新增能力 | 锁定原版未找到同页综合体检中心 | Next `diagnosticsStore.ts` 与 `DiagnosticsView.tsx` 集成权限、加密钥匙、端口、错误、命令状态与日志尾。当前 `check_errors` 明确标注本地占位返回，不能据此判项目无错误 | 未执行（缺日常正式版对照） |

## 五、本轮已完成项

以下条目表示**源码、对应回归、新隔离包构建及真实模型双布局 E2E 已落地**，不表示外观、真实 MCP/扩展进程、SSH 主机或系统代理等外部集成链路已经通过。源码提交为 `e9c255c1`。

| 编号 | 已完成修复 | 实现与约束 | 测试证据 | 当前判定 |
| --- | --- | --- | --- | --- |
| D01 | R01 分组倍率 | `extractGroupRatios()` 支持中继、网关与本地发现响应，兼容 `groups`/`data.groups` 的数组和映射形式，保留 `0.335` 等有效分数倍率与空模型列表中的有效值；输入框使用 `step="any"`，建议按钮回写 `provider.ratio`，来源变化时清空旧建议，设置搜索定位到 `via` 页 | `test/next-r01-model-parity.test.mjs`、第 5.1 节真实模型 E2E | 通过（源码/单测与真实模型 E2E），已入新包 |
| D02 | MCP 空工作区全局服务 | 移除状态、连接、重发现、取消、断开、停用与注册审核中的工作区前置门禁，视图按钮不再因空根禁用 | `test/next-r06-mcp-parity.test.mjs` | 通过（源码/单测），已入新包；真实 MCP 子进程待验收 |
| D03 | MCP 编辑与改名重连 | 先保存新配置成功，再断开旧会话，随后按新配置连接。保存失败时保留旧会话。停用记录同名恢复，连接结果迟到时不得复活已删或已禁用项 | `test/next-r06-mcp-parity.test.mjs` | 通过（源码/单测） |
| D04 | MCP 销毁清理与日志错误态 | 删除、禁用和断开无条件清理后端会话，重算 `pendingAuth` 与冻结钉扎。日志读取失败写入 `serverLogError` 并在 UI 展示 | `test/next-r06-mcp-parity.test.mjs` | 通过（源码/单测） |
| D05 | MCP 停用与恢复连接 | 停用记录按名称忽略大小写匹配，恢复启用后自动连接，恢复时清除同名旧记录 | `test/next-r06-mcp-parity.test.mjs` | 通过（源码/单测） |
| D06 | REA 坏 `mcp.json` 防覆盖 | 启用前识别 `parseError` 与 `parse_error`，配置损坏时阻止启用且不写 MCP、不写 Skill；禁用或更新策略时保留坏文件、给出明确警告并保留 `active_session_dirty` 供修复后重试，不再强制覆盖 | `test/rea-workflow-game.test.mjs` | 通过（源码/单测） |
| D07 | REA 策略同步与会话脏标记 | 审批与退出策略变更后重写启用的 REA MCP 条目。启用时 `active_session_dirty = Boolean(auto_disable_on_exit)`，关闭时清零 | `test/rea-workflow-game.test.mjs` | 通过（源码/单测） |
| D08 | SSH argv 白名单 | 结构化字段和兼容 `args` 均走白名单校验，拒绝控制字符、前导短横线和危险 OpenSSH 选项，校验主机、IPv4、IPv6、`ProxyJump`、端口、用户名与私钥路径。`probe` 复用主机与端口校验 | `test/p5-ssh-proxy.test.mjs` | 通过（源码/单测），真实主机待验收 |
| D09 | Proxy 系统代理状态与恢复 | `ProxyStatus` 增加 `system_proxy_enabled`。停止、取消启动与空闲停止均尝试恢复系统代理；停止 IPC 报错后回读后端状态，仍运行则保持 `running`，确认空闲则保持 `idle`，只有回读失败才进入 `error` | `test/p5-ssh-proxy.test.mjs`、`src-tauri/src/proxy.rs` 内 Rust 测试 | 通过（源码/单测），macOS 实网待隔离验收 |
| D10 | Proxy 开启事务与回滚 | 开启前严格读取 HTTP/HTTPS 原状态，中途任一步失败执行回滚。无备份的关闭操作保持幂等，不误关用户原代理 | `src-tauri/src/proxy.rs` 内 `proxy_backup_tests` | 源码与 Rust 测试证据，未实际改本机系统代理 |
| D11 | Proxy 前端收口与状态恢复 | 代理未启动时禁止开启系统代理。停止成功后仅同步状态，不再二次调用关闭系统代理。刷新状态可恢复待处理的系统代理开关，恢复失败保留开关供重试 | `test/p5-ssh-proxy.test.mjs` | 通过（源码/单测） |
| D12 | MCP 配置 CAS 与原子写 | `mcp_user_config()` 用单次字节快照同时生成投影与 SHA-256 revision；`expectedRevision` 在密钥保护和文件写入前校验，冲突为零文件/零钥匙串副作用，`force` 不能绕过显式 CAS；临时文件使用 UUID、0600、`sync_all` 与失败清理；primary 和 `.bak` 恢复均独立尝试并汇总错误 | `test/next-r06-mcp-parity.test.mjs`、`src-tauri/src/mcp.rs` 单测 | 通过（源码/单测），已入新包 |
| D13 | MCP 并发重放与名称隔离 | 面板、REA 与 Agent `mcp_server` 工具在 CAS 冲突后重读并有限重放；配置写锁覆盖全部整份写入入口；新配置拒绝仅大小写不同的重名，已有 `global`/`Global` 冲突按精确名称隔离 | `test/next-r06-mcp-parity.test.mjs`、`test/rea-workflow-game.test.mjs` | 通过（源码/单测） |
| D14 | REA 事务与统一锁序 | 新增 `rea_module_set_enabled`、`rea_module_update_settings`，`rea_module_save_state` 禁止直接改 `enabled`；锁序统一为 `REA state → MCP config → REA Skill`；MCP primary/`.bak`、Skill 原目录与状态文件逆序回滚，原 Skill 不误删；启动 reconcile 与退出 teardown 走同一事务路径 | `test/rea-workflow-game.test.mjs`、`src-tauri/src/rea_module.rs` 单测 | 通过（源码/单测） |
| D15 | Proxy fail-closed 主服务解析 | 检查 `route` 与 `networksetup` 退出码、stderr、空输出、精确唯一接口映射、停用项、歧义项和非法服务名；删除静默回退 `Wi-Fi`；解析失败前不创建备份、不写系统代理；保留 5 秒命令超时与事务锁 | `src-tauri/src/proxy_backup.rs` 单测、`test/p5-ssh-proxy.test.mjs` | 通过（源码/单测） |
| D16 | IPC 与集成契约 | 新增 REA 事务命令后 IPC 契约从 557 更新为 559；旧测试数量断言同步，生成契约 0 drift | `npm run verify:ipc`、`test/audit-next-ipc.test.mjs`、`test/ipc-contracts.test.mjs` | 通过（559/559） |

### 当前验证回报

- `npm run typecheck:next`：通过。
- `npm run verify:ipc`：**559/559**，77 模块，0 cycles，0 drift。
- `npm run verify:arch`：**373 files / 0 violations**。
- 完整 `npm test`：**5408 项，5407 passed / 0 failed / 1 skipped**，376 文件，167 suites。
- `npm run build:next`：通过，`main-0QhEJTtn.js`；`node scripts/verify-next-build.mjs`：OK。
- `verify:independence --phase source --require-integrity`：PASS，0 blocking。
- `src-tauri cargo test --locked --lib`：**1087 passed / 0 failed / 27 ignored**。
- automation `cargo test --locked --lib`：**95 passed / 0 failed / 13 ignored**。
- `bash product/recon/run_offline.sh`：**105 files / 1074 Python + 19 Node = 1093/1093 ALL GREEN**。
- 当前 stable toolchain 未安装 `rustfmt`，因此未运行 `cargo fmt --check`；代码已通过编译、测试与 `git diff --check`。
- 新隔离包 `parity-20261223-e9c255c1/OpenLumind Next.app` 已构建并通过 deep strict 签名、资源统计与包级独立性扫描；真实模型双布局 E2E 已完成，真实 MCP/扩展、SSH 与系统代理恢复仍未验收。

### 5.1 真实模型双布局 E2E 完成证据（2026-12-24）

本轮在隔离目录 `ROOT=/private/tmp/openlumind-next-r06-e2e-zzRxLX`、临时工具目录 `/private/tmp/openlumind-next-r06-e2e-tools` 对新隔离包执行真实模型双布局验收。使用模型 `auto/deepseek-v4.1-flash`，所有业务状态写入临时 HOME，不复制完整会话、凭据或密钥。

| 验收项 | 实测证据 | 判定 |
| --- | --- | --- |
| Desktop / IDE 自定义模型 | 两布局分别用空密钥拉取、勾选、测试、保存，并分别激活 `Desktop真实验收` / `IDE真实验收`；持久化两组模型均指向 `auto/deepseek-v4.1-flash` | 通过 |
| Ask / Plan | 两布局 Ask 均返回 `sum(2,3)` 在 `a+b` 下为 `5`、在 `a-b` 下为 `-1`；Plan 保持只读，项目文件无修改 | 通过 |
| Agent 拒绝与批准 | 两布局 Agent 拒绝审批后零副作用；批准后仅 `sum.mjs` 改为 `a + b`，`sum.test.mjs` 与 `unrelated.txt` 的 SHA-256 和 mtime 均不变；独立 `node --test` 均为 **3 pass / 0 fail** | 通过 |
| 公开搜索回执 | Desktop Agent 执行一次真实公开 `web_search`，持久化回执 `status=executed`、`__olReceipt=true`，含 `python.org` 来源；`call_409dd648ad4f4ab08b666230`，回执 SHA-256 `09004740d01046f196df3298404223af662d2b5374aa12cb5851d3db84728c5f` | 通过 |
| 冷重启与恢复 | `compare.json` 为 `equal=true`、`files_equal=true`、`different_sections=[]`；重启前 9 个会话与 state 完全一致。UI 恢复 `IDE`、`sum-ide`、两模型与 9 个旧会话；重启后 Ask 仅新增唯一会话 `sess_0a34a660-8d5f-4499-8cf3-9b03a49d0fae`，返回 `5 / -1` | 通过 |
| 加密状态与差异证据 | `decrypted-state-evidence.json` 的 **21/21 assertions 为 true**、`overall_ok=true`；SHA-256 `79a53cd28f25a22ca331509538f1a5cbbadfab3418e4f808fb36aefe77b96234`。`compare.json` SHA-256 `64e73f386c434e207d92cdaf7e8301cd368830b057152ee756345bcaa07beb8d` | 通过 |
| 最终清理与真实 HOME | 最终 `stop` / `check-clean` 通过，端口为空，`real_home_unchanged=true`。首次停止时 macOS 原生文件面板创建 `~/Library/Preferences/ai.openlumind.next.plist`，内容仅为 `NSNavPanel` / `NSWindow` / `WebPrivacy` 偏好，无业务数据；已归档到 `ROOT/evidence/real-home-native-panel-pref.plist` 并删除恢复，`real-home-restoration.json` SHA-256 `54e524ba2262cf39336086e555ca0d24374525a48d47dd9974fb2bc7c178da10` | 通过 |
| 证据清单 | `ROOT/evidence/evidence-manifest.sha256` 覆盖 89 个常规证据文件及归档的原生面板 plist，清单 SHA-256 `c78a48a7ff8cd206f4d8ab97d8cb4fd0432de9f5e1824f6b0c00746c2d9c6e3f` | 已留证 |

临时验收驱动曾遇到 AX 节点定位与 macOS 原生面板参数问题，均在工具侧调整后完成，未发现对应源码缺陷。上述结果只证明新包在临时 HOME 下的真实模型双布局流程通过；`next_acceptance.txt` 仍为 `pending`，外观对照、真实 MCP/扩展、SSH 主机、系统代理恢复与其余 R06 缺口仍未验收。

## 六、剩余缺口与收口条件

| 优先级 | 范围 | 剩余缺口 | 收口条件 |
| --- | --- | --- | --- |
| 正式放行门禁 | 全组 | 新隔离包真实模型双布局 E2E 已完成；`next_acceptance.txt` 仍为 `pending`，日常正式版对照缺失，真实外部集成与其余 R06 功能缺口未闭合 | 补齐 S13/S14/S15 实效列、日常正式版同场景证据及剩余功能缺口，再由用户确认正式放行 |
| 阻断 R06 验收 | Workflow 与 `test_flow` | `desktopToolDispatch.ts` 无生产工具分发 case，Workflow 面板绕过审批链，`test_flowResult` 未由 `App.tsx` 注入 | Agent 发起 `workflow`、`test_flow` 时经过统一审批、Plan 拒绝、证据账本与真实执行器，且独立面板和 Agent 入口行为一致 |
| 阻断 R06 验收 | MCP | 序列化丢失未知字段与 `__michael`/`__openlumind` 元数据，缺坏配置打开/重置、项目 `.mcp.json` 合并视图、热门注册表、停用与孤儿恢复 UI | 增加原文件无损保留和往返测试，补齐入口与错误操作，新包实测配置不丢字段 |
| 阻断 R06 验收 | Skills | 缺常驻/按需目录注入、常驻全文注入、手动触发、来源/星数、frontmatter 三项语义与官方/GitHub 市场 | 先决定用户目录与项目目录范围，再接通真实 Agent 目录注入和调用门禁，市场调用遵守外网边界 |
| 阻断 R06 验收 | Extensions | 缺原版 Worker 宿主、权限执行、命令面板贡献、状态栏与停用清理闭环 | 真实扩展在隔离 Worker 中启用、执行命令、请求权限、停用并移除状态栏，非法权限与路径访问被拒绝 |
| 阻断 R06 验收 | REA | 缺 MCP 页内卡片、顶栏徽章与快捷关闭，真实审批与 `discover_tools` 同轮热工具同步未在新包验收 | 以已授权样本完成开关、合规、重连、发现的工具当轮可调用，高危操作弹审批，关闭后零残留 |
| 阻断 R06 验收 | Replay | 合并组只读取末条 assistant 的附件，较早 assistant 附件可能丢失 | 用含多 assistant、附件、工具调用、通知和受保护元数据的长 transcript 做持久化与重载回归 |
| 对齐缺口 | SSH | 缺原版独立 xterm 浮层、完整命令输入与口令自动填充，真实主机未验收 | 使用临时 HOME 和授权测试主机验证连接、取消、错误、退出码与钥匙串，不记录口令 |
| 对齐缺口 | Proxy | 缺筛选、请求/响应头详情、编辑重发、CA 一键信任与完整清空体验 | 在隔离 macOS 网络环境验证启动、抓流、重发、停止、异常恢复与系统代理原配置逐项复原 |
| 对齐缺口 | Diagnostics | 原版等价入口证据不足，`check_errors` 仍为本地占位返回 | 补日常正式版证据后决定保留或裁剪。若保留，需接入真实错误源并标注占位边界 |
| 对齐缺口 | Memory | 标签页与文件编辑器偏离原版单页模态，缺核心记忆编辑、统计与统一保存 | 产品决定原版单页或增强模式，接通 `core_memory_*`、核心用户/项目记忆与统一保存 |
| 文档与提示 | Labs / Settings | `LabsTab.tsx` 将 Workflow / `test_flow` 写为「已接入」，与生产分发缺口的现状不一致 | 接通执行链后保留文案，否则改为未接入或待验证，避免误导用户 |

## 七、S13 / S14 / S15 场景验收表

| 场景 | 源码与当前证据 | 外观 | 交互 | 实效 | 剩余动作 |
| --- | --- | --- | --- | --- | --- |
| S13 插件与能力 | MCP 空根、编辑重连、日志、CAS、原子写和恢复回归通过。Skills 有 CRUD 管理但缺运行语义。Extensions 有管理 UI，缺 Worker 宿主与命令贡献 | 未执行（缺日常正式版对照） | 通过（源码/单测，覆盖本轮 MCP 完整性修复；已入新包） | 未执行（真实 MCP 进程与扩展 Worker 尚未验收） | 补 Skills/Extensions 主链，运行真实 MCP 与隔离扩展，录制原版与 Next 同屏操作 |
| S14 工作流与专项 | REA 坏配置保护、策略同步、统一锁序与事务回滚回归通过。Workflow 解析与执行器存在，生产工具分发与审批未闭合。`test_flow` 只有骨架。Replay 存在附件归属缺口 | 未执行（缺日常正式版对照） | 部分通过（REA 事务与解析器单测，Workflow/test_flow 入口不完整；已入新包） | 未执行（生产工具链未闭合） | 先打通 `workflow`/`test_flow` 分发与 `testFlowResult`，再补原版入口、REA 卡片与徽章、长会话 Replay |
| S15 远程与代理 | SSH argv 白名单、Proxy 状态机、运行代次、停止回读、fail-closed 主服务解析与 Rust 恢复事务有测试。未连接真实 SSH 主机，未启用系统代理或信任 CA | 未执行（缺日常正式版对照） | 部分通过（源码/单测，已入新包） | 未执行（需隔离网络、临时 HOME 与授权测试主机） | 使用测试主机与隔离 macOS 网络逐项录制取消、失败、恢复与清理，并比较原版交互 |

## 八、外网、设备与产品决策边界

### 8.1 需要产品拍板

| 议题 | 现状 | 待决定 |
| --- | --- | --- |
| Skills 目录 | Next 扫描用户与项目目录，原版只扫描用户目录 | 收回单用户库，或正式定义项目 Skills 隔离与优先级 |
| MCP 元数据 | Next 重建 JSON 会丢弃未知字段与旧品牌元数据 | 是否承诺未知字段和 `__michael`/`__openlumind` 元数据无损往返 |
| MCP 项目配置与市场 | Next 缺合并视图、停用恢复和热门注册表 | 是否恢复原版项目 `.mcp.json` 合并展示与在线注册表 |
| 扩展市场 | Next 三页签与在线市场合并，原版独立首页与市场入口 | 保留增强结构，或恢复原版入口层级 |
| Workflow 与 REA 入口 | Next 增加独立页签，原版走工具入口、MCP 卡片和顶栏徽章 | 独立页是否保留为增强入口，同时补回原版入口 |
| Memory 形态 | Next 标签页文件编辑器，原版单页四段编辑 | 以原版单页替换，或明确双模式与切回入口 |
| Diagnostics | Next 新增综合页，原版等价入口证据不足 | 保留为 Next 增强能力，或补证后按原版裁剪 |
| SSH 命令输入 | Next 采用严格 argv 白名单，不保留完整 `ssh` 粘贴 | 接受更严格安全模型，或补受控解析器兼容完整命令 |
| Proxy 缓存上限 | 原版 3000 条，Next 默认 300 条 | 决定是否对齐原版容量与内存占用 |

### 8.2 外部与系统边界

- 在线 MCP、Skills 与 Extensions 市场会访问 GitHub 或官方源。执行前须记录 URL、次数与结果，不把普通本地验收扩大为新增外网发布动作。
- API Key、MCP 环境变量、SSH 密码与私钥口令、Proxy 请求头均不得写入普通文档、日志、截图或 Git。验收截图须遮蔽敏感字段。
- 真实 SSH 验收只使用临时 HOME 和明确授权的测试主机，不运行破坏性远端命令，不读取用户私钥内容。
- mitmproxy、CA 信任和 macOS 系统代理会改变本机网络。只能在隔离验收环境执行，保留备份并在结束或失败后核验恢复。
- TCC、辅助功能、屏幕录制、Apple Events、真实签名 WKWebView、字体、缩放和系统材质需要单独人工验收。网页预览或 SSR 结果不能代替。
- 本轮已完成静态清点、源码修复、全量源码门禁、隔离包构建与真实模型双布局 E2E。公开网络动作仅包含一次经授权的 `web_search`；没有发起外部市场请求，没有连接 SSH 主机，没有修改系统代理或信任证书。

## 九、复验命令

以下命令用于下一位执行者检查源码、文档与回归状态。实际构建和系统级测试须在授权与隔离条件下执行。

```sh
git status --short --branch
git diff --check

cd product/app
node --test \
  test/next-r01-model-parity.test.mjs \
  test/next-r06-mcp-parity.test.mjs \
  test/rea-workflow-game.test.mjs \
  test/p5-ssh-proxy.test.mjs
npm run typecheck:next
npm run verify:ipc
npm run verify:arch

cd src-tauri
cargo test --locked --lib

cd ../automation-framework
cargo test --locked --lib

cd ../../..
bash product/recon/run_offline.sh
OPENLUMIND_INDEPENDENCE_RULES="$PWD/.git/next-audit/rules-v3.json" \
OPENLUMIND_INDEPENDENCE_RULES_SHA256=44b661ec18941c456903f89205f9cd429f3fb8425ae2fb041929b6366d9e756f \
  node product/app/scripts/verify-next-independence.mjs \
    --phase source --require-integrity
cat product/scripts/next_acceptance.txt
```

验证判定要求：

1. 定向 Node 测试全部通过，且新增逻辑有对应断言，不以退出码代替断言内容检查。
2. `typecheck:next`、`verify:ipc`、`verify:arch`、两个 Cargo 套件和离线门禁均通过。
3. `git diff --check` 无输出，确认本次文档未夹带其他文件改动。
4. 新隔离包须记录包路径、版本、四二进制摘要与扫描结果。本轮真实模型双布局 E2E 已完成并留证；S13、S14、S15 的真实 MCP/扩展、Workflow/REA 与 SSH/系统代理实效复验仍未完成。
5. `next_acceptance.txt` 只在完整验收与用户确认后变更，不得由实现者自行改为 `accepted`。

## 十、交接说明与不确定项

- 本目录没有独立 `r01-*.md`，R01 记录位于 `r00-baseline-inventory.md` 第 3 节，本轮分组倍率修复已补充登记到本文件 D01。
- 本文件的原版判断基于锁定提交源码。未取得日常正式版，无法确认原版在线市场、REA 卡片、抓包面板、Workflow 工具入口和 Memory 入口在正式版中的实际可见条件与外观。
- 原版 `renderCaptureTool` 存在但未登记到 `FEATURE_TABS` 或 renderer 表。该函数可能通过其他页面或被正式版额外补丁调用，当前证据不足，不能直接判定正式版可见。
- 原版 `_stopCaptureRuntime` 在 `proxyStop()` 后再次调用 `proxySetSystemProxy(false)`。是否会导致重复恢复或误关用户代理，需要结合正式版后端与实机记录确认，Next 当前实现已主动消除这一不确定链路。
- REA 的 `patch_rea_mcp_hooks.py` 证明锁定提交包含审批与 `discover_tools` 热同步补丁源码，但无法仅凭仓库确认日常正式版已实际打入该补丁，因此 B09 保留证据不足分类。
- 已知残余边界：CAS 与配置写锁为进程内机制，外部编辑器或多应用进程并发仍存在检查到写入的跨进程窗口；`expectedRevision` 为兼容旧调用保留可选，仓库内调用点均已携带；`rea_module_save_state` 不再接受直接修改 `enabled`；CAS 成功后若最终文件写入失败，钥匙串可能留下未引用映射；极端退出路径若绕过 `ExitRequested`，REA 自动关闭依赖下次启动 reconcile。
- 验收工具边界：临时 E2E 驱动曾遇到 AX 定位和原生面板参数问题，已通过工具侧调整解决，未发现对应产品源码缺陷。macOS 原生文件面板偏好曾写入真实 HOME 的 `ai.openlumind.next.plist`，已归档并恢复；该现象不属于业务数据泄漏，但后续原生面板验收仍需保留真实 HOME 前后对照。
- 本轮源码已提交于 `e9c255c1`，新隔离包已从该提交的干净副本构建；后续接手仍须先重新检查 `git status`、`git diff --check` 与目标文件内容，避免把本清单快照当成后续 HEAD。

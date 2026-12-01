# design/ — 设计内容索引

这里只有**设计与证据**：为什么这样做、从二进制/运行时里看到了什么、做到哪一步。可运行的代码在 [`../product/`](../product/README.md)，官方样本在 [`../reference/`](../reference/)。

先读哪个：现在做什么 → [`development/10_OpenLumind_1.0.md`](development/10_OpenLumind_1.0.md)；产品是什么 → [`../PRODUCT.md`](../PRODUCT.md)；做到哪一步 → [`status/复刻进度总览.md`](status/复刻进度总览.md)；某个结论凭什么 → `casebook/hypotheses.md` 里对应的 H 编号。`reverse/`、`casebook/`、会话日志和旧交接是当时的记录，不改写成今天的口径。和 10 冲突时以 10 为准。

## architecture/ — 设计方案

| 文档 | 内容 |
|---|---|
| [OpenLumind自定义模型模块设计.md](architecture/OpenLumind自定义模型模块设计.md) | 自定义模型全链路：UI 配置 → 注册表 → 显示名/上游名分离 → 协议翻译 → 上游 |
| [大脑本地化解决方案.md](architecture/大脑本地化解决方案.md) | 用本地网关复刻云端 `assemble_into` 的总体方案 |
| [本地化客户端构建方案.md](architecture/本地化客户端构建方案.md) | 当时的三种做法。不要按其中的 0.3.90 重编译当现在的客户端 |
| [知识检索注入+子代理提示词_实现方案.md](architecture/知识检索注入+子代理提示词_实现方案.md) | 知识 RAG、子代理人格、工具预算的注入实现 |
| [能做到多像_一致性边界.md](architecture/能做到多像_一致性边界.md) | 可观测边界：哪些能等价、哪些永久封顶 |
| [更新应对与增量追踪.md](architecture/更新应对与增量追踪.md) | 当时的差分方法。现在官方大版本只作选材，不换安装包，见 10 |
| [官方模式定义_0.14.31.md](architecture/官方模式定义_0.14.31.md) | agent 模式与语义旗标的官方定义还原 |
| [OpenLumind浏览器桥.md](architecture/OpenLumind浏览器桥.md) | 扩展 ↔ native host ↔ 应用的控制通道设计 |
| [提示词装配升级_0.14.7到0.14.31v3.md](architecture/提示词装配升级_0.14.7到0.14.31v3.md) | 把网关提示词装配从 0.14.7(v2) 升到 0.14.31(v3 prompt_graph) 的路线与步骤（H-0039） |

## development/ — 开发文档

| 文档 | 内容 |
|---|---|
| [development/README.md](development/README.md) | 开发文档集入口、阅读顺序、总原则、当前关键事实 |
| [01_架构与职责边界](development/01_架构与职责边界.md) | 客户端/网关/逆向证据/官方样本职责，控制面与执行面边界 |
| [02_源码基线与构建运行](development/02_源码基线与构建运行.md) | 两条构建链怎么工作。要打开的包只走现在这份 dist，不跑源码交换 |
| [03_本地网关与模型控制面](development/03_本地网关与模型控制面.md) | 模型请求走网关的理由、生命周期、健康契约、模块化方向 |
| [04_提示词工具知识注入](development/04_提示词工具知识注入.md) | 提示词/工具/知识真源、注入规则、资源 parity 守卫 |
| [05_客户端执行面与浏览器桥](development/05_客户端执行面与浏览器桥.md) | Rust/Tauri 本地能力、深链、浏览器控制链与安全边界 |
| [06_测试守卫与验收](development/06_测试守卫与验收.md) | 测试分层、变异验证、运行态 smoke、UI 验收缺口 |
| [07_分支提交与交付流程](development/07_分支提交与交付流程.md) | main/短分支/长期 feat、提交合并纪律、冻结包交付闭环 |
| [08_安全边界与凭据](development/08_安全边界与凭据.md) | MSE、lc1、浏览器 token、上游密钥、脱敏与同用户边界 |
| [09_补丁迁移与开发路线](development/09_补丁迁移与开发路线.md) | 当时的补丁清单和迁移里程碑。下一步以 10 为准，不把旧界面编成发布链 |
| [10_OpenLumind_1.0](development/10_OpenLumind_1.0.md) | 1.0 合同：五步做进现在这个包，不编旧界面 |
| [11_开发期快速迭代（提案）](development/11_开发期快速迭代_提案.md) | 已验证入口：网关源码直跑、壳生成独立调试包、当前 dist 静态预览 |

## reverse/ — 逆向结论与证据

| 文档 | 内容 |
|---|---|
| [MrDayOne-RE-report.md](reverse/MrDayOne-RE-report.md) | 逆向总报告：身份、架构、IPC、工具面、签名姿态 |
| [MrDayOne-vs-source-diff.md](reverse/MrDayOne-vs-source-diff.md) | 二进制与 0.14.7 源码的逐项对照 |
| [0.14.31_模块清单与0.14.7差分.md](reverse/0.14.31_模块清单与0.14.7差分.md) | 125 模块清单与版本差分（backlog 硬底数） |
| [0.14.31复刻可行性评估.md](reverse/0.14.31复刻可行性评估.md) | 可复刻性与上限评估（分层结论） |
| [browser_ext_协议与重建.md](reverse/browser_ext_协议与重建.md) | 浏览器扩展 OPS 协议、4 字节帧、重建实现 |
| [gateway_route_逆向.md](reverse/gateway_route_逆向.md) | 客户端 → `127.0.0.1:47621/{look,run}` 与 `x-ide-*` 头族 |
| [lc1_逆向结论与local_crypto替换.md](reverse/lc1_逆向结论与local_crypto替换.md) | `lc1:` 落盘加密：格式、AAD=表名、替换实现 |
| [secret_vault_逆向.md](reverse/secret_vault_逆向.md) | Keychain 凭证仓 |
| [session_registry_逆向.md](reverse/session_registry_逆向.md) | 会话注册表 |
| [machine_status_disk_space_逆向.md](reverse/machine_status_disk_space_逆向.md) | 机器状态 / 磁盘字段 |
| [运行时数据字典_实测.md](reverse/运行时数据字典_实测.md) | 磁盘与内存数据模型实测字段 |
| [运行态契约_真实客户端抓包.md](reverse/运行态契约_真实客户端抓包.md) | 真实客户端流量形状、UI 实证、两条判断的撤回 |
| [providerMode_custom_验证结论.md](reverse/providerMode_custom_验证结论.md) | `providerMode=custom` 的行为验证 |
| [会员与自定义模型对提示词注入的影响_结论.md](reverse/会员与自定义模型对提示词注入的影响_结论.md) | 登录态/会员态如何改变提示词注入 |
| [加密强度评估_军规级.md](reverse/加密强度评估_军规级.md) | MSE 与 lc1 的密码学强度评估 |
| [技能与工具_本地vs云端_证据.md](reverse/技能与工具_本地vs云端_证据.md) | skills/tools 的来源差异证据 |
| [当前客户端0.14.31_提示词路径核查.md](reverse/当前客户端0.14.31_提示词路径核查.md) | 0.14.31 中提示词的取用路径核查 |
| [gap_T1_purelogic_V1.md](reverse/gap_T1_purelogic_V1.md) · [gap_T2_purelogic_V1.md](reverse/gap_T2_purelogic_V1.md) · [gap_T2_orchestration_V1.md](reverse/gap_T2_orchestration_V1.md) | T1/T2 纯逻辑与编排缺口 |
| [gap_modules_V0V1_inventory.md](reverse/gap_modules_V0V1_inventory.md) | 缺口模块的 V0/V1 盘点与下一步判别实验 |
| [复刻作战地图.md](reverse/复刻作战地图.md) | 版本有序 backlog（每簇一批） |
| [新增源码_0908_v0.4.14_评估.md](reverse/新增源码_0908_v0.4.14_评估.md) | 0908 源码基线评估 |
| [客户端逆向_范围与工作计划.md](reverse/客户端逆向_范围与工作计划.md) | 逆向范围与计划 |
| [四项收口_worklog队列_响应字段_标题_配额.md](reverse/四项收口_worklog队列_响应字段_标题_配额.md) | 上一轮四项未证的收口：bootstrap 复活、worklog 队列（CORS+提交判据）、两个端点契约、标题串表、配额护栏 |
| [远端可拉取资产盘点.md](reverse/远端可拉取资产盘点.md) · [云端资产获取_结果与用法.md](reverse/云端资产获取_结果与用法.md) | 可下载资产盘点与抓取结果 |

## ops/ — 运行与交付

| 文档 | 内容 |
|---|---|
| [发布与回滚清单.md](ops/发布与回滚清单.md) | 发布前检查、构建安装、四项验收、回滚与常见失败对照 |
| [OpenLumind本地化运行手册.md](ops/OpenLumind本地化运行手册.md) | 安装、启动、接自定义模型的操作手册 |
| [交付说明_OpenLumind.md](ops/交付说明_OpenLumind.md) | 交付物清单、验收口径、目录职责 |

## status/ — 进度与交接

| 文档 | 内容 |
|---|---|
| [复刻进度总览.md](status/复刻进度总览.md) | 进度主索引（living document，含口径校准） |
| [模块缺口_状态与验证.md](status/模块缺口_状态与验证.md) | 模块级状态与验证矩阵（V0→V3） |
| [运行态V3验证.md](status/运行态V3验证.md) | V3 端到端验证记录 |
| [UI验收_20261201.md](status/UI验收_20261201.md) | 客户端 UI 验收快照：五项矩阵、截图/状态/流量三份证据、被动快照的限制 |
| `status/evidence/` | 运行态证据原件：浏览器簇 V3 两轮输出、app UI 截图 |
| [构建与运行状态.md](status/构建与运行状态.md) | 构建链与运行现状 |
| [session_log_2026-12-01_OpenLumind.md](status/session_log_2026-12-01_OpenLumind.md) | 本轮会话日志：目录重整、四项收口、P0–P4、CAP 复核（17 个提交） |
| [session_log_2026-11-30_OpenLumind.md](status/session_log_2026-11-30_OpenLumind.md) | 当日会话日志（含三段续） |
| [handoff_2026-11-30_OpenLumind.md](status/handoff_2026-11-30_OpenLumind.md) · [handoff_2026-11-30_goal85.md](status/handoff_2026-11-30_goal85.md) · [handoff_逆向.md](status/handoff_逆向.md) | 三个阶段的交接文档 |

## casebook/ — 逆向案例本

| 路径 | 内容 |
|---|---|
| `case.json` | 案件台账：目标二进制（sha256）、证据 E-xxxx、结论 F-xxxx、轮次摘要与状态 |
| `hypotheses.md` | 假设账本 H-0001…：每条含判别实验与结论（含被证伪/撤回的） |
| `symbols.md` | 符号表：地址/函数/字段 → 语义，标注置信度与证据 |
| `timeline/` | 27 个发行版的二进制时间线与差分（主表 [timeline.md](casebook/timeline/timeline.md)） |
| `cloud2/` | 云端 API 资产快照（models/changelog/builds…） |
| `notes/` | 专题笔记：[2026-11-30-openlumind-localization.md](casebook/notes/2026-11-30-openlumind-localization.md)（本地化实施记录与证据） |
| `triage/` · `extracted/` · `dumps/` | 首次分流、抽取产物与内存转储（大件按需保留） |

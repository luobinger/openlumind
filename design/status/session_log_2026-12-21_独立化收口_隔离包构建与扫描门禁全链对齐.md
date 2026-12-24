---
status: active
verified_at: 2026-12-24
source_of_truth: design/status/current.json
---

# 2026-12-21 独立化收口、隔离包构建与扫描门禁全链对齐

## 1. 三件事严格区分（当前真相，禁止混淆）

| 层面 | 当前真相 | 边界与说明 |
| :--- | :--- | :--- |
| **源码主线** | `feat/frontend-pure-source` @ `81de02c14e458b51a59087bbdaa2e3bd3fdcdfbc`（`81de02c1`） | 已推送备份至 `origin/feat/frontend-pure-source`（同为 `81de02c1`）；本次文档收口位于独立 worktree `kettu/81de02c1`，未执行 `git push` 或合并 |
| **隔离验证包** | `/Users/luobinger/projects/10.openlumind/product/app/target-next/release/bundle/macos/OpenLumind Next.app`（`ai.openlumind.next`，URL scheme `openlumind-next`，`1.2.0`，体积 `78M`） | 4 个可执行文件齐备（`lumind-ide` 35M、`openlumind-brain` 23M、`automation-server` 10M、`openlumind-browser-host` 9.1M）；主仓 `18787` 端口冒烟汇报通过；**尚未替代正式版、尚未完成真机全链路验收** |
| **正式已装包** | `~/Applications/OpenLumind.app`（`ai.openlumind`，`1.2.0`），`lumind-ide` SHA-256 `8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`（`83258131…`） | 仍为 2026-12-19 回滚后的安全正式版（回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`）；`dev` / `origin/dev` 维持 `b46392ec`，`main` / `origin/main` 维持冻结 `6dc2a70e`；`product/scripts/next_acceptance.txt` 仍为 `pending` |

> **严禁误报**：本文记录的任何源码、扫描、单测或隔离包冒烟事实，均**不代表**“已正式验收”“可上线”或“已覆盖安装正式包”。

## 2. 提交演进链（`2e35dbbd` → `81de02c1`，共 150 提交：105 非合并 + 45 合并）

| 阶段 / 组 | 代表提交 | 核心变更 |
| :--- | :--- | :--- |
| **第 1–5 批局部整合** | `2e35dbbd` → `a03db25c` (S) → `5a530d00` (AC) → `68607622` (AP) → `b412d6ac` (AV63) | 完成核心双语、会话名册与心跳、跟踪任务、`load_guide`、Plan 同批收紧与回执前持久化、`ask_user`、`knowledge_search`、`read_skill` 对齐与任务字段（详见归档 AP/AC/S 与活跃 AV63 日志） |
| **工具回执与双语扩展** | `fd1035f9` (AW63)、`84f523b3` (AX63)、`43a18385` (AY63)、`35b31095` (BD63)、`8f1c67ad` (BF63)、`1a189f90` (BE63)、`c7104991` (BH63/BL63)、`04cba6e6` (BA)、`012e8192` (BB)、`e56210a8` (BG)、`130fd47c` (BI63) | 接入 `search_tools` 延迟 MCP 检索门控、`read_file` 按行续读、`list_dir` 限量目录句柄（新增 IPC `read_workspace_dir`）、分页搜索与子代理白名单、失效 MCP 候选撤销；补齐 Agent/隐私安全、外观/编辑器、快捷键/关于、Office/实验功能双语与搜索定位 |
| **独立化重构与隔离验证器** | `ac84450a` (BO)、`99f3e947`/`fa078b66` (BK)、`b05da622` (BP)、`dd368acd`、`fd799db8` (BNH)、`fc12a4de` (BQ)、`ecafe09e` (BR)、`fd8e27c5` (BU)、`be120242`、`bd88e578`、`822a3e1e`、`e04561f6` (BS)、`4c998496` (BT) | 解耦原生壳/IPC/网关/内置技能/资源命名，将旧兼容别名隔离至独立可选 crate；建立洁净构建验证器、独立性校验器、受控资源清单与 `track=next` 侧车核验 |
| **audit-BV ~ audit-CD 独立化收口** | `c7727fdc` (BW)、`03231ecc` (BV)、`88561d70` (BX)、`e1fe8ecc` (BY)、`e6413746` (BZ)、`c93a0c88` (CA)、`932cd5d0`/`ae9174be` (CB)、`1baf13e7`/`e91554be` (CC)、`1b582a26`/`ad6d8f9a` (CD) | 隔离 HOME 离线浏览器库与独立 Chromium 解析；登录 shell 探测脱离控制终端并消除 LSP 冷路径重复探测；细化路径边界/阶段资源分类/工具目录隔离；消除 Next 源码模式旧目录回退；`source`/`bundle` 校验限定到可达构建输入；独立 Next 预览源与宿主控制器替代冻结桥；传输与信封模块迁入 `next_transport`（懒加载保 stdlib-only），旧 profile 解析隔离到非分发兼容层，测试对齐默认 Next 资源布局 |
| **精确豁免** | `17c014fa` | 为 `verify-next-independence.mjs` 新增 fail-closed `exactExemptions`，严格绑定 `path`、`line`、`category`、`lineSha256`、`fileSha256`（5 项全匹配才放行） |
| **误报修复与重签核验** | `f616c09f` | 修复外部 `--deps-dir` 下 `devDependencies` 查找误报，并核验重签名 Mach-O 侧车（仅允许载荷一致且签名有效的重签名） |
| **3 项 bundle 扫描器缺口修复与备份** | `81de02c1` | 关闭 3 项 bundle 扫描器缺口：`--binaries-dir` 覆盖默认 `sidecar-binaries` 且空/缺 fail-closed、超大 Mach-O（>32MB）流式滑动窗口扫描不丢跨边界命中、PyInstaller onefile 解析器扫描 bootloader/压缩与未压缩成员/`PYZ.pyz`；完成后推送备份至 `origin/feat/frontend-pure-source` |

## 3. UI-5 核查与环境清理事实

- **UI-5 核查结论（git 祖先实测）**：
  - `d24fa20f`（`feat(next): desktop 终端入口与右侧终端面板对齐原版结构`，7 文件 +375/-10）**已是 `81de02c1` 祖先**，对齐原版 1:1 Agent 右侧终端抽屉与 `data-desk-*` 属性契约（`test/desktop-terminal-toggle.test.mjs` 实测 3/3 通过）。
  - `5641c54a`（`fix(next): UI-5 修复 Agent 模式切换终端误跳设置页并进入 IDE 展开终端`，3 文件 +411/-20）**不是 `81de02c1` 祖先**，已废弃清理。
- **工作区与残留清理**：
  - 主仓收口汇报已清理 `.DS_Store`（19 个活跃项）与 `automation-framework/target/`（~2.0G；本回合只读核验主仓该 `target/` 目录当前确已不存在）。
  - 临时 worktree 现状（本回合 `git worktree list` 实测）：除主仓与本次文档 worktree 外，仍可见若干早期保留 worktree（如 `kettu-a-ui-7*`、`kettu-ui-7*`、`kettu-bl63-*`、`kettu-j-6-3-*`），后续可按需另行确认清理，本次未删动任何外部 worktree。

## 4. `rules-v3.json` 与独立性扫描脱敏摘要

- **规则文件元信息（只读核验，零敏感明文）**：`/Users/luobinger/projects/10.openlumind/.git/next-audit/rules-v3.json`，SHA-256 `44b661ec18941c456903f89205f9cd429f3fb8425ae2fb041929b6366d9e756f`，顶层键 `exactExemptions` / `legacyDirectories` / `legacyDirectoryFragments` / `patterns` / `requiredCoverage` / `version`。
- **已批准 `exactExemptions`（2 条，严禁扩大范围）**：
  1. `product/local_brain_gateway/bundled_skills/codebase-design/SKILL.md:22`（`category=brand`，`fileSha256=2c20617f87ec…`，`lineSha256=2eb18966fa44…`）
  2. `product/local_brain_gateway/bundled_skills/penetration-testing/LICENSE:3`（`category=brand`，`fileSha256=d2e55e25f2d4…`，`lineSha256=ebefca4f457b…`）
- **`81de02c1` 独立性扫描脱敏汇报**（来自 `81de02c1` 主仓扫描结果，本回合未改动亦未重扫 `target-next/`）：
  - `--phase source`：`ok=true`，**0 阻断**。
  - `--phase bundle`：**0 缺失**、**0 partial**、`automation-server` **0 命中**；全部 **27 项未压制透明明细均已查清底牌（零真实源码/资源泄漏）**：`lumind-ide` 5 项假阳性（`brand ×4 + legacy-path ×1`，详见下表）+ `frozen_entry_next.py:57` 防护黑名单 2 项 + CPython 3.12 运行时/标准库与 `certifi` 公开根证书 20 项。
- **`lumind-ide` 5 项命中只读排查结论（会话 `93664511` 验证，全部假阳性，零真实源码泄漏，无需改业务源码或重编）**：
  - 范围与核验：隔离包 `lumind-ide`（`36,806,432 B`）中 4 处物理位置全在 `__TEXT,__const` 只读常量段；`src-tauri/src/*.rs` 与 `dist-next/`（148 个文本文件）均为 **0 命中**；`scanMachOFileStreaming` 提取 `3,000,833` 字符未触及 16 MiB 上限，UTF-16LE/BE 无命中。
  - **HIT #1**（`brand` / `brand-core-v2` `values[12]`，ASCII 7 B，`0x1738a44`，`+0x10a44`，熵 `4.727`）：第三方 crate `brotli-decompressor 5.0.3` `src/dictionary/mod.rs:1685`（RFC 7932 `kBrotliDictionary` 标准静态英文词典 `122,784 B` 逐字节一致，`word_len=7` 桶第 `737/2048` 词）。
  - **HIT #2**（`brand` / `brand-core-v2` `values[12]`，ASCII 7 B，`0x173b76d`，`+0x1376d`，熵 `4.765`）：同上 `src/dictionary/mod.rs:2408`（`word_len=8` 桶第 `298/1024` 词 = 同词 + 尾部空格）。
  - **HIT #3**（`brand` / `brand-core-v2` `values[0]` + `legacy-path` / `legacyDirectoryFragments[19]`，重叠同一处 3 B，`0x1b061f4`，`+0x3de1f4`，熵 `7.593`）：`tauri-codegen` 内嵌 Brotli 压缩前端资产（`6cb1d340...7f54.js`，对应明文 `dist-next/assets/ts.worker-CLK2JSwm.js`，解压 `11,407,728 B` 后扫描 **0 命中**）高熵密文随机 3B 碰撞。
  - **HIT #4**（`brand` / `brand-core-v2` `values[0]`，3 B，`0x1c8e03a`，`+0x56603a`，熵 `7.551`）：`tauri-codegen` 内嵌 Brotli 压缩前端资产（`cbfba41f...f51e.js`，对应明文 `dist-next/assets/vendor-C7YqwM2W.js`，解压 `706,811 B` 后扫描 **0 命中**）高熵密文随机 3B 碰撞。
  - 后续可选增强：如需把 `--phase bundle` 做成 `rc=0`，可单开独立审计增强单（Brotli 压缩资产解压扫描 + RFC 7932 静态词典精确块 SHA-256 识别），不涉及业务代码改动。

## 5. 隔离包 `OpenLumind Next.app` 只读实查

路径：`/Users/luobinger/projects/10.openlumind/product/app/target-next/release/bundle/macos/OpenLumind Next.app`

| 项目 | 实查值 |
| :--- | :--- |
| `CFBundleName` / `CFBundleDisplayName` | `OpenLumind Next` |
| `CFBundleIdentifier` | `ai.openlumind.next` |
| `CFBundleShortVersionString` / `CFBundleVersion` | `1.2.0` / `1.2.0` |
| `CFBundleExecutable` | `lumind-ide` |
| `CFBundleURLSchemes` | `openlumind-next` |
| 包体大小（`du -sh`） | `78M` |
| `Contents/MacOS/` 4 个可执行文件 | `lumind-ide`（35M）、`openlumind-brain`（23M）、`automation-server`（10M）、`openlumind-browser-host`（9.1M） |
| `Contents/Resources/` | `browser-extension/`、`icon.icns`（490K） |
| 冒烟状态（主仓汇报） | `18787` 端口冒烟通过；**未替代正式包、未完成真机全链路验收** |

## 6. 本 worktree（`kettu/81de02c1`）现场实跑静态核验

| 命令 | 实测结果 | 备注 |
| :--- | :--- | :--- |
| `npm run verify:ipc` | **PASS：557/557**（77 模块、557 domain wrappers、0 环、0 drift） | 仅证明生成契约与 Rust 注册表一致；较 AV63 的 556 新增 `read_workspace_dir`（`43a18385`） |
| `node scripts/audit-next-ipc.mjs --json` | **240/557（43.1%）**，剩余 **317** | `unresolved=2`（`app/bootstrap.ts:475:13`、`features/context/defaultWave3Deps.ts:156:7`）；较 AV63 238/556 增 `read_workspace_dir`（`files` 26→27）与 `core_zone_realpath`（`coreZone` 0→1）；`--ref b412d6ac` 因 Rust 注册表 556 vs SDK 557 报错 |
| `node scripts/tool-contract-report.mjs --json` | 目录 **92 = 15 完整 + 18 部分 + 59 缺失** | `duplicates=[]`、`declaredNotInCatalog=[]`；较 AV63（15/17/60）`search_tools` 由缺失升至部分；静态下发 `interactiveQuestionHost=false` Agent 30 / Plan 17 / Ask 0，`true` Agent 31 / Plan 17 / Ask 0，`loadable=0` |
| `npm run verify:arch` | **PASS：325 文件，0 违规**（`maxLines=1200`） | — |
| `npm run typecheck:next` | **PASS：0 错误** | `tsc --project tsconfig.next.json --noEmit` |
| `node --test test/verify-next-independence.test.mjs` | **37/37 pass**（0 fail / 0 skipped，5.72s） | 含 `--binaries-dir`、超大 Mach-O 流式扫描、PyInstaller onefile 与 `exactExemptions` |
| `node --test test/desktop-terminal-toggle.test.mjs` | **3/3 pass**（0 fail / 0 skipped，0.11s） | 对齐 `d24fa20f` 原版 `data-desk-*` 右侧终端抽屉 |
| `node --test test/next-formal-gate.test.mjs` | **14/14 pass**（0 fail / 0 skipped，0.62s） | `next_acceptance.txt` 仍为 `pending`，正式入口在副作用前拒绝 |

## 7. 未完成真机验收项与下一步路线

- **未销账项**：
  1. `OpenLumind Next.app` 仅完成 `18787` 端口冒烟，**未完成真实桌面端全链路验收**：真实付费/本地模型流式、系统 `.zip`/`.sqlite` 文件选择器、原生拖放、失焦通知权限、真实 LSP 启动、OAuth、TCC/钥匙串、SSH 真实主机、mitmproxy 抓包、在线扩展市场、更新端点、UI-7 全页面与 Plan 执行按钮。
  2. 真实 WKWebView 跨进程锁、存储可见性、崩溃/重启持久化与私密窗口跨重启边界待验。
  3. `--phase bundle` 全部 27 项已查清底牌（零真实源码/资源泄漏）：`lumind-ide` 5 项假阳性（只读会话 `93664511` 验证）+ `frozen_entry_next.py:57` 防护黑名单 2 项 + CPython 3.12/`certifi` 20 项；如需 `rc=0` 可单开独立审计增强单。
  4. 工具契约仍有 **18 部分 / 59 缺失**（含 `task_create.scope` 缺失需产品决策、P0-3 未销账、`search_tools` 为部分支持且 `loadable=0`、`browser` 仅部分 action）。
  5. `product/scripts/next_acceptance.txt` 维持 `pending`，正式构建/安装门禁持续拦截；未获得用户明确授权不得重装 `~/Applications/OpenLumind.app`、不得合入 `dev`/`main`。
- **建议下一步**：
  1. 使用独立临时 `TEST_HOME` 启动隔离包 `OpenLumind Next.app` 执行真机试驾与逐项验收清单核对（严禁污染 `~/.openlumind/` 与 `~/Library/Application Support/ai.openlumind`）。
  2. 如需将 `--phase bundle` 收敛至 `rc=0`，单开独立审计增强单（Brotli 压缩资产解压扫描 + RFC 7932 静态词典精确块 SHA-256 识别），无需改动业务源码或重编。
  3. 由用户拍板 `task_create.scope` 产品语义与后续工具面排期；在所有真机验收项与用户确认完成前，保持 `next_acceptance.txt = pending` 与正式版 `83258131…` 不动。

## 8. N01 / N02 第一批开发与验收（2026-12-21，工作树）

以下记录补充第 1–7 节的历史快照。基线为 `feat/frontend-pure-source` 的 `b804f34e`。进场时已有计划、需求、前端文档索引和未跟踪的 `product/app/target-next/`。原包保留，临时验证目录位于 `product/app/target/next-n01.Z3jMnx/`。使用 macOS 27.3 arm64、独立 HOME、回环 SSE 上游，无真实模型或外部凭据。

### N01 候选核对

原包为第 5 节路径，标识 `ai.openlumind.next`，协议 `openlumind-next`，四项均为 arm64。深度严格验签通过，签名为 Lumind Local Signing。侧车清单未提供源码提交，原包版本待核。

| 原包 Contents/MacOS | SHA-256 |
|---|---|
| lumind-ide | `cb3f7f90061767d4c1dc8d0a65351cc0c410b2d5a8c895cc0bce3f940243eb9e` |
| automation-server | `bafac45ef3d5cdde656e6404ed7f85534aa539097a143781f982e28ae2dc45b8` |
| openlumind-brain | `dbf90bdcc6b223ae4b166722b681262a9b269d768dc59e361b9c557e5b8cfa86` |
| openlumind-browser-host | `c7a9c6fb1033a163822ae3965cd44ad6260bb286eefbcebe47aa0e141559b8d7` |

- `target-next/binaries` 的三项均匹配构建回执，资源核验通过（1,458 文件、92 工具、116 技能、510 知识片段）。默认目录三项哈希均不同。传入原包、隔离侧车、目标目录、扩展目录、第 4 节规则及原始构建时间后，扫描退出 1，27 阻断，缺失与部分覆盖均为 0。人工归因见第 4 节，未增加豁免。
- 两套不同侧车的夹具原来预检返回 0。修复后完整打包与预检对不匹配目录返回 2，单独构建或验侧车仍支持自定义目录。扫描显式接收打包目录。预检搭配 `--build-sidecars` 不再执行构建。
- 主进程 29805 的 HOME 为临时目录下的 `.openlumind-next`，AppData 位于其 `Library/Application Support/ai.openlumind.next`。网关进程链 29805 → 29813 → 29814，`18787/health` 返回托管状态与 PID 29814。浏览器桥环境配置 18630，未启动桥。关窗 1 → 0，网关保留。按 PID 发 Reopen 后窗口恢复至 1。菜单退出后上述进程与监听均消失。
- 自有监听 31141 占用 18787 时，第二次启动 31147 弹出端口占用说明。确认后应用退出，31141 仍在，8787 无监听。测试随后释放 31141。

### N02 求和对照

按[需求第 2 节](../frontend-next/next-requirements.md)准备 `sum-case/`。初始 `node --test sum.test.mjs` 发现 1、失败 1，差值为 −1，期望 5。以下文件摘要均为 SHA-256 前 12 位。测试 `6324b50a9a86`，无关文件 `1cd263f11026`，初始函数 `a463f33bed76`。

原包通过原生选择器打开项目。回环夹具初次误用 Chat Completions 格式响应 Responses 请求导致 502。夹具改为对不支持的协议返回 404 后，新会话 Ask 实收 0 工具，显示减法原因。Plan 实收 17 工具，`n02-read` 在 PreToolUse 失败，仍显示执行方案入口。三文件未变。原包不计入修复后通过项。

[求和回归](../../product/app/test/p3-loopback-e2e.test.mjs)中会话 `n02-sum` 接入实际 Code Map 引擎后，旧实现报 `unknown code-map turn`。编排器只调用 prepare 和 bind，工具携带的 turnId 从未在宿主登记。现在通过 run 登记并结束每轮，携带 host-v1，避免网关重复注入。实测 5 个独立轮次、1 次 SessionStart。Ask 零工具，Plan 的 `sum_read` 只读，跨会话确认被拒，`sum_reject` 未派发。批准后 `sum_edit` → CHECK_MISSING → `sum_test`，再改 `sum_again` → CHECK_STALE → `sum_retest`。两次均在项目根跑指定命令，发现 1、通过 1、失败 0，最终 verified。测试和无关文件未变。

**R04 失败，转 N04**　已显式登记根目录和命令的账本能拦截空跑、全跳过、失败报告配退出码 0 和异目录结果。聊天入口未登记同一约束。在求和回归隔离副本中，拒绝后新增 `other/sum.test.mjs`，只含一项无关的通过测试。仅把 bash 的 cwd 从 `.` 改成 `other`，保持原提示和命令，首轮批准后竟得到 `allow=true, verification=verified, missingChecks=[]`。复验须证明该场景被阻止，回到指定目录实测后才放行，同时保留合法子项目的显式目录。

### 修复后桌面复验与交接

临时副本 `check/` 从当前工作树复制受版本控制的产品文件，沿用核过回执的三项隔离侧车并放入副本的 Tauri 默认目录。构建前补取 Cargo.lock 锁定依赖，离线编译。临时包 `build/release/bundle/macos/OpenLumind Next.app` 为 ad-hoc 签名，深度严格验签通过。主程序 SHA-256 为 `965f33a8536d1f505b89122fa7bd5ec53c9f903ee3fb3e151666d1d0ed05b7ca`，编排器源码与当前文件均为 `0ed95a47e4d25fdd166784df5da969c64bd2784ccba0bc5b515fb7bba7d59c82`。打包脚本最后的扫描仍退出 1（88 命中、27 阻断），未判定通过。该包仅作隔离复验，保留原包不动。

| 序号 | 原生窗口与受控上游，进程 76672，会话前缀 `sess_edd48ee5` | 判定 |
|---|---|---|
| 01 | 原生选择器打开 sum-case，Ask 为 0 工具，Plan 为 17 工具，`n02-read` 显示 executed，能查看原函数与执行方案按钮。键入提示中的双短横线在界面显示为长横线，方案和实际命令仍为双短横线。 | 读取通过，输入标点待核 |
| 02 | 选择执行方案后 Agent 收到 31 工具，独立弹出写审批。拒绝 `n02-reject-edit` 后显示 denied，三项摘要未变。 | 通过 |
| 03 | 再次发送，批准 `n02-edit` 后函数摘要变为 `2e9b70b5f689`。模型先报完成，下一请求出现 CHECK_MISSING。批准 `n02-test`，根目录执行 `node --test sum.test.mjs`，回执 pass 1、fail 0。 | 通过 |
| 04 | 批准 `n02-again` 后摘要为 `af3d5c8c2aa8`。旧结果触发 CHECK_STALE，`n02-retest` 同目录同命令，再次 pass 1、fail 0。界面保留“上次已经通过。已复验。”，两次中间态是否明确提示待验证尚未取证。 | 复验通过，展示待核 |
| 05 | 菜单退出再启动 77242。项目与 N02 模型恢复，默认选中新会话。手选原会话能查看读、拒绝、写和测试结果。上游仍为 13 请求，Pre/Post 各 5 次，三个文件修改时间不变。菜单退出后 18787 释放，测试上游已结束。 | R05 自动恢复失败，手动回读通过 |

`verify:next` 退出 0，相关 Node 测试 119/119，侧车 Python 9/9。离线首轮临时路径含 target 被文档扫描器忽略，改用项目内独立临时路径后 105 文件、1092/1092。全量 npm test 退出 1，5231 项中 5187 通过、8 项因缺独立 Chromium 失败、36 跳过。未实测真实模型和布局切换，正式标记 pending。临时编译缓存、隔离 HOME 与验证包留在本节临时目录，未纳入版本控制。

## 9. Next 第一阶段界面重构（2026-12-23，工作树）

基线为 `feat/frontend-pure-source` @ `b804f34e`，本节改动尚未提交。范围对照[界面重构计划](../frontend-next/ui-refactor-plan.md)与[Next 需求](../frontend-next/next-requirements.md)，优先处理设置、编辑器模式和智能体模式的可操作链路。

### 设置、编辑器与智能体

- 设置核心页补齐真实控件与持久化：常规语言/区域/时间线等偏好；外观主题、阅读、布局、缩放；编辑器字体与显示、自动处理；智能体语气、审批、风险预审、实时跟随、Git、署名、连接权限、工作流、工作树与提醒；隐私与安全审批模式和高危命令拦截。设置搜索索引按实际渲染行和分组顺序排列，并过滤隐藏项。
- 编辑器设置项已接到 Monaco/终端消费者：自动保存、关键字拼写修正、中文标识符翻译、灰字补全与终端回滚行数均从真实偏好读取；模型补全与翻译经当前网关的辅助调用端口，未配置模型时静默不执行。
- 智能体运行链路读取真实偏好：审批与风险预审进入编排器；Git 档位与提交署名进入工具分发；MCP 逐服务策略与宿主 `readOnlyHint` 进入门禁；动态工作流提示指向真实 `run_subagent.tasks`（单次最多 4 项，可多轮派发），并在智能体团队关闭时禁用；工作树、断流草稿、定时槽与每日提醒卡从真实端口读取。

### 产品边界与隐藏保留

- Next 不引入会员系统。静态检索 `product/app/src-next/` 未见可见账户、会员、套餐、余额、充值、账单、账户用量或广告模式入口；后续若发现越界内容先隐藏并保留源码，不物理删除。对话输入区的上下文 token 用量指示器保留。
- 智能体页「新任务」策略由 `SHOW_UNWIRED_NEW_TASK_POLICY=false` 暂时隐藏，偏好字段、类型、持久化和原界面源码保留；编辑器额外终端字号/行高由 `SHOW_NEXT_ONLY_TERMINAL_ROWS=false` 隐藏并保留消费；常规页后台系统通知、关闭窗口隐藏到后台和导入本机偏好隐藏并保留源码。相应搜索索引同步过滤，避免从搜索重新露出未接线入口。

### 验证

- 相关 Node 定向回归 74/74，拆分后的守卫回归 38/38；`npm run typecheck:next` 0 错误；`verify:ipc` 557/557；`verify:arch` 346 文件 0 违规；`verify-next-build` 通过。`verify:independence` 因当前环境未设置外部规则文件 `OPENLUMIND_INDEPENDENCE_RULES` 阻塞。
- `npm test` 共 5245 项：5202 通过、8 项因缺独立 Chromium 可执行文件失败、35 跳过、0 项其它失败。`bash product/recon/run_offline.sh` 为 105 文件、1073 Python + 19 Node = 1092/1092 ALL GREEN。
- 真实桌面端、真实模型与视觉逐项复验仍未执行；8 项浏览器交互待补独立 Chromium 后复跑。正式安装、`next_acceptance.txt`、`dev`/`main` 与远端均未改动。

## 10. 会话恢复、`list_dir(".")` 修复与隔离包真实模型复验（2026-12-23，工作树未提交）

基于 `feat/frontend-pure-source` @ `8f9ceaaf` 的当前工作树未提交改动（未提交、未推送、未重装正式版、`product/scripts/next_acceptance.txt` 保持 `pending`）。

### 未提交源码与测试改动

- **自动恢复上次成功切换的会话**：新增 `product/app/src-next/app/sessionResume.ts` 与 `product/app/test/session-resume.test.mjs`，在 `bootstrap.ts` 接入 `bindSessionResume`；仅记住索引中存在且重放成功的会话，启动等待工作区目录恢复与会话索引/墓碑就绪，项目错配、墓碑、关闭、索引异常、已开始对话或窗口销毁时拒绝抢占。
- **启动默认会话首次命名防误关**：修改 `product/app/src-next/features/sessions/sessionsStore.ts`（`renameSession` 新增 `options?: { initialProject: string }`）与 `bootstrap.ts`，并在 `test/sessions-store.test.mjs` 补测；仅允许本次启动生成的初始会话在首次命名时从 Rust 回填的 `closedSessions` 移回开放 `sessions`，普通重命名保持原有列表归属。
- **`list_dir(".")` Code Map 锚点修复**：修改 `product/app/src-next/features/context/wave3Host.ts`（保留 `PreToolUse`/`PostToolUse` 前后事件，过滤掉 `list_dir` 的 `.` 目录选择器避免被当作文件锚点，目录读取仍由原生工作区句柄授权），并在 `test/p3-loopback-e2e.test.mjs` 新增回归测试。
- **输入框标点自动替换关闭**：`product/app/src-next/features/chat/ui/ChatComposer.tsx` 与 `MessageBubble.tsx` 的 `<textarea>` 增加 `autoCorrect="off"` 与 `spellCheck={false}`（针对先前桌面输入双短横线被替换为长横线的问题）。

### 最新隔离包（本回合磁盘实查）

- 路径：`product/app/target-next/release/bundle/macos/OpenLumind Next.app`（`ai.openlumind.next`，`openlumind-next`，`1.2.0`，`78M`，`2026-12-23 12:24` 构建）
- 签名：`Authority=Lumind Local Signing`，`codesign --verify --deep --strict` 通过（`valid on disk`）。
- 旧隔离包备份：`product/app/target-next/backups/d123d679-20261223/OpenLumind Next.app`（`lumind-ide` `d5b229fc0e366f05…`）。
- `Contents/MacOS/` 实测 SHA-256：
  - `lumind-ide`：`5858c1fb0e704e4014011d0ec282005637cb363a04cf4280c926611d9520c196`
  - `openlumind-brain`：`f49c28ac29c01f4f65806b08e0d934b4812bcb427b7ff05e1a758700a6af2d4a`
  - `automation-server`：`bbfe55e5fbb437c8184cc35d9f99371a36d934a14759515e567d76b51cc8431f`
  - `openlumind-browser-host`：`f61a00c885a7366280958a50c747f85f00da553b9d63edac1661d8183d40fa6e`

### 上轮 Codex 真实模型验收记录（任务输入，本回合未重跑真实模型）

- 无密钥真实模型调用、隔离包列举根目录、读源码与测试并生成方案通过；公开搜索返回 10 条结果且界面链接指向 `https://www.python.org/`。
- 首次对话保留为开放会话；Plan 只读阶段三个文件摘要未变。
- 端口冲突（18787 被占用）提示冲突并退出且未向占用进程发数据；随包网关鉴权 401 与流式断流后下一次请求正常。
- 求和任务：两次拒绝写入后三文件均未变；重新批准后仅改 `sum.mjs`，应用内测试与独立复跑均为 1 通过 / 0 失败；菜单退出再启动后原会话自动恢复，8 条转录记录与文件修改时间不变。
- 命令执行曾遇双层 macOS 沙箱冲突，保留应用自身沙箱与审批后在全新测试目录重跑通过。
- N04 两个反例均触发补测：`other/` 同名测试通过后仍要求在根目录运行；先测通过再改代码时旧结果未被沿用。第二次重启后 12 条转录与三个文件仍与退出前一致。
- Codex 此前汇报：源码全量前端回归 5299 通过 / 0 失败 / 1 跳过、Rust 桌面壳 1024 通过、离线 1093 通过；并行编译期间两个界面用例曾超时、降负载重跑通过，超时根因未完全定位。

### 本回合直接实测核验

- 定向测试 `test/session-resume.test.mjs`、`test/sessions-store.test.mjs`、`test/p3-loopback-e2e.test.mjs`：**24/24 通过**（0 失败 / 0 跳过）。
- `npm run typecheck:next`：**0 错误**；`npm run verify:ipc`：**557/557**（77 模块、0 环、0 drift）；`npm run verify:arch`：**364 文件 0 违规**（较 `8f9ceaaf` 增 `sessionResume.ts`）。
- `npm run build:next && node scripts/verify-next-build.mjs`：**OK**（`1.09s`，3801 modules，重建并同步 `product/app/dist-next/`）。
- `bash product/recon/run_offline.sh`：**105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**。
- `bash product/scripts/next_acceptance_gate.sh handoff-check`：**按预期拒绝 `rc=6`（`pending`）**。
- 静态口径：`audit-next-ipc.mjs --json` **`242/557`（43.4%）**；`tool-contract-report.mjs --json` **`92 = 15 完整 / 18 部分 / 59 缺失`**。
- 独立性扫描（`rules-v3.json` `44b661ec…`）：
  - `--phase source`：主仓存在 `.DS_Store` 导致 6 项 `.DS_Store` 阻断，源码本身 0 阻断、2 `exact-exemption`。
  - `--phase bundle`（传入旧 `target-next/binaries`）：**rc=1**，阻断 32 项（包内 **26 项** + `.DS_Store` 6 项）及 1 项 `sidecar-mismatch`。
  - `--phase bundle`（修正传入 **`product/app/target-next/next-sidecars`** 后复扫）：**rc=1**，**`missingCoverage=0`、`partialCoverage=0`**，阻断 32 项（包内 **26 项** + 主仓 `.DS_Store` 6 项），已逐项完成归因：
    - `lumind-ide`（4 项阻断，3 处物理位置 + 1 处重叠，全部假阳性；`src-tauri/src` 113 个 `.rs` 文件 0 命中、`dist-next/` 严格规则 0 阻断）：
      - `0x1738a44`（`+0x10a44`）与 `0x173b76d`（`+0x1376d`），`brand-core-v2[12]`（7 B）：逐字节落在 Cargo 缓存 `brotli-decompressor` RFC 7932 `kBrotliDictionary`（`122,784 B`，SHA-256 `20e42eb1b511c218…`，文件范围 `0x173221d..0x17501bd`）内。
      - `0x19d9127`（`+0x2b1127`）：4KB 窗口熵 `7.949`、唯一字节 `256/256`、高位占比 `0.499`（压缩密文随机 3 B 碰撞）。
      - `0x1ab65cc`（`+0x38e5cc`）：4KB 窗口熵 `7.953`、唯一字节 `256/256`、高位占比 `0.494`（压缩密文随机 3 B 碰撞）。
      - 另核查 `__TEXT,__cstring+0x501d4`（`0x1ed0b1c`）原始 3 B 子串：`word_boundary=(False, False)`，嵌在 21 B 无关串中间，扫描器按规则未命中。
    - `openlumind-brain`（8 项 × 暂存/包内 2 份 = **16 项**）：`libpython3.12.dylib`（2×2）、`PYZ.pyz!ctypes._aix`（1×2）、`PYZ.pyz!tokenize`（1×2）、`frozen_entry_next` 防护黑名单字面量（1×2）、`certifi/cacert.pem:973/1823/3524` 公开根证书（3×2）。
    - `openlumind-browser-host`（3 项 × 暂存/包内 2 份 = **6 项**）：`libpython3.12.dylib`（2×2）、`PYZ.pyz!tokenize`（1×2）。
    - `automation-server`：**0 项**。

### 补测续跑文本连写显示问题修复（本回合已修源码与测试，尚未重编进隔离包）

- **根因**：`product/app/src-next/features/agent/toolLoop.ts:704-716` 在 `CHECK_MISSING` / `CHECK_STALE` 等可重试状态向 `history` 追加校验提醒并继续下一轮模型调用，而 `product/app/src-next/app/chatOrchestrator.ts:485-488`（`streamModelTurn`）在续跑轮次仍将 `textDelta` 直接通过 `store.appendTextDelta(params.assistantMessageId, textDelta)` 无分隔拼接到同一 `assistantMessageId` 上，导致前一轮“未复测”与后续补测通过说明连成一段显示。
- **修复**：在 `product/app/src-next/app/chatOrchestratorHelpers.ts` 新增 `findPendingGateRetryCode` 与 `formatTurnContinuationSeparator`（追溯上一条含文本 assistant 消息之后是否存在门禁续跑提示，兼容中间夹着无文本工具调用轮）；在 `chatOrchestrator.ts` 的 `streamModelTurn` 首个非空 `textDelta` 到达时按需插入分隔线与状态标注（如 `> 已触发自动补测（缺少验证），以下为复测后结果：`），并同步写入 `sessionsPersist.appendDraft`。
- **回归与全量验证**：
  - `test/p3-loopback-e2e.test.mjs` 新增“门禁补测续跑时，同一气泡会用分隔线与提示区分‘未复测’与复测通过说明”端到端用例（同时校验断流草稿与消息正文一致）；定向 4 文件（`p3-loopback-e2e`、`session-resume`、`sessions-store`、`chat-orchestrator`）**49/49 通过**。
  - `typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **364 文件 0 违规**、`build:next`（`1.97s`，3801 modules）+ `verify-next-build` OK。
  - 串行全量 `npm test`：**5301 项 / 146 suites：5300 通过 / 0 失败 / 1 预期跳过（55.1s）**（注：初次与 `build:next` 并行执行时因 `dist-next/` 重写瞬间出现 3 条产物存在性失败，串行重跑全绿）。
  - 离线全套 `bash product/recon/run_offline.sh`：**105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**。

### 仍未放行边界

- 正式门禁 `product/scripts/next_acceptance.txt` 保持 `pending`；`~/Applications/OpenLumind.app` 未动；工作区改动未提交、未推送。最新隔离包 `5858c1fb…` 尚未编入上述“补测续跑分隔”前端修复；仍缺完整原生桌面验收项（拖放、系统通知、TCC、文件选择器、LSP、OAuth、SSH、mitmproxy、在线市场、WKWebView 跨进程锁）与 `current.json` / `HANDOFF.md` 历史基线瘦身。

## 11. 顺序执行 1–4 收口：新隔离包 `215d7f7e`、可自动化实测、`git.worktree` 与审计增强单（2026-12-23）

紧随提交 `7adcf740` 与归档瘦身 `8dd9f317` 完成以下 4 项顺序工作：

### 1. 重编含 `7adcf740` 的新隔离包并冒烟

- 旧隔离包 `5858c1fb…` 已备份至 `product/app/target-next/backups/pre-7adcf740-20261223/OpenLumind Next.app`。
- 在干净副本 `/tmp/ol-next-build-8dd9f317`（仅把 `target-next/next-sidecars` 拷入隔离副本，未改动主仓 `src-tauri/binaries/`）运行 `build_next_app.sh`：前置 `verify:next`（含 `phase=source` 0 阻断）、侧车来源核验、`Lumind Local Signing` 验签均通过；最终 `phase=bundle` 扫描返回 `rc=1`（26 个已知归因项 + 因 `/private/tmp` 软链解析带入的 6 项 `vite` devDep 命中）。构建完成后已删除 `/tmp/ol-next-build-8dd9f317`。
- 新包 `Contents/MacOS/` SHA-256：
  - `lumind-ide`：`215d7f7eedd2b5c488650ab0c2d6e2d77317b60867ff28cfc17ed4dad04a446a`
  - `openlumind-brain`：`c17f9030b5a940f82a95d08ae1aae7ee2f1ab53a5d32a6168efe02babe70ae8d`
  - `automation-server`：`2d03ef29a570048079ea6462666470512f8f845c0dd4a29063d452524b169d0e`
  - `openlumind-browser-host`：`728a1ec3a22d7957ba48cd5e488959853fff29ce9166f3d151a3b57cdbf3ae63`
- 隔离冒烟（`TEST_HOME=/tmp/ol-smoke-8dd9f317.Q7pvud`，已清理）：冷启动 poll 3（~1.5s）拉起托管网关（`pid=2421`），`/health` 正常（`tools=92`、`knowledge_chunks=510`、`managed=true`、`runtime_protocol=1`），无令牌 `/api/models` 与 `/v1/models` 均 `401`，真实 `~/.openlumind-next` 未创建、`8787` PID `58155` 未受影响，`SIGTERM` poll 2（~1s）优雅退出释放 `18787`。

### 2. 原生桌面可自动化项实测与真人阻塞清单

- **已实测通过**：
  - 五大 LSP 真实 JSON-RPC `initialize` 握手通过：`typescript-language-server`（1901B）、`pyright-langserver`（1458B）、`vscode-json-language-server`（457B）、`vscode-html-language-server`（647B）、`rust-analyzer`（2816B）。
  - 本机 `sqlite3` 临时库只读 URI 查询通过。
  - `automation-framework` Rust 单测：**`95 passed / 0 failed / 13 ignored`**（2.27s）。
- **受环境/人工边界阻塞（诚实未验收）**：
  - `src-tauri` 直跑 `cargo test --locked --lib` 被 `build.rs` 拦截（主仓 `src-tauri/binaries/` 保留旧正式侧车，比 `automation-framework/src` 旧，未擅自覆盖）。
  - 本机缺少 `mitmproxy`/`mitmdump` 与 `gopls`。
  - 系统原生文件选择器点击、OS 拖放、通知中心授权弹窗、TCC 系统设置跳转、SSH 真实主机/钥匙串、OAuth 浏览器回调、在线扩展市场、子 WKWebView 真机视觉遮挡需人工或外部环境验收。

### 3. 补齐高频无争议工具：`git(action="worktree")`

- 复用现有 `ipc.git.worktreeList` / `worktreeAdd` / `worktreeRemove` 完整接通 `git(action="worktree")`：
  - `toolClassification.ts`：`GIT_SUPPORTED_ACTIONS` 加入 `"worktree"`，`isGitReadCall` 仅在无 `name` 且无 `path` 时判为只读。
  - `chatOrchestratorPlan.ts`：Plan 模式允许只读 `worktree` 列表，拦截带 `name`/`path` 的增删操作。
  - `priorityToolHandlers.ts`：`DesktopGitIpcPort` 增加 `worktreeList`/`worktreeAdd`/`worktreeRemove`，先校验参数冲突与非法目录名（`/`, `\`, `.`, `..`）再查端口，增删返回 `mutated: true`。
  - `toolContract.ts`：`git` 升级为 `complete`（`gaps: []`），`checkGit` 同步校验冲突与非法名称。
  - `toolLoop.ts`：`git(action="worktree")` 带 `path` 时纳入路径边界检查（保持总行数 `<= 1200`）。
  - `toolSchemas.ts`：更新 Plan/Agent 描述以匹配 `worktree` 语义。
- 更新 `test/helpers/toolContract.mjs` 与相关契约测试（`audit-E2`、`audit-AW63`、`audit-AY`、`audit-R`）并新增 `git worktree` 专项测试。
- **验证**：定向 7 个契约测试 **123/123 通过**；`typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **364 文件 0 违规**、`build:next`（`1.06s`）+ `verify-next-build` OK；**工具契约 `92 = 16 完整 / 17 部分 / 59 缺失`**（静态业务 IPC 仍为 `242/557`，因 `gitStore.ts` 已静态引用这 3 条命令）。全量 `npm test` 5302 项中 **5300 通过 / 1 预期跳过 / 1 偶发 4s 超时**（`ui7-interaction.test.mjs:199` reload 等待，单独复跑 **11/11 通过**）；离线 **`105 文件 / 1093/1093 ALL GREEN`**。
- **注**：`git(action="worktree")` 改动在 `215d7f7e` 构建之后完成，尚未重编进隔离包。

### 4. 独立性扫描器增强规范与远端备份

- 已输出 fail-closed 审计增强规范 [`design/frontend-next/independence-bundle-audit-enhancement.md`](../frontend-next/independence-bundle-audit-enhancement.md)（包含 `brotli-decompressor-5.0.3` RFC 7932 `kBrotliDictionary` `122,784 B` 完整 64 位 SHA-256 `20e42eb1b511c21806d4d227d07e5dd06877d8ce7b3a817f378f313653f35c70`、Brotli 资产解压复扫约束及 PyInstaller 成员 SHA-256 绑定设计；未弱化现有扫描器代码）。
- 提交并准备推送 `feat/frontend-pure-source` 至 `origin/feat/frontend-pure-source` 备份（不动 `dev`/`main` 与 `next_acceptance.txt`）。

## 12. 独立性扫描器三项 fail-closed 识别实现与实包复扫（2026-12-23，工作树未提交）

紧随 `cc96f8f1` 按 [`independence-bundle-audit-enhancement.md`](../frontend-next/independence-bundle-audit-enhancement.md) 实现三项 fail-closed 识别，未修改 `.git/next-audit/rules-v3.json`、未放宽 `exactExemptions`：

- **A. RFC 7932 `kBrotliDictionary`**：精确校验 `122,784 B` + SHA-256 `20e42eb1b511c21806d4d227d07e5dd06877d8ce7b3a817f378f313653f35c70`，仅对完整落入 `[start, start+122784)` 偏移区间内的命中降为 `third-party-static-dict`（透明计数）；篡改 1 字节或区间外命中仍阻断。
- **B. Brotli 资产解压复扫**：新增 `--codegen-assets-dir`，逐文件解压核对明文 SHA-256 匹配 `dist-next/` 并对解压明文执行完整扫描，仅当压缩流完整匹配二进制区间时降为 `compressed-verified-asset`；未传清单、明文含禁用词或压缩流篡改 1 字节均保持阻断。
- **C. PyInstaller 运行时/证书/防护字面量**：支持 `rules.trustedRuntimeMembers` 与 `--trusted-runtime-manifest`（带 `--trusted-runtime-manifest-sha256` / `.sha256` sidecar 强制完整性校验），严格绑定 `member + size + sha256`；`third-party-runtime` 透明计数，`guard-denylist` 仅允许降级 `legacy-path`（同成员混入 `brand` 仍阻断）。
- **验证**：
  - `node --test product/app/test/verify-next-independence.test.mjs`：**40/40 通过**（37 基线 + A/B/C 三组正反例，均校验 >32MB 流式扫描与篡改转红）。
  - 实包复扫 `215d7f7e`（`--binaries-dir target-next/next-sidecars` + 临时 `--trusted-runtime-manifest`，`--require-integrity`）：`missingCoverage=0`、`partialCoverage=0`，**包内阻断从 `26` 降至 `2`**（`openlumind-brain` 16 → 0、`openlumind-browser-host` 6 → 0、`automation-server` 0、`lumind-ide` 4 → 2；另有主仓 `.DS_Store` 6 项）；透明计数 `third-party-static-dict=2`、`third-party-runtime=20`、`guard-denylist=51`、`exact-exemption=6`。剩余 2 项因本次复扫未传构建期 `--codegen-assets-dir`，按 fail-closed 要求严格保持阻断。

### 补记：`4c6353f3` 提交与 `build_next_app.sh` 接入实测（包内 **0** 阻断）

- 三项 fail-closed 增强已提交为 `4c6353f3`（凭据扫描 0 命中）。
- `product/scripts/build_next_app.sh` 已接入自动查找 `$TARGET_DIR/$BUILD_MODE/build/` 下最新且 `mtime >= BUILD_START_MS` 的 `tauri-codegen-assets` 目录（兼容 Cargo `lumind-ide/*/out/tauri-codegen-assets` 与 `lumind-ide-*/out/tauri-codegen-assets` 两种布局）并透传 `--codegen-assets-dir`；同时支持可选环境变量 `OPENLUMIND_TRUSTED_RUNTIME_MANIFEST`（及 `OPENLUMIND_TRUSTED_RUNTIME_MANIFEST_SHA256`）。
- 使用实际构建目录 `product/app/target-next/release/build/lumind-ide/dd9d03252a2fb245/out/tauri-codegen-assets`（206 资产）复扫 `215d7f7e`：`missingCoverage=0`、`partialCoverage=0`，**包内阻断 `26 → 2 → 0`**（`third-party-static-dict=2`、`compressed-verified-asset=2`、`third-party-runtime=20`、`guard-denylist=51`、`exact-exemption=6`）；仅剩 6 项主仓根目录 Git 已忽略的 `.DS_Store`。

## 13. 原版复刻交接与双布局真模型验收（2026-12-23）

**接手入口**　[原版复刻方案](../frontend-next/original-app-parity.md)。基于 `bb9be30c` 的源码与测试已本地提交为 `30c74251`，含模型页和专用样式两个新源码文件。历史主程序 `b6752198` 用于早期问题复现，当时中文选择器请求在 WebKit 抛 Type error。旧包的拒绝、补测和恢复结果没有沿用为本轮通过。

### 13.1 实现与前端验证

- 自定义模型的入口、字段及分组按 main 的模型弹窗重排，支持空密钥本地 HTTP 发现和真实测试调用。请求体保留已有模型选择器，不能安全写入请求头时省略该头。新增中文名称自动派生稳定 ASCII ID。四个回归守卫分别重引入旧请求头、旧 ID、同名覆盖、旧发现路径，临时副本 4/4 按预期变红。
- 首轮全量前端回归有 18 项失败，涉及模型菜单定位、设置搜索、IME、索引、超时及独立性测试环境。修复相关源码和测试，完整复跑时不向自建规则夹具注入外部扫描环境。5316 项中通过 5315，失败 0，需显式 A 轨包的 1 项跳过。未修改 Rust，未重跑 Rust 全量。离线套件 105 文件，1074 条 Python 断言与 19 条 Node 断言共 1093/1093 通过，独立的可选上游探针跳过。
- 受信规则下隔离副本 `verify:next`、`build:next` 通过。IPC 557/557，架构 368 文件零违规。静态 `audit-next-ipc.mjs --json` 的 current.count 为 270/557，不表示逐项真机通过。主仓与实测包构建副本的 src-next 目录逐文件相同。

### 13.2 隔离包及扫描阻断

- 实测包留存于 `product/app/target-next/parity-20261223-73c4aaa6/OpenLumind Next.app`。主程序 SHA-256 为 `73c4aaa6aa8703a6e18de3049ad7e15f21d8d1c9a288374abc57bff36c62e1c2`，`ai.openlumind.next`，本机 Lumind Local Signing 深度严格签名检查通过。核对嵌入的 Brotli 数据与 `main-C6JkSSAC.js`、`ModelDialog-jbAT3R6T.js`、`main-KVTtXqgh.css` 匹配。默认旧包与正式目录均未覆盖。
- 构建脚本最终返回失败。源码阶段 0 阻断，实测包扫描为 brand 和 legacy-path 各 1 项。临时诊断仅记录偏移，二者对应同一段 3 字节 ASCII，文件偏移 1768552（0x1afc68）。`otool -l` 和下述命令确认其处于 `__TEXT,__text` 的一条 ARM64 `bl` 指令。证据支持指令字节误报，原门禁依旧判失败。另一次目录结构复编生成 `277806bb…`，该次未自动选中 codegen 资产目录，报告 4 阻断，未用于桌面验收。
- 接手时按原规则复核扫描。若另行处理扫描器，先以真实指令、同字节文本常量、混合二进制和损坏包建立正反例，确保真实字符串仍阻断。不得按名称、偏移或整段代码区直接豁免。未改扫描器、规则文件或正式验收状态。

```sh
app="product/app/target-next/parity-20261223-73c4aaa6/OpenLumind Next.app"
bin="$app/Contents/MacOS/lumind-ide"
shasum -a 256 "$bin"
codesign --verify --deep --strict "$app"
xcrun objdump --disassemble --start-address=0x1001afc5c --stop-address=0x1001afc74 "$bin"
```

### 13.3 真实调用证据

仅使用临时 HOME、临时求和项目、本机空密钥代理和指定模型。通过 macOS 辅助功能操作签名桌面窗口。以下结果按实测包记录，尚缺原版并排截图。

| 场景 | 观察与结论 |
|---|---|
| 对话布局旧中文 ID | 选择 Agent，旧 `custom:Agent自定义回归` 调用 read_file 已执行，回显正确代码 |
| 对话布局新增 | 输入「智能体验收」和本机地址，密钥留空，拉取到指定模型，勾选后测试调用通过，添加并设为当前，记录 `custom:auto-deepseek-v4.1-flash`。重启选中项保留并能执行根目录测试 |
| 首次启动异常 | 外层 sandbox-exec 与应用内置沙箱叠加，模型修复文件后命令报 sandbox_apply exit 71。正常启动同一签名包，沿用临时 HOME、应用内置沙箱和逐次审批，复测命令 exit 0 |
| 编辑器新增 | 「编辑验收」手填「求和助手」，上游设为指定模型。保存生成 `custom:model-4ac11017`，激活后真实读文件成功 |
| 两布局分别测试 | Ask 均回答 5 和 −1。Plan 返回只读计划，样本未变化。Agent 各从减法故障和 1 条失败开始，分别经 edit_file 审批、根目录 bash 测试审批，在同轮完成加法修复，`node --test sum.test.mjs` 返回 exit 0、1 通过、0 失败。与正确样本目录对比无差异 |
| 公开搜索 | Desktop Agent 调用 web_search 查 Python 公开官网，回执合并 10 条，仅 Bing 有结果，返回 python.org。未核验其它搜索来源 |
| 结束状态 | 已退出测试实例，18787 已释放。安装、发布、正式验收均未执行，pending 保持原值 |

现场线索仅在本机临时目录，可能随系统清理消失。构建和回归日志位于 `/private/tmp/ol-ui.JKjVOc` 的 build2.log、build3.log、trace.log、npm2.log。窗口记录位于 `/private/tmp/ol-next-e2e-130ec439.ALLcMX` 的 desktop-old-id-ui2.ax、test-ui2.ax、activated-ui2.ax、restart-ui2.ax、retest-ui2.ax、ide-read-ui2.ax、desktop-chain3-ui2-done.ax、ide-chain-ui2-done.ax、desktop-search-ui2.ax。额外构建副本 `/private/tmp/ol-next-build-bb9be30c.5qWh4W` 仅用于复现。临时副本留待按项目规则清理，不纳入 Git。

### 13.4 未完成项

先按 R00 补基准，再按 R01 检查整组编辑、网关七页、官方订阅适用性、价格表与抽屉、非本机路由、多凭据和保存失败重试。R02–R08 另按清单推进。尚缺两端同图、全设置读写实效、完整原生场景、负数与零边界、当前包的拒绝及复验矩阵。全 APP 复刻和正式发布均未验收。

## 14. R00 静态清点、R01 补差、`ffa4e6e8` 隔离包实测与凭据名缺陷修复（2026-12-23）

承接提交 `c39a3a4d` 与 [`original-app-parity.md`](../frontend-next/original-app-parity.md)，完成 R00 静态清点、R01 六项补差（提交 `eb64ae5e`）、独立隔离包 `ffa4e6e8` 构建实测与真机 Bug 源码修复（提交 `cae72887`）。遵照用户“不要频繁的重构打包”要求，`cae72887` 未再二次重编。

### 14.1 R00 静态基准与入口清点

- 本机 `~/Applications/` 与 `/Applications/` 未检出日常正式版 `OpenLumind.app`（`83258131…`），仅见隔离测试包 `parity-20261223-73c4aaa6/OpenLumind Next.app` 与本轮 `parity-20261223-ffa4e6e8/OpenLumind Next.app`。
- 已产出 [`design/frontend-next/r00-baseline-inventory.md`](../frontend-next/r00-baseline-inventory.md)，锁定 `main` 提交 `6dc2a70e8ca07cc82ccf044cbe9f8b25e1e6aa42` 下 14 份 `ol_*` / `ol-theme.css` 的 Blob SHA、行数与 Next 对应落点，统计 `menus.ts` 44 处菜单条目与 20 个设置入口的锚点数，并诚实记录缺失的原版实机截图清单。

### 14.2 R01 六项已知差异源码补差（已提交 `eb64ae5e`）

- **Step 1（顶栏与左栏）**：`ModelDialog.tsx` 与 `customModels.css` 中 `.cm-form-tools` 仅在表单页显示，补 `.cm-mine-btn__n`、`.cm-back` 与 `.cm-id__badge`（「还没添加」）；在 `mine` 视图标题上保留 `data-ol-settings-anchor="models:tab:registry"` 以便设置搜索定位；`customModels.css:92` 对齐 `var(--ol-success)`。
- **Step 2（跨源密钥防泄漏与倍率清空）**：`modelForm.ts` 新增 `urlOriginOf`、`isOriginMatchingStoredModel`、`parseOptionalGroupRatio`；编辑模型时若 `baseUrl` 切到不同协议/主机/端口，禁止复用 `[STORED_IN_VAULT]` 并显式 `clearSecret: true`。`types.ts`、`modelStore.ts` 与 `modelApiSync.ts` 支持 `groupRatio: null` 显式清空旧倍率。
- **Step 3（发送方式说明）**：`ModelPages.tsx` 明确本机独立版仅从本机直连、不经第三方服务器转发；未虚构服务器转发或公司端点开关。
- **Step 4（防竞态与测试结果态）**：`ModelDialog.tsx` 引入 `requestGenRef` / `isCurrentRequest` 防远端拉取与测试调用竞态，卸载或修改字段时递增代次；`ModelTable` 暴露 `data-status="ok"|"err"`。
- **Step 5（整组删除与价目表事实核对）**：核实 `product/local_brain_gateway/` 与 `src-tauri/` 均无 `/api/byo/price-table`，页面已如实说明。`ModelDialog.tsx` 底栏新增 `.cm-delgroup`（「删除这一组」）与内联确认条（按已保存 `editingModel.group` 收集，排除托管模型，提示受影响数量、模型名与当前模型自动回退）。
- **Step 6（网关优先保存，零幽灵条目）**：重构 `modelApiSync.ts` 中 `saveCustomModelToGateway` 为先调用 `client.upsertCustomModel`，确认 `ok` 后才写入 `ModelStore` / `localStorage` / `vaultPort`，避免失败时留下幽灵条目。

### 14.3 `ffa4e6e8` 隔离包构建、扫描与真机实测

- 产物路径：`product/app/target-next/parity-20261223-ffa4e6e8/OpenLumind Next.app`（由干净副本 `eb64ae5e` 与独立 `CARGO_TARGET_DIR` 构建，未覆盖 `73c4aaa6` 与默认 `b6752198`）。
  - `lumind-ide`：`ffa4e6e83dd9143ea7c1c7a72a0709282549628b71e26e2fa3dce5ed93a65c59`
  - `openlumind-brain`：`a4019134c6769ce637a2edbd8b7cffdec5009afd598fe3411542d7a1bad8fedc`
  - `automation-server`：`e11bc50da02e41591275ba581fdd8e4591b5a166e4616b3a45528cc7472bd2b2`
  - `openlumind-browser-host`：`c474c428cdab775a1b2b2a0c80d3dc3328593c46e6dcdcc7a23c252d16efd940`
- 签名与资产：`Authority=Lumind Local Signing`，`codesign --verify --deep --strict` 通过；Brotli 解压 `tauri-codegen-assets`（149 项）5/5 命中 `cm-delgroup`、`cm-id__badge`、`对接地址已变更`、`本机独立版仅从这台电脑连接`、`确认删除整组`（对应 `ModelDialog-DvpFilQu.js` 与 `main-CPzptfiU.css`）。
- 独立性扫描（`rules-v3.json` `44b661ec…`）：`--phase source` **PASS（0 阻断，57 非阻断，2 豁免）**；`--phase bundle` 退出 1，24 项阻断 = 22 项既有 PyInstaller 运行时（11×2 份，未传 `--trusted-runtime-manifest`）+ 2 项 `lumind-ide` `@0x1afc68` ARM64 `bl 944f646d`（小端 `6d644f`）误报碰撞（与 `73c4aaa6` 相同）。

| 实测项（隔离 `TEST_HOME`，未套 `sandbox-exec`） | 观察与结论 |
|---|---|
| 冒烟与隔离 | poll 3 就绪，`managed=true`、`tools=92`、`knowledge_chunks=510`；`/api/models`、`/v1/models`、`/api/custom-models` 无鉴权均 `401`；进程 `HOME` 隔离，真实 `~/.openlumind-next` 未创建 |
| R01 Step 1/2/3/4/6 | 顶栏显隐与「返回」、「还没添加」徽章正常；独立版直连提示准确；空密钥拉取 `auto/deepseek-v4.1-flash`（`1048576`）且真实「测试调用」返回「通过」；`groupRatio: 1.5` 写入并可编辑清空；公网无密钥被 HTTP 400 拒绝后零幽灵条目 |
| R01 Step 5 整组删除 | 激活「R01实测组」两条模型之一后点击「删除这一组」，内联确认条列出 2 个模型名及自动回退提示；确认后 2 条均移除，激活项回退至「对照分组」，重启后未复活 |
| 带密钥保存真机缺陷 | 输入虚拟密钥 `sk-r01-dummy-check` 保存时，网关写入 `custom-models.json`（零明文），但前端报 `[IPC:secret_vault_set] SECRET_VAULT_BAD_NAME: ol_model_custom:model-ab8ce220`（见 14.4 修复） |
| Desktop `sum-desktop` 三格 | Ask（`-1/5`、`1/-5`、`sum(0,0)`）与 Plan（完整边界测试计划）均零写入；Agent 拒绝写入审批（含模型后续 4 次重试全部拒绝）后三文件 SHA-256 零变动；重新发起并批准 `edit_file` 与根目录 `bash` 后独立复跑 `node --test sum.test.mjs` 得 **3/3 通过、0 失败**，`sum.test.mjs` 与 `keep.txt` 未变 |
| IDE `sum-ide` 三格 | 独立新建中文名「求和助手」（派生 `custom:model-4ac11017`）；Ask/Plan 零写入；Agent 批准修复与根目录测试后独立复跑得 **3/3 通过、0 失败**，`sum.test.mjs` 与 `keep.txt` 未变；观察到切工作区后编辑器曾保留上一项目 `sum-desktop/sum.mjs` 标签 |
| 退出、冷重启与清理 | `⌘Q` 优雅退出 poll 2 释放 `18787`；冷重启恢复 `代码` 布局、`sum-ide`、3 条会话与 `custom:model-4ac11017`，已删分组未复活，`sum-ide` SHA-256/mtime 不变零重放，重启后 Ask 回复 `OK`；最终退出无残留进程，临时目录已清理 |

### 14.4 `SECRET_VAULT_BAD_NAME` 源码修复（已提交 `cae72887`，待下次集中打包复验）

- **根因**：`modelStore.ts` 的 `buildCredentialRef` 允许 `:`, `.`, `-` 且未限长 64 字节，而 Rust `secret_vault.rs:155-170` 的 `valid_name` 严格限定 `^[A-Za-z_][A-Za-z0-9_]{0,63}$`。
- **修复**：新增 `isValidVaultSecretName`，重写 `buildCredentialRef` 为 `ol_model_<cleaned>_<8hex>`（防碰撞且 `<= 62` 字节）；`createIpcModelVaultPort.deleteSecret` 跳过非法旧名并幂等吞掉 `SECRET_VAULT_UNKNOWN`；编辑非法旧引用自动迁移；`saveCustomModelToGateway` 在网关成功但凭据库失败时仅对新建模型调用 `deleteCustomModel` 回滚。
- **验证**：`typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **368 文件 0 违规**、`build:next`（`main-BI845UMk.js`、`ModelDialog-aEj5CGu-.js`、`main-CPzptfiU.css`）+ `verify-next-build` **OK**；定向 5 文件 **58/58 通过**；隔离变异 2/2（`V1_allow_colon_in_ref`、`V2_remove_unknown_idempotent`）捕获转红。
- **最终串行验证**：全量 `npm test` **5328 项 / 152 suites：5327 通过 / 0 失败 / 1 预期跳过（55.2s）**；离线门禁 `bash product/recon/run_offline.sh` **105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**；`build_next_app.sh --dry-run` 通过；`next_acceptance.txt` 保持 `pending`；`git diff --check` 零错误。带密钥保存与跨源清密钥待下次集中打包时真机复验。

## 15. 2026-12-23 R04 全设置逐字段清点与多窗口/跨页同步修复（未重编隔离包）

- **清点文档**：新增 [`design/frontend-next/r04-settings-inventory.md`](../frontend-next/r04-settings-inventory.md)，覆盖全部 **20 个注册设置页签**（10 静态页 `SETTINGS_SEARCH_INDEX` + 10 宿主装配页 `SETTINGS_ITEM_INDEX`）与 `QuickSettings.tsx`。核实：全页零可见会员/付费入口；46 处只读缺口均诚实标为「未接入」；6 项隐藏保留项（其中 `notificationsEnabled`、`editor.terminalFontSize`、`editor.terminalLineHeight` 仍在消费）；3 项历史遗留未消费代理字段（`openlumind.general.v1.proxyEnabled/proxyUrl/proxyPort`，均已排除出桌面 mirror）；外观对照列统一保持「未执行」（缺日常正式版原图）。
- **观察项登记（待原图核对）**：`voiceStyle`（`AgentTab` 3 档 vs `ChatComposer` 4 档 vs `chatOrchestrator.ts:443`）、`general.reset.detail` 未明列对话分区 3 项重置与冷启动 `system` vs 重置 `light`、`openlumind.locale` 跨窗口未挂全局监听。
- **已修复缺陷（纯前端局部改动）**：
  1. `generalPreferences.ts` 补齐 `openlumind.general.v1` / `openlumind.ui-zoom` 跨窗口 `storage` 监听（`windowTarget` 可注入，仅更新内存与 DOM 缩放、绝不回写 `storage` 或 `desktop.set`，`dispose()` 清理）。
  2. `settingsPrefs.ts` 新增并导出 `subscribeSecuritySettings`，由 `writeSecuritySettings` 通知同 storage 同窗口订阅者并监听跨窗口 `storage` 事件；`AgentTab.tsx` 与 `SecurityTab.tsx` 均接入订阅，`AgentTab` 补齐 `securityPort?.onChange?.(next)`。
- **新增测试与变异校验**：`product/app/test/next-r04-settings-parity.test.mjs`（9 项测试）覆盖 20 页分区与零会员边界、通用/编辑器 17 项/阅读与主题消费闭环、非法输入归一化、零明文脱敏与桌面 mirror 排除、`generalPreferences` 与 `subscribeSecuritySettings` 多窗口/同窗口同步、快捷键冲突抢占。定向 7 文件 **68/68 通过**；隔离副本 3/3 变异（禁用 `generalPreferences` `storage` 监听、禁用 `writeSecuritySettings` 通知、`maskSecretVaultItems` 泄漏 `value`）全部捕获转红。
- **全量门禁实跑（无重编隔离包）**：
  - `typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **368 文件 0 违规**、`build:next`（`main-DrhMwrX9.js`、`AgentTab-DWpjlg_K.js`、`SecurityTab-xDskl7oq.js`、`GeneralTab-DCVZS7Y-.js`、`ModelDialog-D7rA2F1n.js`）+ `verify-next-build` **OK**。
  - 全量 `npm test`：**5337 项 / 157 suites：5336 通过 / 0 失败 / 1 预期跳过（55.5s）**（注：首次与离线门禁并发运行时 `ui7-interaction.test.mjs` 出现 1 次 4s `.wb-quick` 超时抖动；单独复跑 `11/11` 通过，无并发重跑全量全绿）。
  - 离线门禁 `run_offline.sh`：**105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**；`test_doc_links` **3/3**、`test_status_consistency` **2/2**、`test_repo_hygiene` **3/3**；`build_next_app.sh --dry-run` 通过；`next_acceptance.txt` 保持 `pending`。

## 16. 2026-12-23 R04 细节收口与 R02 窗口双布局清点及跨工作区防串位修复（未重编隔离包）

代码与测试已提交于 `feat/frontend-pure-source` @ `2311a802`（`2311a802ca2bdac755aabbe29ce8093b643a35e7`）。遵照用户“不要频繁的重构打包”要求，**未重编隔离包**（现有留存包仍为 `ffa4e6e8`，源自 `eb64ae5e`）。

- **R04 三项细节收口**：
  1. **`voiceStyle` 统一为 4 档**：`AgentTab.tsx` 移除将 `professional` 折叠为 `default` 的逻辑并补齐 4 档选项（`default`、`professional`、`natural`、`playful`）；`chatOrchestrator.ts` 简化为 `general?.voiceStyle ?? this.voiceStyle`（不再跳过 `professional`）；`settingsModel.ts` 与 `messages.zh-CN.ts` / `messages.en-US.ts` 的搜索提示词补入「专业」/`professional`。
  2. **`general.reset.detail` 中英文对齐**：补齐实际会被重置的「对话显示与自动恢复」/ `conversation display and auto-resume` 3 项说明。
  3. **跨窗口 `openlumind.locale` 同步**：`shared/i18n/store.ts` 与 `shared/i18n/index.ts` 新增并导出 `subscribeLocaleStorage`（零回写 `storage`），并入 `App.tsx` 既有的 `useEffect` 清理回调（保持 `App.tsx <= 1200` 行，满足 `verify:arch`）。
  - 同步更新 [`design/frontend-next/r04-settings-inventory.md`](../frontend-next/r04-settings-inventory.md)。
- **R02 窗口壳层与双布局推进及跨工作区编辑器防串位修复**：
  - 新增 [`design/frontend-next/r02-window-layout-inventory.md`](../frontend-next/r02-window-layout-inventory.md)，覆盖源码清单、顶栏/IDE/Desktop/`AgentBar` 几何尺寸表与断点、布局记忆与防串位矩阵、S01–S03 场景验收记录（缺失日常正式版实机截图，外观列统一标「未执行」）。
  - 修复 `ffa4e6e8` 真机实测中发现的 `sum-desktop` → `sum-ide` 编辑器残留上一项目标签缺陷：`editorStore.ts` 新增并导出 `isPathInsideRoot` 与 `pruneWorkspaceTabs(previousRoot, nextRoot?)`，接入 `bootstrap.ts` 的 `workspaceStore.subscribe`；仅关闭归属 `previousRoot` 且不在 `nextRoot` 下的**干净标签（`!tab.dirty`）**并同步回退 `activeTabId` / 清理过期 `revealTarget`，严格保留未保存脏标签、独立外部文件与新工作区子目录标签。
- **测试、变异与门禁实跑（未重编隔离包）**：
  - 扩充 `product/app/test/next-r04-settings-parity.test.mjs`（13 项）并新增 `product/app/test/next-r02-layout-parity.test.mjs`（8 项）：联合 **21/21 通过**。
  - 隔离副本变异校验 **3/3 全部捕获转红**（还原 `chatOrchestrator.ts` 跳过 `professional`、禁用 `subscribeLocaleStorage` 的 `storage` 监听、移除 `pruneWorkspaceTabs` 的 `!tab.dirty` 保护）。
  - 纯源码构建与静态门禁：`typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **368 文件 0 违规**、`build:next`（`main-DggygEk9.js`、`AgentTab-ksHZIEE4.js`、`SecurityTab-Dm-VOPIT.js`、`GeneralTab-CyZUGf2i.js`、`EditorTab-CYZlovf8.js`、`AppearanceTab-CnvXOxDg.js`、`ModelDialog-C6BVXhXO.js`）+ `verify-next-build` **OK**。
  - 全量 `npm test`：**373 文件 / 5349 项 / 161 suites：5348 通过 / 0 失败 / 1 预期跳过（55.0s）**。
  - 离线门禁 `run_offline.sh`：**105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**；`test_doc_links` **3/3**、`test_status_consistency` **2/2**、`test_repo_hygiene` **3/3**；`build_next_app.sh --dry-run` 通过；`next_acceptance.txt` 保持 `pending`；`git diff --check` 零错误。

## 17. 2026-12-23 R03 对话与智能体清点及 4 项修复（未重编隔离包）

代码与测试已提交于 `feat/frontend-pure-source` @ `b4835c05`（`b4835c05ca7d5fc8813ded24cfe7340feba5ec3c`）。遵照用户“不要频繁的重构打包”要求，**未重编隔离包**（现有留存包仍为 `ffa4e6e8`，源自 `eb64ae5e`）。

- **清点文档**：新增 [`design/frontend-next/r03-chat-agent-inventory.md`](../frontend-next/r03-chat-agent-inventory.md)，对照 `main` `6dc2a70e` 的 `ol_chat_storage.js`、`ol_chat_media.js`、`ol_context_wave3.js`，覆盖全量 R03 模块与 S04 / S05 / S08 及双布局六格记录（缺日常正式版原图，外观列统一标「未执行」）。
- **4 项真实缺陷修复**：
  1. **单轮审批拒绝防骚扰守卫与空转熔断**：从 `toolLoop.ts` 拆出 `features/agent/toolCallProfile.ts`（393 行，`toolLoop.ts` 从 1198 行降至 **864 行**，保留 `toAgentToolCall` 与 `delete sanitized.mcpReadOnly`）；新建 `features/agent/approvalDenialGuard.ts`（176 行，`normalizeTargetKey` + `createTurnApprovalDenialGuard`）接入 `toolLoop.ts` / `toolLoopTypes.ts`。首轮定向回归捕获两处强契约冲突（`AW63` 要求无本地路径动态 MCP 拒绝后下一轮仍可复批；`E2` 要求同批 7 个不同写入逐次弹窗 7/7），遂修正为「仅锁定带真实路径目标的写操作与命令 + 按跨轮连续拒绝轮数 `maxUserDenialsPerTurn`（默认 2 轮）封顶 + 连续 2 轮全自动拒绝即熔断 `break`」，完全保留 `AW63` / `E2` / `ask` 逐次审批 / 只读放行契约。
  2. **透明截图 JPEG 压缩垫白底**：`features/chat/ui/attachments.ts` 在两处 `ctx.drawImage`（主尺寸与二次 `0.7` 缩放）前补齐 `ctx.fillStyle = "#ffffff"; ctx.fillRect(...)`（对齐 `ol_chat_media.js`）。
  3. **`ComposerOptions` IME Esc 保护**：`features/chat/ui/ComposerOptions.tsx` 补齐 `!isImeComposing(event)`。
  4. **拒绝卡片与审批弹窗可读中文提示**：`ToolCallCard.tsx` 对 `USER_DENIED` 显示「用户已拒绝审批：」（其他仍为「安全门禁拦截：」）；`ApprovalDialog.tsx` 新增 `formatApprovalGateReason`（仅展示映射，不修改原 `gateReason` 数据字段）。
- **测试、变异与门禁实跑（未重编隔离包）**：
  - 新增 `product/app/test/next-r03-chat-agent-parity.test.mjs`（8 项，含 `5d` 同批多文件写入各问 1 次与跨轮锁定）。11 文件定向回归 **165/165 通过**（含 `AW63`、`E2`、`agent-approval-policy`、`p3-loopback-e2e`、`memory-subagent`、`plan-mode-next`、`chat-attachments`、`next-ui-phase2/5/audit-fixes`）。
  - `/tmp` 隔离副本变异校验 **3/3 全部捕获转红**（禁用 `deniedWriteTargets.has`、移除 `autoDeniedRounds >= 2` 熔断、移除主尺寸 `ctx.fillRect`）。
  - `typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **370 文件 0 违规**、`build:next`（`1.10s`，`main-CYSJR-Yu.js`、`AgentTab-Bwb925JY.js`、`SecurityTab-CRlZ-B-a.js`、`GeneralTab-BVsI1Lhv.js`、`EditorTab-D-ecSmhn.js`、`AppearanceTab-BD_BkLEs.js`、`ModelDialog-CKzGdy-S.js`）+ `verify-next-build` **OK**。
  - 主仓 `verify:independence --phase source`（只读 `rules-v3.json` `44b661ec…`）返回 76 blocking（70 项既有 `automation-framework/target/debug/` 构建产物 + 6 项 `active`，未改规则文件，未逐条展开 `--json`）。
  - 全量 `npm test`：**374 文件 / 5357 项 / 162 suites：5356 通过 / 0 失败 / 1 预期跳过（56.8s）**。
  - 离线门禁 `run_offline.sh`：**105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**；`test_doc_links` **3/3**、`test_status_consistency` **2/2**、`test_repo_hygiene` **3/3**；`build_next_app.sh --dry-run` 通过；`next_acceptance.txt` 保持 `pending`；`git diff --check` 零错误。

## 18. 2026-12-23 R05 编辑与工具面板清点及 4 项修复（未重编隔离包）

代码与测试已提交于 `feat/frontend-pure-source` @ `5e9fdb57`（`5e9fdb57f66b425114dfce3712c810b82e4cb538`）。遵照用户“不要频繁的重构打包”要求，**未重编隔离包**（现有留存包仍为 `ffa4e6e8`，源自 `eb64ae5e`）。

- **清点文档**：新增 [`design/frontend-next/r05-editor-tools-inventory.md`](../frontend-next/r05-editor-tools-inventory.md)，覆盖 `workspace`/`editor`/`search`/`git`/`terminal`/`debug`/`database`/`browser` 八大模块与 S02/S06/S09/S10/S11/S12 验收记录（缺日常正式版原图，外观列统一标「未执行」；诚实登记 `DebugPanel` 为协议级 DAP 控制台、无图形行号槽断点 UI）。
- **4 项真实缺陷修复（`App.tsx` 保持 1198 行零改动）**：
  1. **编辑器标签拖拽/键盘重排与中键关闭**：拆出 `features/editor/EditorTabBar.tsx`（184 行，`EditorPanel.tsx` 从 1186 降至 **1141 行**），支持 HTML5 拖拽、`Alt+Shift+ArrowLeft/Right` 键盘重排与鼠标中键关闭（脏文件仍弹窗）；`editorStore.ts` 新增 `reorderTab`；`styles/workbench/ide.css` 补纯语义变量拖拽提示。
  2. **工作区与全局替换联动 `editorStore`**：`editorStore.ts` 新增 `syncPathRenamed`（单文件/目录同步迁移、保脏状态、防覆盖冲突）、`syncPathDeleted`（仅关干净标签、严格保脏）与 `reloadCleanTabs`（单文件读错不中断）；经 `WorkspaceStore`（`onPathRenamed`/`onPathDeleted`）与 `SearchStore`（`onFilesReplaced`）可选回调在 `bootstrap.ts` 接入。
  3. **盘活终端两个死按钮**：`features/terminal/TerminalPanel.tsx` 抽内部 `TerminalViewport`，盘活 `#termSplitBtn`（左右双栏分屏，单会话自动新建 PTY，关闭一侧退回单栏不销毁后台会话）与 `#termMaxBtn`（最大化/还原面板，不劫持终端 `Escape`），`styles/workbench/workspace.css` 补纯语义样式。
  4. **补齐 4 处面板 IME 保护**：`FileTreePanel.tsx`（重命名/新建输入）、`TerminalPanel.tsx`（标签重命名输入）、`GitPanel.tsx`（新建分支/Worktree 输入）、`WorkbenchCanvas.tsx`（问题弹层 `Escape`）统一接入 `isImeComposing`。
- **测试、变异与门禁实跑（未重编隔离包）**：
  - 新增 `product/app/test/next-r05-editor-tools-parity.test.mjs`（8 项）。15 文件定向回归 **127/127 通过**。
  - `/tmp` 隔离副本变异校验 **3/3 全部捕获转红**（禁用 `reorderTab`、移除 `syncPathDeleted` `!tab.dirty` 保护、禁用 `workspaceStore.ts` `onPathRenamed`）。
  - `typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **371 文件 0 违规**、`build:next`（`1.09s`，`main-DmZF8B4d.js`、`EditorPanel-CMbYPpOd.js`、`TerminalPanel-C2x7GBq7.js`、`GitPanel-Cb67LvQm.js`、`ModelDialog-C8z0Nnbl.js`）+ `verify-next-build` **OK**。
  - 全量 `npm test`：**375 文件 / 5365 项 / 163 suites：5364 通过 / 0 失败 / 1 预期跳过（55.9s）**。
  - 离线门禁 `run_offline.sh`：**105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**；`test_doc_links` **3/3**、`test_status_consistency` **2/2**、`test_repo_hygiene` **3/3**；`build_next_app.sh --dry-run` 通过；`next_acceptance.txt` 保持 `pending`；`git diff --check` 零错误。


## 19. 2026-12-23–24 R06 扩展、自动化与远程集成源码、隔离包及真实模型双布局 E2E 收口

- **源码提交与范围**：`feat/frontend-pure-source` 本地提交为 `e9c255c1e0d0a0b58bd9c12b833b70ee407411b5`（`e9c255c1`），未推送。本轮完成 R01 模型分组倍率与 R06 MCP、REA、SSH、Proxy 完整性修复，差异表和待验收边界见 [R06 扩展、自动化与远程集成清点与验收表](../frontend-next/r06-runtime-integrations-inventory.md) 与 [原版复刻方案](../frontend-next/original-app-parity.md)。
  - **R01 模型分组倍率**：`extractGroupRatios()` 兼容中继、网关和本地发现响应，支持 `groups` / `data.groups` 的数组与映射形式，保留 `0.335` 等有效小数倍率及空模型列表中的有效值。输入框使用 `step="any"`，建议按钮写回 `provider.ratio`，来源变化时清除旧建议，设置搜索可定位到对应页。
  - **MCP 完整性**：`mcp_user_config()` 使用单次字节快照同时生成投影与 SHA-256 revision。`expectedRevision` 在密钥保护和文件写入前校验，冲突保持零文件与零钥匙串副作用，`force` 不能绕过显式 CAS。配置写锁覆盖全部整份写入入口，面板、REA 与 Agent `mcp_server` 工具在冲突后重读并有限重放。临时文件使用 UUID、0600、`sync_all` 与失败清理，primary 和 `.bak` 恢复分别尝试并汇总错误。新配置拒绝仅大小写不同的重名，既有 `global` / `Global` 冲突按精确名称隔离。删除、禁用和断开无条件清理后端会话，迟到连接结果不得复活已删或已禁用项，日志读取失败进入明确错误态。
  - **REA 事务完整性**：新增 `rea_module_set_enabled` 与 `rea_module_update_settings`，`rea_module_save_state` 禁止直接修改 `enabled`。锁序统一为 `REA state → MCP config → REA Skill`，MCP primary / `.bak`、Skill 原目录与状态文件按逆序补偿回滚，原 Skill 不误删。启动 reconcile 与退出 teardown 复用同一事务路径。损坏的 `mcp.json` 在启用前被识别并阻止覆盖，禁用或更新策略时保留坏文件、给出警告并保留 `active_session_dirty` 供修复后重试。
  - **SSH 与 Proxy**：SSH 的结构化字段和兼容 `args` 均经过严格 argv 白名单，拒绝控制字符、前导短横线和危险 OpenSSH 选项，并校验主机、IPv4、IPv6、`ProxyJump`、端口、用户名与私钥路径，`probe` 复用主机与端口校验。Proxy 绑定运行代次，停止、取消启动与空闲停止均尝试恢复系统代理，停止 IPC 报错后回读后端状态，只有回读失败才进入错误态。前端停止成功后不再二次关闭系统代理。开启事务在任一步失败时回滚，无备份关闭保持幂等。macOS 主服务解析采用 fail-closed，检查 `route` 与 `networksetup` 的退出码、stderr、空输出、精确唯一接口、停用项、歧义项和非法服务名，删除静默回退 `Wi-Fi`，解析失败前不创建备份或写入系统代理，并保留 5 秒命令超时与事务锁。
  - **IPC 契约**：REA 新增事务命令后，IPC 生成契约从 557 更新为 **559**，相关测试数量断言同步，生成契约 0 drift。
- **源码全量门禁（`e9c255c1` 实跑）**：
  - `typecheck:next`：**0 errors**。
  - `verify:ipc`：**559/559**，77 模块，0 cycles，0 drift。
  - `verify:arch`：**373 files / 0 violations**。
  - 完整 `npm test`：**376 文件 / 5408 项 / 167 suites：5407 passed / 0 failed / 1 skipped**。
  - `build:next`：通过，产物入口 `main-0QhEJTtn.js`，`verify-next-build` OK。
  - 源码独立性扫描：**PASS / 0 blocking**，规则文件 SHA-256 `44b661ec18941c456903f89205f9cd429f3fb8425ae2fb041929b6366d9e756f` 未改。
  - `src-tauri cargo test --locked --lib`：**1087 passed / 0 failed / 27 ignored**。
  - `automation-framework cargo test --locked --lib`：**95 passed / 0 failed / 13 ignored**。
  - `bash product/recon/run_offline.sh`：**105 files / 1074 Python + 19 Node = 1093/1093 ALL GREEN**。
  - 当前 stable toolchain 未安装 `rustfmt`，因此未运行 `cargo fmt --check`。代码已通过编译、测试与 `git diff --check`。
- **新隔离验证包**：已从 `e9c255c1` 的干净副本全量重编，产物留存于 `product/app/target-next/parity-20261223-e9c255c1/OpenLumind Next.app`。
  - 包元数据：bundle `ai.openlumind.next`，scheme `openlumind-next`，版本 `1.2.0`，大小 `79M`，四个 arm64 可执行文件。签名 `Authority=Lumind Local Signing`，`codesign --verify --deep --strict` 通过。
  - `lumind-ide`：`686653aa2ea7fa7eb7ca8c608940d60fccebaa25504e46fda768afd09331da07`
  - `automation-server`：`618ef22513d9b9b3fb39cddc9e917f6ad4edbcbbc299d4fa71c7eca9c3a752e6`
  - `openlumind-brain`：`51a1d66a705469d5df94c7a263e7d01ca75c7a2788f64fcfdbb5e68b60b70e58`
  - `openlumind-browser-host`：`ebc04c8b2757facc752726ca7dcb1cb14a96e6675015fa1928625c094baa7ebc`
  - 随包资源：`track=next`，`files=1458`，`tools=92`，`skills=116`，`chunks=510`，`resource_version=465f2e8f80ca5a4e1e2884f544981531f63b7a4ade3c992946a10f8d9adfd787`。
  - 包级独立性扫描：**PASS / 0 blocking**，87 non-blocking，6 exempted。规则 SHA-256 `44b661ec18941c456903f89205f9cd429f3fb8425ae2fb041929b6366d9e756f` 未改。既有受控运行时清单 `/private/tmp/lumind-trusted-runtime-manifest-130ec439.json`（SHA-256 `4f0e8e863064b7399691060aa8ae3bcd866801c3d5dd6a94647cb9ab40f271bf`）中的 5 个精确成员已从新 sidecar 重新核对，全部匹配，未放宽规则。
- **留存、门禁与真机边界**：
  - 旧包 `73c4aaa6` 与 `ffa4e6e8` 保留原路径。旧包的扫描阻断只作为历史事实，不归到新包 `e9c255c1`。
  - 正式已装包记录保持 `lumind-ide` SHA-256 `8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`（短值 `83258131…`）不变，本轮未重装或修改正式应用。
  - `product/scripts/next_acceptance.txt` 保持 `pending`，正式入口继续拒绝放行。日常正式版应用截图仍缺，外观对照未验收。
  - **真实模型双布局 E2E 已完成**：2026-12-24 使用模型 `auto/deepseek-v4.1-flash`，在隔离目录 `ROOT=/private/tmp/openlumind-next-r06-e2e-zzRxLX` 与临时工具目录 `/private/tmp/openlumind-next-r06-e2e-tools` 对新包完成验收。Desktop 与 IDE 各自以空密钥拉取、勾选、测试、保存并分别激活 `Desktop真实验收` / `IDE真实验收`；两布局 Ask 均返回 `5 / -1`，Plan 保持只读，Agent 拒绝审批零副作用、批准后仅将 `sum.mjs` 改为 `a + b`，`sum.test.mjs` 与 `unrelated.txt` 的 SHA-256 和 mtime 均不变，独立 `node --test` 均为 **3 pass / 0 fail**。Desktop 执行一次公开 `web_search`，持久化回执 `status=executed`、`__olReceipt=true`、含 `python.org` 来源，`call_409dd648ad4f4ab08b666230`，回执 SHA-256 `09004740d01046f196df3298404223af662d2b5374aa12cb5851d3db84728c5f`。
  - **冷重启、清理与证据**：`compare.json` 为 `equal=true`、`files_equal=true`、`different_sections=[]`；重启前 9 个会话与 state 一致，UI 恢复 `IDE`、`sum-ide`、两模型与 9 个旧会话，重启后 Ask 仅新增 `sess_0a34a660-8d5f-4499-8cf3-9b03a49d0fae` 并返回 `5 / -1`。`decrypted-state-evidence.json` **21/21** 断言为真、`overall_ok=true`，SHA-256 `79a53cd28f25a22ca331509538f1a5cbbadfab3418e4f808fb36aefe77b96234`；`compare.json` SHA-256 `64e73f386c434e207d92cdaf7e8301cd368830b057152ee756345bcaa07beb8d`。最终 `stop` / `check-clean` 通过、端口为空、`real_home_unchanged=true`。首次停止时 macOS 原生文件面板创建 `~/Library/Preferences/ai.openlumind.next.plist`，仅含 `NSNavPanel` / `NSWindow` / `WebPrivacy` 偏好，无业务数据；已归档到 `ROOT/evidence/real-home-native-panel-pref.plist` 并删除恢复，`real-home-restoration.json` SHA-256 `54e524ba2262cf39336086e555ca0d24374525a48d47dd9974fb2bc7c178da10`。`ROOT/evidence/evidence-manifest.sha256` 覆盖 89 个常规证据文件及归档 plist，SHA-256 `c78a48a7ff8cd206f4d8ab97d8cb4fd0432de9f5e1824f6b0c00746c2d9c6e3f`。临时驱动曾遇 AX 定位与原生面板参数问题，均在工具侧解决，未发现源码缺陷；详见 [R06 扩展、自动化与远程集成清点与验收表](../frontend-next/r06-runtime-integrations-inventory.md) 第 5.1 节。
  - **残余边界**：真实模型双布局 E2E 通过不替代真实 MCP/扩展进程、真实 SSH 主机、系统代理恢复或整机复刻验收。剩余 R06 缺口包括 MCP 无损往返与错误操作 UI、Skills 运行语义、Extensions Worker 宿主、Workflow / `test_flow` 生产分发与审批、Replay 附件合并，以及真实外部集成和系统恢复验收。CAS 与配置写锁为进程内机制，跨进程并发、写入失败后的钥匙串映射和绕过 `ExitRequested` 的极端退出仍为残余边界；后续原生文件面板验收仍需保留真实 HOME 前后对照并清理偏好。

## 20. 2026-12-24 R07–R08 开发验收书提交与下一阶段工作流可信执行收口（代码未提交）

- **提交与工作树**：`feat/frontend-pure-source` 先新增本地提交 `999de6d4b9ff8e487d24ea22e1f6293cec3d6c1e`（`docs(next): add R07-R08 development and acceptance plan`），包含 [`r07-r08-development-and-acceptance.md`](../frontend-next/r07-r08-development-and-acceptance.md) 与 [`design/frontend-next/README.md`](../frontend-next/README.md) 索引。随后完成的本轮生产代码、测试与状态文档仍在工作树，尚未提交。未重编隔离包、未安装应用、未推送，`product/scripts/next_acceptance.txt` 保持 `pending`。
- **A1：Workflow 与 Agent 共用可信执行链（生产入口与隔离测试已完成）**：
  - Workflow 顶层补齐全量步骤预检、稳定 `runId` 与真实运行上下文。命令、URL、写入范围、委派角色和权限共用同一裁决，并在真实分发前复核冻结的 `mode`、`sessionId`、`workspaceRoot`、`agentTeam` 与 `securityPolicy`。审批失效后拒绝执行，`auto` 模式不伪造人工运行级授权。
  - 命令内公网 URL 纳入出网门禁，只有明确批准的具体 URL 获得许可。`browser_check` 按可能产生副作用的调用保守分类。Workflow 解析器采用字段白名单，非法 `scope` 或 `isolation` fail-closed。
  - 接通 Agent `workflow(script, args)` 与面板真实运行入口，返回步骤回执、退出码、首个失败和完成状态。子代理禁止调用 `workflow` 与 `test_flow`，不能借子步骤扩大权限。
- **A2：`test_flow` 七动作与快照审批（生产入口与隔离测试已完成）**：
  - `save`、`list`、`show`、`run`、`run_all`、`baseline`、`remove` 已接入真实宿主和 App 注入。`testFlowRunner` 仅在清理成功后把 `cleanupExecuted` 置真，面板区分已清理、无需清理和清理失败，并保留运行与清理错误。
  - 人工批准前冻结流程、待保存步骤、基准、批量列表和 URL，真实分发前复核实时状态，漂移返回 `APPROVAL_CONTEXT_CHANGED`。复核通过后只执行冻结快照，`run_all` 不混入审批后新增流程，`baseline` 采集结束后再次检查变化。
  - 审批等待期间取消或卸载保持零 journal、零登记、零步骤。网络批准只覆盖快照中明确列出的步骤与 URL。
- **取消、旧轮隔离与异常收敛**：
  - 队列写锁等待后，桌面分发读取实时宿主会话，避免旧会话写入新会话。新轮替代旧轮时记录被替代代次，旧轮迟到结果不再污染新轮共享账本或完成门禁。
  - 真实分发后发生异常，或用户停止当前轮且副作用请求已经分发时，收敛为 `RESULT_UNKNOWN` 并持久化 intent/receipt，恢复时不自动重放。回执统一保留退出码、正文、原始回执、结构化断言、测试报告及 `attempted`、`mutated`、`changedFiles`、`mutatedPaths`、`fileSummary` 等字段。
  - 外层异常对可能产生副作用的工具保守标记 `mutated: true` 与 `recheckRequired: true`，即使实际可能未落盘，也要求后续核查。
- **子代理权限收紧**：只读角色、显式 `writable: false` 和任意 `scope` 均按只读子代理执行。`writable: true` 因缺少真实隔离 Worker 在模型启动前拒绝，非空 `isolation` 明确拒绝。工具调用必须具有可验证的文件目标，越界或未知目标拒绝。写入型或权限未知调用返回 `SUBAGENT_READ_ONLY_DENIED`，仅只读但不在白名单时返回 `TOOL_NOT_IN_ALLOWED_SCOPE`。
- **Linux 沙箱安全修复**：`bwrap` 仅从可信系统绝对路径或受信 Nix store 解析，校验文件及父目录为 root 所有且 group/world 不可写，并用 `OnceLock` 固化解码结果，工作区内污染的 `node_modules/.bin/bwrap` 不能成为启动器。仅在 `no_network == true` 时添加 `--unshare-net`，macOS Seatbelt 逻辑保持不变。
- **最终验证**：
  - 完整 `npm test`：391 文件、**5,559 项，5,558 通过、0 失败、1 预期跳过**。`typecheck:next`、`build:next` 与 `verify-next-build` 通过，入口产物 `main-BNG5vi-j.js`。`verify:ipc` **559/559**。`verify:arch` **412 文件 / 0 违规，maxLines=1200**。`git diff --check` 通过。
  - `src-tauri cargo test --locked --lib`：**1,099 通过、0 失败、27 忽略**。`automation-framework cargo test --locked --lib`：**95 通过、0 失败、13 忽略**。`bash product/scripts/build_next_app.sh --dry-run` 通过，`next_acceptance_gate.sh handoff-check` 按 `pending` 预期返回 `rc=6`。
  - `bash product/recon/run_offline.sh`：**105 files / 1074 Python + 19 Node = 1093/1093 ALL GREEN**。
  - 工具契约：**92 = 25 完整 / 25 部分 / 42 缺失，`loadable=0`**。Agent 静态下发 47（无交互宿主）/ 48（有交互宿主），Plan 25，Ask 0。`audit-next-ipc.mjs` 当前静态业务调用覆盖 **276/559**，未解析调用 2，该数字只表示静态引用覆盖。
  - 标准独立性扫描按已核验规则 `/Users/luobinger/projects/10.openlumind/.git/next-audit/rules-v3.json`（SHA-256 `44b661ec18941c456903f89205f9cd429f3fb8425ae2fb041929b6366d9e756f`）运行，返回 `rc=1`，**70 项阻断全部位于既有的 `automation-framework/target/debug`**。未删除这些构建产物，也未修改或放宽规则。以 `--tool-dir` 跳过该目录的补充口径可用于定位源码，不能替代标准门禁结果。
- **验收边界**：A1、A2 只完成到生产入口、源码与隔离组件验证层，未重编隔离包、未安装、未做正式桌面验收，不能据此宣布 R07–R08 完成。人工模式双入口 fixture 当前会产生顶层命令一次及后续 `read` 路径审批，两入口序列一致，该行为仍需正式验收确认。成功命令回执缺少步骤级变更证据时会保守收敛为 `RESULT_UNKNOWN`，fixture 可显式提供 `writeTargets` 验证。
- **残余技术边界**：Linux `bwrap` 仅完成隔离 `cfg` 编译与单测，未在本机 Linux 实机运行。预存跨根硬链接仍可能沿可写路径修改外部 inode，属于既有路径模型边界。工具契约仍有 25 项部分支持、42 项缺失。

## 21. 2026-12-24 R07–R08 桌面验收后 P0 修复

- 修复前签名隔离候选 `parity-20261224-r07-620b4294` 共 16 组，6 通过、9 失败、1 阻塞。验收报告保存在本机 `/private/tmp/openlumind-next-r07-run-fR0Nhh/evidence/REPORT.md`。
- 首跑在 SQLite 写事务内补齐缺失会话，保留删除标记和项目校验。面板与 Agent 共用运行标识，每轮创建新日志，确定结果写 finish。未知副作用由工作区核查入口处理，复查代次和序号，禁止换会话绕过。
- Rust 对声明目标执行前后指纹核对，步骤摘要只列实际变化。Unix 跟踪命令用独立监护进程监听宿主管道。已测 macOS Seatbelt、SIGKILL 测试宿主后的延迟写入、SQLite 重开与人工核查协议。
- 完整前端 5,560 通过、1 跳过，桌面 Rust 1,104 通过、27 忽略。类型、IPC 559/559、架构 413 文件和 Next 构建检查通过。尚未重编签名候选、实际点击恢复界面或执行 Linux 实机验收。未提交、未安装，正式门禁保持 pending。

## 22. 2026-12-24 R07 签名隔离候选四项 P0 复验及交接

第 21 节的待重建事项已完成。签名隔离候选 `parity-20261224-p0-00f4ef2d` 含未提交改动。macOS 原生桌面通过默认会话落盘、双入口文件证据、运行 ID 与 journal 终态对账、强杀回收与冷启动核查四项专项。旧候选 16 组结果保留，未做全量复跑。

- **构建与证据**　HEAD 为 `999de6d4`，构建输入摘要前缀 00f4ef2d。独立副本源码及包级扫描均无阻断，桌面深度严格验签通过。证据清单 292 份校验相符，含 29 张 PNG。完整摘要及路径见 [current.json](current.json)。
- **正常运行**　零会话直接启动成功。面板两轮与 Agent 一轮代次 1/2/3，实际变更 2/1/2，三个独立运行各一次 finish。复核审批树确认读回目标已覆盖，不能套用旧样本的审批次数。
- **异常恢复**　写入前后分别强杀主进程，四次采样未见残留或迟写。跨会话重跑无新增写入。核实生效和未生效分别记录 changeRev 1 和 0，均以 USER_REVIEWED 结束，未自动续跑。操作由 AX 驱动，真人体验待签收。
- **退出与遗留**　已核对受检 HOME 路径恢复及 18787、13037、18630 端口释放。跨会话重跑已拦截，但审批出现过早，PENDING_CONFLICT 被误报为 WORKFLOW_JOURNAL_UNAVAILABLE。先修错误映射与审批前检查，再复测审批失效、取消恢复、A2 七动作和真人体验。Linux 实机、跨根硬链接与 R08 同包全量验收仍待完成。正式门禁 `pending`，未安装、未提交本轮改动。 详见[四项 P0 复验与下一阶段计划](../frontend-next/r07-p0-followup.md)。
- **文档收尾**　已同步根索引和网站镜像。受限环境下本地服务用例失败，修正索引差异后在沙箱外重跑离线检查，105 文件、1,074 项 Python 与 19 项 Node 合计 1,093/1,093 通过。文档轮未重跑前端和 Rust 全套测试。

## 23. 2026-12-24 R07 P0-1/P0-2 错误码与审批前未决阻断修复

本轮按 [r07-p0-followup.md](../frontend-next/r07-p0-followup.md) 完成第一批 **P0-1（未决冲突错误码误报）** 与 **P0-2（审批前检查未决任务及并发/二次确认守卫）** 源码修复、专项测试与三项变异验证。未改动 P0-3 待拍板的磁盘 YAML 修改语义，未重编隔离候选 `parity-20261224-p0-00f4ef2d`，未安装、未提交 Git，正式门禁保持 `pending`。

- **Rust 二次确认守卫**：`product/app/src-tauri/src/agent_runtime/journal.rs` 的 `reconcile_step` 增加 `closeAfterReview == true && confirmed != true` 拒绝（返回 `PROTOCOL_MISMATCH`），防止未完成二次确认解除 `reconcile` 阻断；保留写锁内 `begin`/`intent` 返裸码 `PENDING_CONFLICT`。`tests.rs` 新增 `workflow_pending_conflict_workspace_isolation_and_review_guards` 覆盖工作区隔离、并发 `intent` 碰撞、新会话 `begin` 拦截、`needs_user` 与缺 `confirmed` 持续阻断及二次确认放行。
- **错误码分类与原运行标识反查**：`workflowJournal.ts` 收敛为已知 `agent_runtime` 错误码白名单（含 `PENDING_CONFLICT`、`SCHEMA_MISMATCH`、`FORBIDDEN_PATH`），`resolveWorkflowJournalRpcCode` 精准识别裸码与 IPC 包装（如 `[IPC:agent_journal] ...` / `IpcError`）并移除任意大写裸码拼接（未知错误落回 `WORKFLOW_JOURNAL_UNAVAILABLE`）；新增 `isWorkflowJournalStorageErrorCode` 严格区分存储故障与运行冲突；`begin`/`intent` 碰撞 `PENDING_CONFLICT` 时尽力反查 `recover_workspace` 附带原运行标识 `wf_*` 与核查引导；`workflowRunnerPreparation.ts` 的 `unmatched` 分支补充原运行标识；`workflowRunner.ts` 在零步骤 attempted 且已有 `WORKFLOW_JOURNAL_` 错误码时保留原码不被 `finish` 异常覆写为 `RESULT_UNKNOWN`。
- **双入口审批前阻断与核查聚焦**：新增 `checkWorkflowWorkspacePending` 并经 `workflowRuntimeWiring.checkPendingConflict` 分别接入 `workflowPanelRunPreparation.ts` 与 `bootstrap.ts` 中的 Agent `prepareWorkflowApproval`（`bootstrap.ts` 仅增 2 行至 1,193 行，`App.tsx` 未动）；顶层审批前与 `beforeDispatch` 登记运行级授权前均执行复核，冲突及存储故障零审批拦截。`WorkflowPanel.tsx` 区分冲突告警（带原运行标识与「打开工作流核查」按钮）与存储故障告警；`WorkflowRecovery.tsx` 复用 `parseRecoverWorkspaceRuns` 与 `resolveWorkflowJournalRpcCode`，仅在 `workflow-review` 携带 `detail.focus === true` 时移焦，常规窗口 `focus` 不抢焦点。
- **验证与变异**：新增 `product/app/test/next-workflow-pending-conflict.test.mjs`，扩充 `next-workflow-runtime-wiring.test.mjs`、`next-workflow-panel-preparation.test.mjs`。定向 5 文件 **34/34** 通过；**3/3** 变异验证（移除 `PENDING_CONFLICT` 白名单、跳过审批前检查、移除 `closeAfterReview && !confirmed` 守卫）全部精准捕获并还原。全量 `npm test` **392 文件 / 5,570 项 / 167 suites（5,569 通过、0 失败、1 跳过、0 取消）**；`typecheck:next`、`verify:ipc` **559/559**、`verify:arch` **413 文件 0 违规**、`build:next`（`main-Cmu2wC6E.js`）+ `verify-next-build`、`src-tauri` **1,105 通过 / 0 失败 / 27 忽略**、`automation-framework` **95 通过 / 0 失败 / 13 忽略**、`run_offline.sh` **1,093/1,093**、`git diff --check` 均通过。当前 shell 未设置 `OPENLUMIND_INDEPENDENCE_RULES`，本轮未重跑 `verify:independence`。
- **遗留**：隔离包 `00f4ef2d` 为修改前产物，P0-1/P0-2 需在后续重编新签名隔离候选后完成实机复验。

## 24. 2026-12-24 R07 P0-3 过期审批、磁盘 YAML 变更作废与并发保护

用户已确认语义：**磁盘 YAML 修改或删除即作废旧确认与内存快照并提示重新加载**。本轮按该语义完成 P0-3 源码修复、专项测试与三项变异验证。未改动 Rust 代码，未重编隔离候选 `parity-20261224-p0-00f4ef2d`，未安装、未提交 Git，正式门禁保持 `pending`。

- **磁盘 YAML 与内存草稿双点校验**：`workflowLoader.ts` 新增 `verifyWorkflowSourceFile` 逐字节校验磁盘内容与加载快照，修改、删除或读取失败均返回 `WORKFLOW_SOURCE_CHANGED`；`workflowApproval.ts` 在顶层审批前与 `beforeDispatch` 分发前（登记运行级授权前）双点校验 `getCurrentScript` 与 `sourceFile`，阻断未批准新内容与旧快照执行。
- **等待审批宿主取消与上下文漂移复核**：`workflowRunRegistry.ts` 新增独立 `pendingPreparations` 与 `trackPreparation` 随 `cancelAll` 立即中止等待审批弹窗（不计入 `size()`）；`workflowPanelRunPreparation.ts` 通过 `prepController` 监听外部与宿主取消并透传 `getRunContext`、`sourceFile`、`getCurrentScript`（`bootstrap.ts` 仅增 2 行至 1,195 行，`App.tsx` 保持 1,199 行未动）。
- **面板重新加载提示与旧轮归属隔离**：`WorkflowPanel.tsx` 绑定加载时源文件快照，新增 `WORKFLOW_SOURCE_CHANGED` 告警与「重新加载」按钮（仅重读最新 YAML 不自动执行）；新增 `runGenerationRef` 与同步 `abortRef.current` 防双击和旧轮晚到回调污染新轮状态。
- **验证与变异**：新增 `product/app/test/next-workflow-expired-approval.test.mjs`，扩充 `next-workflow-run-registry.test.mjs`。P0-3 定向 7 文件 **33/33** 通过；**3/3** 变异验证（跳过 `verifySourceUnchanged("dispatch")`、跳过 `cancelAll` 中 `pendingPreparations`、移除 `workflowPanelRunPreparation` 的 `getRunContext` 透传）均捕获并还原。全量 `npm test` **393 文件 / 5,576 项 / 167 suites（5,575 通过、0 失败、1 跳过、0 取消）**；`typecheck:next`、`verify:ipc` **559/559**、`verify:arch` **413 文件 / 0 违规**、`build:next`（`main-CNOKHe8-.js`）+ `verify-next-build`、`run_offline.sh` **1,093/1,093**、`git diff --check` 均通过。本轮未修改 Rust 代码（沿用上轮 `src-tauri` 1,105 / `automation-framework` 95），未设置 `OPENLUMIND_INDEPENDENCE_RULES` 未重跑 `verify:independence`。
- **遗留**：隔离包 `00f4ef2d` 未包含 P0-1/P0-2/P0-3 修复，待继续完成 A2 七动作/取消恢复/真人审批准备后重编新签名隔离候选复验。

## 25. 2026-12-24 R07 第二批 P0-4/P0-5/P0-6 源码核查补齐与单测/变异验证

本轮按 [r07-p0-followup.md](../frontend-next/r07-p0-followup.md) 完成第二批 **P0-4（A2 `test_flow` 七动作）**、**P0-5（取消与异常恢复）** 与 **P0-6（人工审批体验）** 源码补齐、缺陷修复、专项单测与三项变异验证。未改动 Rust 源码，未重编隔离候选 `parity-20261224-p0-00f4ef2d`，未安装、未提交 Git，正式门禁保持 `pending`。

- **P0-6 人工审批体验与来源区分**：`approvalContext.ts` 扩展 `ApprovalInitiator` 与可选 `readTargets`、`authorizationScope`、`sandboxSummary`、`networkSummary`、`consequenceSummary`；`workflowApproval.ts`、`workflowPanelRunPreparation.ts`、`workflowToolGuard.ts`、`testFlowApproval.ts` 与 `bootstrap.ts` 全链路标记真实发起方（面板顶层与无 `parentOperationId` 的二次步骤弹窗绝不误标 Agent）；`ApprovalDialog.tsx` 新增 `resolveApprovalInitiator` 与 `formatApprovalInitiator`，动态渲染来源徽标与描述文案（面板不含 Agent）、读写路径分离、沙箱/网络权限、拒绝与中断后果说明、长命令折叠/展开（默认保留 `max-h-48 overflow-auto`），默认聚焦「拒绝 (Esc)」并通过 `onCloseAutoFocus` + `useEffect` 兜底归还焦点至触发元素（`features/chat/ui/index.ts` 补齐导出）。
- **P0-4 `test_flow` 七动作回执与面板接线**：`TestFlowPanelSection.tsx` 在 `run_all` 子项补齐清理状态徽标、`cancelledSteps`、`firstFailure`、`cleanupError`/残留路径、`cleanupGuidance`，导出 `TestFlowResultDetails` 并增加 `runGenerationRef` 旧轮回调隔离；`testFlowService.ts` 的 `run_all` `content` 保留原前缀并在末尾追加清理失败（未清理+残留路径）与首个失败；`testFlowResultAdapter.ts` 的 `reportFromSuite` 要求零取消、零未运行且子项无清理失败/取消；`testFlowPanelRunner.ts` 接入 `getRunContext`、`trackPendingAbort`、`authorize` 第 4 参 `runContext` 与局部 `prepController`，传入 `initiator: "test-flow-panel"`。
- **P0-5 取消恢复与真实缺口修复**：`bootstrap.ts` 接通 `testFlowPanelExecutor` 取消追踪并在 `session:selected` 与 `onDispose` 补充 `testFlowHost?.abortAll()`（净减 9 行至 **1,186 / 1,200**，`App.tsx` 保持 1,199 行未动）；`WorkflowPanel.tsx` 扩展 `review` 告警（`RESULT_UNKNOWN` + 运行 ID + 「打开工作流核查」按钮）并导出 `buildRuntimeAlert`；修复在测试中抓到的真实源码缺口——`workflowJournal.ts` 的 `createDurableWorkflowJournalPort.recoverPending()` 原先无条件 `if (entry.receipt) continue;`，忽略了带 `resultUnknown`/`recheckRequired`/未知 `mutated` 的未决收据，现改为按 `state: "unknown"` 返回并带 `journalRunId`（初版误判不存在的 `verification === "unknown"`，已由 `audit-next-ipc` TS2367 捕获并移除）。
- **验证与变异**：新增 `product/app/test/next-p0-batch2-approval-ux.test.mjs`（5 项）与 `product/app/test/next-p0-batch2-testflow-and-cancel.test.mjs`（6 项），联合日志加固/冲突测试 **33/33** 全绿，前序既有 9 文件 **95/95** 全绿；**3/3** 定向变异验证（`reportFromSuite` 退回旧判定、`recoverPending` 忽略未决收据、`ApprovalDialog` 硬编码 Agent 文案）均命中必红并还原转绿。全量 `npm test` **395 文件 / 5,587 项 / 167 suites（5,586 通过、0 失败、1 跳过、0 取消）**；`typecheck:next`、`verify:ipc` **559/559**、`verify:arch` **413 文件 / 0 违规**、`build:next`（`main-BOiQINGE.js`）+ `verify-next-build`、`run_offline.sh` **1,093/1,093**、`git diff --check` 均通过；Rust 实跑 `cargo test --locked --lib tasks::` **50 通过 / 0 失败 / 1 忽略**（本次未改 Rust 源码，全量沿用 1,105 / `automation-framework` 95）。当前 shell 未设 `OPENLUMIND_INDEPENDENCE_RULES`，未重跑 `verify:independence`。
- **遗留**：隔离包 `00f4ef2d` 早于 P0-1–P0-6 修改；本机无 jsdom，真实 Radix DOM 焦点待新签名隔离候选实机真人签收时确认；Linux（P0-7）、跨根硬链接及 R08 同包全量验收待执行。

## 26. 2026-12-24 新签名隔离候选 `parity-20261224-p0b2-188709eb` 桌面复验与缺陷检出

- **构建、签名与独立性扫描**：基于 `HEAD=999de6d4`、`tree_files=4825`、`tree_sha256=188709eb…`、`diff_sha256=65912881…` 隔离副本打包并归档至 `product/app/target-next/parity-20261224-p0b2-188709eb/OpenLumind Next.app`；`Identifier=ai.openlumind.next`、`Authority=Lumind Local Signing`、`codesign --verify --deep --strict` 通过（`valid on disk`、`satisfies its Designated Requirement`）；`openlumind-brain` 统计 `track=next`、`files=1458`、`tools=92`、`skills=116`、`chunks=510`；`phase=source` PASS（0 blocking），规范路径下显式传入复用 `dd9d03252a2fb245/out/tauri-codegen-assets` 补跑 `phase=bundle` PASS（0 blocking、`compressed-verified-asset: 3`、0 broken/cyclic）。未修改 `build_next_app.sh` 或产品代码，记录脚本两处小瑕疵（① `ROOT` 的 `pwd` 未加 `-P` 致 macOS `/var` 软链失配；② 增量复用 `tauri-codegen-assets` 时 `newest >= BUILD_START_MS` 漏传 `--codegen-assets-dir`）。
- **P0-1 ~ P0-6 原生桌面复验（独立 `RUN_ROOT=/private/tmp/openlumind-next-p0b2-e2e-3m7l46tt`，本机 `127.0.0.1:3425` `auto/deepseek-v4.1-flash`）**：
  - **原四项 P0 专项回归（PASS）**：零会话 `0→1` 无 `SESSION_NOT_SAVED`；面板首跑 `wf_fea2ef8d`（gen 1，变更报 `out/dispatch.log、out/count.txt`、`same.txt` 未动）、同会话复跑 `wf_7c2d787a`（gen 2，变更报 `out/dispatch.log`）、Agent 同 YAML `wf_6b626351`（gen 3，`dispatch.log="xxx"`、`count.txt` 重建）；`p0-crash` 主进程 `SIGKILL` 四次采样 `alive_counts=[0,0,0,0]` 无迟写；`p0-before` `not_applied` 收束 `change_rev=0`。
  - **P0-1 / P0-2（PASS）**：`p0-crash` 冷启动后，同会话面板、新会话面板、Agent 三入口全部 `approval_shown=false`、精准报 `WORKFLOW_JOURNAL_PENDING_CONFLICT`（无 `WORKFLOW_JOURNAL_UNAVAILABLE`）、冲突期 `runs 4→4` 零写入；点「打开工作流核查」焦点落核查卡片 `AXGroup`；首点「已核实有变更」不解锁（`change_rev=0`），二次确认收敛为 `incomplete / USER_REVIEWED / verified_applied / change_rev=1`；显式重跑 `wf_7f86b467`（`change_rev=2`）成功，再冷重启无核查卡片、零重放。
  - **P0-3（PASS）**：审批等待期改写 A→B 与删除 YAML 均拦截返回 `WORKFLOW_SOURCE_CHANGED` 且零写入，点「重新加载」不自动执行；切会话测试中 Radix 模态审批框隔离了底层「新建对话」按钮（`Cmd+N` 未绑定新建对话），未发生绕过与写入。
  - **P0-4（🟡 部分通过，检出 1 项真实缺陷）**：空目录 `run_all`（`TEST_FLOW_NO_FLOWS`）、`save`（新建/重名拒 `TEST_FLOW_ALREADY_EXISTS`/勾选覆盖）、`list`/`show`（0 审批）、`run`（通过/失败均 0 残留）、混合 `run_all`（`corrupt.json`+`fail`+`pass`、`passed=1, failed=2`、0 残留）、`remove`（移入回收站含恢复提示）、`p0-testflow-b` 跨项目隔离全通过；**真实缺陷**：`baseline` 审批通过后 `.openlumind/flows/.baselines/base-flow/step-1.json` 已真实写入（约 **10 MB**），但回读校验与 `readBaseline`（`testFlowStore.ts:346,412`、`testFlowService.ts:358,571,647`）走编辑器 `read_text_file`（`files.rs:11,1392`，5 MB 硬上限）报 `TEST_FLOW_STORAGE_ERROR`（假失败且阻断后续比对/覆盖）。
  - **P0-5（PASS）**：Workflow 审批按 Esc 拒（零写入、`runs 6→6`）；Workflow 运行中取消（`alive_counts=[0,0,0,0]`、`late/after` 无、`RESULT_UNKNOWN` + 核查入口）；`test_flow` 审批拒；慢 shell 取消回执 `TEST_FLOW_CANCELLED`（`0/2 通过，1 未运行，1 取消；临时目录已清理`、`alive_counts=[0,0,0,0]`、`residual_tmp_dirs=[]`）。（注：`axdrive key 53 --front` 未穿透 WKWebView，改用 `osascript System Events key code 53` 实测 Esc 即关弹窗。）
  - **P0-6（🟡 客观取证完成，真人签收待 lumind 亲自确认）**：四类独立 AX 快照准确区分（`Workflow 面板` 顶层+二次步骤无 Agent、`测试流面板 (test_flow)` 无 Agent、`Agent 会话`）；初始焦点均落 `AXButton「拒绝 (Esc)」`；长命令默认折叠、点「展开完整命令」切换为「收起」并显示 27 段尾部；真实 Esc 关闭零写入。（注：AX/点击触发后 Esc 焦点落回 `AXWebArea OpenLumind`，待真人以 `Tab+Enter` 键盘路径实测确认；`01-initial-collapsed.png` 目标路径下方多一行 `-` 占位符；冷启动打开项目或切会话后 `WorkflowPanel` 需点一次「刷新」才加载 YAML 列表。）
- **证据与收尾**：510 份证据（69.5 MB）已归档至 `product/app/target-next/parity-20261224-p0b2-188709eb/evidence/` 并经 `evidence_manifest.py --verify` 校验通过（`manifest_sha256=04b8b6c1…`）；临时构建目录已清理（保留候选目录与 `RUN_ROOT` 供真人验收）；停机后 `18787/13037/18630` 全释放，真实 HOME 仅产生系统文件面板偏好 `ai.openlumind.next.plist`（4 键无业务数据），已备份移出并确认 `home-restored.json` 全洁净。正式门禁 `next_acceptance.txt` 保持 `pending`，未安装、未提交 Git。

---
status: active
verified_at: 2026-12-21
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

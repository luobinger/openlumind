---
status: active
verified_at: 2026-12-20
source_of_truth: design/status/current.json
---

# 2026-12-20 第一批本地整合 S 候选交接文档与机器状态复核

## 1. 范围、基线与红线

- **任务范围**：T 组只做 P1-6/P2-9 第一批本地整合 S 的交接文档、机器状态与 `MANIFEST.md`；未修改产品代码、测试、脚本、权限规则、构建门禁或用户区。
- **基线**：`feat/frontend-pure-source` @ `2e35dbbd6558ebc17b1c72c92157a9852b54f5e7`。
- **本地隔离候选**：`audit-S-1797697120` @ `a03db25c7176d6ddd17cdeadddce49bc9e5cf658`，树 `daab614b22feb970831d70fa9e991f9f4677115f`（`git rev-parse a03db25c^{tree}` 复核，与 S 组交付记录一致）。
- **未发生的高影响动作**：候选未合回 `feat`/`dev`/`main`，未推送、未正式发布、未打包、未安装、未切流；正式门禁 `product/scripts/next_acceptance.txt` 仍为 `pending`。已装正式版继续沿用既有回滚记录（`lumind-ide` `83258131…`，完整 sha256 `8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`，回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`），本轮未复查用户设备、未触碰 `~/.openlumind` 或 `~/.lumind`。
- **隔离方式**：临时 `HOME`；`product/app` 用 `pnpm --offline --frozen-lockfile --frozen-store --trust-lockfile` 从本机 store 安装；Python 侧仅在本工作树忽略目录准备 venv 与 `v3oracle` 夹具；无头 Chromium 使用独立可执行文件，不占用用户 Chrome profile。未写入主树或修改任何锁文件。

## 2. 来源区分：历史审核 / 第一批候选验证 / 未验收

| 类别 | 内容 | 口径 |
| :--- | :--- | :--- |
| **历史审核基线** | `2e35dbbd` 审核记录：静态 IPC **231/556**、`tool-parity.mjs` **13/92（14.1%）** 完整实现、`verify:arch` 275 文件、`npm test` 4567 项、Rust 994/0/27 引用、离线 F 组三口径（104/1070、旧 dist 135/1093/1102 rc=1、模拟 104/1072） | 保留在 [current.json](current.json) 的 `historical_audit_2e35dbbd` 与 [frontend-next 接线审计](../frontend-next/parity-gap-audit.md) 历史段落；**不代表第一批候选现状** |
| **第一批候选验证（本组复核）** | `a03db25c`：`verify:next` 通过、IPC **234/556**、工具契约 **8 完整 / 15 部分 / 69 缺失**、`npm test` **4854/0/2**、隔离浏览器 **9/9**、离线两态 **105 文件 / 1080**、正式门禁 pending | 下列实测为 T 组本机复跑；数字来源逐项标明；候选**未正式验收** |
| **未验收 / 后续改进** | 真实桌面端闭环（隔离目录/端口）、真实模型、完整工具面、语言覆盖、懒加载/search_tools、watchdog/会话镜像/名册接通、历史子套件不计 Next 能力等 | 见 §4；**禁止**宣称真实模型、桌面端、回滚、完整工具面或全部 P0/P1 通过 |

## 3. 复核命令与结果（2026-12-20，T 组实测）

| 项目 | 命令 / 依据 | 结果与退出码 | 来源说明 |
| :--- | :--- | :--- | :--- |
| 基线与候选身份 | `git rev-parse` / `git show -s --format='%H %T'` | 基线 `2e35dbbd`；候选 `a03db25c`；树 `daab614b…` 与 S 记录一致 | T 复核 |
| 依赖安装 | `HOME=<tmp> pnpm --offline --frozen-lockfile --frozen-store --trust-lockfile install`（`product/app`） | exit 0；锁文件未改；`package-lock.json` 与 `pnpm-lock.yaml` 对 `@tauri-apps/plugin-store` 解析分别为 2.4.3 / 2.4.4（两份锁有差异），**未验证 `npm ci`** | T 实测 |
| 纯源码门禁 | `npm run verify:next` | exit 0；`tsc` 0 错误；`verify:ipc` **556/556**（77 模块、0 环、0 drift）；`verify:arch` **304 文件 0 违规**（maxLines=1200）；`verify-next-build` OK（仍有 `INEFFECTIVE_DYNAMIC_IMPORT` 提示） | T 实测 |
| 静态业务 IPC 复算 | `node scripts/audit-next-ipc.mjs --json` 与 `--ref 2e35dbbd --json` | exit 0；当前 **234/556（42.1%）**、剩余 322；相对 `2e35dbbd` 的 231 **新增 `git_stash` / `git_stash_list` / `git_stash_pop` 3 条、0 移除**；插件 6 包 18 方法 + 1 拖放事件，`unresolved` 2 处 | T 实测 |
| 工具契约分级 | `node scripts/tool-contract-report.mjs --json` | exit 0；目录 92 = **完整 8 + 部分 15 + 缺失 69**；`duplicates=[]`、`declaredNotInCatalog=[]`；实际下发 **Agent 23（关顾问 22）/ Plan 12 / Ask 0**，`loadable=0` | T 实测；与审核时 `tool-parity.mjs` 的 13/92 不是同口径 |
| 全量前端测试 | `npm test`（临时 HOME、隔离无头 Chromium、全局 eslint 前缀可用） | exit 0；**4856 项：4854 通过 / 0 失败 / 2 跳过**（45.74s）；跳过项为需 `dist-src` 的 Vite 源码构建散文守卫、需显式只读 A-track 资源路径的实包 CLI 守卫 | T 实测；首次运行因临时 HOME 下 `npx --no-install eslint` 找不到全局 eslint 多跳过 1 项，补齐隔离前缀后与 S 记录一致 |
| 隔离浏览器交互 | `ui7-interaction.test.mjs`（包含在 `npm test` 中） | **9/9 通过**；真实 React + 真实样式 + 隔离无头 Chromium，覆盖 1440×900 与 390×844（顶栏菜单/焦点、执行方式菜单、语气与压缩弹层、深色 color-scheme、侧栏/助手标签、窄屏输入区） | T 实测；Kettu 内嵌浏览器 1440/390 Web 预览沿用 S 交付记录，T 未重开 Kettu 预览 |
| 离线门禁（无 dist） | `bash product/recon/run_offline.sh`（干净树，无 `product/app/dist`） | exit 0；**105 文件，Python 1061/1061 + Node 19/19 = 1080/1080**，下限 105/1080，ALL GREEN | T 实测 |
| 离线门禁（旧 dist 分支） | 临时放置占位 `product/app/dist` 后同上，随后清理 | exit 0；**105 文件，1061 + 19 = 1080/1080**，ALL GREEN；脚本静态忽略旧 dist（S 记录真实旧 dist 同值；本组未复刻真实旧 dist 内容） | T 实测 |
| `test_runtime` 分组 | `local_brain_gateway/.venv/bin/python recon/agent_runtime/test_runtime.py` | exit 0；**7/7**：`next 1/1`（`rollback.mjs`）、`historical-archive 5/5`（执行归档脚本的历史回归，强制阻断但不计为 Next 通过）、`legacy-runtime 1/1`（旧运行时，不计为 Next） | T 实测；**历史子套件不计为 Next 能力** |
| Rust / automation | `git diff --name-only 27e2c19d a03db25c -- product/app/src-tauri product/app/automation-framework` | 差异文件 **0**；沿用 O 组 `27e2c19d` 记录：`cargo test --locked --lib` **1005 passed / 0 failed / 27 ignored**，`automation-framework` 95/0/13 | **S/T 未重跑**，非本组实测 |
| 正式门禁 | `bash product/scripts/next_acceptance_gate.sh t-check` | exit **6**；`next_acceptance.txt` 为 `pending`，在任何副作用前拒绝 | T 实测 |

## 4. 明确未验收项与后续改进

1. **IPC 静态调用与真机差距**：`verify:ipc` 556/556 只证明注册与生成契约一致；234/556 是静态业务调用点，不等于运行时可达、Tauri 授权或真机执行；剩余 322 条未接入。
2. **真实桌面端闭环未验收**：隔离目录与隔离端口的真实桌面端验收未完成；真实 WebView、原生文件选择器、系统拖放、失焦通知、TCC、Keychain 等未验证；Phase 3/UI-7 仍不得记为真机或全量交互验收通过。
3. **未接通工具与懒加载**：92 工具目录仍有 15 个部分支持、69 个缺失；`read_skill` 已收窄为仅 `name` 接线并降为部分支持（`args` 未接线）；`browser` 仅部分 action；`search_tools` 未接通，`loadableTools=0`（无工具懒加载）；构建仍有公共桶静态/动态导入重叠提示。
4. **语言覆盖有限**：`firstFrame.initLocale()` 与 `loadMonacoNls()` 已从空桩落地（含 Monaco 中文包与英文兜底），但 zh-CN/en-US 仅覆盖通用设置、设置页框架与工作台核心；其他设置页与部分面板仍为中文，界面已如实标注未翻译，不宣称全界面双语。
5. **离线历史子套件不计 Next 能力**：105 文件 / 1080 断言是仓库离线回归总数；其中 `test_runtime` 的 `historical-archive 5/5` 与 `legacy-runtime 1/1` 属历史/旧运行时回归，Next 现行仅 `next 1/1`。
6. **watchdog / 会话镜像 / 名册未从 Next 调用**：`watchdog_*`、`chat_mirror_*`、`session_registry_*` 在 `src-next` 仅有生成清单与 `core/ipc/domains` 包装，未见业务调用点。
7. **发布与验收边界**：候选未合回 `feat`/`dev`/`main`、未推送、未安装/打包；正式门禁 `pending`；已装正式包保持回滚版本；不得宣称真实模型、桌面端、回滚或全部 P0/P1 通过。

## 5. 文档与清单复核

- **改动面**：仅文档与 `MANIFEST.md`（`design/status/`、`design/frontend-next/`、`design/development/`、`INDEX.md`、`website/public/INDEX.md`、`product/app/AGENTS.md`、`product/app/README.md`、`MANIFEST.md`）；未修改产品代码、测试、脚本、权限规则、构建门禁或用户区。
- **JSON**：`python3 -m json.tool design/status/current.json` exit 0。
- **状态一致性**：`local_brain_gateway/.venv/bin/python product/recon/hygiene/test_status_consistency.py` **2/2 passed**，exit 0。
- **活跃文档断链 / Frontmatter**：`local_brain_gateway/.venv/bin/python product/recon/hygiene/test_doc_links.py` **3/3 passed**，exit 0；`design/frontend-next/*.md` 7 文件额外断链与 Frontmatter 检查 0 断链、0 问题，exit 0。
- **仓库卫生**：`local_brain_gateway/.venv/bin/python product/recon/hygiene/test_repo_hygiene.py` **3/3 passed**，exit 0。
- **索引副本**：`cmp -s INDEX.md website/public/INDEX.md` exit 0（逐字节一致）。
- **MANIFEST**：`python3 product/scripts/gen_manifest.py` 连续重生成，固定 `tracked=4466`、`untracked=0`；首次生成因 `MANIFEST.md` 自身字节数更新，自第二次起去除首行生成时间后逐字节一致（稳定）；清单包含 `design/status/session_log_2026-12-20_第一批本地整合S交接与文档收口.md` 与归档后的 2026-12-18 日志路径，不含旧活跃路径。
- **提交前检查**：`git diff --cached --check` exit 0；变更敏感内容扫描仅统计命中数（不打印原文）为 **0**；未修改任何锁文件。
- **四层规范**：`design/status/` 仅保留最近 2 份 `session_log_*.md`；2026-12-18 游戏链路日志已 `git mv` 至 `design/archive/sessions/` 并同步活跃文档链接；历史审核数字保留为历史快照，未批量覆盖。
- 本组自身提交哈希不预填于文档，见 Git 历史。

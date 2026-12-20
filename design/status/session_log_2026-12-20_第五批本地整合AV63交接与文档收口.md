---
status: active
verified_at: 2026-12-20
source_of_truth: design/status/current.json
---

# 2026-12-20 第五批本地整合 AV63 候选交接文档与机器状态复核

## 1. 范围、基线与红线

- **任务范围**：AZ 组仅负责第五批交接与双态离线复核：核对分支/基线/规则，在 AV63 最终树上执行 `run_offline.sh` 两态与定向回归，复核正式门禁、工具契约与 IPC 口径，最小同步当前态交接文档、`current.json`、索引及 `MANIFEST.md`。**未修改产品实现、依赖、锁文件、测试、规则、验收标记或任何在途组**；未修改正式门禁脚本或门槛；未访问用户数据/配置、真实技能、凭据或中枢；未推送、发布、正式打包、安装、启动桌面或调用外部模型；未再派会话。
- **工作树与分支（git 实测）**：本组仅在新建干净 worktree `/Users/luobinger/projects/10.openlumind-worktrees/kettu-az-f4f0d786` 操作，从本地 `audit-AV63-joint` @ `b412d6ac91366578df3bf8c35e9bc6e7569d2b03`（树 `e1076ee44d3895e44e97f5d1a5e8f01aa67e5294`）切出本地分支 `audit-AZ-b412d6ac`，未沿用默认 `main` 起点。
- **版本链（git 实测）**：基线 `feat/frontend-pure-source` @ `2e35dbbd6558ebc17b1c72c92157a9852b54f5e7`（树 `47f2428d9d53a134df7e37ba80a379951b3db193`）。第五批两条并行支线均从 `91a91dbb5fb87780bcfc8024dcbc1ab1f6b2cb1a` 分出：AS63/AU `audit-AS63-18300490` / `audit-AU-AS63` @ `245346790054c235e1b8b27cedb81fb9c6e36e59`（树 `7ae5972fcca11d049113ff0409072a65a617f4c1`，父 `5c79d7f0`）；AT `audit-AT-91a91dbb` @ `264ec501a661587a71d71f59c4aff04366c26cbd`（树 `afe298ec7dbe4dec6d3d96e91cd45682277a8e5e`，父 `91a91dbb`）。AV63 合入提交 `audit-AV63-joint` @ `b412d6ac91366578df3bf8c35e9bc6e7569d2b03`（树 `e1076ee44d3895e44e97f5d1a5e8f01aa67e5294`），父为 `24534679` 与 `264ec501`，合并基 `91a91dbb`。
- **提交窗口**：`91a91dbb..b412d6ac` 共 4 个非合并 + 2 个合并提交，24 文件 `+1802/-193`；仅改 `product/app/src-next/`（13 文件）与 `product/app/test/`（11 文件）；锁文件、`product/scripts`、`product/recon`、`next_acceptance.txt` 差异 0。
- **已交付组**：仅记录真实已交付的 AS63/AU、AT、AV63；不将本组交接文档或审计复核写成产品实现改动。
- **本地隔离候选**：AV63 为本地隔离候选，**未合回 `feat/frontend-pure-source`/`dev`/`main`、未推送、未打包、未安装、未切流**；正式门禁仍 `pending`（拒绝 rc=6），不能上线。
- **实际安装未变**：已装 `~/Applications/OpenLumind.app` 仍为回滚后的正式版 `lumind-ide` sha256 `8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`（`83258131…`；回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`，数据备份 `~/openlumind-backups/pre-cutover-20261219-075448`），本轮未复查用户设备。
- **隔离与离线依赖**：测试使用隔离 `HOME` 与本树忽略目录下的临时数据，临时路径不含 `.venv`；不覆盖既有 `product/app/dist` 或其他既有内容；离线使用本树已有依赖，未联网、未改锁文件。

## 2. 来源区分：AV63 外部回报 / 负责人导出 / AZ 本树实跑 / 历史快照

| 类别 | 内容 | 口径 |
| :--- | :--- | :--- |
| **AS63/AU、AT、AV63 交付** | AS63/AU `24534679` 对齐 `read_skill` 契约、权限与工具回放；AT `264ec501` 接通跟踪任务 `activeForm`/`owner`/`metadata`；AV63 `b412d6ac` 合入两条支线并保留技能与模式边界 | 代表第五批代码已合入本地候选；**未验收、未上线** |
| **AV63 工单全量回报（任务输入）** | 5050 项：5048 通过 / 0 失败 / 2 跳过（缺 `dist-src`、A-track 资源） | AV63 交付回报，与 AZ 实跑分列、不累计 |
| **AV63 并集与负责人导出（任务输入）** | 并集 219/219；负责人独立最终导出十一文件含 task 206/206 | **与并集重叠，不得加总**；不计入 AZ 实跑或旧总数 |
| **AV63 历史离线临时路径（任务输入）** | 此前临时路径含 `.venv`：1078/1080；换路径后：1080/1080 | 历史实跑记录，与 AZ 本次双态实跑分列 |
| **AZ 本树实跑（本次）** | 两态离线各 105 文件 / 1061 Python + 19 Node = 1080/1080；定向 167/167；`test_runtime` 7/7；真实上游跳过；正式门禁 rc=6；工具契约 92 = 15 完整/17 部分/60 缺失；静态 IPC 238/556 | AZ 在本树 AV63 最终树独立实跑；未重跑全量 `npm test` 与 `verify:next` |
| **AC / S 历史** | 第二批 AC `5a530d00`（归档日志）与第一批 S `a03db25c`；AP `68607622` 为第四批历史快照 | 保留在归档与 `current.json` 历史字段；**不代表第五批现状** |

## 3. AZ 本树实跑记录

日志保存在本树忽略目录 `product/scripts/prompt_v3_oracle/target/audit-AZ-logs/`（不提交）：

1. **双态离线（`bash product/recon/run_offline.sh`，本树 AV63 最终代码）**：
   - 状态 A：干净树、无 `product/app/dist` → exit 0，`105 files, 1061/1061 python assertions, node 19, combined 1080/1080 (floor: files>=105, assertions>=1080)`，`ALL GREEN`。日志：`run_offline_stateA_clean.log`。
   - 状态 B：使用本组临时占位 `product/app/dist` 后移除（未覆盖既有内容）→ exit 0，`105 files / 1080/1080`，`ALL GREEN`，与状态 A 完全一致。日志：`run_offline_stateB_placeholder_dist.log`。
   - 两次均为 **0 失败、0 真实上游执行**（`test_protocol_real.py` 真实上游为显式 skip：`SKIP real upstream (set MDO_REAL_TEST=1)`）。`test_runtime.py` **7/7**：`next 1/1`，`historical-archive 5/5` 与 `legacy-runtime 1/1` 为历史/旧运行时子套件，**不计为 Next 能力**。日志：`test_runtime_direct.log`、`test_protocol_real_direct.log`。
   - 门槛仍为 `files>=105, assertions>=1080`，未改脚本门槛。
2. **定向回归（10 文件）**：`audit-AA63-task-windows`、`audit-AF-load-guide`、`audit-AL-ask-user`、`audit-AO63-plan-ask`、`audit-E2-tool-contract`、`audit-E63-tool-schemas`、`audit-N-approval-context-integration`、`audit-R-integration`、`audit-X-task-tools`、`context-wave3-tools` → **167 tests / 167 pass / 0 fail / 0 skipped**（约 5.7s）。日志：`targeted_regression_all_with_browser.log`。
   - 初次定向回归因环境缺 `playwright-core` 出现 7 项失败（160 过 / 7 败 / 0 跳过），日志 `targeted_regression.log` 保留为初次失败证据；补正依赖口径后 AA63 单跑 7/7（`targeted_regression_aa63.log`），再跑 10 文件 167/167。未改任何测试或门槛以绕过失败。
3. **正式门禁**：`bash product/scripts/next_acceptance_gate.sh az-check` → **rc=6**，输出 `invalid or contradictory acceptance marker: pending`，在任何副作用前停止，未改 `next_acceptance.txt`。日志：`next_acceptance_gate_az-check.log`。
4. **工具契约**：`node scripts/tool-contract-report.mjs --json`（`product/app` 下）→ 目录 **92 = 15 完整 + 17 部分 + 60 缺失**，`duplicates=[]`、`declaredNotInCatalog=[]`。日志：`tool_contract_report.json`。
   - 完整 15：`advisor, edit_file, enter_plan_mode, exit_plan_mode, find_files, load_guide, machine, multi_edit, read_skill, save_skill, task_get, task_list, task_update, web_search, write_file`。
   - 部分 17：`ask_user, bash, browser, fs, git, knowledge_search, list_dir, lsp, mcp_server, pwsh, read_file, run_subagent, search, task_create, terminal, update_plan, web_fetch`。
   - 静态下发：`interactiveQuestionHost=false` 时 Agent 30（12 完整 + 18 部分，含 `advisor`）/ Plan 17（7 完整 + 10 部分）/ Ask 0；`true` 时 Agent 31（新增 `ask_user`）/ Plan 17 / Ask 0；`loadable=0`。
   - 相对 AP：`read_skill`、`task_update` 升为完整；`task_create` 仍为部分，唯一缺口 `scope`（无既有业务语义，需产品决策；带 `scope` 被能力门禁拒绝）。**P0-3 未销账**；`search_tools` 未接通（`loadable=0`）。
5. **静态业务 IPC**：`node scripts/audit-next-ipc.mjs --json` → **238/556（42.8%）**，剩余 318，`unresolved=2`（`app/bootstrap.ts:478:13`、`features/context/defaultWave3Deps.ts:156:7`），`diff={}`；插件 6 包 18 方法 + native events 单列。日志：`audit_next_ipc.json`。`verify:ipc` 556/556 仅证明生成契约一致，不是 556 个业务调用。
6. **未重复全量**：本次只改交接文档与机器状态，前端产品未变，未重复跑全量 `npm test` / `verify:next`；无 Web 改动，未启动浏览器或占用用户 Chrome。

### 3.1 可复跑命令与精简日志摘要

以下命令均在本树根目录执行；先准备隔离环境（临时路径不含 `.venv`），日志统一写入忽略目录 `product/scripts/prompt_v3_oracle/target/audit-AZ-logs/`：

```bash
export AUDIT_LOGS="product/scripts/prompt_v3_oracle/target/audit-AZ-logs"
mkdir -p "$AUDIT_LOGS"
export REAL_HOME="$HOME"
export AUDIT_HOME="$(mktemp -d /tmp/ol-az-home.XXXXXX)"
export AUDIT_TMP="$(mktemp -d /tmp/ol-az-tmp.XXXXXX)"
```

1. **双态离线**（确认 `product/app/dist` 初始不存在；状态 B 仅创建本组临时空目录，跑完立即 `rmdir`，不覆盖既有内容）：

```bash
HOME="$AUDIT_HOME" TMPDIR="$AUDIT_TMP" \
  bash product/recon/run_offline.sh > "$AUDIT_LOGS/run_offline_stateA_clean.log" 2>&1
mkdir product/app/dist
HOME="$AUDIT_HOME" TMPDIR="$AUDIT_TMP" \
  bash product/recon/run_offline.sh > "$AUDIT_LOGS/run_offline_stateB_placeholder_dist.log" 2>&1
rmdir product/app/dist
```

摘要：两次均 `exit 0`、`105 files`、`1061/1061 python assertions`、`node 19`、`1080/1080`、`ALL GREEN`，门槛仍 `files>=105, assertions>=1080`；`test_protocol_real.py` 真实上游均为 `SKIP real upstream (set MDO_REAL_TEST=1)`。

2. **运行时与真实上游分列**：

```bash
HOME="$AUDIT_HOME" TMPDIR="$AUDIT_TMP" \
  product/local_brain_gateway/.venv/bin/python product/recon/agent_runtime/test_runtime.py \
  > "$AUDIT_LOGS/test_runtime_direct.log" 2>&1
HOME="$AUDIT_HOME" TMPDIR="$AUDIT_TMP" \
  product/local_brain_gateway/.venv/bin/python product/recon/protocol/test_protocol_real.py \
  > "$AUDIT_LOGS/test_protocol_real_direct.log" 2>&1
```

摘要：`test_runtime.py` 7/7（`next 1/1`、`historical-archive 5/5`、`legacy-runtime 1/1`，历史/旧运行时不计 Next）；`test_protocol_real.py` 跳过真实上游，未执行外部模型调用。

3. **定向回归 10 文件**（在 `product/app` 下；`OPENLUMIND_PLAYWRIGHT_CORE` 与 `PLAYWRIGHT_BROWSERS_PATH` 指向本机已有依赖与 Chromium 缓存，不联网、不占用用户 Chrome；初次隔离 HOME 未显式传入这两项导致 `playwright-core 不可用` 的 7 项失败日志 `targeted_regression.log` 保留，补正后 AA63 单跑 7/7 再跑 10 文件 167/167）：

```bash
(cd product/app && \
  HOME="$AUDIT_HOME" TMPDIR="$AUDIT_TMP" \
  OPENLUMIND_PLAYWRIGHT_CORE="$REAL_HOME/.npm-global/lib/node_modules/@playwright/cli/node_modules/playwright-core/index.mjs" \
  PLAYWRIGHT_BROWSERS_PATH="$REAL_HOME/Library/Caches/ms-playwright" \
  node --test \
    test/audit-AA63-task-windows.test.mjs \
    test/audit-AF-load-guide.test.mjs \
    test/audit-AL-ask-user.test.mjs \
    test/audit-AO63-plan-ask.test.mjs \
    test/audit-E2-tool-contract.test.mjs \
    test/audit-E63-tool-schemas.test.mjs \
    test/audit-N-approval-context-integration.test.mjs \
    test/audit-R-integration.test.mjs \
    test/audit-X-task-tools.test.mjs \
    test/context-wave3-tools.test.mjs) \
  > "$AUDIT_LOGS/targeted_regression_all_with_browser.log" 2>&1
```

摘要：`167 tests / 167 pass / 0 fail / 0 skipped`，约 5.7s。首次失败证据与补正后 AA63 单跑日志分别为 `targeted_regression.log`（160 pass / 7 fail）与 `targeted_regression_aa63.log`（7/7）。

4. **正式门禁、工具契约与 IPC**：

```bash
bash product/scripts/next_acceptance_gate.sh az-check \
  > "$AUDIT_LOGS/next_acceptance_gate_az-check.log" 2>&1; echo "gate rc=$?"
(cd product/app && node scripts/tool-contract-report.mjs --json) \
  > "$AUDIT_LOGS/tool_contract_report.json"
(cd product/app && node scripts/audit-next-ipc.mjs --json) \
  > "$AUDIT_LOGS/audit_next_ipc.json"
```

摘要：正式门禁 `pending` 拒绝 `rc=6`，在任何副作用前停止；工具契约 `92 = 15 完整 / 17 部分 / 60 缺失`，`duplicates=[]`、`declaredNotInCatalog=[]`，`loadable=0`；静态业务 IPC `238/556`（剩余 318，2 unresolved 排除，`diff={}`）。`verify:ipc` 556/556 仅为生成契约，不是 556 个业务调用。

5. **交接文档与清单检查**：

```bash
python3 -m json.tool design/status/current.json > /dev/null
product/local_brain_gateway/.venv/bin/python product/recon/hygiene/test_status_consistency.py
product/local_brain_gateway/.venv/bin/python product/recon/hygiene/test_doc_links.py
product/local_brain_gateway/.venv/bin/python product/recon/hygiene/test_repo_hygiene.py
cmp -s INDEX.md website/public/INDEX.md
python3 product/scripts/gen_manifest.py
git diff --check
git diff --cached --check
```

摘要：JSON 有效且无重复键（`duplicate_keys=0`）；三组 hygiene 分别 2/2、3/3、3/3 通过；索引镜像一致；`MANIFEST.md` 连续生成两次，忽略首行时间戳后完全一致；`git diff --check` 与 `git diff --cached --check` 无告警；敏感扫描仅输出计数，`sensitive_hits=0`。

## 4. 提交链与已实现能力

- **AS63/AU `24534679`**：对齐 `read_skill` 契约、权限与工具回放；合并 `read_skill` 声明与宿主校验；保持 Plan 只读边界与 Agent 可选参数声明。
- **AT `264ec501`**：接通跟踪任务 `activeForm`/`owner`/`metadata` 字段与存储/校验路径，`task_create`/`task_update` 契约与工具矩阵相应更新。
- **AV63 `b412d6ac`**：合并 AS63/AU 与 AT 两条支线，冲突处保留 AS63 的技能与模式边界；工具契约复核 `read_skill`、`task_update` 升为完整，`task_create` 仍部分（仅缺 `scope`）。

## 5. 明确未验收、未达项与后续改进（不得销账）

1. **P0-3 未销账**：`task_create` 仍部分，`scope` 未接（无既有业务语义，需产品决策）；不得宣称跟踪任务 P0-3 完成。
2. **工具契约未闭环**：仍 **17 部分 / 60 缺失**；`search_tools` 未接通（`loadable=0`），`browser` 仅部分 action，`ask_user`/`knowledge_search` 为受限部分支持，`run_subagent`、`mcp_server`、`lsp` 等为部分实现。
3. **真实模型与外部服务未验收**：本轮未调用真实模型、外部网络或模型代理；AV63 工单全量回报、并集与负责人导出均不等于真实模型/真实网关/真实桌面端端到端验收。
4. **真实 WKWebView/桌面/真机未验收**：真实 WKWebView 跨进程锁、存储可见性、持久化与重启恢复待验；旧 macOS 私密窗口跨重启限制不能漏；真实系统文件选择器、原生拖放、通知、TCC/Keychain、真实 LSP、MCP OAuth、SSH、mitmproxy、在线市场、更新端点、UI-7 全页面与 Plan 真实执行、Phase 3 真机验收均未完成。
5. **发布与安装边界**：AV63 为本地隔离候选，未合回 `feat`/`dev`/`main`、未推送、未打包、未安装、未切流；正式门禁 `pending` 拒绝 rc=6，不能上线；实际安装未变（`83258131…`）；使用 pnpm 离线冻结锁，未验证 `npm ci`（两份锁文件对 `@tauri-apps/plugin-store` 2.4.3 / 2.4.4 差异保留）。
6. **语言与离线口径边界**：语言仅核心界面 zh-CN/en-US，其他设置页与部分面板仍为中文并如实标注；离线 `historical-archive 5/5` 与 `legacy-runtime 1/1` 属历史/旧运行时子套件，不计为 Next 能力；各次测试与外部回报不得累计相加。

## 6. 本轮文档、清单与卫生检查结果

- `design/status/current.json`：`python3 -m json.tool` 通过；`object_pairs_hook` 重复键扫描 `duplicate_keys=0`。
- `product/recon/hygiene/test_status_consistency.py`：**2/2 通过**（单一状态源、`INDEX.md` 不重复易变短 SHA、`latest_session_log` 存在且含完整 `installed_sha256`）。
- `product/recon/hygiene/test_doc_links.py`：**3/3 通过**（活跃文档零断链、四层脚手架与 frontmatter、`design/status/` 活跃日志不超过 2 份；第二批 AC 日志已归档并更新引用）。
- `product/recon/hygiene/test_repo_hygiene.py`：**3/3 通过**。
- `INDEX.md` 与 `website/public/INDEX.md`：`cmp -s` 一致。
- `MANIFEST.md`：全部预期文件暂存后由 `gen_manifest.py` 连续生成两次，忽略首行时间戳后逐字节一致。
- `git diff --check`、`git diff --cached --check`：无告警。
- 敏感扫描：对本次变更与新增文件仅输出计数，`sensitive_hits=0`。
- 变更范围复核：仅文档、`design/status/current.json`、第二批 AC 日志归档重命名、第五批 AV63 交接日志与 `MANIFEST.md`；无产品实现、依赖、锁文件、测试、规则、验收标记、脚本或 `recon` 改动。

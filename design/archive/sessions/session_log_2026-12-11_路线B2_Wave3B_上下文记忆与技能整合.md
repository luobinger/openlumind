---
status: active
verified_at: 2026-12-11
source_of_truth:
  - ../../product/release/frontend/ol_context_wave3.js
  - ../../product/release/frontend/patch_context_wave3.py
  - ../../product/app/test/wave3-context-host.test.mjs
  - ../../product/local_brain_gateway/context_policy.py
  - ../../product/local_brain_gateway/code_map_bridge.py
---

# 路线 B · Phase B2-Wave 3-B：桌面上下文接线、记忆门控与技能整合

基线为 `dev` `1088a64eba31948da408f520448fe91869869491`（worktree e8fa7752，分支 `kettu/route-b-phase-b2wave-3b`）。B3 会话完成主体实现后卡停，本会话（B4）接手收尾：复核断点、最小修复、全量门禁与提交。共享 SSOT（`current.json` / `HANDOFF.md` / `prepare_dist.sh` / `run_offline.sh`）未改，留合入收尾统一处理；未 push、未合入、未重装。

## 实现与接线

| 范围 | 行为 |
| --- | --- |
| 宿主生命周期 | 冻结 bundle 的 `lnr` 重命名后包裹为 `__olWave3LegacyRun`，`SessionStart → UserPromptSubmit → PreToolUse → PostToolUse → Stop` 五事件按真实执行顺序发往本机 `/api/ide/context-event`；Stop 缺组进入会话记忆与 UI。`eM` 外层再包上下文宿主，原 health wrapper `__olRunWithHealing` 完整保留在其内层，兼容 `patch_security_gates` 的精确锚点。`n$` 取消同步进快照；取消中的工具写入在 PreToolUse 后拦截。 |
| 自动记忆/技能门 | `yy` 目录初始化与 `C3e.start` 召回前过 `recallAllowed`；`N8e`/`x5e` 工厂包 `automaticFactory`，提交时重查取消、unattended、短确认、纠错/负召回与 `autoSkillCrystallize` 显式开关；`B3`/`G3` 分别复用用户设置缓存与 memory.autoSave，不另设 defaults。 |
| 本地技能 REA 门 | `b2` 扫描与 `read_skill` handler 本地正文分支前双门：`m2` 判启用、`b2` 先刷新 REA、扫描前 `skillAllowed` 挡受限目录；`patch_skill_fallback` 在本地分支前加同一门。REA 关闭时不读受限正文、不暴露受限技能（`rea_disabled` 作为失败码返回）。 |
| 产品事实 | 新本机 `/api/ide/product-context` 按需路由 productDocs；旧产品 corpus 与旧自我感知 turnBlock 替换为 `__olProductDocsUnused`。事实只含白名单 flags、当前请求模型、MCP 配置只读，未知一律 unknown；旧 `product_block` 缺省值不再假称宿主实况。 |
| 外部出站隔离 | `authHeaders` 只对本机附加宿主元数据头；非本机显式删除四个 `x-ide-*` 私有头。`guardInvoke` 对外部 provider 的 config 私有字段摘除（无私有字段时原样保留引用，不新建对象）。通用 `fetch`/`http_request` 不可调用 `context-event`。`publicConfig()` 同步该引用保持语义。 |
| 网关校验 | `/api/ide/context-event` 校验 host-v1 头、session 与百分号编码 root 与 body 一致；`code_map_bridge` 做 canonical root、目标 symlink 边界与 host-v1 禁止重复初始事件。`/api/ide/product-context` 鉴权与 schema 校验。`read_skill` 返回资源清单 hint（限根内、六类脚本后缀、至多 200 条）。 |
| Rust 传输 | `AiConfig` 增 `ide_project_root` / `ide_task_origin` / `ide_feature_flags` / `ide_context_events` 四字段，仅本机网关发头：root 限绝对路径、长度与控制字符并百分号编码（`+`→`%20`）；flags 布尔白名单六项；origin 枚举白名单。外部 base URL 实测四头全部不发（`ide_header_tests` 新增一条）。 |
| 技能整合 | bundled_skills 快照升级（pptx/xlsx/docx/pdf/blender/animation/audio 等上游内容更新），新增 app-protection、cyber-defense、market-hunter、security-review 脚本与 penetration-testing references；统一注入 OpenLumind runtime contract（读源验证、不自动授权、缺引擎报不可用）。`knowledge.py` 排除 `openlumind` 自身语料。 |

## 本会话（B4）修复

1. `rea_disabled` 误判复核：该串是 `ol_context_wave3.js` 与 `patch_skill_fallback.py` 的失败码，非 IPC 命令；`test_ipc_command_parity.py` 的 `NON_IPC_STRINGS` 已含该项，扫描时正确减除，无需再改。
2. `publicConfig` 引用保持：无私有字段时原样返回同一对象（`Object.hasOwn` 判定），与 bootstrap 内联过滤守卫语义一致；有私有字段才拷贝摘除，不改原对象。
3. 补丁 import 位置：`patch_context_wave3` 原先把 import 前置到 bundle 首行，破坏 `test_test_flow` 幂等断言「去掉自身 import 后重打补丁应还原原文」，且把 managed discovery 的 import+const 相邻块拆开导致 `prepare_dist --check` 报调用点漂移。改为与 `patch_workflow` 同法插到已有前置 import 块之后，并整体跳过 discovery 成对块。
4. Python 类型检查：`context_policy.flag` 入参已是 `bool | None`（B3 已修），本会话复验 0 错误，未再改。

## 验证（本会话实测）

- `npm --prefix product/app test`：4028 tests，4025 pass / 0 fail / 3 skipped，45s。
- `cargo test --manifest-path product/app/src-tauri/Cargo.toml --locked --lib -- --test-threads=1`：817 中 798 pass / 0 fail / 19 ignored，63s；`cargo check --locked` 0 error，2s。automation-framework `cargo test --locked --lib`：94 pass / 13 ignored，3s。
- `bash product/scripts/prepare_context_dist.sh`（apply+check 全链）：exit 0，22s；其中 `prepare_dist.sh` 的 apply 与 `--check` 均绿，test_test_flow 幂等、managed discovery、IPC parity 全部通过。单独 `prepare_dist.sh --check`：9s exit 0。
- `bash product/recon/run_offline.sh`：112 files，695/695 python assertions，node 19，combined 714/714（floor 109/681），ALL GREEN，83s。
- 宿主测试 `node --test product/app/test/wave3-context-host.test.mjs`（含真实 A 轨只读 CLI `afc94897/.../code-map/scripts/cli.mjs` 五事件 + Stop 缺组）：15/15 pass。
- wave3 Python：`test_context.py` 23/23；`test_host_security.py` 6/6；`test_skills.py` 4/4（脚本语法 python 89 / node 21 / ruby 1 / bash 2，两个 .ps1 因无 pwsh 记为 unavailable）。
- pyright（`context_policy.py` + `code_map_bridge.py`，venv pythonpath）：0 errors。
- 负向变异 8/8 杀死：python 侧 product-route、short-recall、rea-gate、superseded 均 exit 1；host 侧 native-scan、native-read、commit-cancel、event-dispatch 均 exit 1。
- B/C 反序组合（C 轨 `patch_browser_wave3.py` 只读 5edfabb1）：`context∘browser` 与 `browser∘context` 结果逐字节一致、双补丁幂等；两种顺序的临时 dist 上 `prepare_dist --check`、context `--check`、browser `--check` 共 6 项全部通过。
- 凭据扫描：本次提交新增行与新增文件 0 匹配（sk-/Bearer/AKIA/ghp_/私钥头等类别）。

## 边界

仅提交本 worktree 的 B 轨改动与日志；临时符号链接（`product/app/node_modules`、`src-tauri/binaries` 两条）已 unlink，指向的真实依赖与只读安装包未动。`product/app/target/wave3-context/` 下的日志、备份、harness 目录均为 ignored 的临时证据，不入 Git。未执行 push、未合入 dev/main、未覆盖安装应用、未触碰 `~/.lumind` 与 `~/.mrdayone`。真实桌面 E2E 与已装包运行态未在本轮验证。

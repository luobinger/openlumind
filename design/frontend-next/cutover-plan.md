---
status: active
verified_at: 2026-12-20
source_of_truth: product/app/src-tauri/tauri.next.conf.json
---

# Phase 4 第二步：纯源码前端切流与旧轨退役方案

> 本文档记录 Phase 4 第一步实查的 Rust 运行时隔离机制，以及经用户明确授权后执行 Phase 4 第二步（默认桌面构建切流、旧补丁链退役、`~/Applications/OpenLumind.app` 覆盖安装）的操作规程、安全备份与无损回退锚点。
>
> **现状纠偏（2026-12-20，第二批本地整合候选 `audit-AC-1797714276` @ `5a530d00`，基线 `2e35dbbd`，经第一批 S `a03db25c`、第二批 Z `8edf499b`）**
> - **切流后已回滚**：Phase 4-C 覆盖安装的 `42dfeb99…` 因真实桌面端仍含演示桩，`~/Applications/OpenLumind.app` 已回滚至上一版可用正式版（`83258131…`，见 [current.json](../status/current.json)）；**禁止未经用户明确指令重新打包/重装**，切流需另行确认。
> - **第二批本地整合候选（本地隔离）**：基线 `feat/frontend-pure-source` @ `2e35dbbd` → 第一批 S `audit-S-1797697120` @ `a03db25c`（树 `daab614b…`）→ 第二批 Z `audit-Z-1797707243` @ `8edf499b`（树 `8d2f8e6b…`）→ AC 整合候选 `audit-AC-1797714276` @ `5a530d00`（树 `5deaebc9…`）；未合回 `feat`/`dev`/`main`、未推送、未打包、未安装，正式门禁 `pending`，不能上线。AD 本树独立复算：`verify:ipc` 556/556 是生成契约、`verify:arch` 309 文件 0 违规、静态业务 IPC **238/556**（剩余 318，2 unresolved 排除；较 S 234 +4：`session_registry_beat`/`session_registry_put`/`session_registry_remove`/`watchdog_beat`；较基线 231 +7 另含 `git_stash*`，0 移除）、工具契约 **92 = 10 完整/17 部分/65 缺失**（Agent/Plan/Ask 27/14/0，`loadable=0`）、正式门禁 pending rc=6。AC 交付记录（注明来源，非 AD 实跑）：`verify:next` 通过（架构 309 文件零违规）、`npm test` 341 文件 / 4915 项 4913 通过 / 0 失败 / 2 既有跳过（五组专项 4+13+8+9+9=43 已包含）、离线两态 105 文件 / 1080 断言一致、Rust 沿用 Z 1014/0/27 ignored（AC 未重跑）、Chromium 同源双页面与 Web 390×800/1440×900 回归。第一批 S `a03db25c` 复核（234/556、8/15/69、304 文件、`npm test` 4854/0/2、隔离浏览器 9/9）保留为历史快照；详见 [接线审计](parity-gap-audit.md)、[第二批当日日志](../status/session_log_2026-12-20_第二批本地整合AC交接与文档收口.md)与[第一批当日日志](../status/session_log_2026-12-20_第一批本地整合S交接与文档收口.md)。
> - **旧链已退役，归档实数 23/14**：归档到 `design/archive/legacy-frontend-patch/patches/` 的 `patch_*.py` 为 **23 个**、`scripts/ol_*.js` 为 **14 个**；原 `prepare_dist.sh` 调用的第 24 个补丁 `product/release/managed_bootstrap/patch_managed_models.py` 属 managed_bootstrap，未归档。下文「24 个补丁 / 15 个脚本」为归档前口径，已按审核订正。
> - **分支事实**：本地 `dev` 与本地跟踪引用 `origin/dev` 同为 `b46392ec`（含切流提交 `8a793bd3`、`3f952e9a`），不含基线 `HEAD`（`2e35dbbd`，领先 `dev` 52 个提交）；本地跟踪 `origin/feat/frontend-pure-source` 为 `901acaec`（基线 `HEAD` 领先 31 个提交）；第一批 S `a03db25c`、第二批 Z `8edf499b` 与 AC `5a530d00` 为本地隔离分支，未合回。这些是本地跟踪引用观测，未联网 `fetch`，不代表远端实时；`main`/`origin/main` 冻结于 `6dc2a70e`。2026-12-18 用户对 `dev` 解冻与推送 `origin/dev` 的授权仅属当次，不延续到后续轮次。
> - **离线门禁数字**：旧 `product/app/dist` 已被静态忽略，无 dist 与残留/占位旧 dist 两态逐项一致：**105 文件，Python 1061/1061 + Node 19 = 1080/1080，rc=0**（下限 105/1080；`test_runtime.py` 7/7：next 1/1 / historical-archive 5/5 / legacy-runtime 1/1，历史子套件不计为 Next 能力）。AC 交付记录（非 AD 实跑）与第一批 S 由 T 组 2026-12-20 复跑同值。F 组 `2e35dbbd` 单组基线记录保留：旧 dist 残留环境 135 文件 1093/1102 rc=1（25 个唯一失败文件）；无 dist 干净树真实运行 104 文件 1070/1070（`test_runtime.py` 5/5）；脚本模拟无 dist 分支 104 文件 1072/1072（因物理旧 dist 存在使 `test_runtime.py` 跑 7/7，差 2）。详见 [接线审计](parity-gap-audit.md) 与 [06](../development/06_测试守卫与验收.md)。

## 1. Rust 运行时隔离机制实查结论

1. **数据目录解析（双根结构，依赖 `HOME` 与 `bundle_identifier`）**
   - **Tauri `app_data_dir()`**：`product/app/src-tauri/src/lib.rs:394`、`local_brain.rs:90`、`conversation_store.rs:703`、`stream_draft.rs:23`、`chat_mirror.rs:211`、`marketplace.rs:41` 均调用 `app.path().app_data_dir()`。在 macOS 下解析为 `$HOME/Library/Application Support/<identifier>`。因此 `ai.openlumind.next` 天然落入 `~/Library/Application Support/ai.openlumind.next`，与正式版 `ai.openlumind` 隔离。
   - **用户态 `~/.openlumind/` 目录**：`product/app/src-tauri/src/files.rs:2598`（`home_dir()` 读取 `HOME` 环境变量）、`mcp.rs:3151,3154,3219`、`platform_b1.rs:144,804` 均直接拼接 `$HOME/.openlumind`。源码中**不存在** `OPENLUMIND_DATA_DIR` 覆盖变量。
   - **隔离结论**：在并行冒烟或联调测试 `OpenLumind Next.app` 时，必须通过临时 `HOME` 环境变量启动进程，才能同时隔离 `~/.openlumind/`、`~/Library/Application Support/ai.openlumind.next` 与 `~/.tauri/`。

2. **单实例锁与端口避让**
   - `product/app/src-tauri/Cargo.toml` 与 `lib.rs` **未启用** `tauri-plugin-single-instance`，也没有全局文件锁。
   - `product/app/src-tauri/src/handoff.rs:35,83-98` 监听 `[48821, 48822, 48823]` 中首个空闲回环端口，允许开发/Next 包与正式包并行存活。

3. **本地网关 `127.0.0.1:8787` 生命周期**
   - `product/app/src-tauri/src/local_brain.rs:12-14`：默认 `managed() == true`，除非设置 `OPENLUMIND_EXTERNAL_GATEWAY=1`。
   - `local_brain.rs:94-96`：启动前使用 `TcpListener::bind("127.0.0.1:8787")` 做占用探测。若 `8787` 已被正式版或其他进程占用，**绝不杀掉或复用未知进程**，而是返回报错并由 `lib.rs:412-418` 弹窗后退出（`handle.exit(1)`）。
   - `local_brain.rs:173-180`：退出时仅向本进程拉起的 `CHILD` 发送 `SIGTERM` 清理，不会误杀外部网关。
   - **并行验证前提**：若需在正式版运行时同时启动 Next 桌面包，须先确认 `8787` 空闲或显式传入 `OPENLUMIND_EXTERNAL_GATEWAY=1`（只看界面壳层与 IPC，不发管辖令牌）。

4. **CSP 策略兼容性**
   - `product/app/src-tauri/tauri.conf.json:36` 已配置：
     - `worker-src 'self' blob:`（覆盖 `src-next/workers/monacoWorkers.ts` 的 `?worker` 与 `blob:` worker）
     - `img-src 'self' data: blob: asset: http://asset.localhost http://localhost:* http://127.0.0.1:* https:`（覆盖 3D WebP 图标与本地资产）
     - `style-src 'self' 'unsafe-inline'` 与 `font-src 'self' data:`（覆盖 Monaco / xterm 动态样式与内联字体）
     - `connect-src 'self' ipc: http://ipc.localhost asset: http://asset.localhost https: http://localhost:* http://127.0.0.1:* ...`（覆盖 Tauri IPC 与 `127.0.0.1:8787` 网关）
   - `tauri.next.conf.json` 无需放宽 CSP，仅覆写 `plugins.deep-link.desktop.schemes` 为 `["openlumind-next"]` 以避免与正式版 `openlumind://` 协议抢占。

5. **窗口材质与关闭隐藏行为**
   - `product/app/src-tauri/src/window_material.rs:28-38,42-58`：macOS 主窗口启用透明 + `NSVisualEffectView` (`Effect::Sidebar`)，前端通过 `window_material_sync` 同步主题外观并依据回执开启半透明外框。
   - `product/app/src-tauri/src/lib.rs:520-533`：macOS 主窗口收到 `CloseRequested` 时执行 `api.prevent_close()` + `hide_main_window_safely(window)` 收到后台，点击 Dock 触发 `RunEvent::Reopen` 恢复，Cmd+Q / 菜单 Quit 才真正退出。

---

## 2. 切流前用户数据安全备份规程

执行任何覆盖 `~/Applications/OpenLumind.app` 或切流动作前，必须先确认旧版 `OpenLumind.app` 已完全退出（`pgrep -fl OpenLumind` 无残留），再对用户数据做只读时间戳快照：

```bash
BACKUP_DIR="$HOME/openlumind-backups/pre-cutover-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

# 1. 备份 ~/.openlumind/（配置、记忆、规则、MCP、skills、会话记录）
if [ -d "$HOME/.openlumind" ]; then
  ditto "$HOME/.openlumind" "$BACKUP_DIR/dot-openlumind"
fi

# 2. 备份 Tauri AppData（SQLite 会话库、stream-drafts、store）
if [ -d "$HOME/Library/Application Support/ai.openlumind" ]; then
  ditto "$HOME/Library/Application Support/ai.openlumind" "$BACKUP_DIR/app-support-ai.openlumind"
fi

# 3. 显式排除签名私钥，严禁复制或外泄 ~/.tauri/lumind-ide.key
#    仅校验权限与存在性，不纳入业务数据快照：
ls -la "$HOME/.tauri/lumind-ide.key" 2>/dev/null || true
```

---

## 3. `product/app/test/source-release-wiring.test.mjs` 升级计划

切流前 `product/app/test/source-release-wiring.test.mjs` 曾钉死 `install_app.sh build` 必须调用 `prepare_dist.sh`、禁止使用 `source-release` 极简前端。Phase 4-B2 后已按下列方式升级（现状：已落地）：

1. **切换构建链断言**：断言 `install_app.sh build` 调用 `npm run verify:next` 与 `npm run build:next`，主配置 `frontendDist: "../dist-next"`、`beforeBuildCommand` 先执行 `bash ../scripts/next_acceptance_gate.sh tauri-build` 再 `npm run build:next`，并继续保留对 3 个 sidecar（`automation-server`、`openlumind-brain`、`openlumind-browser-host`）与 `clean_build_artifacts.sh --yes` 的强制检查；`next-formal-gate.test.mjs` 钉住 `install_app.sh build/install`、`build:signed`、`build-signed.sh`、默认 Tauri `beforeBuildCommand` 共用 `next_acceptance_gate.sh`（`next_acceptance.txt` 为 `pending` 时在任何副作用前拒绝，`verify`/`rollback` 保持可用），`dev`、纯前端 `build:next`/`verify:next` 与隔离 Next 配置不走正式门禁，预览端口独立为 5176；禁止调用已归档的 `prepare_dist.sh`/`source-release/vite.config.js`/`tauri.release-source.conf.json`。
2. **保留运行时接线与防回退守卫**：源码文本断言已迁移到 `src-next/` 关键入口与 `verify:ipc` / `verify:arch` 门禁，继续禁止重新引用 `frontend-baseline`、`dist-src`、`code.mrday.one` 或 `product/sources`。

---

## 4. 旧轨资产归档与退役清单

获准切流后，旧轨资产按四层文档与仓库卫生规范统一移入 `design/archive/`（保留 git 历史可追溯，禁止直接静默硬删未记录资产）：

| 旧轨资产 | 当前路径 | 退役/归档目标 | 说明 |
| :--- | :--- | :--- | :--- |
| 官方前端基线压缩包 | `product/release/frontend-baseline.zip` | `design/archive/legacy-frontend-patch/frontend-baseline.zip` | 已归档；切流稳定并保留 1 个迭代观察期后可评估是否清理大文件 |
| 23 个旧前端 Python 补丁 | `product/release/frontend/patch_*.py` | `design/archive/legacy-frontend-patch/patches/` | 已归档退出 `prepare_dist.sh` 链路；原第 24 个 `managed_bootstrap/patch_managed_models.py` 未归档、属 managed_bootstrap |
| 14 个旧注入 JS 脚本 | `product/release/frontend/ol_*.js` | `design/archive/legacy-frontend-patch/scripts/` | 已归档；由 `src-next/` 原生实现替代 |
| 旧版极简源码候选 | `product/app/source-release/` | `design/archive/legacy-source-release/` | 已归档，已被 `src-next/` 完全取代 |
| 旧补丁说明文档与映射表 | `design/` 下相关旧补丁文档 | `design/archive/legacy-frontend-patch/docs/` | 同步更新 `INDEX.md` 与 `design/status/current.json` |

### 可无损回退锚点

- **本地 `dev` / 跟踪 `origin/dev`**：`b46392ec`（含切流提交 `8a793bd3`、`3f952e9a`；本地跟踪引用，不代表远端实时）
- **`main` 分支冻结快照**：`6dc2a70e`
- **`feat/frontend-pure-source` 审计基线快照**：`2e35dbbd`（未合入 `dev`、未推送）；第一批本地整合候选 `audit-S-1797697120` @ `a03db25c`（树 `daab614b…`）；第二批候选 `audit-Z-1797707243` @ `8edf499b`（树 `8d2f8e6b…`）；AC 整合候选 `audit-AC-1797714276` @ `5a530d00`（树 `5deaebc9…`）；三者均本地隔离、未合回/未推送/未安装，正式门禁 `pending`
- **已装应用回滚点**：`~/Applications/OpenLumind.app.bak-*`（由 `bash product/scripts/install_app.sh install` 自动生成，可通过 `bash product/scripts/install_app.sh rollback` 一键恢复）；当前应用已回滚至上一版可用正式版，回滚点与 SHA 见 [current.json](../status/current.json)

---

## 5. 待收口 UI 细节与离线探活提示（Phase 4 第二步一并处理）

1. **Desktop 模式 `+ 新会话` 按钮图标重复**：`product/app/src-next/features/sidebar/Sidebar.tsx:88-98` 存在铅笔图标与 `+` 文案同时出现的小瑕疵，切流前可统一为单一 `+` 或单一新建图标。
2. **空态问候图标位置**：空会话欢迎区品牌图标居中/间距微调（对齐 0.14.32 视觉基线）。
3. **纯网页预览 `8787` 离线探活控制台报错**：`product/app/src-next/app/bootstrap.ts:388` 在未启动本地 `8787` 网关的纯 Vite 预览模式下会产生单次 `ERR_CONNECTION_REFUSED` 控制台提示；可在桌面壳运行时直接探测，在纯网页预览且未显式开启本地网关时改为按需/静默状态提示。

---

## 6. 需要用户明确授权的 Phase 4 第二步动作清单

Phase 4 第一步仅在隔离 worktree 内完成配置与验证，**以下高影响动作均未执行，需用户明确拍板授权后方可依次推进**：

- [x] **动作 1（代码与测试切流）**：收口第 5 节 2 处极小 UI 细节与 1 处离线探活提示（Phase 4-B1 `3f952e9a`）；修改 `product/app/src-tauri/tauri.conf.json`（`frontendDist` -> `../dist-next`）与 `product/scripts/install_app.sh` 默认构建链，并升级 `product/app/test/source-release-wiring.test.mjs`（Phase 4-B2）。
- [x] **动作 2（旧轨资产归档退役）**：已将 `frontend-baseline.zip`、归档的 **23 个** `patch_*.py`、**14 个** `ol_*.js`、`source-release/` 与 `prepare_dist.sh` 归档至 `design/archive/`（Phase 4-B2）；`product/release/managed_bootstrap/patch_managed_models.py` 未归档，仍属 managed_bootstrap。
- [x] **动作 3（用户数据备份与覆盖安装）**：已完成 `~/.openlumind/` 与 `Application Support/ai.openlumind` 只读时间戳备份（`~/openlumind-backups/pre-cutover-20261219-075448`），并运行 `install_app.sh build && install_app.sh install` 完成 `~/Applications/OpenLumind.app` 覆盖安装（`lumind-ide` SHA256 `42dfeb99ceb51be74892b11eb408f1d7461621a7bce0285beb0b3f6850707812`，签名 `Authority=Lumind Local Signing`，回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`）。**后续因真实桌面端仍含演示桩已回滚至上一版可用正式版（`83258131…`）；当前不得重新打包/重装，切流需用户另行确认。**
- [x] **动作 4（分支合并与远端推送）**：Phase 4-D 当时的记录为状态文档收口、将 Phase 4 切流提交快进合入本地 `dev` 并清理临时 worktree/分支。按现有本地引用核对：本地 `dev` 与本地跟踪引用 `origin/dev` 同为 `b46392ec`（含切流 `8a793bd3`、`3f952e9a`），本地跟踪 `origin/feat/frontend-pure-source` 为 `901acaec`（P3-3）；当前 `feat/frontend-pure-source` @ `2e35dbbd` 未合入 `dev`、未推送（领先 `dev` 52 提交、领先跟踪 `origin/feat` 31 提交）。未联网 `fetch`，不代表远端实时；2026-12-18 的授权不延续到后续轮次；`main`（`6dc2a70e`）继续保持冻结。

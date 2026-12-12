# 02 — 包级解包、反混淆与二进制/运行时差异（0.14.31 → 0.14.32）

> 约定：只写相对 0.14.31 的增量差异；全部结论标注 `[实测]` / `[推断]` 并附证据路径。`~/.mrdayone/` 仅只读比对非敏感运行资产（未读取任何凭据/会话/个人记忆）。

---

## 一、安装包、App Bundle 与资源哈希对比 `[实测]`

| 项目 | 0.14.31（基线） | 0.14.32（新版） | 变化 |
|---|---|---|---|
| DMG 文件 | `Mr.Day.One_0.14.31_aarch64.dmg` | `0.14.32/Mr.Day.One_0.14.32_aarch64.dmg`（53,595,022 B） | — |
| DMG SHA256 | `5039dcdcfb63f7311ce7675a330df5b66fa064d03ff968306682ec82cee2e922` | `00a43992bca9b4c4503a781472081c35c35484e8ef212718b7f48867a6b25045` | 更新 |
| 主程序 `Mr. Day One` | 59 MB（0.14.31 DMG 内核验） | **78 MB**（81,955,312 B，SHA256 `5895c0ab...4d9de3`） | **+19 MB**（速度优先编译 + 56 个新 Rust 模块） |
| `automation-server` | 11 MB（0.14.31 DMG 内核验） | **5.7 MB**（5,961,904 B，SHA256 `1db17825...6419c0d`） | **-5.3 MB** |
| `Resources/blender-mcp/*` | `blender-1.0.3.mcpb` (`d6fe04...`) / `mcp-1.0.3.zip` (`a7a9da...`) | SHA256 完全一致（`0 diffs`） | **无变化** |
| `Resources/icon.icns` | `2e3da0a6...` | `2e3da0a6...`（641,317 B） | **无变化** |
| `Contents/Info.plist` | 版本 `0.14.31`；已含 `NSAppleEvents` / `NSMicrophone` / `NSSpeechRecognition` / `NSLocation*` 5 个权限声明 | 版本 `0.14.32`；5 个权限声明原文一致 | 仅版本号变化 |

> 注：经挂载 `0.14.31` DMG 只读核验（`Info.plist` 原文已比对），0.14.31 与 0.14.32 DMG/App 均声明了麦克风/语音识别/定位/AppleEvents 权限；官方日志所称「补上权限声明」应指补齐先前未声明场景或渠道一致性校验 `[推断]`。

---

## 二、内嵌前端解包与资源清单 Diff `[实测]`

使用 [tauri_assets_extract.py](../scripts/tauri_assets_extract.py) 从 `/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One` 解出 **334 个文件**（93,422 个 rebase 指针，8,481 个候选 key 槽），落盘至 [evidence/extracted-frontend/](evidence/extracted-frontend/)；无碰撞清单 diff 见 [evidence/frontend-manifest-diff.json](evidence/frontend-manifest-diff.json)。

- **总数变化**：`312`（0.14.31）→ **`334`**（0.14.32）：新增 **27** 个、移除 **5** 个、内容/大小变化 **82** 个。
- **架构级前端拆包（关键发现）**：
  1. **i18n 懒加载拆分**：移除整包 `i18n-data-CAKQc-ZQ.js`（3.56 MB），拆出独立语种 chunk：`i18n-ru`（464 KB）、`i18n-ko`（347 KB）、`i18n-de`（339 KB）、`i18n-es`（330 KB）、`i18n-pt`（328 KB）及对应短入口，另拆出 `i18n-literals-DUbh7Eed.js`（1.91 MB），与官方日志「五种语言按需加载」吻合。
  2. **智能体/桌面模式懒加载拆包**：新增 `desktop-mode-C-mlQODs.js`（**1.10 MB**），匹配日志「默认编辑器布局不再提前加载智能体布局」。
  3. **0.14.32 新增功能独立模块**：
     - `film-format-C2VepCD9.js`（47.5 KB，含 `--film-w: 1920px` / `--film-h: 1080px`、合成音效 `whoosh`/`subDrop`/`impact`/`swoosh` 等）+ `film-frame-KT3RVpvA.js`（3.3 KB）+ `film-frame-CV78e8c-.js`（`buildFilm`, `runFilmOffscreen`）
     - `auto-memory-CwSyDTql.js`（24.8 KB，`MEMORY.md` 25k 阈值、`user`/`feedback`/`project`/`reference`、过滤 `playbook-`/`creative-` 噪声）
     - `office-brand-Dv7-pTaL.js`（6.9 KB）+ `office-brand-Dv9Auy9x.js`（导出 `loadWorkspaceBrand`, `buildEnterpriseXlsxBuffer` 等——对应 `.mrdayone/brand.json` 公司抬头与企业 Excel 导出）
     - `wire-protocol-CeomhBWd.js`（108 KB）、`world-steps-DtL61lvC.js`（65 KB）、`msg-time-B9-wuY6A.js`（244 KB）、`design-frame-CfBmE53s.js`（18.2 KB）、`intro-boot-tUW6bylZ.js`（24.1 KB）
     - `game-boot-CizSRnT2.js`（148 B，硬编码 `return !1` 禁用游戏布局入口）
     - `mrday-doc-CK1pP6y4.svg`（18.3 KB，文档卡片/光标记号）
  4. **主包体增长**：主混淆包 `main-CGE5mEQB.js` 从 `14,901,475 B` 增至 **`15,876,241 B`**（`+974,766 B`）；辅助入口 `main-TmDJcrMs.js` 从 `118,165 B` 增至 `122,029 B`。

---

## 三、前端反混淆结果与归属校验 `[实测]`

0.14.32 仍使用 `javascript-obfuscator`（base64/RC4 字符串数组 + 轮转 IIFE + 多级别名），但符号名重新随机化（主包解码器 `_0x55b2`、数组 `_0x148d`、偏移 `480`，而非 0.14.31 的 `_0x190a`/`_0x2a6e`/`436`）。使用通用脚本 [evidence/deobf_01432.js](evidence/deobf_01432.js)（支持逗号/分号连写别名传递闭包）对全部 **5 个混淆 bundle** 完成解串：

| 原文件 | 解码器 / 数组 | 字符串表条数 | 传递闭包别名数 | 回填调用数 | 残余 `_0x` | `node --check` | 输出文件 |
|---|---|---|---|---|---|---|---|
| `main-CGE5mEQB.js` | `_0x55b2` / `_0x148d` | **37,115** | 13,589 | **191,263** | **0** | exit 0 | [evidence/main.deobf.js](evidence/main.deobf.js)（15.38 MB） |
| `main-TmDJcrMs.js` | `_0x4477` / `_0x5462` | 755 | 69 | 1,787 | 0 | exit 0 | [evidence/main-secondary.deobf.js](evidence/main-secondary.deobf.js) |
| `overlay-mascot-Dx1yB-2U.js` | `_0x6f40` / `_0x4f15` | 310 | 73 | 711 | 0 | — | [evidence/overlay-mascot.deobf.js](evidence/overlay-mascot.deobf.js) |
| `overlay-session-0MfTozDy.js` | `_0x2d59` / `_0x4cfc` | 78 | 15 | 123 | 0 | — | [evidence/overlay-session.deobf.js](evidence/overlay-session.deobf.js) |
| `overlay-teach-B2MB-irH.js` | `_0x53c9` / `_0x2b76` | 84 | 13 | 147 | 0 | — | [evidence/overlay-teach.deobf.js](evidence/overlay-teach.deobf.js) |

字符串表全量导出见 [evidence/string_table_01432.json](evidence/string_table_01432.json)（37,115 条）。主包归属校验：`Mr. Day One` 153 次、`mrdayone` 275 次、`~/.mrdayone` 40 次、`michael-ide` 207 次、`OpenLumind` / `openlumind` / `lumind-ide` 均为 **0**。

---

## 四、Tauri IPC 命令全量 Diff `[实测]`

方法说明：0.14.32 bundle 将 `.invoke` 混淆为 `["invoke"]` 与 `tauri-api-*.js` 导出别名 `K`（0.14.31 的 `_tauri_commands.txt` 曾遗漏部分 `["invoke"]` 调用）。本轮以**前端 `["invoke"]`/别名扫描 + 0.14.31 `main.deobf2.js` 核对 + Mach-O 静态字符池核对**三方交叉验证，确保不误报。全量列表见 [evidence/tauri_commands_01432.txt](evidence/tauri_commands_01432.txt) 与 [evidence/tauri_commands_diff.json](evidence/tauri_commands_diff.json)。

- 前端明文扫描提取非 `plugin:`/`desktop:` 命令 **347 个**（注：`desktop:*` 9 个命中为 Electron 加固技能示例串 `registerDesktopIpc()`，非 Tauri IPC）。
- **经 Mach-O 字符池与 0.14.31 `main.deobf2.js`/`main.full.txt` 核实，确认为 0.14.32 全新增的 Rust Tauri IPC（共 36 个，含 32 个前端直接调用 + 4 个 Mach-O 池独见）**：

| 领域 | 新增 IPC 命令 | 对应 Rust 源码路径 / 证据 |
|---|---|---|
| **应用护盾与防破解**（4） | `app_shield_license`、`app_shield_audit_artifact`、`product_armor_apply`、`self_integrity_status`（JS） | `src-tauri/src/app_shield.rs`、`artifact_audit.rs`、`license_verifier.rs`、`product_armor.rs` |
| **安全攻防与仓库防投毒**（5） | `cyber_defense_repo_scan_cmd`、`cyber_defense_hunt_cmd`、`cyber_defense_triage_cmd`、`oob_client_cmd`、`local_concurrency_qa` | `src-tauri/src/cyber_defense.rs`、`cyber_hunt.rs`、`cyber_repo_poison.rs`、`oob_client.rs`、`concurrency_qa.rs` |
| **二进制/内存/Frida/协议取证**（12） | `binary_sig_engine_cmd`、`native_mem_engine_cmd`、`frida_probe_cmd`、`frida_rpc_cmd`、`ssl_tap_start`、`ssl_tap_stop`、`capture_replay_cmd`、`proto_dissect_payload`、`proto_mutate_payload`、`proto_diff_flows`、`proxy_set_rules`、`proxy_ws_send`、`ensure_capture_tool`（共 13） | `bin_disasm.rs`、`binary_radar.rs`、`sig_engine.rs`、`native_mem_*.rs`、`frida_bridge.rs`、`frida_scripts.rs`、`ssl_tap.rs`、`capture_replay.rs`、`proto_dissect.rs`、`proto_mutate.rs`、`capture_tools_install.rs` |
| **沙箱 VM（无头沙箱试玩/截图）**（7） | `sandbox_vm_acquire`、`sandbox_vm_exec`、`sandbox_vm_release`、`sandbox_vm_screenshot`、`sandbox_vm_touch`、`sandbox_vm_probe`、`sandbox_vm_sweep` | `src-tauri/src/sandbox_vm.rs` |
| **游戏/UI 资产处理**（2） | `align_sprite_sheet`、`dissect_ui_skin_sheet` | `src-tauri/src/sprite_sheet.rs`、`ui_skin.rs` |
| **工作区/健康/系统/中转充值**（5） | `ensure_and_register_workspace_root`、`codebase_health_scan`、`set_lid_sleep_disabled`、`relay_topup_open`、`relay_topup_finish` | `codebase_health.rs`、`codebase_health_imports.rs`、`power_events.rs`、`relay_topup.rs` |

> 与 OpenLumind 对照：OL `product/app/src-tauri/src/lib.rs` 共注册 **479 个** handler；0.14.32 前端调用的 347 个 IPC 中有 **68 个**尚未在 OL `lib.rs` 注册（除上述 36 个 0.14.32 全新 IPC 外，还包含 `model_records_*` 部分接口、`project_sync_*`、`lan_fetch`/`lan_offer`、`agent_wallet_*`、`agent_mail_*`、`agent_github_*`、`browser_set_blocked_sites`、`local_crypto_key_lost`、`login_vault_status`、`prepare_update_install`、`setup_bundle_*`、`trash_path`、`term_adopt`、`ui_language_*` 等）。

---

## 五、Rust 主二进制 & `automation-server` 增量分析 `[实测]`

提取文件：[evidence/strings/main-0.14.32.txt](evidence/strings/main-0.14.32.txt)（234,695 行 / 180,656 独立行，相对 0.14.31 **新增 44,772 行**、移除 30,211 行）与 [evidence/strings/automation-server-0.14.32.txt](evidence/strings/automation-server-0.14.32.txt)（1,845 行 / 1,696 独立行，新增 251 行、移除 850 行）。

### 5.1 主程序新增 Rust 模块（共 56 个 `src-tauri/src/` 路径）
除上节表列模块外，还包含：
- **浏览器高级探测与站点复用**：`browser_probe.rs`、`browser_rpc.rs`、`browser_sign_trace.rs`、`browser_site_api.rs`、`browser_site_store.rs`、`site_crawl.rs`、`site_hydrate.rs`、`chrome_for_testing.rs`、`tls_impersonate.rs`、`replay_diff_probe.rs`
- **终端大容量落盘**：`terminal/spool_io.rs`、`output_spool.rs`（支持 100k~1M 行与 >2MB 输出全量落盘）
- **钥匙串存储与健康自检**：`keychain_store.rs`、`self_vitals.rs`、`repo_blueprint.rs`、`base_pool.rs`、`chunk_recon.rs`、`conversation_store/search.rs`
- **模型记录扩充**：`model_records/hermes.rs`、`model_records/assets.rs`
- **移除旧模块**：`app_run.rs`、`bundled_skills.rs`

### 5.2 关键底层机制字符证据
- **零执行 Git 隔离**：新增 `GIT_TERMINAL_PROMPT`、`GCM_INTERACTIVE`、`GIT_ASKPASS`、`SSH_ASKPASS` 与 `core.fsmonitor=`、`log.showSignature=false`、`diff.submodule=short`、`status.submoduleSummary=false`、`refs/mrdayone/session-base`；`cyber_repo_poison.rs` 明确检测 `core.fsmonitor`、`core.sshCommand`、`filter.*.smudge`、`.gitmodules` CVE-2018-17456、`.vscode/tasks.json` `folderOpen`、语言服务二进制劫持、npm 钩子、`setup.py` 与双向隐形字符后门。
- **macOS/Linux 沙箱收紧**：新增 `(version 1)(allow default)`、`deny file-write* (subpath "`、`.rustup/toolchains`、`.gem/ruby` 与 Linux `bwrap:(allow network-outbound (remote ip "localhost:*") (remote unix-socket))`。
- **本地模型免配置发现**：字符池直接出现 `127.0.0.1:11434`（Ollama）、`127.0.0.1:1234`（LM Studio）、`127.0.0.1:8000`（`vLLM / LocalAI`）、`127.0.0.1:8080`（`llama.cpp`）、`127.0.0.1:1337`（Jan）、`/v1/chat/completions`。
- **代理支持**：引入 `hyper-util` `proxy/socks/v4` 与 `proxy/socks/v5`，新增 `socks5://`。
- **网关/中转新 HTTP 请求/响应头**（在 Mach-O 字符池首次同时出现）：
  - `x-ide-byo-base`、`x-ide-byo-key`、`x-ide-byo-proto`、`x-ide-byo-price`、`x-ide-byo-pool`
  - `x-ide-session-goal`、`x-ide-semantic-profile`、`x-ide-early-open`、`x-ide-image-sse`
  - `x-ide-response-deadline-ms`、`x-ide-response-budget-ms`、`x-ide-ad-mode`、`x-ide-free-model-consent`
  - `x-mide-snap`、`x-mide-delta`、`x-mide-endpoint`、`x-mide-retry-elsewhere`、`x-mse-stream`、`[MSE_SESSION_GONE]`
  - OpenRouter 归因头：`HTTP-Referer: https://mrday.one`、`X-OpenRouter-Title` / `X-Title`、`X-OpenRouter-Categories: programming-app,cli-agent`。
- **远程助手认证与防爆破**：新增 `127.0.0.1 without TLS (reach it via ssh -L ...)`、`backoff_seconds`、`user_active_in_app`。

### 5.3 `automation-server` sidecar 变化
虽然体积从 11 MB 减至 5.7 MB，但新增以下桌面自动化与防护能力字符串：
- 锁屏与用户活跃感知：`CGSSessionScreenIsLocked`、`SCREEN_LOCKED`、`USER_ACTIVE_IN_APP`、`backoff_seconds`
- 无障碍与窗口细节：`has_submenu`、`focus_in_sibling_window`、`AXScrollBar.AXValue`、`AXSelectedTextRange`、`chromium_web_text`、`screencapture -R`
- 多屏/Chrome DevTools 协议：`screen_displays`、`Target.detachFromTarget`、`Network.enable`、`Security.setIgnoreCertificateErrors`、`com.apple.CoreSimulator.bridge`

---

## 六、`~/.mrdayone/` 本地运行时资产只读比对 `[实测]`

1. **`~/.mrdayone/bin/`（0.14.32 全新增）**：内置 **Code Map** 三件套（纯 Node 内置模块实现，无第三方依赖）：
   - `code-map.mjs`（41.3 KB / 1,021 行）：解析 `docs/code-map/*.md` 与 `.mrdayone/code-map/*.md`（严格四节：`一起改`/`雷`/`拍板`/`验证`，头字段 `范围`/`叫法`/`命令`），支持 `--check` 校验锚点真实性，并在注释中明言最初是为治 mdo 主仓「加工具 13 处漏改」问题。
   - `code-map-init.mjs`（16.3 KB / 444 行）：实现方案 A 无污染冷启动（`--auto-init` 写至 `~/.mrdayone/projects/<slug>/code-map/`），跳过 `node_modules`/`target` 等目录，扫描清单文件并跑 `detectGitCochangePairs` 提取高频共改文件对。
   - `code-map-hook.mjs`（21.6 KB / 529 行）：同时兼容 Claude Code hooks（`PostToolUse` 按条注入且单会话去重、`PreToolUse` 首次运行危险命令先抛雷区、`Stop` 检查 `〔必改〕` 同步组漏改、`SessionStart` compact 后复位、`UserPromptSubmit` 按叫法唤醒），并记账于 `.git/code-map/activity.jsonl`。
2. **`~/.mrdayone/browser-extension/`（升级至 v1.1.4）**：
   - `manifest.json` 版本 `"1.1.4"`（权限：`debugger`, `tabs`, `tabGroups`, `nativeMessaging`, `alarms`, `scripting`, `storage`, `cookies`）。
   - `background.js`（30.8 KB / 826 行）：① 新增 `cookies.get` 直接通过 `chrome.cookies.getAll` 读取登录态，避免触发「正在调试」横幅且无需先打开目标标签页；② 新增 `pendingReloadExt` + `latestIdeExt` 自升级机制作业：若 AI 正在附着标签页则排队等待空闲后再执行 `chrome.runtime.reload()`，且通过 `versionOlder()` 防止降级。
   - `popup.js`：实时显示 `pendingUpdate` 状态与退避倒计时及「立即重新连接」按钮。
3. **`~/.mrdayone/mcp-bundled.json`**：与 0.14.31 `local-data/mcp-bundled.json` **`diff` 为空（完全一致）**。
4. **`~/.mrdayone/skills-bundled.json`**：技能总数从 **87 个增至 91 个**（详细增删改与目录对比见 Phase 3 报告 [03-TOOLS-AND-PROMPTS-DIFF.md](03-TOOLS-AND-PROMPTS-DIFF.md)）。

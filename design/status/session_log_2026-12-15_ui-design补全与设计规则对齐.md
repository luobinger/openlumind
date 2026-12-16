# 2026-12-15 ui-design 补全与设计提示词对齐

## 2026-12-16 收口提交、构建覆盖安装与真机冒烟（`3a207e8e` · `e7659847…`）

- 提交：在主检出 `/Users/luobinger/projects/10.openlumind`（分支 `feat/skills-delivery-bundle`）仅显式暂存并提交 15 个代码与测试文件，提交 `3a207e8ebf709c1a3ace07398eb9a6740f54fe51`（`feat(ui): 完善正文分层阅读、系统设置正文字号与界面字体链路`）；5 项用户本地未跟踪文件未触碰、未提交，未推送，未改动 `dev` / `main`。
- 预检：`bash product/scripts/prepare_dist.sh --check` exit 0；`product/local_brain_gateway/.venv/bin/python product/release/frontend/test_reading_settings_row.py` 7/7 passed。
- 构建/安装/校验：`bash product/scripts/install_app.sh build` exit 0，369s（`time real 368.13s`）；`install` exit 0，3s（`time real 2.96s`）；`verify` exit 0，1s（`time real 0.87s`）。新 `lumind-ide` sha256 `e76598473a360914bc2ba6ef7b8475ce4071eeb44e0835340e172c1615fd188e`（`e7659847…`），`openlumind-brain` sha256 `f171aa4ab95280bc10ad3a57cdd292eabdc463e04f4c094c43f9a48c91a1fe3f`（`f171aa4a…`），回滚备份 `OpenLumind.app.bak-20261216-101255`（上一包 `lumind-ide` `eedb475c…` / `openlumind-brain` `1257588d…`）。
- 随包资源与特征：`--check-resources` 为 `1624` 文件 / `116` bundled_skills / `92` tools（`tools_legacy_v3: 144`、`tools_v2: 142`）/ `2046` knowledge_chunks / `resource_version` `0e2b1f9abdb86be3f570e7c879eaccfb60dc40c991118a6b8f5a964af48c536c`。`product/app/dist` 命中 `--ol-ui-system`（`ol-workbench.css`）、`acceptMetric` / `__olReadingSettingsRow`（`ol-preferences.js` / `main-CGE5mEQB.js`）、`编辑器字号`（`nls.messages.zh-cn-*.js` / `i18n-*.js`）；安装包无独立 dist，Tauri 将前端压缩嵌入 `lumind-ide`，已装二进制哈希与构建包一致且内嵌同批资源名。
- 真机冒烟：`open -a ~/Applications/OpenLumind.app` exit 0，约 2.0s `/health` 就绪（HTTP 200：`status: ok`、`gateway: local-brain`、`managed: true`、`runtime_protocol: 1`、`tools: 92`、`tools_legacy_v3: 144`、`knowledge_chunks: 2046`、`version: 0dc6858f668a08c5`、`pid: 99612`）；无令牌 `GET http://127.0.0.1:8787/api/custom-models` 返回 HTTP 401 `{"error": "local_runtime_unauthorized"}`；`~/.openlumind/custom-models.json` 安装前后都不存在；`~/.openlumind/crash.log` 207 行 / 5154 B、`crash-events.jsonl` 129 行 / 9128 B 前后一致（0 新增）；AppleScript quit exit 0，3s 后无残留 `lumind-ide` / `openlumind-brain`，`:8787` 已释放。
- 文档验证：`test_status_consistency.py` 2/2 passed、`prepare_dist.sh --check` exit 0、`python3 -m json.tool design/status/current.json` exit 0；未推送、未合并 `dev` / `main`。

## 2026-12-16 收口根因修复（字体链路 / 分层正则 / 亮色皮肤 · 源码与 dist 已重建）

- 界面字体：核实原生 `ui-font-2crJxZ-f.css` 在默认 new 下为 `:root` 设 Newsreader、为 `.feature-panel` 设 Noto Sans SC，classic 回落 `app-MtUuuCUb.css` 系统栈；删除 `settings.css` 的 `--font: var(--ol-ui)` 自环覆写，`material.css` 抽出 `--ol-ui-system` 并让 `--ol-ui` 联动 `--font`，在 `:root .feature-panel` 同步重声明以避开自定义属性提前求值；`--ol-font` 仍默认跟随 `--ol-ui`，宋体/楷体继续独立覆盖。
- 分层阅读：删除 `unitRejects` 黑名单，中文单字单位改为正向边界（行尾、非汉字或明确独立连接/量词）；`s` 排除四位年代，`A`/`W` 排除紧跟汉字的流行词；单位按实际匹配宽度排序，修复 `km/h`、`m/s`、`ms`。`clock` 前导改为 `(?<![A-Za-z0-9_.:/])` 允许紧贴汉字，按编号前缀、比例关键词和无时间锚点的冒号枚举排除误判；保留区间排序去重。
- 亮色皮肤：`reading.css` 代码卡片亮色选择器统一为 `:root:root[data-skin="on"]:not([data-theme="dark"]):not([data-game="on"])`，与 `controls.css`、`ol-theme.css` 一致。
- 回归：`test_reading_settings_row.py` 扩至 7 项，`reading.html` 同步补全部正例与反例；`prepare_dist.sh` apply 与 `--check` 均退出 0；真实 Chrome 中 `reading.html` 在 390 / 820 / 1280 px 明暗六档全 PASS、横向溢出均为 0；重建 `dist` 实测 `:root` / `.titlebar` / `.desk-side` / `#prompt` 由 Newsreader 切到系统栈，`.feature-panel` 由 Noto Sans SC 切到系统栈，宋体/楷体独立生效，亮色皮肤代码卡片无 theme 与显式 light 两态均为 `0.82` 半透；`npm test` 4138 项中 4137 pass / 0 fail / 1 skipped，`test_status_consistency.py` 2/2；字体链路、皮肤选择器、metric、clock 守卫均完成变异验证（放回旧缺陷转红后恢复）。当时未提交、未推送、未重装；随后已在顶部 2026-12-16 收口记录中提交、构建并覆盖安装，`dev` / `main` 未触碰。

## 2026-12-16 审核整改（Gemini 复审 8 项 · 源码与 dist 已更新，已装包仍为 9fafacf6）

- 分层阅读：`lead` 收紧为 2–10 汉字冒号短标签（不再因逗号/句号/中英空格把普通分句染绿）；`metric` 增加单字单位复合词拒配（年度/倍率/次方/条件/页面/个人等）并补齐工程单位（bar/V/W/A/s/kHz/MHz/GHz/MiB/GiB/μm/N·m/秒等）；`clock` 排除步骤编号与比例（16:10、1:20、步骤1：30）；三类高亮统一按区间去重排序防重叠；列表项改后代匹配支持嵌套列表。
- 游戏模式：`controls.css` 48 处、`material.css` 3 处、`preferences.css` 1 处 `data-ui-mode="game"` 全部改为真实属性 `data-game="on"`（实测设置该属性后 `Aa` 按钮隐藏）。
- 界面字体：`material.css` 不再覆盖 `--font`，实测 `data-ui-font=classic` 恢复系统字体、默认回到 Newsreader。
- 自定义皮肤：`controls.css` 输入框、`reading.css` 代码卡片、`workspace.css` 面板伪元素补上高权重 `[data-skin="on"]` 半透/磨砂规则。
- 外观页对齐与竞态：阅读设置按钮并入「正文阅读」分组第二行（CSS 不再单独悬浮），`readingSettingsRow` 仅在 `.appearance-theme-grid` 存在时插入；实测 1280 宽下分组、主题网格与后续卡片同为 880px 且左对齐 320，正文溢出 0；无网格容器不插入。
- 性能：移除全页 MutationObserver 对 `.appearance-theme-grid` 的扫描（两个入口挂载后直接返回）；高亮观察器对 `.monaco-editor/.xterm/pre/工具步骤/思考卡片` 的 added/removed 都跳过。
- 色板与强调色：`palette.css` 精简为 `--brand`（删除未用变量与 `@theme inline`），`prepare_dist.sh` 去掉 `@layer olPalette`；`patch_accent.py` 由旧暖橘改为青绿 `#007460`/`rgba(0,116,96,…)`，并清理 `ol_agentbar.js`/`ol_context_wave3.js` 的旧暖橘回退色；其余 7 种语言的编辑器字号同步更名。
- 验证：`prepare_dist.sh` apply 与 `--check` 均退出 0；`test_reading_settings_row.py` 6/6（含真正则反例与上述静态守卫）；`reading.html` 新增反例/嵌套列表断言后 `PASS`；重建 dist 实测搜索命中「正文字号 / 阅读设置」、界面字体切换生效；`npm test` 4137 通过 / 0 失败 / 1 跳过；`test_status_consistency.py` 2/2；`current.json` 的 `source_base_commit` / `status_closeout_commit` 更正为 `f19a2a38`。未打包、未重装、未推送，`dev`/`main` 未触碰。

## 2026-12-16 正文区字号在系统设置可调（全面修复 · 源码与 dist 已更新，已装包仍为 9fafacf6）

- 根因：系统设置里「编辑器 → 字体 → 字号」只调 Monaco 代码编辑器（`applyEditorPrefs` → `monacoEditor.updateOptions`），不影响聊天正文的 `--ol-size`；正文字号此前只能在「外观」页的「阅读设置」按钮弹窗和齿轮菜单「对话字号」里改，设置搜索也找不到。
- 改动：
  - `product/release/frontend/ui/preferences.js`：新增 `__olReadingSettingsRow`，在系统设置「外观」页插入「正文阅读 → 正文字号」设置行（`data-search-label="正文字号"`，14–20 px 步进器 + 数字输入框），与阅读设置弹窗、快捷菜单共用 `openlumind.reading.v1`；其他入口改字号后同步行内数值，越界值回退，仅正在键入时不打断。
  - `product/release/frontend/patch_reading_settings_row.py`：给主界面脚本两处 `'appearance':zor` 注册点（可见面板渲染与设置搜索的离线索引容器）包一层，渲染后调用 `__olReadingSettingsRow`。
  - `product/scripts/prepare_dist.sh`：接入新补丁与校验；简体中文 `feature.settings.fontSize.label` 由「字号」改名「编辑器字号」。
  - `product/release/frontend/test_reading_settings_row.py`（4/4）与 `product/recon/ui_clone2/reading.html` 增加守卫与设置行同步断言。
- 验证（本轮实测）：
  - `bash product/scripts/prepare_dist.sh` 与 `--check` 均退出 0。
  - 浏览器打开 `product/recon/ui_clone2/reading.html`：`PASS · 正文 192px · 横向溢出 0px`。
  - 重建后的 `dist` 经 `http://127.0.0.1:5199/` 实测：外观页出现「正文阅读 / 正文字号」行；步进 + 使 19→20 px，`--ol-size` 与存储同步，20 时增大按钮禁用；输入 14 生效、99 回退，正文元素计算字号 14px；快捷菜单 14→15 与阅读设置弹窗设为 18 均同步到设置行；设置搜索「正文字号 / 字号 / 正文 / 字体大小 / 对话字号」均命中「正文字号 外观 · 正文阅读」，点击跳到外观页并高亮该行；搜「字号」同时列出「编辑器字号 编辑器 · 字体」；编辑器页原「字号」已更名；390 px 视口文档/面板/行溢出均为 0。
- 未做：未执行 `install_app.sh build/install`，已装包仍为 `9fafacf6`（`lumind-ide` sha256 `eedb475c4e181f797a9d83d12720ea66383239b96d0d4a920679d1b32689f222`）；仅重建 `product/app/dist`，未打包、未安装、未推送；`dev` / `main` 未触碰。

## 2026-12-16 正文字色与排版层次 · 仅源码

默认「分层阅读」在普通回答中用青绿标出短引导语、暖橘标出带单位数值、蓝色标出时刻。区分段首和列表小标题与句中粗体，修正句中粗体误判为小标题的问题；突出表格重点，长路径可换行。

浏览器直接打开 `product/recon/ui_clone2/reading.html`，旧脚本变异按预期报「普通段落缺少引导语」。最终版 820×1250 明暗均 PASS（正文 772 px），390 px 窄屏正文 342 px，两档横向溢出均为 0。最终脚本调整后复跑 `product/app` 的 `npm test` 退出 0，4137 通过、0 失败、1 跳过；测试前后 `dist` 文件路径、大小和修改时间指纹一致。

已装包仍为 `9fafacf6`（复核 `lumind-ide` 为 `eedb475c…`，`openlumind-brain` 为 `1257588d…`）。本轮未重建、打包或安装，未运行会重建 `dist` 的完整离线门禁，原生窗口待验。

## 2026-12-16 第二轮 UI 整改 · 仅工作区源码（已由下方安装记录取代）

已装基线仍为 `cde5aa5e`。第二轮改动覆盖中性工作区、明暗分层阅读、快捷菜单、全窗口系统设置与 60 个通用图标 ID 的本地 Solar 映射，未提交、未重建、未打包、未安装。用户明确暂停重建，因此未运行 `prepare_dist.sh` 或会重建 `dist` 的 `run_offline.sh`。

- 前端回归：`npm test` 4137 通过、1 跳过、0 失败。检查前后 `dist` 路径、大小及修改时间指纹相同。
- 隔离浏览器在现有页面直接加载新源码：齿轮菜单切换明暗、键盘打开阅读预览；系统设置显示 19 个导航入口，常规页在 1300px / 740px 宽度下无横向溢出，外观和模型管理页均能打开。
- 未连本地网关，未验证模型读写。原生窗口与 Agent 完整流程仍待验。下方的构建、安装及验证记录只适用于上一轮。

## 2026-12-16 后续里程碑 · 正式客户端 UI

已提交 `cde5aa5e feat(ui): 改造 IDE 与 Agent 双模式界面和阅读设置` 与 `82510c6e docs(status)`。随后执行 `install_app.sh build/install/verify`，自 `feat/skills-delivery-bundle @ cde5aa5e` 构建并覆盖安装 `~/Applications/OpenLumind.app`：`lumind-ide` sha256 `6bc1ff7919f0d1304f60ba41ee075e63573b19c919ce1ef28fec71a7c252905f`，`openlumind-brain` sha256 `faa8e70a8f88c6f4beb7de8dc1ae06f7239c813ff7420b01824df28db6e55b57`，回滚备份 `OpenLumind.app.bak-20261216-071956`；未推送、未合并。

`product/release/frontend/ui/` 中的工作区、阅读和控件样式由 `prepare_dist.sh` 按顺序组装，阅读设置从两种布局的会话标题栏进入。暖橘、青绿原色在白底降低明度，深色沿用原色。偏好独立存储，不修改消息原文。

正式前端生成成功。发布检查用临时副本验证，缺样式、脚本重复、注释掉脚本及交换顺序均被拒绝。前端回归 4137 通过、1 跳过。浏览器从 IDE 切换至 Agent，18px 和舒适密度保留，反转配色、石墨代码底和恢复默认生效。此前前端预览未接入 8787，真实会话回放和实时模型输出待验；随后已构建并覆盖安装到 `~/Applications/OpenLumind.app`。

## 背景

上一轮对比发现同一提示词在 IDE 与 OpenLumind 输出不同，根因是两套并存的 `ui-design` 规则：

- `bundled_skills/ui-design/SKILL.md` 仍是 90 行旧版（字阶/间距/用色克制/状态），没有 `design(action="study"|"theme"|"board"|"compare")`、明暗双主题、本地字体和参考站流程；
- `product/server/prompts/` 的 `design_core` / `design_tokens` 等系统提示词模块要求「上色只能来自知识库命中」「近黑白为默认强约束」「从 Google Fonts 真加载」「只做浅色，用户要深色才做深色」，与 IDE 新版规则冲突。

## 本轮改动（仅 `feat/skills-delivery-bundle` 分支，未合 dev/main、未重装）

- **技能正文补全**：`product/local_brain_gateway/bundled_skills/ui-design/SKILL.md` 重写为完整版（版本 2.0.0），补齐适用范围与 `build-app` / `native-ui-design` 分工、真实参考站研究（`design(action="study")`、`reference/notes.md`、主参考 + 最多两个辅助、改后并排比对）、`design(action="board"|"preview"|"compare")` 多方向、`design(action="kit")` 与 `scaffold(action="web", style=...)`、四来源配色链、`design(action="theme", seed=...)` 明暗双主题 + `prefers-color-scheme`、题材选字与禁止 `fonts.googleapis.com`（打包字体包 / 本地 woff2）、字阶/三档间距、组件状态矩阵与键盘可达、动效时长、真实照片（`lookup(source="photos")` + `download_file` + `CREDITS.md`）、`generate` 未配置时停止重试并回退真界面/开放图库、黑名单两档措辞（非绝对禁用 vs 禁忌）、改已有界面先取证与改前改后对照。
- **设计提示词模块对齐**：`product/server/prompts/design_{core,tokens,scaffold,content,motion,restyle,verification,research_prompt}.txt` 去掉与新版技能冲突的旧规则，统一为四来源配色、明暗双主题、本地字体与媒体/生图兜底。
- **Rust 注入层**：`product/server/src/prompts.rs` 的 `design_color_direction_block` 改为「来源之一、非强制配色」，[design_knowledge_block 头部]同步说明四来源与双主题；全部设计模块 token 预算 5232/5300。
- **网关注入层**：`product/local_brain_gateway/brain.py` 同步配色方向块与设计块头部。
- **守卫与测试**：`product/recon/skills2/test_bundled_skills.py` 新增 ui-design 完整性与规则守卫（含变异验证：移除禁止 Google Fonts 标记后测试转红，恢复后通过）；`product/local_brain_gateway/test_brain.py` 与 `prompts.rs` 断言更新为新规则。

## 验证

- `product/local_brain_gateway/.venv/bin/python product/recon/skills2/test_bundled_skills.py`：6/6 passed（变异验证后恢复通过）。
- `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py`：242/242 passed。
- `cd product/server && cargo test --locked`：1171 passed, 0 failed, 2 ignored。
- `bash product/recon/run_offline.sh`：123 files, 963/963 python + 19 node = 982/982 ALL GREEN。

已装包保持 `~/Applications/OpenLumind.app` 当前版本（`lumind-ide` `011ea9ef0306be806d5076360fc3f6de0dce83cd5ae0eb185fd9ff65fac120a7`，未重新打包/安装）；`dev` / `main` 冻结未触碰。

## 同日下午 · 交付类内置技能 P0 修正（22 个技能审阅后的第一批）

22 个内置通道技能逐项审阅后，先修 P0 级环境不匹配（只改技能文字与守卫，不改程序能力）：

- `find-bugs`：去掉 OL 没有的 `capture(action="auth_matrix")` 与 `http_request(session="slot:…", concurrency_check=…)` 写法；两个安全脚本改为先用 `read_skill("security-review")` 取回技能目录再运行其 `scripts/`；`.mrdayone/verify.md` 改 `.openlumind/verify.md`。
- `wechat-article`、`xiaohongshu`：`photo_search` 改为 `lookup(source="photos")` + `download_file`。
- `video-edit`：`lookup(source="music"|"sfx")` 改为条件说明（本机当前无这两个来源），主路径用 audio 技能的 `music_fetch.py` 或用户素材。
- `run`、`verify`、`driver`：全部 `.mrdayone/` 路径改为 `.openlumind/`（`launch.json`、`verify.md`、`driver/`）。
- `workflow-authoring`：从 MDO 专属 JS 写法（`export const meta`、`agent()`、`pipeline()`）改写为 OL `workflow` 实际支持的声明式 JSON/YAML（phases / steps / parallel / delegate / run / check / report，`{{args.x}}` 模板、受限 check 表达式），附 JSON 示例。
- `game-dev`：注明 OL `scaffold(action="game")` 只有 godot/threejs/babylon/phaser 朴素基座，其余母版、Godot/Unreal 自动安装与工具连接本机未实现，要求如实说明。
- `native-ui-design`：补回 Python 桌面 `scaffold(material|apple|fluent, flet|pyside)`、先核对本次已写界面、先落主屏骨架再逐屏迭代。
- `slides`：取消 Google Fonts `<link>` 许可，统一为系统字体或工作区本地 `@font-face`，与 ui-design 一致。
- 新增守卫 `product/recon/skills2/test_bundled_skills.py::test_builtin_delivery_skills_match_ol_runtime`（变异验证：把 `find-bugs` 的 `.openlumind/verify.md` 改回 `.mrdayone/verify.md` 时测试转红，恢复后通过）。

验证：`test_bundled_skills.py` 7/7 passed；`run_offline.sh` 123 files / 964/964 Python + 19 Node = 983/983 ALL GREEN。另记录只读能力差集表 `design/status/evidence/mdo_capability_gap_2026-12-15.md`（工具动作/参数差距、技能差距、待补实现优先级）。

## 同日 · P1 第一批：HTTP 并发/身份槽、auth_matrix 入口、脚手架参数与 Flet/PySide 基座（代码）

依据能力差集表，先补“正式 dist 前端已支持或成本可控”的 P1 项：

- **Rust `net.rs`**：`http_request` 接收前端 HTTP 执行器已传的 `options`（`bodyHex`/`bodyB64`/`followRedirects`/`impersonate`/`dissectBinary`）、`proxy` 与 `session_id`；二进制 body 解码复用 `b64_decode_limited` 新增 `decode_hex_body`；重定向手动跟随最多 5 跳，每跳重新走 `net_guard::resolve_and_validate`（防 302 SSRF），301/302/303 按语义改 GET 并丢 body，收集各跳 `Set-Cookie`；响应新增 `final_url` 与 `set_cookies` 数组供前端身份会话槽同步。`impersonate` 只补 UA/Accept/语言等默认头（不做 TLS 指纹，显式头优先）。
- **新增 `net::local_concurrency_qa`**：仅允许 127.0.0.1/localhost/::1，2–32 并发（`tokio::sync::Barrier` 同步发车），统计 `statusCounts`、`http2xxCount`、`businessSuccessCount`、`softDenyCount`、`distinctBodyCount` 与样本预览；前端 `http_request(concurrency_check=…)` 会直接调用它。
- **工具 schema `tools_01431.json`**：`http_request` 补 `body_hex`/`body_b64`/`proxy`/`impersonate`/`follow_redirects`/`concurrency_check`，`session` 去掉三枚举改为允许 `slot:<name>`；`capture` 增加 `auth_matrix` 与 `slots`/`role_headers`/`clear`（正式 dist 的 `auth_matrix` 逻辑由前端用不同身份槽调用 `http_request` 完成）；`scaffold` 补 `engine`/`framework`/`style`/`tokens_css` 与 `create`。
- **Rust `web_scaffold.rs`**：新增 `framework=flet` / `pyside`（PySide6）桌面脚手架，生成可运行的 `main.py` + `requirements.txt`（material/apple/fluent 预设改主色），兑现 native-ui-design 已写的入口。
- **守卫**：`test_cross_layer_contracts.py` 新增 `test_http_capture_scaffold_schema_matches_rust_executors`，并做变异验证（改掉 schema 键后测试转红，恢复通过）。

验证：`cargo test --locked --lib net::` 35/35、`web_scaffold::` 4/4；完整 `cargo test --locked --lib` 913 passed / 2 failed（失败项 `machine::tests::read_actions_return_ok_and_text` 与 `shell_env::wave2_shell_tests::zshrc_timeout_reaps_its_background_process_group`，均为当前沙箱 `Operation not permitted` 无法 spawn `ps`/进程组，与本次改动无关）；`test_cross_layer_contracts.py` 6/6；`run_offline.sh` 123 files / 965/965 Python + 19 Node = 984/984 ALL GREEN；`prepare_dist.sh --check` 3/3 OK。未重装、未触碰 `dev`/`main`。


## 同日晚 · P1 浏览器扩展动作第一批（console / network / emulate / init_script）

- 新增 `product/app/src-tauri/src/browser_ext.rs`（挂为 `browser::ext`，4 个命令注册进 `lib.rs`）：
  - `browser_console(errorsOnly, on)`：读取页面观察器的 console 记录 + 脚本/资源/未处理拒绝错误；默认只看错误/警告，`errorsOnly=false` 展示全部。
  - `browser_network(pick, problemsOnly, on)`：新增持久网络日志 `__MNETLOG__`（诊断快照会 `splice` 清空 `__MNET__`，因此单独保留一份供网络面板读）；列 id/method/status/urlPath/type/duration，`pick` 返回请求详情与响应正文预览（fetch/XHR 截断 2000 字）。
  - `browser_emulate(scheme, network, timezone, locale, latitude, longitude, userAgent, reset, on)`：CDP Emulation 配色/时区/语言/地理位置/UA 与 Network 节流（offline/slow3g/fast3g/4g/none 或对象），`reset` 复原全部。
  - `browser_init_script(op, source, label, id, world_name, on)`：CDP 新文档前注入脚本，支持 add/list/remove/clear，按 `scope.handle` 保存在进程内。
  - `browser_observer.js`：增加 `__MCON__` 控制台记录、错误 message、网络 id/urlPath/durationMs/bodyPreview 与 `__MNETLOG__`，原有 `__MERR__`/`__MNET__` 诊断形状保留。
  - `tools_01431.json`：browser action 枚举增加 console/emulate/init_script，新增对应参数；`op` 枚举补 add/remove/clear。
  - 守卫 `test_cross_layer_contracts.py` 校验工具目录动作/参数与 Rust 命令注册一致；变异验证（临时删掉 console 动作）转红，恢复通过。
- 验证：真实 Chrome 端到端测试 `browser::ext::tests::real_chrome_console_network_emulate_and_init_script` 通过（本地 HTTP 夹具实测 console、network 列表/详情、dark+Asia/Shanghai+zh-CN 模拟、init script 注入后导航生效与 clear）；`browser::ext::` 单测通过；`test_cross_layer_contracts.py` 6/6；`run_offline.sh` 123 files / 965/965 Python + 19 Node = 984/984 ALL GREEN。
- 未做：browser downloads 列表（headless_chrome 未暴露浏览器级 CDP 会话，需要另补 Browser.setDownloadBehavior/下载事件通道）；route/probe/rpc/extensions 等仍待后续批次。未重装、未推送、未触碰 dev/main。


## 同日晚 · P1 浏览器扩展动作第二批（route / downloads）

- `browser_route`：fetch 与 XHR 请求改写（按 url 子串/正则匹配，支持合成 status/body/bodyPath/requestHeaders/block，hits 统计命中，clear 清空）；规则用 CDP init script 持久化到后续文档，当前页立即生效。`browser_observer.js` 增加匹配路由、响应头合成与 XHR 合成响应/阻断。
- `browser_downloads`：在 `configure_new_tab` 与命令内通过 `Page.setDownloadBehavior` 把 Chrome 下载落到会话专属 `downloads/` 目录，按时间倒序列出文件（含 `.crdownload` partial 标记），支持 waitMs。
- schema 增加 `route`/`downloads` 动作及 block/body/bodyPath/requestHeaders/contentType/clear/status 参数；跨层守卫覆盖新命令并做变异验证（删掉动作转红，恢复通过）。
- 真实 Chrome 端到端测试扩展验证：fetch/XHR 被 route 改写为 503 + 自定义正文且 hits=2，点击下载链接后 downloads 列出 fixture.txt；全部通过。
- 验证：`browser::ext::` 单测、真实 Chrome 端到端测试通过；`test_cross_layer_contracts.py` 6/6；`run_offline.sh` 984/984 ALL GREEN。
- 仍未做：browser probe/rpc/extensions、抓包代理的 proxy_set_rules / capture_replay_cmd / proxy_ws_send / ensure_capture_tool；未重装、未推送、未触碰 dev/main。

## 第三批：浏览器 probe/rpc/extensions、ego lite/内置浏览器来源、移动端后端

- 浏览器：新增 `browser_probe`（fetch/XHR 页面探针、触发表达式、签名头检查、命中列表）、`browser_rpc`（页面函数 expose/call/list/clear）、`browser_extensions`（解包扩展 list/load/remove/clear，load/remove 走 CDP Extensions.loadUnpacked/Uninstall，并保留启动目录登记）；browser `route` 的阻断规则同步调用 `Network.setBlockedURLs` 覆盖图片/脚本/样式等静态资源，改写仍覆盖 fetch/XHR。
- 浏览器来源：`capture::BROWSER_KINDS` 增加 `egolite`（本机 `/Applications/ego lite.app/Contents/MacOS/ego lite`）与 `builtin`（`OPENLUMIND_BUNDLED_BROWSER` 或应用 Resources 内置 Chromium 路径），不改变默认自动选择顺序，可显式配置 `MICHAEL_BROWSER=egolite|builtin`。
- 移动端：新增 `mobile.rs`，注册 `mobile_adb`/`mobile_screencap`/`mobile_sdk`/`mobile_emulator_start`/`mobile_emulator_status`/`mobile_helper_push`/`mobile_xcode`/`mobile_simctl`/`mobile_sim_screenshot`/`mobile_sim_crashes`/`mobile_push_image`，对接前端已有 mobile 工具编排（devices/boot/tap/swipe/type/key/logs/install/launch/batch 等）；Android 走 adb/emulator，iOS 走 xcrun simctl 模拟器，不接真 iPhone。
- 验证：`cargo test --locked --lib mobile::` 2/2；`browser::ext::tests::network_profiles` 1/1；真实 Chrome 端到端测试通过（含 probe 命中与 rpc 调用）；跨层契约测试通过且 probe 动作移除变异验证转红；`run_offline.sh` 123 files / 984 断言 ALL GREEN。
- 已知边界：iOS 模拟器点击/输入仍依赖现有 `automation_call`/CoreSimulator HID 服务，本批未补 HID 实现；mobile `pull`/`forward`/iOS UI find 等未接入的后端细节按前端报错提示，不伪装成功。

## 第四批：自动化补洞与 computer use 不抢用户 Chrome

- 新增 `browser_check`（执行页面检测脚本并合并观察器的网络/控制台异常）与 `browser_peek`（computer 脚本求值）并注册到 lib.rs。
- `automation_call` 入口加入 `guard_user_chrome`：显式 `app` 为 Google Chrome/Chrome/Chromium 的动作直接拒绝；检测到前台是 Chrome 时拒绝 `mouse.*`/`keyboard.*`/`screen.act`/`app.click/type/...` 等抢焦点操作；`screen.capture`/`app.windows` 等读操作与 `browser.*` 独立实例放行，错误码 `COMPUTER_CHROME_GUARD`。
- 验证：Chrome 守卫单测通过、真实 Chrome 端到端（含 check）通过、跨层契约与守卫变异验证通过、`run_offline.sh` 984/984 ALL GREEN。未重装、未推送。

## 第五批：Xcode 模拟器入口修复与 browser_resolve_ref

- 修复 `mobile.rs` 的 Xcode 解析：xcode-select 指向 CommandLineTools 时优先改用 `/Applications/Xcode.app/Contents/Developer`，所有 xcrun 调用带 DEVELOPER_DIR；真实测试确认 coresim 可用（4/4 mobile 测试通过）。
- 新增 `browser_resolve_ref` 并注册 lib.rs，返回 `{selector, refused, stale_ref}`；真实 Chrome 端到端验证 stale ref 返回 refused=true。
- 契约 + 变异验证通过；`run_offline.sh` 984/984 ALL GREEN。未重装、未推送。

## 同日晚 · 提示词对齐与教学浮层能力补全

- **提示词对齐（前序）**：`product/server/prompts/system_invariants.txt` 补【系统标签】规则；`agent_core.txt` 补自然口吻与问题形状=改动、精简冗句；`truth_core.txt` 补反奉承压缩条款；`memory.txt` 补记忆 YAML frontmatter 模板与索引约定。网关侧新增 `product/local_brain_gateway/prompt_fallbacks.py`，收纳 git 旗标、地区镜像、locale、MCP 配置、工作区 AGENTS.md 兜底块，`brain.py` 接入调用；`product/server/src/prompts.rs` 新增 git 工具兜底与预算微调；同步调整 `test_brain.py`、`test_prompt_graph_v3.py`。验证：`test_prompt_graph_v3.py` 17/17、`test_brain.py` 255/255、`prompts::tests` 108/108。
- **教学浮层能力补全**：OL 已带 0.14.32 前端基线中的完整 teach 执行器、浮层页与 `teach_self_pid` 命令；缺口在 Tauri 2 能力白名单。`product/app/src-tauri/capabilities/default.json` 的 `windows` 加入 `teach-overlay`，权限加入 `core:window:allow-show`（主窗口恢复需要），同步生成快照 `src-tauri/gen/schemas/capabilities.json`；新增守卫 `product/release/frontend/test_teach_overlay.py`（窗口名单、权限项、浮层资源齐全、`teach_self_pid` 注册，含变异验证），已被 `run_offline.sh` 自动纳入。
- 验证：`test_teach_overlay.py` 4/4、`test_close_to_background.py` 4/4、`cargo check --locked` 退出 0，编译出的能力快照含 `teach-overlay` 与 `allow-show`。未重装、未推送；`dev`/`main` 未触碰。

## 第六～八批：mobile 声明补齐、iOS `sim.*` 应答与上下文自动交接

- 第六批：`tools_01431.json` 的 `mobile` 动作补齐 `pull`/`forward` 及参数，跨层守卫覆盖。
- 第七批：`mobile_sim_screenshot` 按设备类型推导倍率（iPhone 3x / iPad 与 Duo 2x）；`automation_call` 本地应答 `sim.info`（simctl 真实尺寸）、`sim.hid`（`HID_UNSUPPORTED`）、`sim.ui`（`AX_UNAVAILABLE`）。
- 第八批：发布前端上下文宿主新增超长自动交接新会话（0.75×窗口、1M 档封顶 180k），达阈值自动新建「原会话名 · 续」并切换。

## 晚间 · 全面深度审计、三轨根因修复与提示词专项审计全门禁验收（Track D 收口）

- 基于 `feat/skills-delivery-bundle` `c1080b24` 按序 cherry-pick 5 笔修复提交：
  - `2edbfc9e` `fix(track-a): harden http_ext redirects, mobile async/security, and web_scaffold boundaries`
  - `bcc493ef` `fix(track-b): harden browser observer/route/probe/plugins and Chrome guard`
  - `2f2c9699` `fix(track-c): 修复 dist 接线、自动交接返工与技能提示词契约守卫`（冲突 `test_brain.py` 完整保留双方新增用例）
  - `b808bd63` `fix(integration): 对齐 automation 与 mobile 跨轨接口`
  - `f60ec628` `fix(test): browser 扩展环境变量测试改走 EnvGuard 共享锁`
- 提示词逐字深度审计 P0/P1/P2 根因修复（`51767675`）：
  - **P0-1**：`brain.py` `_FAKE_SYSTEM_TAG_RES` 补齐 `<system-reminder>` 等连字符变体与 `〔系统编排提示…〕` / `【系统编排提示…】` 信封中和；`truth_core.txt` 收紧为仅限独立宿主消息生效。
  - **P0-2**：`prompt_fallbacks.py` `workspace_convention_block` 拒绝符号链接读盘、校验 `resolve().is_relative_to(...)` 并中和伪系统标签。
  - **P0-3**：`product/server/src/prompts.rs` L4274 将 `你是 Mr. Day One 助手` 改为 `你是 OpenLumind 助手`。
  - **P1-1 / P2-2**：`message_blob` 纳入 Anthropic `system` 并排除 `assistant`/`tool`/`tool_result` 正文避免误跳过；`mcp_config_block` 改查 `tool_names_in` 中 `mcp__`；`_has_git_tool_call` 同步识别 Anthropic `tool_use` 块。
  - **P1-3**：修复 `prepare_anthropic` `context_extras` 倒序（改 `reversed(context_extras)` 且 `kb` 后置 prepend，与 OpenAI 端顺序一致）；双端 `prepare()` / `prepare_anthropic()` 均在合并工具模式且未显式传 `x-ide-tools` 时自动补齐 `advisor`。
  - **P1-4**：`design_tokens.txt` 限定为 Tailwind 分支两层词汇表，业务代码仅消费语义 token。
  - **P1-5**：`audio/SKILL.md` 与 `animation/SKILL.md` 去掉不存在的 `lookup(source="music"|"sfx")` 并同步 `skill_snapshot.json` 哈希；`design_research_prompt.txt` 与 `product/app/src/main.js` 修正 `browser design` → `design(action="study", url=...)` 及 `read` → `read_file`，更新 `prompt-coverage.test.mjs` 哈希。
  - **P2-3 / P2-4**：`mcp_config_block` 优先读 `__openlumind` / `description` 再回退 `__michael`；`system_invariants.txt` 消除代词歧义并精简句长确保 focused UI 预算 `< 13,800` tokens。
  - **契约与测试隔离修复**：`test_cross_layer_contracts.py` 更新 `guard_user_chrome_with_pid(&method, &params`；`test_assemble_keys.py` 隔离 `context_policy.data_root` 防止主机 `~/.lumind/mcp.json` 污染离线测试；编译 `product/scripts/prompt_v3_oracle` release。
- 七项联合门禁实测全绿（`51767675`）：
  1. `bash product/scripts/prepare_dist.sh --check`：exit 0
  2. `cd product/app && npm test`：**4138 tests / 4136 pass / 0 fail / 2 skipped**（注：前序并发跑 6 重型任务时 `project-hints-probe-in-parallel.test.mjs` 曾偶发抖动 82ms，单跑 12.62ms 通过，串行全量复跑 0 fail）
  3. `cd product/app/src-tauri && cargo test --locked --lib`：**957 passed / 0 failed / 22 ignored**
  4. `cargo test --manifest-path product/app/automation-framework/Cargo.toml`：**95 passed / 0 failed / 13 ignored**（doc-test 1 passed）
  5. `cd product/server && cargo test --locked`：**1171 passed / 0 failed / 2 ignored**
  6. `test_brain.py`：**270/270 passed**
  7. `bash product/recon/run_offline.sh`：**126 files / 1002 Python + 19 Node = 1021/1021 ALL GREEN**（含 `test_teach_overlay.py` 4/4、`test_rust_oracle_parity.py` 1/1、`test_skills.py` 4/4）
- 交付状态：仅在本地 `feat/skills-delivery-bundle` 提交；未重装、未 `git push`；`dev` (`7a0caad`) 与 `main` (`6dc2a70`) 冻结未动。

## 2026-12-15 晚 · `feat/skills-delivery-bundle` `d0879bcf` 覆盖安装与真机冒烟

- **构建来源**：`feat/skills-delivery-bundle` @ `d0879bcf`（代码基线 `51767675`）；`dev` (`7a0caad1`) 与 `main` (`6dc2a70e`) 冻结未动，未执行 `git push`。
- **构建 / 安装 / 校验**：
  - `bash product/scripts/install_app.sh build`：`exit 0`，耗时 `419s`（6m59s）；`test_bundled_host` `3/3 passed`。
  - `bash product/scripts/install_app.sh install`：`exit 0`，耗时 `3s`；旧备份 `OpenLumind.app.bak-20261215-104653` 已由清理脚本回收，新回滚点 `OpenLumind.app.bak-20261215-205744`。
  - `bash product/scripts/install_app.sh verify`：`exit 0`，耗时 `0s`；bundle `ai.openlumind` v`1.2.0`，签名 `Lumind Local Signing`。
- **产物 SHA256 与资源校验**：
  - 旧 `lumind-ide`：`011ea9ef0306be806d5076360fc3f6de0dce83cd5ae0eb185fd9ff65fac120a7` → 新 `lumind-ide`：`83395985a6393b969a5ce3767da976af9f755a5c04b82660c029d883222a2b37`（`83395985…`）。
  - 旧 `openlumind-brain`：`aec917719d4ee97005c8f344a61ca50c53edcbc6489556454f25c41ff75c4bc2` → 新 `openlumind-brain`：`c3d92e081014c924a73aa8156b5b992cb7a16f1e2cbe0a7090062af31a07c13e`（`c3d92e08…`）。
  - `--check-resources`：`1624` files / `116` bundled_skills / `92` tools（`tools_legacy_v3: 144`、`tools_v2: 142`）/ `2046` knowledge_chunks / `resource_version` `0e2b1f9abdb86be3f570e7c879eaccfb60dc40c991118a6b8f5a964af48c536c`。
  - `lumind-ide` 符号/字面量核验：命中 `local_concurrency_qa`、`browser_resolve_ref`、`browser_console`、`browser_network`、`browser_emulate`、`browser_init_script`、`browser_route`、`browser_downloads`、`browser_check`、`browser_peek`、`mobile_sim_screenshot`、`COMPUTER_CHROME_GUARD`、`HID_UNSUPPORTED`、`AX_UNAVAILABLE`、`teach-overlay`。
- **真机冒烟**：
  - `open -a ~/Applications/OpenLumind.app` 后约 2s `/health` 就绪：HTTP 200，`status: ok`、`managed: true`、`runtime_protocol: 1`、`tools: 92`、`tools_legacy_v3: 144`、`knowledge_chunks: 2046`、`version: 0dc6858f668a08c5`、`pid: 17025`。
  - 无令牌 `GET http://127.0.0.1:8787/api/custom-models` → HTTP 401 `{"error": "local_runtime_unauthorized"}`。
  - `~/.openlumind/custom-models.json` 安装前后均不存在（未改动）。
  - `crash.log`（195 行 / 4931 B，mtime `2026-12-15 19:42:07`）与 `crash-events.jsonl`（117 行 / 8271 B）零新增。
  - AppleScript 正常退出（约 2s），确认无残留 `lumind-ide` / `openlumind-brain` 进程，`:8787` 端口已释放。
- **轻量复核**：
  - `OPENLUMIND_E2E_BRAIN=~/Applications/OpenLumind.app/Contents/MacOS/openlumind-brain product/local_brain_gateway/.venv/bin/python product/recon/agent_runtime/test_runtime.py`：`7/7 passed`（轻量冒烟未跑耗时 ~9 分钟的 `OPENLUMIND_CHAT_E2E=1`）。

## 2026-12-16 第二轮 UI 整改 · 已提交、重建并覆盖安装

- 提交：`9fafacf6 feat(ui): 第二轮界面整改——中性材质、分层阅读、系统设置与 Solar 图标`，随后 `c14ea5aa docs(status)` 同步状态。仅在 `feat/skills-delivery-bundle`，未推送、未合并。
- 构建：`bash product/scripts/install_app.sh build` 退出 0（约 5 分钟，含前端 `dist` 重建），`prepare_dist.sh --check` 退出 0。
- 覆盖安装：`bash product/scripts/install_app.sh install` 输出 `[install_app] ok`；回滚点 `OpenLumind.app.bak-20261216-081141`。
- 已装：`lumind-ide` sha256 `eedb475c4e181f797a9d83d12720ea66383239b96d0d4a920679d1b32689f222`，`openlumind-brain` sha256 `1257588d86c5ee78165d8d71521b62be84cdc9b38d0815a96aaf48346b86cdec`；二进制内已含 `ol-icons.js`。
- 未做：原生窗口真机交互验收与 Agent 完整流程验收。

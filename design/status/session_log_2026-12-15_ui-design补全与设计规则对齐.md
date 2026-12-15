# 2026-12-15 ui-design 补全与设计提示词对齐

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

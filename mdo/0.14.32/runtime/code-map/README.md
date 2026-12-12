# code-map 三件套（MDO 0.14.32）

原样提取自 `~/.mrdayone/bin/`：

- `code-map.mjs`（53,549 B）：解析/查找/自检 `docs/code-map/*.md`，`--check`/`--report`。
- `code-map-init.mjs`（18,472 B）：`--init` 生成项目骨架并挂 `.claude/settings.json`；`--auto-init` 落私有地图。
- `code-map-hook.mjs`（27,304 B）：五个事件（PostToolUse/PreToolUse/Stop/落地检查/SessionStart/UserPromptSubmit）把相关地图块送进上下文。

依赖：仅 Node 内置模块。路径/品牌需从 `~/.mrdayone` 改为 `~/.openlumind`，`Mr. Day One` 改为 OpenLumind。

## OL 现状

`product/tools/code-map/engine.mjs` + `cli.mjs` 是本地简化实现；`bundled_skills/code-map/scripts/` 只有 `engine.mjs`/`cli.mjs`，没有三件套和 hook 接线。

## 落点

- 把三件套放进 `product/local_brain_gateway/bundled_skills/code-map/scripts/`，路径/品牌替换。
- `SKILL.md` 改为以 `code-map.mjs` 为入口，`cli.mjs`/`engine.mjs` 保留兼容。
- hook 接线要映射到 OL 的工具事件（PostToolUse/PreToolUse/Stop/SessionStart/UserPromptSubmit），不能直接假设 `.claude/settings.json` 存在。

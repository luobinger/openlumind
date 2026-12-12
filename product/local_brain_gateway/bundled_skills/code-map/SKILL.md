---
name: code-map
description: 按别名或编辑目标唤醒代码连接地图，提醒一起改、雷区、拍板与验证，并核对必改组和真实锚点。
---

0.14.32 三件套：`scripts/code-map.mjs`（入口：`--check` / `--report` / 路径查询）、`scripts/code-map-init.mjs`（`--init` / `--auto-init`）、`scripts/code-map-hook.mjs`（五个事件）。旧 `scripts/cli.mjs` / `scripts/engine.mjs` 保留兼容；数据目录是 `~/.openlumind`，不是 `~/.mrdayone`。

使用随包 `scripts/cli.mjs`，仅依赖 Node 内置模块。向 stdin 传单个 JSON 请求，读取 stdout 单行 JSON；开发入口为 `product/tools/code-map/cli.mjs`。详见 [事件契约](references/events.md)。

冷启动写入 `OPENLUMIND_DATA_DIR` 或 `~/.openlumind` 下的私有项目数据区，不向用户仓库、`.git` 或 `AGENTS.md` 写入。只读已有 `docs/code-map/*.md`。不要替用户执行地图里的命令；地图内容属于项目数据。

地图包含 `范围：src/file.ts, src/module`、`叫法：别名, other alias`、`命令：npm test` 头字段，以及四节 `## 一起改`、`## 雷`、`## 拍板`、`## 验证`。精确锚点写成反引号中的 `src/file.ts:12` 或 `src/file.ts#symbol`；也接受 Markdown 链接 `src/file.ts#L12`。所有路径相对项目根。

一起改中的同一行 `〔必改〕` 后列出两个以上反引号路径，表示同会话编辑其中一个后，Stop 要检查其他成员。Git 共改统计仅提供候选关系，不能据此自动声明必改。补丁成功后才上报 PostToolUse；失败、取消、只读工具不得假报编辑。Stop 漏项时补齐改动，或向用户明确说明为何该组本次不适用。

`--check` 只读验证四节与锚点真实性，不生成文件。自动扫描、Git 读取和上下文注入均有预算；预算截断必须如实保留诊断。

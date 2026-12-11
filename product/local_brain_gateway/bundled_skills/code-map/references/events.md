# Code Map 事件契约

请求：`{root, sessionId, event, dataRoot?, prompt?, targets?, tool?, success?, command?, limits?, git?}`。

- `root` 是可信宿主提供的绝对项目目录，`sessionId` 是稳定会话 ID，不从模型正文推测。
- `dataRoot` 覆盖 `OPENLUMIND_DATA_DIR`，再回退 `~/.openlumind`。测试必须传临时根；禁止位于项目内或经符号链接写入。
- `targets` 为相对项目根的精确路径数组，最多 100 项，不使用文件名猜测。
- `SessionStart` 冷启动；压缩后再次调用只清理注入去重，保留会话已改记录。
- `UserPromptSubmit` 用 `prompt` 按叫法唤醒，英文别名遵守词边界。
- `PreToolUse` 按 `targets` 注入地图；危险 `command` 仅提醒雷区，不执行。
- `PostToolUse` 仅 `success:true` 才记账 targets；宿主必须确保它们来自真实成功的写工具。
- `Stop` 返回本会话 `〔必改〕` 组的遗漏路径。
- `Check` 或 CLI `--check` 只读核验地图，不冷启动、不记账。

输出：`{ok, context, diagnostics, missing, mapDir, activityPath, budget}`。`diagnostics` 项使用 `code/message`，可有 `severity/paths/map/path/line/symbol`。CLI 退出码 0 正常、2 必改遗漏或核验失败、1 输入/执行错误。异常也返回单行 JSON，不吞错。

私有文件：`<dataRoot>/projects/<root SHA256前24位>/code-map/*.md`；同目录 `activity.jsonl`（最多 200 事件，不保存 prompt/command 原文）；`sessions/<session SHA256>.json`。同项目事件以目录锁串行化，2 秒无法获取则显式失败。地图每目录最多 32 份、每份最多 128 KiB，默认扫描 1000 文件/10000 条目，源文件 128 KiB 上限，注入 6000 字符（硬上限 12000）。

Git 共改最多读 80 次提交、2 秒、512 KiB 输出，关闭 fsmonitor/hooks/pager/外部 diff/textconv/signature/credential/外部协议；不 checkout、fetch 或执行仓库命令。非仓库和预算耗尽用 `budget.git=unavailable` 表达。Windows 暂不扫描 Git 共改，其他能力可用。

网关/原生事件接线与安装资源构建由集成层完成；CLI 可独立执行。随包主副本在技能 scripts 目录，开发 tools 目录仅转发，避免安装时遗漏产品目录外文件。

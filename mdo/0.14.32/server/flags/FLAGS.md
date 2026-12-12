# `/api/ide-prompts` 服务端开关（0.14.32，2026-12-12）

原始值：`flags/ide-prompts-flags.json`（`prompts:{}`、`tools:[]`、`version: ed43bb505a8e6144`）。
这些是**服务端功能门**，不是用户设置；OL 不应无条件照搬，只用于判断“服务端当前认为哪些能力可用”。

| Flag | 服务端值 | 含义 | OL 落点 | 判定 |
|---|---|---|---|---|
| `answer_check` | `models:["*"]`, `modes:["chat","plan","agent"]` | 全模型/全模式的答案核对 | `truth_core.txt`、`answer_professional.txt`、`brain.py` | OL 已有真值纪律；需确认是否有独立“答案核对”钩子 |
| `auto_review` | `true` | 自动评审 | `reviewer.txt`、`run_subagent(role="reviewer")` | OL 已有 reviewer，需确认自动触发 |
| `dashboard` | `true` | 看板/仪表盘 | `visualize`、`design` 工具、前端预览 | 前端/工具层，按需 |
| `design_canvas` | `true` | 设计画布 | `design` 工具、`design_*.txt` | OL 有设计模块，需确认画布入口 |
| `doc_translate` | `true` | 文档翻译 | `docs` 技能、`docx/pdf` | 按需 |
| `docs` | `true` | 文档能力 | `docs` 技能、`office_*` | OL 有 office 技能 |
| `driver_skill` | `true` | 测试/调试驱动技能 | `test_flow`、`automation`、`driver` 类技能 | 未检出同名开关，需核 |
| `harmonyos` | `true` | HarmonyOS 支持 | 技能/工具面 | 未检出同名开关，按需 |
| `idle_tool_result_clearing` | `clear_at_least_tokens:20000`, `idle_minutes:65`, `keep_tool_uses:5`, `min_clearable:20`, 12 个模型族 | 空闲工具结果清理 | `context_policy.py`、`brain.py` | OL 有上下文策略，需核阈值 |
| `miniprogram` | `true` | 小程序 | `scaffold`/技能 | 未检出同名开关，按需 |
| `task_acceptance` | `true` | 任务验收 | `task_*` 工具、`reviewer`/`verifier` | 未检出同名开关，需核 |
| `tasks` | `true` | 任务清单 | `task_create/get/update/list` | OL 已有工具 |
| `turn_scope` | `true` | 轮次范围 | `brain.py` turn scope、`context_policy.py` | 未检出同名开关，需核 |
| `video_edit` | `true` | 视频编辑 | `animation` 技能 | OL 有 animation，需核视频编辑入口 |
| `vuln_skills` | `true` | 漏洞/安全技能 | `cyber-defense`、`security-review` | OL 已有技能，需确认 REA 门 |
| `wechat_article` | `true` | 公众号文章 | 写作/发布技能 | 未检出同名开关，按需 |
| `xiaohongshu` | `true` | 小红书 | 写作/发布技能 | 未检出同名开关，按需 |

## 使用建议

1. 这些 flag 在 OL 里对应的是**能力门**，不是提示词正文。不要为了“对齐”把所有 flag 默认打开；OL 的默认值应以本机安全边界为准。
2. 优先核对 `answer_check`、`idle_tool_result_clearing`、`task_acceptance`、`turn_scope` 四个会改变运行时行为的门。
3. 商业/平台类（`wechat_article`、`xiaohongshu`、`miniprogram`、`harmonyos`）按用户需求开启，不作为单机默认能力。
4. `version` 只作证据，不写进 OL 运行时。

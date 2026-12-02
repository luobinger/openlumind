# 技能清单注入每次请求（2026-12-02）

## 审核结论

先审了"每次请求提示词和技能清单是否正常完整加载"，两部分的结论不同。

提示词是正常完整的。正式包用的 v3 图加载成功，四个模式（chat/plan/explorer/reviewer）都在，144 个工具目录读到。每次 `/v1/chat/completions` 都走 `brain.prepare` 重新装配，不是启动时读一次缓存住。实测 system prompt：agent 12.5k 字符/144 工具，plan 19.9k/97，chat 12.6k/14，design 45.5k（设计蓝本按需从知识库注入）。

技能清单有真实缺口。71 个内置技能能从 `bundled_skills/` 扫出、`/api/skills` 也完整返回，但 `brain.py` 全文不引用 `local_skills`，装配时没有任何一步把技能目录写进 system prompt。`read_skill` 在 144 个工具里，它的描述写着 "The system prompt lists skills as name: description; read the one that matches the task"——工具承诺了清单在 system prompt，装配从没兑现。模型手里有工具却不知道能读哪个技能，只能猜名字。前端那条路也补不上：dist 里搜不到 `/api/skills`，字符串表里也没有，`/api/ide/assemble` 走的还是同一个 `brain.prepare`。

## 改了什么

`brain.py` 新增 `skills_catalog_block()`：读 `local_skills.list_skills()`，压成 `name: description` 每行一条，描述截到 160 字符，保留全部技能名。空目录返回 None，符合"没有配置内容时一个字节都不占"的约定。清单在装配时按当前目录生成，用户删技能即消失，不改代码不重启。

接入三条装配路径：`prepare` 的主装配（`extra` 里，经 `build_system`/`build_system_v3`）、`prepare` 的 subagent 早返回（persona 后追加）、`prepare_anthropic` 的 subagent 与主装配。context-only 早返回不注入——那条路径明确要求不扩展成工具或技能查找。

`test_brain.py` 加第 6b 段，六条断言钉"清单能到达请求"而不是"代码怎么写的"：目录块生成、agent system 含清单、列出全部已安装技能名、anthropic system 含清单、空目录不生成块、空目录时 system 不占字节。

## 怎么验的

| 检查 | 实测 |
|---|---|
| `test_brain.py` | 48 passed, 1 failed（那个 FAIL 见下） |
| 变异验证：把 `skills_catalog_block` 压成 `return None` | 44 passed, 5 failed，四条关键断言全红；恢复后回到 48 passed |
| 原版两文件对照（`git show HEAD:`） | 42 passed, 1 failed，证明那个 FAIL 是预先存在的 |
| 全量离线守卫 `run_offline.sh` | 93 文件 / 433 python 断言 / node 19 / combined 452，ALL GREEN |
| 正式包冻结侧车走真实 `/api/ide/assemble` | `catalogue=True`，抽查 5/5 技能名命中，system 21979 字符 |
| 冻结策略 | `freezer=build`，重新冻结，非复用缓存 |
| 安装目录侧车再验 | 同一结果：catalogue=True，5/5，system 21979 字符 |
| 应用启动 | 从 `~/Applications/OpenLumind.app` 起，进程 49674，`/health` `managed:true`、`status:ok` |

注入前后 system 字符数：agent 12495 → 21979（+9484）。71 个技能全在，描述各截 160 字符。

## 一个预先存在的测试口径问题

原版 `test_brain.py` 第 8 节有一条 `注入 design 模块(design_core/tokens)`，用原版 brain.py 跑也是 FAIL（原版 42 passed / 1 failed）。原因是这条断言按 v2 的 design 模块写，而当前默认走 `OPENLUMIND_PROMPT_GRAPH=v3`，v3 图只有 chat/plan/explorer/reviewer 四个模式，没有 design 模式，走 fallback。这不是本轮引入，也没有在本轮改动范围内，留作后续单独处理。

## 安装位置

`install_app.sh install` 装到了 `~/Applications/OpenLumind.app`（michael-ide sha256 `adf8e9d9…`）。`/Applications/OpenLumind.app` 是上一轮手动放的旧包（sha256 `0f0b64d2…`），不含这次的技能清单修复。本轮从 `~/Applications` 启动并验收。

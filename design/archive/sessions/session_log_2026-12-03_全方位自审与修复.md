# 2026-12-03 全方位自审与修复

## 结论

对 OpenLumind 做了一次面向自身的缺陷审查，然后逐条修掉。审计开始时 `npm test` 是
**3965 条 16 红**，收尾时 3965 条全绿；离线 recon 428 条 ALL GREEN；`prepare_dist.sh --check`
OK；`cargo check` 通过；`test_brain.py` 49/49；`test_resources.py` 用真实冻结二进制跑通。

审计口径是「文档说它是什么」和「代码实际做什么」分开验。这一轮最重要的一条结论来自别的地方：
**文档描述的注入内容不能当证据，只有源码算**。设计文档 `04` 写着技能描述「截到 160 字符」，
`brain.py` 里是 `_SKILL_DESC_CHARS = 400`。实测下发确实按 400 走，且 `local_skills.py:parse_skill`
里另有独立的 `[:400]`——所以这个值只能往下调不能往上调，改 800 改 1200 输出还是 400。

## 修掉的问题

前四条是产品缺陷，不是测试过期。

**`/health` 报的工具数和实际下发的不是一张表。** `health()` 把数字写死，对应的是 v2 的 142 条；
开 v3 时实际下发 144 条（v3 独有 `load_guide` / `office_read` / `office_write` / `office_edit`，
v2 独有 `decode_qr` / `tor_request`）。这份文档把 `health.tools` 当资源口径的验收依据，于是它
一直在给错数。改为 `brain.active_tool_catalog()`，和 `prepare()` 选表用同一个表达式。真启动网关验过：
v3 返 144，`OPENLUMIND_PROMPT_GRAPH=v2` 返 142。

**上下文预算在三个协议上有计量缺口，而且折完仍超预算还继续转发。** Responses 的 `input`
完全不计量（实测 93 万字符原样放行）；Anthropic 的 `system` 和 `input_schema` 也没算。
`enforce_context_budget` 折叠后仍超预算时静默放行，等于预算不存在。改成按 wire 分别计量，
新增 `_anthropic_system_tokens` / `_anthropic_tools_tokens` / `_responses_input_tokens`；
折到极限仍超过 `_CONTEXT_HARD_MULTIPLE`（1.5 倍）预算就抛 `ValueError`，三条 `/v1/*` 入口转
`HTTPException(413)`。四条实测：超大的 messages / input / system 分别被拒，正常请求通过。

**技能库读写不是同一个目录。** 网关读 `~/Library/Application Support/ai.openlumind/custom-skills`，
Rust 的 `save_skill` 写 `~/.openlumind/skills`（`mcp.rs` 的 `skills_root()` = `app_dir()/skills`，
`APP_DIR_NAME` 是 `.openlumind`）。本机实测前者从来不存在，后者存在且为空。后果是
`save_skill` 写成功、下一轮清单里永远不出现，表现成「装完不能用」且无任何报错。
修的时候先只改了 `local_skills.py`，随后发现 `frozen_entry.py`、`run_local.sh`、Dockerfile
各自设 `OPENLUMIND_SKILLS_DIR`——只改读取端等于让随包网关仍然读旧目录，源码层修复根本没上线。
最终：`frozen_entry.py` 指向 `~/.openlumind/skills`，`local_skills.py` 尊重显式覆盖并有旧路径只读回退。

**`tool-catalog.js` 里三处 `.mrdayone` 残留。** 改名漏项，`sync-tools-json --check` 报 3 处 drift。
改后 `in sync`、drift 0。

提示词与文档两处：

- `writing.txt` 补回两条被 `3bec769` 从英文长版重写时丢掉的内容：不写标题式注释、新文件没有
  既有风格可循。守卫改成断言中文现文（原来断言的是英文原句），两次变异验证均变红。
- `design/02` 第 4 节残留的「当前正式 build 不再走这条链，前端由 `source-release` 编出」与
  同篇开头、`10`、`install_app.sh` 的实际行为都相反，改成「这就是当前正式 build 走的那条链」；
  `design/04` 的 160 改成 400 并注明来源常量。

## 测试侧判定

12 条红里逐条分了性质，没有一条是靠放宽断言消掉的：

- 四条是测试期望值停在旧目录名（`.mrdayone` → `.openlumind`），改测试。
- 两处夹具本身坏了：正则只抓两个目录常量，而源码已有三个（`_STATE_DIR` / `_LEGACY_STATE_DIR`
  / `_LEGACY_STATE_DIR_2`），`_stateRels` 一调就 `ReferenceError`——在任何断言之前就炸。
- `_memoryBlocks` 新增了 `_globalMemoryIndexBlock` 依赖，夹具补注入空串。
- 三个死副本哈希（`agent` / `agent_lite` / `worker_system`）是 `3bec769` 的刻意品牌同步，更新哈希。
  更新前核对了全部 13 个死副本，只有这三个变了，没有一条是有意修复被写进死副本。
- `memory` 进 core 是产品变更（`3bec769` 提交信息明写），改测试期望值。
- `gateway compression makes the local LLM compaction stand down` 是行为变更而非测试过期。
  原来的断言要求「网关接管就整条 return」，而那条路径在 100 万档模型上从未收缩：实测一个
  59 分钟会话堆到 46.7 万 token、280 次请求共 102M 输入，一半是每轮全量重传。新语义是
  「安全线以下让位、超过安全线客户端兜底」，断言重写为守住这两半。

新增和改写的三处守卫都做了变异验证：把要防的 bug 放回去确认变红，再还原。

## 未决

`_CONTEXT_HARD_MULTIPLE = 1.5` 是本次新定的阈值，没有实测数据支撑。它决定折完还剩多少 token
时开始拒绝转发。真实会话里跑一段时间才能校准；若正常请求被 413 挡住，该调的是它，不是预算本身。

## 影响面

15 个文件：产品代码 5（`gateway.py`、`brain.py`、`local_skills.py`、`frozen_entry.py`、
`tool-catalog.js`）、提示词 1（`writing.txt`）、文档 2（`02`、`04`）、测试 7。

未重建安装包，未覆盖 `~/Applications/OpenLumind.app`；上述结论全部是源码与离线验证，
**不代表已装应用已修复**。分支 `feat/local-client-runtime`，不合并 `main`。

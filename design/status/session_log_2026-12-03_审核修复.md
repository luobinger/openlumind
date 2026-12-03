# 2026-12-03 全面审核与修复（`fix/audit-findings`）

> 对应本轮全面审核报告（F-01…F-09）之后的一轮修复。
> 工作区：`/Users/luobinger/projects/10.openlumind-audit-fixes`，分支 `fix/audit-findings`，
> 基线 `acbad54`。所有改动先在 worktree 内验证；随后按用户要求重新打包并覆盖安装，
> 已做真窗口回归（见文末），未推送远端。

## 修复项与验证

| 编号 | 修复 | 对抗性验证 |
|---|---|---|
| F-01 | `cleanup.rs` 的保护判断从子串匹配改为路径组件精确匹配；`ai.openlumind` 缓存不再被误保护 | 恢复旧子串逻辑后 5 条 cleanup 测试转红，恢复后全绿 |
| F-03 | 删除「少于 3 条消息就跳过」的预算早返回；`_message_tokens` 计入 `tool_calls` / `tool_use` / `function_call` 参数 | 1 条、2 条消息的 500 万字符请求均被 413 拒绝；短请求不误拒 |
| F-04 | 新增 `prepare_responses()`：原生 `input` 与 OpenAI `messages` 分别归一，工具保持扁平；`/v1/responses` 不再落到只认 `messages` 的 `prepare()` | 输出无多余 `messages`、`instructions` 保留、工具全部扁平、function call/output 往返不丢 |
| F-02 | 技能正文回退改为 `release/frontend/patch_skill_fallback.py` 精确锚点补丁，`ol_bootstrap.js` 提供 `__OPENLUMIND_READ_SKILL__`；不写在不参与构建的 `app/src` | 补丁对 dist 做 apply/--check；锚点缺失或基线漂移时构建失败；bootstrap 行为测试断言 URL 与运行时令牌 |
| F-05 | `prepare_anthropic()` 在 v3 开启时使用 v3 工具表与 `build_system_v3`，`OPENLUMIND_PROMPT_GRAPH=v2` 仍可回退 | 把工具表改回 v2 后 v3 断言转红；恢复后 65/65 |
| F-06 | 新增 `data_permissions`：AppData 启动时 0700、顶层文件 0600（保留执行位）、`sink/` 与 `stream-drafts/` 再落一层；会话库 WAL/SHM 连接后收紧；网关 sink 以 0600 创建 | 目录 0755 / 文件 0644 / 符号链接逃逸三种变异分别转红；符号链接目标不被改权限 |
| F-07 | `product/server/bt.txt` 与 `deploy_key.pub` 移入 `product/reference/security-ioc/`（`.ioc` 后缀 + 禁止执行说明）；新增产品树卫生守卫 | 把 IOC 原文复制回 `product/server/bt.txt` 后卫生测试转红 |
| F-08 | `is_our_gateway()` 改用 `url::Url` 比较 scheme/host/port/path | 带 `127.0.0.1:8787` 查询串的伪造 URL、子域伪装、userinfo 伪装均判定为否 |
| F-09 | CI 新增 `desktop-tests`（`npm test` + 工具目录 drift）与 `rust-tests`（`cargo test --locked --lib` + `cargo check`）；打包 workflow `needs` 这组门禁 | YAML 解析通过；本地等价命令全绿 |

## 低优先级项

- 模型弹窗移除无法保存的 `gemini` 协议选项。
- `run_local.sh` 的技能目录改为 `~/.openlumind/skills`，与 `frozen_entry.py`、Rust `skills_root()` 一致。
- `/api/{path}` 未知路径从「200 + 空对象」改为 404 + `unhandled:true` 并记录日志。
- `install_and_clean.sh` 去掉写死的仓库路径，旧备份清理改为 `--clean-backups` 显式授权；两个清理脚本纳入版本控制。
- updater 端点由不可解析的 `https://openlumind.local/update` 改为空列表：本地自托管包没有更新服务，启动时不再做一次必然失败的 DNS 请求。
- `local_skills.py` 过期注释同步。

## 当前验证结果（worktree 内）

- `npm test`：3967 条，3966 通过，1 跳过，0 失败。
- `product/recon/run_offline.sh`：95 文件 / 413 Python 断言 / 19 node / 432，ALL GREEN（本机需对 `127.0.0.1` 绕过代理）。
- `cargo test --offline --lib`：681 通过，19 忽略，0 失败。
- `cargo check --offline`：通过（仍有既有 warning）。
- `prepare_dist.sh --check`：OK；`sync-tools-json.mjs --check`：drift 0。
- `product/recon/hygiene/test_repo_hygiene.py`、`recon/localapi2/test_local_api_shapes.py` 均通过。

## 未完成 / 边界

- 已装 `~/Applications/OpenLumind.app` 已更新为 `e3ae7e2e…`，包含本轮全部修复；真窗口回归已完成，见下节。
- 运行时令牌仍会被上游前端写进 `settings.json` 的 `ai-config`；目录 0700 + 文件 0600 已阻止同机其他用户读取，但彻底停止持久化需要改上游前端或重建基线，留待下一轮。
- F-04 / F-05 的验证是协议形状与本地函数级测试，没有用真实 xAI / Anthropic 密钥发起付费调用。
- F-10 的 55 条编译 warning 与死代码未清理。

## 重新打包、安装与真窗口回归

构建签名包并覆盖安装 `~/Applications/OpenLumind.app`，旧包备份为
`OpenLumind.app.bak-20261203-191959`。

- 首次构建只有 1514 文件 / 2036 知识块：`.gitignore` 的 `secrets*` 把
  `mrdayone/secrets.en.md`、`secrets.zh.md` 排除在版本控制外，worktree 缺这两篇，打包资源
  对不上。加精确例外并提交（`9df8126`）后重建，恢复 1516 文件 / 2046 块。这也说明此前
  「main 树能构建」依赖了未入库文件，clean checkout 并不可复现。
- 产物：`product/app/target/release/bundle/dmg/OpenLumind_1.0.0_aarch64.dmg`，64 MB，
  sha256 前缀 `435339bba6859b4c6cc1…`。已装 `michael-ide` sha256
  `e3ae7e2e6934003b113513ebc914bb9c0e4c1abaaf7db001d2a4c457089286b4`。

装机后五步回归：

1. 启动：`/health` 返回 `managed:true`、`runtime_protocol:1`、`tools:144`、
   `knowledge_chunks:2046`；AppData 目录 `drwx------`，settings / session / conversations /
   WAL / SHM / request-ledger / memory 均 `-rw-------`，`sink/`、`stream-drafts/` 为 0700，
   新增 JSONL 为 0600。
2. 对话：「用一句话说明什么是齿轮」5.9 s 返回，usage 77.0k / 41。
3. 技能正文（F-02）：「请读取 docx 技能」显示「读取技能 docx 8298 字」，回答 Word 文档
   能力；证明 `patch_skill_fallback.py` 的补丁进了真实出货包。
4. 搜索出网：「搜索今天上海天气并给来源链接」抓取 `weather.com.cn` 4.7 KB，引用
   weather.com.cn 与 Open-Meteo 链接，25 s，usage 172.5k / 526。
5. 模型配置与退出：协议选项只剩 OpenAI 兼容 / Anthropic 协议 / xAI Responses；输入
   `http://127.0.0.1:8787/v1` 被拒并显示完整错误，`custom-models.json` 仍为 5 条；菜单退出后
   无 `michael-ide` / `openlumind-brain` 进程，8787 无监听。

仍未覆盖：真实 xAI / Anthropic 付费调用；运行时令牌仍写入 0600 的 `settings.json`；
F-10 编译 warning。未推送远端，未合入 `main`。

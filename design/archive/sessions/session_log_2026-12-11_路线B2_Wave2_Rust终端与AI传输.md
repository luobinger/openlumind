---
status: active
verified_at: 2026-12-11
source_of_truth:
  - ../../product/app/src-tauri/src/tasks.rs
  - ../../product/app/src-tauri/src/terminal.rs
  - ../../product/app/src-tauri/src/ai.rs
  - ../../product/app/src-tauri/src/secret_vault.rs
---

# 路线 B · Phase B2-Wave 2：Rust 终端与 AI 传输

基线为 `origin/dev` `a7e4070d8af04abdbe8f86fa9e0a7ee2d953c112`。接手时 worktree 干净，HEAD 是已发布到 origin/main 的快照，与 dev 的 tree 相同；按当轮授权 reset 到指定 dev 提交。逆向资料只读核对域 C、D、A4，未写入主仓库。

## 实现与接线

| 范围 | Rust 行为 |
| --- | --- |
| C1 | `task_run_capture` 的真实入口使用 6 槽 semaphore；permit 随 blocking worker 存活，调用方取消不会提前释放在跑命令的槽位。`cwd` 经 `files::require_inside_workspace` 解析、敏感路径及 symlink 校验，不改变进程 cwd；PTY 两个创建入口复用校验，仍保留原沙箱和权限链。每次创建使用新 id，不按 label 复用终端。 |
| C2 | 新增 `output_spool.rs`：单流超过 2 MiB 或 30,000 行，受控随机临时目录 0700、文件 0600 保存完整字节；预览保留头尾。stdout 与 stderr 各自未超限、合计超 2 MiB 时也完整落盘。`TaskRunResult.spoolPaths` 和 stderr 中的路径供分段读取；PTY reader 接线落盘并通过 Data 事件通知路径，可经 `term_output_spool` 查询。磁盘写入或管道读取失败显式报错。 |
| A4 / C4 | `read`、裸 Python/py/Node/cat 等无 stdin 的命令设 8 秒上限；不把 `||` 误判为管道。任务退出或超时均回收进程组。登录环境/PATH 探测改为有预算的独立进程组，正常退出也清理持有输出管道的后台子进程；不再遗留 `.output()` 探测线程。大构建/安装调用已有 `disk_free`，低于 1 GiB 返回 LOW_DISK。补充外接卷 conda、miniforge、云 SDK、pyenv 等路径候选；保留 Windows 原有可执行文件解析。 |
| C3 | reqwest 启用 socks feature，支持 socks5/socks5h；明确校验配置、禁止连接失败后直连重试。AI 与 `http_request` 接受显式代理和可选系统代理跟随。macOS 读取 scutil，Linux 读取环境代理与 GNOME manual 设置；PAC 明确要求显式代理。受 SSRF 保护的域名请求通过 SOCKS5 本地 pinned DNS，保留验证 IP；不能保证 IP 的 HTTP CONNECT 域名代理明确拒绝。 |
| D1 | 新增 `local_models_discover` IPC，与原地理 `local_discovery` 分离。并发探测 11434、1234、8000、8080、1337；Ollama 读 /api/tags，其余读 /v1/models。连接预算 300ms、单探测总预算 700ms、响应上限 1 MiB，禁重定向与 ambient proxy；无服务返回空数组。返回 id/service/baseUrl。 |
| D2 / D3 | 直连自定义 OpenAI（customModelId）优先 Responses，404/405/501 或明确不支持时退回 chat；按完整 endpoint 缓存能力 1 小时、至多 256 项。鉴权失败和普通 400 不重放。网关仍走原有鉴权/结算入口。provider 对象透传，Responses/Anthropic 深度不再把 max/xhigh 折为 high；UI 的 max/xhigh 可覆盖兼容层折过的 reasoningEffort。 |
| D4 | 直连非本机、非平台网关的请求在 Rust 边界脱敏：HOME、路径、内网/回环/CGNAT IP、邮件及配置术语替换为 TERM/PII 编号；JSON 值和键都处理。还原表仅留在当前请求内存。跨 SSE 分片先合并正文/工具参数，JSON 参数还原后重新序列化；未知、残缺占位符或坏 JSON 不释放工具事件，拒绝进入写盘消费者。401/403/5xx 使用独立 RELAY 错误码，不采信中转正文里的“登录过期”。 |

## 并行轨接口

- `AiConfig` 新增 camelCase 字段：`provider`、`proxyUrl`、`followSystemProxy`、`relaySensitiveTerms`。`customModelId` 决定直连自定义 OpenAI 能力协商；本机网关的 BYO 转发仍由网关轨负责协议和脱敏。
- `http_request` 新增可选 `proxyUrl`、`followSystemProxy`。默认不跟随，防止 ambient proxy 绕过原 SSRF 边界。
- 新 IPC：`local_models_discover`、`term_output_spool`，均已在 `lib.rs` 注册。模型菜单注入、bash 工具 schema/cwd 透传及前端并发调度由并行轨消费。
- 远程直连脱敏请求在释放事件前先验证整轮响应，缓冲上限 16 MiB；这条路径的正文与工具事件会延后至整轮验证完成。平台网关和本机模型保留原流式路径。恢复失败明确报错；不静默输出未还原的工具参数。
- macOS/Linux 的系统代理解析已有实现；GNOME 之外的 Linux 桌面可用环境变量或显式 URL。Windows disk_free 仍受现有平台实现限制，跨平台运行态未作验证。

## 验证

- Rust：`cd product/app/src-tauri && cargo test --locked --lib`，基线 780 pass / 19 ignored；本轨新增 17 条，最终 797 pass / 0 fail / 19 ignored，无删除。覆盖真实捕获入口的大输出与混合流、独立 cwd、6 槽、8 秒 stdin、合成 .zshrc 子进程回收、SOCKS 握手与 pinned IP、死代理无直连、模型 mock、Responses 回退缓存、provider/max、错误分类、跨分片还原与拒绝释放未知工具事件。
- `cargo check --manifest-path product/app/src-tauri/Cargo.toml`：0 error，57 条库 warnings 与 2 条 manifest warnings；`cargo build --locked --lib` 成功。最终 Rust 测试运行 13.43 秒，check 1.56 秒，build 7.26 秒。检查缓存和日志放在本轨 `src-tauri/target`；当前 worktree 的 automation sidecar 已从源码重建，未绕过时效/鉴权守卫。
- 变异：故意停写 spool、关闭 Responses 优先、跳过占位符还原；五条对应测试按预期失败。全量变异同时暴露新 stdin 用例的 `||` 误判和既有源码守卫被前置测试模块提前截断，两者均已修复，恢复正确实现后全量重跑。
- 前端回归使用 `src-tauri/target/wave2-validation` 中的独立临时仓库副本，叠加本轨 Rust 源码并复制依赖；不向并行轨目录写入 node_modules/dist。`npm test` 为 4003 pass / 0 fail / 2 skipped。临时副本根目录声明 CommonJS，避免嵌套在 app 的 type=module 下改变原 release 脚本加载语义。
- 上述副本内 `prepare_dist.sh` apply 与 `--check` 均成功；首次遇到的 REA 模块加载失败由临时副本继承外层 type=module 导致，恢复原仓库默认 CommonJS 上下文后原文件原测试全部通过，未修改任何发布前端文件。
- 本日志中的门禁计数以最终保留的 `src-tauri/target/wave2-*.log` 为证据；这些缓存/日志及 sidecar 均不纳入 Git。

## 边界

仅提交 `product/app/src-tauri/**` 和本日志。未更新 current.json/HANDOFF，留给合入收尾统一处理。未执行 install、push，未提交 ignored 文件。真实 Ollama/LM Studio/vLLM/llama.cpp/Jan、系统代理切换、Windows/Linux 运行态及整机桌面 E2E 不计作已验证结果。

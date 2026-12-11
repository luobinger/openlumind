---
status: active
verified_at: 2026-12-11
source_of_truth: product/local_brain_gateway/brain.py
---

# 路线 B · Phase B2-Wave 2：网关自愈与模型生态

基线为 `origin/dev` `a7e4070d8af04abdbe8f86fa9e0a7ee2d953c112`。仅提交本轨源码与本日志；Rust、`current.json`、`HANDOFF.md` 留给并行轨与合入阶段。逆向资料仅只读参考。未推送、未安装应用。

## 实施

- A1：网关读取工具结果历史，识别同错两轮与空转三次；自动向标记 `advisor=true` 的独立规划模型请求只读二意见，任务缓存上限六次并去重。支持 `OPENLUMIND_WALL_AUTO_ADVISOR=0` 与请求 `wallAutoAdvisor=false`。未配置规划模型时明确报告不可用，不伪造二意见。工具目录增至 88，主线程可调用 `advisor`，子智能体与只读模式不挂载。排错指南通过 prompt graph 的 advisor 结果尾部触发。
- A2：发布前端和历史源码共享任务级快照钩子；按验证命令与 cwd 分开比较错误趋势，连续两次上升时用现有 CAS 写接口恢复最少报错快照。仅恢复该任务追踪的文件，并发修改保留并报冲突。100 文件、每文件 1 MiB 上限；新建文件尚无可恢复内容时保留并报告，避免自动删除。DevServer 崩溃与重启使旧验收证据失效。
- A3/A12：零测试、空构建、错端口、旧页面标记为无效验收，网关注入纠偏与长日志首错；核心指令补齐首句理解、配图、可点击主界面与三习惯，保留 RBA、安全门控和原字符预算。
- C1：`bash.cwd` 与六并发说明；契约、资源清单与工具数守卫同步到 88，不降低离线门槛。
- D1：网关并发探测本机 11434/1234/8000/8080/1337 的 `/v1/models`，禁止环境代理及跳转；模型表单自动发现并可直接添加，本地无密钥注册不依赖云登录。
- D2/D3：OpenAI Chat 入口优先转换为 Responses 请求，404/405/501 时退回 Chat；保留工具、思考档与供应商偏好。`max/xhigh` 保持原值，不因协议适配静默降档。OpenRouter `allow_fallbacks/data_collection/order`、规划顾问与 sub2api 分组倍率持久化；返回的分组倍率可展示选择，编辑一组不覆盖其它组。
- D4：污染检测同时覆盖非流式与跨 SSE 分片文本；在任何脏输出交给客户端前拦截，附纠偏重跑一次，仍污染则返回 `[relay-prompt-pollution]`。完整性检查会缓存单条回复，最大 16 MiB，因此首个流式片段延后到上游完整返回；代码围栏中的案例及 REDACTED_TERM/PII 占位符保留。

## 验证

以下为本次最终完整复跑结果，全部 0 失败。运行记录位于本 worktree 忽略目录 `product/app/target/wave2-checks/`；不提交构建产物或依赖链接。

- `prepare_dist.sh` apply 与 `--check`：通过。
- `npm test`：4011 通过 / 0 失败 / 1 跳过（4012 总数）；新增客户端场景 7/7。
- `run_offline.sh`：109 文件、679/679；门槛提高到至少 108 文件 / 667 断言。
- 网关 `test_brain.py`：138/138；`test_lc1.py`：10/10。现有虚拟环境未装 pytest，采用任务允许的这两个直接入口。
- 新增 Python 场景：12/12，包含实际 HTTP 路由、顾问上限、Responses 回退、污染重试、五端口及本地注册持久化，并在离线门禁内运行客户端回退测试。
- 构建：Vite 历史源码构建成功（8.28 秒），定向输出到忽略目录；Python 编译与 JS 语法检查通过，发布包仍来自 `prepare_dist.sh`。
- 浏览器：通过发布 dist 预览访问 OpenLumind，实际加载并检查本机发现、供应商偏好、默认禁收集、倍率及顾问控件；这是 Web 表单冒烟，非桌面壳或真实公网模型端到端验收。

## 合入提示

不修改 Rust IPC 与状态面板。Rust 轨合入时复核协议层 `max/xhigh` 的保留及 `bash.cwd`/并发六上限；本轨使用既有 `write_text_file_if_unchanged`。提交前移除临时 `.venv`/`node_modules` 符号链接。主仓库仅按任务授权只读参考，所有源码、构建与日志写在本 worktree。

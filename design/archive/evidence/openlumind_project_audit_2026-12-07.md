# OpenLumind 项目审核报告（2026-12-07）

- 范围：整个工作区，重点 `product/app/src-tauri`、`product/local_brain_gateway`、`product/release/frontend`、`product/recon` 与构建/发布脚本。
- 设定：这是 Mr. Day One 的单机版，也是其最原始源码；按本地自用评估，不按多租户或敌对主机评估。同用户其他进程在信任边界内，不作为缺陷前提。真正要防的是：模型输出、网页内容、第三方 MCP 返回的不可信内容诱使工具越界；密钥或会话数据外泄；门禁虚报通过骗过自己。严重度按“本地日常使用会不会碰到”排，而不是按对外产品的攻击面排。
- 方法：先跑项目自己的四套门禁与运行态/安装态检查，再按层静态审读，最后对每条可疑点在草稿目录做不改工作区的对照实验。实验脚本全部放在系统临时目录，未改动产品源码。

## 1. 实测结果（本轮实际执行）

| 检查 | 结果 |
|---|---|
| `cd product/app && npm test` | 3983 / 3983 通过，0 失败，52 秒 |
| `bash product/recon/run_offline.sh` | 106 文件，613/613 Python 断言，node 19，合计 632/632，ALL GREEN |
| `cd product/app/automation-framework && cargo test --locked --lib` | 94 通过，0 失败，13 忽略 |
| `cd product/app/src-tauri && cargo test --locked --lib` | **738 通过，5 失败，19 忽略**（失败原因见 §5） |
| `bash product/scripts/prepare_dist.sh --check` | OK；安全门禁 4/4，含从 dist 提取 FZn/F0 到 Node 执行的运行时验证 |
| `bash product/scripts/install_app.sh verify` | 通过；bundle id `ai.openlumind`，签名 `Lumind Local Signing`，SHA `34a2510c…`，89 技能 / 2046 知识块 / 87 工具 |
| 运行态 `/health` | 200，`managed:true`，`runtime_protocol:1`，`tools:87`，`tools_legacy_v3:144`，`knowledge_chunks:2046`，PID 7556 |
| 托管鉴权 | `/health` 与 `/api/crypto/pubkey` 公开；`/api/models`、`/v1/models`、`/api/ide-prompts`、`/api/skills/*`、`/api/custom-models` 无令牌均 401；带 `Origin: https://evil.example` 仍 401 |
| AppData 权限 | 目录 0700；`conversations.sqlite3`、`settings.json`、`custom-models.json`、`model-credentials.json` 等均 0600 |
| 凭据落点 | `custom-models.json` 只有 `credentialRef`，无明文密钥；`model-credentials.json` 4 条，值为 6 字符本地 relay 口令，非云端 key |
| 已装包与源码 | dist 主 bundle 名 `main-DJf8tMan.js` 出现在 `lumind-ide` 二进制中；该文件补丁文本各出现 1 次；`prepare_dist --check` 内容哈希稳定 |

四套门禁中只有 Rust 壳不是全绿，其余与 `current.json` 记录一致。

## 2. 确认的缺陷（按严重度）

### 2.1 只读路径对整个 HOME 全开，`~/.ssh`、`~/.aws`、`~/.gnupg` 都在可读范围

- 位置：`product/app/src-tauri/src/files.rs:948-957`（`require_inside_workspace` 的只读分支）。
- 现状：写操作有 HOME 排除（`is_home` + `under_workspace`，`files.rs:896-946`），只读分支却直接 `if resolved.starts_with(home_canonical) { return Ok(resolved); }`。`BLOCKED_HOME_RELATIVE`（`.ssh` / `.gnupg` / `.aws` / `.openlumind` / `Library/Application Support/ai.openlumind`，`files.rs:603-610`）只在 `register_workspace_root` 里被调用（`files.rs:472`），读路径没有用它。
- 触发：模型调用读取类工具（`read_text_file` / `read_file` 等）传 `~/.ssh/id_rsa` → `require_inside_workspace(path, false)` → HOME 前缀命中 → 放行。随后 `run_cmd` 或 `http_request` 把内容发出；`sandbox.rs` 模块注释明确写了这是写限域、不限制网络。
- 影响：在“网页/MCP/模型输出注入诱使工具越界”这个项目自己的威胁模型下，这是唯一一条能一次读完本机私钥的路径。
- 与文档不符：`design/development/08_安全边界与凭据.md` §8 写“文件工具：workspace roots gate；路径穿越防护”，实际读操作不受 workspace 限制。
- 把握：高。两条代码路径都读过，注释与实现一致。
- 修法（一句话）：只读分支复用 `blocked_home_subpath` 拒绝敏感子目录；这会改变“读 HOME 任意文本”的行为，错误文案需要说明。

### 2.2 公网明文 HTTP 上游会让云端密钥以 `Authorization: Bearer` 明文过网

- 位置：`product/local_brain_gateway/gateway.py:214`（`_validate_byo_base` 默认 `https_only=False`）、`:253`（`_relay_model_list` 未传 `https_only`）；`product/local_brain_gateway/models.py:117,129`（`validate_upstream_base` 默认允许 `http`）。
- 现状：同一套校验里 `relay_model_discovery` 明确用了 `https_only=True`（`gateway.py:303`），说明作者知道公网上游应走 https；但对话主路径 `/v1/chat/completions`、`/v1/responses`、`/v1/messages`（`gateway.py:548,641,664`）与 `/v1/models`（`_relay_model_list`，`:253`）都走默认值，允许公网明文 http。
- 触发：设置页把上游填成 `http://<公网主机>/v1` → 放行 → 请求头 `Authorization: Bearer <用户云端密钥>` 明文发出。
- 影响：用户在公共 Wi-Fi 或经过 ISP 的链路上，密钥可被旁路抓包；这是用户自己的付费凭据。
- 与设计意图不符：`relay-fetch` 的 https 约束说明这不是有意取舍。
- 把握：高（`http` + `Authorization` 头即明文，属确定行为，无需运行）。
- 修法：默认拒绝“公网域名的 http 明文”，保留 loopback / RFC1918 / CGNAT 的 http（本地 Ollama 等契约不破）；或对话路径也传 `https_only=True` 并单独放行本机地址。

### 2.3 内置浏览器 URL 校验 fail-open，私网与云元数据拦截实际不生效

- 位置：`product/app/src-tauri/src/embedded_browser.rs:495-499`；同步校验 `:445-470`；`on_navigation` 注册点 `:565-566`。
- 现状：`validate_embedded_url` 收到 `net_guard::resolve_and_validate` 的 `Err` 后，只在错误字符串包含 `"拒绝访问受保护网络地址"` 或 `"不支持"` 时拒绝，否则当成 DNS 失败放行。`net_guard.rs` 中 `AllowLoopback` 的实际文案是 `"SSRF 拦截：拒绝访问私网/链路本地/云元数据地址（…）"`，`"不支持"` 在该路径也不存在。两者对不上，于是所有真正的私网/元数据拒绝都走放行分支。
- 第二道缺口：`on_navigation` 只调 `validate_embedded_url_sync`，后者只对 IP 字面量做 `ip_blocked`；域名不解析。页面内点击一个解析到 `192.168.x` 或 `169.254.169.254` 的域名时，同步校验看不见。
- 触发：会话里出现指向内网域名的链接 → 用户或模型打开 → 异步校验因字符串不匹配放行，或页面内导航直接绕过。
- 影响：内置浏览器可被导向内网服务或云元数据；与 `design/development/05` §11 声称的“拦截元数据和 RFC 1918”不符。
- 把握：高。错误串逐字对不上，是确定性路径。
- 修法：`Err` 一律拒绝，删掉字符串分类；`on_navigation` 至少拒绝非 http(s) scheme 并记录待异步复核。

### 2.4 对话字段加密失败静默回落明文

- 位置：`product/app/src-tauri/src/conversation_store.rs:251-258`；启动处 `product/app/src-tauri/src/lib.rs:309-311`。
- 现状：`seal_field` 在 `local_crypto::enabled()` 为真时用 `seal(...).unwrap_or_else(|_| plaintext)`，为假时直接返回明文；`open_field` 解密失败返回原存储值。`local_crypto::init` 失败只 `eprintln!("... conversations will be stored unencrypted")` 并继续启动。
- 触发：`lck.bin` 写入失败（磁盘满、AppData 权限异常、密钥文件损坏）→ `KEY` 未初始化 → 之后所有会话字段以明文写入 `conversations.sqlite3`，界面无任何告警。
- 影响：声称的“会话落盘加密”在降级环境里静默失效；这与仓库自己反复强调的“代码存在但静默失效”是同一形状。
- 把握：高。代码即证据；启动路径也确认是继续运行而不是拒绝启动。
- 修法：`seal_field` 失败改为返回错误或在写入前检查 `local_crypto::enabled()`；若要兼容旧数据，落盘时打标并在 UI 显式提示“当前为明文”。

### 2.5 离线门禁在依赖缺失或产物缺失时会虚报通过

- 位置：`product/recon/runtime_auth/test_schema_and_redos.py:18-22`、`:28-30`；`product/recon/stringtab2/test_decode.py:52,64,74-77`；`product/recon/endpoints2/test_audit.py:34,42,52,62-65`。
- 实测证据（本轮在临时目录做对照，未改工作区）：
  - 让 `httpx` 不可导入后跑 `test_schema_and_redos.py`：输出 `Ran 4 tests ... OK`、**`4/4 passed`、退出码 0**。其中 HTTP 边界测试在 `_HAS_GATEWAY=False` 时直接 `return`，一条真实请求都没发；另一条只断言源码里含有 `def validate_json_schema(` 与 `reject_unknown=True`。
  - `OPENLUMIND_DIST` 指向空目录跑 `stringtab2/test_decode.py`：打印 `SKIP no bundle` 后仍打印 `PASS ...` 与 **`2/2 passed`**；`endpoints2/test_audit.py` 打印 **`3/3 passed`**。
- 影响：`run_offline.sh` 只按 `N/M passed` 与退出码裁决，这两种情况都会被计为通过并把断言数抬高。结果是 `/api/ide/assemble` 的 HTTP schema 边界、dist 的 `/api/devices` 与 `/api/help/grants` 契约，在“正好没装依赖 / 正好没有 dist”的环境里从未被验证，门禁却是绿的。本轮 `run_offline` 的 632/632 是在依赖与 dist 都在的情况下跑出来的，所以当前数字本身可信；问题在于这条门禁在降级环境里不会报警。
- 把握：高，已实跑复现。
- 修法：导入失败直接 `self.fail`；SKIP 分支不要落到 `print("PASS")` 与 `N/N passed`，改用 `raise unittest.SkipTest` 并从分母剔除。

### 2.6 智能体 PTY 在沙箱不可用时静默裸跑，且不向前端回报

- 位置：`product/app/src-tauri/src/terminal.rs:971-999`；`product/app/src-tauri/src/sandbox.rs:346-361`。
- 现状：`build_pty_command` 在 `wrap_interactive` 返回 `Some` 时用沙箱启动，返回 `None` 时直接以裸解释器启动，函数签名只返回 `CommandBuilder`，不告诉调用方用了哪种模式。`term_open` 也没有像 `task_run_capture` 那样回报 `sandbox: "none"` 或 `sandboxBroken`。
- 触发：模型调 `run_in_terminal`，前端带 `sandbox: true`、标签 `▶` → `/usr/bin/sandbox-exec` 缺失或 workspace 不是真实目录 → `wrap_interactive` 返回 `None` → 裸 shell。UI 与模型都以为在沙箱里。
- 影响：写 `~/.zshrc`、安装 LaunchAgent 这类持久化命令，会在“看起来已沙箱”的终端里成功且无提示。`run_cmd` 路径已有 `sandbox: "none"` 与 `[SANDBOX_BROKEN]` 回报，PTY 这条没有对齐。
- 把握：高。
- 修法：`build_pty_command` 返回 `(CommandBuilder, sandbox_kind)`，`term_open` 随返回值透传，标签据实显示。

### 2.7 旧密钥迁移会留下永不清理的明文 `.bak`

- 位置：`product/local_brain_gateway/models.py:187-196`（`_backup`）、`:204-226`（`_migrate`）。
- 现状：迁移旧注册表前把 `custom-models.json` 原样复制成 `custom-models.json.legacy-<uuid>.bak`（0600）；迁移成功后删除 JSON 里的 `upstreamKey` / `apiKey` 并转入 `model-credentials.json`，但没有任何地方删除这些 `.bak`。
- 影响：如果迁移前 JSON 里存过明文密钥，它会一直留在 AppData 里；产品对外声称“密钥只在 0600 保险库、注册表只留 `credentialRef`”，备份文件是这个承诺的例外。
- 把握：高（代码即证据）。
- 修法：迁移成功后删除备份，或备份时不写入密钥字段。

## 3. 门禁与测试的其它确认问题

以下不是产品运行时的漏洞，但会让“全绿”误导判断，按影响排序：

1. **Rust 壳标准门禁在受限环境里误报红。** 本轮 5 条失败全部可归因：4 条 `capture_*` 测试硬编码 `sandbox=true`（`tasks.rs:1259-1315`），在外层已有 Seatbelt 时嵌套 `sandbox_apply` 失败，rc=71；1 条 `files::tests::creating_a_project_binds_it_as_a_workspace_root` 因 HOME 写入被外层沙箱拒绝（`没有写入权限：/Users/luobinger/OpenLumind/...`）。仓库已给 `a_sandboxed_command_cannot_write_outside_the_workspace` 加了 `SKIP: nested Seatbelt...` 探测（`tasks.rs:1374-1386`），但没有覆盖 capture 家族和那条文件测试。后果是任何在沙箱 IDE、容器或受限 CI 里跑 `cargo test --locked --lib` 的人都会看到 5 条红，而它们不是回归。这与 AGENTS.md “宁可漏报也不要误报”的红线直接冲突。修法：把同一段 `apply_ok` 探测复用给 capture 家族，不可用时 `SKIP` 而不是失败；文件测试在 HOME 不可写时同样跳过。

2. **`prompt-injection-e2e.test.mjs` 的“system 段逐字节不变”是同义反复。** `product/app/test/prompt-injection-e2e.test.mjs:64-66`：`sysBefore` 与 `sysAfter` 都是 `_userRulesBlock({ladder:true}) + _authContextBlock()`，payload 循环从未把工具结果传给这两个函数，两次调用必然相等。真正的“工具结果污染 system”回归测不到；前半段 `〔外部数据〕` 标记是有效的。

3. **`contracts` 三向 header 检查在无 dist 时静默降级。** `product/recon/contracts/test_cross_layer_contracts.py:183` 用 `if (DIST/"assets").is_dir() else None`，随后三向断言都在 `if dist_headers is not None` 里（`:190,197`）。没有 dist 时文件仍绿，“dist 漏了某个 `x-ide-*`”这类历史事故没有守卫。

4. **`run_offline.sh --list` 与实跑集合不一致。** `--list`（`:38-52`）只遍历 `recon/*/test_*.py` 并写死两个 release 目录；实跑（`:86-90`）还包含 `local_brain_gateway/test_lc1.py`、`test_brain.py`、`openlumind_browser/test_native_host.py` 以及动态的 `release/*/test_*.py`。给人和 CI 看的清单会漏掉 3 个实际在跑的文件。

5. **`prepare_dist.sh --check` 只证明“当前 dist 上补丁齐全”，不证明“dist 是固定快照”。** `materialize` 是唯一校验 `frontend-baseline.sha256` 的入口（`product/release/frontend_snapshot.py:15,51,101`），而它只在 `MODE=apply` 时被调用（`product/scripts/prepare_dist.sh:32`）。单独跑 `--check` 时，一个手工改过或基于旧快照的 dist 只要补丁都在，也会打印 “is buildable”。CI 的顺序是先 `prepare_dist.sh` 再 `--check`，所以 CI 不受影响；受影响的是本机单独用 `--check` 当发布门禁的场景。

## 4. 文档与事实源不一致

- 根 `README.md` 仍写“v1.0.0 基线 / 复刻完成度约 90% / 前端由 `prepare_dist.sh` 生成”；`INDEX.md`、`design/status/current.json`、`design/status/构建与运行状态.md` 已是 `1.2.0`。
- `design/development/README.md` 写版本 `1.0.0`、`tools: 144`；运行态 `/health` 实际是 `tools: 87`、`tools_legacy_v3: 144`、`tools_v2: 142`。`design/development/10_OpenLumind_1.0.md` 的历史表格写 `tools:142`，但已标注为历史记录，不算冲突。
- `design/ops/发布与回滚清单.md` 开头仍写“v1.0.0 基线”；同一目录的 `design/status/构建与运行状态.md` 已是 v1.2.0。发布清单是操作入口，这个版本号会让人按旧基线判断。
- `design/development/08` §8 对文件工具的表述与实际读路径不符（见 2.1）。
- 另一类不是文档错、但容易误读：`design/status/构建与运行状态.md` 记的 `cargo test 743 通过 / 0 失败` 是无外层沙箱时的结果；本轮在受限终端里是 738 / 5，原因见 §3.1。
- `design/status/HANDOFF.md` 有一处未提交的澄清性修改；`website/tutorial/*` 是禁动区未提交产物。两者都不属于本轮审核改动。

## 5. 未确认项（有代码形状，但未闭合）

- **`ol_model_store.js` 的删除联动**：`stage()`（`product/release/frontend/ol_model_store.js:250-260`）把“本次写入里没出现的 owned id”记为删除，`run()`（`:114-122`）随后对网关发 DELETE 并写入 `ol_managed_model_deletions` 永久过滤。触发前提是 `attached === false`（`wrap()` 尚未调用，`:162`）时主 bundle 写入的是“部分列表”。主 bundle 的写入形态未能从混淆产物中坐实，因此不列为确认缺陷。需要的证据：在真实窗口里，设置页保存一条模型时观察 `custom-models.json` 是否少了其他条目。
- **MCP HTTP 传输一律 `AllowLoopback`**（`product/app/src-tauri/src/mcp.rs` 的 `spawn_http_session`）：需要确认 MCP server URL 是否只来自用户显式配置；若模型或远端配置能写入 URL，等于给注入一把打本地服务的钥匙。
- **网关的 DNS 校验与连接分离（DNS rebinding）**：`models.py:92-139` 在校验时解析一次域名并检查是否命中元数据 / 链路本地；`gateway.py:548,641,664` 的 httpx 客户端在连接时重新解析且不 pin IP。若用户把上游填成攻击者可控域名，校验时解析到公网、连接时解析到 `169.254.169.254` 或本机端口，可绕过拦截。攻击者需要控制该域名的解析，且地址由用户填写，所以不列为确认缺陷；确认需要构造一次 rebind。
- **`http_request` 的 body 不参与令牌剥离**：`ol_bootstrap.js` 的 `authHeaders` 只扫请求头；若某条路径把含 `apiKey: TOKEN` 的 config 序列化进 body 发往外部，令牌会出去。本轮没有在 bundle 里找到这样的调用者，属加固缺口。

## 6. 覆盖了什么，没覆盖什么

- 覆盖：四套门禁、运行态 `/health` 与鉴权、安装包验签与资源、AppData 权限、凭据落点、dist 与补丁一致性、网关 9 个源文件（路由、装配入口、模型注册表、凭据库、运行时鉴权）、沙箱/出网/文件边界、发布前端补丁与接线、离线门禁的典型假绿路径。
- 没覆盖：真窗口交互（不打扰正在运行的应用，也不重装）；真实上游模型调用（会用用户的密钥外发，未经授权不做）；依赖漏洞扫描（属于 dep-audit 的范畴）；`mcp.rs`、`data_permissions.rs`、`core_zone.rs`、`secret_vault.rs` 未全文阅读；`reverse-engineering/` 与 `design/archive/`（除本报告自身）按项目规则未作为当前依据。
- 一次审核不可能找全；上面确认的 5 条是能在本轮复现或从确定路径推出的部分。

## 7. 建议的修复顺序

1. 只读路径加敏感 HOME 子目录黑名单（2.1）——影响面最大，改动小。
2. 拒绝公网明文 HTTP 上游（2.2）——保留本机 http，只收紧公网。
3. 内置浏览器校验改为 fail-closed（2.3）——两个字符串对不上，修起来是删除分支。
4. 加密失败不再静默回落（2.4）——先加告警，再决定是拒绝写入还是明文打标。
5. 修离线门禁的两种虚报（2.5）——让降级环境变红，而不是变绿。
6. PTY 沙箱状态回报（2.6）——与 `run_cmd` 的 `sandbox: "none"` 对齐。
7. 清理迁移备份（2.7）。
8. 给 capture 家族与文件测试补探测跳过（3.1）——恢复“受限环境下门禁可信”。
9. 删除 `prompt-injection-e2e` 的恒真断言或把它接到真实出站组装上（3.2）。

---

报告生成：2026-12-07。实测命令与输出见正文；对照实验脚本位于系统临时目录，未修改产品源码。

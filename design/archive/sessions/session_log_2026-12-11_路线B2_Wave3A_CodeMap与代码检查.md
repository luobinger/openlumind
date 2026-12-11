---
status: active
verified_at: 2026-12-11
source_of_truth:
  - product/local_brain_gateway/bundled_skills/code-map/scripts/engine.mjs
  - product/app/src-tauri/src/codebase_health.rs
  - product/app/test/wave3-code-quality.test.mjs
---

# 路线 B2 Wave3 A：Code Map 与代码检查

本轨基于 dev `1088a64eba31948da408f520448fe91869869491`，只实现 A 轨；本轨实现与验证已完成，供总集成消费。唯一实施 worktree 为 `kettu-route-b-phase-b2wa-afc94897`，分支 `kettu/route-b-phase-b2wave-3acode-map`。未推送、未合入、未安装应用，未修改共享状态源。B/C 并行产物不在本轨树内，宿主接线与正式包验收仍由后续集成完成。

## 基线与隔离

- Kettu 创建的任务分支初始为发布快照 `f7a6e33`，工作区与暂存区干净且没有新增提交；按授权 `git reset --keep 1088a64...` 对齐。
- 主仓最初为干净 `dev=a7e4070`。最后复核出现未跟踪 `generated/`，执行命令缺少条件阻断，仍完成了 `merge --ff-only 1088a64...`。这是执行边界偏差：目录原样保留，未编辑/构建/提交主仓，未动 main。没有逆向重置主仓。
- 构建缓存以 APFS clone 复制到本轨独立 `product/app/target` 和 automation `target`，没有借用指向他轨的可写符号链接。automation sidecar 在本轨从锁定源码重建；未变更的 brain 构建前置从基线复制为独立普通文件，仅供 Tauri 检查，不宣称包含新技能的安装包已构建。
- 基线 `npm ci` 因 package/lock 中 acorn、eslint-scope、node-html-parser 等版本不一致失败。用本轨 `npm install --ignore-scripts --package-lock=false` 安装，保留原锁文件；Python 独立 venv。未修改任何用户运行配置或读取登录凭据。

## Code Map 实现与 B 轨契约

主副本是 `product/local_brain_gateway/bundled_skills/code-map/scripts/{engine,cli}.mjs`，随已有技能资源采集器入包；`product/tools/code-map/{engine,cli}.mjs` 只提供开发转发入口。只依赖 Node 内置模块。资源采集后在独立目录执行打包副本的 CLI 已实跑，开发入口也可执行。

调用 `node product/tools/code-map/cli.mjs`，stdin 单个 JSON，stdout 单行 JSON：

```json
{"root":"/absolute/project","dataRoot":"/absolute/private-root","sessionId":"stable-id","event":"PreToolUse","targets":["src/file.ts"],"command":"optional command text"}
```

输出 `{ok,context,diagnostics,missing,mapDir,activityPath,budget}`；正常退出 0，Stop 必改遗漏或 `--check` 验证失败退出 2，输入/执行错误退出 1。所有异常显式输出 `code_map_error`，不吞错。

五类事件：

1. `SessionStart` 冷启动；压缩后的同事件重置注入去重，保留已成功编辑集。
2. `UserPromptSubmit` 传 `prompt` 按地图叫法唤醒；英文采用词边界。
3. `PreToolUse` 传精确 `targets`，按范围/锚点唤醒；危险 `command` 先提示雷区，单独去重，不执行命令。
4. `PostToolUse` 只有可信写工具 `success:true` 才记编辑；失败、只读工具不应由宿主伪报成功。
5. `Stop` 查本会话已触及的 `〔必改〕` 同步组，返回缺失路径，`ok:false`。失败/未尝试编辑不算完成。

`Check`/`--check` 只读核验四节及路径、行号、符号存在性，不生成地图、不记活动。详细契约在随包 `code-map/references/events.md`。已在实施早期把契约发给 B，随后同步随包位置和 Rust 诊断 API；B 报告独立五事件联通 23/23，本轨验证结果与其报告分别记录。

默认私有目录按 `dataRoot` → `OPENLUMIND_DATA_DIR` → `~/.openlumind` 选择：

- `projects/<canonical-root SHA256前24位>/code-map/*.md`
- 同项目 `sessions/<session SHA256>.json`
- 同项目 `activity.jsonl`，最多 200 条且 512 KiB，不保存 prompt/command 原文

拒绝项目内私有根、越界目标及写目录符号链接。项目事件用目录锁串行化；锁忙 2 秒显式失败。已存在 `docs/code-map/*.md` 始终只读，地图命令不执行。支持一起改/雷/拍板/验证、范围/叫法/命令，以及反引号路径、行号、符号和 Markdown L 锚点。Git 共改仅生成候选，不能自动升级为必改组。

默认扫描 1000 源文件/10000 条目，上限 2000/20000，跳过构建、依赖、隐藏目录与符号链接；源文件和地图 128 KiB，单目录最多 32 张地图。默认注入 6000 字符，上限 12000；截断诊断不假报完整。Git 最多 80 次提交/2秒/512 KiB，调用系统绝对 Git，隔离环境，关闭 fsmonitor、hooks、外部 diff、textconv、签名、pager、凭据及外部协议，不 checkout/fetch；Windows 暂跳过 Git 共改。

本轨没有获得原 `code-map*.mjs` 完整快照，依据指定 0.14.32 取证材料独立实现可验证的同等能力，不宣称完整移植原脚本。暂不支持任意 glob 范围、复杂语义符号解析或自动推断必改关系。

## B1/B2 与真实文件工具

- 保留 `platform_b1::codebase_health_scan` 原 IPC 注册，增加 `dependency_diagnostics`；扫描新增总条目预算与构建目录跳过。
- 新 `codebase_write_diagnostics(root,path,content,flags?)` 是只读写前诊断，限制在已注册项目边界，内容上限 5 MiB。
- 新真实 CAS 文件入口 `write_text_file_diagnosed(path,expected_content?,content,flags?)` 返回 `{diagnostics,blocked,written}`。省略则 `blocked:true/written:false`；正常写用原 `write_text_file_if_unchanged`，并发冲突仍返回原 CONFLICT。`expected_content:null` 表示原先不存在，只准 no-clobber 创建。
- 旧写/创建/编辑/替换路径通过共同原子入口拦截新增的明确省略代码注释，字节写入口对 UTF-8 源码同样检查；字符串示例和普通 TODO 不拦截，已有同标记不因此禁止正常修改。没有用文件规模、依赖缺失或普通启发式拒绝写入。
- 质量 flags 保留 `commercialWriteNote/fileBloatNote/boundaryCaseNote` 语义，缺省 false。700 行旧文件新增至少 80 行给拆分提醒；明确未实现占位给业务接线提醒；JSON 解析边界为 info，均不阻断。没有照旧矩阵增加所有占位按钮/DB 路径/命令注册启发式，避免误拦正常代码。
- import 使用轻量词法分析跳过注释、普通字符串/模板与 Python 文档字符串，识别 JS import/require/dynamic import/re-export 和 Python import/from；不 import/执行第三方包、不运行 npm/pip 或安装脚本。
- npm 检查最近 package.json 与项目内祖先 node_modules；builtin、相对路径、包自引用、# imports、tsconfig/jsconfig JSONC paths、常用 @/ 与 ~/ 路径别名免报；optionalDependencies 和可选 peer 未安装免报。
- pip 支持 requirements.txt/requirements-dev.txt、PEP621 project dependencies/optional-dependencies；只读项目 `.venv`/`venv` 的 dist-info METADATA/top_level/RECORD 做发行包映射；builtin、相对/本地模块、ImportError 可选导入免报。系统 Python 环境不执行探测。
- 依赖条目字段 `code=dependency_undeclared|dependency_not_installed,ecosystem,package,specifier,declared,installed,path,severity,message`，缺清单时不猜未声明。未覆盖的 Poetry/dynamic requirements/自定义 sys.path/复杂构建别名须显式承认，诊断是提示，不作为安全拒绝理由。

## 验证记录

原始日志在本轨忽略目录 `product/app/target/wave3-verification/`。接管时 13 文件已精确暂存，未暂存 diff 为空；暂存 binary diff SHA256 为 `7d812cdb211fe6e409506ea84cdb9d5b56a94c71d1c36a1a9e8d73653cc88ec7`。接管完整保留该成果，最后只更新本归档记录，没有重做实现或修改生产代码。

### 前轮已完成、本轮只读取证

- `npm-test-final.log`：最终 `npm test` 4023 pass / 0 fail / 1 skip，总计 4024，45.999570459 秒。包含本轨最终 11 条 Node 测试；较早 4022 结果不再作为最终计数。本轮未重跑已绿 npm。
- Node 覆盖真实 CLI 首次生成前后 Git status 一致、跨进程/会话去重、别名/精确目标、失败写不记账、必改遗漏、只读坏锚点、预算与恶意 Git 配置；Stop 记账、Check 绕过、两 IPC 注册缺失均有负向变异及恢复绿证据。
- `npm-build.log`：`npm run build -- --outDir target/wave3-build` 通过。`prepare-dist.log` apply 通过；未改发布前端真源，无网页行为改动。
- `oracle.log`：本轨锁定源码构建 v3oracle 通过。`offline.log` 初次 109 文件、662 Python + 19 Node = 681/681。
- `mutation-rust.log`：临时清空 import 诊断并旁路省略守卫，Rust 本轨 6/6 预期失败，exit 101；变异均已恢复。随后最终全量中本轨 6/6 通过。
- `cargo-test.log` 首轮 798 pass / 3 fail / 19 ignored；本轨省略规则遗漏分号已修正。另有两次人工中断的 partial 日志，不构成全量结论。

### 本轮收取原链与脱离控制终端复验

原终端 ID 在新会话不可见，但磁盘日志与 `ps/lsof` 确认 cargo PID 13048、测试 PID 13051 的 cwd、stdout 均属于本轨。它们仍有进展，因此没有终止或启动竞争全量；原序列自然执行完 Rust → check → 随包资源 → offline。

| 检查 | 本轮证据与结果 |
| --- | --- |
| 原有 TTY Rust 全量 | `cargo-test-final.log`：801 pass / 2 fail / 19 ignored，816.93 秒；LSP 第二调用 3065ms，zshrc 子进程 pid 文件 ENOENT。保留失败日志，不计为通过 |
| 原链 `cargo check --locked` | `cargo-check.log`：`Finished dev`，28.13 秒，57 library / 2 manifest warnings；原终端退出码无法跨会话读取，不虚构 `.exit` 文件 |
| 原链随包资源 | `packaged-cli.log`：`verify_delivery.py` 从真实 `collect_resources` 提取副本后执行 CLI，1/1 passed |
| 原链完整 offline | `offline-final.log`：ALL GREEN，109 文件，662/662 Python + 19/19 Node = 681/681 |
| 脱离 TTY 的 LSP 单跑 | `detached-lsp.log/.exit/.seconds`：exit 0，1/1，测试 2.34 秒，命令 2.359 秒 |
| 脱离 TTY 的 zshrc 单跑 | `detached-shell.log/.exit/.seconds`：exit 0，1/1，测试 0.51 秒，命令 0.522 秒 |
| 脱离 TTY 的 Rust 全量 | `detached-cargo-test.log/.exit/.seconds`：exit 0，803 pass / 0 fail / 19 ignored，测试 62.87 秒，命令 63.734 秒；39 test warnings |

环境取证发现原控制终端 `ttys032` 下探测用 zsh 子进程反复为 T 态。同一登录 shell 命令以 `start_new_session=True`、`stdin=DEVNULL` 执行，0.198 秒成功；只记录输出字节数和 marker 是否存在，不保存 PATH 或环境内容。随后 `verify_detached.py` 为每条复验建立独立会话并记录父代、PID/PGID、cwd 与退出码，`detached-process-evidence.txt` 确认 cargo/test 的 TTY 均为 `??`。环境保留 `GIT_CONFIG_GLOBAL=/dev/null`、`GIT_CONFIG_NOSYSTEM=1`、`RUST_TEST_THREADS=1`，B2/C2 同时错开重编。

上述正确环境下两条既有失败及完整套件均通过，因此没有修改 `shell_env.rs`、`lsp.rs`、`process_util.rs`，没有放宽 500ms/2500ms 阈值、忽略或跳过测试；19 ignored 均为基线已有项。该结果支持控制终端/job control 对本次失败的解释，不扩张为所有运行环境均已验证。

## 最终集成必须接通的部分

- B 轨负责网关事件桥，最终宿主必须用可信 root/session 传真实五事件，尤其写后成功与 Stop；单靠技能说明不构成网关接通。
- 本轨提供可直接调用的质量预检与诊断写 IPC；宿主须将既有 flags 传入并展示 diagnostics，旧 IPC 返回契约保持兼容。本轨未越权改前端/brain.py。
- 离线入口没有改共享 run_offline.sh；新增 `product/recon/wave3_code_quality/verify_delivery.py` 可直接运行，最终集成决定入口挂接。Node 场景已由 npm 自动收集。
- 本轨交付不构成新安装包：Node 可执行文件需宿主环境提供；打包资源已验证，但新 brain sidecar冻结和真实桌面五事件 E2E 由最终集成验证。
- B2/C2 已由总控指定的新会话继续独立实现；A 未消费其未提交产物。A 已向 B2 补充两个 IPC 的精确 CAS/flags 契约，并与两轨协调 Rust 验证窗口；它们的最终完成状态由总集成核验，不以本归档代报。

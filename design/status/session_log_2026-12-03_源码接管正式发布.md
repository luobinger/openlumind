# 2026-12-03 源码前端接管正式发布入口

## 结论

正式窗口 `~/Applications/OpenLumind.app` 的前端已由维护中的源码 `product/app/source-release` 接管，固定快照退出发布链。用户明确选择「接受重填、直接切」：原正式包里 4 条 workbuddy 模型（网关代发、密钥在 keyring）与源码窗口的 localStorage 直连配置不兼容，切换后不打通模型连续性，由用户重新填模型。

## 变更

- `product/app/src-tauri/tauri.release-source.conf.json`：新增，自包含。`frontendDist=../dist-release-source`，保留 automation-server / openlumind-brain / openlumind-browser-host 三个侧车和浏览器扩展资源。标识、签名、deep-link 都继承 `tauri.conf.json`（`ai.openlumind`）。
- `product/scripts/install_app.sh` build：前端从 `vite build --config source-release/vite.config.js` 产出，不再调 `prepare_dist.sh`；打包改用 release-source 配置。dev/preview/verify/rollback 分支未动。
- `product/app/test/source-release-wiring.test.mjs`：第 7 条守卫钉住发布链（build 从 source-release 编、不得调 prepare_dist、用 release-source 配置、三个侧车都在）。变异验证：把 build 改回 prepare_dist，该条转红；还原后 7/7。
- 文档：README、INDEX、PRODUCT、design/development/02 和 10 更新发布链描述；固定快照标为历史基线。

## 证据

- release 包：`bash product/scripts/install_app.sh build` exit 0；bundle id `ai.openlumind`、authority `Lumind Local Signing`、`codesign --verify --deep --strict` 通过；随包 brain 1515 文件 / 2046 知识块 / 142 工具；浏览器桥 3/3；michael-ide sha256 `8831c130…e0e96`。
- 包内前端是源码产物：二进制含 `openlumind.source.model`、`conversation_transcript_window`、`dist-release-source`；固定快照特征文件（ol_bootstrap.js / i18n-Zx_10Oc8.js / ol_agentbar.js）一个都没有。
- 构建包启动（未安装）：`/health` managed:true、runtime_protocol 1；窗口是源码简洁界面；15 条真实历史会话可读；点开「会话恢复验收」读到真实工具结果和最终回答——会话连续性保住。
- 安装：`bash product/scripts/install_app.sh install` 成功，旧包备份 `~/.openlumind` 外的 `~/Applications/OpenLumind.app.bak-20261203-064655`；安装版 verify 通过、浏览器桥注册到 4 个 Chrome profile。
- 安装版真窗口：从 `~/Applications/OpenLumind.app` 启动，网关 managed；源码界面、15 条历史会话；重填模型 `install-verify-model`（本机 mock 地址）后发「你好」，流式回复「安装版对话验证通过。」；密钥不回显。
- 守卫 7/7、`npm test` 3965/3965、`bash product/recon/run_offline.sh` 94 files / 409 python / 19 node / combined 428 ALL GREEN。

## 验证方法要点

- 验收包刚启动会抢前台触发 USER_ACTIVE_IN_APP；先 `open -a "Mr. Day One"` 把 IDE 提到前台，再用 app 后台操作。
- 正式包用 `ai.openlumind` 标识，进程名是 `michael-ide`；app 按进程名找窗口。窗口会在 AX 查询里时隐时现（10 文档记录过的页面重建现象），WINDOW_NOT_FOUND 时重新 windows，不要假设它关了。
- 工作区外写入（Application Support、Applications）在 IDE 沙箱里被拒；install 脚本的重跑机制会放开，直接用 Python 写 sqlite 会被判 readonly。

## 残留（我造的验证痕迹，未清）

- 一条测试会话 `mx5do8s0bghw`（「你好」/「安装版对话验证通过。」，创建于 2026-12-03 06:52）留在正式 AppData 的 `conversations.sqlite3`。想删它时 IDE 沙箱持续拒绝写 `~/Library/Application Support`（touch 都被 Operation not permitted），sqlite 只能只读打开，事务回滚，库完整性 `integrity_check=ok`、14 条会话未受影响。用户若在意可在应用内删除或放开权限后删。
- localStorage `openlumind.source.model` 里是指向已停 mock（127.0.0.1:61201）的 `install-verify-model` 配置，密钥是假值 `testkey`。无实际用途；用户重填模型时会覆盖。

## 未提交

全部改动留在工作区，未 commit / push / merge。当前分支 `feat/local-client-runtime`。

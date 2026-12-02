# 2026-12-03 源码前端接管尝试与界面基线校正

## 结论（最终）

极简 `source-release` 前端接管正式发布是一次被撤销的尝试。用户确认它**不是** v1.0.0 基线：
v1.0.0 = 完整对齐 0.14.31、复刻完成度约 90% 的版本，界面与图2一致（左侧「新会话/全部会话/文件夹」、
开场语「openlumind，接下来做什么？」、底部「Agent / 选择模型」栏）。极简前端把界面退化成图1的简单三栏聊天，已回滚。

当前正式窗口 `~/Applications/OpenLumind.app` 已回滚到切换前的完整版本（`michael-ide` sha `dfbf7ade…`，
含 layout-picker / ol_bootstrap / ol_agentbar，界面与图2一致），浏览器桥等解耦成果都保留。
发布链已改回 `prepare_dist.sh` 从固定快照生成完整前端；`source-release` 降级为极简候选实现，不进正式包。

## 尝试经过（历史记录）

- 曾在源码候选窗口逐块验收极简前端：会话读取/分页/恢复、模型设置直连、流式对话、停止、真实公网搜索、退出重启。
  守卫 7/7、`npm test` 3965/3965、离线 428 全绿。这些验收证明极简前端本身可用，但不证明它是 v1.0.0 基线。
- 按当时"接受重填、直接切"的决定，一度让 `install_app.sh build` 从 `source-release` 编出 `dist-release-source`，
  用 `tauri.release-source.conf.json` 打进正式包，覆盖安装到 `~/Applications/OpenLumind.app`（旧包备份
  `OpenLumind.app.bak-20261203-064655`）。安装版流式对话、15 条历史会话恢复都验过。
- 用户看到正式窗口后指出界面不对（图1 vs 图2），并澄清 v1.0.0 的定义。据此撤销切换。

## 校正动作

- `install_app.sh build`：改回 `prepare_dist.sh` 生成完整前端 `app/dist`，用默认 `tauri.conf.json` +
  `tauri.browser-bridge.conf.json` 打包；不再用极简前端或 `tauri.release-source.conf.json`。
- `source-release-wiring.test.mjs` 第 7 条守卫改为"正式链用完整前端、不得被极简前端替换"，变异验证通过。
- 重新构建的包验证：完整前端特征齐全、极简特征为零、四个可执行文件齐、
  签名 `Lumind Local Signing`、标识 `ai.openlumind`（`michael-ide` sha `0408d69c…`）。未覆盖安装：当前装的是回滚包 dfbf7ade，两者界面与功能一致。
- 文档口径（README、INDEX、PRODUCT、02、10、构建与运行状态、交付说明、运行手册、复刻进度总览、开发文档集）
  统一回 v1.0.0 完整基线定义。

## 验证方法要点

- 验收包刚启动会抢前台触发 USER_ACTIVE_IN_APP；先 `open -a "Mr. Day One"` 把 IDE 提到前台，再用 app 后台操作。
- 进程名 `michael-ide`，窗口在 AX 查询里时隐时现（页面重建现象），WINDOW_NOT_FOUND 时重新 windows，不要假设它关了。
- 工作区外写入（Application Support、Applications）在 IDE 沙箱里被拒；install 脚本的重跑机制会放开，直接用 Python 写 sqlite 会被判 readonly。

## 残留（切换尝试期间留下的验证痕迹）

- 一条测试会话 `mx5do8s0bghw`（「你好」/「安装版对话验证通过。」，创建于 2026-12-03 06:52）
  留在 AppData 的 `conversations.sqlite3`。IDE 沙箱拒绝写 Application Support，未能删除；库完整性 ok。用户可在应用内删除。
- 正式包 localStorage 里可能留着指向已停 mock 的 `openlumind.source.model` 假配置；回滚到完整前端后不再使用。
- 极简前端验收包 `OpenLumind Source Check.app` 已删除。

分支 `feat/local-client-runtime`，不合并 `main`。

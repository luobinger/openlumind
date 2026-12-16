# 2026-12-16 正文四色阅读配色、8 类信息卡片与旧字体开关移除收口

> 分支：`feat/skills-delivery-bundle`；最终代码提交：`fc759314`。本轮完成已提交变更、干净 worktree 覆盖安装与真机实测后的状态文档收口；未改动 `dev` / `main`，未 `git push`。

## 已提交演进链

以下提交均已在 `feat/skills-delivery-bundle` 上：

| 提交 | 主题 | 落地内容 |
| :--- | :--- | :--- |
| `820110ac` / `c77cbb6b` | `feat(ui): 移除正文正则猜词上色并落地三色阅读配色` / `fix(ui): 恢复阅读预览块级代码示例并覆盖代码主题断言` | 按方案 A 移除正文正则猜词自动上色与旧 `data-ol-guide` / `metric` / `clock` / `lead` 规则，正文仅按 Markdown DOM 结构判定；新增 `data-ol-heading`（独立整段加粗），收紧 `data-ol-lead`（段首/列表首加粗且后有有效内容）；补全实时预览块级 `<pre><code>` 示例并覆盖瓷白/石墨代码主题断言。 |
| `2abf77ed` | `feat(ui): 正文阅读配色 v4 三套四色体系与结构化第四色` | 落地三套四色体系（默认「画廊三原」+「宋瓷绯陶」+「霁紫鎏金」+「单色」），旧存储值自动回退；修复亮色标题对比度（`#1E4D8C`）；落地唯一结构化第四色 `ol-reading-meta`（超链接 + 列表首导视 `strong` 后紧邻的括号元信息），随流式更新、节点移除、单色与游戏模式清理；增强加粗/斜体/下划线与 `h2` 章节顶线/呼吸层次。提交内完成 420×900 / 1280×900 与两种旧存储值回退验证。 |
| `f01db95b` | `feat(ui): 落地正文信息卡片、3D 图标与输出契约` | 从本地 3D 图标母库精选 30 张 `128×128` 透明 WebP（总计 `144,222 B` / `140.8 KiB`）；新增 `cards.js` / `cards.css`，落地 8 类信息卡片渲染器（Callout + `ol-summary` / `ol-kpi` / `ol-cards` / `ol-spec` / `ol-compare` / `ol-steps` / `ol-check`），含 Solar 双层降级、流式防抖、XSS 拦截与畸形回退；接入 `prepare_dist.sh` 与 `product/server/prompts/answer_core.txt` 契约；同步 `reading.html` 预览与 `test_reading_settings_row.py` 守卫。 |
| `fc759314` | `fix(ui): 移除外观页旧字体开关并锁定系统字体` | 按方案 A 移除「系统设置 → 外观」旧需重启的「字体（新字体 / 旧版字体）」行，可见面板与设置搜索索引同步清除；界面字体统一锁定系统无衬线栈（游戏模式保留自身字体行为），只保留「阅读设置」字体入口；同步 `reading.html` 与守卫测试。 |

## 最终安装与实测（2026-12-16 16:24 覆盖安装）

- 安装源：`feat/skills-delivery-bundle` @ `fc759314cac57c44a6759a59a85eda37c40ddae5`，由干净独立 worktree 构建，不含主工作区未提交代码。
- 安装路径：`~/Applications/OpenLumind.app`。
- `lumind-ide` SHA-256：`943e22fa8d0396b83ff7b3e617ccd3657f0af9be7157bdb526ed868be0c9d0fc`。
- `openlumind-brain` SHA-256：`b8bc5e7acaac99ed145ab93c50e7d8041e7922f10fa008d32211c31090589c15`。
- 回滚点：`OpenLumind.app.bak-20261216-162404`。
- 构建/安装/校验：`install_app.sh build` exit 0（454s）；`install` exit 0（3s）；`verify` exit 0（1s）。
- 旧包清理：主仓及 worktree 构建目录 `.app` 残留清零；LaunchServices 仅注册 `~/Applications/OpenLumind.app`；用户数据 `~/.openlumind` 完整保留。
- 真机状态（安装后启动实测）：`lumind-ide`（PID `34662`）与 `openlumind-brain` 均运行于 `~/Applications/OpenLumind.app/Contents/MacOS/`；`/health` 返回 HTTP 200（`knowledge_chunks=2046`、`tools=92`、`tools_legacy_v3=144`）。
- 图标与资源复核：`product/release/frontend/ui/icons3d/` 共 30 张 WebP，全部为 `128×128`，合计 `144,222 B`（`140.8 KiB`）。

## 文档门禁

- `python3 -m json.tool design/status/current.json`：exit 0。
- `python3 product/recon/hygiene/test_status_consistency.py`：2/2 passed。
- `python3 product/recon/hygiene/test_doc_links.py`：3/3 passed（活跃日志保持 2 份，无断链）。
- `INDEX.md` 与 `website/public/INDEX.md` 逐字节一致。

## 范围与边界

- 上述 5 个代码提交均在 `feat/skills-delivery-bundle` 上；未合入 `dev` / `main`，未 `git push`。
- 主工作区仍有未提交的图片验收/修复改动，待后续单独收口；本次已装包不含该部分代码。
- 本次状态文档收口只处理状态/归档/索引文档，不暂存、不提交、不回退任何 `product/` 改动及其他未跟踪文件。

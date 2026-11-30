# mrday.one 明文 Web 版前端（对照/演示）

URL: `https://mrday.one/app/?demo=desktop&play=plan&wait=1&ns=desktop-play`
- 该 URL 返回**明文 SPA**：131KB `index.html`（SVG sprite）+ `/app/assets/*` 共 24 文件/8.6MB（已下载本目录）。
- 是**浏览器演示版**：带 `URLSearchParams` 处理 `demo=desktop&play=plan&ns=desktop-play` 参数；`main-DmNYA5uF.js`(120K) 比 dmg 解包版 `main-C4r2zwBm.js`(115K) 略新/大。
- index 引用 23 个 entry chunk（与 dmg 版一致）；动态 chunk（语言包/编辑器）不在 HTML 明文里，需从 JS 运行时加载——故 **dmg 解包版（recon/frontend_extract/out2，278 文件）更完整**，作为 openlumind 前端源。
- 用途：① 明文对照（无需解包即可读 index/SVG/entry JS）；② 若将来要"Web 演示模式"，直接 serve 本目录。

## desktop-plan URL（补充）
`https://mrday.one/app/?demo=desktop&play=plan&wait=1&ns=desktop-plan` 与 `desktop-play` 返回**完全相同的 128K HTML**（资源引用/标题一致）。`play=plan`/`ns=desktop-plan` 只是 main JS 的 `URLSearchParams` 运行时参数（驱动 demo 初始模式），HTML 层无额外内容 → 对复刻无新增信息。

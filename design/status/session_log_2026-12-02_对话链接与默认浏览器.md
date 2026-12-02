# 对话链接打不开：browser_page 补齐 + 改走默认浏览器（2026-12-02）

## 用户报的现象

点对话里的 `http://127.0.0.1:8123/`：先弹红色 toast「打不开：没拿到这个对话的浏览器页面」。用户确认这是 OpenLumind 的报错，并说把链接复制到本机浏览器能正常打开。附带要求：以后先在网页端验证再打包，别反复打正式包浪费时间。

## 根因与走过的弯路

三张真机截图对应三层错误，逐层打脸，都留在这里防止再走一遍：

1. **`没拿到这个对话的浏览器页面`**：实际 dist 的 `_0x140448` 调 `invoke('browser_page',{op:'get',conv})`，拿不到非空对象就 throw。0.14.7 基线的壳没有这条命令，invoke 抛错被吞成 null。→ 壳补 `browser_page`（`openlumind_compat.rs`），get/peek 返回非空、`main:false`、不带 blocked。
2. **`invalid args on ... expected a boolean`**：第一版把 `on` 做成字符串句柄，前端 `_0x23dedb` 把它原样传给 `browser_pane_tab(on: Option<bool>)`，Tauri 拒收。→ `on` 改成布尔 `true`。
3. **`面板接不上：Command browser_mirror_start not found`**：想让内置面板显示，补了 `browser_pane_tabs` + per-conv URL 状态，面板确实拿到地址（标签变「预览」、地址栏有值），但前端接着要 `browser_mirror_start` 把**真实浏览器窗口**镜像进面板——OpenLumind 没有那个窗口，这是一条不断冒新命令的无底洞。→ 整条 pane/mirror 伪装已撤销，不再往里补。

关键认知：官方把「打开链接」设计成「AI 控制真实浏览器窗口 + 镜像进面板」的完整机制。OpenLumind 没有真实窗口，伪造状态只会让前端越走越深。本机服务本就该用默认浏览器打开（assistant 回复里也是这么承诺的）。

## 最终修复

`product/recon/frontend_extract/ol_bootstrap.js`：捕获阶段 click 委托，只拦指向 loopback（localhost / 127.0.0.1 / 0.0.0.0 / [::1]）的 http(s) 链接，`stopPropagation` 挡住前端 browser_pane 链，直接 `invoke('plugin:opener|open_url',{url})` 用默认浏览器打开。没有 Tauri invoke（纯网页 preview）时不拦。标记 `__OL_LOCAL_LINK_OPENER__`。

- `product/scripts/prepare_dist.sh`：加一条 grep 校验，重建 dist 时钩子丢了会 fail。
- `product/app/src-tauri/src/openlumind_compat.rs` + `lib.rs`：`browser_page` 保留（原报错的根治，已验证）；`browser_pane_tab` 回 echo stub；撤销 `browser_pane_tabs` 与 PANE_URL 状态。
- `product/app/test/browser-page-wiring.test.mjs`：保留 browser_page 守卫，删掉 pane/mirror 第二跳断言。
- `product/app/test/browser-chat-link-opener.test.mjs`（新增）：钉住拦截命令、loopback 判定、stopPropagation、capture 阶段、prepare_dist 校验。

## 怎么验的

| 检查 | 结果 |
|---|---|
| `cargo check --offline` | Finished，无 error |
| `npm test` 全量 | 3958 条 / 3957 pass / 1 fail；唯一失败是既有 `truthfulness.test.mjs` 旧断言（规则已并入 truth_core，测试仍读 no_flattery.txt），非本轮回归 |
| 两个守卫 | 2 pass / 0 fail |
| 变异验证 | 去掉 `stopPropagation` → opener 守卫红；`browser_page` 去掉注册 / `on` 改字符串 → page 守卫红；均还原后绿 |
| `prepare_dist.sh` | OK — dist buildable，含钩子；`node --check` OK |
| **网页层行为验证**（preview + mock `__TAURI_INVOKE__`） | 本机链接 → 调 `plugin:opener|open_url({url:'http://127.0.0.1:8123/'})` 且未冒泡；外部 `https://mrday.one/...` → 不调 opener、正常导航。范围与拦截都正确 |
| `install_app.sh build` + `install` | 完成，bundle id `ai.openlumind`、authority `Lumind Local Signing`、files 1515 / knowledge 2046 / tools 142；`michael-ide` sha256 `1f0e884eadb888d7f3adbb6211dec6f0070f35ee274798a504c3ef0b7ccbdee3` |
| build 链确认 | `install_app.sh` build 前跑 `prepare_dist.sh`，钩子从源拷进 dist 再编进二进制，进包有保证 |

## 真机验收（已通过）

2026-12-02 18:14 用户本人在真机点 `http://127.0.0.1:8123/`：**默认浏览器打开游戏，无报错**。助手无法代替用户点（原生窗口后台点击被保护门拦），这一步由用户完成。

期间收到一份独立排查，说运行中的是 17:47 旧构建、修复（17:56 写钩子）没进包。核对时间线后确认那份分析说的是当时的实况，但随后又完整重建过：钩子源码 17:56:33 → dist bootstrap 17:58:55（含钩子）→ 二进制 18:02:33 构建、18:02:46 装到 `~/Applications`，sha256 `1f0e884e…`；进程 23694 从 `~/Applications` 起、在 18:02 之后。真机点验通过的正是这个新包。两份记录不冲突，是先后顺序。

## 其它

- 过程中起过 dev 包验证，造成 Dock 两个 OpenLumind。dev 包已从构建目录移到草稿目录，本机只留正式包。
- 8123 游戏服务在本轮用 IDE 终端重启过（`python3 -m http.server 8123`），与链接修复无关，是用户那条对话里的游戏所需。
- 改动未提交。用户没有要求 commit / 合并 main / 推送。

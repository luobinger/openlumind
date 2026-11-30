# 四项残留收口：worklog 队列 / 响应字段 / 标题品牌 / localStorage 配额（2026-11-30 第四会话）

上一轮留下的四个「未证」项逐个收口。这一轮的核心发现是：**它们不是四个独立的小问题，其中三个共用一条因果链**——注入的 bootstrap 早在几小时前就整段失效了，而产品因为 localStorage 里留着旧状态，看起来一切正常。

## 一、先修地基：bootstrap 一直是死的（H-0028）

`bea4ed6`（加 `/api/me` 兜底那次）吞掉了 `function fetchLocalPrompts() {` 这一行函数头，留下孤儿语句和一个多余的 `}`。整份 `ol_bootstrap.js` 语法错误 → 浏览器**整段不执行**；而它负责的事情（`michael_api` 指向本地、注入本地超管 token、config-mirror、官方域名改写、prompt/`/api/me` 兜底、UI→注册表同步）全都没在跑。之所以"看起来没事"：这些值上一次成功运行时已经写进 localStorage，并且一直留着。

判别实验（不依赖任何推断）：把 `michael_api` 改成死端口 `http://127.0.0.1:9999` 再启动 app，值**没有**被改回 → 脚本确实没执行。

修复与守卫：

- 补回函数头；`node --check` 通过（源码与内嵌副本两份都比）。
- `product/recon/bootstrap2/test_bootstrap.py`：解析检查、源码/内嵌副本一致、index.html 注入与本地标题、**带 stub webview 的行为 harness**（真跑一遍：标题改写、`michael_api`/token 写入、HTTP 结果补 `ok`、队列清道夫、配额护栏）。

## 二、worklog 队列为什么只涨不落（H-0029）

三轮真机 A/B（每轮重启 app 读 localStorage 队列条数）：

| 服务端行为 | 队列 | 结论 |
|---|---|---|
| 200（MSE 密封） | 367 → 369 | 不提交 |
| 200（明文） | 369 → 372 | 不提交 |
| 400（客户端代码里 400/413 会 commit） | 372 → 374 | 不提交 |

第三条否掉了「`.ok` 为空所以走了 400 分支」的猜测——**连 status 分支都没命中**，说明请求在传输层就已经失败。

加探针后真相是两层，先发现的那层不是根因：

1. **CORS（真根因之一）**：`_MSEMiddleware` 在 `CORSMiddleware` 之外自己写响应头，密封与明文两条分支都**没有 `Access-Control-Allow-Origin`**。`tauri://localhost` 是一个真实 origin，WKWebView 直接 `fetch reject: Load failed`——服务端明明 200，客户端四个遥测请求全挂。修复：所有经 MSE 出的响应统一带 `MSE_CORS_HEADERS`（含 allow-private-network）。修复后探针立刻出现 `fetch-result ok:true`。
2. **提交判据（真根因之二）**：CORS 修好后请求成功，但队列**仍然不提交**——这版 bundle 的遥测上传把响应包成非 Response 对象交给调用方，而 `po()`/`Ce()` 两个模块都用 `if (r && r.ok) commit()`，`.ok` 永远是 `undefined`。`__TAURI_INTERNALS__.invoke` 的 `ok` 归一化覆盖不到这条 fetch 路径（探针显示它走的正是 fetch）。

收口方式（不改混淆代码）：bootstrap 里加**队列清道夫**——亲眼看到某次 worklog POST 成功后记 `ol_worklog_acked`；下次启动把「早于该回执一分钟以上」的事件从客户端队列删掉；没有成功回执就一条都不动。事件本体已经在 `runtime/local_brain/sink/worklog.jsonl`，删的是重复副本。实测：**382 条 → 5 条**（首次启动即生效），第二次启动保持 5 条。

## 三、两个端点的真实响应字段（H-0030 / H-0031）

`/api/model-windows`、`/api/office-link/wanted` 的字段名此前只能靠猜。这轮把 0.14.31 的串表解开了（obfuscator 数组 + `_0x190a` 解码器，24k→35k 条），拿到端点字面量与调用点，再顺着 import 找到**未混淆**的实现：

```
/api/model-windows  →  {"w": {modelId: [windowTokens…]}, "e": {modelId: ["low","high"…]}}
                       客户端 Lt(): 只收 1024..2e7 的整数，排序去重
                       客户端 Rt(): 只收非空字符串（推理档位）
                       缓存键 michael_model_windows_v1，maxAge 6h
/api/office-link/wanted →  {"wanted": <真值门>}     // q9e(): !!(await r.json()).wanted
```

两个坑都实测到了：

- 旧 stub 返回 `{windows,list,data}` → 客户端拿不到表，上下文环退回 **128k 猜测**。现在按注册表 `reportedContext` 生成 `w`、按条目 `efforts` 生成 `e`。
- 旧 stub 的 `"wanted": []` 在 JS 里是**真值**，会让 office-link 轮询常开。现在返回 `false`。

守卫：`recon/localapi2` 用客户端解析语义（`_client_table_parse` 镜像 `Lt/Rt`）验收响应；`test_office_link_wanted_is_js_falsy` 直接调 node 求 `!!json.wanted`。

## 四、标题里的官方品牌（H-0032）

`tauri.conf.json` 写的是 `title: "OpenLumind"`、`hiddenTitle: true`，但运行窗口读作 `temp — Mr. Day One`。排查顺序本身就是结论：

1. `index.html` 的 `<title>` 已改 → 窗口标题不变；
2. i18n 表（`titlebar.title`，735 处）整批替换 → 窗口标题仍不变；
3. `document.title` 观察者 + IPC `set_title` 改写 → 仍不变（探针显示根本没有 `set_title` 调用）；
4. 最后在**混淆串表**里找到了它：`main-C4r2zwBm.js` 的 obfuscator 数组里有一个条目，解码后正好是 `Mr. Day One`——标题是「项目名 + ` — ` + 这条串」拼出来的。

关键细节：这张表用的是**自定义 base64 字母表** `abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/`，先自定义 base64 再 percent-decode 才还原文本；直接用标准 `atob`/`b64decode` 得到的是乱码，所以早先"文本替换品牌串"根本碰不到它。

修法：`recon/frontend_extract/patch_brand_table.py` 按同一套编码把该表项改写为 `OpenLumind`（幂等、`--check` 可审计）；`patch_brand.py` 同时覆盖 `index.html` 与 `*.html` 附属页面（session-popout / teach-overlay / overlay）。`recon/brand2/test_brand.py` 把两项检查都钉进全量套件。

## 五、localStorage 配额（H-0033）

实测基线：4,030,408 B / 5,242,880 B = **76.9%**（`chat-sessions.closed` 3.19 MB、`chat-sessions` 577 KB、`work-log.queue` 156 KB、`net-samples` 69 KB）。前三项里只有后两项是「我们自己的重复副本」。

两层处理：

- 队列清道夫（见二）让遥测不再累积；
- bootstrap 配额护栏：占用 ≥80% 时只清 `work-log.queue` / `net-samples` 中**整批都已存放 10 分钟以上**的条目，用户数据（会话、配置、模型列表）永不触碰，并写一条 `ol_quota_guard` 记录。

实测结果：队列清道夫生效后 **77.1% → 70.5%**（4.03 MB → 3.70 MB）。剩余部分是用户自己的聊天历史，属于用户数据，不清理。

## 六、验证与产物

- **窗口标题实测**：重装后窗口读作 `temp — OpenLumind`（`win_capture list-all`，锁屏下也能读；旧值 `temp — Mr. Day One`）。
- **队列实测**：382 条 → **4 条**并保持；localStorage 77.1% → **70.4%**（3.69 MB）。
- 安装产物：`~/Applications/OpenLumind.app`，二进制 sha256 `58b28742…`，签名 `Lumind Local Signing`。
- 全量套件：**89 文件 / 359 断言 / 19 node = 378 ALL GREEN**（新增 bootstrap2 9 条、brand2 3 条、localapi2 扩到 6 条）。
- 客户端重装链路首次脚本化：`product/scripts/install_app.sh {build|install|verify|rollback}`，带时间戳备份与身份校验。
- 客户端状态读取工具：`product/scripts/client_state.py`（含 `--queue`、`--key`、`--set`，UTF-16LE 解码、密钥打码）。

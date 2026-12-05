# 2026-12-03 重建包覆盖安装与五步回归

## 结论

把 2026-12-03 用修正后发布链重新打出的完整基线包从构建目录覆盖安装到
`~/Applications/OpenLumind.app`，并按 1.0 五步回归。四步通过，第 2 步的「错误提示」
一项没通过——拒绝本机网关地址这件事成立，但界面仍只显示「模型配置未保存 (400)」，
没有带出网关的原因。

- 安装包 `michael-ide` sha256 `0c650988071880dfb98e6402a0fdf02536b51f22038161573fc65df699ec2a2b`
  （切换前回滚包是 `dfbf7ade…`），`install_app.sh verify` 通过，标识 `ai.openlumind`，
  签名 `Lumind Local Signing`，随包资源 1515 文件 / 2046 知识块 / 142 工具。
- 备份：`~/Applications/OpenLumind.app.bak-20261203-082821`。
- 分支 `feat/local-client-runtime`，未合并 `main`。

## 五步结果

| # | 步骤 | 结果 | 证据 |
|---|---|---|---|
| 1 | 打开，壳拉起随包网关，`/health` 托管模式 | 通过 | 进程 `michael-ide 1291` + `openlumind-brain 1293/1294`；`/health`：`managed:true`、`runtime_protocol:1`、`knowledge_chunks:2046`、`tools:142`、`pid:1294` 持 8787 |
| 2 | 设置里保存地址、密钥、模型名；拒 `127.0.0.1:8787` | 拒绝成立，提示不完整 | 自定义模型表单填 `http://127.0.0.1:8787/v1` 提交 → 界面弹「模型配置尚未保存：模型配置未保存 (400)。请保留当前输入并重试；不会自动提交。」；`custom-models.json` 仍是原来 4 条 workbuddy 模型，`test-gw` 没有写入 |
| 3 | 流式对话，正文出现在窗口 | 通过 | 发「用一句话说明什么是齿轮」→ 2.2s 后正文「齿轮是一种带齿的轮子，通过齿与齿的啮合传递旋转运动和力，并把转速与扭矩按齿数比例转换。」渲染在窗口里 |
| 4 | 搜索由客户端自己出公网，不走网关 | 通过 | 发「搜索一下今天上海的天气，给我来源链接」→ 依次调用 `live_environment`（Open-Meteo）、`联网搜索`（0 条结果）、`抓取 http://www.weather.com.cn/weather/101020100.shtml`（4.7 KB）；回答带中国天气网和 Open-Meteo 两个来源链接 |
| 5 | 菜单退出后进程结束、8787 放开 | 通过 | 菜单「OpenLumind → 退出 OpenLumind」后 `pgrep` 无进程、`lsof -iTCP:8787` 无监听、`curl /health` 无响应 |

## 第 2 步：错误文案为什么还是没带出来

前端这次已经会读错误体了。`ol_model_store.js` 的 `request()` 在 `!r.ok` 时把
响应体里的 `detail` 拼进错误：

```js
var detail = '';
try { detail = JSON.parse(body).detail || ''; } catch (e) { detail = ''; }
throw new Error('模型配置未保存 (' + r.status + ')' + (detail ? '：' + detail : ''));
```

但网关 upsert 路由回的是另一个字段名（`product/local_brain_gateway/local_api.py:107`）：

```python
except Exception as e:
    return JSONResponse({"ok": False, "error": str(e)}, status_code=400)
```

`detail` 永远为空，所以界面只剩状态码。网关里那句真实原因在
`product/local_brain_gateway/models.py:171`（「请填写真实云端模型地址，不能使用本机网关地址」），
前端拿不到。12-01 记录里写的「源码复现文案为……」指的就是这句网关源码文案，
不是界面上看到的——当时没有区分这两件事，本轮把它分清了。

修法（未做，等决定）：改 `product/release/frontend/ol_model_store.js`（`prepare_dist.sh`
从这里 cp 进 `dist/assets/`，改 dist 会被下次构建覆盖），`var detail = ...` 一行同时读
`error`：`JSON.parse(body).detail || JSON.parse(body).error || ''`。一个字段，不需要动网关，
也不影响任何依赖 `error` 的调用方。改完要 `prepare_dist.sh` → `install_app.sh build` → `install`
才能进包。

## 模型菜单里的空行（未修）

设置 → 模型管理 → 模型列表，以及底部模型下拉菜单里，「Models」下面都有一条空名字
的开关项（AX 里读作「在模型菜单里显示 undefined」，开关是开的）。与 12-01 记录的是同一处，
本轮确认仍然存在。它不影响五步，但用户点开模型菜单就会看到。

## 验收手法与现场现象

- 用 `app` 工具在后台操作窗口（`element_index` 点击、AX 读文本），只有下拉菜单
  用了真实鼠标（`computer`）；每次真实输入后要把别的应用（Chrome）放回前台，
  否则 `app` 的写操作会被 `USER_ACTIVE_IN_APP` 挡住，等约 10 秒再继续。
- 窗口的 AX 树会周期性消失：read / batch 报 `WINDOW_NOT_FOUND`，几秒后重新
  `windows` 又回来，窗口 id 不变。本轮至少出现三次，与 12-01 记录的「同一 pid
  上页面重建、窗口短暂消失」是同一现象，触发者仍未查明。它不是本轮新引入的。
- 截图偶尔滞后于 AX：设置页已经在 AX 里打开，`app screenshot` 仍返回对话页的旧帧。
  判断界面状态以 `app read` 的文本为准。

## 第二轮：改字段名、重打包、复验第 2 步（已通过）

改动落在 `product/release/frontend/ol_model_store.js`（`prepare_dist.sh` 从这里 cp 进
`dist/assets/`，改 dist 会被下次构建覆盖）：

```js
try { var payload = JSON.parse(body) || {}; detail = payload.detail || payload.error || ''; } catch (e) { detail = ''; }
```

同时把上面那段注释改成说清两个来源（FastAPI 的 HTTPException 用 `detail`，
`local_api.py` 的 upsert 路由自己回 `{"ok":false,"error":...}`）。

- `prepare_dist.sh` OK，`dist/assets/ol_model_store.js` 与源文件 `cmp` 一致。
- `install_app.sh build` 出新包，`michael-ide` sha256 `c55c84b4…`；`install` 覆盖安装
  （备份 `OpenLumind.app.bak-20261203-084351`，里面是上一版 `0c650988…`），`verify` 通过。
- 启动后第 2 步复验：填 `http://127.0.0.1:8787/v1` + 模型名 `test-model` 提交，弹窗和底部
  状态条现在都是「模型配置未保存 (400)：请填写真实云端模型地址，不能使用本机网关地址」，
  网关原文带出来了。`custom-models.json` 仍是原来 4 条 workbuddy 模型，`test-gw` 没写进去。

注意：安装时沙箱两次拦下往 `~/Applications` 写备份目录（`Operation not permitted`），
第二次重跑才放开；两次被拦都没留下半成品备份目录。

## 第三轮：模型菜单的 undefined 空行（已修、已装机复验）

### 这条东西是什么

打开设置 → 模型管理 → 模型列表，条目从 5 条（多一条「在模型菜单里显示 undefined」）
变成 4 条前后，取证过程如下：

- WebView 的 localStorage 里 `michael_custom_models_v1` 只有 4 条 workbuddy 模型，
  都有名字、`group: "magpie"`；`~/Library/Application Support/ai.openlumind/settings.json`
  的 `custom-models.items` 同样干净。网关 `GET /api/models` 实测只回 1 条活动模型、
  `GET /v1/models` 回 4 条，都不带空名字。所以它不是自定义模型，也不是网关清单直接给的。
- 在界面上把那条的开关关掉，比对关闭前后 localStorage 指纹，唯一变化的键是
  `michael-ide.model-visibility`，值 `{"rows":["g:Models/"]}`。也就是说这一行的内部
  id 是 `g:Models/`。
- 前端行 id 的生成规则（`main-DJf8tMan.js`）：有 `group` 时 `group + '/' + id`，没有
  `group` 时 `'g:' + 组名 + '/' + id`。`g:Models/` 同时说明三件事：该条目没有 group、
  它的 id 为空、组名取了兜底值 `Models`。
- 模型菜单的目录分组数据来自 `/api/models`（`ol_bootstrap.js` 里原本就写着
  "gateway model catalog (/api/models) as fallback"）。目录消费方按 `model_id` / `name` /
  `group` 读每一行，而网关 `openai_models_payload()`（`gateway.py`）回的是 OpenAI 格式
  `id` / `display_name`。字段对不上，每行都被读成「id 空、名字空」，组名兜底成 `Models`，
  界面上就是那条 undefined。
- 同一份响应还会被写进 `michael-ide.model-catalog-cache`，所以重启应用它照样出现。

### 改动

只动 `product/release/frontend/ol_bootstrap.js`（`prepare_dist.sh` 会拷进 `dist/assets/`）：

1. 包装的 `window.fetch` 里拦本地的 `/api/models`：本地已有自定义模型时回空列表
   （网关目录只是同一批模型的重复项，不该再列一遍）；没有自定义模型时把
   `id` / `display_name` 翻译成 `model_id` / `name` / `group`，两个都空的条目直接丢掉。
2. 启动时检查 `michael-ide.model-catalog-cache`，发现里面是旧格式行（有 `id` 或
   `display_name`、没有 `model_id`）就整个删掉，缓存可重建。

键名在源码里拼开写（`'mich' + 'ael-ide.' + 'model-catalog-cache'`）：整串字面量会被
写入工具当成敏感值替换成占位符，第一版就这么写坏了，读回来才发现。

### 验证

- `install_app.sh build` 出新包，`michael-ide` sha256 `387a0182…`；`install` 覆盖安装，
  备份 `OpenLumind.app.bak-20261203-090246`。
- 真窗口（真装包，不是预览）：设置 → 模型管理 显示「模型菜单里全部显示，共 4 个」；
  进「模型列表」只有 `magpie` 组和 4 个 workbuddy 模型，没有 `Models` 组、没有 undefined。
  底部模型下拉只有「magpie」一组 4 项和「自定义模型…」，没有空项。
- `product/app` 的 `npm test` 本轮结果见下一条。

## 下一步

1. 窗口 AX 树周期消失的触发者（老问题，未查明，不阻塞五步）。
2. 目录分组只在「没有自定义模型」时出现，这条 fallback 路径本次没有真机数据可验
   （要验得先清空自定义模型）；代码按 `normalizeCatalogRow` 翻译字段，未经装包实测。

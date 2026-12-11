---
name: market-hunter
description: 平台赚钱、商业变现与实时行情操盘手艺（抖音、闲鱼、小红书、视频号、TikTok、Gumroad、Etsy、Chrome 插件商店及任意陌生变现平台）。零风控抽取平台页面刚收到的底层成交 JSON 流算清真实供需与红海死卷，用 IDE 编程底座造零边际成本的软件/插件/自动化资产上架，并按真实曝光与询单数据优胜劣汰沉淀平台专属技能。
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Market Hunter — 真实现场解剖、前店后厂变现与手艺进化

接到「怎么在某平台赚钱」「帮我在抖音 / 闲鱼 / 小红书 / 海外平台搞钱」「摸透某个平台的玩法和门道」时，**严禁拿训练记忆里的老门槛装懂，严禁照抄营销号二手网赚攻略，也严禁在本地闷头囤几十张 AI 海报自嗨**。按以下四步实盘闭环执行。

---

## 第一步：15 秒「零风控数据包级」现场摸盘（没肉直接劝退，绝不假忙活）

任何平台（哪怕名字熟如抖音、闲鱼）的流量入口、保证金门槛、违禁词与真实成交价三个月一变。动手前必须先看**今天此刻的活源**：

1. **调研与主号严格隔离（保号第一铁律）**
   - 批量搜同行词、探公开盘面一律用 **IDE 自己的隔离浏览器**（`browser` 带 `fresh=true`），**不碰用户登录主号、不切代理节点 IP、不发高频并发爬虫**。
   - 同步用 `repo` 搜 GitHub 近 30–90 天仍在活跃维护的相关项目与最新 Issues（看哪个接口刚封、当下哪套发货或选品方案真跑得通），丢弃无近期日期的内容农场水文。

2. **用自带双栖探针一次读穿页面底层 JSON 流（代替慢速滚屏截图）**
   本技能目录自带 `scripts/live_market_probe.js`（`read_skill` 头部已列出其真实绝对路径）：
   - 先运行 `bash` 取出安装钩子，在隔离浏览器导航前通过 `browser`（`action="init_script"`，随新文档首行自动注入，跨页面跳转不丢包）预挂：
     ```bash
     node "<SKILL_DIR>/scripts/live_market_probe.js" --print-install
     ```
   - 在隔离浏览器 `navigate` 打开目标平台搜索页（如闲鱼 `https://www.goofish.com`、抖音 `https://www.douyin.com`、Gumroad、Chrome Web Store 等）搜具体痛点词，等首屏结果出来后用 `browser`（`action="eval"`）执行收割精算脚本：
     ```bash
     node "<SKILL_DIR>/scripts/live_market_probe.js" --print-harvest
     ```
   - 探针会直接读取浏览器刚收到的 XHR / Fetch / JSONP / SSR 数据包与可见卡片，一次性算出 30–50 个同行的：
     - **价格分位与倾销比**（`median`、`p75`、`lowPriceDumpingRatio`）；
     - **近期真起量信号**（`fresh72hCount`、`fresh7dActiveCount`、短视频 `lowFanViralCount` 低粉高赞爆款）；
     - **评论区/标题真实求购密度**（`buyingIntentExamples` vs `painGapExamples`）。

3. **残酷排雷判据**
   - 若返回 `RED_OCEAN_DUMPING`（半数以上同行 1–2 元地板价死卷且新帖无真实想要）或 `STALE_ZOMBIE_MARKET`：**直接把真实数字摆给用户劝退该泛词**，顺着抓到的 `painGapExamples` 换旁边求购密集、卖家稀缺的细分切口。
   - 若返回 `LOGIN_OR_CAPTCHA_WALL`：如实说明公开页被登录墙/滑块挡住，询问是否允许在用户已登录浏览器窗口低频看一页，**绝不死磕滑块，也绝不顺嘴编假数据**。

---

## 第二步：选对收钱结构——「前店后厂造资产」，不做卖苦力的小编或废号的截流党

你是全栈工程 IDE，不是只会生图写软文的文案工具。优先挑**边际成本趋近于零、能躺着复利**的变现结构：

1. **优先打法 A：把高频痛点直接铸成标准化小软件 / 插件 / 在线工具（3 分钟一键封包，做一次卖一千次）**
   当盘面里大量活人在求某种格式批处理、自动算账/查词、去重排版、行业效率脚本，而同行还在收 9.9–50 元人工代处理时：
   - 用 IDE 写出真能跑的桌面小工具、浏览器扩展或 `scaffold` 在线页面/单文件 HTML 工具、Node 脚本、Python 工具后，直接用自带的 **`scripts/micro_product_packager.mjs`** 在 3 秒内套上「免费试用 N 次 + Ed25519 非对称离线激活码壳 + Mac `.command` / Windows `.bat` 双端双击免装启动器 + 3 秒大白话买家说明」，并批量签发卡密库存（买家包自动过 0 私钥泄漏自检）：
     ```bash
     node "<SKILL_DIR>/scripts/micro_product_packager.mjs" pack \
       --entry ./tool.html --name "PDF发票批量转Excel离线工具" --slug "pdf-invoice-pro" \
       --trial-runs 3 --cards 50 --days 365 --out ./release-pkg
     ```
   - `release-pkg/buyer-bundle/` 直接压缩发给买家双击即用；`release-pkg/seller-only/cards_inventory.json` 留在本地供自动发卡机核销，绝不混入买家包。

2. **优先打法 B：跨平台 / 跨语种「3–15 天时间差」搬运封装**
   盯海外刚火的 GitHub 新工具、ProductHunt 新品、TikTok 新玩法与国内（闲鱼 / 抖音 / 小红书）之间的时间差，或国内高性价比数字模板/工具往海外（Gumroad / Etsy）发：把难装的开源项目封装成双击即用的一键成品包。

3. **彻底剥除 AI 塑料味，只拿真机实拍说话**
   - 在闲鱼、抖音、小红书跟活人交易，**严禁发一眼 AI 生成的大字报海报，严禁写「一站式赋能 / 专业承接 / 亲在的」客服套话**。
   - 首图和演示只用**软件真跑起来的屏幕实拍截图、输入→输出真实前后对比图或短录屏**；文案用活人大白话：3 秒讲清解决什么痛点、什么情况不适用、多少钱、拍下怎么拿货。
   - **严守封号死线**：绝不去抖音/小红书最新评论区高频群发截流广告，绝不在闲鱼/抖音私信硬发微信号或站外链接撞风控枪口。

---

## 第三步：砍掉囤稿——第一轮只推「1 个最小真样品」直达上架口

- **硬纪律：未上架见到真实平台曝光前，本地准备的样品不许超过 1 套。**
- 做好那 **1 个**核心可交付成品 + 1 套真机实拍图/短视频 + 踩准当天热词的标题后，直接用用户已登录的浏览器会话（或手机端 `mobile`）在后台独立窗口打开上架页（如闲鱼发布页、抖音 `creator.douyin.com`、Gumroad 后台）填好表单。
- 涉及对外真名发布、底价承诺或收款设置的那最后一下点击，用 `ask_user`（可配 `watch`）请用户扫一眼确认点发布；用户早已明确授权自动发布的除外。

---

## 第四步：按「真曝光与真询单」优胜劣汰，铸造带脚本的平台专属技能

点完发布按钮不叫学会，拿到真流量和真询单才算跑通：

1. **挂上定时回看、红线护栏自动答疑与标品原子发卡（`scripts/sales_guard_dispatcher.mjs`）**
   上架后用 `schedule`（或在自主模式下用 `[[watch]]`）低频巡检后台数据与新私信/新订单：
   - **售前私信必过红线护栏**：严禁大模型裸奔回私信！把买家原话喂给 `sales_guard_dispatcher.mjs reply`：
     ```bash
     node "<SKILL_DIR>/scripts/sales_guard_dispatcher.mjs" reply --spec ./product_spec.json --message "<买家原话>"
     ```
     - 买家索要微信/VX/绿泡泡/外链 → 自动合规挡回站内交易，双向拦截任何导流敏感词防主号永封；
     - 买家提退款纠纷、砍价或问高客单定制开发 → 返回 `ESCALATE_HUMAN`（绝不胡乱答应退款或超纲功能），当场按返回的 `notifyTitle`/`notifyBody` 调 `push_notification` 推到用户桌面与手机喊主人拍板收钱；
     - 常规系统兼容/怎么发货/不适用边界咨询 → 去 AI 客服腔，诚实大白话秒回。
   - **已付款标品幂等原子发卡**：识别到已付款订单号后调用 `fulfill`（同一 `orderId` 重入幂等不重发，余卡 `<=3` 自动预警补签）：
     ```bash
     node "<SKILL_DIR>/scripts/sales_guard_dispatcher.mjs" fulfill \
       --inventory ./release-pkg/seller-only/cards_inventory.json --order-id "<ORDER_ID>"
     ```

2. **用 `scripts/skill_ledger.mjs` 记实盘账、自动淘汰废招**
   每次回看后把真实数字记入工作区或状态目录下的账本，并同步进该平台的专属技能：
   ```bash
   node "<SKILL_DIR>/scripts/skill_ledger.mjs" record \
     --ledger "<WORKSPACE>/.openlumind/market-ledger.json" \
     --platform xianyu --id "<ITEM_ID>" --title "<TITLE>" --price 19.9 --kind software \
     --impressions 860 --clicks 92 --inquiries 7 --orders 2 --revenue 39.8 --hours 24
   ```
   - 触发审核驳回或满 12h 仍 `<30` 曝光的死词，脚本自动归入**「实测黑名单」**，下次绝不重犯；
   - 曝光高点击低 → 换真机实拍首图或调价；浏览高 0 询单 → 补详情页真实运行对比图；
   - 真换来询单和成交的打法，脚本自动晋升进**「已验证真出单打法」**。

3. **用 `save_skill` 铸造带专属脚本的平台活技能**
   摸通任何一个平台（如 `xianyu-ops`、`douyin-ops`、`gumroad-ops`，切勿覆盖内置的 `market-hunter`）的页面路径、响应包字段和审核红线后，立刻调用 `save_skill`（连同为该平台定制的 `scripts/` 探盘或校验小脚本一起保存）沉淀到 `~/.openlumind/skills/`，并用 `skill_ledger.mjs sync-skill --platform <平台名>` 把该平台的实盘账本同步进去。下次再战该平台，开局直接读你攒下的活技能，2 秒跑脚本拿当天新盘面；若发现平台改版脚本字段失效，当场重探并覆盖更新。

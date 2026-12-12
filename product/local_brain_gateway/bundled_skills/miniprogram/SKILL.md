---
name: miniprogram
description: "做微信小程序时读，在说定技术栈之前读：「做个小程序」「把这个网页改成小程序」「小程序报错 / 真机不显示 / 审核被拒」，用 uni-app、Taro 一套代码出微信 / 支付宝 / 抖音小程序也读。讲项目结构和配置、和网页不一样的地方（没有 DOM、rpx、请求域名要在后台配、主包和分包体积、setData）、登录和支付要后台和资质、用微信开发者工具的命令行打开 / 预览 / 自动化真跑一遍并截图看、上传审核前自查。做手机网页（H5）不用读。"
---

# WeChat mini programs (微信小程序), and uni-app / Taro for several platforms

Use this when the user wants a mini program built, changed, debugged or readied for review. A mini program is not a web page: it runs inside WeChat with its own components, its own network rules and a size limit, and it is checked in WeChat DevTools and on a phone — not in a browser.

## Decide the stack first — before you say what you will build
- Only WeChat → native: WXML / WXSS / JS (or TS). Smallest package, every WeChat API, and what the official docs and examples use.
- WeChat plus other mini program platforms (支付宝, 抖音, 百度, QQ), or also H5 / an App from one codebase → uni-app (Vue 3) or Taro (React). Pick by what the user already knows and say the trade-off in one line: one more layer to debug, and platform-only APIs need conditional code.
- An existing project decides for you: `project.config.json` + `app.json` → native; `pages.json` + `manifest.json` → uni-app; `@tarojs/*` in package.json → Taro.
- A web site shown inside `<web-view>` is not a mini program build: it needs a non-individual account and a configured business domain. Only do it when the user asks for exactly that.

## Native project layout
- `app.json` — `pages` (every page listed; the first one is the home page), `window`, `tabBar` (2–5 items, icons as local files of at most 40 KB), `subPackages`, `"lazyCodeLoading": "requiredComponents"`, `"style": "v2"`, `"sitemapLocation": "sitemap.json"`.
- `app.js` (`App({ onLaunch() {}, globalData: {} })`), `app.wxss`, `sitemap.json`.
- `pages/<name>/<name>.js | .json | .wxml | .wxss` — four files per page; `Page({ data: {}, onLoad(query) {} })`.
- `project.config.json` — `appid`, `"compileType": "miniprogram"`, `setting`. Use the user's AppID (公众平台 → 开发管理 → 开发设置). Without one, `"appid": "touristappid"` runs only inside DevTools — no phone preview, no upload; say so.
- Reusable UI → custom components: `Component({ properties, data, methods })` with `"component": true` in its json, registered in `usingComponents`.

## What is different from the web — the things that break late
- No DOM, no `window` / `document`, no HTML tags. Use `<view> <text> <image> <scroll-view> <swiper> <button> <input> <picker>`; events are `bindtap` / `catchtap`; lists use `wx:for` with `wx:key`; conditions `wx:if`. Most npm packages written for browsers do not run.
- Layout unit `rpx` (750rpx = screen width). Flex and `position: fixed` work; page styles do not reach inside custom components unless the component opts in (`styleIsolation`).
- State changes only through `this.setData()`: keep each call small, set paths (`'list[3].done': true`), and never call it per frame in scroll or touchmove handlers — big payloads freeze the page.
- Network: `wx.request`, `uploadFile`, `downloadFile` and WebSocket reach only HTTPS domains listed in the admin (开发管理 → 开发设置 → 服务器域名; the domain must have an ICP filing). In DevTools you may untick 校验合法域名 (`"urlCheck": false`) to work against a test server, but phones and the released version still enforce the list, and a phone cannot reach your computer's localhost. Tell the user exactly which domains to add.
- Size: the main package is at most 2 MB and all packages together at most 20 MB. Put secondary pages in `subPackages`, load images from a CDN, compress what you bundle. DevTools → 详情 → 基本信息 shows the size.
- Local storage: `wx.setStorageSync`, about 10 MB per user. The page stack is at most 10 deep (`navigateTo`); tab pages only via `switchTab`.

## Login, user info, payment — they need a server and the right account
- Login: `wx.login()` → `code` → the user's server calls `jscode2session` with the AppSecret → the openid and session_key. The AppSecret never goes into the mini program. No server yet → say what is needed (a small backend, or 云开发 if the user already uses it).
- Avatar and nickname: `getUserProfile` no longer returns real data; use `<button open-type="chooseAvatar">` and `<input type="nickname">`.
- Phone number (`open-type="getPhoneNumber"`) needs a verified non-individual account and is charged per call. Payments (`wx.requestPayment`) need a 商户号 bound to the AppID and server-side order creation. Individual (个人) accounts cannot take payments and are refused many service categories — say this before the user plans around it.
- Privacy: APIs that touch personal data (location, photos, camera, clipboard, phone number…) only work after the 用户隐私保护指引 in the admin declares them; handle the authorization prompt (`wx.onNeedPrivacyAuthorization` / `wx.requirePrivacyAuthorize`). These rules have changed several times — confirm the current details in the official docs before you rely on them.

## Run it and look at it — WeChat DevTools from the command line
- CLI: macOS `/Applications/wechatwebdevtools.app/Contents/MacOS/cli`; Windows `cli.bat` in the DevTools install folder. It answers only when DevTools → 设置 → 安全设置 → 服务端口 is on; if a command says the port is closed, ask the user to switch it on once. DevTools not installed → ask the user to install 微信开发者工具 from the official site; until then you can build and lint, but you have not seen it run — say that.
- `cli open --project <absolute path>` opens it. After adding npm packages run `cli build-npm --project <path>` — packages must be built into the miniprogram_npm folder before pages can import them.
- Drive it like a user with `miniprogram-automator` (install it in the scratch folder, not in the project). Start `cli auto --project <path> --auto-port 9420`, then a short Node script:
  `const automator = require('miniprogram-automator'); const mp = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' }); const page = await mp.reLaunch('/pages/index/index'); await page.waitFor(800); const btn = await page.$('.submit'); await btn.tap(); console.log(await page.data()); await mp.screenshot({ path: 'shot.png' }); await mp.disconnect();`
  Catch errors with `mp.on('exception', …)` and `mp.on('console', …)`. Look at every screenshot with view_image: a blank page is a failure, not a pass.
- Phone preview: `cli preview --project <path> --qr-format image --qr-output qr.png`, then send the QR image to the user. DevTools must be logged in with a WeChat account that has developer rights on this AppID (`cli login --qr-format image --qr-output login.png` produces a login QR the user scans). When the change touches layout or native components, ask the user to check on both an iPhone and an Android phone.

## uni-app and Taro
- uni-app project from the command line: `npx degit dcloudio/uni-preset-vue#vite <dir>` (`#vite-ts` for TypeScript). `npm run dev:mp-weixin` writes `dist/dev/mp-weixin` — open that folder in DevTools, not the source folder; `npm run build:mp-weixin` writes `dist/build/mp-weixin`. Pages and the tab bar live in `pages.json`; use the `uni.*` APIs; platform-only code goes inside `// #ifdef MP-WEIXIN … // #endif`.
- Taro: `npx @tarojs/cli init <dir>`; `npm run dev:weapp` / `npm run build:weapp` write `dist/` — open `dist` in DevTools. Every page is registered in `app.config.ts`.
- The size limit and domain rules apply to the compiled output: measure the output folder, not the source.

## Before the user uploads for review
- Real AppID; server domains added; the privacy guideline matches the APIs used; test switches and noisy logging removed; size within limits; a real-phone preview without errors.
- Uploading a version (DevTools 上传, or `miniprogram-ci` with an upload key and IP allowlist) publishes it to the user's account: do it only when the user asks, and say the version number and description first.
- Common rejections: content hidden behind login with no preview; virtual goods paid inside the mini program on iOS; forced sharing or "share to unlock"; features in a category the account is not qualified for; absolute claims (最、第一、唯一) in promotional text.

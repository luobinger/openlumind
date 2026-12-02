// Chat 本机链接 opener 守卫：对话里的 http://127.0.0.1:PORT/ 链接必须走
// opener 在默认浏览器打开，绝不能掉进官方 browser_page -> browser_pane_tab ->
// browser_mirror_start 那条「控制真实浏览器窗口再镜像」的无底洞。
//
// 抓的真实缺陷（2026-12-02）：点对话里的本地链接先报「打不开：没拿到浏览器页面」，
// 补了 browser_page 后又报「面板接不上：Command browser_mirror_start not found」，
// 每补一个命令前端就再要下一个。OpenLumind 没有那个真实窗口，这条路走不通。
// 本机服务本就该在默认浏览器打开，bootstrap 在捕获阶段拦截直接调 opener。
//
// 这里钉的是**连接**：bootstrap 必须拦本机 http(s) 链接、必须调 opener 的 open_url、
// 必须挡住前端那条链（stopPropagation），且必须在 prepare_dist 校验里锁住不被重建冲掉。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const bootstrap = readFileSync(join(ROOT, "recon", "frontend_extract", "ol_bootstrap.js"), "utf8");
const prepare = readFileSync(join(ROOT, "scripts", "prepare_dist.sh"), "utf8");

// 注释里会引用旧链路，剥掉行注释再断言，避免「只在注释里留一句」照样绿。
const codeOnly = (src) => src.split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");
const boot = codeOnly(bootstrap);

test("chat 本机链接走 opener 在默认浏览器打开，不走 browser_mirror 无底洞", () => {
  const hook = /installLocalLinkOpener\(\)\s*\{([\s\S]*?)\n  \}\)\(\);/.exec(boot);
  assert.ok(hook, "bootstrap 里找不到 local-link opener 拦截钩子");
  const body = hook[1];

  // 1) 必须是捕获阶段监听，且不是异步之后才拦——要抢在前端 openLink 之前。
  assert.match(body, /addEventListener\(\s*['"]click['"]/, "没有 click 监听，拦截无从谈起");
  assert.match(body, /,\s*true\s*\)/, "必须在捕获阶段拦截，否则前端 openLink 先处理就晚了");

  // 2) 拦下来要挡住前端那条 browser_pane 链，并交给 opener。
  assert.match(body, /stopPropagation\(\)/, "没挡住冒泡：前端仍会走 browser_pane -> browser_mirror 报错");
  assert.match(body, /plugin:opener\|open_url/, "没调 opener 的 open_url：链接不会在默认浏览器打开");

  // 3) 只拦本机 http(s) 地址，应用内链接（mrday.one / openlumind://）不误伤。
  assert.match(body, /loopback|isLoopback/, "没有 loopback 判定：会把应用内链接也劫走");
  assert.match(body, /127\\?\.0\\?\.0\\?\.1/, "loopback 判定缺 127.0.0.1——正是用户报的链接形态");

  // 4) 没有 Tauri invoke（纯网页 preview）时不拦，页面行为不变。
  assert.match(body, /__TAURI_INVOKE__|__TAURI_INTERNALS__/, "没有判断原生 invoke 是否存在");

  // 5) prepare_dist 必须校验这个钩子，防止下次重建 dist 时补丁丢失。
  assert.match(codeOnly(prepare), /__OL_LOCAL_LINK_OPENER__/,
    "prepare_dist 没校验 opener 钩子：重建 dist 时补丁会静默丢失");
  assert.match(bootstrap, /__OL_LOCAL_LINK_OPENER__\s*=\s*true/, "钩子标记没落地");
});

// browser_page 接线守卫：对话里的链接点下去要能拿到浏览器页句柄。
//
// 抓的真实缺陷（2026-12-02）：实际运行的 dist 在 _0x140448 里
// `invoke('browser_page',{op:'get',conv})`，拿到空就抛「没拿到这个对话的浏览器页面」，
// 对话里任何链接都点不开。命令名在混淆串表里（索引 0x6995），而 wiring.test.mjs 的
// invoke→generate_handler 守卫只扫未混淆的 src/main.js —— 这一跳正好在它视野之外，
// 所以全套测试全绿、线上照样点不开。
//
// 这里钉的是**连接**不是实现：dist 靠这个 get 的结果活、壳必须提供它、get 必须回句柄。
// 删掉壳的注册，或把 get 改回空对象，这条就会红。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { extractBundleStrings } from "../build/bundle-strings.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_TAURI = join(HERE, "..", "src-tauri", "src");

// 注释里可以引用旧写法；剥掉行注释再断言，避免「删了代码只在注释留一句」照样绿。
const codeOnly = (src) => src.split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");

function mainBundle() {
  const baselineZip = join(HERE, "..", "..", "..", "design", "archive", "legacy-frontend-patch", "frontend-baseline.zip");
  return execFileSync(
    "python3",
    [
      "-c",
      "import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); names=sorted([n for n in z.namelist() if '/main-' in n and n.endswith('.js')], key=lambda n: z.getinfo(n).file_size, reverse=True); sys.stdout.buffer.write(z.read(names[0]))",
      baselineZip,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
}

test("对话链接依赖 browser_page.get，壳必须注册它并返回非空句柄", () => {
  // 前端这一侧：0.14.31 为字面量转义、0.14.32 起可能落入混淆字符串表，两者任一存在即成立。
  const bundle = mainBundle();
  const errPlain = "没拿到这个对话的浏览器页面";
  const errLiteral = "\\u6CA1\\u62FF\\u5230\\u8FD9\\u4E2A\\u5BF9\\u8BDD\\u7684\\u6D4F\\u89C8\\u5668\\u9875\\u9762";
  const hasFrontendErr =
    bundle.includes(errLiteral) ||
    bundle.includes(errPlain) ||
    extractBundleStrings(bundle, { canary: "browser_page" }).strings.includes(errPlain);
  assert.ok(hasFrontendErr,
    "dist 里找不到「没拿到这个对话的浏览器页面」——前端不再依赖 get，本守卫该退役了");

  // 壳这一侧：generate_handler! 必须注册 browser_page。
  const lib = codeOnly(readFileSync(join(SRC_TAURI, "lib.rs"), "utf8"));
  const handler = /generate_handler!\s*\[([\s\S]*?)\]/.exec(lib);
  assert.ok(handler, "找不到 generate_handler!——守卫失去落点");
  assert.match(handler[1], /\bbrowser_page\b/,
    "前端要 browser_page，壳却没注册：对话里的链接会报「打不开」，且只有运行时看得出来");

  // 返回形状这一侧：get/peek 分支必须给出 on 句柄、且不能带 blocked。
  // get 回空对象会让前端 if(!r) 直接 throw，和没注册是同一种故障。
  // Wave3C 起实现移到 browser_scope.rs 的 scope::page（compat 只剩一行委托）：
  // on 不再是布尔 true，而是宿主签发的数字句柄——前端执行器在 get 后要求
  // Number.isSafeInteger(on) && on>0，并把它覆写回 call 的 on/session/onSession；
  // pane_tab 侧收 Option<Value> 后 resolve(真实 scope)。只放行布尔或空的
  // 旧形状都会让绑定失效，所以这里在新落点钉同样的两条性质。
  const compat = codeOnly(readFileSync(join(SRC_TAURI, "openlumind_compat.rs"), "utf8"));
  const fn = /pub fn browser_page\([\s\S]*?\n\}/.exec(compat);
  assert.ok(fn, "openlumind_compat.rs 里找不到 browser_page 实现");
  assert.match(fn[0], /crate::browser::scope::page\(/,
    "browser_page 必须委托给 scope::page，没有真实句柄发放就拿不到页");
  const scopeRs = codeOnly(readFileSync(join(SRC_TAURI, "browser_scope.rs"), "utf8"));
  const pageFn = /pub fn page\([\s\S]*?\n\}/.exec(scopeRs);
  assert.ok(pageFn, "browser_scope.rs 里找不到 scope::page 实现");
  assert.match(pageFn[0], /"get"\s*=>/,
    "scope::page 的 get 分支没了——前端拿不到句柄");
  assert.match(pageFn[0], /"peek"\s*\|\s*"hello"/,
    "scope::page 的 peek 分支没了——前端探活拿不到句柄");
  // 只看 scope::page 这一支的返回：其它路径也带 on，若在整个模块里找，
  // 把 get 改坏照样绿（实测变异没被抓住），守卫就成了摆设。
  const arm = /Ok\(json!\(([\s\S]*?)\)\)/.exec(pageFn[0]);
  assert.ok(arm, "解析不到 scope::page 的返回表达式");
  assert.match(arm[1], /"on"\s*:\s*scope\.handle/,
    "get 的 on 必须是数字句柄（前端 Number.isSafeInteger 校验）；布尔 true 会被 resolve 拒绝，链接打不开");
  assert.doesNotMatch(arm[1], /"blocked"/,
    "get 返回带了 blocked：前端会把它当错误文本抛出来");
  assert.match(arm[1], /"main"\s*:\s*false/,
    "get 返回 main=true：前端会把句柄清空，等于没拿到页");

  // 嵌入式原生子 WKWebView 接线守卫：确保 browser_pane_tab / browser_pane_tabs /
  // browser_mirror_{start,stop,input} / embedded_browser_sync_bounds 全部注册并连通，
  // 防止回退到空 echo stub 导致点击上下文链接停在「运行一个服务来预览你的应用」。
  for (const cmd of [
    "browser_pane_tab",
    "browser_pane_tabs",
    "browser_mirror_start",
    "browser_mirror_stop",
    "browser_mirror_input",
    "embedded_browser_sync_bounds",
  ]) {
    assert.match(handler[1], new RegExp(`\\b${cmd}\\b`), `lib.rs 缺少嵌入式浏览器命令注册: ${cmd}`);
  }
  assert.match(
    compat,
    /crate::embedded_browser::handle_tab_op/,
    "openlumind_compat.rs 的 browser_pane_tab 必须委托给 embedded_browser::handle_tab_op，不能退回空 stub",
  );
  const parity = codeOnly(readFileSync(join(SRC_TAURI, "browser_parity.rs"), "utf8"));
  assert.match(parity, /crate::embedded_browser::tabs_snapshot/, "browser_pane_tabs 必须返回 embedded_browser::tabs_snapshot");
  assert.match(parity, /crate::embedded_browser::on_mirror_start/, "browser_mirror_start 必须委托 embedded_browser::on_mirror_start");
  assert.match(parity, /crate::embedded_browser::on_mirror_stop/, "browser_mirror_stop 必须委托 embedded_browser::on_mirror_stop");
  assert.match(parity, /crate::embedded_browser::on_mirror_nav/, "browser_mirror_input 必须转发工具栏导航到 embedded_browser::on_mirror_nav");
});

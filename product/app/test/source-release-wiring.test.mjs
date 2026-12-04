// 源码候选窗口的接线守卫。
//
// 这条测试防的不是拼写错误，而是这个仓库反复出现的那类事故：**代码写好了，却没有任何
// 东西调用它**。具体到这一块，真实缺陷长这样——窗口能列出会话，但发送按钮背后没有
// ai_chat_with_tools；或者取消按钮在，cancel_ai 却没接上，点停止只能干等。
// 两者都能构建通过、页面也看得出样子，只有真点点看才发现是空壳。
//
// 断言只钉「从这里能到达那里」：调用了哪个桌面命令、参数里有没有流式通道和取消 id。
// 不钉函数名、变量名或代码写法，正常重构不会把它弄红。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const source = readFileSync(new URL("source-release/main.js", root), "utf8");
const markup = readFileSync(new URL("source-release/index.html", root), "utf8");

/** 源码文本断言先剥注释：注释里常逐字引用被修掉的旧写法，不剥就永远是绿的。 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map(line => (line.includes("http:") || line.includes("https:") ? line : line.replace(/\/\/.*$/, "")))
    .join("\n");
}

const installScript = readFileSync(new URL("../scripts/install_app.sh", root), "utf8");
const code = stripComments(source);

test("正式发布链使用完整前端基线，不被极简源码前端替换", () => {
  const build = installScript.match(/^  build\)\n([\s\S]*?)^    ;;\n/m);
  assert.ok(build, "找不到 install_app.sh 的 build 分支");
  assert.match(build[1], /prepare_dist\.sh/,
    "build 没有 materialize 完整前端，正式窗口会退回空壳或极简界面");
  assert.doesNotMatch(build[1], /vite build --config source-release\/vite\.config\.js/,
    "build 用了 source-release 极简前端，正式窗口会失去完整 IDE 界面（图1问题）");
  assert.doesNotMatch(build[1], /tauri\.release-source\.conf\.json/,
    "build 用了源码候选配置，正式窗口会失去完整前端");
  assert.match(build[1], /tauri\.browser-bridge\.conf\.json/,
    "build 没带浏览器桥配置，侧车和扩展资源会丢失");
  const bridge = JSON.parse(readFileSync(new URL("src-tauri/tauri.browser-bridge.conf.json", root), "utf8"));
  for (const bin of ["automation-server", "openlumind-brain", "openlumind-browser-host"]) {
    assert.ok(JSON.stringify(bridge).includes(bin), `发布配置丢了侧车 ${bin}，浏览器桥或网关会缺失`);
  }
});

test("窗口用桌面壳的会话命令读取列表、分页消息", () => {
  assert.match(code, /invoke\(\s*['"]conversation_sessions_index['"]/);
  const window = code.match(/invoke\(\s*['"]conversation_transcript_window['"],\s*\{[\s\S]{0,240}?\}/);
  assert.ok(window, "没有调用 conversation_transcript_window，会话只能显示空壳");
  assert.match(window[0], /start/, "分页读取缺 start，加载更早的消息会重复或跳过");
  assert.match(window[0], /limit/, "分页读取缺 limit，长会话会整段灌进 WebView");
});

test("发送走真实流式命令，带取消 id 和事件通道", () => {
  assert.match(code, /import\s*\{[^}]*\bChannel\b[^}]*\}\s*from\s*['"]@tauri-apps\/api\/core['"]/,
    "没有引入 Channel，ai_chat_with_tools 的增量事件没有接收方");
  const call = code.match(/invoke\(\s*['"]ai_chat_with_tools['"],\s*\{[\s\S]{0,220}?\}\s*\)/);
  assert.ok(call, "发送没有调用 ai_chat_with_tools，界面看着能打字但模型永远不回应");
  assert.match(call[0], /onEvent:\s*channel/, "没把 Channel 传给命令，收不到 token 增量");
  assert.match(call[0], /config\s*[,}]/, "没有把 config 传给 ai_chat_with_tools，模型配置接不上");
  assert.match(call[0], /tools\s*[,}]/, "没有把工具定义传给模型，联网能力只剩空壳");
  assert.match(code, /cancelId:\s*requestId/, "config 里没有 cancelId，停止按钮无法让这轮请求退出");
  assert.match(code, /invoke\(\s*['"]cancel_ai['"],\s*\{\s*requestId/, "停止按钮没有接 cancel_ai");
});

test("搜索由客户端执行并回灌，不经过网关", () => {
  assert.match(code, /['"]web_search['"]/, "工具定义里没有 web_search");
  assert.match(code, /invoke\(\s*['"]web_search['"]\s*,\s*\{\s*query/, "模型要搜索时没有调用本机 web_search 命令");
  assert.match(code, /invoke\(\s*['"]web_fetch['"]\s*,\s*\{\s*url/, "模型要读页面时没有调用本机 web_fetch 命令");
  assert.match(code, /event\.kind\s*===\s*['"]toolCall['"]/, "没有接收 toolCall 事件，多轮工具循环起不来");
  assert.match(code, /tool_call_id\s*:/, "工具结果没有 tool_call_id，回灌会被模型当成陌生消息");
  assert.match(code, /round\s*<\s*maxToolRounds/, "工具循环没有轮数上限，坏模型会让客户端空转");
  assert.doesNotMatch(code, /fetch\(\s*['"]http:\/\/127\.0\.0\.1:8787/, "搜索走了本机网关，违反客户端自行出公网");
});

test("停止后立刻显示状态，不依赖命令是否报错", () => {
  const listener = code.match(/stop\.addEventListener\([\s\S]{0,220}?\}\);/);
  assert.ok(listener, "找不到停止按钮的监听");
  assert.match(listener[0], /cancelRequested\s*=\s*true/, "点停止没置标志：Rust 提前结束流不报错时循环不会停");
  assert.match(listener[0], /已停止生成/, "点停止没有立刻给用户状态文字");
});

test("消息只按文本渲染，不把模型输出当 HTML", () => {
  assert.match(code, /\.textContent\s*=/, "消息没有用 textContent 写入，模型输出可以注入标记");
  assert.doesNotMatch(code, /\.innerHTML\s*=/, "出现 innerHTML 赋值，工具结果和模型文本会变成可执行标记");
});

test("候选窗口不引用固定快照、旧预览产物或官方云地址", () => {
  assert.doesNotMatch(code, /frontend-baseline|dist-src|code\.mrday\.one|product\/sources/,
    "源码候选又接回了旧前端或云地址，解耦会被静默回滚");
  assert.match(markup, /src="\.\/main\.js"/, "页面没有加载维护中的入口脚本");
  for (const id of ["sessions", "messages", "composer", "send", "stop", "settings"]) {
    assert.match(markup, new RegExp(`id="${id}"`), `页面缺少 #${id}，交互部件接不上`);
  }
});

// 打包完成后必须回收中间文件。
//
// 真实事故：一次 build 在 target/ 下堆出 21G 中间目录，install 每次又在
// ~/Applications 留 85MB 备份，没有任何步骤回收。守卫钉的是「build 和 install
// 都真的调用了清理」——只写一个 clean_build_artifacts.sh 放在那里没人调用，
// 和没有清理脚本是一样的（这个仓库反复栽在"代码在但没接上"）。
// 同时钉清理脚本本身不碰产物和回滚点，免得"清中间文件"变成"清掉刚打的包"。
test("打包和安装结束后都会自动清理中间文件", () => {
  const cleaner = readFileSync(new URL("../scripts/clean_build_artifacts.sh", root), "utf8");
  for (const branch of ["build", "install"]) {
    const m = installScript.match(new RegExp(`^  ${branch}\\)\\n([\\s\\S]*?)^    ;;\\n`, "m"));
    assert.ok(m, `找不到 install_app.sh 的 ${branch} 分支`);
    assert.match(m[1], /clean_build_artifacts\.sh/,
      `${branch} 没有调用清理脚本：中间文件会一直堆着`);
    assert.match(m[1], /clean_build_artifacts\.sh[^\n]*--yes/,
      `${branch} 调用清理没带 --yes：默认试运行什么都不会删`);
  }
  // 清理脚本必须保留刚打好的产物和回滚点，否则"清理"会把下一次 install 的输入删掉。
  assert.match(cleaner, /release\/bundle\/macos\/OpenLumind\.app/,
    "清理脚本没有避开打包产物 .app");
  assert.match(cleaner, /keeping rollback point/,
    "清理脚本没有保留最新一份备份作回滚点");
});

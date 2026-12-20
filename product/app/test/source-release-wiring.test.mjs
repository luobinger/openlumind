// 纯源码正式发布链的接线守卫。
//
// 防止发布链静默回退到旧补丁链（prepare_dist.sh / frontend-baseline.zip）或
// 已归档的 source-release 极简壳；同时确保桌面端侧车配置与构建产物清理接线完整。
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const installScript = readFileSync(new URL("../scripts/install_app.sh", root), "utf8");
const tauriConf = JSON.parse(readFileSync(new URL("src-tauri/tauri.conf.json", root), "utf8"));

/** 源码文本断言先剥注释：注释里常逐字引用被修掉的旧写法，不剥就永远是绿的。 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map(line => (line.includes("http:") || line.includes("https:") ? line : line.replace(/\/\/.*$/, "")))
    .join("\n");
}

test("正式发布链使用纯源码 src-next/dist-next，不再调用旧补丁链 prepare_dist.sh", () => {
  const build = installScript.match(/^  build\)\n([\s\S]*?)^    ;;\n/m);
  assert.ok(build, "找不到 install_app.sh 的 build 分支");
  assert.match(build[1], /npm run verify:next/,
    "build 未执行 verify:next，正式包缺少纯源码全量校验");
  assert.match(build[1], /npm run build:next/,
    "build 未执行 build:next，正式包缺少 dist-next 产物");
  assert.doesNotMatch(build[1], /prepare_dist\.sh/,
    "build 仍在调用已归档的 prepare_dist.sh");
  assert.doesNotMatch(build[1], /source-release\/vite\.config\.js/,
    "build 引用了已归档的 source-release/vite.config.js");
  assert.doesNotMatch(build[1], /tauri\.release-source\.conf\.json/,
    "build 引用了旧源码候选配置");
  assert.match(build[1], /tauri\.browser-bridge\.conf\.json/,
    "build 没带浏览器桥配置，侧车和扩展资源会丢失");

  const bridge = JSON.parse(readFileSync(new URL("src-tauri/tauri.browser-bridge.conf.json", root), "utf8"));
  for (const bin of ["automation-server", "openlumind-brain", "openlumind-browser-host"]) {
    assert.ok(JSON.stringify(bridge).includes(bin), `发布配置丢了侧车 ${bin}，浏览器桥或网关会缺失`);
  }
});

test("tauri.conf.json 默认构建链已切流至 ../dist-next", () => {
  assert.equal(tauriConf.build?.frontendDist, "../dist-next");
  assert.equal(tauriConf.build?.devUrl, "http://127.0.0.1:5175");
  assert.equal(tauriConf.build?.beforeDevCommand, "npm run dev:next -- --host 127.0.0.1 --port 5175 --strictPort");
  const hook = tauriConf.build?.beforeBuildCommand ?? "";
  assert.match(hook, /next_acceptance_gate\.sh/,
    "beforeBuildCommand 必须接入 Next 验收门禁，否则直接 tauri build 会绕过正式构建保护");
  assert.match(hook, /&&\s*npm run build:next\s*$/, "beforeBuildCommand 仍须产出 dist-next");
  assert.ok(hook.indexOf("next_acceptance_gate.sh") < hook.indexOf("npm run build:next"),
    "验收门禁必须先于 build:next 执行");
  assert.equal(tauriConf.identifier, "ai.openlumind");
  assert.equal(tauriConf.productName, "OpenLumind");
});

test("src-next 关键入口不引用旧快照、旧预览产物或官方云地址", () => {
  const entries = [
    "src-next/index.html",
    "src-next/main.tsx",
    "src-next/app/App.tsx",
    "src-next/app/bootstrap.ts",
  ];
  for (const rel of entries) {
    assert.ok(existsSync(new URL(rel, root)), `缺少纯源码入口 ${rel}`);
    const content = stripComments(readFileSync(new URL(rel, root), "utf8"));
    assert.doesNotMatch(
      content,
      /frontend-baseline|dist-src|code\.[\w.-]+\.one\b|product\/sources/,
      `${rel} 出现旧快照或云地址回退引用`,
    );
  }
});

// 打包完成后必须回收中间文件，同时保留产物 .app 与回滚点。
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
  assert.match(cleaner, /release\/bundle\/macos\/OpenLumind\.app/,
    "清理脚本没有避开打包产物 .app");
  assert.match(cleaner, /keeping rollback point/,
    "清理脚本没有保留最新一份备份作回滚点");
});

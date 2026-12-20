import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { auditNextIpc } from "../scripts/audit-next-ipc.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../src-next");

// 复用真实 SDK 及 Rust 注册表。输入只是解析器源码样本，不执行 IPC 或改写工作树。
function audit(source) {
  const sdk = ts.sys.readDirectory(join(root, "core/ipc"), [".ts"]);
  const files = new Map(sdk.map((path) => [path, readFileSync(path, "utf8")]));
  const excluded = 'import {ipc} from "@/core/ipc"; ipc.files.clipboardFilePaths();';
  files.set(join(root, "core/ipc/internal.ts"), excluded);
  files.set(join(root, "schema.generated.ts"), excluded);
  files.set(join(root, "callers.ts"), source);
  return auditNextIpc(files);
}

// 拆出项目搜索处理器时手写同形端口会抹掉 SDK 签名，搜索面板仍命中，去重总数看不出漏计。
test("BH63 项目搜索在 Agent 和搜索面板两条业务路径均可静态追溯", () => {
  const sites = auditNextIpc().commands.search_in_project;
  for (const feature of ["agent", "search"]) {
    assert.ok(sites.some(site => site.startsWith(`features/${feature}/`)), `${feature} 未追溯到 search_in_project`);
  }
});

test("只统计真实调用，别名、可选端口、裸 invoke 和 Wave3 式参数透传按 Rust 名去重", () => {
  // 旧统计会漏掉局部别名 invokeImpl("session_summary_write") 和非空断言后的调用。
  const result = audit(`
    import { ipc as sdk, invokeCommand, type IpcCommandName } from "@/core/ipc";
    const { readDir: list } = sdk.files;
    list?.({ path: "." });
    sdk.files["readDir"]({ path: "." });
    const opts: Partial<Pick<typeof sdk.files, "grantReadPath" | "pathKinds">> = sdk.files;
    opts?.pathKinds?.({ paths: [] });
    const security = { local: sdk.localDiscovery };
    security.local!.localModelsDiscover();
    const raw = invokeCommand;
    raw("hide_main_window");
    const annotated: () => Promise<string | null> = sdk.files.homeDir;
    annotated();
    const command = "git_worktree_list";
    sdk.invoke(command, { root: "." });
    declare const injected: ((command: string) => Promise<unknown>) | undefined;
    const forward = injected ?? ((name: string) => sdk.invoke(name as IpcCommandName));
    forward("session_summary_write");
    const deps: { invoke(cmd: string): Promise<unknown> } = { invoke: forward };
    deps.invoke("rea_module_state");
    declare const dynamic: IpcCommandName;
    sdk.invoke(dynamic);

    // sdk.files.grantReadPath({path:"."});
    const unused = sdk.files.grantReadPath;
    const text = 'sdk.files.grantReadPath()';
    const similar = { invoke(_command: string) {}, files: { grantReadPath() {} } };
    similar.invoke("grant_read_path");
    similar.files.grantReadPath();
    const invokeImpl = (ignored: string) => sdk.invoke("hide_main_window");
    invokeImpl("grant_read_path");
  `);
  assert.deepEqual(Object.keys(result.commands), [
    "git_worktree_list", "hide_main_window", "home_dir", "local_models_discover", "path_kinds",
    "rea_module_state", "read_dir", "session_summary_write",
  ]);
  assert.equal(result.commands.read_dir.length, 2);
  assert.equal(result.unresolved.length, 2);
  assert.equal(result.count + result.remaining.length, result.total);
  assert.equal(result.total, 557);
  assert.deepEqual(result.native, {});
});

test("只计已调用插件方法，区分插件、核心拖放事件与同名普通对象", () => {
  // 若只扫 transport 的导出会误报 download、install；只扫直接调用会漏掉可注入的默认端口。
  const result = audit(`
    import {
      openDesktopStore, checkAppUpdate, listenWindowFileDrop, sendNativeNotification,
      createTauriIpcTransport, relaunchApp, openExternalUrl,
    } from "@/core/ipc";
    const store = await openDesktopStore("sample.json");
    await store?.get("key");
    await store?.close?.();
    const update = await checkAppUpdate();
    await update?.downloadAndInstall();
    const ignored = update?.install;
    const native: { send(options: {title: string}): Promise<boolean> } = {send: sendNativeNotification};
    await native.send({title:"sample"});
    function controller(): {relaunch(): Promise<boolean>} {
      const relaunch = relaunchApp;
      return {relaunch};
    }
    await controller().relaunch();
    await listenWindowFileDrop(() => {});
    const raw = createTauriIpcTransport();
    await raw.invoke("plugin:opener|open_url");
    await openExternalUrl("");
    const other = { get() {}, install() {} };
    other.get();
    other.install();
  `);
  assert.deepEqual(Object.keys(result.native), [
    "api/webview.onDragDropEvent", "plugin-notification.sendNotification",
    "plugin-opener.openUrl", "plugin-process.relaunch", "plugin-store.close", "plugin-store.get",
    "plugin-store.load", "plugin-updater.check", "plugin-updater.downloadAndInstall",
  ]);
  assert.equal(result.native["plugin-opener.openUrl"].length, 2);
  assert.equal(result.pluginCount, 5);
  assert.equal(result.pluginMethodCount, 8);
  assert.deepEqual(result.pluginGroups["plugin-updater"], ["check", "downloadAndInstall"]);
  assert.equal(result.count, 0);
});

// V 组 · 审核报告⑦第 1 步：Next 主界面 UI 主线程心跳（watchdog_beat）接线与生命周期。
//
// 全部使用隔离假时钟、假 Tauri 宿主（`__TAURI_INTERNALS__.invoke` 记录 IPC）与临时事件源；
// 不读取真实用户数据/凭据、不启动桌面应用、不外连、不改 Rust 阈值。
// 崩溃风暴熔断与真实内存采样继续复用 Rust `watchdog.rs` 既有测试，这里只补未接的 UI 心跳。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { register } from "tsx/esm/api";

register();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, "..");
const SRC_NEXT = join(APP_ROOT, "src-next");
const TAURI_SRC = join(APP_ROOT, "src-tauri", "src");

const {
  WATCHDOG_BEAT_INTERVAL_MS,
  WATCHDOG_STALL_THRESHOLD_MS,
  createWatchdogHeartbeat,
  mountWatchdogHeartbeat,
} = await import("../src-next/app/watchdogHeartbeat.ts");

const flush = () => new Promise((resolveFlush) => setImmediate(resolveFlush));

function parseTsFile(filePath) {
  const text = readFileSync(filePath, "utf8");
  const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, kind);
}

function readRustConst(source, name) {
  const match = source.match(new RegExp(`pub const ${name}:\\s*\\w+\\s*=\\s*([0-9_]+)`));
  assert.ok(match, `watchdog.rs 缺少常量 ${name}`);
  return Number(match[1].replaceAll("_", ""));
}

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type) {
      const bucket = listeners.get(type);
      if (!bucket) return 0;
      let fired = 0;
      for (const listener of [...bucket]) {
        listener();
        fired += 1;
      }
      return fired;
    },
    listenerCount(type) {
      if (type === undefined) {
        return [...listeners.values()].reduce((total, bucket) => total + bucket.size, 0);
      }
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function createFakeDocument(visibilityState = "visible") {
  return {
    visibilityState,
    ...createEventTarget(),
  };
}

function createFakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const created = [];
  const cleared = [];

  const api = {
    setInterval(handler, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { handler, ms, nextAt: now + ms });
      created.push({ id, ms });
      return id;
    },
    clearInterval(id) {
      cleared.push(id);
      timers.delete(id);
    },
  };

  return {
    api,
    created,
    cleared,
    get now() {
      return now;
    },
    get activeCount() {
      return timers.size;
    },
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        let dueId = null;
        let dueAt = Infinity;
        for (const [id, timer] of timers) {
          if (timer.nextAt <= target && timer.nextAt < dueAt) {
            dueAt = timer.nextAt;
            dueId = id;
          }
        }
        if (dueId === null) break;
        const timer = timers.get(dueId);
        now = timer.nextAt;
        timer.nextAt += timer.ms;
        timer.handler();
        await flush();
      }
      now = target;
      await flush();
    },
  };
}

/**
 * 模拟真实 Tauri WebView 宿主全局：window.__TAURI_INTERNALS__.invoke 记录所有 IPC。
 * 不向被测模块注入任何选项，走的就是 App 生产调用 `mountWatchdogHeartbeat()` 的默认路径。
 */
function installFakeHost(t, options = {}) {
  const { tauri = true, visibility = "visible", invokeImpl } = options;
  const clock = createFakeClock();
  const doc = createFakeDocument(visibility);
  const win = createEventTarget();
  const calls = [];

  const internals = {
    invoke(command, args, invokeOptions) {
      calls.push({ command, args, options: invokeOptions });
      if (invokeImpl) return invokeImpl(command, args, calls.length, invokeOptions);
      return Promise.resolve(undefined);
    },
  };
  if (tauri) {
    win.__TAURI_INTERNALS__ = internals;
  }

  const saved = new Map();
  const remember = (key) => {
    if (!saved.has(key)) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  };
  const define = (key, value) => {
    remember(key);
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
      enumerable: false,
    });
  };
  const remove = (key) => {
    remember(key);
    delete globalThis[key];
  };

  define("window", win);
  define("document", doc);
  define("setInterval", clock.api.setInterval);
  define("clearInterval", clock.api.clearInterval);
  if (tauri) {
    define("__TAURI_INTERNALS__", internals);
    remove("__TAURI__");
  } else {
    remove("__TAURI_INTERNALS__");
    remove("__TAURI__");
  }

  const handles = [];
  let restored = false;
  const host = {
    clock,
    doc,
    win,
    calls,
    internals,
    mount(mountOptions = {}) {
      const handle = mountWatchdogHeartbeat(mountOptions);
      handles.push(handle);
      return handle;
    },
    restore() {
      if (restored) return;
      restored = true;
      for (const handle of handles.splice(0).reverse()) {
        try {
          handle.dispose();
        } catch {
          // 清理期错误不掩盖测试结论。
        }
      }
      for (const [key, descriptor] of [...saved.entries()].reverse()) {
        if (descriptor) {
          Object.defineProperty(globalThis, key, descriptor);
        } else {
          delete globalThis[key];
        }
      }
    },
  };
  t.after(() => host.restore());
  return host;
}

describe("V 审核⑦第1步 · Next watchdog 心跳接线", () => {
  test("App 事件桥真实挂载 mountWatchdogHeartbeat，前端不重复调用终止记录/内存采集", () => {
    const appPath = join(SRC_NEXT, "app", "App.tsx");
    const appSourceFile = parseTsFile(appPath);
    const bridgePath = join(SRC_NEXT, "app", "useKernelEventBridge.ts");
    const bridgeSourceFile = parseTsFile(bridgePath);

    const importedName = (sourceFile, exportedName, moduleSuffix) => {
      for (const statement of sourceFile.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
          continue;
        }
        const specifier = statement.moduleSpecifier.text;
        if (!specifier.endsWith(moduleSuffix)) continue;
        const bindings = statement.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings)) continue;
        for (const element of bindings.elements) {
          if ((element.propertyName ?? element.name).text === exportedName) {
            return element.name.text;
          }
        }
      }
      return null;
    };

    const bridgeHookName = importedName(
      appSourceFile,
      "useKernelEventBridge",
      "useKernelEventBridge",
    );
    assert.ok(
      bridgeHookName,
      "App.tsx 必须导入并调用 useKernelEventBridge，由事件桥挂载看门狗心跳",
    );
    let bridgeHookCalls = 0;
    const visitHookCall = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === bridgeHookName
      ) {
        bridgeHookCalls += 1;
      }
      ts.forEachChild(node, visitHookCall);
    };
    visitHookCall(appSourceFile);
    assert.equal(bridgeHookCalls, 1, "App.tsx 应恰好调用一次 useKernelEventBridge");

    let localMountName = null;
    let importedFrom = null;
    for (const statement of bridgeSourceFile.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
        continue;
      }
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.endsWith("watchdogHeartbeat")) continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const exportedName = (element.propertyName ?? element.name).text;
          if (exportedName === "mountWatchdogHeartbeat") {
            localMountName = element.name.text;
            importedFrom = specifier;
          }
        }
      }
    }
    assert.ok(
      localMountName,
      "useKernelEventBridge.ts 必须从 app/watchdogHeartbeat 导入 mountWatchdogHeartbeat",
    );
    assert.match(importedFrom, /watchdogHeartbeat$/);

    let mountCalls = 0;
    let insideScopeStoreAdd = false;
    let insideUseEffect = false;

    const visitApp = (node, ancestors) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === localMountName
      ) {
        mountCalls += 1;
        const parent = ancestors[ancestors.length - 1];
        if (
          parent &&
          ts.isCallExpression(parent) &&
          parent.arguments.includes(node) &&
          ts.isPropertyAccessExpression(parent.expression) &&
          parent.expression.name.text === "add" &&
          parent.expression.expression.getText(bridgeSourceFile) === "scopeStore"
        ) {
          insideScopeStoreAdd = true;
        }
        if (
          ancestors.some(
            (ancestor) =>
              ts.isCallExpression(ancestor) &&
              ts.isIdentifier(ancestor.expression) &&
              ancestor.expression.text === "useEffect",
          )
        ) {
          insideUseEffect = true;
        }
      }
      ts.forEachChild(node, (child) => visitApp(child, [...ancestors, node]));
    };
    visitApp(bridgeSourceFile, []);

    assert.equal(mountCalls, 1, "事件桥应恰好挂载一次 UI 心跳（重复挂载由模块引用计数兜底）");
    assert.equal(insideScopeStoreAdd, true, "心跳句柄必须进入 scopeStore.add(...)，随 effect 卸载释放");
    assert.equal(insideUseEffect, true, "挂载必须位于 useEffect 生命周期内");

    const modulePath = join(SRC_NEXT, "app", "watchdogHeartbeat.ts");
    const moduleFile = parseTsFile(modulePath);
    const importSpecifiers = [];
    let sawSdkBeat = false;
    let sawWorker = false;
    const visitModule = (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        importSpecifiers.push(node.moduleSpecifier.text);
      }
      if (ts.isNewExpression(node) && node.expression.getText(moduleFile) === "Worker") {
        sawWorker = true;
      }
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === "beat" &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "watchdog"
      ) {
        sawSdkBeat = true;
      }
      ts.forEachChild(node, visitModule);
    };
    visitModule(moduleFile);

    assert.ok(importSpecifiers.includes("../core/ipc"), "必须经 core/ipc SDK 调用，不得绕过 SDK");
    assert.equal(
      importSpecifiers.some((specifier) => specifier.startsWith("@tauri-apps")),
      false,
      "业务模块禁止直接导入 @tauri-apps/*（TAURI_IMPORT_BOUNDARY 白名单之外）",
    );
    assert.equal(sawWorker, false, "不得用 Worker/后台线程替 UI 主线程发心跳");
    assert.equal(sawSdkBeat, true, "模块必须调用 SDK 的 client.watchdog.beat()");

    // 原生终止记录与内存采集已由 Rust 负责，Next 业务代码不得重复调用。
    const forbiddenNames = new Set([
      "watchdog_footprint",
      "watchdog_webcontent_terminated",
      "footprint",
      "webcontentTerminated",
    ]);
    const offenders = [];
    const scanDir = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(fullPath);
        } else if (/\.(ts|tsx|mts|js|jsx|mjs)$/.test(entry.name)) {
          const relativePath = fullPath.slice(SRC_NEXT.length + 1).replace(/\\/g, "/");
          if (relativePath.startsWith("core/ipc/")) continue; // SDK 声明与生成层本身
          const sourceFile = parseTsFile(fullPath);
          const visit = (node) => {
            if (
              (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
              forbiddenNames.has(node.text)
            ) {
              offenders.push(`${relativePath}: "${node.text}"`);
            }
            if (ts.isPropertyAccessExpression(node) && forbiddenNames.has(node.name.text)) {
              offenders.push(`${relativePath}: .${node.name.text}`);
            }
            ts.forEachChild(node, visit);
          };
          visit(sourceFile);
        }
      }
    };
    scanDir(SRC_NEXT);
    assert.deepEqual(
      offenders,
      [],
      "Next 业务代码不得调用 watchdog_footprint / watchdog_webcontent_terminated",
    );
  });

  test("UI 心跳节奏与 Rust 真实常量一致，原生熔断与既有 Rust 测试保持不变", () => {
    const watchdogRs = readFileSync(join(TAURI_SRC, "watchdog.rs"), "utf8");
    assert.equal(WATCHDOG_BEAT_INTERVAL_MS, readRustConst(watchdogRs, "CHECK_INTERVAL_MS"));
    assert.equal(WATCHDOG_STALL_THRESHOLD_MS, readRustConst(watchdogRs, "STALL_THRESHOLD_MS"));
    assert.ok(WATCHDOG_BEAT_INTERVAL_MS > 0);
    assert.ok(
      WATCHDOG_BEAT_INTERVAL_MS * 2 < WATCHDOG_STALL_THRESHOLD_MS,
      "8s 阈值内应至少有多个心跳周期，避免单拍抖动误报",
    );

    assert.equal(readRustConst(watchdogRs, "WEBCONTENT_STORM_WINDOW_MS"), 60_000);
    assert.equal(readRustConst(watchdogRs, "WEBCONTENT_STORM_MAX_RELOADS"), 3);
    for (const rustTestName of [
      "webcontent_termination_reloads_only_crashed_webview_and_logs",
      "webcontent_termination_logs_reload_failure_without_panicking",
      "webcontent_storm_guard_breaks_infinite_reload_loop_and_recovers",
      "webcontent_storm_guard_isolates_multiple_windows",
    ]) {
      assert.ok(
        watchdogRs.includes(`fn ${rustTestName}()`),
        `watchdog.rs 既有崩溃风暴/终止测试 ${rustTestName} 不得被删除`,
      );
    }

    const libRs = readFileSync(join(TAURI_SRC, "lib.rs"), "utf8");
    assert.match(libRs, /watchdog::spawn_watchdog\(\)/);
    assert.match(libRs, /on_web_content_process_terminate/);
    assert.match(libRs, /watchdog::handle_webview_terminated/);
  });

  test("Tauri 桌面真实宿主路径：挂载即拍并按 2s 周期调用 watchdog_beat，卸载后停止", async (t) => {
    const host = installFakeHost(t, { tauri: true });
    const handle = host.mount();
    await flush();

    assert.equal(host.calls.length, 1, "挂载后应立即建立一次基线心跳");
    assert.equal(host.calls[0].command, "watchdog_beat");
    assert.deepEqual(host.calls[0].args, {});
    assert.equal(host.clock.created.length, 1);
    assert.equal(host.clock.created[0].ms, WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(host.doc.listenerCount("visibilitychange"), 1);
    assert.equal(host.win.listenerCount("pageshow"), 1);
    assert.equal(host.win.listenerCount("focus"), 1);

    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS - 1);
    assert.equal(host.calls.length, 1, "未到周期不得多发");
    await host.clock.advance(1);
    assert.equal(host.calls.length, 2, "到 2s 周期发第二拍");
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS * 3);
    assert.equal(host.calls.length, 5, "连续 3 个周期各发一拍");
    assert.equal(
      host.calls.every((call) => call.command === "watchdog_beat"),
      true,
      "只允许 watchdog_beat，不得调用 footprint / webcontent_terminated",
    );

    handle.dispose();
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS * 5);
    assert.equal(host.calls.length, 5, "dispose 后不得继续发拍");
    assert.equal(host.clock.activeCount, 0, "dispose 必须清理定时器");
    assert.equal(host.doc.listenerCount(), 0, "dispose 必须移除 document 监听");
    assert.equal(host.win.listenerCount(), 0, "dispose 必须移除 window 监听");
  });

  test("非 Tauri 浏览器预览负例：不建定时器、不监听、不发任何 IPC", async (t) => {
    const host = installFakeHost(t, { tauri: false });
    const handle = host.mount();
    await flush();

    assert.equal(host.calls.length, 0);
    assert.equal(host.clock.created.length, 0);
    assert.equal(host.doc.listenerCount(), 0);
    assert.equal(host.win.listenerCount(), 0);

    host.doc.visibilityState = "visible";
    host.doc.dispatch("visibilitychange");
    host.win.dispatch("pageshow");
    host.win.dispatch("focus");
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS * 5);
    assert.equal(host.calls.length, 0, "浏览器预览绝不能调用 Tauri IPC");

    handle.dispose();
    assert.equal(host.clock.activeCount, 0);
  });

  test("同窗口重复挂载合并为单一定时器，全部句柄释放后才停止心跳", async (t) => {
    const host = installFakeHost(t, { tauri: true });
    const first = host.mount();
    const second = host.mount();
    await flush();

    assert.equal(host.calls.length, 1, "重复挂载不得立即重复发拍");
    assert.equal(host.clock.created.length, 1, "重复挂载不得创建第二个定时器");
    assert.equal(host.doc.listenerCount("visibilitychange"), 1);
    assert.equal(host.win.listenerCount("pageshow"), 1);

    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(host.calls.length, 2, "每个周期只发一拍");
    first.dispose();
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(host.calls.length, 3, "仍有第二个句柄持有心跳");
    assert.equal(host.clock.activeCount, 1);

    second.dispose();
    second.dispose();
    first.dispose();
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS * 3);
    assert.equal(host.calls.length, 3, "全部句柄释放后停止心跳");
    assert.equal(host.clock.activeCount, 0);
    assert.equal(host.doc.listenerCount(), 0);
    assert.equal(host.win.listenerCount(), 0);
  });

  test("上一拍未返回时跳过本拍，不积压异步请求；返回后恢复节拍", async (t) => {
    const resolvers = [];
    const host = installFakeHost(t, {
      tauri: true,
      invokeImpl: () =>
        new Promise((resolveCall, rejectCall) => {
          resolvers.push({ resolveCall, rejectCall });
        }),
    });
    host.mount();
    assert.equal(host.calls.length, 1);
    await flush();

    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS * 3);
    assert.equal(host.calls.length, 1, "在途期间不得堆积重复 watchdog_beat 调用");

    resolvers[0].resolveCall(undefined);
    await flush();
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(host.calls.length, 2, "上一拍完成后下一拍恢复");

    resolvers[1].resolveCall(undefined);
    await flush();
  });

  test("失败经 onError 上报且不阻塞主流程，后续节拍继续重试", async (t) => {
    const errors = [];
    let failuresLeft = 2;
    const host = installFakeHost(t, {
      tauri: true,
      invokeImpl: () => {
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          return Promise.reject(new Error(`ipc down ${failuresLeft}`));
        }
        return Promise.resolve(undefined);
      },
    });
    const handle = host.mount({ onError: (error) => errors.push(error) });
    await flush();
    assert.equal(host.calls.length, 1);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0].message), /ipc down/);

    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(host.calls.length, 2);
    assert.equal(errors.length, 2);
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(host.calls.length, 3);
    assert.equal(errors.length, 2, "恢复成功后不再报错");
    handle.dispose();

    // 同步抛错与上报回调自身抛错都不得打断后续心跳。
    const clock = createFakeClock();
    const syncErrors = [];
    const scope = { __TAURI_INTERNALS__: {} };
    const syncHandle = createWatchdogHeartbeat({
      scope,
      transport: {
        invoke() {
          throw new Error("sync transport boom");
        },
      },
      document: null,
      window: null,
      timers: clock.api,
      onError: (error) => {
        syncErrors.push(error);
        throw new Error("reporter boom");
      },
    });
    await flush();
    assert.equal(syncErrors.length, 1);
    assert.match(String(syncErrors[0].message), /sync transport boom/);
    await clock.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(syncErrors.length, 2, "同步失败后定时器继续重试，且上报回调抛错不影响心跳");
    syncHandle.dispose();
    assert.equal(clock.activeCount, 0);
  });

  test("隐藏期间持续心跳；恢复可见/pageshow/focus 立即补拍且不重复记终止或采集内存", async (t) => {
    const host = installFakeHost(t, { tauri: true, visibility: "hidden" });
    const handle = host.mount();
    await flush();
    assert.equal(host.calls.length, 1, "初始隐藏也立即建立基线");

    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(host.calls.length, 2, "隐藏不是主线程卡死，周期心跳必须继续");

    host.doc.visibilityState = "hidden";
    host.doc.dispatch("visibilitychange");
    await flush();
    assert.equal(host.calls.length, 2, "切到隐藏不额外发拍");

    host.doc.visibilityState = "visible";
    host.doc.dispatch("visibilitychange");
    await flush();
    assert.equal(host.calls.length, 3, "恢复可见应立即补拍");

    host.win.dispatch("pageshow");
    await flush();
    assert.equal(host.calls.length, 4, "pageshow 恢复应立即补拍");

    host.win.dispatch("focus");
    await flush();
    assert.equal(host.calls.length, 5, "窗口重新获得焦点应立即补拍");

    host.doc.visibilityState = "hidden";
    host.win.dispatch("focus");
    await flush();
    assert.equal(host.calls.length, 5, "隐藏状态下 focus 不补拍");

    handle.dispose();
    host.doc.visibilityState = "visible";
    host.doc.dispatch("visibilitychange");
    host.win.dispatch("pageshow");
    host.win.dispatch("focus");
    await flush();
    assert.equal(host.calls.length, 5, "卸载后事件监听不再触发 IPC");
    assert.equal(host.doc.listenerCount(), 0);
    assert.equal(host.win.listenerCount(), 0);
    assert.deepEqual(
      host.calls.map((call) => call.command),
      Array(5).fill("watchdog_beat"),
    );
  });

  test("卸载后在途失败不再上报也不重排，避免卸载后泄露", async (t) => {
    const errors = [];
    let rejectPending = null;
    const host = installFakeHost(t, {
      tauri: true,
      invokeImpl: () =>
        new Promise((_resolveCall, rejectCall) => {
          rejectPending = rejectCall;
        }),
    });
    const handle = host.mount({ onError: (error) => errors.push(error) });
    assert.equal(host.calls.length, 1);
    handle.dispose();
    assert.equal(host.clock.activeCount, 0);
    assert.equal(host.doc.listenerCount(), 0);
    assert.equal(host.win.listenerCount(), 0);

    rejectPending(new Error("late failure"));
    await flush();
    assert.equal(errors.length, 0, "卸载后在途失败不应再回调");
    await host.clock.advance(WATCHDOG_BEAT_INTERVAL_MS * 5);
    host.doc.visibilityState = "visible";
    host.doc.dispatch("visibilitychange");
    await flush();
    assert.equal(host.calls.length, 1);
  });

  test("多窗口各自独立心跳与生命周期：一个窗口卸载不影响另一个", async () => {
    const clockA = createFakeClock();
    const clockB = createFakeClock();
    const docA = createFakeDocument("visible");
    const docB = createFakeDocument("hidden");
    const winA = createEventTarget();
    const winB = createEventTarget();
    const callsA = [];
    const callsB = [];
    // 每个窗口有独立 JS realm / 运行时作用域；同窗口去重按作用域隔离。
    const scopeA = { __TAURI_INTERNALS__: {} };
    const scopeB = { __TAURI_INTERNALS__: {} };

    const a = mountWatchdogHeartbeat({
      scope: scopeA,
      transport: {
        invoke(command) {
          callsA.push(command);
          return Promise.resolve();
        },
      },
      document: docA,
      window: winA,
      timers: clockA.api,
    });
    const b = mountWatchdogHeartbeat({
      scope: scopeB,
      transport: {
        invoke(command) {
          callsB.push(command);
          return Promise.resolve();
        },
      },
      document: docB,
      window: winB,
      timers: clockB.api,
    });
    await flush();
    assert.deepEqual(callsA, ["watchdog_beat"]);
    assert.deepEqual(callsB, ["watchdog_beat"]);

    await clockA.advance(WATCHDOG_BEAT_INTERVAL_MS);
    await clockB.advance(WATCHDOG_BEAT_INTERVAL_MS * 2);
    assert.equal(callsA.length, 2);
    assert.equal(callsB.length, 3);

    a.dispose();
    await clockA.advance(WATCHDOG_BEAT_INTERVAL_MS * 3);
    await clockB.advance(WATCHDOG_BEAT_INTERVAL_MS);
    assert.equal(callsA.length, 2, "窗口 A 卸载后不再发拍");
    assert.equal(callsB.length, 4, "窗口 B 不受窗口 A 卸载影响");

    b.dispose();
    assert.equal(clockA.activeCount, 0);
    assert.equal(clockB.activeCount, 0);
    assert.equal(docA.listenerCount(), 0);
    assert.equal(docB.listenerCount(), 0);
    assert.equal(winA.listenerCount(), 0);
    assert.equal(winB.listenerCount(), 0);
  });
});

// Group G · P1-7：软件语言偏好落盘/恢复、首帧 html lang、Monaco NLS 真实加载顺序与缺资源回退。
import { describe, test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

register();
globalThis.React = React;

const require = createRequire(import.meta.url);
const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const FIRST_FRAME_PATH = join(APP_ROOT, "src-next", "app", "firstFrame.ts");

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const {
  GENERAL_SETTINGS_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  getLocale,
  initLocale,
  setLocale,
  subscribeLocale,
} = await import("../src-next/shared/i18n/index.ts");
const { initLocale: firstFrameInitLocale, loadMonacoNls: firstFrameLoadMonacoNls } = await import(
  "../src-next/app/firstFrame.ts"
);
const { loadMonacoRuntimeGuarded } = await import(
  "../src-next/shared/i18n/nlsPack.ts"
);
const { GeneralTab } = await import("../src-next/features/settings/GeneralTab.tsx");
const { DEFAULT_SETTINGS_TAB_SPECS } = await import(
  "../src-next/features/settings/defaultSettingsTabs.ts"
);
const { commitUiLanguagePreference, readHostUiLanguage } = await import(
  "../src-next/features/settings/languagePreference.ts"
);
const {
  WORKSPACE_MENUS,
  localizeMenuGroupLabel,
  resolveWorkspaceMenuItems,
} = await import("../src-next/app/menus.ts");
const { WorkbenchCanvas } = await import(
  "../src-next/features/workbench/WorkbenchCanvas.tsx"
);

function makeRoot(initialLang = "zh-CN") {
  return {
    lang: initialLang,
    dataset: {},
    setAttribute(name, value) {
      this[name] = value;
      if (name === "lang") this.lang = value;
    },
  };
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

afterEach(() => {
  setLocale("zh-CN", { persist: false });
  delete globalThis._VSCODE_NLS_MESSAGES;
  delete globalThis._VSCODE_NLS_LANGUAGE;
});

describe("P1-7 first-frame locale restore, persistence and html lang", () => {
  test("initLocale 首帧同步恢复 lumind-ide-locale，规范化别名并写回落盘值", () => {
    const storage = new MemoryStorage({ [LOCALE_STORAGE_KEY]: "en" });
    const root = makeRoot();
    const locale = firstFrameInitLocale({ storage, root });
    assert.equal(locale, "en-US");
    assert.equal(getLocale(), "en-US");
    assert.equal(root.lang, "en-US");
    assert.equal(storage.getItem(LOCALE_STORAGE_KEY), "en-US");
  });

  test("lumind-ide-locale 缺失时恢复旧 next 写过的 openlumind.general.v1.language", () => {
    const storage = new MemoryStorage({
      [GENERAL_SETTINGS_STORAGE_KEY]: JSON.stringify({ language: "en-US" }),
    });
    const root = makeRoot();
    const locale = initLocale({ storage, root });
    assert.equal(locale, "en-US");
    assert.equal(root.lang, "en-US");
    assert.equal(storage.getItem(LOCALE_STORAGE_KEY), "en-US");
  });

  test("localStorage 损坏或读取抛错不挡启动，回退 zh-CN 并设置 html lang", () => {
    const broken = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    const root = makeRoot("en-US");
    assert.doesNotThrow(() => initLocale({ storage: broken, root }));
    assert.equal(getLocale(), "zh-CN");
    assert.equal(root.lang, "zh-CN");
  });

  test("setLocale 立即更新 html lang、落盘并通知订阅者，可来回切换", () => {
    const storage = new MemoryStorage();
    const root = makeRoot();
    let notified = 0;
    const unsubscribe = subscribeLocale(() => {
      notified += 1;
    });
    try {
      assert.equal(setLocale("en-US", { storage, root }), "en-US");
      assert.equal(root.lang, "en-US");
      assert.equal(storage.getItem(LOCALE_STORAGE_KEY), "en-US");
      assert.equal(notified, 1);

      assert.equal(setLocale("zh-CN", { storage, root }), "zh-CN");
      assert.equal(root.lang, "zh-CN");
      assert.equal(storage.getItem(LOCALE_STORAGE_KEY), "zh-CN");
      assert.equal(notified, 2);

      // 非法值不能冒充已支持语言
      assert.equal(setLocale("ja", { storage, root }), "zh-CN");
      assert.equal(root.lang, "zh-CN");
    } finally {
      unsubscribe();
    }
  });

  test("真实重载（新进程模块求值）恢复 zh-CN 首帧并灌入 Monaco 中文包", () => {
    const script = `
      import { register } from "tsx/esm/api";
      register();
      const { initLocale, loadMonacoNls } = await import(${JSON.stringify(pathToFileURL(FIRST_FRAME_PATH).href)});
      const store = new Map([["lumind-ide-locale", "zh-CN"]]);
      globalThis.localStorage = {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, String(v)),
      };
      const root = { lang: "en-US", setAttribute(name, value) { this[name] = value; } };
      globalThis.document = { documentElement: root };
      const locale = initLocale();
      const applied = await loadMonacoNls();
      console.log(JSON.stringify({
        locale,
        lang: root.lang,
        applied,
        nlsLang: globalThis._VSCODE_NLS_LANGUAGE,
        hasMessages: Array.isArray(globalThis._VSCODE_NLS_MESSAGES),
      }));
    `;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: APP_ROOT,
      encoding: "utf8",
    });
    const result = JSON.parse(output.trim().split("\n").pop());
    assert.deepEqual(result, {
      locale: "zh-CN",
      lang: "zh-CN",
      applied: "zh-CN",
      nlsLang: "zh-cn",
      hasMessages: true,
    });
  });

  test("真实重载恢复 en-US 时 html lang 为 en-US，Monaco 不加载中文包（英文兜底）", () => {
    const script = `
      import { register } from "tsx/esm/api";
      register();
      const { initLocale, loadMonacoNls } = await import(${JSON.stringify(pathToFileURL(FIRST_FRAME_PATH).href)});
      const store = new Map([["lumind-ide-locale", "en-US"]]);
      globalThis.localStorage = {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, String(v)),
      };
      const root = { lang: "zh-CN", setAttribute(name, value) { this[name] = value; } };
      globalThis.document = { documentElement: root };
      const locale = initLocale();
      const applied = await loadMonacoNls();
      console.log(JSON.stringify({
        locale,
        lang: root.lang,
        applied,
        nlsLang: globalThis._VSCODE_NLS_LANGUAGE ?? null,
        hasMessages: Array.isArray(globalThis._VSCODE_NLS_MESSAGES),
        stored: store.get("lumind-ide-locale"),
      }));
    `;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: APP_ROOT,
      encoding: "utf8",
    });
    const result = JSON.parse(output.trim().split("\n").pop());
    assert.deepEqual(result, {
      locale: "en-US",
      lang: "en-US",
      applied: "en-US",
      nlsLang: null,
      hasMessages: false,
      stored: "en-US",
    });
  });

  test("main.tsx 首帧顺序：zoom → initLocale（同步）→ loadMonacoNls → flushSync/render", () => {
    const main = stripComments(
      readFileSync(join(APP_ROOT, "src-next", "main.tsx"), "utf8"),
    );
    const zoom = main.indexOf("syncInitialUiZoom(");
    const locale = main.indexOf("initLocale()");
    const nls = main.indexOf("loadMonacoNls()");
    const flush = main.indexOf("flushSync(");
    assert.ok(zoom >= 0 && locale >= 0 && nls >= 0 && flush >= 0, "main.tsx 缺启动锚点");
    assert.ok(zoom < locale, "zoom 必须在 initLocale 前");
    assert.ok(locale < flush, "initLocale 必须在 React 首帧前同步执行");
    assert.ok(nls < flush, "loadMonacoNls 必须在 render/flushSync 前 await 完成");
    assert.doesNotMatch(main, /await\s+initLocale\(/, "initLocale 不应被 await 推迟到微任务之后");
    assert.match(main, /await\s+loadMonacoNls\(\)/, "main.tsx 必须 await loadMonacoNls()");
  });
});

describe("P1-7 Monaco NLS ordering, fallback and runtime switching", () => {
  test("真灌 zh-CN 语言包，切 en-US 清全局，再切回 zh-CN 仍生效（不被 ESM 缓存坑）", async () => {
    assert.equal(await firstFrameLoadMonacoNls("zh-CN"), "zh-CN");
    assert.ok(Array.isArray(globalThis._VSCODE_NLS_MESSAGES));
    assert.equal(globalThis._VSCODE_NLS_LANGUAGE, "zh-cn");

    const goto = readFileSync(
      require.resolve("monaco-editor/esm/vs/editor/contrib/gotoSymbol/browser/goToCommands.js"),
      "utf8",
    );
    const idx = Number(/localize2\((\d+), "Go to Definition"\)/.exec(goto)?.[1]);
    assert.ok(Number.isFinite(idx), "monaco goToCommands 写法变了");
    assert.equal(globalThis._VSCODE_NLS_MESSAGES[idx], "转到定义");

    assert.equal(await firstFrameLoadMonacoNls("en-US"), "en-US");
    assert.equal(globalThis._VSCODE_NLS_MESSAGES, undefined);
    assert.equal(globalThis._VSCODE_NLS_LANGUAGE, undefined);

    // 第二次 import zh-cn 会命中 ESM 模块缓存；实现必须从缓存重灌，否则菜单静默退回英文。
    assert.equal(await firstFrameLoadMonacoNls("zh-CN"), "zh-CN");
    assert.ok(Array.isArray(globalThis._VSCODE_NLS_MESSAGES));
    assert.equal(globalThis._VSCODE_NLS_LANGUAGE, "zh-cn");
  });

  test("缺资源回退：加载器抛错或没填表都清空全局、返回空串，不抛异常", async () => {
    assert.equal(await firstFrameLoadMonacoNls("zh-CN"), "zh-CN");
    assert.ok(Array.isArray(globalThis._VSCODE_NLS_MESSAGES));

    const failed = await firstFrameLoadMonacoNls("zh-CN", {
      load: async () => {
        throw new Error("missing nls chunk");
      },
    });
    assert.equal(failed, "");
    assert.equal(globalThis._VSCODE_NLS_MESSAGES, undefined, "失败后不能残留上一种语言包");
    assert.equal(globalThis._VSCODE_NLS_LANGUAGE, undefined);

    const empty = await firstFrameLoadMonacoNls("zh-CN", {
      load: async () => ({}),
    });
    assert.equal(empty, "");
    assert.equal(globalThis._VSCODE_NLS_MESSAGES, undefined);
  });

  test("loadMonacoRuntimeGuarded 先灌 NLS 再求值 Monaco 主模块，缺包仍放行英文兜底", async () => {
    const order = [];
    const ok = await loadMonacoRuntimeGuarded(
      async () => {
        order.push("monaco");
        assert.ok(Array.isArray(globalThis._VSCODE_NLS_MESSAGES));
        assert.equal(globalThis._VSCODE_NLS_LANGUAGE, "zh-cn");
        return "monaco-module";
      },
      {
        locale: "zh-CN",
        loadNls: async () => {
          order.push("nls");
          globalThis._VSCODE_NLS_MESSAGES = ["translated"];
        },
      },
    );
    assert.equal(ok, "monaco-module");
    assert.deepEqual(order, ["nls", "monaco"]);

    delete globalThis._VSCODE_NLS_MESSAGES;
    delete globalThis._VSCODE_NLS_LANGUAGE;
    const failedOrder = [];
    const fallback = await loadMonacoRuntimeGuarded(
      async () => {
        failedOrder.push("monaco");
        assert.equal(globalThis._VSCODE_NLS_MESSAGES, undefined);
        return "fallback-ok";
      },
      {
        locale: "zh-CN",
        loadNls: async () => {
          failedOrder.push("nls-fail");
          throw new Error("missing");
        },
      },
    );
    assert.equal(fallback, "fallback-ok");
    assert.deepEqual(failedOrder, ["nls-fail", "monaco"]);
  });

  test("所有 Monaco 主模块运行时导入点都经 loadMonacoRuntimeGuarded 包住", () => {
    const workers = stripComments(
      readFileSync(join(APP_ROOT, "src-next", "workers", "monacoWorkers.ts"), "utf8"),
    );
    const editor = stripComments(
      readFileSync(join(APP_ROOT, "src-next", "features", "editor", "EditorPanel.tsx"), "utf8"),
    );
    for (const [name, source] of [["monacoWorkers.ts", workers], ["EditorPanel.tsx", editor]]) {
      assert.match(
        source,
        /loadMonacoRuntimeGuarded\(\s*\(\)\s*=>\s*import\("monaco-editor"\)\s*\)/,
        `${name} 的 import("monaco-editor") 必须包在 loadMonacoRuntimeGuarded 里`,
      );
    }
    // 除这两处运行时导入点外，src-next 不允许再出现裸 import("monaco-editor")。
    const files = [
      "src-next/shared/i18n/nlsPack.ts",
      "src-next/features/editor/EditorPanel.tsx",
      "src-next/workers/monacoWorkers.ts",
    ];
    for (const rel of files) {
      const source = stripComments(readFileSync(join(APP_ROOT, rel), "utf8"));
      if (rel.endsWith("nlsPack.ts")) {
        assert.doesNotMatch(source, /import\("monaco-editor"\)/, "shared 不得直接求值 Monaco 主模块");
      }
    }
  });
});

describe("P1-7 GeneralTab language section, host persistence and honest coverage", () => {
  test("readHostUiLanguage 只接受真实字符串并规范化，空值/脏值返回 null", () => {
    assert.equal(readHostUiLanguage({ language: "en_US" }), "en-US");
    assert.equal(readHostUiLanguage({ language: "zh_cn" }), "zh-CN");
    assert.equal(readHostUiLanguage({ language: "  " }), null);
    assert.equal(readHostUiLanguage(null), null);
    assert.equal(readHostUiLanguage({}), null);
    assert.equal(readHostUiLanguage("en-US"), null);
  });

  test("commitUiLanguagePreference 同步应用并落盘后，再异步保存宿主；宿主失败不回滚", async () => {
    const calls = [];
    const result = await commitUiLanguagePreference("en-US", {
      applyLocale: (lang) => calls.push(`apply:${lang}`),
      persistGeneral: (patch) => calls.push(`persist:${patch.language}`),
      saveHost: async (lang) => {
        await Promise.resolve();
        calls.push(`host:${lang}`);
      },
    });
    assert.deepEqual(result, { language: "en-US" });
    assert.deepEqual(calls, ["apply:en-US", "persist:en-US", "host:en-US"]);

    const failedCalls = [];
    const failed = await commitUiLanguagePreference("zh-CN", {
      applyLocale: (lang) => failedCalls.push(`apply:${lang}`),
      persistGeneral: (patch) => failedCalls.push(`persist:${patch.language}`),
      saveHost: async () => {
        throw new Error("disk full");
      },
    });
    assert.equal(failed.language, "zh-CN");
    assert.equal(failed.hostError, "disk full");
    assert.deepEqual(failedCalls, ["apply:zh-CN", "persist:zh-CN"]);
  });

  test("GeneralTab 英文渲染覆盖语言区与真实缺口，不再声称未翻译界面已支持", () => {
    setLocale("en-US", { persist: false });
    const storage = new MemoryStorage();
    const tab = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === "general");
    const html = renderToStaticMarkup(
      h(GeneralTab, { tab: { ...tab, loadComponent: async () => ({ default: GeneralTab }) }, storage }),
    );
    assert.match(html, />General</);
    assert.match(html, /Software language/);
    assert.match(html, /English \(en-US\)/);
    assert.match(html, /other settings pages and some panels remain in Chinese/);
    assert.doesNotMatch(html, /未接入/, "英文页不能残留未翻译的只读缺口文案");
    assert.doesNotMatch(html, /软件语言/, "英文页不能残留中文行标签");
    assert.doesNotMatch(html, /当前已接入简体中文与 English/, "不能沿用夸大翻译覆盖面的旧文案");
    const source = readFileSync(
      join(APP_ROOT, "src-next", "features", "settings", "GeneralTab.tsx"),
      "utf8",
    );
    assert.match(source, /简体中文 \(zh-CN\)/, "语言下拉必须仍提供简体中文选项");
    assert.match(source, /English \(en-US\)/, "语言下拉必须提供 English 选项");
  });

  test("GeneralTab 中文默认渲染保持原文并明确剩余中文范围", () => {
    setLocale("zh-CN", { persist: false });
    const storage = new MemoryStorage();
    const tab = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === "general");
    const html = renderToStaticMarkup(
      h(GeneralTab, { tab: { ...tab, loadComponent: async () => ({ default: GeneralTab }) }, storage }),
    );
    assert.match(html, />常规</);
    assert.match(html, /软件语言/);
    assert.match(html, /其他设置页与部分面板仍为中文/);
  });

  test("GeneralTab 切换语言真实接线：commit helper + setLocale + 宿主保存/读取", () => {
    const source = stripComments(
      readFileSync(join(APP_ROOT, "src-next", "features", "settings", "GeneralTab.tsx"), "utf8"),
    );
    assert.match(source, /commitUiLanguagePreference\(/);
    assert.match(source, /setLocale\(next, \{ storage \}\)/);
    assert.match(source, /saveLanguage/);
    assert.match(source, /readHostUiLanguage\(res\)/);
    assert.match(source, /setLocale\(nextLanguage, \{ storage \}\)/);
  });
});

describe("P1-7 workbench core English visible surfaces", () => {
  test("顶栏菜单分组、条目与状态文案在 en-US 下全部英文", () => {
    assert.equal(localizeMenuGroupLabel(WORKSPACE_MENUS[0], "en-US"), "File");
    const state = {
      mode: "ide",
      sidebarOpen: true,
      assistantOpen: false,
      rightPanelOpen: false,
      terminalOpen: false,
      themeMode: "light",
      hasDocument: false,
      hasWorkspace: false,
      canRunActiveFile: false,
      hasRecentWorkspaces: false,
    };
    const seen = [];
    for (const menu of WORKSPACE_MENUS) {
      for (const item of resolveWorkspaceMenuItems(menu, state, "en-US")) {
        seen.push(item.label, item.hint ?? "");
      }
    }
    assert.ok(seen.includes("Open folder…"));
    assert.ok(seen.includes("Run current file"));
    assert.ok(seen.includes("Open a folder first"));
    assert.equal(seen.join(" ").match(/[一-鿿]/), null, `英文菜单残留中文：${seen.join(" | ")}`);
  });

  test("英文 WorkbenchCanvas 首屏/标签/状态栏无中文残留", () => {
    setLocale("en-US", { persist: false });
    const emptyHtml = renderToStaticMarkup(
      h(WorkbenchCanvas, {
        activeMode: "ide",
        sidebarOpen: true,
        hasDocument: false,
        workspaceName: null,
      }),
    );
    assert.match(emptyHtml, /An editor with a built-in AI assistant\./);
    assert.match(emptyHtml, /Open folder…/);
    assert.equal(emptyHtml.match(/[一-鿿]/), null, "英文空态欢迎页残留中文");

    const workspaceHtml = renderToStaticMarkup(
      h(WorkbenchCanvas, {
        activeMode: "ide",
        sidebarOpen: true,
        hasDocument: false,
        workspaceName: "demo",
        centerTab: "split",
        rightPanelOpen: true,
        editorStatus: { line: 1, col: 1, language: "typescript", eol: "LF" },
      }),
    );
    assert.match(workspaceHtml, /Workspace opened\./);
    assert.match(workspaceHtml, /New file/);
    assert.match(workspaceHtml, /Built-in browser/);
    assert.match(workspaceHtml, /No repository/);
    assert.equal(workspaceHtml.match(/[一-鿿]/), null, "英文工作台核心残留中文");
  });

  test("运行文件提示在 en-US 下也走真实词条，不再把中文塞进英文 tooltip", async () => {
    const { getRunUnsupportedMessage } = await import("../src-next/app/runFile.ts");
    assert.equal(
      getRunUnsupportedMessage(null, "en-US"),
      "Open a file in the editor to run it",
    );
    assert.equal(
      getRunUnsupportedMessage("/tmp/a.txt", "en-US"),
      "This file type cannot be run directly yet",
    );
    assert.equal(getRunUnsupportedMessage(null, "zh-CN"), "请先在编辑器中打开要运行的文件");
    assert.equal(
      getRunUnsupportedMessage("/tmp/a.txt", "zh-CN"),
      "当前文件类型暂不支持直接运行",
    );
  });

  test("已翻译的核心界面文件不得再硬编码中文可见文案", () => {
    const files = [
      "src-next/app/WindowFrame.tsx",
      "src-next/app/WorkbenchActions.tsx",
      "src-next/app/App.tsx",
      "src-next/features/workbench/WorkbenchCanvas.tsx",
      "src-next/features/sidebar/Sidebar.tsx",
      "src-next/features/chat/ui/AssistantHeader.tsx",
      "src-next/features/workspace/FileTreePanel.tsx",
      "src-next/features/settings/GeneralTab.tsx",
      "src-next/features/settings/AgentTab.tsx",
      "src-next/features/settings/SecurityTab.tsx",
      "src-next/features/settings/SettingsPage.tsx",
      "src-next/features/settings/SettingsSections.tsx",
    ];
    // 仅允许两类非界面文案：老接口的空通知哨兵、语言下拉的原生自称。
    const allowed = new Set(["暂无通知", "简体中文 (zh-CN)"]);
    for (const rel of files) {
      const source = stripComments(readFileSync(join(APP_ROOT, rel), "utf8"));
      for (const match of source.matchAll(/"([^"\n]*[一-鿿][^"\n]*)"|`([^`\n]*[一-鿿][^`\n]*)`/g)) {
        const literal = match[1] ?? match[2];
        assert.ok(
          allowed.has(literal),
          `${rel} 仍有硬编码中文可见文案：${literal}`,
        );
      }
    }
  });
});

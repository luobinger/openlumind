// 1:1 复刻 main@6dc2a70e 壳层守卫：防止后续改动把账号/商业入口、四胶囊左栏或 Logo 标题加回来。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP = join(HERE, "..", "src-next");

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("顶栏与齿轮下拉不含商业入口，保留文件编辑视图工具帮助菜单", async () => {
  const ReactModule = await import("react");
  const React = ReactModule.default ?? ReactModule;
  globalThis.React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { WindowFrame } = await import("../src-next/app/WindowFrame.tsx");
  const { QuickSettings } = await import("../src-next/app/QuickSettings.tsx");
  for (const mode of ["ide", "desktop"]) {
    const html = renderToStaticMarkup(
      React.createElement(WindowFrame, {
        isMacOs: true,
        mode,
        assistantOpen: true,
        settingsOpen: false,
        sidebarOpen: mode === "desktop",
        onToggleSidebar() {},
        quickSettings: React.createElement(QuickSettings, {
          port: {
            snapshot: { themeMode: "dark", reading: { size: 16, font: "系统黑体" } },
            onSetThemeMode() {},
            onUpdate() {},
          },
          open() {},
        }),
        onPopupChange() {},
        hasDocument: false,
        notifications: [],
      }),
    );
    for (const label of ["文件", "编辑", "视图", "工具", "帮助"]) {
      assert.ok(html.includes(`>${label}<`), `缺少菜单 ${label}`);
    }
    const wfSrc = stripComments(readFileSync(join(APP, "app", "WindowFrame.tsx"), "utf8"));
    const qsSrc = stripComments(readFileSync(join(APP, "app", "QuickSettings.tsx"), "utf8"));
    assert.match(wfSrc, /onMenuAction\?\.\("file\.settings"\)/);
    assert.match(wfSrc, /onMenuAction\?\.\("view\.toggleMode"\)/);
    assert.ok(!/title="我的"|title="账单"|>我的<|>账单</.test(wfSrc + qsSrc), "齿轮下拉不得包含我的或账单");
    for (const banned of ["账单", "订阅", "Ultra", "会员", "billing", "subscription"]) {
      assert.ok(!html.toLowerCase().includes(banned.toLowerCase()), `顶栏不得出现商业内容: ${banned}`);
    }
    assert.ok(html.includes('aria-label="设置"'), "顶栏必须有设置齿轮入口");
    assert.ok(!html.includes('aria-label="我的"'), "顶栏不得出现我的账号入口");
  }
});

test("左栏主显示文件与 Git 两个原版页签，搜索与调试保留键盘/菜单触发而不占主行", async () => {
  const ReactModule = await import("react");
  const React = ReactModule.default ?? ReactModule;
  globalThis.React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { WorkbenchCanvas } = await import("../src-next/features/workbench/WorkbenchCanvas.tsx");
  const html = renderToStaticMarkup(
    React.createElement(WorkbenchCanvas, {
      activeMode: "ide",
      sidebarOpen: true,
      leftTab: "files",
      hasDocument: false,
    }),
  );
  assert.equal((html.match(/data-ol-primary-tab="true"/g) ?? []).length, 2);
  assert.equal((html.match(/data-ol-primary-tab="false"/g) ?? []).length, 2);
  assert.match(html, /data-ol-statusbar="true"/);
  assert.match(html, /wb-brand-mark/);
});

test("欢迎页标题去 Logo 使用衬线大字，状态栏与编辑器标签条对齐原版尺寸", () => {
  const ws = readFileSync(join(APP, "styles", "workbench", "workspace.css"), "utf8");
  const ide = readFileSync(join(APP, "styles", "workbench", "ide.css"), "utf8");
  const tabBar = stripComments(readFileSync(join(APP, "features", "editor", "EditorTabBar.tsx"), "utf8"));
  const tree = stripComments(readFileSync(join(APP, "features", "workspace", "FileTreePanel.tsx"), "utf8"));
  assert.ok(!ws.includes("openlumind.svg' center / contain no-repeat"), "欢迎页标题不得再注入 Logo 伪元素");
  assert.match(ide, /\.wb-welcome h1\s*\{[^}]*Newsreader/s);
  assert.match(ide, /\.wb-panel-head \.wb-tabs button\[aria-selected="true"\][\s\S]*?border-bottom-color:\s*var\(--ol-ink\)/);
  assert.match(tabBar, /wb-tab-icon--/);
  assert.ok(!tree.includes("toUpperCase()"), "文件树标题不得再强制全大写");
});

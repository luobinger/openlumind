// P2-6 懒加载拆包回归守卫：
// 1) 同一模块禁止既被 feature 桶静态重导出、又被 loadComponent 动态 import，
//    否则 Vite 退化为 INEFFECTIVE_DYNAMIC_IMPORT 并把面板塞回首屏入口；
// 2) 按需面板/设置页签必须各自产出独立 chunk，index.html 不得预载；
// 3) 终端、Monaco、模型弹窗、Workflow 的真实释放接线不得在重构中丢失。
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const APP_ROOT = new URL("../", import.meta.url);
const SRC_NEXT = new URL("../src-next/", import.meta.url);
const DIST_NEXT = new URL("../dist-next/", import.meta.url);

function readSrc(relPath) {
  return readFileSync(new URL(relPath, SRC_NEXT), "utf8");
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

function parseTs(relPath) {
  const filePath = new URL(relPath, SRC_NEXT).pathname;
  const sourceText = readSrc(relPath);
  return ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function namedExportsOf(sourceFile) {
  const names = [];
  for (const stmt of sourceFile.statements) {
    if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const spec of stmt.exportClause.elements) {
        names.push(spec.name.text);
      }
    }
  }
  return names;
}

const SETTINGS_TAB_COMPONENTS = [
  "GeneralTab",
  "AppearanceTab",
  "EditorTab",
  "ShortcutsTab",
  "AgentTab",
  "SecurityTab",
  "ComputerTab",
  "RoutingTab",
  "ExtensionsTab",
  "OfficeTab",
  "LabsTab",
  "AboutTab",
  "InjectedSettingsTab",
];

const LAZY_PANELS = [
  { file: "features/rea/ReaPanel.tsx", component: "ReaPanel", barrel: "features/rea/index.ts" },
  { file: "features/models/ModelDialog.tsx", component: "ModelDialog", barrel: "features/models/index.ts" },
  { file: "features/models/ModelDialog.tsx", component: "ModelsSettingsView", barrel: "features/models/index.ts" },
  { file: "features/workflow/WorkflowPanel.tsx", component: "WorkflowPanel", barrel: "features/workflow/index.ts" },
];

test("feature 桶不再静态重导出按需加载的面板与设置页签", () => {
  const forbiddenByBarrel = new Map([
    ["features/rea/index.ts", new Set(["ReaPanel"])],
    ["features/models/index.ts", new Set(["ModelDialog", "ModelsSettingsView"])],
    ["features/workflow/index.ts", new Set(["WorkflowPanel"])],
    ["features/settings/index.ts", new Set(SETTINGS_TAB_COMPONENTS)],
  ]);
  for (const [relPath, forbidden] of forbiddenByBarrel) {
    const exported = namedExportsOf(parseTs(relPath));
    const leaked = exported.filter((name) => forbidden.has(name));
    assert.deepEqual(
      leaked,
      [],
      `${relPath} statically re-exports ${leaked.join(", ")}; the dynamic loader can no longer split it out of the entry chunk`,
    );
  }
});

test("App 与设置页渲染器只通过 React.lazy 动态加载受影响面板，不保留静态 import", () => {
  const sourceFiles = ["app/App.tsx", "app/customSettingsRenderers.tsx"].map((relPath) => ({
    relPath,
    sourceFile: parseTs(relPath),
  }));
  const forbidden = new Set([
    ...SETTINGS_TAB_COMPONENTS,
    ...LAZY_PANELS.map((item) => item.component),
    "GitPanel",
    "EmbeddedBrowserPanel",
  ]);
  const staticHits = [];
  for (const { relPath, sourceFile } of sourceFiles) {
    for (const stmt of sourceFile.statements) {
      if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue;
      const clause = stmt.importClause;
      if (clause.name && forbidden.has(clause.name.text)) {
        staticHits.push(`${relPath}:${clause.name.text}`);
      }
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const spec of clause.namedBindings.elements) {
          if (forbidden.has(spec.name.text)) {
            staticHits.push(`${relPath}:${spec.name.text}`);
          }
        }
      }
    }
  }
  assert.deepEqual(
    staticHits,
    [],
    `App 与设置页渲染器静态导入 ${staticHits.join(", ")}`,
  );

  const source = sourceFiles
    .map(({ relPath }) => stripComments(readSrc(relPath)))
    .join("\n");
  for (const target of [
    "@/features/git/GitPanel",
    "@/features/browser/EmbeddedBrowserPanel",
    "@/features/workflow/WorkflowPanel",
    "@/features/rea/ReaPanel",
    "@/features/models/ModelDialog",
  ]) {
    assert.ok(
      new RegExp(`lazy\\(\\(\\)\\s*=>\\s*import\\("${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\)`).test(source),
      `App 或设置页渲染器必须懒加载 ${target}`,
    );
  }
});

test("默认设置页签加载器仍然动态 import 各自组件文件", () => {
  const source = stripComments(readSrc("features/settings/defaultSettingsTabs.ts"));
  for (const component of SETTINGS_TAB_COMPONENTS) {
    if (component === "InjectedSettingsTab") {
      assert.match(source, /import\("\.\/InjectedSettingsTab"\)/);
      continue;
    }
    const moduleName = component.replace(/Tab$/, "Tab");
    assert.ok(
      source.includes(`import("./${moduleName}")`),
      `defaultSettingsTabs.ts missing dynamic import for ${moduleName}`,
    );
  }
});

test("首屏 index.html 不预载懒加载面板/页签与重型运行时", () => {
  const indexPath = new URL("index.html", DIST_NEXT);
  assert.ok(existsSync(indexPath), "dist-next/index.html must exist (run verify:next first)");
  const html = readFileSync(indexPath, "utf8");
  const heavy = [
    "editor.api",
    "monaco",
    "vendor-terminal",
    "vendor-3d",
    "GitPanel",
    "EmbeddedBrowserPanel",
    "WorkflowPanel",
    "ReaPanel",
    "ModelDialog",
    ...SETTINGS_TAB_COMPONENTS,
  ];
  for (const name of heavy) {
    assert.doesNotMatch(
      html,
      new RegExp(`modulepreload[^>]+${name}`),
      `index.html must not modulepreload ${name} on cold start`,
    );
  }
});

test("懒加载面板/页签均产出独立 chunk，入口 chunk 不再内联面板实现", () => {
  const assetsDir = new URL("assets/", DIST_NEXT);
  assert.ok(existsSync(assetsDir), "dist-next/assets must exist (run verify:next first)");
  const files = readdirSync(assetsDir);
  for (const name of [
    ...SETTINGS_TAB_COMPONENTS,
    "GitPanel",
    "EmbeddedBrowserPanel",
    "WorkflowPanel",
    "ReaPanel",
    "ModelDialog",
  ]) {
    assert.ok(
      files.some((file) => new RegExp(`^${name}-[A-Za-z0-9_-]+\\.js$`).test(file)),
      `missing independent lazy chunk for ${name}`,
    );
  }
  const mainChunk = files.find((file) => /^main-.*\.js$/.test(file));
  assert.ok(mainChunk, "missing entry chunk main-*.js");
  const mainCode = stripComments(readFileSync(new URL(mainChunk, assetsDir), "utf8"));
  for (const marker of [
    "wb-git-group",
    "WKWebView 原生子视图锚点",
    "声明式 Workflow 执行器",
    "仅对拥有合法授权的无源码二进制",
    "ADR-003 安全策略：密钥仅存入本机 0600 凭据库",
  ]) {
    assert.equal(mainCode.includes(marker), false, `${mainChunk} still contains lazily loaded panel marker: ${marker}`);
  }
});

test("终端/Monaco/模型弹窗/Workflow 的资源释放接线保持完整", () => {
  const terminal = stripComments(readSrc("features/terminal/TerminalPanel.tsx"));
  for (const call of [
    "outputSub?.dispose()",
    "dataSub?.dispose()",
    "resizeSub?.dispose()",
    "resizeObserver?.disconnect()",
    "webglAddon?.dispose()",
    "fitAddon?.dispose()",
    "term?.dispose()",
    "container.replaceChildren()",
  ]) {
    assert.ok(terminal.includes(call), `TerminalPanel cleanup lost ${call}`);
  }

  const editor = stripComments(readSrc("features/editor/EditorPanel.tsx"));
  for (const call of [
    "resizeObserver?.disconnect()",
    "contentDisposable.dispose()",
    "cursorDisposable.dispose()",
    "instance.dispose()",
  ]) {
    assert.ok(editor.includes(call), `EditorPanel cleanup lost ${call}`);
  }

  const modelDialog = stripComments(readSrc("features/models/ModelDialog.tsx"));
  assert.match(
    modelDialog,
    /createModelStore\(\)[\s\S]{0,240}?return \(\) => \{[\s\S]{0,120}?\.dispose\(\);/,
    "ModelDialog must dispose the model store it created when its effect cleanup runs",
  );
  assert.doesNotMatch(
    modelDialog,
    /(?:externalStore|fallbackStore)\s*\.\s*dispose\s*\(/,
    "ModelDialog must never dispose the caller-owned external model store",
  );

  const workflow = stripComments(readSrc("features/workflow/WorkflowPanel.tsx"));
  assert.match(
    workflow,
    /abortRef\.current\?\.abort\("panel-unmounted"\)/,
    "WorkflowPanel must abort an in-flight run when unmounted",
  );
});

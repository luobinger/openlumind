import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import React, { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { parse } from "node-html-parser";
import { register } from "tsx/esm/api";

register();
globalThis.React = React;
const { WorkbenchCanvas } = await import("../src-next/features/workbench/WorkbenchCanvas.tsx");
const { GitPanel } = await import("../src-next/features/git/GitPanel.tsx");
const { WorkflowPanel } = await import("../src-next/features/workflow/WorkflowPanel.tsx");
const { SearchPanel } = await import("../src-next/features/search/SearchPanel.tsx");
const { EditorPanel } = await import("../src-next/features/editor/EditorPanel.tsx");
const { createEditorStore } = await import("../src-next/features/editor/editorStore.ts");

const mount = (component, props = {}) => parse(render(h(component, props)));

test("未打开项目时 Git 不误报干净，也不丢失克隆入口", () => {
  const git = mount(GitPanel);
  assert.doesNotMatch(git.text, /工作区干净/);
  assert.match(git.text, /未打开文件夹/);
  assert.ok(git.querySelector("[data-ol-git-clone] button"));
  assert.equal(git.querySelector("textarea"), null);
});

test("无工作区的 Workflow 只有一个新建草稿入口，且不会声称能落盘", () => {
  const panel = mount(WorkflowPanel);
  assert.equal(panel.querySelectorAll("button").length, 1);
  assert.match(panel.querySelector("button").text, /草稿/);
  assert.doesNotMatch(panel.text, /新建 Workflow 文件/);
});

test("全局搜索直接显示替换栏，未打开项目时不能批量替换", () => {
  const search = mount(SearchPanel);
  assert.ok(search.querySelector('input[aria-label="替换为"]'));
  const replace = search.querySelectorAll("button").find(b => b.text.includes("全部替换"));
  assert.ok(replace?.hasAttribute("disabled"));
});

test("工作流与预览各有返回入口，右侧选中项可由辅助技术识别", () => {
  const workbench = mount(WorkbenchCanvas, {
    activeMode: "ide", centerTab: "workflow", rightPanelOpen: true, rightTab: "browser",
  });
  assert.ok(workbench.querySelector('button[aria-label="返回编辑器"]'));
  const preview = workbench.querySelector('[aria-label="右侧实时预览槽"]');
  assert.equal(preview.querySelector('[role=tab][aria-selected=true]').text, "内置浏览器");
  assert.match(preview.text, /收起/);
});

test("真实源码文件切换与关闭后，键盘入口跟随当前编辑标签", async () => {
  const store = createEditorStore({ filePort: { readTextFile: path => readFile(path, "utf8") } });
  try {
    const files = ["index.html", "features/editor/editorStore.ts"];
    for (const file of files) await store.openFile(fileURLToPath(new URL("../src-next/" + file, import.meta.url)));
    const active = () => mount(EditorPanel, { store }).querySelectorAll('[role=tab][aria-selected=true][tabindex="0"]');
    assert.equal(active().length, 1);
    assert.match(active()[0].text, /editorStore.ts/);
    store.closeTab(store.getSnapshot().activeTabId);
    assert.match(active()[0].text, /index.html/);
  } finally {
    store.dispose();
  }
});

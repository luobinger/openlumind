import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement as element } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "tsx/esm/api";

globalThis.React = React;
register();

const { ChatStore } = await import("../src-next/features/chat/engine/chatStore.ts");
const { ChatStreamView } = await import("../src-next/features/chat/ui/ChatStreamView.tsx");
const { composerDraftFor } = await import("../src-next/features/chat/ui/composerDraft.ts");
const { replaySessionHistory } = await import("../src-next/app/sessionHistory.ts");
const { paneSizes } = await import("../src-next/features/workbench/paneSizes.ts");
const { createGeneralPreferences } = await import("../src-next/features/settings/generalPreferences.ts");
const {
  defaultEditor,
  editorChoices,
  monacoOptions,
  readEditorPreferences,
} = await import("../src-next/core/storage/editorPreferences.ts");
const {
  DEFAULT_GENERAL_SETTINGS,
  readGeneralSettings,
  readSecuritySettings,
  writeSecuritySettings,
} = await import("../src-next/features/settings/settingsPrefs.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { EditorTab } = await import("../src-next/features/settings/EditorTab.tsx");
const { AgentTab } = await import("../src-next/features/settings/AgentTab.tsx");
const { GeneralTab } = await import("../src-next/features/settings/GeneralTab.tsx");
const { SettingsRow } = await import("../src-next/features/settings/SettingsSections.tsx");
const { DEFAULT_SETTINGS_TAB_SPECS } = await import(
  "../src-next/features/settings/defaultSettingsTabs.ts"
);

function renderChat(store, options = {}) {
  return renderToStaticMarkup(element(ChatStreamView, { store, voiceStyle: "default", ...options }));
}

function renderSettingsTab(Component, id, storage = new MemoryStorage()) {
  const spec = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === id);
  return renderToStaticMarkup(element(Component, {
    tab: { ...spec, loadComponent: async () => ({ default: Component }) },
    storage,
  }));
}

function createDesktopStore(initial = {}) {
  const entries = new Map(
    Object.entries(initial).map(([key, value]) => [key, structuredClone(value)]),
  );
  return {
    entries,
    async init() { return "memory"; },
    async getOptional(key) {
      const value = entries.get(key);
      return value === undefined ? undefined : structuredClone(value);
    },
    async set(key, value) {
      entries.set(key, structuredClone(value));
      return true;
    },
    async flush() { return true; },
    async close() {},
  };
}

test("编辑器与智能体重新挂载时恢复草稿和附件，同名会话独立，发送后不恢复", () => {
  const current = new ChatStore({ sessionId: "sample" });
  const other = new ChatStore({ sessionId: "sample" });
  const draft = composerDraftFor(current);
  draft.update({ text: "草稿甲\n草稿乙", attachments: [{ id: "file", kind: "file", name: "fixture.txt", sizeBytes: 4 }] });
  for (const markup of [renderChat(current), renderChat(current)]) {
    assert.ok(markup.includes("草稿甲\n草稿乙") && markup.includes("fixture.txt"));
  }
  assert.doesNotMatch(renderChat(other), /草稿甲|fixture\.txt/);
  draft.clear();
  assert.doesNotMatch(renderChat(current), /草稿甲|fixture\.txt/);
});

test("历史时间缺失时不显示回放时刻，时间线只包含用户消息", async () => {
  const messages = await replaySessionHistory([
    { role: "user", content: "问题一" },
    { role: "assistant", content: "回答一" },
    { role: "user", content: "问题二", ts: 1700000000000 },
  ]);
  const store = new ChatStore({ sessionId: "history", initialMessages: messages });
  const markup = renderChat(store, { showTimeline: true, showSendTime: true });
  assert.deepEqual(markup.match(/<time [^>]*dateTime="[^"]+"/g), ['<time dateTime="2023-11-14T22:13:20.000Z"']);
  assert.equal((markup.match(/aria-label="\d+\. 问题/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /aria-label="\d+\. 回答/);
  assert.doesNotMatch(renderChat(store), /<time |wb-turn-index/);
});

test("通用偏好重开后保留开关，新发消息的时间随设置显示", () => {
  const persisted = new Map();
  const storage = { getItem: key => persisted.get(key) ?? null, setItem: (key, value) => persisted.set(key, value) };
  const prefs = () => createGeneralPreferences(null, () => {}, storage);
  const first = prefs();
  first.update({
    showSendTime: true,
    showTimeline: true,
    voiceStyle: "natural",
    liveFollow: false,
    editor: { ...defaultEditor, fontSize: 17, tabSize: 8, minimap: false },
  });
  first.dispose();
  const restored = prefs().getSnapshot();
  assert.equal(restored.showTimeline, true);
  assert.equal(restored.showSendTime, true);
  assert.equal(restored.voiceStyle, "natural");
  assert.equal(restored.liveFollow, false);
  assert.equal(restored.editor.fontSize, 17);
  assert.equal(restored.editor.tabSize, 8);
  assert.equal(restored.editor.minimap, false);
  const store = new ChatStore({ sessionId: "live" });
  store.startTurn({ userContent: "继续" });
  assert.match(renderChat(store, restored), /<time dateTime=/);
  store.dispose();
});

test("编辑器偏好逐项校验并映射到真实 Monaco 配置", () => {
  assert.deepEqual(editorChoices.wordWrap, ["off", "on", "wordWrapColumn", "bounded"]);
  assert.ok(editorChoices.fontSize.includes(8) && editorChoices.fontSize.includes(48));
  assert.ok(editorChoices.tabSize.includes(1) && editorChoices.tabSize.includes(8));
  assert.equal(defaultEditor.font, "default");
  assert.equal(defaultEditor.tabSize, 4);
  assert.equal(defaultEditor.minimap, true);
  assert.equal(defaultEditor.autoSave, true);
  assert.ok(editorChoices.font.includes("Menlo"));
  assert.ok(editorChoices.font.includes("System Monospace"));

  const clean = readEditorPreferences({
    fontSize: 999,
    tabSize: 0,
    wordWrap: "invalid",
    minimap: "yes",
  });
  assert.deepEqual(clean, defaultEditor, "非法偏好必须逐项回退到默认值");

  const prefs = {
    ...defaultEditor,
    font: "Menlo",
    fontSize: 18,
    lineHeight: 24,
    wordWrap: "bounded",
    tabSize: 8,
    renderWhitespace: "all",
    cursorBlinking: "phase",
    minimap: false,
    stickyScroll: false,
    bracketPairColorization: false,
  };
  const options = monacoOptions(prefs);
  assert.match(options.fontFamily, /Menlo/);
  assert.equal(options.fontSize, 18);
  assert.equal(options.lineHeight, 24);
  assert.equal(options.wordWrap, "bounded");
  assert.equal(options.renderWhitespace, "all");
  assert.equal(options.cursorBlinking, "phase");
  assert.deepEqual(options.minimap, { enabled: false });
  assert.deepEqual(options.stickyScroll, { enabled: false });
  assert.deepEqual(options.bracketPairColorization, { enabled: false });
});

test("编辑器与智能体设置页使用真实控件并持久化到本机与桌面偏好", async () => {
  const storage = new MemoryStorage();
  const editorHtml = renderSettingsTab(EditorTab, "editor", storage);
  assert.equal((editorHtml.match(/role="switch"/g) ?? []).length, 7);
  for (const testId of [
    "editor-font-select",
    "editor-word-wrap-select",
    "editor-whitespace-select",
    "editor-cursor-select",
    "editor-scrollback-select",
  ]) {
    assert.ok(editorHtml.includes(`data-testid="${testId}"`));
  }
  assert.match(editorHtml, /aria-label="编辑器字号（px）"/);
  assert.match(editorHtml, /aria-label="行高（px）"/);
  // Next 额外的终端字号/行高默认隐藏，但偏好字段与真实终端消费者保留。
  assert.doesNotMatch(editorHtml, /aria-label="终端字号（px）"/);
  assert.doesNotMatch(editorHtml, /aria-label="终端行高/);
  assert.doesNotMatch(editorHtml, /data-settings-row-label="终端字号"/);
  assert.doesNotMatch(editorHtml, /data-settings-row-label="终端行高"/);
  assert.match(editorHtml, /了解详情/);

  const generalHtml = renderSettingsTab(GeneralTab, "general", storage);
  assert.ok(generalHtml.includes('data-settings-row-label="智能体团队"'));
  assert.doesNotMatch(generalHtml, /data-settings-row-label="后台系统通知"/);
  assert.doesNotMatch(generalHtml, /data-settings-row-label="关闭窗口时隐藏到后台"/);
  assert.doesNotMatch(generalHtml, /data-settings-row-label="导入本机偏好"/);

  const detailHtml = renderToStaticMarkup(
    element(SettingsRow, { label: "示例", hint: "简短说明", detail: "完整说明", children: null }),
  );
  assert.match(detailHtml, /aria-expanded="false"/);
  assert.match(detailHtml, /了解详情/);
  assert.match(detailHtml, /hidden=""/);

  writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
  const agentHtml = renderSettingsTab(AgentTab, "agent", storage);
  assert.match(agentHtml, /data-testid="agent-speaking-style"/);
  // 新任务策略缺少可靠分类器，先隐藏；工作流设置已接入每轮真实提示。
  assert.doesNotMatch(agentHtml, /data-testid="agent-new-task-select"/);
  assert.ok(agentHtml.includes('data-testid="agent-workflow-scale-select"'));
  assert.match(
    agentHtml,
    /data-settings-row-label="改动前审批"[\s\S]{0,800}?role="switch" aria-checked="true"/,
  );
  assert.match(
    agentHtml,
    /data-settings-row-label="实时跟随"[\s\S]{0,800}?role="switch" aria-checked="true"/,
  );
  writeSecuritySettings({ defaultApprovalMode: "auto", blockDangerousCommands: true }, storage);
  assert.equal(readSecuritySettings(storage).defaultApprovalMode, "auto");
  assert.equal(DEFAULT_GENERAL_SETTINGS.liveFollow, true);

  const desktop = createDesktopStore();
  const first = createGeneralPreferences(desktop, () => {}, new MemoryStorage());
  await first.flush();
  first.update({
    editor: {
      ...readGeneralSettings().editor,
      font: "Menlo",
      terminalFontSize: 18,
      terminalLineHeight: 1.8,
      scrollback: 10000,
      autoSave: false,
    },
    voiceStyle: "playful",
    liveFollow: false,
    riskReview: true,
    newTaskPolicy: "new-session",
    proactivity: "high",
    gitApproval: "before-push",
    commitAttribution: false,
    dynamicWorkflows: false,
    ultracodeKeyword: false,
    workflowScale: "large",
    dailyBrief: true,
    mcpPolicies: { fixture: "read" },
  });
  await first.flush();
  const mirrored = desktop.entries.get("openlumind.general.v1");
  assert.equal(mirrored.editor.font, "Menlo");
  assert.equal(mirrored.editor.terminalFontSize, 18);
  assert.equal(mirrored.voiceStyle, "playful");
  assert.equal(mirrored.liveFollow, false);
  assert.equal(mirrored.riskReview, true);
  assert.equal(mirrored.newTaskPolicy, "new-session");
  assert.equal(mirrored.proactivity, "high");
  assert.equal(mirrored.gitApproval, "before-push");
  assert.equal(mirrored.commitAttribution, false);
  assert.equal(mirrored.dynamicWorkflows, false);
  assert.equal(mirrored.ultracodeKeyword, false);
  assert.equal(mirrored.workflowScale, "large");
  assert.equal(mirrored.dailyBrief, true);
  assert.deepEqual(mirrored.mcpPolicies, { fixture: "read" });
  first.dispose();

  const restored = createGeneralPreferences(desktop, () => {}, new MemoryStorage());
  await restored.flush();
  assert.equal(restored.getSnapshot().editor.font, "Menlo");
  assert.equal(restored.getSnapshot().editor.terminalLineHeight, 1.8);
  assert.equal(restored.getSnapshot().editor.scrollback, 10000);
  assert.equal(restored.getSnapshot().editor.autoSave, false);
  assert.equal(restored.getSnapshot().liveFollow, false);
  assert.equal(restored.getSnapshot().riskReview, true);
  assert.equal(restored.getSnapshot().newTaskPolicy, "new-session");
  assert.equal(restored.getSnapshot().gitApproval, "before-push");
  assert.equal(restored.getSnapshot().commitAttribution, false);
  assert.equal(restored.getSnapshot().dynamicWorkflows, false);
  assert.equal(restored.getSnapshot().ultracodeKeyword, false);
  assert.equal(restored.getSnapshot().workflowScale, "large");
  assert.equal(restored.getSnapshot().dailyBrief, true);
  assert.deepEqual(restored.getSnapshot().mcpPolicies, { fixture: "read" });
  restored.dispose();
});

test("设置搜索不命中已隐藏的 Next 额外项", async () => {
  const { searchSettings } = await import("../src-next/features/settings/settingsModel.ts");
  const tabs = DEFAULT_SETTINGS_TAB_SPECS.map((spec) => ({
    ...spec,
    loadComponent: async () => ({ default: () => null }),
  }));
  const hits = (query) => searchSettings(tabs, query).map((hit) => hit.label);
  assert.ok(!hits("终端字号").includes("终端字号"));
  assert.ok(!hits("终端行高").includes("终端行高"));
  assert.ok(!hits("后台系统通知").includes("后台系统通知"));
  assert.ok(!hits("关闭窗口").includes("关闭窗口时隐藏到后台"));
  assert.ok(!hits("导入本机偏好").includes("导入本机偏好"));
  assert.ok(hits("智能体团队").includes("智能体团队"));
});

test("最小窗口拖到极限仍有编辑区，宽屏恢复左右栏首选宽度", () => {
  for (const width of [880, 940, 1180, 1440]) {
    const sizes = paneSizes(width, 490, true, true, false);
    assert.ok(width - sizes.left(460) - sizes.rightMax(460) >= 280);
    assert.ok(width - sizes.terminalMax >= 510);
    assert.ok(sizes.bottomMax <= 294);
    if (width >= 1180) {
      assert.equal(sizes.left(250), 250);
      assert.ok(sizes.rightMax(250) >= 440);
    }
  }
});

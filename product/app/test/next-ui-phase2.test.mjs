import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import React, { createElement as element } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "tsx/esm/api";

globalThis.React = React;
register();

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_NEXT = join(APP_ROOT, "src-next");
const readSource = (rel) => readFileSync(join(SRC_NEXT, rel), "utf8");

const {
  CODE_BLOCK_FOLD_LINES,
  countCodeBlockLines,
  isFoldableCodeBlock,
  resolveCodeBlockCollapsed,
  nextCodeBlockFoldIntent,
  readCodeBlockFoldIntent,
  rememberCodeBlockFoldIntent,
  forgetCodeBlockFoldIntents,
} = await import("../src-next/features/chat/markdown/codeBlockFold.ts");
const { isImeComposing } = await import("../src-next/shared/keyboard.ts");
const { copyTextToClipboard } = await import("../src-next/shared/clipboard.ts");
const {
  CHAT_FOLLOW_THRESHOLD_PX,
  distanceFromBottom,
  memoryFromScrollMetrics,
  readChatScrollMemory,
  rememberChatScroll,
  resolveRestoredScrollTop,
} = await import("../src-next/features/chat/ui/chatScrollMemory.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/chatStore.ts");
const { MarkdownView } = await import("../src-next/features/chat/markdown/MarkdownView.tsx");
const { ToolCallCard } = await import("../src-next/features/chat/ui/ToolCallCard.tsx");
const { AssistantHeader } = await import("../src-next/features/chat/ui/AssistantHeader.tsx");
const { MessageBubble } = await import("../src-next/features/chat/ui/MessageBubble.tsx");

const longCode = Array.from({ length: 17 }, (_, index) => `line ${index}`).join("\n");
const shortCode = "const a = 1;\nconst b = 2;";
const fence = (code) => "```js\n" + code + "\n```";

test("代码围栏超过 16 行才折叠，流式展开、完成后折叠，用户意图优先", () => {
  assert.equal(CODE_BLOCK_FOLD_LINES, 16);
  assert.equal(countCodeBlockLines(""), 1);
  assert.equal(countCodeBlockLines("a\nb\n"), 2);
  assert.equal(isFoldableCodeBlock(Array.from({ length: 16 }, (_, i) => i).join("\n")), false);
  assert.equal(isFoldableCodeBlock(longCode), true);

  assert.equal(resolveCodeBlockCollapsed({ foldable: true, streaming: true }), false);
  assert.equal(resolveCodeBlockCollapsed({ foldable: true, streaming: false }), true);
  assert.equal(
    resolveCodeBlockCollapsed({ foldable: true, streaming: false, intent: "expanded" }),
    false,
  );
  assert.equal(
    resolveCodeBlockCollapsed({ foldable: true, streaming: true, intent: "collapsed" }),
    true,
  );
  assert.equal(resolveCodeBlockCollapsed({ foldable: false, streaming: false }), false);
  assert.equal(nextCodeBlockFoldIntent(true), "expanded");
  assert.equal(nextCodeBlockFoldIntent(false), "collapsed");
});

test("用户展开意图在整段重建后按消息作用域保留，且不会串到其他消息", () => {
  rememberCodeBlockFoldIntent("message-a", longCode, "expanded");
  assert.equal(readCodeBlockFoldIntent("message-a", longCode), "expanded");
  assert.equal(readCodeBlockFoldIntent("message-b", longCode), null);

  forgetCodeBlockFoldIntents("message-a");
  assert.equal(readCodeBlockFoldIntent("message-a", longCode), null);
});

test("SSR 代码卡片：长代码默认折叠并带复制/展开按钮，流式与短代码保留正文", () => {
  const settled = renderToStaticMarkup(
    element(MarkdownView, { content: fence(longCode), foldScopeKey: "message-a" }),
  );
  assert.match(settled, /data-ol-code-foldable="true"/);
  assert.match(settled, /data-ol-code-collapsed="true"/);
  assert.match(settled, /data-ol-code-lines="17"/);
  assert.match(settled, /aria-expanded="false"/);
  assert.match(settled, /17 行/);
  assert.match(settled, /aria-label="复制代码（17 行）"/);
  assert.doesNotMatch(settled, /line 16/);

  const streaming = renderToStaticMarkup(
    element(MarkdownView, {
      content: fence(longCode),
      isStreaming: true,
      foldScopeKey: "message-a",
    }),
  );
  assert.doesNotMatch(streaming, /data-ol-code-collapsed="true"/);
  assert.match(streaming, /line 16/);

  const short = renderToStaticMarkup(element(MarkdownView, { content: fence(shortCode) }));
  assert.doesNotMatch(short, /data-ol-code-foldable="true"/);
  assert.doesNotMatch(short, /code-card__fold/);
  assert.match(short, /aria-label="复制代码（2 行）"/);
  assert.match(short, /const a = 1;/);
});

test("中文输入法事件在 nativeEvent、顶层标记与 keyCode 229 下都阻止回车提交", () => {
  assert.equal(isImeComposing({ isComposing: true }), true);
  assert.equal(isImeComposing({ nativeEvent: { isComposing: true } }), true);
  assert.equal(isImeComposing({ keyCode: 229 }), true);
  assert.equal(isImeComposing({ nativeEvent: { keyCode: 229 } }), true);
  assert.equal(isImeComposing({ key: "Enter", isComposing: false, keyCode: 13 }), false);
  assert.equal(isImeComposing(null), false);

  const composer = readSource("features/chat/ui/ChatComposer.tsx");
  assert.match(composer, /isImeComposing\(event\)/);
  assert.match(composer, /onCompositionStart=/);
  assert.match(composer, /onCompositionEnd=/);
  const bubble = readSource("features/chat/ui/MessageBubble.tsx");
  assert.match(bubble, /editComposingRef\.current \|\| isImeComposing\(event\)/);
  assert.match(bubble, /onCompositionStart=/);
});

test("剪贴板 API 被拒时使用同步选区兜底并返回真实结果", async () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  const calls = [];
  let selected = false;
  const textarea = {
    value: "",
    style: {},
    setAttribute() {},
    select() {
      selected = true;
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => textarea,
      body: {
        appendChild: () => calls.push("append"),
        removeChild: () => calls.push("remove"),
      },
      execCommand: (command) => {
        calls.push(command);
        return true;
      },
    },
  });
  try {
    const ok = await copyTextToClipboard("clipboard-fixture");
    assert.equal(ok, true);
    assert.equal(textarea.value, "clipboard-fixture");
    assert.equal(selected, true);
    assert.deepEqual(calls, ["append", "copy", "remove"]);
  } finally {
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else delete globalThis.navigator;
    if (documentDescriptor) Object.defineProperty(globalThis, "document", documentDescriptor);
    else delete globalThis.document;
  }
});

test("滚动记忆按 ChatStore 隔离，保存距底部距离并在重建后恢复", () => {
  assert.equal(CHAT_FOLLOW_THRESHOLD_PX, 48);
  const nearBottom = memoryFromScrollMetrics({
    scrollHeight: 2000,
    scrollTop: 952,
    clientHeight: 1000,
  });
  assert.deepEqual(nearBottom, { pinned: true, fromBottom: 0 });

  const readingUp = memoryFromScrollMetrics({
    scrollHeight: 2000,
    scrollTop: 751,
    clientHeight: 1000,
  });
  assert.deepEqual(readingUp, { pinned: false, fromBottom: 249 });
  assert.equal(distanceFromBottom({ scrollHeight: 2000, scrollTop: 751, clientHeight: 1000 }), 249);

  assert.equal(
    resolveRestoredScrollTop({ scrollHeight: 2000, clientHeight: 1000 }, readingUp),
    751,
  );
  assert.equal(
    resolveRestoredScrollTop(
      { scrollHeight: 2000, clientHeight: 1000 },
      { pinned: true, fromBottom: 999 },
    ),
    1000,
  );
  assert.equal(
    resolveRestoredScrollTop(
      { scrollHeight: 500, clientHeight: 1000 },
      { pinned: false, fromBottom: 300 },
    ),
    0,
  );

  const first = new ChatStore({ sessionId: "first" });
  const second = new ChatStore({ sessionId: "second" });
  rememberChatScroll(first, readingUp);
  assert.deepEqual(readChatScrollMemory(first), readingUp);
  assert.deepEqual(readChatScrollMemory(second), { fromBottom: 0, pinned: true });

  const stream = readSource("features/chat/ui/ChatStreamView.tsx");
  assert.match(stream, /readChatScrollMemory\(store\)/);
  assert.match(stream, /rememberChatScroll\(store/);
  assert.doesNotMatch(stream, /const \[autoFollow, setAutoFollow\]/);
});

test("工具回执显示中文状态但保留稳定 data-ol-tool-card 状态值", () => {
  const cases = [
    ["completed", "已执行", "executed"],
    ["failed", "失败", "failed"],
    ["aborted", "已取消", "cancelled"],
    ["running", "运行中", "running"],
  ];
  for (const [status, label, stable] of cases) {
    const markup = renderToStaticMarkup(
      element(ToolCallCard, {
        toolCall: {
          id: `tool-${status}`,
          name: "shell",
          argumentsText: '{"command":"pwd"}',
          status,
          output: "",
        },
      }),
    );
    assert.match(markup, new RegExp(`data-ol-tool-card="${stable}"`));
    assert.match(markup, new RegExp(label));
  }
});

test("标签栏提供悬停/右键会话动作，App 接线并默认按模式选择分组", () => {
  const markup = renderToStaticMarkup(
    element(AssistantHeader, {
      tabs: [
        { id: "s1", title: "一个很长很长的会话标题用于验证操作按钮不会被标题挤掉", active: true },
        { id: "s2", title: "另一个会话" },
      ],
      onSelectTab: () => {},
      onCloseTab: () => {},
      onRenameTab: () => {},
      onForkTab: () => {},
      onDeleteTab: () => {},
    }),
  );
  assert.match(markup, /aria-label="会话操作"/);
  assert.match(markup, /wb-session-tab-more/);
  assert.match(markup, /wb-session-tab-close/);

  const header = readSource("features/chat/ui/AssistantHeader.tsx");
  assert.match(header, /onRenameTab\?:/);
  assert.match(header, /onForkTab\?:/);
  assert.match(header, /onDeleteTab\?:/);
  assert.match(header, /ContextMenu/);
  assert.match(header, /confirmDeleteTab\(tab\.id\)/);
  assert.match(header, /finishRenameTab\(tab\.id, true\)/);

  const app = readSource("app/App.tsx");
  assert.match(app, /onRenameTab=\{handleRenameSession\}/);
  assert.match(app, /onForkTab=\{handleForkSession\}/);
  assert.match(app, /onDeleteTab=\{handleDeleteSession\}/);
  assert.match(
    app,
    /defaultGrouping: activeMode === "desktop" \? \("recent" as const\) : \("folder" as const\)/,
  );
});

test("第二阶段样式覆盖代码卡头部与标签动作控件", () => {
  const reading = readSource("styles/workbench/reading.css");
  assert.match(reading, /\.code-card__head\s*\{/);
  assert.match(reading, /\.code-card__copy/);
  assert.match(reading, /\.code-card__fold/);
  assert.match(reading, /\.code-card__meta/);
  assert.match(reading, /\.code-card\.is-folded \.code-card__chev/);

  const cards = readSource("styles/workbench/cards.css");
  assert.match(cards, /\.wb-session-tab-more\s*\{/);
  assert.match(cards, /\.wb-session-tab-rename\s*\{/);
  assert.match(cards, /\.wb-session-tab-confirm\s*\{/);
});

test("U2 连接守卫：附件/拖放、上下文环、模型槽、停止与错误原文保持真实接线", () => {
  const composer = readSource("features/chat/ui/ChatComposer.tsx");
  for (const needle of [
    "onPaste={handlePaste}",
    "onDrop={handleDrop}",
    "onPickAttachments",
    "loadAttachmentPaths",
    "computeContextRingMetrics",
    'data-ol-context-ring="true"',
    "data-execution-mode={execution}",
    "onStop",
    "setAttachmentError",
    "onCompositionStart=",
  ]) {
    assert.ok(composer.includes(needle), `ChatComposer 缺少真实接线：${needle}`);
  }

  const stream = readSource("features/chat/ui/ChatStreamView.tsx");
  assert.ok(stream.includes("draftStore={composerDraftFor(store)}"));
  assert.ok(stream.includes("externalAttachmentPaths={externalAttachmentPaths}"));
  assert.ok(stream.includes("contextUsedTokens={contextUsedTokens}"));
  assert.ok(stream.includes("onStop={onStop}"));

  const errorMarkup = renderToStaticMarkup(
    element(MessageBubble, {
      message: {
        id: "m-error",
        role: "assistant",
        content: "第一段原文\n\n第二段原文",
        thinking: "",
        toolCalls: [],
        createdAt: 1,
        settled: true,
        error: "上游 502：保留这一行原始错误",
      },
    }),
  );
  assert.match(errorMarkup, /第一段原文/);
  assert.match(errorMarkup, /第二段原文/);
  assert.match(errorMarkup, /上游 502：保留这一行原始错误/);
});

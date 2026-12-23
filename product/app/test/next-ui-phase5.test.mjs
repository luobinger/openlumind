// U5 弹窗、异常与原生交互：通知结果、审批幂等、断流草稿、错误重试、命令面板与文件选择失败。
import { describe, test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { parse } from "node-html-parser";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) {
      return { format: "module", source: "export default {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
register();
globalThis.React = React;

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_NEXT = join(APP_ROOT, "src-next");
const readSource = (rel) => readFileSync(join(SRC_NEXT, rel), "utf8");
const stripComments = (source) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
const mount = (component, props = {}) => parse(render(h(component, props)));

const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const { isImeComposing } = await import("../src-next/shared/keyboard.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const {
  createDesktopNotificationController,
  createDesktopNotificationIssueReporter,
  describeDesktopNotificationIssue,
} = await import("../src-next/core/desktop/index.ts");
const { AppErrorBanners } = await import("../src-next/app/AppErrorBanners.tsx");
const { createApprovalQueue } = await import("../src-next/app/desktopAgent.ts");
const { tryAutoResumeDraft } = await import("../src-next/app/useDraftAutoResume.ts");
const {
  discardPendingDraftOrThrow,
  regenerateReplyOrThrow,
  restorePendingDraftOrThrow,
} = await import("../src-next/app/pendingDraftActions.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/chatStore.ts");
const { ChatStreamView } = await import("../src-next/features/chat/ui/ChatStreamView.tsx");
const { MessageBubble } = await import("../src-next/features/chat/ui/MessageBubble.tsx");
const { createDatabaseStore } = await import("../src-next/features/database/dbStore.ts");
const { DatabasePanel } = await import("../src-next/features/database/DatabasePanel.tsx");

afterEach(() => {
  setLocale("zh-CN", { persist: false });
});

describe("U5 通知与可见错误", () => {
  test("权限拒绝、不可用和发送失败转成可关闭提示，正常门控不打扰用户", async () => {
    const reports = [];
    const reporter = createDesktopNotificationIssueReporter(
      () => (message) => reports.push(message),
    );

    const denied = createDesktopNotificationController({
      enabled: true,
      onlyWhenUnfocused: false,
      fallbackToWeb: false,
      isNativeAvailable: () => true,
      native: {
        isPermissionGranted: async () => false,
        requestPermission: async () => "denied",
        sendNotification: async () => assert.fail("无权限时不得发送通知"),
      },
      onNotify: reporter,
    });
    const deniedResult = await denied.notifyApprovalRequired("等待审批");
    assert.equal(deniedResult.reason, "permission-denied");
    assert.equal(reports.length, 1);
    assert.match(reports[0], /安全审批提醒未发送/);
    assert.match(reports[0], /系统通知权限未开启/);
    assert.match(reports[0], /应用内提醒仍会保留/);

    const unavailable = createDesktopNotificationController({
      enabled: true,
      onlyWhenUnfocused: false,
      fallbackToWeb: false,
      isNativeAvailable: () => false,
      onNotify: reporter,
    });
    const unavailableResult = await unavailable.notifyTaskComplete("完成");
    assert.equal(unavailableResult.reason, "unavailable");
    assert.match(reports[1], /当前环境不支持系统通知/);

    const errored = createDesktopNotificationController({
      enabled: true,
      onlyWhenUnfocused: false,
      fallbackToWeb: false,
      isNativeAvailable: () => true,
      native: {
        isPermissionGranted: async () => true,
        requestPermission: async () => "granted",
        sendNotification: async () => {
          throw new Error("native denied");
        },
      },
      onNotify: reporter,
    });
    const erroredResult = await errored.notifyTaskComplete("完成");
    assert.equal(erroredResult.reason, "error");
    assert.match(reports[2], /系统通知未能送达/);

    const normal = createDesktopNotificationController({
      enabled: true,
      onlyWhenUnfocused: true,
      fallbackToWeb: false,
      isNativeAvailable: () => false,
      isWindowFocused: () => true,
      onNotify: reporter,
    });
    const focused = await normal.notifyTaskComplete("完成");
    assert.equal(focused.reason, "window-focused");
    assert.equal(
      describeDesktopNotificationIssue(focused, { kind: "task-complete" }),
      null,
    );
    assert.equal(reports.length, 3, "窗口聚焦时跳过通知不是错误");
  });

  test("App 把通知问题、拖放错误和会话错误分别接到可关闭的 role=alert", () => {
    const root = mount(AppErrorBanners, {
      dropError: "拖放失败：目录不可访问",
      notificationError: "任务完成提醒未发送：系统通知权限未开启",
      sessionError: "恢复断流草稿失败",
      onDismissDrop() {},
      onDismissNotification() {},
      onDismissSession() {},
    });
    assert.equal(root.querySelectorAll('[role="alert"]').length, 3);
    assert.match(root.textContent, /目录不可访问/);
    assert.match(root.textContent, /系统通知权限未开启/);
    assert.match(root.textContent, /恢复断流草稿失败/);

    const bridge = stripComments(
      readSource("app/useKernelEventBridge.ts"),
    );
    assert.match(bridge, /kernel\.setNotificationIssueHandler/);
    assert.match(bridge, /setNotificationError\(message\)/);
    const bootstrap = stripComments(readSource("app/bootstrap.ts"));
    assert.match(bootstrap, /createDesktopNotificationIssueReporter/);
    assert.match(bootstrap, /onNotify:\s*createDesktopNotificationIssueReporter/);
    const app = stripComments(readSource("app/App.tsx"));
    assert.match(app, /notificationError=\{notificationError\}/);
    assert.match(app, /onDismissNotification=/);
  });
});

describe("U5 审批与命令面板", () => {
  test("审批队列重复批准/拒绝只结算一次，取消中的请求回传拒绝", async () => {
    const queue = createApprovalQueue();
    const call = { type: "write", path: "/tmp/a", content: "x" };
    const decision = {
      action: "require_approval",
      reason: "需要人工确认",
      gate: "write",
      dangerous: false,
    };
    try {
      const controller = new AbortController();
      const pending = queue.requestApproval(call, decision, controller.signal);
      const id = queue.getQueue()[0]?.id;
      assert.ok(id);
      let settlements = 0;
      pending.then(() => {
        settlements += 1;
      });
      queue.resolveApproval(id, true);
      queue.resolveApproval(id, false);
      assert.equal(await pending, true);
      await Promise.resolve();
      assert.equal(settlements, 1);
      assert.equal(queue.getQueue().length, 0);

      const aborted = new AbortController();
      const cancelled = queue.requestApproval(call, decision, aborted.signal);
      aborted.abort("switch_session");
      assert.equal(await cancelled, false);
      assert.equal(queue.getQueue().length, 0);
    } finally {
      queue.dispose();
    }
  });

  test("命令面板具备模态语义，Esc 受 IME 保护并归还先前焦点", () => {
    assert.equal(
      isImeComposing({ key: "Escape", isComposing: true }),
      true,
    );
    const source = stripComments(readSource("app/WorkbenchActions.tsx"));
    assert.match(source, /role="dialog"/);
    assert.match(source, /aria-modal="true"/);
    assert.match(source, /e\.key !== "Escape" \|\| isImeComposing\(e\)/);
    assert.match(source, /e\.preventDefault\(\)/);
    assert.match(source, /e\.stopPropagation\(\)/);
    assert.match(source, /target\?\.isConnected/);
    assert.match(source, /target\.focus\(\{ preventScroll: true \}\)/);
  });
});

describe("U5 断流草稿与重试", () => {
  test("恢复/丢弃清理失败会报错并保留草稿，并发恢复只生成一条消息", async () => {
    let rows = [
      { sessionId: "draft-s", gen: 2, text: "半截回复", reasoning: "思考" },
    ];
    let failClear = true;
    let clearCalls = 0;
    const persist = {
      async appendTranscriptEvent() {},
      async readAllDrafts() {
        return rows.map((row) => ({ ...row }));
      },
      async clearDraft(sessionId) {
        clearCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (failClear) throw new Error("草稿库写入失败");
        rows = rows.filter((row) => row.sessionId !== sessionId);
      },
    };
    const orchestrator = new ChatOrchestrator({
      sessionId: "draft-s",
      initialStore: new ChatStore({ sessionId: "draft-s" }),
      sessionsPersist: persist,
    });
    try {
      await orchestrator.checkPendingDrafts();
      await assert.rejects(
        orchestrator.restoreDraft("draft-s"),
        /草稿库写入失败/,
      );
      assert.equal(orchestrator.store.getSnapshot().messages.length, 0);
      assert.ok(orchestrator.getState().activePendingDraft);
      await assert.rejects(
        orchestrator.discardDraft("draft-s"),
        /草稿库写入失败/,
      );
      assert.ok(orchestrator.getState().activePendingDraft);

      failClear = false;
      clearCalls = 0;
      const [first, second] = await Promise.all([
        orchestrator.restoreDraft("draft-s"),
        orchestrator.restoreDraft("draft-s"),
      ]);
      assert.ok(first && second);
      assert.equal(first.id, second.id, "并发恢复共享同一 Promise，返回同一条幂等消息");
      assert.equal(orchestrator.store.getSnapshot().messages.length, 1);
      assert.equal(orchestrator.getState().activePendingDraft, null);
      assert.equal(clearCalls, 1);
      assert.equal(rows.length, 0);
    } finally {
      orchestrator.dispose();
    }
  });

  test("自动恢复失败会显示原因且同一草稿不再自动重试，手动提示仍保留", async () => {
    const draft = {
      sessionId: "auto-s",
      gen: 4,
      text: "未完成回复",
      reasoning: "",
    };
    const attempted = new Set();
    const errors = [];
    let restoreCalls = 0;
    const options = {
      draft,
      attempted,
      recordResume: () => ({ allowed: true }),
      restoreDraft: async () => {
        restoreCalls += 1;
        return null;
      },
      onError: (message) => errors.push(message),
    };
    assert.equal(await tryAutoResumeDraft(options), "failed");
    assert.equal(restoreCalls, 1);
    assert.match(errors[0], /自动恢复断流草稿失败/);
    assert.match(errors[0], /草稿提示已保留/);
    assert.equal(await tryAutoResumeDraft(options), "skipped");
    assert.equal(restoreCalls, 1);
    assert.equal(errors.length, 1);

    setLocale("zh-CN", { persist: false });
    const store = new ChatStore({ sessionId: "auto-s" });
    try {
      const root = mount(ChatStreamView, {
        store,
        voiceStyle: "default",
        pendingDraft: draft,
        onRestoreDraft: async () => {},
        onDiscardDraft: async () => {},
        onSend() {},
        onStop() {},
        onChangeVoiceStyle() {},
      });
      assert.ok(root.querySelector('[data-ol-pending-draft="auto-s"]'));
      assert.match(root.querySelector('[data-ol-pending-draft="auto-s"]').textContent, /恢复/);
      assert.match(root.querySelector('[data-ol-pending-draft="auto-s"]').textContent, /丢弃/);
      assert.doesNotMatch(root.textContent, /确认丢弃？/);
    } finally {
      store.dispose();
    }

    const streamSource = stripComments(
      readSource("features/chat/ui/ChatStreamView.tsx"),
    );
    assert.match(streamSource, /completedDraftKey === pendingDraftKey/);
    assert.match(streamSource, /disabled=\{\s*draftAction !== null/);
    assert.match(streamSource, /确认丢弃/);
    assert.match(streamSource, /role="alert"/);
    assert.match(streamSource, /draftActionError/);

    const app = stripComments(readSource("app/App.tsx"));
    assert.match(app, /onRestoreDraft=\{restorePendingDraft\}/);
    assert.match(app, /discardPendingDraftOrThrow/);
    await assert.rejects(
      restorePendingDraftOrThrow(
        { restoreDraft: async () => null },
        "missing",
      ),
      /未找到可恢复的草稿/,
    );
    await assert.rejects(
      discardPendingDraftOrThrow(
        {
          discardDraft: async () => {
            throw new Error("草稿库写入失败");
          },
        },
        "draft-s",
      ),
      /丢弃断流草稿失败.*草稿提示已保留/,
    );
  });

  test("错误回复展示直接重试按钮，流式期间禁用，重试仍走既有重新生成入口", async () => {
    const store = new ChatStore({ sessionId: "retry-s" });
    try {
      const { assistantMessageId } = store.startTurn({
        userContent: "请继续",
        userSequence: 0,
        assistantSequence: 1,
      });
      store.failTurn("连接在返回前中断", assistantMessageId);
      const message = store
        .getSnapshot()
        .messages.find((item) => item.id === assistantMessageId);
      assert.ok(message?.error);

      const active = mount(MessageBubble, {
        message,
        onRegenerate: async () => {},
      });
      assert.ok(active.querySelector('[data-testid="message-retry-assistant-turn-1"]'));
      assert.equal(
        active.querySelector('[data-testid="message-retry-assistant-turn-1"]').hasAttribute("disabled"),
        false,
      );

      const disabled = mount(MessageBubble, {
        message,
        onRegenerate: async () => {},
        actionsDisabled: true,
      });
      assert.ok(
        disabled
          .querySelector('[data-testid="message-retry-assistant-turn-1"]')
          .hasAttribute("disabled"),
      );
      const noHandler = mount(MessageBubble, { message });
      assert.equal(
        noHandler.querySelector('[data-testid^="message-retry-"]'),
        null,
      );

      const app = stripComments(readSource("app/App.tsx"));
      assert.match(app, /regenerateReplyOrThrow/);
      await assert.rejects(
        regenerateReplyOrThrow(
          {
            regenerateMessage: async () => ({ outcome: "error" }),
            store: { getSnapshot: () => ({ error: null }) },
          },
          message.id,
        ),
        /未能启动重试/,
      );
      const bubble = stripComments(
        readSource("features/chat/ui/MessageBubble.tsx"),
      );
      assert.match(bubble, /if \(!onRegenerate \|\| retrying \|\| actionsDisabled\) return/);
      assert.match(bubble, /void handleRetry\(\)/);
    } finally {
      store.dispose();
    }
  });
});

describe("U5 文件选择器失败返回路径", () => {
  test("数据库选择错误进入真实 store 并显示在面板 role=alert；取消不会伪造错误", async () => {
    const store = createDatabaseStore({
      port: {
        async dbQuery() {
          return { columns: [], rows: [], row_count: 0 };
        },
      },
      storage: new MemoryStorage(),
      isDesktopRuntime: true,
    });
    try {
      assert.equal(store.getSnapshot().lastError, null);
      store.reportError("选择数据库文件失败：权限被拒绝");
      assert.equal(
        store.getSnapshot().lastError,
        "选择数据库文件失败：权限被拒绝",
      );
      const root = mount(DatabasePanel, { store });
      const error = root.querySelector('[data-ol-db-error="true"]');
      assert.ok(error);
      assert.equal(error.getAttribute("role"), "alert");
      assert.match(error.textContent, /权限被拒绝/);
      store.clearError();
      assert.equal(store.getSnapshot().lastError, null);

      const source = stripComments(
        readSource("features/database/DatabasePanel.tsx"),
      );
      assert.match(source, /store\.clearError\(\)/);
      assert.match(source, /store\.reportError\(`选择数据库文件失败/);
      const extensions = stripComments(
        readSource("features/extensions/ExtensionsMarketView.tsx"),
      );
      assert.match(extensions, /if \(picked && picked\.trim\(\)\)/);
      assert.match(extensions, /选择本地扩展安装包失败/);
    } finally {
      store.dispose();
    }
  });

  test("QuickOpenDialog 与 Sidebar 历史弹窗均声明 aria-modal=\"true\" 以便原生子网页避让与无障碍聚焦", () => {
    const quickOpen = stripComments(readSource("features/search/QuickOpenDialog.tsx"));
    assert.match(quickOpen, /data-testid="quick-open-dialog"[\s\S]*?aria-modal="true"/);
    const sidebar = stripComments(readSource("features/sidebar/Sidebar.tsx"));
    assert.match(sidebar, /role="dialog"\s+aria-modal="true"\s+aria-label=\{t\("sidebar\.history\.heading"\)\}/);
  });
});

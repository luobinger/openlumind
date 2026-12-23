// 独立审核修复回归（2026-12-23）：P1 草稿并发/值键复核、P2 IME 统一/重命名守卫/流式避让、P3 冲突弹窗。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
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

function walkSources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkSources(full, out);
    } else if (/\.(ts|tsx)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { buildRecoveredDraftMessageId } = await import("../src-next/app/chatOrchestratorDrafts.ts");
const { tryAutoResumeDraft } = await import("../src-next/app/useDraftAutoResume.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/chatStore.ts");
const { shouldApplyChineseRename } = await import("../src-next/features/editor/editorAutomation.ts");
const { EditorClosePrompt } = await import("../src-next/features/editor/EditorClosePrompt.tsx");
const {
  keyboardEventToShortcutCombo,
  resolveShortcutActionId,
} = await import("../src-next/core/shortcuts/keybindings.ts");
const { matchShortcutEvent } = await import("../src-next/app/shortcuts.ts");

function deferred() {
  let resolveFn;
  let rejectFn;
  const promise = new Promise((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

describe("P1 草稿协调器并发与防丢回归", () => {
  test("并发 restoreDraft 共享同一 Promise，clearDraft 仅执行一次且两端都返回恢复消息", async () => {
    let rows = [{ sessionId: "s-dup", gen: 5, text: "未完回复", reasoning: "推理" }];
    let clearCalls = 0;
    const gate = deferred();
    const orch = new ChatOrchestrator({
      sessionId: "s-dup",
      initialStore: new ChatStore({ sessionId: "s-dup" }),
      sessionsPersist: {
        async appendTranscriptEvent() {},
        async readAllDrafts() {
          return rows.map((row) => ({ ...row }));
        },
        async clearDraft(sessionId) {
          clearCalls += 1;
          await gate.promise;
          rows = rows.filter((row) => row.sessionId !== sessionId);
        },
      },
    });
    try {
      await orch.checkPendingDrafts();
      const p1 = orch.restoreDraft("s-dup");
      const p2 = orch.restoreDraft("s-dup");
      assert.equal(p1, p2, "同会话并发 restoreDraft 必须复用同一个 Promise");
      gate.resolve();
      const [m1, m2] = await Promise.all([p1, p2]);
      assert.ok(m1);
      assert.equal(m1.id, m2?.id);
      assert.equal(m1.id, buildRecoveredDraftMessageId("s-dup", 5));
      assert.equal(clearCalls, 1);
      assert.equal(orch.store.getSnapshot().messages.length, 1);
      assert.equal(orch.getState().activePendingDraft, null);
    } finally {
      orch.dispose();
    }
  });

  test("clearDraft 期间并发 checkPendingDrafts 刷新出新对象引用时，不得丢草稿", async () => {
    let rows = [{ sessionId: "s-race", gen: 3, text: "重要草稿", reasoning: "思考" }];
    const clearGate = deferred();
    let clearStarted;
    const startedPromise = new Promise((res) => { clearStarted = res; });
    const orch = new ChatOrchestrator({
      sessionId: "s-race",
      initialStore: new ChatStore({ sessionId: "s-race" }),
      sessionsPersist: {
        async appendTranscriptEvent() {},
        async readAllDrafts() {
          return rows.map((row) => ({ ...row }));
        },
        async clearDraft(sessionId) {
          clearStarted();
          await clearGate.promise;
          rows = rows.filter((row) => row.sessionId !== sessionId);
        },
      },
    });
    try {
      await orch.checkPendingDrafts();
      const restorePromise = orch.restoreDraft("s-race");
      await startedPromise;
      // 模拟 clearDraft 等待期间外部触发 checkPendingDrafts 产生新对象引用
      await orch.checkPendingDrafts();
      clearGate.resolve();
      const restored = await restorePromise;
      assert.ok(restored, "刷新对象引用不得导致 clearDraft 成功后返回 null 丢草稿");
      assert.equal(restored.content, "重要草稿");
      assert.equal(orch.store.getSnapshot().messages.length, 1);
      assert.equal(orch.getState().activePendingDraft, null);
    } finally {
      orch.dispose();
    }
  });

  test("clearDraft 成功后若已存在新一代草稿，恢复旧草稿且不误删新一代草稿", async () => {
    let rows = [{ sessionId: "s-gen", gen: 1, text: "旧草稿", reasoning: "" }];
    const clearGate = deferred();
    let clearStarted;
    const startedPromise = new Promise((res) => { clearStarted = res; });
    const orch = new ChatOrchestrator({
      sessionId: "s-gen",
      initialStore: new ChatStore({ sessionId: "s-gen" }),
      sessionsPersist: {
        async appendTranscriptEvent() {},
        async readAllDrafts() {
          return rows.map((row) => ({ ...row }));
        },
        async clearDraft() {
          clearStarted();
          await clearGate.promise;
        },
      },
    });
    try {
      await orch.checkPendingDrafts();
      const restorePromise = orch.restoreDraft("s-gen");
      await startedPromise;
      rows = [{ sessionId: "s-gen", gen: 2, text: "新草稿", reasoning: "" }];
      await orch.checkPendingDrafts();
      clearGate.resolve();
      const restored = await restorePromise;
      assert.equal(restored?.id, buildRecoveredDraftMessageId("s-gen", 1));
      assert.equal(orch.getState().activePendingDraft?.gen, 2);
      assert.equal(orch.getState().activePendingDraft?.text, "新草稿");
    } finally {
      orch.dispose();
    }
  });

  test("checkPendingDrafts 读取抛错时保留已知草稿；restore 与 discard 并发串行互斥", async () => {
    let failRead = false;
    const rows = [{ sessionId: "s-err", gen: 9, text: "保留草稿", reasoning: "" }];
    const clearGate = deferred();
    let clearCount = 0;
    const orch = new ChatOrchestrator({
      sessionId: "s-err",
      initialStore: new ChatStore({ sessionId: "s-err" }),
      sessionsPersist: {
        async appendTranscriptEvent() {},
        async readAllDrafts() {
          if (failRead) throw new Error("disk busy");
          return rows.map((row) => ({ ...row }));
        },
        async clearDraft() {
          clearCount += 1;
          await clearGate.promise;
          rows.length = 0;
        },
      },
    });
    try {
      await orch.checkPendingDrafts();
      failRead = true;
      const kept = await orch.checkPendingDrafts();
      assert.equal(kept.length, 1);
      assert.equal(orch.getState().activePendingDraft?.gen, 9);

      failRead = false;
      const restoreP = orch.restoreDraft("s-err");
      const discardP = orch.discardDraft("s-err");
      clearGate.resolve();
      const [restored] = await Promise.all([restoreP, discardP]);
      assert.ok(restored);
      assert.equal(clearCount, 1);
      assert.equal(orch.getState().activePendingDraft, null);
    } finally {
      orch.dispose();
    }
  });
});

describe("P2 IME 统一、重命名守卫与流式避让", () => {
  test("src-next 除 shared/keyboard.ts 外无直接 isComposing / keyCode === 229 判断", () => {
    const offenders = [];
    for (const file of walkSources(SRC_NEXT)) {
      if (file.endsWith("/shared/keyboard.ts")) continue;
      const text = readFileSync(file, "utf8");
      const stripped = text
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      if (/\bisComposing\b(?!\s*\??\s*:)|keyCode\s*===\s*229/.test(stripped)) {
        offenders.push(file.slice(SRC_NEXT.length + 1));
      }
    }
    assert.deepEqual(offenders, []);
  });

  test("快捷键识别与匹配在 keyCode === 229 时全部拦截", () => {
    const imeEvent = { key: "k", metaKey: true, keyCode: 229, defaultPrevented: false };
    assert.equal(keyboardEventToShortcutCombo(imeEvent, "mac"), null);
    assert.equal(resolveShortcutActionId(imeEvent, { "mod+k": "view.commands" }, "mac"), null);
    assert.equal(matchShortcutEvent(imeEvent), null);
  });

  test("异步中文标识符重命名仅在 URI 和全文均未变时允许应用", () => {
    const base = {
      aborted: false,
      expectedUri: "file:///a.ts",
      expectedText: "const 数量 = 1;",
      currentUri: "file:///a.ts",
      currentText: "const 数量 = 1;",
    };
    assert.equal(shouldApplyChineseRename(base), true);
    assert.equal(shouldApplyChineseRename({ ...base, aborted: true }), false);
    assert.equal(shouldApplyChineseRename({ ...base, currentUri: "file:///b.ts" }), false);
    assert.equal(shouldApplyChineseRename({ ...base, currentText: "const 数量 = 2;" }), false);
    assert.equal(shouldApplyChineseRename({ ...base, currentText: "" }), false);
  });

  test("自动恢复在流式忙碌态暂停且不消耗 attempted，空闲后仍可尝试一次", async () => {
    const draft = { sessionId: "busy-s", gen: 4, text: "草稿", reasoning: "" };
    const attempted = new Set();
    let calls = 0;
    const baseOpts = {
      draft,
      attempted,
      recordResume: () => ({ allowed: true }),
      restoreDraft: async () => {
        calls += 1;
        return { id: "ok" };
      },
    };
    assert.equal(await tryAutoResumeDraft({ ...baseOpts, paused: true }), "skipped");
    assert.equal(calls, 0);
    assert.equal(attempted.size, 0);
    assert.equal(await tryAutoResumeDraft({ ...baseOpts, paused: false }), "restored");
    assert.equal(calls, 1);
    assert.equal(await tryAutoResumeDraft({ ...baseOpts, paused: false }), "skipped");
    assert.equal(calls, 1);
  });
});

describe("P3 未保存关闭冲突提示", () => {
  test("EditorClosePrompt 传入冲突 error 时以 role=alert 展示并保留操作出口", () => {
    const root = parse(
      render(
        h(EditorClosePrompt, {
          title: "demo.ts",
          busy: false,
          error: "检测到外部修改冲突，已阻止覆盖",
          onSave() {},
          onDiscard() {},
          onCancel() {},
        }),
      ),
    );
    const alert = root.querySelector('[role="alert"]');
    assert.ok(alert);
    assert.match(alert.textContent, /检测到外部修改冲突/);
    assert.match(root.textContent, /不保存/);
    assert.match(root.textContent, /取消/);
  });
});

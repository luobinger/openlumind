/**
 * 未保存标签关闭决策：保存并关闭 / 不保存 / 取消。
 * 抽取成纯异步流程，便于用真实文件端口验证“取消不改磁盘”和冲突保护。
 */

import type { EditorStore } from "./editorStore";

export type EditorCloseChoice = "save" | "discard" | "cancel";

export interface EditorCloseOutcome {
  readonly closed: boolean;
  readonly saved: boolean;
  readonly conflict?: string;
  readonly error?: string;
}

export async function applyEditorCloseChoice(
  store: EditorStore,
  tabId: string,
  choice: EditorCloseChoice,
): Promise<EditorCloseOutcome> {
  const tab = store.getSnapshot().tabs.find((item) => item.id === tabId);
  if (!tab || choice === "cancel") {
    return { closed: false, saved: false };
  }
  if (choice === "discard") {
    return { closed: store.closeTab(tabId), saved: false };
  }
  try {
    const result = await store.saveTab(tabId);
    if (result.status === "saved" || result.status === "clean") {
      return {
        closed: store.closeTab(tabId),
        saved: result.status === "saved",
      };
    }
    if (result.status === "conflict") {
      return { closed: false, saved: false, conflict: result.message };
    }
    return { closed: false, saved: false };
  } catch (error) {
    return {
      closed: false,
      saved: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

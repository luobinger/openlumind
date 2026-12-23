/**
 * 「留下来的工作树」刷新：读取当前仓库真实 Git 状态，不伪造列表。
 */

import type { AppKernel } from "@/app/bootstrap";

export interface SettingsWorktreeRefreshResult {
  readonly status: "ready" | "no-repo" | "error";
  readonly error: string | null;
}

export async function loadSettingsWorktrees(
  kernel: AppKernel,
): Promise<SettingsWorktreeRefreshResult> {
  try {
    if (!kernel.gitStore.getSnapshot().isRepo) {
      await kernel.gitStore.refresh().catch(() => {});
    }
    if (!kernel.gitStore.getSnapshot().isRepo) {
      return { status: "no-repo", error: null };
    }
    await kernel.gitStore.loadKeptWorktrees();
    return { status: "ready", error: null };
  } catch (error) {
    return {
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

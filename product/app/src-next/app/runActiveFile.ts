/**
 * 一键运行当前文件：在真实集成终端中创建/复用会话并写入运行命令。
 * 返回可展示的错误文案；成功或无错误返回 null。零假执行。
 */

import type { AppKernel } from "@/app/bootstrap";
import type { TranslateParams } from "@/shared/i18n";

export async function runCommandInTerminal(
  kernel: AppKernel,
  command: string,
  t: (key: string, params?: TranslateParams) => string,
): Promise<string | null> {
  try {
    const root = kernel.workspaceStore.getSnapshot().rootPath;
    if (root) {
      kernel.terminalStore.setDefaultCwd(root);
    }
    await kernel.terminalStore.bootstrap();
    const termSnap = kernel.terminalStore.getSnapshot();
    let targetId = termSnap.activeSessionId ?? termSnap.sessions[0]?.id ?? null;
    const activeSession = targetId
      ? termSnap.sessions.find((session) => session.id === targetId)
      : undefined;
    if (
      !targetId ||
      activeSession?.exited ||
      (kernel.isTauriRuntime && activeSession?.backendId === null)
    ) {
      targetId = await kernel.terminalStore.createSession(root ? { cwd: root } : {});
    }
    if (!kernel.isTauriRuntime) {
      return t("app.previewTerminalUnsupported", { command });
    }
    const created = kernel.terminalStore
      .getSnapshot()
      .sessions.find((session) => session.id === targetId);
    if (created && created.backendId === null) {
      return created.error
        ? t("app.terminalStartFailed", { error: created.error })
        : t("app.terminalNotReady");
    }
    await kernel.terminalStore.writeInput(targetId, `${command}\r`);
    return null;
  } catch (err) {
    return t("app.runFileFailed", { error: err instanceof Error ? err.message : String(err) });
  }
}

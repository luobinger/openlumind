import type { AppKernel } from "./bootstrap";
import { getRequestedDemoProject, isDemoWorkspaceEnabled } from "./previewWorkspaceDemo";
import type { ChatMessageRecord } from "@/features/chat/engine/chatStore";

/**
 * 将纯内存示例项目载入当前会话工作区，并注入一段演示对话。
 * 全程只写内存 store，不触碰磁盘、不执行命令。
 */
export async function seedPreviewWorkspaceDemo(
  kernel: AppKernel,
  options: { readonly force?: boolean } = {},
): Promise<boolean> {
  if (!options.force && !isDemoWorkspaceEnabled(kernel.isTauriRuntime)) return false;
  const project = getRequestedDemoProject();
  const currentRoot = kernel.workspaceStore.getSnapshot().rootPath;
  if (!currentRoot || options.force) {
    await kernel.workspaceStore.openWorkspace(project.root);
  }
  // 展开顶层子目录，让文件树首屏就是展开的丰富结构。
  const topDirs = kernel.workspaceStore.getSnapshot().tree.filter(node => node.isDir);
  for (const dir of topDirs.slice(0, 3)) {
    if (!dir.expanded) await kernel.workspaceStore.toggleDir(dir.path).catch(() => {});
  }
  // 展开 openFile 所在的中间目录（如 assets/js、src-tauri/src），确保编辑器打开的文件在树中可见。
  const openParts = project.open.split("/");
  for (let index = 1; index < openParts.length; index++) {
    const dirPath = `${project.root}/${openParts.slice(0, index).join("/")}`;
    const tree = kernel.workspaceStore.getSnapshot().tree;
    const findDir = (nodes: readonly typeof tree[number][]): typeof tree[number] | undefined => {
      for (const node of nodes) {
        if (node.path === dirPath) return node;
        const nested = findDir(node.children);
        if (nested) return nested;
      }
      return undefined;
    };
    const dir = findDir(tree);
    if (dir && !dir.expanded) await kernel.workspaceStore.toggleDir(dir.path).catch(() => {});
  }
  await kernel.editorStore.openFile(`${project.root}/${project.open}`).catch(() => null);
  kernel.chatOrchestrator.setWorkspaceRoot(project.root);

  const store = kernel.chatOrchestrator.store;
  if (!store.getSnapshot().messages.length) {
    const base = Date.now() - 60_000;
    store.appendRecoveredMessage({
      id: "demo-user-1",
      role: "user",
      content: project.prompt,
      thinking: "",
      toolCalls: [],
      createdAt: base,
      settled: true,
    } as Omit<ChatMessageRecord, "toolCalls">);

    project.steps.forEach((step, index) => {
      const record: Omit<ChatMessageRecord, "toolCalls"> & { toolCalls: ChatMessageRecord["toolCalls"] } = {
        id: `demo-assistant-${index + 1}`,
        role: "assistant",
        content: step.say,
        thinking: "",
        toolCalls: step.tool
          ? [{
              id: `demo-tool-${index + 1}`,
              name: step.tool.name,
              argumentsText: step.tool.args,
              status: "completed" as const,
              output: step.tool.output,
            }]
          : [],
        createdAt: base + (index + 1) * 4000,
        settled: true,
      };
      store.appendRecoveredMessage(record);
    });
  }
  return true;
}

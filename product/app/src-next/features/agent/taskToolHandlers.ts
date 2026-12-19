/**
 * 目录 `task_create` / `task_get` / `task_list` / `task_update` 的真实处理器。
 *
 * 作用域由宿主传入的 sessionId 决定（dispatch 只从 getSessionId() 取，不读模型参数），
 * 每一项操作都从应用存储读取并写回，不在内存里留一份“看起来还在”的影子；读取失败、
 * 数据损坏、存储不可用或写入失败都返回失败回执（ok:false），绝不谎报成功。
 *
 * 依赖边界：仅同域 agent 模块与类型，零 React 依赖。
 */

import type { ToolReceipt } from "./receipts";
import type { ExtraHandlerHelpers } from "./desktopToolExtraHandlers";
import {
  AgentTaskStoreError,
  agentTaskScopeKey,
  createAgentTaskRepository,
  validateAgentTaskArgs,
  type AgentTaskStoragePort,
} from "./agentTaskStore";

export type DesktopAgentTaskPort = AgentTaskStoragePort;

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as { message: unknown }).message ?? "");
    if (message) return message;
  }
  return String(error ?? "未知错误");
}

/**
 * 兼容跨入口模块实例（例如测试从带 `.ts` 后缀的路径导入）：按 name/code 识别，
 * 不只依赖 `instanceof`，否则存储错误会被误降级成通用失败码。
 */
function asAgentTaskStoreError(error: unknown): AgentTaskStoreError | null {
  if (error instanceof AgentTaskStoreError) return error;
  if (
    error &&
    typeof error === "object" &&
    "name" in error &&
    (error as { name: unknown }).name === "AgentTaskStoreError" &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string"
  ) {
    const code = (error as { code: string }).code as AgentTaskStoreError["code"];
    return new AgentTaskStoreError(code, errorMessage(error));
  }
  return null;
}

function attemptedForStoreError(code: string): boolean {
  // 读/写/损坏属于执行期失败；缺会话、端口/存储不可用与未找到 ID 都发生在任何写入之前。
  return (
    code === "AGENT_TASK_STORE_READ_FAILED" ||
    code === "AGENT_TASK_STORE_WRITE_FAILED" ||
    code === "AGENT_TASK_STORE_CORRUPT"
  );
}

export async function handleAgentTaskTool(
  port: DesktopAgentTaskPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!port) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载任务存储端口，无法访问跟踪任务。", {
      attempted: false,
    });
  }
  const toolName = String(h.toolName || h.call?.type || "").trim();
  const validation = validateAgentTaskArgs(toolName, h.raw);
  if (!validation.ok) {
    return h.fail(validation.code, validation.message, { attempted: false });
  }
  let key: string;
  try {
    key = agentTaskScopeKey(h.sessionId);
  } catch (error) {
    const storeError = asAgentTaskStoreError(error);
    return h.fail(storeError?.code ?? "NO_SESSION", errorMessage(error), { attempted: false });
  }
  const repository = createAgentTaskRepository(port, key);
  try {
    if (validation.action === "create") {
      const task = repository.create({
        subject: validation.subject,
        description: validation.description,
      });
      return h.ok(
        `已创建任务 ${task.id}：${task.subject}（${task.status}）\n描述：${task.description || "（无）"}`,
        {
          // 写的是应用存储而非工作区文件：不推进工作区验收账本。
          mutated: false,
          raw: { command: "task_create", key, task },
        },
      );
    }
    if (validation.action === "list") {
      const tasks = repository.list();
      const rows =
        tasks.map((task) => `- [${task.status}] ${task.id} — ${task.subject}`).join("\n") ||
        "（还没有任务）";
      return h.ok(`任务列表（${tasks.length} 个）：\n${rows}`, {
        mutated: false,
        raw: { command: "task_list", key, tasks },
      });
    }
    if (validation.action === "get") {
      const task = repository.get(validation.taskId);
      return h.ok(
        `任务 ${task.id}：${task.subject}\n状态：${task.status}\n描述：${task.description || "（无）"}\n创建：${new Date(task.createdAt).toISOString()}\n更新：${new Date(task.updatedAt).toISOString()}`,
        { mutated: false, raw: { command: "task_get", key, task } },
      );
    }
    const { task, previous } = repository.update(validation.taskId, validation.patch);
    return h.ok(
      `任务 ${task.id} 已更新：${previous.status} → ${task.status}（${task.subject}）`,
      {
        mutated: false,
        raw: { command: "task_update", key, task, previousStatus: previous.status },
      },
    );
  } catch (error) {
    const storeError = asAgentTaskStoreError(error);
    if (storeError) {
      return h.fail(storeError.code, storeError.message, {
        attempted: attemptedForStoreError(storeError.code),
        raw: { command: toolName, key },
      });
    }
    return h.fail("AGENT_TASK_STORE_FAILED", errorMessage(error), { attempted: true });
  }
}

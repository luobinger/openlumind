/**
 * 跟踪仍在执行的 Workflow 运行，让项目或会话切换能够取消绑定旧上下文的步骤。
 * 只保存取消回调与不可变上下文标识，不接触工具参数、回执或用户数据。
 */
export interface WorkflowRunRegistration {
  readonly runId: string;
  readonly contextKey: string;
  readonly abort: (reason: string) => void;
}

export interface WorkflowRunRegistry {
  register(registration: WorkflowRunRegistration): () => void;
  /** 跟踪审批等待阶段的取消回调；不计入 active 运行 size()，避免干扰既有登记语义。 */
  trackPreparation?(abort: (reason: string) => void): () => void;
  cancelWhere(
    predicate: (registration: WorkflowRunRegistration) => boolean,
    reason: string,
  ): number;
  cancelAll(reason: string): number;
  readonly size: () => number;
}

export function createWorkflowRunRegistry(): WorkflowRunRegistry {
  const active = new Map<string, WorkflowRunRegistration>();
  const pendingPreparations = new Set<(reason: string) => void>();

  return {
    register(registration) {
      active.set(registration.runId, registration);
      return () => {
        if (active.get(registration.runId) === registration) {
          active.delete(registration.runId);
        }
      };
    },
    trackPreparation(abort) {
      pendingPreparations.add(abort);
      return () => {
        pendingPreparations.delete(abort);
      };
    },
    cancelWhere(predicate, reason) {
      const matches = [...active.values()].filter(predicate);
      for (const registration of matches) {
        registration.abort(reason);
      }
      return matches.length;
    },
    cancelAll(reason) {
      for (const abort of [...pendingPreparations]) {
        abort(reason);
      }
      return this.cancelWhere(() => true, reason);
    },
    size() {
      return active.size;
    },
  };
}

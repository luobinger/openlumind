import {
  checkWorkflowWorkspacePending,
  createAgentJournalWorkflowPort,
  type WorkflowJournalPort,
  type WorkflowPanelRuntimePort,
  type WorkflowPendingCheckResult,
} from "@/features/workflow";
import {
  workflowRunContextFromSnapshot,
  type WorkflowRunContextSnapshot,
} from "@/core/security/workflowRunContext";
import type { AgentJournalRequest } from "@/features/workflow/workflowJournal";
import type { WorkflowRunRegistry } from "./workflowRunRegistry";

export interface CreateWorkflowRuntimeWiringOptions {
  readonly captureRunContext: () => WorkflowRunContextSnapshot;
  readonly registry: WorkflowRunRegistry;
  readonly invokeJournal: (request: AgentJournalRequest) => Promise<unknown>;
}

export interface WorkflowRuntimeWiring {
  readonly captureRunContext: () => WorkflowRunContextSnapshot;
  readonly freezeRunContext: (value: unknown) => WorkflowRunContextSnapshot;
  readonly trackPendingAbort: (abort: (reason: string) => void) => () => void;
  readonly checkPendingConflict: (
    runContext: unknown,
  ) => Promise<WorkflowPendingCheckResult>;
  readonly createJournal: (runContext: unknown) => WorkflowJournalPort;
  readonly panelRuntime: WorkflowPanelRuntimePort;
}

export function createWorkflowRuntimeWiring(
  options: CreateWorkflowRuntimeWiringOptions,
): WorkflowRuntimeWiring {
  const freezeRunContext = (value: unknown): WorkflowRunContextSnapshot => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Workflow 运行上下文缺失。");
    }
    const candidate = value as {
      readonly version?: unknown;
      readonly fingerprint?: unknown;
    };
    const snapshot = workflowRunContextFromSnapshot(
      value as WorkflowRunContextSnapshot,
    );
    if (
      candidate.version !== 1 ||
      typeof candidate.fingerprint !== "string" ||
      candidate.fingerprint !== snapshot.fingerprint
    ) {
      throw new Error("Workflow 运行上下文快照无效。");
    }
    return snapshot;
  };

  const checkPendingConflict = async (
    value: unknown,
  ): Promise<WorkflowPendingCheckResult> => {
    const snapshot = freezeRunContext(value);
    const result = await checkWorkflowWorkspacePending({
      workspaceRoot: snapshot.workspaceRoot,
      sessionId: snapshot.sessionId,
      invoke: options.invokeJournal,
    });
    if (result.blocked) notifyReview(false);
    return result;
  };

  const createJournal = (value: unknown): WorkflowJournalPort => {
    const snapshot = freezeRunContext(value);
    return createAgentJournalWorkflowPort({
      sessionId: snapshot.sessionId,
      workspaceRoot: snapshot.workspaceRoot,
      async invoke(request) {
        try {
          const result = await options.invokeJournal(request);
          if ((result as { pending?: boolean } | null)?.pending === true) notifyReview(false);
          return result;
        } catch (error) {
          notifyReview(false);
          throw error;
        }
      },
    });
  };

  return {
    captureRunContext: options.captureRunContext,
    freezeRunContext,
    trackPendingAbort: (abort) =>
      options.registry.trackPreparation?.(abort) ?? (() => undefined),
    checkPendingConflict,
    createJournal,
    panelRuntime: {
      captureRunContext() {
        const snapshot = options.captureRunContext();
        return {
          runContext: snapshot,
          contextKey: snapshot.fingerprint,
        };
      },
      createJournal,
      registerRun: (registration) =>
        options.registry.register(registration),
      openReview: () => notifyReview(true),
    },
  };
}

function notifyReview(focus = false) {
  if (typeof window === "undefined") return;
  const event =
    typeof CustomEvent === "function"
      ? new CustomEvent("workflow-review", { detail: { focus } })
      : new Event("workflow-review");
  window.dispatchEvent(event);
}

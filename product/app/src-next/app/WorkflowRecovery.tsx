import { useEffect, useRef, useState } from "react";
import { ipc } from "@/core/ipc";
import {
  parseRecoverWorkspaceRuns,
  resolveWorkflowJournalRpcCode,
  type WorkflowPendingWorkspaceRun,
} from "@/features/workflow/workflowJournal";

type RecoveryError = { code: string; detail: string };

export function WorkflowRecovery({ root }: { root: string }) {
  const [runs, setRuns] = useState<readonly WorkflowPendingWorkspaceRun[]>([]);
  const [error, setError] = useState<RecoveryError | null>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<{ key: string; applied: boolean }>();
  const [refresh, setRefresh] = useState(0);
  const submitting = useRef(false);
  const asideRef = useRef<HTMLElement | null>(null);
  const focusPendingRef = useRef(false);

  useEffect(() => {
    let epoch = 0;
    async function scan(event?: Event) {
      if ((event as CustomEvent<{ focus?: boolean }> | undefined)?.detail?.focus === true) {
        focusPendingRef.current = true;
      }
      const ticket = ++epoch;
      try {
        const reply = await ipc.agentRuntime.journal({ request: { op: "recover_workspace", root } });
        if (ticket !== epoch) return;
        const rows = parseRecoverWorkspaceRuns(reply);
        setRuns(rows);
        setError(null);
      } catch (e) {
        if (ticket === epoch) {
          setError({
            code: resolveWorkflowJournalRpcCode(e, "WORKFLOW_JOURNAL_UNAVAILABLE"),
            detail: e instanceof Error ? e.message : String(e),
          });
        }
      }
    }
    void scan();
    window.addEventListener("focus", scan);
    window.addEventListener("workflow-review", scan);
    return () => {
      epoch++;
      window.removeEventListener("focus", scan);
      window.removeEventListener("workflow-review", scan);
    };
  }, [root, refresh]);

  const pending = runs.flatMap((run) => run.steps
    .filter((step) => step.state === "unknown" || !run.sameWindow)
    .map((step) => ({ run, step })));
  const visible = pending.length > 0 || error !== null;

  useEffect(() => {
    if (!visible || !focusPendingRef.current) return;
    focusPendingRef.current = false;
    asideRef.current?.focus();
  }, [visible, runs, error]);

  if (!visible) return null;
  const current = pending.find(({ run }) => run.sameWindow) ?? pending[0];
  const key = current ? JSON.stringify([current.run.runId, current.run.seq, current.step.stepId]) : "";

  async function resolve(applied: boolean) {
    if (submitting.current || !current || choice?.key !== key) return;
    submitting.current = true;
    setBusy(true);
    const { run, step } = current;
    try {
      const result = await ipc.agentRuntime.journal({ request: {
        op: "reconcile_step", sessionId: run.sessionId, root, runId: run.runId,
        generation: run.generation, expectedSeq: run.seq, confirmed: true, closeAfterReview: true,
        data: { stepId: step.stepId, resolution: applied ? "verified_applied" : "not_applied", mutated: applied },
      } });
      if ((result as WorkflowPendingWorkspaceRun | null)?.runId !== run.runId) throw new Error("核查结果未确认");
      setRuns([]);
      setRefresh((n) => n + 1);
    } catch (e) {
      setError({
        code: resolveWorkflowJournalRpcCode(e, "WORKFLOW_JOURNAL_UNAVAILABLE"),
        detail: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setChoice(undefined);
      setBusy(false);
      submitting.current = false;
    }
  }

  return <aside ref={asideRef} tabIndex={-1} data-testid="workflow-recovery" role="alert" style={{ position: "fixed", bottom: 24, right: 20, zIndex: 40,
    width: "min(440px, 90vw)", padding: 16, background: "var(--surface-card)", color: "var(--text-primary)",
    border: "1px solid var(--ol-warning)", borderRadius: "var(--ol-radius)", overflowWrap: "anywhere" }}>
    <strong>工作流核查 · {root}</strong>
    {error ? <p>无法确认日志状态，已保留阻断（{error.code}）。{error.detail}</p> : current && <>
      <p>有 {pending.length} 项待核查。请检查实际文件和命令副作用。核查后不会自动重跑。</p>
      <div>会话 {current.run.sessionId} · 运行 {current.run.runId}</div>
      <p>{current.step.stepNumber ? `第 ${current.step.stepNumber} 步，第 ${current.step.attempt} 次尝试 · ` : ""}{current.step.effect} · 步骤摘要 {current.step.stepId.slice(0, 16)}</p>
      {!current.run.sameWindow ? <p>请回到原窗口核查。</p> : choice && choice.key === key ? <>
        <button disabled={busy} onClick={() => void resolve(choice.applied)}>
          {choice.applied ? "确认已产生变更" : "确认未生效"}并记录核查
        </button>
        <button disabled={busy} onClick={() => setChoice(undefined)}>返回</button>
      </> : <>
        <button onClick={() => setChoice({ key, applied: true })}>已核实有变更</button>
        <button onClick={() => setChoice({ key, applied: false })}>已核实未生效</button>
      </>}
    </>}
    <button disabled={busy} onClick={() => { setChoice(undefined); setRefresh((n) => n + 1); }}>重新检查</button>
  </aside>;
}

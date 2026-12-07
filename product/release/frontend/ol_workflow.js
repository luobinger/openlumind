/**
 * OpenLumind 发布包（dist）`workflow` 调度桥接模块。
 *
 * 与源码 `product/app/src/agent/workflow-engine.js` + `workflow-parser.js` 共用同一份声明式引擎：
 * - 声明式 JSON / YAML 工作流（`phases` / `parallel` / `steps` / `delegate` / `run` / `check` / `report`）
 *   走 `runWorkflow`，`delegate` 委托给发布包 `runtime.workflow.runAgent`；
 * - 若收到 0.14.31 既有的 JS 模块式脚本（`export const meta = ...`），透明回落至 `__olNativeWorkflow`。
 */
import { formatWorkflowProgressText, isNativeJsWorkflowScript, runWorkflow } from "./workflow-engine.js";

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderProgress(vp, snap) {
  if (!vp || !snap) return;
  const rows = (snap.steps || []).map((s) => {
    const icon = s.status === "done" ? "✓" : s.status === "failed" ? "✕" : s.status === "running" ? "◐" : s.status === "skipped" ? "−" : "○";
    return `<div class="wf-step wf-step--${escHtml(s.status)}">${icon} <span>${escHtml(s.phaseId)}/${escHtml(s.id)}</span> · <span>${escHtml(s.label)}</span> <small>${escHtml(s.status)}</small></div>`;
  }).join("");
  if (typeof vp.setAttribute === "function") {
    vp.setAttribute("data-progress", formatWorkflowProgressText(snap));
  }
  vp.innerHTML = `<div class="wf-progress">${rows}</div>`;
}

export async function runOpenLumindWorkflow(ctx, runtime, nativeWorkflow) {
  const { call, root, res, vp, run, _mode, readOnlyMode } = ctx || {};
  const script = String(call?.script || "");

  if (typeof nativeWorkflow === "function" && isNativeJsWorkflowScript(script)) {
    return nativeWorkflow(ctx);
  }

  const effectiveMode = String(_mode || run?.mode || "").toLowerCase();
  const isReadOnly = Boolean(readOnlyMode || ["plan", "explorer", "reviewer"].includes(effectiveMode));
  const effectiveRoot = String(root || run?.root || runtime?.projectRoot?.() || "").replace(/\/+$/, "");

  if (res) {
    res.className = "atc-result";
    res.textContent = "编排中…";
  }

  const wfRes = await runWorkflow({
    script,
    args: call?.args ?? {},
    deps: {
      maxParallel: 4,
      onProgress: (snap) => renderProgress(vp, snap),
      delegate: async (spec) => {
        const isWrite = spec.kind === "worker";
        if (isWrite && isReadOnly) {
          return { status: "failed", content: `[BLOCKED] ${effectiveMode || "只读"}模式下不能派发可写 worker（${spec.role}）。` };
        }
        if (typeof runtime?.workflow?.runAgent !== "function") {
          return { status: "failed", content: "[ERROR] 当前运行环境不支持 workflow.runAgent。" };
        }
        const wfRun = run && typeof run === "object"
          ? { ...run, root: run.root || effectiveRoot }
          : { root: effectiveRoot, mode: effectiveMode || "agent", session: { streaming: true, _runGen: 0 } };
        try {
          const out = await runtime.workflow.runAgent(wfRun, {
            agentId: spec.id,
            label: `workflow·${spec.role || spec.id}`,
            prompt: spec.prompt,
            write: isWrite,
            role: spec.role || "",
            scope: spec.scope || [],
            isolation: spec.isolation || "",
            worktreeKey: `wf-${spec.id}`,
          });
          const text = String(out ?? "");
          const failed = /^(?:\[ERROR\]|\[BLOCKED\]|\[TIMEOUT\])/.test(text.trim());
          return { status: failed ? "failed" : "done", content: text };
        } catch (e) {
          return { status: "failed", content: `[ERROR] 子代理执行异常：${String(e?.message || e)}` };
        }
      },
      runCommand: async (command) => {
        if (isReadOnly) {
          return { exitCode: -1, blocked: true, stdout: "", stderr: `[BLOCKED] ${effectiveMode || "只读"}模式下禁止运行命令：${command}` };
        }
        if (typeof runtime?.backend?.taskRunCapture !== "function") {
          return { exitCode: -1, blocked: true, stdout: "", stderr: "[ERROR] 当前运行环境缺少 backend.taskRunCapture。" };
        }
        const r = await runtime.backend.taskRunCapture(effectiveRoot || ".", command, { timeoutSecs: 60 });
        return {
          exitCode: Number.isInteger(r?.code) ? r.code : (Number.isInteger(r?.exitCode) ? r.exitCode : 1),
          stdout: String(r?.stdout || ""),
          stderr: String(r?.stderr || ""),
        };
      },
    },
  });

  if (res) {
    res.className = `atc-result ${wfRes.ok ? "atc-result--ok" : "atc-result--err"}`;
    res.textContent = wfRes.ok ? `${wfRes.completedSteps.length}/${wfRes.steps.length} 步通过` : "失败";
  }

  return {
    type: "workflow",
    path: wfRes.name || "workflow",
    ok: wfRes.ok,
    content: wfRes.report,
  };
}

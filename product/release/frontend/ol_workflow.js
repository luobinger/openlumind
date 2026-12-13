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

// 同一窗口中的不同会话共享写锁。父任务结束等待不能替子执行器释放它。
const leases = new Set();
let sequence = 0;
const rootPath = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '');
const readOnly = run => run?.readOnlyMode || ['plan','explorer','reviewer','read_only','readonly'].includes(String(run?.mode || '').toLowerCase());
const under = (path, dir) => path === dir || path.startsWith(dir + '/');
const folded = path => path.normalize().toLowerCase();

/** 拒绝空范围、通配符和父目录跳转，防止旧执行器将空数组扩为整个工作区。 */
function scopeFor(value) {
  const entries = Array.isArray(value) ? value : [value];
  if (!entries.length) return null;
  const paths = entries.map(item => typeof item === 'string' ? rootPath(item.trim()).replace(/^\.\//, '') : '');
  if (paths.some(path => !path || /[:*?\x00-\x1f]/.test(path) || path.split('/').some(x => !x || x === '.' || x === '..'))) return null;
  return [...new Set(paths)];
}

/** 直派、恢复和两个工作流入口统一在最终 a3 边界领取作业，保留原本的字符串报告格式。 */
export async function dispatchAgent(spec, execute) {
  const run = spec.run || {};
  const write = !!spec.write;
  const root = rootPath(spec.root);
  const scope = write ? scopeFor(spec.scope) : [];
  const parentScope = run._scope?.length ? scopeFor(run._scope) : null;
  const resumeScope = spec.resume?.scope ? scopeFor(spec.resume.scope) : null;
  if (write && (readOnly(run) || !scope || !root || !/^(?:\/|[A-Za-z]:\/)/.test(root) ||
      [run.root, run.session?.project, spec.resume?.root].some(r => r && rootPath(r) !== root) ||
      ((run._isWorker || run._scope?.length) && !parentScope) || (spec.resume?.scope && !resumeScope) ||
      [parentScope, resumeScope].some(limit => limit && scope.some(path => !limit.some(dir => under(path, dir)))))) {
    return '[BLOCKED] 只读或工作区写范围未确认';
  }
  const paths = scope.map(path => folded(root + '/' + path));
  if (write && [...leases].some(other => other.some(a => paths.some(b => under(a,b) || under(b,a))))) return '[BLOCKED] 写范围仍被占用';
  const signals = [...new Set([spec.signal, run._olSignal, run.signal].filter(Boolean))];
  if (signals.some(s => s.aborted)) return '[BLOCKED] 已取消';
  const controller = new AbortController();
  const signal = controller.signal;
  const cancel = event => controller.abort(event.target.reason);
  for (const source of signals) source.addEventListener('abort', cancel, {once:true});
  const generation = run.session?._runGen;
  const serial = ++sequence;
  const jobId = spec.resume?.jobId || spec.resume?.id || spec.keep?.id || spec.jobId || `worker-${serial}`;
  const reportId = `${jobId}:${serial}`;
  const pending = run._olDelegations ||= new Set();
  const reports = run._olDelegationReports ||= [];
  pending.add(reportId);
  if (write) leases.add(paths);
  const changes = new Set();
  const onMutation = (path, ...rest) => {
    changes.add(path);
    spec.onMutation?.(path, ...rest);
  };
  let timer, grace;
  const timeout = Number(spec.timeoutMs);
  if (timeout > 0 && Number.isFinite(timeout)) timer = setTimeout(() => controller.abort('timeout'), timeout);
  const aborted = new Promise(resolve => signal.addEventListener('abort', () => {
    grace = setTimeout(() => resolve('[TIMEOUT] [CANCEL_PENDING] 尚未确认退出，保留写范围'), 200);
  }, {once:true}));
  const work = (async () => {
    try {
      const out = await execute({...spec, scope, jobId, reportId, signal, onMutation});
      return signal.aborted || generation !== run.session?._runGen ? '[ERROR] 子任务已取消' : out;
    } finally {
      clearTimeout(timer);
      clearTimeout(grace);
      for (const source of signals) source.removeEventListener('abort', cancel);
      leases.delete(paths);
      pending.delete(reportId);
      reports.push({jobId, reportId, role:spec.role || '', scope, changedFiles:[...changes], mutated:changes.size > 0,
        cancelled:signal.aborted || generation !== run.session?._runGen, generation});
    }
  })();
  return Promise.race([work, aborted]);
}

export async function runOpenLumindWorkflow(ctx, runtime, nativeWorkflow) {
  const { call, root, res, vp, run, _mode, readOnlyMode } = ctx || {};
  const script = String(call?.script || "");

  const effectiveMode = String(_mode || run?.mode || '').toLowerCase();
  const isReadOnly = readOnly(run) || readOnly({mode:effectiveMode, readOnlyMode});
  const effectiveRoot = rootPath(root || run?.root || runtime?.projectRoot?.());
  if (run?.root && rootPath(run.root) !== effectiveRoot) return {type:'workflow',ok:false,content:'[BLOCKED] 工作树已切换'};
  const owner = run || {};
  const reports = owner._olDelegationReports ||= [];
  const offset = reports.length;
  owner._olDelegations ||= new Set();
  const wfRun = {...owner, root:effectiveRoot, readOnlyMode:isReadOnly};
  const mutated = () => reports.slice(offset).some(report => report.mutated);
  if (typeof nativeWorkflow === 'function' && isNativeJsWorkflowScript(script)) {
    const out = await nativeWorkflow({...ctx, run:run ? wfRun : run});
    return mutated() ? {...out, mutated:true} : out;
  }

  if (res) {
    res.className = "atc-result";
    res.textContent = "编排中…";
  }

  const wfRes = await runWorkflow({
    script,
    args: call?.args ?? {},
    deps: {
      maxParallel: 4,
      signal: run?._olSignal || run?.signal,
      onProgress: (snap) => renderProgress(vp, snap),
      delegate: async (spec) => {
        const isWrite = spec.kind === "worker";
        if (isWrite && isReadOnly) {
          return { status: "failed", content: `[BLOCKED] ${effectiveMode || "只读"}模式下不能派发可写 worker（${spec.role}）。` };
        }
        if (typeof runtime?.workflow?.runAgent !== "function") {
          return { status: "failed", content: "[ERROR] 当前运行环境不支持 workflow.runAgent。" };
        }
        if (isWrite && !scopeFor(spec.scope)) return {status:'failed', content:'[BLOCKED] 缺少有效写范围'};
        try {
          const out = await runtime.workflow.runAgent(wfRun, {
            agentId: spec.id, signal:spec.signal, timeoutMs:spec.timeoutMs,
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
      runCommand: async (command, {timeoutMs, signal}) => {
        if (isReadOnly || run?._isWorker || leases.size || signal.aborted) {
          return { exitCode: -1, blocked: true, stdout: "", stderr: `[BLOCKED] ${effectiveMode || "只读"}模式下禁止运行命令：${command}` };
        }
        if (typeof runtime?.backend?.taskRunCapture !== "function") {
          return { exitCode: -1, blocked: true, stdout: "", stderr: "[ERROR] 当前运行环境缺少 backend.taskRunCapture。" };
        }
        const paths = [folded(effectiveRoot)];
        leases.add(paths);
        wfRun._olDelegations.add(paths);
        let r;
        try {
          r = await runtime.backend.taskRunCapture(effectiveRoot || '.', command, { timeoutSecs: Math.min(60, Math.ceil(timeoutMs/1000)), signal });
        } finally {
          leases.delete(paths);
          wfRun._olDelegations.delete(paths);
        }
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
    mutated: mutated(),
    content: wfRes.report,
  };
}

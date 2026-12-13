/**
 * 声明式多阶段工作流（`workflow`）校验与执行引擎。
 *
 * 纯函数 + 依赖注入设计：不直接碰 DOM 或全局 `backend`，由调用方传入 `deps`
 * （`delegate` / `runCommand` / `onProgress` / `maxParallel` / `signal`）。
 */
import { evaluateCheckExpr, extractTemplateRefs, interpolateTemplate, isNativeJsWorkflowScript, lookupTemplatePath, normalizeWorkflowArgs, parseCheckAst, parseSimpleYaml, parseWorkflowScript, valueToTemplateString } from "./workflow-parser.js";

export { evaluateCheckExpr, isNativeJsWorkflowScript, parseSimpleYaml, parseWorkflowScript };

export const WORKFLOW_STEP_TYPES = new Set(["delegate", "run", "check", "report"]);
export const WORKFLOW_READ_ONLY_ROLES = new Set(["architect", "product", "research", "reviewer", "verifier"]);
export const WORKFLOW_WRITE_ROLES = new Set([
  "frontend", "backend", "database", "security", "test", "devops", "design", "docs", "debugger",
]);

const DEFAULT_STEP_TIMEOUT_MS = 600_000;
const MAX_STEP_TIMEOUT_MS = 3_600_000;
const DEFAULT_MAX_PARALLEL = 4;

/** 判断 `delegate` 步骤应派发只读 `subagent` 还是可写 `worker`。 */
export function resolveWorkflowDelegateKind(step) {
  if (!step || typeof step !== "object") return "subagent";
  if (step.write === false || step.kind === "subagent") return "subagent";
  if (step.write === true || step.kind === "worker") return "worker";
  if ((Array.isArray(step.scope) && step.scope.length) || step.isolation) return "worker";
  const role = String(step.role || "").trim().toLowerCase();
  if (WORKFLOW_READ_ONLY_ROLES.has(role)) return "subagent";
  if (WORKFLOW_WRITE_ROLES.has(role)) return "worker";
  return "subagent";
}

function normalizeStep(raw, phaseId, idx, defaultTimeoutMs) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`阶段「${phaseId}」第 ${idx + 1} 步必须是对象。`);
  }
  const type = String(raw.type || "").trim();
  if (!WORKFLOW_STEP_TYPES.has(type)) {
    throw new Error(`阶段「${phaseId}」第 ${idx + 1} 步未知 type「${type || "(空)"}」；仅支持 ${[...WORKFLOW_STEP_TYPES].join(" / ")}。`);
  }
  const id = String(raw.id || `${phaseId}_${idx + 1}`).trim();
  if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) {
    throw new Error(`步骤 id「${id}」格式无效。`);
  }
  const saveAs = raw.save_as != null ? String(raw.save_as).trim() : id;
  if (saveAs && (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(saveAs) || saveAs === "args")) {
    throw new Error(`步骤「${id}」的 save_as「${saveAs}」无效（不能为 args，且仅限字母数字下划线）。`);
  }
  const dependsOn = Array.isArray(raw.depends_on)
    ? raw.depends_on.map((d) => String(d || "").trim()).filter(Boolean)
    : (raw.depends_on ? [String(raw.depends_on).trim()].filter(Boolean) : []);
  const timeoutMs = raw.timeout_ms == null
    ? defaultTimeoutMs
    : Math.min(MAX_STEP_TIMEOUT_MS, Math.max(10, Math.round(Number(raw.timeout_ms))));
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`步骤「${id}」的 timeout_ms 必须是正数。`);
  }
  const base = {
    id,
    phaseId,
    type,
    saveAs,
    dependsOn,
    continueOnError: raw.continue_on_error === true ? true : (raw.continue_on_error === false ? false : null),
    timeoutMs,
  };
  if (type === "delegate") {
    const role = String(raw.role || "").trim();
    const prompt = String(raw.prompt || "").trim();
    if (!role) throw new Error(`delegate 步骤「${id}」缺少 role。`);
    if (!prompt) throw new Error(`delegate 步骤「${id}」缺少 prompt。`);
    const scope = Array.isArray(raw.scope)
      ? raw.scope.map((s) => String(s || "").trim()).filter(Boolean)
      : (raw.scope ? [String(raw.scope).trim()].filter(Boolean) : []);
    const isolation = raw.isolation ? String(raw.isolation).trim() : "";
    if (isolation && isolation !== "worktree") {
      throw new Error(`delegate 步骤「${id}」不支持 isolation「${isolation}」（仅支持 worktree）。`);
    }
    return { ...base, role, prompt, scope, isolation, kind: resolveWorkflowDelegateKind({ ...raw, role, scope, isolation }) };
  }
  if (type === "run") {
    const command = String(raw.command || "").trim();
    if (!command) throw new Error(`run 步骤「${id}」缺少 command。`);
    return { ...base, command, ignoreExitCode: raw.ignore_exit_code === true };
  }
  if (type === "check") {
    const expr = String(raw.expr || "").trim();
    if (!expr) throw new Error(`check 步骤「${id}」缺少 expr。`);
    parseCheckAst(expr);
    return { ...base, expr };
  }
  return { ...base, template: String(raw.template ?? raw.content ?? raw.text ?? "") };
}

function stepTemplateTexts(step) {
  if (step.type === "delegate") return [step.prompt];
  if (step.type === "run") return [step.command];
  if (step.type === "check") return [step.expr];
  if (step.type === "report") return [step.template];
  return [];
}

/**
 * 规范化并静态校验整份 workflow 定义：
 * 检查阶段/步骤结构、`depends_on` 依赖顺序/无环、以及所有 `{{...}}` 变量是否在运行前已定义。
 */
export function validateWorkflow(rawSpec, rawArgs = {}) {
  const args = normalizeWorkflowArgs(rawArgs);
  if (!rawSpec || typeof rawSpec !== "object" || Array.isArray(rawSpec)) {
    throw new Error("workflow 规范必须是对象。");
  }
  if (rawSpec.version != null && Number(rawSpec.version) !== 1) {
    throw new Error(`不支持的 workflow version：${rawSpec.version}（当前仅支持 1）。`);
  }
  const name = String(rawSpec.name || "workflow").trim() || "workflow";
  const description = String(rawSpec.description || "").trim();
  const continueOnError = rawSpec.continue_on_error === true;
  const defaultTimeoutMs = rawSpec.timeout_ms == null
    ? DEFAULT_STEP_TIMEOUT_MS
    : Math.min(MAX_STEP_TIMEOUT_MS, Math.max(10, Math.round(Number(rawSpec.timeout_ms))));
  if (!Number.isFinite(defaultTimeoutMs) || defaultTimeoutMs <= 0) {
    throw new Error("workflow timeout_ms 必须是正数。");
  }

  const rawPhases = Array.isArray(rawSpec.phases)
    ? rawSpec.phases
    : (Array.isArray(rawSpec.steps) ? [{ id: "main", steps: rawSpec.steps }] : null);
  if (!rawPhases || !rawPhases.length) throw new Error("workflow 必须包含非空的 phases 数组。");

  const phases = [];
  const seenIds = new Set();
  const aliasToStepId = new Map();
  const priorVisibleKeys = new Set();
  const checkRefs = new Set();

  for (let pIdx = 0; pIdx < rawPhases.length; pIdx++) {
    const p = rawPhases[pIdx];
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error(`第 ${pIdx + 1} 个 phase 必须是对象。`);
    const phaseId = String(p.id || `phase_${pIdx + 1}`).trim();
    const hasParallel = Array.isArray(p.parallel);
    const hasSteps = Array.isArray(p.steps);
    if ((hasParallel && hasSteps) || (!hasParallel && !hasSteps)) {
      throw new Error(`阶段「${phaseId}」必须二选一提供 parallel 或 steps 数组。`);
    }
    const mode = hasParallel ? "parallel" : "steps";
    const rawList = hasParallel ? p.parallel : p.steps;
    if (!rawList.length) throw new Error(`阶段「${phaseId}」不能为空。`);

    const steps = rawList.map((item, sIdx) => normalizeStep(item, phaseId, sIdx, defaultTimeoutMs));
    const phaseLocalIds = new Set();
    const phaseLocalAliases = new Map();
    for (const st of steps) {
      if (seenIds.has(st.id)) throw new Error(`重复的步骤 id：「${st.id}」`);
      seenIds.add(st.id);
      phaseLocalIds.add(st.id);
      if (st.saveAs) phaseLocalAliases.set(st.saveAs, st.id);
    }

    const assertRefs = (st, allowedKeys) => {
      for (const text of stepTemplateTexts(st)) {
        for (const ref of extractTemplateRefs(text)) {
          const rootKey = ref.split(".")[0];
          if (rootKey === "args") {
            if (lookupTemplatePath(args, ref.split(".").slice(1)) === undefined) {
              throw new Error(`未定义变量 {{${ref}}}（步骤「${st.id}」）。`);
            }
          } else if (!allowedKeys.has(rootKey)) {
            throw new Error(`未定义变量 {{${ref}}}（步骤「${st.id}」引用了未声明的前置变量「${rootKey}」）。`);
          } else if (st.type === "check") {
            checkRefs.add(rootKey);
          }
        }
      }
    };

    if (mode === "steps") {
      const serialVisible = new Set(priorVisibleKeys);
      for (const st of steps) {
        for (const dep of st.dependsOn) {
          if (!serialVisible.has(dep)) {
            throw new Error(`步骤「${st.id}」的 depends_on 引用了未定义或尚未执行的前置标识「${dep}」。`);
          }
        }
        assertRefs(st, serialVisible);
        serialVisible.add(st.id);
        if (st.saveAs) serialVisible.add(st.saveAs);
      }
    } else {
      const parallelDeps = new Map();
      for (const st of steps) {
        const localDeps = new Set();
        for (const dep of st.dependsOn) {
          if (priorVisibleKeys.has(dep)) continue;
          const targetId = phaseLocalAliases.get(dep) || (phaseLocalIds.has(dep) ? dep : "");
          if (!targetId) throw new Error(`并行阶段「${phaseId}」步骤「${st.id}」的 depends_on 引用了不存在的标识「${dep}」。`);
          if (targetId === st.id) throw new Error(`步骤「${st.id}」不能依赖自身。`);
          localDeps.add(targetId);
        }
        parallelDeps.set(st.id, localDeps);
      }
      const visiting = new Set();
      const visited = new Set();
      const visit = (id) => {
        if (visited.has(id)) return;
        if (visiting.has(id)) throw new Error(`并行阶段「${phaseId}」存在循环 depends_on（涉及「${id}」）。`);
        visiting.add(id);
        for (const d of parallelDeps.get(id) || []) visit(d);
        visiting.delete(id);
        visited.add(id);
      };
      for (const st of steps) visit(st.id);

      for (const st of steps) {
        const allowedKeys = new Set(priorVisibleKeys);
        const addReachable = (id) => {
          for (const d of parallelDeps.get(id) || []) {
            const depStep = steps.find((x) => x.id === d);
            if (depStep) {
              allowedKeys.add(depStep.id);
              if (depStep.saveAs) allowedKeys.add(depStep.saveAs);
              addReachable(d);
            }
          }
        };
        addReachable(st.id);
        assertRefs(st, allowedKeys);
      }
    }

    for (const st of steps) {
      priorVisibleKeys.add(st.id);
      aliasToStepId.set(st.id, st.id);
      if (st.saveAs) { priorVisibleKeys.add(st.saveAs); aliasToStepId.set(st.saveAs, st.id); }
    }
    phases.push({ id: phaseId, mode, steps, continueOnError: p.continue_on_error === true ? true : null });
  }

  const reportTemplate = rawSpec.report != null ? String(rawSpec.report) : "";
  if (reportTemplate) {
    for (const ref of extractTemplateRefs(reportTemplate)) {
      const rootKey = ref.split(".")[0];
      if (rootKey === "args") {
        if (lookupTemplatePath(args, ref.split(".").slice(1)) === undefined) {
          throw new Error(`未定义变量 {{${ref}}}（workflow report）。`);
        }
      } else if (!priorVisibleKeys.has(rootKey)) {
        throw new Error(`未定义变量 {{${ref}}}（workflow report 引用了未声明的步骤变量「${rootKey}」）。`);
      }
    }
  }

  return { name, description, continueOnError, defaultTimeoutMs, phases, reportTemplate, args, aliasToStepId, checkRefs };
}

/** 静态提取审批摘要（会派几个子代理、各自角色、会不会跑命令），不执行脚本。 */
export function summarizeWorkflowScript(script) {
  try {
    const parsed = parseWorkflowScript(script);
    const phases = Array.isArray(parsed.phases)
      ? parsed.phases
      : (Array.isArray(parsed.steps) ? [{ id: "main", steps: parsed.steps }] : []);
    const roles = [];
    const commands = [];
    let delegateCount = 0;
    for (const p of phases) {
      const list = Array.isArray(p?.parallel) ? p.parallel : (Array.isArray(p?.steps) ? p.steps : []);
      for (const st of list) {
        if (!st || typeof st !== "object") continue;
        if (st.type === "delegate") {
          delegateCount++;
          const r = String(st.role || "").trim();
          if (r && !roles.includes(r)) roles.push(r);
        } else if (st.type === "run") {
          const cmd = String(st.command || "").trim();
          if (cmd) commands.push(cmd);
        }
      }
    }
    return {
      ok: true,
      name: String(parsed.name || "workflow").trim() || "workflow",
      phaseCount: phases.length,
      delegateCount,
      roles,
      commandCount: commands.length,
      commands,
    };
  } catch (e) {
    return {
      ok: false,
      name: "workflow",
      phaseCount: 0,
      delegateCount: 0,
      roles: [],
      commandCount: 0,
      commands: [],
      error: String(e?.message || e),
    };
  }
}

/** 超时后给执行器短暂的取消确认窗口。未确认即停止调度，写范围由发布适配器持有至真正退出。 */
async function withStepTimeout(start, step, parent) {
  const controller = new AbortController();
  const stop = () => controller.abort('cancelled');
  if (parent?.aborted) stop();
  else parent?.addEventListener('abort', stop, {once:true});
  const timer = setTimeout(() => controller.abort('timeout'), step.timeoutMs);
  let grace, pending = false;
  const expired = new Promise(resolve => controller.signal.addEventListener('abort', () => {
    grace = setTimeout(() => { pending = true; resolve(); }, 300);
  }, { once: true }));
  try {
    if (!controller.signal.aborted) {
      const result = await Promise.race([start(controller.signal), expired]);
      if (controller.signal.aborted && result?.content?.includes?.('[CANCEL_PENDING]')) pending = true;
      return result;
    }
  } finally {
    clearTimeout(timer);
    clearTimeout(grace);
    parent?.removeEventListener('abort', stop);
    if (controller.signal.aborted) {
      const msg = controller.signal.reason === 'timeout' ? `[TIMEOUT] 步骤「${step.id}」超时（>${step.timeoutMs}ms）` : '已取消';
      throw new Error(msg + (pending ? ' [CANCEL_PENDING] 未确认退出，停止后续派工' : ''));
    }
  }
}

/** 命令没有文件级授权，按独占写处理。目录包含与大小写别名均不能并行。 */
function writeConflict(a, b) {
  const writes = s => s.kind === 'worker' || s.type === 'run';
  if (!writes(a) || !writes(b)) return false;
  if (!a.scope?.length || !b.scope?.length) return true;
  const key = path => path.normalize().toLowerCase().replace(/\\/g, '/').replace(/^\.\//,'').replace(/\/+$/, '') + '/';
  return a.scope.some(x => b.scope.some(y => key(x).startsWith(key(y)) || key(y).startsWith(key(x))));
}

function classifyDelegateFailure(res) {
  if (!res || typeof res !== "object") return "delegate 未返回有效结果";
  const status = String(res.status || "").toLowerCase();
  const content = String(res.content ?? "");
  if (["failed", "error", "blocked", "timeout", "cancelled"].includes(status)) {
    return content || `delegate 执行状态异常：${status}`;
  }
  if (/^(?:\[ERROR\]|\[BLOCKED\]|\[TIMEOUT\]|\[失败\]|⛔)/.test(content.trim())) {
    return content;
  }
  return "";
}

/** 格式化运行时进度摘要（纯文本，可用于工具卡或日志）。 */
export function formatWorkflowProgressText(snap) {
  if (!snap || !Array.isArray(snap.steps)) return "";
  const icon = { pending: "○", running: "◐", done: "✓", failed: "✕", skipped: "−" };
  return snap.steps.map((s) => `${icon[s.status] || "○"} [${s.phaseId}/${s.id}] ${s.label} (${s.status})`).join("\n");
}

/**
 * 执行声明式 `workflow`：阶段严格串行、阶段内 `parallel` 受 `maxParallel`（默认 4）并发控制、
 * 默认 fail-fast、支持 `continue_on_error: true` 与 `onProgress` 实时回调。
 */
export async function runWorkflow({ script, args = {}, deps = {} }) {
  const startedAt = Date.now();
  let spec;
  try {
    spec = validateWorkflow(parseWorkflowScript(script), args);
  } catch (e) {
    const errMsg = String(e?.message || e);
    return {
      ok: false,
      name: "workflow",
      status: "failed",
      steps: [],
      completedSteps: [],
      failedSteps: [],
      failedStep: null,
      error: errMsg,
      vars: {},
      report: `[ERROR] ${errMsg}`,
      ms: Date.now() - startedAt,
    };
  }

  const maxParallel = Math.min(8, Math.max(1, Number(deps.maxParallel) || DEFAULT_MAX_PARALLEL));
  const onProgress = typeof deps.onProgress === "function" ? deps.onProgress : () => {};
  const signal = deps.signal || null;

  const states = new Map();
  const orderedSteps = [];
  for (const phase of spec.phases) {
    for (const st of phase.steps) {
      const label = st.type === "delegate"
        ? `delegate:${st.role}`
        : st.type === "run"
          ? `run: ${st.command.slice(0, 48)}`
          : st.type === "check"
            ? `check: ${st.expr.slice(0, 48)}`
            : "report";
      const rec = {
        id: st.id, phaseId: st.phaseId, type: st.type, saveAs: st.saveAs,
        label, role: st.role || "", command: st.command || "",
        status: "pending", ms: 0, error: "",
      };
      states.set(st.id, rec);
      orderedSteps.push(rec);
    }
  }

  const vars = new Map();
  let abortedFailFast = false;
  let firstFailure = null;

  const emit = (currentStepId = null, wfStatus = "running") => {
    const stepsCopy = orderedSteps.map((s) => ({ ...s }));
    try {
      onProgress({
        name: spec.name,
        status: wfStatus,
        total: stepsCopy.length,
        completed: stepsCopy.filter((s) => s.status === "done").length,
        failed: stepsCopy.filter((s) => s.status === "failed").length,
        running: stepsCopy.filter((s) => s.status === "running").length,
        currentStepId,
        steps: stepsCopy,
      });
    } catch { /* 进度渲染回调异常不影响工作流执行 */ }
  };

  emit(null, "running");

  const saveStepVar = (st, value) => {
    vars.set(st.id, value);
    if (st.saveAs && st.saveAs !== st.id) vars.set(st.saveAs, value);
  };

  const stepContinueOnError = (st, phase) => (
    st.continueOnError !== null ? st.continueOnError
      : (phase.continueOnError !== null ? phase.continueOnError : spec.continueOnError)
  );

  const failedDependency = (st) => {
    for (const dep of st.dependsOn) {
      const targetId = spec.aliasToStepId.get(dep) || dep;
      const depState = states.get(targetId);
      if (depState && (depState.status === "failed" || depState.status === "skipped")) {
        return `${dep} (${depState.status})`;
      }
    }
    return "";
  };

  const executeSingleStep = async (st, phase) => {
    const rec = states.get(st.id);
    if (signal?.aborted) { rec.status = "skipped"; rec.error = "已取消"; return; }
    const badDep = failedDependency(st);
    if (badDep) { rec.status = "skipped"; rec.error = `前置依赖未完成：${badDep}`; emit(st.id, "running"); return; }

    const t0 = Date.now();
    rec.status = "running";
    emit(st.id, "running");

    try {
      if (st.type === "delegate") {
        if (typeof deps.delegate !== "function") throw new Error("缺少 deps.delegate 执行器。");
        const resolvedPrompt = interpolateTemplate(st.prompt, vars, spec.args);
        const res = await withStepTimeout(
          childSignal => deps.delegate({
            signal: childSignal, id: st.id, phaseId: st.phaseId, role: st.role, prompt: resolvedPrompt,
            scope: st.scope, isolation: st.isolation, kind: st.kind, timeoutMs: st.timeoutMs,
          }),
          st, signal,
        );
        const failMsg = classifyDelegateFailure(res);
        if (failMsg) throw new Error(failMsg);
        saveStepVar(st, { content: String(res.content ?? ""), status: String(res.status || "done"), role: st.role, kind: st.kind });
      } else if (st.type === "run") {
        if (typeof deps.runCommand !== "function") throw new Error("缺少 deps.runCommand 执行器。");
        const resolvedCmd = interpolateTemplate(st.command, vars, spec.args);
        const res = await withStepTimeout(childSignal => deps.runCommand(resolvedCmd, { timeoutMs: st.timeoutMs, step: st, signal: childSignal }), st, signal);
        const exitCode = Number.isInteger(res?.exitCode) ? res.exitCode : (Number.isInteger(res?.code) ? res.code : 1);
        const stdout = String(res?.stdout ?? "");
        const stderr = String(res?.stderr ?? "");
        saveStepVar(st, { exitCode, stdout, stderr });
        if (res?.blocked || exitCode < 0) throw new Error(stderr || stdout || `命令被拦截或未能启动（exitCode=${exitCode}）`);
        const checkedByLaterStep = spec.checkRefs.has(st.id) || (st.saveAs && spec.checkRefs.has(st.saveAs));
        if (exitCode !== 0 && !checkedByLaterStep && !st.ignoreExitCode) {
          throw new Error(`命令退出码 ${exitCode}${stderr ? `：${stderr.slice(0, 300)}` : ""}`);
        }
      } else if (st.type === "check") {
        const passed = evaluateCheckExpr(st.expr, vars, spec.args);
        saveStepVar(st, { ok: passed, expr: st.expr });
        if (!passed) throw new Error(`检查未通过：${st.expr}`);
      } else if (st.type === "report") {
        saveStepVar(st, interpolateTemplate(st.template, vars, spec.args));
      }
      rec.status = "done";
      rec.ms = Date.now() - t0;
      emit(st.id, "running");
    } catch (e) {
      const errMsg = String(e?.message || e);
      rec.status = "failed";
      rec.ms = Date.now() - t0;
      rec.error = errMsg;
      if (st.type === "delegate") {
        saveStepVar(st, { content: `[FAILED] ${errMsg}`, status: "failed", role: st.role, kind: st.kind, error: errMsg });
      } else if (st.type === "run") {
        saveStepVar(st, { exitCode: -1, stdout: "", stderr: errMsg, error: errMsg });
      }
      if (!firstFailure) firstFailure = { ...rec };
      if (errMsg.includes('[CANCEL_PENDING]') || !stepContinueOnError(st, phase)) abortedFailFast = true;
      emit(st.id, "running");
    }
  };

  for (const phase of spec.phases) {
    if (abortedFailFast || signal?.aborted) {
      for (const st of phase.steps) {
        const rec = states.get(st.id);
        if (rec.status === "pending") {
          rec.status = "skipped";
          rec.error = signal?.aborted ? "已取消" : "前置步骤失败，已跳过";
        }
      }
      continue;
    }

    if (phase.mode === "steps") {
      for (const st of phase.steps) {
        if (abortedFailFast || signal?.aborted) {
          const rec = states.get(st.id);
          if (rec.status === "pending") {
            rec.status = "skipped";
            rec.error = signal?.aborted ? "已取消" : "前置步骤失败，已跳过";
          }
          continue;
        }
        await executeSingleStep(st, phase);
      }
    } else {
      const remaining = new Set(phase.steps.map((s) => s.id));
      const localMap = new Map(phase.steps.map((s) => [s.id, s]));
      const localAliases = new Map();
      for (const s of phase.steps) {
        localAliases.set(s.id, s.id);
        if (s.saveAs) localAliases.set(s.saveAs, s.id);
      }
      const isReady = (st) => st.dependsOn.every((dep) => {
        const target = localAliases.get(dep);
        if (!target) return true;
        const stState = states.get(target);
        return stState && stState.status !== "pending" && stState.status !== "running";
      });

      while (remaining.size > 0) {
        if (abortedFailFast || signal?.aborted) {
          for (const id of remaining) {
            const rec = states.get(id);
            if (rec.status === "pending") {
              rec.status = "skipped";
              rec.error = signal?.aborted ? "已取消" : "前置步骤失败，已跳过";
            }
          }
          remaining.clear();
          break;
        }
        const wave = [];
        for (const id of remaining) {
          const st = localMap.get(id);
          if (isReady(st) && !wave.some(other => writeConflict(st, other))) wave.push(st);
        }
        if (!wave.length) break;
        let cursor = 0;
        const workerCount = Math.min(maxParallel, wave.length);
        await Promise.allSettled(Array.from({ length: workerCount }, async () => {
          while (cursor < wave.length) {
            const st = wave[cursor++];
            remaining.delete(st.id);
            if (abortedFailFast || signal?.aborted) {
              const rec = states.get(st.id);
              if (rec.status === "pending") {
                rec.status = "skipped";
                rec.error = signal?.aborted ? "已取消" : "同阶段并行步骤失败，已跳过";
              }
              continue;
            }
            await executeSingleStep(st, phase);
          }
        }));
      }
    }
  }

  const finalSteps = orderedSteps.map((s) => ({ ...s }));
  const completedSteps = finalSteps.filter((s) => s.status === "done");
  const failedSteps = finalSteps.filter((s) => s.status === "failed");
  const skippedSteps = finalSteps.filter((s) => s.status === "skipped");
  const ok = failedSteps.length === 0 && !signal?.aborted;
  emit(null, ok ? "done" : "failed");

  const varsObj = Object.fromEntries(vars.entries());
  let report = "";
  if (ok) {
    if (spec.reportTemplate) {
      report = interpolateTemplate(spec.reportTemplate, vars, spec.args);
    } else {
      const lastReportStep = [...finalSteps].reverse().find((s) => s.type === "report" && s.status === "done");
      report = lastReportStep
        ? String(vars.get(lastReportStep.id) ?? "")
        : `工作流「${spec.name}」执行完成（${completedSteps.length}/${finalSteps.length} 步通过）。\n`
          + completedSteps.map((s) => `- [${s.id}] ${s.label}: ${valueToTemplateString(vars.get(s.id)).slice(0, 300)}`).join("\n");
    }
  } else {
    const failedLines = failedSteps.map((s) => `- [${s.phaseId}/${s.id}] ${s.label}: ${s.error}`);
    const doneLines = completedSteps.map((s) => `- [${s.phaseId}/${s.id}] ${s.label}`);
    const skipLines = skippedSteps.map((s) => `- [${s.phaseId}/${s.id}] ${s.label}: ${s.error || "已跳过"}`);
    if (spec.reportTemplate && !abortedFailFast) {
      const rendered = interpolateTemplate(spec.reportTemplate, vars, spec.args);
      report = `[失败] 工作流「${spec.name}」有 ${failedSteps.length} 步失败：\n${failedLines.join("\n")}\n\n${rendered}`;
    } else {
      const primaryErr = firstFailure?.error || failedSteps[0]?.error || "工作流执行中断";
      const prefix = primaryErr.startsWith("[BLOCKED]") ? "[BLOCKED]" : "[ERROR]";
      report = `${prefix} 工作流「${spec.name}」有 ${failedSteps.length} 步失败（首错 ${firstFailure?.id || failedSteps[0]?.id || "?"}）：${primaryErr}`
        + `\n失败步骤：\n${failedLines.join("\n")}`
        + (doneLines.length ? `\n已完成步骤（${doneLines.length}）：\n${doneLines.join("\n")}` : "")
        + (skipLines.length ? `\n跳过步骤（${skipLines.length}）：\n${skipLines.join("\n")}` : "");
    }
  }

  return {
    ok,
    name: spec.name,
    description: spec.description,
    status: ok ? "done" : "failed",
    steps: finalSteps,
    completedSteps,
    failedSteps,
    failedStep: firstFailure,
    error: ok ? "" : (firstFailure?.error || failedSteps[0]?.error || "工作流未完成"),
    vars: varsObj,
    report,
    ms: Date.now() - startedAt,
  };
}

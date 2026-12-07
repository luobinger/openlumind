/**
 * OpenLumind 发布包（dist）`test_flow` 调度桥接模块。
 *
 * 与源码 `product/app/src/agent/test-flow.js` + `test-flow-image.js` 共用同一份执行引擎：
 * - step 流（含 `{ type: "wait" | "shell" | "click" | "assert_text" | "assert_screenshot" ... }`、
 *   `.openlumind/flows/` 与 `baseline` / `run_all` / `gif`）走 `executeTestFlow`；
 * - 若遇到 0.14.31 既有的驱动式用例（`steps` 使用 `{ tool: "browser" | "app" | "computer" | "mobile" }`
 *   或从对话记录保存、且位于 `.openlumind/tests/`），自动回落至原生 `__olNativeTestFlow`。
 */
import { executeTestFlow, validateFlowName } from "./test-flow.js";

function trimSlash(p) {
  return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
}

export function isDriverTestFlowCall(args) {
  const a = args && typeof args === "object" ? args : {};
  const action = String(a.action || "").trim().toLowerCase();
  if (action === "save") {
    if (!Array.isArray(a.steps)) return true;
    return a.steps.some((s) => s && typeof s === "object" && (s.tool || s.driver) && !s.type);
  }
  return false;
}

async function fileExistsViaBackend(backend, path) {
  if (!path || typeof backend?.readTextFile !== "function") return false;
  try {
    const text = await backend.readTextFile(path);
    return typeof text === "string";
  } catch {
    return false;
  }
}

async function dirHasJsonViaBackend(backend, dirPath) {
  if (!dirPath || typeof backend?.readDir !== "function") return false;
  try {
    const entries = await backend.readDir(dirPath);
    if (!Array.isArray(entries)) return false;
    return entries.some((e) => {
      const name = String(e?.name || String(e?.path || "").split("/").pop() || "");
      return name.endsWith(".json") && !name.startsWith(".");
    });
  } catch {
    return false;
  }
}

async function openLumindFlowExists(backend, { root, home, dir, name }) {
  const dirs = [];
  const d = trimSlash(dir);
  if (d) dirs.push(d.startsWith("/") ? d : (root ? `${root}/${d.replace(/^\.\//, "")}` : ""));
  for (const stateDir of [".openlumind", ".mrdayone", ".michael"]) {
    if (root) dirs.push(`${root}/${stateDir}/flows`);
  }
  for (const stateDir of [".openlumind", ".mrdayone", ".michael"]) {
    if (home) dirs.push(`${home}/${stateDir}/flows`);
  }
  for (const base of dirs) {
    if (!base) continue;
    if (await fileExistsViaBackend(backend, `${base}/${name}.json`)) return true;
  }
  return false;
}

function makeDeps({ effectiveRoot, home, runtime }) {
  const backend = runtime?.backend || {};
  return {
    root: effectiveRoot,
    home,
    inTauri: Boolean(runtime?.inTauri),
    allowNonTauriAutomation: Boolean(runtime?.allowNonTauriAutomation),
    readTextFile: (p) => backend.readTextFile(p),
    writeTextFile: (p, c) => backend.writeTextFile(p, c),
    readDir: (p) => backend.readDir(p),
    inspectFile: typeof backend.inspectFile === "function" ? (p) => backend.inspectFile(p) : undefined,
    deletePath: (p) => backend.deletePath(p),
    readFileDataUrl: typeof backend.readFileDataUrl === "function"
      ? (p) => backend.readFileDataUrl(p)
      : (typeof backend.invoke === "function" ? (p) => backend.invoke("read_file_data_url", { path: p }) : undefined),
    writeFileBytes: typeof backend.writeFileBytes === "function"
      ? (p, b64) => backend.writeFileBytes(p, b64)
      : (typeof backend.invoke === "function" ? (p, b64) => backend.invoke("write_file_bytes", { path: p, base64: b64 }) : undefined),
    automationCall: typeof backend.automationCall === "function" ? (m, p) => backend.automationCall(m, p) : undefined,
    runShell: typeof backend.taskRunCapture === "function"
      ? (cmd) => backend.taskRunCapture(effectiveRoot || home || ".", cmd, { timeoutSecs: 60 })
      : undefined,
  };
}

function resolveBadgeText(action, result, t) {
  if (typeof t === "function") {
    const key = result.ok ? `testFlow.badge.${action}` : "testFlow.badge.failed";
    const translated = t(key);
    if (typeof translated === "string" && translated && translated !== key) {
      return translated;
    }
  }
  if (!result.ok) return "失败";
  if (action === "run_all") return `${result.passed}/${result.total} 通过`;
  if (action === "baseline") return "已建基准";
  if (action === "run") return `${result.passed}/${result.total} 通过`;
  return action;
}

export async function runOpenLumindTestFlow(ctx, runtime, nativeTestFlow) {
  const { call, root, res } = ctx || {};
  const backend = runtime?.backend || {};
  const rawArgs = call?.args && typeof call.args === "object" ? call.args : {};
  const action = String(call?.action || rawArgs.action || "list").trim().toLowerCase();
  const inferredName = String(rawArgs.name || (call?.path && call.path !== action ? call.path : "")).trim();
  const effectiveRoot = trimSlash(
    root || runtime?.rootPath || (Array.isArray(runtime?.workspaceRoots) ? runtime.workspaceRoots[0] : "") || "",
  );
  let home = "";
  if (typeof backend.homeDir === "function") {
    try {
      home = trimSlash(await backend.homeDir());
    } catch {
      home = "";
    }
  }

  if (typeof nativeTestFlow === "function") {
    if (isDriverTestFlowCall({ ...rawArgs, action })) {
      return nativeTestFlow(ctx);
    }
    if (["run", "show", "remove", "baseline"].includes(action) && inferredName) {
      const nv = validateFlowName(inferredName);
      if (nv.ok) {
        const hasStepFlow = await openLumindFlowExists(backend, {
          root: effectiveRoot,
          home,
          dir: rawArgs.dir,
          name: nv.name,
        });
        if (!hasStepFlow && runtime?.inTauri && effectiveRoot) {
          const hasNativeTest = await fileExistsViaBackend(backend, `${effectiveRoot}/.openlumind/tests/${nv.name}.json`);
          if (hasNativeTest) return nativeTestFlow(ctx);
        }
      }
    }
    if ((action === "list" || action === "run_all") && runtime?.inTauri && effectiveRoot) {
      const hasAnyStepFlow = (
        await dirHasJsonViaBackend(backend, `${effectiveRoot}/.openlumind/flows`)
        || (home ? await dirHasJsonViaBackend(backend, `${home}/.openlumind/flows`) : false)
      );
      if (!hasAnyStepFlow) {
        const hasNativeTests = await dirHasJsonViaBackend(backend, `${effectiveRoot}/.openlumind/tests`);
        if (hasNativeTests) return nativeTestFlow(ctx);
      }
    }
  }

  if (res) {
    res.className = "atc-result";
    res.textContent = "执行中…";
  }

  const deps = makeDeps({ effectiveRoot, home, runtime });
  const result = await executeTestFlow(
    { ...rawArgs, action, ...(inferredName ? { name: inferredName } : {}) },
    deps,
  );
  if (res) {
    res.className = `atc-result ${result.ok ? "atc-result--ok" : "atc-result--err"}`;
    res.textContent = resolveBadgeText(action, result, runtime?.t);
  }
  return {
    type: "test_flow",
    path: String(result.path || inferredName || action),
    ok: Boolean(result.ok),
    content: String(result.content || ""),
    ...(result.gifPath ? { gifPath: result.gifPath } : {}),
    ...(result.gifError ? { gifError: result.gifError } : {}),
  };
}

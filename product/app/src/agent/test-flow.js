/**
 * UI 测试流（`test_flow`）的存储与执行引擎（第 1–4 阶段）。
 *
 * 纯函数 + 依赖注入设计：不直接读取全局 DOM 或 `backend`，所有文件读写、
 * 桌面自动化 RPC、命令执行均由 `deps` 传入，方便单测与 `main.js` 复用。
 */
import { bytesToBase64, compareRgbaImages, decodeImageToRgba, encodeAnimatedGif } from "./test-flow-image.js";

export const TEST_FLOW_STEP_TYPES = new Set([
  "wait",
  "wait_until",
  "click",
  "move",
  "type",
  "key",
  "navigate",
  "assert_text",
  "assert_screenshot",
  "shell",
]);

const LEGACY_STATE_DIRS = [".openlumind", ".mrdayone", ".michael"];
const MAX_WAIT_MS = 120_000;
const MAX_STEPS = 200;

function trimSlash(p) {
  return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
}

function parentDirOf(p) {
  const s = trimSlash(p);
  const idx = s.lastIndexOf("/");
  return idx > 0 ? s.slice(0, idx) : "";
}

/**
 * 校验 flow 名称，拒绝空值、路径分隔符与目录穿越。
 */
export function validateFlowName(name) {
  const n = String(name || "").trim();
  if (!n) return { ok: false, error: "flow name 不能为空。" };
  if (n.length > 120) return { ok: false, error: "flow name 长度不能超过 120 个字符。" };
  if (n.startsWith(".") || n.includes("..") || n.includes("/") || n.includes("\\") || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)) {
    return { ok: false, error: `无效的 flow name「${n}」：只允许字母、数字、点、下划线和连字符，且必须以字母或数字开头。` };
  }
  return { ok: true, name: n };
}

/**
 * 校验并规范化单条 step；未知 type 或缺必填字段在 `save` 阶段即拒绝。
 */
export function validateFlowSteps(steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { ok: false, error: "steps 必须是非空数组（1–200 条）。" };
  }
  if (steps.length > MAX_STEPS) {
    return { ok: false, error: `steps 数量超出上限（最多 ${MAX_STEPS} 条，当前 ${steps.length} 条）。` };
  }
  const normalized = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s || typeof s !== "object" || Array.isArray(s)) {
      return { ok: false, error: `第 ${i + 1} 步必须是对象。` };
    }
    const type = String(s.type || "").trim();
    if (!type || !TEST_FLOW_STEP_TYPES.has(type)) {
      return { ok: false, error: `第 ${i + 1} 步未知 type「${type || "(空)"}」；可用类型：${[...TEST_FLOW_STEP_TYPES].join(" / ")}。` };
    }
    switch (type) {
      case "wait": {
        const ms = Number(s.ms ?? s.duration_ms);
        if (!Number.isFinite(ms) || ms < 0 || ms > MAX_WAIT_MS) {
          return { ok: false, error: `第 ${i + 1} 步 wait 需要 0–${MAX_WAIT_MS} 的有限数值 ms。` };
        }
        normalized.push({ type: "wait", ms: Math.round(ms) });
        break;
      }
      case "wait_until": {
        const condition = String(s.condition || "").trim();
        if (!condition) return { ok: false, error: `第 ${i + 1} 步 wait_until 需要非空 condition。` };
        const timeoutMs = s.timeout_ms == null ? 5000 : Number(s.timeout_ms);
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
          return { ok: false, error: `第 ${i + 1} 步 wait_until 的 timeout_ms 必须是正数。` };
        }
        normalized.push({ type: "wait_until", condition, timeout_ms: Math.round(timeoutMs) });
        break;
      }
      case "click": {
        const x = Number(s.x), y = Number(s.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          return { ok: false, error: `第 ${i + 1} 步 click 需要数值坐标 x 与 y。` };
        }
        const btn = s.button == null ? undefined : String(s.button).trim().toLowerCase();
        if (btn !== undefined && !["left", "right", "middle"].includes(btn)) {
          return { ok: false, error: `第 ${i + 1} 步 click 的 button 只能是 left / right / middle。` };
        }
        normalized.push(btn ? { type: "click", x, y, button: btn } : { type: "click", x, y });
        break;
      }
      case "move": {
        const x = Number(s.x), y = Number(s.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          return { ok: false, error: `第 ${i + 1} 步 move 需要数值坐标 x 与 y。` };
        }
        normalized.push({ type: "move", x, y });
        break;
      }
      case "type": {
        if (typeof s.text !== "string" || !s.text.length) {
          return { ok: false, error: `第 ${i + 1} 步 type 需要非空字符串 text。` };
        }
        const entry = { type: "type", text: s.text };
        if (s.interval_ms != null) {
          const iv = Number(s.interval_ms);
          if (!Number.isFinite(iv) || iv < 0) return { ok: false, error: `第 ${i + 1} 步 type 的 interval_ms 不能为负数。` };
          entry.interval_ms = Math.round(iv);
        }
        normalized.push(entry);
        break;
      }
      case "key": {
        const key = String(s.key || "").trim();
        if (!key) return { ok: false, error: `第 ${i + 1} 步 key 需要非空字符串 key。` };
        const mods = Array.isArray(s.modifiers) ? s.modifiers.map((m) => String(m || "").trim()).filter(Boolean) : [];
        normalized.push(mods.length ? { type: "key", key, modifiers: mods } : { type: "key", key });
        break;
      }
      case "navigate": {
        const url = String(s.url || "").trim();
        if (!url) return { ok: false, error: `第 ${i + 1} 步 navigate 需要非空 url。` };
        normalized.push({ type: "navigate", url });
        break;
      }
      case "shell": {
        const command = String(s.command || "").trim();
        if (!command) return { ok: false, error: `第 ${i + 1} 步 shell 需要非空 command。` };
        normalized.push({ type: "shell", command });
        break;
      }
      case "assert_text": {
        const text = String(s.text || "").trim();
        if (!text) return { ok: false, error: `第 ${i + 1} 步 assert_text 需要非空 text。` };
        const entry = { type: "assert_text", text };
        if (s.timeout_ms != null) {
          const tm = Number(s.timeout_ms);
          if (!Number.isFinite(tm) || tm <= 0) return { ok: false, error: `第 ${i + 1} 步 assert_text 的 timeout_ms 必须是正数。` };
          entry.timeout_ms = Math.round(tm);
        }
        normalized.push(entry);
        break;
      }
      case "assert_screenshot": {
        const baseline = String(s.baseline || "").trim();
        if (!baseline) return { ok: false, error: `第 ${i + 1} 步 assert_screenshot 需要非空 baseline。` };
        const entry = { type: "assert_screenshot", baseline };
        if (s.threshold != null) {
          const th = Number(s.threshold);
          if (!Number.isFinite(th) || th < 0 || th > 1) return { ok: false, error: `第 ${i + 1} 步 assert_screenshot 的 threshold 必须在 0–1 之间。` };
          entry.threshold = th;
        }
        normalized.push(entry);
        break;
      }
    }
  }
  return { ok: true, steps: normalized };
}

function resolveFlowDirOverride(dir, root) {
  const d = String(dir || "").trim();
  if (!d) return "";
  if (d.startsWith("/") || /^[A-Za-z]:[\\/]/.test(d)) return trimSlash(d);
  const r = trimSlash(root);
  return r ? `${r}/${d.replace(/^\.\//, "").replace(/\/+$/, "")}` : "";
}

function flowSearchRoots({ root = "", home = "", dir = "" }) {
  const roots = [];
  const dirOverride = resolveFlowDirOverride(dir, root);
  if (dirOverride) {
    roots.push({ scope: "workspace", dir: dirOverride, isOverride: true });
  }
  const cleanRoot = trimSlash(root);
  if (cleanRoot) {
    for (const stateDir of LEGACY_STATE_DIRS) {
      const candidate = `${cleanRoot}/${stateDir}/flows`;
      if (!roots.some((r) => r.dir === candidate)) {
        roots.push({ scope: "workspace", dir: candidate, isOverride: false });
      }
    }
  }
  const cleanHome = trimSlash(home);
  if (cleanHome) {
    for (const stateDir of LEGACY_STATE_DIRS) {
      const candidate = `${cleanHome}/${stateDir}/flows`;
      if (!roots.some((r) => r.dir === candidate)) {
        roots.push({ scope: "user", dir: candidate, isOverride: false });
      }
    }
  }
  return roots;
}

function flowWriteTargetDir({ root = "", home = "", dir = "" }) {
  const dirOverride = resolveFlowDirOverride(dir, root);
  if (dirOverride) return { scope: "workspace", dir: dirOverride };
  const cleanRoot = trimSlash(root);
  if (cleanRoot) return { scope: "workspace", dir: `${cleanRoot}/.openlumind/flows` };
  const cleanHome = trimSlash(home);
  if (cleanHome) return { scope: "user", dir: `${cleanHome}/.openlumind/flows` };
  return null;
}

async function readJsonFileStrict(path, readTextFile) {
  let raw;
  try {
    raw = await readTextFile(path);
  } catch {
    return { found: false, error: "" };
  }
  if (typeof raw !== "string") return { found: false, error: "" };
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    return { found: true, error: `flow 文件 ${path} 为空或损坏。` };
  }
  try {
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { found: true, error: `flow 文件 ${path} 根节点必须是 JSON 对象。` };
    }
    return { found: true, data: parsed, path };
  } catch (e) {
    return { found: true, error: `flow 文件 ${path} JSON 格式有误：${String(e?.message || e)}` };
  }
}

async function loadFlowByName(name, opts) {
  const { root = "", home = "", dir = "", readTextFile } = opts;
  const searchDirs = flowSearchRoots({ root, home, dir });
  for (const loc of searchDirs) {
    const filePath = `${loc.dir}/${name}.json`;
    const res = await readJsonFileStrict(filePath, readTextFile);
    if (res.found) {
      if (res.error) return { ok: false, error: res.error, path: filePath };
      return { ok: true, flow: res.data, path: filePath, scope: loc.scope };
    }
  }
  return { ok: false, error: `找不到 flow「${name}」。` };
}

function ensureDesktopAutomation(deps, label) {
  if (deps.inTauri === false && !deps.allowNonTauriAutomation) {
    throw new Error(`[不可用] ${label}只能在桌面 App 里执行（需要桌面自动化服务）。`);
  }
  if (typeof deps.automationCall !== "function") {
    throw new Error("缺少桌面自动化调用通道 automationCall");
  }
}

async function captureScreenDataUrl(deps) {
  ensureDesktopAutomation(deps, "屏幕截图");
  const r = await deps.automationCall("screen.capture", {});
  const dataUrl = typeof r === "string"
    ? r
    : (r && typeof r.data_url === "string" ? r.data_url : (r && typeof r.image === "string" ? r.image : ""));
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    throw new Error("screen.capture 未返回有效的图片数据");
  }
  return dataUrl;
}

function baselineCandidatePaths(baselineSpec, flowPath, deps, dir = "") {
  const spec = String(baselineSpec || "").trim();
  const candidates = [];
  if (spec.includes("/") || spec.includes("\\")) {
    const clean = spec.replace(/\\/g, "/");
    if (clean.startsWith("/")) {
      candidates.push(clean);
    } else if (deps.root) {
      candidates.push(`${trimSlash(deps.root)}/${clean.replace(/^\.\//, "")}`);
    }
    return candidates;
  }
  const fileName = spec.endsWith(".png") ? spec : `${spec}.baseline.png`;
  const flowDir = parentDirOf(flowPath);
  if (flowDir) candidates.push(`${flowDir}/.baselines/${fileName}`);
  for (const loc of flowSearchRoots({ root: deps.root, home: deps.home, dir })) {
    const p = `${loc.dir}/.baselines/${fileName}`;
    if (!candidates.includes(p)) candidates.push(p);
  }
  return candidates;
}

async function readBaselineDataUrl(baselineSpec, flowPath, deps, dir = "") {
  if (typeof deps.readFileDataUrl !== "function") {
    throw new Error("缺少基线图片读取通道 readFileDataUrl");
  }
  const candidates = baselineCandidatePaths(baselineSpec, flowPath, deps, dir);
  for (const p of candidates) {
    try {
      const url = await deps.readFileDataUrl(p);
      if (typeof url === "string" && url.startsWith("data:image/")) {
        return { path: p, dataUrl: url };
      }
    } catch { /* try next candidate */ }
  }
  throw new Error(`基线截图不存在（已查：${candidates.join("、") || baselineSpec}），请先执行 test_flow action="baseline"。`);
}

async function runAssertText(step, deps) {
  ensureDesktopAutomation(deps, "step「assert_text」");
  const want = String(step.text || "").trim();
  const timeoutMs = Number(step.timeout_ms || 5000);
  const wantLow = want.toLowerCase();

  let waitErr = null;
  try {
    const res = await deps.automationCall("screen.wait", { text: want, timeout_ms: timeoutMs });
    if (res && typeof res === "object" && res.ok === true) {
      return `assert_text 匹配「${want}」（AX）`;
    }
  } catch (e) {
    waitErr = e;
  }

  // 回落 1：屏幕 OCR（自绘/Canvas 界面可能不暴露 AX 文本）
  try {
    const ocr = await deps.automationCall("screen.ocr", {});
    const boxes = Array.isArray(ocr?.boxes) ? ocr.boxes : [];
    const hit = boxes.some((b) => String(b?.text || "").toLowerCase().includes(wantLow));
    if (hit) return `assert_text 匹配「${want}」（OCR）`;
  } catch { /* ignore unsupported */ }

  // 回落 2：浏览器页面文本
  try {
    const page = await deps.automationCall("browser.content", {});
    const body = typeof page === "string" ? page : String(page?.content || "");
    if (body.toLowerCase().includes(wantLow)) return `assert_text 匹配「${want}」（Browser）`;
  } catch { /* ignore unsupported */ }

  if (waitErr) {
    throw new Error(`assert_text「${want}」失败：${String(waitErr?.message || waitErr)}`);
  }
  throw new Error(`assert_text「${want}」在 ${timeoutMs}ms 内未出现在屏幕或页面文本中`);
}

async function runAssertScreenshot(step, flowPath, deps, dir = "") {
  const threshold = step.threshold == null ? 0.005 : Number(step.threshold);
  const baseline = await readBaselineDataUrl(step.baseline, flowPath, deps, dir);
  const currentUrl = await captureScreenDataUrl(deps);
  const [baseImg, curImg] = await Promise.all([
    decodeImageToRgba(baseline.dataUrl),
    decodeImageToRgba(currentUrl),
  ]);
  const cmp = compareRgbaImages(baseImg, curImg, threshold);
  const pct = (cmp.diffRatio * 100).toFixed(2);
  const thPct = (threshold * 100).toFixed(2);
  if (!cmp.ok) {
    const regionText = (cmp.diffRegions || [])
      .map((r) => `(${r.x},${r.y} ${r.width}×${r.height} ${(r.diffRatio * 100).toFixed(1)}%)`)
      .join("、");
    throw new Error(`assert_screenshot 未通过：${cmp.reason}${regionText ? `；差异区域：${regionText}` : ""}`);
  }
  return `截图匹配「${step.baseline}」（差异 ${pct}% <= 阈值 ${thPct}%）`;
}

/**
 * 保存一条 UI 测试流到 `<root>/.openlumind/flows/<name>.json`（无工作区时落 `~/.openlumind/flows/`）。
 */
export async function saveTestFlow(call, deps) {
  const nameCheck = validateFlowName(call?.name);
  if (!nameCheck.ok) return { ok: false, content: `[ERROR] ${nameCheck.error}` };
  const stepsCheck = validateFlowSteps(call?.steps);
  if (!stepsCheck.ok) return { ok: false, content: `[ERROR] ${stepsCheck.error}` };

  const target = flowWriteTargetDir({ root: deps.root, home: deps.home, dir: call?.dir });
  if (!target) {
    return { ok: false, content: "[ERROR] 未打开工作区且找不到用户主目录，无法确定 flows 存储路径。" };
  }
  const filePath = `${target.dir}/${nameCheck.name}.json`;
  const existing = await readJsonFileStrict(filePath, deps.readTextFile);
  if (existing.found && !call?.overwrite) {
    return {
      ok: false,
      path: filePath,
      content: `[ERROR] flow「${nameCheck.name}」已存在（${filePath}）。如需覆盖请传 overwrite=true。`,
    };
  }
  const nowIso = typeof deps.now === "function" ? deps.now() : new Date().toISOString();
  const payload = {
    version: 1,
    name: nameCheck.name,
    description: String(call?.description || "").trim(),
    app: String(call?.app || "").trim(),
    device: String(call?.device || "local").trim() || "local",
    created_at: existing.found && existing.data?.created_at ? String(existing.data.created_at) : nowIso,
    updated_at: nowIso,
    steps: stepsCheck.steps,
  };
  await deps.writeTextFile(filePath, JSON.stringify(payload, null, 2) + "\n");
  return {
    ok: true,
    path: filePath,
    flow: payload,
    content: `已保存 flow「${payload.name}」（${payload.steps.length} 步）到 ${filePath}。`,
  };
}

/**
 * 列出工作区与用户目录下的 flows（同名时工作区优先）。
 */
export async function listTestFlows(call, deps) {
  const roots = flowSearchRoots({ root: deps.root, home: deps.home, dir: call?.dir });
  const merged = new Map();
  const errors = [];
  for (const loc of roots) {
    let entries;
    try {
      entries = await deps.readDir(loc.dir);
    } catch {
      continue;
    }
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const entryName = String(entry?.name || String(entry?.path || "").split("/").pop() || "");
      if (!entryName.endsWith(".json") || entryName.startsWith(".")) continue;
      const flowKey = entryName.slice(0, -".json".length);
      if (merged.has(flowKey)) continue;
      const filePath = entry?.path ? String(entry.path) : `${loc.dir}/${entryName}`;
      const res = await readJsonFileStrict(filePath, deps.readTextFile);
      if (!res.found) continue;
      if (res.error) {
        errors.push(res.error);
        merged.set(flowKey, { name: flowKey, description: "(JSON 损坏)", steps: 0, updated_at: "", scope: loc.scope, path: filePath, error: res.error });
        continue;
      }
      const d = res.data;
      const name = String(d.name || flowKey);
      merged.set(flowKey, {
        name,
        description: String(d.description || ""),
        steps: Array.isArray(d.steps) ? d.steps.length : 0,
        updated_at: String(d.updated_at || ""),
        scope: loc.scope,
        path: filePath,
      });
    }
  }
  const items = [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
  const lines = items.map((f) =>
    `- ${f.name}（${f.scope === "workspace" ? "项目" : "全局"}，${f.steps} 步${f.updated_at ? `，更新 ${f.updated_at}` : ""}）${f.description ? ` — ${f.description}` : ""}${f.error ? ` [错误: ${f.error}]` : ""}`
  );
  const summary = items.length
    ? `共有 ${items.length} 条 test_flow：\n${lines.join("\n")}`
    : "当前没有已保存的 test_flow（项目 `.openlumind/flows/` 与 `~/.openlumind/flows/` 均为空）。";
  return {
    ok: true,
    flows: items,
    errors,
    content: summary,
  };
}

/**
 * 查看一条 flow 的完整 JSON，或只看指定的第 `step` 步（1 基）。
 */
export async function showTestFlow(call, deps) {
  const nameCheck = validateFlowName(call?.name);
  if (!nameCheck.ok) return { ok: false, content: `[ERROR] ${nameCheck.error}` };

  const loaded = await loadFlowByName(nameCheck.name, {
    root: deps.root, home: deps.home, dir: call?.dir, readTextFile: deps.readTextFile,
  });
  if (!loaded.ok) return { ok: false, path: loaded.path || "", content: `[ERROR] ${loaded.error}` };

  const stepNum = Number(call?.step || 0);
  if (Number.isInteger(stepNum) && stepNum > 0) {
    const steps = Array.isArray(loaded.flow.steps) ? loaded.flow.steps : [];
    if (stepNum > steps.length) {
      return {
        ok: false,
        path: loaded.path,
        content: `[ERROR] flow「${nameCheck.name}」共 ${steps.length} 步，没有第 ${stepNum} 步。`,
      };
    }
    return {
      ok: true,
      path: loaded.path,
      step: steps[stepNum - 1],
      content: JSON.stringify({ name: nameCheck.name, step: stepNum, ...steps[stepNum - 1] }, null, 2),
    };
  }
  return {
    ok: true,
    path: loaded.path,
    flow: loaded.flow,
    content: JSON.stringify(loaded.flow, null, 2),
  };
}

/**
 * 删除一条已保存的 flow；找不到时明确报错，不静默成功。
 */
export async function removeTestFlow(call, deps) {
  const nameCheck = validateFlowName(call?.name);
  if (!nameCheck.ok) return { ok: false, content: `[ERROR] ${nameCheck.error}` };

  const searchDirs = flowSearchRoots({ root: deps.root, home: deps.home, dir: call?.dir });
  for (const loc of searchDirs) {
    const filePath = `${loc.dir}/${nameCheck.name}.json`;
    let exists = false;
    if (typeof deps.inspectFile === "function") {
      try {
        const info = await deps.inspectFile(filePath);
        exists = !!info?.exists;
      } catch { exists = false; }
    } else {
      try {
        await deps.readTextFile(filePath);
        exists = true;
      } catch { exists = false; }
    }
    if (!exists) continue;
    await deps.deletePath(filePath);
    return {
      ok: true,
      path: filePath,
      content: `已删除 flow「${nameCheck.name}」（${filePath}）。`,
    };
  }
  return { ok: false, content: `[ERROR] 找不到 flow「${nameCheck.name}」，未执行删除。` };
}

async function runSingleStep(step, flowPath, deps, dir = "") {
  const type = String(step?.type || "").trim();
  if (!TEST_FLOW_STEP_TYPES.has(type)) {
    throw new Error(`未知 step type「${type || "(空)"}」`);
  }
  if (type === "wait") {
    const ms = Math.max(0, Math.min(MAX_WAIT_MS, Number(step.ms ?? step.duration_ms ?? 0)));
    const sleep = deps.sleep || ((n) => new Promise((r) => setTimeout(r, n)));
    await sleep(ms);
    return `waited ${ms}ms`;
  }
  if (type === "shell") {
    const cmd = String(step.command || "").trim();
    if (!cmd) throw new Error("shell step 缺少 command");
    if (typeof deps.runShell !== "function") throw new Error("缺少 shell 执行通道");
    const r = await deps.runShell(cmd);
    const code = Number.isInteger(r?.code) ? r.code : -1;
    const out = [r?.stdout, r?.stderr].filter(Boolean).join("\n").trim();
    if (code !== 0) {
      throw new Error(`命令退出码 ${code}${out ? `：${out.slice(0, 240)}` : ""}`);
    }
    return out || "ok";
  }
  if (type === "assert_text") {
    return runAssertText(step, deps);
  }
  if (type === "assert_screenshot") {
    return runAssertScreenshot(step, flowPath, deps, dir);
  }

  ensureDesktopAutomation(deps, `step「${type}」`);

  if (type === "move") {
    await deps.automationCall("mouse.move", { x: Number(step.x), y: Number(step.y) });
    return `moved (${step.x}, ${step.y})`;
  }
  if (type === "click") {
    const params = { x: Number(step.x), y: Number(step.y) };
    if (step.button) params.button = String(step.button);
    await deps.automationCall("mouse.click", params);
    return `clicked (${step.x}, ${step.y})`;
  }
  if (type === "type") {
    const text = String(step.text || "");
    const interval = Number(step.interval_ms || 0);
    if (interval > 0 && text.length > 1) {
      const sleep = deps.sleep || ((n) => new Promise((r) => setTimeout(r, n)));
      for (let k = 0; k < text.length; k++) {
        await deps.automationCall("keyboard.type", { text: text[k] });
        if (k < text.length - 1) await sleep(interval);
      }
    } else {
      await deps.automationCall("keyboard.type", { text });
    }
    return `typed ${text.length} chars`;
  }
  if (type === "key") {
    const key = String(step.key || "");
    const mods = Array.isArray(step.modifiers) ? step.modifiers.filter(Boolean) : [];
    if (mods.length) {
      await deps.automationCall("keyboard.combo", { keys: [...mods, key] });
      return `combo ${[...mods, key].join("+")}`;
    }
    await deps.automationCall("keyboard.press", { key });
    return `press ${key}`;
  }
  if (type === "navigate") {
    await deps.automationCall("browser.goto", { url: String(step.url || "") });
    return `navigated ${step.url}`;
  }
  if (type === "wait_until") {
    const timeoutMs = Number(step.timeout_ms || 5000);
    const res = await deps.automationCall("screen.wait", {
      text: String(step.condition || ""),
      timeout_ms: timeoutMs,
    });
    if (res && typeof res === "object" && res.ok === false) {
      throw new Error(`wait_until「${step.condition}」在 ${timeoutMs}ms 内未满足`);
    }
    return `matched ${step.condition}`;
  }
  throw new Error(`未处理的 step type: ${type}`);
}

async function tryWriteGif(name, flowPath, frames, deps) {
  const flowsDir = parentDirOf(flowPath);
  if (!flowsDir) throw new Error("无法确定 GIF 输出目录");
  if (typeof deps.writeFileBytes !== "function") throw new Error("缺少二进制写通道 writeFileBytes");
  if (!frames.length) throw new Error("未采到任何截图帧");
  const gifBytes = typeof deps.encodeGif === "function" ? await deps.encodeGif(frames) : encodeAnimatedGif(frames);
  const gifPath = `${flowsDir}/.runs/${name}.gif`;
  await deps.writeFileBytes(gifPath, bytesToBase64(gifBytes));
  return gifPath;
}

/**
 * 执行一条已保存的 flow（默认遇错即停），返回每步结果与汇总；`gif=true` 失败不影响判定。
 */
export async function runTestFlow(call, deps) {
  const nameCheck = validateFlowName(call?.name);
  if (!nameCheck.ok) return { ok: false, content: `[ERROR] ${nameCheck.error}` };

  const loaded = await loadFlowByName(nameCheck.name, {
    root: deps.root, home: deps.home, dir: call?.dir, readTextFile: deps.readTextFile,
  });
  if (!loaded.ok) return { ok: false, path: loaded.path || "", content: `[ERROR] ${loaded.error}` };

  const steps = Array.isArray(loaded.flow.steps) ? loaded.flow.steps : [];
  if (!steps.length) {
    return { ok: false, path: loaded.path, content: `[ERROR] flow「${nameCheck.name}」没有任何 step。` };
  }

  const results = [];
  const gifFrames = [];
  let gifCaptureErr = "";
  let passed = 0;
  let failed = 0;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const t0 = Date.now();
    let stepOk = false;
    try {
      const output = await runSingleStep(step, loaded.path, deps, call?.dir);
      const ms = Date.now() - t0;
      passed++;
      stepOk = true;
      results.push({ index: i + 1, type: String(step?.type || "?"), ok: true, ms, output });
    } catch (e) {
      const ms = Date.now() - t0;
      const errMsg = String(e?.message || e);
      failed++;
      results.push({ index: i + 1, type: String(step?.type || "?"), ok: false, ms, error: errMsg });
    }
    if (call?.gif) {
      try {
        const url = await captureScreenDataUrl(deps);
        gifFrames.push(await decodeImageToRgba(url));
      } catch (e) {
        if (!gifCaptureErr) gifCaptureErr = String(e?.message || e);
      }
    }
    if (!stepOk) break;
  }

  let gifPath = "";
  let gifError = "";
  if (call?.gif) {
    try {
      gifPath = await tryWriteGif(nameCheck.name, loaded.path, gifFrames, deps);
    } catch (e) {
      gifError = gifCaptureErr || String(e?.message || e);
    }
  }

  const skipped = steps.length - results.length;
  const allOk = failed === 0;
  const lines = results.map((r) =>
    r.ok
      ? `  ✓ [${r.index}/${steps.length}] ${r.type} (${r.ms}ms)${r.output ? ` — ${r.output}` : ""}`
      : `  ✗ [${r.index}/${steps.length}] ${r.type} (${r.ms}ms) — ${r.error}`
  );
  if (skipped > 0) lines.push(`  … 其余 ${skipped} 步已跳过（遇错即停）`);
  if (gifPath) lines.push(`  🎞 GIF 已保存：${gifPath}`);
  else if (gifError) lines.push(`  ⚠️ GIF 生成未完成（不影响测试判定）：${gifError}`);

  return {
    ok: allOk,
    name: nameCheck.name,
    path: loaded.path,
    app: loaded.flow.app || "",
    device: loaded.flow.device || "local",
    total: steps.length,
    passed,
    failed,
    skipped,
    steps: results,
    ...(gifPath ? { gifPath } : {}),
    ...(gifError ? { gifError } : {}),
    content: `${allOk ? `flow「${nameCheck.name}」执行通过` : `[失败] flow「${nameCheck.name}」在第 ${results.length} 步失败`}（${passed}/${steps.length} 通过，${failed} 失败，${skipped} 跳过）：\n${lines.join("\n")}`,
  };
}

/**
 * 跑一遍 flow 并写 `<name>.baseline.png` 到 `flows/.baselines/`。
 */
export async function baselineTestFlow(call, deps) {
  const nameCheck = validateFlowName(call?.name);
  if (!nameCheck.ok) return { ok: false, content: `[ERROR] ${nameCheck.error}` };

  const ran = await runTestFlow({ ...call, gif: false }, deps);
  if (!ran.ok) {
    return {
      ...ran,
      content: `[失败] baseline 未写入（flow「${nameCheck.name}」执行未通过）：\n${ran.content}`,
    };
  }
  const flowsDir = parentDirOf(ran.path);
  if (!flowsDir) {
    return { ok: false, content: "[ERROR] 无法定位 flows 目录，无法写入基线截图。" };
  }
  if (typeof deps.writeFileBytes !== "function") {
    return { ok: false, content: "[ERROR] 缺少二进制写通道 writeFileBytes，无法保存基线 PNG。" };
  }
  try {
    const dataUrl = await captureScreenDataUrl(deps);
    const b64 = dataUrl.replace(/^data:image\/[^;]+;base64,/i, "");
    const baselinePath = `${flowsDir}/.baselines/${nameCheck.name}.baseline.png`;
    await deps.writeFileBytes(baselinePath, b64);
    return {
      ok: true,
      name: nameCheck.name,
      path: baselinePath,
      run: ran,
      content: `已运行 flow「${nameCheck.name}」（${ran.passed}/${ran.total} 通过）并保存基线截图：${baselinePath}。`,
    };
  } catch (e) {
    const msg = String(e?.message || e);
    return {
      ok: false,
      name: nameCheck.name,
      content: `[失败] 基线截图采集或保存失败：${msg}`,
    };
  }
}

/**
 * 跑目录内全部 flow，汇总 `passed / failed / skipped`。
 */
export async function runAllTestFlows(call, deps) {
  const listed = await listTestFlows(call, deps);
  const items = Array.isArray(listed.flows) ? listed.flows : [];
  if (!items.length) {
    return {
      ok: true,
      total: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
      flows: [],
      content: "当前没有可运行的 test_flow（目录为空）。",
    };
  }

  const results = [];
  let flowsPassed = 0;
  let flowsFailed = 0;
  let flowsSkipped = 0;
  let stepsPassed = 0;
  let stepsFailed = 0;
  let stepsSkipped = 0;

  for (const item of items) {
    if (item.error) {
      flowsFailed++;
      results.push({ name: item.name, ok: false, passed: 0, failed: 1, skipped: 0, error: item.error });
      continue;
    }
    const r = await runTestFlow({ ...call, action: "run", name: item.name }, deps);
    if (r.ok) flowsPassed++;
    else flowsFailed++;
    stepsPassed += Number(r.passed || 0);
    stepsFailed += Number(r.failed || 0);
    stepsSkipped += Number(r.skipped || 0);
    results.push({
      name: item.name,
      ok: r.ok,
      passed: r.passed || 0,
      failed: r.failed || 0,
      skipped: r.skipped || 0,
      ...(r.gifPath ? { gifPath: r.gifPath } : {}),
      ...(r.gifError ? { gifError: r.gifError } : {}),
      ...(r.ok ? {} : { error: r.content }),
    });
  }

  const lines = results.map((r) =>
    r.ok
      ? `  ✓ ${r.name}（${r.passed}/${r.passed + r.failed + r.skipped} 步）${r.gifPath ? ` [GIF: ${r.gifPath}]` : r.gifError ? ` [GIF 跳过: ${r.gifError}]` : ""}`
      : `  ✗ ${r.name}（${r.passed} 通过 / ${r.failed} 失败 / ${r.skipped} 跳过）${r.gifError ? ` [GIF 跳过: ${r.gifError}]` : ""}`
  );
  const allOk = flowsFailed === 0;
  return {
    ok: allOk,
    total: items.length,
    passed: flowsPassed,
    failed: flowsFailed,
    skipped: flowsSkipped,
    stepTotals: { passed: stepsPassed, failed: stepsFailed, skipped: stepsSkipped },
    flows: results,
    content: `${allOk ? "全部 test_flow 通过" : "[失败] 部分 test_flow 失败"}：共 ${items.length} 条（passed=${flowsPassed}，failed=${flowsFailed}，skipped=${flowsSkipped}；步骤 ${stepsPassed} 通过 / ${stepsFailed} 失败 / ${stepsSkipped} 跳过）：\n${lines.join("\n")}`,
  };
}

/**
 * 统一分发 `test_flow` 各 action。
 */
export async function executeTestFlow(call, deps) {
  const action = String(call?.action || "list").trim().toLowerCase();
  switch (action) {
    case "save": return saveTestFlow(call, deps);
    case "list": return listTestFlows(call, deps);
    case "show": return showTestFlow(call, deps);
    case "remove": return removeTestFlow(call, deps);
    case "run": return runTestFlow(call, deps);
    case "run_all": return runAllTestFlows(call, deps);
    case "baseline": return baselineTestFlow(call, deps);
    default:
      return {
        ok: false,
        content: `[ERROR] 不支持的 test_flow action「${action}」；支持：save / list / show / run / run_all / baseline / remove。`,
      };
  }
}

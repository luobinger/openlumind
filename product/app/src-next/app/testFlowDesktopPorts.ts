/**
 * test_flow 桌面端口适配层。
 * 领域服务只接收文件、系统临时目录、命令和自动化端口；本文件负责把端口接到
 * Next 的真实 IPC，不保存假流程、不模拟步骤成功。
 */

import { ipc } from "../core/ipc";
import type { TestFlowStep } from "../features/workflow/testFlowModel";
import type { TestFlowRuntimePort } from "../features/workflow/testFlowService";
import type { TestFlowStoragePort } from "../features/workflow/testFlowStore";
import {
  assertScreenshotDiffDimensions,
  evaluateScreenshotDiff,
  parsePngDimensions,
  type ScreenshotDiffSummary,
} from "../features/workflow/testFlowScreenshotCompare";

export interface TestFlowTaskRunResult {
  readonly code: number;
  readonly combined?: string;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly cancelled?: boolean;
  readonly timedOut?: boolean;
  readonly sandboxDenied?: boolean;
  readonly sandboxBroken?: boolean;
  readonly sandbox?: string | null;
}

export interface TestFlowDesktopIpcPort {
  pathKinds(paths: readonly string[]): Promise<readonly number[]>;
  createDir(path: string): Promise<unknown>;
  readDir(path: string): Promise<readonly {
    readonly name: string;
    readonly path: string;
    readonly is_dir: boolean;
  }[]>;
  readTextFile(path: string): Promise<string>;
  writeTextFile(path: string, content: string): Promise<unknown>;
  trashPath(path: string): Promise<{
    readonly gone: boolean;
    readonly restoreFrom?: string | null;
  }>;
  readFileBytes(path: string): Promise<string>;
  deletePath(path: string): Promise<unknown>;
  automationCall(
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown>;
  captureScreen(path: string): Promise<unknown>;
  taskRunCapture(args: {
    readonly cwd: string;
    readonly command: string;
    readonly sandbox: boolean;
    readonly captureId: number;
    readonly noNetwork?: boolean | null;
  }): Promise<TestFlowTaskRunResult>;
  taskCancelCapture(captureId: number): Promise<boolean>;
  uiDiff(args: {
    readonly target: string;
    readonly candidate: string;
  }): Promise<ScreenshotDiffSummary>;
}

const defaultIpcPort: TestFlowDesktopIpcPort = {
  pathKinds: (paths) => ipc.files.pathKinds({ paths: [...paths] }),
  createDir: (path) => ipc.files.createDir({ path }),
  readDir: (path) => ipc.files.readDir({ path }),
  readTextFile: (path) => ipc.files.readTextFile({ path }),
  writeTextFile: (path, content) => ipc.files.writeTextFile({ path, content }),
  trashPath: (path) => ipc.files.trashPath({ path }),
  readFileBytes: (path) => ipc.files.readFileBytes({ path }),
  deletePath: (path) => ipc.files.deletePath({ path }),
  automationCall: (method, params) =>
    ipc.automation.call({ method, params: params as never }),
  captureScreen: (path) => ipc.openlumindCompat.captureScreen({ path }),
  taskRunCapture: (args) => ipc.tasks.taskRunCapture(args),
  taskCancelCapture: (captureId) =>
    ipc.tasks.taskCancelCapture({ captureId }),
  uiDiff: (args) => ipc.uiClone.uiDiff(args),
};

let fallbackTokenSequence = 0;
let captureSequence = 0;

/** 生成可安全穿过 JSON/IPC 且不会与同毫秒调用冲突的数值命令取消编号。 */
export function createTestFlowCaptureId(now = Date.now()): number {
  captureSequence = (captureSequence + 1) % 1000;
  const candidate = now * 1000 + captureSequence;
  return Number.isSafeInteger(candidate) && candidate > 0
    ? candidate
    : Date.now() * 1000 + captureSequence;
}

/**
 * 生成仅含安全路径字符的短标识。
 * 优先使用 Web Crypto；randomUUID 不可用或抛错时依次退回 getRandomValues 与时间戳序号。
 */
export function createSafeRandomToken(options: {
  readonly randomUUID?: (() => string) | null;
  readonly getRandomValues?:
    | ((bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>)
    | null;
  readonly now?: () => number;
} = {}): string {
  let randomUUID = options.randomUUID;
  if (randomUUID === undefined) {
    try {
      const cryptoApi = globalThis.crypto;
      randomUUID = typeof cryptoApi?.randomUUID === "function"
        ? cryptoApi.randomUUID.bind(cryptoApi)
        : null;
    } catch {
      randomUUID = null;
    }
  }
  if (randomUUID) {
    try {
      const token = String(randomUUID()).trim();
      if (/^[A-Za-z0-9_-]{8,128}$/.test(token)) return token;
    } catch {
      // 继续走 getRandomValues 或时间戳序号，不能因缺少 randomUUID 阻断运行。
    }
  }

  let getRandomValues = options.getRandomValues;
  if (getRandomValues === undefined) {
    try {
      const cryptoApi = globalThis.crypto;
      getRandomValues = typeof cryptoApi?.getRandomValues === "function"
        ? (bytes) => cryptoApi.getRandomValues(bytes)
        : null;
    } catch {
      getRandomValues = null;
    }
  }
  if (getRandomValues) {
    try {
      const bytes = new Uint8Array(new ArrayBuffer(16));
      const result = getRandomValues(bytes);
      const source = result instanceof Uint8Array ? result : bytes;
      const sample = source.subarray(0, 16);
      if (sample.length === 16 && sample.some((byte) => byte !== 0)) {
        return Array.from(sample, (byte) =>
          byte.toString(16).padStart(2, "0")).join("");
      }
    } catch {
      // 最终退回时间戳与进程内序号。
    }
  }

  fallbackTokenSequence += 1;
  let timestamp = 0;
  try {
    const raw = Number((options.now ?? Date.now)());
    timestamp = Number.isFinite(raw)
      ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(raw)))
      : 0;
  } catch {
    timestamp = 0;
  }
  return `fallback-${timestamp.toString(36)}-${fallbackTokenSequence.toString(36)}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeTrashResult(result: unknown): {
  readonly gone: boolean;
  readonly restoreFrom: string | null;
} {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("trash_path 返回了无效结果。");
  }
  const record = result as Record<string, unknown>;
  const restoreFrom =
    typeof record.restoreFrom === "string" && record.restoreFrom.trim()
      ? record.restoreFrom
      : null;
  // Rust trash_path 成功移动时返回 gone=false + restoreFrom；二者任一确认即可。
  return {
    gone: record.gone === true || restoreFrom !== null,
    restoreFrom,
  };
}

function isNotExecutedBlocked(message: string): boolean {
  return /^\s*\[BLOCKED\](?:\s|$)/.test(message) ||
    /\[BLOCKED\]\s*没执行[:：]/.test(message);
}

function blockedStepError(message: string): string {
  const sandboxRefusal =
    /(?:无法启用|不能启用|没有可用).{0,24}(?:沙箱|sandbox)|(?:沙箱|sandbox).{0,24}(?:拒绝|不可用|失效|denied|unavailable)/i
      .test(message);
  return sandboxRefusal
    ? `shell 步骤未启动（sandbox 拒绝）：${message}`
    : `shell 步骤未启动：${message}`;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("test_flow 已取消。");
}

function assertAutomationResult(result: unknown, operation: string): unknown {
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const record = result as Record<string, unknown>;
    if (record.ok === false) {
      const elapsed =
        typeof record.elapsed_ms === "number" && Number.isFinite(record.elapsed_ms)
          ? `（等待 ${Math.max(0, Math.round(record.elapsed_ms))}ms）`
          : "";
      const detail =
        record.error ??
        record.message ??
        (elapsed ? `条件未满足${elapsed}` : "自动化服务返回失败");
      throw new Error(
        `${operation} 失败：${String(detail)}`,
      );
    }
  }
  return result;
}

function pathKindOf(result: readonly number[], index = 0): 0 | 1 | 2 {
  const kind = result[index];
  if (kind !== 0 && kind !== 1 && kind !== 2) {
    throw new Error(`pathKinds 返回了无效路径类型：${String(kind)}`);
  }
  return kind;
}

async function ensureDirectory(
  port: TestFlowDesktopIpcPort,
  path: string,
): Promise<void> {
  const initialKind = pathKindOf(await port.pathKinds([path]));
  if (initialKind === 2) return;
  if (initialKind === 1) {
    throw new Error(`路径已存在但不是目录：${path}`);
  }
  try {
    await port.createDir(path);
  } catch (error) {
    // createDir 对已存在目录会报错；并发创建后只有确认它确实是目录才可继续。
    const afterKind = pathKindOf(await port.pathKinds([path]));
    if (afterKind === 2) return;
    if (afterKind === 1) {
      throw new Error(`路径已存在但不是目录：${path}`);
    }
    throw error;
  }
}

function waitForAbortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error("test_flow 已取消。"));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("test_flow 已取消。"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function splitGraphemes(text: string): readonly string[] {
  const Segmenter = (
    Intl as typeof Intl & {
      readonly Segmenter?: new (
        locale: string,
        options: { readonly granularity: "grapheme" },
      ) => { segment(value: string): Iterable<{ readonly segment: string }> };
    }
  ).Segmenter;
  if (!Segmenter) return Array.from(text);
  return Array.from(new Segmenter("zh-CN", { granularity: "grapheme" }).segment(text), (part) => part.segment);
}

function stepNumber(step: TestFlowStep): number | null {
  const value = Number(step.ms);
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
}

export function createDesktopTestFlowStorage(options: {
  readonly ipcPort?: TestFlowDesktopIpcPort;
} = {}): TestFlowStoragePort {
  const port = options.ipcPort ?? defaultIpcPort;
  return {
    async inspect(path) {
      // inspect_file 对目录直接报错；pathKinds 才是 0/1/2 的路径类型真源。
      const kind = pathKindOf(await port.pathKinds([path]));
      return {
        exists: kind !== 0,
        isDirectory: kind === 2,
      };
    },
    async listDir(path) {
      const entries = await port.readDir(path);
      return entries.map((entry) => ({
        name: entry.name,
        path: entry.path,
        isDirectory: entry.is_dir,
      }));
    },
    readText: (path) => port.readTextFile(path),
    async readBaselineText(path) {
      // Retina 基准常超过编辑器的 5 MiB 上限。沿用工作区内的二进制读取，严格解码 JSON。
      const raw = atob(await port.readFileBytes(path));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    },
    async writeText(path, content) {
      await port.writeTextFile(path, content);
    },
    async trash(path) {
      return normalizeTrashResult(await port.trashPath(path));
    },
  };
}

export interface CreateDesktopTestFlowRuntimeOptions {
  readonly projectRoot: string;
  readonly ipcPort?: TestFlowDesktopIpcPort;
  readonly createToken?: () => string;
  readonly createCaptureId?: () => number;
  readonly waitForDelay?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function createDesktopTestFlowRuntime(
  options: CreateDesktopTestFlowRuntimeOptions,
): TestFlowRuntimePort {
  const port = options.ipcPort ?? defaultIpcPort;
  const waitForDelay = options.waitForDelay ?? waitForAbortableDelay;
  const normalizedRoot = String(options.projectRoot ?? "").trim().replace(/\\/g, "/");
  if (!normalizedRoot) {
    throw new Error("test_flow 缺少项目根目录。");
  }
  const projectRoot =
    normalizedRoot === "/" ? "/" : normalizedRoot.replace(/\/+$/, "");
  const root = projectRoot === "/" ? "" : projectRoot;
  const nextToken = (): string => {
    const token = String((options.createToken ?? createSafeRandomToken)()).trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(token)) {
      throw new Error("test_flow 无法生成安全的临时路径标识。");
    }
    return token;
  };
  const nextCaptureId = (): number => {
    const captureId = Number(
      (options.createCaptureId ?? createTestFlowCaptureId)(),
    );
    if (!Number.isSafeInteger(captureId) || captureId <= 0) {
      throw new Error("test_flow 无法生成安全的命令取消编号。");
    }
    return captureId;
  };

  async function captureScreenshot(flowName: string, stepIndex: number): Promise<string> {
    const runsDir = `${root}/.openlumind/flows/.runs`;
    await ensureDirectory(port, runsDir);
    const path = `${runsDir}/${flowName}-${stepIndex}-${nextToken()}.png`;
    try {
      const captured = await port.captureScreen(path);
      const result =
        captured && typeof captured === "object" && !Array.isArray(captured)
          ? (captured as Record<string, unknown>)
          : null;
      if (result?.ok !== true) {
        throw new Error(
          `屏幕截图失败：${String(result?.error ?? "capture_screen 未返回成功")}`,
        );
      }
      return await port.readFileBytes(path);
    } finally {
      await port.deletePath(path).catch(() => undefined);
    }
  }

  async function callAutomation(
    method: string,
    params: Record<string, unknown>,
    operation: string,
  ): Promise<unknown> {
    const result = await port.automationCall(method, params);
    return assertAutomationResult(result, operation);
  }

  async function typeTextStep(
    text: string,
    intervalMs: number,
    signal?: AbortSignal,
  ): Promise<string> {
    if (!Number.isFinite(intervalMs) || intervalMs < 0) {
      throw new Error("type.interval_ms 必须是非负有限数值。");
    }
    const normalizedInterval = Math.round(intervalMs);
    if (normalizedInterval === 0) {
      await callAutomation("keyboard.type", { text }, "自动化步骤 type");
      if (signal?.aborted) throw new Error("test_flow 已取消。");
      return "type 已完成";
    }
    const graphemes = splitGraphemes(text);
    for (let index = 0; index < graphemes.length; index += 1) {
      if (signal?.aborted) throw new Error("test_flow 已取消。");
      await callAutomation(
        "keyboard.type",
        { text: graphemes[index]! },
        "自动化步骤 type",
      );
      if (signal?.aborted) throw new Error("test_flow 已取消。");
      if (index < graphemes.length - 1) {
        await waitForDelay(normalizedInterval, signal);
        if (signal?.aborted) throw new Error("test_flow 已取消。");
      }
    }
    return `type 已完成（${graphemes.length} 个字符，间隔 ${normalizedInterval}ms）`;
  }

  type TextMatchSource = "AX" | "OCR" | "Browser";

  async function probeTextOnce(
    wanted: string,
    timeoutMs: number,
    label: string,
    signal?: AbortSignal,
  ): Promise<{
    readonly matched: TextMatchSource | null;
    readonly failures: readonly string[];
  }> {
    throwIfAborted(signal);
    const wantedLower = wanted.toLowerCase();
    const failures: string[] = [];

    // 1) 辅助功能树：screen.wait 的真实成功契约是 ok:true，不能把泛化 status:ok 当命中。
    try {
      const waited = await callAutomation(
        "screen.wait",
        { text: wanted, timeout_ms: timeoutMs },
        `${label} AX`,
      );
      throwIfAborted(signal);
      const record =
        waited && typeof waited === "object" && !Array.isArray(waited)
          ? (waited as Record<string, unknown>)
          : null;
      if (record?.ok === true) return { matched: "AX", failures: [] };
      failures.push("AX 未返回明确 ok=true");
    } catch (error) {
      if (signal?.aborted) throw error;
      failures.push(`AX：${errorMessage(error)}`);
    }
    throwIfAborted(signal);

    // 2) 屏幕 OCR：自绘/Canvas 界面不暴露 AX 文本时的真实回落。
    try {
      const ocr = await callAutomation("screen.ocr", {}, `${label} OCR`);
      throwIfAborted(signal);
      const boxes =
        ocr && typeof ocr === "object" && Array.isArray((ocr as { boxes?: unknown }).boxes)
          ? ((ocr as { boxes: readonly unknown[] }).boxes)
          : null;
      if (!boxes) {
        failures.push("OCR 未返回 boxes 数组");
      } else {
        const hit = boxes.some((box) => {
          const value =
            box && typeof box === "object"
              ? String((box as { text?: unknown }).text ?? "")
              : String(box ?? "");
          return value.toLowerCase().includes(wantedLower);
        });
        if (hit) return { matched: "OCR", failures: [] };
        failures.push("OCR 未命中");
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      failures.push(`OCR：${errorMessage(error)}`);
    }
    throwIfAborted(signal);

    // 3) 当前浏览器正文：处理 AX 不暴露文本且 OCR 不可用的 Web 页面。
    try {
      const page = await callAutomation(
        "browser.content",
        {},
        `${label} Browser`,
      );
      throwIfAborted(signal);
      const body =
        typeof page === "string"
          ? page
          : page && typeof page === "object" && !Array.isArray(page)
            ? (page as { content?: unknown }).content
            : undefined;
      if (typeof body !== "string") {
        failures.push("Browser 未返回正文");
      } else if (body.toLowerCase().includes(wantedLower)) {
        return { matched: "Browser", failures: [] };
      } else {
        failures.push("Browser 未命中");
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      failures.push(`Browser：${errorMessage(error)}`);
    }
    return { matched: null, failures };
  }

  function normalizeTextProbe(
    text: string,
    timeoutMs: number,
    kind: "wait_until" | "assert_text",
  ): { readonly wanted: string; readonly timeout: number } {
    const wanted = text.trim();
    if (!wanted) throw new Error(`${kind} 需要非空文本。`);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`${kind}.timeout_ms 必须是正数。`);
    }
    return { wanted, timeout: Math.max(1, Math.round(timeoutMs)) };
  }

  function failureSuffix(failures: readonly string[]): string {
    return failures.length > 0 ? `（${failures.join("；")}）` : "";
  }

  async function waitUntilStep(
    condition: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const probe = normalizeTextProbe(condition, timeoutMs, "wait_until");
    const result = await probeTextOnce(probe.wanted, probe.timeout, "自动化步骤 wait_until", signal);
    if (result.matched) {
      return `wait_until 已匹配「${probe.wanted}」（${result.matched}）`;
    }
    throw new Error(
      `wait_until「${probe.wanted}」在 ${probe.timeout}ms 内未满足${failureSuffix(result.failures)}。`,
    );
  }

  async function assertTextStep(
    text: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const probe = normalizeTextProbe(text, timeoutMs, "assert_text");
    const result = await probeTextOnce(probe.wanted, probe.timeout, "自动化步骤 assert_text", signal);
    if (result.matched) {
      return `assert_text 匹配「${probe.wanted}」（${result.matched}）`;
    }
    throw new Error(
      `assert_text「${probe.wanted}」在 ${probe.timeout}ms 内未出现在屏幕或页面文本中${failureSuffix(result.failures)}。`,
    );
  }

  async function executeAutomationStep(
    step: TestFlowStep,
    signal?: AbortSignal,
  ): Promise<string | void> {
    if (signal?.aborted) throw new Error("test_flow 已取消。");
    const type = String(step.type || "").trim().toLowerCase();
    if (type === "type") {
      return typeTextStep(
        String(step.text ?? ""),
        Number(step.interval_ms ?? 0),
        signal,
      );
    }
    if (type === "wait_until") {
      return waitUntilStep(
        String(step.condition ?? "").trim(),
        Number(step.timeout_ms ?? 5000),
        signal,
      );
    }
    if (type === "assert_text") {
      return assertTextStep(
        String(step.text ?? ""),
        Number(step.timeout_ms ?? 5000),
        signal,
      );
    }

    let method: string;
    let params: Record<string, unknown>;
    switch (type) {
      case "move":
        method = "mouse.move";
        params = { x: Number(step.x), y: Number(step.y) };
        break;
      case "click":
        method = "mouse.click";
        params = {
          x: Number(step.x),
          y: Number(step.y),
          ...(step.button ? { button: String(step.button) } : {}),
        };
        break;
      case "key": {
        const modifiers = Array.isArray(step.modifiers)
          ? step.modifiers.map(String).filter(Boolean)
          : [];
        method = modifiers.length > 0 ? "keyboard.combo" : "keyboard.press";
        params = modifiers.length > 0
          ? { keys: [...modifiers, String(step.key ?? "")] }
          : { key: String(step.key ?? "") };
        break;
      }
      case "navigate":
        method = "browser.goto";
        params = { url: String(step.url ?? "") };
        break;
      default:
        throw new Error(`桌面运行时未接通 test_flow 步骤类型「${type || "(空)"}」。`);
    }

    await callAutomation(method, params, `自动化步骤 ${type}`);
    if (signal?.aborted) throw new Error("test_flow 已取消。");
    return `${type} 已完成`;
  }

  async function executeShellStep(
    command: string,
    signal?: AbortSignal,
    networkApproved = false,
  ): Promise<string> {
    if (signal?.aborted) throw new Error("test_flow 已取消。");
    const captureId = nextCaptureId();
    let cancelRequested = false;
    let cancelRequest: Promise<boolean> | undefined;
    const requestCancel = () => {
      if (cancelRequested) return;
      cancelRequested = true;
      cancelRequest = Promise.resolve()
        .then(() => port.taskCancelCapture(captureId))
        .catch(() => false);
    };
    signal?.addEventListener("abort", requestCancel, { once: true });

    try {
      let result: TestFlowTaskRunResult;
      try {
        result = await port.taskRunCapture({
          cwd: projectRoot,
          command,
          sandbox: true,
          captureId,
          noNetwork: !networkApproved,
        });
      } catch (error) {
        if (cancelRequest) await cancelRequest;
        const message = errorMessage(error);
        if (signal?.aborted || cancelRequested) {
          throw new Error(
            message
              ? `test_flow shell 步骤已取消：${message}`
              : "test_flow shell 步骤已取消。",
          );
        }
        if (isNotExecutedBlocked(message)) {
          throw new Error(blockedStepError(message));
        }
        throw new Error(`shell 步骤启动失败：${message}`);
      }
      if (cancelRequest) await cancelRequest;

      const output = result.combined || result.stdout || result.stderr || "";
      if (signal?.aborted || cancelRequested || result.cancelled) {
        throw new Error(
          output
            ? `test_flow shell 步骤已取消：${output}`
            : "test_flow shell 步骤已取消。",
        );
      }
      if (isNotExecutedBlocked(output)) {
        throw new Error(blockedStepError(output));
      }
      const reportedSandbox =
        typeof result.sandbox === "string"
          ? result.sandbox.trim().toLowerCase()
          : "";
      if (!reportedSandbox) {
        throw new Error(
          `shell 步骤回执缺少实际沙箱类型，结果不可信：${output || "无输出"}`,
        );
      }
      if (reportedSandbox === "none") {
        throw new Error(
          `shell 步骤未在真实沙箱中运行（sandbox=none），结果不可信：${output || "无输出"}`,
        );
      }
      if (result.sandboxBroken) {
        throw new Error(
          `shell 步骤沙箱失效，结果不可信：${output || "无输出"}`,
        );
      }
      if (result.sandboxDenied) {
        throw new Error(
          `shell 步骤被沙箱拒绝写入：${output || "无输出"}`,
        );
      }
      if (result.timedOut) {
        throw new Error(
          `shell 步骤超时（exit=${result.code}）：${output || "无输出"}`,
        );
      }
      if (result.code !== 0) {
        throw new Error(
          `shell 步骤失败（exit=${result.code}）：${output || "无输出"}`,
        );
      }
      return output || `exit ${result.code}`;
    } finally {
      signal?.removeEventListener("abort", requestCancel);
    }
  }

  return {
    async createTempDir(flowName) {
      const parent = `${root}/.openlumind/flows/.runs/tmp`;
      await ensureDirectory(port, parent);
      const dir = `${parent}/${flowName}-${nextToken()}`;
      await port.createDir(dir);
      return dir;
    },
    async cleanupTempDir(tempDir) {
      const result = normalizeTrashResult(await port.trashPath(tempDir));
      if (!result.gone) {
        throw new Error(
          `临时目录未确认移除：${tempDir}${result.restoreFrom ? `（恢复点 ${result.restoreFrom}）` : ""}`,
        );
      }
    },
    async executeStep(step, ctx) {
      if (ctx.signal?.aborted) throw new Error("test_flow 已取消。");
      const type = String(step.type || "").trim().toLowerCase();
      if (type === "wait") {
        const ms = stepNumber(step);
        if (ms === null) throw new Error("wait 步骤缺少有效 ms。");
        await waitForDelay(ms, ctx.signal);
        return `等待 ${ms}ms`;
      }
      if (type === "shell") {
        const command = String(step.command ?? "").trim();
        if (!command) throw new Error("shell 步骤缺少 command。");
        return executeShellStep(
          command,
          ctx.signal,
          ctx.networkApproved === true,
        );
      }
      if (type === "assert_screenshot") {
        throw new Error("assert_screenshot 必须由 test_flow 基线比较器执行。");
      }
      return executeAutomationStep(step, ctx.signal);
    },
    async captureBaseline(step, ctx) {
      if (ctx.signal?.aborted) throw new Error("test_flow 已取消。");
      const value = await captureScreenshot(ctx.flowName, ctx.stepIndex);
      if (ctx.signal?.aborted) throw new Error("test_flow 已取消。");
      return value;
    },
    async compareBaseline(expected, actual, ctx) {
      if (ctx.signal?.aborted) throw new Error("test_flow 已取消。");
      const expectedSize = parsePngDimensions(expected);
      const actualSize = parsePngDimensions(actual);
      if (!expectedSize || !actualSize) {
        throw new Error("assert_screenshot 的基准或当前截图不是可识别的 PNG 数据。");
      }
      if (
        expectedSize.width !== actualSize.width ||
        expectedSize.height !== actualSize.height
      ) {
        return {
          equal: false,
          diff:
            `截图尺寸不一致：基准 ${expectedSize.width}×${expectedSize.height}，` +
            `当前 ${actualSize.width}×${actualSize.height}。`,
        };
      }
      const threshold = ctx.step.threshold ?? 0.005;
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
        throw new Error("assert_screenshot.threshold 必须在 0–1 之间。");
      }
      if (expected === actual) {
        return evaluateScreenshotDiff(
          {
            similarity: 100,
            exact_ratio: 100,
            width: expectedSize.width,
            height: expectedSize.height,
            candidate_width: actualSize.width,
            candidate_height: actualSize.height,
          },
          threshold,
        );
      }
      const compared = await port.uiDiff({
        target: String(expected),
        candidate: String(actual),
      });
      if (ctx.signal?.aborted) throw new Error("test_flow 已取消。");
      assertScreenshotDiffDimensions(compared, expectedSize, actualSize);
      return evaluateScreenshotDiff(compared, threshold);
    },
  };
}

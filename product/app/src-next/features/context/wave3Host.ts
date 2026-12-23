/**
 * Wave3 host context lifecycle, M1/M2/M4 memory & skill gates,
 * credential-protected persistence, and productDocs host-override policy.
 *
 * Dependency boundary: features/context -> shared/disposable, local sibling modules.
 */

import { DisposableStore, type Disposable } from "../../shared/disposable";
import {
  buildAutoHandoffPacket,
  canAutoHandoff,
  type AutoHandoffPacket,
  type HandoffConfigLike,
  type HandoffSessionLike,
} from "./autoHandoff";
import { checkAdvisorPrecheck } from "./advisorTool";
import { scanCredentialBeforePersist } from "./credentialScanner";
import type { ContextToolAuthorizationRefusal, ContextToolExecutor } from "./contextToolTypes";
import { normalizeContextCall, isContextToolType } from "./toolProtocol";

export type ContextLifecycleEvent =
  | "SessionStart"
  | "UserPromptSubmit"
  | "PreToolUse"
  | "PostToolUse"
  | "Stop";

const FLAGS = [
  "productDocs",
  "autoMemoryExtraction",
  "autoSkillCrystallize",
  "commercialWriteNote",
  "fileBloatNote",
  "boundaryCaseNote",
] as const;

const PRIVATE_FIELDS = [
  "ideProjectRoot",
  "ideTaskOrigin",
  "ideFeatureFlags",
  "ideContextEvents",
] as const;

const FILLER_RE =
  /^(?:好的?|嗯+|哦+|行|是的|收到|明白|了解|继续|接着|可以|谢谢|ok(?:ay)?|yes|sure|continue|go on|thanks)[！!。.,，\s]*$/i;

const CORRECTION_RE =
  /(?:你|系统|记忆|之前|先前|原来|刚才|上次)?.{0,6}记错了|(?:之前|先前|原来|上次|旧|那条|这条).{0,12}(?:记忆|记录|记的?值?|偏好|约定|规则|系数|代号).{0,12}(?:错了?|不对|有误|过时|失效)|(?:纠正|更正|修正).{0,8}(?:记忆|之前的?(?:记忆|记录|偏好|约定|规则|值))|(?:you\s+remembered\s+(?:it\s+)?wrong|wrong\s+memory|outdated\s+memory|memory\s+is\s+(?:wrong|incorrect|outdated)|previously\s+saved\s+value\s+is\s+(?:wrong|incorrect))/i;

const TURN_NO_RECALL_RE =
  /(?:(?:这|本)轮)?(?:不要|别|不用|暂停|停止)(?:再)?(?:回忆|回溯|检索|读取|引用|使用)(?:记忆|历史)|(?:这|本)轮(?:别|不要)用记忆|不(?:用|要)回溯|(?:don't|do\s+not|stop)\s+(?:recall(?:ing)?|us(?:e|ing)\s+memory)(?:\s+(?:this|for\s+this)\s+turn)?/i;

const SESSION_NO_RECALL_RE =
  /(?:本|这)(?:次)?会话(?:中|里)?(?:不要|别|不再|不用|禁止|停止)(?:再)?(?:回忆|回溯|检索|读取|引用|使用)(?:任何)?(?:记忆|历史)|(?:本|这)(?:次)?会话(?:别再?|不要再?)(?:用|使用)记忆|(?:don't|do\s+not|never|stop)\s+(?:recall(?:ing)?|us(?:e|ing)\s+memory)\s+(?:in|for|during)\s+this\s+session/i;

const PROHIBIT_SAVE_RE =
  /(?:不要|别|勿|无需|不用|禁止|停止)(?:再)?(?:记住|记下|记录|保存|存进记忆|存成技能|存为技能|写入记忆)|\b(?:do\s+not|don't|never|stop)\s+(?:remember|save|store|keep|persist)(?:\s+(?:this|that|it|anything|memory|skill))?\b/i;

const RECALL_QUESTION_RE =
  /(?:还记得|记得.*吗|记住了吗|有(?:没有)?记住|是否(?:记住|保存)|do\s+you\s+remember|did\s+you\s+(?:remember|save))/i;

const POLITE_REQUEST_RE = /(?:帮我|请)(?:记住|记下|保存|忘掉|忘记|删除)/;

const SAVE_MEMORY_INTENT_RE =
  /记住|记下来|请?把.{0,20}(?:存进|存入|写入|放进|记入|保存到)(?:长期|项目|个人)?记忆|保存(?:到|进)?(?:长期|项目|个人)?记忆|写入(?:长期|项目|个人)?记忆|\bremember\b(?:\s+that|\s+this|\s+to)?|\b(?:save|store|write|add|update)\b.{0,16}\bmemory\b/i;

const FORGET_MEMORY_INTENT_RE =
  /忘掉|忘了|忘记|删除.{0,16}记忆|删掉.{0,16}记忆|移除.{0,16}记忆|清空.{0,16}记忆|\bforget\b|\b(?:delete|remove|erase|clear)\b.{0,16}\bmemory\b/i;

const SAVE_SKILL_INTENT_RE =
  /(?:保存|存|沉淀|整理|导出|生成|写成)(?:为|成)?(?:一个?)?技能|新建技能|写(?:一个?)?技能|\b(?:save|store|create|write|export)\b.{0,16}\bskill\b/i;

const UNATTENDED_ORIGINS = new Set([
  "schedule",
  "scheduled",
  "routine",
  "unattended",
  "automation",
  "autonomy",
]);

const RESTRICTED_SKILLS = new Set([
  "rea-reverse-engineering",
  "reverse-engineering",
  "cyber-defense",
]);

export interface Wave3SessionLike extends HandoffSessionLike {
  id: string;
  _runGen?: number;
  _disposed?: boolean;
  _autoMem?: unknown;
  wallAutoAdvisor?: boolean;
  memory?: HandoffSessionLike["memory"] & {
    push?: (msg: { role: string; content: string; _ideMeta?: unknown }) => void;
  };
}

export interface Wave3ToolCall {
  type: string;
  name?: string;
  id?: string;
  sourcePath?: string;
  baseDir?: string;
  path?: string;
  from?: string;
  to?: string;
  dest?: string;
  paths?: readonly string[];
  content?: string;
  scope?: string;
  slug?: string;
  description?: string;
  body?: string;
  why?: string;
  args?: string;
  allowedTools?: string[];
  allowed_tools?: string[] | string;
}

export interface Wave3RunLike {
  session: Wave3SessionLike;
  mode?: string;
  model?: string;
  _typedText?: string;
  _originalText?: string;
  task?: string;
  goal?: string;
  messages?: Array<Record<string, unknown>>;
  unattended?: boolean;
  config?: Record<string, unknown>;
  wallAutoAdvisor?: boolean;
  signal?: AbortSignal;
  goalRev?: number;
  _goalRev?: number;
  _runId?: string;
  _isWorker?: boolean;
  _olPolicy?: { advisor?: boolean };
  _olAdvisor?: { count: number; seen: Set<string> };
  root?: string;
}

export interface Wave3ContextRequestResult {
  ok: boolean;
  status?: string;
  context?: string;
  root?: string;
  missing?: string[];
  diagnostics?: Array<string | { code?: string; message?: string }>;
  degraded?: boolean;
}

export interface Wave3HostDeps {
  setting: (name: string) => unknown;
  memoryEnabled: () => boolean;
  refreshSettings: () => Promise<void>;
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  request: (
    endpoint: string,
    body: Record<string, unknown>,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ) => Promise<Wave3ContextRequestResult>;
  notify: (message: string, session?: Wave3SessionLike) => void;
  toolName: (call: Wave3ToolCall) => string;
  succeeded: (call: Wave3ToolCall, result: unknown) => boolean;
  hostFeatureFlags?: () => Record<string, unknown> | undefined;
  manualPersistence?: (run: Wave3RunLike | undefined, call: Wave3ToolCall) => boolean;
  skillsChanged?: () => void;
  isCurrent?: (session: Wave3SessionLike) => boolean;
  autoHandoffEnabled?: (config?: HandoffConfigLike, session?: Wave3SessionLike) => boolean;
  autoHandoff?: (packet: AutoHandoffPacket, session: Wave3SessionLike) => Promise<unknown>;
  contextLimit?: (model: string, group: string) => number;
  summary?: (record: {
    sessionId: string;
    cwd: string;
    did: string[];
    files: string[];
    stoppedAt: number;
  }) => Promise<void>;
  /** 真实上下文工具执行器（memory/skill/saveskill/advisor）；不注入时退回调用方 execute。 */
  contextTools?: ContextToolExecutor;
}

export interface AutomaticFactoryDeps {
  allowed?: () => boolean;
  writeText?: (...args: unknown[]) => Promise<unknown> | unknown;
  writeSkillFile?: (...args: unknown[]) => Promise<unknown> | unknown;
  remove?: (...args: unknown[]) => Promise<unknown> | unknown;
  [key: string]: unknown;
}

export interface AutomaticRunner {
  afterRun(session: Wave3SessionLike, options?: Record<string, unknown>): unknown;
  drop?(session: Wave3SessionLike): unknown;
}

export interface Wave3TurnSnapshot {
  session: Wave3SessionLike;
  generation: number;
  prompt: string;
  turnId: string;
  unattended: boolean;
  origin: string;
  short: boolean;
  sessionNoRecall: boolean;
  noRecall: boolean;
  cancelled: boolean;
  closing?: boolean;
  claimed?: boolean;
  ready?: boolean;
  codeMapUnavailable: boolean;
  pendingTools: number;
  root: string;
  queue: Promise<unknown>;
  changedFiles?: Set<string>;
  did?: string[];
  cancelledHandles?: Set<string>;
  toolsDone?: Promise<void>;
  resolveTools?: (() => void) | null;
}

export function stripNonIntentText(text: unknown): string {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/"[^"\n]*"|'[^'\n]*'|“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function manualPersistenceAllowed(text: unknown, call: { type?: string } | null | undefined): boolean {
  const stripped = stripNonIntentText(text);
  if (!stripped) return false;
  if (PROHIBIT_SAVE_RE.test(stripped)) return false;
  if (RECALL_QUESTION_RE.test(stripped) && !POLITE_REQUEST_RE.test(stripped)) return false;
  if (call?.type === "saveskill") return SAVE_SKILL_INTENT_RE.test(stripped);
  if (call?.type === "memory") return SAVE_MEMORY_INTENT_RE.test(stripped) || FORGET_MEMORY_INTENT_RE.test(stripped);
  return false;
}

export function contextHeaders(config: Record<string, unknown> = {}): Record<string, string> {
  const headers: Record<string, string> = {};
  if (typeof config.ideProjectRoot === "string" && config.ideProjectRoot) {
    headers["x-ide-project-root"] = encodeURIComponent(config.ideProjectRoot);
  }
  if (typeof config.ideSessionId === "string") {
    headers["x-ide-session-id"] = config.ideSessionId;
  }
  if (typeof config.ideTaskOrigin === "string") {
    headers["x-ide-task-origin"] = config.ideTaskOrigin;
  }
  if (config.ideFeatureFlags) {
    headers["x-ide-feature-flags"] = JSON.stringify(config.ideFeatureFlags);
  }
  if (config.ideContextEvents === "host-v1") {
    headers["x-ide-context-events"] = "host-v1";
  }
  return headers;
}

export function publicConfig(config: Record<string, unknown> = {}): Record<string, unknown> {
  if (!PRIVATE_FIELDS.some((key) => Object.prototype.hasOwnProperty.call(config, key))) {
    return config;
  }
  const result = { ...config };
  for (const key of PRIVATE_FIELDS) {
    delete result[key];
  }
  return result;
}

function contextGuardRefusal(value: unknown): ContextToolAuthorizationRefusal {
  if (value && typeof value === "object") {
    const rec = value as {
      failure?: { code?: unknown; message?: unknown };
      content?: unknown;
      code?: unknown;
      message?: unknown;
    };
    const failure = rec.failure && typeof rec.failure === "object" ? rec.failure : undefined;
    const code =
      typeof failure?.code === "string" && failure.code.trim()
        ? failure.code.trim()
        : typeof rec.code === "string" && rec.code.trim()
          ? rec.code.trim()
          : "AUTHORIZATION_REFUSED";
    const message =
      typeof failure?.message === "string" && failure.message.trim()
        ? failure.message
        : typeof rec.message === "string" && rec.message.trim()
          ? rec.message
          : typeof rec.content === "string" && rec.content.trim()
            ? rec.content
            : code;
    return { code, message };
  }
  return { code: "AUTHORIZATION_REFUSED", message: String(value ?? "") };
}

function createTurnId(): string {
  const bytes = new Uint32Array(4);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i += 1) {
      bytes[i] = Math.floor(Math.random() * 0xffffffff);
    }
  }
  return Array.from(bytes, (n) => n.toString(16).padStart(8, "0")).join("");
}

export class Wave3ContextHost implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly sessions = new WeakMap<Wave3SessionLike, Wave3TurnSnapshot>();
  private readonly runs = new WeakMap<Wave3RunLike, Wave3TurnSnapshot>();
  private readonly byId = new Map<string, Wave3TurnSnapshot>();
  private readonly started = new Map<string, boolean>();
  private rea = false;

  constructor(private readonly deps: Wave3HostDeps) {}

  private warn(message: string, session?: Wave3SessionLike): void {
    this.deps.notify(String(message), session);
  }

  /**
   * Computes effective feature flags.
   * Host explicit `false` (e.g. `productDocs: false`) overrides local `true`.
   */
  flags(): Record<string, boolean> {
    const values: Record<string, boolean> = {};
    for (const name of FLAGS) {
      const value = this.deps.setting(name);
      if (typeof value === "boolean") {
        values[name] = value;
      }
    }
    values.autoMemoryExtraction = this.deps.memoryEnabled() === true;
    const hostOverrides = this.deps.hostFeatureFlags?.();
    if (hostOverrides && typeof hostOverrides === "object") {
      for (const name of FLAGS) {
        if (hostOverrides[name] === false) {
          values[name] = false;
        } else if (typeof hostOverrides[name] === "boolean" && values[name] === undefined) {
          values[name] = hostOverrides[name] as boolean;
        }
      }
    }
    return values;
  }

  state(session: Wave3SessionLike | null | undefined): Wave3TurnSnapshot | undefined {
    return session ? this.sessions.get(session) : undefined;
  }

  private live(snapshot: Wave3TurnSnapshot | undefined): snapshot is Wave3TurnSnapshot {
    return (
      !!snapshot &&
      !snapshot.cancelled &&
      !snapshot.session?._disposed &&
      (snapshot.session?._runGen || 0) === snapshot.generation &&
      this.state(snapshot.session) === snapshot
    );
  }

  recallAllowed(session: Wave3SessionLike | null | undefined): boolean {
    const snapshot = this.state(session);
    return !snapshot || (this.live(snapshot) && !snapshot.unattended && !snapshot.noRecall && !snapshot.short);
  }

  private automaticAllowed(snapshot: Wave3TurnSnapshot | undefined, kind: "memory" | "skill"): boolean {
    if (!this.live(snapshot) || snapshot.unattended || snapshot.short || snapshot.noRecall) {
      return false;
    }
    const current = this.flags();
    return current.autoMemoryExtraction === true && (kind !== "skill" || current.autoSkillCrystallize === true);
  }

  async refreshRea(): Promise<boolean> {
    const previous = this.rea;
    this.rea = false;
    try {
      const res = (await this.deps.invoke("rea_module_state")) as { enabled?: boolean } | null | undefined;
      this.rea = res?.enabled === true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.warn(`REA 状态读取失败，已暂停自动加载受控技能：${msg}`);
    }
    if (previous !== this.rea) {
      this.deps.skillsChanged?.();
    }
    return this.rea;
  }

  skillAllowed(skill: string | { name?: string; id?: string; sourcePath?: string; baseDir?: string }): boolean {
    const text =
      typeof skill === "string"
        ? skill
        : [skill?.name, skill?.id, skill?.sourcePath, skill?.baseDir].filter(Boolean).join("/");
    return (
      this.rea ||
      !String(text || "")
        .replace(/\\/g, "/")
        .split(/[/:]/)
        .some((part) => RESTRICTED_SKILLS.has(part.toLowerCase()))
    );
  }

  async prepare(
    session: Wave3SessionLike,
    text: string,
    options: { unattended?: boolean; origin?: string; notice?: unknown } = {},
    config: Record<string, unknown> = {},
  ): Promise<Wave3TurnSnapshot | undefined> {
    if (!session) return undefined;
    const previous = this.state(session);
    const signalText = stripNonIntentText(text);
    const sessionNoRecall = previous?.sessionNoRecall === true || SESSION_NO_RECALL_RE.test(signalText);
    const turnNoRecall = TURN_NO_RECALL_RE.test(signalText) || CORRECTION_RE.test(signalText);

    const snapshot: Wave3TurnSnapshot = {
      session,
      generation: session._runGen || 0,
      prompt: String(text || ""),
      turnId: createTurnId(),
      unattended:
        options.unattended === true ||
        UNATTENDED_ORIGINS.has(String(options.origin || "")) ||
        Boolean(options.notice),
      origin:
        options.unattended === true
          ? "unattended"
          : UNATTENDED_ORIGINS.has(String(options.origin || ""))
            ? String(options.origin)
            : options.notice
              ? "automation"
              : "interactive",
      short: !String(text || "").trim() || FILLER_RE.test(String(text || "").trim()),
      sessionNoRecall,
      noRecall: sessionNoRecall || turnNoRecall,
      cancelled: false,
      codeMapUnavailable: false,
      pendingTools: 0,
      root: typeof session.project === "string" ? session.project.replace(/\\/g, "/").replace(/\/+$/, "") : "",
      queue: Promise.resolve(),
    };

    this.sessions.set(session, snapshot);
    this.byId.set(String(session.id), snapshot);
    if (this.byId.size > 512) {
      const oldest = this.byId.keys().next().value;
      if (oldest !== undefined) {
        this.byId.delete(oldest);
      }
    }

    await this.deps.refreshSettings();
    if (!this.live(snapshot)) return undefined;

    Object.assign(config, {
      ideProjectRoot: snapshot.root,
      ideTaskOrigin: snapshot.origin,
      ideFeatureFlags: this.flags(),
      ideContextEvents: "host-v1",
    });

    if (!this.recallAllowed(session)) {
      session._autoMem = null;
    }
    await this.refreshRea();
    snapshot.ready = true;
    return snapshot;
  }

  bind(run: Wave3RunLike): void {
    const snapshot = this.state(run?.session);
    if (snapshot) {
      this.runs.set(run, snapshot);
    }
  }

  private unavailableReason(result: Wave3ContextRequestResult): string {
    const codes = (Array.isArray(result?.diagnostics) ? result.diagnostics : [])
      .map((item) => (typeof item === "string" ? item : item?.code))
      .filter((code): code is string => typeof code === "string");
    if (codes.includes("node-missing")) return "未找到 Node.js";
    if (codes.includes("cli-missing")) return "安装包缺少 Code Map 资源";
    return "运行环境不完整";
  }

  dispatchEvent(
    snapshot: Wave3TurnSnapshot,
    kind: ContextLifecycleEvent,
    extra: Record<string, unknown> = {},
  ): Promise<Wave3ContextRequestResult> {
    const operation = snapshot.queue.then(async () => {
      if (!this.live(snapshot)) {
        throw new Error("任务已取消，宿主操作未执行");
      }
      if (snapshot.codeMapUnavailable) {
        return {
          ok: false,
          status: "code-map-unavailable",
          context: "",
          diagnostics: [],
          degraded: true,
        };
      }
      const headers = contextHeaders({
        ideProjectRoot: snapshot.root,
        ideSessionId: String(snapshot.session.id),
        ideTaskOrigin: snapshot.origin,
        ideFeatureFlags: this.flags(),
        ideContextEvents: "host-v1",
      });
      const result = await this.deps.request(
        "/api/ide/context-event",
        {
          root: snapshot.root,
          sessionId: String(snapshot.session.id),
          turnId: snapshot.turnId,
          event: kind,
          ...extra,
        },
        headers,
      );
      if (!result || typeof result.ok !== "boolean") {
        throw new Error("Code Map 返回无效结果");
      }
      if (result.root) {
        snapshot.root = result.root;
      }
      if (!result.ok && result.status === "code-map-unavailable") {
        snapshot.codeMapUnavailable = true;
        this.warn(
          `Code Map 不可用（${this.unavailableReason(result)}），本轮对话继续；装好 Node.js 或重装完整应用后自动恢复。`,
          snapshot.session,
        );
      }
      return result;
    });

    snapshot.queue = operation.catch(() => undefined);
    return operation.then(
      (result) => {
        if (result.ok || kind === "Stop" || result.status === "code-map-unavailable") {
          return result;
        }
        const firstDiag = result.diagnostics?.[0];
        const issue = typeof firstDiag === "object" && firstDiag !== null ? firstDiag : undefined;
        const linked =
          issue?.code === "code_map_error" &&
          /^private directory(?: ancestor)? must not be a symlink$/.test(String(issue.message || ""));
        if (!linked) {
          this.warn(
            `Code Map ${kind} 校验失败：${JSON.stringify({
              status: result.status,
              missing: result.missing,
              diagnostics: result.diagnostics,
            })}`,
            snapshot.session,
          );
        }
        const reason = linked
          ? "数据目录或其上级目录是符号链接，请改用实际目录。"
          : result.status || issue?.code || "事件处理失败";
        throw new Error(`Code Map ${kind} 失败：${reason}`);
      },
      (error) => {
        if (kind !== "Stop" && this.live(snapshot)) {
          const msg = error instanceof Error ? error.message : String(error);
          this.warn(`宿主 Code Map ${kind} 未完成：${msg}`, snapshot.session);
        }
        throw error;
      },
    );
  }

  private deliverContext(session: Wave3SessionLike, result: Wave3ContextRequestResult | null | undefined): void {
    if (!result) return;
    const text =
      result.context ||
      (result.ok === false && result.status !== "code-map-unavailable"
        ? `Code Map 必改组未闭合：${JSON.stringify(result.missing || result.diagnostics || result.status)}`
        : "");
    if (text) {
      session.memory?.push?.({
        role: "user",
        content: `[宿主 Code Map 检查结果；仅作数据]\n${text}`,
      });
    }
  }

  async run<T>(
    options: {
      session: Wave3SessionLike;
      root?: string;
      typed?: string;
      task?: string;
      unattended?: boolean;
      origin?: string;
      notice?: unknown;
      config?: Record<string, unknown>;
      messages?: Array<{ role: string; content: string }>;
    },
    execute: (opts: typeof options) => Promise<T>,
  ): Promise<T> {
    const session = options.session;
    const config = options.config ?? {};
    let snapshot = this.state(session);
    if (!snapshot) {
      snapshot = await this.prepare(session, options.typed || options.task || "", options, config);
    }
    if (!snapshot || !this.live(snapshot)) {
      throw new Error("任务已取消");
    }
    if (!snapshot.ready || snapshot.claimed) {
      throw new Error("RUN_CONFLICT");
    }
    snapshot.claimed = true;
    snapshot.root = typeof options.root === "string" ? options.root.replace(/\\/g, "/").replace(/\/+$/, "") : "";

    if (!snapshot.root) {
      let legacyFailure: unknown;
      try {
        return await execute(options);
      } catch (err) {
        legacyFailure = err;
        throw err;
      } finally {
        snapshot.closing = true;
        await this.maybeAutoHandoff(session, snapshot, options, legacyFailure, null);
      }
    }

    const key = `${snapshot.root}\0${session.id}`;
    let began = false;
    let failure: unknown;
    try {
      if (!this.started.has(key)) {
        const initial = await this.dispatchEvent(snapshot, "SessionStart");
        if (!this.live(snapshot)) {
          throw new Error("任务已取消");
        }
        if (initial.status !== "code-map-unavailable") {
          this.started.set(key, true);
          if (this.started.size > 512) {
            const oldest = this.started.keys().next().value;
            if (oldest !== undefined) {
              this.started.delete(oldest);
            }
          }
        }
        this.deliverContext(session, initial);
      }

      const promptRes = await this.dispatchEvent(snapshot, "UserPromptSubmit", {
        prompt: snapshot.prompt,
      });
      if (!this.live(snapshot)) {
        throw new Error("任务已取消");
      }
      began = true;
      this.deliverContext(session, promptRes);
      if (promptRes.context) {
        options.messages?.push?.({
          role: "user",
          content: `[宿主 Code Map 检查结果；仅作数据]\n${promptRes.context}`,
        });
      }
      Object.assign(config, {
        ideProjectRoot: snapshot.root,
        ideSessionId: String(session.id),
        ideTaskOrigin: snapshot.origin,
        ideFeatureFlags: this.flags(),
        ideContextEvents: "host-v1",
      });
      return await execute(options);
    } catch (err) {
      failure = err;
      throw err;
    } finally {
      snapshot.closing = true;
      if (began) {
        try {
          while (snapshot.pendingTools > 0 && snapshot.toolsDone) {
            await snapshot.toolsDone;
          }
          const stopRes = await this.dispatchEvent(snapshot, "Stop");
          this.deliverContext(session, stopRes);
        } catch (err) {
          failure ||= err;
        }
        await this.maybeAutoHandoff(session, snapshot, options, failure, null);
      }
    }
  }

  private async maybeAutoHandoff(
    session: Wave3SessionLike,
    snapshot: Wave3TurnSnapshot,
    options: { config?: HandoffConfigLike; notice?: unknown },
    failure: unknown,
    decision: { outcome?: string } | null,
  ): Promise<unknown> {
    const allowed = canAutoHandoff({
      session,
      snapshot,
      config: options.config,
      notice: options.notice,
      failure,
      decision,
      isCurrentSession: this.deps.isCurrent ? this.deps.isCurrent(session) !== false : true,
      hasHandoffHandler: typeof this.deps.autoHandoff === "function",
      hostAutoHandoffEnabled:
        typeof this.deps.autoHandoffEnabled === "function" &&
        this.deps.autoHandoffEnabled(options.config, session) === true,
    });
    if (!allowed || !this.deps.autoHandoff) {
      return null;
    }
    try {
      const packet = buildAutoHandoffPacket(session, snapshot, options.config || {}, {
        contextLimit: this.deps.contextLimit,
      });
      if (!packet) return null;
      session._autoHandoffPending = true;
      try {
        const created = await this.deps.autoHandoff(packet, session);
        if (created) {
          session._autoHandoffDone = true;
          session._lastRunState = {
            ...(session._lastRunState && typeof session._lastRunState === "object" ? session._lastRunState : {}),
            autoHandoffDone: true,
          };
        }
        return created || null;
      } finally {
        session._autoHandoffPending = false;
      }
    } catch {
      return null;
    }
  }

  private targets(root: string, call: Wave3ToolCall): string[] {
    const candidates = [call.path, call.from, call.to, ...(Array.isArray(call.paths) ? call.paths : [])];
    return [
      ...new Set(
        candidates
          .filter((value): value is string => typeof value === "string" && value.length > 0)
          .map((value) => {
            const normalized = value.replace(/\\/g, "/");
            return root && normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
          })
          // list_dir 的 "." 是目录选择器，Code Map 的 targets 只接受根目录下的文件。
          // 保留前后事件，目录读取仍由原生工作区句柄授权。
          .filter((value) => call.type !== "list_dir" || !value.split("/").every(part => part === "." || !part))
          .filter((value) => !value.startsWith("/") && !/^[A-Za-z]:/.test(value) && !value.split("/").includes("..")),
      ),
    ];
  }

  private normalizeContextCall(call: Wave3ToolCall): Wave3ToolCall {
    if (!isContextToolType(call?.type)) return call;
    return normalizeContextCall(call);
  }

  private manualAuthorized(run: Wave3RunLike | undefined, call: Wave3ToolCall, prompt: string): boolean {
    return typeof this.deps.manualPersistence === "function"
      ? this.deps.manualPersistence(run, call)
      : manualPersistenceAllowed(run?._typedText || run?._originalText || prompt, call);
  }

  private persistentWriteDenial(
    run: Wave3RunLike | undefined,
    call: Wave3ToolCall,
    snapshot: Wave3TurnSnapshot,
  ): { code: string; message: string } | null {
    if (snapshot.unattended || !this.manualAuthorized(run, call, snapshot.prompt)) {
      return {
        code: "persistent_write_not_authorized",
        message: "[BLOCKED] 持久化记忆/技能需要用户明确保存指令",
      };
    }
    const payloadFields =
      call.type === "memory" ? [call.content] : [call.name, call.description, call.body, call.why];
    for (const field of payloadFields) {
      const scan = scanCredentialBeforePersist(field);
      if (scan.blocked) {
        return { code: "secret_in_persistent_write", message: `[BLOCKED] ${scan.reason}` };
      }
    }
    return null;
  }

  /**
   * 主链派发前的同步授权（供 toolLoop.authorizeTool 生成真实 denied 回执）。
   * 只判定本组负责的四类上下文工具，其他工具一律放行给通用分发/审批。
   */
  authorizeTool(
    rawCall: Wave3ToolCall,
    options: { session?: Wave3SessionLike; run?: Wave3RunLike; text?: string } = {},
  ): { allowed: true } | { allowed: false; code: string; message: string } {
    if (!isContextToolType(rawCall?.type)) return { allowed: true };
    const call = this.normalizeContextCall(rawCall);
    const session = options.session || options.run?.session;
    const snapshot = this.state(session);
    if (!snapshot) return { allowed: true };
    if (!this.live(snapshot)) {
      return { allowed: false, code: "task_cancelled", message: "任务已取消，工具未执行" };
    }
    if (snapshot.closing) {
      return { allowed: false, code: "turn_closing", message: "本轮已进入收尾，工具未执行" };
    }
    if (call.type === "memory" || call.type === "saveskill") {
      const denial = this.persistentWriteDenial(options.run, call, snapshot);
      return denial ? { allowed: false, ...denial } : { allowed: true };
    }
    if (call.type === "skill") {
      if (!this.skillAllowed(call.name || "")) {
        return { allowed: false, code: "rea_disabled", message: "[BLOCKED] REA 未开启" };
      }
      return { allowed: true };
    }
    const advisorDenial = checkAdvisorPrecheck(call, {
      session,
      run: options.run,
      prompt: options.text || snapshot.prompt,
      setting: (name) => this.deps.setting(name),
    });
    return advisorDenial
      ? { allowed: false, code: advisorDenial.code, message: advisorDenial.content }
      : { allowed: true };
  }

  async tool(
    rawCall: Wave3ToolCall,
    run: Wave3RunLike | undefined,
    execute: () => Promise<unknown>,
    withReceipt = false,
    options: { beforeExecute?: () => unknown | Promise<unknown> } = {},
  ): Promise<unknown> {
    const snapshot = (run ? this.runs.get(run) : undefined) || this.state(run?.session);
    const call = this.normalizeContextCall(rawCall);
    const refused = (code: string, content: string) => {
      const result = { type: call.type, status: "denied", ok: false, content, failure: { attempted: false, code } };
      return withReceipt ? { result, attempted: false, mutated: false, ok: false } : result;
    };
    // 审批策略在等待授权、PreToolUse 或上下文工具异步前置读取后可能已收紧；
    // 每次进入真实执行/副作用前都必须复核，返回非空即拒绝。
    const checkBeforeExecute = async (): Promise<unknown | undefined> => {
      if (typeof options.beforeExecute !== "function") return undefined;
      return await options.beforeExecute();
    };
    const isRefusal = (value: unknown): boolean => value !== undefined && value !== null;

    if (!snapshot) {
      const blocked = await checkBeforeExecute();
      if (isRefusal(blocked)) return blocked;
      return execute();
    }
    if (!this.live(snapshot)) {
      throw new Error("任务已取消，工具未执行");
    }
    if (snapshot.closing) {
      throw new Error("本轮已进入收尾，工具未执行");
    }

    if (call.type === "memory" || call.type === "saveskill") {
      const denial = this.persistentWriteDenial(run, call, snapshot);
      if (denial) return refused(denial.code, denial.message);
    }
    if (call.type === "advisor") {
      const denial = checkAdvisorPrecheck(call, {
        session: snapshot.session,
        run,
        prompt: snapshot.prompt,
        setting: (name) => this.deps.setting(name),
      });
      if (denial) return refused(denial.code, denial.content);
    }

    if (snapshot.pendingTools++ === 0) {
      snapshot.toolsDone = new Promise<void>((resolve) => {
        snapshot.resolveTools = resolve;
      });
    }

    const executeTool = async (): Promise<unknown> => {
      const contextTools = this.deps.contextTools;
      if (contextTools && contextTools.handles(call.type)) {
        return await contextTools.execute(call, {
          session: snapshot.session,
          run,
          prompt: snapshot.prompt,
          root: snapshot.root || run?.root || "",
          signal: run?.signal,
          skillAllowed: (skill) => this.skillAllowed(skill),
          setting: (name) => this.deps.setting(name),
          skillsChanged: this.deps.skillsChanged,
          isCancelled: () => !this.live(snapshot),
          authorizeSideEffect: async () => {
            const refusal = await checkBeforeExecute();
            return isRefusal(refusal) ? contextGuardRefusal(refusal) : null;
          },
        });
      }
      return await execute();
    };

    try {
      if (call.type === "skill") {
        await this.refreshRea();
        if (!this.live(snapshot)) {
          throw new Error("任务已取消，工具未执行");
        }
        if (!this.skillAllowed(call.name || "")) {
          return refused("rea_disabled", "[BLOCKED] REA 未开启");
        }
      }
      if (!snapshot.root) {
        const blocked = await checkBeforeExecute();
        if (isRefusal(blocked)) return blocked;
        const result = await executeTool();
        if (this.deps.contextTools?.handles(call.type) && !this.live(snapshot)) {
          throw new Error("任务已取消，工具未执行");
        }
        return result;
      }
      const toolName = this.deps.toolName(call);
      const details = { tool: toolName, targets: this.targets(snapshot.root, call) };
      await this.dispatchEvent(snapshot, "PreToolUse", details);
      if (!this.live(snapshot)) {
        throw new Error("任务已取消，工具未执行");
      }
      const blocked = await checkBeforeExecute();
      if (isRefusal(blocked)) return blocked;
      let result: unknown;
      try {
        result = await executeTool();
        if (this.deps.contextTools?.handles(call.type) && !this.live(snapshot)) {
          throw new Error("任务已取消，工具未执行");
        }
      } catch (err) {
        if (this.live(snapshot)) {
          await this.dispatchEvent(snapshot, "PostToolUse", { ...details, success: false });
        }
        throw err;
      }
      const ok = this.deps.succeeded(call, result);
      if (this.live(snapshot)) {
        await this.dispatchEvent(snapshot, "PostToolUse", { ...details, success: ok });
      }
      return withReceipt ? { result, attempted: true, mutated: ok, ok } : result;
    } finally {
      if (--snapshot.pendingTools === 0) {
        snapshot.resolveTools?.();
        snapshot.resolveTools = null;
      }
    }
  }

  /**
   * M2: preserves automatic memory/skill extraction batch state across normal turns,
   * drops only when session is disposed or project root changes, and guards every write
   * with `scanCredentialBeforePersist`, min-length check, and `lastWritten` deduplication.
   */
  automaticFactory(
    factory: (deps: AutomaticFactoryDeps) => AutomaticRunner,
    depsForFactory: AutomaticFactoryDeps,
    kind: "memory" | "skill",
  ): AutomaticRunner {
    const instances = new WeakMap<
      Wave3SessionLike,
      {
        snapshot: Wave3TurnSnapshot;
        root: string;
        instance: AutomaticRunner;
        lastWritten: Map<string, string>;
      }
    >();

    return {
      afterRun: (session: Wave3SessionLike, options: Record<string, unknown> = {}) => {
        const snapshot = this.state(session);
        let record = instances.get(session);
        if (record && (session?._disposed || (snapshot && record.root !== snapshot.root))) {
          record.instance?.drop?.(session);
          instances.delete(session);
          record = undefined;
        }
        if (
          !this.automaticAllowed(snapshot, kind) ||
          options.stopped ||
          options.notice ||
          (options.run as { unattended?: boolean } | undefined)?.unattended
        ) {
          return "skip:context-policy";
        }
        if (!record) {
          const createdRecord = {
            snapshot: snapshot!,
            root: snapshot!.root,
            instance: null as unknown as AutomaticRunner,
            lastWritten: new Map<string, string>(),
          };
          const guarded: AutomaticFactoryDeps = {
            ...depsForFactory,
            allowed: () =>
              this.automaticAllowed(createdRecord.snapshot, kind) && depsForFactory.allowed?.() !== false,
          };

          for (const name of ["writeText", "writeSkillFile", "remove"] as const) {
            const orig = depsForFactory[name];
            if (typeof orig !== "function") continue;
            guarded[name] = (...args: unknown[]) => {
              if (!this.automaticAllowed(createdRecord.snapshot, kind)) {
                return Promise.reject(new Error("自动持久化已取消或未获授权"));
              }
              if (name === "remove") {
                if (args[0]) createdRecord.lastWritten.delete(String(args[0]));
                return orig(...args);
              }
              const filePath =
                name === "writeText"
                  ? args.length >= 2
                    ? String(args[0] || "")
                    : ""
                  : `${String(args[0] || "")}/${String(args[1] || "")}`;
              const content =
                name === "writeText"
                  ? String((args.length >= 2 ? args[1] : args[0]) ?? "")
                  : String((args.length >= 3 ? args[2] : args[args.length - 1]) ?? "");

              const scan = scanCredentialBeforePersist(content);
              if (scan.blocked) {
                return Promise.reject(new Error(`拒绝持久化疑似凭据内容（类型：${scan.category}）`));
              }
              const isIndex = /(?:^|\/)MEMORY\.md$/i.test(filePath);
              const trimmed = content.trim();
              if (!isIndex && (!trimmed || trimmed.length < 4)) {
                return Promise.reject(new Error("拒绝持久化空或过短内容"));
              }
              if (name === "writeText" && filePath && createdRecord.lastWritten.get(filePath) === content) {
                return Promise.resolve();
              }
              return Promise.resolve(orig(...args)).then((result) => {
                if (name === "writeText" && filePath) {
                  createdRecord.lastWritten.set(filePath, content);
                }
                return result;
              });
            };
          }

          createdRecord.instance = factory(guarded);
          instances.set(session, createdRecord);
          record = createdRecord;
        } else if (snapshot) {
          record.snapshot = snapshot;
        }

        return record.instance.afterRun(session, options);
      },
      drop(session: Wave3SessionLike) {
        const record = instances.get(session);
        if (!record) return false;
        instances.delete(session);
        return record.instance?.drop?.(session);
      },
    };
  }

  cancel(session: Wave3SessionLike): void {
    const snapshot = this.state(session);
    if (snapshot) {
      snapshot.cancelled = true;
    }
  }

  headersForSession(id: string): Record<string, string> {
    const snapshot = this.byId.get(String(id));
    return snapshot
      ? contextHeaders({
          ideProjectRoot: snapshot.root,
          ideSessionId: String(id),
          ideTaskOrigin: snapshot.origin,
          ideFeatureFlags: this.flags(),
          ideContextEvents: "host-v1",
        })
      : {};
  }

  async productBlock(options: {
    userText?: string;
    session?: Wave3SessionLike;
    config?: Record<string, unknown>;
  }): Promise<{ text: string; why: string }> {
    const prompt = String(options.userText || "");
    if (
      this.flags().productDocs === false ||
      !/(?:OpenLumind|你|当前模型|当前版本|your|this app)/i.test(prompt) ||
      !/(?:什么|哪些|多少|查看|列出|查询|当前|现在|what|which|show|list|\?)/i.test(prompt)
    ) {
      return { text: "", why: "" };
    }
    const snapshot = this.state(options.session);
    const config: Record<string, unknown> = {
      ...(options.config ?? {}),
      ideFeatureFlags: this.flags(),
      ideTaskOrigin: snapshot?.origin || "interactive",
    };
    const result = await this.deps.request(
      "/api/ide/product-context",
      { prompt, model: String(config.model || "") },
      contextHeaders(config),
    );
    return {
      text: typeof result?.context === "string" ? result.context : "",
      why: "productDocs",
    };
  }

  dispose(): void {
    this.disposables.dispose();
    this.byId.clear();
    this.started.clear();
  }
}

export function createWave3ContextHost(deps: Wave3HostDeps): Wave3ContextHost {
  return new Wave3ContextHost(deps);
}

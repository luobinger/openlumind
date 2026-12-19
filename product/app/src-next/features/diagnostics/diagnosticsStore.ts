/**
 * 系统与运行诊断状态容器（纯 TS，脱离 React，兼容 `useSyncExternalStore` + `DisposableStore`）。
 *
 * 诚实性铁律：
 * - 全部状态来自真实 Rust IPC；任何失败、空值或 compat 占位返回均如实透出，严禁伪造“一切正常”；
 * - `local_crypto_key_lost` 与 `local_crypto_init_error` 异常必须显式暴露原始错误信息；
 * - 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`，严禁导入 `@/shared` 顶层 JSX 桶。
 */

import { ipc, type JsonObject, type JsonValue, type PermissionStatus } from "../../core/ipc";
import { DisposableStore, toDisposable } from "../../shared/disposable";

export type CheckSeverity = "ok" | "warning" | "error" | "unknown";

export interface DiagnosticsIpcPort {
  checkPermissions(): Promise<JsonValue>;
  permissionStatus?(): Promise<PermissionStatus>;
  checkErrors(): Promise<JsonValue>;
  checkCommandStatus(args?: { id?: string | null }): Promise<JsonValue>;
  readLogTail(args: {
    path: string;
    lines?: number | null;
    maxBytes?: number | null;
  }): Promise<string>;
  localPortInUse(args: { port: number }): Promise<boolean>;
  localCryptoKeyLost(): Promise<boolean>;
  localCryptoInitError(): Promise<string | null>;
}

export interface CryptoHealthState {
  checked: boolean;
  keyLost: boolean | null;
  initError: string | null;
  probeError: string | null;
  severity: CheckSeverity;
}

export interface MacOsPermissionDetail {
  accessibility: boolean;
  screenRecording: boolean;
  appleEvents: boolean;
  identityPinnedToBuild: boolean;
  advice: string;
  settingsUrl: string;
}

export interface PermissionsDiagState {
  checked: boolean;
  granted: readonly string[];
  rawCompat: JsonValue | null;
  compatIsLocalStub: boolean;
  macosStatus: MacOsPermissionDetail | null;
  rawMacosStatus: PermissionStatus | null;
  error: string | null;
  severity: CheckSeverity;
}

export interface ErrorsDiagState {
  checked: boolean;
  errors: readonly JsonValue[];
  raw: JsonValue | null;
  isLocalStub: boolean;
  error: string | null;
  severity: CheckSeverity;
}

export interface CommandStatusDiagState {
  id: string;
  raw: JsonValue | null;
  status: string;
  isLocalStub: boolean;
  error: string | null;
}

export interface PortProbeResult {
  port: number;
  inUse: boolean | null;
  error: string | null;
}

export interface LogTailState {
  path: string;
  lines: number;
  maxBytes: number;
  content: string;
  loadedAt: number | null;
  loading: boolean;
  error: string | null;
}

export interface DiagnosticsStoreState {
  running: boolean;
  lastCheckedAt: number | null;
  crypto: CryptoHealthState;
  permissions: PermissionsDiagState;
  errors: ErrorsDiagState;
  ports: readonly PortProbeResult[];
  probePorts: readonly number[];
  commandStatus: CommandStatusDiagState | null;
  logTail: LogTailState;
}

export interface RunDiagnosticsOptions {
  ports?: readonly number[];
  logPath?: string;
  logLines?: number;
  logMaxBytes?: number;
  commandId?: string;
}

export interface DiagnosticsStoreOptions {
  port?: DiagnosticsIpcPort;
  defaultPorts?: readonly number[];
  defaultLogPath?: string;
  defaultLogLines?: number;
  defaultLogMaxBytes?: number;
  now?: () => number;
}

export const DEFAULT_PROBE_PORTS: readonly number[] = [1420, 8765];
export const DEFAULT_LOG_LINES = 200;
export const DEFAULT_LOG_MAX_BYTES = 256 * 1024;
export const MIN_LOG_LINES = 1;
export const MAX_LOG_LINES = 2000;

function toErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function clampLogLines(lines: number): number {
  if (!Number.isFinite(lines)) {
    return DEFAULT_LOG_LINES;
  }
  return Math.max(MIN_LOG_LINES, Math.min(MAX_LOG_LINES, Math.trunc(lines)));
}

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function parseMacOsPermissionDetail(raw: PermissionStatus | JsonValue | null): MacOsPermissionDetail | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.accessibility !== "boolean" ||
    typeof rec.screen_recording !== "boolean" ||
    typeof rec.apple_events !== "boolean"
  ) {
    return null;
  }
  return {
    accessibility: rec.accessibility,
    screenRecording: rec.screen_recording,
    appleEvents: rec.apple_events,
    identityPinnedToBuild: Boolean(rec.identity_pinned_to_build),
    advice: typeof rec.advice === "string" ? rec.advice : "",
    settingsUrl: typeof rec.settings_url === "string" ? rec.settings_url : "",
  };
}

/**
 * 推导加密钥匙状态严重级别。
 */
export function evaluateCryptoSeverity(
  keyLost: boolean | null,
  initError: string | null,
  probeError: string | null,
): CheckSeverity {
  if (keyLost === true || (initError !== null && initError.trim().length > 0)) {
    return "error";
  }
  if (probeError !== null) {
    return "warning";
  }
  if (keyLost === false && initError === null) {
    return "ok";
  }
  return "unknown";
}

/**
 * 创建真实对接 `core/ipc` 的默认诊断端口。
 */
export function createDefaultDiagnosticsIpcPort(): DiagnosticsIpcPort {
  return {
    checkPermissions: () => ipc.openlumindCompat.checkPermissions(),
    permissionStatus: () => ipc.permissions.permissionStatus(),
    checkErrors: () => ipc.openlumindCompat.checkErrors(),
    checkCommandStatus: (args) => ipc.openlumindCompat.checkCommandStatus(args),
    readLogTail: (args) => ipc.files.readLogTail(args),
    localPortInUse: (args) => ipc.files.localPortInUse(args),
    localCryptoKeyLost: () => ipc.localCrypto.keyLost(),
    localCryptoInitError: () => ipc.localCrypto.initError(),
  };
}

export class DiagnosticsStore {
  private readonly port: DiagnosticsIpcPort;
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;

  private state: DiagnosticsStoreState;

  constructor(options: DiagnosticsStoreOptions = {}) {
    this.port = options.port ?? createDefaultDiagnosticsIpcPort();
    this.now = options.now ?? (() => Date.now());
    const initialPorts = (options.defaultPorts ?? DEFAULT_PROBE_PORTS).filter(isValidPort);

    this.state = {
      running: false,
      lastCheckedAt: null,
      crypto: {
        checked: false,
        keyLost: null,
        initError: null,
        probeError: null,
        severity: "unknown",
      },
      permissions: {
        checked: false,
        granted: [],
        rawCompat: null,
        compatIsLocalStub: false,
        macosStatus: null,
        rawMacosStatus: null,
        error: null,
        severity: "unknown",
      },
      errors: {
        checked: false,
        errors: [],
        raw: null,
        isLocalStub: false,
        error: null,
        severity: "unknown",
      },
      ports: [],
      probePorts: initialPorts,
      commandStatus: null,
      logTail: {
        path: (options.defaultLogPath ?? "").trim(),
        lines: clampLogLines(options.defaultLogLines ?? DEFAULT_LOG_LINES),
        maxBytes: options.defaultLogMaxBytes ?? DEFAULT_LOG_MAX_BYTES,
        content: "",
        loadedAt: null,
        loading: false,
        error: null,
      },
    };

    this.disposables.add(
      toDisposable(() => {
        this.listeners.clear();
      }),
    );
  }

  getSnapshot = (): DiagnosticsStoreState => {
    return this.state;
  };

  subscribe = (listener: () => void): (() => void) => {
    if (this.disposables.isDisposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(patch: Partial<DiagnosticsStoreState>): void {
    if (this.disposables.isDisposed) {
      return;
    }
    this.state = {
      ...this.state,
      ...patch,
    };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  setLogPath(path: string): void {
    this.setState({
      logTail: {
        ...this.state.logTail,
        path,
      },
    });
  }

  setLogLines(lines: number): void {
    this.setState({
      logTail: {
        ...this.state.logTail,
        lines: clampLogLines(lines),
      },
    });
  }

  setProbePorts(ports: readonly number[]): void {
    const valid = Array.from(new Set(ports.filter(isValidPort)));
    this.setState({ probePorts: valid });
  }

  /**
   * 仅检查本地加密钥匙丢失与初始化异常（`local_crypto_key_lost` / `local_crypto_init_error`）。
   */
  async checkCryptoHealth(): Promise<CryptoHealthState> {
    const [keyLostRes, initErrorRes] = await Promise.allSettled([
      this.port.localCryptoKeyLost(),
      this.port.localCryptoInitError(),
    ]);

    const errors: string[] = [];
    let keyLost: boolean | null = null;
    let initError: string | null = null;

    if (keyLostRes.status === "fulfilled") {
      keyLost = Boolean(keyLostRes.value);
    } else {
      errors.push(`local_crypto_key_lost: ${toErrorMessage(keyLostRes.reason)}`);
    }

    if (initErrorRes.status === "fulfilled") {
      initError =
        typeof initErrorRes.value === "string" && initErrorRes.value.length > 0
          ? initErrorRes.value
          : null;
    } else {
      errors.push(`local_crypto_init_error: ${toErrorMessage(initErrorRes.reason)}`);
    }

    const probeError = errors.length > 0 ? errors.join("; ") : null;
    const crypto: CryptoHealthState = {
      checked: true,
      keyLost,
      initError,
      probeError,
      severity: evaluateCryptoSeverity(keyLost, initError, probeError),
    };
    this.setState({ crypto });
    return crypto;
  }

  /**
   * 检查系统权限状态（同时调用 `check_permissions` 与真实 TCC `permission_status` 若可用）。
   */
  async checkPermissionsStatus(): Promise<PermissionsDiagState> {
    const [compatRes, macosRes] = await Promise.allSettled([
      this.port.checkPermissions(),
      this.port.permissionStatus ? this.port.permissionStatus() : Promise.resolve(null),
    ]);

    const errors: string[] = [];
    let rawCompat: JsonValue | null = null;
    let granted: string[] = [];
    let compatIsLocalStub = false;

    if (compatRes.status === "fulfilled") {
      rawCompat = compatRes.value;
      if (isJsonObject(compatRes.value)) {
        if (Array.isArray(compatRes.value.granted)) {
          granted = compatRes.value.granted.filter((x): x is string => typeof x === "string");
        }
        compatIsLocalStub = compatRes.value.local === true && !("accessibility" in compatRes.value);
      }
    } else {
      errors.push(`check_permissions: ${toErrorMessage(compatRes.reason)}`);
    }

    let rawMacosStatus: PermissionStatus | null = null;
    let macosStatus: MacOsPermissionDetail | null = null;
    if (macosRes.status === "fulfilled" && macosRes.value !== null) {
      rawMacosStatus = macosRes.value;
      macosStatus = parseMacOsPermissionDetail(macosRes.value);
    } else if (macosRes.status === "rejected") {
      errors.push(`permission_status: ${toErrorMessage(macosRes.reason)}`);
    }

    let severity: CheckSeverity = "unknown";
    if (errors.length > 0 && !macosStatus) {
      severity = "error";
    } else if (macosStatus) {
      const allGranted =
        macosStatus.accessibility && macosStatus.screenRecording && macosStatus.appleEvents;
      severity = allGranted ? "ok" : "warning";
    } else if (compatIsLocalStub) {
      severity = "unknown";
    }

    const permissions: PermissionsDiagState = {
      checked: true,
      granted,
      rawCompat,
      compatIsLocalStub,
      macosStatus,
      rawMacosStatus,
      error: errors.length > 0 ? errors.join("; ") : null,
      severity,
    };
    this.setState({ permissions });
    return permissions;
  }

  /**
   * 调用 `check_errors` 读取项目错误状态（如后端返回 `local: true` 占位结构，诚实标记 `isLocalStub`）。
   */
  async checkProjectErrors(): Promise<ErrorsDiagState> {
    try {
      const raw = await this.port.checkErrors();
      const isObj = isJsonObject(raw);
      const errors = isObj && Array.isArray(raw.errors) ? raw.errors : [];
      const isLocalStub = isObj && raw.local === true;
      const severity: CheckSeverity =
        errors.length > 0 ? "error" : isLocalStub ? "unknown" : "ok";
      const state: ErrorsDiagState = {
        checked: true,
        errors,
        raw,
        isLocalStub,
        error: null,
        severity,
      };
      this.setState({ errors: state });
      return state;
    } catch (err) {
      const state: ErrorsDiagState = {
        checked: true,
        errors: [],
        raw: null,
        isLocalStub: false,
        error: toErrorMessage(err),
        severity: "error",
      };
      this.setState({ errors: state });
      return state;
    }
  }

  /**
   * 查询单个后台命令状态（`check_command_status`）。
   */
  async checkCommand(id?: string): Promise<CommandStatusDiagState> {
    const trimmed = (id ?? "").trim();
    try {
      const raw = await this.port.checkCommandStatus(trimmed ? { id: trimmed } : undefined);
      const isObj = isJsonObject(raw);
      const status = isObj && typeof raw.status === "string" ? raw.status : "unknown";
      const isLocalStub = isObj && raw.local === true;
      const result: CommandStatusDiagState = {
        id: trimmed,
        raw,
        status,
        isLocalStub,
        error: null,
      };
      this.setState({ commandStatus: result });
      return result;
    } catch (err) {
      const result: CommandStatusDiagState = {
        id: trimmed,
        raw: null,
        status: "error",
        isLocalStub: false,
        error: toErrorMessage(err),
      };
      this.setState({ commandStatus: result });
      return result;
    }
  }

  /**
   * 探测本地 TCP 端口占用状态（`local_port_in_use`）。
   */
  async probeLocalPorts(ports?: readonly number[]): Promise<readonly PortProbeResult[]> {
    const targets = Array.from(new Set((ports ?? this.state.probePorts).filter(isValidPort)));
    const settled = await Promise.allSettled(
      targets.map((port) => this.port.localPortInUse({ port })),
    );
    const results: PortProbeResult[] = targets.map((port, idx) => {
      const item = settled[idx]!;
      if (item.status === "fulfilled") {
        return { port, inUse: Boolean(item.value), error: null };
      }
      return { port, inUse: null, error: toErrorMessage(item.reason) };
    });
    this.setState({ ports: results, probePorts: targets });
    return results;
  }

  /**
   * 读取日志文件尾部（`read_log_tail`）。路径为空时直接返回错误状态，绝不返回伪造日志。
   */
  async refreshLogTail(overrides?: {
    path?: string;
    lines?: number;
    maxBytes?: number;
  }): Promise<LogTailState> {
    const targetPath = (overrides?.path ?? this.state.logTail.path).trim();
    const targetLines = clampLogLines(overrides?.lines ?? this.state.logTail.lines);
    const targetMaxBytes = overrides?.maxBytes ?? this.state.logTail.maxBytes;

    if (!targetPath) {
      const next: LogTailState = {
        ...this.state.logTail,
        path: "",
        lines: targetLines,
        maxBytes: targetMaxBytes,
        loading: false,
        error: "请先指定工作区内的日志文件路径（.log/.out/.err 或 debug*.txt）",
      };
      this.setState({ logTail: next });
      return next;
    }

    this.setState({
      logTail: {
        ...this.state.logTail,
        path: targetPath,
        lines: targetLines,
        maxBytes: targetMaxBytes,
        loading: true,
        error: null,
      },
    });

    try {
      const content = await this.port.readLogTail({
        path: targetPath,
        lines: targetLines,
        maxBytes: targetMaxBytes,
      });
      const next: LogTailState = {
        path: targetPath,
        lines: targetLines,
        maxBytes: targetMaxBytes,
        content,
        loadedAt: this.now(),
        loading: false,
        error: null,
      };
      this.setState({ logTail: next });
      return next;
    } catch (err) {
      const next: LogTailState = {
        path: targetPath,
        lines: targetLines,
        maxBytes: targetMaxBytes,
        content: "",
        loadedAt: null,
        loading: false,
        error: toErrorMessage(err),
      };
      this.setState({ logTail: next });
      return next;
    }
  }

  /**
   * 一键运行综合体检：加密钥匙、系统权限、项目错误、端口占用，以及（若已配置路径）日志尾。
   */
  async runAllDiagnostics(options: RunDiagnosticsOptions = {}): Promise<DiagnosticsStoreState> {
    this.setState({ running: true });
    try {
      const tasks: Promise<unknown>[] = [
        this.checkCryptoHealth(),
        this.checkPermissionsStatus(),
        this.checkProjectErrors(),
        this.probeLocalPorts(options.ports),
      ];
      if (options.commandId !== undefined) {
        tasks.push(this.checkCommand(options.commandId));
      }
      const logPath = (options.logPath ?? this.state.logTail.path).trim();
      if (logPath) {
        tasks.push(
          this.refreshLogTail({
            path: logPath,
            lines: options.logLines,
            maxBytes: options.logMaxBytes,
          }),
        );
      }
      await Promise.allSettled(tasks);
      this.setState({
        running: false,
        lastCheckedAt: this.now(),
      });
      return this.state;
    } catch {
      this.setState({
        running: false,
        lastCheckedAt: this.now(),
      });
      return this.state;
    }
  }

  dispose(): void {
    this.disposables.dispose();
  }
}

export function createDiagnosticsStore(options: DiagnosticsStoreOptions = {}): DiagnosticsStore {
  return new DiagnosticsStore(options);
}

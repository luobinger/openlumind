/**
 * MCP 服务管理状态存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `McpIpcPort` 依赖注入对接 `core/ipc` `mcp` 域。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type {
  JsonValue,
  McpChanges,
  McpDiscovery,
  McpPrompt,
  McpResource,
  McpTool,
  McpUserConfig,
} from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";
import {
  hasAnyMcpChange,
  mergeMcpChanges,
  parseEnvironmentManifest,
  parsePendingElicitation,
  parseToolPinReview,
  type McpElicitationAction,
  type McpEnvironmentEntry,
  type McpPendingElicitation,
  type McpToolPinEntry,
} from "./mcpLifecycle";

import {
  buildConnectArgs,
  normalizeMcpDraft,
  parseKeyValueLines,
  parseMcpUserConfig,
  serializeMcpUserConfig,
  validateMcpServerDraft,
  type McpServerConfig,
  type McpServerDraft,
  type McpTransportType,
} from "./mcpConfig";

export {
  buildConnectArgs,
  parseKeyValueLines,
  parseMcpUserConfig,
  serializeMcpUserConfig,
  validateMcpServerDraft,
  type McpServerConfig,
  type McpServerDraft,
  type McpTransportType,
};

export type McpConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface McpServerEntry {
  readonly config: McpServerConfig;
  readonly enabled: boolean;
  readonly state: McpConnectionState;
  readonly toolCount: number;
  readonly tools: readonly McpTool[];
  readonly resources: readonly McpResource[];
  readonly prompts: readonly McpPrompt[];
  readonly lastError: string | null;
  readonly serverLog: readonly string[];
  readonly busy: boolean;
  readonly awaitingAuth: boolean;
  readonly pendingChanges: McpChanges | null;
  readonly toolPins: readonly McpToolPinEntry[];
}

export interface McpStoreState {
  readonly configPath: string;
  readonly workspaceRoot: string;
  readonly servers: readonly McpServerEntry[];
  readonly disabled: readonly string[];
  readonly parseError: string | null;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly lastLoadedAt: number | null;
  readonly pendingAuth: readonly string[];
  readonly pendingElicitation: McpPendingElicitation | null;
  readonly frozenToolPins: readonly McpToolPinEntry[];
  readonly environmentManifest: readonly McpEnvironmentEntry[];
  readonly refreshingPending: boolean;
  readonly respondingElicitation: boolean;
  readonly approvingPinKey: string | null;
}

export interface McpIpcPort {
  userConfig(): Promise<McpUserConfig>;
  saveUserConfig(args: { text: string; force?: boolean | null }): Promise<string>;
  connect?(args: {
    name: string;
    root: string;
    command: string;
    args?: string[] | null;
    env?: Record<string, string> | null;
    cwd?: string | null;
    remote?: boolean | null;
  }): Promise<McpTool[]>;
  connectFull(args: {
    name: string;
    root: string;
    command: string;
    args?: string[] | null;
    env?: Record<string, string> | null;
    cwd?: string | null;
    remote?: boolean | null;
  }): Promise<McpDiscovery>;
  status(args: { name: string; root: string }): Promise<boolean>;
  disconnect(args: { name: string; root: string }): Promise<void>;
  cancel?(args: { name: string; root: string }): Promise<boolean>;
  takeChanges?(args: { name: string; root: string }): Promise<McpChanges>;
  rediscover(args: { name: string; root: string }): Promise<McpDiscovery>;
  serverLog?(args: { name: string; root: string }): Promise<string[]>;
  pendingAuth?(args: { name: string; root: string }): Promise<boolean>;
  pendingElicitation?(): Promise<JsonValue | null>;
  elicitRespond?(args: {
    token: string;
    action: string;
    content?: JsonValue | null;
  }): Promise<void>;
  environmentManifest?(args?: { env?: Record<string, string> | null }): Promise<JsonValue>;
  toolPinReview?(args: { root: string; server: string }): Promise<JsonValue>;
  toolPinApprove?(args: {
    root: string;
    server: string;
    tool: string;
    fingerprint: string;
  }): Promise<void>;
}

export function createDefaultMcpIpcPort(): McpIpcPort {
  return {
    userConfig: () => ipc.mcp.userConfig(),
    saveUserConfig: (args) => ipc.mcp.saveUserConfig(args),
    connect: (args) => ipc.mcp.connect(args),
    connectFull: (args) => ipc.mcp.connectFull(args),
    status: (args) => ipc.mcp.status(args),
    disconnect: (args) => ipc.mcp.disconnect(args),
    cancel: (args) => ipc.mcp.cancel(args),
    takeChanges: (args) => ipc.mcp.takeChanges(args),
    rediscover: (args) => ipc.mcp.rediscover(args),
    serverLog: (args) => ipc.mcp.serverLog(args),
    pendingAuth: (args) => ipc.mcp.pendingAuth(args),
    pendingElicitation: () => ipc.mcp.pendingElicitation(),
    elicitRespond: (args) => ipc.mcp.elicitRespond(args),
    environmentManifest: (args) => ipc.mcp.environmentManifest(args),
    toolPinReview: (args) => ipc.mcp.toolPinReview(args),
    toolPinApprove: (args) => ipc.mcp.toolPinApprove(args),
  };
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return String(error || "未知错误");
}

function createInitialState(workspaceRoot: string): McpStoreState {
  return {
    configPath: "",
    workspaceRoot,
    servers: [],
    disabled: [],
    parseError: null,
    loading: false,
    saving: false,
    error: null,
    notice: null,
    lastLoadedAt: null,
    pendingAuth: [],
    pendingElicitation: null,
    frozenToolPins: [],
    environmentManifest: [],
    refreshingPending: false,
    respondingElicitation: false,
    approvingPinKey: null,
  };
}

function collectPendingAuth(servers: readonly McpServerEntry[]): string[] {
  return servers.filter((s) => s.awaitingAuth).map((s) => s.config.name);
}

function collectFrozenToolPins(servers: readonly McpServerEntry[]): McpToolPinEntry[] {
  const out: McpToolPinEntry[] = [];
  for (const s of servers) {
    for (const pin of s.toolPins) {
      if (pin.frozen) {
        out.push(pin);
      }
    }
  }
  return out;
}

export class McpStore implements Disposable {
  private readonly port: McpIpcPort;
  private readonly listeners = new Set<() => void>();
  private readonly disposables = new DisposableStore();
  private state: McpStoreState;

  constructor(options: { port?: McpIpcPort; workspaceRoot?: string } = {}) {
    this.port = options.port ?? createDefaultMcpIpcPort();
    this.state = createInitialState(options.workspaceRoot ?? "");
    this.disposables.add({
      dispose: () => {
        this.listeners.clear();
      },
    });
  }

  dispose(): void {
    this.disposables.dispose();
  }

  readonly getSnapshot = (): McpStoreState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<McpStoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  private updateEntry(
    name: string,
    updater: (entry: McpServerEntry) => McpServerEntry,
  ): void {
    const next = this.state.servers.map((entry) =>
      entry.config.name === name ? updater(entry) : entry,
    );
    this.emit({ servers: next });
  }

  setWorkspaceRoot(root: string): void {
    const next = root.trim();
    if (next === this.state.workspaceRoot) {
      return;
    }
    this.emit({ workspaceRoot: next });
  }

  clearMessages(): void {
    this.emit({ error: null, notice: null });
  }

  async loadConfig(): Promise<void> {
    this.emit({ loading: true, error: null });
    try {
      const raw = await this.port.userConfig();
      const parsed = parseMcpUserConfig(raw);
      const prevByName = new Map(this.state.servers.map((e) => [e.config.name, e]));
      const disabledSet = new Set(parsed.disabled);

      const entries: McpServerEntry[] = parsed.servers.map((config) => {
        const prev = prevByName.get(config.name);
        return {
          config,
          enabled: !disabledSet.has(config.name),
          state: prev?.state ?? "idle",
          toolCount: prev?.toolCount ?? 0,
          tools: prev?.tools ?? [],
          resources: prev?.resources ?? [],
          prompts: prev?.prompts ?? [],
          lastError: prev?.lastError ?? null,
          serverLog: prev?.serverLog ?? [],
          busy: false,
          awaitingAuth: prev?.awaitingAuth ?? false,
          pendingChanges: prev?.pendingChanges ?? null,
          toolPins: prev?.toolPins ?? [],
        };
      });

      this.emit({
        configPath: typeof raw?.path === "string" ? raw.path : "",
        servers: entries,
        disabled: parsed.disabled,
        parseError: parsed.parseError,
        loading: false,
        lastLoadedAt: Date.now(),
        pendingAuth: collectPendingAuth(entries),
        frozenToolPins: collectFrozenToolPins(entries),
      });

      if (this.state.workspaceRoot) {
        await this.refreshStatuses();
      }
      await this.refreshPending();
    } catch (error) {
      this.emit({
        loading: false,
        error: `读取 MCP 配置失败：${toErrorMessage(error)}`,
      });
    }
  }

  async refreshStatuses(): Promise<void> {
    const root = this.state.workspaceRoot;
    if (!root) {
      return;
    }
    await Promise.all(
      this.state.servers.map(async (entry) => {
        if (!entry.enabled) {
          return;
        }
        try {
          const alive = await this.port.status({ name: entry.config.name, root });
          this.updateEntry(entry.config.name, (curr) => ({
            ...curr,
            state: alive
              ? "connected"
              : curr.state === "connected"
                ? "disconnected"
                : curr.state,
          }));
        } catch {
          // 状态探测失败不覆盖已有真实错误
        }
      }),
    );
  }

  private async persistConfig(
    configs: readonly McpServerConfig[],
    disabled: readonly string[],
    force = false,
  ): Promise<string | null> {
    if (this.state.parseError && !force) {
      this.emit({
        error:
          "磁盘上的 mcp.json 当前存在解析错误，已阻止覆盖保存以防止数据丢失。请先修复文件或确认强制覆盖。",
      });
      return null;
    }

    this.emit({ saving: true, error: null, notice: null });
    try {
      const text = serializeMcpUserConfig(configs, disabled);
      const savedPath = await this.port.saveUserConfig({
        text,
        force: force ? true : null,
      });
      this.emit({
        saving: false,
        configPath: savedPath || this.state.configPath,
        parseError: null,
        notice: "MCP 配置已保存。",
      });
      return savedPath;
    } catch (error) {
      this.emit({
        saving: false,
        error: `保存 MCP 配置失败：${toErrorMessage(error)}`,
      });
      return null;
    }
  }

  async upsertServer(
    draft: McpServerDraft,
    options: { previousName?: string; force?: boolean } = {},
  ): Promise<boolean> {
    const existingNames = this.state.servers.map((e) => e.config.name);
    const validationError = validateMcpServerDraft(
      draft,
      existingNames,
      options.previousName,
    );
    if (validationError) {
      this.emit({ error: validationError });
      return false;
    }

    const normalized = normalizeMcpDraft(draft);
    const targetName = options.previousName?.trim();
    let nextEntries: McpServerEntry[];
    let nextDisabled = [...this.state.disabled];

    if (targetName && this.state.servers.some((e) => e.config.name === targetName)) {
      const wasDisabled = nextDisabled.includes(targetName);
      if (targetName !== normalized.name && wasDisabled) {
        nextDisabled = nextDisabled.map((item) =>
          item === targetName ? normalized.name : item,
        );
      }
      nextEntries = this.state.servers.map((entry) =>
        entry.config.name === targetName
          ? {
              ...entry,
              config: normalized,
              state: "idle",
              toolCount: 0,
              tools: [],
              resources: [],
              prompts: [],
              lastError: null,
            }
          : entry,
      );
    } else {
      nextEntries = [
        ...this.state.servers,
        {
          config: normalized,
          enabled: true,
          state: "idle",
          toolCount: 0,
          tools: [],
          resources: [],
          prompts: [],
          lastError: null,
          serverLog: [],
          busy: false,
          awaitingAuth: false,
          pendingChanges: null,
          toolPins: [],
        },
      ];
    }

    nextEntries.sort((a, b) => a.config.name.localeCompare(b.config.name));

    const saved = await this.persistConfig(
      nextEntries.map((e) => e.config),
      nextDisabled,
      options.force,
    );
    if (!saved) {
      return false;
    }

    this.emit({
      servers: nextEntries,
      disabled: nextDisabled,
      notice: targetName ? `已更新 MCP 服务「${normalized.name}」。` : `已添加 MCP 服务「${normalized.name}」。`,
    });
    return true;
  }

  async removeServer(name: string, options: { force?: boolean } = {}): Promise<boolean> {
    const entry = this.state.servers.find((e) => e.config.name === name);
    if (!entry) {
      return false;
    }

    const nextEntries = this.state.servers.filter((e) => e.config.name !== name);
    const nextDisabled = this.state.disabled.filter((item) => item !== name);

    const saved = await this.persistConfig(
      nextEntries.map((e) => e.config),
      nextDisabled,
      options.force,
    );
    if (!saved) {
      return false;
    }

    if (entry.state === "connected" && this.state.workspaceRoot) {
      try {
        await this.port.disconnect({ name, root: this.state.workspaceRoot });
      } catch {
        // 忽略已断开会话的清理异常
      }
    }

    this.emit({
      servers: nextEntries,
      disabled: nextDisabled,
      pendingAuth: collectPendingAuth(nextEntries),
      frozenToolPins: collectFrozenToolPins(nextEntries),
      notice: `已删除 MCP 服务「${name}」。`,
    });
    return true;
  }

  async setServerEnabled(
    name: string,
    enabled: boolean,
    options: { force?: boolean } = {},
  ): Promise<boolean> {
    const entry = this.state.servers.find((e) => e.config.name === name);
    if (!entry) {
      return false;
    }

    const nextDisabledSet = new Set(this.state.disabled);
    if (enabled) {
      nextDisabledSet.delete(name);
    } else {
      nextDisabledSet.add(name);
    }
    const nextDisabled = Array.from(nextDisabledSet).sort((a, b) => a.localeCompare(b));

    const saved = await this.persistConfig(
      this.state.servers.map((e) => e.config),
      nextDisabled,
      options.force,
    );
    if (!saved) {
      return false;
    }

    if (!enabled && entry.state === "connected" && this.state.workspaceRoot) {
      try {
        await this.port.disconnect({ name, root: this.state.workspaceRoot });
      } catch {
        // 断开失败不回滚已持久化的禁用状态
      }
    }

    const nextEntries = this.state.servers.map((item) =>
      item.config.name === name
        ? {
            ...item,
            enabled,
            state: !enabled && item.state === "connected" ? "disconnected" : item.state,
            toolCount: !enabled ? 0 : item.toolCount,
            tools: !enabled ? [] : item.tools,
            awaitingAuth: !enabled ? false : item.awaitingAuth,
            pendingChanges: !enabled ? null : item.pendingChanges,
          }
        : item,
    );

    this.emit({
      servers: nextEntries,
      disabled: nextDisabled,
      pendingAuth: collectPendingAuth(nextEntries),
      notice: enabled ? `已启用「${name}」。` : `已禁用「${name}」。`,
    });
    return true;
  }

  async connectServer(
    name: string,
    options: { toolsOnly?: boolean } = {},
  ): Promise<boolean> {
    const entry = this.state.servers.find((e) => e.config.name === name);
    if (!entry) {
      return false;
    }
    if (!entry.enabled) {
      this.emit({ error: `请先启用 MCP 服务「${name}」。` });
      return false;
    }
    if (!this.state.workspaceRoot) {
      this.emit({ error: "当前未打开工作区根目录，无法建立 MCP 会话连接。" });
      return false;
    }

    this.updateEntry(name, (curr) => ({
      ...curr,
      state: "connecting",
      busy: true,
      lastError: null,
      awaitingAuth: false,
    }));
    this.emit({
      error: null,
      notice: null,
      pendingAuth: collectPendingAuth(this.state.servers),
    });

    try {
      const connectArgs = buildConnectArgs(entry.config, this.state.workspaceRoot);
      let tools: McpTool[] = [];
      let resources: McpResource[] = [];
      let prompts: McpPrompt[] = [];

      if (options.toolsOnly && this.port.connect) {
        const list = await this.port.connect(connectArgs);
        tools = Array.isArray(list) ? list : [];
      } else {
        const discovery = await this.port.connectFull(connectArgs);
        tools = Array.isArray(discovery?.tools) ? discovery.tools : [];
        resources = Array.isArray(discovery?.resources) ? discovery.resources : [];
        prompts = Array.isArray(discovery?.prompts) ? discovery.prompts : [];
      }

      this.updateEntry(name, (curr) => ({
        ...curr,
        state: "connected",
        busy: false,
        awaitingAuth: false,
        pendingChanges: null,
        toolCount: tools.length,
        tools,
        resources,
        prompts,
        lastError: null,
      }));
      this.emit({
        pendingAuth: collectPendingAuth(this.state.servers),
        notice: `已连接「${name}」，发现 ${tools.length} 个工具。`,
      });
      if (this.port.toolPinReview) {
        await this.refreshToolPins(name);
      }
      return true;
    } catch (error) {
      const message = toErrorMessage(error);
      this.updateEntry(name, (curr) => ({
        ...curr,
        state: "error",
        busy: false,
        lastError: message,
      }));
      this.emit({ error: `连接「${name}」失败：${message}` });
      return false;
    }
  }

  async connectToolsOnly(name: string): Promise<boolean> {
    return this.connectServer(name, { toolsOnly: true });
  }

  async cancelPending(name: string): Promise<boolean> {
    const entry = this.state.servers.find((e) => e.config.name === name);
    if (!entry) {
      return false;
    }
    if (!this.state.workspaceRoot) {
      this.emit({ error: "当前未打开工作区根目录，无法取消 MCP 请求。" });
      return false;
    }
    if (!this.port.cancel) {
      this.emit({ error: "当前环境不支持取消 MCP 请求。" });
      return false;
    }

    try {
      const cancelled = await this.port.cancel({
        name,
        root: this.state.workspaceRoot,
      });
      this.updateEntry(name, (curr) => ({
        ...curr,
        busy: false,
        awaitingAuth: cancelled ? false : curr.awaitingAuth,
        state: cancelled && curr.state === "connecting" ? "disconnected" : curr.state,
      }));
      this.emit({
        pendingAuth: collectPendingAuth(this.state.servers),
        notice: cancelled
          ? `已取消 MCP 服务「${name}」的进行中请求。`
          : `MCP 服务「${name}」当前没有可取消的请求。`,
      });
      return cancelled;
    } catch (error) {
      const message = toErrorMessage(error);
      this.emit({ error: `取消「${name}」请求失败：${message}` });
      return false;
    }
  }

  async rediscoverServer(name: string): Promise<boolean> {
    const entry = this.state.servers.find((e) => e.config.name === name);
    if (!entry) {
      return false;
    }
    if (!this.state.workspaceRoot) {
      this.emit({ error: "当前未打开工作区根目录，无法重新发现 MCP 工具。" });
      return false;
    }

    this.updateEntry(name, (curr) => ({ ...curr, busy: true, lastError: null }));
    this.emit({ error: null, notice: null });

    try {
      const discovery = await this.port.rediscover({
        name,
        root: this.state.workspaceRoot,
      });
      const tools = Array.isArray(discovery?.tools) ? discovery.tools : [];
      const resources = Array.isArray(discovery?.resources) ? discovery.resources : [];
      const prompts = Array.isArray(discovery?.prompts) ? discovery.prompts : [];

      this.updateEntry(name, (curr) => ({
        ...curr,
        state: "connected",
        busy: false,
        pendingChanges: null,
        toolCount: tools.length,
        tools,
        resources,
        prompts,
        lastError: null,
      }));
      this.emit({ notice: `已重新发现「${name}」能力：${tools.length} 个工具。` });
      if (this.port.toolPinReview) {
        await this.refreshToolPins(name);
      }
      return true;
    } catch (error) {
      const message = toErrorMessage(error);
      this.updateEntry(name, (curr) => ({
        ...curr,
        state: "error",
        busy: false,
        lastError: message,
      }));
      this.emit({ error: `重新发现「${name}」失败：${message}` });
      return false;
    }
  }

  async disconnectServer(name: string): Promise<boolean> {
    const entry = this.state.servers.find((e) => e.config.name === name);
    if (!entry) {
      return false;
    }
    if (!this.state.workspaceRoot) {
      this.emit({ error: "当前未打开工作区根目录，无法断开 MCP 会话。" });
      return false;
    }

    this.updateEntry(name, (curr) => ({ ...curr, busy: true }));
    this.emit({ error: null, notice: null });

    try {
      await this.port.disconnect({ name, root: this.state.workspaceRoot });
      this.updateEntry(name, (curr) => ({
        ...curr,
        state: "disconnected",
        busy: false,
        awaitingAuth: false,
        pendingChanges: null,
        toolCount: 0,
        tools: [],
        resources: [],
        prompts: [],
        lastError: null,
      }));
      this.emit({
        pendingAuth: collectPendingAuth(this.state.servers),
        notice: `已断开 MCP 服务「${name}」。`,
      });
      return true;
    } catch (error) {
      const message = toErrorMessage(error);
      this.updateEntry(name, (curr) => ({
        ...curr,
        busy: false,
        lastError: message,
      }));
      this.emit({ error: `断开「${name}」失败：${message}` });
      return false;
    }
  }

  async loadServerLog(name: string): Promise<readonly string[]> {
    if (!this.port.serverLog || !this.state.workspaceRoot) {
      return [];
    }
    try {
      const lines = await this.port.serverLog({
        name,
        root: this.state.workspaceRoot,
      });
      const safeLines = Array.isArray(lines) ? lines : [];
      this.updateEntry(name, (curr) => ({ ...curr, serverLog: safeLines }));
      return safeLines;
    } catch {
      return [];
    }
  }

  private async refreshToolPins(name: string): Promise<readonly McpToolPinEntry[]> {
    if (!this.port.toolPinReview || !this.state.workspaceRoot) {
      return [];
    }
    try {
      const raw = await this.port.toolPinReview({
        root: this.state.workspaceRoot,
        server: name,
      });
      const pins = parseToolPinReview(name, raw);
      this.updateEntry(name, (curr) => ({ ...curr, toolPins: pins }));
      this.emit({ frozenToolPins: collectFrozenToolPins(this.state.servers) });
      return pins;
    } catch (error) {
      this.emit({ error: `读取「${name}」工具钉扎审查失败：${toErrorMessage(error)}` });
      return [];
    }
  }

  async refreshPending(options: { env?: Record<string, string> | null } = {}): Promise<void> {
    this.emit({ refreshingPending: true });
    const root = this.state.workspaceRoot;
    const errors: string[] = [];

    const tasks: Promise<void>[] = [];

    if (this.port.pendingElicitation) {
      tasks.push(
        this.port
          .pendingElicitation()
          .then((raw) => {
            this.emit({ pendingElicitation: parsePendingElicitation(raw) });
          })
          .catch((error) => {
            errors.push(`待处理询问：${toErrorMessage(error)}`);
          }),
      );
    }

    if (this.port.environmentManifest) {
      tasks.push(
        this.port
          .environmentManifest(options.env ? { env: options.env } : undefined)
          .then((raw) => {
            this.emit({ environmentManifest: parseEnvironmentManifest(raw) });
          })
          .catch((error) => {
            errors.push(`环境清单：${toErrorMessage(error)}`);
          }),
      );
    }

    if (root) {
      for (const entry of this.state.servers) {
        if (!entry.enabled) {
          continue;
        }
        const name = entry.config.name;

        if (this.port.pendingAuth) {
          tasks.push(
            this.port
              .pendingAuth({ name, root })
              .then((awaiting) => {
                this.updateEntry(name, (curr) => ({
                  ...curr,
                  awaitingAuth: Boolean(awaiting),
                }));
              })
              .catch(() => {
                // OAuth 探测失败不覆盖已有真实业务错误
              }),
          );
        }

        if (this.port.takeChanges) {
          tasks.push(
            this.port
              .takeChanges({ name, root })
              .then((changes) => {
                if (hasAnyMcpChange(changes)) {
                  this.updateEntry(name, (curr) => ({
                    ...curr,
                    pendingChanges: mergeMcpChanges(curr.pendingChanges, changes),
                  }));
                }
              })
              .catch(() => {
                // 变更探测失败不影响其他状态
              }),
          );
        }

        if (this.port.toolPinReview) {
          tasks.push(
            this.port
              .toolPinReview({ root, server: name })
              .then((raw) => {
                const pins = parseToolPinReview(name, raw);
                this.updateEntry(name, (curr) => ({ ...curr, toolPins: pins }));
              })
              .catch((error) => {
                errors.push(`${name} 工具钉扎：${toErrorMessage(error)}`);
              }),
          );
        }
      }
    }

    await Promise.all(tasks);
    this.emit({
      refreshingPending: false,
      pendingAuth: collectPendingAuth(this.state.servers),
      frozenToolPins: collectFrozenToolPins(this.state.servers),
      ...(errors.length > 0 ? { error: `刷新 MCP 运行状态部分失败：${errors.join("；")}` } : {}),
    });
  }

  async respondElicitation(
    token: string,
    action: McpElicitationAction,
    content?: JsonValue | null,
  ): Promise<boolean> {
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      this.emit({ error: "交互式询问令牌为空，无法提交响应。" });
      return false;
    }
    if (!this.port.elicitRespond) {
      this.emit({ error: "当前环境不支持响应 MCP 交互式询问。" });
      return false;
    }

    this.emit({ respondingElicitation: true, error: null, notice: null });
    try {
      await this.port.elicitRespond({
        token: trimmedToken,
        action,
        content: action === "accept" ? (content ?? {}) : null,
      });
      const current = this.state.pendingElicitation;
      const label = action === "accept" ? "已接受" : action === "decline" ? "已拒绝" : "已取消";
      this.emit({
        respondingElicitation: false,
        pendingElicitation: current?.token === trimmedToken ? null : current,
        notice: `${label} MCP 服务的交互式询问。`,
      });
      return true;
    } catch (error) {
      this.emit({
        respondingElicitation: false,
        error: `响应 MCP 询问失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  async approveToolPin(
    server: string,
    tool: string,
    fingerprint: string,
  ): Promise<boolean> {
    if (!this.state.workspaceRoot) {
      this.emit({ error: "当前未打开工作区根目录，无法批准工具钉扎变更。" });
      return false;
    }
    if (!fingerprint.trim()) {
      this.emit({ error: `工具「${tool}」缺少指纹摘要，无法批准。` });
      return false;
    }
    if (!this.port.toolPinApprove) {
      this.emit({ error: "当前环境不支持工具钉扎审批。" });
      return false;
    }

    const pinKey = `${server}:${tool}`;
    this.emit({ approvingPinKey: pinKey, error: null, notice: null });
    try {
      await this.port.toolPinApprove({
        root: this.state.workspaceRoot,
        server,
        tool,
        fingerprint,
      });
      this.updateEntry(server, (curr) => ({
        ...curr,
        toolPins: curr.toolPins.map((pin) =>
          pin.tool === tool
            ? {
                ...pin,
                approved: fingerprint,
                current: fingerprint,
                frozen: false,
                reason: null,
                reasons: [],
                reasonDetail: null,
              }
            : pin,
        ),
      }));
      this.emit({
        approvingPinKey: null,
        frozenToolPins: collectFrozenToolPins(this.state.servers),
        notice: `已批准「${server}」工具「${tool}」的最新签名。`,
      });
      if (this.port.toolPinReview) {
        await this.refreshToolPins(server);
      }
      return true;
    } catch (error) {
      this.emit({
        approvingPinKey: null,
        error: `批准工具「${server}/${tool}」失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }
}

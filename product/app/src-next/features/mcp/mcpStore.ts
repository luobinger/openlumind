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
  collectFrozenToolPins,
  collectPendingAuth,
  McpApprovalTracker,
  runMcpConfigCas,
  toErrorMessage,
  VersionedKeys,
  type McpConfigMutation,
} from "./mcpStoreHelpers";
import {
  buildConnectArgs,
  isMcpServerDisabled,
  parseKeyValueLines,
  parseMcpUserConfig,
  serializeMcpUserConfig,
  validateMcpServerDraft,
  type McpServerConfig,
  type McpServerDraft,
  type McpTransportType,
} from "./mcpConfig";
import {
  removeMcpConfigMutation,
  setMcpEnabledMutation,
  upsertMcpConfigMutation,
  type McpConfigMutationResult,
} from "./mcpStoreConfig";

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

export type McpConnectionState = "idle" | "connecting" | "connected" | "disconnected" | "error";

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
  readonly serverLogError: string | null;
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
  saveUserConfig(args: {
    text: string;
    force?: boolean | null;
    expectedRevision?: string | null;
  }): Promise<string>;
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

export class McpStore implements Disposable {
  private readonly port: McpIpcPort;
  private readonly listeners = new Set<() => void>();
  private readonly disposables = new DisposableStore();
  private readonly lifecycleVersions = new VersionedKeys();
  private readonly pinVersions = new VersionedKeys();
  private readonly approvals = new McpApprovalTracker();
  private pendingGeneration = 0;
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

  private currentEntry(
    name: string,
    lifecycle: number,
    enabledOnly = true,
  ): McpServerEntry | undefined {
    if (this.lifecycleVersions.current(name) !== lifecycle) {
      return undefined;
    }
    const entry = this.state.servers.find((item) => item.config.name === name);
    return entry && (!enabledOnly || entry.enabled) ? entry : undefined;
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

  private buildEntries(
    configs: readonly McpServerConfig[],
    disabled: readonly string[],
    previousEntries: readonly McpServerEntry[] = this.state.servers,
  ): McpServerEntry[] {
    const previousByName = new Map(
      previousEntries.map((entry) => [entry.config.name, entry]),
    );
    const names = configs.map((config) => config.name);
    return configs.map((config) => {
      const enabled = !isMcpServerDisabled(config.name, disabled, names);
      const previous = previousByName.get(config.name);
      const preserved = enabled ? previous : undefined;
      return {
        config,
        enabled,
        state: preserved?.state ?? (enabled ? "idle" : "disconnected"),
        toolCount: preserved?.toolCount ?? 0,
        tools: preserved?.tools ?? [],
        resources: preserved?.resources ?? [],
        prompts: preserved?.prompts ?? [],
        lastError: preserved?.lastError ?? null,
        serverLog: previous?.serverLog ?? [],
        serverLogError: previous?.serverLogError ?? null,
        busy: false,
        awaitingAuth: preserved?.awaitingAuth ?? false,
        pendingChanges: preserved?.pendingChanges ?? null,
        toolPins: preserved?.toolPins ?? [],
      };
    });
  }

  async loadConfig(): Promise<void> {
    this.emit({ loading: true, error: null });
    try {
      const raw = await this.port.userConfig();
      const parsed = parseMcpUserConfig(raw);

      for (const name of new Set([
        ...this.state.servers.map((entry) => entry.config.name),
        ...parsed.servers.map((server) => server.name),
      ])) {
        this.lifecycleVersions.bump(name);
      }
      const entries = this.buildEntries(parsed.servers, parsed.disabled);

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

      await this.refreshStatuses();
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
    await Promise.all(
      this.state.servers.map(async (entry) => {
        if (!entry.enabled) {
          return;
        }
        const lifecycle = this.lifecycleVersions.current(entry.config.name);
        try {
          const alive = await this.port.status({ name: entry.config.name, root });
          if (!this.currentEntry(entry.config.name, lifecycle)) {
            return;
          }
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

  private async commitConfigMutation<T>(
    mutate: (current: McpUserConfig) => McpConfigMutation<T>,
    force = false,
  ): Promise<{
    readonly result: T;
    readonly before: McpUserConfig;
    readonly after: McpUserConfig;
    readonly written: boolean;
  } | null> {
    this.emit({ saving: true, error: null, notice: null });
    try {
      const outcome = await runMcpConfigCas({
        read: () => this.port.userConfig(),
        save: (args) => this.port.saveUserConfig(args),
        mutate,
        force,
      });
      this.emit({
        saving: false,
        configPath:
          outcome.after.path || outcome.before.path || this.state.configPath,
        parseError: null,
        ...(outcome.written ? { notice: "MCP 配置已保存。" } : {}),
      });
      return outcome;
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
    const previousEntry = options.previousName?.trim()
      ? this.state.servers.find(
          (entry) => entry.config.name === options.previousName?.trim(),
        )
      : undefined;
    const outcome = await this.commitConfigMutation(
      (raw) => upsertMcpConfigMutation(raw, draft, options),
      options.force,
    );
    if (!outcome) {
      return false;
    }
    const { configs, disabled, previousName, normalized } = outcome.result;
    const targetName = previousName;
    const nextEntries = this.buildEntries(configs, disabled).map((entry) =>
      entry.config.name === normalized?.name
        ? {
            ...entry,
            enabled: true,
            state: "idle" as const,
            toolCount: 0,
            tools: [],
            resources: [],
            prompts: [],
            lastError: null,
            serverLog: [],
            serverLogError: null,
            busy: false,
            awaitingAuth: false,
            pendingChanges: null,
            toolPins: [],
          }
        : entry,
    );
    if (!normalized) {
      return false;
    }

    for (const name of new Set([previousName, normalized.name])) {
      if (name) {
        this.lifecycleVersions.bump(name);
      }
    }
    this.emit({
      servers: nextEntries,
      disabled: [...disabled],
      pendingAuth: collectPendingAuth(nextEntries),
      frozenToolPins: collectFrozenToolPins(nextEntries),
      error: null,
      notice: previousName ? `已更新 MCP 服务「${normalized.name}」。` : `已添加 MCP 服务「${normalized.name}」。`,
    });

    if (previousEntry) {
      try {
        await this.port.disconnect({
          name: targetName!,
          root: this.state.workspaceRoot,
        });
      } catch {
        // 旧会话可能已退出；会话键按名字区分，保存后的新连接仍应继续。
      }
    }

    await this.connectServer(normalized.name);
    return true;
  }

  async removeServer(name: string, options: { force?: boolean } = {}): Promise<boolean> {
    if (!this.state.servers.some((entry) => entry.config.name === name)) {
      return false;
    }
    const outcome = await this.commitConfigMutation(
      (raw) => removeMcpConfigMutation(raw, name, options),
      options.force,
    );
    if (!outcome) {
      return false;
    }
    const { configs, disabled, changed } = outcome.result;
    const nextEntries = this.buildEntries(configs, disabled);
    if (!changed) {
      this.emit({
        servers: nextEntries,
        disabled: [...disabled],
        pendingAuth: collectPendingAuth(nextEntries),
        frozenToolPins: collectFrozenToolPins(nextEntries),
      });
      return false;
    }

    const lifecycle = this.lifecycleVersions.bump(name);
    this.emit({
      servers: nextEntries,
      disabled: [...disabled],
      pendingAuth: collectPendingAuth(nextEntries),
      frozenToolPins: collectFrozenToolPins(nextEntries),
      error: null,
      notice: `已删除 MCP 服务「${name}」。`,
    });

    let disconnectError: string | null = null;
    try {
      // 即使状态探测还没到 connected，后端也可能已经拉起子进程；删除前无条件清理。
      await this.port.disconnect({ name, root: this.state.workspaceRoot });
    } catch (error) {
      disconnectError = toErrorMessage(error);
    }

    if (
      disconnectError &&
      this.lifecycleVersions.current(name) === lifecycle &&
      !this.state.servers.some((item) => item.config.name === name)
    ) {
      this.emit({ error: `已删除「${name}」，但旧会话断开失败：${disconnectError}` });
    }
    return true;
  }

  async setServerEnabled(
    name: string,
    enabled: boolean,
    options: { force?: boolean } = {},
  ): Promise<boolean> {
    if (!this.state.servers.some((entry) => entry.config.name === name)) {
      return false;
    }
    const outcome = await this.commitConfigMutation(
      (raw) => setMcpEnabledMutation(raw, name, enabled, options),
      options.force,
    );
    if (!outcome) {
      return false;
    }
    const { configs, disabled } = outcome.result;
    const built = this.buildEntries(configs, disabled);
    const nextEntries = built.map((item) =>
      item.config.name === name
        ? {
            ...item,
            enabled,
            state: !enabled ? ("disconnected" as const) : item.state,
            toolCount: !enabled ? 0 : item.toolCount,
            tools: !enabled ? [] : item.tools,
            resources: !enabled ? [] : item.resources,
            prompts: !enabled ? [] : item.prompts,
            lastError: !enabled ? null : item.lastError,
            busy: !enabled ? false : item.busy,
            awaitingAuth: !enabled ? false : item.awaitingAuth,
            pendingChanges: !enabled ? null : item.pendingChanges,
            toolPins: !enabled ? [] : item.toolPins,
          }
        : item,
    );

    const lifecycle = this.lifecycleVersions.bump(name);
    this.emit({
      servers: nextEntries,
      disabled: [...disabled],
      pendingAuth: collectPendingAuth(nextEntries),
      frozenToolPins: collectFrozenToolPins(nextEntries),
      error: null,
      notice: enabled ? `已启用「${name}」。` : `已禁用「${name}」。`,
    });

    if (!enabled) {
      try {
        // 与删除相同：连接中、错误态或探测失败时也可能仍有存活子进程。
        await this.port.disconnect({ name, root: this.state.workspaceRoot });
      } catch (error) {
        if (this.currentEntry(name, lifecycle, false) && !this.currentEntry(name, lifecycle, false)!.enabled) {
          this.emit({ error: `已禁用「${name}」，但旧会话断开失败：${toErrorMessage(error)}` });
        }
      }
    }
    if (enabled) {
      await this.connectServer(name);
    }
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
    const lifecycle = this.lifecycleVersions.bump(name);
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

      if (!this.currentEntry(name, lifecycle)) {
        // 连接期间被删除或禁用：迟到结果不得把已移除/已禁用记录重新显示为在线。
        return false;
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
        await this.refreshToolPins(name, lifecycle);
      }
      return true;
    } catch (error) {
      const message = toErrorMessage(error);
      if (!this.currentEntry(name, lifecycle)) {
        return false;
      }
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
    if (!this.port.cancel) {
      this.emit({ error: "当前环境不支持取消 MCP 请求。" });
      return false;
    }
    const lifecycle = this.lifecycleVersions.current(name);
    const targetOwnsSession = entry.state === "connecting" || entry.awaitingAuth;

    try {
      const cancelled = await this.port.cancel({
        name,
        root: this.state.workspaceRoot,
      });
      if (!this.currentEntry(name, lifecycle)) {
        return false;
      }
      if (!cancelled) {
        this.emit({ notice: `MCP 服务「${name}」当前没有可取消的请求。` });
        return false;
      }

      const nextLifecycle = this.lifecycleVersions.bump(name);
      if (targetOwnsSession) {
        // 取消已命中正在建立（或停在授权等待）的会话：先隔离旧连接的迟到结果，再等后端
        // 真正断开后才把面板改成 disconnected。连接恰好抢先完成时也只有这一步能让两边一致。
        this.updateEntry(name, (curr) => ({ ...curr, busy: true }));
        try {
          await this.port.disconnect({
            name,
            root: this.state.workspaceRoot,
          });
        } catch (error) {
          if (!this.currentEntry(name, nextLifecycle)) {
            return false;
          }
          const message = toErrorMessage(error);
          this.updateEntry(name, (curr) => ({
            ...curr,
            state: "error",
            busy: false,
            lastError: message,
          }));
          this.emit({ error: `取消「${name}」请求后断开会话失败：${message}` });
          return false;
        }
        if (!this.currentEntry(name, nextLifecycle)) {
          return false;
        }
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
          toolPins: [],
          lastError: null,
        }));
        this.emit({
          pendingAuth: collectPendingAuth(this.state.servers),
          frozenToolPins: collectFrozenToolPins(this.state.servers),
          notice: `已取消 MCP 服务「${name}」的进行中请求。`,
        });
        return true;
      }

      this.updateEntry(name, (curr) => ({
        ...curr,
        busy: false,
        awaitingAuth: false,
        state: curr.state,
      }));
      this.emit({
        pendingAuth: collectPendingAuth(this.state.servers),
        notice: `已取消 MCP 服务「${name}」的进行中请求。`,
      });
      return true;
    } catch (error) {
      if (!this.currentEntry(name, lifecycle)) {
        return false;
      }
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
    const lifecycle = this.lifecycleVersions.bump(name);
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

      if (!this.currentEntry(name, lifecycle)) {
        return false;
      }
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
        await this.refreshToolPins(name, lifecycle);
      }
      return true;
    } catch (error) {
      if (!this.currentEntry(name, lifecycle)) {
        return false;
      }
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
    const lifecycle = this.lifecycleVersions.bump(name);
    this.updateEntry(name, (curr) => ({ ...curr, busy: true }));
    this.emit({ error: null, notice: null });

    try {
      await this.port.disconnect({ name, root: this.state.workspaceRoot });
      if (!this.currentEntry(name, lifecycle, false)) {
        return false;
      }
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
        toolPins: [],
        lastError: null,
      }));
      this.emit({
        pendingAuth: collectPendingAuth(this.state.servers),
        frozenToolPins: collectFrozenToolPins(this.state.servers),
        notice: `已断开 MCP 服务「${name}」。`,
      });
      return true;
    } catch (error) {
      if (!this.currentEntry(name, lifecycle, false)) {
        return false;
      }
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
    if (!this.port.serverLog) {
      const message = "当前环境不支持读取 MCP 服务日志。";
      this.updateEntry(name, (curr) => ({ ...curr, serverLog: [], serverLogError: message }));
      this.emit({ error: message });
      return [];
    }
    const lifecycle = this.lifecycleVersions.current(name);
    this.updateEntry(name, (curr) => ({ ...curr, serverLogError: null }));
    try {
      const lines = await this.port.serverLog({
        name,
        root: this.state.workspaceRoot,
      });
      if (!this.currentEntry(name, lifecycle, false)) {
        return [];
      }
      const safeLines = Array.isArray(lines) ? lines : [];
      this.updateEntry(name, (curr) => ({
        ...curr,
        serverLog: safeLines,
        serverLogError: null,
      }));
      return safeLines;
    } catch (error) {
      if (!this.currentEntry(name, lifecycle, false)) {
        return [];
      }
      const message = toErrorMessage(error);
      this.updateEntry(name, (curr) => ({
        ...curr,
        serverLog: [],
        serverLogError: message,
      }));
      this.emit({ error: `读取「${name}」服务日志失败：${message}` });
      return [];
    }
  }

  private async refreshToolPins(
    name: string,
    lifecycle = this.lifecycleVersions.current(name),
  ): Promise<readonly McpToolPinEntry[]> {
    if (!this.port.toolPinReview) {
      return [];
    }
    const pinVersion = this.pinVersions.bump(name);
    try {
      const raw = await this.port.toolPinReview({
        root: this.state.workspaceRoot,
        server: name,
      });
      if (!this.currentEntry(name, lifecycle) || this.pinVersions.current(name) !== pinVersion) {
        return [];
      }
      const pins = parseToolPinReview(name, raw);
      this.updateEntry(name, (curr) => ({ ...curr, toolPins: pins }));
      this.emit({ frozenToolPins: collectFrozenToolPins(this.state.servers) });
      return pins;
    } catch (error) {
      if (this.currentEntry(name, lifecycle) && this.pinVersions.current(name) === pinVersion) {
        this.emit({ error: `读取「${name}」工具钉扎审查失败：${toErrorMessage(error)}` });
      }
      return [];
    }
  }

  async refreshPending(options: { env?: Record<string, string> | null } = {}): Promise<void> {
    const generation = ++this.pendingGeneration;
    this.emit({ refreshingPending: true });
    const root = this.state.workspaceRoot;
    const errors: string[] = [];
    const current = (name: string, lifecycle: number): boolean =>
      generation === this.pendingGeneration && Boolean(this.currentEntry(name, lifecycle));
    const tasks: Promise<void>[] = [];

    if (this.port.pendingElicitation) {
      tasks.push(
        this.port
          .pendingElicitation()
          .then((raw) => {
            if (generation === this.pendingGeneration) {
              this.emit({ pendingElicitation: parsePendingElicitation(raw) });
            }
          })
          .catch((error) => {
            if (generation === this.pendingGeneration) {
              errors.push(`待处理询问：${toErrorMessage(error)}`);
            }
          }),
      );
    }

    if (this.port.environmentManifest) {
      tasks.push(
        this.port
          .environmentManifest(options.env ? { env: options.env } : undefined)
          .then((raw) => {
            if (generation === this.pendingGeneration) {
              this.emit({ environmentManifest: parseEnvironmentManifest(raw) });
            }
          })
          .catch((error) => {
            if (generation === this.pendingGeneration) {
              errors.push(`环境清单：${toErrorMessage(error)}`);
            }
          }),
      );
    }

    for (const entry of this.state.servers) {
      if (!entry.enabled) {
        continue;
      }
      const name = entry.config.name;
      const lifecycle = this.lifecycleVersions.current(name);

      if (this.port.pendingAuth) {
        tasks.push(
          this.port
            .pendingAuth({ name, root })
            .then((awaiting) => {
              if (!current(name, lifecycle)) {
                return;
              }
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
              if (current(name, lifecycle) && hasAnyMcpChange(changes)) {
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
        const pinVersion = this.pinVersions.bump(name);
        tasks.push(
          this.port
            .toolPinReview({ root, server: name })
            .then((raw) => {
              if (!current(name, lifecycle) || this.pinVersions.current(name) !== pinVersion) {
                return;
              }
              const pins = parseToolPinReview(name, raw);
              this.updateEntry(name, (curr) => ({ ...curr, toolPins: pins }));
            })
            .catch((error) => {
              if (current(name, lifecycle) && this.pinVersions.current(name) === pinVersion) {
                errors.push(`${name} 工具钉扎：${toErrorMessage(error)}`);
              }
            }),
        );
      }
    }

    await Promise.all(tasks);
    if (generation !== this.pendingGeneration) {
      return;
    }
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
    if (!fingerprint.trim()) {
      this.emit({ error: `工具「${tool}」缺少指纹摘要，无法批准。` });
      return false;
    }
    if (!this.port.toolPinApprove) {
      this.emit({ error: "当前环境不支持工具钉扎审批。" });
      return false;
    }

    const pinKey = `${server}:${tool}`;
    const lifecycle = this.lifecycleVersions.current(server);
    const approval = this.approvals.begin(pinKey);
    this.emit({ approvingPinKey: approval.key, error: null, notice: null });
    // 先作的审查结果不能盖住新审批；审批本身不绑定这个版本，避免刷新把正在提交的请求打断。
    this.pinVersions.bump(server);
    try {
      await this.port.toolPinApprove({
        root: this.state.workspaceRoot,
        server,
        tool,
        fingerprint,
      });
      if (
        !this.currentEntry(server, lifecycle) ||
        !this.approvals.isCurrent(pinKey, approval.version)
      ) {
        return false;
      }
      // 审批已经落到后端：让此前/并发的审查结果失效，再更新本地快照。
      this.pinVersions.bump(server);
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
        frozenToolPins: collectFrozenToolPins(this.state.servers),
        notice: `已批准「${server}」工具「${tool}」的最新签名。`,
      });
      if (this.port.toolPinReview) {
        await this.refreshToolPins(server, lifecycle);
      }
      return true;
    } catch (error) {
      if (
        this.currentEntry(server, lifecycle) &&
        this.approvals.isCurrent(pinKey, approval.version)
      ) {
        this.emit({
          error: `批准工具「${server}/${tool}」失败：${toErrorMessage(error)}`,
        });
      }
      return false;
    } finally {
      this.emit({ approvingPinKey: this.approvals.finish(approval.token) });
    }
  }
}

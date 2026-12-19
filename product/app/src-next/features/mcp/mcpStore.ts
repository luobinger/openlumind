/**
 * MCP 服务管理状态存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `McpIpcPort` 依赖注入对接 `core/ipc` `mcp` 域。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type {
  McpDiscovery,
  McpPrompt,
  McpResource,
  McpTool,
  McpUserConfig,
} from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export type McpTransportType = "stdio" | "sse" | "http";

export type McpConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface McpServerConfig {
  readonly name: string;
  readonly transport: McpTransportType;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly remote: boolean;
}

export interface McpServerDraft {
  readonly name: string;
  readonly transport: McpTransportType;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly remote?: boolean;
}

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
}

export interface McpIpcPort {
  userConfig(): Promise<McpUserConfig>;
  saveUserConfig(args: { text: string; force?: boolean | null }): Promise<string>;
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
  rediscover(args: { name: string; root: string }): Promise<McpDiscovery>;
  serverLog?(args: { name: string; root: string }): Promise<string[]>;
}

export function createDefaultMcpIpcPort(): McpIpcPort {
  return {
    userConfig: () => ipc.mcp.userConfig(),
    saveUserConfig: (args) => ipc.mcp.saveUserConfig(args),
    connectFull: (args) => ipc.mcp.connectFull(args),
    status: (args) => ipc.mcp.status(args),
    disconnect: (args) => ipc.mcp.disconnect(args),
    rediscover: (args) => ipc.mcp.rediscover(args),
    serverLog: (args) => ipc.mcp.serverLog(args),
  };
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key.trim() && item !== undefined && item !== null) {
      out[key] = String(item);
    }
  }
  return out;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function inferTransport(raw: Record<string, unknown>): McpTransportType {
  const declared = String(raw.type ?? raw.transport ?? "").trim().toLowerCase();
  if (declared === "sse") {
    return "sse";
  }
  if (declared === "http" || declared === "streamable-http" || declared === "streamable_http") {
    return "http";
  }
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (url) {
    return /\/sse(\?|$)/i.test(url) ? "sse" : "http";
  }
  return "stdio";
}

function extractRemoteFromArgs(args: readonly string[]): string {
  const idx = args.indexOf("mcp-remote");
  if (idx >= 0 && typeof args[idx + 1] === "string") {
    const candidate = args[idx + 1]!.trim();
    if (/^https?:\/\//i.test(candidate)) {
      return candidate;
    }
  }
  return "";
}

export function parseMcpUserConfig(raw: McpUserConfig | null | undefined): {
  servers: McpServerConfig[];
  disabled: string[];
  parseError: string | null;
} {
  if (!raw || typeof raw !== "object") {
    return { servers: [], disabled: [], parseError: null };
  }

  const disabled = Array.isArray(raw.disabled)
    ? Array.from(
        new Set(
          raw.disabled
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      )
    : [];

  const servers: McpServerConfig[] = [];
  if (raw.servers && typeof raw.servers === "object" && !Array.isArray(raw.servers)) {
    const names = Object.keys(raw.servers as Record<string, unknown>).sort((a, b) =>
      a.localeCompare(b),
    );
    for (const name of names) {
      const value = (raw.servers as Record<string, unknown>)[name];
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        continue;
      }
      const record = value as Record<string, unknown>;
      const args = asStringArray(record.args);
      const command = typeof record.command === "string" ? record.command.trim() : "";
      let url = typeof record.url === "string" ? record.url.trim() : "";
      let transport = inferTransport(record);
      if (!url && command === "npx") {
        const bridged = extractRemoteFromArgs(args);
        if (bridged) {
          url = bridged;
          transport = /\/sse(\?|$)/i.test(bridged) ? "sse" : "http";
        }
      }
      const remote = Boolean(record.remote) || transport !== "stdio";
      servers.push({
        name,
        transport,
        command,
        args,
        env: asStringRecord(record.env),
        cwd: typeof record.cwd === "string" ? record.cwd.trim() : "",
        url,
        headers: asStringRecord(record.headers),
        remote,
      });
    }
  }

  return {
    servers,
    disabled,
    parseError: typeof raw.parseError === "string" && raw.parseError.trim() ? raw.parseError : null,
  };
}

export function serializeMcpUserConfig(
  servers: readonly McpServerConfig[],
  disabled: readonly string[],
): string {
  const mcpServers: Record<string, Record<string, unknown>> = {};
  for (const server of servers) {
    if (server.transport === "stdio") {
      const entry: Record<string, unknown> = {
        type: "stdio",
        command: server.command,
      };
      if (server.args.length > 0) {
        entry.args = [...server.args];
      }
      if (Object.keys(server.env).length > 0) {
        entry.env = { ...server.env };
      }
      if (server.cwd.trim()) {
        entry.cwd = server.cwd.trim();
      }
      if (server.remote) {
        entry.remote = true;
      }
      mcpServers[server.name] = entry;
    } else {
      const entry: Record<string, unknown> = {
        type: server.transport,
        url: server.url,
        remote: true,
      };
      if (Object.keys(server.headers).length > 0) {
        entry.headers = { ...server.headers };
      }
      if (Object.keys(server.env).length > 0) {
        entry.env = { ...server.env };
      }
      mcpServers[server.name] = entry;
    }
  }

  const normalizedDisabled = Array.from(
    new Set(disabled.map((item) => item.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  return JSON.stringify(
    normalizedDisabled.length > 0
      ? { mcpServers, disabled: normalizedDisabled }
      : { mcpServers },
    null,
    2,
  );
}

/**
 * 将远端 sse/http 配置编译为 Rust `mcp_connect_full` 期望的命令参数（与 `mcp.rs::native_http_target` 对齐）。
 */
export function buildConnectArgs(
  config: McpServerConfig,
  workspaceRoot: string,
): {
  name: string;
  root: string;
  command: string;
  args: string[] | null;
  env: Record<string, string> | null;
  cwd: string | null;
  remote: boolean;
} {
  if (config.transport === "stdio") {
    return {
      name: config.name,
      root: workspaceRoot,
      command: config.command,
      args: config.args.length > 0 ? [...config.args] : null,
      env: Object.keys(config.env).length > 0 ? { ...config.env } : null,
      cwd: config.cwd.trim() || null,
      remote: config.remote,
    };
  }

  const bridgedArgs: string[] = ["-y", "--", "mcp-remote", config.url];
  for (const [k, v] of Object.entries(config.headers)) {
    if (k.trim()) {
      bridgedArgs.push("--header", `${k}: ${v}`);
    }
  }
  return {
    name: config.name,
    root: workspaceRoot,
    command: "npx",
    args: bridgedArgs,
    env: Object.keys(config.env).length > 0 ? { ...config.env } : null,
    cwd: null,
    remote: true,
  };
}

export function validateMcpServerDraft(
  draft: McpServerDraft,
  existingNames: readonly string[],
  previousName?: string,
): string | null {
  const name = draft.name.trim();
  if (!name) {
    return "服务名称不能为空。";
  }
  if (/[\s/\\]/.test(name)) {
    return "服务名称不能包含空格或斜杠。";
  }
  if (name !== previousName && existingNames.includes(name)) {
    return `服务「${name}」已存在，请使用其他名称。`;
  }

  if (draft.transport === "stdio") {
    if (!draft.command || !draft.command.trim()) {
      return "stdio 服务必须填写启动命令（command）。";
    }
    return null;
  }

  const url = (draft.url ?? "").trim();
  if (!url) {
    return `${draft.transport.toUpperCase()} 服务必须填写远程地址（URL）。`;
  }
  if (!/^https?:\/\/\S+/i.test(url)) {
    return "远程地址必须以 http:// 或 https:// 开头。";
  }
  return null;
}

export function parseKeyValueLines(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const sep = trimmed.includes("=") ? "=" : trimmed.includes(":") ? ":" : null;
    if (!sep) {
      continue;
    }
    const idx = trimmed.indexOf(sep);
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim();
    if (key) {
      out[key] = val;
    }
  }
  return out;
}

function normalizeDraft(draft: McpServerDraft): McpServerConfig {
  return {
    name: draft.name.trim(),
    transport: draft.transport,
    command: (draft.command ?? "").trim(),
    args: (draft.args ?? []).map((a) => a.trim()).filter(Boolean),
    env: asStringRecord(draft.env),
    cwd: (draft.cwd ?? "").trim(),
    url: (draft.url ?? "").trim(),
    headers: asStringRecord(draft.headers),
    remote: draft.transport !== "stdio" ? true : Boolean(draft.remote),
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
  };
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
        };
      });

      this.emit({
        configPath: typeof raw?.path === "string" ? raw.path : "",
        servers: entries,
        disabled: parsed.disabled,
        parseError: parsed.parseError,
        loading: false,
        lastLoadedAt: Date.now(),
      });

      if (this.state.workspaceRoot) {
        await this.refreshStatuses();
      }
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

    const normalized = normalizeDraft(draft);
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
          }
        : item,
    );

    this.emit({
      servers: nextEntries,
      disabled: nextDisabled,
      notice: enabled ? `已启用「${name}」。` : `已禁用「${name}」。`,
    });
    return true;
  }

  async connectServer(name: string): Promise<boolean> {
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
    }));
    this.emit({ error: null, notice: null });

    try {
      const discovery = await this.port.connectFull(
        buildConnectArgs(entry.config, this.state.workspaceRoot),
      );
      const tools = Array.isArray(discovery?.tools) ? discovery.tools : [];
      const resources = Array.isArray(discovery?.resources) ? discovery.resources : [];
      const prompts = Array.isArray(discovery?.prompts) ? discovery.prompts : [];

      this.updateEntry(name, (curr) => ({
        ...curr,
        state: "connected",
        busy: false,
        toolCount: tools.length,
        tools,
        resources,
        prompts,
        lastError: null,
      }));
      this.emit({ notice: `已连接「${name}」，发现 ${tools.length} 个工具。` });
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
        toolCount: tools.length,
        tools,
        resources,
        prompts,
        lastError: null,
      }));
      this.emit({ notice: `已重新发现「${name}」能力：${tools.length} 个工具。` });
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
        toolCount: 0,
        tools: [],
        resources: [],
        prompts: [],
        lastError: null,
      }));
      this.emit({ notice: `已断开 MCP 服务「${name}」。` });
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
}

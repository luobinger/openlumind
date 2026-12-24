/**
 * MCP 服务配置解析、序列化、校验与连接参数构建（纯 TS，脱离 React）。
 * 依赖边界：仅依赖 `core/ipc` 类型；禁止依赖 React 或其他 `features/*`。
 */

import type { McpUserConfig } from "../../core/ipc";

export type McpTransportType = "stdio" | "sse" | "http";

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
  const lowered = name.toLowerCase();
  if (
    existingNames.some(
      (existing) =>
        existing !== previousName && existing.toLowerCase() === lowered,
    )
  ) {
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

/**
 * 解析历史配置时保持兼容：`disabled` 中的精确名称只作用于同名服务；没有精确同名服务时，
 * 仅当它忽略大小写后只命中一个服务，才作为旧数据作用于该服务。若磁盘已经存在
 * `global`/`Global` 这类冲突记录，含义不明的旧条目不会跨服务误停用。
 */
export function disabledEntryTargetsServer(
  entry: string,
  serverName: string,
  serverNames: readonly string[],
): boolean {
  if (entry === serverName) {
    return true;
  }
  if (serverNames.includes(entry)) {
    return false;
  }
  const lowered = entry.toLowerCase();
  const matches = serverNames.filter((name) => name.toLowerCase() === lowered);
  return matches.length === 1 && matches[0] === serverName;
}

export function isMcpServerDisabled(
  serverName: string,
  disabled: readonly string[],
  serverNames: readonly string[],
): boolean {
  return disabled.some((entry) =>
    disabledEntryTargetsServer(entry, serverName, serverNames),
  );
}

export function removeDisabledEntriesForServer(
  disabled: readonly string[],
  serverName: string,
  serverNames: readonly string[],
  options: { includeOrphan?: boolean } = {},
): string[] {
  const lowered = serverName.toLowerCase();
  return disabled.filter((entry) => {
    if (entry === serverName) {
      return false;
    }
    if (disabledEntryTargetsServer(entry, serverName, serverNames)) {
      return false;
    }
    if (!options.includeOrphan || entry.toLowerCase() !== lowered) {
      return true;
    }
    return serverNames.some(
      (name) => name !== serverName && name.toLowerCase() === lowered,
    );
  });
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

export function isPlainMcpRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cloneJsonValue<T>(value: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * 基于 `McpUserConfig.document`（优先）或旧版投影克隆完整 JSON 文档。
 * 若磁盘顶层存在合法 JSON 但不是对象（如数组/字符串/数字），非 force 时拒绝覆盖以防丢数据。
 */
export function cloneMcpBaseDocument(
  raw: McpUserConfig,
  options: { force?: boolean } = {},
): Record<string, unknown> {
  const docValue = (raw as { document?: unknown }).document;
  if (docValue !== undefined && docValue !== null) {
    if (!isPlainMcpRecord(docValue)) {
      if (options.force) {
        return { mcpServers: {} };
      }
      throw new Error(
        "磁盘上的 mcp.json 顶层不是 JSON 对象，已阻止覆盖保存以防止数据丢失。",
      );
    }
    return cloneJsonValue(docValue);
  }

  const servers = isPlainMcpRecord(raw.servers) ? cloneJsonValue(raw.servers) : {};
  const disabled = Array.isArray(raw.disabled) ? cloneJsonValue(raw.disabled) : [];
  return disabled.length > 0 ? { mcpServers: servers, disabled } : { mcpServers: servers };
}

/**
 * 选择要原地更新的服务表键名：优先保留已有对象型 `mcpServers`，否则保留已有 `servers`（VS Code 风格）。
 */
export function resolveMcpServersKey(
  doc: Record<string, unknown>,
  options: { force?: boolean } = {},
): "mcpServers" | "servers" {
  if (isPlainMcpRecord(doc.mcpServers)) {
    return "mcpServers";
  }
  if (isPlainMcpRecord(doc.servers)) {
    return "servers";
  }
  if (!options.force) {
    if (Object.prototype.hasOwnProperty.call(doc, "mcpServers")) {
      throw new Error(
        "磁盘上的 mcp.json 中 mcpServers 字段不是 JSON 对象，已阻止覆盖保存以防止数据丢失。",
      );
    }
    if (Object.prototype.hasOwnProperty.call(doc, "servers")) {
      throw new Error(
        "磁盘上的 mcp.json 中 servers 字段不是 JSON 对象，已阻止覆盖保存以防止数据丢失。",
      );
    }
  }
  return "mcpServers";
}

/**
 * 读取文档中的原始 `disabled` 数组，保留元素顺序及未知条目。
 * 非数组时（非 force）拒绝覆盖以防损坏外部配置结构。
 */
export function readRawMcpDisabled(
  doc: Record<string, unknown>,
  options: { force?: boolean } = {},
): unknown[] {
  if (!Object.prototype.hasOwnProperty.call(doc, "disabled")) {
    return [];
  }
  if (Array.isArray(doc.disabled)) {
    return [...doc.disabled];
  }
  if (options.force) {
    return [];
  }
  throw new Error(
    "磁盘上的 mcp.json 中 disabled 字段不是数组，已阻止覆盖保存以防止数据丢失。",
  );
}

/**
 * 在既有服务条目 JSON 对象上仅 patch 表单可编辑字段，完整保留未知字段与嵌套元数据。
 */
export function patchMcpServerEntry(
  existing: unknown,
  draft: McpServerDraft,
): Record<string, unknown> {
  const normalized = normalizeMcpDraft(draft);
  const entry = isPlainMcpRecord(existing) ? cloneJsonValue(existing) : {};

  if (normalized.transport === "stdio") {
    entry.type = "stdio";
    entry.command = normalized.command;
    if (normalized.args.length > 0) {
      entry.args = [...normalized.args];
    } else {
      delete entry.args;
    }
    if (Object.keys(normalized.env).length > 0) {
      entry.env = { ...normalized.env };
    } else {
      delete entry.env;
    }
    if (normalized.cwd.trim()) {
      entry.cwd = normalized.cwd.trim();
    } else {
      delete entry.cwd;
    }
    if (normalized.remote) {
      entry.remote = true;
    } else {
      delete entry.remote;
    }
    delete entry.url;
    delete entry.headers;
  } else {
    entry.type = normalized.transport;
    entry.url = normalized.url;
    entry.remote = true;
    if (Object.keys(normalized.headers).length > 0) {
      entry.headers = { ...normalized.headers };
    } else {
      delete entry.headers;
    }
    if (Object.keys(normalized.env).length > 0) {
      entry.env = { ...normalized.env };
    } else {
      delete entry.env;
    }
    delete entry.command;
    delete entry.args;
    delete entry.cwd;
  }

  return entry;
}

export function serializeMcpDocument(doc: Record<string, unknown>): string {
  return JSON.stringify(doc, null, 2);
}

export function normalizeMcpDraft(draft: McpServerDraft): McpServerConfig {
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

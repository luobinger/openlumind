import type { JsonValue, McpUserConfig } from "../../core/ipc";
import {
  isMcpServerDisabled,
  normalizeMcpDraft,
  parseMcpUserConfig,
  removeDisabledEntriesForServer,
  serializeMcpUserConfig,
  validateMcpServerDraft,
  type McpServerConfig,
  type McpServerDraft,
} from "./mcpConfig";
import type { McpConfigMutation } from "./mcpStoreHelpers";

export interface McpConfigMutationResult {
  readonly configs: readonly McpServerConfig[];
  readonly disabled: readonly string[];
  readonly changed: boolean;
  readonly previousName?: string;
  readonly targetName?: string;
  readonly normalized?: McpServerConfig;
}

function sortNames(names: readonly string[]): string[] {
  return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));
}

function rawServers(configs: readonly McpServerConfig[]): JsonValue {
  const parsed = JSON.parse(serializeMcpUserConfig(configs, [])) as {
    mcpServers?: JsonValue;
  };
  return parsed.mcpServers ?? {};
}

function nextConfig(
  raw: McpUserConfig,
  configs: readonly McpServerConfig[],
  disabled: readonly string[],
): McpUserConfig {
  return {
    ...raw,
    servers: rawServers(configs),
    disabled: sortNames(disabled),
    parseError: null,
  };
}

function blockedParseError(raw: McpUserConfig, force?: boolean): void {
  if (raw.parseError && !force) {
    throw new Error(
      "磁盘上的 mcp.json 当前存在解析错误，已阻止覆盖保存以防止数据丢失。请先修复文件或确认强制覆盖。",
    );
  }
}

export function upsertMcpConfigMutation(
  raw: McpUserConfig,
  draft: McpServerDraft,
  options: { previousName?: string; force?: boolean } = {},
): McpConfigMutation<McpConfigMutationResult> {
  blockedParseError(raw, options.force);
  const parsed = parseMcpUserConfig(raw);
  const existingNames = parsed.servers.map((server) => server.name);
  const validationError = validateMcpServerDraft(
    draft,
    existingNames,
    options.previousName,
  );
  if (validationError) {
    throw new Error(validationError);
  }

  const normalized = normalizeMcpDraft(draft);
  const targetName = options.previousName?.trim();
  const previous = targetName
    ? parsed.servers.find((server) => server.name === targetName)
    : undefined;
  let configs: McpServerConfig[] = previous
    ? parsed.servers.map((server) =>
        server.name === targetName ? normalized : server,
      )
    : [...parsed.servers, normalized];
  configs = configs.sort((a, b) => a.name.localeCompare(b.name));

  let disabled = [...parsed.disabled];
  if (targetName) {
    disabled = removeDisabledEntriesForServer(disabled, targetName, existingNames);
  }
  disabled = removeDisabledEntriesForServer(
    disabled,
    normalized.name,
    existingNames,
    { includeOrphan: !existingNames.includes(normalized.name) },
  );
  disabled = sortNames(disabled);

  return {
    result: {
      configs,
      disabled,
      changed: true,
      previousName: targetName,
      targetName: normalized.name,
      normalized,
    },
    next: nextConfig(raw, configs, disabled),
    text: serializeMcpUserConfig(configs, disabled),
  };
}

export function removeMcpConfigMutation(
  raw: McpUserConfig,
  name: string,
  options: { force?: boolean } = {},
): McpConfigMutation<McpConfigMutationResult> {
  blockedParseError(raw, options.force);
  const parsed = parseMcpUserConfig(raw);
  if (!parsed.servers.some((server) => server.name === name)) {
    return {
      result: {
        configs: parsed.servers,
        disabled: parsed.disabled,
        changed: false,
      },
      next: raw,
    };
  }
  const existingNames = parsed.servers.map((server) => server.name);
  const configs = parsed.servers.filter((server) => server.name !== name);
  const disabled = sortNames(
    removeDisabledEntriesForServer(parsed.disabled, name, existingNames),
  );
  return {
    result: {
      configs,
      disabled,
      changed: true,
      targetName: name,
    },
    next: nextConfig(raw, configs, disabled),
    text: serializeMcpUserConfig(configs, disabled),
  };
}

export function setMcpEnabledMutation(
  raw: McpUserConfig,
  name: string,
  enabled: boolean,
  options: { force?: boolean } = {},
): McpConfigMutation<McpConfigMutationResult> {
  blockedParseError(raw, options.force);
  const parsed = parseMcpUserConfig(raw);
  const server = parsed.servers.find((entry) => entry.name === name);
  if (!server) {
    return {
      result: {
        configs: parsed.servers,
        disabled: parsed.disabled,
        changed: false,
        targetName: name,
      },
      next: raw,
    };
  }
  const existingNames = parsed.servers.map((entry) => entry.name);
  const wasDisabled = isMcpServerDisabled(name, parsed.disabled, existingNames);
  let disabled = [...parsed.disabled];
  if (enabled) {
    disabled = removeDisabledEntriesForServer(disabled, name, existingNames);
  } else if (!wasDisabled) {
    disabled.push(name);
  }
  disabled = sortNames(disabled);
  const changed = enabled ? wasDisabled : !wasDisabled;

  return {
    result: {
      configs: parsed.servers,
      disabled,
      changed,
      targetName: name,
    },
    next: nextConfig(raw, parsed.servers, disabled),
    ...(changed ? { text: serializeMcpUserConfig(parsed.servers, disabled) } : {}),
  };
}

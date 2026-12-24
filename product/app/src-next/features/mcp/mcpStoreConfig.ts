import type { JsonValue, McpUserConfig } from "../../core/ipc";
import {
  cloneMcpBaseDocument,
  isMcpServerDisabled,
  isPlainMcpRecord,
  normalizeMcpDraft,
  parseMcpUserConfig,
  patchMcpServerEntry,
  readRawMcpDisabled,
  removeDisabledEntriesForServer,
  resolveMcpServersKey,
  serializeMcpDocument,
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

function stringDisabledEntries(items: readonly unknown[]): string[] {
  return Array.from(
    new Set(
      items
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

function filterRawDisabled(
  rawDisabled: readonly unknown[],
  keep: (name: string) => boolean,
): { items: unknown[]; removed: boolean } {
  const items: unknown[] = [];
  let removed = false;
  for (const item of rawDisabled) {
    if (typeof item !== "string") {
      items.push(item);
      continue;
    }
    const trimmed = item.trim();
    if (!trimmed || keep(trimmed)) {
      items.push(item);
    } else {
      removed = true;
    }
  }
  return { items, removed };
}

function applyRawDisabled(
  doc: Record<string, unknown>,
  rawDisabled: readonly unknown[],
): void {
  if (rawDisabled.length > 0) {
    doc.disabled = rawDisabled;
  } else {
    delete doc.disabled;
  }
}

function nextConfig(
  raw: McpUserConfig,
  doc: Record<string, unknown>,
  serversMap: Record<string, unknown>,
  disabled: readonly string[],
): McpUserConfig {
  return {
    ...raw,
    servers: serversMap as JsonValue,
    disabled: sortNames(disabled),
    document: doc as JsonValue,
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

  const doc = cloneMcpBaseDocument(raw, { force: options.force });
  const serversKey = resolveMcpServersKey(doc, { force: options.force });
  const serversMap = isPlainMcpRecord(doc[serversKey])
    ? (doc[serversKey] as Record<string, unknown>)
    : {};
  doc[serversKey] = serversMap;

  const normalized = normalizeMcpDraft(draft);
  const targetName = options.previousName?.trim();
  const previous = targetName
    ? parsed.servers.find((server) => server.name === targetName)
    : undefined;
  const previousRaw =
    targetName && Object.prototype.hasOwnProperty.call(serversMap, targetName)
      ? serversMap[targetName]
      : Object.prototype.hasOwnProperty.call(serversMap, normalized.name)
        ? serversMap[normalized.name]
        : undefined;

  if (targetName && targetName !== normalized.name && previous) {
    delete serversMap[targetName];
  }
  serversMap[normalized.name] = patchMcpServerEntry(previousRaw, draft);

  let configs: McpServerConfig[] = previous
    ? parsed.servers.map((server) =>
        server.name === targetName ? normalized : server,
      )
    : [...parsed.servers, normalized];
  configs = configs.sort((a, b) => a.name.localeCompare(b.name));

  let disabledKeep = [...parsed.disabled];
  if (targetName) {
    disabledKeep = removeDisabledEntriesForServer(
      disabledKeep,
      targetName,
      existingNames,
    );
  }
  disabledKeep = removeDisabledEntriesForServer(
    disabledKeep,
    normalized.name,
    existingNames,
    { includeOrphan: !existingNames.includes(normalized.name) },
  );
  const keepSet = new Set(disabledKeep);
  if (Object.prototype.hasOwnProperty.call(doc, "disabled")) {
    const rawDisabled = readRawMcpDisabled(doc, { force: options.force });
    const filtered = filterRawDisabled(rawDisabled, (name) => keepSet.has(name));
    if (filtered.removed) {
      applyRawDisabled(doc, filtered.items);
    }
  }
  const disabled = sortNames(disabledKeep);

  return {
    result: {
      configs,
      disabled,
      changed: true,
      previousName: targetName,
      targetName: normalized.name,
      normalized,
    },
    next: nextConfig(raw, doc, serversMap, disabled),
    text: serializeMcpDocument(doc),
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
  const doc = cloneMcpBaseDocument(raw, { force: options.force });
  const serversKey = resolveMcpServersKey(doc, { force: options.force });
  const serversMap = isPlainMcpRecord(doc[serversKey])
    ? (doc[serversKey] as Record<string, unknown>)
    : {};
  doc[serversKey] = serversMap;
  delete serversMap[name];

  const existingNames = parsed.servers.map((server) => server.name);
  const configs = parsed.servers.filter((server) => server.name !== name);
  const keepSet = new Set(
    removeDisabledEntriesForServer(parsed.disabled, name, existingNames),
  );
  if (Object.prototype.hasOwnProperty.call(doc, "disabled")) {
    const rawDisabled = readRawMcpDisabled(doc, { force: options.force });
    const filtered = filterRawDisabled(rawDisabled, (item) => keepSet.has(item));
    if (filtered.removed) {
      applyRawDisabled(doc, filtered.items);
    }
  }
  const disabled = sortNames(Array.from(keepSet));

  return {
    result: {
      configs,
      disabled,
      changed: true,
      targetName: name,
    },
    next: nextConfig(raw, doc, serversMap, disabled),
    text: serializeMcpDocument(doc),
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
  const changed = enabled ? wasDisabled : !wasDisabled;
  if (!changed) {
    return {
      result: {
        configs: parsed.servers,
        disabled: sortNames(parsed.disabled),
        changed: false,
        targetName: name,
      },
      next: raw,
    };
  }

  const doc = cloneMcpBaseDocument(raw, { force: options.force });
  const serversKey = resolveMcpServersKey(doc, { force: options.force });
  const serversMap = isPlainMcpRecord(doc[serversKey])
    ? (doc[serversKey] as Record<string, unknown>)
    : {};
  const rawDisabled = readRawMcpDisabled(doc, { force: options.force });

  let nextRawDisabled: unknown[];
  if (enabled) {
    const keepSet = new Set(
      removeDisabledEntriesForServer(parsed.disabled, name, existingNames),
    );
    nextRawDisabled = filterRawDisabled(rawDisabled, (item) =>
      keepSet.has(item),
    ).items;
  } else {
    nextRawDisabled = [...rawDisabled, name];
  }
  applyRawDisabled(doc, nextRawDisabled);
  const disabled = sortNames(stringDisabledEntries(nextRawDisabled));

  return {
    result: {
      configs: parsed.servers,
      disabled,
      changed: true,
      targetName: name,
    },
    next: nextConfig(raw, doc, serversMap, disabled),
    text: serializeMcpDocument(doc),
  };
}

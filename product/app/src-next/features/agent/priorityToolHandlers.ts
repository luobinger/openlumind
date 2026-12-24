/**
 * 目录 `fs` / `mcp_server` / `git` / `update_plan` 工具的真实分发处理器（P0-3 第一批）。
 * 从 desktopToolExtraHandlers 拆出以保持单文件行数边界；依赖边界仅同域 agent 模块与 core/ipc 类型。
 */

import type { createIpcClient } from "../../core/ipc";
import { makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";
import type { ExtraHandlerHelpers } from "./desktopToolExtraHandlers";

type FullIpcClient = ReturnType<typeof createIpcClient>;

function pickStr(raw: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val;
    }
  }
  return undefined;
}

function stringifyResult(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export interface DesktopGitIpcPort
  extends Partial<
    Pick<
      FullIpcClient["git"],
      | "status" | "diff" | "show" | "log" | "commit" | "stageAll" | "commitPaths"
      | "branches" | "checkout" | "push" | "pull" | "blame" | "stash" | "stashPop"
      | "stashList" | "conflicts" | "clone"
      | "worktreeList" | "worktreeAdd" | "worktreeRemove"
    >
  > {}

export interface DesktopChecklistStepLike {
  readonly stepId?: string;
  readonly status?: string;
  readonly version?: number;
  readonly userOverride?: boolean;
}

export interface DesktopChecklistWriteLike {
  readonly applied?: boolean;
  readonly reason?: string | null;
  readonly step?: DesktopChecklistStepLike;
}

export interface DesktopChecklistIpcPort {
  read?(args: { sessionId: string }): Promise<DesktopChecklistStepLike[]>;
  write?(args: {
    sessionId: string;
    stepId: string;
    status: string;
    version?: number | null;
    userOverride?: boolean | null;
    lastOperationId?: string | null;
    operationState?: string | null;
  }): Promise<DesktopChecklistWriteLike>;
}

export interface DesktopFsIpcPort {
  deletePath?(args: { path: string }): Promise<void>;
  renamePath?(args: { from: string; to: string }): Promise<void>;
  copyPath?(args: { from: string; to: string }): Promise<void>;
  createDir?(args: { path: string }): Promise<void>;
  readLogTail?(args: { path: string; lines?: number | null; maxBytes?: number | null }): Promise<string>;
}

export interface DesktopLspQueryArgs {
  path: string;
  line?: number;
  column?: number;
  symbol?: string;
  workspaceRoot: string;
  signal?: AbortSignal;
}

export interface DesktopLspIpcPort {
  diagnostics?(args: DesktopLspQueryArgs): Promise<unknown>;
  definition?(args: DesktopLspQueryArgs): Promise<unknown>;
  references?(args: DesktopLspQueryArgs): Promise<unknown>;
  hover?(args: DesktopLspQueryArgs): Promise<unknown>;
  symbols?(args: DesktopLspQueryArgs): Promise<unknown>;
}

export interface DesktopMcpServerConfigPort {
  userConfig?(): Promise<{
    path?: string;
    revision?: string;
    servers?: unknown;
    disabled?: unknown;
    parseError?: string | null;
  }>;
  saveUserConfig?(args: {
    text: string;
    force?: boolean | null;
    expectedRevision?: string | null;
  }): Promise<string>;
}

/**
 * 目录 `fs` 工具：把 delete/move/copy/mkdir 映射到现有 files IPC。
 * 每个动作都先解析工作区路径；端口缺失时返回 attempted=false，绝不假称成功。
 */
export async function handleFsTool(
  files: DesktopFsIpcPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  const action = (pickStr(h.raw, "action", "op") ?? "").trim().toLowerCase();
  const missing = (methodName: string) =>
    h.fail("PORT_UNAVAILABLE", `files IPC 端口缺少方法 ${methodName}，无法执行 fs ${action}。`, {
      attempted: false,
    });
  if (action === "delete") {
    if (!files?.deletePath) return missing("deletePath");
    const rawPath = pickStr(h.raw, "path", "file_path", "filePath");
    if (!rawPath) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
    const resolved = h.resolvePath(rawPath);
    if (!resolved) {
      return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法删除。", { attempted: false });
    }
    await files.deletePath({ path: resolved });
    return h.ok(`已删除 ${resolved}`, { mutated: true, raw: { command: "delete_path", path: resolved } });
  }
  if (action === "move") {
    if (!files?.renamePath) return missing("renamePath");
    const fromRaw = pickStr(h.raw, "from", "path");
    const toRaw = pickStr(h.raw, "to", "dest");
    if (!fromRaw || !toRaw) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required arguments: from and to");
    }
    const from = h.resolvePath(fromRaw);
    const to = h.resolvePath(toRaw);
    if (!from || !to) {
      return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法移动。", { attempted: false });
    }
    await files.renamePath({ from, to });
    return h.ok(`已移动 ${from} → ${to}`, { mutated: true, raw: { command: "rename_path", from, to } });
  }
  if (action === "copy") {
    if (!files?.copyPath) return missing("copyPath");
    const fromRaw = pickStr(h.raw, "from", "path");
    const toRaw = pickStr(h.raw, "to", "dest");
    if (!fromRaw || !toRaw) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required arguments: from and to");
    }
    const from = h.resolvePath(fromRaw);
    const to = h.resolvePath(toRaw);
    if (!from || !to) {
      return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法复制。", { attempted: false });
    }
    await files.copyPath({ from, to });
    return h.ok(`已复制 ${from} → ${to}`, { mutated: true, raw: { command: "copy_path", from, to } });
  }
  if (action === "mkdir") {
    if (!files?.createDir) return missing("createDir");
    const rawPath = pickStr(h.raw, "path", "dir", "directory");
    if (!rawPath) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
    const resolved = h.resolvePath(rawPath);
    if (!resolved) {
      return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法创建目录。", { attempted: false });
    }
    await files.createDir({ path: resolved });
    return h.ok(`已创建目录 ${resolved}`, { mutated: true, raw: { command: "create_dir", path: resolved } });
  }
  return h.fail(
    "UNSUPPORTED_TOOL_ACTION",
    `fs action "${action || "(empty)"}" 尚未在 Next 接通。未执行。`,
    { attempted: false },
  );
}

interface McpUserConfigLike {
  readonly path?: string;
  readonly revision?: string;
  readonly servers?: unknown;
  readonly disabled?: unknown;
  readonly document?: unknown;
  readonly parseError?: string | null;
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function cloneJsonRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  try {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  } catch {
    return { ...(value as Record<string, unknown>) };
  }
}

const MCP_CONFIG_CONFLICT = "MCP_CONFIG_CONFLICT";
const MCP_CONFIG_CAS_ATTEMPTS = 5;

function isMcpConfigConflict(error: unknown): boolean {
  return String(error instanceof Error ? error.message : error).includes(
    MCP_CONFIG_CONFLICT,
  );
}

function disabledTargetsServer(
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

function isDisabled(
  serverName: string,
  disabled: readonly string[],
  serverNames: readonly string[],
): boolean {
  return disabled.some((entry) =>
    disabledTargetsServer(entry, serverName, serverNames),
  );
}

function removeDisabledForServer(
  disabled: readonly string[],
  serverName: string,
  serverNames: readonly string[],
): string[] {
  const lowered = serverName.toLowerCase();
  return disabled.filter((entry) => {
    if (disabledTargetsServer(entry, serverName, serverNames)) {
      return false;
    }
    if (entry.toLowerCase() !== lowered) {
      return true;
    }
    return serverNames.some(
      (name) => name !== serverName && name.toLowerCase() === lowered,
    );
  });
}

/**
 * 目录 `mcp_server` 工具：只管理用户自己的 `~/.openlumind/mcp.json`（经 mcp_user_config /
 * mcp_save_user_config 真实 IPC）。配置解析失败时拒绝覆盖写；仓库自带 .mcp.json 不在管理范围。
 */
export async function handleMcpServerConfigTool(
  mcp: DesktopMcpServerConfigPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!mcp?.userConfig || !mcp.saveUserConfig) {
    return h.fail("PORT_UNAVAILABLE", "mcp IPC 端口缺少 userConfig/saveUserConfig 方法。", { attempted: false });
  }
  const action = (pickStr(h.raw, "action", "op") ?? "list").trim().toLowerCase();
  let cfg: McpUserConfigLike;
  try {
    cfg = ((await mcp.userConfig()) ?? {}) as McpUserConfigLike;
  } catch (error) {
    return h.fail("MCP_CONFIG_READ_FAILED", `读取用户 MCP 配置失败：${String(error)}`, { attempted: true });
  }
  const servers = cloneJsonRecord(cfg.servers);
  const disabled = Array.isArray(cfg.disabled)
    ? cfg.disabled.map((item) => String(item ?? "").trim()).filter(Boolean)
    : [];
  const cfgPath = typeof cfg.path === "string" && cfg.path.trim() ? cfg.path : "~/.openlumind/mcp.json";
  const parseError = typeof cfg.parseError === "string" && cfg.parseError.trim() ? cfg.parseError : null;

  if (action === "list") {
    const names = Object.keys(servers).sort();
    const lines = names.map((name) => {
      const entry = asPlainRecord(servers[name]) ?? {};
      const url = typeof entry.url === "string" ? entry.url : "";
      const args = Array.isArray(entry.args) ? entry.args.map((item) => String(item ?? "")) : [];
      const command = typeof entry.command === "string" ? entry.command : "";
      const how = url || [command, ...args].filter(Boolean).join(" ");
      const meta = asPlainRecord(entry.__openlumind) ?? {};
      const marks = [isDisabled(name, disabled, names) ? "已停用" : "已启用"];
      if (String(meta.approve ?? "").toLowerCase() === "ask") marks.push("每次调用先问用户");
      if (String(meta.addedBy ?? "") === "agent") marks.push("由 Agent 添加");
      return `- ${name}: ${how || "(没写命令/URL)"} [${marks.join("、")}]`;
    });
    const body = parseError
      ? `你的 MCP 配置（${cfgPath}）当前存在解析错误，未列出服务：${parseError}`
      : lines.length
        ? `你自己的 MCP 配置（${cfgPath}）:\n${lines.join("\n")}\n\n仓库自带的 .mcp.json 不在这份里，也不由这个工具管理。`
        : `你自己的 MCP 配置里还没有任何服务（${cfgPath}）。`;
    return h.ok(body, { raw: { command: "mcp_user_config", path: cfgPath, count: names.length, parseError } });
  }

  if (action === "search") {
    return h.fail("UNSUPPORTED_TOOL_ACTION", "mcp_server search 尚未在 Next 接通（无目录检索后端）。未执行。", {
      attempted: false,
    });
  }
  if (!["add", "remove", "enable", "disable"].includes(action)) {
    return h.fail("UNSUPPORTED_TOOL_ACTION", `mcp_server action "${action || "(empty)"}" 尚未在 Next 接通。未执行。`, {
      attempted: false,
    });
  }
  if (parseError) {
    return h.fail(
      "MCP_CONFIG_PARSE_ERROR",
      `磁盘上的 mcp.json 存在解析错误，已拒绝覆盖写入以免丢失配置：${parseError}`,
      { attempted: false },
    );
  }
  const name = pickStr(h.raw, "name");
  if (!name) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: name");

  let entry: Record<string, unknown> | null = null;
  let existed = false;
  if (action === "add") {
    const command = pickStr(h.raw, "command");
    const url = pickStr(h.raw, "url");
    if (Boolean(command) === Boolean(url)) {
      return makeInvalidArgumentsReceipt(
        h.operationId,
        h.toolName,
        h.call,
        "mcp_server add requires exactly one of command or url",
      );
    }
    entry = url
      ? { url }
      : {
          command,
          ...(Array.isArray(h.raw.args) && h.raw.args.length
            ? { args: h.raw.args.map((item) => String(item ?? "")) }
            : {}),
        };
    const env = asPlainRecord(h.raw.env);
    if (env && Object.keys(env).length > 0) entry.env = env;
    // 与 Legacy 一致：Agent 新增的服务默认每次调用先问用户，并标记来源。
    entry.__openlumind = { approve: "ask", addedBy: "agent" };
    existed = Object.prototype.hasOwnProperty.call(servers, name);
  }

  if (
    action === "remove" &&
    !Object.prototype.hasOwnProperty.call(servers, name)
  ) {
    return h.fail(
      "MCP_SERVER_NOT_FOUND",
      `你自己的配置里没有「${name}」。仓库自带的服务不由这个工具删——它们跟着 git 仓库来，要停用请用 action=disable。`,
      { attempted: false },
    );
  }

  for (let attempt = 1; attempt <= MCP_CONFIG_CAS_ATTEMPTS; attempt += 1) {
    let current: McpUserConfigLike;
    try {
      current = ((await mcp.userConfig()) ?? {}) as McpUserConfigLike;
    } catch (error) {
      return h.fail(
        "MCP_CONFIG_READ_FAILED",
        `读取用户 MCP 配置失败：${String(error)}`,
        { attempted: true },
      );
    }
    const currentServers = cloneJsonRecord(current.servers);
    const currentDisabled = Array.isArray(current.disabled)
      ? current.disabled.map((item) => String(item ?? "").trim()).filter(Boolean)
      : [];
    const currentPath =
      typeof current.path === "string" && current.path.trim()
        ? current.path
        : cfgPath;
    const currentParseError =
      typeof current.parseError === "string" && current.parseError.trim()
        ? current.parseError
        : null;
    if (currentParseError) {
      return h.fail(
        "MCP_CONFIG_PARSE_ERROR",
        `磁盘上的 mcp.json 存在解析错误，已拒绝覆盖写入以免丢失配置：${currentParseError}`,
        { attempted: false },
      );
    }

    if (current.document !== undefined && current.document !== null && !asPlainRecord(current.document)) {
      return h.fail(
        "MCP_CONFIG_UNSUPPORTED_STRUCTURE",
        "磁盘上的 mcp.json 顶层不是 JSON 对象，已拒绝覆盖写入以防止数据丢失。",
        { attempted: false },
      );
    }
    const baseDoc = asPlainRecord(current.document)
      ? cloneJsonRecord(current.document)
      : {
          mcpServers: cloneJsonRecord(currentServers),
          ...(currentDisabled.length > 0 ? { disabled: [...currentDisabled] } : {}),
        };
    let serversKey: "mcpServers" | "servers" = "mcpServers";
    if (asPlainRecord(baseDoc.mcpServers)) {
      serversKey = "mcpServers";
    } else if (asPlainRecord(baseDoc.servers)) {
      serversKey = "servers";
    } else if (
      Object.prototype.hasOwnProperty.call(baseDoc, "mcpServers") ||
      Object.prototype.hasOwnProperty.call(baseDoc, "servers")
    ) {
      return h.fail(
        "MCP_CONFIG_UNSUPPORTED_STRUCTURE",
        "磁盘上的 mcp.json 服务表不是 JSON 对象，已拒绝覆盖写入以防止数据丢失。",
        { attempted: false },
      );
    }
    if (
      Object.prototype.hasOwnProperty.call(baseDoc, "disabled") &&
      !Array.isArray(baseDoc.disabled)
    ) {
      return h.fail(
        "MCP_CONFIG_UNSUPPORTED_STRUCTURE",
        "磁盘上的 mcp.json 中 disabled 字段不是数组，已拒绝覆盖写入以防止数据丢失。",
        { attempted: false },
      );
    }

    const docServers = asPlainRecord(baseDoc[serversKey])
      ? (baseDoc[serversKey] as Record<string, unknown>)
      : {};
    baseDoc[serversKey] = docServers;
    const rawDisabled = Array.isArray(baseDoc.disabled) ? [...baseDoc.disabled] : [];
    const serverNames = Object.keys(currentServers);
    let changed = true;

    if (action === "add") {
      const caseCollision = serverNames.find(
        (serverName) =>
          serverName !== name && serverName.toLowerCase() === name.toLowerCase(),
      );
      if (caseCollision) {
        return h.fail(
          "MCP_CONFIG_NAME_CONFLICT",
          `服务「${name}」与现有服务「${caseCollision}」仅大小写不同，已拒绝创建重复服务。`,
          { attempted: false },
        );
      }
      if (!existed && Object.prototype.hasOwnProperty.call(currentServers, name)) {
        return h.fail(
          "MCP_CONFIG_CONFLICT",
          `服务「${name}」在你读取后被另一个操作创建，已拒绝覆盖。`,
          { attempted: true },
        );
      }
      const existingEntry = asPlainRecord(docServers[name]);
      const mergedEntry = existingEntry ? { ...existingEntry } : {};
      const nextUrl = typeof entry!.url === "string" ? entry!.url : undefined;
      if (nextUrl) {
        mergedEntry.url = nextUrl;
        delete mergedEntry.command;
        delete mergedEntry.args;
        delete mergedEntry.cwd;
      } else {
        mergedEntry.command = entry!.command;
        if (Array.isArray(entry!.args) && entry!.args.length) {
          mergedEntry.args = entry!.args;
        } else {
          delete mergedEntry.args;
        }
        delete mergedEntry.url;
        delete mergedEntry.headers;
      }
      if (entry!.env) {
        mergedEntry.env = entry!.env;
      } else if (Object.prototype.hasOwnProperty.call(h.raw, "env")) {
        delete mergedEntry.env;
      }
      const existingMeta = asPlainRecord(mergedEntry.__openlumind) ?? {};
      mergedEntry.__openlumind = { ...existingMeta, approve: "ask", addedBy: "agent" };
      docServers[name] = mergedEntry;
    } else if (action === "remove") {
      if (!Object.prototype.hasOwnProperty.call(currentServers, name)) {
        return h.fail(
          "MCP_SERVER_NOT_FOUND",
          `服务「${name}」已被另一个操作删除。`,
          { attempted: true },
        );
      }
      delete docServers[name];
      if (Object.prototype.hasOwnProperty.call(baseDoc, "disabled")) {
        const keepSet = new Set(removeDisabledForServer(currentDisabled, name, serverNames));
        const nextRawDisabled = rawDisabled.filter(
          (item) => typeof item !== "string" || !item.trim() || keepSet.has(item.trim()),
        );
        if (nextRawDisabled.length > 0) baseDoc.disabled = nextRawDisabled;
        else delete baseDoc.disabled;
      }
    } else {
      const wantDisabled = action === "disable";
      const present = isDisabled(name, currentDisabled, serverNames);
      if (present === wantDisabled) {
        return h.ok(
          `服务「${name}」已经是${wantDisabled ? "停用" : "启用"}状态（${currentPath}）。`,
          {
            mutated: false,
            raw: {
              command: "mcp_save_user_config",
              path: currentPath,
              name,
              changed: false,
            },
          },
        );
      }
      const keepSet = wantDisabled
        ? null
        : new Set(removeDisabledForServer(currentDisabled, name, serverNames));
      const nextRawDisabled = wantDisabled
        ? [...rawDisabled, name]
        : rawDisabled.filter((item) => {
            if (typeof item !== "string") return true;
            const trimmed = item.trim();
            return !trimmed || keepSet!.has(trimmed);
          });
      if (nextRawDisabled.length > 0) baseDoc.disabled = nextRawDisabled;
      else delete baseDoc.disabled;
    }

    const doc = baseDoc;
    const revision =
      typeof current.revision === "string" && current.revision.trim()
        ? current.revision.trim()
        : null;
    let savedPath: string;
    try {
      savedPath = await mcp.saveUserConfig!({
        text: JSON.stringify(doc, null, 2),
        force: null,
        ...(revision ? { expectedRevision: revision } : {}),
      });
    } catch (error) {
      if (isMcpConfigConflict(error) && attempt < MCP_CONFIG_CAS_ATTEMPTS) {
        continue;
      }
      return h.fail(
        isMcpConfigConflict(error) ? "MCP_CONFIG_CONFLICT" : "MCP_CONFIG_WRITE_FAILED",
        isMcpConfigConflict(error)
          ? `MCP 配置并发冲突重试耗尽：${String(error)}`
          : `写你的 MCP 配置失败：${String(error)}`,
        { attempted: true },
      );
    }

    if (action === "add") {
      return h.ok(
        `${existed ? "已覆盖" : "已加入"}服务「${name}」（写在 ${savedPath || currentPath}）。它的工具下一轮才会进入注册表；每次调用它的工具会先询问用户。`,
        {
          mutated: true,
          raw: {
            command: "mcp_save_user_config",
            path: savedPath || currentPath,
            name,
            existed,
          },
        },
      );
    }
    if (action === "remove") {
      return h.ok(
        `已从 ${savedPath || currentPath} 删掉服务「${name}」。已经连上的进程要到下次启动才完全退出。`,
        {
          mutated: true,
          raw: {
            command: "mcp_save_user_config",
            path: savedPath || currentPath,
            name,
          },
        },
      );
    }
    const wantDisabled = action === "disable";
    return h.ok(
      `服务「${name}」已${wantDisabled ? "停用" : "启用"}（写在 ${savedPath || currentPath} 的 disabled 清单）。下一轮生效。`,
      {
        mutated: true,
        raw: {
          command: "mcp_save_user_config",
          path: savedPath || currentPath,
          name,
          changed,
        },
      },
    );
  }
  return h.fail("MCP_CONFIG_CONFLICT", "MCP 配置并发冲突重试耗尽。", {
    attempted: true,
  });
}

/**
 * 目录 `git` 工具：把全部 15 个动作（含 worktree 列表/创建/移除）映射到现有 `ipc.git.*` 真实命令。
 */
export async function handleGitTool(
  git: DesktopGitIpcPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!git) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 git IPC 端口，无法执行 git。", { attempted: false });
  }
  const action = (pickStr(h.raw, "action", "op") ?? "status").trim().toLowerCase();
  const missing = (methodName: string) =>
    h.fail("PORT_UNAVAILABLE", `git IPC 端口缺少方法 ${methodName}，无法执行 git ${action}。`, {
      attempted: false,
    });
  const root = h.resolvePath(".");
  if (!root && action !== "clone") {
    return h.fail("NO_WORKSPACE", "未打开工作区，无法执行 git。", { attempted: false });
  }
  const relOf = (rawPath: string): string => {
    const clean = rawPath.replace(/\\/g, "/");
    const cleanRoot = String(root ?? "").replace(/\/+$/, "");
    if (cleanRoot && clean.startsWith(`${cleanRoot}/`)) return clean.slice(cleanRoot.length + 1);
    return clean.replace(/^\.\//, "");
  };

  if (action === "status") {
    if (!git.status) return missing("status");
    const res = await git.status({ root: root! });
    return h.ok(stringifyResult(res), { raw: { command: "git_status", result: res } });
  }
  if (action === "diff") {
    if (!git.diff) return missing("diff");
    const rawPath = pickStr(h.raw, "path");
    const res = await git.diff({
      root: root!,
      rel: rawPath ? relOf(rawPath) : null,
      staged: Boolean(h.raw.staged),
    });
    return h.ok(res || "(git diff 没有输出)", { raw: { command: "git_diff", result: res } });
  }
  if (action === "show") {
    if (!git.show) return missing("show");
    const rev = pickStr(h.raw, "rev");
    if (!rev) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: rev");
    const rawPath = pickStr(h.raw, "path");
    const res = await git.show({ root: root!, rev, rel: rawPath ? relOf(rawPath) : null });
    return h.ok(res || "(git show 没有输出)", { raw: { command: "git_show", result: res } });
  }
  if (action === "log") {
    if (!git.log) return missing("log");
    const count = typeof h.raw.count === "number" && Number.isFinite(h.raw.count) ? Math.max(1, Math.floor(h.raw.count)) : null;
    const all = typeof h.raw.all === "boolean" ? h.raw.all : null;
    const res = await git.log({ root: root!, count, all });
    return h.ok(stringifyResult(res), { raw: { command: "git_log", result: res } });
  }
  if (action === "commit") {
    if (!git.commit) return missing("commit");
    const rawMessage = pickStr(h.raw, "message");
    if (!rawMessage) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: message");
    const message = h.commitAttribution === true
      ? appendCommitAttribution(rawMessage)
      : rawMessage;
    const paths = Array.isArray(h.raw.paths) ? h.raw.paths.map((item) => String(item ?? "").trim()).filter(Boolean) : [];
    let res = "";
    if (paths.length > 0) {
      if (!git.commitPaths) return missing("commitPaths");
      res = await git.commitPaths({ root: root!, message, rels: paths.map(relOf) });
    } else {
      if (h.raw.all === true) {
        if (!git.stageAll) return missing("stageAll");
        await git.stageAll({ root: root! });
      }
      res = await git.commit({ root: root!, message });
    }
    return h.ok(`已提交：${message}\n${res || ""}`.trim(), {
      mutated: true,
      raw: { command: "git_commit", result: res },
    });
  }
  if (action === "branch") {
    const name = pickStr(h.raw, "name", "branch");
    if (name) {
      if (!git.checkout) return missing("checkout");
      await git.checkout({ root: root!, branch: name, create: Boolean(h.raw.create) });
      return h.ok(`${h.raw.create ? "已新建并切换到" : "已切换到"}分支 ${name}`, {
        mutated: true,
        raw: { command: "git_checkout", branch: name, create: Boolean(h.raw.create) },
      });
    }
    if (!git.branches) return missing("branches");
    const res = await git.branches({ root: root! });
    return h.ok(stringifyResult(res), { raw: { command: "git_branches", result: res } });
  }
  if (action === "push") {
    if (!git.push) return missing("push");
    const res = await git.push({ root: root! });
    return h.ok(res || "git push 完成", { mutated: true, raw: { command: "git_push", result: res } });
  }
  if (action === "pull") {
    if (!git.pull) return missing("pull");
    const res = await git.pull({ root: root! });
    return h.ok(res || "git pull 完成", { mutated: true, raw: { command: "git_pull", result: res } });
  }
  if (action === "blame") {
    if (!git.blame) return missing("blame");
    const rawPath = pickStr(h.raw, "path");
    if (!rawPath) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
    const res = await git.blame({ root: root!, rel: relOf(rawPath) });
    return h.ok(stringifyResult(res), { raw: { command: "git_blame", result: res } });
  }
  if (action === "stash") {
    if (!git.stash) return missing("stash");
    const res = await git.stash({ root: root! });
    return h.ok(res || "git stash 完成", { mutated: true, raw: { command: "git_stash", result: res } });
  }
  if (action === "stash_pop") {
    if (!git.stashPop) return missing("stashPop");
    const index = typeof h.raw.index === "number" && Number.isFinite(h.raw.index) ? Math.max(0, Math.floor(h.raw.index)) : null;
    const res = await git.stashPop({ root: root!, index });
    return h.ok(res || "git stash pop 完成", { mutated: true, raw: { command: "git_stash_pop", result: res } });
  }
  if (action === "stash_list") {
    if (!git.stashList) return missing("stashList");
    const res = await git.stashList({ root: root! });
    return h.ok(stringifyResult(res), { raw: { command: "git_stash_list", result: res } });
  }
  if (action === "conflicts") {
    if (!git.conflicts) return missing("conflicts");
    const res = await git.conflicts({ root: root! });
    return h.ok(stringifyResult(res), { raw: { command: "git_conflicts", result: res } });
  }
  if (action === "clone") {
    if (!git.clone) return missing("clone");
    const source = pickStr(h.raw, "source");
    const rawTarget = pickStr(h.raw, "target", "dest");
    if (!source || !rawTarget) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required arguments: source and target");
    }
    const target = rawTarget.startsWith("/") || /^[A-Za-z]:[\\/]/.test(rawTarget)
      ? rawTarget
      : h.resolvePath(rawTarget);
    if (!target) {
      return h.fail("NO_WORKSPACE", "当前没有打开工作区，无法把相对目录解析成绝对路径。", { attempted: false });
    }
    const res = await git.clone({ source, target });
    return h.ok(res || `git clone 完成：${target}`, { mutated: true, raw: { command: "git_clone", result: res } });
  }
  if (action === "worktree") {
    const name = pickStr(h.raw, "name");
    const rawPath = pickStr(h.raw, "path");
    if (name && rawPath) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "git worktree 不能同时传 name 与 path");
    }
    if (name) {
      if (name.includes("/") || name.includes("\\") || name === "." || name === ".." || name.includes("..")) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `非法的 worktree 名称：${name}`);
      }
      if (!git.worktreeAdd) return missing("worktreeAdd");
      const res = await git.worktreeAdd({ root: root!, name });
      return h.ok(res || `已创建 worktree：${name}`, {
        mutated: true,
        raw: { command: "git_worktree_add", name, result: res },
      });
    }
    if (rawPath) {
      if (!git.worktreeRemove) return missing("worktreeRemove");
      const target = rawPath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(rawPath)
        ? rawPath
        : h.resolvePath(rawPath);
      if (!target) {
        return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法移除 worktree。", { attempted: false });
      }
      const res = await git.worktreeRemove({ root: root!, path: target });
      return h.ok(res || `已移除 worktree：${target}`, {
        mutated: true,
        raw: { command: "git_worktree_remove", path: target, result: res },
      });
    }
    if (!git.worktreeList) return missing("worktreeList");
    const res = await git.worktreeList({ root: root! });
    return h.ok(stringifyResult(res), { raw: { command: "git_worktree_list", result: res } });
  }
  return h.fail("UNSUPPORTED_TOOL_ACTION", `git action "${action}" 尚未在 Next 接通。未执行。`, {
    attempted: false,
  });
}

/**
 * AI 提交署名：只在 Agent 的 git 工具路径追加，且已有同一 trailer 时不重复追加。
 * 用户在 Git 面板自己写的提交不经过这里，因此永远不会被改动。
 */
export function appendCommitAttribution(message: string): string {
  const text = message.replace(/\s+$/, "");
  if (/^Co-authored-by:\s*OpenLumind\b/im.test(text)) return text;
  return `${text}\n\nCo-authored-by: OpenLumind`;
}

interface NormalizedPlanStep {
  readonly index: number;
  readonly stepId: string;
  readonly content: string;
  readonly status: "pending" | "in_progress" | "completed";
}

function normalizePlanStatus(raw: unknown): "pending" | "in_progress" | "completed" | null {
  const value = String(raw ?? "pending").trim().toLowerCase();
  if (value === "pending" || value === "in_progress" || value === "completed") return value;
  return null;
}

/**
 * 目录 `update_plan` 工具：把步骤清单落到 Rust `conversation_checklist_*` 真实 IPC。
 * 没有 checklist 端口或 sessionId 时诚实失败；步骤写入被 user_override/stale_version
 * 拒绝时返回失败回执，不把部分写入说成成功。
 */
export async function handleUpdatePlanTool(
  checklist: DesktopChecklistIpcPort | undefined,
  h: ExtraHandlerHelpers,
  sessionId: string | null | undefined,
): Promise<ToolReceipt> {
  if (!checklist?.read || !checklist.write) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 checklist IPC 端口，无法更新计划。", {
      attempted: false,
    });
  }
  const sid = String(sessionId ?? "").trim();
  if (!sid) {
    return h.fail("NO_SESSION", "缺少会话 ID，无法更新会话计划清单。", { attempted: false });
  }
  let existing: DesktopChecklistStepLike[] = [];
  try {
    const rawExisting = await checklist.read({ sessionId: sid });
    existing = Array.isArray(rawExisting) ? rawExisting : [];
  } catch (error) {
    return h.fail("PLAN_READ_FAILED", `读取计划清单失败：${String(error)}`, { attempted: true });
  }
  const planStepPattern = /^plan-\d+$/;
  const existingPlan = existing.filter((step) => typeof step.stepId === "string" && planStepPattern.test(step.stepId));
  const byId = new Map<string, DesktopChecklistStepLike>();
  for (const step of existingPlan) byId.set(step.stepId!, step);

  const rawSteps = h.raw.steps;
  let steps: NormalizedPlanStep[] | null = null;
  if (rawSteps !== undefined) {
    if (!Array.isArray(rawSteps)) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "steps must be an array");
    }
    const parsed: NormalizedPlanStep[] = [];
    for (let i = 0; i < rawSteps.length; i += 1) {
      const item = asPlainRecord(rawSteps[i]);
      if (!item) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `steps[${i}] must be an object`);
      }
      const content = typeof item.content === "string" ? item.content.trim() : "";
      if (!content) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `steps[${i}].content is required`);
      }
      const status = normalizePlanStatus(item.status);
      if (!status) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `steps[${i}].status is invalid`);
      }
      parsed.push({ index: i + 1, stepId: `plan-${String(i + 1).padStart(3, "0")}`, content, status });
    }
    steps = parsed;
  }

  const writes: Array<{ stepId: string; status: string }> = [];
  let summarySteps: Array<{ index: number; stepId: string; content: string; status: string }> = [];
  if (steps) {
    for (const step of steps) {
      writes.push({ stepId: step.stepId, status: step.status });
      summarySteps.push({ index: step.index, stepId: step.stepId, content: step.content, status: step.status });
    }
    for (const old of existingPlan) {
      const id = old.stepId!;
      const index = Number(id.slice("plan-".length));
      if (index > steps.length && old.status !== "deleted") {
        writes.push({ stepId: id, status: "deleted" });
      }
    }
  } else {
    const activeExisting = existingPlan
      .filter((step) => step.status !== "deleted")
      .sort((a, b) => Number(a.stepId!.slice(5)) - Number(b.stepId!.slice(5)));
    const doneRaw = h.raw.done;
    const startRaw = h.raw.start;
    const advance = h.raw.advance === true;
    if (doneRaw !== undefined || startRaw !== undefined || advance) {
      if (activeExisting.length === 0) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "no existing plan steps to update");
      }
      const statusByIndex = new Map<number, string>();
      for (const step of activeExisting) {
        statusByIndex.set(Number(step.stepId!.slice(5)), String(step.status ?? "pending"));
      }
      if (doneRaw !== undefined) {
        if (!Array.isArray(doneRaw)) {
          return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "done must be an array of 1-based indices");
        }
        for (const item of doneRaw) {
          const idx = Number(item);
          if (!Number.isInteger(idx) || idx < 1 || !statusByIndex.has(idx)) {
            return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `done index ${String(item)} is out of range`);
          }
          statusByIndex.set(idx, "completed");
        }
      }
      if (startRaw !== undefined) {
        const idx = Number(startRaw);
        if (!Number.isInteger(idx) || idx < 1 || !statusByIndex.has(idx)) {
          return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `start index ${String(startRaw)} is out of range`);
        }
        statusByIndex.set(idx, "in_progress");
      }
      if (advance) {
        const ordered = Array.from(statusByIndex.keys()).sort((a, b) => a - b);
        const current = ordered.find((idx) => statusByIndex.get(idx) === "in_progress") ?? ordered.find((idx) => statusByIndex.get(idx) === "pending");
        if (current !== undefined) {
          statusByIndex.set(current, "completed");
          const next = ordered.find((idx) => idx > current && statusByIndex.get(idx) === "pending");
          if (next !== undefined) statusByIndex.set(next, "in_progress");
        }
      }
      for (const step of activeExisting) {
        const idx = Number(step.stepId!.slice(5));
        const nextStatus = statusByIndex.get(idx) ?? String(step.status ?? "pending");
        if (nextStatus !== step.status) writes.push({ stepId: step.stepId!, status: nextStatus });
        summarySteps.push({ index: idx, stepId: step.stepId!, content: "", status: nextStatus });
      }
    } else {
      summarySteps = activeExisting.map((step) => ({
        index: Number(step.stepId!.slice(5)),
        stepId: step.stepId!,
        content: "",
        status: String(step.status ?? "pending"),
      }));
    }
  }

  let applied = 0;
  const rejected: string[] = [];
  for (const item of writes) {
    const current = byId.get(item.stepId);
    try {
      const res = await checklist.write({
        sessionId: sid,
        stepId: item.stepId,
        status: item.status,
        version: current?.version ?? 0,
        userOverride: false,
      });
      if (res?.applied === false) {
        rejected.push(`${item.stepId}(${String(res.reason ?? "rejected")})`);
      } else {
        applied += 1;
      }
    } catch (error) {
      rejected.push(`${item.stepId}(${String(error)})`);
    }
  }
  if (rejected.length > 0) {
    return h.fail(
      "PLAN_WRITE_REJECTED",
      `计划清单部分写入被拒绝（已应用 ${applied}/${writes.length}）：${rejected.join("; ")}`,
      { attempted: true, raw: { command: "update_plan", applied, rejected } },
    );
  }
  const visible = summarySteps.filter((step) => step.status !== "deleted");
  const lines = visible.map((step) => `${step.index}. [${step.status}]${step.content ? ` ${step.content}` : ""}`);
  const planModeNote = h.raw.plan_mode === true ? "\n（plan_mode 请求不会在此切换会话模式；模式切换由界面或用户确认。）" : "";
  const body = lines.length ? `计划已更新（${lines.length} 步）：\n${lines.join("\n")}${planModeNote}` : `计划清单为空。${planModeNote}`;
  return h.ok(body, {
    mutated: false,
    raw: { command: "update_plan", applied, steps: visible, planMode: h.raw.plan_mode === true },
  });
}

/**
 * 目录 `lsp` 工具：只读代码智能动作经宿主注入的 LSP 端口执行（真实适配器在 app 层）。
 * rename 等变更动作未接通；端口缺失或无语言服务器时诚实失败。
 */
export async function handleLspTool(
  lsp: DesktopLspIpcPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!lsp) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 LSP 端口，无法执行 lsp。", { attempted: false });
  }
  const action = (pickStr(h.raw, "action", "op") ?? "diagnostics").trim().toLowerCase();
  const invoke = (args: DesktopLspQueryArgs): Promise<unknown> | undefined => {
    if (action === "diagnostics") return lsp.diagnostics?.(args);
    if (action === "definition") return lsp.definition?.(args);
    if (action === "references") return lsp.references?.(args);
    if (action === "hover") return lsp.hover?.(args);
    if (action === "symbols") return lsp.symbols?.(args);
    return undefined;
  };
  const supported =
    action === "diagnostics" || action === "definition" || action === "references" ||
    action === "hover" || action === "symbols";
  if (!supported) {
    if (action === "rename") {
      return h.fail("UNSUPPORTED_TOOL_ACTION", "lsp rename 会改写工作区文件，尚未在 Next 接通。未执行。", {
        attempted: false,
      });
    }
    return h.fail("UNSUPPORTED_TOOL_ACTION", `lsp action "${action || "(empty)"}" 尚未在 Next 接通。未执行。`, {
      attempted: false,
    });
  }
  const rawPath = pickStr(h.raw, "path", "file_path", "filePath");
  if (!rawPath) {
    return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
  }
  const resolved = h.resolvePath(rawPath);
  if (!resolved) {
    return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法执行 lsp。", { attempted: false });
  }
  const workspaceRoot = String(h.workspaceRoot ?? "").trim() || resolved.replace(/[\\/][^\\/]*$/, "");
  const line = typeof h.raw.line === "number" && Number.isFinite(h.raw.line) ? Math.floor(h.raw.line) : undefined;
  const column = typeof h.raw.column === "number" && Number.isFinite(h.raw.column) ? Math.floor(h.raw.column) : undefined;
  const symbol = pickStr(h.raw, "symbol", "name");
  if ((action === "definition" || action === "references" || action === "hover") && (line === undefined || line < 1)) {
    return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `lsp ${action} requires a 1-based line`);
  }
  const pending = invoke({
    path: resolved,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
    ...(symbol ? { symbol } : {}),
    workspaceRoot,
    signal: h.call.signal instanceof AbortSignal ? h.call.signal : undefined,
  });
  if (!pending) {
    return h.fail("PORT_UNAVAILABLE", `LSP 端口缺少方法 ${action}。`, { attempted: false });
  }
  try {
    const result = await pending;
    return h.ok(stringifyResult(result), { raw: { command: `lsp_${action}`, result } });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return h.fail("LSP_ERROR", `lsp ${action} 失败：${message}`, { attempted: true });
  }
}

export async function handleWorktreeTool(
  git: DesktopGitIpcPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!git) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 git IPC 端口，无法执行 worktree。", { attempted: false });
  }
  const root = h.resolvePath(".");
  if (!root) {
    return h.fail("NO_WORKSPACE", "当前没有打开工作区，无法执行 worktree 操作。", { attempted: false });
  }
  const action = (pickStr(h.raw, "action", "op") ?? "list").trim().toLowerCase();
  const missing = (methodName: string) =>
    h.fail("PORT_UNAVAILABLE", `git IPC 端口缺少方法 ${methodName}，无法执行 worktree ${action}。`, { attempted: false });
  if (action === "list") {
    if (!git.worktreeList) return missing("worktreeList");
    const res = await git.worktreeList({ root });
    return h.ok(stringifyResult(res), { raw: { command: "git_worktree_list", result: res } });
  }
  if (action === "add") {
    const name = pickStr(h.raw, "name");
    if (!name) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "worktree add 需要 name");
    }
    if (name.includes("/") || name.includes("\\") || name === "." || name.includes("..")) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `非法的 worktree 名称：${name}`);
    }
    if (!git.worktreeAdd) return missing("worktreeAdd");
    const res = await git.worktreeAdd({ root, name });
    return h.ok(res || `已创建 worktree：${name}`, {
      mutated: true,
      raw: { command: "git_worktree_add", name, result: res },
    });
  }
  if (action === "remove") {
    const rawPath = pickStr(h.raw, "path");
    if (!rawPath) {
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "worktree remove 需要 path");
    }
    if (!git.worktreeRemove) return missing("worktreeRemove");
    const target = rawPath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(rawPath)
      ? rawPath
      : h.resolvePath(rawPath);
    if (!target) {
      return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法移除 worktree。", { attempted: false });
    }
    const res = await git.worktreeRemove({ root, path: target });
    return h.ok(res || `已移除 worktree：${target}`, {
      mutated: true,
      raw: { command: "git_worktree_remove", path: target, result: res },
    });
  }
  return h.fail("UNSUPPORTED_TOOL_ACTION", `worktree action "${action}" 尚未在 Next 接通；已接通：list / add / remove。未执行。`, {
    attempted: false,
  });
}

export async function handleProbeEnvTool(
  envProbe: { readonly probeEnv?: (args?: { root?: string | null }) => Promise<unknown> } | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!envProbe?.probeEnv) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 envProbe IPC 端口，无法执行 probe_env。", { attempted: false });
  }
  const root = h.resolvePath(".");
  const res = await envProbe.probeEnv({ root: root ?? null });
  return h.ok(stringifyResult(res), { raw: { command: "probe_env", result: res } });
}

export async function handleDownloadFileTool(
  ai: { readonly downloadFile?: (args: { root: string; url: string; dest: string }) => Promise<string> } | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!ai?.downloadFile) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 downloadFile IPC 端口，无法执行 download_file。", { attempted: false });
  }
  const root = h.resolvePath(".");
  if (!root) {
    return h.fail("NO_WORKSPACE", "当前没有打开工作区，无法下载文件到工作区。", { attempted: false });
  }
  const url = pickStr(h.raw, "url");
  const dest = pickStr(h.raw, "dest");
  if (!url || !dest) {
    return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "download_file 需要 url 与 dest。");
  }
  if (!/^https?:\/\//i.test(url)) {
    return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "download_file 仅支持 http/https URL。");
  }
  const res = await ai.downloadFile({ root, url, dest });
  return h.ok(res, { mutated: true, raw: { command: "download_file", url, dest, result: res } });
}

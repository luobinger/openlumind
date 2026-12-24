/**
 * 工具调用安全门禁画像提取器（从 `toolLoop.ts` 拆分，保持单文件在架构行数红线内）。
 * 依赖边界：仅依赖同域 `./evidenceLedger` 与 `./toolClassification`。
 */

import {
  isReadOnlyQueryCall,
  mutationTargets,
  isWriting,
  type AgentToolCall,
} from "./evidenceLedger";
import {
  BROWSER_TOOL_NAMES,
  TERMINAL_TASK_TOOL_NAMES,
  browserActionOf,
  commandForCall,
  dynamicMcpArgs,
  gitActionOf,
  hasLocalSideEffect,
  hasLocalWriteFlag,
  isMcpToolType,
  mcpActionOf,
  parseDynamicMcpToolName,
  terminalTargetId,
} from "./toolClassification";

// 与 desktopToolDispatch / desktopToolExtraHandlers 的实际字段保持一致，避免门禁看到的
// 参数和分发器执行的不是同一个。终端动作/别名与增删清单在 toolClassification 统一维护，
// 字段顺序按 handler 的 pick 优先级排列（见 toolClassification.TERMINAL_*_KEYS）。
const TARGET_ALIAS_KEYS = [
  "path", "file_path", "filePath", "notebook_path", "target_file", "root", "dir", "directory", "target_dir",
  "search_directory", "search_path", "archivePath", "archive_path", "dest", "destination",
  "outDir", "out_dir", "bodyPath", "body_path", "cwd",
] as const;
const FILE_CONTENT_TOOL_TYPES = new Set([
  "write", "write_file", "write_to_file", "write_text_file", "edit", "edit_file",
  "replace_file_content", "edit_text_file", "multiedit", "multi_edit", "replace_in_file",
]);
const URL_KEY_EXACT = new Set([
  "url", "uri", "endpoint", "href", "link", "baseurl", "webhook", "callback", "callbackurl",
  "targeturl", "apiurl", "serverurl", "remote", "remoteurl", "sourceurl", "downloadurl", "uploadurl",
]);
const PATH_KEY_EXACT = new Set([
  "path", "paths", "notebookpath", "file", "files", "filename", "filepath", "filepaths", "sourcefile", "destfile",
  "root", "dir", "directory", "cwd", "dest", "destination", "outdir", "out", "source", "src", "dst",
  "folder", "foldername", "workdir", "workingdir", "basedir", "basepath", "projectdir",
  "searchdirectory", "searchpath", "targetdir", "targetfile", "archivepath", "bodypath", "entrypath",
  "configpath", "logpath", "outputpath", "inputpath", "scriptpath", "modelpath",
]);
const PAYLOAD_KEYS = [
  "body", "payload", "content", "data", "text", "input", "script", "code", "expr", "command", "cmd",
  "query", "prompt", "newString", "new_string", "newText", "replace", "replacement", "arguments", "args",
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickNonEmptyString(
  raw: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

function normalizeKeyName(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isNestedPathKey(keyNorm: string): boolean {
  return (
    PATH_KEY_EXACT.has(keyNorm) ||
    keyNorm.endsWith("path") ||
    keyNorm.endsWith("dir") ||
    keyNorm.endsWith("directory") ||
    keyNorm.endsWith("folder")
  );
}

function isNestedUrlKey(keyNorm: string): boolean {
  return URL_KEY_EXACT.has(keyNorm) || keyNorm.endsWith("url") || keyNorm === "uri";
}

function looksLikeAbsoluteUrl(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(value.trim()) || value.trim().startsWith("//");
}

function looksLikePathValue(value: string): boolean {
  if (/^~[\\/]/.test(value)) return true;
  if (/^\.\.[\\/]/.test(value) || /^[\\/]/.test(value)) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  return /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value);
}

export function extractUrlsFromText(text: string): string[] {
  const found: string[] = [];
  const pattern = /https?:\/\/[^\s"'`<>)\]}]+/gi;
  for (const match of text.matchAll(pattern)) {
    const value = match[0].replace(/[.,;:!?]+$/, "");
    if (value) {
      found.push(value);
    }
  }
  return found;
}

function walkNestedMcpArgs(
  value: unknown,
  keyHint: string,
  addTarget: (value: string) => void,
  addUrl: (value: string) => void,
  seen: WeakSet<object>,
  depth: number,
): void {
  if (depth > 8) {
    return;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) {
      return;
    }
    if (/^file:\/\//i.test(text)) {
      try {
        const parsed = new URL(text);
        let pathname = parsed.pathname || "";
        try {
          pathname = decodeURIComponent(pathname);
        } catch {
          // Keep raw pathname when decoding fails.
        }
        if (pathname) {
          addTarget(pathname);
        }
      } catch {
        addTarget(text);
      }
      return;
    }
    const keyNorm = keyHint ? normalizeKeyName(keyHint) : "";
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
      addUrl(text);
    } else if (keyNorm && isNestedUrlKey(keyNorm)) {
      addUrl(text);
    }
    if (keyNorm && isNestedPathKey(keyNorm)) {
      addTarget(text);
    } else if (looksLikePathValue(text)) {
      addTarget(text);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walkNestedMcpArgs(item, keyHint, addTarget, addUrl, seen, depth + 1);
    }
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) {
      return;
    }
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
      walkNestedMcpArgs(child, key, addTarget, addUrl, seen, depth + 1);
    }
  }
}

function walkMcpArgValue(
  value: unknown,
  addTarget: (value: string) => void,
  addUrl: (value: string) => void,
): void {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        walkNestedMcpArgs(JSON.parse(trimmed), "", addTarget, addUrl, new WeakSet<object>(), 0);
        return;
      } catch {
        // Not JSON; fall through to plain string handling.
      }
    }
  }
  walkNestedMcpArgs(value, "", addTarget, addUrl, new WeakSet<object>(), 0);
}

function recordUriOrUrl(
  value: string,
  addTarget: (value: string) => void,
  addUrl: (value: string) => void,
): void {
  if (/^file:\/\//i.test(value.trim())) {
    walkNestedMcpArgs(value, "uri", addTarget, addUrl, new WeakSet<object>(), 0);
    return;
  }
  addUrl(value);
}

export interface CallGateProfile {
  readonly type: string;
  readonly command?: string;
  readonly targets: readonly string[];
  readonly urls: readonly string[];
  readonly payload?: string;
  readonly contentToCheck?: string;
  readonly isWrite: boolean;
  readonly isReadOnly: boolean;
}

export function profileToolCall(call: AgentToolCall): CallGateProfile {
  const raw = call as Record<string, unknown>;
  const type = String(call?.type ?? "").trim().toLowerCase();
  const targets: string[] = [];
  const urls: string[] = [];
  const addTarget = (value: unknown): void => {
    if (typeof value === "string" && value.trim() && !targets.includes(value)) {
      targets.push(value);
    }
  };
  const addUrl = (value: unknown): void => {
    if (typeof value === "string" && value.trim() && !urls.includes(value)) {
      urls.push(value);
    }
  };

  // 路径目标：先收 evidenceLedger 的统一目标，再补齐 desktopToolDispatch/ExtraHandlers 实际字段。
  for (const target of mutationTargets(call)) {
    addTarget(target);
  }
  for (const key of TARGET_ALIAS_KEYS) {
    addTarget(raw[key]);
  }
  if (TERMINAL_TASK_TOOL_NAMES.has(type)) {
    const terminalId = terminalTargetId(raw);
    if (terminalId !== undefined) {
      addTarget(`terminal:${terminalId}`);
    }
  }

  // 终端写只读 handler 实际写入的 data/input/text（不读 command 诱饵）；普通命令读 command/cmd。
  const command = commandForCall(call);
  if (command) {
    for (const found of extractUrlsFromText(command)) {
      addUrl(found);
    }
  }

  const isBrowser = BROWSER_TOOL_NAMES.has(type);
  const browserAction = isBrowser ? browserActionOf(type, raw) : "";
  if (isBrowser && browserAction === "route") {
    for (const key of ["url", "pattern"]) {
      const value = raw[key];
      if (typeof value === "string" && value.trim() && looksLikeAbsoluteUrl(value)) {
        // 路由通配 pattern（如 `*/api/*`、`https://*/*`）不是具体出网目标；
        // 只有能按标准 URL 解析出确定主机的地址才进入出网门禁。
        try {
          const parsed = new URL(value);
          if (parsed.hostname && !parsed.hostname.includes("*")) {
            addUrl(value);
          }
        } catch {
          // Pattern rather than a concrete URL.
        }
      }
    }
  } else {
    addUrl(raw.url);
  }
  if (isBrowser && browserAction === "upload" && Array.isArray(raw.paths)) raw.paths.forEach(addTarget); if (isBrowser && (browserAction === "eval" || browserAction === "check" || browserAction === "peek")) {
    for (const key of ["script", "code", "expr"]) {
      const value = raw[key];
      if (typeof value === "string") {
        for (const found of extractUrlsFromText(value)) {
          addUrl(found);
        }
      }
    }
  }

  let nestedMcpValue: unknown;
  if (isMcpToolType(type)) {
    const mcpAction = mcpActionOf(type, raw);
    if (parseDynamicMcpToolName(type)) {
      nestedMcpValue = dynamicMcpArgs(raw);
      walkMcpArgValue(nestedMcpValue, addTarget, addUrl);
    } else if (mcpAction === "read_resource") {
      const uri = pickNonEmptyString(raw, ["uri"]);
      if (uri) {
        recordUriOrUrl(uri, addTarget, addUrl);
      }
    } else {
      const nestedKeys =
        mcpAction === "call"
          ? ["args", "arguments", "input"]
          : mcpAction === "get_prompt"
            ? ["args", "arguments"]
            : [];
      for (const key of nestedKeys) {
        if (key in raw && raw[key] !== undefined) {
          nestedMcpValue = raw[key];
          break;
        }
      }
      if (nestedMcpValue !== undefined) {
        walkMcpArgValue(nestedMcpValue, addTarget, addUrl);
      }
    }
  }
  if (type === "git") {
    const gitAction = gitActionOf(call) || "status";
    if (gitAction === "clone") {
      const source = pickNonEmptyString(raw, ["source"]);
      const target = pickNonEmptyString(raw, ["target", "dest", "path"]);
      if (source) {
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source) || /^[^\s/]+@[^\s:]+:/i.test(source)) addUrl(source);
        else addTarget(source);
      }
      if (target) addTarget(target);
    } else if (gitAction === "worktree") { const wt = pickNonEmptyString(raw, ["path"]); if (wt) addTarget(wt); }
  } else if (type === "worktree") { const wt = pickNonEmptyString(raw, ["path"]); if (wt) addTarget(wt); }

  let payload: string | undefined;
  {
    const parts: string[] = [];
    const pushPayload = (value: unknown): void => {
      if (typeof value === "string") {
        if (value) parts.push(value);
      } else if (typeof value === "number" || typeof value === "boolean") {
        parts.push(String(value));
      } else if (value !== null && value !== undefined && typeof value === "object") {
        try {
          parts.push(JSON.stringify(value));
        } catch {
          // Ignore unserializable payload fragments.
        }
      }
    };
    for (const key of PAYLOAD_KEYS) {
      if (key in raw && raw[key] !== undefined) {
        pushPayload(raw[key]);
      }
    }
    if (nestedMcpValue !== undefined) {
      pushPayload(nestedMcpValue);
    }
    if (parts.length > 0) {
      payload = parts.join("\n");
    }
  }

  let contentToCheck: string | undefined;
  if (FILE_CONTENT_TOOL_TYPES.has(type)) {
    const parts: string[] = [];
    for (const key of ["content", "text", "newString", "new_string", "newText", "replace", "replacement"]) {
      const value = raw[key];
      if (typeof value === "string") {
        parts.push(value);
      }
    }
    if ((type === "multiedit" || type === "multi_edit") && Array.isArray(raw.edits)) {
      try {
        parts.push(JSON.stringify(raw.edits));
      } catch {
        // Ignore malformed edits payload.
      }
    }
    if (parts.length > 0) {
      contentToCheck = parts.join("\n");
    }
  } else if (typeof raw.content === "string") {
    contentToCheck = raw.content;
  }

  const isReadOnly = !hasLocalSideEffect(call, type, raw) && isReadOnlyQueryCall(call);
  const isWrite = isWriting(call) || hasLocalWriteFlag(call, type, raw);

  return {
    type,
    command,
    targets,
    urls,
    payload,
    contentToCheck,
    isWrite,
    isReadOnly,
  };
}

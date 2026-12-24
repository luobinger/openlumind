/**
 * 子代理只读 / scope 的真实工具调用约束。
 *
 * 模型 provider 只能看到 scope 元数据，不能把它当成权限边界。真正进入
 * `toolDispatch` 前，宿主在这里按同一份调用画像校验目标路径与只读属性。
 * 当前边界只做工作区相对路径的词法约束；写委派因没有真实 isolated worker
 * 在 `subagentRuntime` 预检阶段直接拒绝，不能靠本模块放行。
 */

import type { AgentToolCall } from "./evidenceLedger";
import { profileToolCall } from "./toolCallProfile";
import {
  isBrowserReadOnlyCall,
  normalizeToolType,
} from "./toolClassification";

export type SubagentToolAuthorization =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: string; readonly message: string };

export interface SubagentToolPolicy {
  readonly scope: readonly string[];
  readonly readOnly: boolean;
  readonly workspaceRoot: string;
}

/**
 * 明确不访问工作区文件树的只读工具。它们没有路径目标，允许在 scoped
 * 只读子代理内执行；其他没有目标的工具（如默认根目录的 list_dir/search/git）
 * 无法证明落在 scope 内，一律拒绝。
 */
const TARGETLESS_NON_WORKSPACE_READ_TOOLS: ReadonlySet<string> = new Set([
  "web_search",
  "web_fetch",
  "knowledge_search",
  "developer_community_search",
  "package_search",
  "machine",
  "probe_env",
  "current_time",
  "think",
  "load_guide",
  "search_tools",
  "read_skill",
  "skill",
]);

interface NormalizedAbsolutePath {
  readonly path: string;
  readonly caseInsensitive: boolean;
}

type ResolvedTarget =
  | {
      readonly ok: true;
      readonly relativePath: string;
      readonly caseInsensitive: boolean;
    }
  | { readonly ok: false; readonly reason: string };

function toPosixPath(value: string): string {
  return value.trim().replace(/\\/g, "/");
}

function normalizeAbsolutePath(raw: string): NormalizedAbsolutePath | null {
  const normalized = toPosixPath(raw);
  if (!/^(?:\/|[A-Za-z]:\/)/.test(normalized)) return null;

  const drive = /^[A-Za-z]:/.test(normalized) ? normalized.slice(0, 2) : "";
  const unc = !drive && normalized.startsWith("//");
  let prefix: string;
  let rest: string;
  if (drive) {
    prefix = `${drive}/`;
    rest = normalized.slice(3);
  } else if (unc) {
    prefix = "//";
    rest = normalized.slice(2);
  } else {
    prefix = "/";
    rest = normalized.slice(1);
  }

  const stack: string[] = [];
  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  const joined = stack.join("/");
  return {
    path: joined ? `${prefix}${joined}` : prefix,
    caseInsensitive: Boolean(drive || unc),
  };
}

function normalizeRelativeTarget(raw: string): string | null {
  if (
    /[:*?\x00-\x1f]/.test(raw) ||
    raw.startsWith("~") ||
    raw.startsWith("//")
  ) {
    return null;
  }
  const stack: string[] = [];
  for (const segment of raw.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return stack.length > 0 ? stack.join("/") : null;
}

/**
 * 将工具目标解析为工作区相对路径。绝对路径必须落在 host 提供的工作区内；
 * 相对路径不得逃逸。这里不调用 realpath，符号链接级边界仍由底层工具负责。
 */
export function resolveScopedTarget(
  rawTarget: string,
  workspaceRoot: string,
): ResolvedTarget {
  const target = toPosixPath(rawTarget);
  if (!target) {
    return { ok: false, reason: "目标路径为空" };
  }
  if (/[\x00-\x1f]/.test(target)) {
    return { ok: false, reason: "目标路径包含控制字符" };
  }

  if (/^(?:\/|[A-Za-z]:\/)/.test(target)) {
    const root = normalizeAbsolutePath(workspaceRoot);
    if (!root) {
      return { ok: false, reason: "工作区根不是可比较的绝对路径" };
    }
    const absoluteTarget = normalizeAbsolutePath(target);
    if (!absoluteTarget) {
      return { ok: false, reason: "目标绝对路径无法规范化" };
    }
    const caseInsensitive =
      root.caseInsensitive || absoluteTarget.caseInsensitive;
    const rootPath = caseInsensitive ? root.path.toLowerCase() : root.path;
    const targetPath = caseInsensitive
      ? absoluteTarget.path.toLowerCase()
      : absoluteTarget.path;
    const rootPrefix = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
    if (!targetPath.startsWith(rootPrefix)) {
      return { ok: false, reason: "目标在工作区之外" };
    }
    const relativePath = absoluteTarget.path.slice(rootPrefix.length);
    const normalizedRelative = normalizeRelativeTarget(relativePath);
    if (!normalizedRelative) {
      return { ok: false, reason: "目标不能指向工作区根目录" };
    }
    return { ok: true, relativePath: normalizedRelative, caseInsensitive };
  }

  const relativePath = normalizeRelativeTarget(target);
  if (!relativePath) {
    return { ok: false, reason: "目标路径为空、越界或包含非法字符" };
  }
  return {
    ok: true,
    relativePath,
    caseInsensitive: false,
  };
}

export function isPathWithinScope(
  targetPath: string,
  scopePath: string,
  caseInsensitive = false,
): boolean {
  const target = caseInsensitive ? targetPath.toLowerCase() : targetPath;
  const scope = caseInsensitive ? scopePath.toLowerCase() : scopePath;
  return target === scope || target.startsWith(`${scope}/`);
}

function deny(code: string, message: string): SubagentToolAuthorization {
  return { allowed: false, code, message };
}

/**
 * 在工具循环 `authorizeTool` 与最终 dispatch 两处复用。
 * 返回 null 表示该调用不在当前子代理的收紧策略范围内。
 */
export function authorizeSubagentToolCall(
  call: AgentToolCall,
  policy: SubagentToolPolicy,
): SubagentToolAuthorization | null {
  const scopeActive = policy.scope.length > 0;
  if (!policy.readOnly && !scopeActive) return null;
  if (!call || typeof call !== "object" || typeof call.type !== "string") {
    return deny(
      "SUBAGENT_POLICY_EVALUATION_FAILED",
      "工具调用结构无效，无法验证子代理只读/scope 边界，未执行。",
    );
  }

  let profile;
  try {
    profile = profileToolCall(call);
  } catch {
    return deny(
      "SUBAGENT_POLICY_EVALUATION_FAILED",
      `工具「${call.type}」无法完成只读/scope 画像，已按 fail-closed 拒绝。`,
    );
  }

  if (!profile.isReadOnly || profile.isWrite) {
    const boundary = scopeActive ? "只读且受 scope 约束" : "只读";
    return deny(
      "SUBAGENT_READ_ONLY_DENIED",
      `当前子代理为${boundary}，工具「${call.type}」可能产生副作用或权限未知，未执行。`,
    );
  }

  if (!scopeActive) return { allowed: true };

  if (profile.targets.length > 0) {
    for (const rawTarget of profile.targets) {
      const resolved = resolveScopedTarget(rawTarget, policy.workspaceRoot);
      if (!resolved.ok) {
        return deny(
          "SUBAGENT_SCOPE_DENIED",
          `工具「${call.type}」目标「${rawTarget}」无法验证位于工作区/scope 内：${resolved.reason}。未执行。`,
        );
      }
      const inScope = policy.scope.some((scopePath) =>
        isPathWithinScope(
          resolved.relativePath,
          scopePath,
          resolved.caseInsensitive,
        ),
      );
      if (!inScope) {
        return deny(
          "SUBAGENT_SCOPE_DENIED",
          `工具「${call.type}」目标「${rawTarget}」超出子代理 scope [${policy.scope.join(", ")}]。未执行。`,
        );
      }
    }
    return { allowed: true };
  }

  const type = normalizeToolType(call.type);
  if (
    isBrowserReadOnlyCall(type, call as Record<string, unknown>) ||
    TARGETLESS_NON_WORKSPACE_READ_TOOLS.has(type)
  ) {
    return { allowed: true };
  }

  return deny(
    "SUBAGENT_SCOPE_TARGET_REQUIRED",
    `工具「${call.type}」没有可验证的 scope 目标，scoped 子代理不能默认访问整个工作区。未执行。`,
  );
}

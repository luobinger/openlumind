/**
 * 子代理角色与 scope 的共享策略。
 *
 * Workflow 解析与真实 subagent 运行时必须使用同一份角色分类和路径规范化，
 * 避免一边把角色当只读、另一边按可写执行，或把 `../` 相对路径透传给模型。
 */

export const READ_ONLY_SUBAGENT_ROLES: ReadonlySet<string> = new Set([
  "architect",
  "product",
  "research",
  "reviewer",
  "verifier",
]);

export const WRITABLE_SUBAGENT_ROLES: ReadonlySet<string> = new Set([
  "frontend",
  "backend",
  "database",
  "security",
  "test",
  "devops",
  "design",
  "docs",
  "debugger",
]);

export type SubagentRoleClass = "read-only" | "writable" | "unknown";

export function normalizeSubagentRole(role: unknown): string {
  return typeof role === "string" ? role.trim().toLowerCase() : "";
}

export function classifySubagentRole(role: unknown): SubagentRoleClass {
  const normalized = normalizeSubagentRole(role);
  if (READ_ONLY_SUBAGENT_ROLES.has(normalized)) return "read-only";
  if (WRITABLE_SUBAGENT_ROLES.has(normalized)) return "writable";
  return "unknown";
}

export function isReadOnlySubagentRole(role: unknown): boolean {
  return classifySubagentRole(role) === "read-only";
}

export type SubagentWritableIssueKind =
  | "read-only-role"
  | "writable-worker-unavailable";

export interface SubagentWritableIssue {
  readonly kind: SubagentWritableIssueKind;
  readonly role: string;
  readonly message: string;
}

/**
 * 角色优先：只读角色绝不能被 scope/isolation/显式 writable 提升为可写。
 * 即使角色可写，当前宿主也没有真实的 scoped isolated worker，因此仍拒绝 writable:true。
 */
export function subagentWritableIssue(
  role: unknown,
  writable: boolean,
): SubagentWritableIssue | null {
  if (writable !== true) return null;
  const normalizedRole = normalizeSubagentRole(role);
  const roleClass = classifySubagentRole(normalizedRole);
  if (roleClass === "read-only") {
    return {
      kind: "read-only-role",
      role: normalizedRole,
      message: `角色「${normalizedRole}」是只读角色，不能声明 writable:true。`,
    };
  }
  return {
    kind: "writable-worker-unavailable",
    role: normalizedRole || "(未指定)",
    message:
      `角色「${normalizedRole || "(未指定)"}」声明了 writable:true，但当前没有真实的 ` +
      "scoped isolated worker 来落实工作区/scope 写边界，已按 fail-closed 拒绝。",
  };
}

export type ScopePathErrorCode = "INVALID_SCOPE_PATH" | "SCOPE_PATH_ESCAPE";

export type ScopePathResult =
  | { readonly ok: true; readonly path: string }
  | {
      readonly ok: false;
      readonly code: ScopePathErrorCode;
      readonly message: string;
    };

/**
 * 规范化并严格校验一个工作区相对 scope 路径。
 * 只做词法校验，不解析符号链接；调用方不得把它当成 realpath 级授权。
 */
export function normalizeScopedPath(
  rawPath: unknown,
  label = "scope",
): ScopePathResult {
  if (typeof rawPath !== "string") {
    return {
      ok: false,
      code: "INVALID_SCOPE_PATH",
      message: `${label} 项必须是字符串。`,
    };
  }
  const trimmed = rawPath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
  if (!trimmed) {
    return {
      ok: false,
      code: "INVALID_SCOPE_PATH",
      message: `${label} 不允许包含空路径。`,
    };
  }
  if (/^(?:\/|[A-Za-z]:\/)/.test(trimmed)) {
    return {
      ok: false,
      code: "SCOPE_PATH_ESCAPE",
      message: `${label} 禁止使用绝对路径「${rawPath}」，仅允许工作区相对路径。`,
    };
  }
  if (/[:*?\x00-\x1f]/.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_SCOPE_PATH",
      message: `${label} 包含非法字符或通配符「${rawPath}」。`,
    };
  }
  const segments = trimmed.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return {
      ok: false,
      code: "SCOPE_PATH_ESCAPE",
      message: `${label} 禁止路径逃逸或空段「${rawPath}」。`,
    };
  }
  return { ok: true, path: trimmed };
}

export type ScopeListResult =
  | { readonly ok: true; readonly paths: readonly string[] }
  | Extract<ScopePathResult, { readonly ok: false }>;

export function normalizeScopedPathList(
  rawScope: unknown,
  label = "scope",
): ScopeListResult {
  if (rawScope == null) {
    return { ok: true, paths: [] };
  }
  const list = Array.isArray(rawScope) ? rawScope : [rawScope];
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const item of list) {
    const normalized = normalizeScopedPath(item, label);
    if (!normalized.ok) return normalized;
    if (!seen.has(normalized.path)) {
      seen.add(normalized.path);
      paths.push(normalized.path);
    }
  }
  return { ok: true, paths };
}

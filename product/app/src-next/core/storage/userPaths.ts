/**
 * 用户状态目录路径契约（承接 ol_user_paths.js 与 patch_user_paths.py）。
 *
 * 硬边界：用户级状态目录一律绑定至 `.openlumind`，严禁回退 `.mrdayone`；
 * 仅项目级配置作用域显式请求 `project` / `project_settings` 时才使用 `.mrdayone/settings.json`。
 */

export const USER_STATE_DIR = ".openlumind" as const;
export const PROJECT_STATE_DIR = ".mrdayone" as const;

export type SettingsScope = "user_settings" | "project_settings" | "project";

export function normalizePosixPath(input: string): string {
  return String(input || "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
}

export function settingsRelativePath(scope: SettingsScope | string = "user_settings"): string {
  const dir =
    scope === "project_settings" || scope === "project" ? PROJECT_STATE_DIR : USER_STATE_DIR;
  return `${dir}/settings.json`;
}

export function npmInstallPrefix(isWindows: boolean): string {
  return isWindows
    ? `%USERPROFILE%\\${USER_STATE_DIR}\\npm-global`
    : `$HOME/${USER_STATE_DIR}/npm-global`;
}

export function userStateRoot(homeDir: string): string {
  const normalized = normalizePosixPath(homeDir);
  if (!normalized) {
    return USER_STATE_DIR;
  }
  return `${normalized}/${USER_STATE_DIR}`;
}

export function userStateSubpath(homeDir: string, ...segments: string[]): string {
  const root = userStateRoot(homeDir);
  const cleaned: string[] = [];
  for (const segment of segments) {
    const normalized = String(segment || "")
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "");
    if (!normalized) {
      continue;
    }
    for (const part of normalized.split("/")) {
      if (!part || part === ".") {
        continue;
      }
      if (part === "..") {
        throw new Error(`Invalid user state path segment: ${segment}`);
      }
      cleaned.push(part);
    }
  }
  return cleaned.length > 0 ? `${root}/${cleaned.join("/")}` : root;
}

export function userAgentsDir(homeDir: string): string {
  return userStateSubpath(homeDir, "agents");
}

export function userSkillsDir(homeDir: string): string {
  return userStateSubpath(homeDir, "skills");
}

export function userPluginsDir(homeDir: string): string {
  return userStateSubpath(homeDir, "plugins");
}

export function userCredentialsPath(homeDir: string): string {
  return userStateSubpath(homeDir, "model-credentials.json");
}

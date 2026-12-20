/** User state is local. Project settings are relative to the directory resolved by the host. */
export const USER_STATE_DIR = ".openlumind" as const;

export type SettingsScope = "user_settings" | "project_settings" | "project";

export function normalizePosixPath(input: string): string {
  return String(input || "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
}

export function settingsRelativePath(scope: SettingsScope = "user_settings", projectDir?: string): string {
  if (scope === "user_settings") return `${USER_STATE_DIR}/settings.json`;
  // Never infer a project directory or silently fall back to a user-scoped file.
  if (!projectDir || !/^\.[a-z0-9][a-z0-9._-]*$/i.test(projectDir)) {
    throw new Error("Project settings require a host-provided directory name");
  }
  return `${projectDir}/settings.json`;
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

/**
 * 当前文件一键终端运行命令生成器（纯 TS，零外部依赖）。
 * - 严格使用 POSIX 单引号转义，彻底防止空格、单引号、`$(...)`、反引号等路径注入；
 * - 对不支持直接运行的扩展名返回 `null`，调用方须诚实提示用户。
 */

import { translateFor, type UiLocale } from "../shared/i18n";

export const UNSUPPORTED_RUN_FILE_MESSAGE = "当前文件类型暂不支持直接运行";
export const NO_ACTIVE_FILE_MESSAGE = "请先在编辑器中打开要运行的文件";

const RUNNER_BY_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
  ".py": "python3",
  ".js": "node",
  ".mjs": "node",
  ".cjs": "node",
  ".sh": "bash",
  ".ts": "npx tsx",
  ".mts": "npx tsx",
  ".cts": "npx tsx",
});

/**
 * 严谨的 POSIX 单引号转义：
 * 在单引号内部所有字符（含空格、`$`、`` ` ``、`\`、`"`、换行）均按字面值解释，
 * 仅需将自身出现的单引号替换为 `'\''`。
 */
export function posixShellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function extractFileExtension(filePath: string): string {
  const slashIdx = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const baseName = slashIdx >= 0 ? filePath.slice(slashIdx + 1) : filePath;
  const dotIdx = baseName.lastIndexOf(".");
  // 排除无扩展名或以点开头且无第二点的隐藏文件（如 ".sh"）
  if (dotIdx <= 0) {
    return "";
  }
  return baseName.slice(dotIdx).toLowerCase();
}

/**
 * 根据文件真实扩展名生成安全的终端运行命令；不支持或非法路径返回 `null`。
 */
export function resolveRunCommandForFile(filePath: string | null | undefined): string | null {
  if (typeof filePath !== "string") {
    return null;
  }
  const trimmed = filePath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    return null;
  }
  const ext = extractFileExtension(trimmed);
  const runner = RUNNER_BY_EXTENSION[ext];
  if (!runner) {
    return null;
  }
  return `${runner} ${posixShellQuote(trimmed)}`;
}

export function getRunUnsupportedMessage(
  filePath: string | null | undefined,
  locale: UiLocale = "zh-CN",
): string {
  if (typeof filePath !== "string" || !filePath.trim()) {
    return translateFor(locale, "run.openFileFirst");
  }
  return translateFor(locale, "run.unsupportedFileType");
}

/**
 * Wave3 `memory` / `remember` 工具真实执行路径。
 *
 * 现行协议：模型 `remember`（旧 144 目录）或 `memory` 归一为 `{ type: "memory", content, scope }`。
 * 真实落盘复用现有窄 IPC，绝不直接碰 `~/.mrdayone` 或 `~/.lumind`：
 * - global → `global_memory_read` + `global_memory_save`（`~/.openlumind/memory/MEMORY.md`，CAS）；
 * - project → `auto_memory_dir({ project })` + `read_text_file` + `write_text_file_if_unchanged`
 *   （`~/.openlumind/projects/<slug>/memory/MEMORY.md`）。
 *
 * 凭据保护双保险：wave3Host 入口门禁已扫一遍；执行器直接调用时仍再扫一遍，
 * 命中时拒绝写入且错误文案绝不回显原文。
 */

import { scanCredentialBeforePersist } from "./credentialScanner";
import {
  errorMessage,
  refuseBeforeSideEffect,
  type ContextToolCallLike,
  type ContextToolHandlerContext,
  type ContextToolResult,
} from "./contextToolTypes";

function normalizeFact(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

function appendBullet(existing: string, bullet: string): { text: string; added: boolean } {
  const current = String(existing ?? "");
  const lines = current.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes(bullet)) {
    return { text: current, added: false };
  }
  const base = current.replace(/\s+$/, "");
  return { text: base ? `${base}\n${bullet}\n` : `${bullet}\n`, added: true };
}

function isMissingFileError(error: unknown): boolean {
  return /ENOENT|not found|No such file|cannot open|does not exist|不存在|未找到/i.test(
    errorMessage(error),
  );
}

function fail(
  type: string,
  code: string,
  message: string,
  attempted: boolean,
): ContextToolResult {
  return {
    type,
    ok: false,
    attempted,
    content: message,
    failure: { attempted, code, message },
  };
}

export async function executeMemoryTool(
  call: ContextToolCallLike,
  ctx: ContextToolHandlerContext,
): Promise<ContextToolResult> {
  const type = String(call.type || "memory");
  const content = normalizeFact(call.content);
  if (!content) {
    return fail(type, "invalid_arguments", "[ERROR] 记住内容不能为空。", false);
  }
  const scan = scanCredentialBeforePersist(content);
  if (scan.blocked) {
    const message = `[BLOCKED] ${scan.reason}`;
    return {
      type,
      ok: false,
      attempted: false,
      content: message,
      failure: { attempted: false, code: "secret_in_persistent_write", message },
    };
  }

  const scope = String(call.scope ?? "").trim().toLowerCase() === "global" ? "global" : "project";
  const bullet = `- ${content}`;

  try {
    if (scope === "global") {
      const read = await ctx.invoke("global_memory_read");
      let existing = "";
      let path = "~/.openlumind/memory/MEMORY.md";
      if (typeof read === "string") {
        existing = read;
      } else if (read && typeof read === "object") {
        const record = read as Record<string, unknown>;
        if (typeof record.text === "string") existing = record.text;
        if (typeof record.path === "string" && record.path.trim()) path = record.path;
      }
      const { text, added } = appendBullet(existing, bullet);
      if (added) {
        const refused = await refuseBeforeSideEffect(type, ctx, "memory.global_memory_save");
        if (refused) return refused;
        const saved = await ctx.invoke("global_memory_save", {
          text,
          expectedContent: existing,
        });
        if (typeof saved === "string" && saved.trim()) path = saved;
      }
      return {
        type,
        ok: true,
        path,
        content: `${added ? "已记入全局记忆（跨所有项目，每次都会带上）" : "全局记忆中已存在，未重复写入"}：${content}`,
        raw: { command: "global_memory_save", path, added, scope },
      };
    }

    const projectRoot = String(
      ctx.root ||
        ctx.run?.root ||
        ctx.run?.session?.project ||
        ctx.session?.project ||
        ctx.getWorkspaceRoot?.() ||
        "",
    )
      .trim()
      .replace(/\/+$/, "");
    if (!projectRoot) {
      return fail(
        type,
        "NO_WORKSPACE",
        "[ERROR] 未打开工作区，无法写入项目记忆；请改用 global 或打开工作区。",
        false,
      );
    }

    const dirResult = await ctx.invoke("auto_memory_dir", { project: projectRoot });
    const dir = typeof dirResult === "string" ? dirResult.replace(/\/+$/, "") : "";
    if (!dir) {
      return fail(
        type,
        "MEMORY_DIR_UNAVAILABLE",
        "[ERROR] 无法确定项目记忆目录，未写入记忆。",
        false,
      );
    }

    const indexPath = `${dir}/MEMORY.md`;
    let existing: string | null = null;
    try {
      const current = await ctx.invoke("read_text_file", { path: indexPath });
      existing = typeof current === "string" ? current : String(current ?? "");
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
    }

    const { text, added } = appendBullet(existing ?? "", bullet);
    if (added) {
      const refused = await refuseBeforeSideEffect(type, ctx, "memory.write_text_file_if_unchanged");
      if (refused) return refused;
      await ctx.invoke("write_text_file_if_unchanged", {
        path: indexPath,
        expectedContent: existing,
        content: text,
      });
    }
    return {
      type,
      ok: true,
      path: indexPath,
      content: `${added ? "已记入项目记忆" : "项目记忆中已存在，未重复写入"}：${content}`,
      raw: { command: "write_text_file_if_unchanged", path: indexPath, added, scope },
    };
  } catch (error) {
    if (ctx.signal?.aborted || ctx.isCancelled?.()) throw error;
    return fail(
      type,
      "MEMORY_WRITE_FAILED",
      `[ERROR] 写入记忆失败：${errorMessage(error)}`,
      true,
    );
  }
}

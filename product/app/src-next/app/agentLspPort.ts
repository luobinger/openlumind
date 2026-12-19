/**
 * Agent `lsp` 工具的真实适配器（app 层）。
 *
 * 把目录 `lsp` 的只读动作映射到既有编辑器 LSP 基础设施（`createLspClient` /
 * `lsp_start` / `lsp_send` / `lsp_stop` + `getDiagnostics`），不在 features/agent 内跨层导入
 * features/editor。每次查询独立创建客户端并停止会话，避免后台残留语言服务器进程；
 * 工作区二进制默认不受信任（`trustWorkspaceBinaries: false`），找不到服务器时诚实报错。
 */

import { ipc } from "../core/ipc";
import type { DesktopLspIpcPort, DesktopLspQueryArgs } from "../features/agent";
import { inferLanguageFromPath } from "../features/editor/editorStore";
import { createLspClient, normalizeFileUri, type LspClient } from "../features/editor/lspClient";

const KNOWN_LSP_LANGS = new Set([
  "typescript", "javascript", "rust", "python", "go", "c", "cpp", "objective-c",
  "html", "css", "json", "java", "ruby", "php", "lua", "shell", "yaml", "csharp",
  "kotlin", "swift", "dart", "elixir", "clojure", "scala", "hcl", "graphql",
  "dockerfile", "vue",
]);

export interface CreateAgentLspPortOptions {
  readonly readTextFile?: (args: { path: string }) => Promise<string>;
  readonly createClient?: () => LspClient;
  readonly timeoutMs?: number;
  readonly diagnosticsWaitMs?: number;
  readonly trustWorkspaceBinaries?: boolean;
}

function resolveLang(filePath: string): string {
  const inferred = inferLanguageFromPath(filePath).trim().toLowerCase();
  if (!KNOWN_LSP_LANGS.has(inferred)) {
    throw new Error(`不支持的语言 "${inferred || "unknown"}"（${filePath}）`);
  }
  return inferred;
}

function resolveColumn(
  text: string,
  line: number,
  symbol?: string,
  explicitColumn?: number,
): number {
  if (typeof explicitColumn === "number" && Number.isFinite(explicitColumn) && explicitColumn > 0) {
    return Math.floor(explicitColumn);
  }
  const lines = text.split(/\r?\n/);
  const lineText = lines[line - 1] ?? "";
  if (symbol) {
    const idx = lineText.indexOf(symbol);
    if (idx >= 0) return idx + 1;
    throw new Error(`symbol "${symbol}" 不在第 ${line} 行（${lineText.slice(0, 80)}）`);
  }
  const first = lineText.search(/\S/);
  return first >= 0 ? first + 1 : 1;
}

export function createAgentLspPort(
  options: CreateAgentLspPortOptions = {},
): DesktopLspIpcPort {
  const timeoutMs = options.timeoutMs ?? 15000;
  const diagnosticsWaitMs = options.diagnosticsWaitMs ?? 3000;
  const readTextFile =
    options.readTextFile ?? ((args: { path: string }) => ipc.files.readTextFile({ path: args.path }));
  const createClient = options.createClient ?? (() => createLspClient());

  async function withDocument<T>(
    args: DesktopLspQueryArgs,
    run: (client: LspClient, lang: string, text: string) => Promise<T>,
  ): Promise<T> {
    if (!args.path || !args.workspaceRoot) {
      throw new Error("缺少 path 或 workspaceRoot");
    }
    const lang = resolveLang(args.path);
    const client = createClient();
    let started = false;
    try {
      await client.startSession(lang, {
        workspace: args.workspaceRoot,
        trustWorkspaceBinaries: options.trustWorkspaceBinaries === true,
        timeoutMs,
      });
      started = true;
      const text = await readTextFile({ path: args.path });
      await client.didOpen(lang, {
        uri: args.path,
        languageId: lang,
        version: 1,
        text,
      });
      return await run(client, lang, text);
    } finally {
      if (started) {
        await client.stopSession(lang).catch(() => {});
      }
      client.dispose();
    }
  }

  const requestOptions = (args: DesktopLspQueryArgs) => ({
    timeoutMs,
    ...(args.signal ? { signal: args.signal } : {}),
  });

  return {
    async diagnostics(args) {
      return await withDocument(args, async (client, lang) => {
        const uri = normalizeFileUri(args.path);
        try {
          const pull = await client.request<unknown>(
            lang,
            "textDocument/diagnostic",
            { textDocument: { uri } },
            { timeoutMs: Math.min(timeoutMs, 4000), ...(args.signal ? { signal: args.signal } : {}) },
          );
          if (pull && typeof pull === "object" && Array.isArray((pull as { items?: unknown }).items)) {
            return (pull as { items: unknown[] }).items;
          }
        } catch {
          // 语言服务器不支持拉取诊断时回退到等待 publishDiagnostics 推送。
        }
        const deadline = Date.now() + Math.min(timeoutMs, diagnosticsWaitMs);
        while (Date.now() < deadline) {
          if (args.signal?.aborted) throw new Error("LSP diagnostics aborted");
          const pushed = client.getDiagnostics(args.path);
          if (pushed.length > 0) return [...pushed];
          await new Promise((resolveWait) => setTimeout(resolveWait, 50));
        }
        throw new Error("语言服务器未返回诊断（不支持拉取诊断且未在等待窗口内推送 publishDiagnostics）");
      });
    },
    async definition(args) {
      const line = args.line ?? 0;
      if (line < 1) throw new Error("lsp definition 需要 1 起始的 line");
      return await withDocument(args, async (client, lang, text) => {
        const column = resolveColumn(text, line, args.symbol, args.column);
        return await client.definition(lang, args.path, line, column, requestOptions(args));
      });
    },
    async references(args) {
      const line = args.line ?? 0;
      if (line < 1) throw new Error("lsp references 需要 1 起始的 line");
      return await withDocument(args, async (client, lang, text) => {
        const column = resolveColumn(text, line, args.symbol, args.column);
        return await client.request<unknown>(
          lang,
          "textDocument/references",
          {
            textDocument: { uri: normalizeFileUri(args.path) },
            position: { line: line - 1, character: column - 1 },
            context: { includeDeclaration: true },
          },
          requestOptions(args),
        );
      });
    },
    async hover(args) {
      const line = args.line ?? 0;
      if (line < 1) throw new Error("lsp hover 需要 1 起始的 line");
      return await withDocument(args, async (client, lang, text) => {
        const column = resolveColumn(text, line, args.symbol, args.column);
        return await client.hover(lang, args.path, line, column, requestOptions(args));
      });
    },
    async symbols(args) {
      return await withDocument(args, async (client, lang) => {
        return await client.documentSymbol(lang, args.path, requestOptions(args));
      });
    },
  };
}

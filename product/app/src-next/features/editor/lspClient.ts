/**
 * 编辑器 LSP 客户端封装与问题匹配器（脱离 React，纯 TS 可单测）。
 * 依赖边界：仅依赖 core/ipc 与 shared/disposable，严禁导入 react 或 monaco-editor。
 */

import {
  createIpcChannel,
  ipc,
  type IpcChannel,
  type IpcCommandArgs,
  type LspServerStatus,
} from "../../core/ipc";
import {
  createAbortScope,
  DisposableStore,
  toDisposable,
  type Disposable,
} from "../../shared/disposable";

export type DiagnosticSeverity = "error" | "warning" | "info" | "hint";

export interface EditorDiagnostic {
  readonly uri: string;
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly endColumn: number;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly code?: string;
  readonly source?: string;
}

export interface DiagnosticCounts {
  readonly error: number;
  readonly warning: number;
  readonly info: number;
  readonly hint: number;
  readonly total: number;
}

export interface RawLspPosition {
  readonly line?: number;
  readonly character?: number;
}

export interface RawLspRange {
  readonly start?: RawLspPosition;
  readonly end?: RawLspPosition;
}

export interface RawLspDiagnostic {
  readonly range?: RawLspRange;
  readonly severity?: number;
  readonly code?: string | number;
  readonly source?: string;
  readonly message?: string;
}

export interface ParsedProblem {
  readonly file: string;
  readonly line: number;
  readonly col: number;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly code?: string;
  readonly source: string;
}

export type ProblemMatcherName =
  | "tsc"
  | "rustc"
  | "gcc"
  | "eslint"
  | "python"
  | "go"
  | "auto";

export interface LspPort {
  serverStatus(args: {
    lang: string;
    workspace?: string | null;
    trustWorkspaceBinaries?: boolean | null;
  }): Promise<LspServerStatus>;
  install(args: {
    lang: string;
    Workspace?: string | null;
    TrustWorkspaceBinaries?: boolean | null;
    onEvent: IpcChannel<unknown>;
  }): Promise<void>;
  createEventChannel?(onEvent: (event: unknown) => void): IpcChannel<unknown>;
}

export interface LspClientSnapshot {
  readonly statuses: Readonly<Record<string, LspServerStatus>>;
  readonly diagnosticsByUri: Readonly<Record<string, readonly EditorDiagnostic[]>>;
  readonly counts: DiagnosticCounts;
}

export interface CheckStatusOptions {
  readonly workspace?: string | null;
  readonly trustWorkspaceBinaries?: boolean | null;
  readonly timeoutMs?: number;
}

export interface InstallServerOptions {
  readonly workspace?: string | null;
  readonly trustWorkspaceBinaries?: boolean | null;
  readonly onProgress?: (event: unknown) => void;
}

export interface CreateLspClientOptions {
  readonly port?: LspPort;
  readonly defaultTimeoutMs?: number;
}

export interface LspClient extends Disposable {
  getSnapshot(): LspClientSnapshot;
  subscribe(listener: () => void): Disposable;
  checkServerStatus(lang: string, options?: CheckStatusOptions): Promise<LspServerStatus>;
  installServer(lang: string, options?: InstallServerOptions): Promise<LspServerStatus>;
  applyPublishDiagnostics(
    uriOrPath: string,
    rawDiagnostics: readonly RawLspDiagnostic[],
  ): readonly EditorDiagnostic[];
  setDiagnostics(
    uriOrPath: string,
    diagnostics: readonly EditorDiagnostic[],
  ): void;
  clearDiagnostics(uriOrPath: string): void;
  clearAllDiagnostics(): void;
  getDiagnostics(uriOrPath: string): readonly EditorDiagnostic[];
  getDiagnosticCounts(uriOrPath?: string): DiagnosticCounts;
  applyProblemOutput(
    output: string,
    options?: { readonly matcher?: string; readonly command?: string; readonly cwd?: string },
  ): readonly ParsedProblem[];
}

const SERVER_LANG_ALIAS: Readonly<Record<string, string>> = Object.freeze({
  rust: "rust",
  python: "python",
  go: "go",
  c: "c",
  cpp: "cpp",
  typescript: "typescript",
  javascript: "javascript",
  html: "html",
  css: "css",
  json: "json",
});

export function resolveLspServerLang(lang: string): string {
  const normalized = lang.trim().toLowerCase();
  return SERVER_LANG_ALIAS[normalized] ?? normalized;
}

export function normalizeFileUri(uriOrPath: string): string {
  const trimmed = uriOrPath.trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return trimmed;
  }
  const slashPath = trimmed.replace(/\\/g, "/");
  if (/^[a-zA-Z]:\//.test(slashPath)) {
    return `file:///${slashPath}`;
  }
  return slashPath.startsWith("/") ? `file://${slashPath}` : `file:///${slashPath}`;
}

export function mapLspSeverity(severity?: number): DiagnosticSeverity {
  switch (severity) {
    case 1:
      return "error";
    case 2:
      return "warning";
    case 3:
      return "info";
    case 4:
      return "hint";
    default:
      return "error";
  }
}

function normProblemSeverity(raw: string): DiagnosticSeverity {
  const v = String(raw || "").toLowerCase();
  if (v.startsWith("err") || v === "fatal error" || v === "fatal") return "error";
  if (v.startsWith("warn")) return "warning";
  if (v === "hint") return "hint";
  if (v === "info" || v === "information" || v === "note") return "info";
  return "error";
}

function splitLines(text: string): string[] {
  return String(text || "").split(/\r?\n/);
}

function matchTsc(text: string): ParsedProblem[] {
  const out: ParsedProblem[] = [];
  const reParen = /^(.+?)\((\d+),(\d+)\):\s+(error|warning|info)\s+(TS\d+)\s*:\s+(.*)$/;
  const reColon = /^(.+?):(\d+):(\d+)\s*-\s*(error|warning|info)\s+(TS\d+)\s*:\s+(.*)$/;
  for (const line of splitLines(text)) {
    const m = reParen.exec(line) || reColon.exec(line);
    if (m) {
      out.push({
        file: m[1] ?? "",
        line: Number(m[2]),
        col: Number(m[3]),
        severity: normProblemSeverity(m[4] ?? "error"),
        code: m[5],
        message: m[6] ?? "",
        source: "ts",
      });
    }
  }
  return out;
}

function matchRustc(text: string): ParsedProblem[] {
  const out: ParsedProblem[] = [];
  const head = /^(error|warning)(?:\[([A-Za-z0-9]+)\])?:\s+(.*)$/;
  const loc = /^\s*-->\s+(.+?):(\d+):(\d+)\s*$/;
  let cur: { severity: DiagnosticSeverity; code?: string; message: string; source: string } | null = null;
  for (const line of splitLines(text)) {
    const h = head.exec(line);
    if (h) {
      const msg = h[3] ?? "";
      if (/aborting due to|previous error|could not compile|generated \d+ warning/i.test(msg)) {
        cur = null;
      } else {
        cur = {
          severity: normProblemSeverity(h[1] ?? "error"),
          code: h[2] || undefined,
          message: msg,
          source: "rustc",
        };
      }
      continue;
    }
    const l = loc.exec(line);
    if (l && cur) {
      out.push({
        ...cur,
        file: l[1] ?? "",
        line: Number(l[2]),
        col: Number(l[3]),
      });
      cur = null;
    }
  }
  return out;
}

function matchGcc(text: string): ParsedProblem[] {
  const out: ParsedProblem[] = [];
  const re = /^(.+?):(\d+):(?:(\d+):)?\s+(fatal error|error|warning|note):\s+(.*)$/;
  for (const line of splitLines(text)) {
    const m = re.exec(line);
    if (m) {
      out.push({
        file: m[1] ?? "",
        line: Number(m[2]),
        col: m[3] ? Number(m[3]) : 1,
        severity: normProblemSeverity(m[4] ?? "error"),
        message: m[5] ?? "",
        source: "gcc",
      });
    }
  }
  return out;
}

function matchEslint(text: string): ParsedProblem[] {
  const out: ParsedProblem[] = [];
  let file: string | null = null;
  const fileRe = /^(?:\/|\.{0,2}[\\/]|[A-Za-z]:[\\/]).+/;
  const rowRe = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.*?)(?:\s{2,}([\w./-]+))?\s*$/;
  for (const line of splitLines(text)) {
    const r = rowRe.exec(line);
    if (r && file) {
      out.push({
        file,
        line: Number(r[1]),
        col: Number(r[2]),
        severity: normProblemSeverity(r[3] ?? "error"),
        message: (r[4] ?? "").trim(),
        code: r[5],
        source: "eslint",
      });
      continue;
    }
    const trimmed = line.trim();
    if (
      trimmed &&
      !/^\s/.test(line) &&
      fileRe.test(trimmed) &&
      !/^\d+\s+problems?/.test(trimmed) &&
      !/[✖✓]/.test(trimmed)
    ) {
      file = trimmed;
    }
  }
  return out;
}

function matchPython(text: string): ParsedProblem[] {
  const out: ParsedProblem[] = [];
  const flake = /^(.+?):(\d+):(\d+):\s+([A-Z]+\d+)\s+(.*)$/;
  const mypy = /^(.+?):(\d+):\s+(error|warning|note):\s+(.*)$/;
  const pyright = /^(.+?):(\d+):(\d+)\s*-\s*(error|warning|information):\s+(.*)$/;
  for (const line of splitLines(text)) {
    let m = flake.exec(line);
    if (m) {
      const code = m[4] ?? "";
      out.push({
        file: m[1] ?? "",
        line: Number(m[2]),
        col: Number(m[3]),
        severity: code[0] === "E" || code[0] === "F" ? "error" : "warning",
        code,
        message: m[5] ?? "",
        source: "python",
      });
      continue;
    }
    m = pyright.exec(line);
    if (m) {
      out.push({
        file: m[1] ?? "",
        line: Number(m[2]),
        col: Number(m[3]),
        severity: normProblemSeverity(m[4] ?? "error"),
        message: m[5] ?? "",
        source: "pyright",
      });
      continue;
    }
    m = mypy.exec(line);
    if (m) {
      out.push({
        file: m[1] ?? "",
        line: Number(m[2]),
        col: 1,
        severity: normProblemSeverity(m[3] ?? "error"),
        message: m[4] ?? "",
        source: "mypy",
      });
    }
  }
  return out;
}

function matchGo(text: string): ParsedProblem[] {
  const out: ParsedProblem[] = [];
  const re = /^(?:vet:\s*)?(\.{0,2}[^\s:][^:]*\.go):(\d+):(?:(\d+):)?\s+(.*)$/;
  for (const line of splitLines(text)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = re.exec(trimmed);
    if (!m) continue;
    const message = (m[4] ?? "").trim();
    if (!message) continue;
    out.push({
      file: m[1] ?? "",
      line: Number(m[2]),
      col: m[3] ? Number(m[3]) : 1,
      severity: /^warning\b/i.test(message) ? "warning" : "error",
      message: message.replace(/^(?:error|warning):\s*/i, ""),
      source: "go",
    });
  }
  return out;
}

const MATCHERS: Readonly<Record<Exclude<ProblemMatcherName, "auto">, (text: string) => ParsedProblem[]>> = {
  tsc: matchTsc,
  rustc: matchRustc,
  gcc: matchGcc,
  eslint: matchEslint,
  python: matchPython,
  go: matchGo,
};

export function pickProblemMatcher(name?: string, command?: string): ProblemMatcherName {
  const n = String(name || "").toLowerCase();
  if (n.includes("tsc")) return "tsc";
  if (n.includes("rustc") || n.includes("cargo")) return "rustc";
  if (n.includes("eslint")) return "eslint";
  if (n.includes("gcc") || n.includes("clang") || n.includes("cpp")) return "gcc";
  if (/python|flake|mypy|pyright|ruff/.test(n)) return "python";
  if (/^\$?go(lang)?$|gopls|staticcheck|golangci/.test(n)) return "go";

  const c = String(command || "").toLowerCase();
  if (
    /(^|[;&|]\s*)go\s+(build|vet|test|run|install|generate)\b/.test(c) ||
    /\bgolangci-lint\b|\bstaticcheck\b/.test(c)
  ) {
    return "go";
  }
  if (/\bcargo\b|\brustc\b/.test(c)) return "rustc";
  if (/\btsc\b|vue-tsc|tspc/.test(c)) return "tsc";
  if (/eslint/.test(c)) return "eslint";
  if (/\bg\+\+\b|\bgcc\b|\bclang\b|\bclang\+\+\b|\bmake\b|\bcmake\b/.test(c)) return "gcc";
  if (/python|flake8|mypy|pyright|ruff|pytest/.test(c)) return "python";
  return "auto";
}

function dedupeProblems(problems: readonly ParsedProblem[]): ParsedProblem[] {
  const seen = new Set<string>();
  const out: ParsedProblem[] = [];
  for (const p of problems) {
    if (!p.file || !p.line) continue;
    const sig = `${p.file}|${p.line}|${p.col}|${p.severity}|${p.message}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(
      Object.freeze({
        file: p.file,
        line: Math.max(1, p.line | 0),
        col: Math.max(1, (p.col | 0) || 1),
        severity: p.severity,
        message: p.message || "",
        code: p.code,
        source: p.source,
      }),
    );
  }
  return out;
}

export function parseProblems(
  output: string,
  opts: { readonly matcher?: string; readonly command?: string } = {},
): readonly ParsedProblem[] {
  const key = pickProblemMatcher(opts.matcher, opts.command);
  if (key === "auto") {
    const merged: ParsedProblem[] = [];
    for (const fn of Object.values(MATCHERS)) {
      merged.push(...fn(output));
    }
    return Object.freeze(dedupeProblems(merged));
  }
  return Object.freeze(dedupeProblems(MATCHERS[key](output)));
}

function countDiagnostics(list: readonly EditorDiagnostic[]): DiagnosticCounts {
  let error = 0;
  let warning = 0;
  let info = 0;
  let hint = 0;
  for (const d of list) {
    if (d.severity === "error") error += 1;
    else if (d.severity === "warning") warning += 1;
    else if (d.severity === "info") info += 1;
    else hint += 1;
  }
  return Object.freeze({
    error,
    warning,
    info,
    hint,
    total: list.length,
  });
}

function createDefaultLspPort(): LspPort {
  return {
    serverStatus: (args) => ipc.lsp.serverStatus(args),
    install: (args) =>
      ipc.lsp.install({
        lang: args.lang,
        Workspace: args.Workspace,
        TrustWorkspaceBinaries: args.TrustWorkspaceBinaries,
        onEvent: args.onEvent as IpcCommandArgs<"lsp_install">["onEvent"],
      }),
    createEventChannel: (onEvent) => createIpcChannel(onEvent),
  };
}

function withTimeoutAndAbort<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
  label: string,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new Error(`LSP request aborted (${label})`));
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`LSP request timed out after ${timeoutMs}ms (${label})`));
    }, timeoutMs);

    const onAbort = () => {
      cleanup();
      reject(new Error(`LSP request aborted (${label})`));
    };

    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };

    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (err) => {
        cleanup();
        reject(err);
      },
    );
  });
}

export function createLspClient(options: CreateLspClientOptions = {}): LspClient {
  const port = options.port ?? createDefaultLspPort();
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 15000;
  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();
  const statuses = new Map<string, LspServerStatus>();
  const diagnosticsMap = new Map<string, readonly EditorDiagnostic[]>();
  const inflightStatus = new Map<string, Promise<LspServerStatus>>();

  function buildSnapshot(): LspClientSnapshot {
    const statusObj: Record<string, LspServerStatus> = {};
    for (const [k, v] of statuses.entries()) {
      statusObj[k] = Object.freeze({ ...v });
    }
    const diagObj: Record<string, readonly EditorDiagnostic[]> = {};
    const allDiags: EditorDiagnostic[] = [];
    for (const [uri, list] of diagnosticsMap.entries()) {
      diagObj[uri] = list;
      allDiags.push(...list);
    }
    return Object.freeze({
      statuses: Object.freeze(statusObj),
      diagnosticsByUri: Object.freeze(diagObj),
      counts: countDiagnostics(allDiags),
    });
  }

  let snapshot: LspClientSnapshot = buildSnapshot();

  function commit(): void {
    snapshot = buildSnapshot();
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }

  const client: LspClient = {
    getSnapshot(): LspClientSnapshot {
      return snapshot;
    },

    subscribe(listener: () => void): Disposable {
      if (disposables.isDisposed) {
        return toDisposable(() => {});
      }
      listeners.add(listener);
      return toDisposable(() => {
        listeners.delete(listener);
      });
    },

    async checkServerStatus(
      lang: string,
      checkOptions: CheckStatusOptions = {},
    ): Promise<LspServerStatus> {
      const serverLang = resolveLspServerLang(lang);
      const workspace = checkOptions.workspace ?? null;
      const dedupeKey = `${serverLang}::${workspace ?? ""}`;
      const existing = inflightStatus.get(dedupeKey);
      if (existing) {
        return existing;
      }

      const scope = disposables.add(createAbortScope());
      const timeoutMs = checkOptions.timeoutMs ?? defaultTimeoutMs;

      const req = withTimeoutAndAbort(
        port.serverStatus({
          lang: serverLang,
          workspace,
          trustWorkspaceBinaries: checkOptions.trustWorkspaceBinaries ?? null,
        }),
        timeoutMs,
        scope.signal,
        `lsp_server_status:${serverLang}`,
      )
        .then((status) => {
          statuses.set(serverLang, Object.freeze({ ...status }));
          commit();
          return status;
        })
        .finally(() => {
          inflightStatus.delete(dedupeKey);
          scope.dispose();
        });

      inflightStatus.set(dedupeKey, req);
      return req;
    },

    async installServer(
      lang: string,
      installOptions: InstallServerOptions = {},
    ): Promise<LspServerStatus> {
      const serverLang = resolveLspServerLang(lang);
      const channel = port.createEventChannel
        ? port.createEventChannel((ev) => installOptions.onProgress?.(ev))
        : createIpcChannel((ev) => installOptions.onProgress?.(ev));

      await port.install({
        lang: serverLang,
        Workspace: installOptions.workspace ?? null,
        TrustWorkspaceBinaries: installOptions.trustWorkspaceBinaries ?? null,
        onEvent: channel,
      });

      return client.checkServerStatus(serverLang, {
        workspace: installOptions.workspace ?? null,
        trustWorkspaceBinaries: installOptions.trustWorkspaceBinaries ?? null,
      });
    },

    applyPublishDiagnostics(
      uriOrPath: string,
      rawDiagnostics: readonly RawLspDiagnostic[],
    ): readonly EditorDiagnostic[] {
      const uri = normalizeFileUri(uriOrPath);
      const mapped = Object.freeze(
        rawDiagnostics.map((d) => {
          const startLine = Math.max(1, (d.range?.start?.line ?? 0) + 1);
          const startCol = Math.max(1, (d.range?.start?.character ?? 0) + 1);
          const endLine = Math.max(startLine, (d.range?.end?.line ?? 0) + 1);
          const endCol = Math.max(1, (d.range?.end?.character ?? 0) + 1);
          return Object.freeze({
            uri,
            line: startLine,
            column: startCol,
            endLine,
            endColumn: endCol,
            severity: mapLspSeverity(d.severity),
            message: String(d.message ?? ""),
            code: d.code !== undefined ? String(d.code) : undefined,
            source: d.source,
          } satisfies EditorDiagnostic);
        }),
      );
      if (mapped.length === 0) {
        diagnosticsMap.delete(uri);
      } else {
        diagnosticsMap.set(uri, mapped);
      }
      commit();
      return mapped;
    },

    setDiagnostics(
      uriOrPath: string,
      diagnostics: readonly EditorDiagnostic[],
    ): void {
      const uri = normalizeFileUri(uriOrPath);
      if (diagnostics.length === 0) {
        diagnosticsMap.delete(uri);
      } else {
        diagnosticsMap.set(
          uri,
          Object.freeze(diagnostics.map((d) => Object.freeze({ ...d, uri }))),
        );
      }
      commit();
    },

    clearDiagnostics(uriOrPath: string): void {
      const uri = normalizeFileUri(uriOrPath);
      if (diagnosticsMap.delete(uri)) {
        commit();
      }
    },

    clearAllDiagnostics(): void {
      if (diagnosticsMap.size === 0) {
        return;
      }
      diagnosticsMap.clear();
      commit();
    },

    getDiagnostics(uriOrPath: string): readonly EditorDiagnostic[] {
      const uri = normalizeFileUri(uriOrPath);
      return diagnosticsMap.get(uri) ?? Object.freeze([]);
    },

    getDiagnosticCounts(uriOrPath?: string): DiagnosticCounts {
      if (uriOrPath !== undefined) {
        return countDiagnostics(client.getDiagnostics(uriOrPath));
      }
      return snapshot.counts;
    },

    applyProblemOutput(
      output: string,
      problemOpts: { readonly matcher?: string; readonly command?: string; readonly cwd?: string } = {},
    ): readonly ParsedProblem[] {
      const problems = parseProblems(output, problemOpts);
      const grouped = new Map<string, EditorDiagnostic[]>();
      const cwd = problemOpts.cwd ? problemOpts.cwd.replace(/[\\/]+$/, "") : "";

      for (const p of problems) {
        const resolvedPath =
          cwd && !/^([a-zA-Z]:[\\/]|\/)/.test(p.file)
            ? `${cwd}/${p.file.replace(/^\.\//, "")}`
            : p.file;
        const uri = normalizeFileUri(resolvedPath);
        const list = grouped.get(uri) ?? [];
        list.push({
          uri,
          line: p.line,
          column: p.col,
          endLine: p.line,
          endColumn: p.col + 1,
          severity: p.severity,
          message: p.message,
          code: p.code,
          source: p.source,
        });
        grouped.set(uri, list);
      }

      for (const [uri, list] of grouped.entries()) {
        diagnosticsMap.set(
          uri,
          Object.freeze(list.map((item) => Object.freeze(item))),
        );
      }
      if (grouped.size > 0) {
        commit();
      }
      return problems;
    },

    dispose(): void {
      inflightStatus.clear();
      statuses.clear();
      diagnosticsMap.clear();
      listeners.clear();
      snapshot = buildSnapshot();
      disposables.dispose();
    },
  };

  disposables.add(
    toDisposable(() => {
      inflightStatus.clear();
      listeners.clear();
    }),
  );

  return client;
}

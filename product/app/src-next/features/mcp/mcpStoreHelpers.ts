import type { McpUserConfig } from "../../core/ipc";
import type { McpToolPinEntry } from "./mcpLifecycle";

export class VersionedKeys {
  private readonly versions = new Map<string, number>();

  constructor(private readonly normalize: (name: string) => string = (name) => name) {}

  current(name: string): number {
    return this.versions.get(this.normalize(name)) ?? 0;
  }

  bump(name: string): number {
    const key = this.normalize(name);
    const next = (this.versions.get(key) ?? 0) + 1;
    this.versions.set(key, next);
    return next;
  }
}

export class McpApprovalTracker {
  private readonly versions = new VersionedKeys();
  private readonly pending: Array<{ readonly token: number; readonly key: string }> = [];
  private sequence = 0;

  begin(key: string): { readonly token: number; readonly key: string; readonly version: number } {
    const token = ++this.sequence;
    this.pending.push({ token, key });
    return { token, key, version: this.versions.bump(key) };
  }

  isCurrent(key: string, version: number): boolean {
    return this.versions.current(key) === version;
  }

  finish(token: number): string | null {
    const index = this.pending.findIndex((item) => item.token === token);
    if (index >= 0) {
      this.pending.splice(index, 1);
    }
    return this.pending.at(-1)?.key ?? null;
  }
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return String(error || "未知错误");
}

export function sameMcpServerName(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export const MCP_CONFIG_CONFLICT_MARKER = "MCP_CONFIG_CONFLICT";

export function isMcpConfigConflict(error: unknown): boolean {
  return toErrorMessage(error).includes(MCP_CONFIG_CONFLICT_MARKER);
}

export function mcpConfigRevision(config: McpUserConfig | null | undefined): string | null {
  const revision = (config as { revision?: unknown } | null | undefined)?.revision;
  return typeof revision === "string" && revision.trim() ? revision.trim() : null;
}

export interface McpConfigMutation<T> {
  readonly result: T;
  readonly next: McpUserConfig;
  readonly text?: string;
}

export async function runMcpConfigCas<T>(options: {
  readonly read: () => Promise<McpUserConfig>;
  readonly save: (args: {
    text: string;
    force?: boolean | null;
    expectedRevision?: string | null;
  }) => Promise<unknown>;
  readonly mutate: (current: McpUserConfig) => McpConfigMutation<T>;
  readonly force?: boolean;
  readonly maxAttempts?: number;
}): Promise<{
  readonly result: T;
  readonly before: McpUserConfig;
  readonly after: McpUserConfig;
  readonly written: boolean;
  readonly attempts: number;
}> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 5);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const before = await options.read();
    const mutation = options.mutate(before);
    if (!mutation.text) {
      return {
        result: mutation.result,
        before,
        after: mutation.next,
        written: false,
        attempts: attempt,
      };
    }
    const revision = mcpConfigRevision(before);
    try {
      await options.save({
        text: mutation.text,
        force: options.force ? true : null,
        ...(revision ? { expectedRevision: revision } : {}),
      });
      return {
        result: mutation.result,
        before,
        after: mutation.next,
        written: true,
        attempts: attempt,
      };
    } catch (error) {
      if (!isMcpConfigConflict(error) || attempt === maxAttempts) {
        throw error;
      }
    }
  }
  throw new Error("MCP 配置并发冲突重试次数耗尽");
}

export function collectPendingAuth(
  servers: readonly {
    readonly enabled: boolean;
    readonly awaitingAuth: boolean;
    readonly config: { readonly name: string };
  }[],
): string[] {
  return servers.filter((s) => s.enabled && s.awaitingAuth).map((s) => s.config.name);
}

export function collectFrozenToolPins(
  servers: readonly {
    readonly enabled: boolean;
    readonly toolPins: readonly McpToolPinEntry[];
  }[],
): McpToolPinEntry[] {
  const out: McpToolPinEntry[] = [];
  for (const s of servers) {
    if (!s.enabled) {
      continue;
    }
    for (const pin of s.toolPins) {
      if (pin.frozen) {
        out.push(pin);
      }
    }
  }
  return out;
}

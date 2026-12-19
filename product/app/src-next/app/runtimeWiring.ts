/**
 * 桌面端真实运行时装配辅助（`app/runtimeWiring.ts`）。
 * 负责：
 * - 严格区分 Tauri 真实桌面运行时与非 Tauri 浏览器 `?demo=1` 轻预览；
 * - 桌面端直连真实 Rust IPC（零 `DEMO_*` 假数据、零 `memoryFiles` 拦截）；
 * - 提供 UI 安全审批 Promise 队列（接入 `ApprovalDialog` 与 `chatOrchestrator`）。
 */

import { ipc, type ReaModuleState } from "@/core/ipc";
import type { GateDecision } from "@/core/security";
import type { AgentToolCall } from "@/features/agent";
import { summarizeToolArgs } from "@/features/agent";
import type { ApprovalRequestView } from "@/features/chat";
import { computeSha256Hex, type EditorFilePort } from "@/features/editor";
import { createDefaultGitIpcPort, type GitIpcPort } from "@/features/git";
import { createDefaultMcpIpcPort, type McpIpcPort } from "@/features/mcp";
import {
  REA_DEFAULT_PINNED_VERSION,
  createDefaultReaIpcPort,
  type ReaIpcPort,
} from "@/features/rea";
import { createDefaultSearchIpcPort, type SearchIpcPort } from "@/features/search";
import { createDefaultSkillsIpcPort, type SkillsIpcPort } from "@/features/skills";
import { detectTauriDesktopRuntime } from "@/features/terminal";

/**
 * 仅在非 Tauri 纯浏览器且 URL 显式携带 `?demo=1` 时返回 `true`。
 * Tauri 桌面端永远返回 `false`。
 */
export function isBrowserDemoPreviewEnabled(): boolean {
  if (detectTauriDesktopRuntime()) {
    return false;
  }
  if (typeof window === "undefined" || typeof window.location === "undefined") {
    return false;
  }
  try {
    return new URLSearchParams(window.location.search).get("demo") === "1";
  } catch {
    return false;
  }
}

export function createDesktopEditorFilePort(): EditorFilePort {
  if (detectTauriDesktopRuntime()) {
    return {
      async readTextFile(path) {
        return ipc.files.readTextFile({ path });
      },
      async writeTextFileIfUnchangedHashed({ path, expectedSha256, content }) {
        return ipc.files.writeTextFileIfUnchangedHashed({
          path,
          expectedSha256: expectedSha256 ?? null,
          content,
        });
      },
    };
  }

  const previewBuffer = new Map<string, string>();
  return {
    async readTextFile(path) {
      if (previewBuffer.has(path)) {
        return previewBuffer.get(path)!;
      }
      if (isBrowserDemoPreviewEnabled()) {
        const hint = `// 浏览器 ?demo=1 轻预览只读占位：${path}\n`;
        previewBuffer.set(path, hint);
        return hint;
      }
      throw new Error("非 Tauri 桌面环境无法读取本地文件，请在 OpenLumind 桌面端中打开工作区。");
    },
    async writeTextFileIfUnchangedHashed({ path, content }) {
      if (!isBrowserDemoPreviewEnabled()) {
        throw new Error("非 Tauri 桌面环境无法写入本地文件。");
      }
      previewBuffer.set(path, content);
      return computeSha256Hex(content);
    },
  };
}

export function createRuntimeGitIpcPort(): GitIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultGitIpcPort();
  }
  return {
    async status() {
      return { is_repo: false, branch: "", files: [] };
    },
    async diff() {
      return "";
    },
    async stage() {},
    async unstage() {},
    async commit() {
      return "";
    },
    async worktreeList() {
      return "";
    },
    async worktreeRemove() {
      return "";
    },
    async fetchIncoming() {
      return { upstream: "", ahead: 0, behind: 0, commits: [] };
    },
    async worktreeStale() {
      return [];
    },
  };
}

export function createRuntimeReaIpcPort(): ReaIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultReaIpcPort();
  }
  let previewState: ReaModuleState = {
    schema_version: 1,
    enabled: false,
    compliance_accepted_version: "",
    require_confirm_non_readonly: true,
    auto_disable_on_exit: true,
    active_session_dirty: false,
    source_mode: "managed",
    custom_entry_path: "",
    pinned_version: REA_DEFAULT_PINNED_VERSION,
  };
  return {
    async getState() {
      return { ...previewState };
    },
    async saveState(patch) {
      previewState = {
        ...previewState,
        enabled: patch.enabled ?? previewState.enabled,
        compliance_accepted_version:
          patch.compliance_accepted_version ?? previewState.compliance_accepted_version,
        require_confirm_non_readonly:
          patch.require_confirm_non_readonly ?? previewState.require_confirm_non_readonly,
        auto_disable_on_exit:
          patch.auto_disable_on_exit ?? previewState.auto_disable_on_exit,
        active_session_dirty:
          patch.active_session_dirty ?? previewState.active_session_dirty,
        source_mode: patch.source_mode ?? previewState.source_mode,
        custom_entry_path: patch.custom_entry_path ?? previewState.custom_entry_path,
        pinned_version: patch.pinned_version ?? previewState.pinned_version,
      };
      return { ...previewState };
    },
    async probeEnv() {
      return {
        node_supported: false,
        node_requirement: ">=20.0.0",
        managed_installed: false,
        custom_valid: false,
        custom_error: "浏览器纯预览模式；桌面端可探测/安装/体检 REA",
      };
    },
    async installManaged() {
      return {
        ok: false,
        stdout_tail: "",
        stderr_tail: "",
        error: "浏览器纯预览模式；桌面端可探测/安装/体检 REA",
      };
    },
    async uninstallManaged() {},
    async runDoctor() {
      return {
        ok: false,
        raw_stdout: "",
        raw_stderr: "",
        error: "浏览器纯预览模式；桌面端可探测/安装/体检 REA",
      };
    },
  };
}

export function createRuntimeSearchIpcPort(): SearchIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultSearchIpcPort();
  }
  const unavailable = () =>
    new Error("非 Tauri 桌面环境无法执行本地工作区搜索，请在 OpenLumind 桌面端中使用。");
  return {
    async searchInProject() {
      throw unavailable();
    },
    async replaceInProject() {
      throw unavailable();
    },
    async replaceInFile() {
      throw unavailable();
    },
    async listProjectFiles() {
      return { files: [], truncated: false };
    },
    async findFilesScan() {
      return { files: [], truncated: false, errors: [] };
    },
  };
}

export function createRuntimeMcpIpcPort(): McpIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultMcpIpcPort();
  }
  const unavailable = () =>
    new Error("非 Tauri 桌面环境无法操作本地 MCP 服务，请在 OpenLumind 桌面端中使用。");
  return {
    async userConfig() {
      return { path: "", servers: {}, disabled: [] };
    },
    async saveUserConfig() {
      throw unavailable();
    },
    async connectFull() {
      throw unavailable();
    },
    async status() {
      return false;
    },
    async disconnect() {
      throw unavailable();
    },
    async rediscover() {
      throw unavailable();
    },
    async serverLog() {
      return [];
    },
  };
}

export function createRuntimeSkillsIpcPort(): SkillsIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultSkillsIpcPort();
  }
  const unavailable = () =>
    new Error("非 Tauri 桌面环境无法读写本地 Skills 目录，请在 OpenLumind 桌面端中使用。");
  return {
    async skillsDir() {
      return "";
    },
    async readDir() {
      return [];
    },
    async readTextFile() {
      throw unavailable();
    },
    async writeFile() {
      throw unavailable();
    },
    async deleteSkill() {
      throw unavailable();
    },
  };
}

interface PendingApprovalEntry {
  readonly view: ApprovalRequestView;
  readonly resolve: (approved: boolean) => void;
}

export interface ApprovalQueueController {
  getQueue(): readonly ApprovalRequestView[];
  subscribe(listener: () => void): () => void;
  requestApproval(
    call: AgentToolCall,
    decision: GateDecision,
    signal: AbortSignal,
  ): Promise<boolean>;
  resolveApproval(id: string, approved: boolean): void;
  dispose(): void;
}

export function createApprovalQueue(): ApprovalQueueController {
  let seq = 0;
  let entries: PendingApprovalEntry[] = [];
  let cachedViews: readonly ApprovalRequestView[] = [];
  const listeners = new Set<() => void>();

  const emit = () => {
    cachedViews = entries.map((e) => e.view);
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  const removeAndResolve = (id: string, approved: boolean) => {
    const idx = entries.findIndex((e) => e.view.id === id);
    if (idx < 0) return;
    const [removed] = entries.splice(idx, 1);
    emit();
    removed?.resolve(approved);
  };

  return {
    getQueue() {
      return cachedViews;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    requestApproval(call, decision, signal) {
      if (signal.aborted) {
        return Promise.resolve(false);
      }
      seq += 1;
      const id = `approval-${Date.now()}-${seq}`;
      const view: ApprovalRequestView = {
        id,
        toolName: call.type || "unknown",
        argsSummary: summarizeToolArgs(call, 600),
        gateReason: decision.reason || "受安全门禁拦截，需人工确认后执行。",
        riskLevel: decision.action === "deny" || decision.dangerous ? "high" : "medium",
        ruleId: decision.gate,
      };
      return new Promise<boolean>((resolve) => {
        const onAbort = () => {
          removeAndResolve(id, false);
        };
        const wrappedResolve = (approved: boolean) => {
          signal.removeEventListener("abort", onAbort);
          resolve(approved);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        entries = [...entries, { view, resolve: wrappedResolve }];
        emit();
      });
    },
    resolveApproval(id, approved) {
      removeAndResolve(id, approved);
    },
    dispose() {
      const remaining = entries;
      entries = [];
      emit();
      for (const entry of remaining) {
        entry.resolve(false);
      }
      listeners.clear();
    },
  };
}

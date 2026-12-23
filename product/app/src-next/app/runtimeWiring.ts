/**
 * 桌面端真实运行时装配辅助（`app/runtimeWiring.ts`）。
 * 负责：
 * - 严格区分 Tauri 真实桌面运行时与非 Tauri 浏览器 `?demo=1` 轻预览；
 * - 桌面端直连真实 Rust IPC（零 `DEMO_*` 假数据、零 `memoryFiles` 拦截）；
 * - 提供 UI 安全审批 Promise 队列（接入 `ApprovalDialog` 与 `chatOrchestrator`）。
 */

import { ipc, type ReaModuleState } from "@/core/ipc";
import {
  createDefaultDiagnosticsIpcPort,
  type DiagnosticsIpcPort,
} from "@/features/diagnostics";
import { computeSha256Hex, type EditorFilePort } from "@/features/editor";
import {
  createDefaultExtensionsIpcPort,
  createDefaultMarketplaceIpcPort,
  type ExtensionsIpcPort,
  type MarketplaceIpcPort,
} from "@/features/extensions";
import { createDefaultGitIpcPort, type GitIpcPort } from "@/features/git";
import { createDefaultMcpIpcPort, type McpIpcPort } from "@/features/mcp";
import { createDefaultMemoryIpcPort, createUnavailableMemoryIpcPort, type MemoryIpcPort } from "@/features/memory";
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
    async updateSettingsTransactional(patch) {
      previewState = {
        ...previewState,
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
      if (previewState.enabled && patch.auto_disable_on_exit != null) {
        previewState.active_session_dirty = previewState.auto_disable_on_exit;
      }
      if (previewState.enabled && previewState.auto_disable_on_exit) {
        previewState.active_session_dirty = true;
      }
      return { state: { ...previewState }, warning: null };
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
      return { path: "", revision: "missing", servers: {}, disabled: [] };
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

export function createRuntimeMemoryIpcPort(): MemoryIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultMemoryIpcPort();
  }
  return createUnavailableMemoryIpcPort();
}

export function createRuntimeExtensionsIpcPort(): ExtensionsIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultExtensionsIpcPort();
  }
  const unavailable = () =>
    new Error("非 Tauri 桌面环境无法管理本地扩展插件，请在 OpenLumind 桌面端中使用。");
  return {
    async extListInstalled() {
      return [];
    },
    async extAvailableBuiltin() {
      return [];
    },
    async extInstallBuiltin() {
      throw unavailable();
    },
    async extInstallFromPath() {
      throw unavailable();
    },
    async extSetEnabled() {
      throw unavailable();
    },
    async extUninstall() {
      throw unavailable();
    },
    async extReadAsset() {
      throw unavailable();
    },
  };
}

export function createRuntimeMarketplaceIpcPort(): MarketplaceIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultMarketplaceIpcPort();
  }
  const unavailable = () =>
    new Error("非 Tauri 桌面环境无法访问在线扩展市场，请在 OpenLumind 桌面端中使用。");
  return {
    async list() {
      throw unavailable();
    },
    async search() {
      throw unavailable();
    },
    async install() {
      throw unavailable();
    },
    async uninstall() {
      throw unavailable();
    },
  };
}

export function createRuntimeDiagnosticsIpcPort(): DiagnosticsIpcPort {
  if (detectTauriDesktopRuntime()) {
    return createDefaultDiagnosticsIpcPort();
  }
  const unavailable = () =>
    new Error("非 Tauri 桌面环境无法执行本地系统诊断，请在 OpenLumind 桌面端中使用。");
  return {
    async checkPermissions() {
      throw unavailable();
    },
    async permissionStatus() {
      throw unavailable();
    },
    async checkErrors() {
      throw unavailable();
    },
    async checkCommandStatus() {
      throw unavailable();
    },
    async readLogTail() {
      throw unavailable();
    },
    async localPortInUse() {
      throw unavailable();
    },
    async localCryptoKeyLost() {
      throw unavailable();
    },
    async localCryptoInitError() {
      throw unavailable();
    },
  };
}

export { createApprovalQueue, createDesktopAgent, type ApprovalQueueController } from "./desktopAgent";

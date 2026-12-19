/**
 * features/ssh 对外聚合导出入口。
 */

export {
  buildSshArgs,
  createSshStore,
  detectSshDesktopRuntime,
  probeTargetKey,
  redactSecretFromText,
  validateSshSecretKey,
  type CreateSshStoreOptions,
  type OpenSshSessionInput,
  type SshIpcPort,
  type SshProbeRecord,
  type SshSecretActionResult,
  type SshSessionStatus,
  type SshSessionSummary,
  type SshStore,
  type SshStoreSnapshot,
} from "./sshStore";

export { SshPanel, type SshPanelProps } from "./SshPanel";

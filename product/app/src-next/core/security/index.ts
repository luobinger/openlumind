/**
 * Core security gates public entry point.
 * Dependency boundary: thin aggregate export over `./commandNormalize`, `./secretRedaction`, and `./gates`.
 */

export {
  extractNestedCommands,
  isDangerousCommand,
  isHiddenDangerousGitCommand,
  normalizeCommand,
  type DangerousCommandMatch,
} from "./commandNormalize";

export {
  containsRedactedPlaceholder,
  hasSecretLeakage,
  redactSecrets,
  type RedactionResult,
  type SecretLeakCheck,
} from "./secretRedaction";

export {
  TRUSTED_LOCAL_TYPES,
  evaluateCommandGate,
  evaluateCredentialGate,
  evaluateEgressGate,
  evaluatePathGate,
  evaluateScopeGate,
  evaluateSecurityGates,
  isAbsoluteFsPath,
  isExternalDataType,
  normalizeFsPath,
  pathIsAtOrUnder,
  shouldAutoAllowSandboxEscape,
  type ApprovalMode,
  type CommandGateInput,
  type CredentialGateInput,
  type EgressGateInput,
  type GateAction,
  type GateDecision,
  type GateName,
  type PathGateInput,
  type ScopeGateInput,
  type SecurityGateRequest,
} from "./gates";

export type {
  ApprovalDelegationContext,
  ApprovalRequestContext,
  ApprovalRequestCorrelation,
} from "./approvalContext";

export { applyApprovalContextToSecurityRequest } from "./approvalGate";

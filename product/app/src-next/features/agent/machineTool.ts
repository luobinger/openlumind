/**
 * `machine` 工具路由器。
 * 承接 `patch_machine_probe.py`：
 * - 六个基础只读探测动作（overview/processes/ports/network/devices/software）+ self_status/self_capabilities
 *   直接路由至只读 IPC `machine_probe_command`；
 * - `self_updates` 走宿主自检报告处理器；
 * - 写/变更或高级动作（如 threat_hunt 等）走受控高级处理器路径。
 */

export const MACHINE_PROBE_ACTIONS = new Set<string>([
  "overview",
  "processes",
  "ports",
  "network",
  "devices",
  "software",
  "self_status",
  "self_capabilities",
]);

export const MACHINE_ACTION_LABELS: Readonly<Record<string, string>> = {
  overview: "已读",
  processes: "进程",
  ports: "端口",
  devices: "设备",
  software: "软件",
  network: "网络",
  self_status: "自检",
  self_capabilities: "能力",
};

export interface MachineToolCall {
  readonly type?: string;
  readonly action?: string;
  readonly remote?: boolean;
  readonly [key: string]: unknown;
}

export interface MachineProbeReply {
  readonly ok?: boolean;
  readonly supported?: boolean;
  readonly text?: string;
  readonly data?: unknown;
  readonly reason?: string;
}

export interface MachineToolResult {
  readonly type: "machine";
  readonly ok: boolean;
  readonly label: string;
  readonly content: string;
  readonly route: "machine_probe_command" | "self_updates" | "controlled_advanced";
  readonly data?: unknown;
}

export interface MachineToolDeps {
  readonly invokeMachineProbe: (args: { action?: string | null }) => Promise<MachineProbeReply | unknown>;
  readonly handleSelfUpdates?: (call: MachineToolCall) => Promise<MachineToolResult>;
  readonly handleControlledAction?: (call: MachineToolCall) => Promise<MachineToolResult>;
}

const REMOTE_NOTE = "（读的是用户眼前这台电脑，不是现在连着的远程工作区那台。）\n";
const PROBE_UNAVAILABLE_ERROR =
  "[ERROR] 没读到这台电脑的状况：这一版外壳还没有这条命令（要重新编译安装），或者它没在时限里回答。";

export function isMachineReadOnlyProbeAction(action: string | null | undefined): boolean {
  const normalized = String(action ?? "").trim().toLowerCase();
  return MACHINE_PROBE_ACTIONS.has(normalized);
}

/**
 * 将 `machine` 工具调用按动作路由到只读探针 IPC 或受控路径。
 */
export async function routeMachineToolCall(
  call: MachineToolCall,
  deps: MachineToolDeps,
): Promise<MachineToolResult> {
  const action = String(call.action ?? "overview").trim().toLowerCase();

  if (action === "self_updates") {
    if (deps.handleSelfUpdates) {
      return deps.handleSelfUpdates(call);
    }
    return {
      type: "machine",
      ok: false,
      label: "自检",
      content: "[ERROR] self_updates handler is not configured.",
      route: "self_updates",
    };
  }

  if (isMachineReadOnlyProbeAction(action)) {
    let reply: MachineProbeReply | null = null;
    try {
      const raw = await deps.invokeMachineProbe({ action });
      reply = raw && typeof raw === "object" ? (raw as MachineProbeReply) : null;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      reply = { ok: false, reason: msg };
    }

    if (!reply || reply.supported === false || reply.ok === false) {
      const reasonTail = reply?.reason ? `\n${reply.reason}` : "";
      return {
        type: "machine",
        ok: false,
        label: "没读到",
        content: `${PROBE_UNAVAILABLE_ERROR}${reasonTail}`,
        route: "machine_probe_command",
      };
    }

    const remotePrefix = call.remote ? REMOTE_NOTE : "";
    const bodyText =
      typeof reply.text === "string" && reply.text.length > 0
        ? reply.text
        : reply.data != null
          ? JSON.stringify(reply.data, null, 2)
          : "";

    return {
      type: "machine",
      ok: true,
      label: MACHINE_ACTION_LABELS[action] ?? "已读",
      content: `${remotePrefix}${bodyText}`,
      route: "machine_probe_command",
      data: reply.data,
    };
  }

  if (deps.handleControlledAction) {
    return deps.handleControlledAction(call);
  }

  return {
    type: "machine",
    ok: false,
    label: "受限",
    content: `[ERROR] Controlled machine action '${action}' requires an explicit authorized handler.`,
    route: "controlled_advanced",
  };
}

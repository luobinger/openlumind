/**
 * Strongly-typed `invokeCommand` wrapper and injectable `IpcInvoker` factory.
 * Dependency boundary: imports only `./manifest.generated` and `./transport`.
 */

import type {
  IpcCommandArgs,
  IpcCommandName,
  IpcCommandResult,
} from "./manifest.generated";
import {
  createTauriIpcTransport,
  IpcError,
  type IpcTransport,
} from "./transport";

export type IpcInvoker = <K extends IpcCommandName>(
  command: K,
  args?: IpcCommandArgs<K>
) => Promise<IpcCommandResult<K>>;

let defaultTransport: IpcTransport | null = null;

function getDefaultTransport(): IpcTransport {
  if (!defaultTransport) {
    defaultTransport = createTauriIpcTransport();
  }
  return defaultTransport;
}

function toIpcError(command: string, err: unknown): IpcError {
  if (err instanceof IpcError) return err;
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Unknown IPC invocation failure";
  return new IpcError(command, message, err);
}

export async function invokeCommand<K extends IpcCommandName>(
  command: K,
  args?: IpcCommandArgs<K>,
  transport: IpcTransport = getDefaultTransport()
): Promise<IpcCommandResult<K>> {
  try {
    const payload = args as unknown as Record<string, unknown> | undefined;
    return await transport.invoke<IpcCommandResult<K>>(command, payload);
  } catch (err) {
    throw toIpcError(command, err);
  }
}

export function createInvoke(
  transport: IpcTransport = getDefaultTransport()
): IpcInvoker {
  return <K extends IpcCommandName>(command: K, args?: IpcCommandArgs<K>) =>
    invokeCommand(command, args, transport);
}

/**
 * Hand-written core TypeScript IPC value types and contract metadata interfaces.
 * Generated Rust serde structs/enums live in `./types.generated.ts`.
 * Dependency boundary: zero runtime dependencies; safe to import anywhere.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject {
  [key: string]: JsonValue;
}

export interface IpcChannel<T = JsonValue> {
  onmessage: (response: T) => void;
}

export type IpcChannelLike<T = JsonValue> = IpcChannel<T>;

export type IpcRenameAll = "camelCase" | "snake_case";

export interface IpcCommandSpec {
  readonly command: string;
  readonly module: string;
  readonly modulePath: string;
  readonly renameAll: IpcRenameAll;
  readonly params: readonly string[];
  readonly requiredParams: readonly string[];
}

export * from "./types.generated";

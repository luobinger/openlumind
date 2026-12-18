/**
 * 防腐蚀本地存储适配层：
 * - 支持注入内存 mock，便于纯 Node 单元测试；
 * - 统一兜底隐私模式 SecurityError、QuotaExceededError 与损坏 JSON，绝不向外抛异常。
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type StorageFailureReason = "unavailable" | "quota" | "security" | "unknown";

export type StorageWriteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: StorageFailureReason; readonly error?: unknown };

export class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();

  constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        this.store.set(k, v);
      }
    }
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  snapshot(): Record<string, string> {
    return Object.fromEntries(this.store.entries());
  }
}

export function resolveBrowserStorage(candidate?: StorageLike | null): StorageLike | null {
  if (candidate !== undefined) {
    return candidate;
  }
  try {
    const scope = globalThis as { localStorage?: StorageLike };
    if (
      scope.localStorage &&
      typeof scope.localStorage.getItem === "function" &&
      typeof scope.localStorage.setItem === "function" &&
      typeof scope.localStorage.removeItem === "function"
    ) {
      return scope.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function classifyWriteError(error: unknown): StorageFailureReason {
  if (error && typeof error === "object" && "name" in error) {
    const name = String((error as { name: unknown }).name);
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") {
      return "quota";
    }
    if (name === "SecurityError") {
      return "security";
    }
  }
  return "unknown";
}

export function readString(storage: StorageLike | null | undefined, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function writeString(
  storage: StorageLike | null | undefined,
  key: string,
  value: string,
): StorageWriteResult {
  if (!storage) {
    return { ok: false, reason: "unavailable" };
  }
  try {
    storage.setItem(key, value);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: classifyWriteError(error), error };
  }
}

export function removeKey(storage: StorageLike | null | undefined, key: string): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function readJson<T>(
  storage: StorageLike | null | undefined,
  key: string,
  fallback: T,
): T {
  const raw = readString(storage, key);
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(
  storage: StorageLike | null | undefined,
  key: string,
  value: unknown,
): StorageWriteResult {
  try {
    return writeString(storage, key, JSON.stringify(value));
  } catch (error) {
    return { ok: false, reason: "unknown", error };
  }
}

export function readStringArray(storage: StorageLike | null | undefined, key: string): string[] {
  const parsed = readJson<unknown>(storage, key, null);
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed.filter((item): item is string => typeof item === "string");
}

export function readStringMap(
  storage: StorageLike | null | undefined,
  key: string,
): Record<string, boolean> {
  const parsed = readJson<unknown>(storage, key, null);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const result: Record<string, boolean> = {};
  for (const [entryKey, entryVal] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof entryVal === "boolean") {
      result[entryKey] = entryVal;
    }
  }
  return result;
}

export class StorageAdapter {
  private readonly target: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    this.target = resolveBrowserStorage(storage);
  }

  get available(): boolean {
    return this.target !== null;
  }

  getString(key: string): string | null {
    return readString(this.target, key);
  }

  setString(key: string, value: string): StorageWriteResult {
    return writeString(this.target, key, value);
  }

  remove(key: string): boolean {
    return removeKey(this.target, key);
  }

  readJson<T>(key: string, fallback: T): T {
    return readJson(this.target, key, fallback);
  }

  writeJson(key: string, value: unknown): StorageWriteResult {
    return writeJson(this.target, key, value);
  }

  readStringArray(key: string): string[] {
    return readStringArray(this.target, key);
  }

  readStringMap(key: string): Record<string, boolean> {
    return readStringMap(this.target, key);
  }
}

export function createStorageAdapter(storage?: StorageLike | null): StorageAdapter {
  return new StorageAdapter(storage);
}

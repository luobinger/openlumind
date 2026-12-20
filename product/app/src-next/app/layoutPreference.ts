import { createStorageAdapter, MODE_KEY, type StorageLike } from "../core/storage";

export { MODE_KEY };
export type LayoutMode = "ide" | "desktop";

export function readLayout(storage?: StorageLike | null): LayoutMode {
  return createStorageAdapter(storage).getString(MODE_KEY) === "desktop" ? "desktop" : "ide";
}

export function saveLayout(mode: LayoutMode, storage?: StorageLike | null) {
  return createStorageAdapter(storage).setString(MODE_KEY, mode);
}

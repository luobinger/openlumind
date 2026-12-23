/**
 * 工作台布局偏好：尺寸、页签与辅助面板开合状态的本地记忆。
 * 仅依赖 core/storage，读写失败或损坏数据一律回落到默认布局。
 */

import {
  createStorageAdapter,
  type StorageLike,
  type StorageWriteResult,
} from "../../core/storage";

export type IdeCenterTab = "editor" | "chat" | "split" | "workflow" | "rea";
export type IdeLeftTab = "files" | "search" | "git" | "debug";
export type IdeRightTab = "browser" | "workflow" | "rea";

export const WORKBENCH_LAYOUT_KEY = "openlumind.workbench.layout.v1";

export interface WorkbenchLayoutPreferences {
  readonly leftWidth: number;
  readonly chatWidth: number;
  readonly bottomHeight: number;
  readonly terminalWidth: number | null;
  readonly leftTab: IdeLeftTab;
  readonly centerTab: IdeCenterTab;
  readonly rightTab: IdeRightTab;
  readonly terminalOpen: boolean;
  readonly rightPanelOpen: boolean;
}

export const DEFAULT_WORKBENCH_LAYOUT: WorkbenchLayoutPreferences = Object.freeze({
  leftWidth: 250,
  chatWidth: 440,
  bottomHeight: 224,
  terminalWidth: null,
  leftTab: "files",
  centerTab: "split",
  rightTab: "browser",
  terminalOpen: false,
  rightPanelOpen: false,
});

const LEFT_TABS: readonly IdeLeftTab[] = ["files", "search", "git", "debug"];
const CENTER_TABS: readonly IdeCenterTab[] = ["editor", "chat", "split", "workflow", "rea"];
const RIGHT_TABS: readonly IdeRightTab[] = ["browser", "workflow", "rea"];

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function pickOne<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function normalizeWorkbenchLayout(raw: unknown): WorkbenchLayoutPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_WORKBENCH_LAYOUT };
  }
  const record = raw as Record<string, unknown>;
  const terminalWidth =
    typeof record.terminalWidth === "number" && Number.isFinite(record.terminalWidth)
      ? clampNumber(record.terminalWidth, 320, 1400, 640)
      : null;
  return {
    leftWidth: clampNumber(record.leftWidth, 185, 460, DEFAULT_WORKBENCH_LAYOUT.leftWidth),
    chatWidth: clampNumber(record.chatWidth, 320, 800, DEFAULT_WORKBENCH_LAYOUT.chatWidth),
    bottomHeight: clampNumber(
      record.bottomHeight,
      120,
      600,
      DEFAULT_WORKBENCH_LAYOUT.bottomHeight,
    ),
    terminalWidth,
    leftTab: pickOne(record.leftTab, LEFT_TABS, DEFAULT_WORKBENCH_LAYOUT.leftTab),
    centerTab: pickOne(record.centerTab, CENTER_TABS, DEFAULT_WORKBENCH_LAYOUT.centerTab),
    rightTab: pickOne(record.rightTab, RIGHT_TABS, DEFAULT_WORKBENCH_LAYOUT.rightTab),
    terminalOpen: record.terminalOpen === true,
    rightPanelOpen: record.rightPanelOpen === true,
  };
}

export function readWorkbenchLayout(
  storage?: StorageLike | null,
): WorkbenchLayoutPreferences {
  const adapter = createStorageAdapter(storage);
  return normalizeWorkbenchLayout(adapter.readJson<unknown>(WORKBENCH_LAYOUT_KEY, null));
}

export function saveWorkbenchLayout(
  patch: Partial<WorkbenchLayoutPreferences>,
  storage?: StorageLike | null,
): StorageWriteResult {
  const adapter = createStorageAdapter(storage);
  const current = normalizeWorkbenchLayout(
    adapter.readJson<unknown>(WORKBENCH_LAYOUT_KEY, null),
  );
  return adapter.writeJson(WORKBENCH_LAYOUT_KEY, { ...current, ...patch });
}

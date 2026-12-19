/**
 * 扩展插件管理状态存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `ExtensionsIpcPort` 依赖注入对接 `core/ipc` `extensions` 域（全部 7 条 `ext_*` 命令）。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type { ExtensionManifest, InstalledExtension } from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

const ASSET_PREVIEW_LIMIT = 1200;

export interface ExtensionAssetPreview {
  readonly id: string;
  readonly rel: string;
  readonly bytes: number;
  readonly lineCount: number;
  readonly truncated: boolean;
  readonly preview: string;
  readonly content: string;
}

export interface ExtensionsStoreState {
  readonly installed: readonly InstalledExtension[];
  readonly builtins: readonly ExtensionManifest[];
  readonly loading: boolean;
  readonly busyId: string | null;
  readonly installingPath: boolean;
  readonly readingAssetId: string | null;
  readonly assetPreviews: Readonly<Record<string, ExtensionAssetPreview>>;
  readonly activeAssetId: string | null;
  readonly error: string | null;
  readonly notice: string | null;
  readonly lastLoadedAt: number | null;
}

export interface ExtensionsIpcPort {
  extListInstalled(): Promise<InstalledExtension[]>;
  extAvailableBuiltin(): Promise<ExtensionManifest[]>;
  extInstallBuiltin(args: { id: string }): Promise<InstalledExtension>;
  extInstallFromPath(args: { archivePath: string }): Promise<InstalledExtension>;
  extSetEnabled(args: { id: string; enabled: boolean }): Promise<void>;
  extUninstall(args: { id: string }): Promise<void>;
  extReadAsset(args: { id: string; rel: string }): Promise<string>;
}

export function createDefaultExtensionsIpcPort(): ExtensionsIpcPort {
  return {
    extListInstalled: () => ipc.extensions.extListInstalled(),
    extAvailableBuiltin: () => ipc.extensions.extAvailableBuiltin(),
    extInstallBuiltin: (args) => ipc.extensions.extInstallBuiltin(args),
    extInstallFromPath: (args) => ipc.extensions.extInstallFromPath(args),
    extSetEnabled: (args) => ipc.extensions.extSetEnabled(args),
    extUninstall: (args) => ipc.extensions.extUninstall(args),
    extReadAsset: (args) => ipc.extensions.extReadAsset(args),
  };
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return String(error || "未知错误");
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function summarizeExtensionAsset(
  id: string,
  rel: string,
  content: string,
  maxPreviewChars = ASSET_PREVIEW_LIMIT,
): ExtensionAssetPreview {
  const safeContent = typeof content === "string" ? content : "";
  const bytes = utf8ByteLength(safeContent);
  const lineCount = safeContent.length === 0 ? 0 : safeContent.split(/\r\n|\r|\n/).length;
  const truncated = safeContent.length > maxPreviewChars;
  const preview = truncated
    ? `${safeContent.slice(0, maxPreviewChars)}\n…（后续内容已截断）`
    : safeContent;
  return {
    id,
    rel,
    bytes,
    lineCount,
    truncated,
    preview,
    content: safeContent,
  };
}

export function isBuiltinInstalled(
  id: string,
  installed: readonly InstalledExtension[],
): boolean {
  return installed.some((item) => item.manifest.id === id);
}

function sortInstalled(list: readonly InstalledExtension[]): InstalledExtension[] {
  return [...list].sort((a, b) =>
    a.manifest.name.toLowerCase().localeCompare(b.manifest.name.toLowerCase()),
  );
}

function upsertInstalled(
  list: readonly InstalledExtension[],
  entry: InstalledExtension,
): InstalledExtension[] {
  const filtered = list.filter((item) => item.manifest.id !== entry.manifest.id);
  return sortInstalled([...filtered, entry]);
}

function createInitialState(): ExtensionsStoreState {
  return {
    installed: [],
    builtins: [],
    loading: false,
    busyId: null,
    installingPath: false,
    readingAssetId: null,
    assetPreviews: {},
    activeAssetId: null,
    error: null,
    notice: null,
    lastLoadedAt: null,
  };
}

export class ExtensionsStore implements Disposable {
  private readonly port: ExtensionsIpcPort;
  private readonly listeners = new Set<() => void>();
  private readonly disposables = new DisposableStore();
  private state: ExtensionsStoreState;

  constructor(options: { port?: ExtensionsIpcPort } = {}) {
    this.port = options.port ?? createDefaultExtensionsIpcPort();
    this.state = createInitialState();
    this.disposables.add({
      dispose: () => {
        this.listeners.clear();
      },
    });
  }

  dispose(): void {
    this.disposables.dispose();
  }

  readonly getSnapshot = (): ExtensionsStoreState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<ExtensionsStoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  clearMessages(): void {
    this.emit({ error: null, notice: null });
  }

  reportError(message: string): void {
    const trimmed = message.trim();
    if (trimmed) {
      this.emit({ error: trimmed });
    }
  }

  closeAssetPreview(): void {
    this.emit({ activeAssetId: null });
  }

  async loadAll(): Promise<void> {
    this.emit({ loading: true, error: null });
    const errors: string[] = [];
    let nextInstalled = this.state.installed;
    let nextBuiltins = this.state.builtins;

    const [installedResult, builtinsResult] = await Promise.allSettled([
      this.port.extListInstalled(),
      this.port.extAvailableBuiltin(),
    ]);

    if (installedResult.status === "fulfilled") {
      nextInstalled = Array.isArray(installedResult.value)
        ? sortInstalled(installedResult.value)
        : [];
    } else {
      errors.push(`已安装扩展：${toErrorMessage(installedResult.reason)}`);
    }

    if (builtinsResult.status === "fulfilled") {
      nextBuiltins = Array.isArray(builtinsResult.value) ? builtinsResult.value : [];
    } else {
      errors.push(`内置扩展：${toErrorMessage(builtinsResult.reason)}`);
    }

    this.emit({
      installed: nextInstalled,
      builtins: nextBuiltins,
      loading: false,
      lastLoadedAt: Date.now(),
      ...(errors.length > 0 ? { error: `加载扩展列表失败：${errors.join("；")}` } : {}),
    });
  }

  async installBuiltin(id: string): Promise<boolean> {
    const trimmed = id.trim();
    if (!trimmed) {
      this.emit({ error: "扩展 ID 不能为空。" });
      return false;
    }

    this.emit({ busyId: trimmed, error: null, notice: null });
    try {
      const installed = await this.port.extInstallBuiltin({ id: trimmed });
      this.emit({
        busyId: null,
        installed: upsertInstalled(this.state.installed, installed),
        notice: `已安装内置扩展「${installed.manifest.name || trimmed}」。`,
      });
      return true;
    } catch (error) {
      this.emit({
        busyId: null,
        error: `安装内置扩展「${trimmed}」失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  async installFromPath(archivePath: string): Promise<boolean> {
    const trimmed = archivePath.trim();
    if (!trimmed) {
      this.emit({ error: "请先选择或填写扩展安装包（.zip）路径。" });
      return false;
    }

    this.emit({ installingPath: true, error: null, notice: null });
    try {
      const installed = await this.port.extInstallFromPath({ archivePath: trimmed });
      this.emit({
        installingPath: false,
        installed: upsertInstalled(this.state.installed, installed),
        notice: `已从本地路径安装扩展「${installed.manifest.name || installed.manifest.id}」。`,
      });
      return true;
    } catch (error) {
      this.emit({
        installingPath: false,
        error: `从本地路径安装扩展失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const target = this.state.installed.find((item) => item.manifest.id === id);
    if (!target) {
      return false;
    }

    this.emit({ busyId: id, error: null, notice: null });
    try {
      await this.port.extSetEnabled({ id, enabled });
      const nextInstalled = this.state.installed.map((item) =>
        item.manifest.id === id ? { ...item, enabled } : item,
      );
      let nextPreviews = this.state.assetPreviews;
      let nextActiveAssetId = this.state.activeAssetId;
      if (!enabled && id in this.state.assetPreviews) {
        const clone = { ...this.state.assetPreviews };
        delete clone[id];
        nextPreviews = clone;
        if (nextActiveAssetId === id) {
          nextActiveAssetId = null;
        }
      }
      this.emit({
        busyId: null,
        installed: nextInstalled,
        assetPreviews: nextPreviews,
        activeAssetId: nextActiveAssetId,
        notice: `${enabled ? "已启用" : "已禁用"}扩展「${target.manifest.name || id}」。`,
      });
      return true;
    } catch (error) {
      this.emit({
        busyId: null,
        error: `${enabled ? "启用" : "禁用"}扩展「${id}」失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  async uninstall(id: string): Promise<boolean> {
    const target = this.state.installed.find((item) => item.manifest.id === id);
    if (!target) {
      return false;
    }

    this.emit({ busyId: id, error: null, notice: null });
    try {
      await this.port.extUninstall({ id });
      const nextInstalled = this.state.installed.filter((item) => item.manifest.id !== id);
      const nextPreviews = { ...this.state.assetPreviews };
      delete nextPreviews[id];
      this.emit({
        busyId: null,
        installed: nextInstalled,
        assetPreviews: nextPreviews,
        activeAssetId: this.state.activeAssetId === id ? null : this.state.activeAssetId,
        notice: `已卸载扩展「${target.manifest.name || id}」。`,
      });
      return true;
    } catch (error) {
      this.emit({
        busyId: null,
        error: `卸载扩展「${id}」失败：${toErrorMessage(error)}`,
      });
      return false;
    }
  }

  async readAsset(id: string, rel?: string): Promise<ExtensionAssetPreview | null> {
    const target = this.state.installed.find((item) => item.manifest.id === id);
    const resolvedRel = (rel?.trim() || target?.manifest.main || "index.js").trim();
    if (!id.trim()) {
      this.emit({ error: "扩展 ID 不能为空。" });
      return null;
    }

    this.emit({ readingAssetId: id, error: null });
    try {
      const content = await this.port.extReadAsset({ id, rel: resolvedRel });
      const summary = summarizeExtensionAsset(id, resolvedRel, content);
      this.emit({
        readingAssetId: null,
        assetPreviews: {
          ...this.state.assetPreviews,
          [id]: summary,
        },
        activeAssetId: id,
      });
      return summary;
    } catch (error) {
      this.emit({
        readingAssetId: null,
        error: `读取扩展「${id}」资源「${resolvedRel}」失败：${toErrorMessage(error)}`,
      });
      return null;
    }
  }
}

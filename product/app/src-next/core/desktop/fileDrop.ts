/**
 * Window file drag-and-drop router (React-free, fully dependency-injected).
 * Normalizes dropped paths, deduplicates rapid duplicate events, and classifies
 * each path into:
 * - `workspace` (directories) -> open workspace callback
 * - `attachment` (images / binary docs / archives / media) -> attach to chat callback
 * - `editor` (source / text / config files) -> open in editor callback
 */

import {
  listenWindowFileDrop,
  type DragDropPosition,
  type WindowDragDropEvent,
} from "../ipc";

export type DroppedPathCategory = "workspace" | "attachment" | "editor";

export interface ClassifiedFileDrop {
  readonly workspaces: readonly string[];
  readonly attachments: readonly string[];
  readonly editorFiles: readonly string[];
}

export interface WindowFileDropState {
  readonly active: boolean;
  readonly paths: readonly string[];
  readonly position: DragDropPosition | null;
}

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".ico",
  ".tif",
  ".tiff",
  ".heic",
  ".avif",
]);

const ATTACHMENT_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".rar",
  ".mp3",
  ".wav",
  ".m4a",
  ".ogg",
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".bin",
  ".dmg",
  ".exe",
  ".wasm",
]);

const KNOWN_EXTENSIONLESS_FILES = new Set([
  "makefile",
  "dockerfile",
  "containerfile",
  "license",
  "licence",
  "notice",
  "readme",
  "changelog",
  "authors",
  "jenkinsfile",
  "procfile",
  "gemfile",
  "rakefile",
  "vagrantfile",
  "brewfile",
  "justfile",
  "pipfile",
  "codeowners",
]);

function decodeFileUrl(raw: string): string {
  if (!/^file:\/\//i.test(raw)) {
    return raw;
  }
  const withoutScheme = raw.slice("file://".length);
  const strippedHost = withoutScheme.replace(/^localhost(?=\/)/i, "");
  let decoded = strippedHost;
  try {
    decoded = decodeURIComponent(strippedHost);
  } catch {
    decoded = strippedHost;
  }
  // Windows file URL: file:///C:/path -> C:/path
  if (/^\/[A-Za-z]:\//.test(decoded)) {
    return decoded.slice(1);
  }
  return decoded;
}

/**
 * Normalizes a dropped filesystem path or `file://` URI into canonical POSIX separators.
 */
export function normalizeDroppedPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return "";
  }
  const decoded = decodeFileUrl(trimmed);
  let normalized = decoded.replace(/\\/g, "/");
  normalized = normalized.replace(/\/{2,}/g, "/");
  // Trim trailing slash unless root ("/") or Windows drive root ("C:/").
  if (normalized.length > 1 && !/^[A-Za-z]:\/$/.test(normalized)) {
    normalized = normalized.replace(/\/+$/, "");
  }
  return normalized;
}

function getBaseName(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf("/");
  return idx >= 0 ? normalizedPath.slice(idx + 1) : normalizedPath;
}

function getExtension(baseName: string): string {
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === baseName.length - 1) {
    return "";
  }
  return baseName.slice(dotIdx).toLowerCase();
}

export function isImageExtension(path: string): boolean {
  const ext = getExtension(getBaseName(normalizeDroppedPath(path)));
  return IMAGE_EXTENSIONS.has(ext);
}

export function isAttachmentExtension(path: string): boolean {
  const ext = getExtension(getBaseName(normalizeDroppedPath(path)));
  return ATTACHMENT_EXTENSIONS.has(ext);
}

export interface ClassifyDroppedPathOptions {
  readonly isDirectory?: (normalizedPath: string) => boolean | Promise<boolean>;
}

/**
 * Classifies a single dropped path into `"workspace"`, `"attachment"`, or `"editor"`.
 */
export async function classifyDroppedPath(
  rawPath: string,
  options: ClassifyDroppedPathOptions = {}
): Promise<DroppedPathCategory | null> {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return null;
  }
  const hadTrailingSlash = /[\\/]+$/.test(trimmed) && trimmed.length > 1;
  const normalized = normalizeDroppedPath(trimmed);
  if (!normalized) {
    return null;
  }

  if (options.isDirectory) {
    if (await options.isDirectory(normalized)) {
      return "workspace";
    }
  } else if (hadTrailingSlash || normalized === "/" || /^[A-Za-z]:\/$/.test(normalized)) {
    return "workspace";
  }

  const baseName = getBaseName(normalized);
  const ext = getExtension(baseName);

  if (ext) {
    return ATTACHMENT_EXTENSIONS.has(ext) ? "attachment" : "editor";
  }

  // Dotfiles (e.g. `.gitignore`, `.env`) and well-known extensionless files belong in editor.
  if (baseName.startsWith(".") || KNOWN_EXTENSIONLESS_FILES.has(baseName.toLowerCase())) {
    return "editor";
  }

  return options.isDirectory ? "editor" : "workspace";
}

/**
 * Deduplicates and classifies a list of dropped paths preserving original order.
 */
export async function classifyDroppedPaths(
  rawPaths: readonly string[],
  options: ClassifyDroppedPathOptions = {}
): Promise<ClassifiedFileDrop> {
  const seen = new Set<string>();
  const workspaces: string[] = [];
  const attachments: string[] = [];
  const editorFiles: string[] = [];

  for (const raw of rawPaths) {
    const normalized = normalizeDroppedPath(raw);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);

    const category = await classifyDroppedPath(raw, options);
    if (category === "workspace") {
      workspaces.push(normalized);
    } else if (category === "attachment") {
      attachments.push(normalized);
    } else if (category === "editor") {
      editorFiles.push(normalized);
    }
  }

  return { workspaces, attachments, editorFiles };
}

export interface WindowFileDropControllerOptions extends ClassifyDroppedPathOptions {
  /** Native stat returns one type per path. A file only gets a read grant for itself. */
  readonly pathKinds?: (paths: string[]) => Promise<number[]>;
  readonly grantReadPath?: (path: string) => Promise<string>;
  readonly listen?: (handler: (event: WindowDragDropEvent) => void) => Promise<() => void>;
  readonly onOpenWorkspace?: (paths: readonly string[]) => void | Promise<void>;
  readonly onAttachFiles?: (paths: readonly string[]) => void | Promise<void>;
  readonly onOpenInEditor?: (paths: readonly string[]) => void | Promise<void>;
  readonly onDragStateChange?: (state: WindowFileDropState) => void;
  readonly onError?: (error: unknown) => void;
  readonly dedupeWindowMs?: number;
  readonly now?: () => number;
}

export interface WindowFileDropController {
  start(): Promise<() => void>;
  dispose(): void;
  getState(): WindowFileDropState;
  handleEvent(event: WindowDragDropEvent): Promise<ClassifiedFileDrop | null>;
}

const DEFAULT_DEDUPE_WINDOW_MS = 400;

export function createWindowFileDropController(
  options: WindowFileDropControllerOptions = {}
): WindowFileDropController {
  const listen = options.listen ?? listenWindowFileDrop;
  const dedupeWindowMs = options.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
  const now = options.now ?? (() => Date.now());

  let state: WindowFileDropState = { active: false, paths: [], position: null };
  let unlisten: (() => void) | null = null;
  let disposed = false;
  let lastBatchKey = "";
  let lastBatchTimestamp = -Infinity;

  const updateState = (next: WindowFileDropState): void => {
    state = next;
    options.onDragStateChange?.(state);
  };

  function isDuplicateDrop(paths: readonly string[]): boolean {
    if (dedupeWindowMs <= 0) {
      return false;
    }
    const key = [...paths].sort().join("\0");
    const ts = now();
    if (key === lastBatchKey && ts - lastBatchTimestamp < dedupeWindowMs) {
      return true;
    }
    lastBatchKey = key;
    lastBatchTimestamp = ts;
    return false;
  }

  async function handleEvent(
    event: WindowDragDropEvent
  ): Promise<ClassifiedFileDrop | null> {
    if (disposed) return null;
    if (event.type === "enter") {
      const normalized = event.paths.map(normalizeDroppedPath).filter(Boolean);
      updateState({
        active: true,
        paths: Array.from(new Set(normalized)),
        position: event.position,
      });
      return null;
    }

    if (event.type === "over") {
      updateState({
        active: true,
        paths: state.paths,
        position: event.position,
      });
      return null;
    }

    if (event.type === "leave") {
      updateState({ active: false, paths: [], position: null });
      return null;
    }

    // event.type === "drop"
    updateState({ active: false, paths: [], position: null });

    const normalizedPaths = Array.from(
      new Set(event.paths.map(normalizeDroppedPath).filter(Boolean))
    );
    if (normalizedPaths.length === 0) {
      return null;
    }
    if (isDuplicateDrop(normalizedPaths)) {
      return null;
    }

    try {
      let classified: ClassifiedFileDrop;
      if (options.pathKinds) {
        const workspaces: string[] = [];
        const attachments: string[] = [];
        const editorFiles: string[] = [];
        const errors: string[] = [];
        // files.rs truncates each path_kinds request at 512. Never infer the
        // remaining paths from extensions or enumerate an unregistered root.
        for (let start = 0; start < normalizedPaths.length; start += 512) {
          const batch = normalizedPaths.slice(start, start + 512);
          const kinds = await options.pathKinds(batch);
          for (const [i, path] of batch.entries()) {
            if (disposed) return null;
            if (kinds[i] === 2) {
              workspaces.push(path);
            } else if (kinds[i] === 1) {
              try {
                const file = options.grantReadPath ? await options.grantReadPath(path) : path;
                (isAttachmentExtension(path) ? attachments : editorFiles).push(file);
              } catch (error) {
                errors.push(getBaseName(path) + " 无法授权读取：" + String(error));
              }
            } else {
              errors.push(getBaseName(path) + " 不存在或无法访问");
            }
          }
        }
        if (errors.length) options.onError?.(new Error(errors.join("；")));
        classified = { workspaces, attachments, editorFiles };
      } else {
        classified = await classifyDroppedPaths(event.paths, options);
      }
      if (disposed) return null;

      if (classified.workspaces.length > 0 && options.onOpenWorkspace) {
        try {
          await options.onOpenWorkspace(classified.workspaces);
        } catch (error) {
          options.onError?.(error);
        }
      }
      if (!disposed && classified.attachments.length > 0 && options.onAttachFiles) {
        await options.onAttachFiles(classified.attachments);
      }
      if (!disposed && classified.editorFiles.length > 0 && options.onOpenInEditor) {
        await options.onOpenInEditor(classified.editorFiles);
      }
      return classified;
    } catch (error) {
      options.onError?.(error);
      return null;
    }
  }

  function dispose(): void {
    disposed = true;
    if (unlisten) {
      const fn = unlisten;
      unlisten = null;
      fn();
    }
    if (state.active) {
      updateState({ active: false, paths: [], position: null });
    }
  }

  async function start(): Promise<() => void> {
    if (disposed || unlisten) {
      return dispose;
    }
    try {
      const stop = await listen((event) => {
        void handleEvent(event);
      });
      if (disposed || unlisten) stop();
      else unlisten = stop;
    } catch (error) {
      options.onError?.(error);
    }
    return dispose;
  }

  return {
    start,
    dispose,
    getState: () => state,
    handleEvent,
  };
}

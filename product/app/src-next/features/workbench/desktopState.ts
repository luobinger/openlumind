export type DesktopMode = "ide" | "desktop";

export type TerminalToggleTarget = "desktop-panel" | "ide-terminal" | "settings";

export interface DesktopDomState {
  deskPanel: "open" | "closed";
  deskTerm: "1" | "0";
  deskFiles: "0";
  deskBrowser: "0";
  deskSurface: "code";
  deskSide: "open" | "collapsed";
}

export function resolveTerminalToggleTarget(activeMode: DesktopMode): TerminalToggleTarget {
  if (activeMode === "desktop") return "desktop-panel";
  if (activeMode === "ide") return "ide-terminal";
  return "settings";
}

export function deriveDesktopDomState(
  activeMode: DesktopMode,
  terminalOpen: boolean,
  sidebarOpen: boolean,
): DesktopDomState | null {
  if (activeMode !== "desktop") return null;
  return {
    deskPanel: terminalOpen ? "open" : "closed",
    deskTerm: terminalOpen ? "1" : "0",
    deskFiles: "0",
    deskBrowser: "0",
    deskSurface: "code",
    deskSide: sidebarOpen ? "open" : "collapsed",
  };
}

export function applyDesktopDomState(
  root: { dataset: DOMStringMap },
  activeMode: DesktopMode,
  terminalOpen: boolean,
  sidebarOpen: boolean,
): void {
  const state = deriveDesktopDomState(activeMode, terminalOpen, sidebarOpen);
  if (!state) {
    delete root.dataset.deskPanel;
    delete root.dataset.deskTerm;
    delete root.dataset.deskFiles;
    delete root.dataset.deskBrowser;
    delete root.dataset.deskSurface;
    delete root.dataset.deskSide;
    return;
  }
  root.dataset.deskPanel = state.deskPanel;
  root.dataset.deskTerm = state.deskTerm;
  root.dataset.deskFiles = state.deskFiles;
  root.dataset.deskBrowser = state.deskBrowser;
  root.dataset.deskSurface = state.deskSurface;
  root.dataset.deskSide = state.deskSide;
}

export function syncDesktopDocument(
  root: { dataset: DOMStringMap },
  activeMode: DesktopMode,
  terminalOpen: boolean,
  sidebarOpen: boolean,
): void {
  root.dataset.uiMode = activeMode;
  applyDesktopDomState(root, activeMode, terminalOpen, sidebarOpen);
}

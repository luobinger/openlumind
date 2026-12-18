import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BRAND_NAME } from "@/app/brand";
import {
  createAppKernel,
  createAppearanceSettingsPort,
  createDemoSessions,
  getAppMetadata,
} from "@/app/bootstrap";
import { WindowFrame } from "@/app/WindowFrame";
import type { AppModeId } from "@/core/registry";
import { ChatStreamView } from "@/features/chat";
import { SettingsPage } from "@/features/settings";
import { Sidebar, type SidebarSessionItem } from "@/features/sidebar";
import { WorkbenchCanvas } from "@/features/workbench";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { DisposableStore } from "@/shared/disposable";

export function App() {
  const [kernel] = useState(() => createAppKernel());
  const [activeMode, setActiveMode] = useState<AppModeId>("ide");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [materialActive, setMaterialActive] = useState(false);
  const [sessions, setSessions] = useState<SidebarSessionItem[]>(() => createDemoSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    () => sessions[0]?.id ?? null,
  );
  const [chatMeta, setChatMeta] = useState(() => kernel.chatOrchestrator.getState());

  const subscribePrefs = useCallback(
    (onStoreChange: () => void) => {
      const disposable = kernel.preferences.subscribe(onStoreChange);
      return () => disposable.dispose();
    },
    [kernel],
  );

  const prefsSnapshot = useSyncExternalStore(
    subscribePrefs,
    () => kernel.preferences.getSnapshot(),
    () => kernel.preferences.getSnapshot(),
  );

  useEffect(() => {
    const scopeStore = new DisposableStore();

    scopeStore.add(
      kernel.eventBus.on("mode:changed", ({ mode }) => {
        setActiveMode(mode as AppModeId);
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("session:selected", ({ sessionId }) => {
        setActiveSessionId(sessionId);
        setSettingsOpen(false);
      }),
    );

    scopeStore.add(
      kernel.chatOrchestrator.subscribeMeta(() => {
        setChatMeta(kernel.chatOrchestrator.getState());
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("theme:changed", () => {
        // 主题快照已由 useSyncExternalStore 实时驱动，此处保留微内核事件观测点
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("panel:toggle", ({ panelId, visible }) => {
        if (panelId === "sidebar") {
          setSidebarOpen((prev) => (typeof visible === "boolean" ? visible : !prev));
        } else if (panelId === "right-panel") {
          setRightPanelOpen((prev) => (typeof visible === "boolean" ? visible : !prev));
        } else if (panelId === "settings") {
          setSettingsOpen((prev) => (typeof visible === "boolean" ? visible : !prev));
        }
      }),
    );

    scopeStore.add(
      kernel.eventBus.on("material:synced", ({ material, reduceTransparency }) => {
        setMaterialActive(material && !reduceTransparency);
      }),
    );

    void kernel.mountWindowLifecycle();

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault();
        setSettingsOpen((prev) => !prev);
        return;
      }
      if (event.key === "Escape") {
        setSettingsOpen((prev) => {
          if (!prev) {
            return prev;
          }
          event.preventDefault();
          return false;
        });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      scopeStore.dispose();
    };
  }, [kernel]);

  useEffect(() => {
    return () => {
      kernel.dispose();
    };
  }, [kernel]);

  const handleSelectMode = useCallback(
    (modeId: AppModeId) => {
      const previousMode = activeMode;
      setActiveMode(modeId);
      setSettingsOpen(false);
      kernel.eventBus.emit("mode:changed", { mode: modeId, previousMode });
    },
    [activeMode, kernel],
  );

  const handleToggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      kernel.eventBus.emit("panel:toggle", { panelId: "sidebar", visible: next });
      return next;
    });
  }, [kernel]);

  const handleToggleRightPanel = useCallback(() => {
    setRightPanelOpen((prev) => {
      const next = !prev;
      kernel.eventBus.emit("panel:toggle", { panelId: "right-panel", visible: next });
      return next;
    });
  }, [kernel]);

  const handleToggleTheme = useCallback(() => {
    const nextMode = prefsSnapshot.resolvedTheme === "dark" ? "light" : "dark";
    kernel.preferences.setThemeMode(nextMode);
  }, [kernel, prefsSnapshot.resolvedTheme]);

  const handleNewSession = useCallback(() => {
    const id = `session-${Date.now()}`;
    const item: SidebarSessionItem = {
      id,
      title: `新对话 · ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
      preview: "OpenLumind 微内核工作区已就绪",
      updatedAt: Date.now(),
    };
    setSessions((prev) => [item, ...prev]);
    setActiveSessionId(id);
    setSettingsOpen(false);
    void kernel.chatOrchestrator.switchSession(id);
  }, [kernel]);

  const handleQuickAction = useCallback(
    (actionId: string) => {
      if (actionId === "open-settings") {
        setSettingsOpen(true);
      } else if (actionId === "ide" || actionId === "desktop" || actionId === "game") {
        handleSelectMode(actionId);
      } else if (actionId === "load-monaco") {
        void kernel.lazyRuntimes.loadMonaco();
      } else if (actionId === "load-terminal") {
        void kernel.lazyRuntimes.loadTerminal();
      } else if (actionId === "load-3d") {
        void kernel.lazyRuntimes.loadThree();
      }
    },
    [handleSelectMode, kernel],
  );

  const appearancePort = useMemo(
    () => createAppearanceSettingsPort(kernel.preferences, materialActive),
    [kernel.preferences, materialActive, prefsSnapshot],
  );

  const appMetadata = useMemo(() => getAppMetadata(), []);

  return (
    <ErrorBoundary scope="app-root">
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--ol-bg)] text-[var(--ol-ink)]">
        <ErrorBoundary scope="window-frame">
          <WindowFrame
            modesRegistry={kernel.registries.modes}
            activeMode={activeMode}
            onSelectMode={handleSelectMode}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={handleToggleSidebar}
            rightPanelOpen={rightPanelOpen}
            onToggleRightPanel={handleToggleRightPanel}
            resolvedTheme={prefsSnapshot.resolvedTheme}
            onToggleTheme={handleToggleTheme}
            onOpenSettings={() => setSettingsOpen((prev) => !prev)}
            title={BRAND_NAME}
          />
        </ErrorBoundary>

        <main className="flex min-h-0 flex-1 overflow-hidden">
          {settingsOpen ? (
            <ErrorBoundary scope="settings-page">
              <SettingsPage
                registry={kernel.registries.settingsTabs}
                appearancePort={appearancePort}
                appMetadata={appMetadata}
                onClose={() => setSettingsOpen(false)}
                className="flex-1"
              />
            </ErrorBoundary>
          ) : (
            <>
              {sidebarOpen ? (
                <ErrorBoundary scope="sidebar">
                  <Sidebar
                    sessions={sessions}
                    activeSessionId={activeSessionId}
                    onSelectSession={(sessionId) => {
                      setActiveSessionId(sessionId);
                      void kernel.chatOrchestrator.switchSession(sessionId);
                    }}
                    onNewSession={handleNewSession}
                    onOpenSettings={() => setSettingsOpen(true)}
                    eventBus={kernel.eventBus}
                  />
                </ErrorBoundary>
              ) : null}

              <ErrorBoundary scope="workbench-canvas">
                <WorkbenchCanvas
                  activeMode={activeMode}
                  rightPanelOpen={rightPanelOpen}
                  onToggleRightPanel={handleToggleRightPanel}
                  onQuickAction={handleQuickAction}
                  chatSlot={
                    <ChatStreamView
                      store={kernel.chatOrchestrator.store}
                      cardRegistry={kernel.registries.cardRenderers}
                      voiceStyle={chatMeta.voiceStyle}
                      contextUsedTokens={chatMeta.contextUsedTokens}
                      contextWindowTokens={chatMeta.contextWindowTokens}
                      gateBanner={
                        chatMeta.lastCompletionGate && !chatMeta.lastCompletionGate.allow
                          ? {
                              status: chatMeta.lastCompletionGate.status,
                              reason: chatMeta.lastCompletionGate.blockedReason,
                              missingChecks: chatMeta.lastCompletionGate.missingChecks,
                            }
                          : null
                      }
                      compactSummary={chatMeta.lastCompactSummary}
                      onSend={(text) => void kernel.chatOrchestrator.sendMessage(text)}
                      onStop={() => kernel.chatOrchestrator.stop()}
                      onChangeVoiceStyle={(style) => kernel.chatOrchestrator.setVoiceStyle(style)}
                      onCompact={() => void kernel.chatOrchestrator.compact()}
                      onRunDemo={() => void kernel.chatOrchestrator.runDemoSequence()}
                    />
                  }
                />
              </ErrorBoundary>
            </>
          )}
        </main>
      </div>
    </ErrorBoundary>
  );
}

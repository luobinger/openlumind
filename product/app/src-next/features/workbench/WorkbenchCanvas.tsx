import { useEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import type { AppModeId } from "../../core/registry/contributions";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { useI18n } from "../../shared/i18n";
import { ArrowLeft, X } from "lucide-react";
import { Button, cn } from "../../shared/ui";
import { WorkbenchIcon } from "../../shared/icons/WorkbenchIcon";

export interface RecentWorkspaceEntry {
  readonly path: string;
  readonly name: string;
}

export interface EditorStatusInfo {
  readonly line: number;
  readonly col: number;
  readonly language: string;
  readonly eol: string;
}

export interface WorkbenchCanvasProps {
  /** 当前激活的工作区模式 */
  activeMode: AppModeId;
  /** 左侧栏是否展开（IDE 模式下控制文件|Git 左栏） */
  sidebarOpen?: boolean;
  /** 右侧辅助/预览栏是否展开 */
  rightPanelOpen?: boolean;
  /** 切换右侧栏回调 */
  onToggleRightPanel?: () => void;
  /** 快捷动作回调（如打开设置或切换模式） */
  onQuickAction?: (actionId: string) => void;
  assistantHeader?: ReactNode;
  hasDocument?: boolean;
  workspaceName?: string | null;
  workspaceRoot?: string | null;
  recentWorkspaces?: readonly RecentWorkspaceEntry[];
  onOpenRecentWorkspace?: (path: string) => void;
  onCreateFileInRoot?: () => void;
  editorStatus?: EditorStatusInfo;
  diagnostics?: { error: number; warning: number };
  onToggleSidebar?: () => void;
  /** desktop 第一列的真实会话侧栏 */
  sidebarSlot?: ReactNode;
  chatSlot?: ReactNode;
  /** 真实工作区文件树插槽 */
  fileTreeSlot?: ReactNode;
  /** 全局搜索与替换面板插槽 */
  searchSlot?: ReactNode;
  /** 懒加载代码编辑器插槽 */
  editorSlot?: ReactNode;
  /** 懒加载集成终端插槽 */
  terminalSlot?: ReactNode;
  /** Git 与 Worktree 面板插槽 */
  gitSlot?: ReactNode;
  /** DAP 调试面板插槽 */
  debugSlot?: ReactNode;
  /** 状态栏显示的当前 Git 分支名 */
  gitBranch?: string | null;
  /** 内置原生子浏览器插槽 */
  browserSlot?: ReactNode;
  /** 声明式 Workflow 面板插槽 */
  workflowSlot?: ReactNode;
  /** 可选 REA 逆向取证面板插槽 */
  reaSlot?: ReactNode;
  /** 可选受控状态：IDE 左侧栏激活页签 */
  leftTab?: IdeLeftTab;
  onLeftTabChange?: (tab: IdeLeftTab) => void;
  /** 可选受控状态：IDE 中央主视图激活页签 */
  centerTab?: IdeCenterTab;
  onCenterTabChange?: (tab: IdeCenterTab) => void;
  /** 可选受控状态：IDE 右侧预览栏激活页签 */
  rightTab?: IdeRightTab;
  onRightTabChange?: (tab: IdeRightTab) => void;
  /** 可选受控状态：底部集成终端展开状态 */
  terminalOpen?: boolean;
  onTerminalOpenChange?: (open: boolean) => void;
  className?: string;
}

export type IdeCenterTab = "editor" | "chat" | "split" | "workflow" | "rea";
export type IdeLeftTab = "files" | "search" | "git" | "debug";
export type IdeRightTab = "browser" | "workflow" | "rea";

const IDE_CENTER_TABS: ReadonlyArray<{ id: IdeCenterTab; labelKey: string }> = [
  { id: "editor", labelKey: "workbench.tab.editor" },
  { id: "chat", labelKey: "workbench.tab.chat" },
  { id: "split", labelKey: "workbench.tab.split" },
  { id: "workflow", labelKey: "workbench.tab.workflow" },
  { id: "rea", labelKey: "workbench.tab.rea" },
];

const IDE_RIGHT_TABS: ReadonlyArray<{ id: IdeRightTab; labelKey: string }> = [
  { id: "browser", labelKey: "workbench.tab.browser" },
  { id: "workflow", labelKey: "workbench.tab.workflow" },
  { id: "rea", labelKey: "workbench.tab.rea" },
];


const LANGUAGE_LABELS: Record<string, string> = {
  plaintext: "Plaintext", typescript: "TypeScript", javascript: "JavaScript",
  markdown: "Markdown", json: "JSON", html: "HTML", css: "CSS", scss: "SCSS",
  less: "LESS", sql: "SQL", xml: "XML", yaml: "YAML", ini: "INI", rust: "Rust",
  python: "Python", go: "Go", shell: "Shell", cpp: "C++", c: "C", java: "Java",
  kotlin: "Kotlin", swift: "Swift", ruby: "Ruby", php: "PHP", lua: "Lua",
  graphql: "GraphQL", dockerfile: "Dockerfile",
};

export function formatStatusLanguage(lang: string): string {
  const key = lang.trim().toLowerCase();
  if (!key) return "Plaintext";
  return LANGUAGE_LABELS[key] ?? `${key[0]!.toUpperCase()}${key.slice(1)}`;
}

function Welcome({
  onQuickAction,
  workspaceName,
  recentWorkspaces,
  onOpenRecentWorkspace,
  onCreateFileInRoot,
}: WorkbenchCanvasProps) {
  const { t } = useI18n();
  const hasWorkspace = Boolean(workspaceName);
  const visibleRecents = hasWorkspace && recentWorkspaces && recentWorkspaces.length > 0
    ? recentWorkspaces.slice(0, 6)
    : [];

  return (
    <section className="welcome wb-welcome" data-ol-welcome-state={hasWorkspace ? "workspace" : "empty"}>
      <div className="wb-welcome-scroll">
        <h1 className="wb-brand-mark">
          <span>{hasWorkspace ? workspaceName : "OpenLumind"}</span>
        </h1>
        <p>
          {hasWorkspace
            ? t("workbench.welcome.workspaceOpened")
            : t("workbench.welcome.empty")}
        </p>
        <div className="wb-welcome-actions">
          {hasWorkspace ? (
            <>
              <button
                type="button"
                className="wb-primary"
                onClick={() => (onCreateFileInRoot ? onCreateFileInRoot() : onQuickAction?.("file.newFile"))}
              >
                <SolarIcon name="new-file" size={16} />{t("workbench.welcome.newFile")}
              </button>
              <button
                type="button"
                className="wb-secondary"
                onClick={() => onQuickAction?.("file.openFolder")}
              >
                <SolarIcon name="folder" size={16} />{t("workbench.welcome.openProject")}
              </button>
            </>
          ) : (
            <button type="button" className="wb-primary" onClick={() => onQuickAction?.("file.openFolder")}>
              <SolarIcon name="folder" size={16} />{t("workbench.welcome.openFolder")}
            </button>
          )}
        </div>
        {visibleRecents.length > 0 && (
          <div className="wb-recent" data-ol-recent-workspaces="true">
            <h3>{t("workbench.welcome.recentProjects")}</h3>
            <ul>
              {visibleRecents.map((item) => (
                <li key={item.path}>
                  <button
                    type="button"
                    title={item.path}
                    onClick={() => onOpenRecentWorkspace?.(item.path)}
                  >
                    <span className="wb-recent-name">{item.name}</span>
                    <span className="wb-recent-path">{item.path}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="wb-tips">
          {([
            ["⌘O", t("workbench.welcome.openFolder"), "file.openFolder"],
            ["⇧⌘P", t("workbench.welcome.commandPalette"), "view.commands"],
            ["↩", t("workbench.welcome.askAssistant"), "view.focusChat"],
          ] as const).map(([keys, label, action]) =>
            <button key={action} type="button" onClick={() => onQuickAction?.(action)}>
              {[...keys].map(key => <kbd key={key}>{key}</kbd>)}<span>{label}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

// 实际宽度还受 CSS 约束，避免缩窗后拖动手柄掉出可视范围。
function Sash({ side, width, resize, collapse }: {
  side: "left" | "right"; width: number; resize: (width: number) => void; collapse?: () => void;
}) {
  const { t } = useI18n();
  const min = side === "left" ? 185 : 320;
  const max = side === "left" ? 460 : 800;
  const sign = side === "left" ? 1 : -1;
  const change = (value: number) => resize(Math.max(min, Math.min(max, value)));
  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.currentTarget;
    const initial = target.parentElement!.getBoundingClientRect().width;
    const x = event.clientX;
    target.setPointerCapture(event.pointerId);
    target.onpointermove = e => change(initial + sign * (e.clientX - x));
    target.onlostpointercapture = () => { target.onpointermove = null; };
  };
  return <div className={"wb-sash wb-sash-" + side} role="separator" tabIndex={0}
    aria-label={side === "left" ? t("workbench.resizeSidebar") : t("workbench.resizeAssistant")} aria-orientation="vertical"
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
    onPointerDown={start} onDoubleClick={collapse} onKeyDown={e => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") change(width + sign * (e.key === "ArrowRight" ? 10 : -10));
      if (e.key === "Enter") collapse?.();
    }} />;
}

export function WorkbenchCanvas(props: WorkbenchCanvasProps) {
  const { t } = useI18n();
  const {
    activeMode, hasDocument, sidebarOpen, rightPanelOpen, onToggleRightPanel, gitBranch,
    leftTab = "files", onLeftTabChange, centerTab = "split", onCenterTabChange,
    rightTab = "browser", onRightTabChange, terminalOpen, onTerminalOpenChange, onQuickAction,
    fileTreeSlot, searchSlot, gitSlot, debugSlot, editorSlot, terminalSlot, browserSlot, workflowSlot, reaSlot,
    chatSlot, assistantHeader, sidebarSlot, diagnostics, className,
  } = props;
  const [leftWidth, setLeftWidth] = useState(250);
  const [chatWidth, setChatWidth] = useState(440);
  const [showViews, setShowViews] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const problemsRef = useRef<HTMLDivElement>(null);
  const problemsButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!showProblems) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !problemsRef.current?.contains(event.target) &&
          !problemsButton.current?.contains(event.target)) setShowProblems(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowProblems(false);
        problemsButton.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [showProblems]);
  const ide = activeMode === "ide";
  const desktop = activeMode === "desktop";
  const solo = !ide || centerTab === "chat";
  const assistant = solo || centerTab === "split";
  const special = centerTab === "workflow" || centerTab === "rea";
  const previousView = useRef<IdeCenterTab>("split");
  useEffect(() => {
    if (!special) previousView.current = centerTab;
  }, [centerTab, special]);
  const setCenterTab = (next: IdeCenterTab) => {
    setShowViews(false);
    onCenterTabChange?.(next);
  };
  const setRightTab = (next: IdeRightTab) => onRightTabChange?.(next);
  const toggleTerminalOpen = () => onTerminalOpenChange?.(!terminalOpen);
  const renderRightBody = () => <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    {rightTab === "workflow" ? workflowSlot : rightTab === "rea" ? reaSlot : browserSlot}
  </div>;
  const { error = 0, warning = 0 } = diagnostics ?? {};
  if (desktop) {
    return (
      <div data-ol-workbench="true" data-mode={activeMode} className={cn("wb-shell", className)}>
        <div className="layout wb-body">
          <section className="panel assistant" aria-label={t("workbench.assistantAria")}>
            {sidebarSlot}
            {assistantHeader}
            <div className="assistant__body">{chatSlot}</div>
          </section>
          <aside className={cn("editorwrap", terminalOpen && "has-terminal")} aria-label={t("workbench.terminalPanelAria")}>
            <ErrorBoundary scope="workbench-aux">{terminalSlot}</ErrorBoundary>
          </aside>
        </div>
      </div>
    );
  }
  return (
    <div data-ol-workbench="true" data-mode={activeMode} className={cn("wb-shell", className)}>
      <div className="layout wb-body">
        {ide && sidebarOpen && <ErrorBoundary scope="workbench-aux">
          <aside aria-label={t("workbench.fileTreeAria")} data-ol-ide-left-rail="true" style={{ width: leftWidth }}
            className="panel explorer wb-explorer w-[250px]">
            <div className="wb-panel-head">
              <div className="wb-tabs" role="tablist" aria-label={t("workbench.leftTabsAria")}>
                <button role="tab" aria-selected={leftTab === "files"} onClick={() => onLeftTabChange?.("files")}>
                  <SolarIcon name="files" size={14} />{t("workbench.files")}
                </button>
                <button role="tab" aria-selected={leftTab === "git"} onClick={() => onLeftTabChange?.("git")}>
                  <WorkbenchIcon name="git" size={14} />Git
                </button>
                {(leftTab === "search" || leftTab === "debug") && (
                  <button role="tab" aria-selected aria-label={leftTab === "search" ? t("workbench.search") : t("workbench.debug")}
                    title={t("workbench.backToFiles")} onClick={() => onLeftTabChange?.("files")}>
                    {leftTab === "search" ? t("workbench.search") : t("workbench.debug")} <X size={12} />
                  </button>
                )}
              </div>
              <button type="button" className="wb-panel-dismiss" aria-label={t("workbench.collapseWorkspacePanel")}
                onClick={props.onToggleSidebar}><X size={15} /></button>
            </div>
            {leftTab === "files" ? fileTreeSlot : leftTab === "search" ? searchSlot : leftTab === "debug" ? debugSlot :
              gitSlot}
            <Sash side="left" width={leftWidth} resize={setLeftWidth} collapse={props.onToggleSidebar} />
          </aside>
        </ErrorBoundary>}

        {ide && !solo && <div className="editorwrap wb-center">
          {(special || (hasDocument && showViews)) && (
            <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-rail)]/50 px-3">
              {special && <button type="button" className="wb-tool-back" aria-label={t("workbench.backToEditor")} title={t("workbench.backToEditor")}
                onClick={() => setCenterTab(previousView.current === "editor" ? "editor" : "split")}>
                <ArrowLeft size={16} />
              </button>}
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="tablist" aria-label={t("workbench.ideViewTabsAria")}>
                {IDE_CENTER_TABS.map((tab) => {
                  const active = centerTab === tab.id;
                  const label = t(tab.labelKey);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setCenterTab(tab.id)}
                      className={cn(
                        "shrink-0 cursor-pointer rounded-[6px] px-2.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors",
                        active
                          ? "bg-[var(--ol-card)] text-[var(--ol-ink)] shadow-[var(--ol-highlight)]"
                          : "text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <Button
                variant="ghost"
                size="sm"
                aria-expanded={terminalOpen}
                onClick={toggleTerminalOpen}
                className={cn(
                  "h-7 shrink-0 gap-1.5 px-2 text-[11.5px] whitespace-nowrap",
                  terminalOpen ? "bg-[var(--ol-hover)] text-[var(--ol-ink)]" : "text-[var(--ol-muted)]",
                )}
              >
                <SolarIcon name="terminal" size={14} />
                <span>{terminalOpen ? t("workbench.collapseTerminal") : t("workbench.expandTerminal")}</span>
              </Button>
            </div>
          )}
          <ErrorBoundary scope="workbench-main">
            {special ? <div className="wb-tool-body min-h-0 flex-1 overflow-auto">{centerTab === "workflow" ? workflowSlot : reaSlot}</div>
              : hasDocument ? editorSlot : <Welcome {...props} />}
          </ErrorBoundary>
          {terminalOpen && <section aria-label={t("workbench.terminalAreaAria")} className="flex h-56 max-h-[60%] shrink-0 flex-col">
            <ErrorBoundary scope="workbench-aux">{terminalSlot}</ErrorBoundary>
          </section>}
        </div>}

        <aside className={cn("wb-assistant", solo && "wb-solo")} aria-label={t("workbench.assistantAria")}
          hidden={!assistant || (ide && !!rightPanelOpen)} style={{ width: solo ? undefined : chatWidth }}>
          {ide && assistantHeader}
          {chatSlot}
          {!solo && <Sash side="right" width={chatWidth} resize={setChatWidth} collapse={() => onQuickAction?.("view.assistant")} />}
        </aside>
      {/* 右侧可折叠预览栏（内置浏览器 / Workflow / REA） */}
      {rightPanelOpen ? (
        <ErrorBoundary scope="workbench-aux">
          <aside
            aria-label={t("workbench.rightPreviewAria")}
            className="wb-preview flex w-80 xl:w-96 min-w-0 shrink-0 flex-col overflow-hidden border-l border-[var(--ol-line)] bg-[var(--ol-rail)]/65"
          >
            <div className="desk-pane-head flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--ol-line)] px-2.5 text-[12px] font-medium text-[var(--ol-ink)]">
              <div role="tablist" aria-label={t("workbench.rightToolsAria")} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                {IDE_RIGHT_TABS.map((tab) => {
                  const active = rightTab === tab.id;
                  const label = t(tab.labelKey);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab" aria-selected={active}
                      onClick={() => setRightTab(tab.id)}
                      className={cn(
                        "shrink-0 cursor-pointer rounded-[6px] px-2 py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors",
                        active
                          ? "bg-[var(--ol-card)] text-[var(--ol-ink)] shadow-[var(--ol-highlight)]"
                          : "text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={onToggleRightPanel}
                className="h-6 shrink-0 px-2 text-[11px] whitespace-nowrap"
              >
                {t("workbench.collapse")}
              </Button>
            </div>
            {renderRightBody()}
          </aside>
        </ErrorBoundary>
      ) : null}
      </div>
      {ide && <footer data-ol-statusbar="true" className="statusbar wb-status h-[26px]">
        <button type="button" onClick={() => onQuickAction?.("view.commands")} title={t("workbench.commandPalette")}><SolarIcon name="command" size={13} />{t("workbench.commandsButton")}</button>
        <button type="button" ref={problemsButton} data-has-errors={error > 0} aria-expanded={showProblems} aria-label={t("workbench.problems")} onClick={() => setShowProblems(!showProblems)}>
          <span><WorkbenchIcon name="error" size={13} />{error}</span>
          <span><WorkbenchIcon name="warning" size={13} />{warning}</span>
        </button>
        {props.workspaceName && (
          <button type="button" className="wb-status-branch" onClick={() => onQuickAction?.("tools.openGit")} title={t("workbench.viewGit")}>
            <WorkbenchIcon name="git" size={12} />{gitBranch || t("workbench.noRepo")}
          </button>
        )}
        {showProblems && <div ref={problemsRef} className="wb-popup wb-problems" role="status">
          {hasDocument
            ? t("workbench.problemsSummary", { error, warning })
            : t("workbench.noFileOpen")}
        </div>}
        {hasDocument && !special && !solo && (
          <button type="button" aria-expanded={showViews} onClick={() => setShowViews(!showViews)}>
            {t("workbench.viewsButton")}
          </button>
        )}
        {props.editorStatus && !special && !solo && (
          <div className="wb-status-right" data-ol-editor-status="true">
            <span>{`Ln ${props.editorStatus.line}, Col ${props.editorStatus.col}`}</span>
            <span>{formatStatusLanguage(props.editorStatus.language)}</span>
            <span>{props.editorStatus.eol}</span>
            <span>UTF-8</span>
          </div>
        )}
      </footer>}
    </div>
  );
}

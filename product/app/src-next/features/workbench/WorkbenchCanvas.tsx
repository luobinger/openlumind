import { useState, type ReactNode, type PointerEvent } from "react";
import type { AppModeId } from "../../core/registry/contributions";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons";
import { Button, cn } from "../../shared/ui";
import { WorkbenchIcon } from "../../shared/icons/WorkbenchIcon";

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
  diagnostics?: { error: number; warning: number };
  onToggleSidebar?: () => void;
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

const IDE_CENTER_TABS: ReadonlyArray<{ id: IdeCenterTab; label: string }> = [
  { id: "editor", label: "代码编辑器" },
  { id: "chat", label: "对话" },
  { id: "split", label: "并排" },
  { id: "workflow", label: "Workflow" },
  { id: "rea", label: "REA" },
];

const IDE_RIGHT_TABS: ReadonlyArray<{ id: IdeRightTab; label: string }> = [
  { id: "browser", label: "内置浏览器" },
  { id: "workflow", label: "Workflow" },
  { id: "rea", label: "REA" },
];


function Welcome({ onQuickAction, workspaceName }: WorkbenchCanvasProps) {
  return (
    <section className="welcome wb-welcome">
      <h1>OpenLumind</h1>
      <p>{workspaceName ? "选择文件开始编辑，或在右侧向 AI 助手提问。" :
        "一款内置 AI 助手的编辑器。打开文件夹、选择文件，在右侧向 AI 助手提问。"}</p>
      <button className="wb-primary" onClick={() => onQuickAction?.(workspaceName ? "view.quickOpen" : "file.openFolder")}>
        <SolarIcon name="folder" size={16} />{workspaceName ? "快速打开文件…" : "打开文件夹…"}
      </button>
      <div className="wb-tips">
        {([["⌘O", "打开文件夹…", "file.openFolder"], ["⇧⌘P", "命令面板…", "view.commands"], ["↩", "询问助手", "view.focusChat"]] as const).map(([keys, label, action]) =>
          <button key={action} onClick={() => onQuickAction?.(action)}>
            {[...keys].map(key => <kbd key={key}>{key}</kbd>)}{label}
          </button>
        )}
      </div>
    </section>
  );
}

// 实际宽度还受 CSS 约束，避免缩窗后拖动手柄掉出可视范围。
function Sash({ side, width, resize, collapse }: {
  side: "left" | "right"; width: number; resize: (width: number) => void; collapse?: () => void;
}) {
  const min = side === "left" ? 185 : 320;
  const max = side === "left" ? 460 : 800;
  const sign = side === "left" ? 1 : -1;
  const change = (value: number) => resize(Math.max(min, Math.min(max, value)));
  const start = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.currentTarget;
    const initial = target.parentElement!.getBoundingClientRect().width;
    const x = event.clientX;
    target.setPointerCapture(event.pointerId);
    target.onpointermove = e => change(initial + sign * (e.clientX - x));
    target.onlostpointercapture = () => { target.onpointermove = null; };
  };
  return <div className={"wb-sash wb-sash-" + side} role="separator" tabIndex={0}
    aria-label={side === "left" ? "调整侧边栏" : "调整助手宽度"} aria-orientation="vertical"
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
    onPointerDown={start} onDoubleClick={collapse} onKeyDown={e => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") change(width + sign * (e.key === "ArrowRight" ? 10 : -10));
      if (e.key === "Enter") collapse?.();
    }} />;
}

export function WorkbenchCanvas(props: WorkbenchCanvasProps) {
  const {
    activeMode, hasDocument, sidebarOpen, rightPanelOpen, onToggleRightPanel, gitBranch,
    leftTab = "files", onLeftTabChange, centerTab = "split", onCenterTabChange,
    rightTab = "browser", onRightTabChange, terminalOpen, onTerminalOpenChange, onQuickAction,
    fileTreeSlot, searchSlot, gitSlot, debugSlot, editorSlot, terminalSlot, browserSlot, workflowSlot, reaSlot,
    chatSlot, assistantHeader, diagnostics, className,
  } = props;
  const [leftWidth, setLeftWidth] = useState(250);
  const [chatWidth, setChatWidth] = useState(440);
  const [showProblems, setShowProblems] = useState(false);
  const ide = activeMode === "ide";
  const solo = !ide || centerTab === "chat";
  const assistant = solo || centerTab === "split";
  const special = centerTab === "workflow" || centerTab === "rea";
  const setCenterTab = (next: IdeCenterTab) => onCenterTabChange?.(next);
  const setRightTab = (next: IdeRightTab) => onRightTabChange?.(next);
  const toggleTerminalOpen = () => onTerminalOpenChange?.(!terminalOpen);
  const renderRightBody = () => <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    {rightTab === "workflow" ? workflowSlot : rightTab === "rea" ? reaSlot : browserSlot}
  </div>;
  const { error = 0, warning = 0 } = diagnostics ?? {};
  return (
    <div data-ol-workbench="true" data-mode={activeMode} className={cn("wb-shell", className)}>
      <div className="layout wb-body">
        {ide && sidebarOpen && <ErrorBoundary scope="workbench-aux">
          <aside aria-label="工作区文件树" data-ol-ide-left-rail="true" style={{ width: leftWidth }}
            className="panel explorer wb-explorer w-[250px]">
            <div className="wb-tabs" role="tablist" aria-label="左侧栏切换">
              <button role="tab" aria-selected={leftTab === "files"} onClick={() => onLeftTabChange?.("files")}>
                <SolarIcon name="files" size={14} />文件
              </button>
              {leftTab === "search" && <button role="tab" aria-selected>搜索</button>}
              <button role="tab" aria-selected={leftTab === "git"} onClick={() => onLeftTabChange?.("git")}>
                <WorkbenchIcon name="git" size={14} />Git
              </button>
              {leftTab === "debug" && <button role="tab" aria-selected>调试</button>}
            </div>
            {leftTab === "files" ? fileTreeSlot : leftTab === "search" ? searchSlot : leftTab === "debug" ? debugSlot :
              <div className="min-h-0 flex-1 overflow-auto p-2">{gitSlot}</div>}
            <Sash side="left" width={leftWidth} resize={setLeftWidth} collapse={props.onToggleSidebar} />
          </aside>
        </ErrorBoundary>}

        {ide && !solo && <div className="editorwrap wb-center">
          {(hasDocument || special) && (
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-rail)]/50 px-3">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="tablist" aria-label="IDE 视图切换">
            {IDE_CENTER_TABS.map((tab) => {
              const active = centerTab === tab.id;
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
                  {tab.label}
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
            <span>{terminalOpen ? "收起终端" : "展开终端"}</span>
          </Button>
        </div>
          )}
          <ErrorBoundary scope="workbench-main">
            {special ? <div className="min-h-0 flex-1 overflow-auto p-3">{centerTab === "workflow" ? workflowSlot : reaSlot}</div>
              : hasDocument ? editorSlot : <Welcome {...props} />}
          </ErrorBoundary>
          {terminalOpen && <section aria-label="集成终端区" className="terminal-panel flex h-56 max-h-[60%] shrink-0 flex-col">
            <ErrorBoundary scope="workbench-aux">{terminalSlot}</ErrorBoundary>
          </section>}
        </div>}

        <aside className={cn("wb-assistant", solo && "wb-solo")} aria-label="AI 助手"
          hidden={!assistant || (ide && !!rightPanelOpen)} style={{ width: solo ? undefined : chatWidth }}>
          {ide && assistantHeader}
          {chatSlot}
          {!solo && <Sash side="right" width={chatWidth} resize={setChatWidth} collapse={() => onQuickAction?.("view.assistant")} />}
        </aside>
      {/* 右侧可折叠预览栏（内置浏览器 / Workflow / REA） */}
      {rightPanelOpen ? (
        <ErrorBoundary scope="workbench-aux">
          <aside
            aria-label="右侧实时预览槽"
            className="wb-preview flex w-80 xl:w-96 min-w-0 shrink-0 flex-col overflow-hidden border-l border-[var(--ol-line)] bg-[var(--ol-rail)]/65"
          >
            <div className="desk-pane-head flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--ol-line)] px-2.5 text-[12px] font-medium text-[var(--ol-ink)]">
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                {IDE_RIGHT_TABS.map((tab) => {
                  const active = rightTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRightTab(tab.id)}
                      className={cn(
                        "shrink-0 cursor-pointer rounded-[6px] px-2 py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors",
                        active
                          ? "bg-[var(--ol-card)] text-[var(--ol-ink)] shadow-[var(--ol-highlight)]"
                          : "text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
                      )}
                    >
                      {tab.label}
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
                收起
              </Button>
            </div>
            {renderRightBody()}
          </aside>
        </ErrorBoundary>
      ) : null}
      </div>
      {ide && <footer data-ol-statusbar="true" className="statusbar wb-status h-[26px]">
        <button onClick={() => onQuickAction?.("view.commands")} title="命令面板…"><SolarIcon name="command" size={13} />命令</button>
        <button aria-expanded={showProblems} aria-label="问题" onClick={() => setShowProblems(!showProblems)}>
          <WorkbenchIcon name="error" size={13} />{error}<WorkbenchIcon name="warning" size={13} />{warning}
        </button>
        {showProblems && <div className="wb-popup absolute bottom-full left-12 p-3" role="status">
          {hasDocument ? `当前文件 · 错误 ${error}，警告 ${warning}` : "未打开文件"}
        </div>}
        {props.workspaceName && <button className="ml-auto" onClick={() => onQuickAction?.("tools.openGit")}>{gitBranch || "无仓库"}</button>}
      </footer>}
    </div>
  );
}

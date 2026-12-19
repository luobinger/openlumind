import { useState, type ReactNode } from "react";
import type { AppModeId } from "../../core/registry/contributions";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons";
import { Button, cn } from "../../shared/ui";
import { ReadingShowcase } from "./ReadingShowcase";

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
  /** 微内核对话流插槽（未传入时回退展示 ReadingShowcase） */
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
  /** 状态栏显示的当前 Git 分支名（未打开仓库时传 null/undefined 显示“无仓库”） */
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
export type IdeLeftTab = "files" | "search" | "git";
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

function FallbackEmptyCard({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
      <div className="max-w-sm rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4 shadow-[var(--ol-shadow)]">
        <div className="text-[13px] font-semibold text-[var(--ol-ink)]">{title}</div>
        <p className="mt-1 text-[12px] text-[var(--ol-muted)]">{detail}</p>
      </div>
    </div>
  );
}

function IdeWorkbench({
  sidebarOpen = true,
  rightPanelOpen,
  onToggleRightPanel,
  chatSlot,
  fileTreeSlot,
  searchSlot,
  editorSlot,
  terminalSlot,
  gitSlot,
  gitBranch,
  browserSlot,
  workflowSlot,
  reaSlot,
  leftTab: controlledLeftTab,
  onLeftTabChange,
  centerTab: controlledCenterTab,
  onCenterTabChange,
  rightTab: controlledRightTab,
  onRightTabChange,
  terminalOpen: controlledTerminalOpen,
  onTerminalOpenChange,
}: Pick<
  WorkbenchCanvasProps,
  | "sidebarOpen"
  | "rightPanelOpen"
  | "onToggleRightPanel"
  | "chatSlot"
  | "fileTreeSlot"
  | "searchSlot"
  | "editorSlot"
  | "terminalSlot"
  | "gitSlot"
  | "gitBranch"
  | "browserSlot"
  | "workflowSlot"
  | "reaSlot"
  | "leftTab"
  | "onLeftTabChange"
  | "centerTab"
  | "onCenterTabChange"
  | "rightTab"
  | "onRightTabChange"
  | "terminalOpen"
  | "onTerminalOpenChange"
>) {
  const [innerLeftTab, setInnerLeftTab] = useState<IdeLeftTab>("files");
  const [innerCenterTab, setInnerCenterTab] = useState<IdeCenterTab>("editor");
  const [innerRightTab, setInnerRightTab] = useState<IdeRightTab>("browser");
  const [innerTerminalOpen, setInnerTerminalOpen] = useState(false);

  const leftTab = controlledLeftTab ?? innerLeftTab;
  const setLeftTab = (next: IdeLeftTab) => {
    setInnerLeftTab(next);
    onLeftTabChange?.(next);
  };

  const centerTab = controlledCenterTab ?? innerCenterTab;
  const setCenterTab = (next: IdeCenterTab) => {
    setInnerCenterTab(next);
    onCenterTabChange?.(next);
  };

  const rightTab = controlledRightTab ?? innerRightTab;
  const setRightTab = (next: IdeRightTab) => {
    setInnerRightTab(next);
    onRightTabChange?.(next);
  };

  const terminalOpen = controlledTerminalOpen ?? innerTerminalOpen;
  const toggleTerminalOpen = () => {
    const next = !terminalOpen;
    setInnerTerminalOpen(next);
    onTerminalOpenChange?.(next);
  };

  const renderChat = () =>
    chatSlot ? (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{chatSlot}</div>
    ) : (
      <div className="flex-1 overflow-y-auto px-6">
        <ReadingShowcase />
      </div>
    );

  const renderCenterBody = () => {
    switch (centerTab) {
      case "editor":
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {editorSlot ?? (
              <FallbackEmptyCard
                title="代码编辑器未挂载"
                detail="请通过 editorSlot 注入懒加载 Monaco 编辑器组件。"
              />
            )}
          </div>
        );
      case "split":
        return (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-2">
            <div className="flex min-h-0 flex-col overflow-hidden border-b border-[var(--ol-line)] lg:border-b-0 lg:border-r">
              {renderChat()}
            </div>
            <div className="flex min-h-0 flex-col overflow-hidden">
              {editorSlot ?? (
                <FallbackEmptyCard
                  title="代码编辑器未挂载"
                  detail="请通过 editorSlot 注入懒加载 Monaco 编辑器组件。"
                />
              )}
            </div>
          </div>
        );
      case "workflow":
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
            {workflowSlot ?? (
              <FallbackEmptyCard
                title="Workflow 面板未挂载"
                detail="请通过 workflowSlot 注入 WorkflowPanel。"
              />
            )}
          </div>
        );
      case "rea":
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
            {reaSlot ?? (
              <FallbackEmptyCard
                title="REA 逆向取证模块未挂载"
                detail="请通过 reaSlot 注入 ReaPanel（默认关闭零轮询）。"
              />
            )}
          </div>
        );
      case "chat":
      default:
        return renderChat();
    }
  };

  const renderRightBody = () => {
    switch (rightTab) {
      case "workflow":
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
            {workflowSlot ?? (
              <FallbackEmptyCard title="Workflow" detail="未注入 workflowSlot。" />
            )}
          </div>
        );
      case "rea":
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
            {reaSlot ?? <FallbackEmptyCard title="REA" detail="未注入 reaSlot。" />}
          </div>
        );
      case "browser":
      default:
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {browserSlot ?? (
              <FallbackEmptyCard
                title="内置浏览器未挂载"
                detail="请通过 browserSlot 注入 EmbeddedBrowserPanel。"
              />
            )}
          </div>
        );
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左侧 250px 资源管理器（文件 | 搜索 | Git 分段切换，受 sidebarOpen 控制） */}
        {sidebarOpen ? (
          <ErrorBoundary scope="workbench-aux">
            <aside
              aria-label="工作区文件树"
              data-ol-ide-left-rail="true"
              className="hidden w-[250px] min-w-0 shrink-0 flex-col border-r border-[var(--ol-line)] bg-[var(--ol-rail)] md:flex"
            >
              <div className="flex h-9 shrink-0 items-center border-b border-[var(--ol-line)] px-2.5">
                <div
                  role="tablist"
                  aria-label="左侧栏切换"
                  className="flex w-full items-center gap-0.5 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-bg)]/60 p-0.5"
                >
                  {(
                    [
                      { id: "files", label: "文件", icon: "files" },
                      { id: "search", label: "搜索", icon: "search" },
                      { id: "git", label: "Git", icon: "code" },
                    ] as const
                  ).map((tab) => {
                    const active = leftTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setLeftTab(tab.id)}
                        className={cn(
                          "flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-[6px] py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap",
                          active
                            ? "bg-[var(--ol-card)] text-[var(--ol-ink)] shadow-[var(--ol-highlight)]"
                            : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                        )}
                      >
                        <SolarIcon name={tab.icon} size={13} />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {leftTab === "files" ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  {fileTreeSlot ?? (
                    <FallbackEmptyCard
                      title="未打开工作区"
                      detail="请通过 fileTreeSlot 注入真实工作区文件树，或打开本地文件夹。"
                    />
                  )}
                </div>
              ) : leftTab === "search" ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  {searchSlot ?? (
                    <FallbackEmptyCard
                      title="全局搜索面板未挂载"
                      detail="请通过 searchSlot 注入 SearchPanel。"
                    />
                  )}
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
                  {gitSlot ?? (
                    <FallbackEmptyCard
                      title="Git / Worktree 面板未挂载"
                      detail="请通过 gitSlot 注入 GitPanel。"
                    />
                  )}
                </div>
              )}
            </aside>
          </ErrorBoundary>
        ) : null}

      {/* 中央工作区切换条 + 主内容区 + 可折叠终端区 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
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

        <ErrorBoundary scope="workbench-main">{renderCenterBody()}</ErrorBoundary>

        {terminalOpen ? (
          <ErrorBoundary scope="workbench-aux">
            <section
              aria-label="集成终端区"
              className="terminal-panel flex h-56 shrink-0 flex-col border-t border-[var(--ol-line)] bg-[var(--ol-rail)]/70"
            >
              {terminalSlot ?? (
                <div className="flex flex-1 flex-col">
                  <div className="terminal-panel__head flex h-8 items-center justify-between border-b border-[var(--ol-line)] px-3 text-[11.5px] text-[var(--ol-muted)]">
                    <span className="flex items-center gap-1.5 font-medium">
                      <SolarIcon name="terminal" size={14} />
                      <span>终端 · zsh</span>
                    </span>
                    <span className="font-mono text-[11px] opacity-80">npm run verify:next</span>
                  </div>
                  <div className="flex-1 overflow-auto p-2.5 font-[var(--ol-mono)] text-[12px] text-[var(--ol-text)]">
                    <div>$ cd product/app &amp;&amp; npm run verify:next</div>
                    <div className="mt-1 text-[var(--ol-cool)]">
                      ✓ typecheck:next · verify:ipc (556/556) · verify:arch (0 violations)
                    </div>
                  </div>
                </div>
              )}
            </section>
          </ErrorBoundary>
        ) : null}
      </div>

      {/* 右侧可折叠预览栏（内置浏览器 / Workflow / REA） */}
      {rightPanelOpen ? (
        <ErrorBoundary scope="workbench-aux">
          <aside
            aria-label="右侧实时预览槽"
            className="flex w-80 xl:w-96 min-w-0 shrink-0 flex-col overflow-hidden border-l border-[var(--ol-line)] bg-[var(--ol-rail)]/65"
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

      {/* 底部 24px 极细状态栏 */}
      <footer
        data-ol-statusbar="true"
        className="flex h-[24px] shrink-0 items-center justify-between border-t border-[var(--ol-line)] bg-[var(--ol-rail)] px-3 text-[11px] text-[var(--ol-muted)]"
      >
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleTerminalOpen}
            className="inline-flex cursor-pointer items-center gap-1 hover:text-[var(--ol-ink)]"
          >
            <SolarIcon name="terminal" size={12} />
            <span>命令</span>
          </button>
          <span className="opacity-40">|</span>
          <span>问题 0  0</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10.5px]">{gitBranch || "无仓库"}</span>
        </div>
      </footer>
    </div>
  );
}

function DesktopWorkbench({
  rightPanelOpen,
  onToggleRightPanel,
  chatSlot,
  browserSlot,
}: Pick<
  WorkbenchCanvasProps,
  "rightPanelOpen" | "onToggleRightPanel" | "chatSlot" | "browserSlot"
>) {
  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 宽适居中对话主画布 */}
        <ErrorBoundary scope="workbench-main">
          {chatSlot ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{chatSlot}</div>
          ) : (
            <div className="flex-1 overflow-y-auto px-6">
              <ReadingShowcase />
            </div>
          )}
        </ErrorBoundary>
      </div>

      {/* Desktop 模式右侧按需展开内置浏览器 */}
      {rightPanelOpen ? (
        <ErrorBoundary scope="workbench-aux">
          <aside
            aria-label="Desktop 内置浏览器预览"
            className="flex w-96 shrink-0 flex-col border-l border-[var(--ol-line)] bg-[var(--ol-rail)]/65"
          >
            <div className="desk-pane-head flex h-9 shrink-0 items-center justify-between border-b border-[var(--ol-line)] px-3 text-[12px] font-medium text-[var(--ol-ink)]">
              <span className="flex items-center gap-1.5">
                <SolarIcon name="monitor" size={14} />
                <span>内置浏览器</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={onToggleRightPanel}
                className="h-6 px-2 text-[11px]"
              >
                收起
              </Button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {browserSlot ?? (
                <FallbackEmptyCard
                  title="内置浏览器未挂载"
                  detail="请通过 browserSlot 注入 EmbeddedBrowserPanel。"
                />
              )}
            </div>
          </aside>
        </ErrorBoundary>
      ) : null}
    </div>
  );
}

/**
 * 双模式工作台主画布：根据当前激活模式切换 `ide` / `desktop` 布局。
 */
export function WorkbenchCanvas({
  activeMode,
  sidebarOpen = true,
  rightPanelOpen = false,
  onToggleRightPanel,
  onQuickAction: _onQuickAction,
  chatSlot,
  fileTreeSlot,
  searchSlot,
  editorSlot,
  terminalSlot,
  gitSlot,
  gitBranch,
  browserSlot,
  workflowSlot,
  reaSlot,
  leftTab,
  onLeftTabChange,
  centerTab,
  onCenterTabChange,
  rightTab,
  onRightTabChange,
  terminalOpen,
  onTerminalOpenChange,
  className,
}: WorkbenchCanvasProps) {
  return (
    <main
      data-ol-workbench="true"
      data-mode={activeMode}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--ol-paper)] text-[var(--ol-text)]",
        className,
      )}
    >
      {activeMode === "ide" ? (
        <IdeWorkbench
          sidebarOpen={sidebarOpen}
          rightPanelOpen={rightPanelOpen}
          onToggleRightPanel={onToggleRightPanel}
          chatSlot={chatSlot}
          fileTreeSlot={fileTreeSlot}
          searchSlot={searchSlot}
          editorSlot={editorSlot}
          terminalSlot={terminalSlot}
          gitSlot={gitSlot}
          gitBranch={gitBranch}
          browserSlot={browserSlot}
          workflowSlot={workflowSlot}
          reaSlot={reaSlot}
          leftTab={leftTab}
          onLeftTabChange={onLeftTabChange}
          centerTab={centerTab}
          onCenterTabChange={onCenterTabChange}
          rightTab={rightTab}
          onRightTabChange={onRightTabChange}
          terminalOpen={terminalOpen}
          onTerminalOpenChange={onTerminalOpenChange}
        />
      ) : (
        <DesktopWorkbench
          rightPanelOpen={rightPanelOpen}
          onToggleRightPanel={onToggleRightPanel}
          chatSlot={chatSlot}
          browserSlot={browserSlot}
        />
      )}
    </main>
  );
}

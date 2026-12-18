import { useState, type ReactNode } from "react";
import type { AppModeId } from "../../core/registry/contributions";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon, getIcon3dUrl } from "../../shared/icons";
import { Badge, Button, cn } from "../../shared/ui";
import { ReadingShowcase } from "./ReadingShowcase";

export interface WorkbenchCanvasProps {
  /** 当前激活的工作区模式 */
  activeMode: AppModeId;
  /** 右侧辅助/预览栏是否展开 */
  rightPanelOpen?: boolean;
  /** 切换右侧栏回调 */
  onToggleRightPanel?: () => void;
  /** 快捷动作回调（如打开设置或切换模式） */
  onQuickAction?: (actionId: string) => void;
  /** 微内核对话流插槽（未传入时回退展示 ReadingShowcase） */
  chatSlot?: ReactNode;
  /** 懒加载代码编辑器插槽 */
  editorSlot?: ReactNode;
  /** 懒加载集成终端插槽 */
  terminalSlot?: ReactNode;
  /** Git 与 Worktree 面板插槽 */
  gitSlot?: ReactNode;
  /** 内置原生子浏览器插槽 */
  browserSlot?: ReactNode;
  /** 声明式 Workflow 面板插槽 */
  workflowSlot?: ReactNode;
  /** 可选 REA 逆向取证面板插槽 */
  reaSlot?: ReactNode;
  /** 懒加载 Game 资产与 Three.js 舞台插槽 */
  gameSlot?: ReactNode;
  className?: string;
}

type IdeCenterTab = "chat" | "editor" | "split" | "git" | "workflow" | "rea";
type IdeRightTab = "browser" | "workflow" | "rea";

const IDE_TREE_ITEMS = [
  { name: "src-next/app/App.tsx", status: "M" },
  { name: "src-next/app/bootstrap.ts", status: "M" },
  { name: "src-next/core/gateway/client.ts", status: "M" },
  { name: "src-next/features/workbench/WorkbenchCanvas.tsx", status: "A" },
] as const;

const DESKTOP_QUICK_TASKS = [
  { title: "阅读排版验证", detail: "核验四色层级与 8 类信息卡片", badge: "V3" },
  { title: "时间分段侧栏", detail: "今天 / 昨天 / 本周 / 更早自动归类", badge: "Sync" },
  { title: "关闭隐藏协调", detail: "macOS 红绿灯拦截并隐藏至后台", badge: "IPC" },
] as const;

const IDE_CENTER_TABS: ReadonlyArray<{ id: IdeCenterTab; label: string }> = [
  { id: "chat", label: "对话" },
  { id: "editor", label: "代码编辑器" },
  { id: "split", label: "并排" },
  { id: "git", label: "Git" },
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
  rightPanelOpen,
  onToggleRightPanel,
  chatSlot,
  editorSlot,
  terminalSlot,
  gitSlot,
  browserSlot,
  workflowSlot,
  reaSlot,
}: Pick<
  WorkbenchCanvasProps,
  | "rightPanelOpen"
  | "onToggleRightPanel"
  | "chatSlot"
  | "editorSlot"
  | "terminalSlot"
  | "gitSlot"
  | "browserSlot"
  | "workflowSlot"
  | "reaSlot"
>) {
  const [centerTab, setCenterTab] = useState<IdeCenterTab>("chat");
  const [rightTab, setRightTab] = useState<IdeRightTab>("browser");
  const [terminalOpen, setTerminalOpen] = useState(false);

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
      case "git":
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
            {gitSlot ?? (
              <FallbackEmptyCard
                title="Git / Worktree 面板未挂载"
                detail="请通过 gitSlot 注入 GitPanel。"
              />
            )}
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
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {/* 左侧工作区文件树 */}
      <ErrorBoundary scope="workbench-aux">
        <section
          aria-label="工作区文件树"
          className="hidden w-52 min-w-0 shrink-0 flex-col border-r border-[var(--ol-line)] bg-[var(--ol-rail)]/60 md:flex"
        >
          <div className="flex h-9 items-center justify-between border-b border-[var(--ol-line)] px-3 text-[11.5px] font-semibold text-[var(--ol-muted)]">
            <span className="flex items-center gap-1.5">
              <SolarIcon name="files" size={14} />
              <span>工作区文件</span>
            </span>
            <Badge variant="default">src-next</Badge>
          </div>
          <ul className="flex flex-1 flex-col gap-0.5 p-2 text-[12px]">
            {IDE_TREE_ITEMS.map((item) => (
              <li key={item.name}>
                <button
                  type="button"
                  onClick={() => setCenterTab("editor")}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left text-[var(--ol-text)] hover:bg-[var(--ol-hover)]"
                >
                  <span className="truncate font-mono text-[11.5px]">{item.name}</span>
                  <span className="shrink-0 font-mono text-[10.5px] text-[var(--ol-cool)]">
                    {item.status}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </ErrorBoundary>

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
            onClick={() => setTerminalOpen((prev) => !prev)}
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
  );
}

function DesktopWorkbench({
  rightPanelOpen,
  onToggleRightPanel,
  onQuickAction,
  chatSlot,
  browserSlot,
}: Pick<
  WorkbenchCanvasProps,
  "rightPanelOpen" | "onToggleRightPanel" | "onQuickAction" | "chatSlot" | "browserSlot"
>) {
  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 顶部上下文摘要条与快捷任务卡片 */}
        <ErrorBoundary scope="workbench-aux">
          <div className="shrink-0 border-b border-[var(--ol-line)] bg-[var(--ol-paper)]/70 px-6 py-3">
            <div className="mx-auto flex max-w-[var(--ol-width)] flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--ol-muted)]">
                  <SolarIcon name="book" size={15} className="text-[var(--ol-cool)]" />
                  <span className="font-medium text-[var(--ol-ink)]">Desktop 静奢阅读工作台</span>
                  <span>·</span>
                  <span>宽适居中画布，聚焦长文理解与结构化决策</span>
                </div>
                <Badge variant="accent">Desktop Mode</Badge>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {DESKTOP_QUICK_TASKS.map((task) => (
                  <button
                    key={task.title}
                    type="button"
                    onClick={() => onQuickAction?.(task.title)}
                    className="flex cursor-pointer flex-col items-start rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2.5 text-left shadow-[var(--ol-highlight)] transition-colors hover:bg-[var(--ol-soft)]"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-[var(--ol-ink)]">
                        {task.title}
                      </span>
                      <Badge variant="default">{task.badge}</Badge>
                    </div>
                    <span className="mt-1 text-[11.5px] text-[var(--ol-muted)]">{task.detail}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </ErrorBoundary>

        {/* 宽适居中正文画布 */}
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

function GameWorkbench({
  chatSlot,
  gameSlot,
}: Pick<WorkbenchCanvasProps, "chatSlot" | "gameSlot">) {
  const sparkleUrl = getIcon3dUrl("sparkle");
  const compassUrl = getIcon3dUrl("compass");
  const rocketUrl = getIcon3dUrl("rocket");

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {/* 左侧：对话与导演控制台 */}
      <ErrorBoundary scope="workbench-main">
        <section
          aria-label="导演控制台"
          className="flex w-full max-w-md shrink-0 flex-col border-r border-[var(--ol-line)] bg-[var(--ol-paper)]"
        >
          <div className="flex h-10 items-center justify-between border-b border-[var(--ol-line)] px-4">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ol-ink)]">
              <SolarIcon name="bot" size={16} className="text-[var(--ol-cool)]" />
              <span>AI 导演控制台</span>
            </span>
            <Badge variant="accent">Scene Active</Badge>
          </div>
          {chatSlot ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{chatSlot}</div>
          ) : (
            <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4 text-[13px]">
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-3 shadow-[var(--ol-shadow)]">
                <div className="font-semibold text-[var(--ol-ink)]">剧情节拍 · 第一幕</div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ol-text)]">
                  实时调度场景光照、角色站位与资产加载管线，右侧舞台同步呈现交互状态。
                </p>
              </div>
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3 text-[12.5px] text-[var(--ol-muted)]">
                提示：可通过顶栏模式胶囊在 IDE / Desktop / Game 之间无缝切换。
              </div>
            </div>
          )}
        </section>
      </ErrorBoundary>

      {/* 右侧：懒加载 GameAssetsPanel 舞台 */}
      <ErrorBoundary scope="workbench-aux">
        <section
          aria-label="游戏场景预览舞台"
          className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-[var(--ol-rail)]/50"
        >
          {gameSlot ? (
            gameSlot
          ) : (
            <>
              <div className="flex h-10 items-center justify-between border-b border-[var(--ol-line)] px-4 text-[12px] text-[var(--ol-muted)]">
                <span>场景舞台 · 60 FPS · WebGL Ready</span>
                <span className="font-mono text-[11px] text-[var(--ol-cool)]">Assets: 3/3 Loaded</span>
              </div>

              <div className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
                <div className="grid w-full max-w-xl grid-cols-1 gap-4 sm:grid-cols-3">
                  {[
                    { label: "剧情演出引擎", meta: "Director Cue", icon: sparkleUrl },
                    { label: "世界坐标导航", meta: "Scene Graph", icon: compassUrl },
                    { label: "实时渲染管线", meta: "Asset Stream", icon: rocketUrl },
                  ].map((card) => (
                    <div
                      key={card.label}
                      className="flex flex-col items-center rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4 text-center shadow-[var(--ol-float)]"
                    >
                      <img
                        src={card.icon}
                        alt={card.label}
                        width={48}
                        height={48}
                        className="h-12 w-12 object-contain"
                      />
                      <div className="mt-3 text-[13px] font-semibold text-[var(--ol-ink)]">
                        {card.label}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--ol-muted)]">{card.meta}</div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      </ErrorBoundary>
    </div>
  );
}

/**
 * 三模式工作台主画布：根据当前激活模式切换 `ide` / `desktop` / `game` 布局。
 */
export function WorkbenchCanvas({
  activeMode,
  rightPanelOpen = false,
  onToggleRightPanel,
  onQuickAction,
  chatSlot,
  editorSlot,
  terminalSlot,
  gitSlot,
  browserSlot,
  workflowSlot,
  reaSlot,
  gameSlot,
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
          rightPanelOpen={rightPanelOpen}
          onToggleRightPanel={onToggleRightPanel}
          chatSlot={chatSlot}
          editorSlot={editorSlot}
          terminalSlot={terminalSlot}
          gitSlot={gitSlot}
          browserSlot={browserSlot}
          workflowSlot={workflowSlot}
          reaSlot={reaSlot}
        />
      ) : activeMode === "game" ? (
        <GameWorkbench chatSlot={chatSlot} gameSlot={gameSlot} />
      ) : (
        <DesktopWorkbench
          rightPanelOpen={rightPanelOpen}
          onToggleRightPanel={onToggleRightPanel}
          onQuickAction={onQuickAction}
          chatSlot={chatSlot}
          browserSlot={browserSlot}
        />
      )}
    </main>
  );
}

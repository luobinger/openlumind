import type { ReactNode } from "react";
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
  className?: string;
}

const IDE_TREE_ITEMS = [
  { name: "src-next/app/WindowFrame.tsx", status: "M" },
  { name: "src-next/app/windowLifecycle.ts", status: "M" },
  { name: "src-next/features/sidebar/Sidebar.tsx", status: "A" },
  { name: "src-next/features/workbench/WorkbenchCanvas.tsx", status: "A" },
] as const;

const DESKTOP_QUICK_TASKS = [
  { title: "阅读排版验证", detail: "核验四色层级与 8 类信息卡片", badge: "V3" },
  { title: "时间分段侧栏", detail: "今天 / 昨天 / 本周 / 更早自动归类", badge: "Sync" },
  { title: "关闭隐藏协调", detail: "macOS 红绿灯拦截并隐藏至后台", badge: "IPC" },
] as const;

function IdeWorkbench({
  rightPanelOpen,
  onToggleRightPanel,
  chatSlot,
}: Pick<WorkbenchCanvasProps, "rightPanelOpen" | "onToggleRightPanel" | "chatSlot">) {
  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {/* 工作区文件树与编辑器占位 */}
      <ErrorBoundary scope="workbench-aux">
        <section
          aria-label="工作区文件树"
          className="hidden w-56 shrink-0 flex-col border-r border-[var(--ol-line)] bg-[var(--ol-rail)]/60 md:flex"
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
              <li
                key={item.name}
                className="flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-[var(--ol-text)] hover:bg-[var(--ol-hover)]"
              >
                <span className="truncate font-mono text-[11.5px]">{item.name}</span>
                <span className="shrink-0 font-mono text-[10.5px] text-[var(--ol-cool)]">
                  {item.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </ErrorBoundary>

      {/* 中央对话与阅读区 + 底部终端占位 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <ErrorBoundary scope="workbench-main">
          {chatSlot ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{chatSlot}</div>
          ) : (
            <div className="flex-1 overflow-y-auto px-6">
              <ReadingShowcase />
            </div>
          )}
        </ErrorBoundary>

        <ErrorBoundary scope="workbench-aux">
          <section
            aria-label="集成终端占位"
            className="terminal-panel flex h-32 shrink-0 flex-col border-t border-[var(--ol-line)] bg-[var(--ol-rail)]/70"
          >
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
          </section>
        </ErrorBoundary>
      </div>

      {/* 右侧可折叠预览槽 */}
      {rightPanelOpen ? (
        <ErrorBoundary scope="workbench-aux">
          <aside
            aria-label="右侧实时预览槽"
            className="flex w-72 shrink-0 flex-col border-l border-[var(--ol-line)] bg-[var(--ol-rail)]/65"
          >
            <div className="desk-pane-head flex h-9 items-center justify-between border-b border-[var(--ol-line)] px-3 text-[12px] font-medium text-[var(--ol-ink)]">
              <span className="flex items-center gap-1.5">
                <SolarIcon name="monitor" size={14} />
                <span>实时预览</span>
              </span>
              <Button variant="ghost" size="sm" onClick={onToggleRightPanel} className="h-6 px-2 text-[11px]">
                收起
              </Button>
            </div>
            <div className="flex flex-1 flex-col gap-3 p-3 text-[12.5px] text-[var(--ol-text)]">
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-3 shadow-[var(--ol-shadow)]">
                <div className="font-semibold text-[var(--ol-ink)]">IDE 协同预览槽</div>
                <p className="mt-1 text-[12px] text-[var(--ol-muted)]">
                  用于承载代码 Diff、组件预览或网页沙盒视图，可随时由顶栏右上角按钮收起。
                </p>
              </div>
            </div>
          </aside>
        </ErrorBoundary>
      ) : null}
    </div>
  );
}

function DesktopWorkbench({
  onQuickAction,
  chatSlot,
}: Pick<WorkbenchCanvasProps, "onQuickAction" | "chatSlot">) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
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
  );
}

function GameWorkbench({ chatSlot }: Pick<WorkbenchCanvasProps, "chatSlot">) {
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

      {/* 右侧：游戏场景与资产预览舞台 */}
      <ErrorBoundary scope="workbench-aux">
        <section
          aria-label="游戏场景预览舞台"
          className="flex min-w-0 flex-1 flex-col bg-[var(--ol-rail)]/50"
        >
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
        />
      ) : activeMode === "game" ? (
        <GameWorkbench chatSlot={chatSlot} />
      ) : (
        <DesktopWorkbench onQuickAction={onQuickAction} chatSlot={chatSlot} />
      )}
    </main>
  );
}

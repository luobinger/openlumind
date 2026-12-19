/**
 * Agent 结构化问题卡（`features/chat/ui/AskUserDialog.tsx`）。
 *
 * 约束：
 * - 不预选、不自动提交；所有问题都拿到至少一个真实选择后「提交回答」才可用；
 * - 关闭（× / Esc / 点遮罩）与「取消」只回传取消，不伪造任何选项；
 * - 模型给的标题/问题/选项一律作为 React 文本节点渲染，不拼 HTML、不执行脚本；
 * - 长文本与窄屏靠内部滚动和断词保持可读，底部操作区始终可点。
 *
 * 依赖边界：features/chat -> features/chat 同域 + shared，本组件不直接接触工具队列或 IPC。
 */

import { useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  cn,
} from "../../../shared/ui";

export interface AskUserDialogOption {
  readonly label: string;
  readonly description?: string;
}

export interface AskUserDialogQuestion {
  readonly header: string;
  readonly question: string;
  readonly options: readonly AskUserDialogOption[];
  readonly multiSelect: boolean;
}

export interface AskUserDialogRequest {
  readonly id: string;
  readonly sessionId?: string | null;
  readonly questions: readonly AskUserDialogQuestion[];
}

export interface AskUserDialogProps {
  readonly request: AskUserDialogRequest | null;
  readonly pendingCount?: number;
  /** 仅当用户明确点击「提交回答」且每题已选择时调用，内容为按题目/选项顺序的实际标签。 */
  readonly onSubmit: (selections: readonly (readonly string[])[]) => void;
  /** 取消、关闭或按 Esc 时调用；绝不能当作已回答。 */
  readonly onCancel: (reason: string) => void;
}

export function AskUserDialog(props: AskUserDialogProps) {
  if (!props.request) return null;
  // key 绑定请求 id：更换问题卡时清空上一次的选择与 settled 标记，避免跨请求串答案。
  return <AskUserDialogSession key={props.request.id} {...props} request={props.request} />;
}

/** App 宿主接线只认队列控制器接口，不把队列内部细节或工具分发器带进 UI。 */
export interface AskUserDialogController {
  getQueue(): readonly AskUserDialogRequest[];
  subscribe(listener: () => void): () => void;
  resolve(id: string, selections: readonly (readonly string[])[]): boolean;
  cancel(id: string, reason: string): boolean;
}

export function AskUserDialogHost({ controller }: { readonly controller: AskUserDialogController }) {
  const queue = useSyncExternalStore(controller.subscribe, controller.getQueue, controller.getQueue);
  const current = queue[0] ?? null;
  if (!current) return null;
  return (
    <AskUserDialog
      request={current}
      pendingCount={queue.length}
      onSubmit={(selections) => { controller.resolve(current.id, selections); }}
      onCancel={(reason) => { controller.cancel(current.id, reason); }}
    />
  );
}

function AskUserDialogSession({
  request,
  pendingCount = 0,
  onSubmit,
  onCancel,
}: AskUserDialogProps & { readonly request: AskUserDialogRequest }) {
  const baseId = useId();
  const firstInputRef = useRef<HTMLInputElement | null>(null);
  const settledRef = useRef(false);
  const [selected, setSelected] = useState<number[][]>(() =>
    request.questions.map(() => []),
  );

  const answered = request.questions.every((_, index) => (selected[index]?.length ?? 0) > 0);

  const cancel = (reason: string) => {
    if (settledRef.current) return;
    settledRef.current = true;
    onCancel(reason);
  };

  const toggleOption = (questionIndex: number, optionIndex: number, multiSelect: boolean) => {
    setSelected((prev) => prev.map((current, index) => {
      if (index !== questionIndex) return current;
      if (!multiSelect) return [optionIndex];
      return current.includes(optionIndex)
        ? current.filter((item) => item !== optionIndex)
        : [...current, optionIndex].sort((a, b) => a - b);
    }));
  };

  const trapTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const root = event.currentTarget;
    const focusables = Array.from(
      root.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((element) => element.getClientRects().length > 0);
    if (focusables.length === 0) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const submit = () => {
    if (settledRef.current || !answered) return;
    const selections = request.questions.map((question, questionIndex) => {
      const picked = new Set(selected[questionIndex] ?? []);
      return question.options
        .map((option, optionIndex) => (picked.has(optionIndex) ? option.label : null))
        .filter((label): label is string => label !== null);
    });
    if (selections.some((labels) => labels.length === 0)) return;
    settledRef.current = true;
    onSubmit(selections);
  };

  return (
    <Dialog
      open
      modal={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) cancel("dialog_closed");
      }}
    >
      <DialogContent
        showOverlay={false}
        onInteractOutside={(event) => {
          // 非模态卡片不吞掉背景点击：用户仍可停止/切会话/切工作区，旧问题由宿主注销。
          event.preventDefault();
        }}
        onKeyDown={trapTab}
        className="flex max-h-[calc(100dvh-24px)] w-[min(680px,calc(100vw-24px))] max-w-none flex-col gap-0 overflow-hidden p-0"
        data-testid="ask-user-dialog"
        onOpenAutoFocus={(event) => {
          // 初始焦点放到第一题首个选项（不选中），键盘用户可直接操作。
          event.preventDefault();
          firstInputRef.current?.focus();
        }}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <DialogHeader className="min-w-0 flex-1 gap-1 border-b-0 p-0">
            <DialogTitle className="min-w-0 whitespace-pre-wrap break-words text-[15px] [overflow-wrap:anywhere]">
              需要你的回答
            </DialogTitle>
            <DialogDescription className="min-w-0 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed [overflow-wrap:anywhere]">
              Agent 提出了以下问题。你的选择只会回送当前会话的这次工具调用，不构成命令、权限或执行方案批准。
              {pendingCount > 1 ? `（当前还有 ${pendingCount - 1} 个问题等待回答）` : ""}
            </DialogDescription>
          </DialogHeader>
          <button
            type="button"
            data-testid="ask-user-close"
            aria-label="关闭问题卡（视为取消）"
            title="关闭（取消）"
            onClick={() => cancel("close")}
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[17px] leading-none text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ol-cool)]"
          >
            ×
          </button>
        </div>

        <div
          data-testid="ask-user-questions"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
        >
          <div className="flex min-w-0 flex-col gap-4">
            {request.questions.map((question, questionIndex) => {
              const headerId = `${baseId}-h-${questionIndex}`;
              const textId = `${baseId}-q-${questionIndex}`;
              const picked = selected[questionIndex] ?? [];
              return (
                <section
                  key={questionIndex}
                  data-testid={`ask-user-question-${questionIndex}`}
                  aria-labelledby={headerId}
                  className="min-w-0 rounded-[var(--ol-radius-md)] border border-[var(--ol-line)] bg-transparent p-3.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      id={headerId}
                      data-testid={`ask-user-header-${questionIndex}`}
                      className="min-w-0 whitespace-pre-wrap break-words rounded-full border border-[var(--ol-line)] bg-[var(--ol-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ol-muted)] [overflow-wrap:anywhere]"
                    >
                      {question.header}
                    </span>
                    {question.multiSelect ? (
                      <span className="shrink-0 text-[11px] text-[var(--ol-muted)]">可多选</span>
                    ) : null}
                  </div>
                  <p
                    id={textId}
                    data-testid={`ask-user-question-text-${questionIndex}`}
                    className="mt-2 min-w-0 whitespace-pre-wrap break-words text-[13.5px] font-medium leading-relaxed text-[var(--ol-ink)] [overflow-wrap:anywhere]"
                  >
                    {question.question}
                  </p>
                  <div
                    role={question.multiSelect ? "group" : "radiogroup"}
                    aria-labelledby={`${headerId} ${textId}`}
                    className="mt-3 flex min-w-0 flex-col gap-1.5"
                  >
                    {question.options.map((option, optionIndex) => {
                      const checked = picked.includes(optionIndex);
                      return (
                        <label
                          key={optionIndex}
                          data-testid={`ask-user-option-${questionIndex}-${optionIndex}`}
                          data-checked={checked ? "true" : "false"}
                          className={cn(
                            "flex min-w-0 cursor-pointer items-start gap-2.5 rounded-[8px] border px-3 py-2.5 transition-colors",
                            "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ol-cool)]",
                            checked
                              ? "border-[var(--accent-solid)] bg-[var(--ol-soft)]"
                              : "border-[var(--ol-line)] bg-[var(--ol-card)] hover:bg-[var(--ol-soft)]",
                          )}
                        >
                          <input
                            ref={questionIndex === 0 && optionIndex === 0 ? firstInputRef : undefined}
                            type={question.multiSelect ? "checkbox" : "radio"}
                            name={question.multiSelect ? undefined : `${baseId}-q-${questionIndex}`}
                            value={option.label}
                            checked={checked}
                            onChange={() => toggleOption(questionIndex, optionIndex, question.multiSelect)}
                            data-testid={`ask-user-input-${questionIndex}-${optionIndex}`}
                            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent-solid)]"
                          />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="min-w-0 whitespace-pre-wrap break-words text-[13px] font-medium leading-snug text-[var(--ol-ink)] [overflow-wrap:anywhere]">
                              {option.label}
                            </span>
                            {option.description ? (
                              <span className="min-w-0 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[var(--ol-muted)] [overflow-wrap:anywhere]">
                                {option.description}
                              </span>
                            ) : null}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <span className="text-[11.5px] text-[var(--ol-muted)]">关闭或取消不会产生答案</span>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="ask-user-cancel"
              onClick={() => cancel("cancel_button")}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="ask-user-submit"
              disabled={!answered}
              onClick={submit}
            >
              提交回答
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

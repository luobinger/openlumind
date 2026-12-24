import { useState } from "react";
import type { ChatToolCallState } from "../engine";
import { cn } from "../../../shared/ui";

interface PlanStepItem {
  readonly text: string;
  readonly done: boolean;
}

function parsePlanSteps(toolCall: ChatToolCallState): PlanStepItem[] {
  try {
    const raw = JSON.parse(toolCall.argumentsText || "{}") as Record<string, unknown>;
    const list = (raw.todos ?? raw.steps ?? raw.items ?? raw.plan) as unknown;
    if (Array.isArray(list)) {
      return list.map(item => {
        if (typeof item === "string") return { text: item, done: false };
        const rec = (item ?? {}) as Record<string, unknown>;
        const status = String(rec.status ?? rec.state ?? "");
        return {
          text: String(rec.content ?? rec.title ?? rec.task ?? rec.text ?? rec.name ?? ""),
          done: status === "completed" || status === "done" || rec.done === true,
        };
      }).filter(item => item.text.trim().length > 0);
    }
  } catch {
    // 非 JSON 时按行解析。
  }
  return String(toolCall.argumentsText || "")
    .split("\n")
    .map(line => line.replace(/^[-*\d.[\s xX✓✔]+/, "").trim())
    .filter(Boolean)
    .map(text => ({ text, done: /^\s*(?:[-*]\s*\[[xX✓]|✓|✔)/.test(text) }));
}

export function isPlanToolName(name: string): boolean {
  return /^(todo_write|update_plan|task_plan|plan_steps)$/i.test(name);
}

/** 对齐原版演示页的「任务计划 N/M 完成」折叠步骤卡。 */
export function TodoPlanCard({ toolCall }: { readonly toolCall: ChatToolCallState }) {
  const [open, setOpen] = useState(true);
  const steps = parsePlanSteps(toolCall);
  const doneCount = steps.filter(item => item.done).length;
  return (
    <div
      className="ol-todo-plan"
      data-ol-tool-card={toolCall.status === "completed" ? "executed" : toolCall.status}
      data-ol-plan-card="true"
    >
      <button
        type="button"
        className="ol-todo-plan__head"
        aria-expanded={open}
        onClick={() => setOpen(prev => !prev)}
      >
        <span className="ol-todo-plan__title">任务计划</span>
        <span className="ol-todo-plan__count">{doneCount}/{steps.length} 完成</span>
        <span className={cn("ol-todo-plan__chev", open && "is-open")} aria-hidden="true">›</span>
      </button>
      {open && steps.length > 0 && (
        <ul className="ol-todo-plan__list">
          {steps.map((step, idx) => (
            <li key={`${idx}-${step.text}`} className={cn("ol-todo-plan__item", step.done && "is-done")}>
              <span className={cn("ol-todo-plan__box", step.done && "is-done")} aria-hidden="true">
                {step.done ? "✓" : ""}
              </span>
              <span className="ol-todo-plan__text">{step.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

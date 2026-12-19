import { ListChecks, MessageCircle, Route } from "lucide-react";
import { CHAT_EXECUTION_OPTIONS, type ChatExecutionMode } from "../engine";

const icons = { ask: MessageCircle, agent: Route, plan: ListChecks };

export function ExecutionModeLabel({ mode, size = 13 }: { mode: ChatExecutionMode; size?: number }) {
  const Icon = icons[mode];
  return (
    <>
      <Icon size={size} strokeWidth={1.65} aria-hidden="true" />
      <span>{CHAT_EXECUTION_OPTIONS.find(option => option.id === mode)?.label}</span>
    </>
  );
}

interface ExecutionModeOptionsProps {
  execution: ChatExecutionMode;
  disabled: boolean;
  onSelect: (mode: ChatExecutionMode) => void;
}

// 只提供选项。弹层开关、键盘和焦点仍由输入框管理。
export function ExecutionModeOptions({ execution, disabled, onSelect }: ExecutionModeOptionsProps) {
  return CHAT_EXECUTION_OPTIONS.map(option => (
    <button
      key={option.id}
      type="button"
      role="menuitemradio"
      className={execution === option.id ? "wb-execution-option mode-menu__item is-active" : "wb-execution-option mode-menu__item"}
      data-execution-mode={option.id}
      aria-pressed={execution === option.id}
      aria-checked={execution === option.id}
      disabled={disabled}
      onClick={() => onSelect(option.id)}
    >
      <ExecutionModeLabel mode={option.id} size={16} />
    </button>
  ));
}

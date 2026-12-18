import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "./cn";

export interface SliderProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** 可选读数展示（如 `16px`、`42em`） */
  valueText?: string;
  ref?: Ref<HTMLInputElement>;
}

/**
 * 设置页阅读排版（字号 / 宽度 / 行距 / 段距）滑块原语。
 */
export function Slider({
  className,
  valueText,
  ref,
  ...props
}: SliderProps) {
  return (
    <div className="inline-flex items-center gap-2.5 min-w-0">
      <input
        ref={ref}
        type="range"
        className={cn(
          "h-1.5 w-32 cursor-pointer appearance-none rounded-full",
          "bg-[color-mix(in_srgb,var(--ol-ink)_16%,transparent)]",
          "accent-[var(--accent-solid)]",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ol-cool)]",
          "disabled:cursor-not-allowed disabled:opacity-45",
          className,
        )}
        {...props}
      />
      {valueText !== undefined ? (
        <output className="min-w-[44px] text-right text-xs font-medium tabular-nums text-[var(--text-muted)]">
          {valueText}
        </output>
      ) : null}
    </div>
  );
}

import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight whitespace-nowrap",
  {
    variants: {
      variant: {
        default:
          "border-[var(--border-subtle)] bg-[var(--surface-soft)] text-[var(--text-secondary)]",
        accent:
          "border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--ol-cool)]",
        warm:
          "border-[color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[var(--ol-warm-bg)] text-[var(--ol-warm)]",
        success:
          "border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] text-[var(--ol-success)]",
        warning:
          "border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] text-[var(--ol-warning)]",
        danger:
          "border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] text-[var(--ol-danger)]",
        muted:
          "border-transparent bg-[color-mix(in_srgb,var(--ol-muted)_14%,transparent)] text-[var(--text-muted)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

/**
 * 状态胶囊原语，全部语义色仅消费 CSS 变量。
 */
export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ComponentPropsWithoutRef, Ref } from "react";
import { cn } from "./cn";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export interface TooltipContentProps
  extends ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> {
  ref?: Ref<HTMLDivElement>;
}

export function TooltipContent({
  className,
  sideOffset = 6,
  ref,
  ...props
}: TooltipContentProps) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          "z-50 overflow-hidden rounded-[var(--ol-radius)] px-2.5 py-1.5 text-xs",
          "border border-[var(--border-subtle)] bg-[var(--surface-glass)] text-[var(--text-primary)]",
          "shadow-[var(--ol-highlight),var(--ol-float)] backdrop-blur-md",
          "select-none",
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}

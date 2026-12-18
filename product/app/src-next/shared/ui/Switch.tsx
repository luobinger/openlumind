import * as SwitchPrimitive from "@radix-ui/react-switch";
import type { ComponentPropsWithoutRef, Ref } from "react";
import { cn } from "./cn";

export interface SwitchProps
  extends ComponentPropsWithoutRef<typeof SwitchPrimitive.Root> {
  ref?: Ref<HTMLButtonElement>;
}

/**
 * 基于 Radix Switch 的语义化开关原语。
 */
export function Switch({ className, ref, ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      ref={ref}
      className={cn(
        "peer inline-flex h-[22px] w-9 shrink-0 cursor-pointer items-center rounded-full border-0 p-0.5",
        "bg-[color-mix(in_srgb,var(--ol-ink)_34%,var(--ol-card))] shadow-[var(--ol-inset)]",
        "transition-colors duration-150",
        "data-[state=checked]:bg-[var(--accent-solid)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ol-cool)]",
        "disabled:cursor-not-allowed disabled:opacity-45",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block h-[18px] w-[18px] rounded-full",
          "bg-[var(--ol-card)] shadow-[var(--ol-shadow)]",
          "transition-transform duration-150",
          "data-[state=unchecked]:translate-x-0",
          "data-[state=checked]:translate-x-3.5 data-[state=checked]:bg-[var(--accent-on)]",
        )}
      />
    </SwitchPrimitive.Root>
  );
}

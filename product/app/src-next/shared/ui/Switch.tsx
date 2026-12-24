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
        "peer inline-flex h-[21px] w-[35px] shrink-0 cursor-pointer items-center rounded-full border-0 p-[2px]",
        "bg-[color-mix(in_srgb,var(--ol-ink)_28%,transparent)]",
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
          "pointer-events-none block h-[17px] w-[17px] rounded-full",
          "bg-[var(--ol-card)] shadow-[var(--ol-shadow)]",
          "transition-transform duration-150",
          "data-[state=unchecked]:translate-x-0",
          "data-[state=checked]:bg-[var(--accent-on)] ol-switch-thumb",
        )}
      />
    </SwitchPrimitive.Root>
  );
}

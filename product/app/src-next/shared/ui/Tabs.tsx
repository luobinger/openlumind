import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { ComponentPropsWithoutRef, Ref } from "react";
import { cn } from "./cn";

export const Tabs = TabsPrimitive.Root;

export interface TabsListProps
  extends ComponentPropsWithoutRef<typeof TabsPrimitive.List> {
  ref?: Ref<HTMLDivElement>;
}

export function TabsList({ className, ref, ...props }: TabsListProps) {
  return (
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-[9px] p-[3px]",
        "bg-[color-mix(in_srgb,var(--ol-ink)_5%,transparent)]",
        "shadow-[inset_0_0_0_1px_var(--ol-line)]",
        className,
      )}
      {...props}
    />
  );
}

export interface TabsTriggerProps
  extends ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> {
  ref?: Ref<HTMLButtonElement>;
}

export function TabsTrigger({ className, ref, ...props }: TabsTriggerProps) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        "inline-flex h-[26px] items-center justify-center rounded-[6px] px-2.5 text-xs font-medium",
        "text-[var(--text-muted)] transition-[background-color,color,box-shadow] duration-150",
        "cursor-pointer select-none whitespace-nowrap",
        "hover:bg-[var(--ol-hover,var(--surface-soft))] hover:text-[var(--text-primary)]",
        "data-[state=active]:bg-[var(--surface-card)] data-[state=active]:text-[var(--text-primary)]",
        "data-[state=active]:font-semibold data-[state=active]:shadow-[var(--ol-shadow),inset_0_0_0_1px_var(--ol-line)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ol-cool)]",
        "disabled:pointer-events-none disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}

export interface TabsContentProps
  extends ComponentPropsWithoutRef<typeof TabsPrimitive.Content> {
  ref?: Ref<HTMLDivElement>;
}

export function TabsContent({ className, ref, ...props }: TabsContentProps) {
  return (
    <TabsPrimitive.Content
      ref={ref}
      className={cn(
        "mt-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ol-cool)]",
        className,
      )}
      {...props}
    />
  );
}

import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "./cn";

export const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium",
    "rounded-[var(--ol-radius)] transition-[background-color,color,border-color,box-shadow,filter,transform]",
    "duration-150 select-none cursor-pointer",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ol-cool)]",
    "disabled:pointer-events-none disabled:opacity-45",
    "active:translate-y-px",
  ].join(" "),
  {
    variants: {
      variant: {
        primary: [
          "bg-[var(--accent-solid)] text-[var(--accent-on)] border border-transparent",
          "shadow-[var(--ol-highlight),var(--ol-shadow)]",
          "hover:brightness-105 active:shadow-[var(--ol-inset)]",
        ].join(" "),
        secondary: [
          "bg-[var(--surface-card)] text-[var(--text-primary)] border border-[var(--border-subtle)]",
          "shadow-[var(--ol-highlight),var(--ol-shadow)]",
          "hover:bg-[var(--surface-soft)] active:shadow-[var(--ol-inset)]",
        ].join(" "),
        ghost: [
          "bg-transparent text-[var(--text-secondary)] border border-transparent",
          "hover:bg-[var(--ol-hover,var(--surface-soft))] hover:text-[var(--text-primary)]",
          "active:shadow-[var(--ol-inset)]",
        ].join(" "),
        danger: [
          "bg-[var(--ol-danger)] text-[var(--ol-danger-on)] border border-transparent",
          "shadow-[var(--ol-shadow)]",
          "hover:brightness-105 active:shadow-[var(--ol-inset)]",
        ].join(" "),
        icon: [
          "bg-transparent text-[var(--text-muted)] border border-transparent p-0",
          "hover:bg-[var(--ol-hover,var(--surface-soft))] hover:text-[var(--text-primary)]",
          "active:shadow-[var(--ol-inset)]",
        ].join(" "),
      },
      size: {
        sm: "h-7 px-2.5 text-xs",
        md: "h-8 px-3 text-[13px]",
        lg: "h-9 px-4 text-sm",
      },
    },
    compoundVariants: [
      { variant: "icon", size: "sm", class: "w-7 h-7 px-0" },
      { variant: "icon", size: "md", class: "w-8 h-8 px-0" },
      { variant: "icon", size: "lg", class: "w-9 h-9 px-0" },
    ],
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * 基础按钮原语，全部颜色仅消费语义 CSS Token。
 */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = "button",
  ref,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={ref}
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

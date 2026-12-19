import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentPropsWithoutRef, HTMLAttributes, Ref } from "react";
import { cn } from "./cn";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;

export interface DialogOverlayProps
  extends ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay> {
  ref?: Ref<HTMLDivElement>;
}

export function DialogOverlay({ className, ref, ...props }: DialogOverlayProps) {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      className={cn(
        "fixed inset-0 z-50 bg-[rgb(var(--ol-rgb)/0.38)] backdrop-blur-[2px]",
        className,
      )}
      {...props}
    />
  );
}

export interface DialogContentProps
  extends ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  ref?: Ref<HTMLDivElement>;
  /** 默认 true 渲染遮罩；非模态问题卡可关闭遮罩以保留背景交互。 */
  showOverlay?: boolean;
  /**
   * 默认 true：普通对话框在视口中固定居中。
   * 传 false 时不再附加 left-1/2/top-1/2/-translate-* 居中类，由调用方独占定位
   * （输入栏模型快捷菜单用锚点实测坐标定位）。事故形状：快捷菜单同时带
   * left-1/2/top-1/2/-translate-50% 与内联 left/bottom，390px 宽时被再次平移半宽
   * 后菜单左缘落到视口外（x=-104），宽屏则与输入区脱离。
   */
  centered?: boolean;
}

export function DialogContent({
  className,
  children,
  ref,
  centered = true,
  showOverlay = true,
  ...props
}: DialogContentProps) {
  return (
    <DialogPortal>
      {showOverlay ? <DialogOverlay /> : null}
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          "fixed z-50",
          centered && "left-1/2 top-1/2 w-[min(520px,92vw)] -translate-x-1/2 -translate-y-1/2",
          "rounded-[var(--ol-panel-radius)] border border-[var(--border-subtle)]",
          "bg-[var(--surface-card)] p-5 text-[var(--text-primary)]",
          "shadow-[var(--ol-highlight),var(--ol-overlay)]",
          "focus-visible:outline-none",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

export function DialogHeader({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col gap-1.5 pb-3 border-b border-[var(--border-subtle)]", className)}
      {...props}
    />
  );
}

export function DialogFooter({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex items-center justify-end gap-2 pt-4", className)}
      {...props}
    />
  );
}

export interface DialogTitleProps
  extends ComponentPropsWithoutRef<typeof DialogPrimitive.Title> {
  ref?: Ref<HTMLHeadingElement>;
}

export function DialogTitle({ className, ref, ...props }: DialogTitleProps) {
  return (
    <DialogPrimitive.Title
      ref={ref}
      className={cn("m-0 text-base font-semibold text-[var(--text-primary)]", className)}
      {...props}
    />
  );
}

export interface DialogDescriptionProps
  extends ComponentPropsWithoutRef<typeof DialogPrimitive.Description> {
  ref?: Ref<HTMLParagraphElement>;
}

export function DialogDescription({
  className,
  ref,
  ...props
}: DialogDescriptionProps) {
  return (
    <DialogPrimitive.Description
      ref={ref}
      className={cn("m-0 text-[13px] text-[var(--text-muted)]", className)}
      {...props}
    />
  );
}

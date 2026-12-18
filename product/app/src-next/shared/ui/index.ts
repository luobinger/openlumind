/**
 * shared/ui 薄聚合导出入口。
 * 依赖边界：仅导出无业务耦合的 Radix / CVA 基础 UI 原语，全部消费语义 CSS 变量。
 */

export { cn } from "./cn";
export { Button, buttonVariants, type ButtonProps } from "./Button";
export { Switch, type SwitchProps } from "./Switch";
export {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  type TabsListProps,
  type TabsTriggerProps,
  type TabsContentProps,
} from "./Tabs";
export {
  TooltipProvider,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  type TooltipContentProps,
} from "./Tooltip";
export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogClose,
  DialogOverlay,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  type DialogOverlayProps,
  type DialogContentProps,
  type DialogTitleProps,
  type DialogDescriptionProps,
} from "./Dialog";
export { Separator, type SeparatorProps } from "./Separator";
export { Badge, badgeVariants, type BadgeProps } from "./Badge";
export { Slider, type SliderProps } from "./Slider";

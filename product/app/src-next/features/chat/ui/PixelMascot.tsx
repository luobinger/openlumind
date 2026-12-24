import { cn } from "../../../shared/ui";

export interface PixelMascotProps {
  /** `floating`: empty state bottom-left above composer; `docked`: active chat top-right above composer */
  variant?: "floating" | "docked";
  className?: string;
}

/** 原版问候语左侧的像素小助手（红帽 + 蓝白叠层身体），颜色走 CSS 语义类。 */
export function PixelMascot({ variant = "floating", className }: PixelMascotProps) {
  return (
    <svg
      className={cn(
        "wb-mascot ol-pixel-mascot",
        variant === "docked" ? "wb-mascot--docked" : "wb-mascot--floating",
        className,
      )}
      aria-hidden="true"
      width={variant === "docked" ? 32 : 40}
      height={variant === "docked" ? 32 : 36}
      viewBox="0 0 16 14"
      shapeRendering="crispEdges"
    >
      <path className="pm-red" d="M6 0h4v1H6zM4 1h8v2H4zM3 3h10v1H3z" />
      <path className="pm-light" d="M5 4h6v2H5zM2 8h2v2H2zM12 8h2v2h-2z" />
      <path className="pm-blue" d="M4 6h8v2h2v3H2V8h2z" />
      <path className="pm-deep" d="M3 11h10v1H3zM2 12h3v1H2zM11 12h3v1h-3z" />
      <path className="pm-face" d="M6 6h1v2H6zM9 6h1v2H9z" />
    </svg>
  );
}

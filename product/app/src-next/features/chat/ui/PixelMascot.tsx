import { cn } from "../../../shared/ui";

export interface PixelMascotProps {
  /** `floating`: empty state bottom-left above composer; `docked`: active chat top-right above composer */
  variant?: "floating" | "docked";
  className?: string;
}

/**
 * Pixel robot mascot reusing existing `.wb-mascot` semantic color classes from `ide.css`
 * (zero hardcoded hex values in this component).
 */
export function PixelMascot({ variant = "floating", className }: PixelMascotProps) {
  return (
    <svg
      className={cn(
        "wb-mascot",
        variant === "docked" ? "wb-mascot--docked" : "wb-mascot--floating",
        className,
      )}
      aria-hidden="true"
      width={variant === "docked" ? 32 : 36}
      height={variant === "docked" ? 35 : 39}
      viewBox="0 0 12 13"
      shapeRendering="crispEdges"
    >
      <path className="hat" d="M3 0h6v3H3zM2 3h8v1H2z" />
      <path className="red" d="M3 2h2v1H3z" />
      <path className="gold" d="M5 2h2v1H5z" />
      <path className="green" d="M7 2h2v1H7z" />
      <path className="body" d="M2 4h8v1h1v2h1v2h-1v1H1V9H0V7h1V5h1z" />
      <path className="shade" d="M10 6h1v4h-1zM2 10h8v1H2zM2 11h2v2H2zM8 11h2v2H8z" />
      <path className="eyes" d="M3 6h1v2H3zM8 6h1v2H8z" />
    </svg>
  );
}

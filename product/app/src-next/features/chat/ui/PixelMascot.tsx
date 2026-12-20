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
      {/* Original pixel companion: the open ring and light bar echo the app mark. */}
      <path className="beacon" d="M5 0h2v2H5z" />
      <path className="shade" d="M5 2h2v2H5zM2 9h8v3H8v1H7v-2H5v2H3v-1H2z" />
      <path className="body" d="M2 3h8v1h1v2h1v3h-2v1H2V9H0V6h1V4h1z" />
      <path className="visor" d="M2 5h8v4H2z" />
      <path className="light" fillRule="evenodd" d="M3 5h4v4H3zM4 6v2h2V6zM8 5h1v4H8z" />
    </svg>
  );
}

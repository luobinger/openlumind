import type { SVGProps } from "react";
import {
  SOLAR_ICON_MAPPING,
  SOLAR_SHAPES,
  type SolarIconName,
  type SolarSemanticName,
  type SolarShapeName,
} from "./solarPaths";

export interface SolarIconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  /** 语义图标名（如 `search`、`sidebar-right`）或原始 Solar shape 名 */
  name: SolarIconName;
  /** 图标宽高像素值（默认 16） */
  size?: number | string;
  /** 可选无障碍标题；缺省时自动标记为 aria-hidden */
  title?: string;
}

function resolveShape(name: SolarIconName): SolarShapeName {
  if (name in SOLAR_ICON_MAPPING) {
    return SOLAR_ICON_MAPPING[name as SolarSemanticName];
  }
  return name as SolarShapeName;
}

/**
 * Solar by 480 Design (CC BY 4.0)，适配 JSX。
 * 保留 `sidebar-right*` 自动水平镜像语义。
 */
export function SolarIcon({
  name,
  size = 16,
  title,
  className,
  ...rest
}: SolarIconProps) {
  const shape = resolveShape(name);
  const content = SOLAR_SHAPES[shape];
  const isMirrored = String(name).startsWith("sidebar-right");
  const mergedClass = className ? `ol-solar-icon ${className}` : "ol-solar-icon";

  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="none"
      className={mergedClass}
      data-solar={shape}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {isMirrored ? <g transform="translate(24 0) scale(-1 1)">{content}</g> : content}
    </svg>
  );
}

export { SOLAR_ICON_MAPPING, SOLAR_SHAPES };
export type { SolarIconName, SolarSemanticName, SolarShapeName };

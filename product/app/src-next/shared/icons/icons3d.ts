/**
 * 30 枚 3D WebP 图标强类型清单与 Vite 静态资产 URL 解析。
 * 源文件直接引用 `product/release/frontend/ui/icons3d/*.webp`，不重复复制二进制图片。
 */

export const ICON3D_NAMES = [
  "battery",
  "bell",
  "book",
  "bulb",
  "calendar",
  "chart",
  "check",
  "clock",
  "cloud",
  "code",
  "compass",
  "danger",
  "database",
  "doc",
  "gear",
  "globe",
  "info",
  "lock",
  "microchip",
  "rain",
  "rocket",
  "search",
  "shield",
  "sparkle",
  "sun",
  "target",
  "thermometer",
  "trophy",
  "warning",
  "wrench",
] as const;

export type Icon3dName = (typeof ICON3D_NAMES)[number];

const rawIconModules = import.meta.glob<string>(
  "../../../../release/frontend/ui/icons3d/*.webp",
  { eager: true, import: "default" },
);

const urlMap = new Map<Icon3dName, string>();
for (const [assetPath, resolvedUrl] of Object.entries(rawIconModules)) {
  const fileName = assetPath.split("/").pop();
  if (!fileName || !fileName.endsWith(".webp")) continue;
  const stem = fileName.slice(0, -5) as Icon3dName;
  if ((ICON3D_NAMES as readonly string[]).includes(stem)) {
    urlMap.set(stem, resolvedUrl);
  }
}

export const ICON3D_URLS: Readonly<Record<Icon3dName, string>> = Object.fromEntries(
  ICON3D_NAMES.map((name) => [name, urlMap.get(name) ?? ""]),
) as Record<Icon3dName, string>;

/**
 * 获取指定 3D WebP 图标的打包后静态资源 URL。
 */
export function getIcon3dUrl(name: Icon3dName): string {
  const url = ICON3D_URLS[name];
  if (!url) {
    throw new Error(`3D icon asset not resolved: ${name}`);
  }
  return url;
}

/**
 * 判断字符串是否为合法的 3D 图标名称。
 */
export function hasIcon3d(name: string): name is Icon3dName {
  return (ICON3D_NAMES as readonly string[]).includes(name);
}

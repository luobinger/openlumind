export function paneSizes(width: number, height: number, sidebar: boolean, assistant: boolean, preview: boolean) {
  const minimumCenter = 280;
  const reservedRight = preview ? (width >= 1280 ? 384 : 320) : assistant ? 320 : 0;
  const leftMax = Math.max(185, Math.min(460, Math.floor(width * 0.3), width - minimumCenter - reservedRight));
  const left = (preferred: number) => Math.min(preferred, leftMax);
  const rightMax = (preferredLeft: number) => Math.max(320, Math.min(
    800, Math.floor(width * 0.52), width - minimumCenter - (sidebar ? left(preferredLeft) : 0),
  ));
  const terminalMax = Math.max(320, width - (sidebar ? 288 : 0) - 350);
  const bottomMax = Math.max(120, Math.floor(height * 0.6));
  return { leftMax, left, rightMax, terminalMax, bottomMax };
}

export interface ScreenshotDimensions {
  readonly width: number;
  readonly height: number;
}

export interface ScreenshotDiffSummary {
  readonly similarity: number;
  readonly exact_ratio: number;
  readonly width: number;
  readonly height: number;
  readonly candidate_width: number;
  readonly candidate_height: number;
  readonly worst_regions?: readonly {
    readonly x?: number;
    readonly y?: number;
    readonly w?: number;
    readonly h?: number;
    readonly similarity?: number;
  }[];
  readonly verdict?: string;
}

export interface ScreenshotComparison {
  readonly equal: boolean;
  readonly diff?: string;
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const MAX_PNG_DIMENSION = 0x7fffffff;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

function isBase64Code(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 47
  );
}

function normalizeBase64Payload(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  let payload = trimmed;
  if (trimmed.startsWith("data:")) {
    const marker = trimmed.indexOf(";base64,");
    if (marker < 0) return null;
    payload = trimmed.slice(marker + 8);
  } else if (trimmed.includes(";base64,")) {
    return null;
  }
  const compact = payload.replace(/\s+/g, "");
  if (!compact || compact.length % 4 === 1) return null;
  let padding = 0;
  for (let index = 0; index < compact.length; index += 1) {
    const code = compact.charCodeAt(index);
    if (code === 61) {
      padding += 1;
      if (padding > 2) return null;
      continue;
    }
    if (padding > 0 || !isBase64Code(code)) return null;
  }
  if (padding > 0 && compact.length % 4 !== 0) return null;
  return compact;
}

function decodeBase64Prefix(compact: string, byteCount: number): Uint8Array | null {
  const needed = Math.ceil(byteCount / 3) * 4;
  if (compact.length < needed) return null;
  const out = new Uint8Array(byteCount);
  let write = 0;
  for (let index = 0; index < needed && write < byteCount; index += 4) {
    const values = [0, 1, 2, 3].map((offset) => {
      const char = compact[index + offset] ?? "";
      return char === "=" ? 0 : BASE64_ALPHABET.indexOf(char);
    });
    if (values.some((entry) => entry < 0)) return null;
    const packed =
      (values[0]! << 18) |
      (values[1]! << 12) |
      (values[2]! << 6) |
      values[3]!;
    const bytes = [(packed >> 16) & 0xff, (packed >> 8) & 0xff, packed & 0xff];
    for (const byte of bytes) {
      if (write < byteCount) out[write++] = byte;
    }
  }
  return out;
}

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) {
    crc ^= bytes[index]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isValidDimension(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= MAX_PNG_DIMENSION;
}

/** 只读并校验 PNG 签名、IHDR 与 CRC，避免尺寸字段被伪造或截断。 */
export function parsePngDimensions(snapshot: unknown): ScreenshotDimensions | null {
  if (typeof snapshot !== "string") return null;
  const compact = normalizeBase64Payload(snapshot);
  if (!compact) return null;
  const header = decodeBase64Prefix(compact, 33);
  if (!header) return null;
  if (PNG_SIGNATURE.some((byte, index) => header[index] !== byte)) return null;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (view.getUint32(8, false) !== 13) return null;
  if (String.fromCharCode(...header.slice(12, 16)) !== "IHDR") return null;
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (!isValidDimension(width) || !isValidDimension(height)) return null;

  const bitDepth = header[24]!;
  const colorType = header[25]!;
  const allowedDepths: Readonly<Record<number, readonly number[]>> = {
    0: [1, 2, 4, 8, 16],
    2: [8, 16],
    3: [1, 2, 4, 8],
    4: [8, 16],
    6: [8, 16],
  };
  if (!allowedDepths[colorType]?.includes(bitDepth)) return null;
  if (header[26] !== 0 || header[27] !== 0) return null;
  if (header[28] !== 0 && header[28] !== 1) return null;
  if (crc32(header, 12, 29) !== view.getUint32(29, false)) return null;
  return { width, height };
}

function assertDimension(value: unknown, label: string): asserts value is number {
  if (typeof value !== "number" || !isValidDimension(value)) {
    throw new Error(`${label}必须是 1–${MAX_PNG_DIMENSION} 的正整数。`);
  }
}

function assertScreenshotDiffSummary(diff: ScreenshotDiffSummary): void {
  if (!diff || typeof diff !== "object" || Array.isArray(diff)) {
    throw new Error("截图比较服务返回了无效结果。");
  }
  if (
    !Number.isFinite(diff.similarity) ||
    diff.similarity < 0 ||
    diff.similarity > 100
  ) {
    throw new Error("截图比较服务返回了无效的 similarity。");
  }
  if (
    !Number.isFinite(diff.exact_ratio) ||
    diff.exact_ratio < 0 ||
    diff.exact_ratio > 100
  ) {
    throw new Error("截图比较服务返回了无效的 exact_ratio。");
  }
  assertDimension(diff.width, "截图比较结果 width ");
  assertDimension(diff.height, "截图比较结果 height ");
  assertDimension(diff.candidate_width, "截图比较结果 candidate_width ");
  assertDimension(diff.candidate_height, "截图比较结果 candidate_height ");
  if (diff.worst_regions !== undefined && !Array.isArray(diff.worst_regions)) {
    throw new Error("截图比较服务返回了无效的 worst_regions。");
  }
  if (diff.verdict !== undefined && typeof diff.verdict !== "string") {
    throw new Error("截图比较服务返回了无效的 verdict。");
  }
}

/**
 * 校验 ui_diff 回报的四项尺寸与 PNG 头一致。
 * ui_diff 会缩放候选图，因此不能让错配尺寸或缩放后的结果冒充通过。
 */
export function assertScreenshotDiffDimensions(
  diff: ScreenshotDiffSummary,
  expected: ScreenshotDimensions,
  candidate: ScreenshotDimensions,
): void {
  assertScreenshotDiffSummary(diff);
  assertDimension(expected.width, "基准截图 width ");
  assertDimension(expected.height, "基准截图 height ");
  assertDimension(candidate.width, "当前截图 width ");
  assertDimension(candidate.height, "当前截图 height ");
  const expectedMatches =
    diff.width === expected.width && diff.height === expected.height;
  const candidateMatches =
    diff.candidate_width === candidate.width &&
    diff.candidate_height === candidate.height;
  if (!expectedMatches || !candidateMatches) {
    throw new Error(
      `截图比较服务返回的尺寸与 PNG 不一致：` +
        `基准 ${expected.width}×${expected.height}（服务 ${diff.width}×${diff.height}），` +
        `当前 ${candidate.width}×${candidate.height}` +
        `（服务 ${diff.candidate_width}×${diff.candidate_height}）。`,
    );
  }
}

function formatRegion(region: unknown): string {
  const value =
    region && typeof region === "object"
      ? (region as Record<string, unknown>)
      : {};
  const numberOr = (key: string, fallback: string): string => {
    const entry = value[key];
    return typeof entry === "number" && Number.isFinite(entry)
      ? String(entry)
      : fallback;
  };
  const similarity =
    typeof value.similarity === "number" && Number.isFinite(value.similarity)
      ? ` ${value.similarity.toFixed(1)}%`
      : "";
  return `(${numberOr("x", "?")},${numberOr("y", "?")} ` +
    `${numberOr("w", "?")}×${numberOr("h", "?")}${similarity})`;
}

export function evaluateScreenshotDiff(
  diff: ScreenshotDiffSummary,
  threshold: number,
): ScreenshotComparison {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error("assert_screenshot.threshold 必须在 0–1 之间。");
  }
  assertScreenshotDiffSummary(diff);
  // threshold 对应逐像素差异比例；similarity 是感知相似度，只作为辅助信息。
  const differenceRatio = 1 - diff.exact_ratio / 100;
  const actualPct = (differenceRatio * 100).toFixed(2);
  const thresholdPct = (threshold * 100).toFixed(2);
  const metrics =
    `感知相似度 ${diff.similarity.toFixed(2)}%，` +
    `完全一致像素 ${diff.exact_ratio.toFixed(2)}%`;
  if (differenceRatio <= threshold + 1e-9) {
    return {
      equal: true,
      diff: `像素差异 ${actualPct}% <= 阈值 ${thresholdPct}%（${metrics}）`,
    };
  }
  const regions = (diff.worst_regions ?? [])
    .slice(0, 3)
    .map(formatRegion)
    .join("、");
  return {
    equal: false,
    diff:
      `像素差异 ${actualPct}% 超过阈值 ${thresholdPct}%（${metrics}）` +
      `${diff.verdict ? `；${diff.verdict}` : ""}` +
      `${regions ? `；最差区域：${regions}` : ""}`,
  };
}

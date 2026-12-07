/**
 * `test_flow` 图像解码、Canvas 逐像素比对与 GIF 录制编码工具。
 *
 * 浏览器 / WKWebView 优先走 `<canvas>` 解码；Node 测试环境没有真实 canvas
 * 像素上下文时，自动走纯 JS 标准 PNG 解码（`DecompressionStream("deflate")`），
 * 不依赖原生二进制扩展。
 */

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

export function base64ToBytes(b64) {
  const clean = String(b64 || "").replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (typeof globalThis.Buffer !== "undefined") {
    return new Uint8Array(globalThis.Buffer.from(clean, "base64"));
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof globalThis.Buffer !== "undefined") {
    return globalThis.Buffer.from(u8).toString("base64");
  }
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function inflateZlib(compressed) {
  const DS = globalThis.DecompressionStream;
  const Resp = globalThis.Response;
  if (typeof DS !== "function" || typeof Resp !== "function") {
    throw new Error("当前运行时不支持 DecompressionStream(deflate)");
  }
  const ds = new DS("deflate");
  const writer = ds.writable.getWriter();
  writer.write(compressed);
  writer.close();
  const buf = await new Resp(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * 纯 JS 解析标准 8-bit PNG（支持灰度/RGB/索引色/RGBA），返回 `{ width, height, rgba }`。
 */
export async function decodePngBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < 33 || PNG_SIG.some((b, i) => u8[i] !== b)) {
    throw new Error("不是有效的 PNG 文件");
  }
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idatParts = [];
  let palette = null;
  let trns = null;

  while (pos + 8 <= u8.length) {
    const len = ((u8[pos] << 24) | (u8[pos + 1] << 16) | (u8[pos + 2] << 8) | u8[pos + 3]) >>> 0;
    const type = String.fromCharCode(u8[pos + 4], u8[pos + 5], u8[pos + 6], u8[pos + 7]);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > u8.length) throw new Error(`PNG chunk ${type} 越界`);
    const chunk = u8.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      width = ((chunk[0] << 24) | (chunk[1] << 16) | (chunk[2] << 8) | chunk[3]) >>> 0;
      height = ((chunk[4] << 24) | (chunk[5] << 16) | (chunk[6] << 8) | chunk[7]) >>> 0;
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === "PLTE") {
      palette = chunk;
    } else if (type === "tRNS") {
      trns = chunk;
    } else if (type === "IDAT") {
      idatParts.push(chunk);
    } else if (type === "IEND") {
      break;
    }
    pos = dataEnd + 4;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`不支持的 PNG 格式（${width}x${height}, depth=${bitDepth}, color=${colorType}, interlace=${interlace}）`);
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : (colorType === 0 || colorType === 3) ? 1 : 0;
  if (!channels) throw new Error(`不支持的 PNG colorType=${colorType}`);

  const totalIdat = idatParts.reduce((s, p) => s + p.length, 0);
  const compressed = new Uint8Array(totalIdat);
  let off = 0;
  for (const p of idatParts) { compressed.set(p, off); off += p.length; }
  const raw = await inflateZlib(compressed);

  const stride = width * channels;
  const expectedLen = (stride + 1) * height;
  if (raw.length < expectedLen) throw new Error("PNG IDAT 解压数据不足");

  const recon = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const outRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + 1 + x];
      const a = x >= channels ? recon[outRow + x - channels] : 0;
      const b = y > 0 ? recon[prevRow + x] : 0;
      const c = (x >= channels && y > 0) ? recon[prevRow + x - channels] : 0;
      let decoded;
      if (filter === 0) decoded = val;
      else if (filter === 1) decoded = (val + a) & 0xff;
      else if (filter === 2) decoded = (val + b) & 0xff;
      else if (filter === 3) decoded = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) decoded = (val + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`未知 PNG filter=${filter}`);
      recon[outRow + x] = decoded;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, n = width * height; i < n; i++) {
    const o = i * 4;
    if (colorType === 6) {
      const s = i * 4;
      rgba[o] = recon[s]; rgba[o + 1] = recon[s + 1]; rgba[o + 2] = recon[s + 2]; rgba[o + 3] = recon[s + 3];
    } else if (colorType === 2) {
      const s = i * 3;
      rgba[o] = recon[s]; rgba[o + 1] = recon[s + 1]; rgba[o + 2] = recon[s + 2]; rgba[o + 3] = 255;
    } else if (colorType === 0) {
      const g = recon[i];
      rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255;
    } else if (colorType === 4) {
      const s = i * 2;
      rgba[o] = recon[s]; rgba[o + 1] = recon[s]; rgba[o + 2] = recon[s]; rgba[o + 3] = recon[s + 1];
    } else if (colorType === 3) {
      const idx = recon[i];
      const p = idx * 3;
      rgba[o] = palette ? (palette[p] ?? 0) : 0;
      rgba[o + 1] = palette ? (palette[p + 1] ?? 0) : 0;
      rgba[o + 2] = palette ? (palette[p + 2] ?? 0) : 0;
      rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }
  return { width, height, rgba };
}

/**
 * 解码图片 data URL：浏览器优先走真实 `<canvas>`，无真实 canvas 时回落纯 JS PNG 解码。
 */
export async function decodeImageToRgba(dataUrl) {
  const src = String(dataUrl || "");
  if (!src) throw new Error("图片数据为空");

  const createBitmap = globalThis.createImageBitmap;
  if (typeof document !== "undefined" && typeof document.createElement === "function" && typeof createBitmap === "function") {
    try {
      const probeCanvas = document.createElement("canvas");
      const probeCtx = typeof probeCanvas?.getContext === "function" ? probeCanvas.getContext("2d") : null;
      if (probeCtx && typeof probeCtx.drawImage === "function" && typeof probeCtx.getImageData === "function") {
        const resp = await fetch(src);
        const blob = await resp.blob();
        const bmp = await createBitmap(blob);
        probeCanvas.width = bmp.width;
        probeCanvas.height = bmp.height;
        probeCtx.drawImage(bmp, 0, 0);
        if (typeof bmp.close === "function") bmp.close();
        const imgData = probeCtx.getImageData(0, 0, probeCanvas.width, probeCanvas.height);
        return { width: probeCanvas.width, height: probeCanvas.height, rgba: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength) };
      }
    } catch {
      // 回落到纯 JS PNG 解码（例如测试桩或非 fetchable 环境）
    }
  }
  return decodePngBytes(base64ToBytes(src));
}

/**
 * 逐像素对比两张 RGBA 图片，超过 `threshold`（默认 0.005 即 0.5%）判失败，返回差异比例与差异区域。
 */
export function compareRgbaImages(baseImg, curImg, threshold = 0.005, channelTolerance = 4) {
  if (!baseImg || !curImg) throw new Error("缺少待比对图像");
  if (baseImg.width !== curImg.width || baseImg.height !== curImg.height) {
    return {
      ok: false,
      sizeMismatch: true,
      diffPixels: baseImg.width * baseImg.height,
      totalPixels: baseImg.width * baseImg.height,
      diffRatio: 1,
      threshold,
      diffRegions: [{ x: 0, y: 0, width: curImg.width, height: curImg.height, diffRatio: 1 }],
      reason: `截图尺寸不一致：基线 ${baseImg.width}×${baseImg.height}，当前 ${curImg.width}×${curImg.height}`,
    };
  }
  const w = baseImg.width;
  const h = baseImg.height;
  const totalPixels = w * h;
  const gridCols = Math.min(4, w);
  const gridRows = Math.min(4, h);
  const tileW = Math.max(1, Math.ceil(w / gridCols));
  const tileH = Math.max(1, Math.ceil(h / gridRows));
  const tileDiffs = new Uint32Array(gridCols * gridRows);
  const tileTotals = new Uint32Array(gridCols * gridRows);

  let diffPixels = 0;
  const a = baseImg.rgba;
  const b = curImg.rgba;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gridRows - 1, Math.floor(y / tileH));
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gridCols - 1, Math.floor(x / tileW));
      const tidx = gy * gridCols + gx;
      tileTotals[tidx]++;
      const p = (y * w + x) * 4;
      if (
        Math.abs(a[p] - b[p]) > channelTolerance
        || Math.abs(a[p + 1] - b[p + 1]) > channelTolerance
        || Math.abs(a[p + 2] - b[p + 2]) > channelTolerance
        || Math.abs(a[p + 3] - b[p + 3]) > channelTolerance
      ) {
        diffPixels++;
        tileDiffs[tidx]++;
      }
    }
  }

  const diffRatio = totalPixels > 0 ? diffPixels / totalPixels : 0;
  const diffRegions = [];
  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const tidx = gy * gridCols + gx;
      if (!tileDiffs[tidx]) continue;
      const rx = gx * tileW;
      const ry = gy * tileH;
      diffRegions.push({
        x: rx,
        y: ry,
        width: Math.min(tileW, w - rx),
        height: Math.min(tileH, h - ry),
        diffRatio: tileDiffs[tidx] / Math.max(1, tileTotals[tidx]),
      });
    }
  }
  diffRegions.sort((u, v) => v.diffRatio - u.diffRatio);
  const ok = diffRatio <= threshold;
  return {
    ok,
    sizeMismatch: false,
    diffPixels,
    totalPixels,
    diffRatio,
    threshold,
    diffRegions: diffRegions.slice(0, 6),
    reason: ok ? "" : `差异 ${(diffRatio * 100).toFixed(2)}% 超过阈值 ${(threshold * 100).toFixed(2)}%`,
  };
}

/**
 * 纯 JS 生成标准 GIF89a 动画（量化到 6×6×6 Web 安全色板，无外部依赖）。
 */
export function encodeAnimatedGif(frames, { delayCs = 50 } = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error("没有可用于生成 GIF 的截图帧");
  }
  const width = Math.max(1, Math.min(4096, frames[0].width | 0));
  const height = Math.max(1, Math.min(4096, frames[0].height | 0));
  const out = [];
  const pushStr = (s) => { for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); };
  const pushU16 = (v) => { out.push(v & 0xff, (v >> 8) & 0xff); };

  // Header + Logical Screen Descriptor (256-color global color table: 6*6*6 = 216 + 40 zero padding)
  pushStr("GIF89a");
  pushU16(width);
  pushU16(height);
  out.push(0xf7, 0x00, 0x00); // GCT flag=1, color res=7, sort=0, size=7 (256 entries)
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        out.push(r * 51, g * 51, b * 51);
      }
    }
  }
  for (let i = 216; i < 256; i++) out.push(0, 0, 0);

  // Netscape 2.0 loop extension
  out.push(0x21, 0xff, 0x0b);
  pushStr("NETSCAPE2.0");
  out.push(0x03, 0x01);
  pushU16(0);
  out.push(0x00);

  const quantize = (rgba) => {
    const idx = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      const r = Math.min(5, Math.round((rgba[p] || 0) / 51));
      const g = Math.min(5, Math.round((rgba[p + 1] || 0) / 51));
      const b = Math.min(5, Math.round((rgba[p + 2] || 0) / 51));
      idx[i] = r * 36 + g * 6 + b;
    }
    return idx;
  };

  // Uncompressed LZW stream (8-bit min code size -> 9-bit codes with periodic Clear=256 and EOI=257)
  const writeUncompressedLzw = (indices) => {
    out.push(8); // LZW minimum code size
    const bytes = [];
    let bitBuf = 0;
    let bitCount = 0;
    const emit9 = (code) => {
      bitBuf |= (code & 0x1ff) << bitCount;
      bitCount += 9;
      while (bitCount >= 8) {
        bytes.push(bitBuf & 0xff);
        bitBuf >>= 8;
        bitCount -= 8;
      }
    };
    emit9(256); // Clear code
    for (let i = 0; i < indices.length; i++) {
      emit9(indices[i]);
      if ((i + 1) % 240 === 0) emit9(256); // Keep code table from overflowing 9-bit width
    }
    emit9(257); // EOI
    if (bitCount > 0) bytes.push(bitBuf & 0xff);
    for (let off = 0; off < bytes.length; off += 255) {
      const end = Math.min(bytes.length, off + 255);
      out.push(end - off);
      for (let j = off; j < end; j++) out.push(bytes[j]);
    }
    out.push(0x00); // Block terminator
  };

  for (const frame of frames) {
    if (frame.width !== width || frame.height !== height) continue;
    // Graphic Control Extension
    out.push(0x21, 0xf9, 0x04, 0x00);
    pushU16(Math.max(1, delayCs | 0));
    out.push(0x00, 0x00);
    // Image Descriptor
    out.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(width);
    pushU16(height);
    out.push(0x00);
    writeUncompressedLzw(quantize(frame.rgba));
  }

  out.push(0x3b); // GIF trailer
  return new Uint8Array(out);
}

/**
 * Pure Server-Sent Events (SSE) protocol parser over byte streams.
 * Responsible for: UTF-8 streaming decode, CRLF/LF framing, multi-line data assembly, and [DONE] detection.
 * Not responsible for: HTTP requests, reconnection, or stream resume orchestration.
 */

import type { SseEvent, SseParseOptions } from "./types";

async function* iterateByteChunks(
  source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array, void, unknown> {
  if (signal?.aborted) {
    return;
  }

  if (typeof (source as ReadableStream<Uint8Array>).getReader === "function") {
    const reader = (source as ReadableStream<Uint8Array>).getReader();
    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      while (true) {
        if (signal?.aborted) break;
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          yield value;
        }
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
      try {
        reader.releaseLock();
      } catch {
        // Ignore if already released.
      }
    }
    return;
  }

  for await (const chunk of source as AsyncIterable<Uint8Array>) {
    if (signal?.aborted) break;
    if (chunk && chunk.byteLength > 0) {
      yield chunk;
    }
  }
}

interface SseFrameAccumulator {
  eventName: string;
  dataLines: string[];
  id?: string;
  retry?: number;
  hasFields: boolean;
}

function createAccumulator(): SseFrameAccumulator {
  return {
    eventName: "message",
    dataLines: [],
    hasFields: false,
  };
}

function flushAccumulator(acc: SseFrameAccumulator, byteOffset: number): SseEvent | null {
  if (!acc.hasFields && acc.dataLines.length === 0) {
    return null;
  }
  const data = acc.dataLines.join("\n");
  const isDone = data === "[DONE]";
  const event: SseEvent = {
    event: acc.eventName || "message",
    data,
    isDone,
    byteOffset,
  };
  if (acc.id !== undefined) {
    event.id = acc.id;
  }
  if (acc.retry !== undefined) {
    event.retry = acc.retry;
  }
  return event;
}

function processSseLine(line: string, acc: SseFrameAccumulator): void {
  if (line.startsWith(":")) {
    return;
  }
  const colonIdx = line.indexOf(":");
  const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
  let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
  if (value.startsWith(" ")) {
    value = value.slice(1);
  }

  acc.hasFields = true;
  if (field === "data") {
    acc.dataLines.push(value);
  } else if (field === "event") {
    acc.eventName = value || "message";
  } else if (field === "id") {
    if (!value.includes("\0")) {
      acc.id = value;
    }
  } else if (field === "retry") {
    if (/^\d+$/.test(value)) {
      acc.retry = Number(value);
    }
  }
}

function decodeByteSlices(decoder: TextDecoder, slices: readonly Uint8Array[], totalLen: number): string {
  if (totalLen === 0) {
    return "";
  }
  if (slices.length === 1) {
    return decoder.decode(slices[0]);
  }
  const merged = new Uint8Array(totalLen);
  let pos = 0;
  for (const slice of slices) {
    merged.set(slice, pos);
    pos += slice.byteLength;
  }
  return decoder.decode(merged);
}

/**
 * Parses an SSE byte stream into structured `SseEvent` items while tracking exact frame-boundary byte offsets.
 */
export async function* parseSseStream(
  source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  options: SseParseOptions = {},
): AsyncGenerator<SseEvent, void, unknown> {
  const decoder = new TextDecoder("utf-8");
  let byteOffset = options.initialByteOffset ?? 0;
  let pendingCr = false;
  let lineSlices: Uint8Array[] = [];
  let lineByteLen = 0;
  let acc = createAccumulator();

  const consumeLine = (): SseEvent | null => {
    const line = decodeByteSlices(decoder, lineSlices, lineByteLen);
    lineSlices = [];
    lineByteLen = 0;
    if (line === "") {
      const evt = flushAccumulator(acc, byteOffset);
      acc = createAccumulator();
      return evt;
    }
    processSseLine(line, acc);
    return null;
  };

  for await (const chunk of iterateByteChunks(source, options.signal)) {
    options.onChunkBytes?.(chunk.byteLength);
    let idx = 0;
    if (pendingCr) {
      if (chunk[0] === 0x0a) {
        byteOffset += 1;
        idx = 1;
      }
      pendingCr = false;
    }

    let lineStart = idx;
    while (idx < chunk.byteLength) {
      const byte = chunk[idx];
      if (byte !== 0x0a && byte !== 0x0d) {
        idx += 1;
        continue;
      }

      if (idx > lineStart) {
        const seg = chunk.subarray(lineStart, idx);
        lineSlices.push(seg);
        lineByteLen += seg.byteLength;
        byteOffset += seg.byteLength;
      }

      if (byte === 0x0d) {
        byteOffset += 1;
        idx += 1;
        if (idx < chunk.byteLength) {
          if (chunk[idx] === 0x0a) {
            byteOffset += 1;
            idx += 1;
          }
        } else {
          pendingCr = true;
        }
      } else {
        byteOffset += 1;
        idx += 1;
      }

      lineStart = idx;
      const evt = consumeLine();
      if (evt) {
        yield evt;
        if (evt.isDone) return;
      }
    }

    if (lineStart < chunk.byteLength) {
      const seg = chunk.subarray(lineStart);
      lineSlices.push(seg);
      lineByteLen += seg.byteLength;
      byteOffset += seg.byteLength;
    }
  }

  // SSE only dispatches a frame after its terminating blank line. A clean EOF
  // can still land mid-frame (proxy half-close, dropped tail); discard that
  // incomplete frame so resume offsets stay on the last complete frame boundary.
}

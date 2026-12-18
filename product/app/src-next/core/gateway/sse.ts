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

/**
 * Parses an SSE byte stream into structured `SseEvent` items while tracking exact byte offsets.
 */
export async function* parseSseStream(
  source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  options: SseParseOptions = {},
): AsyncGenerator<SseEvent, void, unknown> {
  const decoder = new TextDecoder("utf-8");
  let byteOffset = options.initialByteOffset ?? 0;
  let textBuffer = "";
  let pendingCr = false;
  let acc = createAccumulator();

  for await (const chunk of iterateByteChunks(source, options.signal)) {
    byteOffset += chunk.byteLength;
    options.onChunkBytes?.(chunk.byteLength);

    let decoded = decoder.decode(chunk, { stream: true });
    if (pendingCr) {
      if (decoded.startsWith("\n")) {
        decoded = decoded.slice(1);
      }
      pendingCr = false;
    }
    if (decoded.endsWith("\r")) {
      pendingCr = true;
      decoded = decoded.slice(0, -1);
    }

    textBuffer += decoded.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    let nlIdx = textBuffer.indexOf("\n");
    while (nlIdx !== -1) {
      const line = textBuffer.slice(0, nlIdx);
      textBuffer = textBuffer.slice(nlIdx + 1);

      if (line === "") {
        const evt = flushAccumulator(acc, byteOffset);
        acc = createAccumulator();
        if (evt) {
          yield evt;
          if (evt.isDone) return;
        }
      } else {
        processSseLine(line, acc);
      }
      nlIdx = textBuffer.indexOf("\n");
    }

    if (pendingCr) {
      // A trailing \r at chunk end also terminates the current line.
      const line = textBuffer;
      textBuffer = "";
      if (line === "") {
        const evt = flushAccumulator(acc, byteOffset);
        acc = createAccumulator();
        if (evt) {
          yield evt;
          if (evt.isDone) return;
        }
      } else {
        processSseLine(line, acc);
      }
    }
  }

  const tail = decoder.decode();
  if (tail) {
    textBuffer += tail.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }
  if (textBuffer.length > 0) {
    for (const line of textBuffer.split("\n")) {
      if (line === "") {
        const evt = flushAccumulator(acc, byteOffset);
        acc = createAccumulator();
        if (evt) {
          yield evt;
          if (evt.isDone) return;
        }
      } else {
        processSseLine(line, acc);
      }
    }
  }

  const finalEvt = flushAccumulator(acc, byteOffset);
  if (finalEvt) {
    yield finalEvt;
  }
}

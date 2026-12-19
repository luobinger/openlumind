/**
 * Stream resume coordinator for resumable SSE responses from the 8787 gateway.
 * Responsible for: byte-offset tracking, bounded resume decisions, and reconnection orchestration.
 * Not responsible for: raw SSE framing or building initial HTTP request headers.
 */

import { parseSseStream } from "./sse";
import { GatewayHttpError, GatewayStreamResumeError } from "./types";
import type { SseEvent } from "./types";

export const DEFAULT_MAX_STREAM_RESUMES = 2;

export interface StreamAttemptResult {
  stream: ReadableStream<Uint8Array>;
  resumable: boolean;
  sessionId: string;
  runId: string;
}

export interface StreamResumeCoordinatorParams {
  sessionId: string;
  runId: string;
  resumable?: boolean;
  maxResumes?: number;
  signal?: AbortSignal;
  openInitial: () => Promise<StreamAttemptResult>;
  openResume: (params: {
    sessionId: string;
    runId: string;
    offset: number;
    resumeCount: number;
  }) => Promise<StreamAttemptResult>;
}

function isNonRetryableStreamError(err: unknown): boolean {
  if (err instanceof GatewayHttpError) {
    if (err.isAuthError) return true;
    return err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
  }
  return false;
}

function isProtocolTerminalEvent(event: SseEvent): boolean {
  if (event.isDone || event.event === "message_stop") return true;
  if (
    !event.data.includes('"message_stop"') &&
    !event.data.includes('"response.completed"') &&
    !event.data.includes('"response.incomplete"')
  ) {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(event.data);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const payload = parsed as Record<string, unknown>;
  if (payload.type === "message_stop" || payload.type === "response.incomplete") return true;
  if (payload.type !== "response.completed") return false;
  const response = payload.response;
  if (!response || typeof response !== "object" || Array.isArray(response)) return false;
  const responseRecord = response as Record<string, unknown>;
  return responseRecord.status === "completed" && !responseRecord.error;
}

/**
 * Coordinates an initial SSE stream and seamlessly resumes via `/v1/stream/resume`
 * up to `maxResumes` times when a resumable stream drops before completion.
 */
export async function* executeResumableSseStream(
  params: StreamResumeCoordinatorParams,
): AsyncGenerator<SseEvent, void, unknown> {
  const maxResumes = Math.max(0, params.maxResumes ?? DEFAULT_MAX_STREAM_RESUMES);
  let sessionId = params.sessionId;
  let runId = params.runId;
  let canResume = params.resumable ?? true;
  let byteOffset = 0;
  let resumeCount = 0;
  let finished = false;

  let currentAttempt = await params.openInitial();
  sessionId = currentAttempt.sessionId || sessionId;
  runId = currentAttempt.runId || runId;
  canResume = canResume && currentAttempt.resumable;

  while (!finished) {
    if (params.signal?.aborted) {
      return;
    }

    let endedCleanly = false;
    let streamError: unknown;
    try {
      // Only advance resume offset on complete SSE frame boundaries so mid-frame drops replay intact.
      for await (const event of parseSseStream(currentAttempt.stream, {
        signal: params.signal,
        initialByteOffset: byteOffset,
      })) {
        byteOffset = event.byteOffset;
        yield event;
        if (isProtocolTerminalEvent(event)) {
          finished = true;
          return;
        }
      }
      endedCleanly = true;
    } catch (err) {
      streamError = err;
    }

    if (params.signal?.aborted) {
      return;
    }

    if (!endedCleanly && (isNonRetryableStreamError(streamError) || !canResume)) {
      throw streamError;
    }
    if (!canResume || resumeCount >= maxResumes) {
      const message = endedCleanly
        ? `Stream ended before a terminal event at offset ${byteOffset} after ${resumeCount} resume attempts (limit: ${maxResumes})`
        : `Stream interrupted at offset ${byteOffset} after ${resumeCount} resume attempts (limit: ${maxResumes})`;
      throw new GatewayStreamResumeError(message, { sessionId, runId, offset: byteOffset, resumeCount });
    }

    resumeCount += 1;
    currentAttempt = await params.openResume({
      sessionId,
      runId,
      offset: byteOffset,
      resumeCount,
    });
    sessionId = currentAttempt.sessionId || sessionId;
    runId = currentAttempt.runId || runId;
    canResume = canResume && currentAttempt.resumable;
  }
}

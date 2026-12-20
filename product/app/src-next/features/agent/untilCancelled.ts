// Tauri 已发出的只读 IPC 可能不支持底层中断。取消时立即结束等待，并丢弃迟到回执。
export async function untilCancelled<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let abort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([start(), cancelled]);
  } finally {
    signal.removeEventListener("abort", abort!);
  }
}

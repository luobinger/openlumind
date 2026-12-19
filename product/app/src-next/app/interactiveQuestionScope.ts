// ToolLoop 串行分发，但取消中的旧轮可能晚于新轮返回。按控制器身份释放，
// 避免旧 finally 清掉同会话新问题的取消句柄。
export class InteractiveQuestionScope {
  private current?: { sessionId: string; controller: AbortController };

  get sessionId(): string | undefined {
    return this.current?.sessionId;
  }

  abort(reason: string): void {
    const pending = this.current;
    this.current = undefined;
    pending?.controller.abort(reason);
  }

  begin(sessionId: string, parent: AbortSignal) {
    const controller = new AbortController();
    const forward = () => controller.abort(parent.reason ?? "cancelled");
    if (parent.aborted) forward();
    else parent.addEventListener("abort", forward, { once: true });
    this.current = { sessionId, controller };
    return {
      signal: controller.signal,
      release: () => {
        parent.removeEventListener("abort", forward);
        if (this.current?.controller === controller) this.current = undefined;
      },
    };
  }
}

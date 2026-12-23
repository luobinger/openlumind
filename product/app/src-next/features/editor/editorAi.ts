/**
 * 编辑器模型能力端口。只定义契约，不依赖网关或 React，方便 EditorPanel 在
 * 浏览器降级、测试注入和桌面运行时下使用同一套调用路径。
 */

export interface InlineCompletionRequest {
  readonly languageId: string;
  readonly fileName: string;
  readonly textBefore: string;
  readonly textAfter: string;
  readonly signal: AbortSignal;
}

export interface TranslateIdentifiersRequest {
  readonly languageId: string;
  readonly fileName: string;
  readonly identifiers: readonly string[];
  readonly text: string;
  readonly signal: AbortSignal;
}

export interface EditorAiPort {
  readonly completeInline?: (request: InlineCompletionRequest) => Promise<string | null>;
  readonly translateIdentifiers?: (
    request: TranslateIdentifiersRequest,
  ) => Promise<Record<string, string> | null>;
}

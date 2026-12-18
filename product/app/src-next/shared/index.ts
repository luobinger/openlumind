/**
 * shared 基础层统一导出入口。
 * 依赖边界：仅导出无业务耦合的生命周期与隔离原语，不依赖 core / features / app / workers。
 */

export {
  DisposableStore,
  createAbortScope,
  toDisposable,
  type AbortScope,
  type Disposable,
} from "./disposable";
export {
  ErrorBoundary,
  type ErrorBoundaryFallbackContext,
  type ErrorBoundaryProps,
} from "./ErrorBoundary";
export * from "./icons";
export * from "./ui";

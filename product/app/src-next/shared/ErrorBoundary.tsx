/**
 * 组件级故障隔离舱（ErrorBoundary），防止单张信息卡片、Monaco、xterm、3D 或浏览器异常带崩主窗口。
 * 依赖边界：属于 shared 基础层，仅依赖 react，不依赖 core / features / app / workers。
 */

import { Component, type ErrorInfo, type ReactNode } from "react";

export interface ErrorBoundaryFallbackContext {
  error: Error;
  scope: string;
  reset: () => void;
}

export interface ErrorBoundaryProps {
  scope: string;
  children?: ReactNode;
  fallback?: ReactNode | ((ctx: ErrorBoundaryFallbackContext) => ReactNode);
  onError?: (error: Error, info: ErrorInfo, scope: string) => void;
  resetKeys?: readonly unknown[];
}

interface ErrorBoundaryState {
  error: Error | null;
}

function areResetKeysEqual(
  prevKeys: readonly unknown[] | undefined,
  nextKeys: readonly unknown[] | undefined,
): boolean {
  if (prevKeys === nextKeys) {
    return true;
  }
  if (!prevKeys || !nextKeys || prevKeys.length !== nextKeys.length) {
    return false;
  }
  for (let i = 0; i < prevKeys.length; i += 1) {
    if (!Object.is(prevKeys[i], nextKeys[i])) {
      return false;
    }
  }
  return true;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info, this.props.scope);
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error !== null && !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)) {
      this.reset();
    }
  }

  readonly reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) {
      return this.props.children ?? null;
    }

    const { fallback, scope } = this.props;
    if (typeof fallback === "function") {
      return fallback({ error, scope, reset: this.reset });
    }
    if (fallback !== undefined) {
      return fallback;
    }

    return (
      <div
        role="alert"
        data-ol-error-scope={scope}
        style={{
          padding: "12px 14px",
          borderRadius: "8px",
          border: "1px solid rgba(217, 119, 87, 0.35)",
          background: "rgba(217, 119, 87, 0.08)",
          color: "inherit",
          fontSize: "13px",
          lineHeight: 1.5,
          display: "flex",
          flexDirection: "column",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
          <strong style={{ fontSize: "12px", opacity: 0.85 }}>模块异常隔离：{scope}</strong>
          <button
            type="button"
            onClick={this.reset}
            style={{
              padding: "3px 10px",
              borderRadius: "6px",
              border: "1px solid currentColor",
              background: "transparent",
              color: "inherit",
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            重试
          </button>
        </div>
        <div style={{ opacity: 0.8, wordBreak: "break-word" }}>
          {error.message || "未知渲染异常"}
        </div>
      </div>
    );
  }
}

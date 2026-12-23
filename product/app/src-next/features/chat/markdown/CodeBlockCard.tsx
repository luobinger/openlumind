import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "../../../shared/clipboard";
import { cn } from "../../../shared/ui";
import {
  countCodeBlockLines,
  isFoldableCodeBlock,
  nextCodeBlockFoldIntent,
  readCodeBlockFoldIntent,
  rememberCodeBlockFoldIntent,
  resolveCodeBlockCollapsed,
  type CodeBlockFoldIntent,
} from "./codeBlockFold";

export interface CodeBlockCardProps {
  readonly code: string;
  readonly lang?: string | null;
  readonly label: string;
  readonly streaming?: boolean;
  /** 消息身份，用于在流式收尾的整段重建后保留用户展开意图 */
  readonly foldScopeKey?: string;
}

type CopyState = "idle" | "copied" | "failed";

export function CodeBlockCard({
  code,
  lang,
  label,
  streaming = false,
  foldScopeKey,
}: CodeBlockCardProps) {
  const lineCount = countCodeBlockLines(code);
  const foldable = isFoldableCodeBlock(code);
  const [intent, setIntent] = useState<CodeBlockFoldIntent | null>(() =>
    readCodeBlockFoldIntent(foldScopeKey, code),
  );
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const copyTimerRef = useRef<number | null>(null);

  const collapsed = resolveCodeBlockCollapsed({ foldable, streaming, intent });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const toggleFold = () => {
    if (!foldable) return;
    const next = nextCodeBlockFoldIntent(collapsed);
    setIntent(next);
    rememberCodeBlockFoldIntent(foldScopeKey, code, next);
  };

  const handleHeadClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!foldable) return;
    if ((event.target as Element).closest("button")) return;
    toggleFold();
  };

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
    setCopyState(ok ? "copied" : "failed");
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      copyTimerRef.current = null;
    }, ok ? 1500 : 2400);
  };

  const copyLabel =
    copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败" : "复制";

  return (
    <div
      className={cn(
        "code-card min-w-0 max-w-full overflow-hidden",
        streaming ? "code-card--streaming" : "code-card--settled",
        foldable && "is-foldable",
        collapsed && "is-folded",
      )}
      data-lang={lang || undefined}
      data-ol-code-lines={lineCount}
      data-ol-code-foldable={foldable ? "true" : undefined}
      data-ol-code-collapsed={collapsed ? "true" : undefined}
    >
      <div className="code-card__head" onClick={handleHeadClick}>
        <span className="code-card__lang">
          {foldable ? <span className="code-card__chev" aria-hidden="true" /> : null}
          <span className="truncate">{label}</span>
          {foldable ? (
            <span className="code-card__meta">{lineCount} 行</span>
          ) : null}
        </span>
        <span className="code-card__actions">
          {foldable ? (
            <button
              type="button"
              className="code-card__fold"
              aria-expanded={!collapsed}
              aria-label={collapsed ? "展开代码" : "折叠代码"}
              title={collapsed ? "展开代码" : "折叠代码"}
              onClick={toggleFold}
            >
              {collapsed ? "展开" : "折叠"}
            </button>
          ) : null}
          <button
            type="button"
            className="code-card__copy"
            data-state={copyState}
            aria-label={`复制代码（${lineCount} 行）`}
            title={copyLabel}
            onClick={(event) => {
              event.stopPropagation();
              void handleCopy();
            }}
          >
            {copyState === "copied" ? (
              <Check className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{copyLabel}</span>
          </button>
        </span>
      </div>
      {collapsed ? null : (
        <pre className="code-card__body min-w-0 max-w-full overflow-x-auto">
          <code className={lang ? `language-${lang}` : undefined}>{code}</code>
        </pre>
      )}
    </div>
  );
}

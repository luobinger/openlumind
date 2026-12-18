/**
 * 安全 Markdown 结构化 React 渲染视图（零 `dangerouslySetInnerHTML`，零硬编码色值）。
 * 消费 `markdownParser` AST，结合微内核 `cardRenderers` 注册表与 `reading.css` 语义类名输出。
 */

import { Fragment, useMemo, type ReactNode } from "react";
import type {
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { ErrorBoundary } from "../../../shared/ErrorBoundary";
import { CardView, resolveCardRenderer } from "../cards";
import {
  parseMarkdown,
  type InlineNode,
  type MarkdownBlock,
} from "./markdownParser";

const LANG_LABELS: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  mjs: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  json: "JSON",
  html: "HTML",
  xml: "XML",
  css: "CSS",
  scss: "SCSS",
  md: "Markdown",
  markdown: "Markdown",
  rs: "Rust",
  rust: "Rust",
  py: "Python",
  python: "Python",
  go: "Go",
  java: "Java",
  sh: "Shell",
  bash: "Bash",
  zsh: "Shell",
  shell: "Shell",
  yml: "YAML",
  yaml: "YAML",
  toml: "TOML",
  sql: "SQL",
  diff: "Diff",
  text: "Text",
  txt: "Text",
};

function formatLangLabel(lang: string): string {
  const key = String(lang || "").trim().toLowerCase();
  if (!key) return "Text";
  return LANG_LABELS[key] ?? lang.toUpperCase();
}

function renderInlines(nodes: readonly InlineNode[]): ReactNode {
  return nodes.map((node, idx) => {
    switch (node.type) {
      case "text":
        return <Fragment key={idx}>{node.text}</Fragment>;
      case "break":
        return <br key={idx} />;
      case "code":
        return <code key={idx}>{node.text}</code>;
      case "strong":
        return <strong key={idx}>{renderInlines(node.children)}</strong>;
      case "em":
        return <em key={idx}>{renderInlines(node.children)}</em>;
      case "del":
        return <del key={idx}>{renderInlines(node.children)}</del>;
      case "link":
        return (
          <a
            key={idx}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {renderInlines(node.children)}
          </a>
        );
    }
  });
}

function renderHeading(
  depth: 1 | 2 | 3 | 4 | 5 | 6,
  inlines: readonly InlineNode[],
  key: number,
): ReactNode {
  const content = renderInlines(inlines);
  switch (depth) {
    case 1:
      return <h1 key={key}>{content}</h1>;
    case 2:
      return <h2 key={key}>{content}</h2>;
    case 3:
      return <h3 key={key}>{content}</h3>;
    case 4:
      return <h4 key={key}>{content}</h4>;
    case 5:
      return <h5 key={key}>{content}</h5>;
    case 6:
      return <h6 key={key}>{content}</h6>;
  }
}

function renderBlocks(
  blocks: readonly MarkdownBlock[],
  cardRegistry?: ContributionRegistry<CardRendererContribution>,
): ReactNode {
  return blocks.map((block, idx) => {
    switch (block.type) {
      case "hr":
        return <hr key={idx} />;

      case "heading":
        return renderHeading(block.depth, block.inlines, idx);

      case "paragraph":
        return (
          <p
            key={idx}
            data-ol-heading={block.role === "heading" ? "1" : undefined}
            data-ol-lead={block.role === "lead" ? "1" : undefined}
          >
            {renderInlines(block.inlines)}
          </p>
        );

      case "list": {
        const ListTag = block.ordered ? "ol" : "ul";
        return (
          <ListTag key={idx} start={block.ordered && block.start !== 1 ? block.start : undefined}>
            {block.items.map((item, itemIdx) => (
              <li
                key={itemIdx}
                data-ol-lead={item.lead ? "1" : undefined}
                data-task={item.checked !== undefined ? (item.checked ? "done" : "todo") : undefined}
              >
                {item.checked !== undefined ? (
                  <input
                    type="checkbox"
                    checked={item.checked}
                    readOnly
                    aria-label={item.checked ? "已完成" : "待完成"}
                  />
                ) : null}
                {renderInlines(item.inlines)}
              </li>
            ))}
          </ListTag>
        );
      }

      case "table":
        return (
          <div key={idx} className="md-table">
            <table>
              <thead>
                <tr>
                  {block.headers.map((cell, cIdx) => (
                    <th key={cIdx} align={block.aligns[cIdx] ?? undefined}>
                      {renderInlines(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} align={block.aligns[cIdx] ?? undefined}>
                        {renderInlines(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

      case "card": {
        const contribution = cardRegistry
          ? resolveCardRenderer(cardRegistry, block.fenceType)
          : undefined;
        if (contribution) {
          return (
            <ErrorBoundary
              key={idx}
              scope="info-card"
              resetKeys={[block.fenceType, block.raw]}
              fallback={
                <pre className="code-card code-card--plain">
                  <code>{block.raw}</code>
                </pre>
              }
            >
              {contribution.render({ raw: block.raw, data: block.payload })}
            </ErrorBoundary>
          );
        }
        return <CardView key={idx} payload={block.payload} raw={block.raw} />;
      }

      case "callout": {
        const bodyNodes =
          block.blocks.length > 0 ? renderBlocks(block.blocks, cardRegistry) : null;
        const contribution = cardRegistry
          ? resolveCardRenderer(cardRegistry, "callout")
          : undefined;
        if (contribution) {
          return (
            <ErrorBoundary
              key={idx}
              scope="info-card"
              resetKeys={[block.data.kind, block.data.title, block.data.body]}
              fallback={<blockquote>{block.data.body || block.data.title}</blockquote>}
            >
              {contribution.render({
                raw: block.data.body,
                data: { kind: "callout", data: block.data, children: bodyNodes },
              })}
            </ErrorBoundary>
          );
        }
        return (
          <CardView
            key={idx}
            payload={{ kind: "callout", data: block.data }}
            raw={block.data.body}
          >
            {bodyNodes}
          </CardView>
        );
      }

      case "blockquote":
        return <blockquote key={idx}>{renderBlocks(block.blocks, cardRegistry)}</blockquote>;

      case "code": {
        // 支持通过微内核注册表扩展的第 9 类自定义围栏卡片（仅在围栏已闭合时触发）
        if (block.closed && block.lang && cardRegistry) {
          const customRenderer = resolveCardRenderer(cardRegistry, block.lang);
          if (customRenderer) {
            return (
              <ErrorBoundary
                key={idx}
                scope="info-card"
                resetKeys={[block.lang, block.code]}
                fallback={
                  <pre className="code-card code-card--plain min-w-0 max-w-full overflow-x-auto">
                    <code>{block.code}</code>
                  </pre>
                }
              >
                {customRenderer.render({ raw: block.code })}
              </ErrorBoundary>
            );
          }
        }

        const stateClass = block.streaming
          ? "code-card code-card--streaming min-w-0 max-w-full overflow-hidden"
          : "code-card code-card--settled min-w-0 max-w-full overflow-hidden";
        return (
          <div
            key={idx}
            className={stateClass}
            data-lang={block.lang || undefined}
          >
            <div className="code-card__head">
              <span className="code-card__lang">{formatLangLabel(block.lang)}</span>
            </div>
            <pre className="code-card__body min-w-0 max-w-full overflow-x-auto">
              <code className={block.lang ? `language-${block.lang}` : undefined}>
                {block.code}
              </code>
            </pre>
          </div>
        );
      }
    }
  });
}

export interface MarkdownViewProps {
  /** Markdown 原文 */
  content: string;
  /** 是否处于流式输出阶段（控制未闭合围栏防闪烁） */
  isStreaming?: boolean;
  /** 可选微内核卡片渲染器注册表 */
  cardRegistry?: ContributionRegistry<CardRendererContribution>;
  className?: string;
}

/**
 * 安全 Markdown 结构化渲染视图。
 */
export function MarkdownView({
  content,
  isStreaming = false,
  cardRegistry,
  className,
}: MarkdownViewProps) {
  const blocks = useMemo(
    () => parseMarkdown(content, { isStreaming }),
    [content, isStreaming],
  );

  const rootClass = [
    "msg__body",
    "min-w-0",
    "max-w-full",
    isStreaming ? "md-stream-tail" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return <div className={rootClass}>{renderBlocks(blocks, cardRegistry)}</div>;
}

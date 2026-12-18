/**
 * 8 类正文信息卡片 React 渲染组件（1:1 复刻 `cards.css` 语义类名 + 3D/Solar 双层图标 + ErrorBoundary 隔离舱）。
 * 严禁使用 `dangerouslySetInnerHTML` 与硬编码十六进制色值。
 */

import { useState, type CSSProperties, type ReactNode } from "react";
import { ErrorBoundary } from "../../../shared/ErrorBoundary";
import {
  SOLAR_ICON_MAPPING,
  SOLAR_SHAPES,
  SolarIcon,
  getIcon3dUrl,
  hasIcon3d,
  type Icon3dName,
  type SolarIconName,
} from "../../../shared/icons";
import { parseCardFence, sanitizeCardUrl, tokenizeCardInline } from "./cardParser";
import type {
  CalloutCardData,
  CalloutKind,
  CardsEntryItem,
  CheckCardItem,
  CheckStatus,
  CompareCardData,
  KpiCardItem,
  ParsedCardPayload,
  SpecCardData,
  StepCardItem,
  StepStatus,
  SummaryCardData,
} from "./types";

const CARD_TO_SOLAR_ICON: Record<string, SolarIconName> = {
  bulb: "magic-stick-2-linear",
  sparkle: "magic-stick-2-linear",
  warning: "bell-linear",
  alert: "bell-linear",
  danger: "bug-linear",
  info: "info-circle-linear",
  gear: "settings-minimalistic-linear",
  wrench: "tuning-2-linear",
  microchip: "cpu-linear",
  rocket: "plain-linear",
  clock: "history-linear",
  calendar: "history-linear",
  shield: "shield-check-linear",
  lock: "shield-check-linear",
  key: "shield-check-linear",
  book: "book-linear",
  doc: "documents-linear",
  document: "documents-linear",
  chart: "bill-list-linear",
  search: "magnifier-linear",
  magnifier: "magnifier-linear",
  database: "database-linear",
  server: "database-linear",
  code: "code-linear",
  laptop: "code-linear",
  check: "check-circle-linear",
  bell: "bell-linear",
  minus: "info-circle-linear",
};

function resolveSolarIcon(requested: string, preferred: SolarIconName): SolarIconName {
  const key = String(requested || "").trim().toLowerCase();
  const mapped = CARD_TO_SOLAR_ICON[key];
  if (mapped) return mapped;
  if (Object.prototype.hasOwnProperty.call(SOLAR_ICON_MAPPING, key)) {
    return key as SolarIconName;
  }
  if (Object.prototype.hasOwnProperty.call(SOLAR_SHAPES, key)) {
    return key as SolarIconName;
  }
  return preferred;
}

function tryResolve3dUrl(name: Icon3dName): string | null {
  try {
    return getIcon3dUrl(name);
  } catch {
    return null;
  }
}

export interface CardIconProps {
  name?: string;
  size: number;
  preferred: SolarIconName;
  className?: string;
}

/**
 * 3D WebP / Solar SVG 双层降级图标组件：
 * 优先渲染 3D WebP 图标，加载失败或非 3D 图标名时自动降级为 Solar 矢量图标。
 */
export function CardIcon({ name = "", size, preferred, className }: CardIconProps) {
  const requested = String(name || "").trim().toLowerCase();
  const [failed, setFailed] = useState(false);

  const is3d = !failed && hasIcon3d(requested);
  const url3d = is3d ? tryResolve3dUrl(requested as Icon3dName) : null;

  if (url3d) {
    return (
      <img
        className={className ? `ol-icon3d ${className}` : "ol-icon3d"}
        src={url3d}
        width={size}
        height={size}
        alt=""
        decoding="async"
        data-ol-icon={requested}
        onError={() => setFailed(true)}
      />
    );
  }

  const solarName = resolveSolarIcon(requested, preferred);
  const mergedClass = className ? `ol-icon-fallback ${className}` : "ol-icon-fallback";
  return (
    <SolarIcon
      name={solarName}
      size={size}
      className={mergedClass}
      data-requested-icon={requested || undefined}
    />
  );
}

function InlineText({ text }: { text: string }) {
  const tokens = tokenizeCardInline(text);
  return (
    <>
      {tokens.map((token, idx) => {
        if (token.type === "strong") {
          return <strong key={idx}>{token.text}</strong>;
        }
        if (token.type === "code") {
          return (
            <code key={idx} className="ol-card__code">
              {token.text}
            </code>
          );
        }
        return <span key={idx}>{token.text}</span>;
      })}
    </>
  );
}

export function SummaryCard({ data }: { data: SummaryCardData }) {
  return (
    <section className="ol-card ol-card--summary" data-ol-card="summary" aria-label="信息摘要">
      <div className="ol-card__hero">
        <CardIcon name={data.icon || "bulb"} size={44} preferred="magic-stick-2-linear" />
      </div>
      <div className="ol-summary__main">
        <h3 className="ol-card__title">
          <InlineText text={data.title || "摘要"} />
        </h3>
        {data.meta ? (
          <div className="ol-card__meta">
            <InlineText text={data.meta} />
          </div>
        ) : null}
        {data.desc ? (
          <p className="ol-card__desc">
            <InlineText text={data.desc} />
          </p>
        ) : null}
        {data.tags.length > 0 ? (
          <div className="ol-card__tags">
            {data.tags.map((tag, idx) => (
              <span key={idx} className="ol-card__tag">
                <InlineText text={tag} />
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function KpiCard({ items }: { items: KpiCardItem[] }) {
  return (
    <section className="ol-card ol-card--kpi" data-ol-card="kpi" aria-label="关键指标">
      <div className="ol-kpi__grid">
        {items.map((item, idx) => (
          <article key={idx} className="ol-kpi__item" data-accent={item.accent}>
            <div className="ol-kpi__head">
              {item.icon ? <CardIcon name={item.icon} size={24} preferred="bill-list-linear" /> : null}
              <div className="ol-kpi__label">
                <InlineText text={item.label} />
              </div>
            </div>
            <div className="ol-kpi__value">
              <InlineText text={item.value} />
            </div>
            {item.note ? (
              <div className="ol-kpi__note">
                <InlineText text={item.note} />
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}

export function CardsGrid({ items }: { items: CardsEntryItem[] }) {
  return (
    <section className="ol-card ol-card--cards" data-ol-card="cards" aria-label="条目卡片">
      <div className="ol-cards__grid">
        {items.map((item, idx) => {
          const href = sanitizeCardUrl(item.url);
          return (
            <article key={idx} className="ol-cards__item">
              <div className="ol-cards__top">
                <span className="ol-cards__icon">
                  <CardIcon name={item.icon || "book"} size={28} preferred="book-linear" />
                </span>
                <div className="ol-cards__heading">
                  <h3 className="ol-cards__title">
                    {href ? (
                      <a
                        className="ol-cards__title-link"
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <InlineText text={item.title} />
                        <span className="ol-cards__external" aria-hidden="true">
                          ↗
                        </span>
                      </a>
                    ) : (
                      <InlineText text={item.title} />
                    )}
                  </h3>
                  {item.badges.length > 0 ? (
                    <div className="ol-cards__badges">
                      {item.badges.map((badge, bIdx) => (
                        <span key={bIdx} className="ol-cards__badge">
                          <InlineText text={badge} />
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
              {item.desc ? (
                <p className="ol-cards__desc">
                  <InlineText text={item.desc} />
                </p>
              ) : null}
              {item.meta ? (
                <div className="ol-cards__meta">
                  <InlineText text={item.meta} />
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function SpecCard({ data }: { data: SpecCardData }) {
  return (
    <section className="ol-card ol-card--spec" data-ol-card="spec" aria-label="规格参数">
      {data.title || data.badge || data.icon ? (
        <header className="ol-spec__header">
          {data.icon ? <CardIcon name={data.icon} size={26} preferred="documents-linear" /> : null}
          <div className="ol-spec__heading">
            {data.title ? (
              <h3 className="ol-spec__title">
                <InlineText text={data.title} />
              </h3>
            ) : null}
            {data.badge ? (
              <span className="ol-spec__badge">
                <InlineText text={data.badge} />
              </span>
            ) : null}
          </div>
        </header>
      ) : null}
      <dl className="ol-spec__grid">
        {data.rows.map((row, idx) => (
          <div key={idx} className="ol-spec__row">
            <dt className="ol-spec__key">
              <InlineText text={row.key} />
            </dt>
            <dd className="ol-spec__value">
              <InlineText text={row.value} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function CompareCard({ data }: { data: CompareCardData }) {
  const gridStyle = {
    "--ol-compare-columns": String(data.columns.length),
  } as CSSProperties;

  return (
    <section className="ol-card ol-card--compare" data-ol-card="compare" aria-label="方案对比">
      <div className="ol-compare__grid" style={gridStyle}>
        {data.columns.map((column, idx) => (
          <article
            key={idx}
            className="ol-compare__col"
            data-recommended={column.recommended ? "true" : "false"}
          >
            <header className="ol-compare__head">
              <h3 className="ol-compare__title">
                <InlineText text={column.title} />
              </h3>
              {column.recommended ? <span className="ol-compare__badge">推荐</span> : null}
            </header>
            <ul className="ol-compare__list">
              {column.points.map((point, pIdx) => (
                <li key={pIdx}>
                  <InlineText text={point} />
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}

const STEP_META: Record<StepStatus, [SolarIconName, string]> = {
  done: ["check-circle-linear", "已完成"],
  active: ["magic-stick-2-linear", "进行中"],
  warn: ["bell-linear", "需关注"],
  pending: ["history-linear", "待处理"],
};

export function StepsCard({ items }: { items: StepCardItem[] }) {
  return (
    <section className="ol-card ol-card--steps" data-ol-card="steps" aria-label="步骤时间线">
      <ol className="ol-steps__list">
        {items.map((item, idx) => {
          const [iconName, stateLabel] = STEP_META[item.status];
          return (
            <li
              key={idx}
              className="ol-step"
              data-state={item.status}
              aria-label={`${stateLabel}：${item.title}`}
            >
              <span className="ol-step__marker">
                <SolarIcon name={iconName} size={16} />
              </span>
              <div className="ol-step__body">
                {item.meta ? (
                  <div className="ol-step__meta">
                    <InlineText text={item.meta} />
                  </div>
                ) : null}
                <h3 className="ol-step__title">
                  <InlineText text={item.title} />
                </h3>
                {item.desc ? (
                  <p className="ol-step__desc">
                    <InlineText text={item.desc} />
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const CHECK_META: Record<CheckStatus, [SolarIconName, string]> = {
  pass: ["check-circle-linear", "通过"],
  warn: ["bell-linear", "需复核"],
  fail: ["bug-linear", "未通过"],
  skip: ["info-circle-linear", "已跳过"],
};

export function CheckCard({ items }: { items: CheckCardItem[] }) {
  return (
    <section className="ol-card ol-card--check" data-ol-card="check" aria-label="核查清单">
      <ul className="ol-check__list">
        {items.map((item, idx) => {
          const [iconName, stateLabel] = CHECK_META[item.status];
          return (
            <li
              key={idx}
              className="ol-check__item"
              data-status={item.status}
              aria-label={`${stateLabel}：${item.title}`}
            >
              <span className="ol-check__marker">
                <SolarIcon name={iconName} size={16} />
              </span>
              <div className="ol-check__body">
                <div className="ol-check__title">
                  <InlineText text={item.title} />
                </div>
                {item.note ? (
                  <div className="ol-check__note">
                    <InlineText text={item.note} />
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const CALLOUT_ICONS: Record<CalloutKind, SolarIconName> = {
  note: "info-circle-linear",
  tip: "magic-stick-2-linear",
  warning: "bell-linear",
  caution: "bug-linear",
  important: "shield-check-linear",
  summary: "documents-linear",
};

export function CalloutCard({
  data,
  children,
}: {
  data: CalloutCardData;
  children?: ReactNode;
}) {
  const iconName = CALLOUT_ICONS[data.kind] ?? "info";
  return (
    <blockquote
      className="ol-callout"
      data-ol-callout={data.kind}
      data-kind={data.kind}
      role="note"
      aria-label={`${data.kind.toUpperCase()}: ${data.title}`}
    >
      <header className="ol-callout__head">
        <SolarIcon name={iconName} size={15} className="ol-callout__icon" />
        <span className="ol-callout__title">
          <InlineText text={data.title} />
        </span>
      </header>
      {children ?? (data.body ? <p><InlineText text={data.body} /></p> : null)}
    </blockquote>
  );
}

export function renderParsedCard(payload: ParsedCardPayload, children?: ReactNode): ReactNode {
  switch (payload.kind) {
    case "summary":
      return <SummaryCard data={payload.data} />;
    case "kpi":
      return <KpiCard items={payload.data} />;
    case "cards":
      return <CardsGrid items={payload.data} />;
    case "spec":
      return <SpecCard data={payload.data} />;
    case "compare":
      return <CompareCard data={payload.data} />;
    case "steps":
      return <StepsCard items={payload.data} />;
    case "check":
      return <CheckCard items={payload.data} />;
    case "callout":
      return <CalloutCard data={payload.data}>{children}</CalloutCard>;
  }
}

export interface CardViewProps {
  /** 已解析的卡片载荷，或传入 fenceType + raw 自动解析 */
  payload?: ParsedCardPayload;
  fenceType?: string;
  raw?: string;
  streaming?: boolean;
  closed?: boolean;
  children?: ReactNode;
}

/**
 * 信息卡片隔离渲染壳：每张卡片内部包裹 `<ErrorBoundary scope="info-card" />`，
 * 渲染异常时优雅降级为纯文本代码块，绝不带崩对话流。
 */
export function CardView({
  payload,
  fenceType = "",
  raw = "",
  streaming = false,
  closed = true,
  children,
}: CardViewProps) {
  let resolved = payload;
  if (!resolved && fenceType) {
    const parsed = parseCardFence(fenceType, raw, { streaming, closed });
    if (parsed.ok) {
      resolved = parsed;
    }
  }

  if (!resolved) {
    return (
      <pre className="code-card code-card--plain">
        <code>{raw}</code>
      </pre>
    );
  }

  return (
    <ErrorBoundary
      scope="info-card"
      resetKeys={[resolved.kind, raw]}
      fallback={
        <pre className="code-card code-card--plain">
          <code>{raw || JSON.stringify(resolved.data, null, 2)}</code>
        </pre>
      }
    >
      {renderParsedCard(resolved, children)}
    </ErrorBoundary>
  );
}

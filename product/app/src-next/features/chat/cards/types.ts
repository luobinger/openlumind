/**
 * 8 类正文信息卡片（7 类围栏卡片 + Callout）的强类型 AST 模型与解析结果契约。
 * 纯 TypeScript 类型定义，不依赖 React。
 */

export const CARD_FENCE_TYPES = [
  "summary",
  "kpi",
  "cards",
  "spec",
  "compare",
  "steps",
  "check",
] as const;

export type KnownCardFenceType = (typeof CARD_FENCE_TYPES)[number];

export const CALLOUT_KINDS = [
  "note",
  "tip",
  "important",
  "warning",
  "caution",
  "summary",
] as const;

export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export type InfoCardKind = KnownCardFenceType | "callout";

export type KpiAccent = "title" | "accent" | "good" | "warn" | "meta";

export type StepStatus = "done" | "active" | "warn" | "pending";

export type CheckStatus = "pass" | "warn" | "fail" | "skip";

export interface SummaryCardData {
  title: string;
  meta: string;
  desc: string;
  tags: string[];
  icon: string;
}

export interface KpiCardItem {
  label: string;
  value: string;
  note: string;
  accent: KpiAccent;
  icon: string;
}

export interface CardsEntryItem {
  title: string;
  badges: string[];
  desc: string;
  meta: string;
  url: string;
  icon: string;
}

export interface SpecRow {
  key: string;
  value: string;
}

export interface SpecCardData {
  title: string;
  badge: string;
  icon: string;
  rows: SpecRow[];
}

export interface CompareColumn {
  title: string;
  recommended: boolean;
  points: string[];
}

export interface CompareCardData {
  columns: CompareColumn[];
}

export interface StepCardItem {
  status: StepStatus;
  title: string;
  meta: string;
  desc: string;
}

export interface CheckCardItem {
  status: CheckStatus;
  title: string;
  note: string;
}

export interface CalloutCardData {
  kind: CalloutKind;
  title: string;
  customTitle: boolean;
  body: string;
}

export type ParsedCardPayload =
  | { kind: "summary"; data: SummaryCardData }
  | { kind: "kpi"; data: KpiCardItem[] }
  | { kind: "cards"; data: CardsEntryItem[] }
  | { kind: "spec"; data: SpecCardData }
  | { kind: "compare"; data: CompareCardData }
  | { kind: "steps"; data: StepCardItem[] }
  | { kind: "check"; data: CheckCardItem[] }
  | { kind: "callout"; data: CalloutCardData };

export type CardParseFailureReason =
  | "streaming_unclosed"
  | "unknown_fence"
  | "malformed"
  | "depth_exceeded";

export type CardParseResult =
  | ({ ok: true } & ParsedCardPayload)
  | {
      ok: false;
      reason: CardParseFailureReason;
      fallbackCode: {
        lang: string;
        code: string;
      };
    };

export interface CardParseOptions {
  /** 是否处于流式输出阶段 */
  streaming?: boolean;
  /** 围栏是否已闭合；若 streaming=true 且 closed=false，跳过卡片化防闪烁 */
  closed?: boolean;
}

export interface CardInlineToken {
  type: "text" | "strong" | "code";
  text: string;
}

/**
 * 8 类正文信息卡片微内核插件注册表桥接层。
 * 通过 `registerDefaultCardRenderers(registry)` 将 7 类围栏卡片 + Callout 以插件形态注册到
 * `ContributionRegistry<CardRendererContribution>`，新增第 9 类卡片无需修改主渲染循环。
 */

import { createElement, type ReactNode } from "react";
import type {
  CardRenderContext,
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { DisposableStore, type Disposable } from "../../../shared/disposable";
import { parseCalloutLines, parseCardFence } from "./cardParser";
import { CardView } from "./CardView";
import {
  CARD_FENCE_TYPES,
  type KnownCardFenceType,
  type ParsedCardPayload,
} from "./types";

function renderFromFenceContext(
  fenceType: KnownCardFenceType,
  ctx: CardRenderContext,
): ReactNode {
  if (ctx.data && typeof ctx.data === "object" && "kind" in ctx.data) {
    const payload = ctx.data as ParsedCardPayload;
    if (payload.kind === fenceType) {
      return createElement(CardView, { payload, raw: ctx.raw });
    }
  }
  const parsed = parseCardFence(fenceType, ctx.raw);
  if (parsed.ok) {
    return createElement(CardView, { payload: parsed, raw: ctx.raw });
  }
  return createElement(
    "pre",
    { className: "code-card code-card--plain" },
    createElement("code", null, ctx.raw),
  );
}

function renderCalloutFromContext(ctx: CardRenderContext): ReactNode {
  if (ctx.data && typeof ctx.data === "object" && "kind" in ctx.data) {
    const payload = ctx.data as ParsedCardPayload & { children?: ReactNode };
    if (payload.kind === "callout") {
      return createElement(CardView, { payload, raw: ctx.raw }, payload.children);
    }
  }
  const parsed = parseCalloutLines(ctx.raw.replace(/\r\n?/g, "\n").split("\n"));
  if (parsed) {
    return createElement(CardView, {
      payload: { kind: "callout", data: parsed },
      raw: ctx.raw,
    });
  }
  return createElement("blockquote", null, ctx.raw);
}

/**
 * 注册全部 8 类默认信息卡片渲染器（7 类围栏卡片 + Callout），返回统一 `Disposable` 支持热卸载。
 */
export function registerDefaultCardRenderers(
  registry: ContributionRegistry<CardRendererContribution>,
): Disposable {
  const store = new DisposableStore();

  CARD_FENCE_TYPES.forEach((fenceType, idx) => {
    store.add(
      registry.register({
        id: `ol.card.${fenceType}`,
        fenceType,
        order: idx,
        priority: 0,
        render: (ctx) => renderFromFenceContext(fenceType, ctx),
      }),
    );
  });

  store.add(
    registry.register({
      id: "ol.card.callout",
      fenceType: "callout",
      order: CARD_FENCE_TYPES.length,
      priority: 0,
      render: renderCalloutFromContext,
    }),
  );

  return store;
}

/**
 * 从微内核注册表中按 `fenceType` 解析最高优先级的卡片渲染器（支持自定义第 9 类卡片扩展）。
 */
export function resolveCardRenderer(
  registry: ContributionRegistry<CardRendererContribution>,
  fenceType: string,
): CardRendererContribution | undefined {
  const normalized = String(fenceType || "").trim().toLowerCase();
  if (!normalized) return undefined;

  let best: CardRendererContribution | undefined;
  for (const item of registry.list()) {
    if (item.fenceType.toLowerCase() !== normalized) continue;
    if (!best || (item.priority ?? 0) > (best.priority ?? 0)) {
      best = item;
    }
  }
  return best;
}

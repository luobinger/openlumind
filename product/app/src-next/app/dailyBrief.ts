/**
 * 空会话「每天一张提醒卡」的数据组装。
 * 只读取真实断流草稿、会话标题与后台定时槽状态，不生成虚假日程。
 */

import type { PendingStreamDraft } from "../features/chat/engine";
import type { DailyBriefItem } from "../features/chat";
import type { AgentBackgroundScheduleView } from "../features/settings";
import type { TranslateParams } from "../shared/i18n";

export interface DailyBriefInput {
  readonly enabled: boolean;
  readonly isDesktop: boolean;
  readonly pendingDrafts: readonly PendingStreamDraft[];
  readonly sessions: readonly { readonly id: string; readonly title?: string }[];
  readonly schedule: AgentBackgroundScheduleView | null | undefined;
  readonly locale: string;
  readonly t: (key: string, params?: TranslateParams) => string;
}

export function buildDailyBriefItems(input: DailyBriefInput): DailyBriefItem[] | undefined {
  if (!input.enabled) return undefined;
  const items: DailyBriefItem[] = [];
  if (!input.isDesktop) return items;
  for (const draft of input.pendingDrafts) {
    const sessionTitle = input.sessions.find((item) => item.id === draft.sessionId)?.title;
    const preview = (draft.text || draft.reasoning || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    items.push({
      id: `draft:${draft.sessionId}`,
      label: input.t("agent.pendingDrafts.label"),
      detail: sessionTitle && preview ? `${sessionTitle} · ${preview}` : sessionTitle || preview,
    });
  }
  if (input.schedule) {
    const schedule = input.schedule;
    let detail: string;
    if (!schedule.enabled || schedule.state === "paused") {
      detail = input.t("agent.schedules.paused");
    } else if (schedule.state === "running" || schedule.state === "claimed") {
      detail = input.t("agent.schedules.running");
    } else if (typeof schedule.wakeAt === "number" && schedule.wakeAt > 0) {
      const when = new Intl.DateTimeFormat(input.locale, {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(schedule.wakeAt * 1000));
      detail = input.t("agent.schedules.next", { time: when });
    } else {
      detail = schedule.state || input.t("agent.schedules.unknown");
    }
    items.push({ id: "schedule", label: input.t("agent.schedules.label"), detail });
  }
  return items;
}

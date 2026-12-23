/**
 * 把用户在当前设置里选的语言、国家/地区、时区与主动性，组装成每轮都可重算的模型提示片段。
 *
 * 为什么不缓存到构造时：设置页改完“下一句话起生效”是旧版契约；缓存会让用户改完设置
 * 仍要重开会话，和界面提示矛盾。这里只依赖纯数据和 Intl，便于单测覆盖。
 */

import type {
  CountryPreference,
  GeneralSettingsState,
  WorkflowScale,
} from "../features/settings/settingsPrefs";
import { buildVoiceStylePrompt, type VoiceStyle } from "../features/chat/markdown/voiceStylePrompt";

const COUNTRY_NAMES_ZH: Readonly<Record<string, string>> = {
  CN: "中国",
  US: "美国",
  GB: "英国",
  JP: "日本",
  KR: "韩国",
  DE: "德国",
  ES: "西班牙",
  PT: "葡萄牙",
  BR: "巴西",
  RU: "俄罗斯",
  CA: "加拿大",
  AU: "澳大利亚",
  SG: "新加坡",
};

const TIMEZONE_COUNTRY: Readonly<Record<string, string>> = {
  "Asia/Shanghai": "CN",
  "Asia/Chongqing": "CN",
  "Asia/Harbin": "CN",
  "Asia/Urumqi": "CN",
  "Asia/Tokyo": "JP",
  "Asia/Seoul": "KR",
  "Asia/Singapore": "SG",
  "Europe/London": "GB",
  "Europe/Berlin": "DE",
  "Europe/Madrid": "ES",
  "Europe/Lisbon": "PT",
  "Europe/Moscow": "RU",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
  "America/Toronto": "CA",
  "America/Sao_Paulo": "BR",
  "Australia/Sydney": "AU",
  "Australia/Melbourne": "AU",
};

export function currentTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function currentUtcOffsetMinutes(now: Date = new Date()): number {
  return -now.getTimezoneOffset();
}

function countryFromTimeZone(timeZone: string): string | null {
  return TIMEZONE_COUNTRY[timeZone] ?? null;
}

/** 设置是 auto 时，只从真实时区推断；推不出来就返回 null，不编造地区。 */
export function resolveCountryCode(
  country: CountryPreference,
  timeZone: string = currentTimeZone(),
): string | null {
  if (country && country !== "auto") return country;
  return countryFromTimeZone(timeZone);
}

export function buildLocalePreferenceBlock(
  settings: Pick<GeneralSettingsState, "language" | "country"> | null | undefined,
  timeZone: string = currentTimeZone(),
): string {
  if (!settings) return "";
  const localeLabel = settings.language === "en-US" ? "English" : "简体中文";
  const code = resolveCountryCode(settings.country, timeZone);
  const countryText = code
    ? `${COUNTRY_NAMES_ZH[code] ?? code}（${code}）`
    : "跟随系统（未能从当前时区判定）";
  return (
    `\n\n【全局语言与区域偏好】用户选择的软件语言是：${localeLabel}（${settings.language}）；` +
    `国家/地区是：${countryText}；时区：${timeZone}。` +
    "除非用户本轮明确要求换语言，所有解释、计划、错误说明、工具摘要、最终回答都使用该语言；" +
    "涉及价格、时间、地点、法律、商店、旅行、餐饮、支付、单位、区域数据和本地化建议时，优先按该国家/地区理解；" +
    "代码、命令、API 名称、文件路径和原文引用保持原样。"
  );
}

export function buildInitiativePrompt(
  settings: Pick<GeneralSettingsState, "proactivity"> | null | undefined,
): string {
  if (settings?.proactivity !== "high") return "";
  return (
    "\n\n【主动性：高】完成用户明确要求之后，可以顺手做完可逆的收尾：" +
    "运行相关测试、修复这次改动引起的失败、把同一类明显问题在同处一并处理。" +
    "不要因为这类可撤回的收尾停下来请示；但凡会改变用户原本要的东西、会外发内容、" +
    "会产生费用或涉及破坏性操作，仍然按审批与安全门禁处理。"
  );
}

export function buildWorkflowScalePrompt(
  settings:
    | (Pick<GeneralSettingsState, "dynamicWorkflows" | "workflowScale"> & {
        readonly agentTeam?: boolean;
      })
    | null
    | undefined,
  ultracodeActive: boolean,
): string {
  if (!settings?.dynamicWorkflows) return "";
  if (settings.agentTeam === false) return "";
  const limits: Record<WorkflowScale, string> = {
    small: "小（一次大约 5 个子智能体以内）",
    medium: "中（一次大约 10 个子智能体以内）",
    large: "大（一次大约 50 个子智能体以内）",
    unrestricted: "不限",
  };
  const triggered = ultracodeActive
    ? "用户本轮消息含 ultracode 关键词，这一轮应使用 run_subagent 工具的 tasks 数组并行编排只读子智能体。"
    : "只有用户明确要求并行调查或编排一批智能体时，才使用 run_subagent 工具的 tasks 数组。";
  return (
    `\n\n【动态工作流】${triggered}工作流规模偏好：${limits[settings.workflowScale]}；` +
    "用户在本轮明确指定规模时以用户为准。子智能体只做只读调查，写文件与命令仍由主循环执行并走安全门禁；" +
    "run_subagent 单次最多接收 4 项任务，需要更多时分成多轮调用。"
  );
}

export function ultracodeRequested(
  prompt: string,
  settings: Pick<GeneralSettingsState, "dynamicWorkflows" | "ultracodeKeyword"> | null | undefined,
): boolean {
  if (!settings?.dynamicWorkflows || !settings.ultracodeKeyword) return false;
  return /\bultracode\b/i.test(prompt);
}

/** 每轮模型请求的偏好提示拼装（语气、语言地区、主动性、动态工作流）。 */
export function buildTurnPreferencePrompt(
  settings: GeneralSettingsState | null | undefined,
  voiceStyle: VoiceStyle,
  userText: string,
): string {
  return [
    buildVoiceStylePrompt(voiceStyle),
    buildLocalePreferenceBlock(settings),
    buildInitiativePrompt(settings),
    buildWorkflowScalePrompt(settings, ultracodeRequested(userText, settings)),
  ].join("");
}

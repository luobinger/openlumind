/**
 * 对话风格（`voiceStyle`）提示词策略构建器（承接 `product/release/frontend/patch_voice_style.py`）。
 *
 * 硬契约不变量：
 * `natural` / `playful` 仅修饰口语语气与亲和度，严禁注入禁用 Markdown 标题、粗体、列表、
 * 代码块或 `ol-*` 信息卡片的压制性指令。
 */

export type VoiceStyle = "default" | "professional" | "natural" | "playful";

export const FORBIDDEN_VOICE_SUPPRESSION_PHRASES = [
  "no markdown headings",
  "no **bold**",
  "no numbered sections",
  "paragraphs of talk",
  "this wins",
] as const;

const VOICE_STYLE_PROMPTS: Record<VoiceStyle, string> = {
  default: "",
  professional:
    'Conversation style "professional" is active. Keep wording clear, concise, and direct without assistant filler, and follow the system Markdown layering contract (## headings, **bold** lead-ins/highlights, lists, callouts, and ol-* cards).',
  natural:
    'Conversation style "natural" is active. Talk to the user like a real person face to face: plain everyday words, the point first, no assistant filler — and still every point that matters. Tone only shapes wording: short 1–2 line replies stay plain prose, while longer multi-point answers, plans, steps, or comparisons follow the system Markdown layering contract (## headings, **bold** lead-ins/highlights, lists, callouts, and ol-* cards).',
  playful:
    'Conversation style "playful" is active. Talk to the user like a real person with a sense of humor: plain words, a joke or a meme where it lands, no assistant filler — and still the full answer. Tone only shapes wording: short 1–2 line replies stay plain prose, while longer multi-point answers, plans, steps, or comparisons follow the system Markdown layering contract (## headings, **bold** lead-ins/highlights, lists, callouts, and ol-* cards).',
};

/**
 * 构建对应对话风格的提示词指令；`natural` 与 `playful` 绝不压制 Markdown 分层排版。
 */
export function buildVoiceStylePrompt(style: VoiceStyle = "default"): string {
  return VOICE_STYLE_PROMPTS[style] ?? "";
}

/**
 * 检测提示词中是否意外混入压制 Markdown 分层排版的禁用短语。
 */
export function findVoiceSuppressionViolations(prompt: string): string[] {
  const lower = String(prompt ?? "").toLowerCase();
  const hits: string[] = [];
  for (const phrase of FORBIDDEN_VOICE_SUPPRESSION_PHRASES) {
    if (lower.includes(phrase)) {
      hits.push(phrase);
    }
  }
  return hits;
}

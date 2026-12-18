/**
 * 安全 Markdown 管线与 `voiceStyle` 语气解耦薄聚合导出。
 */

export { MarkdownView, type MarkdownViewProps } from "./MarkdownView";
export {
  parseInlines,
  parseMarkdown,
  type InlineNode,
  type ListItemNode,
  type MarkdownBlock,
  type MarkdownParseOptions,
  type TableAlign,
} from "./markdownParser";
export {
  FORBIDDEN_VOICE_SUPPRESSION_PHRASES,
  buildVoiceStylePrompt,
  findVoiceSuppressionViolations,
  type VoiceStyle,
} from "./voiceStylePrompt";

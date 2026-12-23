const range = (start: number, end: number): number[] =>
  Array.from({ length: end - start + 1 }, (_, index) => start + index);

const sizes = range(8, 48);
const toggle = [false, true] as const;
const CJK_FALLBACK =
  'PingFang SC, Microsoft YaHei UI, Microsoft YaHei, Noto Sans CJK SC, Source Han Sans SC';

export const editorChoices = {
  font: [
    "default",
    "SF Mono",
    "Menlo",
    "Monaco",
    "System Monospace",
  ],
  fontSize: sizes,
  lineHeight: range(0, 60),
  wordWrap: ["off", "on", "wordWrapColumn", "bounded"] as const,
  tabSize: range(1, 8),
  renderWhitespace: ["none", "boundary", "selection", "trailing", "all"] as const,
  cursorBlinking: ["blink", "smooth", "phase", "expand", "solid"] as const,
  minimap: toggle,
  stickyScroll: toggle,
  bracketPairColorization: toggle,
  autoSave: toggle,
  autoFixTypos: toggle,
  autoRenameChinese: toggle,
  inlineCompletion: toggle,
  terminalFontSize: sizes,
  terminalLineHeight: [1, 1.2, 1.4, 1.6, 1.8, 2],
  scrollback: [1000, 5000, 10000, 30000, 100000, 500000, 1000000],
} as const;

export type EditorPreferences = {
  readonly [Key in keyof typeof editorChoices]: typeof editorChoices[Key][number];
};

export const defaultEditor: EditorPreferences = Object.freeze({
  font: "default", fontSize: 13, lineHeight: 0, wordWrap: "off", tabSize: 4,
  renderWhitespace: "selection", cursorBlinking: "smooth", minimap: true,
  stickyScroll: true, bracketPairColorization: true,
  autoSave: true,
  autoFixTypos: false, autoRenameChinese: false, inlineCompletion: true,
  terminalFontSize: 13, terminalLineHeight: 1.4, scrollback: 100000,
});

export function readEditorPreferences(input: unknown): EditorPreferences {
  if (!input || typeof input !== "object") return defaultEditor;
  const values = input as Record<string, unknown>;
  const result = { ...defaultEditor };
  for (const key of Object.keys(editorChoices) as Array<keyof EditorPreferences>) {
    const allowed: readonly unknown[] = editorChoices[key];
    if (allowed.includes(values[key])) Object.assign(result, { [key]: values[key] });
  }
  return result;
}

export function monacoOptions(prefs: EditorPreferences) {
  const fontFamily = prefs.font === "System Monospace"
    ? `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, ${CJK_FALLBACK}, monospace`
    : prefs.font === "default"
      // 旧版「默认 · SF Mono」跟随 macOS 的等宽默认栈，不把 SF Mono 当成可缺失的
      // 绝对字体名：未安装 SF Mono 的机器仍要落到系统等宽字体，避免回退到比例字体。
      ? `"SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, ${CJK_FALLBACK}, monospace`
      : `"${prefs.font}", ui-monospace, SFMono-Regular, Menlo, Consolas, ${CJK_FALLBACK}, monospace`;
  return {
    fontFamily,
    fontSize: prefs.fontSize,
    lineHeight: prefs.lineHeight,
    tabSize: prefs.tabSize,
    // 旧版用 detectIndentation(true, tabSize)：打开外部文件时按文件自身缩进推断，
    // 关闭后 4 空格项目会出现整篇缩进错位。显式 tabSize 仍会通过 model.updateOptions 同步。
    detectIndentation: true,
    wordWrap: prefs.wordWrap,
    renderWhitespace: prefs.renderWhitespace,
    cursorBlinking: prefs.cursorBlinking,
    minimap: { enabled: prefs.minimap },
    stickyScroll: { enabled: prefs.stickyScroll },
    bracketPairColorization: { enabled: prefs.bracketPairColorization },
  };
}

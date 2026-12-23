/**
 * 代码围栏折叠与复制状态的纯函数规则。
 *
 * 旧版 OL 在正文超过 16 行时折叠完整代码块，流式阶段保持展开；用户亲手
 * 展开/收起后，意图必须压过“完成即折叠”的默认值。
 */

export const CODE_BLOCK_FOLD_LINES = 16;

export type CodeBlockFoldIntent = "expanded" | "collapsed";

export function countCodeBlockLines(code: string): number {
  return String(code ?? "").replace(/\n$/, "").split("\n").length;
}

export function isFoldableCodeBlock(code: string): boolean {
  return countCodeBlockLines(code) > CODE_BLOCK_FOLD_LINES;
}

export interface CodeBlockFoldStateInput {
  readonly foldable: boolean;
  readonly streaming: boolean;
  readonly intent?: CodeBlockFoldIntent | null;
}

export function resolveCodeBlockCollapsed({
  foldable,
  streaming,
  intent = null,
}: CodeBlockFoldStateInput): boolean {
  if (!foldable) return false;
  if (intent === "expanded") return false;
  if (intent === "collapsed") return true;
  return !streaming;
}

export function nextCodeBlockFoldIntent(collapsed: boolean): CodeBlockFoldIntent {
  return collapsed ? "expanded" : "collapsed";
}

const MAX_REMEMBERED_INTENTS = 200;
const foldIntentMemory = new Map<string, CodeBlockFoldIntent>();

function intentKey(scopeKey: string, code: string): string {
  return `${scopeKey}\u0000${code}`;
}

export function readCodeBlockFoldIntent(
  scopeKey: string | undefined,
  code: string,
): CodeBlockFoldIntent | null {
  if (!scopeKey) return null;
  const key = intentKey(scopeKey, code);
  const intent = foldIntentMemory.get(key);
  if (!intent) return null;
  foldIntentMemory.delete(key);
  foldIntentMemory.set(key, intent);
  return intent;
}

export function rememberCodeBlockFoldIntent(
  scopeKey: string | undefined,
  code: string,
  intent: CodeBlockFoldIntent,
): void {
  if (!scopeKey) return;
  const key = intentKey(scopeKey, code);
  foldIntentMemory.delete(key);
  foldIntentMemory.set(key, intent);
  while (foldIntentMemory.size > MAX_REMEMBERED_INTENTS) {
    const oldest = foldIntentMemory.keys().next().value;
    if (oldest === undefined) break;
    foldIntentMemory.delete(oldest);
  }
}

export function forgetCodeBlockFoldIntents(scopeKey: string): void {
  const prefix = `${scopeKey}\u0000`;
  for (const key of Array.from(foldIntentMemory.keys())) {
    if (key.startsWith(prefix)) foldIntentMemory.delete(key);
  }
}

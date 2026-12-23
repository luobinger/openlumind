/**
 * Minimal keyboard-event shape used by React and native listeners.
 *
 * `keyCode === 229` is the WebKit/Safari signal for an event produced while an
 * input method is composing. React does not always expose `isComposing` on the
 * native event in that path, so checking both is required for Chinese input.
 */
export interface ImeKeyboardEventLike {
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly nativeEvent?: {
    readonly isComposing?: boolean;
    readonly keyCode?: number;
  };
}

export function isImeComposing(event: ImeKeyboardEventLike | null | undefined): boolean {
  if (!event) return false;
  const native = event.nativeEvent;
  return Boolean(event.isComposing || native?.isComposing || event.keyCode === 229 || native?.keyCode === 229);
}

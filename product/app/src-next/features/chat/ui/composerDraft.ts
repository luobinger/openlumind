import type { ChatStore } from "../engine";
import type { ChatAttachment } from "./attachments";

interface Draft {
  text: string;
  attachments: readonly ChatAttachment[];
  error: string | null;
}

const emptyDraft: Draft = { text: "", attachments: [], error: null };

export function createComposerDraft() {
  let state = emptyDraft;
  const listeners = new Set<() => void>();
  const update = (patch: Partial<Draft>) => {
    state = { ...state, ...patch };
    for (const notify of listeners) notify();
  };
  return {
    getSnapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    update,
    clear: () => update(emptyDraft),
  };
}

const drafts = new WeakMap<ChatStore, ReturnType<typeof createComposerDraft>>();

export function composerDraftFor(store: ChatStore) {
  let draft = drafts.get(store);
  if (!draft) {
    draft = createComposerDraft();
    drafts.set(store, draft);
  }
  return draft;
}

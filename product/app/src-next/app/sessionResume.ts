import { createStorageAdapter, type StorageLike } from "../core/storage";
import type { SessionsStore } from "../features/sessions";
import type { WorkspaceStore } from "../features/workspace";
import { DisposableStore, toDisposable } from "../shared/disposable";
import type { ChatOrchestrator } from "./chatOrchestrator";

const KEY = "openlumind.last-session.v1";

// 只记住索引中已存在、且重放成功的会话。恢复指针不能授予目录权限或触发工具执行。
export function bindSessionResume(
  chat: Pick<ChatOrchestrator, "getState" | "subscribeMeta" | "store">,
  sessions: Pick<SessionsStore, "getSnapshot" | "subscribe" | "loadSessions" | "setActiveSession">,
  workspace: Pick<WorkspaceStore, "getSnapshot" | "restoreLastWorkspace">,
  storage?: StorageLike | null,
) {
  const lifetime = new DisposableStore();
  const prefs = createStorageAdapter(storage);
  const saved = prefs.readJson<{ id: string; root: string } | null>(KEY, null);
  const initial = chat.getState().sessionId;
  let committed = initial;
  let remembered: string | undefined;
  function remember() {
    const state = sessions.getSnapshot();
    if (state.error || state.loading || state.activeSessionId !== committed || remembered === committed) return;
    const row = state.sessions.find(s => s.id === committed);
    const root = workspace.getSnapshot().rootPath ?? "";
    if (!row || row.isClosed || state.deletedSessionIds.includes(committed) || (row.project && row.project !== root)) return;
    if (prefs.writeJson(KEY, { id: committed, root }).ok) remembered = committed;
  }
  lifetime.add(chat.subscribeMeta(() => {
    committed = chat.getState().sessionId;
    remember();
  }));
  lifetime.add(toDisposable(sessions.subscribe(remember)));

  // 等目录白名单和墓碑表均就绪。慢启动不能抢走用户已选中的会话或已开始的对话。
  void Promise.all([workspace.restoreLastWorkspace(), sessions.loadSessions()]).then(([restored]) => {
    if (lifetime.isDisposed || !saved || !saved.id || committed !== initial) return;
    const state = sessions.getSnapshot();
    const root = workspace.getSnapshot().rootPath ?? "";
    if (state.loading || state.error || state.activeSessionId !== initial || state.jumpTarget ||
        chat.store.getSnapshot().messages.length || saved.root !== root || (root && !restored)) return;
    const row = state.sessions.find(s => s.id === saved.id);
    if (!row || row.isClosed || state.deletedSessionIds.includes(row.id) || (row.project && row.project !== root)) return;
    sessions.setActiveSession(row.id);
  }).catch(() => console.warn("无法恢复上次会话，已保留当前窗口。"));
  return lifetime;
}

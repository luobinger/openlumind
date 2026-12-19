import { ipc } from "../core/ipc";
import type { SessionsStore } from "../features/sessions";
import { DisposableStore, toDisposable } from "../shared/disposable";
import type { ChatOrchestrator } from "./chatOrchestrator";

// Rust 判活窗口为两分钟。一次长 IPC 只挂起一次续约，不积压定时任务。
const HEARTBEAT_MS = 30_000;

export function bindSessionPresence(
  chat: Pick<ChatOrchestrator, "getState" | "subscribeMeta">,
  sessions: Pick<SessionsStore, "getSnapshot" | "subscribe">,
  registry: Pick<typeof ipc.sessionRegistry, "put" | "beat" | "remove"> = ipc.sessionRegistry,
) {
  const lifetime = new DisposableStore();
  let desired: string | null = null;
  let held: string | null = null;
  let busy = false;

  // put 与释放必须串行。A → B → A 时，旧 remove 不能越过第二次 put。
  async function reconcile() {
    if (busy) return;
    busy = true;
    let target = desired;
    try {
      do {
        target = desired;
        const id = held;
        if (id && id !== desired) {
          await registry.remove({ sessionId: id });
          held = null;
        } else if (id) {
          const missing = await registry.beat({ sessionIds: [id] });
          if (desired === id && missing.includes(id)) held = null;
        } else if (target) {
          // 名册会生成外部可读文件，只发送标识，不带标题、项目路径或正文。
          await registry.put({ record: { sessionId: target } });
          held = target;
        }
      } while (held !== desired);
    } catch {
      console.warn("当前窗口的会话名册同步失败");
    } finally {
      busy = false;
      // 在途 IPC 失败也要消费期间发生的切换/关闭，尤其关闭后已没有下次心跳。
      if (target !== desired && held !== desired) void reconcile();
    }
  }

  // Sidebar 也能发 session:selected。只有历史重放成功后宿主才真正持有新会话。
  let current = chat.getState().sessionId;
  const sync = () => {
    const { activeSessionId, deletedSessionIds } = sessions.getSnapshot();
    const next = activeSessionId && !deletedSessionIds.includes(current) ? current : null;
    if (next === desired) return;
    desired = next;
    void reconcile();
  };
  lifetime.add(chat.subscribeMeta(() => {
    current = chat.getState().sessionId;
    sync();
  }));
  lifetime.add(toDisposable(sessions.subscribe(sync)));
  const timer = setInterval(() => void reconcile(), HEARTBEAT_MS);
  lifetime.add(toDisposable(() => {
    clearInterval(timer);
    desired = null;
    void reconcile();
  }));
  sync();
  return lifetime;
}

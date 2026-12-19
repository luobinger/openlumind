// AL ask_user 真实生产组件夹具：挂载真实 ChatOrchestrator + 桌面工具分发器 +
// ask_user 队列 + AskUserDialog + ChatStreamView。只连接本机 ?gateway= 协议夹具，
// 不接真实模型/凭据/用户目录；生产接线见 src-next/app/bootstrap.ts 与 App.tsx。
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src-next/styles/index.css";
import { ChatOrchestrator } from "../../src-next/app/chatOrchestrator";
import { createAskUserQueue } from "../../src-next/app/askUserQueue";
import { GatewayClient } from "../../src-next/core/gateway";
import { MemoryStorage } from "../../src-next/core/storage";
import { createDesktopToolDispatch } from "../../src-next/features/agent/desktopToolDispatch";
import { AskUserDialog, ChatStreamView } from "../../src-next/features/chat";
import type { ChatExecutionMode } from "../../src-next/features/chat/engine";

const params = new URLSearchParams(window.location.search);
const gatewayBase = params.get("gateway") || "http://127.0.0.1:1";
const initialSession = params.get("session") || "session-a";

interface TurnRecord {
  text: string;
  done: boolean;
  outcome: string | null;
  receipts?: unknown;
  error?: string;
}

interface OutcomeRecord {
  status: string;
  answers?: unknown;
  reason?: string;
}

const queue = createAskUserQueue();
let activeSessionId = initialSession;
const turnLog: TurnRecord[] = [];
const outcomes: Record<string, OutcomeRecord> = {};
const questionControllers = new Map<string, AbortController>();
const queueCalls: Array<{ sessionId: string | null; operationId: string; questionCount: number }> = [];

const gatewayClient = new GatewayClient({ baseUrl: gatewayBase });
const dispatch = createDesktopToolDispatch({
  getWorkspaceRoot: () => "/workspace",
  getSessionId: () => activeSessionId,
  ipcPorts: {},
  requestAskUser: (request, signal) => {
    queueCalls.push({
      sessionId: request.sessionId,
      operationId: request.operationId,
      questionCount: request.questions.length,
    });
    return queue.requestQuestions(request, signal);
  },
});
const orchestrator = new ChatOrchestrator({
  sessionId: initialSession,
  gatewayClient,
  model: "fixture-model",
  workspaceRoot: "/workspace",
  toolDispatch: dispatch,
  interactiveQuestionHost: true,
  wave3Deps: {
    storage: new MemoryStorage(),
    invoke: async () => ({ enabled: false }),
    notify: () => {},
  },
  snapshotLoader: async (id: string) => (id === "session-b" ? [] : null),
  transcriptLoader: async () => [],
});

let unmountRoot: (() => void) | null = null;

function sendTurn(text: string) {
  const record: TurnRecord = { text, done: false, outcome: null };
  turnLog.push(record);
  const index = turnLog.length - 1;
  void orchestrator.sendMessage(text).then((result) => {
    record.done = true;
    record.outcome = result.outcome;
    record.receipts = result.receipts;
  }).catch((error) => {
    record.done = true;
    record.error = String(error);
  });
  return index;
}

function askDirect(questions: unknown, tag = "default") {
  const controller = new AbortController();
  questionControllers.set(tag, controller);
  void queue.requestQuestions(
    {
      sessionId: activeSessionId,
      operationId: tag,
      questions: questions as Parameters<typeof queue.requestQuestions>[0]["questions"],
    },
    controller.signal,
  ).then((outcome) => {
    outcomes[tag] = outcome as OutcomeRecord;
  });
  return tag;
}

function Harness() {
  const [meta, setMeta] = useState(() => orchestrator.getState());
  const [queueItems, setQueueItems] = useState(() => queue.getQueue());

  useEffect(() => {
    const metaSub = orchestrator.subscribeMeta(() => setMeta(orchestrator.getState()));
    const queueSub = queue.subscribe(() => setQueueItems(queue.getQueue()));
    return () => {
      metaSub.dispose();
      queueSub();
    };
  }, []);

  const currentQuestion = queueItems[0] ?? null;
  const switchSession = (next: string) => {
    activeSessionId = next;
    void orchestrator.switchSession(next).then(() => setMeta(orchestrator.getState()));
  };
  const changeMode = (mode: ChatExecutionMode) => {
    orchestrator.setExecutionMode(mode);
    setMeta(orchestrator.getState());
  };
  const stopTurn = () => {
    orchestrator.stop("harness_stop");
    setMeta(orchestrator.getState());
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--ol-bg)] text-[var(--ol-ink)]">
      <div
        data-testid="harness-toolbar"
        className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--ol-line)] bg-[var(--ol-card)] px-2 py-1.5 text-[11px]"
      >
        <button type="button" data-testid="preset-standard" onClick={() => sendTurn("标准流程：请核对方案")}>标准提问</button>
        <button type="button" data-testid="preset-watch" onClick={() => sendTurn("watch 拒绝测试")}>watch 拒绝</button>
        <button type="button" data-testid="preset-preview" onClick={() => sendTurn("preview 拒绝测试")}>preview 拒绝</button>
        <button type="button" data-testid="preset-cancel" onClick={() => sendTurn("cancel 取消测试")}>取消流程</button>
        <button type="button" data-testid="switch-session-b" onClick={() => switchSession("session-b")}>切到会话 B</button>
        <button type="button" data-testid="switch-workspace" onClick={() => { orchestrator.setWorkspaceRoot("/workspace/changed"); setMeta(orchestrator.getState()); }}>切工作区</button>
        <button type="button" data-testid="mode-ask" onClick={() => changeMode("ask")}>切 Ask</button>
        <button type="button" data-testid="mode-plan" onClick={() => changeMode("plan")}>切 Plan</button>
        <button type="button" data-testid="stop-turn" onClick={stopTurn}>停止</button>
        <span data-testid="harness-meta" className="ml-auto font-mono text-[var(--ol-muted)]">
          {`${meta.sessionId} · ${meta.executionMode} · queue=${queueItems.length}`}
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <ChatStreamView
          store={orchestrator.store}
          voiceStyle="default"
          execution={meta.executionMode}
          onExecution={changeMode}
          onSend={(text) => { sendTurn(text); }}
          onStop={stopTurn}
          onChangeVoiceStyle={() => {}}
        />
      </div>
      <AskUserDialog
        request={currentQuestion}
        pendingCount={queueItems.length}
        onSubmit={(selections) => {
          if (currentQuestion) queue.resolve(currentQuestion.id, selections);
        }}
        onCancel={(reason) => {
          if (currentQuestion) queue.cancel(currentQuestion.id, reason);
        }}
      />
    </div>
  );
}

(window as unknown as { __askHarness: unknown }).__askHarness = {
  queue,
  ask: askDirect,
  abort: (tag: string, reason = "harness_aborted") => questionControllers.get(tag)?.abort(reason),
  getOutcome: (tag: string) => outcomes[tag] ?? null,
  send: sendTurn,
  switchSession: async (next: string) => {
    activeSessionId = next;
    await orchestrator.switchSession(next);
    return orchestrator.getState().sessionId;
  },
  setMode: (mode: ChatExecutionMode) => {
    orchestrator.setExecutionMode(mode);
    return orchestrator.getState().executionMode;
  },
  setWorkspace: (root: string) => {
    orchestrator.setWorkspaceRoot(root);
    return orchestrator.getWorkspaceRoot();
  },
  stop: (reason = "harness_stop") => orchestrator.stop(reason),
  dispose: () => {
    orchestrator.dispose();
    queue.dispose();
    unmountRoot?.();
  },
  state: () => ({
    sessionId: orchestrator.getState().sessionId,
    mode: orchestrator.getState().executionMode,
    workspace: orchestrator.getWorkspaceRoot(),
    queue: queue.getQueue(),
    messages: orchestrator.store.getSnapshot().messages,
    turnLog,
    outcomes,
    queueCalls,
  }),
};

const root = createRoot(document.getElementById("root")!);
unmountRoot = () => root.unmount();
root.render(<Harness />);

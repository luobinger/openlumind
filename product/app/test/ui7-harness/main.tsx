// 仅测试用的真实组件挂载页：给需要受控 props/真实会话的 UI-7B/7C 交互回归使用。
// 不进入生产构建；页面只渲染 src-next 的真实组件与真实样式。
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src-next/styles/index.css";
import { ChatComposer } from "../../src-next/features/chat/ui/ChatComposer";
import { AssistantHeader } from "../../src-next/features/chat/ui/AssistantHeader";
import { Sidebar } from "../../src-next/features/sidebar/Sidebar";
import type { VoiceStyle } from "../../src-next/features/chat/markdown";

function ComposerHarness() {
  const [execution, setExecution] = useState<"ask" | "agent" | "plan">("agent");
  const [voiceStyle, setVoiceStyle] = useState<VoiceStyle>("default");
  const [compacts, setCompacts] = useState(0);
  const [sent, setSent] = useState("");
  return (
    <div style={{ width: "min(460px, 100vw)", height: 640, display: "flex", flexDirection: "column", marginLeft: "auto" }}>
      <div style={{ flex: 1 }} />
      <ChatComposer
        layout="docked"
        modelSlot={<button type="button" className="wb-model" title="选择模型">选择模型</button>}
        execution={execution}
        onExecution={(next) => setExecution(next)}
        status="idle"
        voiceStyle={voiceStyle}
        onChangeVoiceStyle={(next) => setVoiceStyle(next)}
        contextUsedTokens={64000}
        contextWindowTokens={128000}
        onCompact={() => setCompacts((count) => count + 1)}
        onSend={(text) => setSent(text)}
        onStop={() => {}}
      />
      <output data-testid="execution">{execution}</output>
      <output data-testid="voice">{voiceStyle}</output>
      <output data-testid="compacts">{compacts}</output>
      <output data-testid="sent">{sent}</output>
    </div>
  );
}

const SESSIONS = [
  { id: "s-alpha", title: "泵站流量复测", project: "/work/project-alpha", updatedAt: Date.now(), ageText: "now" },
  { id: "s-beta", title: "油温影响分析", project: "/work/project-alpha", updatedAt: Date.now() - 3600_000, ageText: "1h" },
  { id: "s-gamma", title: "外部项目讨论", project: "/work/project-beta", updatedAt: Date.now() - 86_400_000, ageText: "1d" },
];

function SidebarHarness() {
  const [active, setActive] = useState("s-alpha");
  const [actions, setActions] = useState("");
  return (
    <div style={{ display: "flex", height: 640, width: 520 }}>
      <Sidebar
        variant="history"
        sessions={SESSIONS}
        activeSessionId={active}
        workspaceRoot="/work/project-alpha"
        recentWorkspaces={[{ path: "/work/project-alpha" }, { path: "/work/project-beta" }]}
        onSelectSession={(id) => {
          setActive(id);
          setActions((prev) => `${prev}select:${id};`);
        }}
        onNewSession={() => {}}
        onNewSessionInFolder={() => {}}
        onOpenFolder={() => {}}
        onRenameSession={() => {}}
        onDeleteSession={() => {}}
        onForkSession={() => {}}
      />
      <output data-testid="active-session">{active}</output>
      <output data-testid="actions">{actions}</output>
    </div>
  );
}

const TABS = [
  { id: "t1", title: "会话一", project: "/work/project-alpha", active: false, closable: true },
  { id: "t2", title: "会话二", project: "/work/project-beta", active: true, closable: true },
  { id: "t3", title: "会话三", project: "/work/project-alpha", active: false, closable: true },
];

function HeaderHarness() {
  const [activeId, setActiveId] = useState("t2");
  const [log, setLog] = useState("");
  const tabs = TABS.map((tab) => ({ ...tab, active: tab.id === activeId }));
  return (
    <div style={{ width: 760 }}>
      <AssistantHeader
        tabs={tabs}
        onSelectTab={(id) => {
          setActiveId(id);
          setLog((prev) => `${prev}select:${id};`);
        }}
        onCloseTab={(id) => setLog((prev) => `${prev}close:${id};`)}
        onNew={() => setLog((prev) => `${prev}new;`)}
        title="会话二"
        history={<div data-testid="history-panel">历史面板内容</div>}
        open={() => {}}
      />
      <output data-testid="active-tab">{activeId}</output>
      <output data-testid="header-log">{log}</output>
    </div>
  );
}

const params = new URLSearchParams(window.location.search);
const which = params.get("case") || "composer";
const root = createRoot(document.getElementById("root")!);
root.render(
  which === "sidebar" ? <SidebarHarness />
    : which === "header" ? <HeaderHarness />
      : <ComposerHarness />,
);

import { useState } from "react";
import { SolarIcon } from "@/shared/icons";
import {
  AssistantHeader as ChatAssistantHeader,
  type AssistantHeaderProps,
} from "@/features/chat";
import { getAllMenuItems, type MenuActionId } from "./menus";
import type { AppearanceSettingsPort } from "@/features/settings/types";

export function QuickSettings({ port, open }: {
  port: AppearanceSettingsPort; open: (id: string) => void;
}) {
  const { themeMode, reading } = port.snapshot;
  return <>
    <div className="wb-controls">
      <div role="group" aria-label="界面主题">外观
        <div>{(["system", "light", "dark"] as const).map((value, i) =>
          <button key={value} aria-pressed={themeMode === value} onClick={() => port.onSetThemeMode(value)}>
            {["系统", "浅色", "深色"][i]}
          </button>)}</div>
      </div>
      <div role="group" aria-label="对话字号">对话字号
        <div>
          <button aria-label="减小对话字号" disabled={reading.size <= 14} onClick={() => port.onUpdate({ size: (reading.size - 1) as typeof reading.size })}>−</button>
          <output>{reading.size} px</output>
          <button aria-label="增大对话字号" disabled={reading.size >= 20} onClick={() => port.onUpdate({ size: (reading.size + 1) as typeof reading.size })}>+</button>
        </div>
      </div>
      <button data-dismiss onClick={() => open("reading")}>阅读设置<span>{reading.font}</span></button>
    </div>
    <button data-dismiss onClick={() => open("memory")}><SolarIcon name="bookmark" />记忆与规则</button>
    <button data-dismiss onClick={() => open("models")}><SolarIcon name="cpu" />模型管理</button>
    <button data-dismiss onClick={() => open("appearance")}><SolarIcon name="gear" />设置</button>
    <button data-dismiss onClick={() => open("layout")}><SolarIcon name="monitor" />界面模式</button>
  </>;
}

export function AssistantHeader(props: AssistantHeaderProps) {
  return <ChatAssistantHeader {...props} />;
}

export function Commands({ run, close }: { run: (action: MenuActionId) => void; close: () => void }) {
  const [query, setQuery] = useState("");
  const items = getAllMenuItems().filter(item => item.id !== "view.commands" && item.label.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="wb-shade" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <div role="dialog" aria-label="命令面板" className="wb-popup wb-commands">
      <input autoFocus placeholder="搜索命令" value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === "Enter" && items[0]) run(items[0].id); }} />
      {items.map(item => <button key={item.id} onClick={() => run(item.id)}>{item.label}<span>{item.shortcut}</span></button>)}
      {!items.length && <p>未找到命令</p>}
    </div>
  </div>;
}

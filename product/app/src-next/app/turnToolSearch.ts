import type { DynamicMcpToolSpec, ReceiptLike, ToolLoopMessage, ToolRequestPlan } from "../features/agent";
import { matchMcpTools, mcpSchema } from "../features/agent/toolSearch";

// 公开名会清洗、截短和消歧。同名换服务、换工具或改 schema，不得复用旧检索或旧审批。
function identity(tool: DynamicMcpToolSpec): string {
  return JSON.stringify([tool.server, tool.tool, tool.description, tool.parameters]);
}

// brain.enforce_final_tool_budget 先保留静态工具，再按 220 项 / 256 KiB 截断。
// 给当前静态首包和检索提示留出空间，避免承诺一个一定会被裁掉的工具。
function fitsWindow(tools: readonly DynamicMcpToolSpec[], staticCount: number) {
  if (tools.length + staticCount > 220) return false;
  const json = JSON.stringify(tools.map(mcpSchema));
  // Python 默认在 JSON 分隔符后加空格；字符串内的分隔符也按上界估计。
  return new TextEncoder().encode(json).length + (json.match(/[,:]/g)?.length ?? 0) <= (256 - 32) * 1024;
}

/** 每个 runTurn 单独持有。只由本批成功回执触发下一轮装配；不从对话文本恢复激活状态。 */
export class TurnToolSearch {
  private readonly active = new Map<string, string>();
  private readonly pending = new Map<unknown, { callId: string; names: string[] }>();
  // 空值表示这份回执曾经失效；即使服务恢复也不重新放出旧提示。
  private readonly results = new Map<unknown, Map<string, string> | null>();
  private readonly requested = new Map<string, string>();
  private readonly visible = new Set<string>();
  private staticCount = 0;

  advance(mode: string, tools: readonly DynamicMcpToolSpec[], history: readonly ToolLoopMessage[]) {
    if (this.results.size) {
      if (mode === "agent") this.current(tools);
      else this.invalidate(() => true, true);
    }
    if (mode === "agent" && this.pending.size) {
      for (let i = history.length - 1; i >= 0; i--) {
        const message = history[i];
        if (message?.role !== "tool") break;
        const { receipt, toolCallId, toolName } = message;
        const hit = this.pending.get(receipt.raw);
        if (!hit || hit.callId !== toolCallId || receipt.operationId !== toolCallId ||
            toolName !== "search_tools" || receipt.toolName !== toolName || receipt.status !== "executed" ||
            !receipt.ok || !receipt.attempted || receipt.failure || receipt.cancelled) continue;
        for (const name of hit.names) {
          const spec = this.requested.get(name);
          if (spec !== undefined) this.active.set(name, spec);
        }
      }
    }
    this.pending.clear();
    this.requested.clear();
    this.visible.clear();
    return new Set(this.active.keys());
  }

  // 桌面端最终反查可能比能力门禁更晚看到撤权。不能让同批读文件期间的恢复复活旧检索。
  revoke(name: string) {
    this.invalidate(candidate => candidate === name);
  }

  // 同时收紧本批声明、已激活项和发送提示；切换模式还要收回零命中的检索参数。
  private invalidate(stale: (name: string, spec: string) => boolean, hideAll = false) {
    for (const entries of [this.requested, this.active]) {
      for (const [name, spec] of entries) if (stale(name, spec)) entries.delete(name);
    }
    for (const [receipt, hits] of this.results) {
      if (hits && (hideAll || [...hits].some(([name, spec]) => stale(name, spec)))) this.results.set(receipt, null);
    }
  }

  // 仅收回失效的搜索提示，不动本地证据或工具调用号。调用号可能跨批复用，只认相邻结果。
  forReplay(history: readonly ToolLoopMessage[]): readonly ToolLoopMessage[] {
    if (![...this.results.values()].includes(null)) return history;
    const hidden = new Set<string>();
    const copy = [...history];
    for (let i = history.length - 1; i >= 0; i--) {
      const item = history[i]!;
      if (item.role === "tool") {
        if (item.toolName !== "search_tools" || this.results.get(item.receipt.raw) !== null) continue;
        hidden.add(item.toolCallId);
        const content = "检索时的权限或工具清单已变化，先前提示失效。请以本轮工具声明为准。";
        copy[i] = { ...item, receipt: { ...item.receipt, content } };
      } else {
        if (item.role === "assistant" && item.calls && hidden.size) {
          copy[i] = { ...item, calls: item.calls.map(call => call.name === "search_tools" && hidden.has(call.id)
            ? { ...call, args: {} } : call) };
        }
        hidden.clear();
      }
    }
    return copy;
  }

  bind(plan: ToolRequestPlan, tools: readonly DynamicMcpToolSpec[]) {
    this.staticCount = plan.staticTools.length;
    for (const tool of plan.dynamicTools) this.visible.add(tool.publicName);
    const loadable = new Set(plan.loadableTools);
    for (const tool of tools) {
      if (loadable.has(tool.publicName) || this.visible.has(tool.publicName)) {
        this.requested.set(tool.publicName, identity(tool));
      }
    }
  }

  /** 声明时、能力门禁和异步审批后取交集。即使刚命中，也不能在同批直接调用。 */
  private current(tools: readonly DynamicMcpToolSpec[]) {
    const snapshot = new Map<string, string | null>();
    for (const tool of tools) {
      const name = tool.publicName;
      snapshot.set(name, snapshot.has(name) ? null : identity(tool));
    }
    this.invalidate((name, spec) => snapshot.get(name) !== spec);
    return tools.filter(tool => this.requested.has(tool.publicName));
  }

  capability(tools: readonly DynamicMcpToolSpec[]) {
    const current = this.current(tools);
    return {
      dynamicMcpTools: current.filter(tool => this.visible.has(tool.publicName)),
      hasLoadableTools: current.some(tool => !this.visible.has(tool.publicName)),
    };
  }

  search(query: string, callId: string, tools: readonly DynamicMcpToolSpec[]): ReceiptLike {
    const current = this.current(tools);
    const loaded = new Set(this.visible);
    for (const hit of this.pending.values()) for (const name of hit.names) loaded.add(name);
    const selected = current.filter(tool => loaded.has(tool.publicName));
    const matches = matchMcpTools(query, current, loaded);
    const names: string[] = [];
    const existing: string[] = [];
    let skipped = 0;
    for (const tool of matches) {
      if (loaded.has(tool.publicName)) existing.push(tool.publicName);
      else if (fitsWindow([...selected, tool], this.staticCount)) {
        names.push(tool.publicName);
        selected.push(tool);
      } else skipped++;
    }
    const content = [
      names.length && `已选入下一轮候选：${names.join(", ")}。以届时权限和实际声明为准，未执行、未授权。`,
      existing.length && `已在当前窗口或本批已选中，不重复加载：${existing.join(", ")}。`,
      skipped && `${skipped} 项超过工具窗口预算，未加载。`,
      !matches.length && "当前可用的 MCP 工具中未找到匹配项，未加载。",
    ].filter(Boolean).join("\n");
    const receipt = { ok: true, attempted: true, mutated: false, status: "executed", content };
    if (names.length) this.pending.set(receipt, { callId, names });
    this.results.set(receipt, new Map([...names, ...existing].map(name => [name, this.requested.get(name)!])));
    return receipt;
  }
}

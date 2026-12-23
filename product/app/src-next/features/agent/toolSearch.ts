import { parseDynamicMcpToolName } from "./toolClassification";

export interface DynamicMcpToolSpec {
  readonly publicName: string;
  readonly server: string;
  readonly tool: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  /** 来自宿主 MCP 发现元数据的只读声明；绝不读取模型参数。 */
  readonly readOnlyHint?: boolean;
}

export function mcpSchema(tool: DynamicMcpToolSpec) {
  return {
    type: "function",
    function: { name: tool.publicName, description: tool.description, parameters: tool.parameters },
  };
}

const utf8 = new TextEncoder();

/** 与产品 _mcpServersForInitialWindow 同一双预算；按宿主的真实服务分组，不能反解清洗后的名字。 */
export function selectMcpWindow(
  mode: string,
  tools: readonly DynamicMcpToolSpec[],
  activated?: ReadonlySet<string>,
) {
  if (mode !== "agent") return { dynamicTools: mode === "ui" ? [...tools] : [], loadableTools: [] };
  const groups = new Map<string, DynamicMcpToolSpec[]>();
  for (const tool of tools) {
    // 只列出能通过现有动态调用门禁的公开名；不得把服务说明或任意目录名称拼进头。
    if (!/^mcp__[a-zA-Z0-9_-]{1,59}$/.test(tool.publicName) || !parseDynamicMcpToolName(tool.publicName)) continue;
    const group = groups.get(tool.server) ?? [];
    group.push(tool);
    groups.set(tool.server, group);
  }
  const ranked = [...groups].sort(([a, x], [b, y]) => x.length - y.length || (a < b ? -1 : a > b ? 1 : 0));
  let count = 8;
  let bytes = 12_000;
  const initial: DynamicMcpToolSpec[] = [];
  const deferred: DynamicMcpToolSpec[] = [];
  for (const [, group] of ranked) {
    group.sort((a, b) => a.publicName < b.publicName ? -1 : a.publicName > b.publicName ? 1 : 0);
    const size = group.length > count ? Infinity : utf8.encode(JSON.stringify(group.map(mcpSchema))).length;
    if (size > bytes) {
      deferred.push(...group);
      continue;
    }
    initial.push(...group);
    count -= group.length;
    bytes -= size;
  }
  // 激活不会占用开局名额，不能因为查了一个大服务就挤掉原先可用的小服务。
  const dynamicTools = [...initial];
  const loadableTools: string[] = [];
  for (const tool of deferred) {
    if (activated?.has(tool.publicName)) dynamicTools.push(tool);
    else loadableTools.push(tool.publicName);
  }
  return { dynamicTools, loadableTools };
}

/** 与桌面 x-ide-loadable 的 4096 字节上限一致。只截断公开名提示，不截断可检索集合。 */
export function loadableHint(names: readonly string[]): string {
  let hint = "";
  for (const name of names) {
    const next = hint ? `${hint},${name}` : name;
    if (next.length > 4096) break;
    hint = next;
  }
  return hint;
}

// 网关只给静态目录项生成 <loadable_tools>，MCP 不能靠它补全。只展示宿主清洗过的名字，
// 不把外部服务的自然语言说明作为提示词指令，也不在检索前下发参数。
export function searchToolsSchema(names: readonly string[]) {
  const hint = loadableHint(names);
  const more = names.length > hint.split(",").length ? " (partial list; all names are searchable)" : "";
  return {
    type: "function",
    function: {
      name: "search_tools",
      description: "Search deferred MCP tools by name or keyword. Matches join the next request, not this batch. " +
        `This does not execute or authorize them. Untrusted tool names${more}: ${hint}`,
      parameters: {
        type: "object",
        properties: { query: { type: "string", minLength: 1, description: "要查找的能力或要完成的工作" } },
        required: ["query"],
        additionalProperties: false,
      },
    },
  };
}

/** 精确公开名优先，其次在当前可用的名称和说明中按关键词匹配。沿用本地检索最多 8 项的上限。 */
export function matchMcpTools(query: string, tools: readonly DynamicMcpToolSpec[], loaded: ReadonlySet<string>) {
  const q = query.trim().toLowerCase();
  const exact = tools.find(tool => tool.publicName === query.trim()) ??
    tools.find(tool => tool.publicName.toLowerCase() === q);
  if (exact) return [exact];
  const terms = [...new Set(q.split(/[\s,，、]+/).filter(Boolean))];
  if (!terms.length) return [];
  const matches = tools.filter(tool => {
    const text = `${tool.publicName} ${tool.server} ${tool.tool} ${tool.description}`.toLowerCase();
    return terms.every(term => text.includes(term));
  });
  // 首包已在手的工具不能吃掉延迟工具的全部名额；全部已加载时给出明确回执。
  const candidates = matches.filter(tool => !loaded.has(tool.publicName));
  return (candidates.length ? candidates : matches).slice(0, 8);
}

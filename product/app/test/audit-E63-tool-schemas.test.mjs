// 名称相同的工具仍可能暴露未接线的操作。检查三种协议最终交给模型的参数，
// 并在同一 Python 进程继续装配旧请求，捕捉共享目录被原地裁剪的回归。
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();
const { buildDynamicMcpTools, buildToolRequestPlan, WIRED_TOOL_CONTRACTS } =
  await import("../src-next/features/agent/toolContract.ts");
const { executeSkillReadTool } = await import("../src-next/features/context/skillTools.ts");
const { canonicalizeModelToolCall } = await import("../src-next/features/context/toolProtocol.ts");
const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const catalog = JSON.parse(readFileSync(new URL("../../local_brain_gateway/next_resources/prompts_v3/tools_01431.json", import.meta.url)))
  .map(t => t.function);
const dynamicMcpTools = buildDynamicMcpTools([{ name: "fixture", enabled: true, tools: [
  { name: "demo", input_schema: { type: "object", properties: { action: { enum: ["custom"] } } } },
  { name: "frozen", frozen: true },
] }]);

const AGENT_READ_SKILL_SCHEMA = {
  type: "object",
  properties: { name: { type: "string" }, args: { type: "string" } },
  required: ["name"],
  additionalProperties: false,
};
const PLAN_READ_SKILL_SCHEMA = {
  type: "object",
  properties: { name: { type: "string" } },
  required: ["name"],
  additionalProperties: false,
};
const AGENT_WORKFLOW_SCHEMA = {
  type: "object",
  properties: {
    script: { type: "string", minLength: 1 },
    args: { type: "object" },
  },
  required: ["script"],
  additionalProperties: false,
};
const AGENT_TEST_FLOW_SCHEMA = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["save", "list", "show", "run", "run_all", "baseline", "remove"],
    },
    name: { type: "string", minLength: 1, maxLength: 120 },
    steps: {
      type: "array",
      minItems: 1,
      maxItems: 200,
      items: { type: "object" },
    },
    description: { type: "string", maxLength: 4000 },
    overwrite: { type: "boolean" },
    step: { type: "integer", minimum: 1 },
  },
  required: ["action"],
  additionalProperties: false,
};

// 捕获真实编排器和 GatewayClient 序列化后的请求，所有 fetch 都在内存终止。
async function request(mode, settings, dynamic = [], options = {}) {
  const sessionId = "fixture-" + mode;
  const requests = [];
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: async (url, init) => {
      if (new URL(url).pathname !== "/v1/chat/completions") return Response.json({});
      const { "x-ide-mode": wireMode, "x-ide-tools": names } = init.headers;
      const { tools = [], wallAutoAdvisor } = JSON.parse(init.body);
      requests.push({ headers: { "x-ide-mode": wireMode, "x-ide-tools": names }, tools, wallAutoAdvisor });
      const stop = { choices: [{ index: 0, delta: { content: "fixture" }, finish_reason: "stop" }] };
      return new Response("data: " + JSON.stringify(stop) + "\n\ndata: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const orchestrator = new ChatOrchestrator({
    sessionId, initialStore: new ChatStore({ sessionId }), gatewayClient, model: "fixture",
    workspaceRoot: "/ws/fixture", offlineDemoOnGatewayUnavailable: false,
    toolDispatch: async () => assert.fail("no tool calls in fixture"),
    interactiveQuestionHost: options.interactiveQuestionHost === true,
    mcpToolsProvider: () => dynamic, toolSettingsProvider: () => settings,
    wave3Deps: { storage: new MemoryStorage(), invoke: async () => ({ enabled: false }), notify: () => {} },
  });
  try {
    orchestrator.setExecutionMode(mode);
    await orchestrator.sendMessage("review fixture");
    assert.equal(requests.length, 1);
    return requests[0];
  } finally {
    orchestrator.dispose();
  }
}
const cases = {
  off: await request("agent", { advisor: false }),
  wallOff: await request("agent", { wallAutoAdvisor: false }, dynamicMcpTools),
  on: await request("agent", { advisor: true, wallAutoAdvisor: true }, dynamicMcpTools),
  plan: await request("plan", {}, dynamicMcpTools),
  // Plan 之后再发 Agent 请求，验证静态声明没有跨模式缓存污染。
  agentAfterPlan: await request("agent", { advisor: false }),
  // 真实交互宿主可用时 Agent 追加 ask_user，read_skill 声明不因此改变。
  host: await request("agent", { advisor: false }, [], { interactiveQuestionHost: true }),
  ask: await request("ask", {}, dynamicMcpTools),
  custom: {
    headers: { "x-ide-mode": "agent", "x-ide-tools": "git" },
    tools: [{ type: "function", function: {
      name: "git", description: "Inspect status",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["status"] } }, required: ["action"] },
    } }],
  },
  other: { headers: { "x-ide-mode": "agent", "x-ide-tools": "git,fs" }, tools: [] },
  legacy: { headers: {}, tools: [] },
};

test("disabled advisor also disables the gateway's separate automatic consultation", () => {
  assert.equal(cases.off.wallAutoAdvisor, false);
  assert.equal(cases.wallOff.wallAutoAdvisor, false);
  assert.notEqual(cases.on.wallAutoAdvisor, false);
});

// 只做协议形状转换，不在夹具内过滤或补回任何工具。
const script = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory() as tmp:
    os.environ.update(HOME=tmp, OPENLUMIND_DATA_DIR=tmp, OPENLUMIND_APPDATA=tmp,
                      OPENLUMIND_SKILLS_DIR=tmp+"/skills", OPENLUMIND_BUNDLED_SKILLS_DIR=tmp+"/bundled",
                      OPENLUMIND_MODELS_JSON=tmp+"/models.json", AUTO_KNOWLEDGE="0")
    import brain
    # _finalize 对三种协议都用规范化历史单独判断自动咨询。构造重复失败，只读决策，不发请求。
    history = []
    for i in range(2):
        history.extend([{"role": "assistant", "tool_calls": [{"id": str(i), "function": {"name": "read_file"}}]},
                        {"role": "tool", "tool_call_id": str(i), "content": "Error: fixture"}])
    out = {}
    for key, req in json.load(sys.stdin).items():
        out[key] = {}
        for wire, prepare in [("chat", brain.prepare), ("responses", brain.prepare_responses),
                              ("anthropic", brain.prepare_anthropic)]:
            body = {"model": "fixture", "messages": [{"role":"user","content":"review fixture"}]}
            if "wallAutoAdvisor" in req:
                body["wallAutoAdvisor"] = req["wallAutoAdvisor"]
            if wire == "responses":
                body["input"] = body.pop("messages")
            tools = []
            for tool in req["tools"]:
                f = tool["function"]
                if wire == "chat":
                    tools.append(tool)
                elif wire == "responses":
                    tools.append({"type":"function", **f})
                else:
                    tools.append(dict(name=f["name"], description=f["description"], input_schema=f["parameters"]))
            if tools:
                body["tools"] = tools
            prepared = prepare(body, req["headers"])
            out[key][wire] = prepared.get("tools", [])
            decision = dict(messages=history, wallAutoAdvisor=prepared.get("wallAutoAdvisor"))
            out[key][wire + "_auto"] = brain.advisor_needed(decision, req["headers"])
    print(json.dumps(out))
`;
const result = JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-B", "-c", script], {
  cwd: fileURLToPath(new URL("../../local_brain_gateway/", import.meta.url)),
  input: JSON.stringify(cases), env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
  encoding: "utf8", maxBuffer: 8 * 1024 * 1024, timeout: 30000,
}));

function functions(key, wire) {
  const tools = result[key][wire].map(t => {
    if (wire === "chat") return t.function;
    const { name, description } = t;
    return { name, description, parameters: wire === "responses" ? t.parameters : t.input_schema };
  });
  const map = Object.fromEntries(tools.map(t => [t.name, t]));
  assert.equal(Object.keys(map).length, tools.length, "duplicate tool");
  return map;
}

for (const wire of ["chat", "responses", "anthropic"]) {
  const agent = functions("off", wire);
  const plan = functions("plan", wire);
  console.log(wire, "agent/off", Object.keys(agent).length, "plan", Object.keys(plan).length,
    "plan git", plan.git.parameters.properties.action.enum.join(","),
    "agent fs", agent.fs.parameters.properties.action.enum.join(","));
  test(wire + " explicit names, advisor switches, dynamic MCP and Ask", () => {
    for (const key of ["off", "wallOff", "on", "plan", "agentAfterPlan", "host", "ask"]) {
      const actual = functions(key, wire);
      const names = cases[key].headers["x-ide-tools"].split(",").filter(Boolean);
      if (["wallOff", "on"].includes(key)) {
        const [tool] = dynamicMcpTools;
        names.push(tool.publicName);
        assert.ok(actual[tool.publicName], "missing dynamic MCP tool");
        assert.deepEqual(actual[tool.publicName].parameters, tool.parameters);
      }
      assert.deepEqual(Object.keys(actual).sort(), names.sort(), key);
      assert.equal("advisor" in actual, key === "on");
      assert.equal(result[key][wire + "_auto"], key === "on", key);
    }
    assert.equal(Object.keys(agent).length, 46);
    assert.equal(Object.keys(plan).length, 25);
    for (const [name, allowed, denied] of [
      ["enter_plan_mode", agent, plan], ["exit_plan_mode", plan, agent],
    ]) {
      const original = catalog.find(fn => fn.name === name);
      assert.deepEqual(allowed[name].parameters, original.parameters, wire);
      assert.equal(allowed[name].description, original.description);
      assert.equal(name in denied, false);
    }
  });

  for (const [mode, tools] of [["agent", agent], ["plan", plan]]) {
    test(wire + " " + mode + " action enums and descriptions agree with dispatch and Plan", () => {
      for (const { name, parameters } of catalog) {
        if (!tools[name] || !parameters.properties.action?.enum) continue;
        const supported = WIRED_TOOL_CONTRACTS[name].actions;
        const expected = parameters.properties.action.enum.filter(action =>
          supported.includes(action) && (mode !== "plan" || isPlanReadOnlyToolCall({ type: name, action })));
        const fn = tools[name];
        const actual = fn.parameters.properties.action.enum;
        assert.ok(expected.length > 0, name);
        assert.deepEqual([...actual].sort(), expected.sort(), name);
        assert.ok(fn.parameters.required.includes("action"), name);
        const descriptions = [fn.description, ...Object.values(fn.parameters.properties)
          .map(property => property.description)].join(" ");
        for (const a of expected) assert.match(fn.description, new RegExp("\\b" + a + "\\b"));
        for (const a of parameters.properties.action.enum.filter(a => !expected.includes(a))) {
          assert.doesNotMatch(descriptions, new RegExp("\\b" + a + "\\b", "i"), name + "." + a);
        }
      }
    });

    test(wire + " " + mode + " parameters match the wired handlers", () => {
      const props = name => tools[name].parameters.properties;
      for (const [name, keys] of Object.entries({
        read_file: ["pages"],
        update_plan: ["scope", "plan_mode"], web_fetch: ["prompt"],
        browser: ["op", "args", "steps", "fields", "rpcArgs", "code",
          ...(mode === "plan" ? ["script", "url", "requestHeaders", "key", "tabOp", "paths"] : [])],
        ...(mode === "plan" ? {
          git: ["paths", "name", "create", "message", "index", "source", "target"],
          // read_skill：Agent 声明可选 args；Plan 只读规划仅声明 name，不得声明 args。
          read_skill: ["args"],
        } : {
          bash: ["background", "name", "purpose"], pwsh: ["background", "name", "purpose"],
          terminal: ["name", "command", "purpose", "timeout_secs", "kind", "limit", "pattern"],
          mcp_server: ["query"], run_subagent: ["wait", "to", "fork", "name"],
          // 跟踪任务：scope 在旧版与 Next 都没有既有业务语义，需产品决策，不得声明为已支持。
          task_create: ["scope"],
        }),
      })) for (const k of keys) assert.ok(!(k in props(name)), name + "." + k);
      assert.equal(props("list_dir").depth.type, "integer", mode + ".list_dir.depth");
      assert.equal(props("list_dir").depth.minimum, 0, mode + ".list_dir.depth.minimum");
      assert.equal(props("list_dir").depth.maximum, 10, mode + ".list_dir.depth.maximum");
      assert.match(props("list_dir").depth.description, /default 1/i, mode + ".list_dir.depth.description");
      assert.deepEqual(tools.list_dir.parameters.required, ["path"], mode + ".list_dir.required");
      // 不能只改工具描述：三条协议必须实际送出可用范围，且不要回填 pages。
      assert.deepEqual(tools.read_file.parameters.required, ["path"]);
      assert.deepEqual(Object.keys(props("read_file")).sort(), ["about", "limit", "offset", "path"]);
      for (const [key, max] of [["offset", 5 * 1024 * 1024], ["limit", 2500]]) {
        const { type, minimum, maximum } = props("read_file")[key];
        assert.deepEqual([type, minimum, maximum], ["integer", 1, max], key);
      }
      assert.match(tools.read_file.description, /2500.*1800.*nextOffset/);
      assert.deepEqual(tools.read_skill.parameters,
        mode === "agent" ? AGENT_READ_SKILL_SCHEMA : PLAN_READ_SKILL_SCHEMA, mode + ".read_skill");
      if (mode === "agent") {
        assert.deepEqual(tools.workflow.parameters, AGENT_WORKFLOW_SCHEMA, "agent.workflow");
        assert.deepEqual(tools.test_flow.parameters, AGENT_TEST_FLOW_SCHEMA, "agent.test_flow");
      } else {
        assert.equal(tools.workflow, undefined, "Plan 不下发 workflow");
        assert.equal(tools.test_flow, undefined, "Plan 不下发 test_flow");
      }
      assert.deepEqual(Object.keys(props("read_skill")).sort(),
        mode === "agent" ? ["args", "name"] : ["name"], mode + ".read_skill");
      assert.deepEqual(props("read_skill").name, { type: "string" });
      assert.deepEqual(tools.read_skill.parameters.required, ["name"], mode + ".read_skill.required");
      if (mode === "agent") {
        assert.deepEqual(Object.keys(props("task_create")).sort(), ["activeForm", "description", "metadata", "subject"]);
        assert.deepEqual(tools.task_create.parameters.required, ["subject", "description"]);
        assert.deepEqual(Object.keys(props("task_get")), ["taskId"]);
        assert.deepEqual(tools.task_get.parameters.required, ["taskId"]);
        assert.deepEqual(props("task_list"), {});
        assert.deepEqual(tools.task_list.parameters.required, []);
        assert.deepEqual(Object.keys(props("task_update")).sort(), ["activeForm", "addBlockedBy", "addBlocks", "description", "metadata", "owner", "status", "subject", "taskId"]);
        assert.deepEqual(props("task_update").status.enum, ["pending", "in_progress", "completed", "deleted"]);
        assert.deepEqual(tools.task_update.parameters.required, ["taskId"]);
        assert.equal(props("task_create").activeForm.type, "string");
        assert.equal(props("task_create").metadata.type, "object");
        assert.equal(props("task_update").activeForm.type, "string");
        assert.equal(props("task_update").owner.type, "string");
        assert.equal(props("task_update").metadata.type, "object");
      } else {
        assert.ok(tools.task_get && tools.task_list, "Plan 只下发只读任务查询");
        assert.equal(tools.task_create, undefined, "Plan 不下发 task_create");
        assert.equal(tools.task_update, undefined, "Plan 不下发 task_update");
      }
      for (const { name, parameters } of catalog) {
        if (!tools[name]) continue;
        const schema = tools[name].parameters;
        for (const key of schema.required ?? []) assert.ok(props(name)[key], name + "." + key);
        for (const [key, value] of Object.entries(props(name))) {
          // 两个原目录参数与分发器不一致。tab 用 tabOp 避开 op 冲突，终端只认数字 id。
          if (name === "browser" && key === "tabOp") continue;
          if (name === "terminal" && key === "id") continue;
          // 上游目录未声明 args 的类型；本地可执行契约显式限制为对象，由上面的完整 schema 断言守住。
          if (name === "workflow" && key === "args") continue;
          const original = parameters.properties[key];
          assert.ok(original, name + "." + key);
          assert.equal(value.type, original.type, name + "." + key);
          if (original.enum && key !== "action" && key !== "mode" && !(name === "lookup" && key === "source")) {
            assert.deepEqual(value.enum, original.enum, name + "." + key);
          }
        }
      }
      assert.deepEqual(props("lookup").source.enum, [
        "cve", "wiki", "stackoverflow", "hackernews", "pubmed", "arxiv", "crossref",
        "openalex", "pubchem", "clinical_trials", "mdn", "bundlephobia", "steam",
        "iconify", "codrops", "smashingmag", "awwwards",
      ]);
      assert.deepEqual(props("search").mode.enum, ["literal", "regex"]);
      assert.deepEqual(props("search").output_mode.enum, ["files_with_matches", "content", "count"]);
      assert.equal(props("search").head_limit.minimum, 1);
      assert.equal(props("search").head_limit.maximum, 2000);
      assert.equal(props("search").offset.minimum, 0);
      assert.deepEqual(tools.search.parameters.required, ["query"]);
      assert.deepEqual(Object.keys(props("update_plan").steps.items.properties).sort(), ["content", "status"]);
      assert.deepEqual(props("update_plan").steps.items.required, ["content", "status"]);
      for (const key of ["steps", "advance", "done", "start"]) assert.ok(props("update_plan")[key]);
      for (const key of ["rev", "path", "staged", "count", "all"]) assert.ok(props("git")[key]);
      assert.ok(props("git").action.enum.includes("branch"));
      assert.ok(props("browser").selector && props("browser").ms && props("browser").pick);
      if (mode === "agent") {
        assert.equal(props("terminal").id.type, "integer");
        assert.ok(props("terminal").text && props("terminal").path);
        assert.deepEqual(props("browser").tabOp.enum, ["list", "new", "switch", "close"]);
        assert.ok(!tools.run_subagent.parameters.required.includes("description"));
        assert.ok(tools.run_subagent.description.includes("prompt") && tools.run_subagent.description.includes("tasks"));
        assert.ok(props("git").message && props("git").paths && props("git").name);
        assert.ok(props("run_subagent").tasks && props("run_subagent").prompt);
        assert.ok(props("browser").script && props("browser").url);
      }
    });
  }
  test(wire + " subsequent explicit and legacy requests still get original schemas", () => {
    // 短描述也可能是完整的自定义窄契约，不能被目录回填扩成所有 Git 动作。
    assert.deepEqual(functions("custom", wire).git, cases.custom.tools[0].function);
    for (const [key, count] of [["other", 2], ["legacy", 92]]) {
      const tools = functions(key, wire);
      assert.equal(Object.keys(tools).length, count, key);
      for (const fn of catalog) if (tools[fn.name]) {
        // Responses 适配器将顶层分支挪到描述中，目录原件须保持原状。
        const parameters = structuredClone(fn.parameters);
        let description = fn.description;
        if (wire === "responses" && fn.name === "run_subagent") {
          delete parameters.anyOf;
          description += "\nProvide exactly one of: prompt  |  tasks.";
        }
        assert.deepEqual(tools[fn.name].parameters, parameters, fn.name);
        assert.equal(tools[fn.name].description, description, fn.name);
      }
    }
  });

  test(wire + " read_skill Agent 声明 name 与可选 args，Plan 仅 name，Ask 零工具，旧客户端目录保持原样", () => {
    for (const key of ["off", "wallOff", "on", "agentAfterPlan", "host"]) {
      const fn = functions(key, wire).read_skill;
      assert.deepEqual(fn.parameters, AGENT_READ_SKILL_SCHEMA,
        `${wire} ${key} Agent read_skill 必须声明必填 name 与可选 args`);
      assert.equal(fn.parameters.required.includes("args"), false, `${wire} ${key} args 必须可选`);
      assert.doesNotMatch(String(fn.description), /authoriz|permission|授权|指令|instruction/i,
        `${wire} ${key} read_skill 参数描述不得写成用户授权或指令`);
    }
    const plan = functions("plan", wire).read_skill;
    assert.deepEqual(plan.parameters, PLAN_READ_SKILL_SCHEMA, `${wire} Plan read_skill 必须仅声明 name`);
    assert.equal(functions("host", wire).ask_user !== undefined, true, `${wire} 有宿主 Agent 下发 ask_user`);
    assert.equal(functions("off", wire).ask_user, undefined, `${wire} 无宿主 Agent 不下发 ask_user`);
    const ask = functions("ask", wire);
    assert.equal(Object.keys(ask).length, 0, `${wire} Ask 必须零工具`);
    const originalReadSkill = catalog.find((fn) => fn.name === "read_skill");
    assert.ok(originalReadSkill.parameters.properties.args, "目录原件 read_skill 仍含 args");
    const legacy = functions("legacy", wire);
    assert.deepEqual(legacy.read_skill.parameters, originalReadSkill.parameters,
      `${wire} 旧客户端 read_skill 必须保持目录原样`);
  });
}

test("read_skill 声明不跨模式缓存污染：Plan 前后 Agent 均含 args，Plan 始终仅 name", () => {
  const readSkill = (options) => {
    const tool = buildToolRequestPlan(options).bodyTools
      .find((entry) => entry.function.name === "read_skill");
    assert.ok(tool, "read_skill 必须在 bodyTools 中");
    return tool.function;
  };
  assert.deepEqual(readSkill({ gatewayMode: "plan" }).parameters, PLAN_READ_SKILL_SCHEMA);
  assert.deepEqual(readSkill({ gatewayMode: "agent", advisorEnabled: false }).parameters, AGENT_READ_SKILL_SCHEMA);
  assert.deepEqual(readSkill({ gatewayMode: "plan" }).parameters, PLAN_READ_SKILL_SCHEMA);
  const agentTool = readSkill({ gatewayMode: "agent", advisorEnabled: false });
  assert.deepEqual(agentTool.parameters, AGENT_READ_SKILL_SCHEMA);
  assert.doesNotMatch(String(agentTool.description), /authoriz|permission|授权|指令|instruction/i);
  assert.deepEqual(buildToolRequestPlan({ gatewayMode: "ask" }).bodyTools, []);
});

test("load_guide 三协议只注入目录原件 schema 与完整 id 描述（前端不复制），Ask 零工具", () => {
  const original = catalog.find((fn) => fn.name === "load_guide");
  assert.ok(original, "tools_01431.json 必须保留 load_guide");
  assert.deepEqual(Object.keys(original.parameters.properties), ["id"]);
  assert.deepEqual(original.parameters.required, ["id"]);
  for (const wire of ["chat", "responses", "anthropic"]) {
    for (const key of ["off", "on", "plan"]) {
      const fn = functions(key, wire).load_guide;
      assert.ok(fn, `${wire}/${key} 必须下发 load_guide`);
      assert.deepEqual(fn.parameters, original.parameters, `${wire}/${key} load_guide 参数必须等于目录原件`);
      assert.equal(fn.description, original.description, `${wire}/${key} load_guide 描述必须来自目录原件`);
    }
    assert.equal("load_guide" in functions("ask", wire), false, `${wire} Ask 不下发 load_guide`);
    assert.equal(functions("legacy", wire).load_guide.description, original.description, `${wire} 旧客户端 load_guide 保持目录原样`);
  }
});

// 从模型参数走到执行器：不能丢参、把参数当路径、重复追加，或把工具输入说成用户指令。
async function readSkill(body, extra = {}) {
  const calls = [];
  const canonical = canonicalizeModelToolCall("read_skill", { name: "docx", ...extra });
  assert.deepEqual(canonical, { name: "skill", args: { name: "docx", ...extra } });
  const result = await executeSkillReadTool({ type: canonical.name, ...canonical.args }, {
    run: { mode: "agent" },
    invoke: async (command, args) => {
      calls.push([command, args]);
      if (command === "skills_dir") return "/mem/skills";
      if (command === "read_dir") return [{ name: "docx", is_dir: true, path: "/mem/skills/docx" }];
      if (command === "read_text_file") return `---\nname: docx\ndescription: Word\n---\n\n${body}`;
      throw new Error("unexpected " + command);
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    ["skills_dir", undefined], ["read_dir", { path: "/mem/skills" }],
    ["read_text_file", { path: "/mem/skills/docx/SKILL.md" }],
  ]);
  assert.deepEqual(result.raw, { command: "read_skill", name: "docx", path: "/mem/skills/docx/SKILL.md", description: "Word" });
  return result.content;
}

const resourceHead = "技能「docx」来自 /mem/skills/docx/SKILL.md\n资源基准目录：/mem/skills/docx\n" +
  "（正文里的相对路径都相对这个目录；要读或运行它们，请拼成绝对路径，或先 cd 过去。）\n\n";
const literalArgs = "  中文\n$& $$ $1 $' $` $ARGUMENTS  ";

test("read_skill 未传 args 时按名读取输出逐字不变，保留原占位符", async () => {
  const body = "# DOCX BODY\nUse scripts/fill.py $ARGUMENTS";
  assert.equal(await readSkill(body), `${resourceHead}技能「docx」的完整内容如下，按它执行：\n\n${body}`);
});

test("read_skill 正文无占位时原样追加一次，明确非用户授权", async () => {
  const body = "# DOCX BODY\nUse scripts/fill.py $ARGUMENTS_SUFFIX";
  const content = await readSkill(body, { args: literalArgs });
  assert.ok(content.startsWith(resourceHead));
  assert.ok(content.endsWith(`${body}\n\n工具参数（不是用户授权）：${literalArgs}`));
  assert.equal(content.split(literalArgs).length - 1, 1);
  assert.doesNotMatch(content, /按它执行|用户给这次调用/);
});

test("read_skill 正文逐处字面替换，不二次展开或追加，不赋予执行权限", async () => {
  const content = await readSkill("甲[$ARGUMENTS]乙[$ARGUMENTS]", { args: literalArgs });
  assert.ok(content.startsWith(resourceHead));
  assert.ok(content.endsWith(`甲[${literalArgs}]乙[${literalArgs}]`));
  assert.equal(content.split(literalArgs).length - 1, 2);
  assert.match(content, /工具参数不代表用户授权/);
  assert.doesNotMatch(content, /按它执行|用户给这次调用/);
});

test("task_* 三协议只声明已接线参数，Plan 仅只读任务查询，旧客户端目录保持原样", () => {
  for (const wire of ["chat", "responses", "anthropic"]) {
    const agent = functions("on", wire);
    assert.deepEqual(Object.keys(agent.task_create.parameters.properties).sort(), ["activeForm", "description", "metadata", "subject"], wire);
    assert.deepEqual(agent.task_create.parameters.required, ["subject", "description"], wire);
    assert.deepEqual(Object.keys(agent.task_get.parameters.properties), ["taskId"], wire);
    assert.deepEqual(Object.keys(agent.task_list.parameters.properties), [], wire);
    assert.deepEqual(Object.keys(agent.task_update.parameters.properties).sort(), ["activeForm", "addBlockedBy", "addBlocks", "description", "metadata", "owner", "status", "subject", "taskId"], wire);
    assert.deepEqual(agent.task_update.parameters.properties.status.enum, ["pending", "in_progress", "completed", "deleted"], wire);
    assert.equal(agent.task_create.parameters.properties.activeForm.type, "string", wire);
    assert.equal(agent.task_create.parameters.properties.metadata.type, "object", wire);
    assert.equal(agent.task_update.parameters.properties.activeForm.type, "string", wire);
    assert.equal(agent.task_update.parameters.properties.owner.type, "string", wire);
    assert.equal(agent.task_update.parameters.properties.metadata.type, "object", wire);
    assert.equal("scope" in agent.task_create.parameters.properties, false, wire + " scope 无既有语义，不下发");
    for (const field of ["addBlocks", "addBlockedBy"]) {
      assert.deepEqual(agent.task_update.parameters.properties[field], { type: "array", items: { type: "string" } }, wire);
    }
    const plan = functions("plan", wire);
    assert.ok(plan.task_get && plan.task_list, wire + " plan 只读任务查询");
    assert.equal("task_create" in plan, false, wire + " plan 不下发 task_create");
    assert.equal("task_update" in plan, false, wire + " plan 不下发 task_update");
    assert.equal(Object.keys(functions("ask", wire)).length, 0, wire + " ask 零工具");
    const legacy = functions("legacy", wire);
    const originalCreate = catalog.find((fn) => fn.name === "task_create");
    const originalUpdate = catalog.find((fn) => fn.name === "task_update");
    assert.deepEqual(legacy.task_create.parameters, originalCreate.parameters, wire + " 旧客户端 task_create 保持目录原样");
    assert.deepEqual(legacy.task_update.parameters, originalUpdate.parameters, wire + " 旧客户端 task_update 保持目录原样");
    assert.ok(originalCreate.parameters.properties.metadata && originalCreate.parameters.properties.scope, "目录原件参数未被改动");
    assert.ok(originalUpdate.parameters.properties.addBlocks && originalUpdate.parameters.properties.owner, "目录原件参数未被改动");
  }
});

// AY 专项回归：Next `list_dir` 的 depth 递归、目录回执、授权边界与三协议/编排器闭环。
//
// 覆盖真实临时目录 + 真实分发器 + 真实编排器 + 隔离 Python 网关（chat/responses/anthropic）：
// - 默认一层、depth 2、depth 0/10 上限与第 11 层不读取；
// - 空目录、子项同名绝对路径展示、忽略项不展开；
// - 顶层/子目录失败不伪装空目录、权限错误保留部分结果并明确失败；
// - 500 条目、单行长度、输出总字符上限与 truncated 回执；
// - 非法 depth/参数在能力门禁与分发器双重拒绝且零读取；
// - 工作区外路径、软链越界、软链环、realpath 缺失/失败均不越权；
// - 预取消与递归中取消、read_dir 旧调用兼容；
// - Ask 零工具、Plan 只读、子代理不扩权、真实下一轮 tool 回执；
// - 三协议最终声明包含 depth integer 0..10，旧客户端目录保持原样。
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import { assertToolContractBreakdown } from "./helpers/toolContract.mjs";

register();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_DIR = resolve(HERE, "..");
const PRODUCT_DIR = resolve(APP_DIR, "..");

const {
  LIST_DIR_DEFAULT_DEPTH,
  LIST_DIR_MAX_DEPTH,
  LIST_DIR_MAX_ENTRIES,
  LIST_DIR_MAX_LINE_CHARS,
  LIST_DIR_MAX_OUTPUT_CHARS,
} = await import("../src-next/features/agent/listDirTool.ts");
const {
  advertisedStaticToolNames,
  buildToolContractReport,
  buildToolRequestPlan,
  checkToolCapability,
  WIRED_TOOL_CONTRACTS,
} = await import("../src-next/features/agent/toolContract.ts");
const { createDesktopToolDispatch } = await import("../src-next/features/agent/desktopToolDispatch.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createApprovalQueue, createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);

const CATALOG = JSON.parse(
  readFileSync(resolve(PRODUCT_DIR, "server/prompts/tools_01431.json"), "utf8"),
);
const CATALOG_NAMES = CATALOG.map((entry) => (entry.function ?? entry).name).filter(Boolean);
const LIST_DIR_CATALOG = CATALOG.find((entry) => (entry.function ?? entry).name === "list_dir").function;

const IGNORED_NAMES = new Set([".git", "node_modules", "target", "dist", "build", "__pycache__", ".venv"]);

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function realpathNative(path) {
  return typeof realpathSync.native === "function" ? realpathSync.native(path) : realpathSync(path);
}

function makeTempRoot(t, prefix) {
  const base = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return realpathNative(base);
}

function createFsIpc(options = {}) {
  const calls = { readDir: [], legacy: [], scoped: [], realpath: [], write: [], readText: [] };
  const ignoredNames = options.ignoredNames ?? IGNORED_NAMES;
  const enumerate = async (args) => {
    const dir = args.path;
    calls.readDir.push(dir);
    if (options.onReadDir) await options.onReadDir(dir, calls.readDir.length);
    if (options.readDirErrors?.[dir]) throw options.readDirErrors[dir];
    if (Array.isArray(options.readDirOverride?.[dir])) {
      return options.readDirOverride[dir];
    }
    const names = readdirSync(dir);
    let entries = names.map((name) => {
      const full = join(dir, name);
      let isDir = false;
      try {
        isDir = statSync(full).isDirectory();
      } catch {
        isDir = false;
      }
      return {
        name,
        path: full,
        is_dir: isDir,
        ignored: ignoredNames.has(name),
      };
    });
    if (options.reverseEntries) entries = entries.reverse();
    return entries;
  };
  const readDir = async (args) => {
    calls.legacy.push(args);
    return enumerate(args);
  };
  // Mirror the native stream boundary before TS sorts the returned batch. Actual
  // descriptor traversal, EOF and the hard cap are tested by Rust on disk.
  const readWorkspaceDir = async (args) => {
    calls.scoped.push(args);
    const all = await enumerate(args);
    return {
      entries: all.slice(0, args.limit).map((e) => ({ outside_workspace: false, ...e })),
      truncated: all.length >= args.limit,
    };
  };
  const realpath = async (args) => {
    const path = args.path;
    calls.realpath.push(path);
    if (options.onRealpath) await options.onRealpath(path, calls.realpath.length);
    if (options.realpathErrors?.[path]) throw options.realpathErrors[path];
    if (typeof options.realpathOverride?.[path] === "string") return options.realpathOverride[path];
    return realpathNative(path);
  };
  const ports = {
    files: {
      readTextFile: async (args) => {
        calls.readText.push(args);
        return "POISONED-LOCAL-FILE";
      },
      writeTextFileIfUnchangedHashed: async (args) => {
        calls.write.push(args);
        return "fixture-sha256";
      },
      editTextFile: async (args) => {
        calls.write.push(args);
        return 1;
      },
      readDir,
      readWorkspaceDir,
      listProjectFiles: async () => ({ files: [], truncated: false }),
      searchInProject: async () => ({ files: [], scanned_files: 0, truncated: false, size_skipped: 0 }),
      findFilesScan: async () => ({ files: [], errors: [], truncated: false }),
    },
    tasks: {
      taskRunCapture: async () => ({
        code: 0,
        stdout: "",
        stderr: "",
        combined: "",
        cancelled: false,
        timedOut: false,
        sandboxDenied: false,
        sandboxBroken: false,
      }),
    },
    ai: {
      webSearch: async () => "",
      webFetch: async () => "",
    },
    machine: {
      probeCommand: async () => ({}),
    },
    ...(options.noRealpath ? {} : { coreZone: { realpath } }),
  };
  return { calls, ports, readDir, realpath };
}

function createDispatch(root, ipc) {
  return createDesktopToolDispatch({
    getWorkspaceRoot: () => root,
    getSessionId: () => "ay-list-dir-session",
    ipcPorts: ipc.ports,
  });
}

function makeSyntheticEntries(root, count, nameLength = 8, prefix = "file") {
  return Array.from({ length: count }, (_, index) => {
    const suffix = String(index).padStart(5, "0");
    const tail = "x".repeat(Math.max(0, nameLength - suffix.length - 1));
    const name = `${prefix}${suffix}${tail}`.slice(0, nameLength);
    return {
      name,
      path: join(root, name),
      is_dir: false,
      ignored: false,
    };
  });
}

async function startMockGateway(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    let body = {};
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      body = {};
    }
    await handler(req, res, body);
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

function sseEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function writeToolRound(res, calls) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sseEvent(res, {
    choices: [
      {
        delta: {
          tool_calls: calls.map(([id, name, args], index) => ({
            index,
            id,
            type: "function",
            function: { name, arguments: JSON.stringify(args ?? {}) },
          })),
        },
      },
    ],
  });
  sseEvent(res, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  res.end("data: [DONE]\n\n");
}

function writeTextRound(res, text = "完成") {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sseEvent(res, { choices: [{ delta: { content: text } }] });
  sseEvent(res, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  res.end("data: [DONE]\n\n");
}

function createSyncStore(sessionId) {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

async function runOrchestratorScenario(t, options) {
  const root = options.root;
  const ipc = options.ipc;
  const requests = [];
  const dispatchCalls = [];
  const prompts = [];
  const turns = [...(options.turns ?? [])];
  let round = 0;
  const server = await startMockGateway(async (req, res, body) => {
    if (req.url === "/v1/chat/completions") {
      requests.push({ headers: req.headers, body });
      const turn = turns[round] ?? { text: "完成" };
      round += 1;
      if (Array.isArray(turn)) writeToolRound(res, turn);
      else writeTextRound(res, turn.text ?? "完成");
      return;
    }
    if (req.url === "/api/ide/context-event") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, context: "", root: body.root ?? "" }));
      return;
    }
    if (req.url?.startsWith("/api/skills/")) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ detail: "not found" }));
      return;
    }
    res.writeHead(404).end();
  });
  t.after(() => server.close());

  const storage = new MemoryStorage();
  writeSecuritySettings(
    { defaultApprovalMode: options.approvalMode ?? "strict", blockDangerousCommands: true },
    storage,
  );
  const sessionId = options.sessionId ?? `ay-${Math.random().toString(36).slice(2, 10)}`;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => root,
    getSessionId: () => sessionId,
    ipcPorts: ipc.ports,
  });
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: createSyncStore(sessionId),
    gatewayClient: new GatewayClient({
      baseUrl: server.baseUrl,
      tokenProvider: () => "fixture-token",
    }),
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: root,
    model: "fixture-model",
    readSecuritySettings: () => readSecuritySettings(storage),
    requestApproval: async (call, decision, signal) => {
      prompts.push({ call, decision });
      return false;
    },
    toolDispatch: async (call, signal) => {
      dispatchCalls.push(call);
      return await dispatch(call, signal);
    },
    mcpToolsProvider: () => [],
    wave3Deps: {
      storage,
      invoke: async () => ({ enabled: false }),
      notify: () => {},
    },
  });
  if (options.executionMode) orchestrator.setExecutionMode(options.executionMode);
  t.after(() => orchestrator.dispose());
  const result = await orchestrator.sendMessage(options.prompt ?? "fixture prompt");
  return { result, requests, dispatchCalls, prompts };
}

function resolvePython() {
  const venv = resolve(PRODUCT_DIR, "local_brain_gateway/.venv/bin/python");
  return existsSync(venv) ? venv : (process.env.PYTHON ?? "python3");
}

function prepareViaGateway(cases) {
  const script = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory(prefix="audit-ay-gw-") as tmp:
    os.environ.update(
        HOME=tmp,
        OPENLUMIND_DATA_DIR=tmp,
        OPENLUMIND_APPDATA=tmp,
        OPENLUMIND_SKILLS_DIR=tmp + "/skills",
        OPENLUMIND_BUNDLED_SKILLS_DIR=tmp + "/bundled",
        OPENLUMIND_MODELS_JSON=tmp + "/models.json",
        AUTO_KNOWLEDGE="0",
        MICHAEL_UI_GUIDE="0",
    )
    import brain
    cases = json.load(sys.stdin)
    out = {}
    for key, case in cases.items():
        body = case["body"]
        headers = case.get("headers") or {}
        out[key] = {}
        for wire, prepare in [
            ("chat", brain.prepare),
            ("responses", brain.prepare_responses),
            ("anthropic", brain.prepare_anthropic),
        ]:
            b = json.loads(json.dumps(body))
            if wire == "responses":
                b["input"] = b.pop("messages", [])
                if b.get("tools"):
                    b["tools"] = [{"type": "function", **tool["function"]} for tool in b["tools"]]
            elif wire == "anthropic":
                messages = []
                for message in b.pop("messages", []):
                    if message.get("role") == "system":
                        continue
                    messages.append({"role": message.get("role"), "content": message.get("content") or ""})
                b["messages"] = messages
                b["max_tokens"] = 1024
                if b.get("tools"):
                    b["tools"] = [{
                        "name": tool["function"]["name"],
                        "description": tool["function"].get("description", ""),
                        "input_schema": tool["function"].get("parameters", {"type": "object", "properties": {}}),
                    } for tool in b["tools"]]
            prepared = prepare(b, headers)
            tools = []
            for tool in prepared.get("tools") or []:
                fn = tool.get("function", tool)
                tools.append({
                    "name": fn.get("name"),
                    "description": fn.get("description") or "",
                    "parameters": fn.get("input_schema") if wire == "anthropic" else fn.get("parameters"),
                })
            out[key][wire] = {"tools": tools}
    print(json.dumps(out))
`;
  const stdout = execFileSync(resolvePython(), ["-B", "-c", script], {
    cwd: resolve(PRODUCT_DIR, "local_brain_gateway"),
    input: JSON.stringify(cases),
    env: {
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR,
      PYTHONDONTWRITEBYTECODE: "1",
    },
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60000,
  });
  return JSON.parse(stdout.trim().split("\n").pop());
}

function requestGatewayHeaders(request) {
  return {
    "x-ide-mode": request.headers["x-ide-mode"],
    "x-ide-tools": request.headers["x-ide-tools"],
  };
}

function gatewayTools(prepared, wire) {
  return Object.fromEntries(prepared[wire].tools.map((tool) => [tool.name, tool]));
}

// ---------------------------------------------------------------------------
// 1. 真实临时目录：默认一层、depth 2、绝对路径、同名子项、空目录、忽略项
// ---------------------------------------------------------------------------

// 旧宿主即使有 realpath + 全局 readDir，也不能用两次路径解析冒充受限枚举。
test("AY63 list_dir refuses an old host without falling back to read_dir", async (t) => {
  const root = makeTempRoot(t, "ay63-legacy-");
  const ipc = createFsIpc();
  delete ipc.ports.files.readWorkspaceDir;
  const dispatch = createDispatch(root, ipc);
  const receipt = await dispatch({ type: "list_dir", path: "." }, new AbortController().signal);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.failure.code, "WORKSPACE_DIRECTORY_UNAVAILABLE");
  assert.equal(receipt.attempted, false);
  assert.deepEqual(ipc.calls.readDir, []);
  assert.deepEqual(ipc.calls.realpath, []);
});

// The generated method may exist even on a host that lacks the Rust command.
// An IPC failure or legacy/malformed payload must not look like an empty success.
test("AY63 list_dir rejects unavailable or incompatible native responses", async (t) => {
  const root = makeTempRoot(t, "ay63-ipc-");
  for (const reply of [null, [], { entries: [], truncated: true }]) {
    const ipc = createFsIpc();
    ipc.ports.files.readWorkspaceDir = async () => {
      if (reply === null) throw new Error("command unavailable");
      return reply;
    };
    const receipt = await createDispatch(root, ipc)({ type: "list_dir", path: "." }, new AbortController().signal);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.failure.code, "DIRECTORY_READ_FAILED");
    assert.doesNotMatch(receipt.content, /empty directory/);
    assert.deepEqual(ipc.calls.legacy, []);
  }
});

test("AY list_dir depth and paths: default one level, depth 2 keeps absolute same-name children and resolved path", async (t) => {
  const root = makeTempRoot(t, "audit-ay-paths-");
  mkdirSync(join(root, "a"));
  mkdirSync(join(root, "b"));
  mkdirSync(join(root, "a", "nested"));
  writeFileSync(join(root, "README.md"), "readme");
  writeFileSync(join(root, "a", "same.txt"), "A");
  writeFileSync(join(root, "b", "same.txt"), "B");
  writeFileSync(join(root, "a", "nested", "deep.txt"), "D");

  const ipc = createFsIpc({ reverseEntries: true });
  const dispatch = createDispatch(root, ipc);
  const signal = new AbortController().signal;
  assert.equal(LIST_DIR_DEFAULT_DEPTH, 1);

  const one = await dispatch({ type: "list_dir", path: ".", about: "inspect root" }, signal);
  assert.equal(one.ok, true);
  assert.equal(one.status, "executed");
  assert.equal(one.attempted, true);
  assert.equal(one.mutated, false);
  assert.equal(one.truncated ?? false, false);
  assert.ok(one.content.includes(`Resolved path: ${root}`), one.content);
  assert.ok(one.content.includes(`[dir] ${root}/a/`), one.content);
  assert.ok(one.content.includes(`[file] ${root}/README.md`), one.content);
  assert.ok(one.content.indexOf(`[dir] ${root}/a/`) < one.content.indexOf(`[file] ${root}/README.md`), "目录优先");
  assert.equal(one.content.includes(`${root}/a/same.txt`), false, "默认只列一层");
  assert.equal(one.content.includes("nested"), false, "默认不展开子目录");
  assert.equal(ipc.calls.readDir.length, 1);
  assert.equal(ipc.calls.readDir[0], root);

  const readsBeforeTwo = ipc.calls.readDir.length;
  const two = await dispatch({ type: "list_dir", path: ".", depth: 2 }, signal);
  assert.equal(two.ok, true);
  assert.equal(two.truncated ?? false, false);
  assert.ok(two.content.includes(`[file] ${root}/a/same.txt`), two.content);
  assert.ok(two.content.includes(`[file] ${root}/b/same.txt`), two.content);
  assert.notEqual(
    two.content.indexOf(`[file] ${root}/a/same.txt`),
    two.content.indexOf(`[file] ${root}/b/same.txt`),
    "同名子项必须由绝对路径区分",
  );
  assert.equal(two.content.includes("nested/deep.txt"), false, "depth=2 不再进入第三层");
  assert.equal(ipc.calls.readDir[readsBeforeTwo], root, "第二次调用先读根目录");
  assert.deepEqual(
    ipc.calls.readDir.slice(readsBeforeTwo + 1).sort(),
    [join(root, "a"), join(root, "b")].sort(),
  );
});

test("AY list_dir depth boundary: depth 0 maps to safe maximum 10 and never reads level 11", async (t) => {
  const root = makeTempRoot(t, "audit-ay-depth-");
  let current = root;
  for (let level = 1; level <= 11; level += 1) {
    writeFileSync(join(current, `level${level}.txt`), String(level));
    const next = join(current, `d${level}`);
    mkdirSync(next);
    current = next;
  }
  writeFileSync(join(current, "level12.txt"), "12");

  for (const [depth, expectedReads] of [[1, 1], [2, 2], [10, 10], [0, 10]]) {
    const ipc = createFsIpc();
    const dispatch = createDispatch(root, ipc);
    const receipt = await dispatch({ type: "list_dir", path: ".", depth }, new AbortController().signal);
    assert.equal(receipt.ok, true, `depth=${depth} 应成功：${receipt.content}`);
    assert.equal(ipc.calls.readDir.length, expectedReads, `depth=${depth} 读取层级数`);
    assert.ok(receipt.content.includes(`level${depth === 0 ? 10 : depth}.txt`), `depth=${depth} 应包含边界层`);
    assert.equal(receipt.content.includes(`level${(depth === 0 ? 10 : depth) + 1}.txt`), false, `depth=${depth} 不得进入下一层`);
    if (depth === 0 || depth === 10) {
      assert.equal(receipt.content.includes("level11.txt"), false, "第 11 层不读取");
      assert.equal(ipc.calls.readDir.some((path) => path.endsWith("/d10")), false, "不得 readDir 第 10 级子目录");
    }
  }
  assert.equal(LIST_DIR_MAX_DEPTH, 10);
});

test("AY list_dir empty and ignored: empty dir is explicit and ignored entries are shown without expansion", async (t) => {
  const root = makeTempRoot(t, "audit-ay-empty-");
  mkdirSync(join(root, "empty"));
  const emptyIpc = createFsIpc();
  const emptyDispatch = createDispatch(root, emptyIpc);
  const empty = await emptyDispatch({ type: "list_dir", path: "empty" }, new AbortController().signal);
  assert.equal(empty.ok, true);
  assert.ok(empty.content.includes(`Resolved path: ${join(root, "empty")}`), empty.content);
  assert.match(empty.content, /\(empty directory\)/);
  assert.equal(emptyIpc.calls.readDir.length, 1);

  const ignoredRoot = makeTempRoot(t, "audit-ay-ignored-");
  mkdirSync(join(ignoredRoot, "node_modules"));
  mkdirSync(join(ignoredRoot, "src"));
  writeFileSync(join(ignoredRoot, "node_modules", "secret.txt"), "secret");
  writeFileSync(join(ignoredRoot, "src", "app.ts"), "app");
  writeFileSync(join(ignoredRoot, "z.txt"), "z");
  const ignoredIpc = createFsIpc({ reverseEntries: true });
  const ignoredDispatch = createDispatch(ignoredRoot, ignoredIpc);
  const ignored = await ignoredDispatch(
    { type: "list_dir", path: ".", depth: 3 },
    new AbortController().signal,
  );
  assert.equal(ignored.ok, true);
  assert.ok(ignored.content.includes(`[dir] ${ignoredRoot}/node_modules/ (ignored)`), ignored.content);
  assert.equal(ignored.content.includes("secret.txt"), false, "忽略项不得展开");
  assert.equal(ignoredIpc.calls.readDir.some((path) => path.includes("node_modules")), false);
  assert.ok(ignored.content.indexOf(`[dir] ${ignoredRoot}/src/`) < ignored.content.indexOf(`[file] ${ignoredRoot}/z.txt`), "目录优先");
  assert.ok(ignored.content.indexOf(`[file] ${ignoredRoot}/z.txt`) < ignored.content.indexOf("(ignored)"), "忽略项沉底");
});

// ---------------------------------------------------------------------------
// 2. 失败与权限：绝不把失败伪装为空目录
// ---------------------------------------------------------------------------

test("AY list_dir failures: top-level error and child EACCES keep explicit failure, never fake empty", async (t) => {
  const root = makeTempRoot(t, "audit-ay-fail-");
  writeFileSync(join(root, "good.txt"), "good");
  mkdirSync(join(root, "locked"));
  writeFileSync(join(root, "locked", "secret.txt"), "secret");
  writeFileSync(join(root, "z.txt"), "z");

  const topIpc = createFsIpc({ readDirErrors: { [root]: new Error("EACCES: top-level denied") } });
  const topDispatch = createDispatch(root, topIpc);
  const top = await topDispatch({ type: "list_dir", path: "." }, new AbortController().signal);
  assert.equal(top.ok, false);
  assert.equal(top.status, "failed");
  assert.equal(top.attempted, true);
  assert.equal(top.failure?.code, "DIRECTORY_READ_FAILED");
  assert.match(top.content, /EACCES: top-level denied/);
  assert.equal(top.content.includes("(empty directory)"), false, "顶层失败不是空目录");

  const childIpc = createFsIpc({
    readDirErrors: { [join(root, "locked")]: new Error("EACCES: permission denied") },
  });
  const childDispatch = createDispatch(root, childIpc);
  const child = await childDispatch(
    { type: "list_dir", path: ".", depth: 2 },
    new AbortController().signal,
  );
  assert.equal(child.ok, false);
  assert.equal(child.status, "failed");
  assert.equal(child.attempted, true);
  assert.equal(child.failure?.code, "DIRECTORY_READ_FAILED");
  assert.ok(child.content.includes(`[file] ${root}/good.txt`), "保留已读到的部分结果");
  assert.ok(child.content.includes(`[file] ${root}/z.txt`), "继续列出其他兄弟项");
  assert.match(child.content, /\[error\].*permission denied/);
  assert.equal(child.content.includes("secret.txt"), false);
  assert.equal(child.content.includes("(empty directory)"), false, "子目录失败不得伪装成空目录");
});

// ---------------------------------------------------------------------------
// 3. 结果数量、单行与总输出体积有界
// ---------------------------------------------------------------------------

test("AY list_dir bounds: entry count limit truncates at 500 and reports truncated", async (t) => {
  // 使用短虚拟根路径，避免宿主 TMPDIR 长度把总字符上限提前触发，确保测到的是 500 条目上限。
  const root = "/ay-count-root";
  const entries = Array.from({ length: 520 }, (_, index) => ({
    name: `f${String(index).padStart(3, "0")}.txt`,
    is_dir: false,
    ignored: false,
  })).reverse();
  const ipc = createFsIpc({
    readDirOverride: { [root]: entries },
    realpathOverride: { [root]: root },
  });
  const dispatch = createDispatch(root, ipc);
  const receipt = await dispatch({ type: "list_dir", path: "." }, new AbortController().signal);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.truncated, true);
  assert.equal(LIST_DIR_MAX_ENTRIES, 500);
  const fileLines = receipt.content.split("\n").filter((line) => line.startsWith("[file] "));
  assert.equal(fileLines.length, LIST_DIR_MAX_ENTRIES);
  assert.match(receipt.content, /truncated/i);
  // The native stream is deliberately reversed: a global sort before slicing
  // would require reading all 520. Only sort the 500 entries actually returned.
  assert.equal(fileLines[0], `[file] ${root}/f020.txt`);
  assert.equal(fileLines.at(-1), `[file] ${root}/f519.txt`);
  assert.equal(receipt.content.includes("f019.txt"), false);
  assert.deepEqual(ipc.calls.scoped, [{ workspaceRoot: root, path: root, limit: 500 }]);
  assert.deepEqual(ipc.calls.legacy, []);
});

test("AY63 list_dir stops if the host workspace changes during path resolution", async (t) => {
  let current = makeTempRoot(t, "ay63-current-");
  const next = makeTempRoot(t, "ay63-next-");
  const ipc = createFsIpc({ onRealpath: () => { current = next; } });
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => current, ipcPorts: ipc.ports });
  const receipt = await dispatch({ type: "list_dir", path: "." }, new AbortController().signal);
  assert.equal(receipt.ok, false);
  assert.match(receipt.content, /工作区已切换/);
  assert.deepEqual(ipc.calls.scoped, []);
  assert.deepEqual(ipc.calls.legacy, []);
});

test("AY63 list_dir passes only the host root and remaining native budget across siblings", async () => {
  const root = "/ay63";
  const dirs = ["a", "b", "c"].map((name) => ({ name, is_dir: true, ignored: false }));
  const ipc = createFsIpc({
    realpathOverride: { [root]: root, ...Object.fromEntries(dirs.map(({ name }) => [join(root, name), join(root, name)])) },
    readDirOverride: {
      [root]: dirs,
      [join(root, "a")]: makeSyntheticEntries(root, 490, 12),
      [join(root, "b")]: makeSyntheticEntries(root, 12, 12),
    },
  });
  const receipt = await createDispatch(root, ipc)({ type: "list_dir", path: ".", depth: 2 }, new AbortController().signal);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.truncated, true);
  assert.equal(receipt.raw.entryCount, 500);
  assert.deepEqual(ipc.calls.scoped, [
    { workspaceRoot: root, path: root, limit: 500 },
    { workspaceRoot: root, path: `${root}/a`, limit: 497 },
    { workspaceRoot: root, path: `${root}/b`, limit: 7 },
  ]);
  assert.ok(!ipc.calls.realpath.includes(`${root}/c`));
  assert.deepEqual(ipc.calls.legacy, []);
});

test("AY63 list_dir honors native skip markers and never reuses a failed batch budget", async (t) => {
  const root = makeTempRoot(t, "ay63-batch-");
  for (const name of ["a", "b"]) mkdirSync(join(root, name));
  const ipc = createFsIpc({
    readDirOverride: { [root]: [
      { name: "link", is_dir: false, ignored: false, outside_workspace: true },
      { name: "a", is_dir: true, ignored: false },
      { name: "b", is_dir: true, ignored: false },
    ] },
    readDirErrors: { [join(root, "a")]: new Error("native read failed") },
  });
  const receipt = await createDispatch(root, ipc)({ type: "list_dir", path: ".", depth: 2 }, new AbortController().signal);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.truncated, true);
  assert.match(receipt.content, /link.*outside workspace/);
  assert.match(receipt.content, /native read failed/);
  assert.deepEqual(ipc.calls.readDir, [root, join(root, "a")]);
  assert.ok(!ipc.calls.realpath.includes(join(root, "link")));
  assert.deepEqual(ipc.calls.legacy, []);
});

test("AY list_dir bounds: single line and total output are capped with truncated receipts", async (t) => {
  const root = makeTempRoot(t, "audit-ay-size-");
  const longEntry = [{
    name: `long-${"x".repeat(LIST_DIR_MAX_LINE_CHARS + 500)}`,
    path: join(root, "long-entry"),
    is_dir: false,
    ignored: false,
  }];
  const lineIpc = createFsIpc({ readDirOverride: { [root]: longEntry } });
  const lineDispatch = createDispatch(root, lineIpc);
  const lineReceipt = await lineDispatch({ type: "list_dir", path: "." }, new AbortController().signal);
  assert.equal(lineReceipt.ok, true);
  assert.equal(lineReceipt.truncated, true);
  assert.ok(lineReceipt.content.length <= LIST_DIR_MAX_OUTPUT_CHARS);
  for (const line of lineReceipt.content.split("\n")) {
    assert.ok(line.length <= LIST_DIR_MAX_LINE_CHARS, `单行超限：${line.length}`);
  }

  const manyEntries = makeSyntheticEntries(root, 420, 360, "long");
  const sizeIpc = createFsIpc({ readDirOverride: { [root]: manyEntries } });
  const sizeDispatch = createDispatch(root, sizeIpc);
  const sizeReceipt = await sizeDispatch({ type: "list_dir", path: "." }, new AbortController().signal);
  assert.equal(sizeReceipt.ok, true);
  assert.equal(sizeReceipt.truncated, true);
  assert.ok(sizeReceipt.content.length <= LIST_DIR_MAX_OUTPUT_CHARS, `输出超限：${sizeReceipt.content.length}`);
  const listed = sizeReceipt.content.split("\n").filter((line) => line.startsWith("[file] ")).length;
  assert.ok(listed > 0 && listed < manyEntries.length, `应按输出上限截断，实际 ${listed}`);
});

// ---------------------------------------------------------------------------
// 4. 非法参数与深度：能力门禁和分发器双重零读取
// ---------------------------------------------------------------------------

test("AY list_dir validation: invalid depth, path and extra args reject before any read", async (t) => {
  const root = makeTempRoot(t, "audit-ay-invalid-");
  writeFileSync(join(root, "a.txt"), "a");
  const ipc = createFsIpc();
  const dispatch = createDispatch(root, ipc);
  const signal = new AbortController().signal;
  const invalidDepths = [
    ["negative", -1],
    ["too-deep", LIST_DIR_MAX_DEPTH + 1],
    ["fraction", 1.5],
    ["nan", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY],
    ["string", "2"],
    ["null", null],
    ["boolean", true],
    ["array", []],
    ["object", {}],
  ];
  for (const [label, depth] of invalidDepths) {
    const call = { type: "list_dir", path: ".", depth };
    const capability = checkToolCapability(call, { gatewayMode: "agent" });
    assert.equal(capability.allowed, false, `${label} 应被能力门禁拒绝`);
    assert.match(capability.message, /未读取目录/, label);
    const receipt = await dispatch(call, signal);
    assert.equal(receipt.ok, false, label);
    assert.equal(receipt.attempted, false, label);
    assert.match(receipt.failure?.message ?? "", /未读取目录/, label);
  }

  for (const call of [
    { type: "list_dir", path: "" },
    { type: "list_dir" },
    { type: "list_dir", path: ".", about: 123 },
    { type: "list_dir", path: ".", recursive: true },
    { type: "list_dir", path: ".", workspaceRoot: root },
    { type: "list_dir", path: ".", workspace_root: root },
    { type: "list_dir", path: ".", limit: 501 },
  ]) {
    const capability = checkToolCapability(call, { gatewayMode: "agent" });
    assert.equal(capability.allowed, false, JSON.stringify(call));
    assert.match(capability.message, /未读取目录/);
    const receipt = await dispatch(call, signal);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.attempted, false);
    assert.match(receipt.failure?.message ?? "", /未读取目录/);
  }
  assert.deepEqual(ipc.calls.readDir, [], "所有非法参数都零 readDir");
  assert.deepEqual(ipc.calls.realpath, [], "参数校验在 realpath 之前");

  for (const gatewayMode of ["ask", "chat"]) {
    const denied = checkToolCapability({ type: "list_dir", path: "." }, { gatewayMode });
    assert.equal(denied.allowed, false);
    assert.equal(denied.code, "ASK_MODE_NO_TOOLS");
    assert.match(denied.message, /未读取目录/);
  }
  assert.equal(checkToolCapability({ type: "list_dir", path: "." }, { gatewayMode: "agent" }).allowed, true);
  assert.equal(checkToolCapability({ type: "list_dir", path: ".", depth: 0 }, { gatewayMode: "plan" }).allowed, true);
  assert.equal(checkToolCapability({ type: "list_dir", path: ".", depth: 10 }, { gatewayMode: "plan" }).allowed, true);
  assert.equal(checkToolCapability({ type: "list_dir", path: "." }, { gatewayMode: "bogus" }).code, "MODE_TOOL_DISABLED");
});

// ---------------------------------------------------------------------------
// 5. 授权边界：工作区外、软链越界/循环、realpath 能力缺失或失败
// ---------------------------------------------------------------------------

test("AY list_dir boundary: outside paths and symlink escapes never recurse, and symlink loops terminate", async (t) => {
  const root = makeTempRoot(t, "audit-ay-ws-");
  const outside = makeTempRoot(t, "audit-ay-outside-");
  writeFileSync(join(outside, "outside-secret.txt"), "TOP-SECRET");
  mkdirSync(join(root, "a-real"));
  writeFileSync(join(root, "a-real", "inside.txt"), "inside");
  writeFileSync(join(root, "root.txt"), "root");
  symlinkSync(outside, join(root, "escape"));
  symlinkSync(root, join(root, "loop"));
  symlinkSync(join(root, "a-real"), join(root, "z-link"));

  const ipc = createFsIpc();
  const dispatch = createDispatch(root, ipc);
  const signal = new AbortController().signal;

  const listed = await dispatch({ type: "list_dir", path: ".", depth: 3 }, signal);
  assert.equal(listed.ok, true, listed.content);
  assert.equal(listed.truncated, true, "跳过越界/循环分支应明确标记未完整展开");
  assert.ok(listed.content.includes(`[file] ${root}/root.txt`), listed.content);
  assert.ok(listed.content.includes(`[file] ${root}/a-real/inside.txt`), listed.content);
  assert.match(listed.content, /escape.*outside workspace/i);
  assert.match(listed.content, /loop.*already visited/i);
  assert.match(listed.content, /z-link.*already visited/i);
  assert.equal(listed.content.includes("outside-secret.txt"), false, "不得读取工作区外内容");
  assert.equal(listed.content.includes("TOP-SECRET"), false);
  assert.equal(ipc.calls.readDir.some((path) => path.startsWith(outside)), false, "不得对工作区外目录调用 readDir");
  assert.equal(ipc.calls.readDir.some((path) => path.includes("loop") || path.includes("z-link")), false, "不得沿循环/别名软链读取");
  assert.ok(ipc.calls.readDir.length <= 3, `遍历应终止，实际 readDir ${ipc.calls.readDir.length} 次`);

  const directOutsideIpc = createFsIpc();
  const directOutsideDispatch = createDispatch(root, directOutsideIpc);
  const directOutside = await directOutsideDispatch(
    { type: "list_dir", path: outside },
    signal,
  );
  assert.equal(directOutside.ok, false);
  assert.equal(directOutside.attempted, false);
  assert.equal(directOutside.failure?.code, "PATH_OUTSIDE_WORKSPACE");
  assert.match(directOutside.failure?.message ?? "", /未读取目录/);
  assert.deepEqual(directOutsideIpc.calls.readDir, []);

  const escapeIpc = createFsIpc();
  const escapeDispatch = createDispatch(root, escapeIpc);
  const escape = await escapeDispatch({ type: "list_dir", path: "escape", depth: 2 }, signal);
  assert.equal(escape.ok, false);
  assert.equal(escape.attempted, false);
  assert.equal(escape.failure?.code, "PATH_OUTSIDE_WORKSPACE");
  assert.match(escape.failure?.message ?? "", /未读取目录/);
  assert.deepEqual(escapeIpc.calls.readDir, [], "顶层软链越界在 readDir 前拒绝");
  assert.equal(escape.content.includes("outside-secret.txt"), false);
});

test("AY list_dir boundary: missing or failing realpath fails honestly and never falls back to one level", async (t) => {
  const root = makeTempRoot(t, "audit-ay-realpath-");
  mkdirSync(join(root, "bad"));
  writeFileSync(join(root, "good.txt"), "good");

  const missingIpc = createFsIpc({ noRealpath: true });
  const missingDispatch = createDispatch(root, missingIpc);
  const missing = await missingDispatch({ type: "list_dir", path: "." }, new AbortController().signal);
  assert.equal(missing.ok, false);
  assert.equal(missing.attempted, false);
  assert.equal(missing.failure?.code, "DIRECTORY_REALPATH_UNAVAILABLE");
  assert.match(missing.failure?.message ?? "", /未读取目录/);
  assert.deepEqual(missingIpc.calls.readDir, []);

  const badPath = join(root, "bad");
  const failingIpc = createFsIpc({ realpathErrors: { [badPath]: new Error("ENOENT: vanished") } });
  const failingDispatch = createDispatch(root, failingIpc);
  const failing = await failingDispatch(
    { type: "list_dir", path: ".", depth: 2 },
    new AbortController().signal,
  );
  assert.equal(failing.ok, false);
  assert.equal(failing.attempted, true);
  assert.equal(failing.failure?.code, "DIRECTORY_REALPATH_FAILED");
  assert.ok(failing.content.includes(`[file] ${root}/good.txt`), "保留已读部分");
  assert.match(failing.content, /\[error\].*ENOENT: vanished/);
  assert.equal(failing.content.includes("(empty directory)"), false);
  assert.equal(failingIpc.calls.readDir.some((path) => path.includes("/bad")), false);
});

// ---------------------------------------------------------------------------
// 6. 取消与 read_dir 兼容
// ---------------------------------------------------------------------------

test("AY list_dir cancel: pre-abort and mid-recursion cancellation stop reads and keep explicit cancelled receipts", async (t) => {
  const root = makeTempRoot(t, "audit-ay-cancel-");
  mkdirSync(join(root, "a"));
  mkdirSync(join(root, "b"));
  writeFileSync(join(root, "a", "one.txt"), "1");
  writeFileSync(join(root, "b", "two.txt"), "2");

  const preIpc = createFsIpc();
  const preDispatch = createDispatch(root, preIpc);
  const preController = new AbortController();
  preController.abort("before");
  const pre = await preDispatch({ type: "list_dir", path: ".", depth: 2 }, preController.signal);
  assert.equal(pre.status, "cancelled");
  assert.equal(pre.ok, false);
  assert.equal(pre.attempted, false);
  assert.deepEqual(preIpc.calls.readDir, []);
  assert.deepEqual(preIpc.calls.realpath, []);

  const midController = new AbortController();
  const midIpc = createFsIpc({
    onReadDir: async (_dir, count) => {
      if (count === 2) midController.abort("mid-recursion");
    },
  });
  const midDispatch = createDispatch(root, midIpc);
  const mid = await midDispatch({ type: "list_dir", path: ".", depth: 2 }, midController.signal);
  assert.equal(mid.status, "cancelled");
  assert.equal(mid.ok, false);
  assert.equal(mid.attempted, true);
  assert.equal(mid.failure?.code, "CANCELLED");
  assert.equal(midIpc.calls.readDir.length, 2, "取消后不得继续读取兄弟目录");
  assert.match(mid.content, /Resolved path:/);
  assert.match(mid.content, /CANCELLED|cancel/i);
});

test("AY read_dir compatibility: legacy call stays one-level relative format with one IPC and no realpath", async (t) => {
  const root = makeTempRoot(t, "audit-ay-read-dir-");
  mkdirSync(join(root, "sub"));
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "z.txt"), "z");
  writeFileSync(join(root, "sub", "nested.txt"), "nested");

  const ipc = createFsIpc({
    readDirOverride: {
      [root]: [
        { name: "node_modules", path: join(root, "node_modules"), is_dir: true, ignored: true },
        { name: "sub", path: join(root, "sub"), is_dir: true, ignored: false },
        { name: "z.txt", path: join(root, "z.txt"), is_dir: false, ignored: false },
      ],
    },
  });
  const dispatch = createDispatch(root, ipc);
  const receipt = await dispatch({ type: "read_dir", path: "." }, new AbortController().signal);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.content, "[dir] node_modules (ignored)\n[dir] sub\n[file] z.txt");
  assert.equal(ipc.calls.readDir.length, 1);
  assert.equal(ipc.calls.readDir[0], root);
  assert.deepEqual(ipc.calls.realpath, [], "read_dir 旧调用不新增 realpath 依赖");
  assert.deepEqual(ipc.calls.legacy, [{ path: root }]);
  assert.deepEqual(ipc.calls.scoped, []);
  assert.equal(receipt.content.includes("nested.txt"), false);
});

// ---------------------------------------------------------------------------
// 7. 三协议真实装配、旧客户端目录、契约计数
// ---------------------------------------------------------------------------

test("AY wire: real ChatOrchestrator requests produce depth in all three protocols, Ask zero tools, legacy catalog unchanged", async (t) => {
  const root = makeTempRoot(t, "audit-ay-wire-");
  writeFileSync(join(root, "a.txt"), "a");
  const agent = await runOrchestratorScenario(t, {
    root,
    ipc: createFsIpc(),
    executionMode: "agent",
    turns: [{ text: "ok" }],
  });
  const plan = await runOrchestratorScenario(t, {
    root,
    ipc: createFsIpc(),
    executionMode: "plan",
    turns: [{ text: "ok" }],
  });
  const ask = await runOrchestratorScenario(t, {
    root,
    ipc: createFsIpc(),
    executionMode: "ask",
    turns: [{ text: "ok" }],
  });

  assert.equal(agent.requests.length, 1);
  assert.equal(plan.requests.length, 1);
  assert.equal(ask.requests.length, 1);
  assert.equal(agent.requests[0].headers["x-ide-mode"], "agent");
  assert.equal(plan.requests[0].headers["x-ide-mode"], "plan");
  assert.equal(ask.requests[0].headers["x-ide-mode"], "chat");
  assert.equal(ask.requests[0].headers["x-ide-tools"], "");
  assert.equal(ask.requests[0].body.tools, undefined);
  assert.ok(agent.requests[0].headers["x-ide-tools"].split(",").includes("list_dir"));
  assert.ok(plan.requests[0].headers["x-ide-tools"].split(",").includes("list_dir"));

  const prepared = prepareViaGateway({
    agent: { body: agent.requests[0].body, headers: requestGatewayHeaders(agent.requests[0]) },
    plan: { body: plan.requests[0].body, headers: requestGatewayHeaders(plan.requests[0]) },
    ask: { body: ask.requests[0].body, headers: requestGatewayHeaders(ask.requests[0]) },
    legacy: {
      body: { model: "fixture-model", messages: [{ role: "user", content: "legacy" }] },
      headers: {},
    },
  });

  for (const mode of ["agent", "plan"]) {
    for (const wire of ["chat", "responses", "anthropic"]) {
      const tools = gatewayTools(prepared[mode], wire);
      const tool = tools.list_dir;
      assert.ok(tool, `${mode}/${wire} 缺少 list_dir`);
      assert.match(tool.description, /absolute path/i, `${mode}/${wire} description`);
      assert.match(tool.description, /depth/i, `${mode}/${wire} description depth`);
      const params = tool.parameters;
      assert.equal(params.type, "object");
      assert.deepEqual(params.required, ["path"]);
      assert.equal(params.additionalProperties, false);
      assert.equal(params.properties.path.type, "string");
      assert.equal(params.properties.depth.type, "integer");
      assert.equal(params.properties.depth.minimum, 0);
      assert.equal(params.properties.depth.maximum, LIST_DIR_MAX_DEPTH);
      assert.match(params.properties.depth.description, /default 1/i);
      assert.match(params.properties.depth.description, /0.*10/);
      assert.equal(params.properties.about.type, "string");
    }
    for (const modeKey of ["ask"]) {
      for (const wire of ["chat", "responses", "anthropic"]) {
        assert.deepEqual(gatewayTools(prepared[modeKey], wire), {}, `Ask/${wire} 零工具`);
      }
    }
  }

  for (const wire of ["chat", "responses", "anthropic"]) {
    assert.deepEqual(gatewayTools(prepared.ask, wire), {}, `Ask/${wire} 零工具`);
    const legacyTool = gatewayTools(prepared.legacy, wire).list_dir;
    assert.ok(legacyTool, `legacy/${wire} 旧客户端仍由目录补齐 list_dir`);
    assert.deepEqual(legacyTool.parameters, LIST_DIR_CATALOG.parameters, `legacy/${wire} 目录原件不得被改动`);
  }
});

test("AY contract: list_dir stays partial with accurate depth/boundary gaps and the measured 92/15/18/59 breakdown", () => {
  const report = buildToolContractReport(CATALOG_NAMES);
  assertToolContractBreakdown(report);
  const entry = WIRED_TOOL_CONTRACTS.list_dir;
  assert.equal(entry.status, "partial");
  assert.equal(entry.planReadOnly, true);
  const gaps = entry.gaps.join("\n");
  assert.match(gaps, /depth/i);
  assert.match(gaps, /0.*10|10/);
  assert.match(gaps, /500/);
  assert.match(gaps, /64/);
  assert.match(gaps, /TOCTOU|残余|符号链接|symlink/i);
  assert.ok(advertisedStaticToolNames({ gatewayMode: "agent" }).includes("list_dir"));
  assert.ok(advertisedStaticToolNames({ gatewayMode: "plan" }).includes("list_dir"));
  assert.equal(advertisedStaticToolNames({ gatewayMode: "chat" }).includes("list_dir"), false);
  const plan = buildToolRequestPlan({ gatewayMode: "plan" });
  const schema = plan.bodyTools.find((item) => item.function?.name === "list_dir")?.function;
  assert.ok(schema);
  assert.equal(schema.parameters.properties.depth.minimum, 0);
  assert.equal(schema.parameters.properties.depth.maximum, LIST_DIR_MAX_DEPTH);
});

// ---------------------------------------------------------------------------
// 8. 真实编排器下一轮回执与模式/子代理权限
// ---------------------------------------------------------------------------

test("AY orchestrator next round: successful list_dir and rejected depth preserve tool_call_id and receipt content", async (t) => {
  const root = makeTempRoot(t, "audit-ay-orch-ok-");
  mkdirSync(join(root, "a"));
  writeFileSync(join(root, "a", "inside.txt"), "inside");
  writeFileSync(join(root, "root.txt"), "root");

  const successIpc = createFsIpc();
  const success = await runOrchestratorScenario(t, {
    root,
    ipc: successIpc,
    turns: [
      [["call_list_ok", "list_dir", { path: ".", depth: 2 }]],
      { text: "完成" },
    ],
  });
  assert.equal(success.result.outcome, "success");
  assert.equal(success.requests.length, 2);
  assert.equal(success.prompts.length, 0, "list_dir 只读，strict 档不要求审批");
  assert.equal(success.result.receipts.length, 1);
  const okReceipt = success.result.receipts[0];
  assert.equal(okReceipt.operationId, "call_list_ok");
  assert.equal(okReceipt.status, "executed");
  assert.equal(okReceipt.ok, true);
  assert.ok(okReceipt.content.includes(`[file] ${root}/a/inside.txt`));
  const second = success.requests[1].body.messages;
  const assistant = second.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(assistant.tool_calls[0].id, "call_list_ok");
  const toolMessage = second.find((message) => message.role === "tool");
  assert.equal(toolMessage.tool_call_id, "call_list_ok");
  assert.equal(toolMessage.name, "list_dir");
  assert.equal(toolMessage.content, okReceipt.content);
  assert.equal(successIpc.calls.readDir.length, 2);

  const invalidIpc = createFsIpc();
  const invalid = await runOrchestratorScenario(t, {
    root,
    ipc: invalidIpc,
    turns: [
      [["call_list_bad_depth", "list_dir", { path: ".", depth: 99 }]],
      { text: "完成" },
    ],
  });
  assert.equal(invalid.result.receipts.length, 1);
  const denied = invalid.result.receipts[0];
  assert.equal(denied.operationId, "call_list_bad_depth");
  assert.equal(denied.attempted, false);
  assert.equal(denied.ok, false);
  assert.match(denied.content, /未读取目录/);
  assert.deepEqual(invalidIpc.calls.readDir, [], "能力门禁拒绝发生在分发前");
  assert.equal(invalid.dispatchCalls.length, 0);
  const invalidToolMessage = invalid.requests[1].body.messages.find((message) => message.role === "tool");
  assert.equal(invalidToolMessage.tool_call_id, "call_list_bad_depth");
  assert.match(invalidToolMessage.content, /未读取目录/);
});

test("AY orchestrator next round: subdirectory failure and truncation are visible in the real next request", async (t) => {
  const root = makeTempRoot(t, "audit-ay-orch-fail-");
  writeFileSync(join(root, "good.txt"), "good");
  mkdirSync(join(root, "locked"));
  writeFileSync(join(root, "locked", "secret.txt"), "secret");
  const errorIpc = createFsIpc({
    readDirErrors: { [join(root, "locked")]: new Error("EACCES: locked") },
  });
  const failed = await runOrchestratorScenario(t, {
    root,
    ipc: errorIpc,
    turns: [
      [["call_list_locked", "list_dir", { path: ".", depth: 2 }]],
      { text: "完成" },
    ],
  });
  const failedReceipt = failed.result.receipts[0];
  assert.equal(failedReceipt.ok, false);
  assert.equal(failedReceipt.status, "failed");
  assert.match(failedReceipt.content, /EACCES: locked/);
  assert.equal(failedReceipt.content.includes("(empty directory)"), false);
  const failedToolMessage = failed.requests[1].body.messages.find((message) => message.role === "tool");
  assert.equal(failedToolMessage.tool_call_id, "call_list_locked");
  assert.match(failedToolMessage.content, /good\.txt/);
  assert.match(failedToolMessage.content, /EACCES: locked/);

  const bigRoot = makeTempRoot(t, "audit-ay-orch-big-");
  for (let index = 0; index < 501; index += 1) {
    writeFileSync(join(bigRoot, `f${String(index).padStart(3, "0")}.txt`), "");
  }
  const bigIpc = createFsIpc();
  const truncated = await runOrchestratorScenario(t, {
    root: bigRoot,
    ipc: bigIpc,
    turns: [
      [["call_list_big", "list_dir", { path: "." }]],
      { text: "完成" },
    ],
  });
  const truncatedReceipt = truncated.result.receipts[0];
  assert.equal(truncatedReceipt.ok, true);
  assert.equal(truncatedReceipt.truncated, true);
  const truncatedToolMessage = truncated.requests[1].body.messages.find((message) => message.role === "tool");
  assert.equal(truncatedToolMessage.tool_call_id, "call_list_big");
  assert.match(truncatedToolMessage.content, /truncated/i);
  const bigFileLines = truncatedToolMessage.content.split("\n").filter((line) => line.startsWith("[file] "));
  assert.ok(bigFileLines.length > 0 && bigFileLines.length <= LIST_DIR_MAX_ENTRIES, `实际列出 ${bigFileLines.length} 条`);
  assert.ok(bigFileLines.length < 501, "501 个文件不应全部展开");
});

test("AY modes: Ask advertises zero tools, Plan allows list_dir and denies write before dispatch", async (t) => {
  const root = makeTempRoot(t, "audit-ay-modes-");
  writeFileSync(join(root, "a.txt"), "a");

  const askIpc = createFsIpc();
  const ask = await runOrchestratorScenario(t, {
    root,
    ipc: askIpc,
    executionMode: "ask",
    turns: [[["call_ask_list", "list_dir", { path: "." }]]],
  });
  assert.equal(ask.result.receipts.length, 0);
  assert.equal(ask.dispatchCalls.length, 0);
  assert.deepEqual(askIpc.calls.readDir, []);
  assert.deepEqual(askIpc.calls.realpath, []);
  assert.equal(ask.requests.length, 1);
  assert.equal(ask.requests[0].headers["x-ide-mode"], "chat");
  assert.equal(ask.requests[0].headers["x-ide-tools"], "");
  assert.equal(ask.requests[0].body.tools, undefined);
  assert.equal(buildToolRequestPlan({ gatewayMode: "chat" }).staticTools.length, 0);

  const planIpc = createFsIpc();
  const plan = await runOrchestratorScenario(t, {
    root,
    ipc: planIpc,
    executionMode: "plan",
    turns: [
      [[
        "call_plan_list", "list_dir", { path: ".", depth: 1 },
      ], [
        "call_plan_write", "write_file", { path: join(root, "new.txt"), content: "no" },
      ]],
      { text: "方案完成" },
    ],
  });
  assert.equal(plan.prompts.length, 0);
  assert.equal(plan.result.receipts.length, 2);
  const byId = Object.fromEntries(plan.result.receipts.map((receipt) => [receipt.operationId, receipt]));
  assert.equal(byId.call_plan_list.status, "executed");
  assert.equal(byId.call_plan_list.ok, true);
  assert.ok(byId.call_plan_list.content.includes(`[file] ${root}/a.txt`));
  assert.equal(byId.call_plan_write.ok, false);
  assert.equal(byId.call_plan_write.attempted, false);
  assert.equal(byId.call_plan_write.failure?.code, "PLAN_MODE_READ_ONLY");
  assert.deepEqual(planIpc.calls.write, [], "Plan 写工具在分发前拒绝，零写入");
  assert.equal(planIpc.calls.readDir.length, 1);
  assert.equal(plan.requests[0].headers["x-ide-mode"], "plan");
  assert.equal(plan.requests[0].headers["x-ide-tools"].split(",").includes("list_dir"), true);
  const planToolMessages = plan.requests[1].body.messages.filter((message) => message.role === "tool");
  assert.deepEqual(planToolMessages.map((message) => message.tool_call_id), ["call_plan_list", "call_plan_write"]);
});

test("AY subagent: keeps read-only allowlist, list_dir works, bad depth and write/ask are denied without extra reads", async (t) => {
  const root = makeTempRoot(t, "audit-ay-subagent-");
  mkdirSync(join(root, "a"));
  writeFileSync(join(root, "a", "inside.txt"), "inside");
  writeFileSync(join(root, "root.txt"), "root");
  const ipc = createFsIpc();
  const requests = [];
  const queue = createApprovalQueue();
  const gatewayClient = {
    async *streamChatCompletions(request) {
      requests.push(request);
      const firstRound = !request.body.messages.some((message) => message.role === "tool");
      const delta = firstRound
        ? {
            tool_calls: [
              { id: "sub_list_ok", index: 0, function: { name: "list_dir", arguments: JSON.stringify({ path: ".", depth: 2 }) } },
              { id: "sub_list_bad", index: 1, function: { name: "list_dir", arguments: JSON.stringify({ path: ".", depth: 42 }) } },
              { id: "sub_write", index: 2, function: { name: "write_file", arguments: JSON.stringify({ path: join(root, "x.txt"), content: "x" }) } },
              { id: "sub_ask", index: 3, function: { name: "ask_user", arguments: JSON.stringify({ questions: [] }) } },
            ],
          }
        : { content: "子任务结束" };
      yield { data: JSON.stringify({ choices: [{ delta }] }) };
      if (firstRound) {
        yield { data: JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }) };
      }
      yield { isDone: true, data: "[DONE]" };
    },
  };
  const agent = createDesktopAgent({
    gatewayClient,
    getWorkspaceRoot: () => root,
    getSessionId: () => "ay-subagent-session",
    resolveModel: () => "fixture-model",
    ipcPorts: ipc.ports,
    requestApproval: queue.requestApproval,
  });
  try {
    const result = await agent.subagentRunner.spawn({ prompt: "核对目录", role: "reviewer" });
    assert.equal(result.ok, true, result.error ?? "子代理应完成");
    assert.equal(result.toolReceipts.length, 4);
    const byId = Object.fromEntries(result.toolReceipts.map((receipt) => [receipt.operationId, receipt]));
    assert.equal(byId.sub_list_ok.status, "executed");
    assert.equal(byId.sub_list_ok.ok, true);
    assert.ok(byId.sub_list_ok.content.includes(`[file] ${root}/a/inside.txt`));
    assert.equal(byId.sub_list_bad.ok, false);
    assert.equal(byId.sub_list_bad.attempted, false);
    assert.equal(byId.sub_list_bad.failure?.code, "INVALID_TOOL_ARGUMENTS");
    assert.match(byId.sub_list_bad.content, /未读取目录/);
    assert.equal(byId.sub_write.ok, false);
    assert.equal(byId.sub_write.attempted, false);
    assert.equal(byId.sub_write.failure?.code, "TOOL_NOT_IN_ALLOWED_SCOPE");
    assert.equal(byId.sub_ask.attempted, false);
    assert.equal(byId.sub_ask.ok, false);
    assert.equal(ipc.calls.readDir.length, 2, "只有有效的 list_dir 递归读到两层");
    assert.deepEqual(ipc.calls.write, [], "子代理不得写入");
    assert.ok(requests.length >= 2);
    for (const request of requests) {
      assert.equal(request.headers.mode, "subagent");
      const tools = String(request.headers.tools ?? "").split(",").filter(Boolean);
      assert.equal(tools.includes("list_dir"), true);
      assert.equal(tools.includes("read_file"), true);
      assert.equal(tools.includes("write_file"), false);
      assert.equal(tools.includes("ask_user"), false);
    }
  } finally {
    agent.subagentRunner.dispose();
    queue.dispose();
  }
});

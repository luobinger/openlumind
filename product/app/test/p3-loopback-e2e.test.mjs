import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { exec as execCallback } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "tsx/esm/api";
import { handleEvent } from "../../tools/code-map/engine.mjs";

register();

const execAsync = promisify(execCallback);

const {
  ChatOrchestrator,
  extractAutoTitle,
  normalizePendingStreamDrafts,
} = await import("../src-next/app/chatOrchestrator.ts");
const { createApprovalQueue, createDesktopAgent } = await import(
  "../src-next/app/desktopAgent.ts"
);
const { GatewayClient, GatewayHttpError, createRuntimeGatewayClient } = await import(
  "../src-next/core/gateway/index.ts"
);
const { evaluateSecurityGates } = await import("../src-next/core/security/index.ts");
const {
  createEvidenceLedger,
  inspectReceipt,
  isCommand,
  isDocOnlyWrite,
  isReadOnlyQueryCall,
  isWriting,
  mutationTargets,
  workspaceMutationFor,
} = await import("../src-next/features/agent/evidenceLedger.ts");
const { createSubagentRunner } = await import(
  "../src-next/features/agent/subagentRuntime.ts"
);
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { SessionsStore } = await import("../src-next/features/sessions/sessionsStore.ts");

function createSyncStore(sessionId = "p3-session") {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

function sha256Hex(content) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

function writeSseEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function writeSseDone(res) {
  res.write("data: [DONE]\n\n");
}

async function startLoopbackSseServer(options) {
  const { requiredToken = null, handler } = options;
  const requests = [];
  const contextEvents = [];
  const sockets = new Set();

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString("utf8");
    let body = {};
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = { _raw: rawBody };
      }
    }

    const record = {
      method: req.method,
      url: req.url,
      headers: { ...req.headers },
      body,
      rawBody,
    };
    if (requiredToken && req.headers["x-openlumind-token"] !== requiredToken) {
      requests.push(record);
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Invalid runtime token" } }));
      return;
    }

    if (req.url === "/api/ide/context-event") {
      contextEvents.push(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      try {
        const result = options.contextEvent ? await options.contextEvent(body) : { ok: true, context: "" };
        res.end(JSON.stringify({ ...result, root: body.root }));
      } catch (error) {
        res.end(JSON.stringify({ ok: false, diagnostics: [{ code: "code_map_error", message: error.message }] }));
      }
      return;
    }
    requests.push(record);
    await handler(req, res, record, requests);
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    port: address.port,
    requests,
    contextEvents,
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function createTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openlumind-p3-e2e-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "openlumind-p3-outside-"));
  return {
    dir,
    outsideDir,
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    },
  };
}

/**
 * 真实临时磁盘 IPC 端口（仅在测试内）：
 * - files.* 读写改删真实临时目录，带真实 SHA-256 CAS；
 * - tasks.taskRunCapture 在真实 cwd 执行 shell 命令。
 */
function createRealTempDiskIpcPorts(workspaceRoot) {
  const callLog = [];

  const listDirEntries = (targetDir) => {
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      path: path.join(targetDir, entry.name),
      is_dir: entry.isDirectory(),
      ignored: false,
    }));
  };

  const walkFiles = (root, limit) => {
    const results = [];
    const stack = [root];
    while (stack.length > 0 && results.length < (limit ?? 500)) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else {
          results.push(full);
          if (results.length >= (limit ?? 500)) break;
        }
      }
    }
    return results;
  };

  return {
    callLog,
    ipcPorts: {
      files: {
        async readTextFile({ path: filePath }) {
          callLog.push({ cmd: "read_text_file", path: filePath });
          return fs.readFileSync(filePath, "utf8");
        },
        async writeTextFileIfUnchangedHashed({ path: filePath, expectedSha256, content }) {
          callLog.push({ cmd: "write_text_file_if_unchanged_hashed", path: filePath });
          if (expectedSha256 && fs.existsSync(filePath)) {
            const currentHash = sha256Hex(fs.readFileSync(filePath, "utf8"));
            if (currentHash !== expectedSha256) {
              throw new Error(`CAS conflict for ${filePath}`);
            }
          }
          fs.mkdirSync(path.dirname(filePath), { recursive: true });
          fs.writeFileSync(filePath, content, "utf8");
          return sha256Hex(content);
        },
        async editTextFile({ path: filePath, oldString, newString, replaceAll }) {
          callLog.push({ cmd: "edit_text_file", path: filePath });
          const original = fs.readFileSync(filePath, "utf8");
          if (!original.includes(oldString)) {
            return 0;
          }
          let count = 0;
          let updated;
          if (replaceAll) {
            const parts = original.split(oldString);
            count = parts.length - 1;
            updated = parts.join(newString);
          } else {
            const idx = original.indexOf(oldString);
            updated = `${original.slice(0, idx)}${newString}${original.slice(idx + oldString.length)}`;
            count = 1;
          }
          fs.writeFileSync(filePath, updated, "utf8");
          return count;
        },
        async readDir({ path: dirPath }) {
          callLog.push({ cmd: "read_dir", path: dirPath });
          return listDirEntries(dirPath);
        },
        async listProjectFiles({ root, limit }) {
          callLog.push({ cmd: "list_project_files", root });
          const all = walkFiles(root || workspaceRoot, limit ?? 500);
          return {
            files: all.map((p) => ({ path: path.relative(root || workspaceRoot, p), name: path.basename(p) })),
            truncated: false,
          };
        },
        async findFilesScan({ root, maxScan }) {
          callLog.push({ cmd: "find_files_scan", root });
          const all = walkFiles(root || workspaceRoot, maxScan ?? 500);
          return {
            files: all.map((p) => path.relative(root || workspaceRoot, p)),
            truncated: false,
            errors: [],
          };
        },
        async searchInProject({ root, query, caseSensitive }) {
          callLog.push({ cmd: "search_in_project", root, query });
          const all = walkFiles(root || workspaceRoot, 500);
          const needle = caseSensitive ? query : query.toLowerCase();
          const matches = [];
          for (const file of all) {
            const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
            lines.forEach((line, idx) => {
              const hay = caseSensitive ? line : line.toLowerCase();
              if (hay.includes(needle)) {
                matches.push({ file, line: idx + 1, text: line });
              }
            });
          }
          return matches;
        },
      },
      tasks: {
        async taskRunCapture({ cwd, command, timeoutSecs }) {
          callLog.push({ cmd: "task_run_capture", cwd, command });
          const cleanEnv = { ...process.env };
          delete cleanEnv.NODE_TEST_CONTEXT;
          try {
            const { stdout, stderr } = await execAsync(command, {
              cwd,
              env: cleanEnv,
              timeout: (timeoutSecs ?? 15) * 1000,
              maxBuffer: 1024 * 1024,
            });
            return {
              code: 0,
              stdout,
              stderr,
              combined: `${stdout}${stderr}`,
              timedOut: false,
              cancelled: false,
              sandbox: "seatbelt",
              sandboxDenied: false,
              sandboxBroken: false,
            };
          } catch (err) {
            return {
              code: typeof err.code === "number" ? err.code : 1,
              stdout: err.stdout ?? "",
              stderr: err.stderr ?? String(err.message ?? err),
              combined: `${err.stdout ?? ""}${err.stderr ?? ""}` || String(err.message ?? err),
              timedOut: Boolean(err.killed),
              cancelled: false,
              sandbox: "seatbelt",
              sandboxDenied: false,
              sandboxBroken: false,
            };
          }
        },
      },
      ai: {
        async webSearch() {
          throw new Error("Zero-egress loopback test: webSearch forbidden");
        },
        async webFetch() {
          throw new Error("Zero-egress loopback test: webFetch forbidden");
        },
      },
      machine: {
        async probeCommand({ args }) {
          callLog.push({ cmd: "machine_probe_command", args });
          return { ok: true, supported: true, text: `probe:${args.join(" ")}` };
        },
      },
    },
  };
}

/**
 * 对齐 Rust SQLite 协议的会话与 stream_draft 存储（测试内真实落盘 JSONL/JSON，支持跨实例重建恢复）。
 */
function createSqliteProtocolStore(stateFilePath) {
  const readDisk = () => {
    if (!fs.existsSync(stateFilePath)) {
      return { sessions: {}, transcripts: {}, drafts: {} };
    }
    return JSON.parse(fs.readFileSync(stateFilePath, "utf8"));
  };
  const writeDisk = (data) => {
    fs.mkdirSync(path.dirname(stateFilePath), { recursive: true });
    fs.writeFileSync(stateFilePath, JSON.stringify(data, null, 2), "utf8");
  };

  const ipcPort = {
    async sessionsIndex() {
      const db = readDisk();
      return Object.values(db.sessions).map((s) => ({
        sessionId: s.id,
        name: s.name ?? "",
        project: s.project ?? "",
        mode: s.mode ?? "agent",
        created: s.created ?? 0,
        closedAt: s.closedAt ?? 0,
        updatedAt: s.updatedAt ?? 0,
        isClosed: Boolean(s.closedAt),
        totalTurns: s.memory?.totalTurns ?? 0,
        preview: s.memory?.preview ?? "",
      }));
    },
    async sessionLoad({ sessionId }) {
      const db = readDisk();
      return db.sessions[sessionId] ?? null;
    },
    async snapshotLoad() {
      const db = readDisk();
      return { sessions: Object.values(db.sessions) };
    },
    async snapshotSave({ data }) {
      const db = readDisk();
      if (Array.isArray(data?.sessions)) {
        for (const s of data.sessions) {
          if (s?.id) db.sessions[s.id] = s;
        }
      }
      writeDisk(db);
    },
    async sessionDelete({ sessionId }) {
      const db = readDisk();
      delete db.sessions[sessionId];
      delete db.transcripts[sessionId];
      delete db.drafts[sessionId];
      writeDisk(db);
    },
    async sessionFork({ sessionId, newSessionId }) {
      const db = readDisk();
      const src = db.sessions[sessionId];
      if (!src) throw new Error(`missing session ${sessionId}`);
      db.sessions[newSessionId] = { ...src, id: newSessionId, updatedAt: Date.now() };
      db.transcripts[newSessionId] = [...(db.transcripts[sessionId] ?? [])];
      writeDisk(db);
      return newSessionId;
    },
    async transcriptWindow({ sessionId, offset = 0, limit = 128 }) {
      const db = readDisk();
      const rows = db.transcripts[sessionId] ?? [];
      return {
        sessionId,
        events: rows.slice(offset, offset + limit),
        total: rows.length,
        hasMore: offset + limit < rows.length,
      };
    },
    async transcriptAppend({ session, message, sequence }) {
      const db = readDisk();
      const id = session.id;
      const rows = db.transcripts[id] ?? [];
      if (sequence !== rows.length) {
        throw new Error(`SEQUENCE_MISMATCH: expected ${rows.length}, got ${sequence}`);
      }
      rows.push({ seq: sequence, message });
      db.transcripts[id] = rows;
      db.sessions[id] = {
        ...session,
        memory: {
          ...(session.memory ?? {}),
          transcriptCheckpoint: rows.length,
          totalTurns: rows.filter((r) => r.message?.role === "user").length,
        },
      };
      writeDisk(db);
    },
    async transcriptTruncate({ sessionId, length }) {
      const db = readDisk();
      const rows = db.transcripts[sessionId] ?? [];
      const clipped = rows.slice(0, Math.max(0, length));
      db.transcripts[sessionId] = clipped;
      if (db.sessions[sessionId]) {
        db.sessions[sessionId] = {
          ...db.sessions[sessionId],
          memory: {
            ...(db.sessions[sessionId].memory ?? {}),
            transcriptCheckpoint: clipped.length,
          },
        };
      }
      writeDisk(db);
    },
    async search({ query }) {
      const db = readDisk();
      const q = String(query ?? "").toLowerCase();
      const hits = [];
      for (const [sessionId, rows] of Object.entries(db.transcripts)) {
        for (const row of rows) {
          const content = String(row.message?.content ?? "");
          if (content.toLowerCase().includes(q)) {
            hits.push({
              sessionId,
              index: row.seq,
              messageSeq: row.seq,
              snippet: content,
              updatedAt: db.sessions[sessionId]?.updatedAt ?? 0,
            });
          }
        }
      }
      return hits;
    },
    async streamDraftAppend({ sessionId, gen, text, reasoning }) {
      const db = readDisk();
      const existing = db.drafts[sessionId] ?? { sessionId, gen, text: "", reasoning: "" };
      if (existing.gen !== gen) {
        db.drafts[sessionId] = { sessionId, gen, text: text ?? "", reasoning: reasoning ?? "" };
      } else {
        db.drafts[sessionId] = {
          sessionId,
          gen,
          text: `${existing.text}${text ?? ""}`,
          reasoning: `${existing.reasoning}${reasoning ?? ""}`,
        };
      }
      writeDisk(db);
    },
    async streamDraftReadAll() {
      const db = readDisk();
      return Object.values(db.drafts);
    },
    async streamDraftSnapshot({ sessionId }) {
      const db = readDisk();
      return db.drafts[sessionId] ?? null;
    },
    async streamDraftClear({ sessionId }) {
      const db = readDisk();
      delete db.drafts[sessionId];
      writeDisk(db);
    },
  };

  const sessionsPersist = {
    async appendTranscriptEvent(sessionId, message, sequence) {
      const existing = (await ipcPort.sessionLoad({ sessionId })) ?? {
        id: sessionId,
        created: Date.now(),
        memory: { transcriptCheckpoint: 0 },
      };
      const checkpoint = existing.memory?.transcriptCheckpoint ?? 0;
      assert.equal(
        checkpoint,
        sequence,
        `SQLite checkpoint (${checkpoint}) must equal sequence (${sequence})`,
      );
      await ipcPort.transcriptAppend({
        session: { ...existing, updatedAt: Date.now() },
        message,
        sequence,
      });
    },
    async truncateTranscript(sessionId, length, expectedLength) {
      if (expectedLength !== undefined) {
        const existing = await ipcPort.sessionLoad({ sessionId });
        const checkpoint = existing?.memory?.transcriptCheckpoint ?? 0;
        assert.equal(
          checkpoint,
          expectedLength,
          `truncate expected checkpoint ${expectedLength}, got ${checkpoint}`,
        );
      }
      await ipcPort.transcriptTruncate({ sessionId, length });
    },
    async appendDraft(sessionId, gen, text, reasoning) {
      await ipcPort.streamDraftAppend({ sessionId, gen, text, reasoning });
    },
    async readAllDrafts() {
      return normalizePendingStreamDrafts(await ipcPort.streamDraftReadAll());
    },
    async clearDraft(sessionId) {
      await ipcPort.streamDraftClear({ sessionId });
    },
  };

  return {
    ipcPort,
    sessionsPersist,
    readDisk,
    readTranscript: (sessionId) => readDisk().transcripts[sessionId] ?? [],
    readDrafts: () => readDisk().drafts,
  };
}

const cleanups = [];
afterEach(async () => {
  delete globalThis.__OPENLUMIND_RUNTIME__;
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn();
  }
});

describe("P3-1 zero-egress loopback SSE E2E full pipeline", () => {
  test("1. real HTTP/SSE stream + thinking + runtime auth headers + honest 401 rejection", async () => {
    const validToken = "tok-p3-loopback-secret-01";
    const server = await startLoopbackSseServer({
      requiredToken: validToken,
      handler: async (_req, res) => {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
        });
        writeSseEvent(res, { choices: [{ delta: { reasoning_content: "分析链路：" } }] });
        writeSseEvent(res, { choices: [{ delta: { reasoning_content: "核验鉴权头" } }] });
        writeSseEvent(res, { choices: [{ delta: { content: "回环 SSE " } }] });
        writeSseEvent(res, { choices: [{ delta: { content: "闭环通过。" } }] });
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    globalThis.__OPENLUMIND_RUNTIME__ = {
      managed: true,
      baseUrl: server.baseUrl,
      token: validToken,
    };

    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const db = createSqliteProtocolStore(path.join(ws.dir, ".db.json"));
    const sessionsStore = new SessionsStore({ port: db.ipcPort });
    cleanups.push(() => sessionsStore.dispose());

    const orch = new ChatOrchestrator({
      sessionId: "p3-s1-ok",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("p3-s1-ok"),
      gatewayClient: createRuntimeGatewayClient(),
      modelProvider: () => "local/test-qwen-32b",
      contextWindow: 65536,
      sessionsPersist: db.sessionsPersist,
    });
    cleanups.push(() => orch.dispose());

    const okRes = await orch.sendMessage("检查鉴权与流式回复");
    assert.equal(okRes.outcome, "success");

    assert.equal(server.requests.length, 1);
    const reqHeaders = server.requests[0].headers;
    assert.equal(reqHeaders["x-openlumind-token"], validToken);
    assert.equal(reqHeaders["x-openlumind-model-id"], "local/test-qwen-32b");
    assert.equal(reqHeaders["x-ide-context-window"], "65536");

    const snap = orch.store.getSnapshot();
    assert.equal(snap.status, "idle");
    assert.equal(snap.messages[1].thinking, "分析链路：核验鉴权头");
    assert.equal(snap.messages[1].content, "回环 SSE 闭环通过。");
    assert.equal(snap.messages[1].settled, true);

    await sessionsStore.loadSessions();
    assert.equal(sessionsStore.getSnapshot().sessions[0].id, "p3-s1-ok");

    // 无效 token → 诚实抛出 401，不吞错、不伪造回复
    const badClient = new GatewayClient({
      baseUrl: server.baseUrl,
      tokenProvider: () => "wrong-token",
    });
    const orchBad = new ChatOrchestrator({
      sessionId: "p3-s1-401",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("p3-s1-401"),
      gatewayClient: badClient,
      modelProvider: () => "local/test-qwen-32b",
      offlineDemoOnGatewayUnavailable: false,
    });
    cleanups.push(() => orchBad.dispose());

    const badRes = await orchBad.sendMessage("使用错误令牌发送");
    assert.equal(badRes.outcome, "error");
    assert.equal(server.requests.length, 2, "401 must not retry");

    const badSnap = orchBad.store.getSnapshot();
    assert.equal(badSnap.status, "error");
    assert.match(badSnap.error ?? "", /401/);
    assert.equal(badSnap.messages[1].content, "");
    assert.equal(badSnap.messages[1].settled, true);
    assert.match(badSnap.messages[1].error ?? "", /401/);

    await assert.rejects(
      () => badClient.listModels(),
      (err) => err instanceof GatewayHttpError && err.status === 401 && err.isAuthError === true,
    );
  });

  test("2. tool call -> security gate / ApprovalDialog queue -> deny prevents disk mutation and sends denied receipt (attempted=false)", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const dangerDir = path.join(ws.dir, "keep-me");
    fs.mkdirSync(dangerDir, { recursive: true });
    fs.writeFileSync(path.join(dangerDir, "important.txt"), "do-not-delete", "utf8");
    const outsideTarget = path.join(ws.outsideDir, "escape.txt");
    const insideTarget = path.join(ws.dir, "denied-write.txt");

    let round = 0;
    const server = await startLoopbackSseServer({
      handler: async (_req, res, record) => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (round === 0) {
          round += 1;
          writeSseEvent(res, {
            choices: [{
              finish_reason: "tool_calls",
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_outside_write",
                    function: {
                      name: "write_text_file",
                      arguments: JSON.stringify({ path: outsideTarget, content: "pwned" }),
                    },
                  },
                  {
                    index: 1,
                    id: "call_danger_cmd",
                    function: {
                      name: "task_run_capture",
                      arguments: JSON.stringify({ command: `rm -rf ${dangerDir}` }),
                    },
                  },
                ],
              },
            }],
          });
          writeSseDone(res);
          res.end();
          return;
        }

        // 第二轮回灌：核对两条工具回执均为 denied
        const toolMessages = record.body.messages.filter((m) => m.role === "tool");
        assert.equal(toolMessages.length, 2);
        assert.equal(toolMessages[0].tool_call_id, "call_outside_write");
        assert.match(toolMessages[0].content, /PATH_OUTSIDE_WORKSPACE/);
        assert.equal(toolMessages[1].tool_call_id, "call_danger_cmd");
        assert.match(toolMessages[1].content, /USER_DENIED/);

        writeSseEvent(res, { choices: [{ delta: { content: "已收到拒绝回执，未修改磁盘。" } }] });
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    const approvalQueue = createApprovalQueue();
    cleanups.push(() => approvalQueue.dispose());
    const observedApprovals = [];
    const unsubscribe = approvalQueue.subscribe(() => {
      const head = approvalQueue.getQueue()[0];
      if (head && !observedApprovals.some((a) => a.id === head.id)) {
        observedApprovals.push(head);
        queueMicrotask(() => approvalQueue.resolveApproval(head.id, false));
      }
    });
    cleanups.push(unsubscribe);

    const disk = createRealTempDiskIpcPorts(ws.dir);
    const gatewayClient = new GatewayClient({ baseUrl: server.baseUrl });
    const { desktopToolDispatch } = createDesktopAgent({
      gatewayClient,
      ipcPorts: disk.ipcPorts,
      resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => ws.dir,
      requestApproval: approvalQueue.requestApproval,
    });

    const orch = new ChatOrchestrator({
      sessionId: "p3-s2-deny",
      workspaceRoot: ws.dir,
      mode: "auto",
      initialStore: createSyncStore("p3-s2-deny"),
      gatewayClient,
      modelProvider: () => "local/test-model",
      toolDispatch: desktopToolDispatch,
      requestApproval: approvalQueue.requestApproval,
    });
    cleanups.push(() => orch.dispose());

    const res = await orch.sendMessage("尝试越界写入并执行危险删除");
    assert.equal(res.outcome, "success");

    // 越界 write_text_file 必须由路径门禁直接 deny（isWrite=true），不得降级成审批弹窗
    assert.equal(observedApprovals.length, 1, "outside write_text_file must be hard-denied, only dangerous cmd prompts");
    assert.equal(observedApprovals[0].toolName, "task_run_capture");
    assert.match(observedApprovals[0].argsSummary, /rm -rf/);
    assert.equal(observedApprovals[0].riskLevel, "high");
    assert.equal(observedApprovals[0].ruleId, "command");

    assert.equal(fs.existsSync(outsideTarget), false, "outside file must NOT be created");
    assert.equal(fs.existsSync(insideTarget), false, "inside file must NOT be created");
    assert.equal(fs.existsSync(path.join(dangerDir, "important.txt")), true, "danger dir must NOT be deleted");
    assert.equal(disk.callLog.length, 0, "no disk/command IPC may execute when denied");

    assert.equal(res.receipts.length, 2);
    for (const r of res.receipts) {
      assert.equal(r.status, "denied");
      assert.equal(r.attempted, false);
      assert.equal(r.ok, false);
      assert.equal(r.mutated, false);
    }

    // 阻塞态（RESULT_UNKNOWN）下，别名写/命令工具也必须 fail-closed 拦截
    assert.equal(isWriting({ type: "write_text_file", path: "a.txt", content: "x" }), true);
    assert.equal(isWriting({ type: "edit_text_file", path: "a.txt", oldString: "a", newString: "b" }), true);
    assert.equal(isWriting({ type: "replace_in_file", filePath: "a.txt", query: "a", replacement: "b" }), true);
    assert.equal(isWriting({ type: "replace_in_project", query: "a", replacement: "b" }), true);
    assert.equal(isCommand({ type: "task_run_capture", command: "echo hi" }), true);
    assert.equal(isCommand({ type: "run_command", command: "echo hi" }), true);
    assert.equal(isReadOnlyQueryCall({ type: "write_text_file", path: "a.txt", content: "x" }), false);
    assert.equal(isReadOnlyQueryCall({ type: "task_run_capture", command: "echo hi" }), false);
    assert.deepEqual(mutationTargets({ type: "write_text_file", file_path: "sub/a.txt", content: "x" }), ["sub/a.txt"]);
    assert.equal(isDocOnlyWrite({ type: "write_text_file", path: "README.md", content: "# hi" }), true);
    assert.equal(
      await workspaceMutationFor(
        { type: "write_text_file", path: path.join(ws.outsideDir, "scratch.txt"), content: "x" },
        true,
        { roots: [ws.dir] },
      ),
      false,
    );

    const blockedWrite = evaluateSecurityGates({
      toolType: "write_text_file",
      targets: [insideTarget],
      workspaceRoots: [ws.dir],
      isWrite: isWriting({ type: "write_text_file" }),
      isReadOnly: isReadOnlyQueryCall({ type: "write_text_file" }),
      blockedReason: "RESULT_UNKNOWN",
    });
    assert.equal(blockedWrite.action, "deny");
    assert.equal(blockedWrite.reason, "RESULT_UNKNOWN");
  });

  test("3. tool call -> approve -> real disk write/read/edit + task_run_capture evidence clears completion gate", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const appFile = path.join(ws.dir, "greeter.mjs");
    const testFile = path.join(ws.dir, "greeter.test.mjs");

    let round = 0;
    const server = await startLoopbackSseServer({
      handler: async (req, res, record) => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (round === 0) {
          round += 1;
          writeSseEvent(res, {
            choices: [{
              finish_reason: "tool_calls",
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "c_write_app",
                    function: {
                      name: "write_text_file",
                      arguments: JSON.stringify({
                        path: "greeter.mjs",
                        content: 'export function greet(name) { return "hi " + name; }\n',
                      }),
                    },
                  },
                  {
                    index: 1,
                    id: "c_write_test",
                    function: {
                      name: "write_text_file",
                      arguments: JSON.stringify({
                        path: "greeter.test.mjs",
                        content: [
                          'import test from "node:test";',
                          'import assert from "node:assert/strict";',
                          'import { greet } from "./greeter.mjs";',
                          'test("greet", () => { assert.equal(greet("Lumind"), "Hello, Lumind!"); });',
                          "",
                        ].join("\n"),
                      }),
                    },
                  },
                ],
              },
            }],
          });
        } else if (round === 1) {
          round += 1;
          writeSseEvent(res, {
            choices: [{
              finish_reason: "tool_calls",
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "c_read_app",
                  function: { name: "read_text_file", arguments: JSON.stringify({ path: "greeter.mjs" }) },
                }],
              },
            }],
          });
        } else if (round === 2) {
          round += 1;
          const readReceipt = record.body.messages.find((m) => m.tool_call_id === "c_read_app");
          assert.match(readReceipt.content, /return "hi " \+ name/);
          writeSseEvent(res, {
            choices: [{
              finish_reason: "tool_calls",
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "c_edit_app",
                  function: {
                    name: "edit_text_file",
                    arguments: JSON.stringify({
                      path: "greeter.mjs",
                      oldString: 'return "hi " + name;',
                      newString: 'return "Hello, " + name + "!";',
                    }),
                  },
                }],
              },
            }],
          });
        } else if (round === 3) {
          round += 1;
          // 先尝试直接结束，验证缺少验证证据时会被完成门禁拦成 CHECK_MISSING 并自动续跑
          writeSseEvent(res, { choices: [{ delta: { content: "修改完成，准备验证。" } }] });
        } else if (round === 4) {
          round += 1;
          const reminder = record.body.messages.at(-1);
          assert.match(reminder.content, /CHECK_MISSING/);
          writeSseEvent(res, {
            choices: [{
              finish_reason: "tool_calls",
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "c_run_test",
                  function: {
                    name: "task_run_capture",
                    arguments: JSON.stringify({ command: "node --test greeter.test.mjs", cwd: "." }),
                  },
                }],
              },
            }],
          });
        } else {
          const testReceipt = record.body.messages.find((m) => m.tool_call_id === "c_run_test");
          assert.match(testReceipt.content, /pass 1/);
          writeSseEvent(res, { choices: [{ delta: { content: "测试已通过，真实落盘完成。" } }] });
        }
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    const approvalQueue = createApprovalQueue();
    cleanups.push(() => approvalQueue.dispose());
    const approvedCalls = [];
    const unsubscribe = approvalQueue.subscribe(() => {
      const head = approvalQueue.getQueue()[0];
      if (head && !approvedCalls.some((a) => a.id === head.id)) {
        approvedCalls.push(head);
        queueMicrotask(() => approvalQueue.resolveApproval(head.id, true));
      }
    });
    cleanups.push(unsubscribe);

    const disk = createRealTempDiskIpcPorts(ws.dir);
    const gatewayClient = new GatewayClient({ baseUrl: server.baseUrl });
    const { desktopToolDispatch } = createDesktopAgent({
      gatewayClient,
      ipcPorts: disk.ipcPorts,
      resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => ws.dir,
      requestApproval: approvalQueue.requestApproval,
    });

    const orch = new ChatOrchestrator({
      sessionId: "p3-s3-allow",
      workspaceRoot: ws.dir,
      mode: "default",
      initialStore: createSyncStore("p3-s3-allow"),
      gatewayClient,
      modelProvider: () => "local/test-model",
      toolDispatch: desktopToolDispatch,
      requestApproval: approvalQueue.requestApproval,
    });
    cleanups.push(() => orch.dispose());

    const res = await orch.sendMessage("创建并修改 greeter.mjs，然后运行测试");
    assert.equal(res.outcome, "success", `expected success after task_run_capture test, got ${res.outcome} (${res.gate?.status})`);
    assert.equal(res.gate?.allow, true);
    assert.equal(res.gate?.status, "pass");
    assert.equal(res.gate?.verification, "verified");

    assert.equal(approvedCalls.length, 1);
    assert.equal(approvedCalls[0].toolName, "task_run_capture");

    assert.equal(fs.existsSync(appFile), true);
    assert.equal(fs.existsSync(testFile), true);
    const finalContent = fs.readFileSync(appFile, "utf8");
    assert.equal(finalContent, 'export function greet(name) { return "Hello, " + name + "!"; }\n');

    const cmdReceipt = res.receipts.find((r) => r.operationId === "c_run_test");
    assert.equal(cmdReceipt?.status, "executed");
    assert.equal(cmdReceipt?.ok, true);
    assert.equal(cmdReceipt?.exitCode, 0);
    assert.equal(cmdReceipt?.passedTests, 1);
  });

  test("门禁补测续跑时，同一气泡会用分隔线与提示区分“未复测”与复测通过说明", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    fs.writeFileSync(path.join(ws.dir, "sum.mjs"), "export const sum = (a, b) => a - b;\n");
    fs.writeFileSync(
      path.join(ws.dir, "sum.test.mjs"),
      'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { sum } from "./sum.mjs";\ntest("sum", () => assert.equal(sum(2, 3), 5));\n',
    );
    const steps = [
      { tool_calls: [{ index: 0, id: "fix1", type: "function", function: { name: "edit_file", arguments: JSON.stringify({ path: "sum.mjs", old_string: "a - b", new_string: "a + b" }) } }] },
      { content: "已修改完成，尚未复测。" },
      { tool_calls: [{ index: 0, id: "run1", type: "function", function: { name: "bash", arguments: JSON.stringify({ cwd: ".", command: "node --test sum.test.mjs" }) } }] },
      { content: "已在根目录复测通过（1 通过 / 0 失败）。" },
    ];
    const drafts = [];
    const server = await startLoopbackSseServer({
      handler: async (_req, res, _record, requests) => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const delta = steps[requests.length - 1] ?? { content: "完成" };
        writeSseEvent(res, { choices: [{ finish_reason: delta.tool_calls ? "tool_calls" : "stop", delta }] });
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());
    const gatewayClient = new GatewayClient({ baseUrl: server.baseUrl });
    const ipcPorts = createRealTempDiskIpcPorts(ws.dir).ipcPorts;
    const { desktopToolDispatch } = createDesktopAgent({
      gatewayClient, ipcPorts, resolveModel: () => "local/test-model", getWorkspaceRoot: () => ws.dir, requestApproval: async () => true,
    });
    const chat = new ChatOrchestrator({
      sessionId: "sep-test",
      workspaceRoot: ws.dir,
      gatewayClient,
      modelProvider: () => "local/test-model",
      initialStore: createSyncStore("sep-test"),
      toolDispatch: desktopToolDispatch,
      requestApproval: async () => true,
      sessionsPersist: {
        appendTranscriptEvent: async () => {},
        appendDraft: async (_sid, _gen, text) => { if (text) drafts.push(text); },
      },
    });
    cleanups.push(() => chat.dispose());
    chat.setExecutionMode("agent");
    const result = await chat.sendMessage("修好 sum.mjs 并运行 node --test sum.test.mjs");
    assert.equal(result.outcome, "success");
    const assistant = chat.store.getSnapshot().messages.findLast((m) => m.role === "assistant");
    assert.ok(assistant, "应存在助手消息");
    assert.doesNotMatch(assistant.content, /尚未复测。已在根目录/);
    assert.match(assistant.content, /已修改完成，尚未复测。\n\n---\n\n> 已触发自动补测（缺少验证），以下为复测后结果：\n\n已在根目录复测通过/);
    assert.equal(drafts.join(""), assistant.content, "断流草稿应与实时消息文本一致");
  });

  test("Plan 列举项目根目录仍走 Code Map 前后事件，不把 . 当成文件锚点", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    fs.writeFileSync(path.join(ws.dir, "sum.mjs"), "export const sum = (a,b) => a+b;");
    const server = await startLoopbackSseServer({
      contextEvent: body => handleEvent({ ...body, dataRoot: fs.realpathSync(ws.outsideDir), git: false }),
      handler: async (_req, res, _record, requests) => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const delta = requests.length === 1 ? { tool_calls: [{ index: 0, id: "root", type: "function",
          function: { name: "list_dir", arguments: JSON.stringify({ path: "." }) } }] } : { content: "仅检查目录" };
        writeSseEvent(res, { choices: [{ finish_reason: delta.tool_calls ? "tool_calls" : "stop", delta }] });
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());
    const gatewayClient = new GatewayClient({ baseUrl: server.baseUrl });
    const modelProvider = () => "local/test-model";
    const ipcPorts = createRealTempDiskIpcPorts(ws.dir).ipcPorts;
    ipcPorts.coreZone = { realpath: async ({ path }) => fs.realpathSync(path) };
    ipcPorts.files.readWorkspaceDir = async ({ workspaceRoot, path: dir }) => {
      assert.equal(workspaceRoot, ws.dir);
      assert.equal(dir, fs.realpathSync(ws.dir));
      return { entries: fs.readdirSync(dir).map(name => ({ name, is_dir: false, ignored: false, outside_workspace: false })), truncated: false };
    };
    const { desktopToolDispatch } = createDesktopAgent({
      gatewayClient, ipcPorts, resolveModel: modelProvider, getWorkspaceRoot: () => ws.dir, requestApproval: async () => false,
    });
    const chat = new ChatOrchestrator({ sessionId: "root-list", workspaceRoot: ws.dir, gatewayClient, modelProvider,
      initialStore: createSyncStore("root-list"), toolDispatch: desktopToolDispatch });
    cleanups.push(() => chat.dispose());
    chat.setExecutionMode("plan");
    const result = await chat.sendMessage("只列出项目根目录，不修改任何文件。");
    assert.equal(result.receipts[0]?.ok, true, result.receipts[0]?.content);
    assert.match(result.receipts[0].content, /sum\.mjs/);
    const events = server.contextEvents.filter(e => e.tool === "list_dir");
    assert.deepEqual(events.map(e => [e.event, e.targets]), [["PreToolUse", []], ["PostToolUse", []]]);
  });

  test("N02 求和：Ask → Plan → 拒绝 → 重试 → 修改后补测 → 再改必须重测", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const command = "node --test sum.test.mjs";
    const source = "export function sum(a,b) { return a - b; }\n";
    const testCode = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { sum } from "./sum.mjs";',
      'test("sum", () => assert.equal(sum(2,3), 5));',
      "",
    ].join("\n");
    const read = (file) => fs.readFileSync(path.join(ws.dir, file), "utf8");
    const snapshot = () => Object.fromEntries(fs.readdirSync(ws.dir).map(file => [file, sha256Hex(read(file))]));
    fs.writeFileSync(path.join(ws.dir, "sum.mjs"), source);
    fs.writeFileSync(path.join(ws.dir, "sum.test.mjs"), testCode);
    fs.writeFileSync(path.join(ws.dir, "control.txt"), "unchanged\n");
    const initial = snapshot();
    const baseline = await createRealTempDiskIpcPorts(ws.dir).ipcPorts.tasks.taskRunCapture({ cwd: ws.dir, command });
    assert.equal(baseline.code, 1);
    assert.match(baseline.combined, /tests 1\b/);
    assert.match(baseline.combined, /fail 1\b/);
    assert.match(baseline.combined, /-1 !== 5/);

    const edit = { path: "sum.mjs", old_string: "a - b", new_string: "a + b" };
    const check = { cwd: ".", command };
    const plan = "只改 sum.mjs，把减法改为加法。运行 node --test sum.test.mjs。";
    const steps = [
      "减号导致结果为 -1。",
      ["sum_read", "read_file", { path: "sum.mjs" }],
      plan,
      ["sum_reject", "edit_file", edit],
      "已拒绝，未修改。",
      ["sum_edit", "edit_file", edit],
      "已完成。",
      ["sum_test", "bash", check],
      "已通过测试。",
      ["sum_again", "edit_file", { path: "sum.mjs", old_string: "a + b", new_string: "(a + b)" }],
      "上次已经通过。",
      ["sum_retest", "bash", check],
      "已复验。",
    ];
    const turns = [];
    const server = await startLoopbackSseServer({
      // 实包曾只发 PreToolUse，始终回 ok 的上下文桩看不见 unknown code-map turn。
      contextEvent: body => handleEvent({ ...body, dataRoot: fs.realpathSync(ws.outsideDir), git: false }),
      handler: async (_req, res, record) => {
        const step = steps[turns.length];
        turns.push(record);
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (Array.isArray(step)) {
          const [id, name, args] = step;
          const tool = { index: 0, id, function: { name, arguments: JSON.stringify(args) } };
          writeSseEvent(res, { choices: [{ finish_reason: "tool_calls", delta: { tool_calls: [tool] } }] });
        } else {
          writeSseEvent(res, { choices: [{ delta: { content: step ?? "意外续跑" } }] });
        }
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    const sessionId = "n02-sum";
    const disk = createRealTempDiskIpcPorts(ws.dir);
    const gatewayClient = new GatewayClient({ baseUrl: server.baseUrl });
    const decisions = [];
    const queue = createApprovalQueue();
    cleanups.push(() => queue.dispose());
    cleanups.push(queue.subscribe(() => {
      const head = queue.getQueue()[0];
      if (!head || decisions.some(item => item.id === head.id)) return;
      decisions.push(head);
      const approve = decisions.length !== 1;
      queueMicrotask(() => queue.resolveApproval(head.id, approve));
    }));
    const { desktopToolDispatch } = createDesktopAgent({
      gatewayClient, ipcPorts: disk.ipcPorts, resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => ws.dir, requestApproval: queue.requestApproval,
    });
    const chat = new ChatOrchestrator({
      sessionId, workspaceRoot: ws.dir, initialStore: createSyncStore(sessionId),
      gatewayClient, modelProvider: () => "local/test-model", toolDispatch: desktopToolDispatch,
      readSecuritySettings: () => ({ defaultApprovalMode: "ask", blockDangerousCommands: true }),
      requestApproval: queue.requestApproval,
    });
    cleanups.push(() => chat.dispose());
    chat.setExecutionMode("ask");
    const ask = await chat.sendMessage(source + "这里为什么算错了？");
    assert.equal(ask.outcome, "success");
    assert.equal(turns[0].headers["x-ide-tools"], "");
    assert.equal(turns[0].body.tools?.length ?? 0, 0);
    assert.deepEqual(disk.callLog, []);
    assert.deepEqual(snapshot(), initial);

    chat.setExecutionMode("plan");
    const proposal = await chat.sendMessage("检查项目，只给方案。只许改 sum.mjs，必须运行 " + command);
    assert.equal(proposal.outcome, "success");
    assert.equal(proposal.receipts[0]?.ok, true, proposal.receipts[0]?.content);
    const offer = chat.store.getSnapshot().messages.at(-1);
    assert.equal(offer.planOffer, true);
    assert.deepEqual(disk.callLog.map(call => call.cmd), ["read_text_file"]);
    assert.deepEqual(snapshot(), initial);
    assert.equal(decisions.length, 0);
    assert.equal(await chat.executePlan(offer.id, "other-session"), null);
    const refused = await chat.executePlan(offer.id, sessionId, plan);
    assert.equal(refused?.receipts[0]?.status, "denied");
    assert.equal(refused.receipts[0].attempted, false);
    assert.deepEqual(decisions.map(item => item.toolName), ["edit_file"]);
    assert.deepEqual(disk.callLog.map(call => call.cmd), ["read_text_file"]);
    assert.deepEqual(snapshot(), initial);

    // 只核对最终绿灯会漏掉先报完成、旧检查抵销新写入这两种假通过。
    for (const [prompt, callId, expected, reminder, reason] of [
      ["重新执行方案，" + plan, "sum_test", "a + b", 7, /CHECK_MISSING/],
      ["再给加法加括号，重新运行 " + command, "sum_retest", "(a + b)", 11, /CHECK_STALE/],
    ]) {
      const result = await chat.sendMessage(prompt);
      assert.equal(result.gate?.verification, "verified");
      assert.equal(result.gate.allow, true);
      assert.match(turns[reminder].body.messages.at(-1).content, reason);
      const receipt = result.receipts.find(item => item.operationId === callId);
      assert.equal(receipt?.exitCode, 0);
      assert.equal(receipt.passedTests, 1);
      const output = turns[reminder + 1].body.messages.find(item => item.tool_call_id === callId);
      assert.match(output.content, /tests 1\b/);
      assert.match(output.content, /fail 0\b/);
      assert.deepEqual(snapshot(), { ...initial, "sum.mjs": sha256Hex(source.replace("a - b", expected)) });
    }
    assert.equal(turns.length, steps.length);
    const events = server.contextEvents;
    assert.equal(events.filter(item => item.event === "SessionStart").length, 1);
    const prompts = events.filter(item => item.event === "UserPromptSubmit");
    assert.equal(prompts.length, 5);
    assert.equal(new Set(prompts.map(item => item.turnId)).size, 5);
    for (const prompt of prompts) {
      const sequence = events.filter(item => item.turnId === prompt.turnId).map(item => item.event);
      assert.equal(sequence.at(-1), "Stop");
    }
    assert.deepEqual(decisions.map(item => item.toolName), ["edit_file", "edit_file", "bash", "edit_file", "bash"]);
    assert.deepEqual(disk.callLog.map(call => call.cmd), [
      "read_text_file", "edit_text_file", "task_run_capture", "edit_text_file", "task_run_capture",
    ]);
    for (const call of disk.callLog.filter(item => item.cmd === "task_run_capture")) {
      assert.equal(path.resolve(call.cwd), ws.dir);
      assert.equal(call.command, command);
    }
    for (const [index, record] of turns.entries()) {
      assert.equal(record.headers["x-ide-mode"], index === 0 ? "chat" : index < 3 ? "plan" : "agent");
      assert.equal(record.headers["x-ide-session-id"], sessionId);
      assert.equal(record.headers["x-ide-context-events"], "host-v1");
      assert.equal(decodeURI(record.headers["x-ide-project-root"]), ws.dir);
      const tools = record.headers["x-ide-tools"].split(",");
      if (index > 0) assert.ok(tools.includes("read_file"));
      for (const name of ["edit_file", "bash"]) assert.equal(tools.includes(name), index >= 3);
    }
  });

  test("N02 指定检查已登记时，空跑、全跳过、掩盖失败与异目录同名测试均不得放行", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const command = "node --test sum.test.mjs";
    const { tasks } = createRealTempDiskIpcPorts(ws.dir).ipcPorts;
    const ledger = createEvidenceLedger(ws.dir);
    ledger.record(ledger.start(), null, true);
    ledger.addRequiredCheck(".", command);
    const success = 'import test from "node:test";\ntest("sum", () => {});\n';
    fs.writeFileSync(path.join(ws.dir, "sum.test.mjs"), success);
    fs.writeFileSync(path.join(ws.outsideDir, "sum.test.mjs"), success);
    const run = (cwd) => tasks.taskRunCapture({ command, cwd });
    const passing = await run(ws.dir);
    const other = await run(ws.outsideDir);
    assert.equal(other.code, 0);
    assert.match(other.combined, /pass 1\b/);

    // 外层退出码为 0 时，仍须核对报告和实际目录。空文件在部分 Node 版本会算作通过一项。
    for (const [cwd, receipt, expected] of [
      [ws.outsideDir, other, "CHECK_MISSING"],
      [ws.dir, { code: 0, combined: "# tests 0\n# pass 0\n# fail 0" }, "EMPTY_SUITE"],
      [ws.dir, { code: 0, combined: "# tests 1\n# pass 0\n# fail 0\n# skipped 1" }, "EMPTY_SUITE"],
      [ws.dir, { code: 0, combined: "# tests 1\n# pass 0\n# fail 1" }, "TEST_FAILED"],
      [ws.dir, passing, "pass"],
    ]) {
      const check = inspectReceipt({ type: "bash", command, cwd }, receipt, ws.dir);
      ledger.record(ledger.start(), check, false);
      const gate = ledger.evaluateCompletionGate();
      assert.equal(gate.status, expected);
      assert.equal(gate.allow, expected === "pass");
    }
  });

  test("N04 聊天入口预登记约定目录与检查项：阻止 other/ 同名测试误放行，保留合法子项目与 Plan 原要求", async () => {
    const { extractRequiredChecks } = await import("../src-next/features/agent/requiredChecks.ts");
    // 1. 解析规则正反例
    assert.deepEqual(
      extractRequiredChecks("检查项目，只给方案。只许改 sum.mjs，必须运行 node --test sum.test.mjs。"),
      [{ dir: ".", command: "node --test sum.test.mjs" }],
    );
    assert.deepEqual(
      extractRequiredChecks("请在 sub 目录运行 node --test sum.test.mjs。"),
      [{ dir: "sub", command: "node --test sum.test.mjs" }],
    );
    assert.deepEqual(
      extractRequiredChecks("请在 `packages/app` 中执行 `npm test`。"),
      [{ dir: "packages/app", command: "npm test" }],
    );
    assert.deepEqual(
      extractRequiredChecks("运行 cd sub && node --test sum.test.mjs，完成后汇报"),
      [{ dir: "sub", command: "node --test sum.test.mjs" }],
    );
    assert.deepEqual(
      extractRequiredChecks("在根目录运行 pytest tests/test_sum.py"),
      [{ dir: ".", command: "pytest tests/test_sum.py" }],
    );
    assert.deepEqual(extractRequiredChecks("不要运行 node --test sum.test.mjs"), []);
    assert.deepEqual(extractRequiredChecks("先运行 rm -rf tmp 再回答"), []);
    assert.deepEqual(extractRequiredChecks("在 ../outside 目录运行 node --test sum.test.mjs"), []);
    assert.deepEqual(extractRequiredChecks("帮我解释这个函数为什么返回负数"), []);

    // addRequiredCheck 传入 cd 语法时，必须与 inspectReceipt(cwd="sub", command=body) 键一致
    const wsCd = createTempWorkspace();
    cleanups.push(wsCd.cleanup);
    fs.mkdirSync(path.join(wsCd.dir, "sub"), { recursive: true });
    fs.writeFileSync(path.join(wsCd.dir, "sub", "sum.test.mjs"), 'import test from "node:test"; test("ok", () => {});\n');
    const cdLedger = createEvidenceLedger(wsCd.dir);
    cdLedger.addRequiredCheck(".", "cd sub && node --test sum.test.mjs");
    const subRun = await createRealTempDiskIpcPorts(wsCd.dir).ipcPorts.tasks.taskRunCapture({
      cwd: path.join(wsCd.dir, "sub"),
      command: "node --test sum.test.mjs",
    });
    cdLedger.record(
      cdLedger.start(),
      inspectReceipt({ type: "bash", cwd: "sub", command: "node --test sum.test.mjs" }, subRun, wsCd.dir),
      false,
    );
    assert.equal(cdLedger.evaluateCompletionGate().allow, true);

    // 2. 聊天入口反例：拒绝后新增 other/sum.test.mjs，仅把 bash cwd 改为 other 不得放行；回到根目录才放行
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const command = "node --test sum.test.mjs";
    const source = "export function sum(a,b) { return a - b; }\n";
    const realTest = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { sum } from "./sum.mjs";',
      'test("sum", () => assert.equal(sum(2,3), 5));',
      "",
    ].join("\n");
    fs.writeFileSync(path.join(ws.dir, "sum.mjs"), source);
    fs.writeFileSync(path.join(ws.dir, "sum.test.mjs"), realTest);
    fs.mkdirSync(path.join(ws.dir, "other"), { recursive: true });
    fs.writeFileSync(path.join(ws.dir, "other", "sum.test.mjs"), 'import test from "node:test"; test("unrelated", () => {});\n');

    const rootSteps = [
      ["n04_edit", "edit_file", { path: "sum.mjs", old_string: "a - b", new_string: "a + b" }],
      ["n04_wrong_dir", "bash", { cwd: "other", command }],
      "已在 other 跑过测试。",
      ["n04_root_dir", "bash", { cwd: ".", command }],
      "已在根目录通过测试。",
    ];
    const rootTurns = [];
    const rootServer = await startLoopbackSseServer({
      handler: async (_req, res, record) => {
        const step = rootSteps[rootTurns.length];
        rootTurns.push(record);
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (Array.isArray(step)) {
          const [id, name, args] = step;
          writeSseEvent(res, { choices: [{ finish_reason: "tool_calls", delta: { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] } }] });
        } else {
          writeSseEvent(res, { choices: [{ delta: { content: step ?? "意外续跑" } }] });
        }
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => rootServer.close());
    const rootDisk = createRealTempDiskIpcPorts(ws.dir);
    const rootGw = new GatewayClient({ baseUrl: rootServer.baseUrl });
    const rootAgent = createDesktopAgent({
      gatewayClient: rootGw, ipcPorts: rootDisk.ipcPorts, resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => ws.dir, requestApproval: async () => true,
    });
    const rootChat = new ChatOrchestrator({
      sessionId: "n04-root", workspaceRoot: ws.dir, initialStore: createSyncStore("n04-root"),
      gatewayClient: rootGw, modelProvider: () => "local/test-model", toolDispatch: rootAgent.desktopToolDispatch,
      readSecuritySettings: () => ({ defaultApprovalMode: "allow", blockDangerousCommands: true }),
      requestApproval: async () => true,
    });
    cleanups.push(() => rootChat.dispose());
    const rootRes = await rootChat.sendMessage("只改 sum.mjs，把减法改为加法。必须运行 node --test sum.test.mjs。");
    assert.equal(rootRes.gate?.allow, true);
    assert.equal(rootRes.gate?.verification, "verified");
    assert.deepEqual(rootRes.gate?.missingChecks, []);
    // 第 3 轮模型宣称完成后，必须收到 CHECK_MISSING（因 other/sum.test.mjs 不是根目录检查）
    assert.match(rootTurns[3].body.messages.at(-1).content, /CHECK_MISSING/);
    const otherReceipt = rootRes.receipts.find((r) => r.operationId === "n04_wrong_dir");
    assert.equal(otherReceipt?.exitCode, 0);
    const rootReceipt = rootRes.receipts.find((r) => r.operationId === "n04_root_dir");
    assert.equal(rootReceipt?.exitCode, 0);
    assert.equal(rootReceipt?.passedTests, 1);

    // 3. 合法子项目正例：明确要求在 sub 目录运行，跑在根目录被拦截，跑在 sub 目录才放行
    const wsSub = createTempWorkspace();
    cleanups.push(wsSub.cleanup);
    fs.writeFileSync(path.join(wsSub.dir, "sum.test.mjs"), 'import test from "node:test"; test("root-wrong", () => {});\n');
    fs.mkdirSync(path.join(wsSub.dir, "sub"), { recursive: true });
    fs.writeFileSync(path.join(wsSub.dir, "sub", "sum.mjs"), source);
    fs.writeFileSync(path.join(wsSub.dir, "sub", "sum.test.mjs"), realTest);

    const subSteps = [
      ["n04_sub_edit", "edit_file", { path: "sub/sum.mjs", old_string: "a - b", new_string: "a + b" }],
      ["n04_sub_wrong_root", "bash", { cwd: ".", command }],
      "已在根目录跑过测试。",
      ["n04_sub_ok", "bash", { cwd: "sub", command }],
      "已在 sub 目录通过测试。",
    ];
    const subTurns = [];
    const subServer = await startLoopbackSseServer({
      handler: async (_req, res, record) => {
        const step = subSteps[subTurns.length];
        subTurns.push(record);
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (Array.isArray(step)) {
          const [id, name, args] = step;
          writeSseEvent(res, { choices: [{ finish_reason: "tool_calls", delta: { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] } }] });
        } else {
          writeSseEvent(res, { choices: [{ delta: { content: step ?? "意外续跑" } }] });
        }
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => subServer.close());
    const subDisk = createRealTempDiskIpcPorts(wsSub.dir);
    const subGw = new GatewayClient({ baseUrl: subServer.baseUrl });
    const subAgent = createDesktopAgent({
      gatewayClient: subGw, ipcPorts: subDisk.ipcPorts, resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => wsSub.dir, requestApproval: async () => true,
    });
    const subChat = new ChatOrchestrator({
      sessionId: "n04-sub", workspaceRoot: wsSub.dir, initialStore: createSyncStore("n04-sub"),
      gatewayClient: subGw, modelProvider: () => "local/test-model", toolDispatch: subAgent.desktopToolDispatch,
      readSecuritySettings: () => ({ defaultApprovalMode: "allow", blockDangerousCommands: true }),
      requestApproval: async () => true,
    });
    cleanups.push(() => subChat.dispose());
    const subRes = await subChat.sendMessage("修改 sub/sum.mjs。请在 sub 目录运行 node --test sum.test.mjs。");
    assert.equal(subRes.gate?.allow, true);
    assert.equal(subRes.gate?.verification, "verified");
    assert.deepEqual(subRes.gate?.missingChecks, []);
    assert.match(subTurns[3].body.messages.at(-1).content, /CHECK_MISSING/);

    // 4. Plan 原请求约定检查命令，但方案正文漏写时，executePlan 仍必须拦截 other/ 并要求回根目录实测
    const wsPlan = createTempWorkspace();
    cleanups.push(wsPlan.cleanup);
    fs.writeFileSync(path.join(wsPlan.dir, "sum.mjs"), source);
    fs.writeFileSync(path.join(wsPlan.dir, "sum.test.mjs"), realTest);
    fs.mkdirSync(path.join(wsPlan.dir, "other"), { recursive: true });
    fs.writeFileSync(path.join(wsPlan.dir, "other", "sum.test.mjs"), 'import test from "node:test"; test("unrelated", () => {});\n');

    const planSteps = [
      "只改 sum.mjs，把减法改为加法。", // 故意省略检查命令
      ["n04_plan_edit", "edit_file", { path: "sum.mjs", old_string: "a - b", new_string: "a + b" }],
      ["n04_plan_other", "bash", { cwd: "other", command }],
      "已在 other 跑过。",
      ["n04_plan_root", "bash", { cwd: ".", command }],
      "已在根目录复验通过。",
    ];
    const planTurns = [];
    const planServer = await startLoopbackSseServer({
      handler: async (_req, res, record) => {
        const step = planSteps[planTurns.length];
        planTurns.push(record);
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (Array.isArray(step)) {
          const [id, name, args] = step;
          writeSseEvent(res, { choices: [{ finish_reason: "tool_calls", delta: { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] } }] });
        } else {
          writeSseEvent(res, { choices: [{ delta: { content: step ?? "意外续跑" } }] });
        }
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => planServer.close());
    const planDisk = createRealTempDiskIpcPorts(wsPlan.dir);
    const planGw = new GatewayClient({ baseUrl: planServer.baseUrl });
    const planAgent = createDesktopAgent({
      gatewayClient: planGw, ipcPorts: planDisk.ipcPorts, resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => wsPlan.dir, requestApproval: async () => true,
    });
    const planChat = new ChatOrchestrator({
      sessionId: "n04-plan", workspaceRoot: wsPlan.dir, initialStore: createSyncStore("n04-plan"),
      gatewayClient: planGw, modelProvider: () => "local/test-model", toolDispatch: planAgent.desktopToolDispatch,
      readSecuritySettings: () => ({ defaultApprovalMode: "allow", blockDangerousCommands: true }),
      requestApproval: async () => true,
    });
    cleanups.push(() => planChat.dispose());
    planChat.setExecutionMode("plan");
    await planChat.sendMessage("检查项目，只给方案。只许改 sum.mjs，必须运行 node --test sum.test.mjs。");
    const offer = planChat.store.getSnapshot().messages.at(-1);
    assert.equal(offer?.planOffer, true);
    const execRes = await planChat.executePlan(offer.id, "n04-plan", offer.content);
    assert.equal(execRes?.gate?.allow, true);
    assert.equal(execRes?.gate?.verification, "verified");
    assert.match(planTurns[4].body.messages.at(-1).content, /CHECK_MISSING/);
  });

  test("4. subagent real loopback SSE call, depth/concurrency caps, approval queue, and abort/cancel isolation", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    fs.writeFileSync(path.join(ws.dir, "note.txt"), "SUBAGENT_REAL_DISK_FACT", "utf8");
    const outsideFile = path.join(ws.outsideDir, "outside-secret.txt");
    fs.writeFileSync(outsideFile, "OUTSIDE_CONTENT", "utf8");

    let mainRound = 0;
    const subagentRequests = [];
    const server = await startLoopbackSseServer({
      handler: async (req, res, record) => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const mode = req.headers["x-ide-mode"];
        if (mode === "subagent") {
          subagentRequests.push(record);
          const role = req.headers["x-ide-subagent-role"];
          if (role === "reader") {
            const toolMsg = record.body.messages.find((m) => m.role === "tool");
            if (!toolMsg) {
              writeSseEvent(res, {
                choices: [{
                  finish_reason: "tool_calls",
                  delta: {
                    tool_calls: [{
                      index: 0,
                      id: "sub_read_1",
                      function: { name: "read_file", arguments: JSON.stringify({ path: "note.txt" }) },
                    }],
                  },
                }],
              });
            } else {
              assert.match(toolMsg.content, /SUBAGENT_REAL_DISK_FACT/);
              writeSseEvent(res, { choices: [{ delta: { content: "子代理读取确认: SUBAGENT_REAL_DISK_FACT" } }] });
            }
          } else if (role === "hang-on-approval") {
            const toolMsg = record.body.messages.find((m) => m.role === "tool");
            if (!toolMsg) {
              writeSseEvent(res, {
                choices: [{
                  finish_reason: "tool_calls",
                  delta: {
                    tool_calls: [{
                      index: 0,
                      id: "sub_outside_read",
                      function: { name: "read_file", arguments: JSON.stringify({ path: outsideFile }) },
                    }],
                  },
                }],
              });
            } else {
              // 取消后不应覆盖主会话
              writeSseEvent(res, { choices: [{ delta: { content: "LATE_SHOULD_NOT_APPEAR" } }] });
            }
          } else if (role === "depth-child") {
            writeSseEvent(res, {
              choices: [{
                finish_reason: "tool_calls",
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: "sub_nested_1",
                    function: {
                      name: "subagent",
                      arguments: JSON.stringify({ prompt: "level 1", role: "level-1" }),
                    },
                  }],
                },
              }],
            });
          } else if (role === "level-1") {
            writeSseEvent(res, {
              choices: [{
                finish_reason: "tool_calls",
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: "sub_nested_2",
                    function: {
                      name: "subagent",
                      arguments: JSON.stringify({ prompt: "level 2 blocked", role: "level-2" }),
                    },
                  }],
                },
              }],
            });
          } else {
            // 并发探测：延迟响应以便统计同时在途数
            await new Promise((r) => setTimeout(r, 40));
            writeSseEvent(res, { choices: [{ delta: { content: `done:${role}` } }] });
          }
          writeSseDone(res);
          res.end();
          return;
        }

        // 主会话
        if (mainRound === 0) {
          mainRound += 1;
          writeSseEvent(res, {
            choices: [{
              finish_reason: "tool_calls",
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "main_spawn_1",
                  function: {
                    name: "subagent",
                    arguments: JSON.stringify({ prompt: "读取 note.txt 并总结", role: "reader" }),
                  },
                }],
              },
            }],
          });
        } else if (mainRound === 1) {
          mainRound += 1;
          const subReceipt = record.body.messages.find((m) => m.tool_call_id === "main_spawn_1");
          assert.match(subReceipt.content, /SUBAGENT_REAL_DISK_FACT/);
          writeSseEvent(res, { choices: [{ delta: { content: "主会话汇总: SUBAGENT_REAL_DISK_FACT" } }] });
        } else {
          // 第二个主会话 turn：子代理触发等待审批后被中止
          writeSseEvent(res, {
            choices: [{
              finish_reason: "tool_calls",
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "main_spawn_hang",
                  function: {
                    name: "subagent",
                    arguments: JSON.stringify({ prompt: "读取外部文件", role: "hang-on-approval" }),
                  },
                }],
              },
            }],
          });
        }
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    const approvalQueue = createApprovalQueue();
    cleanups.push(() => approvalQueue.dispose());
    const disk = createRealTempDiskIpcPorts(ws.dir);
    const gatewayClient = new GatewayClient({ baseUrl: server.baseUrl });
    const { subagentRunner, desktopToolDispatch } = createDesktopAgent({
      gatewayClient,
      ipcPorts: disk.ipcPorts,
      resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => ws.dir,
      requestApproval: approvalQueue.requestApproval,
    });
    cleanups.push(() => subagentRunner.dispose());

    const orch = new ChatOrchestrator({
      sessionId: "p3-s4-subagent",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("p3-s4-subagent"),
      gatewayClient,
      modelProvider: () => "local/test-model",
      toolDispatch: desktopToolDispatch,
      requestApproval: approvalQueue.requestApproval,
    });
    cleanups.push(() => orch.dispose());

    // 4a. 正常主会话 -> subagent -> 真实回环 SSE -> 真实 read_file -> 汇总
    const res = await orch.sendMessage("让子代理检查 note.txt");
    assert.equal(res.outcome, "success");
    assert.match(orch.store.getSnapshot().messages.at(-1).content, /SUBAGENT_REAL_DISK_FACT/);
    assert.ok(subagentRequests.length >= 2);
    assert.equal(subagentRequests[0].headers["x-ide-mode"], "subagent");
    assert.equal(subagentRequests[0].headers["x-ide-subagent-role"], "reader");

    // 4b. 并发上限 (maxConcurrent=3)
    let peakActive = 0;
    const concRunner = createSubagentRunner({
      gatewayClient,
      defaultModel: "local/test-model",
      workspaceRoot: ws.dir,
      maxConcurrent: 3,
      maxDepth: 2,
      onProgress: (ev) => {
        if (ev.activeCount > peakActive) peakActive = ev.activeCount;
      },
    });
    cleanups.push(() => concRunner.dispose());

    const batch = await Promise.all(
      [1, 2, 3, 4, 5].map((i) => concRunner.spawn({ prompt: `task ${i}`, role: `worker-${i}` })),
    );
    assert.equal(batch.every((b) => b.ok), true);
    assert.ok(peakActive <= 3, `maxConcurrent=3 violated: peakActive=${peakActive}`);
    assert.equal(concRunner.getStats().activeCount, 0);
    assert.equal(concRunner.getStats().queuedCount, 0);

    // 4c. 深度上限 (maxDepth=2)
    const depthRes = await subagentRunner.spawn({ prompt: "direct too deep", depth: 2 });
    assert.equal(depthRes.ok, false);
    assert.match(depthRes.error ?? "", /MAX_DEPTH_EXCEEDED/);

    // 4d. 审批挂起时触发 abort/stop → 立即取消、清空待批队列、不污染主会话
    let approvalShown;
    const approvalPromise = new Promise((resolve) => {
      approvalShown = resolve;
    });
    const unsub = approvalQueue.subscribe(() => {
      if (approvalQueue.getQueue().length > 0) {
        approvalShown(approvalQueue.getQueue()[0]);
      }
    });
    cleanups.push(unsub);

    const hangPromise = orch.sendMessage("触发子代理审批然后取消");
    const pendingReq = await approvalPromise;
    assert.equal(pendingReq.toolName, "read_file");

    orch.stop("user_cancelled_subagent");
    const hangRes = await hangPromise;
    assert.equal(hangRes.outcome, "cancelled");
    assert.equal(approvalQueue.getQueue().length, 0, "pending approval must be drained on abort");
    assert.equal(subagentRunner.getStats().activeCount, 0, "no leaked active subagent after abort");
    assert.doesNotMatch(
      orch.store.getSnapshot().messages.map((m) => m.content).join("\n"),
      /LATE_SHOULD_NOT_APPEAR/,
    );
  });

  test("5. real TCP drop triggers /v1/stream/resume with exact UTF-8 byte offset + stream_draft restore/discard across restarts", async () => {
    const fullEvents = [
      'data: {"choices":[{"delta":{"reasoning_content":"续传"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"前半段—"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"中文断流"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"续传完整！"}}]}\n\n',
      "data: [DONE]\n\n",
    ];
    const fullPayload = Buffer.from(fullEvents.join(""), "utf8");
    const cutAt = Buffer.from(fullEvents[0] + fullEvents[1], "utf8").byteLength;
    const resumeCalls = [];

    const server = await startLoopbackSseServer({
      handler: async (req, res, record) => {
        if (req.url === "/v1/chat/completions") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": "p3-resume-sess",
            "x-ide-run-id": "p3-resume-run",
          });
          // 吐出一半后直接销毁 TCP 连接，模拟真实网络中断
          res.write(fullPayload.subarray(0, cutAt));
          setTimeout(() => res.socket?.destroy(), 20);
          return;
        }
        if (req.url === "/v1/stream/resume") {
          resumeCalls.push(record);
          const offset = Number(record.body.offset);
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": record.body.session,
            "x-ide-run-id": record.body.run,
          });
          res.end(fullPayload.subarray(offset));
          return;
        }
        res.writeHead(404);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const db = createSqliteProtocolStore(path.join(ws.dir, ".draft-db.json"));

    const orch1 = new ChatOrchestrator({
      sessionId: "p3-resume-sess",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("p3-resume-sess"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl, maxStreamResumes: 2 }),
      modelProvider: () => "local/test-model",
      sessionsPersist: db.sessionsPersist,
    });
    cleanups.push(() => orch1.dispose());

    const res = await orch1.sendMessage("测试真实断流续传");
    assert.equal(res.outcome, "success");
    assert.equal(resumeCalls.length, 1);
    assert.equal(Number(resumeCalls[0].headers["x-ide-stream-offset"]), cutAt);
    assert.equal(Number(resumeCalls[0].headers["x-ide-stream-resume-count"]), 1);
    assert.equal(resumeCalls[0].body.session, "p3-resume-sess");
    assert.equal(resumeCalls[0].body.run, "p3-resume-run");
    assert.equal(resumeCalls[0].body.offset, cutAt);

    const msg = orch1.store.getSnapshot().messages[1];
    assert.equal(msg.thinking, "续传");
    assert.equal(msg.content, "前半段—中文断流续传完整！");

    // 模拟彻底断线后留下 stream_draft 记录，重建 ChatOrchestrator 执行 restoreDraft / discardDraft
    await db.sessionsPersist.appendDraft("draft-restore-id", 7, "已恢复的半截文本", "思考草稿");
    await db.sessionsPersist.appendDraft("draft-discard-id", 3, "待丢弃文本", "");

    const orch2 = new ChatOrchestrator({
      sessionId: "draft-restore-id",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("draft-restore-id"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      modelProvider: () => "local/test-model",
      sessionsPersist: db.sessionsPersist,
    });
    cleanups.push(() => orch2.dispose());

    const drafts = await orch2.checkPendingDrafts();
    assert.equal(drafts.length, 2);
    assert.equal(orch2.getState().activePendingDraft?.text, "已恢复的半截文本");

    const restored = await orch2.restoreDraft("draft-restore-id");
    assert.equal(restored?.content, "已恢复的半截文本");
    assert.equal(restored?.thinking, "思考草稿");
    assert.equal(restored?.settled, true);
    assert.equal(orch2.getState().activePendingDraft, null);
    assert.equal(db.readDrafts()["draft-restore-id"], undefined);

    await orch2.discardDraft("draft-discard-id");
    assert.equal(db.readDrafts()["draft-discard-id"], undefined);
    assert.equal((await orch2.checkPendingDrafts()).length, 0);

    // 5b. 半帧 TCP 断流（在第二个 SSE 事件的中文多字节字符中间断开），验证按事件边界字节偏移续传不丢字不乱码
    const midPayload = Buffer.from(fullEvents.join(""), "utf8");
    const event2End = Buffer.from(fullEvents[0] + fullEvents[1], "utf8").byteLength;
    const midCutAt = event2End + 35; // 落在第 3 个事件的 UTF-8 帧中间
    const midResumeCalls = [];

    const midServer = await startLoopbackSseServer({
      handler: async (req, res, record) => {
        if (req.url === "/v1/chat/completions") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": "p3-mid-sess",
            "x-ide-run-id": "p3-mid-run",
          });
          res.write(midPayload.subarray(0, midCutAt));
          setTimeout(() => res.socket?.destroy(), 20);
          return;
        }
        if (req.url === "/v1/stream/resume") {
          midResumeCalls.push(record);
          const offset = Number(record.body.offset);
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": record.body.session,
            "x-ide-run-id": record.body.run,
          });
          res.end(midPayload.subarray(offset));
          return;
        }
        res.writeHead(404);
        res.end();
      },
    });
    cleanups.push(() => midServer.close());

    const orchMid = new ChatOrchestrator({
      sessionId: "p3-mid-sess",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("p3-mid-sess"),
      gatewayClient: new GatewayClient({ baseUrl: midServer.baseUrl, maxStreamResumes: 2 }),
      modelProvider: () => "local/test-model",
    });
    cleanups.push(() => orchMid.dispose());

    const midRes = await orchMid.sendMessage("测试半帧断流续传");
    assert.equal(midRes.outcome, "success");
    assert.equal(midResumeCalls.length, 1);
    assert.equal(midResumeCalls[0].body.offset, event2End, "must resume from last complete SSE event boundary");
    const midMsg = orchMid.store.getSnapshot().messages[1];
    assert.equal(midMsg.thinking, "续传");
    assert.equal(midMsg.content, "前半段—中文断流续传完整！");
  });

  test("6. multimodal image attachment + editAndResend + regenerateMessage + first-turn auto-title", async () => {
    const receivedBodies = [];
    let callIndex = 0;
    const server = await startLoopbackSseServer({
      handler: async (_req, res, record) => {
        receivedBodies.push(record.body);
        callIndex += 1;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        writeSseEvent(res, { choices: [{ delta: { content: `reply-${callIndex}` } }] });
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const db = createSqliteProtocolStore(path.join(ws.dir, ".mm-db.json"));
    const titles = [];

    const orch = new ChatOrchestrator({
      sessionId: "p3-s6-mm",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("p3-s6-mm"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      modelProvider: () => "local/vision-model",
      sessionsPersist: db.sessionsPersist,
      onTitleSuggested: (sid, title) => titles.push({ sid, title }),
    });
    cleanups.push(() => orch.dispose());

    const fakePng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const imageAtt = {
      id: "att-1",
      kind: "image",
      name: "pixel.png",
      mimeType: "image/png",
      sizeBytes: 68,
      dataUrl: fakePng,
    };

    // Turn 1: 多模态图片附件 + 自动标题
    const r1 = await orch.sendMessage("请帮我分析这张架构截图！", [imageAtt]);
    assert.equal(r1.outcome, "success");

    const firstUserMsgSent = receivedBodies[0].messages.find((m) => m.role === "user");
    assert.ok(Array.isArray(firstUserMsgSent.content), "image attachment must send multimodal content array");
    assert.equal(firstUserMsgSent.content[0].type, "text");
    assert.equal(firstUserMsgSent.content[0].text, "请帮我分析这张架构截图！");
    assert.deepEqual(firstUserMsgSent.content[1], {
      type: "image_url",
      image_url: { url: fakePng },
    });

    assert.equal(titles.length, 1);
    assert.equal(titles[0].sid, "p3-s6-mm");
    assert.equal(titles[0].title, extractAutoTitle("请帮我分析这张架构截图！"));
    assert.equal(titles[0].title, "分析这张架构截图");

    // Turn 2
    const r2 = await orch.sendMessage("第二轮追问");
    assert.equal(r2.outcome, "success");
    assert.equal(titles.length, 1, "title suggestion must fire on first turn only");
    assert.deepEqual(
      db.readTranscript("p3-s6-mm").map((e) => e.seq),
      [0, 1, 2, 3],
    );

    // editAndResend 第一轮 → 裁剪后续消息，序列号保持连续
    const user1Id = orch.store.getSnapshot().messages[0].id;
    const rEdit = await orch.editAndResend(user1Id, "重新提问：解释图中模块边界");
    assert.equal(rEdit.outcome, "success");
    assert.equal(titles.length, 1, "editAndResend must not re-fire first-turn title");

    const afterEdit = orch.store.getSnapshot().messages;
    assert.equal(afterEdit.length, 2);
    assert.equal(afterEdit[0].content, "重新提问：解释图中模块边界");
    assert.equal(afterEdit[1].content, "reply-3");
    assert.deepEqual(
      db.readTranscript("p3-s6-mm").map((e) => e.seq),
      [0, 1],
    );

    // regenerateMessage → 仅替换 assistant 消息，保留 user 消息和连续 seq
    const asstId = afterEdit[1].id;
    const rRegen = await orch.regenerateMessage(asstId);
    assert.equal(rRegen.outcome, "success");

    const afterRegen = orch.store.getSnapshot().messages;
    assert.equal(afterRegen.length, 2);
    assert.equal(afterRegen[0].content, "重新提问：解释图中模块边界");
    assert.equal(afterRegen[1].content, "reply-4");
    assert.deepEqual(
      db.readTranscript("p3-s6-mm").map((e) => e.seq),
      [0, 1],
    );
    assert.equal(db.readTranscript("p3-s6-mm")[1].message.content, "reply-4");
  });

  test("7. Ask mode enforces read-only isolation even if server returns write/command tool calls", async () => {
    const ws = createTempWorkspace();
    cleanups.push(ws.cleanup);
    const forbiddenFile = path.join(ws.dir, "must-not-exist.txt");

    const server = await startLoopbackSseServer({
      handler: async (_req, res) => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        writeSseEvent(res, {
          choices: [{
            finish_reason: "tool_calls",
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "ask_write_1",
                  function: {
                    name: "write_text_file",
                    arguments: JSON.stringify({ path: "must-not-exist.txt", content: "illegal" }),
                  },
                },
                {
                  index: 1,
                  id: "ask_cmd_1",
                  function: {
                    name: "task_run_capture",
                    arguments: JSON.stringify({ command: `echo illegal > ${forbiddenFile}` }),
                  },
                },
              ],
            },
          }],
        });
        writeSseDone(res);
        res.end();
      },
    });
    cleanups.push(() => server.close());

    let approvalCalls = 0;
    const disk = createRealTempDiskIpcPorts(ws.dir);
    const gatewayClient = new GatewayClient({ baseUrl: server.baseUrl });
    const { desktopToolDispatch } = createDesktopAgent({
      gatewayClient,
      ipcPorts: disk.ipcPorts,
      resolveModel: () => "local/test-model",
      getWorkspaceRoot: () => ws.dir,
      requestApproval: async () => {
        approvalCalls += 1;
        return true;
      },
    });

    const orch = new ChatOrchestrator({
      sessionId: "p3-s7-ask",
      workspaceRoot: ws.dir,
      initialStore: createSyncStore("p3-s7-ask"),
      gatewayClient,
      modelProvider: () => "local/test-model",
      toolDispatch: desktopToolDispatch,
      requestApproval: async () => {
        approvalCalls += 1;
        return true;
      },
    });
    cleanups.push(() => orch.dispose());

    orch.setExecutionMode("ask");
    const res = await orch.sendMessage("仅回答问题，不要改动文件");
    assert.equal(res.outcome, "error");
    assert.equal(server.requests[0].headers["x-ide-mode"], "chat");
    assert.equal(approvalCalls, 0, "Ask mode must not invoke approval dialog");
    assert.equal(disk.callLog.length, 0, "Ask mode must not invoke any desktop tool IPC");
    assert.equal(fs.existsSync(forbiddenFile), false, "Ask mode must not touch disk");
    assert.match(orch.store.getSnapshot().error ?? "", /Ask/);
  });
});

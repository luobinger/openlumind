import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import { applyRenameAll } from "../scripts/ipc-rust-parser.mjs";
import { verifyIpcContracts } from "../scripts/verify-ipc-contracts.mjs";

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));
const IPC_DIR = join(APP_ROOT, "src-next", "core", "ipc");

test("verifyIpcContracts passes with 100% coverage across 559 commands and 77 modules", () => {
  const result = verifyIpcContracts();
  assert.equal(result.ok, true, `Expected ok, got errors: ${result.errors.join("; ")}`);
  assert.equal(result.stats.totalCommands, 559);
  assert.equal(result.stats.topModuleCount, 77);
  assert.equal(result.domainCommandCount, 559);
});

test("Tauri 2 rename_all rules convert camelCase by default and preserve snake_case when requested", () => {
  assert.equal(applyRenameAll("saved_at", "camelCase"), "savedAt");
  assert.equal(applyRenameAll("session_id", "camelCase"), "sessionId");
  assert.equal(applyRenameAll("saved_at", "snake_case"), "saved_at");
  assert.equal(applyRenameAll("session_id", "snake_case"), "session_id");
});

test("typed SDK dispatches exact command names, camelCase payload keys, and wraps errors in IpcError", async () => {
  const ipcMod = await tsImport("../src-next/core/ipc/index.ts", import.meta.url);
  const { createIpcClient, invokeCommand, IpcError, IPC_COMMAND_SPECS, IPC_COMMAND_COUNT, IPC_MODULE_COUNT } = ipcMod;

  assert.equal(IPC_COMMAND_COUNT, 559);
  assert.equal(IPC_MODULE_COUNT, 77);
  assert.deepEqual(IPC_COMMAND_SPECS.chat_mirror_write.params, ["part", "savedAt", "body"]);
  assert.deepEqual(IPC_COMMAND_SPECS.chat_mirror_write.requiredParams, ["part", "body"]);

  const calls = [];
  const mockTransport = {
    async invoke(command, args) {
      calls.push({ command, args });
      return { ok: true, command };
    },
  };

  const client = createIpcClient(mockTransport);

  await client.windowMaterial.sync({ theme: "dark" });
  await client.chatMirror.write({ part: "open", savedAt: 1700000000, body: "{}" });
  await client.conversationStore.sessionsIndex();
  await client.agentRuntime.artifactProbe({ baselineDir: "/tmp/a", targetDir: "/tmp/b" });
  await client.files.readTextFile({ path: "README.md" });
  await client.secretVault.list();
  await invokeCommand("window_material_sync", { theme: "light" }, mockTransport);

  assert.deepEqual(
    calls.map((c) => c.command),
    [
      "window_material_sync",
      "chat_mirror_write",
      "conversation_sessions_index",
      "agent_artifact_probe",
      "read_text_file",
      "secret_vault_list",
      "window_material_sync",
    ]
  );
  assert.deepEqual(calls[0].args, { theme: "dark" });
  assert.deepEqual(calls[1].args, { part: "open", savedAt: 1700000000, body: "{}" });
  assert.equal(calls[2].args, undefined);
  assert.deepEqual(calls[4].args, { path: "README.md" });

  // A legacy read_dir payload must never be substituted for the scoped command.
  const scoped = { workspaceRoot: "/project", path: "/project/src", limit: 17 };
  await client.files.readWorkspaceDir(scoped);
  await client.files.readDir({ path: scoped.path });
  assert.deepEqual(calls.slice(-2), [
    { command: "read_workspace_dir", args: scoped },
    { command: "read_dir", args: { path: scoped.path } },
  ]);
  assert.deepEqual(IPC_COMMAND_SPECS.read_workspace_dir.requiredParams, ["workspaceRoot", "path", "limit"]);

  const failingTransport = {
    async invoke() {
      throw new Error("permission denied");
    },
  };
  const failingClient = createIpcClient(failingTransport);
  await assert.rejects(
    () => failingClient.files.readTextFile({ path: "secret.txt" }),
    (err) => {
      assert.ok(err instanceof IpcError);
      assert.equal(err.command, "read_text_file");
      assert.match(err.message, /\[IPC:read_text_file\] permission denied/);
      assert.ok(err.cause instanceof Error);
      return true;
    }
  );
});

test("mutation guard: verifier fails when a command is deleted or a parameter is renamed", () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), "ol-ipc-mut-"));
  try {
    cpSync(IPC_DIR, tmpRoot, { recursive: true });
    const manifestPath = join(tmpRoot, "manifest.generated.ts");
    const original = readFileSync(manifestPath, "utf8");

    // Mutation 1: delete window_material_sync from IpcCommandArgsMap
    const mut1 = original.replace(
      /^\s*window_material_sync:[^\n]*\n/m,
      ""
    );
    assert.notEqual(mut1, original);
    writeFileSync(manifestPath, mut1, "utf8");
    const res1 = verifyIpcContracts(tmpRoot);
    assert.equal(res1.ok, false);
    assert.ok(res1.errors.some((e) => e.includes("window_material_sync")));

    // Mutation 2: tamper camelCase `savedAt` -> snake_case `saved_at` on chat_mirror_write
    const mut2 = original.replace(
      "chat_mirror_write: { part: string; savedAt?: number | null; body: string };",
      "chat_mirror_write: { part: string; saved_at?: number | null; body: string };"
    );
    assert.notEqual(mut2, original);
    writeFileSync(manifestPath, mut2, "utf8");
    const res2 = verifyIpcContracts(tmpRoot);
    assert.equal(res2.ok, false);
    assert.ok(res2.errors.some((e) => e.includes("chat_mirror_write")));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

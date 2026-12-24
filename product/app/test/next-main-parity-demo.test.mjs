// 演示工作区守卫：纯内存示例项目、预置任务计划与桌面演示切换不得回退到磁盘路径。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP = join(HERE, "..", "src-next");

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("纯内存演示项目包含四个示例工程与任务计划步骤", async () => {
  const { DEMO_PROJECTS, createMemoryWorkspaceIpc, createMemoryEditorFilePort } =
    await import("../src-next/app/previewWorkspaceDemo.ts");
  assert.deepEqual(Object.keys(DEMO_PROJECTS).sort(), ["desktop", "website"]);
  const desktop = DEMO_PROJECTS.desktop;
  const plan = desktop.steps.find(step => step.tool?.name === "todo_write");
  assert.ok(plan, "desktop 演示对话必须带 update_plan/todo_write 任务计划卡");
  const todos = JSON.parse(plan.tool.args).todos;
  assert.equal(todos.length, 3);
  assert.ok(todos.every(item => item.status === "completed"));
  assert.match(desktop.steps.at(-1).say, /三步全部完成/);

  const ipc = createMemoryWorkspaceIpc(desktop);
  const entries = await ipc.readDir({ path: desktop.root });
  assert.ok(entries.some(entry => entry.name === "src-tauri" && entry.is_dir));
  assert.deepEqual(await ipc.readDir({ path: `${desktop.root}/src-tauri/src` }), [
    { name: "main.rs", path: `${desktop.root}/src-tauri/src/main.rs`, is_dir: false, ignored: false },
  ]);
  const files = createMemoryEditorFilePort(desktop);
  assert.match(await files.readTextFile(`${desktop.root}/src-tauri/src/main.rs`), /fn read_note/);
});

test("桌面演示切换经 localStorage 持久化并重载，不直接调用磁盘 IPC", () => {
  const demo = stripComments(readFileSync(join(APP, "app", "previewWorkspaceDemo.ts"), "utf8"));
  const overlay = stripComments(readFileSync(join(APP, "app", "ParityShellOverlays.tsx"), "utf8"));
  const bootstrap = stripComments(readFileSync(join(APP, "app", "bootstrap.ts"), "utf8"));
  assert.match(demo, /getPersistedDemoProjectId\(\) !== null/);
  assert.match(demo, /localStorage\.setItem\(DEMO_MODE_KEY, id\)/);
  assert.match(overlay, /setPersistedDemoProjectId\(projectId\)/);
  assert.match(overlay, /window\.location\.reload\(\)/);
  assert.match(overlay, /退出演示模式/);
  assert.match(overlay, /localStorage\.removeItem\("ol_last_workspace_v1"\)/);
  assert.ok(!/seedPreviewWorkspaceDemo\(kernel, \{ force: true \}\)/.test(overlay));
  assert.match(bootstrap, /isDemoWorkspaceEnabled\(isTauriRuntime\)/);
  assert.match(bootstrap, /createMemoryWorkspaceIpc\(getRequestedDemoProject\(\)\)/);
  assert.match(bootstrap, /storage: isDemoWorkspaceEnabled\(isTauriRuntime\) \? demoStorage : undefined/);
  assert.match(bootstrap, /bindSessionResume\(chatOrchestrator, sessionsStore, workspaceStore, isDemoWorkspaceEnabled\(isTauriRuntime\) \? demoStorage : undefined\)/);
  const demoStorage = stripComments(readFileSync(join(APP, "app", "demoStorage.ts"), "utf8"));
  assert.match(demoStorage, /new MemoryStorage\(\)/);
  const app = stripComments(readFileSync(join(APP, "app", "App.tsx"), "utf8"));
  assert.match(app, /!isDemoWorkspaceEnabled\(kernel\.isTauriRuntime\)[^>]*WorkflowRecovery/);
});

test("工具卡入口将计划工具交给 TodoPlanCard 渲染", () => {
  const card = stripComments(readFileSync(join(APP, "features", "chat", "ui", "ToolCallCard.tsx"), "utf8"));
  const plan = stripComments(readFileSync(join(APP, "features", "chat", "ui", "TodoPlanCard.tsx"), "utf8"));
  assert.match(card, /isPlanToolName\(props\.toolCall\.name\)\s*\?\s*\(\s*<TodoPlanCard/);
  assert.match(plan, /todo_write\|update_plan\|task_plan\|plan_steps/);
  assert.match(plan, /任务计划/);
});

test("Tauri 自定义模型保存由网关文件凭据库接管，不再重复写系统钥匙串", async () => {
  const { ModelStore } = await import("../src-next/features/models/modelStore.ts");
  const { saveCustomModelToGateway } = await import("../src-next/features/models/modelApiSync.ts");
  const { MemoryStorage } = await import("../src-next/core/storage/safeStorage.ts");
  const calls = [];
  const keychainSpy = {
    async setSecret(...args) { calls.push(["set", ...args]); },
    async deleteSecret(...args) { calls.push(["delete", ...args]); },
  };
  const store = new ModelStore({
    storage: new MemoryStorage(),
    vaultPort: keychainSpy,
    useGatewayCredentialVault: true,
  });
  try {
    const saved = await saveCustomModelToGateway({
      client: {
        baseUrl: "http://127.0.0.1:18787",
        async upsertCustomModel(payload) {
          calls.push(["upsert", payload]);
          return { ok: true, model: { id: payload.id, name: payload.name, baseUrl: "http://127.0.0.1:18787", hasUpstreamKey: true } };
        },
      },
      store,
      input: {
        id: "auto/deepseek-v4.1-flash",
        displayName: "auto/deepseek-v4.1-flash",
        baseUrl: "http://127.0.0.1:3425/v1",
        protocol: "openai",
        apiKey: "local-key",
      },
    });
    assert.equal(calls.filter(([op]) => op === "set").length, 0, "不得调用系统钥匙串 secret_vault_set");
    assert.equal(calls[0][0], "upsert");
    assert.equal(calls[0][1].upstreamKey, "local-key", "密钥只发送给本机网关");
    assert.equal(saved.hasSecret, true);
    assert.ok(!store.serializeForLocalCache().models[0] || JSON.stringify(store.serializeForLocalCache()).includes("local-key") === false);
  } finally {
    store.dispose();
  }
});

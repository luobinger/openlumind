import { describe, test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  DEFAULT_GATEWAY_BASE_URL,
  createRuntimeGatewayClient,
  createRuntimeTokenProvider,
  readOpenLumindRuntime,
} = await import("../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/safeStorage.ts");
const {
  MODEL_REGISTRY_STORAGE_KEY,
  ModelStore,
  createIpcModelVaultPort,
} = await import("../src-next/features/models/modelStore.ts");
const {
  STORED_IN_VAULT_PLACEHOLDER,
} = await import("../src-next/features/models/types.ts");
const {
  deleteCustomModelFromGateway,
  discoverLocalModelsFromGateway,
  fetchAccountMe,
  saveCustomModelToGateway,
  syncModelsFromGateway,
} = await import("../src-next/features/models/modelApiSync.ts");

function jsonResponse(payload, status = 200, statusText = "OK") {
  return new Response(JSON.stringify(payload), {
    status,
    statusText,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  delete globalThis.__OPENLUMIND_RUNTIME__;
});

describe("runtimeAuth & x-openlumind-token injection", () => {
  test("readOpenLumindRuntime safely defaults when uninjected or null", () => {
    delete globalThis.__OPENLUMIND_RUNTIME__;
    assert.deepEqual(readOpenLumindRuntime(), {
      managed: false,
      baseUrl: DEFAULT_GATEWAY_BASE_URL,
      token: null,
    });

    globalThis.__OPENLUMIND_RUNTIME__ = null;
    assert.deepEqual(readOpenLumindRuntime(), {
      managed: false,
      baseUrl: DEFAULT_GATEWAY_BASE_URL,
      token: null,
    });
  });

  test("createRuntimeTokenProvider returns null for non-managed or non-loopback urls", () => {
    globalThis.__OPENLUMIND_RUNTIME__ = {
      managed: false,
      baseUrl: "http://127.0.0.1:8787",
      token: "should-not-leak",
    };
    assert.equal(createRuntimeTokenProvider()(), null);

    globalThis.__OPENLUMIND_RUNTIME__ = {
      managed: true,
      baseUrl: "https://remote.example.com",
      token: "should-not-leak",
    };
    assert.equal(readOpenLumindRuntime().token, null);
    assert.equal(createRuntimeTokenProvider("https://remote.example.com")(), null);
  });

  test("createRuntimeGatewayClient dynamically injects latest x-openlumind-token on local requests", async () => {
    globalThis.__OPENLUMIND_RUNTIME__ = {
      managed: true,
      baseUrl: "http://127.0.0.1:8787",
      token: "runtime-token-v1",
    };

    const capturedHeaders = [];
    const client = createRuntimeGatewayClient({
      fetch: async (_url, init) => {
        capturedHeaders.push(init.headers);
        return jsonResponse({ id: "local-superadmin", name: "openlumind" });
      },
    });

    await client.getMe();
    assert.equal(capturedHeaders[0]["x-openlumind-token"], "runtime-token-v1");

    globalThis.__OPENLUMIND_RUNTIME__ = {
      managed: true,
      baseUrl: "http://127.0.0.1:8787",
      token: "runtime-token-v2",
    };
    await client.getMe();
    assert.equal(capturedHeaders[1]["x-openlumind-token"], "runtime-token-v2");
  });
});

describe("/api/me account sync", () => {
  test("fetchAccountMe parses real gateway /api/me payload", async () => {
    globalThis.__OPENLUMIND_RUNTIME__ = {
      managed: true,
      baseUrl: "http://127.0.0.1:8787",
      token: "tok-me",
    };
    const client = createRuntimeGatewayClient({
      fetch: async () =>
        jsonResponse({
          id: "local-superadmin",
          email: "admin@openlumind.local",
          name: "openlumind",
          displayName: "openlumind",
          role: "superadmin",
          plan: "ultra",
          premium: true,
          admin: true,
          avatar: "/assets/superadmin-avatar.webp",
          local: true,
        }),
    });

    const result = await fetchAccountMe(client);
    assert.equal(result.ok, true);
    assert.equal(result.gatewayStatus, "online");
    assert.equal(result.account.id, "local-superadmin");
    assert.equal(result.account.displayName, "openlumind");
    assert.equal(result.account.email, "admin@openlumind.local");
    assert.equal(result.account.avatar, "/assets/superadmin-avatar.webp");
    assert.equal(result.account.role, "superadmin");
    assert.equal(result.account.isAuthenticated, true);
    assert.equal(result.account.isAdmin, true);
    assert.equal(result.account.isPremium, true);
  });

  test("fetchAccountMe returns explicit unauthorized error on 401/403 without fake user fallback", async () => {
    for (const status of [401, 403]) {
      const client = createRuntimeGatewayClient({
        fetch: async () => jsonResponse({ error: "invalid runtime token" }, status, "Unauthorized"),
      });

      const result = await fetchAccountMe(client);
      assert.equal(result.ok, false);
      assert.equal(result.account, null);
      assert.equal(result.gatewayStatus, "unauthorized");
      assert.equal(result.status, status);
      assert.equal(result.isAuthError, true);
      assert.ok(result.error.includes(String(status)));
    }
  });
});

describe("Gateway model sync, discovery, CRUD & ADR-003 0600 vault", () => {
  test("syncModelsFromGateway merges /api/models array and /api/custom-models without duplicates", async () => {
    const storage = new MemoryStorage();
    const store = new ModelStore({ storage });
    const client = createRuntimeGatewayClient({
      fetch: async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === "/api/models") {
          return jsonResponse([
            {
              id: "DeepSeek-V4",
              object: "model",
              owned_by: "local",
              context_window: 960000,
              display_name: "DeepSeek-V4",
              local_id: "custom:deepseek-v4",
            },
            {
              id: "openlumind-cloud-pro",
              object: "model",
              owned_by: "openlumind",
              context_window: 200000,
              display_name: "OpenLumind Cloud Pro",
            },
          ]);
        }
        if (path === "/api/custom-models") {
          return jsonResponse({
            items: [
              {
                id: "custom:deepseek-v4",
                group: "DeepSeek",
                name: "DeepSeek-V4",
                baseUrl: "http://127.0.0.1:8787",
                upstreamBase: "https://api.deepseek.com/v1",
                protocol: "openai",
                reportedContext: 960000,
                apiKey: "openlumind-managed-session",
                hasUpstream: true,
                hasUpstreamKey: true,
              },
            ],
            active: "custom:deepseek-v4",
          });
        }
        throw new Error(`Unexpected path: ${path}`);
      },
    });

    const res = await syncModelsFromGateway({ client, store });
    assert.equal(res.ok, true);
    assert.equal(res.gatewayStatus, "online");
    assert.equal(res.models.length, 2);
    assert.equal(res.activeModelId, "custom:deepseek-v4");

    const custom = store.getModelById("custom:deepseek-v4");
    assert.ok(custom);
    assert.equal(custom.managed, false);
    assert.equal(custom.hasSecret, true);
    assert.equal(custom.upstreamBase, "https://api.deepseek.com/v1");

    const managed = store.getModelById("openlumind-cloud-pro");
    assert.ok(managed);
    assert.equal(managed.managed, true);
    assert.equal(managed.reportedContext, 200000);

    store.dispose();
  });

  test("syncModelsFromGateway never seeds DEMO_MODELS when gateway is offline or unauthorized", async () => {
    const offlineStore = new ModelStore({ storage: new MemoryStorage() });
    const offlineClient = createRuntimeGatewayClient({
      fetch: async () => {
        throw new TypeError("fetch failed: ECONNREFUSED");
      },
    });

    const offlineRes = await syncModelsFromGateway({
      client: offlineClient,
      store: offlineStore,
    });
    assert.equal(offlineRes.ok, false);
    assert.equal(offlineRes.gatewayStatus, "offline");
    assert.equal(offlineStore.getSnapshot().models.length, 0);
    assert.equal(offlineStore.getSnapshot().gatewayStatus, "offline");
    assert.ok(offlineStore.getSnapshot().error);
    offlineStore.dispose();

    const authStore = new ModelStore({ storage: new MemoryStorage() });
    const authClient = createRuntimeGatewayClient({
      fetch: async () => jsonResponse({ error: "missing runtime token" }, 401, "Unauthorized"),
    });
    const authRes = await syncModelsFromGateway({ client: authClient, store: authStore });
    assert.equal(authRes.ok, false);
    assert.equal(authRes.gatewayStatus, "unauthorized");
    assert.equal(authRes.isAuthError, true);
    assert.equal(authStore.getSnapshot().models.length, 0);
    authStore.dispose();
  });

  test("discoverLocalModelsFromGateway parses /api/custom-models/discover-local", async () => {
    const client = createRuntimeGatewayClient({
      fetch: async (url) => {
        assert.equal(new URL(String(url)).pathname, "/api/custom-models/discover-local");
        return jsonResponse({
          items: [
            {
              id: "custom:local-11434-qwen3:32b",
              name: "qwen3:32b",
              group: "本机 :11434",
              baseUrl: "http://127.0.0.1:11434/v1",
              protocol: "openai",
            },
          ],
        });
      },
    });

    const res = await discoverLocalModelsFromGateway({ client });
    assert.equal(res.ok, true);
    assert.equal(res.models.length, 1);
    assert.equal(res.models[0].id, "custom:local-11434-qwen3:32b");
    assert.equal(res.models[0].displayName, "qwen3:32b");
    assert.equal(res.models[0].isLocal, true);
  });

  test("saveCustomModelToGateway and deleteCustomModelFromGateway use 0600 IPC vault with zero plaintext in storage", async () => {
    const vaultCalls = [];
    const mockSecurity = {
      secretVault: {
        set: async (args) => {
          vaultCalls.push({ op: "set", ...args });
          return { ok: true };
        },
        secretVaultDelete: async (args) => {
          vaultCalls.push({ op: "delete", ...args });
          return { ok: true };
        },
        list: async () => [],
      },
    };
    const vaultPort = createIpcModelVaultPort(mockSecurity);
    const storage = new MemoryStorage();
    const store = new ModelStore({ storage, vaultPort });

    const gatewayCalls = [];
    const client = createRuntimeGatewayClient({
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname;
        gatewayCalls.push({ method: init.method, path, body: init.body ? JSON.parse(init.body) : null });
        if (init.method === "POST" && path === "/api/custom-models") {
          const reqBody = JSON.parse(init.body);
          return jsonResponse({
            ok: true,
            model: {
              id: reqBody.id,
              group: reqBody.group,
              name: reqBody.name,
              baseUrl: "http://127.0.0.1:8787",
              upstreamBase: reqBody.upstreamBase,
              protocol: reqBody.protocol,
              reportedContext: reqBody.reportedContext,
              apiKey: "openlumind-managed-session",
              hasUpstream: true,
              hasUpstreamKey: true,
            },
          });
        }
        if (init.method === "DELETE" && path.startsWith("/api/custom-models/")) {
          return jsonResponse({ ok: true, data: { items: [], active: "" } });
        }
        throw new Error(`Unexpected call: ${init.method} ${path}`);
      },
    });

    const plaintextSecret = "sk-live-0600-SECRET-KEY";
    const saved = await saveCustomModelToGateway({
      client,
      store,
      input: {
        id: "claude-sonnet",
        displayName: "Claude Sonnet",
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com",
        protocol: "anthropic",
        apiKey: plaintextSecret,
        reportedContext: 200000,
      },
    });

    assert.equal(saved.id, "custom:claude-sonnet");
    assert.equal(saved.hasSecret, true);
    assert.equal(vaultCalls.length, 1);
    assert.equal(vaultCalls[0].op, "set");
    assert.equal(vaultCalls[0].value, plaintextSecret);

    const persisted = storage.getItem(MODEL_REGISTRY_STORAGE_KEY) || "";
    assert.equal(persisted.includes(plaintextSecret), false);
    assert.equal(persisted.includes("sk-live-0600"), false);
    assert.equal(persisted.includes(STORED_IN_VAULT_PLACEHOLDER), true);

    assert.equal(gatewayCalls[0].method, "POST");
    assert.equal(gatewayCalls[0].body.upstreamKey, plaintextSecret);

    const deleted = await deleteCustomModelFromGateway({
      client,
      store,
      modelId: "custom:claude-sonnet",
    });
    assert.equal(deleted, true);
    assert.equal(vaultCalls[1].op, "delete");
    assert.equal(gatewayCalls[1].method, "DELETE");
    assert.equal(gatewayCalls[1].path, "/api/custom-models/custom%3Aclaude-sonnet");

    store.dispose();
  });
});

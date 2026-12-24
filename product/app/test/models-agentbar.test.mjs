import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const { MemoryStorage } = await import("../src-next/core/storage/safeStorage.ts");
const { ContributionRegistry } = await import("../src-next/core/registry/registry.ts");
const { GatewaySecurityError, GatewayHttpError } = await import(
  "../src-next/core/gateway/types.ts"
);
const {
  ModelStore,
  MODEL_REGISTRY_STORAGE_KEY,
  createModelStore,
} = await import("../src-next/features/models/modelStore.ts");
const {
  STORED_IN_VAULT_PLACEHOLDER,
} = await import("../src-next/features/models/types.ts");
const {
  discoverLocalModels,
  fetchRemoteModels,
  discoverAllModels,
} = await import("../src-next/features/models/modelDiscovery.ts");
const {
  MODELS_SETTINGS_TAB_CONTRIBUTION,
  registerDefaultModelsSettingsTab,
} = await import("../src-next/features/models/defaultModelsSettingsTab.ts");
const {
  createAgentBarModel,
  formatContextWindowLabel,
  getGatewayStatusMeta,
} = await import("../src-next/features/agentbar/agentBarModel.ts");
const {
  DEFAULT_GATEWAY_HEALTH_URL,
  resolveGatewayAutoProbeTarget,
} = await import("../src-next/app/gatewayProbe.ts");

function createSpyVaultPort() {
  const calls = [];
  const store = new Map();
  return {
    calls,
    store,
    async setSecret(credentialRef, secretValue, note) {
      calls.push({ op: "setSecret", credentialRef, secretValue, note });
      store.set(credentialRef, secretValue);
    },
    async deleteSecret(credentialRef) {
      calls.push({ op: "deleteSecret", credentialRef });
      store.delete(credentialRef);
    },
    async hasSecret(credentialRef) {
      return store.has(credentialRef);
    },
    async listSecretRefs() {
      return Array.from(store.keys());
    },
  };
}

describe("ADR-003 modelStore & 0600 vault boundary", () => {
  test("saveCustomModel sends plaintext apiKey only to vaultPort and never persists secret or prefix to storage", async () => {
    const storage = new MemoryStorage();
    const vaultPort = createSpyVaultPort();
    const store = new ModelStore({ storage, vaultPort });
    const secret = "sk-live-SUPERSECRET999";

    const saved = await store.saveCustomModel({
      id: "deepseek-v4",
      displayName: "DeepSeek V4",
      provider: "deepseek",
      baseUrl: "https://api.deepseek.com/v1",
      protocol: "openai",
      apiKey: secret,
      reportedContext: 960000,
    });

    assert.equal(saved.id, "custom:deepseek-v4");
    assert.equal(saved.hasSecret, true);
    assert.ok(saved.credentialRef, "should assign credentialRef");

    // 密钥只交给 vaultPort.setSecret
    assert.equal(vaultPort.calls.length, 1);
    assert.equal(vaultPort.calls[0].op, "setSecret");
    assert.equal(vaultPort.calls[0].credentialRef, saved.credentialRef);
    assert.equal(vaultPort.calls[0].secretValue, secret);

    // serializeForLocalCache() 与 MemoryStorage 中完全不含明文或其前缀
    const cacheObj = store.serializeForLocalCache();
    const cacheJson = JSON.stringify(cacheObj);
    const storageJson = storage.getItem(MODEL_REGISTRY_STORAGE_KEY) || "";

    assert.ok(storageJson.length > 0, "storage should contain serialized registry");
    for (const serialized of [cacheJson, storageJson]) {
      assert.equal(serialized.includes(secret), false, "must not contain full plaintext secret");
      assert.equal(serialized.includes("sk-live"), false, "must not contain secret prefix");
      assert.equal(serialized.includes("SUPERSECRET"), false, "must not contain secret body");
      assert.equal(serialized.includes(saved.credentialRef), true, "must contain credentialRef");
      assert.equal(
        serialized.includes(STORED_IN_VAULT_PLACEHOLDER),
        true,
        "must contain [STORED_IN_VAULT] placeholder",
      );
    }

    const persistedModel = cacheObj.models[0];
    assert.equal("apiKey" in persistedModel, false);
    assert.equal("secret" in persistedModel, false);
    assert.equal("token" in persistedModel, false);
    assert.equal("upstreamKey" in persistedModel, false);
    assert.equal(persistedModel.maskedPreview, STORED_IN_VAULT_PLACEHOLDER);

    store.dispose();
  });

  test("editing with placeholder does not overwrite vault secret, and deleteCustomModel cleans vault", async () => {
    const storage = new MemoryStorage();
    const vaultPort = createSpyVaultPort();
    const store = createModelStore({ storage, vaultPort });

    const created = await store.saveCustomModel({
      id: "qwen-max",
      displayName: "Qwen Max",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      apiKey: "sk-real-secret-value-123",
      reportedContext: 128000,
    });

    const updated = await store.saveCustomModel({
      id: created.id,
      displayName: "Qwen Max Updated",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      apiKey: STORED_IN_VAULT_PLACEHOLDER,
      reportedContext: 256000,
    });

    assert.equal(updated.displayName, "Qwen Max Updated");
    assert.equal(updated.hasSecret, true);
    // 仅第一次创建时写过 vault
    assert.equal(vaultPort.calls.length, 1);
    assert.equal(vaultPort.store.get(created.credentialRef), "sk-real-secret-value-123");

    await store.deleteCustomModel(created.id);
    assert.equal(vaultPort.calls.length, 2);
    assert.equal(vaultPort.calls[1].op, "deleteSecret");
    assert.equal(vaultPort.store.has(created.credentialRef), false);

    store.dispose();
  });

  test("resolveContextWindow reads custom reportedContext accurately (960000)", async () => {
    const store = createModelStore({ storage: new MemoryStorage() });
    const saved = await store.saveCustomModel({
      id: "long-ctx",
      displayName: "Long Context",
      baseUrl: "https://api.example.com/v1",
      reportedContext: 960000,
    });

    assert.equal(store.resolveContextWindow(saved.id), 960000);
    assert.equal(store.resolveContextWindow("non-existent"), 128000);
    store.dispose();
  });

  test("short local placeholder key matching group/url does not false-positive ADR-003", async () => {
    const storage = new MemoryStorage();
    const vaultPort = createSpyVaultPort();
    const store = createModelStore({ storage, vaultPort, useGatewayCredentialVault: true });

    const saved = await store.saveCustomModel({
      id: "magpie-ds",
      displayName: "auto/deepseek-v4.1-flash",
      group: "magpie",
      baseUrl: "http://127.0.0.1:3425/v1",
      apiKey: "magpie",
      reportedContext: 1048576,
    });

    assert.equal(saved.hasSecret, true);
    assert.equal(store.getSnapshot().models.length, 1);
    const cache = store.serializeForLocalCache();
    assert.equal("apiKey" in cache.models[0], false);
    assert.equal(cache.models[0].maskedPreview, STORED_IN_VAULT_PLACEHOLDER);
    store.dispose();
  });

  test("high-confidence secret leaked into displayName fails closed and leaves zero ghost model", async () => {
    const storage = new MemoryStorage();
    const vaultPort = createSpyVaultPort();
    const store = createModelStore({ storage, vaultPort });
    const leaked = "sk-live-SHOULD-NOT-LEAK-1234";

    await assert.rejects(
      () =>
        store.saveCustomModel({
          id: "leak-check",
          displayName: leaked,
          group: "bad",
          baseUrl: "https://api.example.com/v1",
          apiKey: leaked,
        }),
      /ADR-003 violation/,
    );

    assert.equal(store.getSnapshot().models.length, 0, "must not leave ghost model in memory");
    assert.equal(store.getSnapshot().activeModelId, null);
    assert.equal(vaultPort.store.size, 0, "must roll back newly written vault secret");
    assert.equal(storage.getItem(MODEL_REGISTRY_STORAGE_KEY), null);
    store.dispose();
  });

  test("failed cache validation leaves in-memory models untouched (no duplicate ghost on retry)", async () => {
    const storage = new MemoryStorage();
    const store = createModelStore({ storage, useGatewayCredentialVault: true });

    await assert.rejects(
      () =>
        store.saveCustomModel({
          id: "retry-safe",
          displayName: "sk-live-SHOULD-NOT-LEAK-9999",
          group: "magpie",
          baseUrl: "http://127.0.0.1:3425/v1",
          apiKey: "sk-live-SHOULD-NOT-LEAK-9999",
        }),
      /ADR-003 violation/,
    );
    assert.equal(store.getSnapshot().models.length, 0);

    await store.saveCustomModel({
      id: "retry-safe",
      displayName: "auto/deepseek-v4.1-flash",
      group: "magpie",
      baseUrl: "http://127.0.0.1:3425/v1",
      apiKey: "magpie",
    });
    assert.equal(store.getSnapshot().models.length, 1);
    store.dispose();
  });
});

describe("modelDiscovery security & aggregation", () => {
  test("rejects URL containing ?api_key= or userinfo secret", async () => {
    const port = {
      async relayFetchModels() {
        throw new Error("should never reach network when URL leaks secret");
      },
    };

    await assert.rejects(
      () =>
        fetchRemoteModels(
          { baseUrl: "https://api.example.com/v1?api_key=sk-leak-123" },
          port,
        ),
      (err) => err instanceof GatewaySecurityError,
    );

    await assert.rejects(
      () =>
        fetchRemoteModels(
          { baseUrl: "https://user:sk-leak-123@api.example.com/v1" },
          port,
        ),
      (err) => err instanceof GatewaySecurityError,
    );
  });

  test("passes through 401/403 authentication error transparently", async () => {
    const relayPort = {
      async relayFetchModels() {
        return {
          status: 401,
          headers: {},
          body: JSON.stringify({ error: { message: "Invalid API key provided" } }),
        };
      },
    };

    const res401 = await fetchRemoteModels(
      { baseUrl: "https://api.example.com/v1", apiKey: "sk-bad" },
      relayPort,
    );
    assert.equal(res401.authStatus, 401);
    assert.equal(res401.models.length, 0);
    assert.ok(res401.error?.includes("401"));
    assert.ok(res401.error?.includes("Invalid API key provided"));

    const httpErrPort = {
      async relayFetchModels() {
        throw new GatewayHttpError({
          status: 403,
          statusText: "Forbidden",
          body: JSON.stringify({ detail: "Scope missing" }),
          url: "http://127.0.0.1:8787/api/byo/relay-fetch",
        });
      },
    };

    const res403 = await fetchRemoteModels(
      { baseUrl: "https://api.example.com/v1", apiKey: "sk-limited" },
      httpErrPort,
    );
    assert.equal(res403.authStatus, 403);
    assert.ok(res403.error?.includes("403"));
    assert.ok(res403.error?.includes("Scope missing"));
  });

  test("aggregates local and remote discovered models with context windows", async () => {
    const port = {
      async discoverLocalViaGateway() {
        return {
          items: [
            {
              id: "llama3.2",
              name: "Llama 3.2",
              baseUrl: "http://127.0.0.1:11434/v1",
              service: "Ollama",
            },
          ],
        };
      },
      async relayFetchModels() {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            data: [
              { id: "gpt-4.1", context_length: 1000000 },
              { id: "claude-sonnet-4", context_window: 200000 },
            ],
          }),
        };
      },
    };

    const localOnly = await discoverLocalModels(port);
    assert.equal(localOnly.length, 1);
    assert.equal(localOnly[0].isLocal, true);

    const all = await discoverAllModels({
      port,
      remote: { baseUrl: "https://api.example.com/v1", apiKey: "sk-good" },
    });
    assert.equal(all.models.length, 3);
    assert.equal(all.contexts["gpt-4.1"], 1000000);
    assert.equal(all.contexts["claude-sonnet-4"], 200000);
    assert.equal(all.error, undefined);
  });
});

describe("agentBarModel & settings contribution", () => {
  test("formats context window labels and gateway health status", () => {
    assert.equal(formatContextWindowLabel(960000), "960K");
    assert.equal(formatContextWindowLabel(128000), "128K");
    assert.equal(formatContextWindowLabel(1000000), "1M");
    assert.equal(formatContextWindowLabel(1500000), "1.5M");

    assert.equal(getGatewayStatusMeta("connected").badgeVariant, "success");
    assert.equal(getGatewayStatusMeta("degraded").badgeVariant, "warning");
    assert.equal(getGatewayStatusMeta("offline").badgeVariant, "danger");

    let opened = false;
    let modeChanged = "";
    const bar = createAgentBarModel(
      {
        activeModelName: "DeepSeek V4",
        contextWindowTokens: 960000,
        gatewayStatus: "connected",
        activeToolsCount: 2,
        pendingGatesCount: 1,
        workspaceMode: "ide",
      },
      {
        onOpenModels: () => {
          opened = true;
        },
        onToggleWorkspaceMode: (next) => {
          modeChanged = next;
        },
      },
    );

    const snap = bar.getSnapshot();
    assert.equal(snap.contextWindowLabel, "960K");
    assert.equal(snap.badgeCount, 3);
    assert.equal(snap.gatewayLabel, "本地网关 已连接");

    bar.update({ gatewayBaseUrl: "http://127.0.0.1:48787" });
    assert.equal(bar.getSnapshot().gatewayLabel, "48787 已连接");
    bar.update({ gatewayStatus: "degraded", gatewayBaseUrl: "http://127.0.0.1:48965" });
    assert.equal(bar.getSnapshot().gatewayLabel, "48965 降级");
    bar.update({ gatewayStatus: "offline", gatewayBaseUrl: "https://gateway.example.com" });
    assert.equal(bar.getSnapshot().gatewayLabel, "gateway.example.com 离线");
    bar.update({ gatewayStatus: "connected", gatewayBaseUrl: "http://127.0.0.1:8787" });
    assert.equal(bar.getSnapshot().gatewayLabel, "8787 已连接");

    bar.openModelDialog();
    assert.equal(opened, true);

    const nextMode = bar.cycleWorkspaceMode();
    assert.equal(nextMode, "desktop");
    assert.equal(modeChanged, "desktop");
    const wrappedMode = bar.cycleWorkspaceMode();
    assert.equal(wrappedMode, "ide");
    assert.equal(modeChanged, "ide");
    bar.dispose();
  });

  test("registers default models settings tab in ContributionRegistry", () => {
    const registry = new ContributionRegistry();
    const disposable = registerDefaultModelsSettingsTab(registry);
    const entry = registry.get(MODELS_SETTINGS_TAB_CONTRIBUTION.id);
    assert.ok(entry);
    assert.equal(entry.group, "AI");
    disposable.dispose();
    assert.equal(registry.get(MODELS_SETTINGS_TAB_CONTRIBUTION.id), undefined);
  });
});

describe("static architecture & security guards for features/models and features/agentbar", () => {
  const dirs = [
    join(APP_ROOT, "src-next", "features", "models"),
    join(APP_ROOT, "src-next", "features", "agentbar"),
  ];

  test("no cross-feature imports, no hardcoded hex colors, no dangerouslySetInnerHTML, no direct @tauri-apps", () => {
    const importRe = /from\s+["']([^"']+)["']/g;
    const hexColorRe = /#[0-9a-fA-F]{3,8}\b/;

    for (const dir of dirs) {
      const files = readdirSync(dir).filter((name) => /\.(ts|tsx)$/.test(name));
      assert.ok(files.length > 0, `expected files in ${dir}`);
      for (const file of files) {
        const content = readFileSync(join(dir, file), "utf8");
        assert.equal(
          content.includes("dangerouslySetInnerHTML"),
          false,
          `${file} must not use dangerouslySetInnerHTML`,
        );
        assert.equal(
          content.includes("@tauri-apps"),
          false,
          `${file} must not import @tauri-apps directly`,
        );
        assert.equal(
          hexColorRe.test(content),
          false,
          `${file} must not contain hardcoded hex colors`,
        );

        for (const match of content.matchAll(importRe)) {
          const spec = match[1];
          const isCrossFeature =
            spec.includes("/features/") ||
            (spec.startsWith("../") &&
              !spec.startsWith("../../core/") &&
              !spec.startsWith("../../shared/"));
          assert.equal(
            isCrossFeature,
            false,
            `${file} must not import across features (${spec})`,
          );
        }
      }
    }
  });

  test("P3-FIX: AgentBar prioritizes props callbacks over externalModel, supports hideModeToggle, and bootstrap avoids duplicate 960K & fake connected", () => {
    const agentBarSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "agentbar", "AgentBar.tsx"),
      "utf8",
    );
    assert.match(agentBarSrc, /onOpenModels \? onOpenModels\(\) : internalModel\.openModelDialog\(\)/);
    assert.match(agentBarSrc, /onOpenActivity \? onOpenActivity\(\) : internalModel\.openActivity\(\)/);
    assert.match(agentBarSrc, /hideModeToggle/);

    const appSrc = readFileSync(join(APP_ROOT, "src-next", "app", "App.tsx"), "utf8");
    assert.match(appSrc, /<AgentBar[\s\S]*hideModeToggle/);
    assert.match(appSrc, /onOpenModels=\{\(\) => setModelMenuOpen\(true\)\}/);

    const bootstrapSrc = readFileSync(join(APP_ROOT, "src-next", "app", "bootstrap.ts"), "utf8");
    const gatewayProbeSrc = readFileSync(join(APP_ROOT, "src-next", "app", "gatewayProbe.ts"), "utf8");
    assert.equal(bootstrapSrc.includes("Lumind Pro · 960K"), false);
    assert.equal(bootstrapSrc.includes('displayName: "Lumind Pro"'), false);
    assert.match(bootstrapSrc, /syncModelsFromGateway/);
    assert.match(gatewayProbeSrc, /http:\/\/127\.0\.0\.1:8787\/health/);
    assert.match(bootstrapSrc, /resolveGatewayAutoProbeTarget/);
    assert.match(bootstrapSrc, /gatewayStatus:\s*"offline"/);
    assert.match(bootstrapSrc, /gatewayStatus:\s*gatewayOnline \? "connected" : "offline"/);
  });

  test("P4-B1: gateway auto-probe gating, single sidebar new-chat icon, and inline empty greeting", () => {
    // 1. 纯网页预览默认不发 8787 /health 探活，避免控制台 ERR_CONNECTION_REFUSED 噪音
    assert.equal(resolveGatewayAutoProbeTarget({}), null);
    assert.equal(resolveGatewayAutoProbeTarget({ location: { search: "" } }), null);

    // 2. Tauri 桌面运行时始终自动探测（支持自定义 baseUrl 与默认 8787）
    assert.equal(
      resolveGatewayAutoProbeTarget({ __TAURI_INTERNALS__: { invoke: () => {} } }),
      DEFAULT_GATEWAY_HEALTH_URL,
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({
        __TAURI_INTERNALS__: { invoke: () => {} },
        __OPENLUMIND_RUNTIME__: { baseUrl: "http://127.0.0.1:9797/" },
      }),
      "http://127.0.0.1:9797/health",
    );

    // 3. 网页预览显式配置网关地址或 probeGateway=1 时才自动探测
    assert.equal(
      resolveGatewayAutoProbeTarget({ __OPENLUMIND_RUNTIME__: { baseUrl: "http://127.0.0.1:8787" } }),
      "http://127.0.0.1:8787/health",
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({ __OPENLUMIND_GATEWAY_AUTO_PROBE__: true }),
      DEFAULT_GATEWAY_HEALTH_URL,
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({ location: { search: "?probeGateway=1" } }),
      DEFAULT_GATEWAY_HEALTH_URL,
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({ location: { search: "?gateway=http://127.0.0.1:8888/" } }),
      "http://127.0.0.1:8888/health",
    );

    // 4. Sidebar 新会话按钮不重复出现铅笔图标 + 字面量 "+ "
    const sidebarSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "sidebar", "Sidebar.tsx"),
      "utf8",
    );
    assert.equal(sidebarSrc.includes("+ 新会话"), false);
    assert.match(sidebarSrc, /<span>\{t\("sidebar\.newSession"\)\}<\/span>/);
    const zhMessages = readFileSync(
      join(APP_ROOT, "src-next", "shared", "i18n", "messages.zh-CN.ts"),
      "utf8",
    );
    assert.match(zhMessages, /"sidebar\.newSession":\s*"新会话"/);

    // 5. ChatStreamView 空态问候图标与标题同行紧凑对齐，零硬编码十六进制色值
    const chatStreamSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "chat", "ui", "ChatStreamView.tsx"),
      "utf8",
    );
    assert.match(chatStreamSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ""), /flex items-center justify-center gap-2\.5[\s\S]*t\("chat\.opening"\)/);
    assert.match(zhMessages, /"chat\.opening":\s*"接下来做什么？"/);
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(chatStreamSrc), false);
  });
});

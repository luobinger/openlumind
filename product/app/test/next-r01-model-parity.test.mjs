// R01 自定义模型补差回归：顶栏视图显隐、跨源密钥防泄漏、倍率清空、防竞态、整组删除与网关优先保存（无幽灵条目）。
import { describe, test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { parse } from "node-html-parser";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) {
      return { format: "module", source: "export default {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
register();
globalThis.React = React;

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_NEXT = join(APP_ROOT, "src-next");
const readSource = (rel) => readFileSync(join(SRC_NEXT, rel), "utf8");
const mount = (component, props = {}) => parse(render(h(component, props)));

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const {
  ModelStore,
  MODEL_REGISTRY_STORAGE_KEY,
  buildCredentialRef,
  createIpcModelVaultPort,
  createMemoryModelVaultPort,
  isValidVaultSecretName,
} = await import("../src-next/features/models/modelStore.ts");
const { saveCustomModelToGateway } = await import(
  "../src-next/features/models/modelApiSync.ts"
);
const {
  findCustomModelsInGroup,
  isOriginMatchingStoredModel,
  parseOptionalGroupRatio,
  urlOriginOf,
} = await import("../src-next/features/models/modelForm.ts");
const { ModelsSettingsView } = await import(
  "../src-next/features/models/ModelDialog.tsx"
);
const { ModelTable, SendingPage, paneFor, providerState } = await import(
  "../src-next/features/models/ModelPages.tsx"
);
const { discoverAllModels, extractGroupRatios, fetchRemoteModels } = await import(
  "../src-next/features/models/modelDiscovery.ts"
);
const { SETTINGS_ITEM_INDEX } = await import(
  "../src-next/features/settings/settingsItemIndex.ts"
);

afterEach(() => {
  setLocale("zh-CN", { persist: false });
});

describe("R01 Step 1: 顶栏动作、返回键与左栏徽章", () => {
  test("设置页默认进入我的中转时隐藏表单顶栏工具并保留搜索锚点；编辑器模式展示顶栏工具和未添加徽章", () => {
    const store = new ModelStore({
      storage: new MemoryStorage(),
      vaultPort: createMemoryModelVaultPort(),
      initialModels: [
        {
          id: "custom:alpha",
          provider: "custom",
          displayName: "Alpha",
          group: "测试组",
          baseUrl: "http://127.0.0.1:8787",
          upstreamBase: "https://api.example.com/v1",
          protocol: "openai",
          hasSecret: false,
          managed: false,
          source: "custom",
          isLocal: false,
        },
      ],
    });
    try {
      const mineRoot = mount(ModelsSettingsView, { store, defaultTab: "registry" });
      assert.equal(mineRoot.querySelector(".cm-form-tools"), null, "我的中转页不应再显示顶栏表单工具");
      assert.ok(mineRoot.querySelector(".cm-back"), "我的中转页应显示返回按钮");
      assert.ok(
        mineRoot.querySelector('[data-ol-settings-anchor="models:tab:registry"]'),
        "我的中转页应保留 settings anchor 以便搜索高亮",
      );

      const formRoot = mount(ModelsSettingsView, { store, defaultTab: "editor" });
      assert.ok(formRoot.querySelector(".cm-form-tools"), "表单页应显示顶栏工具");
      assert.equal(formRoot.querySelector(".cm-mine-btn__n")?.textContent.trim(), "1");
      assert.equal(formRoot.querySelector(".cm-id__badge")?.textContent.trim(), "还没添加");
    } finally {
      store.dispose();
    }
  });
});

describe("R01 Step 2: 跨源密钥防泄漏与倍率清空", () => {
  test("切换主机/端口/协议后禁止复用已存密钥占位符，同源改路径允许复用", () => {
    const storedModel = {
      upstreamBase: "https://api.a.example/v1",
      baseUrl: "http://127.0.0.1:8787",
      hasSecret: true,
    };
    assert.equal(urlOriginOf("https://api.a.example/v1"), "https://api.a.example");
    assert.equal(urlOriginOf("ftp://api.a.example/v1"), null);
    assert.equal(isOriginMatchingStoredModel("https://api.a.example/v1", storedModel), true);
    assert.equal(isOriginMatchingStoredModel("https://api.a.example/v2", storedModel), true);
    assert.equal(isOriginMatchingStoredModel("https://api.b.example/v1", storedModel), false);
    assert.equal(isOriginMatchingStoredModel("https://api.a.example:8443/v1", storedModel), false);
    assert.equal(isOriginMatchingStoredModel("http://api.a.example/v1", storedModel), false);
    assert.equal(isOriginMatchingStoredModel("not-a-url", storedModel), false);
    assert.equal(isOriginMatchingStoredModel("https://api.a.example/v1", { ...storedModel, hasSecret: false }), false);
  });

  test("整家倍率解析支持空串显式清空并拒绝越界值", () => {
    assert.equal(parseOptionalGroupRatio(""), null);
    assert.equal(parseOptionalGroupRatio("   "), null);
    assert.equal(parseOptionalGroupRatio("1.25"), 1.25);
    assert.equal(parseOptionalGroupRatio("0.335"), 0.335);
    assert.equal(parseOptionalGroupRatio("100"), 100);
    for (const bad of ["0", "-1", "100.01", "abc", "Infinity"]) {
      assert.throws(() => parseOptionalGroupRatio(bad), /整家倍率/);
    }
  });

  test("saveCustomModelToGateway 与 ModelStore 支持显式 groupRatio: null 清空倍率", async () => {
    const storage = new MemoryStorage();
    const store = new ModelStore({ storage, vaultPort: createMemoryModelVaultPort() });
    const payloads = [];
    const client = {
      baseUrl: "http://127.0.0.1:8787",
      async upsertCustomModel(payload) {
        payloads.push(payload);
        return { ok: true };
      },
    };
    try {
      await saveCustomModelToGateway({
        client,
        store,
        input: {
          id: "ratio-demo",
          displayName: "Ratio Demo",
          baseUrl: "https://api.example.com/v1",
          protocol: "openai",
          groupRatio: 1.5,
        },
      });
      assert.equal(store.getModelById("custom:ratio-demo")?.groupRatio, 1.5);
      assert.equal(payloads[0].groupRatio, 1.5);

      await saveCustomModelToGateway({
        client,
        store,
        input: {
          id: "custom:ratio-demo",
          displayName: "Ratio Demo",
          baseUrl: "https://api.example.com/v1",
          protocol: "openai",
          groupRatio: null,
        },
      });
      assert.equal(payloads[1].groupRatio, null, "必须向网关显式发送 groupRatio: null 以清空旧值");
      assert.equal(store.getModelById("custom:ratio-demo")?.groupRatio, undefined, "本地 store 必须清空旧倍率");
    } finally {
      store.dispose();
    }
  });
});

describe("R01 Step 3 & Step 4: 发送方式说明、测试结果状态与防竞态", () => {
  test("发送方式说明明确本机独立版仅直连，ModelTable 暴露 ok/err 测试结果状态属性", () => {
    const groupRatios = [{ name: "discount", ratio: 0.8 }];
    const sendingRoot = mount(SendingPage, {
      en: false,
      provider: providerState(),
      change: () => {},
      proxy: "",
      setProxy: () => {},
      groupRatios,
    });
    assert.match(sendingRoot.textContent, /本机独立版.*仅直连|不经过第三方服务器转发/);
    assert.ok(sendingRoot.querySelector(".cm-group-ratio"), "应保留原版倍率输入框");
    const ratioButton = sendingRoot.querySelector('[data-group-ratio="0.8"]');
    assert.equal(ratioButton?.textContent.trim(), "discount ×0.8");
    assert.equal(ratioButton?.getAttribute("type"), "button");
    assert.match(readSource("features/models/ModelPages.tsx"), /ratio:String\(group\.ratio\)/);

    const fractionalRoot = mount(SendingPage, {
      en: false,
      provider: providerState({ groupRatio: 0.335 }),
      change: () => {},
      proxy: "",
      setProxy: () => {},
    });
    const fractionalInput = fractionalRoot.querySelector(".cm-group-ratio");
    assert.equal(fractionalInput?.getAttribute("value"), "0.335");
    assert.equal(
      fractionalInput?.getAttribute("step"),
      "any",
      "0.335 是解析器接受的有效倍率，不能被原生 step=.01 的 stepMismatch 拦截",
    );
    assert.doesNotMatch(
      readSource("features/models/ModelPages.tsx"),
      /type="number"[^>]*step="\.01"/,
    );
    assert.doesNotMatch(
      readSource("features/models/ModelDialog.tsx"),
      /type="number"[^>]*step="\.01"/,
    );

    const ratioSearchItem = SETTINGS_ITEM_INDEX.models.find(
      (entry) => entry.anchor === "models:field:groupRatio",
    );
    assert.ok(ratioSearchItem, "设置搜索应保留倍率字段入口");
    assert.equal(paneFor(ratioSearchItem.anchor), "via");
    assert.equal(paneFor("models:field:proxy"), "via");
    assert.equal(paneFor("models:field:baseUrl"), "api");

    const tableRoot = mount(ModelTable, {
      en: false,
      value: "m1, m2",
      update: () => {},
      items: [
        { id: "m1", displayName: "m1", provider: "custom", baseUrl: "http://127.0.0.1:3425/v1", protocol: "openai", isLocal: true, source: "custom" },
        { id: "m2", displayName: "m2", provider: "custom", baseUrl: "http://127.0.0.1:3425/v1", protocol: "openai", isLocal: true, source: "custom" },
      ],
      fetchModels: () => {},
      fetching: false,
      test: () => {},
      testing: false,
      results: { m1: "通过", m2: "失败" },
      prices: {},
    });
    assert.ok(tableRoot.querySelector('[data-status="ok"]'));
    assert.ok(tableRoot.querySelector('[data-status="err"]'));
  });

  test("ModelDialog 对远端拉取与测试调用启用请求代次防竞态与卸载保护", () => {
    const source = readSource("features/models/ModelDialog.tsx");
    assert.match(source, /requestGenRef/);
    assert.match(source, /isCurrentRequest\(reqGen\)/);
    assert.match(source, /cm-delgroup/);
    assert.match(source, /originChangedFromStored/);
    assert.match(source, /shouldClearMovedSecret/);
    assert.match(source, /\/api\/byo\/price-table/);
  });

  test("分组倍率解析与原版一致，并随中继、网关拉取和本地聚合结果返回", async () => {
    assert.deepEqual(
      extractGroupRatios({
        groups: [
          { name: "standard", rate_multiplier: "1.25" },
          { id: "discount", ratio: 0.8 },
          { name: "from-multiplier", multiplier: 100 },
          { name: "overflow", ratio: 100.01 },
          { name: "zero", ratio: 0 },
          null,
        ],
      }),
      [
        { name: "standard", ratio: 1.25 },
        { name: "discount", ratio: 0.8 },
        { name: "from-multiplier", ratio: 100 },
      ],
    );
    assert.deepEqual(
      extractGroupRatios({ data: { groups: { discount: 0.75, invalid: -1 } } }),
      [{ name: "discount", ratio: 0.75 }],
    );

    const relayPort = {
      async relayFetchModels() {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            data: [{ id: "gpt-parity" }],
            groups: [{ name: "team", rate_multiplier: 1.5 }],
          }),
        };
      },
      async listModelsViaGateway() {
        return {
          data: [{ id: "gateway-parity" }],
          groups: [{ name: "gateway-group", ratio: 2 }],
        };
      },
    };
    const relayed = await fetchRemoteModels(
      { baseUrl: "https://api.example.com/v1", apiKey: "sk-test" },
      relayPort,
    );
    assert.deepEqual(relayed.groupRatios, [{ name: "team", ratio: 1.5 }]);

    const emptyButRated = await fetchRemoteModels(
      { baseUrl: "https://api.example.com/v1", apiKey: "sk-test" },
      {
        async relayFetchModels() {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: [],
              groups: [{ name: "empty-list", multiplier: 0.9 }],
            }),
          };
        },
      },
    );
    assert.equal(emptyButRated.models.length, 0);
    assert.deepEqual(emptyButRated.groupRatios, [{ name: "empty-list", ratio: 0.9 }]);
    assert.match(emptyButRated.error ?? "", /没有返回模型/);

    const viaGateway = await fetchRemoteModels(
      {
        baseUrl: "https://api.example.com/v1",
        useStoredCredential: true,
      },
      relayPort,
    );
    assert.deepEqual(viaGateway.groupRatios, [{ name: "gateway-group", ratio: 2 }]);

    const combined = await discoverAllModels({
      port: relayPort,
      remote: { baseUrl: "https://api.example.com/v1", apiKey: "sk-test" },
    });
    assert.deepEqual(combined.groupRatios, [{ name: "team", ratio: 1.5 }]);
  });
});

describe("R01 Step 5: 整组删除收集边界", () => {
  test("findCustomModelsInGroup 仅收集目标分组内的自定义模型，排除托管模型", () => {
    const models = [
      { id: "custom:1", group: "中转 A", managed: false },
      { id: "custom:2", group: "中转 A", managed: false },
      { id: "managed:1", group: "中转 A", managed: true },
      { id: "custom:3", group: "", managed: false },
      { id: "custom:4", group: "中转 B", managed: false },
    ];
    assert.deepEqual(
      findCustomModelsInGroup(models, "中转 A").map((m) => m.id),
      ["custom:1", "custom:2"],
    );
    assert.deepEqual(
      findCustomModelsInGroup(models, "自定义模型").map((m) => m.id),
      ["custom:3"],
    );
  });
});

describe("R01 Step 6: 网关优先保存（失败零幽灵条目）", () => {
  test("网关返回错误或抛网络异常时，ModelStore、localStorage 与凭据库均不得写入幽灵模型", async () => {
    const storage = new MemoryStorage();
    const vaultPort = createMemoryModelVaultPort();
    const store = new ModelStore({ storage, vaultPort });
    const failingClient = {
      baseUrl: "http://127.0.0.1:8787",
      async upsertCustomModel() {
        return { ok: false, error: "模拟网关拒绝写入" };
      },
    };
    const throwingClient = {
      baseUrl: "http://127.0.0.1:8787",
      async upsertCustomModel() {
        throw new TypeError("fetch failed: ECONNREFUSED");
      },
    };
    try {
      await assert.rejects(
        () =>
          saveCustomModelToGateway({
            client: failingClient,
            store,
            input: {
              id: "ghost-1",
              displayName: "Ghost 1",
              baseUrl: "https://api.example.com/v1",
              protocol: "openai",
              apiKey: "sk-must-not-persist",
            },
          }),
        /模拟网关拒绝写入/,
      );
      await assert.rejects(
        () =>
          saveCustomModelToGateway({
            client: throwingClient,
            store,
            input: {
              id: "ghost-2",
              displayName: "Ghost 2",
              baseUrl: "https://api.example.com/v1",
              protocol: "openai",
              apiKey: "sk-must-not-persist",
            },
          }),
        /网关离线/,
      );

      assert.equal(store.getSnapshot().models.length, 0, "失败保存不应在内存中留下幽灵条目");
      assert.equal((await vaultPort.listSecretRefs()).length, 0, "失败保存不应写入凭据库");
      assert.equal(storage.getItem(MODEL_REGISTRY_STORAGE_KEY), null, "失败保存不应写入本地缓存");
    } finally {
      store.dispose();
    }
  });
});

describe("R01 真机缺陷修复: secret_vault 合法凭据名、幂等删除与新建回滚", () => {
  test("buildCredentialRef 严格匹配 Rust valid_name（含中文/点号/连字符/超长 ID），且防碰撞", () => {
    const cases = [
      "custom:model-ab8ce220",
      "custom:auto-deepseek-v4.1-flash",
      "custom:中文模型名称",
      `custom:${"very-long.model-id:".repeat(8)}tail`,
      "",
    ];
    for (const id of cases) {
      const ref = buildCredentialRef(id);
      assert.equal(isValidVaultSecretName(ref), true, `非法凭据名: ${id} -> ${ref}`);
      assert.match(ref, /^[A-Za-z_][A-Za-z0-9_]{0,63}$/);
    }
    assert.notEqual(buildCredentialRef("custom:a-b"), buildCredentialRef("custom:a_b"));
    assert.equal(buildCredentialRef("custom:model-ab8ce220"), buildCredentialRef("custom:model-ab8ce220"));
  });

  test("createIpcModelVaultPort.deleteSecret 跳过非法旧名、幂等吞掉 UNKNOWN、保留其它错误", async () => {
    const deleted = [];
    let mode = "ok";
    const port = createIpcModelVaultPort({
      secretVault: {
        set: async () => ({ ok: true }),
        list: async () => [],
        secretVaultDelete: async ({ name }) => {
          deleted.push(name);
          if (mode === "unknown") throw new Error("[IPC:secret_vault_delete] SECRET_VAULT_UNKNOWN: " + name);
          if (mode === "io") throw new Error("DISK_FULL");
          return { ok: true };
        },
      },
    });
    await port.deleteSecret("ol_model_custom:old");
    assert.equal(deleted.length, 0, "非法旧名不得发必败 IPC");

    mode = "unknown";
    await port.deleteSecret("ol_model_valid_12345678");
    assert.deepEqual(deleted, ["ol_model_valid_12345678"]);

    mode = "io";
    await assert.rejects(() => port.deleteSecret("ol_model_valid_12345678"), /DISK_FULL/);
  });

  test("ModelStore.saveCustomModel 在编辑带非法旧 credentialRef 的模型时自动迁移为合法名称", async () => {
    const vault = createMemoryModelVaultPort();
    const store = new ModelStore({
      storage: new MemoryStorage(),
      vaultPort: vault,
      initialModels: [
        {
          id: "custom:legacy.model-1",
          provider: "custom",
          displayName: "Legacy",
          baseUrl: "https://api.example.com/v1",
          protocol: "openai",
          credentialRef: "ol_model_custom:legacy.model-1",
          hasSecret: true,
          managed: false,
          source: "custom",
          isLocal: false,
        },
      ],
    });
    try {
      const updated = await store.saveCustomModel({
        id: "custom:legacy.model-1",
        displayName: "Legacy",
        baseUrl: "https://api.example.com/v1",
        protocol: "openai",
        apiKey: "sk-r01-dummy-check",
      });
      assert.equal(isValidVaultSecretName(updated.credentialRef), true);
      assert.equal(vault.readSecretForTest(updated.credentialRef), "sk-r01-dummy-check");
    } finally {
      store.dispose();
    }
  });

  test("saveCustomModelToGateway 在网关成功但凭据库失败时，仅对新建模型回滚网关并重抛原错", async () => {
    const deletedIds = [];
    const client = {
      baseUrl: "http://127.0.0.1:8787",
      async upsertCustomModel() {
        return { ok: true };
      },
      async deleteCustomModel(modelId) {
        deletedIds.push(modelId);
        return { ok: true };
      },
    };
    const failingVault = {
      async setSecret() {
        throw new Error("SECRET_VAULT_DENIED");
      },
      async deleteSecret() {},
    };
    const newStore = new ModelStore({ storage: new MemoryStorage(), vaultPort: failingVault });
    const editStore = new ModelStore({
      storage: new MemoryStorage(),
      vaultPort: failingVault,
      initialModels: [
        {
          id: "custom:existing-1",
          provider: "custom",
          displayName: "Existing",
          baseUrl: "https://api.example.com/v1",
          protocol: "openai",
          hasSecret: false,
          managed: false,
          source: "custom",
          isLocal: false,
        },
      ],
    });
    try {
      await assert.rejects(
        () =>
          saveCustomModelToGateway({
            client,
            store: newStore,
            input: {
              id: "new-fail",
              displayName: "New Fail",
              baseUrl: "https://api.example.com/v1",
              protocol: "openai",
              apiKey: "sk-r01-dummy-check",
            },
          }),
        /SECRET_VAULT_DENIED/,
      );
      assert.deepEqual(deletedIds, ["custom:new-fail"], "新建模型凭据库失败必须回滚网关");

      deletedIds.length = 0;
      await assert.rejects(
        () =>
          saveCustomModelToGateway({
            client,
            store: editStore,
            input: {
              id: "custom:existing-1",
              displayName: "Existing",
              baseUrl: "https://api.example.com/v1",
              protocol: "openai",
              apiKey: "sk-r01-dummy-check",
            },
          }),
        /SECRET_VAULT_DENIED/,
      );
      assert.deepEqual(deletedIds, [], "编辑已有模型不得误删网关旧条目");
    } finally {
      newStore.dispose();
      editStore.dispose();
    }
  });
});

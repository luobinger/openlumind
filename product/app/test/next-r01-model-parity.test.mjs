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
const { ModelStore, MODEL_REGISTRY_STORAGE_KEY, createMemoryModelVaultPort } = await import(
  "../src-next/features/models/modelStore.ts"
);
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
const { ModelTable, SendingPage, providerState } = await import(
  "../src-next/features/models/ModelPages.tsx"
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
    const sendingRoot = mount(SendingPage, {
      en: false,
      provider: providerState(),
      change: () => {},
      proxy: "",
      setProxy: () => {},
    });
    assert.match(sendingRoot.textContent, /本机独立版.*仅直连|不经过第三方服务器转发/);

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

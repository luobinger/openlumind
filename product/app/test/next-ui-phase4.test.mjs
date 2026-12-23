// U4 设置与模型管理：入口去向、快捷/完整设置一致性、模型字段往返、已存密钥发现、并发/删除安全与 IME 收口。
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
const { GatewayHttpError } = await import("../src-next/core/gateway/index.ts");
const { createContributionRegistries } = await import("../src-next/core/registry/index.ts");
const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const { isImeComposing } = await import("../src-next/shared/keyboard.ts");

const { createPreferencesStore } = await import(
  "../src-next/features/preferences/preferencesStore.ts"
);
const { SETTINGS_READING_SIZES } = await import("../src-next/features/settings/types.ts");
const { DEFAULT_SETTINGS_TAB_SPECS, registerDefaultSettingsTabs } = await import(
  "../src-next/features/settings/defaultSettingsTabs.ts"
);
const { registerDefaultReaPlugin } = await import(
  "../src-next/features/rea/defaultReaPlugin.ts"
);
const { SETTINGS_ITEM_INDEX } = await import(
  "../src-next/features/settings/settingsItemIndex.ts"
);
const { searchSettings } = await import("../src-next/features/settings/settingsModel.ts");
const { AppearanceTab } = await import("../src-next/features/settings/AppearanceTab.tsx");
const { QuickSettings } = await import("../src-next/app/QuickSettings.tsx");

const { ModelStore, createMemoryModelVaultPort } = await import(
  "../src-next/features/models/modelStore.ts"
);
const {
  createModelDiscoveryPort,
  fetchRemoteModels,
  STORED_CREDENTIAL_PROBE_KEY,
} = await import("../src-next/features/models/modelDiscovery.ts");
const { saveCustomModelToGateway } = await import(
  "../src-next/features/models/modelApiSync.ts"
);
const {
  EMPTY_MODEL_FORM,
  applyDiscoveredModelToForm,
  formatModelSavedMessage,
  modelInputFromForm, modelBatchFromForm, toggleModelName,
  modelToFormState,
} = await import("../src-next/features/models/modelForm.ts");
const { ModelsSettingsView } = await import(
  "../src-next/features/models/ModelDialog.tsx"
);
const { STORED_IN_VAULT_PLACEHOLDER } = await import(
  "../src-next/features/models/types.ts"
);

afterEach(() => {
  setLocale("zh-CN", { persist: false });
});

function createRegisteredTabs() {
  const registries = createContributionRegistries();
  const disposables = [
    registerDefaultSettingsTabs(registries.settingsTabs),
    registerDefaultReaPlugin(registries),
  ];
  return {
    tabs: registries.settingsTabs.list(),
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

/** 与 app/bootstrap.ts 的 createAppearanceSettingsPort 同形；bootstrap 依赖 @/ 别名与完整宿主图，测试里不复用它。 */
function createAppearancePort(preferences) {
  return {
    snapshot: preferences.getSnapshot(),
    materialActive: false,
    onUpdate(patch) {
      preferences.update(patch);
    },
    onApplyDensity(preset) {
      preferences.setDensity(preset);
    },
    onReset() {
      preferences.reset();
    },
    onSetThemeMode(mode) {
      preferences.setThemeMode(mode);
    },
  };
}

function renderQuickSettings(preferences) {
  return mount(QuickSettings, { port: createAppearancePort(preferences), open: () => {} });
}

function renderAppearanceTab(preferences, storage) {
  const spec = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === "appearance");
  const html = render(
    h(AppearanceTab, {
      tab: { ...spec, loadComponent: async () => ({ default: AppearanceTab }) },
      storage,
      appearancePort: createAppearancePort(preferences),
    }),
  );
  return parse(html);
}

function quickFontControls(root) {
  return {
    decrease: root.querySelector('[aria-label="减小对话字号"]'),
    increase: root.querySelector('[aria-label="增大对话字号"]'),
    output: root.querySelector('[role="group"][aria-label="对话字号"] output'),
  };
}

describe("U4 设置入口去向", () => {
  test("每个已注册设置入口都有真实去向：宿主页有自定义渲染器，其余加载器不落空壳兜底", async () => {
    const rendererSource = readSource("app/customSettingsRenderers.tsx");
    const customRendererIds = new Set(
      [...rendererSource.matchAll(/^\s{4}(?:"([\w-]+)"|([\w-]+)):\s*\(\)\s*=>/gm)].map(
        (match) => match[1] ?? match[2],
      ),
    );
    assert.ok(customRendererIds.has("models"), "models 必须由宿主自定义渲染器提供");
    assert.ok(customRendererIds.has("memory"), "memory 必须由宿主自定义渲染器提供");
    assert.ok(customRendererIds.has("rea-module"), "rea-module 必须由宿主自定义渲染器提供");

    const { tabs, dispose } = createRegisteredTabs();
    try {
      assert.equal(tabs.length, 20, "默认 19 个设置页签 + REA 插件页签");
      for (const tab of tabs) {
        if (customRendererIds.has(tab.id)) continue;
        const mod = await tab.loadComponent();
        assert.notEqual(
          mod.default?.name,
          "InjectedSettingsTab",
          `设置入口 ${tab.id} 落到了空壳兜底页`,
        );
      }
      for (const id of customRendererIds) {
        if (id === "rea") continue; // 兼容旧内部 ID 的别名，不在注册页签列表内
        assert.ok(
          tabs.some((tab) => tab.id === id),
          `自定义渲染器 ${id} 没有对应的已注册设置页签`,
        );
      }
    } finally {
      dispose();
    }
  });

  test("新增模型控件进入按项搜索索引并能定位到具体锚点", () => {
    const { tabs, dispose } = createRegisteredTabs();
    try {
      const modelEntries = SETTINGS_ITEM_INDEX.models;
      for (const anchor of [
        "models:field:group",
        "models:field:upstreamModel",
        "models:field:proxy",
        "models:field:apiKeyReveal",
      ]) {
        const entry = modelEntries.find((item) => item.anchor === anchor);
        assert.ok(entry, `索引缺少 ${anchor}`);
        const hits = searchSettings(tabs, entry.label, "zh-CN");
        assert.ok(
          hits.some((hit) => hit.id === "models" && hit.anchor === anchor),
          `搜索 "${entry.label}" 未定位到 ${anchor}`,
        );
      }
    } finally {
      dispose();
    }
  });
});

describe("U4 快捷设置与完整设置一致", () => {
  test("快捷设置与外观设置读写同一偏好存储，字号边界随共享允许值变化并跨重建保留", () => {
    setLocale("zh-CN", { persist: false });
    const storage = new MemoryStorage();
    const preferences = createPreferencesStore({ storage });
    try {
      const initial = renderQuickSettings(preferences);
      const initialControls = quickFontControls(initial);
      assert.ok(initialControls.output, "快捷设置应显示字号");
      const initialSize = preferences.getSnapshot().reading.size;
      assert.equal(initialControls.output.textContent.trim(), `${initialSize} px`);

      // 与快捷设置“减小”按钮相同的语义：落到允许值列表的前一项。
      const minSize = SETTINGS_READING_SIZES[0];
      preferences.update({ size: minSize });
      const atMin = quickFontControls(renderQuickSettings(preferences));
      assert.ok(atMin.decrease.hasAttribute("disabled"), "最小字号时应禁用减小");
      assert.equal(atMin.increase.hasAttribute("disabled"), false, "最小字号时仍可增大");

      const maxSize = SETTINGS_READING_SIZES[SETTINGS_READING_SIZES.length - 1];
      preferences.update({ size: maxSize });
      const atMax = quickFontControls(renderQuickSettings(preferences));
      assert.ok(atMax.increase.hasAttribute("disabled"), "最大字号时应禁用增大");
      assert.equal(atMax.decrease.hasAttribute("disabled"), false, "最大字号时仍可减小");

      const middle = SETTINGS_READING_SIZES[3];
      preferences.update({ size: middle });
      const quickText = renderQuickSettings(preferences).textContent;
      const tabRoot = renderAppearanceTab(preferences, storage);
      assert.match(quickText, new RegExp(`${middle} px`), "快捷设置应显示最新字号");
      assert.ok(
        tabRoot.querySelectorAll("output").some((el) => el.textContent.trim() === String(middle)),
        "完整外观设置应显示同一字号",
      );

      const reopened = createPreferencesStore({ storage });
      try {
        assert.equal(reopened.getSnapshot().reading.size, middle, "字号应跨重建保留");
        assert.match(renderQuickSettings(reopened).textContent, new RegExp(`${middle} px`));
      } finally {
        reopened.dispose();
      }
    } finally {
      preferences.dispose();
    }
  });

  test("快捷设置步进取自共享允许值列表，App 向快捷设置与设置页注入同一个 appearancePort", () => {
    const quickSource = readSource("app/QuickSettings.tsx");
    assert.match(quickSource, /SETTINGS_READING_SIZES/);
    assert.doesNotMatch(quickSource, /reading\.size\s*[<>]=?\s*(14|20)/, "不得硬编码字号边界");
    assert.doesNotMatch(quickSource, /reading\.size\s*[+-]\s*1/, "不得按 1 硬步进");

    const appSource = readSource("app/App.tsx");
    assert.match(appSource, /<QuickSettings\s+port=\{appearancePort\}/);
    assert.match(appSource, /appearancePort=\{appearancePort\}/);
    assert.match(appSource, /createAppearanceSettingsPort\(kernel\.preferences/);
  });
});

describe("U4 模型字段与网关同步", () => {
  test("模型分组、上游模型、代理与上报上下文经保存重开仍保留", async () => {
    const storage = new MemoryStorage();
    const store = new ModelStore({ storage, vaultPort: createMemoryModelVaultPort() });
    try {
      await store.saveCustomModel({
        id: "demo",
        displayName: "我的 GPT",
        group: "中转站 A",
        upstreamModel: "gpt-4o-mini",
        provider: "custom",
        baseUrl: "https://api.example.com/v1",
        protocol: "openai",
        proxy: "http://127.0.0.1:7890",
        reportedContext: 128000,
      });
      const reopened = new ModelStore({ storage, vaultPort: createMemoryModelVaultPort() });
      try {
        const model = reopened.getModelById("custom:demo");
        assert.ok(model, "重开后应能读到已存模型");
        assert.equal(model.displayName, "我的 GPT");
        assert.equal(model.group, "中转站 A");
        assert.equal(model.upstreamModel, "gpt-4o-mini");
        assert.equal(model.proxy, "http://127.0.0.1:7890");
        assert.equal(model.reportedContext, 128000);
      } finally {
        reopened.dispose();
      }
    } finally {
      store.dispose();
    }
  });

  test("表单与模型定义往返不丢新字段，输入转换保留空串以表达清空", () => {
    const definition = {
      id: "custom:demo",
      provider: "custom",
      displayName: "我的 GPT",
      group: "中转站 A",
      upstreamModel: "gpt-4o-mini",
      proxy: "http://127.0.0.1:7890",
      baseUrl: "http://127.0.0.1:8787/v1",
      upstreamBase: "https://api.example.com/v1",
      protocol: "openai",
      hasSecret: true,
      reportedContext: 128000,
      managed: false,
      source: "custom",
      isLocal: false,
    };
    const form = modelToFormState(definition);
    assert.equal(form.group, "中转站 A");
    assert.equal(form.upstreamModel, "gpt-4o-mini");
    assert.equal(form.proxy, "http://127.0.0.1:7890");
    assert.equal(form.baseUrl, "https://api.example.com/v1");
    assert.equal(form.apiKey, STORED_IN_VAULT_PLACEHOLDER);

    const cleared = modelInputFromForm({ ...form, group: "", upstreamModel: "", proxy: "" });
    assert.equal(cleared.group, "");
    assert.equal(cleared.upstreamModel, "");
    assert.equal(cleared.proxy, "");
    assert.equal(cleared.apiKey, STORED_IN_VAULT_PLACEHOLDER);
  });

  // 同名模型可能分别走两个端点，选择器必须保留独立 ID，旧中文 ID 编辑不能丢失。
  test("批量加入去重、跨组不覆盖、编辑保留已有选择器", () => {
    const existing = [{id:"custom:a-b"},{id:"custom:中文"}];
    const form = {...EMPTY_MODEL_FORM, displayName:"a/b；a-b，中文; a/b", group:"一组"};
    const rows = modelBatchFromForm(form,existing);
    assert.deepEqual(rows.map(row => row.displayName),["a/b","a-b","中文"]);
    assert.equal(new Set(rows.map(row => row.id)).size,3);
    assert.ok(rows.every(row => row.id !== "a-b" && /^[ -~]+$/.test(row.id)));
    assert.equal(modelBatchFromForm({...form,editingId:"custom:中文"},existing)[0].id,"custom:中文");
    assert.equal(toggleModelName("手填, other","other"),"手填");
    assert.throws(() => modelBatchFromForm({...form,id:"a-b"},existing),/已存在/);
  });

  test("未填模型 ID 时从中文显示名生成稳定 ASCII ID", () => {
    const base = {
      ...EMPTY_MODEL_FORM,
      displayName: "Agent自定义回归",
      baseUrl: "http://127.0.0.1:3425/v1",
    };
    const first = modelInputFromForm(base);
    const second = modelInputFromForm(base);
    assert.match(first.id, /^Agent-[0-9a-f]{8}$/);
    assert.equal(first.id, second.id);
    assert.equal(/[^\x00-\x7F]/.test(first.id), false);

    const ascii = modelInputFromForm({
      ...EMPTY_MODEL_FORM,
      displayName: "DeepSeek V4",
      baseUrl: "https://api.example.com/v1",
    });
    assert.equal(ascii.id, "DeepSeek-V4");
  });

  test("网关保存 payload 携带分组/上游模型/代理，并能显式发送空串清空", async () => {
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
          id: "demo",
          displayName: "我的 GPT",
          group: "中转站 A",
          upstreamModel: "gpt-4o-mini",
          provider: "custom",
          baseUrl: "https://api.example.com/v1",
          protocol: "openai",
          proxy: "http://127.0.0.1:7890",
          reportedContext: 128000,
        },
      });
      assert.equal(payloads.length, 1);
      assert.equal(payloads[0].group, "中转站 A");
      assert.equal(payloads[0].upstreamModel, "gpt-4o-mini");
      assert.equal(payloads[0].proxy, "http://127.0.0.1:7890");

      await saveCustomModelToGateway({
        client,
        store,
        input: {
          id: "custom:demo",
          displayName: "我的 GPT",
          group: "",
          upstreamModel: "",
          provider: "custom",
          baseUrl: "https://api.example.com/v1",
          protocol: "openai",
          proxy: "",
          reportedContext: 128000,
        },
      });
      assert.equal(payloads.length, 2);
      assert.ok("proxy" in payloads[1], "清空代理时必须显式发送 proxy 字段");
      assert.equal(payloads[1].proxy, "");
      assert.equal(payloads[1].upstreamModel, "");
      assert.equal(payloads[1].group, "");

      const cleared = store.getModelById("custom:demo");
      assert.equal(cleared.proxy, undefined);
      assert.equal(cleared.upstreamModel, undefined);
      assert.equal(cleared.group, undefined);
    } finally {
      store.dispose();
    }
  });
});

describe("U4 已存密钥发现", () => {
  // relay-fetch 只接受 HTTPS，回环 HTTP 需要走专用模型列表入口。
  test("本机 HTTP 空密钥能直接拉取模型，不能发送占位密钥", async () => {
    const baseUrl="http://127.0.0.1:3425/v1";
    const result=await fetchRemoteModels({baseUrl,apiKey:""},{
      async relayFetchModels(){throw new Error("HTTP 不走 HTTPS 中继");},
      async listModelsViaGateway(headers){
        assert.equal(headers.byoBase,baseUrl);
        assert.equal(headers.byoKey,undefined);
        return {data:[{id:"provider/model"}]};
      }
    });
    assert.deepEqual(result.models.map(m=>m.id),["provider/model"]);
  });

  test("已存密钥走网关 /v1/models 并只发送占位符，不泄露明文", async () => {
    const received = [];
    const gateway = {
      async listOpenAiModels(headers, signal) {
        received.push({ headers, signal });
        return {
          object: "list",
          data: [
            { id: "gpt-4o-mini", context_window: 128000 },
            { id: "gpt-4.1" },
          ],
        };
      },
    };
    const port = createModelDiscoveryPort({ gateway });
    const result = await fetchRemoteModels(
      {
        baseUrl: "https://api.example.com/v1",
        useStoredCredential: true,
        proxy: "http://127.0.0.1:7890",
        provider: "custom",
        protocol: "openai",
      },
      port,
    );
    assert.equal(result.error, undefined);
    assert.equal(received.length, 1);
    const { headers } = received[0];
    assert.equal(headers.byoKey, STORED_CREDENTIAL_PROBE_KEY);
    assert.equal(headers.byoKey, "****");
    assert.equal(headers.byoBase, "https://api.example.com/v1");
    assert.equal(headers.byoProxy, "http://127.0.0.1:7890");
    assert.equal(headers.byoProto, "openai");
    assert.equal(headers.authorization, undefined);
    assert.equal(JSON.stringify(headers).includes(STORED_IN_VAULT_PLACEHOLDER), false);
    assert.deepEqual(
      result.models.map((model) => model.id),
      ["gpt-4o-mini", "gpt-4.1"],
    );
    assert.equal(result.models[0].reportedContext, 128000);
    assert.equal(result.contexts["gpt-4o-mini"], 128000);
  });

  test("缺端口、401/403 与网络错误都返回诚实错误", async () => {
    const missing = await fetchRemoteModels(
      { baseUrl: "https://api.example.com/v1", useStoredCredential: true },
      {},
    );
    assert.equal(missing.models.length, 0);
    assert.match(missing.error, /listModelsViaGateway/);

    for (const status of [401, 403]) {
      const port = {
        async listModelsViaGateway() {
          throw new GatewayHttpError({
            status,
            statusText: "ERR",
            body: JSON.stringify({ error: "bad key" }),
            url: "http://127.0.0.1:8787/v1/models",
          });
        },
      };
      const result = await fetchRemoteModels(
        { baseUrl: "https://api.example.com/v1", useStoredCredential: true },
        port,
      );
      assert.equal(result.authStatus, status);
      assert.match(result.error, status === 401 ? /HTTP 401/ : /HTTP 403/);
      assert.match(result.error, /bad key/);
    }

    const offline = await fetchRemoteModels(
      { baseUrl: "https://api.example.com/v1", useStoredCredential: true },
      {
        async listModelsViaGateway() {
          throw new Error("connect ECONNREFUSED");
        },
      },
    );
    assert.match(offline.error, /ECONNREFUSED/);
  });
});

describe("U4 模型交互安全", () => {
  test("发现结果填入表单时清空继承的已存密钥状态，远端锁定上游模型、本机不写前缀 ID", () => {
    const stale = {
      ...EMPTY_MODEL_FORM,
      editingId: "custom:old",
      displayName: "旧模型",
      apiKey: STORED_IN_VAULT_PLACEHOLDER,
      hasStoredSecret: true,
      clearSecret: true,
      upstreamModel: "old-upstream",
    };
    const remote = applyDiscoveredModelToForm(stale, {
      id: "gpt-4o-mini",
      displayName: "gpt-4o-mini",
      provider: "custom",
      baseUrl: "https://api.example.com/v1",
      protocol: "openai",
      reportedContext: 128000,
      isLocal: false,
      source: "custom",
    });
    assert.equal(remote.editingId, null);
    assert.equal(remote.hasStoredSecret, false);
    assert.equal(remote.clearSecret, false);
    assert.equal(remote.apiKey, "");
    assert.equal(remote.upstreamModel, "gpt-4o-mini");

    const local = applyDiscoveredModelToForm(stale, {
      id: "custom:local-llama3",
      displayName: "llama3",
      provider: "ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      protocol: "openai",
      isLocal: true,
      source: "local",
    });
    assert.equal(local.upstreamModel, "");
    assert.equal(local.hasStoredSecret, false);
  });

  test("保存成功文案按是否真的有密钥区分，不伪造凭据库写入", () => {
    const withSecret = formatModelSavedMessage({ displayName: "A", hasSecret: true }, false);
    assert.match(withSecret, /0600 凭据库/);
    const noSecret = formatModelSavedMessage({ displayName: "A", hasSecret: false }, false);
    assert.equal(noSecret.includes("凭据库"), false);
    assert.equal(noSecret.includes("密钥已"), false);
    const cleared = formatModelSavedMessage({ displayName: "A", hasSecret: false }, true);
    assert.match(cleared, /已清空密钥/);
  });

  test("错误状态用 role=alert 呈现", () => {
    const store = new ModelStore({
      storage: new MemoryStorage(),
      vaultPort: createMemoryModelVaultPort(),
    });
    try {
      store.setSyncError("网关离线测试错误", "offline");
      const root = mount(ModelsSettingsView, { store, defaultTab: "registry" });
      const alert = root.querySelector('[role="alert"]');
      assert.ok(alert, "模型错误应使用 role=alert");
      assert.match(alert.textContent, /网关离线测试错误/);
    } finally {
      store.dispose();
    }

    // 删除确认和取消由 next-component-lifecycle 在实际弹窗点击验证。
  });
});

describe("U4 IME 保护统一", () => {
  test("isImeComposing 覆盖 isComposing、nativeEvent 与 keyCode 229", () => {
    assert.equal(isImeComposing({ isComposing: true }), true);
    assert.equal(isImeComposing({ nativeEvent: { isComposing: true } }), true);
    assert.equal(isImeComposing({ keyCode: 229 }), true);
    assert.equal(isImeComposing({ nativeEvent: { keyCode: 229 } }), true);
    assert.equal(isImeComposing({ isComposing: false, keyCode: 13 }), false);
    assert.equal(isImeComposing(null), false);
  });

  test("设置页、控件、快捷键与命令面板不再直接判断组合态", () => {
    for (const rel of [
      "features/settings/SettingsPage.tsx",
      "features/settings/SettingsSections.tsx",
      "features/settings/ShortcutsTab.tsx",
      "app/WorkbenchActions.tsx",
    ]) {
      const source = readSource(rel);
      assert.match(source, /isImeComposing/, `${rel} 应使用统一 IME 保护`);
      assert.doesNotMatch(source, /\.isComposing\b/, `${rel} 仍直接读取 isComposing`);
      assert.doesNotMatch(source, /keyCode\s*===\s*229/, `${rel} 仍硬编码 keyCode 229`);
    }
  });
});

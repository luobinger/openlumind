// 自定义模型弹窗与模型快捷菜单 1:1 复刻守卫。
// 防的真实缺陷：
// 1) 商业入口「官方订阅」回归（新 App 非商业化，产品拍板明确移除）。
// 2) 模型选择下拉直接跳完整弹窗或漏掉底部「自定义模型」入口，或选中态退回青绿色描边。
// 3) 模型弹窗协议卡丢失真实品牌 logo / 选中勾，或四页导航丢失第二行状态摘要。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, "..");
const readSrc = (rel) => readFileSync(join(APP_ROOT, "src-next", rel), "utf8");
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const { ModelStore, createMemoryModelVaultPort } = await import("../src-next/features/models/modelStore.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const { ModelsSettingsView } = await import("../src-next/features/models/ModelDialog.tsx");
const { ModelQuickMenu } = await import("../src-next/features/models/ModelQuickMenu.tsx");

function makeStore() {
  const store = new ModelStore({
    storage: new MemoryStorage(),
    vaultPort: createMemoryModelVaultPort(),
    initialModels: [
      {
        id: "custom:deepseek-chat",
        provider: "custom",
        displayName: "deepseek-chat",
        group: "深度求索",
        baseUrl: "https://api.deepseek.com/v1",
        upstreamBase: "https://api.deepseek.com/v1",
        protocol: "openai",
        hasSecret: true,
        managed: false,
        source: "custom",
        isLocal: false,
        reportedContext: 128000,
      },
    ],
  });
  return store;
}

test("自定义模型弹窗无官方订阅/会员商业入口，包含第五版四页双行导航与工具按钮", () => {
  setLocale("zh-CN", { persist: false });
  const store = makeStore();
  try {
    const html = renderToStaticMarkup(h(ModelsSettingsView, { store, defaultTab: "editor" }));
    const dom = parse(html);
    assert.equal(html.includes("官方订阅"), false, "非商业化 App 不得出现官方订阅入口");
    assert.doesNotMatch(html, /会员|充值|余额|套餐|Ultra|billing|subscription/i);

    const tools = dom.querySelector(".cm-form-tools");
    assert.ok(tools, "表单页顶栏必须有右侧工具组");
    assert.match(tools.textContent, /我的中转/);
    assert.match(tools.textContent, /网关配置/);
    assert.equal(tools.textContent.includes("官方订阅"), false);

    const navButtons = dom.querySelectorAll(".cm-nav button.cm-nav__i");
    assert.equal(navButtons.length, 4, "左栏必须是四页导航");
    assert.deepEqual(
      navButtons.map((b) => b.querySelector(".cm-nav__name")?.textContent.trim()),
      ["接口", "发送方式", "模型", "价格与上下文"],
    );
    for (const btn of navButtons) {
      assert.ok(btn.querySelector(".cm-nav__d")?.textContent.trim(), "每个导航项必须有第二行状态摘要");
    }
    // 默认接口页：协议卡三张 + 真实品牌 SVG + 选中勾角标 + 本机预设
    const cards = dom.querySelectorAll('section[data-pane="api"] .cm-choices .cm-choice__card');
    assert.equal(cards.length, 3, "接口页三张协议卡");
    for (const card of cards) {
      assert.ok(card.querySelector(".cm-choice__mk svg"), "协议卡必须有品牌 SVG 图标");
      assert.ok(card.querySelector(".cm-choice__ck"), "协议卡必须有选中勾角标");
      assert.ok(card.querySelector(".cm-choice__t")?.textContent.trim(), "协议卡必须有名称");
      assert.ok(card.querySelector(".cm-choice__d")?.textContent.trim(), "协议卡必须有说明");
    }
    const presets = dom.querySelectorAll(".cm-presets button").map((b) => b.textContent.trim());
    assert.deepEqual(presets, ["Ollama", "LM Studio", "vLLM", "llama.cpp"]);
    // 底栏摘要与主按钮
    const actions = dom.querySelector("form.cm-form > .cm-actions");
    assert.ok(actions, "底栏必须在 form 直接子级（grid-column:1/-1 横跨两栏）");
    assert.match(actions.querySelector(".cm-sum").textContent, /从这台电脑连接/);
    assert.ok(actions.querySelector("button.cm-save"));
  } finally {
    store.dispose();
  }
});

test("模型选择菜单 ModelQuickMenu 挂载时渲染分组、上下文与自定义模型入口（关闭时不挂载）", async () => {
  setLocale("zh-CN", { persist: false });
  const store = makeStore();
  try {
    const closed = parse(renderToStaticMarkup(h(ModelQuickMenu, {
      open: false,
      onOpenChange: () => {},
      store,
      onOpenCustomModels: () => {},
    })));
    assert.equal(closed.toString(), "");

    const { ModelQuickMenuList } = await import("../src-next/features/models/ModelQuickMenu.tsx");
    const openHtml = renderToStaticMarkup(h(ModelQuickMenuList, {
      store,
      onOpenCustomModels: () => {},
      onClose: () => {},
      trigger: null,
    }));
    assert.ok(openHtml.includes('role="listbox"'), "打开时渲染可用模型 listbox");
    assert.ok(openHtml.includes("deepseek-chat"), "渲染已注册模型名");
    const menuDom = parse(openHtml);
    const bottomButtons = menuDom.querySelectorAll(".wb-model-options > button");
    assert.equal(bottomButtons.length, 1, "listbox 外底部必须有一个固定入口按钮");
    assert.equal(bottomButtons[0].textContent.trim(), "自定义模型", "底部固定自定义模型入口按钮文本");
    const source = stripComments(readSrc("features/models/ModelQuickMenu.tsx"));
    assert.match(source, /onOpenChange\(false\);\s*onOpenCustomModels\(\);/, "点自定义模型须先关菜单再开自定义弹窗");
    assert.doesNotMatch(openHtml, /官方订阅/);
  } finally {
    store.dispose();
  }
});

test("复刻样式使用中性选中描边与暗色白底黑字主按钮，不写死青绿主色", () => {
  const css = readSrc("features/models/modelParity.css");
  const compact = css.replace(/\s+/g, " ");
  assert.match(compact, /--cm-send-bg: #f2f2f4;/, "暗色主按钮为原版 #f2f2f4");
  assert.match(compact, /\.cm-choices input:checked \+ \.cm-choice__card \{ border-color: var\(--ol-ink/, "协议选中态为中性描边");
  assert.equal(/background:\s*#0ac8a1\b/i.test(compact), false, "不得把青绿 #0ac8a1 用作弹窗背景");
});

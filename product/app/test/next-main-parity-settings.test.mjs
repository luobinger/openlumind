// 1:1 复刻 main 非商业设置页的守卫：
// 钉住「无商业入口、四分组静态标签、悬浮卡片、默认展开平铺行」的连接关系。
// 若回退到旧版带折叠 chevron 的全屏面板、出现用量/账单/广告/订阅入口，或默认收起分组，必须变红。
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

register();
globalThis.React = React;

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { createContributionRegistries } = await import("../src-next/core/registry/index.ts");
const { DEFAULT_SETTINGS_TAB_SPECS, registerDefaultSettingsTabs, getSettingsTabVisualSpec } =
  await import("../src-next/features/settings/defaultSettingsTabs.ts");
const { SettingsPage } = await import("../src-next/features/settings/SettingsPage.tsx");
const { GeneralTab } = await import("../src-next/features/settings/GeneralTab.tsx");
const { shouldDefaultCollapseSettingsGroup, filterSettingsTabs } =
  await import("../src-next/features/settings/settingsModel.ts");

const COMMERCIAL_LABELS = ["用量", "账单", "广告模式", "广告", "会员", "官方订阅", "套餐", "充值"];

function renderPage(initialTabId = "general") {
  const registries = createContributionRegistries();
  registerDefaultSettingsTabs(registries.settingsTabs);
  return renderToStaticMarkup(
    h(SettingsPage, {
      registry: registries.settingsTabs,
      initialTabId,
      storage: new MemoryStorage(),
      onClose: () => {},
    }),
  );
}

describe("1:1 原版设置页复刻守卫（非商业版）", () => {
  test("左侧导航只包含非商业四分组，绝不出现用量、账单、广告、会员或订阅入口", () => {
    const html = renderPage();
    const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
    for (const bad of COMMERCIAL_LABELS) {
      assert.ok(!nav.includes(bad), `左侧导航不得出现商业项：${bad}`);
    }
    const groupLabels = [...nav.matchAll(/data-ol-nav-group-label="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(groupLabels, ["设置", "AI", "扩展", "高级"]);

    // 原版四组非商业主项按顺序齐全，且按钮 title/aria-label 是纯标题
    for (const label of ["常规", "外观", "编辑器", "快捷键", "智能体", "隐私与安全", "操作电脑", "个性化", "智能路由", "模型管理", "插件", "MCP", "技能", "Office", "实验功能", "关于"]) {
      assert.ok(nav.includes(`title="${label}"`), `左栏缺少纯标题按钮：${label}`);
    }
    assert.ok(!nav.includes("<svg") || !nav.includes("ol-nav-group__chev"), "分组标题不得渲染折叠 chevron");
    assert.ok(!nav.includes('data-ol-nav-collapsible="1"'), "分组标题必须是静态文本，不能是可点击折叠按钮");
  });

  test("左栏分组在筛选与展开判定上均默认展开，不隐藏非激活页签", () => {
    const result = filterSettingsTabs(DEFAULT_SETTINGS_TAB_SPECS, "");
    assert.deepEqual(result.groups.map(g => g.group), ["设置", "AI", "扩展", "高级"]);
    assert.equal(shouldDefaultCollapseSettingsGroup("团队", 2), false);
    assert.equal(shouldDefaultCollapseSettingsGroup("留下来的工作树", 5), false);
  });

  test("设置弹窗是带遮罩的悬浮卡片结构，关闭按钮为右上角纯 ×，搜索框在左栏顶部", () => {
    const html = renderPage();
    assert.ok(html.includes("ol-settings-v2"));
    assert.ok(html.includes('data-testid="settings-back-btn"'));
    assert.match(html, /aria-label="关闭(设置)?"/, "关闭按钮无障碍标签为原版中文「关闭」");
    assert.ok(html.includes('placeholder="搜索设置"'));
    assert.ok(html.indexOf("ol-settings-v2__close") < html.indexOf("feature-panel__main"), "关闭按钮独立于主布局顶部");

    const css = readFileSync(join(APP_ROOT, "src-next/features/settings/mainParitySettings.css"), "utf8");
    assert.match(css, /padding:\s*44px 35px 44px/);
    assert.match(css, /grid-template-columns:\s*200px minmax\(0, 1fr\)/);
    assert.match(css, /max-width:\s*761px/);
    assert.ok(css.includes('button[role="switch"][data-state="checked"]'), "必须有原版白色开关轨道覆盖");
  });

  test("常规页标题/说明/分组对齐原版，行标签与搜索索引双向一致", () => {
    const html = renderToStaticMarkup(h(GeneralTab, { storage: new MemoryStorage() }));
    assert.ok(html.includes("语言、地区、对话时间线、智能体团队，以及恢复默认设置。"));
    const spec = getSettingsTabVisualSpec("general");
    assert.equal(spec.title, "常规");
    assert.equal(spec.description, "语言、地区、对话时间线、智能体团队，以及恢复默认设置。");
    assert.ok(html.includes('data-settings-row-label="软件语言"'));
    assert.ok(html.includes('data-settings-row-label="国家/地区"'));
  });
});

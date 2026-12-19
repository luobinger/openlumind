import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SETTINGS_DIR = join(APP_ROOT, "src-next", "features", "settings");

const {
  LEGACY_STORAGE_KEYS,
  MemoryStorage,
  SETTINGS_GROUPS_KEY,
  SETTINGS_NAV_COLLAPSED_KEY,
} = await import("../src-next/core/storage/index.ts");

const { createContributionRegistries } = await import(
  "../src-next/core/registry/index.ts"
);

const {
  DEFAULT_COLLAPSED_GROUP_TITLES,
  SETTINGS_RAIL_COLLAPSED_KEY,
  filterSettingsTabs,
  makeSettingsGroupKey,
  readSettingsGroupsState,
  readSettingsNavCollapsedState,
  readSettingsRailCollapsed,
  resolveNavGroupCollapsed,
  resolveSettingsTabId,
  searchSettings,
  SETTINGS_TAB_ALIASES,
  SETTINGS_SEARCH_INDEX,
  setSettingsGroupCollapsedState,
  setSettingsNavGroupCollapsedState,
  setSettingsRailCollapsed,
} = await import("../src-next/features/settings/settingsModel.ts");

const {
  DEFAULT_SETTINGS_TAB_SPECS,
  registerDefaultSettingsTabs,
} = await import("../src-next/features/settings/defaultSettingsTabs.ts");

function collectSettingsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSettingsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

describe("SettingsPage Pure Logic & Registry (Phase 1-D)", () => {
  test("filterSettingsTabs: 空搜索保持原分组，清空搜索后恢复用户折叠态", () => {
    const empty = filterSettingsTabs(DEFAULT_SETTINGS_TAB_SPECS, "   ");
    assert.equal(empty.isSearching, false);
    assert.equal(empty.query, "");
    assert.equal(empty.matchedTabs.length, DEFAULT_SETTINGS_TAB_SPECS.length);
    assert.deepEqual(empty.autoExpandedGroups, []);
    assert.deepEqual(
      empty.groups.map((g) => g.group),
      ["设置", "AI", "扩展", "高级"],
    );

    // 用户原本折叠了 "AI"
    const savedNav = { AI: true };
    assert.equal(
      resolveNavGroupCollapsed({
        group: "AI",
        savedNavState: savedNav,
        isSearching: false,
        autoExpandedGroups: empty.autoExpandedGroups,
        activeTabGroup: "设置",
      }),
      true,
    );

    // 搜索命中 "AI" 时自动展开，但不修改 savedNav
    const hit = filterSettingsTabs(DEFAULT_SETTINGS_TAB_SPECS, "凭据库");
    assert.equal(hit.isSearching, true);
    assert.deepEqual(
      hit.matchedTabs.map((t) => t.id),
      ["models"],
    );
    assert.deepEqual(hit.autoExpandedGroups, ["AI"]);
    assert.equal(
      resolveNavGroupCollapsed({
        group: "AI",
        savedNavState: savedNav,
        isSearching: hit.isSearching,
        autoExpandedGroups: hit.autoExpandedGroups,
        activeTabGroup: "设置",
      }),
      false,
    );
    assert.equal(savedNav.AI, true);
  });

  test("filterSettingsTabs: 支持中英文不区分大小写匹配及无匹配兜底", () => {
    const enMatch = filterSettingsTabs(DEFAULT_SETTINGS_TAB_SPECS, "TYPOGRAPHY");
    assert.deepEqual(
      enMatch.matchedTabs.map((t) => t.id),
      ["appearance"],
    );

    const ssrfMatch = filterSettingsTabs(DEFAULT_SETTINGS_TAB_SPECS, "ssrf");
    assert.deepEqual(
      ssrfMatch.matchedTabs.map((t) => t.id),
      ["security"],
    );

    const multiToken = filterSettingsTabs(DEFAULT_SETTINGS_TAB_SPECS, "8787 gateway");
    assert.deepEqual(
      multiToken.matchedTabs.map((t) => t.id),
      ["models"],
    );

    const none = filterSettingsTabs(DEFAULT_SETTINGS_TAB_SPECS, "nonexistent-xyz-999");
    assert.equal(none.isSearching, true);
    assert.deepEqual(none.matchedTabs, []);
    assert.deepEqual(none.groups, []);
    assert.deepEqual(none.autoExpandedGroups, []);
  });

  test("ol_settings_groups_v1 与 ol_settings_nav_collapsed_v1 兼容读写与损坏数据兜底", () => {
    assert.equal(SETTINGS_GROUPS_KEY, "ol_settings_groups_v1");
    assert.equal(SETTINGS_NAV_COLLAPSED_KEY, "ol_settings_nav_collapsed_v1");
    assert.equal(LEGACY_STORAGE_KEYS.settingsGroups, "ol_settings_groups_v1");
    assert.equal(
      LEGACY_STORAGE_KEYS.settingsNavCollapsed,
      "ol_settings_nav_collapsed_v1",
    );

    const storage = new MemoryStorage({
      [SETTINGS_GROUPS_KEY]: "{broken-json",
      [SETTINGS_NAV_COLLAPSED_KEY]: JSON.stringify(["not-an-object"]),
    });

    assert.deepEqual(readSettingsGroupsState(storage), {});
    assert.deepEqual(readSettingsNavCollapsedState(storage), {});

    const groupKey = makeSettingsGroupKey("appearance", "高级排版");
    setSettingsGroupCollapsedState(groupKey, true, storage);
    assert.deepEqual(readSettingsGroupsState(storage), {
      "appearance::高级排版": true,
    });

    setSettingsNavGroupCollapsedState("AI", true, storage);
    assert.deepEqual(readSettingsNavCollapsedState(storage), {
      AI: true,
    });

    // 混合非布尔脏数据时仅保留合法布尔条目
    storage.setItem(
      SETTINGS_NAV_COLLAPSED_KEY,
      JSON.stringify({ AI: true, badStr: "1", badNum: 0 }),
    );
    assert.deepEqual(readSettingsNavCollapsedState(storage), {
      AI: true,
    });

    // 左栏窄条折叠态持久化
    assert.equal(readSettingsRailCollapsed(storage), false);
    setSettingsRailCollapsed(true, storage);
    assert.equal(readSettingsRailCollapsed(storage), true);
    assert.equal(
      readSettingsNavCollapsedState(storage)[SETTINGS_RAIL_COLLAPSED_KEY],
      true,
    );
    assert.ok(DEFAULT_COLLAPSED_GROUP_TITLES.has("密钥库"));
  });

  test("registerDefaultSettingsTabs: 注册全部默认页签、按 order 有序、支持热卸载", () => {
    const registries = createContributionRegistries();
    const disposable = registerDefaultSettingsTabs(registries.settingsTabs);

    const list = registries.settingsTabs.list();
    assert.deepEqual(
      list.map((t) => t.id),
      [
        "general",
        "appearance",
        "editor",
        "shortcuts",
        "agent",
        "security",
        "computer",
        "memory",
        "routing",
        "models",
        "extensions",
        "mcp",
        "skills",
        "office",
        "labs",
        "about",
        "ssh",
        "proxy",
        "diagnostics",
      ],
    );
    for (let i = 1; i < list.length; i += 1) {
      assert.ok((list[i - 1].order ?? 0) <= (list[i].order ?? 0));
    }

    // 重复调用幂等跳过已注册 ID
    const second = registerDefaultSettingsTabs(registries.settingsTabs);
    assert.equal(registries.settingsTabs.size, 19);

    // 热卸载清空默认页签
    disposable.dispose();
    second.dispose();
    assert.equal(registries.settingsTabs.size, 0);
  });

  test("旧深链接别名稳定映射到规范 ID，且不新增重复页签", () => {
    assert.equal(resolveSettingsTabId("settings"), "general");
    assert.equal(resolveSettingsTabId("layout"), "appearance");
    assert.equal(resolveSettingsTabId("reading"), "appearance");
    assert.equal(resolveSettingsTabId("privacy"), "security");
    assert.equal(resolveSettingsTabId("personalization"), "memory");
    assert.equal(resolveSettingsTabId("plugins"), "extensions");
    assert.equal(resolveSettingsTabId("experiments"), "labs");
    assert.equal(resolveSettingsTabId("rea"), "rea-module");
    assert.equal(resolveSettingsTabId("not-a-tab"), "not-a-tab");
    assert.equal(SETTINGS_TAB_ALIASES.privacy, "security");

    const ids = new Set(DEFAULT_SETTINGS_TAB_SPECS.map((tab) => tab.id));
    for (const alias of Object.keys(SETTINGS_TAB_ALIASES)) {
      assert.equal(ids.has(alias), false, `alias ${alias} 不应注册成重复导航页`);
    }
  });

  test("searchSettings: 条目级命中带页名与分组，整页命中标注整页", () => {
    assert.deepEqual(searchSettings(DEFAULT_SETTINGS_TAB_SPECS, ""), []);
    assert.deepEqual(searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "nonexistent-xyz-999"), []);

    const sizeHits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "字号");
    assert.deepEqual(
      sizeHits.map((hit) => [hit.id, hit.label, hit.where, hit.section ?? null]),
      [
        ["appearance", "正文字号", "外观 · 正文阅读", "正文阅读"],
        ["editor", "编辑器字号", "编辑器 · 字体", "字体"],
        ["editor", "终端字号", "编辑器 · 终端", "终端"],
      ],
    );

    // 整页命中排在最前，且说明文字里的关键词也能命中条目（原版搜索按标签 + 说明 + 分组检索）。
    const modelHits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "模型");
    // 每个命中必须唯一（重复 key 会让 React 复用旧节点并把上一次查询的结果串台）。
    const modelKeys = modelHits.map((hit) => [hit.id, hit.section, hit.label].join("|"));
    assert.equal(new Set(modelKeys).size, modelKeys.length, "搜索命中不应重复");
    assert.deepEqual(modelHits[0], {
      id: "models",
      label: "模型管理",
      where: "整页",
    });
    assert.ok(
      modelHits.some((hit) => hit.label === "存着的密钥" && hit.where === "隐私与安全 · 密钥库"),
      "说明里提到模型的条目应被检索到",
    );
    assert.ok(
      modelHits.some((hit) => hit.label === "AI 自动翻译中文标识符" && hit.section === "自动处理"),
    );

    const keyHits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "密钥");
    assert.ok(keyHits.some((hit) => hit.label === "存着的密钥" && hit.section === "密钥库"));
    assert.ok(keyHits.some((hit) => hit.label === "保护公司资料" && hit.section === "公司资料保护"));

    // 自定义整页（无静态行表）依赖标题 / 描述 / 关键词命中，且 where 固定为整页。
    for (const [query, id] of [
      ["SSH", "ssh"],
      ["代理抓包", "proxy"],
      ["系统诊断", "diagnostics"],
      ["实验", "labs"],
      ["外观", "appearance"],
    ]) {
      const hits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, query);
      assert.ok(
        hits.some((hit) => hit.id === id && hit.where === "整页"),
        `${query} 应命中 ${id} 的整页入口，实际: ${hits.map((h) => h.id + ":" + h.label).join(",")}`,
      );
      const keys = hits.map((hit) => [hit.id, hit.section, hit.label].join("|"));
      assert.equal(new Set(keys).size, keys.length, `${query} 的搜索命中不应重复`);
    }
    assert.deepEqual(searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "声音"), []);

    // 未接入的缺口条目同样可搜索（避免对照原版后丢掉可发现性）。
    const gapHit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "按难度分流");
    assert.ok(gapHit.some((hit) => hit.id === "routing" && hit.label === "规则式模型切换"));
  });

  test("SETTINGS_SEARCH_INDEX: 每个索引页签都已注册且分组标题与页面源码一致", () => {
    const ids = new Set(DEFAULT_SETTINGS_TAB_SPECS.map((tab) => tab.id));
    const tabFiles = {
      general: "GeneralTab.tsx",
      appearance: "AppearanceTab.tsx",
      editor: "EditorTab.tsx",
      agent: "AgentTab.tsx",
      security: "SecurityTab.tsx",
      computer: "ComputerTab.tsx",
      routing: "RoutingTab.tsx",
      office: "OfficeTab.tsx",
      labs: "LabsTab.tsx",
      about: "AboutTab.tsx",
    };
    for (const id of Object.keys(SETTINGS_SEARCH_INDEX)) {
      assert.ok(ids.has(id), `索引页签 ${id} 必须在默认页签注册表中`);
    }
    for (const [id, entries] of Object.entries(SETTINGS_SEARCH_INDEX)) {
      const file = join(SETTINGS_DIR, tabFiles[id]);
      const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
      for (const entry of entries) {
        // 每个条目自身必须可被搜索命中（防止标签有重复但被其它页签吞掉）。
        const hits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, entry.label);
        assert.ok(
          hits.some((hit) => hit.id === id && hit.label === entry.label),
          `搜索 "${entry.label}" 应命中 ${id} 的条目`,
        );
        // 分组标题必须真实存在于页面源码（通用设置走 i18n key，其它页仍是字面量）；
        // 实际渲染分组/行的双向校验见 settings-search-next.test.mjs 的 SSR 测试。
        if (entry.section) {
          const expectedToken = entry.sectionKey
            ? `"${entry.sectionKey}"`
            : `"${entry.section}"`;
          assert.ok(
            source.includes(expectedToken),
            `${id} 页面源码缺少索引分组标题 ${expectedToken}（索引与渲染漂移）`,
          );
        }
      }
    }
  });

  test("静态与元数据守卫: 0 Mr. Day One、0 #1a73e8、AboutTab 动态版本、0 跨 feature 导入", () => {
    const files = collectSettingsFiles(SETTINGS_DIR);
    assert.ok(files.length >= 6, `expected >= 6 files in features/settings, got ${files.length}`);

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      assert.equal(
        /Mr\.?\s*Day\s*One/i.test(content),
        false,
        `${file} must not mention Mr. Day One`,
      );
      assert.equal(
        /#1a73e8/i.test(content),
        false,
        `${file} must not contain #1a73e8`,
      );
      if (file.endsWith(".tsx")) {
        const hexMatches = content.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
        assert.deepEqual(
          hexMatches,
          [],
          `${file} must not contain hardcoded hex colors: ${hexMatches.join(", ")}`,
        );
      }
      assert.equal(
        /@tauri-apps\//.test(content),
        false,
        `${file} must not import @tauri-apps/* directly`,
      );
      assert.equal(
        /from\s+["'][^"']*features\/(?!settings)/.test(content) ||
          /from\s+["']\.\.\/(preferences|sidebar|workbench)\b/.test(content),
        false,
        `${file} must not cross-import another feature`,
      );
    }

    const aboutSource = readFileSync(join(SETTINGS_DIR, "AboutTab.tsx"), "utf8");
    assert.match(aboutSource, /appMetadata\?\.version/);
    assert.equal(
      /["'`]v?\d+\.\d+\.\d+["'`]/.test(aboutSource),
      false,
      "AboutTab.tsx must not hardcode a semantic version literal",
    );
  });
});

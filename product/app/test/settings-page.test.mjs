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
      ["appearance", "general", "models", "memory", "security", "extensions", "shortcuts", "ssh", "proxy", "diagnostics", "about"],
    );
    for (let i = 1; i < list.length; i += 1) {
      assert.ok((list[i - 1].order ?? 0) <= (list[i].order ?? 0));
    }

    // 重复调用幂等跳过已注册 ID
    const second = registerDefaultSettingsTabs(registries.settingsTabs);
    assert.equal(registries.settingsTabs.size, 11);

    // 热卸载清空默认页签
    disposable.dispose();
    second.dispose();
    assert.equal(registries.settingsTabs.size, 0);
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

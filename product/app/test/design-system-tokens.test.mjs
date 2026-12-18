import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SRC_NEXT = join(APP_ROOT, "src-next");
const STYLES_DIR = join(SRC_NEXT, "styles");
const WORKBENCH_DIR = join(STYLES_DIR, "workbench");
const SHARED_UI_DIR = join(SRC_NEXT, "shared", "ui");
const SHARED_ICONS_DIR = join(SRC_NEXT, "shared", "icons");
const RELEASE_ICONS3D_DIR = resolve(APP_ROOT, "..", "release", "frontend", "ui", "icons3d");

function collectFiles(dir, extFilter) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, extFilter));
    } else if (entry.isFile() && extFilter(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

describe("OpenLumind V3 Design System & Tokens (Phase 1-B)", () => {
  it("src-next/styles/ 全目录严禁出现任何 #1a73e8 硬编码", () => {
    const cssFiles = collectFiles(STYLES_DIR, (name) => name.endsWith(".css"));
    assert.ok(cssFiles.length >= 11, `expected >= 11 CSS files, got ${cssFiles.length}`);
    for (const file of cssFiles) {
      const content = readFileSync(file, "utf8");
      assert.equal(
        /#1a73e8/i.test(content),
        false,
        `${file} must not contain hardcoded #1a73e8`,
      );
    }
  });

  it("tokens.css 严格锚定青绿主操作色与暖橘辅助色明暗契约", () => {
    const tokens = readFileSync(join(STYLES_DIR, "tokens.css"), "utf8");
    assert.match(tokens, /:root\s*\{[\s\S]*--accent:\s*#0ac8a1;/);
    assert.match(tokens, /:root\s*\{[\s\S]*--accent-solid:\s*#007460;/);
    assert.match(tokens, /:root\s*\{[\s\S]*--accent-2:\s*#d97757;/);
    assert.match(
      tokens,
      /:root\[data-theme="dark"\][\s\S]*--accent-solid:\s*#0ac8a1;/,
    );
  });

  it("styles/index.css 按确定顺序加载 tailwindcss、tokens.css 与全部 9 个 workbench/*.css", () => {
    const indexCss = readFileSync(join(STYLES_DIR, "index.css"), "utf8");
    assert.match(indexCss, /@import\s+["']tailwindcss["'];/);
    assert.match(indexCss, /@import\s+["']\.\/tokens\.css["'];/);
    const expectedModules = [
      "palette.css",
      "material.css",
      "workspace.css",
      "sidebar.css",
      "reading.css",
      "controls.css",
      "preferences.css",
      "cards.css",
      "settings.css",
    ];
    for (const mod of expectedModules) {
      assert.ok(existsSync(join(WORKBENCH_DIR, mod)), `missing workbench/${mod}`);
      assert.match(
        indexCss,
        new RegExp(`@import\\s+["']\\./workbench/${mod.replace(".", "\\.")}["'];`),
      );
    }
  });

  it("preferences.css 完整定义 V3 四套静奢阅读配色及明暗双色规则", () => {
    const prefs = readFileSync(join(WORKBENCH_DIR, "preferences.css"), "utf8");
    for (const palette of ["松烟玫瑰", "千里青绿", "羊绒焦糖", "单色"]) {
      assert.ok(
        prefs.includes(`[data-ol-palette="${palette}"]`),
        `missing light rule for data-ol-palette="${palette}"`,
      );
    }
    for (const palette of ["松烟玫瑰", "千里青绿", "羊绒焦糖"]) {
      assert.ok(
        prefs.includes(`[data-ol-palette="${palette}"]:is([data-theme="dark"], .dark:not([data-theme="light"]))`),
        `missing dark rule for data-ol-palette="${palette}"`,
      );
    }
    assert.ok(prefs.includes('[data-ol-font="宋体"]'));
    assert.ok(prefs.includes('[data-ol-font="楷体"]'));
    assert.ok(prefs.includes('[data-ol-code="石墨"]'));
    assert.ok(prefs.includes('[data-ol-code="瓷白"]'));
  });

  it("workspace.css 保留 [data-ol-material=\"on\"] 仅外框透明、内容区保持实底规则", () => {
    const ws = readFileSync(join(WORKBENCH_DIR, "workspace.css"), "utf8");
    assert.ok(ws.includes('[data-ol-material="on"]'));
    assert.match(ws, /--desk-page:\s*transparent;/);
    assert.match(ws, /--ide-page:\s*transparent;/);
    assert.match(ws, /\[data-ol-material="on"\][\s\S]*background:\s*transparent;/);
  });

  it("shared/ui/*.tsx 严禁硬编码十六进制色值", () => {
    const uiFiles = collectFiles(SHARED_UI_DIR, (name) => name.endsWith(".tsx"));
    assert.ok(uiFiles.length >= 8, `expected >= 8 UI TSX files, got ${uiFiles.length}`);
    for (const file of uiFiles) {
      const content = readFileSync(file, "utf8");
      const hexMatches = content.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
      assert.deepEqual(
        hexMatches,
        [],
        `${file} contains hardcoded hex colors: ${hexMatches.join(", ")}`,
      );
    }
  });

  it("icons3d.ts 覆盖全部 30 枚 3D WebP 图标且源文件全部存在", () => {
    const icons3dSource = readFileSync(join(SHARED_ICONS_DIR, "icons3d.ts"), "utf8");
    assert.match(
      icons3dSource,
      /import\.meta\.glob<string>\(\s*["']\.\.\/\.\.\/\.\.\/\.\.\/release\/frontend\/ui\/icons3d\/\*\.webp["']/,
    );
    const webpFiles = readdirSync(RELEASE_ICONS3D_DIR)
      .filter((f) => f.endsWith(".webp"))
      .sort();
    assert.equal(webpFiles.length, 30, `expected 30 source webp files, got ${webpFiles.length}`);
    for (const file of webpFiles) {
      const stem = file.slice(0, -5);
      assert.ok(
        icons3dSource.includes(`"${stem}"`),
        `icons3d.ts missing entry for ${stem}`,
      );
    }
  });

  it("solarPaths.tsx 与 solarIcons.tsx 完整提取 Solar SVG 图标并保留镜像规则", () => {
    const pathsSource = readFileSync(join(SHARED_ICONS_DIR, "solarPaths.tsx"), "utf8");
    const compSource = readFileSync(join(SHARED_ICONS_DIR, "solarIcons.tsx"), "utf8");
    assert.ok(pathsSource.includes("SOLAR_SHAPES"));
    assert.ok(pathsSource.includes("SOLAR_ICON_MAPPING"));
    assert.ok(!compSource.includes("dangerouslySetInnerHTML"));
    assert.ok(compSource.includes('startsWith("sidebar-right")'));
  });

  it("shared/index.ts 保留原有导出并增量导出 icons 与 ui", () => {
    const sharedIndex = readFileSync(join(SRC_NEXT, "shared", "index.ts"), "utf8");
    assert.ok(sharedIndex.includes('from "./disposable"'));
    assert.ok(sharedIndex.includes('from "./ErrorBoundary"'));
    assert.ok(sharedIndex.includes('from "./icons"'));
    assert.ok(sharedIndex.includes('from "./ui"'));
  });
});

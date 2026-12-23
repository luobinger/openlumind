import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const { clampContextMenuPosition } = await import("../src-next/shared/ui/ContextMenu.tsx");

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = resolve(APP_ROOT, "..", "..");

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function readSrc(relPath) {
  return readFileSync(join(APP_ROOT, relPath), "utf8");
}

describe("P2-3: SearchPanel narrow-rail layout", () => {
  test("uses a two-row adaptive layout with wrapping toolbar and no cramped single-row flags", () => {
    const src = readSrc("src-next/features/search/SearchPanel.tsx");

    // 零硬编码十六进制色值
    assert.deepEqual(src.match(HEX_COLOR_RE) ?? [], [], "SearchPanel.tsx must not contain hardcoded hex colors");

    // 根节点防横向溢出
    assert.match(src, /data-testid="search-panel"[\s\S]*?min-w-0[\s\S]*?overflow-hidden/);

    // 第 1 行搜索框 form 仅包含搜索图标、输入框与清空按钮，不再内嵌 Aa / ab / .* 导致 250px 裁切
    const formMatch = src.match(/<form[\s\S]*?<\/form>/);
    assert.ok(formMatch, "SearchPanel.tsx should render a search <form>");
    const formSrc = formMatch[0];
    assert.equal(formSrc.includes("<CaseSensitive"), false, "CaseSensitive button must move to row 2 toolbar");
    assert.equal(formSrc.includes("<WholeWord"), false, "WholeWord button must move to row 2 toolbar");
    assert.equal(formSrc.includes("<Regex"), false, "Regex button must move to row 2 toolbar");

    // 第 2 行工具栏支持 flex-wrap 与两端对齐，包含 Aa / ab / .* 和 文件过滤 按钮
    const toolbarMatch = src.match(/data-testid="search-toolbar"[\s\S]*?<\/div>\s*\{\/\* 批量替换输入 \*\//);
    assert.ok(toolbarMatch, "SearchPanel.tsx should render a dedicated row-2 search-toolbar");
    const toolbarSrc = toolbarMatch[0];
    assert.match(toolbarSrc, /flex-wrap/);
    assert.match(toolbarSrc, /justify-between/);
    assert.ok(toolbarSrc.includes('aria-label="区分大小写"'));
    assert.ok(toolbarSrc.includes('aria-label="整词匹配"'));
    assert.ok(toolbarSrc.includes('aria-label="正则表达式"'));
    assert.ok(toolbarSrc.includes('aria-label="文件过滤"'));
  });
});

describe("P2-3: ContextMenu component & barrel safety", () => {
  test("ContextMenu.tsx uses only semantic --ol-* tokens, zero hex colors, and supports accessibility & keyboard nav", () => {
    const src = readSrc("src-next/shared/ui/ContextMenu.tsx");

    assert.deepEqual(src.match(HEX_COLOR_RE) ?? [], [], "ContextMenu.tsx must not contain hardcoded hex colors");

    // 语义令牌与关键能力断言
    for (const token of [
      "clampContextMenuPosition",
      "createPortal",
      'role="menu"',
      'role="menuitem"',
      'role="separator"',
      "shortcut",
      "danger",
      "disabled",
      "pointerdown",
      "Escape",
      "ArrowDown",
      "ArrowUp",
      "Enter",
      "--ol-card",
      "--ol-line",
      "--ol-ink",
      "--ol-hover",
      "--ol-danger",
      "--ol-danger-bg",
    ]) {
      assert.ok(src.includes(token), `ContextMenu.tsx should include ${token}`);
    }

    // 避免把 ContextMenu 塞进 shared/ui/index.ts 顶层桶影响纯 TS 单测
    const barrelSrc = readSrc("src-next/shared/ui/index.ts");
    assert.equal(barrelSrc.includes("ContextMenu"), false, "shared/ui/index.ts should not re-export ContextMenu");
  });

  test("clampContextMenuPosition keeps menu inside viewport bounds with margin", () => {
    assert.deepEqual(
      clampContextMenuPosition(100, 120, 180, 200, 1280, 800, 8),
      { left: 100, top: 120 },
    );
    // 右下角溢出夹紧
    assert.deepEqual(
      clampContextMenuPosition(1250, 780, 180, 200, 1280, 800, 8),
      { left: 1092, top: 592 },
    );
    // 左上角负坐标夹紧
    assert.deepEqual(
      clampContextMenuPosition(-20, -10, 180, 200, 1280, 800, 8),
      { left: 8, top: 8 },
    );
    // 超小视口不产生负值
    assert.deepEqual(
      clampContextMenuPosition(50, 50, 300, 300, 100, 100, 8),
      { left: 8, top: 8 },
    );
  });
});

describe("P2-3: FileTreePanel & Sidebar context menus", () => {
  test("FileTreePanel.tsx has zero hex colors and complete file/dir/blank context menu actions with clipboard fallback", () => {
    const src = readSrc("src-next/features/workspace/FileTreePanel.tsx");

    assert.deepEqual(src.match(HEX_COLOR_RE) ?? [], [], "FileTreePanel.tsx must not contain hardcoded hex colors");
    assert.match(src, /from\s+["']\.\.\/\.\.\/shared\/ui\/ContextMenu["']/);
    assert.ok(src.includes("onContextMenu={(event) => onNodeContextMenu(event, node)}"));
    assert.ok(src.includes("onContextMenu={handleBlankContextMenu}"));
    assert.ok(src.includes("navigator.clipboard?.writeText"));
    assert.ok(src.includes('document.execCommand("copy")'));

    const zhMessages = readSrc("src-next/shared/i18n/messages.zh-CN.ts");
    // 文件、目录、空白区动作覆盖（中文原文在词条表里，界面通过 key 消费）
    for (const [key, text] of [
      ["tree.open", "打开"],
      ["tree.newFile", "新建文件"],
      ["tree.newFolder", "新建文件夹"],
      ["tree.rename", "重命名"],
      ["tree.copyPath", "复制路径"],
      ["tree.refresh", "刷新目录"],
      ["tree.delete", "删除"],
    ]) {
      assert.ok(src.includes(`label: t("${key}")`), `FileTreePanel.tsx context menu missing t("${key}")`);
      assert.ok(zhMessages.includes(`"${key}": "${text}"`), `中文词条 ${key} 应为 ${text}`);
    }
    assert.ok(src.includes("setConfirmDeletePath(target.path)"), "Delete action must reuse existing confirmation flow");
    assert.ok(src.includes("store.refreshDir(target.path)"), "Dir refresh should target clicked directory");
    assert.ok(src.includes("store.refreshDir(rootPath)"), "Blank refresh should target workspace root");
  });

  test("Sidebar.tsx has zero hex colors and complete session row context menu actions with clipboard fallback", () => {
    const src = readSrc("src-next/features/sidebar/Sidebar.tsx");

    assert.deepEqual(src.match(HEX_COLOR_RE) ?? [], [], "Sidebar.tsx must not contain hardcoded hex colors");
    assert.match(src, /from\s+["']\.\.\/\.\.\/shared\/ui\/ContextMenu["']/);
    assert.ok(src.includes("onContextMenu={(event) => handleSessionContextMenu(event, item)}"));
    assert.match(src, /import\s*\{[^}]*copyTextToClipboard[^}]*\}\s*from\s*["']\.\.\/\.\.\/shared\/clipboard["']/);
    const clipboard = readSrc("src-next/shared/clipboard.ts");
    assert.ok(clipboard.includes("navigator.clipboard?.writeText"));
    assert.ok(clipboard.includes('document.execCommand("copy")'));

    const zhMessages = readSrc("src-next/shared/i18n/messages.zh-CN.ts");
    for (const [key, text] of [
      ["sidebar.openSession", "打开对话"],
      ["sidebar.rename", "重命名"],
      ["sidebar.fork", "分叉"],
      ["sidebar.copySessionId", "复制会话 ID"],
      ["sidebar.delete", "删除"],
    ]) {
      assert.ok(src.includes(`label: t("${key}")`), `Sidebar.tsx context menu missing t("${key}")`);
      assert.ok(zhMessages.includes(`"${key}": "${text}"`), `中文词条 ${key} 应为 ${text}`);
    }
    assert.ok(src.includes("if (onForkSession)"), "Fork menu item must only appear when onForkSession is provided");
    assert.ok(src.includes("setConfirmDeleteId(target.id)"), "Delete action must reuse existing confirmation flow");
  });
});

describe("P2-3: build_next_app.sh bash 3.2 compatibility", () => {
  test("passes bash -n syntax check and guards empty EXTRA_TAURI_ARGS array expansion", () => {
    const scriptPath = join(REPO_ROOT, "product/scripts/build_next_app.sh");
    const scriptSrc = readFileSync(scriptPath, "utf8");

    // macOS bash 3.2 + set -u 下的安全空数组展开
    const safeExpansion = '${EXTRA_TAURI_ARGS[@]+"${EXTRA_TAURI_ARGS[@]}"}';
    assert.ok(
      scriptSrc.includes(safeExpansion),
      "build_next_app.sh must safely expand EXTRA_TAURI_ARGS for bash 3.2",
    );
    const stripped = scriptSrc.replaceAll(safeExpansion, "");
    assert.equal(
      stripped.includes("EXTRA_TAURI_ARGS[@]"),
      false,
      "build_next_app.sh must not contain bare EXTRA_TAURI_ARGS[@] expansion",
    );

    // 语法检查（不执行打包）
    execFileSync("bash", ["-n", scriptPath], { stdio: "pipe" });
  });
});

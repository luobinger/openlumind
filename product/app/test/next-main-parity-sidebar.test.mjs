// 原版会话侧栏（非商业版）与审批弹窗连接守卫。
// 真实缺陷形状：侧栏底部被换成头像 + Ultra 会员卡片、顶部塞入商业入口，
// 或把「快捷设置 / 设置 / 新建会话 / 全部会话」按钮改成只换文案不接回调的装饰节点。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

register({
  tsconfig: fileURLToPath(new URL("../tsconfig.next.json", import.meta.url)),
});
globalThis.React = React;

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { Sidebar } = await import("../src-next/features/sidebar/Sidebar.tsx");

function renderSidebar(extraProps = {}) {
  return renderToStaticMarkup(createElement(Sidebar, {
    sessions: [{ id: "s1", title: "液压泵选型会话", project: "/tmp/demo", updatedAt: 1 }],
    activeSessionId: "s1",
    ...extraProps,
  }));
}

test("非商业会话侧栏：无头像/会员/订阅文案，保留顶部与底部真实入口", () => {
  const html = renderSidebar({ quickSettings: null });
  for (const forbidden of ["Ultra", "会员", "账单", "订阅", "充值", "套餐", "余额", "广告模式"]) {
    assert.equal(html.includes(forbidden), false, `侧栏不得出现商业内容：${forbidden}`);
  }
  for (const required of [
    'data-act="new"',
    'data-act="history"',
    "新会话",
    "全部会话",
    "文件夹",
    "快捷设置",
    'aria-label="设置"',
    "ol-side-topbar-tools",
  ]) {
    assert.ok(html.includes(required), `侧栏缺少结构或入口：${required}`);
  }
});

test("侧栏关键按钮绑定真实回调而非静态占位，分组弹层关闭监听覆盖顶栏工具按钮", () => {
  const source = readFileSync(join(APP_ROOT, "src-next/features/sidebar/Sidebar.tsx"), "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");
  // 最外层 aside 持有 groupMenuRef，否则顶部「分组与排序」按钮会被外部点击监听立即关掉弹层。
  assert.match(code, /ref=\{groupMenuRef\}/);
  assert.match(code, /onClick=\{onNewSession\}/);
  assert.match(code, /onOpenSettings\?\.\(\)/);
  assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(code, /\b(?:Ultra|账单|充值)\b/);
});

test("侧栏 parity 样式固定原版中性宽栏与非商业底部布局", () => {
  const css = readFileSync(join(APP_ROOT, "src-next/features/sidebar/sidebarParity.css"), "utf8");
  const tokens = readFileSync(join(APP_ROOT, "src-next/styles/tokens.css"), "utf8");
  assert.match(css, /background:\s*var\(--ol-sb-bg\)/);
  assert.match(tokens, /--ol-sb-bg:\s*#0d0d0d/);
  assert.match(css, /\.desk-quick__trigger\s*\{[^}]*font-size:\s*13px/s);
  assert.doesNotMatch(css, /#0ac8a1/i, "不得重新引入旧青绿强调色");
});

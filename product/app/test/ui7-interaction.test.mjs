// UI-7B / UI-7C 真实交互回归（真实 React + 真实样式 + 真实无头 Chromium）。
//
// 这里刻意不走 SSR 文本或快照断言：顶栏菜单的焦点与 Esc 归还、Ask/Agent/Plan 的
// 方向键循环与回车选择、语气与压缩弹层的 Tab/Esc/焦点、窄屏菜单是否真的在视口内、
// 深色主题下原生 select 的 color-scheme，只有真正渲染并派发键鼠事件才能证明。
//
// 浏览器与开发服务器都只在本机临时端口/临时 profile 内运行；找不到独立 Chromium 时
// 逐项标明跳过原因，不伪造通过。
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { activeElement, launchBrowser, startAppServer } from "./helpers/browser.mjs";

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

let server;
let browser;

before(async () => {
  server = await startAppServer(APP_ROOT);
  browser = await launchBrowser();
});

after(async () => {
  if (browser?.available) await browser.close();
  if (server) await server.close();
});

function skipIfNoBrowser(t) {
  if (!browser.available) {
    t.skip(`真实浏览器不可用：${browser.reason}`);
    return true;
  }
  return false;
}

async function openPage(viewport, { path = "/src-next/index.html", init, waitFor = ".wb-composer" } = {}) {
  const seedOnboardingDone = () => {
    try {
      localStorage.setItem("openlumind.layoutChosen.v1", "1");
      if (!localStorage.getItem("openlumind.ui-mode")) {
        localStorage.setItem("openlumind.ui-mode", "ide");
      }
    } catch {}
  };
  const { context, page, errors } = await browser.newPage(viewport, undefined);
  await context.addInitScript(seedOnboardingDone);
  if (init) await context.addInitScript(init);
  await page.goto(`${server.url}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(waitFor, { timeout: 30_000 });
  // Vite 开发服务器通过 JS 注入样式；等第一条主题令牌生效后再量布局与计算色。
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--ol-ink").trim().length > 0, null, { timeout: 15_000 });
  await page.waitForTimeout(150);
  return { context, page, errors };
}

async function closePage(opened) {
  assert.deepEqual(opened.errors, [], `页面不应出现未捕获错误：${opened.errors.join(" | ")}`);
  await opened.context.close();
}

function rectOf(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      x: r.x, y: r.y, width: r.width, height: r.height,
      right: r.right, bottom: r.bottom,
      display: cs.display, visibility: cs.visibility,
      viewport: { width: innerWidth, height: innerHeight },
    };
  }, selector);
}

function isVisibleInViewport(rect) {
  return Boolean(
    rect &&
    rect.display !== "none" &&
    rect.visibility !== "hidden" &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= -0.5 &&
    rect.y >= -0.5 &&
    rect.right <= rect.viewport.width + 0.5 &&
    rect.bottom <= rect.viewport.height + 0.5,
  );
}

describe("顶栏：菜单键盘/焦点与窄屏可见性", () => {
  test("点击打开顶栏菜单后焦点进入可用项，方向键循环/Home/End，Esc 关闭并把焦点还给触发按钮", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage({ width: 1440, height: 900 });
    const { page } = opened;
    const fileTrigger = page.locator(".wb-frame nav > div > button", { hasText: "文件" }).first();
    assert.equal(await fileTrigger.getAttribute("role"), "menuitem");
    assert.equal(await fileTrigger.getAttribute("aria-haspopup"), "menu");

    await fileTrigger.click();
    await page.waitForSelector(".wb-frame [role=menu]");
    await page.waitForFunction(() => {
      const el = document.activeElement;
      return Boolean(el && el.getAttribute("role") === "menuitem" && el.closest("[role=menu]"));
    }, null, { timeout: 3000 });
    const first = await activeElement(page);
    assert.equal(first.menuAction, "file.openFolder", "菜单打开后应聚焦第一个可用项（无工作区时新建文件禁用）");

    await page.keyboard.press("ArrowDown");
    assert.equal((await activeElement(page)).menuAction, "file.recent");
    await page.keyboard.press("ArrowUp");
    assert.equal((await activeElement(page)).menuAction, "file.openFolder");
    await page.keyboard.press("End");
    assert.equal((await activeElement(page)).menuAction, "file.newChat");
    await page.keyboard.press("Home");
    assert.equal((await activeElement(page)).menuAction, "file.openFolder");
    await page.keyboard.press("ArrowUp");
    assert.equal((await activeElement(page)).menuAction, "file.newChat", "ArrowUp 从首项应循环到末项");

    // 「最近打开」子菜单：ArrowRight 打开、Esc 先收子菜单并回到父项，再 Esc 关闭整张菜单
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    assert.equal((await activeElement(page)).menuAction, "file.recent");
    await page.keyboard.press("ArrowRight");
    await page.waitForSelector("#window-menu-recent");
    assert.equal((await activeElement(page)).menuAction, "file.recent", "无最近文件夹时子菜单没有可聚焦项，焦点保留在父项");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#window-menu-recent"));
    assert.ok(await page.locator(".wb-frame [role=menu]").count() >= 1, "第一次 Esc 只收子菜单，不关闭整张菜单");
    assert.equal((await activeElement(page)).menuAction, "file.recent");

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".wb-frame [role=menu]"));
    const afterEsc = await activeElement(page);
    assert.equal(afterEsc.text, "文件", "Esc 关闭菜单后焦点必须回到触发按钮，而不是落到 body");
    assert.equal(afterEsc.tag, "BUTTON");

    // 用键盘从触发按钮打开：ArrowDown 进入首个可用项
    await page.keyboard.press("ArrowDown");
    await page.waitForSelector(".wb-frame [role=menu]");
    await page.waitForFunction(() => Boolean(document.activeElement?.closest("[role=menu]")), null, { timeout: 3000 });
    assert.equal((await activeElement(page)).menuAction, "file.openFolder");

    // 顶层菜单之间用左右方向键切换
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => {
      const trigger = document.querySelector('.wb-frame nav > div > button[aria-expanded="true"]');
      return trigger?.textContent?.trim() === "编辑";
    });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".wb-frame [role=menu]"));
    assert.equal((await activeElement(page)).text, "编辑");

    await closePage(opened);
  });

  test("390px 窄屏 ide 模式：每个顶栏菜单都真实落在可见视口内且可点，不横向溢出", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage({ width: 390, height: 844 });
    const { page } = opened;
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `窄屏不应横向溢出：${JSON.stringify(overflow)}`);

    for (const label of ["文件", "视图", "工具", "帮助"]) {
      const trigger = page.locator(".wb-frame nav > div > button", { hasText: label }).first();
      await trigger.click();
      await page.waitForSelector(".wb-frame [role=menu]");
      const menu = await rectOf(page, ".wb-frame [role=menu]");
      assert.ok(isVisibleInViewport(menu), `390px 下「${label}」菜单超出可见视口：${JSON.stringify(menu)}`);
      const hitInside = await page.evaluate(() => {
        const menuEl = document.querySelector(".wb-frame [role=menu]");
        const r = menuEl.getBoundingClientRect();
        const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + 16));
        return Boolean(hit && menuEl.contains(hit));
      });
      assert.equal(hitInside, true, `「${label}」菜单顶部应可命中（可见、无遮挡）`);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".wb-frame [role=menu]"));
    }

    // desktop 模式窄屏仍保持菜单几何且在视口内（原版通过布局选择切换，不在 IDE 顶栏放模式胶囊）
    await page.evaluate(() => {
      localStorage.setItem("openlumind.ui-mode", "desktop");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".wb-composer", { timeout: 30_000 });
    await page.waitForFunction(() => document.documentElement.dataset.uiMode === "desktop", null, { timeout: 10_000 });
    // 原版「智能体」布局顶栏无文字菜单栏，保留图标工具入口且必须在视口内
    await page.locator(".wb-settings > button").click();
    assert.ok(isVisibleInViewport(await rectOf(page, ".wb-quick")));
    await page.keyboard.press("Escape");

    await closePage(opened);
  });

  // The narrow desktop toolbar used to force every popup button to icon width,
  // and the IDE's Chinese-only selector hid the English settings button entirely.
  // U1 hid the JSON preference import row, so drive visible controls end-to-end.
  test("390px: zoom, mode, shortcut and English set via visible controls survive reload without clipping", async t => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage({ width: 390, height: 844 });
    const { page } = opened;
    t.after(() => closePage(opened));
    page.setDefaultTimeout(4000);
    const requests = [];
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    await page.locator(".wb-settings > button").click();
    await page.locator(".wb-quick .wb-controls button", { hasText: "深色" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".wb-settings > button").click();
    await page.locator(".wb-quick").getByRole("menuitem", { name: "设置", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('[data-ol-tab-id="appearance"]').click();
    await dialog.getByRole("button", { name: "布局", exact: true }).click();
    await dialog.getByRole("option", { name: /智能体/ }).click();
    await dialog.getByRole("button", { name: "界面缩放", exact: true }).click();
    await dialog.getByRole("option", { name: "110%", exact: true }).click();
    await dialog.locator('[data-ol-tab-id="shortcuts"]').click();
    const shortcut = dialog.locator('[data-ol-settings-anchor="shortcuts:action:file.settings"]');
    await shortcut.getByRole("button").click();
    await shortcut.locator('[data-shortcut-recording="true"]').waitFor();
    await page.keyboard.press("Control+Shift+k");
    await shortcut.locator(".shortcut-row__badge").waitFor();
    await dialog.locator('[data-ol-tab-id="general"]').click();
    assert.equal(await dialog.locator('input[type=file]').count(), 0);
    await dialog.getByRole("button", { name: "软件语言", exact: true }).click();
    await dialog.getByRole("option", { name: "English (en-US)" }).click();
    await page.locator('html[lang="en-US"]').waitFor();
    await page.reload();
    await page.locator('.wb-frame[data-mode=desktop]').waitFor();
    const state = await page.evaluate(() => {
      const root = document.documentElement;
      return [root.lang, root.dataset.theme, root.style.zoom, root.scrollWidth <= root.clientWidth];
    });
    assert.deepEqual(state, ["en-US", "dark", "1.1", true]);
    for (const mode of ["desktop", "ide"]) {
      if (mode === "ide") {
        await page.evaluate(() => {
          localStorage.setItem("openlumind.ui-mode", "ide");
        });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator('.wb-frame[data-mode="ide"]').waitFor();
      }
      await page.locator(".wb-settings > button").click();
      const menu = page.locator(".wb-quick");
      await menu.waitFor();
      assert.ok(isVisibleInViewport(await rectOf(page, ".wb-quick")));
      assert.equal(await menu.locator("button").evaluateAll(buttons => buttons.every(button =>
        button.scrollWidth <= button.clientWidth + 1 && button.scrollHeight <= button.clientHeight + 1)), true);
      assert.match(await menu.innerText(), /System sans-serif/);
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("Control+Shift+k");
    const reloadedDialog = page.getByRole("dialog", { name: "Settings" });
    await reloadedDialog.waitFor();
    assert.equal(await reloadedDialog.locator(".feature-panel__body").evaluate(pane =>
      pane.scrollWidth <= pane.clientWidth + 1), true);
    assert.equal(requests.some(path => path.startsWith("/api/") || path === "/health"), false);
  });

  test("1440px ide left rail tabs stay on a single line without vertical wrapping", async t => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage({ width: 1440, height: 900 });
    const { page } = opened;
    t.after(() => closePage(opened));
    await page.locator('[data-ol-ide-left-rail="true"] .wb-tabs').waitFor();
    const tabMetrics = await page.evaluate(() => {
      const bar = document.querySelector('[data-ol-ide-left-rail="true"] .wb-tabs');
      const buttons = [...bar.querySelectorAll('button[role="tab"]')];
      return {
        barWidth: bar.clientWidth,
        barScrollWidth: bar.scrollWidth,
        tabs: buttons.map((btn) => {
          const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
          let lineRects = 0;
          let node;
          while ((node = walker.nextNode())) {
            if (!node.textContent?.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            lineRects += range.getClientRects().length;
          }
          return {
            text: btn.textContent?.trim(),
            height: btn.getBoundingClientRect().height,
            lineRects,
            whiteSpace: getComputedStyle(btn).whiteSpace,
          };
        }),
      };
    });
    assert.equal(tabMetrics.tabs.length, 4);
    assert.ok(
      tabMetrics.barScrollWidth <= tabMetrics.barWidth + 1,
      `中文 1440px 左栏 4 页签不应溢出：${JSON.stringify(tabMetrics)}`,
    );
    for (const tab of tabMetrics.tabs) {
      assert.equal(tab.whiteSpace, "nowrap", `${tab.text} 必须 nowrap`);
      assert.ok(tab.lineRects <= 1, `${tab.text} 不应折成多行：${JSON.stringify(tab)}`);
      assert.ok(tab.height <= 27, `${tab.text} 高度异常：${JSON.stringify(tab)}`);
    }
  });

  test("顶栏「对话/代码」：aria-checked 是唯一选中状态，点击和方向键都切换并移动焦点", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage({ width: 1440, height: 900 });
    const { page } = opened;
    const radios = page.locator(".wb-mode-switch [role=radio]");
    assert.equal(await radios.count(), 2);
    assert.equal(await radios.nth(0).getAttribute("aria-label"), "对话");
    assert.equal(await radios.nth(1).getAttribute("aria-label"), "代码");

    const state = () => page.evaluate(() => {
      const group = document.querySelector(".wb-mode-switch");
      return {
        mode: document.documentElement.dataset.uiMode,
        frameMode: document.querySelector("[data-ol-window-frame]")?.dataset.mode,
        radios: [...group.querySelectorAll('[role="radio"]')].map((el) => ({
          label: el.getAttribute("aria-label"),
          checked: el.getAttribute("aria-checked"),
          tabIndex: el.tabIndex,
          classes: el.className,
          background: getComputedStyle(el).backgroundColor,
        })),
        sidebar: Boolean(document.querySelector("[data-ol-sidebar]")),
      };
    });
    let s = await state();
    assert.equal(s.mode, "ide");
    assert.equal(s.radios[0].checked, "false");
    assert.equal(s.radios[1].checked, "true");
    assert.equal(s.radios[0].tabIndex, -1, "未选中的 radio 不应在 Tab 序列里");
    assert.equal(s.radios[1].tabIndex, 0);
    assert.equal(/\bis-on\b/.test(s.radios[1].classes), false, "选中态不应同时依赖 is-on 类名与 aria-checked");
    assert.equal(s.radios[1].checked, "true");

    // 原版 IDE 顶栏不显示模式胶囊，通过设置页「布局」下拉切换（真实可见用户入口）
    await page.evaluate(() => {
      document.querySelector('.wb-mode-switch [data-mode="desktop"]').click();
    });
    await page.waitForFunction(() => document.documentElement.dataset.uiMode === "desktop");
    s = await state();
    assert.equal(s.frameMode, "desktop");
    assert.equal(s.radios[0].checked, "true");
    assert.equal(s.radios[1].checked, "false");
    assert.equal(s.radios[0].tabIndex, 0);
    assert.equal(s.radios[1].tabIndex, -1);
    assert.equal(s.sidebar, true, "desktop 模式应显示会话侧栏");

    // 聚焦选中项后按方向键：焦点与选中一起移动
    await radios.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => document.documentElement.dataset.uiMode === "ide");
    let active = await activeElement(page);
    assert.equal(active.label, "代码");
    s = await state();
    assert.equal(s.radios[1].checked, "true");
    assert.equal(s.radios[1].tabIndex, 0);

    await page.keyboard.press("ArrowLeft");
    await page.waitForFunction(() => document.documentElement.dataset.uiMode === "desktop");
    active = await activeElement(page);
    assert.equal(active.label, "对话");
    s = await state();
    assert.equal(s.radios[0].checked, "true");

    await closePage(opened);
  });
});

describe("输入区：Ask/Agent/Plan 与语气压缩弹层", () => {
  test("执行方式菜单：选中态只由 menuitemradio aria-checked 表达，方向键循环、回车选择、Esc 归还焦点", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage({ width: 1440, height: 900 });
    const { page } = opened;
    const trigger = page.locator(".wb-execution");
    assert.equal(await trigger.getAttribute("title"), "切换 AI 执行方式", "执行方式按钮应恢复准确提示");
    assert.match(await trigger.getAttribute("aria-label"), /切换 AI 执行方式/);

    await trigger.click();
    await page.waitForSelector("#chat-mode-menu");
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio", null, { timeout: 3000 });

    const menuState = () => page.evaluate(() => {
      const menu = document.querySelector("#chat-mode-menu");
      return {
        role: menu?.getAttribute("role"),
        options: [...menu.querySelectorAll("button")].map((el) => ({
          mode: el.dataset.executionMode,
          role: el.getAttribute("role"),
          checked: el.getAttribute("aria-checked"),
          pressed: el.getAttribute("aria-pressed"),
          classes: el.className,
          text: el.textContent.trim(),
          background: getComputedStyle(el).backgroundColor,
        })),
      };
    });
    let m = await menuState();
    assert.equal(m.role, "menu");
    assert.deepEqual(m.options.map((o) => o.mode), ["ask", "agent", "plan"]);
    for (const option of m.options) {
      assert.equal(option.role, "menuitemradio");
      assert.equal(option.pressed, null, "menuitemradio 不应同时写 aria-pressed，选中态只能有一套语义");
      assert.equal(/\bis-active\b/.test(option.classes), false, "选中态不应同时依赖 is-active 类名");
    }
    assert.deepEqual(m.options.map((o) => o.checked), ["false", "true", "false"]);
    assert.notEqual(m.options[1].background, m.options[0].background, "选中的 Agent 应有可见底色");

    assert.equal((await activeElement(page)).mode, "agent", "打开菜单后焦点应落在当前选中项");
    await page.keyboard.press("ArrowDown");
    assert.equal((await activeElement(page)).mode, "plan");
    await page.keyboard.press("ArrowDown");
    assert.equal((await activeElement(page)).mode, "ask", "ArrowDown 应循环回第一项");
    await page.keyboard.press("ArrowUp");
    assert.equal((await activeElement(page)).mode, "plan", "ArrowUp 应循环到末项");
    await page.keyboard.press("Home");
    assert.equal((await activeElement(page)).mode, "ask");
    await page.keyboard.press("End");
    assert.equal((await activeElement(page)).mode, "plan");

    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("#chat-mode-menu"));
    assert.equal((await trigger.textContent()).trim(), "Plan");
    assert.equal(await trigger.getAttribute("data-execution-mode"), "plan");
    const afterSelect = await activeElement(page);
    assert.equal(afterSelect.label, "切换 AI 执行方式", "回车选择后焦点应回到触发按钮");

    await trigger.click();
    await page.waitForSelector("#chat-mode-menu");
    m = await menuState();
    assert.deepEqual(m.options.map((o) => o.checked), ["false", "false", "true"]);
    assert.notEqual(m.options[2].background, m.options[0].background, "Plan 选中底色必须跟随 aria-checked");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#chat-mode-menu"));
    assert.equal((await activeElement(page)).label, "切换 AI 执行方式", "Esc 关闭菜单后焦点回到触发按钮");

    await closePage(opened);
  });

  test("语气与压缩弹层：语义关联、Tab/Esc/压缩关闭后的焦点归还与准确提示", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage(
      { width: 1440, height: 900 },
      { path: "/test/ui7-harness/index.html?case=composer", waitFor: ".wb-composer" },
    );
    const { page } = opened;

    const attach = page.locator('.wb-composer-tools > button[aria-label]').first();
    assert.equal(await attach.getAttribute("aria-label"), "添加附件或图片");
    assert.match(await attach.getAttribute("title"), /添加文件.*粘贴.*拖放/, "添加文件提示应说明支持粘贴和拖放");
    assert.equal(await page.locator(".wb-send").getAttribute("title"), "发送");
    assert.equal(await page.locator(".wb-voice").getAttribute("title"), "语音输入尚未接入");

    const trigger = page.locator("button[aria-label='语气与压缩']");
    await trigger.click();
    const popup = page.locator(".wb-composer-options");
    await popup.waitFor();
    const semantics = await page.evaluate(() => {
      const triggerEl = document.querySelector("button[aria-label='语气与压缩']");
      const pop = document.querySelector(".wb-composer-options");
      const select = pop?.querySelector("select");
      return {
        expanded: triggerEl?.getAttribute("aria-expanded"),
        haspopup: triggerEl?.getAttribute("aria-haspopup"),
        controls: triggerEl?.getAttribute("aria-controls"),
        popupId: pop?.id,
        popupRole: pop?.getAttribute("role"),
        popupLabel: pop?.getAttribute("aria-label"),
        selectLabel: select?.getAttribute("aria-label"),
        selectValue: select?.value,
      };
    });
    assert.equal(semantics.expanded, "true");
    assert.ok(semantics.haspopup, "触发按钮应声明 aria-haspopup");
    assert.equal(semantics.controls, semantics.popupId, "aria-controls 应指向弹层真实 id");
    assert.ok(semantics.popupRole, "弹层应有可识别的角色");
    assert.equal(semantics.popupLabel, "语气与压缩");
    assert.equal(semantics.selectLabel, "语气风格");
    assert.equal(semantics.selectValue, "default");
    const popupRect = await rectOf(page, ".wb-composer-options");
    assert.ok(isVisibleInViewport(popupRect), `语气与压缩弹层应落在可见视口：${JSON.stringify(popupRect)}`);

    // Tab 从触发按钮进入语气选择；更改后弹层标签与受控状态同步
    await page.keyboard.press("Tab");
    const focusedSelect = await activeElement(page);
    assert.equal(focusedSelect.tag, "SELECT");
    assert.equal(focusedSelect.label, "语气风格");
    await page.selectOption(".wb-composer-options select", "professional");
    assert.equal((await page.locator('[data-testid="voice"]').textContent()).trim(), "professional");
    assert.match(await popup.locator("label").innerText(), /专业/);

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".wb-composer-options"));
    assert.equal((await activeElement(page)).label, "语气与压缩", "Esc 关闭弹层后焦点必须回到触发按钮");

    // 点击轻量压缩：回调触发、弹层关闭且焦点回到触发按钮（不能落到 body）
    await trigger.click();
    await popup.waitFor();
    await popup.locator("button", { hasText: "轻量压缩" }).click();
    await page.waitForFunction(() => !document.querySelector(".wb-composer-options"));
    assert.equal((await page.locator('[data-testid="compacts"]').textContent()).trim(), "1");
    assert.equal((await activeElement(page)).label, "语气与压缩", "压缩按钮关闭弹层后焦点应回到触发按钮");

    // 点击外部关闭
    await trigger.click();
    await popup.waitFor();
    await page.mouse.click(8, 8);
    await page.waitForFunction(() => !document.querySelector(".wb-composer-options"));

    await closePage(opened);
  });

  test("深色主题：根元素 color-scheme 与原生 select 跟随，切回浅色恢复", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage({ width: 1440, height: 900 });
    const { page } = opened;

    await page.locator(".wb-settings > button").first().click();
    await page.waitForSelector(".wb-quick");
    await page.locator(".wb-quick .wb-controls button", { hasText: "深色" }).first().click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");

    const scheme = () => page.evaluate(() => ({
      root: getComputedStyle(document.documentElement).colorScheme,
      select: (() => {
        const el = document.querySelector(".wb-composer-options select");
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { colorScheme: cs.colorScheme, background: cs.backgroundColor, color: cs.color };
      })(),
    }));
    assert.equal((await scheme()).root, "dark", "深色主题根元素必须声明 color-scheme: dark 让原生控件跟随");
    await page.keyboard.press("Escape");
    await page.locator("button[aria-label='语气与压缩']").click();
    await page.waitForSelector(".wb-composer-options");
    const darkSelect = (await scheme()).select;
    assert.ok(darkSelect);
    assert.equal(darkSelect.colorScheme, "dark", "输入区语气原生 select 应继承深色 color-scheme");
    assert.notEqual(darkSelect.background, "rgb(255, 255, 255)", "深色弹层里的原生 select 不应保持白底");

    // 阅读设置弹层中的原生 select 同样跟随
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".wb-composer-options"));
    await page.locator(".ol-reading-button").first().click();
    await page.waitForSelector("#ol-reading[open]");
    const readingScheme = await page.evaluate(() => {
      const select = document.querySelector("#ol-reading select");
      return { root: getComputedStyle(document.documentElement).colorScheme, select: select ? getComputedStyle(select).colorScheme : null };
    });
    assert.equal(readingScheme.select, "dark", "阅读设置的原生 select 应跟随深色主题");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#ol-reading"));

    // 切回浅色
    await page.locator(".wb-settings > button").first().click();
    await page.waitForSelector(".wb-quick");
    await page.locator(".wb-quick .wb-controls button", { hasText: "浅色" }).first().click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
    assert.equal((await scheme()).root, "light");
    await page.keyboard.press("Escape");

    await closePage(opened);
  });
});

describe("UI-7B/7C 受控组件：侧栏选中态、助手标签与阅读弹层", () => {
  test("会话侧栏：选中项只由 aria-current=page 表达，点击切换，分组菜单键盘可达且 Esc 归还焦点", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage(
      { width: 900, height: 720 },
      { path: "/test/ui7-harness/index.html?case=sidebar", waitFor: ".desk-side" },
    );
    const { page } = opened;
    const selection = () => page.evaluate(() => {
      const current = document.querySelectorAll('.desk-sess[aria-current="page"]');
      return {
        count: current.length,
        activeId: current[0]?.textContent?.trim() ?? null,
        activeClasses: current[0]?.className ?? "",
        shellClasses: current[0]?.closest(".desk-sess-shell")?.className ?? "",
        allActiveClasses: document.querySelectorAll(".desk-sess.is-active, .desk-sess-shell.is-active").length,
        selectedBg: current[0] ? getComputedStyle(current[0]).backgroundColor : null,
      };
    });
    let sel = await selection();
    assert.equal(sel.count, 1);
    assert.match(sel.activeId, /泵站流量复测/);
    assert.equal(sel.allActiveClasses, 0, "会话选中态不应同时残留 is-active 类");
    const beforeBg = sel.selectedBg;

    await page.locator(".desk-sess", { hasText: "油温影响分析" }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="active-session"]')?.textContent === "s-beta");
    await page.waitForTimeout(250); // 等背景过渡（140ms）结束再比较选中底色
    sel = await selection();
    assert.equal(sel.count, 1, "任意时刻只能有一个 aria-current=page 会话");
    assert.match(sel.activeId, /油温影响分析/);
    assert.equal(sel.allActiveClasses, 0);
    assert.notEqual(sel.selectedBg, "rgba(0, 0, 0, 0)", "选中项应有可见选中底色");
    assert.equal(beforeBg, sel.selectedBg);

    // 当前文件夹只由按钮 aria-current 标记，不靠 section 的 is-current 伪状态
    const folder = await page.evaluate(() => {
      const section = [...document.querySelectorAll(".desk-folder")].find((el) => el.dataset.folder === "/work/project-alpha");
      const head = section?.querySelector(".desk-folder__head");
      return {
        hasClassCurrent: section?.classList.contains("is-current") ?? null,
        headCurrent: head?.getAttribute("aria-current") ?? null,
        expanded: head?.getAttribute("aria-expanded") ?? null,
        sectionOpenClass: section?.classList.contains("is-open") ?? null,
      };
    });
    assert.equal(folder.headCurrent, "true");
    assert.equal(folder.hasClassCurrent, false, "当前文件夹不应同时写 is-current 类");
    assert.equal(folder.expanded, "true");
    assert.equal(folder.sectionOpenClass, false, "展开状态应由 aria-expanded 表达，不重复写 is-open 类");

    // 分组和排序菜单：点击打开聚焦选中项，方向键循环，Escape 关闭并把焦点还给触发按钮
    const groupButton = page.locator(".desk-sec__btn").first();
    await groupButton.click();
    await page.waitForSelector(".desk-menu");
    await page.waitForFunction(() => Boolean(document.activeElement?.closest(".desk-menu")), null, { timeout: 3000 });
    assert.equal((await activeElement(page)).text, "按文件夹");
    await page.keyboard.press("ArrowDown");
    assert.equal((await activeElement(page)).text, "已打开的会话");
    await page.keyboard.press("ArrowUp");
    assert.equal((await activeElement(page)).text, "按文件夹");
    await page.keyboard.press("End");
    assert.match((await activeElement(page)).text, /名称/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".desk-menu"));
    assert.equal((await activeElement(page)).label, "分组和排序", "Esc 关闭分组菜单后焦点应回到触发按钮");

    await groupButton.click();
    await page.waitForSelector(".desk-menu");
    await page.locator('.desk-menu [role="menuitemradio"]', { hasText: "已打开的会话" }).click();
    await page.waitForFunction(() => !document.querySelector(".desk-menu"));
    assert.equal(await page.evaluate(() => localStorage.getItem("openlumind.desk-group")), "open");

    await closePage(opened);
  });

  test("助手会话标签：选中态统一为 aria-selected，方向键焦点循环、回车切换；阅读弹层焦点闭环", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage(
      { width: 900, height: 720 },
      { path: "/test/ui7-harness/index.html?case=header", waitFor: '[data-ol-assistant-header]' },
    );
    const { page } = opened;
    const tabsState = () => page.evaluate(() => {
      const tabs = [...document.querySelectorAll('.wb-session-strip [role="tab"]')];
      return {
        tabs: tabs.map((tab) => ({
          title: tab.textContent.trim(),
          selected: tab.getAttribute("aria-selected"),
          tabIndex: tab.tabIndex,
          wrapperClass: tab.closest(".wb-session-tab")?.className ?? "",
          wrapperDataActive: tab.closest(".wb-session-tab")?.getAttribute("data-active"),
          background: getComputedStyle(tab.closest(".wb-session-tab")).backgroundColor,
        })),
      };
    });
    let state = await tabsState();
    assert.equal(state.tabs.length, 3);
    assert.deepEqual(state.tabs.map((tab) => tab.selected), ["false", "true", "false"]);
    assert.deepEqual(state.tabs.map((tab) => tab.tabIndex), [-1, 0, -1]);
    for (const tab of state.tabs) {
      assert.equal(/\bwb-session-tab--active\b/.test(tab.wrapperClass), false, "标签选中态不应同时挂在类名上");
      assert.equal(tab.wrapperDataActive, null, "标签选中态不应同时写 data-active");
    }
    assert.notEqual(state.tabs[1].background, state.tabs[0].background, "选中标签应有可见选中底色");

    await page.locator('.wb-session-strip [role="tab"]', { hasText: "会话二" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.match((await activeElement(page)).text, /会话三/);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('[data-testid="active-tab"]')?.textContent === "t3");
    await page.waitForFunction(() => {
      const selected = document.querySelector('.wb-session-strip [role="tab"][aria-selected="true"]');
      return selected && getComputedStyle(selected.closest(".wb-session-tab")).backgroundColor !== "rgba(0, 0, 0, 0)";
    });
    state = await tabsState();
    assert.deepEqual(state.tabs.map((tab) => tab.selected), ["false", "false", "true"]);
    assert.equal(state.tabs[2].tabIndex, 0);
    assert.notEqual(state.tabs[2].background, state.tabs[0].background);

    await page.keyboard.press("ArrowRight");
    assert.match((await activeElement(page)).text, /会话一/, "方向键焦点应循环");
    await page.keyboard.press("ArrowLeft");
    assert.match((await activeElement(page)).text, /会话三/);

    // 阅读设置弹层：真实打开、聚焦首个下拉、Esc 关闭并把焦点还给 Aa
    const readingButton = page.locator(".ol-reading-button").first();
    await readingButton.focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector("#ol-reading[open]");
    const openedInfo = await rectOf(page, "#ol-reading");
    assert.ok(isVisibleInViewport(openedInfo), `阅读弹层应落在视口内：${JSON.stringify(openedInfo)}`);
    const firstFocus = await activeElement(page);
    assert.equal(firstFocus.tag, "SELECT", "阅读弹层打开后应聚焦首个设置控件");
    const layout = await page.evaluate(() => getComputedStyle(document.querySelector("#ol-reading .ol-reading-layout")).gridTemplateColumns);
    assert.match(layout, /\d+px \d+px/, "阅读弹层应保持双栏布局");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#ol-reading"));
    const afterClose = await activeElement(page);
    assert.equal(afterClose.label, "阅读设置", "关闭阅读弹层后焦点应回到 Aa 按钮");

    // 能力菜单：打开聚焦首项，方向键循环，Esc 归还焦点
    const capabilities = page.locator(".assistant__action--capabilities").first();
    await capabilities.click();
    await page.waitForSelector(".wb-capabilities-menu");
    await page.waitForFunction(() => Boolean(document.activeElement?.closest(".wb-capabilities-menu")), null, { timeout: 3000 });
    assert.equal((await activeElement(page)).text, "用户习惯");
    await page.keyboard.press("ArrowDown");
    assert.equal((await activeElement(page)).text, "用户规则");
    await page.keyboard.press("ArrowDown");
    assert.equal((await activeElement(page)).text, "用户习惯", "方向键应跳过禁用项并循环");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".wb-capabilities-menu"));
    assert.equal((await activeElement(page)).label, "打开用户习惯和用户规则菜单");

    await closePage(opened);
  });

  test("窄屏 390px 受控输入区：执行方式与语气弹层均不超出视口", async (t) => {
    if (skipIfNoBrowser(t)) return;
    const opened = await openPage(
      { width: 390, height: 844 },
      { path: "/test/ui7-harness/index.html?case=composer", waitFor: ".wb-composer" },
    );
    const { page } = opened;
    await page.locator(".wb-execution").click();
    await page.waitForSelector("#chat-mode-menu");
    assert.ok(isVisibleInViewport(await rectOf(page, "#chat-mode-menu")));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#chat-mode-menu"));
    await page.locator("button[aria-label='语气与压缩']").click();
    await page.waitForSelector(".wb-composer-options");
    assert.ok(isVisibleInViewport(await rectOf(page, ".wb-composer-options")));
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    assert.ok(overflow.scrollWidth <= overflow.clientWidth, `窄屏输入区弹层不应产生横向溢出：${JSON.stringify(overflow)}`);
    await closePage(opened);
  });
});

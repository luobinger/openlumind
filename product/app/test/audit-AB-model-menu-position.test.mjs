// 审计 AB：输入栏模型快速选择弹层定位回归（真实 React 组件 + 真实样式 + 真实无头 Chromium）。
//
// 事故形状（Z 组复现）：quick 分支沿用 DialogContent 的 left-1/2 top-1/2 -translate-50% 居中类，
// 又写内联 left/bottom/width/maxHeight。Tailwind v4 的 translate 作为独立属性继续生效：
// 390×800 时菜单 x=-94.86（宽 284，内联 left=47.14 被再左移半宽），1440×900 时 y=267，
// 应贴触发按钮上方 y=816。下面用真实 getBoundingClientRect 钉住修复后的唯一坐标规则：
// 贴触发按钮、视口内、无横向溢出；覆盖宽窄屏、首开/二开、键盘焦点与 Esc、切完整设置居中、
// 上下空间不足翻转与滚动可达、锚点移动/滚动/resize/CSS 缩放重定位，以及关闭/卸载清理。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { launchBrowser, startAppServer } from "./helpers/browser.mjs";

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const TRIGGER = '[data-testid="open-model"]';
const APP_TRIGGER = ".wb-composer .wb-model";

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

async function openPage(pathname, viewport, waitSelector) {
  const { context, page, errors } = await browser.newPage(viewport, () => {
  try {
    localStorage.setItem("openlumind.layoutChosen.v1", "1");
    if (!localStorage.getItem("openlumind.ui-mode")) localStorage.setItem("openlumind.ui-mode", "ide");
  } catch {}
});
  await page.goto(`${server.url}${pathname}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(waitSelector, { timeout: 30_000 });
  await page.waitForFunction(
    () => getComputedStyle(document.documentElement).getPropertyValue("--ol-ink").trim().length > 0,
    null,
    { timeout: 15_000 },
  );
  await page.waitForTimeout(120);
  return { context, page, errors };
}

async function withPage({ pathname, viewport, waitSelector }, fn) {
  const opened = await openPage(pathname, viewport, waitSelector);
  let failure = null;
  try {
    await fn(opened);
  } catch (error) {
    failure = error;
  }
  const pageErrors = opened.errors.slice();
  await opened.context.close();
  if (failure) throw failure;
  assert.deepEqual(pageErrors, [], `页面不应出现未捕获错误：${pageErrors.join(" | ")}`);
}

async function settle(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 30)));
      }),
  );
}

async function openQuickMenu(page, triggerSelector = TRIGGER) {
  const trigger = page.locator(triggerSelector).first();
  await trigger.focus();
  await trigger.click();
  await page.waitForSelector(".wb-model-menu", { timeout: 5000 });
  // 定位在 layout effect 中同步落到内联样式；等待它到位，避免量到挂载前的静态位置。
  await page.waitForFunction(
    () => {
      const menu = document.querySelector(".wb-model-menu");
      return Boolean(menu && menu.style.left && menu.style.width);
    },
    null,
    { timeout: 5000 },
  );
  await settle(page);
}

async function closeQuickMenuWithEscape(page) {
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".wb-model-menu"), null, { timeout: 3000 });
  await page.waitForTimeout(60);
}

function readGeometry(page, triggerSelector = TRIGGER) {
  return page.evaluate((selector) => {
    const round = (value) => Math.round(value * 100) / 100;
    const rectOf = (element) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return {
        x: round(box.x),
        y: round(box.y),
        left: round(box.left),
        top: round(box.top),
        right: round(box.right),
        bottom: round(box.bottom),
        width: round(box.width),
        height: round(box.height),
      };
    };
    const trigger = document.querySelector(selector);
    const composer = trigger?.closest(".wb-composer") ?? null;
    const menu = document.querySelector(".wb-model-menu");
    const dialog = document.querySelector('[role="dialog"]');
    const computed = menu ? getComputedStyle(menu) : null;
    const zoomRaw = getComputedStyle(document.documentElement).zoom;
    const cssZoom = Number.parseFloat(zoomRaw) || 1;
    return {
      viewport: { width: innerWidth, height: innerHeight },
      cssZoom,
      trigger: rectOf(trigger),
      composer: rectOf(composer),
      menu: rectOf(menu),
      dialog: rectOf(dialog),
      dialogClass: dialog?.className ?? null,
      menuClass: menu?.className ?? null,
      inline: dialog
        ? {
            left: dialog.style.left,
            top: dialog.style.top,
            bottom: dialog.style.bottom,
            width: dialog.style.width,
            maxHeight: dialog.style.maxHeight,
          }
        : null,
      computed: computed
        ? {
            position: computed.position,
            left: computed.left,
            top: computed.top,
            bottom: computed.bottom,
            width: computed.width,
            maxHeight: computed.maxHeight,
            overflowY: computed.overflowY,
            translate: computed.translate,
          }
        : null,
      menuScroll: menu
        ? {
            scrollHeight: menu.scrollHeight,
            clientHeight: menu.clientHeight,
            scrollWidth: menu.scrollWidth,
            clientWidth: menu.clientWidth,
            scrollTop: menu.scrollTop,
          }
        : null,
      options: [...document.querySelectorAll('.wb-model-options [role="option"]')].map((option) => ({
        text: option.textContent.trim(),
        selected: option.getAttribute("aria-selected"),
        rect: rectOf(option),
      })),
      active: document.activeElement
        ? {
            tag: document.activeElement.tagName,
            role: document.activeElement.getAttribute("role"),
            text: (document.activeElement.textContent || "").trim().slice(0, 40),
            testId: document.activeElement.getAttribute("data-testid"),
            className: typeof document.activeElement.className === "string" ? document.activeElement.className : "",
          }
        : null,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
    };
  }, triggerSelector);
}

function assertNear(actual, expected, tolerance, message) {
  assert.ok(Number.isFinite(actual), `${message}：实际值不是有限数（${actual}）`);
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message}：实际 ${actual}，期望 ${expected} ± ${tolerance}`,
  );
}

function expectedMenuWidthScreen(geometry) {
  const { composer, viewport, cssZoom } = geometry;
  const composerWidth = composer ? composer.width / cssZoom : 493;
  const viewportWidth = viewport.width / cssZoom;
  const widthCss = Math.max(
    0,
    Math.min(412, Math.max(240, composerWidth - 81), viewportWidth - 16),
  );
  return widthCss * cssZoom;
}

function assertSinglePositioningRule(geometry) {
  assert.ok(geometry.menu, "应存在 .wb-model-menu");
  assert.equal(geometry.computed.position, "fixed", "快捷菜单应为 fixed 视口定位");
  assert.equal(
    geometry.computed.translate,
    "none",
    "快捷菜单不得残留 DialogContent 的 translate 居中偏移（事故根因：translate -50% 叠加内联 left/bottom）",
  );
  for (const forbidden of ["left-1/2", "top-1/2", "-translate-x-1/2", "-translate-y-1/2"]) {
    assert.equal(
      geometry.menuClass.includes(forbidden),
      false,
      `快捷菜单 class 不应包含居中定位类 ${forbidden}，实际：${geometry.menuClass}`,
    );
  }
}

function assertInsideViewport(geometry, { zoom = geometry.cssZoom } = {}) {
  const { menu, viewport } = geometry;
  const edge = 8 * zoom;
  assert.ok(menu.left >= edge - 0.8, `菜单左缘应在视口边距内：left=${menu.left}, edge=${edge}`);
  assert.ok(menu.right <= viewport.width - edge + 0.8, `菜单右缘应在视口边距内：right=${menu.right}, vw=${viewport.width}`);
  assert.ok(menu.top >= edge - 0.8, `菜单顶缘应在视口边距内：top=${menu.top}, edge=${edge}`);
  assert.ok(menu.bottom <= viewport.height - edge + 0.8, `菜单底缘应在视口边距内：bottom=${menu.bottom}, vh=${viewport.height}`);
}

function assertNoHorizontalOverflow(geometry) {
  const { viewport, menu, menuScroll, docScrollWidth, bodyScrollWidth, cssZoom } = geometry;
  assert.ok(
    docScrollWidth <= viewport.width + 0.6,
    `文档不应横向溢出：scrollWidth=${docScrollWidth}, viewport=${viewport.width}`,
  );
  // CSS zoom 下 body.scrollWidth 会按缩放后的根布局返回（1.25 时 1800），只在 1x 下用它做额外守卫。
  if (Math.abs(cssZoom - 1) < 0.001) {
    assert.ok(
      bodyScrollWidth <= viewport.width + 0.6,
      `body 不应横向溢出：scrollWidth=${bodyScrollWidth}, viewport=${viewport.width}`,
    );
  }
  assert.ok(
    menuScroll.scrollWidth <= menuScroll.clientWidth + 1,
    `菜单自身不应横向溢出：scrollWidth=${menuScroll.scrollWidth}, clientWidth=${menuScroll.clientWidth}`,
  );
  assert.ok(menu.right <= viewport.width + 0.6 && menu.left >= -0.6, "菜单盒不得越出视口左右边界");
}

function assertAnchoredToTrigger(geometry, { side, zoom = geometry.cssZoom } = {}) {
  assertSinglePositioningRule(geometry);
  assertInsideViewport(geometry, { zoom });
  assertNoHorizontalOverflow(geometry);
  const { trigger, menu } = geometry;
  assertNear(menu.width, expectedMenuWidthScreen(geometry), 1.2, "菜单宽度");
  if (side === "top") {
    assertNear(trigger.top - menu.bottom, 8 * zoom, 0.8, "菜单应贴触发按钮上方 8px");
  } else {
    assertNear(menu.top - trigger.bottom, 8 * zoom, 0.8, "菜单应贴触发按钮下方 8px");
  }
  const triggerCenter = trigger.left + trigger.width / 2;
  assert.ok(
    menu.left <= triggerCenter + 0.8 && menu.right >= triggerCenter - 0.8,
    `菜单横向应覆盖触发按钮中心：menu=[${menu.left}, ${menu.right}], triggerCenter=${triggerCenter}`,
  );
}

test("快速模型菜单：390×800（含右缘夹紧）与 1440×900 首开/二开都贴触发按钮且不溢出", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const cases = [
    { label: "390 窄屏", query: "case=models-quick", viewport: { width: 390, height: 800 } },
    { label: "390 右缘夹紧", query: "case=models-quick&align=right", viewport: { width: 390, height: 800 } },
    { label: "1440 宽屏", query: "case=models-quick", viewport: { width: 1440, height: 900 } },
  ];
  for (const item of cases) {
    await withPage(
      {
        pathname: `/test/next-lifecycle-harness/index.html?${item.query}`,
        viewport: item.viewport,
        waitSelector: TRIGGER,
      },
      async ({ page }) => {
        await openQuickMenu(page);
        const first = await readGeometry(page);
        assert.equal(first.options.length, 2, `${item.label}：应渲染宿主模型列表`);
        assert.equal(first.options[0].selected, "true");
        assert.equal(first.active.role, "option", `${item.label}：打开后焦点应落到已选模型`);
        assert.match(first.active.text, /宿主模型A/);
        assertAnchoredToTrigger(first, { side: "top" });
        if (item.query.includes("align=right")) {
          assertNear(first.menu.right, first.viewport.width - 8, 0.8, `${item.label}：菜单右缘应夹在视口边距内`);
        }

        await closeQuickMenuWithEscape(page);
        const closed = await page.evaluate(() => ({
          open: document.querySelector('[data-testid="dialog-open"]')?.textContent,
          menu: Boolean(document.querySelector(".wb-model-menu")),
          activeTestId: document.activeElement?.getAttribute("data-testid"),
        }));
        assert.equal(closed.menu, false);
        assert.equal(closed.open, "false");
        assert.equal(closed.activeTestId, "open-model", `${item.label}：Esc 关闭后焦点应回到触发按钮`);

        await openQuickMenu(page);
        const second = await readGeometry(page);
        assert.equal(second.options.length, 2);
        assert.equal(second.options[0].selected, "true");
        assertAnchoredToTrigger(second, { side: "top" });
        assertNear(second.menu.left, first.menu.left, 0.8, `${item.label}：二开横向位置应一致`);
        assertNear(second.menu.top, first.menu.top, 0.8, `${item.label}：二开纵向位置应一致`);
        assertNear(second.menu.width, first.menu.width, 0.8, `${item.label}：二开宽度应一致`);
        await closeQuickMenuWithEscape(page);
      },
    );
  }
});

test("快速模型菜单：真实 App 页面 390×800 / 1440×900 贴按钮、无横向溢出，切完整设置后居中", async (t) => {
  if (skipIfNoBrowser(t)) return;
  for (const viewport of [{ width: 390, height: 800 }, { width: 1440, height: 900 }]) {
    await withPage(
      { pathname: "/src-next/index.html", viewport, waitSelector: APP_TRIGGER },
      async ({ page }) => {
        await openQuickMenu(page, APP_TRIGGER);
        const quick = await readGeometry(page, APP_TRIGGER);
        assert.ok(quick.menu, "真实 App 输入栏模型按钮应打开快捷模型菜单");
        assert.match(quick.menuClass, /wb-model-menu/);
        assertAnchoredToTrigger(quick, { side: "top" });
        assert.match(await page.locator(".wb-model-options").innerText(), /自定义模型/);

        await page.locator(".wb-model-options button", { hasText: "自定义模型" }).click();
        await page.waitForFunction(
          () => {
            const dialog = document.querySelector('[role="dialog"]');
            return Boolean(
              dialog &&
                !dialog.classList.contains("wb-model-menu") &&
                dialog.querySelector(".cm-title")?.textContent === "自定义模型" &&
                dialog.querySelectorAll(".cm-nav button").length === 4,
            );
          },
          null,
          { timeout: 5000 },
        );
        await settle(page);
        const full = await readGeometry(page, APP_TRIGGER);
        for (const property of ["left", "top", "bottom", "width", "maxHeight"]) {
          assert.equal(full.inline[property], "", `切完整设置后内联样式 ${property} 应被清空`);
        }
        const expectedWidth = viewport.width <= 800 ? viewport.width : Math.min(1040, viewport.width - 48);
        assertNear(full.dialog.width, expectedWidth, 1.2, "完整设置对话框宽度");
        assertNear(full.dialog.left, (viewport.width - full.dialog.width) / 2, 1.2, "完整设置应水平居中");
        assertNear(full.dialog.top, (viewport.height - full.dialog.height) / 2, 1.2, "完整设置应垂直居中");
        assert.ok(full.docScrollWidth <= viewport.width + 0.6, "完整设置不应导致横向溢出");
        const overlay = await page.evaluate(() => {
          const element = [...document.querySelectorAll("div")].find((candidate) => {
            const style = getComputedStyle(candidate);
            const box = candidate.getBoundingClientRect();
            return (
              style.position === "fixed" &&
              Math.abs(box.width - innerWidth) <= 1 &&
              Math.abs(box.height - innerHeight) <= 1 &&
              candidate.getAttribute("data-state") === "open"
            );
          });
          return element ? { className: element.className, zIndex: getComputedStyle(element).zIndex } : null;
        });
        assert.ok(overlay, "完整模态对话框应保留遮罩层（普通居中对话框语义）");
        assert.match(overlay.className, /inset-0/);

        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 });
        await page.waitForTimeout(80);
        const activeAfterClose = await page.evaluate(() => ({
          className: typeof document.activeElement?.className === "string" ? document.activeElement.className : "",
        }));
        assert.match(activeAfterClose.className, /wb-model/, "关闭完整对话框后焦点应归还输入栏模型按钮");
      },
    );
  }
});

test("快速模型菜单：上下空间不足时翻转/限高，长列表在菜单内滚动可达", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const cases = [
    { label: "1440×450 顶部触发翻到下方", viewport: { width: 1440, height: 450 }, query: "case=models-quick&top=1&many=1", side: "bottom" },
    { label: "390×520 顶部触发翻到下方", viewport: { width: 390, height: 520 }, query: "case=models-quick&top=1&many=1", side: "bottom" },
    { label: "1440×450 底部触发留在上方并限高", viewport: { width: 1440, height: 450 }, query: "case=models-quick&many=1", side: "top" },
  ];
  for (const item of cases) {
    await withPage(
      {
        pathname: `/test/next-lifecycle-harness/index.html?${item.query}`,
        viewport: item.viewport,
        waitSelector: TRIGGER,
      },
      async ({ page }) => {
        await openQuickMenu(page);
        const geometry = await readGeometry(page);
        assert.equal(geometry.options.length, 61, `${item.label}：应渲染 61 个模型选项`);
        assertAnchoredToTrigger(geometry, { side: item.side });
        const { menu, trigger, viewport, menuScroll } = geometry;
        if (item.side === "bottom") {
          assert.equal(geometry.inline.bottom, "", `${item.label}：下方定位不应保留 bottom`);
          assert.notEqual(geometry.inline.top, "", `${item.label}：下方定位应写入 top`);
          const spaceBelow = viewport.height - trigger.bottom - 16;
          assertNear(
            Number.parseFloat(geometry.inline.maxHeight),
            Math.max(0, spaceBelow),
            1,
            `${item.label}：maxHeight 应受下方可用空间约束`,
          );
          assert.ok(menu.bottom <= viewport.height - 8 + 0.8, `${item.label}：菜单底缘应留在视口边距内`);
        } else {
          assert.equal(geometry.inline.top, "", `${item.label}：上方定位不应保留 top`);
          assert.notEqual(geometry.inline.bottom, "", `${item.label}：上方定位应写入 bottom`);
          const spaceAbove = trigger.top - 16;
          assertNear(
            Number.parseFloat(geometry.inline.maxHeight),
            Math.max(0, spaceAbove),
            1,
            `${item.label}：maxHeight 应受上方可用空间约束`,
          );
          assert.ok(menu.top >= 8 - 0.8, `${item.label}：菜单顶缘应留在视口边距内`);
        }
        assert.ok(
          menuScroll.scrollHeight > menuScroll.clientHeight + 20,
          `${item.label}：长列表应真实产生纵向滚动（scrollHeight=${menuScroll.scrollHeight}, clientHeight=${menuScroll.clientHeight}）`,
        );
        assert.ok(
          menu.height <= Number.parseFloat(geometry.inline.maxHeight) + 1,
          `${item.label}：菜单高度不得超过 maxHeight`,
        );

        const scrolled = await page.evaluate(() => {
          const menu = document.querySelector(".wb-model-menu");
          menu.scrollTop = menu.scrollHeight;
          const options = [...document.querySelectorAll('.wb-model-options [role="option"]')];
          const last = options[options.length - 1];
          const menuBox = menu.getBoundingClientRect();
          const lastBox = last.getBoundingClientRect();
          return {
            scrollTop: menu.scrollTop,
            lastText: last.textContent.trim(),
            lastRect: { top: lastBox.top, bottom: lastBox.bottom },
            menuRect: { top: menuBox.top, bottom: menuBox.bottom },
            reachable: lastBox.top >= menuBox.top - 0.5 && lastBox.bottom <= menuBox.bottom + 0.5,
          };
        });
        await settle(page);
        assert.ok(scrolled.scrollTop > 0, `${item.label}：菜单应可滚动到下方内容`);
        assert.match(scrolled.lastText, /滚动模型 60/);
        assert.equal(scrolled.reachable, true, `${item.label}：滚动到底后最后一个选项应完整落在菜单可视区内`);
        assertNoHorizontalOverflow(await readGeometry(page));
      },
    );
  }
});

test("快速模型菜单：键盘焦点在选项间移动，Esc 关闭并把焦点还给触发按钮", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withPage(
    { pathname: "/test/next-lifecycle-harness/index.html?case=models-quick", viewport: { width: 1440, height: 900 }, waitSelector: TRIGGER },
    async ({ page }) => {
      await openQuickMenu(page);
      const active = () => page.evaluate(() => {
        const element = document.activeElement;
        return {
          role: element?.getAttribute("role"),
          text: (element?.textContent || "").trim(),
          testId: element?.getAttribute("data-testid"),
        };
      });
      let current = await active();
      assert.equal(current.role, "option");
      assert.match(current.text, /宿主模型A/);

      await page.keyboard.press("ArrowDown");
      current = await active();
      assert.equal(current.role, "option");
      assert.match(current.text, /宿主模型B/);

      await page.keyboard.press("ArrowUp");
      current = await active();
      assert.match(current.text, /宿主模型A/);

      await page.keyboard.press("End");
      current = await active();
      assert.match(current.text, /自定义模型/, "End 应聚焦最后一个可用按钮");

      await page.keyboard.press("Home");
      current = await active();
      assert.equal(current.role, "option");
      assert.match(current.text, /宿主模型A/);

      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".wb-model-menu"), null, { timeout: 3000 });
      await page.waitForTimeout(80);
      const after = await page.evaluate(() => ({
        open: document.querySelector('[data-testid="dialog-open"]')?.textContent,
        testId: document.activeElement?.getAttribute("data-testid"),
      }));
      assert.equal(after.open, "false");
      assert.equal(after.testId, "open-model", "Esc 关闭后焦点应回到触发按钮");
    },
  );
});

test("快速模型菜单：切到完整设置后恢复普通居中对话框语义并清空快捷定位内联样式", async (t) => {
  if (skipIfNoBrowser(t)) return;
  for (const viewport of [{ width: 390, height: 800 }, { width: 1440, height: 900 }]) {
    await withPage(
      { pathname: "/test/next-lifecycle-harness/index.html?case=models-quick", viewport, waitSelector: TRIGGER },
      async ({ page }) => {
        await openQuickMenu(page);
        await page.locator(".wb-model-options button", { hasText: "自定义模型" }).click();
        await page.waitForSelector('[data-ol-settings-anchor="models:tab:registry"]', { timeout: 5000 });
        await settle(page);
        const full = await readGeometry(page);
        assert.ok(full.dialog, "应切换为完整设置对话框");
        assert.equal(full.dialogClass.includes("wb-model-menu"), false, "完整设置不应再带快捷菜单类");
        assert.match(full.dialogClass, /left-1\/2/);
        assert.match(full.dialogClass, /-translate-x-1\/2/);
        for (const property of ["left", "top", "bottom", "width", "maxHeight"]) {
          assert.equal(full.inline[property], "", `切完整设置后内联样式 ${property} 应被清空`);
        }
        const expectedWidth = viewport.width <= 800 ? viewport.width : Math.min(1040, viewport.width - 48);
        assertNear(full.dialog.width, expectedWidth, 1.2, "完整设置对话框宽度");
        assertNear(full.dialog.left, (viewport.width - full.dialog.width) / 2, 1.2, "完整设置应水平居中");
        assertNear(full.dialog.top, (viewport.height - full.dialog.height) / 2, 1.2, "完整设置应垂直居中");
        assert.ok(full.docScrollWidth <= viewport.width + 0.6, "完整设置不应横向溢出");
        const overlay = await page.evaluate(() => {
          const element = [...document.querySelectorAll("div")].find((candidate) => {
            const style = getComputedStyle(candidate);
            const box = candidate.getBoundingClientRect();
            return (
              style.position === "fixed" &&
              Math.abs(box.width - innerWidth) <= 1 &&
              Math.abs(box.height - innerHeight) <= 1 &&
              candidate.getAttribute("data-state") === "open"
            );
          });
          return element ? { className: element.className } : null;
        });
        assert.ok(overlay && /inset-0/.test(overlay.className), "切回普通对话框应保留模态遮罩层");
      },
    );
  }
});

test("快速模型菜单：锚点移动、窗口滚动与容器滚动都会跟随重定位", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withPage(
    { pathname: "/test/next-lifecycle-harness/index.html?case=models-quick", viewport: { width: 1440, height: 900 }, waitSelector: TRIGGER },
    async ({ page }) => {
      await openQuickMenu(page);
      const initial = await readGeometry(page);
      assertAnchoredToTrigger(initial, { side: "top" });

      const moved = await page.evaluate(() => {
        const composer = document.querySelector(".wb-composer");
        const original = composer.style.cssText;
        composer.style.marginTop = "100px";
        composer.style.marginLeft = "120px";
        return { original };
      });
      await settle(page);
      const afterMove = await readGeometry(page);
      // 分组标题和管理按钮增加了菜单高度，移到上缘后必须翻到下方。
      assert.ok(afterMove.menu.height > afterMove.trigger.top - 16);
      assertAnchoredToTrigger(afterMove, { side: "bottom" });
      assert.ok(afterMove.trigger.x < initial.trigger.x - 50, "锚点应已横向移动");
      assert.ok(afterMove.trigger.y < initial.trigger.y - 100, "锚点应已纵向移动");
      assert.ok(afterMove.menu.x < initial.menu.x, "菜单应跟随锚点横向移动");
      assert.ok(afterMove.menu.y < initial.menu.y, "翻转后菜单应仍跟随锚点上移");

      await page.evaluate((original) => {
        document.querySelector(".wb-composer").style.cssText = original;
      }, moved.original);
      await settle(page);
      const restored = await readGeometry(page);
      assertAnchoredToTrigger(restored, { side: "top" });
      assertNear(restored.menu.x, initial.menu.x, 0.8, "恢复锚点后菜单横向位置应复原");
      assertNear(restored.menu.y, initial.menu.y, 0.8, "恢复锚点后菜单纵向位置应复原");

      // 窗口滚动：把页面撑高后滚动，fixed 菜单必须跟着触发按钮移动而不是停在原处。
      await page.evaluate(() => {
        document.getElementById("root").firstElementChild.style.minHeight = "2400px";
        window.scrollTo(0, 120);
      });
      await settle(page);
      const windowScrolled = await readGeometry(page);
      assert.equal(await page.evaluate(() => Math.round(window.scrollY)), 120);
      assertAnchoredToTrigger(windowScrolled, { side: "top" });
      assertNear(windowScrolled.trigger.y, initial.trigger.y - 120, 1, "窗口滚动后触发按钮应上移 120px");
      assertNear(windowScrolled.menu.y, initial.menu.y - 120, 1, "窗口滚动后菜单应跟随上移 120px");

      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      const windowReset = await readGeometry(page);
      assertAnchoredToTrigger(windowReset, { side: "top" });
      assertNear(windowReset.menu.y, initial.menu.y, 0.8, "窗口滚回顶部后菜单应复原");

      // 内部滚动容器：capture scroll 监听与 rAF 跟随同样要生效。
      const inner = await page.evaluate(() => {
        const root = document.getElementById("root");
        root.style.height = "400px";
        root.style.overflow = "auto";
        root.firstElementChild.style.minHeight = "1600px";
        root.scrollTop = 120;
        return { scrollTop: root.scrollTop };
      });
      await settle(page);
      const containerScrolled = await readGeometry(page);
      assert.equal(inner.scrollTop, 120);
      assertAnchoredToTrigger(containerScrolled, { side: "top" });
      assertNear(containerScrolled.trigger.y, initial.trigger.y - 120, 1, "容器滚动后触发按钮应上移 120px");
      assertNear(containerScrolled.menu.y, initial.menu.y - 120, 1, "容器滚动后菜单应跟随上移 120px");

      await page.evaluate(() => {
        document.getElementById("root").scrollTop = 0;
      });
      await settle(page);
      assertAnchoredToTrigger(await readGeometry(page), { side: "top" });
    },
  );
});

test("快速模型菜单：resize 与 CSS 界面缩放后重定位，恢复后回到原位", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withPage(
    { pathname: "/test/next-lifecycle-harness/index.html?case=models-quick", viewport: { width: 1440, height: 900 }, waitSelector: TRIGGER },
    async ({ page }) => {
      await openQuickMenu(page);
      const initial = await readGeometry(page);
      assertAnchoredToTrigger(initial, { side: "top" });

      await page.setViewportSize({ width: 900, height: 700 });
      await page.waitForTimeout(120);
      await settle(page);
      const medium = await readGeometry(page);
      assertAnchoredToTrigger(medium, { side: "top" });
      assertNear(medium.menu.width, 412, 1.2, "900 宽屏菜单宽度应为 412");

      await page.setViewportSize({ width: 390, height: 800 });
      await page.waitForTimeout(120);
      await settle(page);
      const narrow = await readGeometry(page);
      assertAnchoredToTrigger(narrow, { side: "top" });
      assert.ok(narrow.menu.width <= 390 - 16 + 0.8, "390 宽屏菜单宽度应夹在视口内");
      assert.ok(narrow.menu.right <= 390 - 8 + 0.8 && narrow.menu.left >= 8 - 0.8);

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(120);
      await settle(page);
      const resizedBack = await readGeometry(page);
      assertAnchoredToTrigger(resizedBack, { side: "top" });
      assertNear(resizedBack.menu.x, initial.menu.x, 0.8, "恢复 1440 宽屏后菜单横向位置应复原");
      assertNear(resizedBack.menu.y, initial.menu.y, 0.8, "恢复 1440 宽屏后菜单纵向位置应复原");

      // 应用界面缩放写在 <html> style.zoom 上，不一定触发 window resize；rAF 跟随必须重新换算。
      for (const zoom of [0.8, 1.25]) {
        await page.evaluate((value) => {
          document.documentElement.style.zoom = String(value);
        }, zoom);
        await settle(page);
        const zoomed = await readGeometry(page);
        assertNear(zoomed.cssZoom, zoom, 0.001, `CSS zoom 应生效（${zoom}）`);
        assertAnchoredToTrigger(zoomed, { side: "top" });
        assertNear(zoomed.menu.width, 412 * zoom, 1.5, `zoom=${zoom} 时菜单屏幕宽度应等比缩放`);
        assert.ok(zoomed.trigger.x !== initial.trigger.x, `zoom=${zoom} 时触发按钮屏幕坐标应变化`);
      }

      await page.evaluate(() => {
        document.documentElement.style.zoom = "";
      });
      await settle(page);
      const zoomReset = await readGeometry(page);
      assertAnchoredToTrigger(zoomReset, { side: "top" });
      assertNear(zoomReset.menu.x, initial.menu.x, 0.8, "清除 zoom 后菜单横向位置应复原");
      assertNear(zoomReset.menu.y, initial.menu.y, 0.8, "清除 zoom 后菜单纵向位置应复原");
      assertNear(zoomReset.menu.width, initial.menu.width, 0.8, "清除 zoom 后菜单宽度应复原");
    },
  );
});

test("快速模型菜单：关闭与打开态卸载都会清理 rAF、监听、ResizeObserver 与内联定位", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const installSpies = (page) =>
    page.evaluate(() => {
      window.__cleanupSpy = {
        roCreated: 0,
        roDisconnected: 0,
        rafScheduled: 0,
        rafCancelled: 0,
        added: [],
        removed: [],
        vvAdded: [],
        vvRemoved: [],
      };
      const spy = window.__cleanupSpy;
      const OriginalResizeObserver = window.ResizeObserver;
      window.ResizeObserver = class extends OriginalResizeObserver {
        constructor(callback) {
          super(callback);
          spy.roCreated += 1;
        }
        disconnect() {
          spy.roDisconnected += 1;
          return super.disconnect();
        }
      };
      const originalRequest = window.requestAnimationFrame.bind(window);
      const originalCancel = window.cancelAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) => {
        spy.rafScheduled += 1;
        return originalRequest(callback);
      };
      window.cancelAnimationFrame = (id) => {
        spy.rafCancelled += 1;
        return originalCancel(id);
      };
      const originalAdd = window.addEventListener.bind(window);
      const originalRemove = window.removeEventListener.bind(window);
      const captureFlag = (options) => Boolean(options === true || (options && options.capture));
      window.addEventListener = (type, listener, options) => {
        spy.added.push(`${type}:${captureFlag(options)}`);
        return originalAdd(type, listener, options);
      };
      window.removeEventListener = (type, listener, options) => {
        spy.removed.push(`${type}:${captureFlag(options)}`);
        return originalRemove(type, listener, options);
      };
      if (window.visualViewport) {
        const vv = window.visualViewport;
        const vvAdd = vv.addEventListener.bind(vv);
        const vvRemove = vv.removeEventListener.bind(vv);
        vv.addEventListener = (type, listener, options) => {
          spy.vvAdded.push(type);
          return vvAdd(type, listener, options);
        };
        vv.removeEventListener = (type, listener, options) => {
          spy.vvRemoved.push(type);
          return vvRemove(type, listener, options);
        };
      }
    });

  const readSpy = (page) =>
    page.evaluate(() => ({
      ...window.__cleanupSpy,
      added: window.__cleanupSpy.added.slice(),
      removed: window.__cleanupSpy.removed.slice(),
      vvAdded: window.__cleanupSpy.vvAdded.slice(),
      vvRemoved: window.__cleanupSpy.vvRemoved.slice(),
    }));

  const assertCleanedUp = (spy, label) => {
    assert.ok(spy.roCreated >= 1, `${label}：打开期间应创建 ResizeObserver（实际 ${spy.roCreated}）`);
    assert.equal(
      spy.roCreated - spy.roDisconnected,
      0,
      `${label}：清理后不应遗留未断开的 ResizeObserver（created=${spy.roCreated}, disconnected=${spy.roDisconnected}）`,
    );
    assert.ok(spy.added.includes("resize:false"), `${label}：打开期间应监听 window resize`);
    assert.ok(spy.added.includes("scroll:true"), `${label}：打开期间应以 capture 监听滚动`);
    for (const added of spy.added) {
      const remaining = spy.added.filter((item) => item === added).length - spy.removed.filter((item) => item === added).length;
      assert.equal(remaining, 0, `${label}：window 监听 ${added} 不应残留（remaining=${remaining}）`);
    }
    for (const added of spy.vvAdded) {
      const remaining = spy.vvAdded.filter((item) => item === added).length - spy.vvRemoved.filter((item) => item === added).length;
      assert.equal(remaining, 0, `${label}：visualViewport 监听 ${added} 不应残留（remaining=${remaining}）`);
    }
    assert.ok(spy.rafScheduled > 0, `${label}：打开期间应调度过 rAF 跟随`);
    assert.ok(spy.rafCancelled >= 1, `${label}：清理时应取消挂起的 rAF`);
  };

  await withPage(
    { pathname: "/test/next-lifecycle-harness/index.html?case=models-quick", viewport: { width: 1440, height: 900 }, waitSelector: TRIGGER },
    async ({ page }) => {
      await installSpies(page);
      await openQuickMenu(page);
      const whileOpen = await readSpy(page);
      assert.ok(whileOpen.roCreated - whileOpen.roDisconnected >= 1, "打开时 ResizeObserver 应处于活跃状态");
      assert.ok(whileOpen.rafScheduled >= 1, "打开时 rAF 跟随应已启动");

      await closeQuickMenuWithEscape(page);
      await page.waitForTimeout(120);
      const afterClose = await readSpy(page);
      assertCleanedUp(afterClose, "Esc 关闭");
      const scheduledAfterClose = afterClose.rafScheduled;
      await page.waitForTimeout(250);
      const settledSpy = await readSpy(page);
      assert.equal(settledSpy.rafScheduled, scheduledAfterClose, "关闭后 rAF 跟随循环不应继续调度");

      // 关闭后继续 resize/缩放/移动锚点：不得有残留监听触发的回调或页面错误。
      await page.setViewportSize({ width: 1100, height: 760 });
      await page.evaluate(() => {
        document.documentElement.style.zoom = "0.9";
        const composer = document.querySelector(".wb-composer");
        composer.style.marginTop = "120px";
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(150);
      const afterNoise = await readSpy(page);
      assert.equal(afterNoise.rafScheduled, scheduledAfterClose, "关闭后 resize/缩放/滚动不应重新启动定位循环");
      assert.equal(await page.evaluate(() => Boolean(document.querySelector(".wb-model-menu"))), false);
    },
  );

  await withPage(
    { pathname: "/test/next-lifecycle-harness/index.html?case=models-quick", viewport: { width: 1440, height: 900 }, waitSelector: TRIGGER },
    async ({ page }) => {
      await installSpies(page);
      await openQuickMenu(page);
      await page.evaluate(() => window.__harness.unmount());
      await page.waitForFunction(() => document.getElementById("root").childElementCount === 0, null, { timeout: 3000 });
      await page.waitForTimeout(120);
      const afterUnmount = await readSpy(page);
      assertCleanedUp(afterUnmount, "打开态卸载");
      const scheduledAfterUnmount = afterUnmount.rafScheduled;
      await page.waitForTimeout(250);
      const settledSpy = await readSpy(page);
      assert.equal(settledSpy.rafScheduled, scheduledAfterUnmount, "卸载后 rAF 跟随循环不应继续调度");
    },
  );
});

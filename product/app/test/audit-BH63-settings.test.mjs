import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { launchBrowser, startAppServer } from "./helpers/browser.mjs";

// 静态索引命中并不保证点选时懒加载的目标页能找到那一行；只切到页头也不算命中。
// 两轮复用同一临时浏览器上下文，录制的键位必须跨语言、切页和刷新继续派发。
test("BH63 设置六页跨语言定位到真实行，改键后切换语言、取消录制与重载不丢绑定", { timeout: 60000 }, async t => {
  const browser = await launchBrowser();
  assert.ok(browser.available, browser.reason);
  t.after(() => browser.close());
  const server = await startAppServer(fileURLToPath(new URL("../", import.meta.url)));
  t.after(() => server.close());
  const { page, context, errors } = await browser.newPage({ width: 1180, height: 760 }, () => {
  try {
    localStorage.setItem("openlumind.layoutChosen.v1", "1");
    if (!localStorage.getItem("openlumind.ui-mode")) localStorage.setItem("openlumind.ui-mode", "ide");
  } catch {}
});
  t.after(() => context.close());
  // 冷启动可能仍在预构建 Vite 依赖。导航沿用浏览器预算，不把它算进单次控件交互时间。
  page.setDefaultNavigationTimeout(30000);
  page.setDefaultTimeout(8000);
  await page.goto(`${server.url}/src-next/index.html`, { waitUntil: "domcontentloaded" });
  await page.locator('.wb-frame button[aria-label="设置"]').click();
  await page.getByRole("menu").getByRole("menuitem", { name: "设置", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const search = dialog.getByRole("searchbox");
  const shortcut = dialog.locator('[data-ol-settings-anchor="shortcuts:action:file.settings"]');
  const binding = "Control+Shift+y";
  const rows = [
    ["agent", "实时跟随", "Follow in real time"],
    ["security", "高危命令拦截", "Dangerous command blocking"],
    ["appearance", "正文字号", "Body font size"],
    ["editor", "编辑器字号", "Editor font size"],
    ["about", "应用版本", "App version"],
    ["shortcuts", "打开设置", "Open Settings"],
  ];
  for (const english of [false, true]) {
    if (english) {
      await search.fill("");
      await dialog.locator('[data-ol-tab-id="general"]').click();
      await dialog.getByRole("button", { name: "软件语言", exact: true }).click();
      await dialog.getByRole("option", { name: "English (en-US)" }).click();
      await page.locator('html[lang="en-US"]').waitFor();
    }
    for (const [id, zh, en] of rows) {
      const target = english ? en : zh;
      await search.fill(english ? zh : en);
      await dialog.getByRole("option").getByText(target, { exact: true }).click();
      await page.locator(`[data-ol-settings-page="${id}"]`).waitFor();
      if (id === "shortcuts") {
        await shortcut.locator("button:focus").waitFor();
        assert.equal(await shortcut.getAttribute("data-ol-settings-revealed"), "shortcuts:action:file.settings");
      } else {
        // 实际定位会给目标行播放高亮动画。检查目标而非仅断言页面包含同名文案。
        await page.waitForFunction(label => [...document.querySelectorAll("[data-settings-row-label]")].some(row =>
          row.dataset.settingsRowLabel === label && row.getAnimations().length && row.getBoundingClientRect().height > 0), target);
      }
    }
    const edit = shortcut.getByRole("button");
    await edit.click();
    await shortcut.locator('[data-shortcut-recording="true"]').waitFor();
    await page.keyboard.press(english ? "Escape" : binding);
    await shortcut.locator(".shortcut-row__badge").waitFor();
    assert.equal((await shortcut.locator("kbd").allTextContents()).at(-1), "Y");
    assert.equal(await edit.getAttribute("data-shortcut-recording"), null);
  }
  await page.reload();
  await page.locator(".wb-composer").waitFor();
  await page.keyboard.press(binding);
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  assert.deepEqual(errors, []);
});

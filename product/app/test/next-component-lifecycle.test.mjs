// Next 真实组件生命周期回归（ModelDialog / ModelsWorkspace 与 WorkflowPanel）。
//
// 复用 H2 的真实浏览器夹具机制：Vite 源码服务 + 独立无头 Chromium（临时 profile），
// 直接挂载 src-next 真实组件，不用源码字符串断言替代运行行为。
// 夹具只用内存 ModelStore 与隔离内存执行器，不接真实网关、模型、凭据或工具。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { launchBrowser, startAppServer } from "./helpers/browser.mjs";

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

async function openHarness(query, waitForSelector) {
  const { context, page, errors } = await browser.newPage({ width: 1440, height: 900 });
  await page.goto(`${server.url}/test/next-lifecycle-harness/index.html?${query}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForSelector(waitForSelector, { timeout: 30_000 });
  await page.waitForFunction(
    () => getComputedStyle(document.documentElement).getPropertyValue("--ol-ink").trim().length > 0,
    null,
    { timeout: 15_000 },
  );
  return { context, page, errors };
}

async function withHarness(query, waitForSelector, fn) {
  const opened = await openHarness(query, waitForSelector);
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

async function bodyText(page) {
  return page.evaluate(() => document.body.innerText);
}

async function waitForText(page, text, timeout = 5000) {
  try {
    await page.waitForFunction((needle) => document.body.innerText.includes(needle), text, { timeout });
  } catch {
    const current = (await bodyText(page)).replace(/\s+/g, " ").slice(0, 600);
    throw new Error(`等待页面文本「${text}」超时；当前页面：${current}`);
  }
}

async function waitForNoText(page, text, timeout = 5000) {
  try {
    await page.waitForFunction((needle) => !document.body.innerText.includes(needle), text, { timeout });
  } catch {
    const current = (await bodyText(page)).replace(/\s+/g, " ").slice(0, 600);
    throw new Error(`页面文本「${text}」应消失但仍存在；当前页面：${current}`);
  }
}

function modelProbeState(page) {
  return page.evaluate(() => {
    const { probe, hostStore } = window.__harness;
    const owned = probe.instances.filter((store) => store !== hostStore);
    return {
      total: probe.instances.length,
      hostDisposed: probe.disposed.includes(hostStore),
      ownedCount: owned.length,
      ownedDisposed: owned.filter((store) => probe.disposed.includes(store)).length,
      liveOwnedCount: owned.filter((store) => !probe.disposed.includes(store)).length,
    };
  });
}

function replaceHostModels(page, modelKeys) {
  return page.evaluate((keys) => {
    const { hostStore, models } = window.__harness;
    const notified = [];
    const unsubscribe = hostStore.subscribe(() => notified.push(1));
    hostStore.replaceModels(keys.map((key) => models[key]));
    unsubscribe();
    return {
      notified: notified.length,
      ids: hostStore.getSnapshot().models.map((item) => item.id),
      activeId: hostStore.getSnapshot().activeModelId,
    };
  }, modelKeys);
}

function replaceOwnedModels(page, ownedIndex, modelKeys) {
  return page.evaluate(
    ({ index, keys }) => {
      const { probe, hostStore, models } = window.__harness;
      const owned = probe.instances.filter((store) => store !== hostStore);
      const store = owned[index];
      if (!store) return { ok: false, count: owned.length };
      const notified = [];
      const unsubscribe = store.subscribe(() => notified.push(1));
      store.replaceModels(keys.map((key) => models[key]));
      unsubscribe();
      return {
        ok: true,
        count: owned.length,
        notified: notified.length,
        disposed: probe.disposed.includes(store),
      };
    },
    { index: ownedIndex, keys: modelKeys },
  );
}

function waitForRootEmpty(page) {
  return page.waitForFunction(
    () => document.getElementById("root").childElementCount === 0,
    null,
    { timeout: 3000 },
  );
}

async function installSideEffectSpy(page) {
  await page.evaluate(() => {
    window.__olNetworkCalls = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      window.__olNetworkCalls.push(`fetch:${String(args[0])}`);
      return originalFetch(...args);
    };
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      window.__olNetworkCalls.push(`xhr:${String(url)}`);
      return originalOpen.call(this, method, url, ...rest);
    };
    window.__olStorageSnapshot = JSON.stringify(Object.entries(localStorage).sort());
  });
}

async function readSideEffects(page) {
  return page.evaluate(() => ({
    network: window.__olNetworkCalls.slice(),
    storageUnchanged:
      JSON.stringify(Object.entries(localStorage).sort()) === window.__olStorageSnapshot,
  }));
}

test("ModelDialog：外部 store 撤销后卸载，不得释放宿主实例或继续绑定宿主模型", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=models&external=host&strict=0",
    '[data-ol-settings-anchor="models:tab:registry"]',
    async ({ page }) => {
      await waitForText(page, "宿主模型A");
      let probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "外部实例存在时组件不得处置宿主实例");
      assert.equal(probe.ownedCount, 0, "外部实例存在时组件不应自建 ModelStore");

      await page.evaluate(() => window.__harness.setExternal("none"));
      await waitForText(page, "还没有自定义模型");
      await waitForNoText(page, "宿主模型A");
      probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "撤销外部 store 不得释放宿主实例");
      assert.equal(probe.ownedCount, 1, "撤销外部 store 后应新建一个组件自建实例");
      assert.equal(probe.ownedDisposed, 0, "新建的组件自建实例应处于存活状态");

      const hostUpdate = await replaceHostModels(page, ["a", "b", "c"]);
      assert.ok(hostUpdate.notified >= 1, "宿主 store 应仍可通知订阅者");
      await page.waitForTimeout(120);
      assert.equal(
        (await bodyText(page)).includes("宿主模型C"),
        false,
        "撤销外部 store 后界面不应再跟随宿主实例",
      );

      const ownedUpdate = await replaceOwnedModels(page, 0, ["ownedOne"]);
      assert.equal(ownedUpdate.ok, true);
      assert.ok(ownedUpdate.notified >= 1, "组件自建实例的订阅应正常工作");
      await waitForText(page, "自建模型一");

      await page.evaluate(() => window.__harness.unmount());
      await waitForRootEmpty(page);
      await page.waitForFunction(
        () => {
          const { probe: current, hostStore } = window.__harness;
          const owned = current.instances.filter((store) => store !== hostStore);
          return owned.length === 1 && current.disposed.includes(owned[0]);
        },
        null,
        { timeout: 3000 },
      ).catch(() => {
        throw new Error("卸载后组件自建实例应被释放");
      });
      probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "卸载后宿主实例不得被释放");
      assert.equal(probe.ownedDisposed, 1, "卸载时应释放组件自建实例");
      const afterUnmountUpdate = await replaceHostModels(page, ["a"]);
      assert.ok(afterUnmountUpdate.notified >= 1, "卸载后宿主 store 订阅仍应工作");
    },
  );
});

test("ModelDialog：无外部 → 外部 → 无外部时释放旧自建实例且不复用已 dispose 对象", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=models&external=none&strict=0",
    '[data-ol-settings-anchor="models:tab:registry"]',
    async ({ page }) => {
      await page.waitForFunction(
        () => {
          const { probe, hostStore } = window.__harness;
          return probe.instances.filter((store) => store !== hostStore).length === 1;
        },
        null,
        { timeout: 3000 },
      ).catch(() => {
        throw new Error("无外部 store 时组件应创建初始自建实例");
      });
      await waitForText(page, "还没有自定义模型");
      let probe = await modelProbeState(page);
      assert.equal(probe.ownedCount, 1);
      assert.equal(probe.ownedDisposed, 0);

      const firstOwnedUpdate = await replaceOwnedModels(page, 0, ["ownedOne"]);
      assert.ok(firstOwnedUpdate.notified >= 1);
      await waitForText(page, "自建模型一");

      await page.evaluate(() => window.__harness.setExternal("host"));
      await waitForText(page, "宿主模型A");
      await waitForNoText(page, "自建模型一");
      await page.waitForFunction(
        () => {
          const { probe: current, hostStore } = window.__harness;
          const owned = current.instances.filter((store) => store !== hostStore);
          return owned.length === 1 && current.disposed.includes(owned[0]);
        },
        null,
        { timeout: 3000 },
      ).catch(() => {
        throw new Error("切换到外部 store 时，使用结束的组件自建实例应被释放");
      });
      probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "切入外部 store 不得释放宿主实例");

      const hostUpdate = await replaceHostModels(page, ["a", "c"]);
      assert.ok(hostUpdate.notified >= 1);
      await waitForText(page, "宿主模型C");

      // 清掉旧自建实例写入的浏览器缓存，确保撤回外部 store 后看到的是新实例的真实初始快照；
      // 若错误复用已 dispose 的旧实例，它内存中的「自建模型一」仍会显示出来。
      await page.evaluate(() => localStorage.removeItem("openlumind.models.registry.v1"));
      await page.evaluate(() => window.__harness.setExternal("none"));
      await page.waitForFunction(
        () => {
          const { probe: current, hostStore } = window.__harness;
          return current.instances.filter((store) => store !== hostStore).length === 2;
        },
        null,
        { timeout: 3000 },
      ).catch(async () => {
        const current = (await bodyText(page)).replace(/\s+/g, " ").slice(0, 400);
        throw new Error(`撤销外部 store 后应新建自建实例而非复用已 dispose 对象；当前页面：${current}`);
      });
      await waitForText(page, "还没有自定义模型");
      await waitForNoText(page, "宿主模型C");
      probe = await modelProbeState(page);
      assert.equal(probe.ownedCount, 2);
      assert.equal(probe.ownedDisposed, 1, "只有已结束使用的旧自建实例应被释放");
      assert.equal(probe.liveOwnedCount, 1, "应恰有一个新创建且存活的组件自建实例");

      await replaceOwnedModels(page, 0, ["stale"]);
      await page.waitForTimeout(120);
      assert.equal(
        (await bodyText(page)).includes("已释放旧模型"),
        false,
        "已 dispose 的旧实例不得被复用或驱动界面",
      );

      const secondOwnedUpdate = await replaceOwnedModels(page, 1, ["ownedTwo"]);
      assert.equal(secondOwnedUpdate.disposed, false);
      assert.ok(secondOwnedUpdate.notified >= 1, "新自建实例的订阅应正常工作");
      await waitForText(page, "自建模型二");

      await page.evaluate(() => window.__harness.unmount());
      await waitForRootEmpty(page);
      await page.waitForFunction(
        () => {
          const { probe: current, hostStore } = window.__harness;
          const owned = current.instances.filter((store) => store !== hostStore);
          return owned.length === 2 && owned.every((store) => current.disposed.includes(store));
        },
        null,
        { timeout: 3000 },
      ).catch(() => {
        throw new Error("卸载后所有组件自建实例都应被释放");
      });
      probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "宿主实例始终归调用方，任何阶段都不得释放");
    },
  );
});

test("ModelDialog：StrictMode 外部 store 挂载/切换/卸载都不释放宿主实例，订阅持续有效", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=models&external=host&strict=1",
    '[data-ol-settings-anchor="models:tab:registry"]',
    async ({ page }) => {
      await waitForText(page, "宿主模型A");
      await page.waitForTimeout(80);
      let probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "StrictMode 挂载不得释放宿主实例");
      assert.equal(probe.ownedCount, 0);

      const hostUpdate = await replaceHostModels(page, ["b", "c"]);
      assert.ok(hostUpdate.notified >= 1);
      await waitForText(page, "宿主模型C");

      await page.evaluate(() => window.__harness.setExternal("none"));
      await waitForText(page, "还没有自定义模型");
      await waitForNoText(page, "宿主模型C");
      probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "StrictMode 下撤销外部 store 不得释放宿主实例");
      assert.equal(probe.ownedCount, 1);
      assert.equal(probe.ownedDisposed, 0);

      await replaceOwnedModels(page, 0, ["ownedOne"]);
      await waitForText(page, "自建模型一");

      await page.evaluate(() => window.__harness.unmount());
      await waitForRootEmpty(page);
      await page.waitForFunction(
        () => {
          const { probe: current, hostStore } = window.__harness;
          const owned = current.instances.filter((store) => store !== hostStore);
          return owned.length === 1 && current.disposed.includes(owned[0]);
        },
        null,
        { timeout: 3000 },
      ).catch(() => {
        throw new Error("StrictMode 切换后卸载应释放组件自建实例");
      });
      probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "StrictMode 卸载后宿主实例仍不得被释放");
      const afterUnmount = await replaceHostModels(page, ["a"]);
      assert.ok(afterUnmount.notified >= 1, "StrictMode 卸载后宿主订阅仍应有效");
    },
  );
});

test("ModelDialog：StrictMode 无外部 store 时 effect 重建后界面绑定新建活实例且订阅有效", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=models&external=none&strict=1",
    '[data-ol-settings-anchor="models:tab:registry"]',
    async ({ page }) => {
      const probe = await modelProbeState(page);
      assert.equal(probe.hostDisposed, false, "未注入宿主实例时也不得释放宿主");
      assert.equal(probe.liveOwnedCount, 1, "StrictMode effect 重建后应恰有一个存活的组件自建实例");
      assert.ok(probe.ownedDisposed >= 1, "StrictMode 清理阶段的旧自建实例应被释放，不得复用到界面");

      const liveUpdate = await page.evaluate(() => {
        const { probe: current, hostStore, models } = window.__harness;
        const owned = current.instances.filter((store) => store !== hostStore);
        const live = owned.find((store) => !current.disposed.includes(store));
        if (!live) return { ok: false };
        const notified = [];
        const unsubscribe = live.subscribe(() => notified.push(1));
        live.replaceModels([models.ownedOne]);
        unsubscribe();
        return { ok: true, notified: notified.length, disposed: current.disposed.includes(live) };
      });
      assert.equal(liveUpdate.ok, true, "应存在存活的组件自建实例");
      assert.ok(liveUpdate.notified >= 1, "存活自建实例的订阅应有效");
      await waitForText(page, "自建模型一");

      const disposedKey = await page.evaluate(() => {
        const { probe: current, hostStore, models } = window.__harness;
        const owned = current.instances.filter((store) => store !== hostStore);
        const dead = owned.find((store) => current.disposed.includes(store));
        if (!dead) return null;
        dead.replaceModels([models.stale]);
        return "stale";
      });
      if (disposedKey) {
        await page.waitForTimeout(100);
        assert.equal(
          (await bodyText(page)).includes("已释放旧模型"),
          false,
          "StrictMode 已释放的旧实例不得影响界面",
        );
      }

      await page.evaluate(() => window.__harness.unmount());
      await waitForRootEmpty(page);
      await page.waitForFunction(
        () => {
          const { probe: current, hostStore } = window.__harness;
          const owned = current.instances.filter((store) => store !== hostStore);
          return owned.length > 0 && owned.every((store) => current.disposed.includes(store));
        },
        null,
        { timeout: 3000 },
      ).catch(() => {
        throw new Error("StrictMode 卸载后所有组件自建实例都应被释放，不能遗留孤儿实例");
      });
      const after = await modelProbeState(page);
      assert.equal(after.hostDisposed, false);
      assert.equal(after.liveOwnedCount, 0);
    },
  );
});

test("ModelsSettingsView：设置搜索定位仍能切页签、聚焦真实控件并高亮（外部与自建实例）", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const cases = [
    {
      query: "case=models-anchor&external=host&anchor=models:field:displayName&tab=editor",
      anchor: "models:field:displayName",
      selector: '[data-ol-settings-anchor="models:field:displayName"]',
      tabAnchor: "models",
      label: "编辑器字段定位（外部 store）",
    },
    {
      query: "case=models-anchor&external=none&anchor=models:field:displayName&tab=editor",
      anchor: "models:field:displayName",
      selector: '[data-ol-settings-anchor="models:field:displayName"]',
      tabAnchor: "models",
      label: "编辑器字段定位（组件自建实例）",
    },
    {
      query: "case=models-anchor&external=host&anchor=models:discover:local&tab=discover",
      anchor: "models:discover:local",
      selector: '[data-ol-settings-anchor="models:discover:local"]',
      tabAnchor: "api",
      label: "一键发现按钮定位",
    },
  ];
  for (const item of cases) {
    await withHarness(item.query, item.selector, async ({ page }) => {
      await page.waitForFunction(
        ({ selector, anchor }) => {
          const el = document.querySelector(selector);
          return Boolean(el && el.getAttribute("data-ol-settings-revealed") === anchor);
        },
        { selector: item.selector, anchor: item.anchor },
        { timeout: 5000 },
      ).catch(() => {
        throw new Error(`${item.label}：设置定位未展开并标记锚点 ${item.selector}`);
      });
      const state = await page.evaluate(
        ({ selector, tabAnchor }) => {
          const el = document.querySelector(selector);
          const tab = document.querySelector(`.cm-nav [data-pane="${tabAnchor}"]`);
          return {
            focused: document.activeElement === el,
            revealed: el?.getAttribute("data-ol-settings-revealed"),
            highlighted: el?.getAttribute("data-ol-settings-highlight"),
            tabSelected:
              tab?.getAttribute("aria-current"),
          };
        },
        { selector: item.selector, tabAnchor: item.tabAnchor },
      );
      assert.equal(state.focused, true, `${item.label}：锚点应获得真实焦点`);
      assert.equal(state.revealed, item.anchor, `${item.label}：应写入定位标记`);
      assert.equal(state.highlighted, "1", `${item.label}：应写入高亮标记`);
      assert.ok(
        state.tabSelected === "page",
        `${item.label}：应切换到对应子页签，实际 ${state.tabSelected}`,
      );
    });
  }
});

test("ModelDialog：输入栏快速模型菜单可选择、切到自定义模型管理、关闭后再次打开正常", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness("case=models-quick", '[data-testid="open-model"]', async ({ page }) => {
    await installSideEffectSpy(page);
    const openButton = page.locator('[data-testid="open-model"]');
    await openButton.focus();
    await openButton.click();
    await page.waitForSelector(".wb-model-menu");
    await page.waitForSelector('.wb-model-options [role="listbox"]');
    const firstMenu = await page.evaluate(() => {
      const options = [...document.querySelectorAll('.wb-model-options [role="option"]')];
      return {
        labels: options.map((el) => el.textContent.trim()),
        selected: options.map((el) => el.getAttribute("aria-selected")),
        quickClass: document.querySelector('[role="dialog"]')?.className ?? "",
      };
    });
    assert.equal(firstMenu.labels.length, 2);
    assert.match(firstMenu.labels[0], /宿主模型A/);
    assert.match(firstMenu.labels[1], /宿主模型B/);
    assert.deepEqual(firstMenu.selected, ["true", "false"]);
    assert.match(firstMenu.quickClass, /wb-model-menu/);

    await page.locator('.wb-model-options [role="option"]', { hasText: "宿主模型B" }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="dialog-open"]')?.textContent === "false",
      null,
      { timeout: 3000 },
    );
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, {
      timeout: 3000,
    });
    const activeAfterPick = await page.evaluate(
      () => window.__harness.hostStore.getSnapshot().activeModelId,
    );
    assert.equal(activeAfterPick, "host-b", "快速菜单选择应真正切换宿主 store 当前模型");

    await openButton.focus();
    await openButton.click();
    await page.waitForSelector(".wb-model-menu");
    const reopenedSelected = await page.evaluate(() =>
      [...document.querySelectorAll('.wb-model-options [role="option"]')].map((el) => ({
        text: el.textContent.trim(),
        selected: el.getAttribute("aria-selected"),
      })),
    );
    assert.equal(reopenedSelected[1].selected, "true", "再次打开应保持当前选中模型");
    await page.locator(".wb-model-options button", { hasText: "自定义模型" }).click();
    await page.waitForSelector('[data-ol-settings-anchor="models:tab:registry"]');
    assert.deepEqual(await page.locator(".cm-nav__name").allTextContents(), ["接口","发送方式","模型","价格与上下文"]);
    await page.locator('.cm-nav [data-pane="models"]').click();
    await page.getByLabel("自己填模型名").fill("first；second, first");
    await page.getByRole("button", {name:"加入",exact:true}).click();
    assert.equal(await page.locator(".cm-mrow input:checked").count(), 3);
    await page.locator('[data-ol-settings-anchor="models:tab:registry"]').click();
    await waitForText(page, "宿主模型A");

    const updated = await replaceHostModels(page, ["a", "b", "c"]);
    assert.ok(updated.notified >= 1);
    await waitForText(page, "宿主模型C");
    assert.equal(await page.locator(".cm-row").count(), 3);
    await page.locator(".cm-edit").first().click();
    await page.getByRole("button", {name:"取消编辑"}).click();
    await page.locator('.cm-head [data-ol-settings-anchor="models:tab:registry"]').click();
    await page.locator(".cm-del").first().click();
    await page.getByRole("button", {name:"取消",exact:true}).click();
    assert.equal(await page.locator(".cm-row").count(), 3);

    await page.getByRole("button", {name:"关闭自定义模型"}).click();
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, {
      timeout: 3000,
    });
    const hostProbe = await modelProbeState(page);
    assert.equal(hostProbe.hostDisposed, false, "关闭弹窗不得释放宿主模型 store");

    await openButton.focus();
    await openButton.click();
    await page.waitForSelector(".wb-model-menu");
    const thirdMenu = await page.evaluate(() => ({
      options: [...document.querySelectorAll('.wb-model-options [role="option"]')].map((el) => ({
        text: el.textContent.trim(),
        selected: el.getAttribute("aria-selected"),
      })),
      menuClass: document.querySelector('[role="dialog"]')?.className ?? "",
    }));
    assert.equal(thirdMenu.options.length, 3, "关闭再打开后快速菜单应读到更新后的 3 个模型");
    assert.match(thirdMenu.options[2].text, /宿主模型C/);
    assert.equal(thirdMenu.options[1].selected, "true");
    assert.match(thirdMenu.menuClass, /wb-model-menu/);

    const sideEffects = await readSideEffects(page);
    assert.deepEqual(sideEffects.network, [], "快速模型菜单全程不得发起真实网络请求");
    assert.equal(sideEffects.storageUnchanged, true);
  });
});

function workflowRecords(page) {
  return page.evaluate(() =>
    window.__harness.workflowRecords.map((record) => ({
      type: record.type,
      command: record.command,
      abortedAtStart: record.abortedAtStart,
      aborted: record.aborted,
      abortReason: record.abortReason,
      settled: record.settledAt !== null,
    })),
  );
}

function attachLateRequestSpy(page) {
  const late = [];
  page.on("request", (request) => {
    const url = request.url();
    if (url.endsWith("/favicon.ico")) return;
    late.push(url);
  });
  return late;
}

test("WorkflowPanel：隔离内存执行器按顺序跑完全部步骤（正例，无真实工具副作用）", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow&mode=fast",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await installSideEffectSpy(page);
      const lateRequests = attachLateRequestSpy(page);
      await page.locator('[data-testid="workflow-panel"] button', { hasText: "运行工作流" }).click();
      await page.waitForFunction(
        () => window.__harness.workflowRecords.length === 3,
        null,
        { timeout: 5000 },
      ).catch(() => {
        throw new Error("内存执行器应依次执行 3 个步骤");
      });
      await waitForText(page, "完成：ok=true");
      const records = await workflowRecords(page);
      assert.deepEqual(
        records.map((record) => record.command),
        ["mem-step-one", "mem-step-two", "mem-step-three"],
      );
      assert.equal(records.every((record) => record.aborted === false), true);
      assert.equal(records.every((record) => record.settled === true), true);
      const sideEffects = await readSideEffects(page);
      assert.deepEqual(sideEffects.network, [], "隔离内存执行器不得发起真实网络调用");
      assert.deepEqual(lateRequests, [], "工作流运行期间不应产生额外页面请求");
      assert.equal(sideEffects.storageUnchanged, true);
      const text = await bodyText(page);
      assert.ok(text.includes("done"), "步骤回执应显示 done 状态");
      assert.ok(text.includes("完成：ok=true"));
    },
  );
});

test("WorkflowPanel：运行中手动取消会中止当前步骤且不执行后续步骤", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow&mode=hang",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await installSideEffectSpy(page);
      const lateRequests = attachLateRequestSpy(page);
      await page.locator('[data-testid="workflow-panel"] button', { hasText: "运行工作流" }).click();
      await page.waitForFunction(
        () => window.__harness.workflowRecords.length === 1,
        null,
        { timeout: 5000 },
      );
      await waitForText(page, "执行中...");
      await page.locator('[data-testid="workflow-panel"] button', { hasText: /^取消$/ }).click();
      await page.waitForFunction(
        () => window.__harness.workflowRecords[0]?.aborted === true,
        null,
        { timeout: 5000 },
      ).catch(() => {
        throw new Error("手动取消应中止当前步骤信号的 AbortSignal");
      });
      await page.waitForTimeout(200);
      const records = await workflowRecords(page);
      assert.equal(records.length, 1, "取消后不得再调度后续步骤");
      assert.equal(records[0].command, "mem-step-one");
      assert.equal(records[0].aborted, true);
      assert.equal(records[0].abortReason, "user-cancelled");
      assert.equal(records[0].settled, true);
      await waitForText(page, "已取消");
      assert.ok(await page.locator('[data-testid="workflow-panel"]').count() === 1);
      const sideEffects = await readSideEffects(page);
      assert.deepEqual(sideEffects.network, []);
      assert.deepEqual(lateRequests, []);
      assert.equal(sideEffects.storageUnchanged, true);
    },
  );
});

test("WorkflowPanel：运行中卸载会真实中止执行器，确认无后续步骤与真实工具副作用（含 StrictMode）", async (t) => {
  if (skipIfNoBrowser(t)) return;
  for (const strict of [0, 1]) {
    await withHarness(
      `case=workflow&mode=hang&strict=${strict}`,
      '[data-testid="workflow-panel"]',
      async ({ page }) => {
        await installSideEffectSpy(page);
        const lateRequests = attachLateRequestSpy(page);
        await page.locator('[data-testid="workflow-panel"] button', { hasText: "运行工作流" }).click();
        await page.waitForFunction(
          () => window.__harness.workflowRecords.length === 1,
          null,
          { timeout: 5000 },
        );
        await waitForText(page, "执行中...");
        await page.locator('[data-testid="unmount-workflow"]').click();
        await page.waitForFunction(
          () => !document.querySelector('[data-testid="workflow-panel"]'),
          null,
          { timeout: 5000 },
        );
        await page.waitForFunction(
          () =>
            window.__harness.workflowRecords[0]?.aborted === true &&
            window.__harness.workflowRecords[0]?.abortReason === "panel-unmounted",
          null,
          { timeout: 5000 },
        ).catch(async () => {
          const records = await workflowRecords(page);
          throw new Error(`strict=${strict}: 卸载面板应中止运行中的步骤信号，实际记录 ${JSON.stringify(records)}`);
        });
        await page.waitForTimeout(250);
        const records = await workflowRecords(page);
        assert.equal(records.length, 1, `strict=${strict}: 卸载后不得执行后续步骤`);
        assert.equal(records[0].command, "mem-step-one");
        assert.equal(records[0].aborted, true);
        assert.equal(records[0].abortReason, "panel-unmounted");
        assert.equal(records[0].settled, true);
        assert.equal(records.some((record) => record.command === "mem-step-two"), false);
        assert.equal(records.some((record) => record.command === "mem-step-three"), false);
        const sideEffects = await readSideEffects(page);
        assert.deepEqual(sideEffects.network, [], `strict=${strict}: 不得产生真实网络副作用`);
        assert.deepEqual(lateRequests, [], `strict=${strict}: 运行期间不应产生额外页面请求`);
        assert.equal(sideEffects.storageUnchanged, true);
      },
    );
  }
});

test("WorkflowPanel：项目切换立即清空旧脚本，迟到扫描不能回填，运行中上下文变化会取消", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow-context&mode=hang",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await page.evaluate(() => {
        window.__harness.setWorkflowContext?.({
          workspaceRoot: "/project-b",
          sessionId: "session-b",
        });
      });
      await page.waitForFunction(
        () => {
          const editor = document.querySelector(
            'textarea[aria-label="声明式工作流定义"]',
          );
          return editor?.value.includes("current-project-b");
        },
        null,
        { timeout: 5000 },
      );

      // 项目 A 的慢扫描在 B 已经生效后迟到返回，不能覆盖 B 的脚本。
      await page.evaluate(() => window.__harness.releaseWorkflowScan?.());
      await page.waitForTimeout(150);
      const sourceAfterLateScan = await page
        .locator('textarea[aria-label="声明式工作流定义"]')
        .inputValue();
      assert.match(sourceAfterLateScan, /current-project-b/);
      assert.doesNotMatch(sourceAfterLateScan, /stale-project-a/);

      await page.locator('[data-testid="workflow-panel"] button', {
        hasText: "运行工作流",
      }).click();
      await page.waitForFunction(
        () => window.__harness.workflowRecords?.length === 1,
        null,
        { timeout: 5000 },
      );
      await page.evaluate(() => {
        window.__harness.setWorkflowContext?.({
          workspaceRoot: "/project-c",
          sessionId: "session-c",
        });
      });
      await page.waitForFunction(
        () =>
          window.__harness.workflowRecords?.[0]?.aborted === true &&
          window.__harness.workflowRecords?.[0]?.abortReason === "context-changed",
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.locator('[data-testid="workflow-panel"]').count(), 1);
      await waitForText(page, "会话或项目已切换");
    },
  );
});

test("TestFlowPanelSection：项目与会话切换后刷新使用新上下文", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=test-flow-context",
    '[data-testid="test-flow-panel"]',
    async ({ page }) => {
      await page.locator('[data-testid="test-flow-panel"] button', {
        hasText: "刷新列表",
      }).click();
      await page.waitForFunction(
        () => window.__harness.testFlowExecutions?.length === 1,
        null,
        { timeout: 5000 },
      );
      await waitForText(page, "内存 test_flow 刷新已完成");

      await page.evaluate(() => {
        window.__harness.setTestFlowContext?.({
          workspaceRoot: "/project-b",
          sessionId: "session-b",
        });
      });
      await waitForText(page, "会话或项目已切换");

      await page.locator('[data-testid="test-flow-panel"] button', {
        hasText: "刷新列表",
      }).click();
      await page.waitForFunction(
        () => window.__harness.testFlowExecutions?.length === 2,
        null,
        { timeout: 5000 },
      );
      const executions = await page.evaluate(() =>
        window.__harness.testFlowExecutions?.map((execution) => ({
          action: execution.action,
          context: execution.context,
          signalAborted: execution.signalAborted,
        })),
      );
      assert.deepEqual(executions, [
        {
          action: "list",
          context: { workspaceRoot: "/project-a", sessionId: "session-a" },
          signalAborted: false,
        },
        {
          action: "list",
          context: { workspaceRoot: "/project-b", sessionId: "session-b" },
          signalAborted: false,
        },
      ]);
    },
  );
});

async function readWorkflowPrepareEvents(page) {
  return page.evaluate(() =>
    (window.__harness.workflowPrepareEvents ?? []).map((event) => ({
      ...event,
    })),
  );
}

test("WorkflowPanel：人工顶层审批只询问一次，并先完成审批再创建 journal、登记和启动步骤", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow-prepare&scenario=human",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await page.locator('[data-testid="workflow-panel"] button', {
        hasText: "运行工作流",
      }).click();
      await page.waitForFunction(
        () =>
          window.__harness.workflowPrepareEvents?.some(
            (event) => event.type === "step",
          ) === true,
        null,
        { timeout: 5000 },
      );
      await waitForText(page, "完成：ok=true");
      await page.waitForFunction(
        () =>
          window.__harness.workflowPrepareEvents?.some(
            (event) => event.type === "clear-approval",
          ) === true,
        null,
        { timeout: 5000 },
      );
      const events = await readWorkflowPrepareEvents(page);
      const indexOf = (type) => events.findIndex((event) => event.type === type);
      assert.equal(
        events.filter((event) => event.type === "approval-request").length,
        1,
        "人工顶层审批只能询问一次",
      );
      assert.equal(indexOf("prepare-start") < indexOf("approval-request"), true);
      assert.equal(indexOf("approval-request") < indexOf("prepare-settled"), true);
      assert.equal(indexOf("prepare-settled") < indexOf("journal-created"), true);
      assert.equal(indexOf("journal-created") < indexOf("register"), true);
      assert.equal(indexOf("register") < indexOf("step"), true);
      assert.equal(
        events.find((event) => event.type === "prepare-settled")?.status,
        "valid",
      );
      assert.equal(
        events.find((event) => event.type === "register")?.status,
        "valid",
      );
      assert.equal(
        events.some((event) => event.type === "clear-approval"),
        true,
      );
    },
  );
});

test("WorkflowPanel：auto 顶层自动放行不询问人工审批也不登记人工运行授权", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow-prepare&scenario=auto",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await page.locator('[data-testid="workflow-panel"] button', {
        hasText: "运行工作流",
      }).click();
      await page.waitForFunction(
        () =>
          window.__harness.workflowPrepareEvents?.some(
            (event) => event.type === "step",
          ) === true,
        null,
        { timeout: 5000 },
      );
      await waitForText(page, "完成：ok=true");
      const events = await readWorkflowPrepareEvents(page);
      assert.equal(
        events.filter((event) => event.type === "approval-request").length,
        0,
        "auto 模式不得把自动放行当作人工审批",
      );
      assert.equal(
        events.find((event) => event.type === "prepare-settled")?.status,
        "missing",
      );
      assert.equal(
        events.find((event) => event.type === "register")?.status,
        "missing",
      );
      assert.equal(
        events.some((event) => event.type === "journal-created"),
        true,
      );
    },
  );
});

test("WorkflowPanel：prepareRun 拒绝时零 journal、零登记、零步骤执行", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow-prepare&scenario=deny",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await page.locator('[data-testid="workflow-panel"] button', {
        hasText: "运行工作流",
      }).click();
      await waitForText(page, "USER_DENIED");
      const events = await readWorkflowPrepareEvents(page);
      assert.equal(
        events.filter((event) => event.type === "approval-request").length,
        1,
      );
      assert.equal(
        events.find((event) => event.type === "prepare-settled")?.code,
        "USER_DENIED",
      );
      for (const forbidden of ["journal-created", "register", "step"]) {
        assert.equal(
          events.some((event) => event.type === forbidden),
          false,
          `拒绝后不得出现 ${forbidden}`,
        );
      }
      assert.equal(
        events.some((event) => event.type === "clear-approval"),
        true,
      );
    },
  );
});

test("WorkflowPanel：审批等待期间手动取消会中止信号，且零 journal、零登记、零步骤执行", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow-prepare&scenario=wait-cancel",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await page.locator('[data-testid="workflow-panel"] button', {
        hasText: "运行工作流",
      }).click();
      await page.waitForFunction(
        () =>
          window.__harness.workflowPrepareEvents?.some(
            (event) => event.type === "approval-wait",
          ) === true,
        null,
        { timeout: 5000 },
      );
      await page.locator('[data-testid="workflow-panel"] button', {
        hasText: /^取消$/,
      }).click();
      await page.waitForFunction(
        () =>
          window.__harness.workflowPrepareEvents?.some(
            (event) =>
              event.type === "approval-aborted" &&
              event.reason === "user-cancelled",
          ) === true &&
          window.__harness.workflowPrepareEvents?.some(
            (event) =>
              event.type === "prepare-settled" &&
              event.code === "CANCELLED",
          ) === true &&
          window.__harness.workflowPrepareEvents?.some(
            (event) => event.type === "clear-approval",
          ) === true,
        null,
        { timeout: 5000 },
      );
      const events = await readWorkflowPrepareEvents(page);
      for (const forbidden of ["journal-created", "register", "step"]) {
        assert.equal(
          events.some((event) => event.type === forbidden),
          false,
          `取消后不得出现 ${forbidden}`,
        );
      }
      assert.equal(
        events.some((event) => event.type === "clear-approval"),
        true,
      );
    },
  );
});

test("WorkflowPanel：审批等待期间卸载会中止真实信号，且零 journal、零登记、零步骤执行", async (t) => {
  if (skipIfNoBrowser(t)) return;
  await withHarness(
    "case=workflow-prepare&scenario=wait-unmount",
    '[data-testid="workflow-panel"]',
    async ({ page }) => {
      await page.locator('[data-testid="workflow-panel"] button', {
        hasText: "运行工作流",
      }).click();
      await page.waitForFunction(
        () =>
          window.__harness.workflowPrepareEvents?.some(
            (event) => event.type === "approval-wait",
          ) === true,
        null,
        { timeout: 5000 },
      );
      await page.locator('[data-testid="unmount-workflow"]').click();
      await page.waitForFunction(
        () =>
          !document.querySelector('[data-testid="workflow-panel"]') &&
          window.__harness.workflowPrepareEvents?.some(
            (event) =>
              event.type === "approval-aborted" &&
              event.reason === "panel-unmounted",
          ) === true &&
          window.__harness.workflowPrepareEvents?.some(
            (event) =>
              event.type === "prepare-settled" &&
              event.code === "CANCELLED",
          ) === true &&
          window.__harness.workflowPrepareEvents?.some(
            (event) => event.type === "clear-approval",
          ) === true,
        null,
        { timeout: 5000 },
      );
      const events = await readWorkflowPrepareEvents(page);
      for (const forbidden of ["journal-created", "register", "step"]) {
        assert.equal(
          events.some((event) => event.type === forbidden),
          false,
          `卸载后不得出现 ${forbidden}`,
        );
      }
    },
  );
});

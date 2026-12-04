// OpenLumind 浏览器扩展：让 IDE 里的 AI 在用户自己的浏览器里做事（和 Claude in Chrome 同一种接法）。
//
// 这一头只做三件事，判断全在 IDE 那边：
//   · 通过浏览器的本机通信（native messaging）连到 OpenLumind（浏览器拉起的就是那个应用程序本身）；
//   · 按 IDE 的请求列标签页、开 / 切 / 关标签页、把 AI 用到的标签页收进「OpenLumind」分组；
//   · 在 AI 要操作的那一页上挂调试接口（chrome.debugger），把调试命令原样转过去、把事件原样转回来——
//     真实的点击和按键、截图、等页面加载完都靠它（页内脚本模拟的点击很多网站不认）。
//     挂着的时候浏览器顶部会显示「OpenLumind 已开始调试此浏览器」，这是浏览器强制显示的，Claude 也有这一条。
//
// 只把 AI 那一组的标签页变化报给 IDE：他别的标签页开了什么、去了哪，不往外送。
//
// 保活：本机通信的端口开着，后台就不会被回收（Chrome 116 起）；断了每半分钟重连一次。

const HOST = "ai.openlumind.browser";
const GROUP_TITLE = "OpenLumind";
// 拉起的程序十秒内一句话都不说，就不是我们的本机通信程序（比如登记文件指向了一个旧版应用，
// 它会当成普通启动把整个界面开出来）：断开，并且越等越久再试，不能每半分钟弹一次窗口。
const GREETING_WAIT_MS = 10000;
const BACKOFF_MINUTES = [2, 4, 8, 16, 30];

let port = null;
let ideUp = false;
let greeted = false;
let silentFailures = 0;
let nextTryAt = 0;
let lastError = "";
const attached = new Set();
// 收不进分组的（弹出窗口里的页面，浏览器不许分组）也算 AI 这一组的。
const extra = new Set();
// 报过给 IDE 的标签页：关掉时要告诉它。
const known = new Set();

function post(msg) {
  try { if (port) port.postMessage(msg); } catch (_) {}
}

function connect() {
  if (port || Date.now() < nextTryAt) return;
  let p;
  try {
    p = chrome.runtime.connectNative(HOST);
  } catch (e) {
    lastError = String((e && e.message) || e);
    return;
  }
  port = p;
  greeted = false;
  const guard = setTimeout(() => {
    if (port === p && !greeted) {
      try { p.disconnect(); } catch (_) {}
      gone(p, "no greeting");
    }
  }, GREETING_WAIT_MS);
  p.onMessage.addListener((msg) => {
    if (!greeted) {
      greeted = true;
      silentFailures = 0;
      clearTimeout(guard);
    }
    onMessage(msg);
  });
  p.onDisconnect.addListener(() => {
    clearTimeout(guard);
    gone(p, (chrome.runtime.lastError && chrome.runtime.lastError.message) || "");
  });
  post({ t: "hello", version: chrome.runtime.getManifest().version, ua: navigator.userAgent, brands: brands() });
}

function gone(p, why) {
  if (port !== p) return;
  port = null;
  ideUp = false;
  lastError = why;
  releaseAll();
  // 登记文件还没有（应用还没开过）：浏览器根本没拉起任何程序，便宜，下一轮照常再试。
  // 拉起了却一句话没说：见 GREETING_WAIT_MS，退避。
  if (!greeted && !/not found/i.test(why)) {
    const m = BACKOFF_MINUTES[Math.min(silentFailures, BACKOFF_MINUTES.length - 1)];
    silentFailures += 1;
    nextTryAt = Date.now() + m * 60000;
  }
}

// 没人在用了就把调试接口都摘掉，别让「正在调试」那条一直挂在他浏览器上。
function releaseAll() {
  for (const tabId of [...attached]) chrome.debugger.detach({ tabId }).catch(() => {});
  attached.clear();
}

function brands() {
  try { return (navigator.userAgentData && navigator.userAgentData.brands || []).map((b) => b.brand); } catch (_) { return []; }
}

function summary(tab) {
  return {
    id: tab.id, windowId: tab.windowId, index: tab.index, active: !!tab.active, groupId: tab.groupId,
    title: tab.title || "", url: tab.url || tab.pendingUrl || "", status: tab.status || "", discarded: !!tab.discarded,
  };
}

async function isOurs(tab) {
  if (extra.has(tab.id)) return true;
  if (tab.groupId === -1 || tab.groupId === undefined) return false;
  const g = await chrome.tabGroups.get(tab.groupId).catch(() => null);
  return !!(g && g.title === GROUP_TITLE);
}

async function requireOurs(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!(await isOurs(tab))) throw new Error(`tab ${tabId} is not in the ${GROUP_TITLE} group`);
  return tab;
}

function validateUrl(url, allowEmpty = false) {
  if (url === undefined || url === null || url === "") {
    if (allowEmpty) return "about:blank";
    throw new Error("invalid url");
  }
  if (typeof url !== "string") throw new Error("invalid url");
  if (url === "about:blank") return url;
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    throw new Error(`invalid url: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`disallowed url scheme: ${parsed.protocol}`);
  }
  return url;
}

const BLOCKED_CDP_METHODS = new Set([
  "Network.getAllCookies",
  "Storage.getCookies",
]);

function assertAllowedCdpMethod(method) {
  if (typeof method !== "string" || !method) throw new Error("invalid CDP method");
  if (BLOCKED_CDP_METHODS.has(method) || method.startsWith("Browser.")) {
    throw new Error(`blocked CDP method: ${method}`);
  }
}

async function ourGroupIn(windowId) {
  const groups = await chrome.tabGroups.query({ windowId, title: GROUP_TITLE });
  return groups.length ? groups[0].id : null;
}

async function intoGroup(tab) {
  known.add(tab.id);
  try {
    if (tab.groupId !== -1 && tab.groupId !== undefined) {
      const g = await chrome.tabGroups.get(tab.groupId).catch(() => null);
      if (g && g.title === GROUP_TITLE) return;
    }
    const existing = await ourGroupIn(tab.windowId);
    const groupId = await chrome.tabs.group(existing ? { tabIds: [tab.id], groupId: existing } : { tabIds: [tab.id] });
    if (!existing) await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: "blue" });
  } catch (_) {
    extra.add(tab.id);
  }
}

async function focusedWindowId() {
  const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  return w ? w.id : null;
}

// 地址变了、标题变了、加载状态变了：等到它不再是 want 之外的样子（最多 timeoutMs）。
function waitForTab(tabId, done, timeoutMs) {
  return new Promise((resolve) => {
    const check = async () => {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      if (!t || done(t)) { finish(t); return true; }
      return false;
    };
    const listener = (id) => { if (id === tabId) check(); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    function finish(t) {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(t);
    }
    chrome.tabs.onUpdated.addListener(listener);
    check();
  });
}

const OPS = {
  async "tabs.list"() {
    const [tabs, focused] = await Promise.all([chrome.tabs.query({}), focusedWindowId()]);
    const ours = new Set();
    for (const g of await chrome.tabGroups.query({ title: GROUP_TITLE })) ours.add(g.id);
    return { focusedWindowId: focused, tabs: tabs.map((t) => ({ ...summary(t), ours: ours.has(t.groupId) || extra.has(t.id) })) };
  },
  async "tabs.get"({ tabId }) {
    const t = await chrome.tabs.get(tabId);
    return { ...summary(t), ours: await isOurs(t) };
  },
  async "tabs.create"({ url, active }) {
    const safeUrl = validateUrl(url, true);
    const windowId = await focusedWindowId();
    let tab;
    if (windowId === null) {
      // 进程开着、窗口全关了（mac 上常见）：开一个窗口。
      const w = await chrome.windows.create({ url: safeUrl, focused: active !== false });
      tab = w.tabs[0];
    } else {
      tab = await chrome.tabs.create({ url: safeUrl, active: active !== false, windowId });
    }
    await intoGroup(tab);
    return summary(await chrome.tabs.get(tab.id));
  },
  async "tabs.adopt"({ tabId }) {
    const tab = await chrome.tabs.get(tabId);
    await intoGroup(tab);
    return summary(await chrome.tabs.get(tabId));
  },
  // 浏览器自己的页面（新标签页、设置页）挂不上调试接口：先让它离开那一页（通常去 about:blank），再挂。
  async "tabs.navigate"({ tabId, url }) {
    await requireOurs(tabId);
    const safeUrl = validateUrl(url, false);
    await chrome.tabs.update(tabId, { url: safeUrl });
    const t = await waitForTab(tabId, (x) => (x.url || "") === safeUrl || (x.pendingUrl || "") === safeUrl, 10000);
    return t ? summary(t) : { id: tabId, timedOut: true };
  },
  async "tabs.activate"({ tabId }) {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return summary(tab);
  },
  async "tabs.close"({ tabId }) {
    await requireOurs(tabId);
    await chrome.tabs.remove(tabId);
    return { closed: tabId };
  },
  async "dbg.attach"({ tabId }) {
    await requireOurs(tabId);
    if (!attached.has(tabId)) {
      try {
        await chrome.debugger.attach({ tabId }, "1.3");
      } catch (e) {
        // 后台被回收重启过：接口还挂着，只是这边的记录丢了。
        if (!/already attached/i.test(String((e && e.message) || e))) throw e;
      }
      attached.add(tabId);
      known.add(tabId);
    }
    // 这一页在调试协议里的真实编号：事件里主框架的编号就是它，IDE 靠「主框架 == 这一页」认出页面在跳。
    const t = (await chrome.debugger.getTargets()).find((x) => x.tabId === tabId && x.type === "page");
    return { attached: tabId, targetId: t ? t.id : null };
  },
  async "dbg.detach"({ tabId }) {
    if (attached.has(tabId)) {
      attached.delete(tabId);
      await chrome.debugger.detach({ tabId }).catch(() => {});
    }
    return { detached: tabId };
  },
  async "dbg.send"({ tabId, method, params }) {
    await requireOurs(tabId);
    assertAllowedCdpMethod(method);
    return await chrome.debugger.sendCommand({ tabId }, method, params || {});
  },
};

async function onMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  if (msg.t === "ide") {
    ideUp = !!msg.up;
    // IDE 退了 / 换了一个：它不记得挂过哪些页，这边摘干净。
    if (!ideUp) releaseAll();
    return;
  }
  if (msg.t !== "req") return;
  const op = OPS[msg.op];
  if (!op) { post({ t: "res", id: msg.id, ok: false, error: `unknown op ${msg.op}` }); return; }
  try {
    post({ t: "res", id: msg.id, ok: true, result: await op(msg.args || {}) });
  } catch (e) {
    post({ t: "res", id: msg.id, ok: false, error: String((e && e.message) || e) });
  }
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (source.tabId !== undefined && attached.has(source.tabId)) post({ t: "ev", kind: "cdp", tabId: source.tabId, method, params: params || {} });
});
chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId === undefined) return;
  attached.delete(source.tabId);
  post({ t: "ev", kind: "detached", tabId: source.tabId, reason });
});
chrome.tabs.onCreated.addListener(async (tab) => {
  // AI 那组标签页里点开的新页（target=_blank / window.open）也算进这一组：它是这件事的一部分。
  if (tab.openerTabId === undefined) return;
  const opener = await chrome.tabs.get(tab.openerTabId).catch(() => null);
  if (!opener || !(await isOurs(opener))) return;
  await intoGroup(tab);
  const fresh = await chrome.tabs.get(tab.id).catch(() => tab);
  post({ t: "ev", kind: "tab", op: "created", tab: { ...summary(fresh), ours: true } });
});
chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  if (change.url === undefined && change.title === undefined && change.status === undefined && change.groupId === undefined) return;
  if (!attached.has(tabId) && !(await isOurs(tab))) return;
  known.add(tabId);
  post({ t: "ev", kind: "tab", op: "updated", tab: { ...summary(tab), ours: await isOurs(tab) } });
});
chrome.tabs.onRemoved.addListener((tabId) => {
  attached.delete(tabId);
  extra.delete(tabId);
  if (!known.delete(tabId)) return;
  post({ t: "ev", kind: "tab", op: "removed", tab: { id: tabId } });
});

// 弹窗问状态
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.t === "status") reply({ host: !!port && greeted, ide: ideUp, attached: attached.size, lastError });
});

chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.alarms.create("openlumind-reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "openlumind-reconnect") connect(); });
connect();

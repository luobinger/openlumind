#!/usr/bin/env node
/**
 * Run the shipped OpenLumind extension against mock chrome.*. This exercises the
 * hello/ide/req/res/ev protocol, not an installed browser or the official binary.
 * To verify the original separately, pass its archived v1.0.0 background.js.
 */
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";

const sample = process.argv[2];
const source = fs.readFileSync(sample ?? new URL("../../openlumind_browser/extension/background.js", import.meta.url));
if (sample && createHash("sha256").update(source).digest("hex") !==
    "d8608d95d0a2379f5abf0d011cd4e735b2a9df710786caa0f0e64da9e339a10c") {
  throw new Error("not the recorded Mr. Day One 1.0.0 background.js");
}
const groupTitle = sample ? "Mr. Day One" : "OpenLumind";
if (!sample) console.log("SKIP official extension: archived Mr. Day One sample not supplied; testing OpenLumind");

// ---- fake port (native messaging) ----
const sent = [];
let deliver = null; // host->ext delivery fn
const port = {
  postMessage: (m) => sent.push(m),
  onMessage: { addListener: (fn) => { deliver = fn; } },
  onDisconnect: { addListener: () => {} },
  disconnect: () => {},
};

// ---- mock chrome.* ----
let nextTabId = 100;
const tabs = [
  { id: 1, windowId: 10, index: 0, active: true, groupId: -1, title: "Example", url: "https://example.com", status: "complete", discarded: false },
];
const groups = []; // {id,title,windowId}
let groupSeq = 500;
const debugTargets = [];
const onUpdated = [], onCreated = [], onRemoved = [];
const dbgEvents = [];

function tabById(id) { return tabs.find((t) => t.id === id); }
const asyncFn = (v) => (...a) => Promise.resolve(typeof v === "function" ? v(...a) : v);

globalThis.chrome = {
  runtime: {
    connectNative: () => port,
    getManifest: () => ({ version: "1.0.0" }),
    onMessage: { addListener: (fn) => { globalThis.__statusListener = fn; } },
    onStartup: { addListener: () => {} },
    onInstalled: { addListener: () => {} },
    lastError: null,
  },
  tabs: {
    query: async () => tabs.slice(),
    get: async (id) => tabById(id) || Promise.reject(new Error("no tab")),
    create: async ({ url, active, windowId }) => {
      const t = { id: nextTabId++, windowId: windowId ?? 10, index: tabs.length, active: !!active, groupId: -1, title: "", url: url || "about:blank", status: "complete", discarded: false };
      tabs.push(t); return t;
    },
    update: async (id, props) => { const t = tabById(id); Object.assign(t, props); return t; },
    remove: async (id) => { const i = tabs.findIndex((t) => t.id === id); if (i >= 0) tabs.splice(i, 1); },
    group: async ({ tabIds, groupId }) => {
      const gid = groupId ?? (groupSeq++);
      if (!groups.find((g) => g.id === gid)) groups.push({ id: gid, title: "", windowId: 10 });
      for (const id of tabIds) { const t = tabById(id); if (t) t.groupId = gid; }
      return gid;
    },
    onUpdated: { addListener: (fn) => onUpdated.push(fn), removeListener: (fn) => { const i = onUpdated.indexOf(fn); if (i >= 0) onUpdated.splice(i, 1); } },
    onCreated: { addListener: (fn) => onCreated.push(fn), removeListener: (fn) => { const i = onCreated.indexOf(fn); if (i >= 0) onCreated.splice(i, 1); } },
    onRemoved: { addListener: (fn) => onRemoved.push(fn), removeListener: (fn) => { const i = onRemoved.indexOf(fn); if (i >= 0) onRemoved.splice(i, 1); } },
  },
  tabGroups: {
    query: async (q) => groups.filter((g) => (q.title === undefined || g.title === q.title) && (q.windowId === undefined || g.windowId === q.windowId)),
    get: async (id) => groups.find((g) => g.id === id) || Promise.reject(new Error("no group")),
    update: async (id, props) => { const g = groups.find((x) => x.id === id); if (g) Object.assign(g, props); return g; },
  },
  windows: {
    getLastFocused: async () => ({ id: 10 }),
    create: async ({ url }) => { const t = { id: nextTabId++, windowId: 11, index: 0, active: true, groupId: -1, title: "", url: url || "about:blank", status: "complete", discarded: false }; tabs.push(t); return { id: 11, tabs: [t] }; },
    update: async (id, props) => ({ id, ...props }),
  },
  debugger: {
    attach: async ({ tabId }) => { if (!debugTargets.find((t) => t.tabId === tabId)) debugTargets.push({ tabId, type: "page", id: "T" + tabId }); },
    detach: async ({ tabId }) => { const i = debugTargets.findIndex((t) => t.tabId === tabId); if (i >= 0) debugTargets.splice(i, 1); },
    getTargets: async () => debugTargets.slice(),
    sendCommand: async ({ tabId }, method, params) => ({ echoed: method, params: params || {} }),
    onEvent: { addListener: (fn) => dbgEvents.push(fn) },
    onDetach: { addListener: () => {} },
  },
  alarms: { create: () => {}, onAlarm: { addListener: () => {} } },
};
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "mock/1.0", userAgentData: { brands: [{ brand: "Mock" }] } }, configurable: true });

// unref timers so the 10s greeting guard doesn't keep node alive
const _st = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => { const t = _st(fn, ms, ...a); if (t && t.unref) t.unref(); return t; };

// ---- load the real background.js ----
vm.runInThisContext(source.toString("utf8"), { filename: "background.js" });

// ---- helpers ----
const tick = (ms = 5) => new Promise((r) => _st(r, ms));
async function sendReq(op, args) {
  const id = Math.floor(Math.random() * 1e9);
  deliver({ t: "req", id, op, args: args || {} });
  for (let i = 0; i < 200; i++) {
    const r = sent.find((m) => m.t === "res" && m.id === id);
    if (r) return r;
    await tick(2);
  }
  throw new Error(`no res for ${op}`);
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name, extra !== undefined ? JSON.stringify(extra) : ""); }
}

(async () => {
  // greeting: extension must have posted hello on connect
  await tick(10);
  check("hello posted on connect", sent.some((m) => m.t === "hello"), sent[0]);

  // host greeting -> ide up
  deliver({ t: "ide", up: true });
  await tick(5);

  // tabs.list
  let r = await sendReq("tabs.list");
  check("tabs.list ok", r.ok && Array.isArray(r.result.tabs) && r.result.tabs.length >= 1, r);
  check("tabs.list focusedWindowId", r.result.focusedWindowId === 10, r.result);

  // tabs.create -> grouped under the tested product's title
  r = await sendReq("tabs.create", { url: "https://new.example" });
  check("tabs.create ok", r.ok && r.result.url === "https://new.example", r);
  const grp = groups.find((g) => g.title === groupTitle);
  check(`created tab grouped '${groupTitle}'`, !!grp, groups);

  // tabs.navigate
  const navId = r.result.id;
  r = await sendReq("tabs.navigate", { tabId: navId, url: "https://nav.example" });
  check("tabs.navigate ok", r.ok && (r.result.url === "https://nav.example" || r.result.timedOut === undefined), r);

  // dbg.attach -> targetId
  r = await sendReq("dbg.attach", { tabId: navId });
  check("dbg.attach returns targetId", r.ok && r.result.attached === navId && r.result.targetId === "T" + navId, r);

  // dbg.send
  r = await sendReq("dbg.send", { tabId: navId, method: "Page.navigate", params: { url: "https://x" } });
  check("dbg.send echoes method", r.ok && r.result.echoed === "Page.navigate", r);

  // unknown op
  r = await sendReq("nope.op");
  check("unknown op -> ok:false", r.ok === false && /unknown op/.test(r.error || ""), r);

  // privacy boundary: onUpdated for attached tab emits ev; for foreign tab does not
  const before = sent.length;
  const navTab = tabById(navId);
  for (const fn of onUpdated) await fn(navId, { url: "https://changed" }, { ...navTab, url: "https://changed" });
  await tick(10);
  const evOurs = sent.slice(before).filter((m) => m.t === "ev" && m.kind === "tab" && m.tab && m.tab.id === navId);
  check("attached tab update emits ev(tab)", evOurs.length >= 1, sent.slice(before));

  const before2 = sent.length;
  const foreign = { id: 999, windowId: 10, index: 5, active: false, groupId: -1, title: "private", url: "https://private", status: "complete", discarded: false };
  for (const fn of onUpdated) await fn(999, { url: "https://private2" }, foreign);
  await tick(10);
  const evForeign = sent.slice(before2).filter((m) => m.t === "ev" && m.kind === "tab" && m.tab && m.tab.id === 999);
  check("foreign tab NOT reported (privacy)", evForeign.length === 0, sent.slice(before2));

  // tabs.get / adopt / activate
  r = await sendReq("tabs.get", { tabId: 1 });
  check("tabs.get ok", r.ok && r.result.id === 1, r);
  r = await sendReq("tabs.adopt", { tabId: 1 });
  check("tabs.adopt ok", r.ok && r.result.id === 1, r);
  r = await sendReq("tabs.activate", { tabId: 1 });
  check("tabs.activate ok", r.ok && r.result.active === true, r);

  // dbg.attach populates targetId; CDP events forwarded; detach stops them
  const t2 = (await sendReq("tabs.create", { url: "https://cdp.example" })).result.id;
  r = await sendReq("dbg.attach", { tabId: t2 });
  check("dbg.attach targetId string", r.ok && r.result.targetId === "T" + t2, r);
  const beforeEv = sent.length;
  for (const fn of dbgEvents) fn({ tabId: t2 }, "Page.frameNavigated", { frame: {} });
  await tick(10);
  const cdpEv = sent.slice(beforeEv).filter((m) => m.t === "ev" && m.kind === "cdp" && m.tabId === t2 && m.method === "Page.frameNavigated");
  check("cdp event forwarded as ev(cdp)", cdpEv.length >= 1, sent.slice(beforeEv));
  r = await sendReq("dbg.detach", { tabId: t2 });
  check("dbg.detach ok", r.ok && r.result.detached === t2, r);
  const beforeEv2 = sent.length;
  for (const fn of dbgEvents) fn({ tabId: t2 }, "Page.loadEventFired", {});
  await tick(10);
  const cdpEv2 = sent.slice(beforeEv2).filter((m) => m.t === "ev" && m.kind === "cdp" && m.tabId === t2);
  check("detached tab cdp NOT forwarded", cdpEv2.length === 0, sent.slice(beforeEv2));

  // tabs.close
  r = await sendReq("tabs.close", { tabId: navId });
  check("tabs.close ok", r.ok && r.result.closed === navId, r);

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });

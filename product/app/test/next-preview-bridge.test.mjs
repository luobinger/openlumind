import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { register } from "tsx/esm/api";

register();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, "..");
const BRIDGE_SCRIPT_PATH = join(APP_ROOT, "src-next/features/browser/preview-bridge.js");
const BRIDGE_SCRIPT = readFileSync(BRIDGE_SCRIPT_PATH, "utf8");
const BRIDGE_RS = readFileSync(join(APP_ROOT, "src-tauri/src/preview_bridge.rs"), "utf8");
const LIB_RS = readFileSync(join(APP_ROOT, "src-tauri/src/lib.rs"), "utf8");
const PANEL_TSX = readFileSync(
  join(APP_ROOT, "src-next/features/browser/EmbeddedBrowserPanel.tsx"),
  "utf8",
);

const {
  PREVIEW_BRIDGE_GLOBAL_FLAG,
  PREVIEW_BRIDGE_KEY,
  PREVIEW_BRIDGE_MAX_LOGS,
  createPreviewBridgeHostController,
  formatPickedElementContext,
  isLocalPreviewUrl,
  normalizePreviewUrl,
  parsePreviewBridgeMessage,
  readLastLocalPreviewUrl,
  redactPreviewLogText,
  rememberLastLocalPreviewUrl,
  sendPreviewBridgeCommand,
} = await import("../src-next/features/browser/previewBridge.ts");

function stripLineComments(src) {
  return src
    .split("\n")
    .map((line) => line.replace(/^\s*\/\/.*$/, ""))
    .join("\n");
}

function createBridgeSandbox({
  protocol = "http:",
  hostname = "127.0.0.1",
  isMainFrame = false,
  referrer = "http://127.0.0.1:5175/",
  ancestorOrigins = [],
} = {}) {
  const posted = [];
  const listeners = new Map();
  const origError = () => {};
  const origWarn = () => {};
  const consoleObj = { error: origError, warn: origWarn };
  const highlightEl = {
    style: { cssText: "", display: "none", left: "", top: "", width: "", height: "" },
    setAttribute() {},
  };
  const docEl = {
    style: { cursor: "" },
    appendChild() {},
  };
  const doc = {
    referrer,
    documentElement: docEl,
    createElement: () => highlightEl,
  };
  const parentWin = {
    postMessage(payload, targetOrigin) {
      posted.push({ payload, targetOrigin });
    },
  };
  const win = {
    location: { protocol, hostname, ancestorOrigins },
    document: doc,
    console: consoleObj,
    getComputedStyle: () => ({
      color: "rgb(10, 10, 10)",
      backgroundColor: "rgb(255, 255, 255)",
      fontSize: "14px",
      fontWeight: "600",
      padding: "8px 12px",
      margin: "0px",
      borderRadius: "6px",
    }),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  win.parent = isMainFrame ? win : parentWin;
  const ctx = vm.createContext({
    window: win,
    document: doc,
    console: consoleObj,
    URL,
  });
  vm.runInContext(BRIDGE_SCRIPT, ctx);
  return {
    win,
    parentWin,
    consoleObj,
    origError,
    origWarn,
    posted,
    listeners,
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
    },
  };
}

describe("OpenLumind independent preview-bridge.js runtime boundaries", () => {
  test("does not install in the app main frame", () => {
    const sb = createBridgeSandbox({ isMainFrame: true });
    assert.equal(sb.win[PREVIEW_BRIDGE_GLOBAL_FLAG], undefined);
    assert.equal(sb.consoleObj.error, sb.origError);
    assert.equal(sb.posted.length, 0);
    assert.equal(sb.listeners.size, 0);
  });

  test("does not install on external non-loopback sites", () => {
    const sb = createBridgeSandbox({ protocol: "https:", hostname: "example.com" });
    assert.equal(sb.win[PREVIEW_BRIDGE_GLOBAL_FLAG], undefined);
    assert.equal(sb.consoleObj.error, sb.origError);
    assert.equal(sb.posted.length, 0);
    assert.equal(sb.listeners.size, 0);
  });

  test("does not install when embedded by an untrusted third-party host origin", () => {
    const sb = createBridgeSandbox({
      referrer: "https://untrusted.example/embed",
      ancestorOrigins: ["https://untrusted.example"],
    });
    assert.equal(sb.win[PREVIEW_BRIDGE_GLOBAL_FLAG], undefined);
    assert.equal(sb.posted.length, 0);
    assert.equal(sb.listeners.size, 0);
  });

  test("installs on loopback subframe with allowed host and never broadcasts to '*'", () => {
    const sb = createBridgeSandbox({
      protocol: "http:",
      hostname: "localhost",
      referrer: "http://127.0.0.1:5175/app",
    });
    assert.equal(sb.win[PREVIEW_BRIDGE_GLOBAL_FLAG], 1);
    assert.ok(sb.posted.length >= 2);
    for (const msg of sb.posted) {
      assert.equal(msg.targetOrigin, "http://127.0.0.1:5175");
      assert.notEqual(msg.targetOrigin, "*");
    }
    assert.equal(sb.posted[0].payload[PREVIEW_BRIDGE_KEY], "preview-ready");

    sb.consoleObj.error("Bearer abcdefghijklmnop sk-1234567890abcdef password=topsecret");
    const last = sb.posted[sb.posted.length - 1];
    assert.equal(last.targetOrigin, "http://127.0.0.1:5175");
    assert.equal(last.payload[PREVIEW_BRIDGE_KEY], "preview-log");
    assert.ok(!last.payload.msg.includes("abcdefghijklmnop"));
    assert.ok(!last.payload.msg.includes("sk-1234567890abcdef"));
    assert.ok(!last.payload.msg.includes("topsecret"));
    assert.ok(last.payload.msg.includes("[REDACTED]"));
  });

  test("waits for validated handshake when referrer and ancestorOrigins are empty", () => {
    const sb = createBridgeSandbox({ referrer: "", ancestorOrigins: [] });
    assert.equal(sb.win[PREVIEW_BRIDGE_GLOBAL_FLAG], 1);
    assert.equal(sb.posted.length, 0, "must not emit before host origin is locked");

    // Wrong source or disallowed origin must be ignored.
    sb.dispatch("message", {
      source: {},
      origin: "http://127.0.0.1:5175",
      data: { [PREVIEW_BRIDGE_KEY]: "preview-handshake" },
    });
    sb.dispatch("message", {
      source: sb.parentWin,
      origin: "https://evil.example",
      data: { [PREVIEW_BRIDGE_KEY]: "preview-handshake" },
    });
    sb.dispatch("message", {
      source: sb.parentWin,
      origin: "null",
      data: { [PREVIEW_BRIDGE_KEY]: "preview-handshake" },
    });
    assert.equal(sb.posted.length, 0);

    // Valid parent handshake locks exact host origin.
    sb.dispatch("message", {
      source: sb.parentWin,
      origin: "http://127.0.0.1:5175",
      data: { [PREVIEW_BRIDGE_KEY]: "preview-handshake" },
    });
    assert.ok(sb.posted.length >= 2);
    assert.ok(sb.posted.every((m) => m.targetOrigin === "http://127.0.0.1:5175"));
    assert.equal(sb.posted[0].payload[PREVIEW_BRIDGE_KEY], "preview-ready");
  });

  test("redacts sensitive input values during element pick while preserving normal metadata", () => {
    const sb = createBridgeSandbox({
      referrer: "http://127.0.0.1:5175/",
    });
    sb.dispatch("message", {
      source: sb.parentWin,
      origin: "http://127.0.0.1:5175",
      data: { [PREVIEW_BRIDGE_KEY]: "preview-pick", on: true },
    });
    assert.equal(sb.win.document.documentElement.style.cursor, "crosshair");

    const secretInput = {
      nodeType: 1,
      tagName: "INPUT",
      id: "api-key",
      className: "secret-box",
      textContent: "my-super-secret",
      children: [],
      getAttribute: (name) => (name === "type" ? "password" : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 32 }),
      outerHTML: '<input id="api-key" type="password" value="my-super-secret">',
      querySelector: () => null,
      parentElement: null,
    };
    sb.dispatch("click", {
      target: secretInput,
      preventDefault() {},
      stopPropagation() {},
    });
    const picked = sb.posted[sb.posted.length - 1];
    assert.equal(picked.payload[PREVIEW_BRIDGE_KEY], "preview-picked");
    assert.equal(picked.payload.el.text, "");
    assert.ok(!picked.payload.el.outerHTML.includes("my-super-secret"));
    assert.ok(picked.payload.el.outerHTML.includes("[REDACTED_INPUT]"));

    // Pick a normal button with source location.
    sb.dispatch("message", {
      source: sb.parentWin,
      origin: "http://127.0.0.1:5175",
      data: { [PREVIEW_BRIDGE_KEY]: "preview-pick", on: true },
    });
    const normalBtn = {
      nodeType: 1,
      tagName: "BUTTON",
      id: "save-btn",
      className: "primary",
      textContent: "Save",
      children: [],
      getAttribute: (name) => (name === "data-source" ? "src/Form.tsx:42" : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 96, height: 36 }),
      outerHTML: '<button id="save-btn" class="primary">Save</button>',
      querySelector: () => null,
      parentElement: null,
    };
    sb.dispatch("click", {
      target: normalBtn,
      preventDefault() {},
      stopPropagation() {},
    });
    const pickedBtn = sb.posted[sb.posted.length - 1];
    assert.equal(pickedBtn.payload.el.selector, "#save-btn");
    assert.equal(pickedBtn.payload.el.text, "Save");
    assert.deepEqual({ ...pickedBtn.payload.el.source }, { file: "src/Form.tsx", line: 42 });
  });
});

describe("OpenLumind Next previewBridge host controller", () => {
  test("validates loopback URLs and blocks unsafe schemes", () => {
    assert.equal(isLocalPreviewUrl("http://localhost:5175"), true);
    assert.equal(isLocalPreviewUrl("http://127.0.0.1:3000/app"), true);
    assert.equal(isLocalPreviewUrl("http://0.0.0.0:8000"), true);
    assert.equal(isLocalPreviewUrl("http://[::1]:4173"), true);
    assert.equal(isLocalPreviewUrl("https://example.com"), false);
    assert.equal(isLocalPreviewUrl("http://192.168.1.10:3000"), false);

    assert.equal(normalizePreviewUrl("3000"), "http://localhost:3000/");
    assert.equal(normalizePreviewUrl("5174/test.html"), "http://localhost:5174/test.html");
    assert.equal(normalizePreviewUrl("http://0.0.0.0:8000/x"), "http://127.0.0.1:8000/x");
    assert.equal(normalizePreviewUrl("javascript:alert(1)"), "");
    assert.equal(normalizePreviewUrl("data:text/html,hi"), "");
    assert.equal(normalizePreviewUrl("file:///etc/passwd"), "");
    assert.equal(normalizePreviewUrl("blob:http://localhost/1"), "");
    assert.equal(normalizePreviewUrl("tauri://localhost"), "");
  });

  test("enforces exact origin, frame source, protocol key, and redaction", () => {
    const frameWin = {};
    const validUrl = "http://127.0.0.1:5175/page";
    assert.equal(
      parsePreviewBridgeMessage(
        { source: {}, origin: "http://127.0.0.1:5175", data: { [PREVIEW_BRIDGE_KEY]: "preview-ready" } },
        frameWin,
        validUrl,
      ),
      null,
    );
    assert.equal(
      parsePreviewBridgeMessage(
        { source: frameWin, origin: "http://127.0.0.1:5176", data: { [PREVIEW_BRIDGE_KEY]: "preview-ready" } },
        frameWin,
        validUrl,
      ),
      null,
    );
    assert.equal(
      parsePreviewBridgeMessage(
        { source: frameWin, origin: "https://example.com", data: { [PREVIEW_BRIDGE_KEY]: "preview-ready" } },
        frameWin,
        "https://example.com/",
      ),
      null,
    );
    assert.equal(
      parsePreviewBridgeMessage(
        { source: frameWin, origin: "http://127.0.0.1:5175", data: { wrong: "preview-ready" } },
        frameWin,
        validUrl,
      ),
      null,
    );
    const parsedLog = parsePreviewBridgeMessage(
      {
        source: frameWin,
        origin: "http://127.0.0.1:5175",
        data: { [PREVIEW_BRIDGE_KEY]: "preview-log", level: "warn", msg: "token=abc123", src: "a.js:1" },
      },
      frameWin,
      validUrl,
    );
    assert.deepEqual(parsedLog, {
      kind: "preview-log",
      level: "warn",
      message: "token=[REDACTED]",
      source: "a.js:1",
    });
    assert.equal(redactPreviewLogText("Bearer 1234567890"), "Bearer [REDACTED]");
  });

  test("sendPreviewBridgeCommand refuses external URLs and posts exact origin", () => {
    const sent = [];
    const target = { postMessage: (msg, origin) => sent.push({ msg, origin }) };
    assert.equal(
      sendPreviewBridgeCommand(target, "https://example.com", { kind: "preview-handshake" }),
      false,
    );
    assert.equal(sent.length, 0);

    assert.equal(
      sendPreviewBridgeCommand(target, "http://127.0.0.1:4173/demo", { kind: "preview-pick", on: true }),
      true,
    );
    assert.deepEqual(sent, [
      {
        msg: { [PREVIEW_BRIDGE_KEY]: "preview-pick", on: true },
        origin: "http://127.0.0.1:4173",
      },
    ]);
  });

  test("controller caps logs, manages pick state, remembers only local candidates, and disposes cleanly", () => {
    const sent = [];
    const frameWin = { postMessage: (msg, origin) => sent.push({ msg, origin }) };
    const controller = createPreviewBridgeHostController();
    controller.attachFrame(frameWin, "http://127.0.0.1:5175/");

    assert.equal(controller.setPicking(true), false, "cannot pick before bridge handshake");
    assert.equal(
      controller.handleMessage({
        source: frameWin,
        origin: "http://127.0.0.1:5175",
        data: { [PREVIEW_BRIDGE_KEY]: "preview-ready" },
      }),
      true,
    );
    assert.equal(controller.getSnapshot().bridgeSeen, true);
    assert.equal(controller.setPicking(true), true);
    assert.equal(controller.getSnapshot().picking, true);

    for (let i = 0; i < PREVIEW_BRIDGE_MAX_LOGS + 25; i += 1) {
      controller.handleMessage({
        source: frameWin,
        origin: "http://127.0.0.1:5175",
        data: { [PREVIEW_BRIDGE_KEY]: "preview-log", level: "info", msg: `line-${i}`, src: "" },
      });
    }
    assert.equal(controller.getSnapshot().logs.length, PREVIEW_BRIDGE_MAX_LOGS);

    controller.dispose();
    assert.equal(
      controller.handleMessage({
        source: frameWin,
        origin: "http://127.0.0.1:5175",
        data: { [PREVIEW_BRIDGE_KEY]: "preview-log", level: "error", msg: "after-dispose", src: "" },
      }),
      false,
    );

    const store = new Map();
    const memoryStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    };
    rememberLastLocalPreviewUrl("https://example.com", memoryStorage);
    assert.equal(readLastLocalPreviewUrl(memoryStorage), "");
    rememberLastLocalPreviewUrl("http://127.0.0.1:5175/", memoryStorage);
    assert.equal(readLastLocalPreviewUrl(memoryStorage), "http://127.0.0.1:5175/");

    const withSrc = formatPickedElementContext({
      tag: "button",
      selector: "#go",
      text: "Go",
      cls: "btn",
      isLeaf: true,
      source: { file: "src/App.tsx", line: 12 },
      color: "rgb(0,0,0)",
      background: "rgb(255,255,255)",
      fontSize: "14px",
      fontWeight: "500",
      padding: "4px 8px",
      margin: "0px",
      borderRadius: "4px",
      size: "80x32",
      outerHTML: "<button>Go</button>",
    });
    assert.match(withSrc, /源码：src\/App\.tsx:12/);

    const noSrc = formatPickedElementContext({
      tag: "div",
      selector: "div.card",
      text: "Hi",
      cls: "card",
      isLeaf: false,
      source: null,
      color: "rgb(0,0,0)",
      background: "rgb(255,255,255)",
      fontSize: "14px",
      fontWeight: "400",
      padding: "8px",
      margin: "0px",
      borderRadius: "8px",
      size: "200x100",
      outerHTML: "<div>Hi</div>",
    });
    assert.match(noSrc, /别照着上面的 computed 值硬写/);
  });

  test("Rust mount and Next consumer stay wired to the single independent source", () => {
    const rsCode = stripLineComments(BRIDGE_RS);
    assert.match(
      rsCode,
      /include_str!\("\.\.\/\.\.\/src-next\/features\/browser\/preview-bridge\.js"\)/,
    );
    const includes = [...rsCode.matchAll(/include_str!\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);
    assert.ok(
      includes.includes("../../src-next/features/browser/preview-bridge.js") &&
        includes.every((arg) => arg === "../../src-next/features/browser/preview-bridge.js" || arg === "preview_bridge.rs"),
    );
    assert.match(rsCode, /\.js_init_script_on_all_frames\(PREVIEW_BRIDGE_JS\)/);
    assert.match(stripLineComments(LIB_RS), /\.plugin\(preview_bridge::init\(\)\)/);

    assert.match(PANEL_TSX, /from "\.\/previewBridge"/);
    assert.match(PANEL_TSX, /sandbox="allow-scripts allow-same-origin allow-forms"/);
    assert.ok(!PANEL_TSX.includes("allow-top-navigation"));
  });
});

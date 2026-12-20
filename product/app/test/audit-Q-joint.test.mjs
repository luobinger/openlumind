// Q 组联测（P + O + G2 整合树）：
// - P 的 D63 异常流判定/续传/重定向限制 + O 的 Next profile、受管令牌同源限制；
// - P 的审批偏好设置 + G2 的设置搜索定位/中英文检索；
// - B 正式构建门禁 pending + G2 首帧同步语言初始化。
// 全部使用内存 fetch、模拟端口/MemoryStorage/临时目录，不读取真实凭据、不外连、不启动桌面。
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) {
      return { format: "module", source: "export default {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
register();
globalThis.React = React;

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, "..");
const REPO_ROOT = join(HERE, "..", "..", "..");

const {
  DEFAULT_GATEWAY_BASE_URL,
  GatewayClient,
  GatewaySecurityError,
  GatewayStreamProtocolError,
  NEXT_GATEWAY_BASE_URL,
  createRuntimeGatewayClient,
  createRuntimeTokenProvider,
  readRuntimeProfile,
} = await import("../src-next/core/gateway/index.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { initLocale } = await import("../src-next/app/firstFrame.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const {
  SETTINGS_SEARCH_INDEX,
  planSettingsSearchReveal,
  searchSettings,
} = await import("../src-next/features/settings/settingsModel.ts");
const { DEFAULT_SETTINGS_TAB_SPECS } = await import(
  "../src-next/features/settings/defaultSettingsTabs.ts"
);
const {
  readSecuritySettings,
  writeSecuritySettings,
} = await import("../src-next/features/settings/settingsPrefs.ts");
const { SecurityTab } = await import("../src-next/features/settings/SecurityTab.tsx");

const originalProfile = Object.getOwnPropertyDescriptor(globalThis, "__OPENLUMIND_PROFILE__");
const originalRuntime = Object.getOwnPropertyDescriptor(globalThis, "__OPENLUMIND_RUNTIME__");

function setGlobals(profile, runtime) {
  if (profile === undefined) delete globalThis.__OPENLUMIND_PROFILE__;
  else globalThis.__OPENLUMIND_PROFILE__ = profile;
  if (runtime === undefined) delete globalThis.__OPENLUMIND_RUNTIME__;
  else globalThis.__OPENLUMIND_RUNTIME__ = runtime;
}

afterEach(() => {
  if (originalProfile) {
    Object.defineProperty(globalThis, "__OPENLUMIND_PROFILE__", originalProfile);
  } else {
    delete globalThis.__OPENLUMIND_PROFILE__;
  }
  if (originalRuntime) {
    Object.defineProperty(globalThis, "__OPENLUMIND_RUNTIME__", originalRuntime);
  } else {
    delete globalThis.__OPENLUMIND_RUNTIME__;
  }
  setLocale("zh-CN", { persist: false });
});

function normalizeHeaders(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === "function" && !Array.isArray(headers)) {
    headers.forEach((value, key) => {
      out[String(key).toLowerCase()] = value;
    });
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

const NEXT_SCOPE = {
  __OPENLUMIND_PROFILE__: "next",
  __OPENLUMIND_RUNTIME__: {
    managed: true,
    baseUrl: "http://127.0.0.1:18787",
    token: "tok-next-joint",
  },
};

const RELEASE_SCOPE = {
  __OPENLUMIND_PROFILE__: "release",
  __OPENLUMIND_RUNTIME__: {
    managed: true,
    baseUrl: "http://127.0.0.1:8787",
    token: "tok-release-joint",
  },
};

const frame = (payload) => `data: ${JSON.stringify(payload)}\n\n`;
const done = "data: [DONE]\n\n";
const choice = (delta, finish_reason = null, index = 0) =>
  frame({ choices: [{ index, delta, finish_reason }] });
const text = choice({ content: "已收到的文字" });
const tool = (args = '{"path":"README.md"}') =>
  choice({
    tool_calls: [{ index: 0, id: "read", function: { name: "read_file", arguments: args } }],
  });
const finish = choice({}, "tool_calls");
const failure = frame({ error: { message: "fixture" } });

function sseResponse(body) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function redirectResponse(status, location) {
  return new Response(null, { status, headers: { location } });
}

async function runChat(first, { scope = NEXT_SCOPE, resume } = {}) {
  const requests = [];
  const client = createRuntimeGatewayClient(
    {
      fetch: async (url, init) => {
        const path = new URL(url).pathname;
        requests.push({
          url: String(url),
          path,
          headers: normalizeHeaders(init.headers),
          redirect: init.redirect,
          body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
        });
        const data =
          requests.length === 1
            ? first
            : path === "/v1/stream/resume"
              ? resume
              : choice({ content: "完成" }, "stop") + done;
        return sseResponse(data);
      },
    },
    scope,
  );
  const calls = [];
  const chat = new ChatOrchestrator({
    sessionId: "q-joint-fixture",
    workspaceRoot: "/fixture",
    gatewayClient: client,
    offlineDemoOnGatewayUnavailable: false,
    toolDispatch: async (call) => {
      calls.push(call);
      return { ok: true, content: "fixture" };
    },
  });
  try {
    chat.setExecutionMode("agent");
    const result = await chat.sendMessage("读取文件");
    const assistant = chat.store.getSnapshot().messages.at(-1);
    return { result, assistant, calls, requests };
  } finally {
    chat.dispose();
  }
}

describe("Q 联测 · P 网关安全与 O Next 隔离", () => {
  test("默认网关按 profile 选择，Next 受管令牌只发往绑定 origin，且本地重定向被拒", async () => {
    // 默认 GatewayClient（不传 baseUrl）在 Next profile 下必须落到 18787，不能回到正式版 8787。
    setGlobals("next", undefined);
    const nextCalls = [];
    const nextClient = new GatewayClient({
      fetch: async (url, init) => {
        nextCalls.push({ url: String(url), headers: normalizeHeaders(init.headers), redirect: init.redirect });
        return jsonResponse({ ok: true });
      },
    });
    await nextClient.listModels();
    assert.equal(new URL(nextCalls[0].url).origin, NEXT_GATEWAY_BASE_URL);
    assert.notEqual(new URL(nextCalls[0].url).origin, DEFAULT_GATEWAY_BASE_URL);
    assert.equal(nextCalls[0].redirect, "error", "本机网关请求必须禁用自动跟随重定向");

    setGlobals("release", undefined);
    const releaseCalls = [];
    const releaseClient = new GatewayClient({
      fetch: async (url, init) => {
        releaseCalls.push({ url: String(url), headers: normalizeHeaders(init.headers) });
        return jsonResponse({ ok: true });
      },
    });
    await releaseClient.listModels();
    assert.equal(new URL(releaseCalls[0].url).origin, DEFAULT_GATEWAY_BASE_URL);

    // Next 受管运行时：令牌只随 18787 同源请求发出；18787 上的本地 302 不得被跟随到 8787。
    const redirectCalls = [];
    const guarded = createRuntimeGatewayClient(
      {
        fetch: async (url, init) => {
          redirectCalls.push({
            url: String(url),
            headers: normalizeHeaders(init.headers),
            redirect: init.redirect,
          });
          return redirectResponse(302, "http://127.0.0.1:8787/api/models");
        },
      },
      NEXT_SCOPE,
    );
    await assert.rejects(
      guarded.listModels(),
      (err) => err instanceof GatewaySecurityError && err.reason === "local_redirect_refused",
    );
    assert.equal(redirectCalls.length, 1, "本地重定向必须在第一次响应后停止，不得向 8787 发第二次请求");
    assert.equal(new URL(redirectCalls[0].url).origin, NEXT_GATEWAY_BASE_URL);
    assert.equal(redirectCalls[0].headers["x-openlumind-token"], "tok-next-joint");
    assert.equal(redirectCalls[0].redirect, "error");

    // 正式版受管令牌同样不得被本机重定向带到别的端口（如 Next 18787）。
    const releaseRedirectCalls = [];
    const releaseGuarded = createRuntimeGatewayClient(
      {
        fetch: async (url, init) => {
          releaseRedirectCalls.push({
            url: String(url),
            headers: normalizeHeaders(init.headers),
            redirect: init.redirect,
          });
          return redirectResponse(302, "http://127.0.0.1:18787/health");
        },
      },
      RELEASE_SCOPE,
    );
    await assert.rejects(
      releaseGuarded.health(),
      (err) => err instanceof GatewaySecurityError && err.reason === "local_redirect_refused",
    );
    assert.equal(releaseRedirectCalls.length, 1);
    assert.equal(new URL(releaseRedirectCalls[0].url).origin, DEFAULT_GATEWAY_BASE_URL);
    assert.equal(releaseRedirectCalls[0].headers["x-openlumind-token"], "tok-release-joint");
    assert.equal(readRuntimeProfile(NEXT_SCOPE), "next");
    assert.equal(readRuntimeProfile(RELEASE_SCOPE), "release");
    // O 组受管令牌同源限制：同主机不同端口（18787 vs 8787/18788）也不能拿到令牌。
    assert.equal(createRuntimeTokenProvider("http://127.0.0.1:18787", NEXT_SCOPE)(), "tok-next-joint");
    assert.equal(createRuntimeTokenProvider("http://127.0.0.1:8787", NEXT_SCOPE)(), null);
    assert.equal(createRuntimeTokenProvider("http://127.0.0.1:18788", NEXT_SCOPE)(), null);
  });

  test("Next 受管运行时下正常工具轮恰分发一次，且请求携带同源令牌", async () => {
    const { result, calls, requests, assistant } = await runChat(tool() + finish + done);
    assert.deepEqual([result.outcome, calls.length, calls[0]?.type], ["success", 1, "read_file"]);
    assert.equal(assistant.content, "完成");
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(new URL(request.url).origin, NEXT_GATEWAY_BASE_URL);
      assert.equal(request.headers["x-openlumind-token"], "tok-next-joint");
    }
    assert.equal(requests[0].path, "/v1/chat/completions");
    assert.equal(requests[1].path, "/v1/chat/completions");
  });

  test("Next 受管运行时下异常流一律零分发且不触发续传", async () => {
    for (const [label, stream] of [
      ["missing finish", tool() + done],
      ["wrong candidate", tool() + choice({}, "tool_calls", 1) + done],
      ["upstream error", tool() + failure + done],
      ["malformed arguments", tool('{"path":') + finish + done],
    ]) {
      const { result, assistant, calls, requests } = await runChat(stream);
      assert.deepEqual(
        [result.outcome, calls.length, requests.length, result.receipts.length],
        ["error", 0, 1, 0],
        `${label} 必须失败关闭且零派发`,
      );
      assert.equal(assistant.content, "");
      assert.equal(assistant.toolCalls?.length ?? 0, 0);
      assert.equal(new URL(requests[0].url).origin, NEXT_GATEWAY_BASE_URL);
      assert.equal(requests[0].headers["x-openlumind-token"], "tok-next-joint");
      assert.equal(requests[0].path, "/v1/chat/completions");
    }
  });

  test("Next 受管运行时断流续传沿用同源令牌、精确字节偏移，跨连接只分发一次", async () => {
    const prefix = text + tool('{"path":"');
    const suffix = choice({
      tool_calls: [{ index: 0, function: { arguments: '说明.md"}' } }],
    });
    const { result, calls, requests } = await runChat(prefix + suffix.slice(0, -5), {
      resume: suffix + finish + done,
    });
    assert.deepEqual([result.outcome, calls.length, calls[0]?.path], ["success", 1, "说明.md"]);
    // 1 次初连 + 1 次续传 + 1 次工具结果后的第二轮模型回答；跨两次连接只合成一次分发。
    assert.deepEqual(
      requests.map((request) => request.path),
      ["/v1/chat/completions", "/v1/stream/resume", "/v1/chat/completions"],
    );
    assert.equal(requests[1].body.offset, Buffer.byteLength(prefix));
    for (const request of requests) {
      assert.equal(new URL(request.url).origin, NEXT_GATEWAY_BASE_URL);
      assert.equal(request.headers["x-openlumind-token"], "tok-next-joint");
    }
  });

  test("GatewayStreamProtocolError 仍从 gateway 公共入口导出，且受管运行时客户端可正常实例化", () => {
    assert.equal(typeof GatewayStreamProtocolError, "function");
    const client = createRuntimeGatewayClient(
      { fetch: async () => jsonResponse({ ok: true }) },
      NEXT_SCOPE,
    );
    assert.equal(client.baseUrl, NEXT_GATEWAY_BASE_URL);
  });
});

function renderSecurityTab(storage) {
  const spec = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === "security");
  assert.ok(spec, "security tab spec missing");
  const html = renderToStaticMarkup(
    h(SecurityTab, {
      tab: { ...spec, loadComponent: async () => ({ default: SecurityTab }) },
      storage,
    }),
  );
  const root = parse(html);
  const rows = root
    .querySelectorAll("[data-settings-row-label]")
    .map((el) => el.getAttribute("data-settings-row-label"));
  const sections = root.querySelectorAll(".settings-group").map((sectionEl) => ({
    title: sectionEl.querySelector("[data-ol-title]")?.getAttribute("data-ol-title") ?? "",
    rows: sectionEl
      .querySelectorAll("[data-settings-row-label]")
      .map((el) => el.getAttribute("data-settings-row-label")),
  }));
  return { html, root, rows, sections };
}

describe("Q 联测 · P 审批偏好与 G2 设置搜索定位", () => {
  test("审批偏好从本机设置回显到安全页真实控件，搜索索引与渲染行双向一致", () => {
    const storage = new MemoryStorage();
    assert.deepEqual(readSecuritySettings(storage), {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    });
    writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: false }, storage);
    const { root, rows, sections } = renderSecurityTab(storage);
    assert.ok(rows.includes("改动前审批"));
    assert.ok(rows.includes("高危命令拦截"));
    const strictButton = root.querySelector('[data-testid="security-approval-strict"]');
    const askButton = root.querySelector('[data-testid="security-approval-ask"]');
    const autoButton = root.querySelector('[data-testid="security-approval-auto"]');
    assert.equal(strictButton?.getAttribute("aria-pressed"), "true");
    assert.equal(askButton?.getAttribute("aria-pressed"), "false");
    assert.equal(autoButton?.getAttribute("aria-pressed"), "false");
    const dangerousSwitch = root.querySelector('[data-testid="security-block-dangerous"]');
    assert.equal(dangerousSwitch?.getAttribute("aria-checked"), "false");

    const sectionLikes = sections.map(({ title }) => ({ title, collapsible: true }));
    const zhHit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "改动前审批", "zh-CN").find(
      (hit) => hit.id === "security" && hit.section === "工作与数据",
    );
    assert.ok(zhHit, "中文搜索必须命中安全页的改动前审批行");
    assert.equal(zhHit.label, "改动前审批");
    assert.match(zhHit.where, /^隐私与安全/);
    const zhPlan = planSettingsSearchReveal(sectionLikes, zhHit);
    assert.ok(zhPlan && zhPlan.sectionIndex >= 0);
    assert.equal(sections[zhPlan.sectionIndex].title, "工作与数据");
    assert.ok(sections[zhPlan.sectionIndex].rows.includes("改动前审批"));

    // G2 的中英文搜索：切英文后 approval / dangerous 必须定位到 D 组新增的英文行与英文分组，
    // 中文原词（改动前审批 / 高危命令拦截）也要能找回同一条目并落在真实英文行上。
    setLocale("en-US", { persist: false });
    const enRendered = renderSecurityTab(storage);
    assert.ok(enRendered.rows.includes("Approval before changes"));
    assert.ok(enRendered.rows.includes("Dangerous command blocking"));
    assert.equal(
      enRendered.root.querySelector('[data-testid="security-approval-strict"]')?.getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      enRendered.root.querySelector('[data-testid="security-block-dangerous"]')?.getAttribute("aria-checked"),
      "false",
    );
    const enSectionLikes = enRendered.sections.map(({ title }) => ({ title, collapsible: true }));

    const enApproval = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "approval", "en-US").find(
      (hit) => hit.id === "security" && hit.label === "Approval before changes",
    );
    assert.ok(enApproval, "英文查询 approval 必须命中安全页改动前审批");
    assert.equal(enApproval.section, "Work & Data");
    assert.equal(enApproval.where, "Privacy & Security · Work & Data");
    const enDangerous = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "dangerous", "en-US").find(
      (hit) => hit.id === "security" && hit.label === "Dangerous command blocking",
    );
    assert.ok(enDangerous, "英文查询 dangerous 必须命中安全页高危命令拦截");
    assert.equal(enDangerous.section, "Work & Data");
    const enPlan = planSettingsSearchReveal(enSectionLikes, enApproval);
    assert.ok(enPlan && enPlan.sectionIndex >= 0);
    assert.equal(enRendered.sections[enPlan.sectionIndex].title, "Work & Data");
    assert.ok(enRendered.sections[enPlan.sectionIndex].rows.includes("Approval before changes"));

    const zhQueryInEn = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "改动前审批", "en-US").find(
      (hit) => hit.id === "security" && hit.label === "Approval before changes",
    );
    assert.ok(zhQueryInEn, "英文界面下中文原词必须仍能命中英文渲染行");
    assert.equal(zhQueryInEn.section, "Work & Data");
    const zhQueryInEnPlan = planSettingsSearchReveal(enSectionLikes, zhQueryInEn);
    assert.ok(zhQueryInEnPlan && zhQueryInEnPlan.sectionIndex >= 0);
    assert.equal(enRendered.sections[zhQueryInEnPlan.sectionIndex].title, "Work & Data");
    assert.ok(enRendered.sections[zhQueryInEnPlan.sectionIndex].rows.includes("Approval before changes"));

    // 反向同样成立：中文界面下英文查询仍命中中文行并定位到中文分组。
    setLocale("zh-CN", { persist: false });
    const enQueryInZh = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "approval", "zh-CN").find(
      (hit) => hit.id === "security" && hit.label === "改动前审批",
    );
    assert.ok(enQueryInZh, "中文界面下英文查询必须仍能命中中文渲染行");
    assert.equal(enQueryInZh.section, "工作与数据");
    const enQueryInZhPlan = planSettingsSearchReveal(sectionLikes, enQueryInZh);
    assert.ok(enQueryInZhPlan && enQueryInZhPlan.sectionIndex >= 0);
    assert.equal(sections[enQueryInZhPlan.sectionIndex].title, "工作与数据");

    // 索引不能残留 D 组已经接通的旧“未注入”说明，也不能有幽灵条目。
    const securityEntries = SETTINGS_SEARCH_INDEX.security ?? [];
    assert.ok(securityEntries.some((entry) => entry.label === "改动前审批"));
    assert.ok(securityEntries.some((entry) => entry.label === "高危命令拦截"));
    assert.equal(
      securityEntries.some((entry) => entry.label === "改动前审批与自动模式"),
      false,
    );
  });
});

describe("Q 联测 · B 正式门禁 pending 与 G2 首帧语言", () => {
  test("正式构建验收标记保持 pending，默认 Tauri 构建门禁在任何副作用前拒绝", () => {
    const markerText = readFileSync(join(REPO_ROOT, "product/scripts/next_acceptance.txt"), "utf8");
    const markers = markerText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    assert.deepEqual(markers, ["pending"], "验收标记必须保持 pending，不能被整合流程提前改成 accepted");

    const tauriConf = JSON.parse(
      readFileSync(join(APP_ROOT, "src-tauri/tauri.conf.json"), "utf8"),
    );
    const hook = tauriConf.build?.beforeBuildCommand ?? "";
    assert.ok(hook.indexOf("next_acceptance_gate.sh") >= 0);
    assert.ok(hook.indexOf("next_acceptance_gate.sh") < hook.indexOf("npm run build:next"));

    const home = mkdtempSync(join(tmpdir(), "ol-q-gate-home-"));
    try {
      const gate = spawnSync(
        "bash",
        ["product/scripts/next_acceptance_gate.sh", "tauri-build"],
        {
          cwd: REPO_ROOT,
          encoding: "utf8",
          env: { PATH: process.env.PATH, HOME: home },
          timeout: 10000,
        },
      );
      assert.equal(gate.status, 6, `pending 状态必须拒绝并返回 6，实际 ${gate.status}: ${gate.stderr}`);
      assert.match(gate.stderr, /\[next_acceptance\] REFUSED/);
      assert.match(gate.stderr, /pending/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("首帧语言同步恢复并在 React 提交前生效，不依赖网络或异步 IPC", () => {
    const mainTsx = readFileSync(join(APP_ROOT, "src-next/main.tsx"), "utf8");
    const zoomIdx = mainTsx.indexOf("syncInitialUiZoom");
    const localeIdx = mainTsx.indexOf("initLocale()");
    const nlsIdx = mainTsx.indexOf("await loadMonacoNls()");
    const flushIdx = mainTsx.indexOf("flushSync(");
    assert.ok(zoomIdx >= 0 && localeIdx > zoomIdx && nlsIdx > localeIdx && flushIdx > nlsIdx);
    assert.doesNotMatch(mainTsx, /await\s+initLocale\(/);

    const makeStorage = (initial = {}) => {
      const map = new Map(Object.entries(initial));
      return {
        getItem: (key) => (map.has(key) ? map.get(key) : null),
        setItem: (key, value) => {
          map.set(key, String(value));
        },
      };
    };
    const makeRoot = () => ({
      lang: "",
      attrs: {},
      dataset: {},
      setAttribute(name, value) {
        this.attrs[name] = value;
        if (name === "lang") this.lang = value;
      },
    });

    const enRoot = makeRoot();
    assert.equal(
      initLocale({
        storage: makeStorage({ "openlumind.locale": "en-US" }),
        root: enRoot,
      }),
      "en-US",
    );
    assert.equal(enRoot.lang, "en-US");
    assert.equal(enRoot.dataset.olLocale, "en-US");

    const zhRoot = makeRoot();
    assert.equal(initLocale({ storage: makeStorage(), root: zhRoot }), "zh-CN");
    assert.equal(zhRoot.lang, "zh-CN");
  });
});

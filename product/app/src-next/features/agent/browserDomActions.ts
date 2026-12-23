/**
 * `browser` 高频 DOM 动作处理器（hover / focus / blur / clear / select / dblclick / rightclick / append / toggle / uncheck / wheel / read / find / assert）。
 * 全部复用现有 `browser.eval` IPC，所有用户输入一律经 JSON.stringify 参数化嵌入，零字符串拼接注入。
 */

import type { AgentToolCall } from "./evidenceLedger";
import { makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";

export interface BrowserDomHelpers {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly ok: (
    content: string,
    options?: { readonly mutated?: boolean; readonly exitCode?: number | null; readonly raw?: unknown },
  ) => ToolReceipt;
  readonly fail: (
    code: string,
    message: string,
    options?: { readonly attempted?: boolean; readonly exitCode?: number | null; readonly raw?: unknown },
  ) => ToolReceipt;
}

export const BROWSER_DOM_READ_ACTIONS = new Set(["read", "find", "assert"]);
export const BROWSER_DOM_WRITE_ACTIONS = new Set([
  "hover",
  "focus",
  "blur",
  "clear",
  "select",
  "dblclick",
  "rightclick",
  "append",
  "toggle",
  "uncheck",
  "wheel",
]);
export const BROWSER_DOM_ACTIONS = new Set([
  ...BROWSER_DOM_READ_ACTIONS,
  ...BROWSER_DOM_WRITE_ACTIONS,
]);

export const BROWSER_READ_DEFAULT_CHARS = 6000;
export const BROWSER_READ_MAX_CHARS = 12000;
export const BROWSER_FIND_DEFAULT_LIMIT = 10;
export const BROWSER_FIND_MAX_LIMIT = 50;

function pickStr(raw: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "string" && val.trim().length > 0) return val;
  }
  return undefined;
}

function pickOptStr(raw: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "string") return val;
  }
  return undefined;
}

function pickInt(raw: Record<string, unknown>, key: string): number | undefined {
  const val = raw[key];
  if (val === undefined) return undefined;
  return typeof val === "number" && Number.isSafeInteger(val) ? val : NaN;
}

function pickFiniteNum(raw: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (val === undefined) continue;
    return typeof val === "number" && Number.isFinite(val) ? val : NaN;
  }
  return undefined;
}

export function validateBrowserDomArgs(
  action: string,
  raw: Record<string, unknown>,
): { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string } {
  if (BROWSER_DOM_READ_ACTIONS.has(action)) {
    for (const forbidden of ["script", "code", "expr"] as const) {
      if (raw[forbidden] !== undefined) {
        return {
          ok: false,
          code: "UNSUPPORTED_TOOL_ARGUMENT",
          message: `browser ${action} 不接受任意脚本参数 ${forbidden}。未执行。`,
        };
      }
    }
  }
  if (action === "hover" || action === "focus" || action === "clear" || action === "dblclick" || action === "rightclick" || action === "toggle" || action === "uncheck") {
    if (!pickStr(raw, "selector", "ref", "target")) {
      return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message: `browser ${action} 需要 selector。未执行。` };
    }
    return { ok: true };
  }
  if (action === "append") {
    if (!pickStr(raw, "selector", "ref", "target") || pickOptStr(raw, "text", "value") === undefined) {
      return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message: "browser append 需要 selector 与 text。未执行。" };
    }
    return { ok: true };
  }
  if (action === "wheel") {
    const amount = pickFiniteNum(raw, "amount");
    if (amount !== undefined && Number.isNaN(amount)) {
      return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message: "browser wheel 的 amount 必须是有限数字。未执行。" };
    }
    return { ok: true };
  }
  if (action === "blur") {
    return { ok: true };
  }
  if (action === "select") {
    if (!pickStr(raw, "selector", "ref", "target") || pickOptStr(raw, "text", "value") === undefined) {
      return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message: "browser select 需要 selector 与 text（选项值或显示文本）。未执行。" };
    }
    return { ok: true };
  }
  if (action === "read") {
    const offset = pickInt(raw, "offset");
    if (offset !== undefined && (Number.isNaN(offset) || offset < 0)) {
      return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message: "browser read 的 offset 必须是 >= 0 的整数。未执行。" };
    }
    const maxChars = pickInt(raw, "max_chars");
    if (maxChars !== undefined && (Number.isNaN(maxChars) || maxChars < 1 || maxChars > BROWSER_READ_MAX_CHARS)) {
      return {
        ok: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: `browser read 的 max_chars 必须是 1 到 ${BROWSER_READ_MAX_CHARS} 的整数。未执行。`,
      };
    }
    return { ok: true };
  }
  if (action === "find") {
    const hasQuery = pickOptStr(raw, "text") !== undefined || pickOptStr(raw, "pattern") !== undefined;
    if (!hasQuery || (!pickStr(raw, "text") && !pickStr(raw, "pattern"))) {
      return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message: "browser find 需要非空的 text 或 pattern。未执行。" };
    }
    const limit = pickInt(raw, "limit");
    if (limit !== undefined && (Number.isNaN(limit) || limit < 1 || limit > BROWSER_FIND_MAX_LIMIT)) {
      return {
        ok: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: `browser find 的 limit 必须是 1 到 ${BROWSER_FIND_MAX_LIMIT} 的整数。未执行。`,
      };
    }
    return { ok: true };
  }
  if (action === "assert") {
    if (!pickStr(raw, "selector", "ref", "target") && !pickStr(raw, "text") && !pickStr(raw, "pattern")) {
      return {
        ok: false,
        code: "INVALID_TOOL_ARGUMENTS",
        message: "browser assert 至少需要 selector、text 或 pattern 之一。未执行。",
      };
    }
    return { ok: true };
  }
  return { ok: false, code: "UNSUPPORTED_TOOL_ACTION", message: `未知 DOM 动作：${action}` };
}

export function buildBrowserDomScript(action: string, raw: Record<string, unknown>): string {
  const selector = pickStr(raw, "selector", "ref", "target") ?? null;
  const text = pickOptStr(raw, "text", "value") ?? null;
  const pattern = pickStr(raw, "pattern") ?? null;
  const selArg = JSON.stringify(selector);
  const textArg = JSON.stringify(text);
  const patArg = JSON.stringify(pattern);

  switch (action) {
    case "hover":
      return `(() => {
  const sel = ${selArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  el.scrollIntoView({ block: "center", inline: "nearest" });
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter", "mousemove"]) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
  }
  return JSON.stringify({ ok: true, action: "hover", tag: el.tagName.toLowerCase(), selector: sel });
})()`;
    case "focus":
      return `(() => {
  const sel = ${selArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  if (typeof el.focus === "function") el.focus();
  return JSON.stringify({ ok: true, action: "focus", tag: el.tagName.toLowerCase(), focused: document.activeElement === el });
})()`;
    case "blur":
      return `(() => {
  const sel = ${selArg};
  const el = sel ? document.querySelector(sel) : document.activeElement;
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  if (typeof el.blur === "function") el.blur();
  return JSON.stringify({ ok: true, action: "blur", tag: (el.tagName || "").toLowerCase(), stillFocused: document.activeElement === el });
})()`;
    case "clear":
      return `(() => {
  const sel = ${selArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  if (el.isContentEditable) {
    el.textContent = "";
  } else if (el instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(el, ""); else el.value = "";
  } else if (el instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(el, ""); else el.value = "";
  } else {
    return JSON.stringify({ ok: false, error: "element_not_clearable", tag: el.tagName.toLowerCase() });
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return JSON.stringify({ ok: true, action: "clear", tag: el.tagName.toLowerCase() });
})()`;
    case "dblclick":
      return `(() => {
  const sel = ${selArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  el.scrollIntoView({ block: "center", inline: "nearest" });
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (const detail of [1, 2]) {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type.endsWith("down") ? 1 : 0, detail, clientX: cx, clientY: cy }));
    }
  }
  el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0, detail: 2, clientX: cx, clientY: cy }));
  return JSON.stringify({ ok: true, action: "dblclick", tag: el.tagName.toLowerCase(), selector: sel });
})()`;
    case "rightclick":
      return `(() => {
  const sel = ${selArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  el.scrollIntoView({ block: "center", inline: "nearest" });
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (const [type, buttons] of [["pointerdown", 2], ["mousedown", 2], ["pointerup", 0], ["mouseup", 0], ["contextmenu", 0]]) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 2, buttons, clientX: cx, clientY: cy }));
  }
  return JSON.stringify({ ok: true, action: "rightclick", tag: el.tagName.toLowerCase(), selector: sel });
})()`;
    case "append":
      return `(() => {
  const sel = ${selArg};
  const extra = ${textArg} ?? "";
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  if (el.isContentEditable) {
    el.textContent = String(el.textContent ?? "") + extra;
  } else if (el instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    const next = el.value + extra;
    if (setter) setter.call(el, next); else el.value = next;
  } else if (el instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    const next = el.value + extra;
    if (setter) setter.call(el, next); else el.value = next;
  } else {
    return JSON.stringify({ ok: false, error: "element_not_editable", tag: el.tagName.toLowerCase() });
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return JSON.stringify({ ok: true, action: "append", tag: el.tagName.toLowerCase(), addedLength: extra.length });
})()`;
    case "toggle":
      return `(() => {
  const sel = ${selArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    const prev = el.checked;
    const next = el.type === "checkbox" ? !prev : true;
    if (prev === next) return JSON.stringify({ ok: true, action: "toggle", checked: next, changed: false });
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
    if (setter) setter.call(el, next); else el.checked = next;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return JSON.stringify({ ok: true, action: "toggle", checked: el.checked, changed: el.checked !== prev });
  }
  const role = el.getAttribute("role");
  const aria = el.getAttribute("aria-checked");
  if ((role === "checkbox" || role === "switch") && (aria === "true" || aria === "false")) {
    el.click();
    const after = el.getAttribute("aria-checked");
    return JSON.stringify({ ok: true, action: "toggle", ariaCheckedBefore: aria, ariaCheckedAfter: after, changed: after !== aria });
  }
  return JSON.stringify({ ok: false, error: "element_not_toggleable", tag: el.tagName.toLowerCase() });
})()`;
    case "uncheck":
      return `(() => {
  const sel = ${selArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  if (el instanceof HTMLInputElement && el.type === "checkbox") {
    if (!el.checked) return JSON.stringify({ ok: true, action: "uncheck", checked: false, changed: false });
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
    if (setter) setter.call(el, false); else el.checked = false;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return JSON.stringify({ ok: true, action: "uncheck", checked: el.checked, changed: !el.checked });
  }
  const role = el.getAttribute("role");
  const aria = el.getAttribute("aria-checked");
  if ((role === "checkbox" || role === "switch") && (aria === "true" || aria === "false")) {
    if (aria === "false") return JSON.stringify({ ok: true, action: "uncheck", ariaChecked: "false", changed: false });
    el.click();
    const after = el.getAttribute("aria-checked");
    return JSON.stringify({ ok: true, action: "uncheck", ariaCheckedBefore: aria, ariaCheckedAfter: after, changed: after !== aria });
  }
  return JSON.stringify({ ok: false, error: "element_not_checkable", tag: el.tagName.toLowerCase() });
})()`;
    case "wheel": {
      const amount = pickFiniteNum(raw, "amount") ?? 300;
      return `(() => {
  const sel = ${selArg};
  const deltaY = ${amount};
  const el = sel ? document.querySelector(sel) : (document.scrollingElement || document.documentElement);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, clientX: cx, clientY: cy });
  const notCanceled = el.dispatchEvent(ev);
  if (notCanceled) {
    if (sel && typeof el.scrollBy === "function" && el.scrollHeight > el.clientHeight) {
      el.scrollBy({ top: deltaY });
    } else {
      window.scrollBy({ top: deltaY });
    }
  }
  return JSON.stringify({ ok: true, action: "wheel", selector: sel || "window", deltaY, prevented: !notCanceled, scrollY: window.scrollY });
})()`;
    }
    case "select":
      return `(() => {
  const sel = ${selArg};
  const target = ${textArg};
  const el = document.querySelector(sel);
  if (!el) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  if (!(el instanceof HTMLSelectElement)) return JSON.stringify({ ok: false, error: "element_not_select", tag: el.tagName.toLowerCase() });
  const opts = Array.from(el.options);
  const hit = opts.find(o => o.value === target) || opts.find(o => o.text.trim() === target.trim());
  if (!hit) return JSON.stringify({ ok: false, error: "option_not_found", target, available: opts.slice(0, 30).map(o => ({ value: o.value, text: o.text.trim() })) });
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  if (setter) setter.call(el, hit.value); else el.value = hit.value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return JSON.stringify({ ok: true, action: "select", value: el.value, text: hit.text.trim() });
})()`;
    case "read": {
      const offset = pickInt(raw, "offset") ?? 0;
      const maxChars = pickInt(raw, "max_chars") ?? BROWSER_READ_DEFAULT_CHARS;
      return `(() => {
  const sel = ${selArg};
  const root = sel ? document.querySelector(sel) : document.body;
  if (!root) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  const full = String(root.innerText ?? root.textContent ?? "");
  const offset = ${offset};
  const maxChars = ${maxChars};
  const slice = full.slice(offset, offset + maxChars);
  const next = offset + slice.length;
  return JSON.stringify({ ok: true, url: location.href, title: document.title, selector: sel || "body", offset, totalChars: full.length, truncated: next < full.length, nextOffset: next < full.length ? next : null, text: slice });
})()`;
    }
    case "find": {
      const limit = pickInt(raw, "limit") ?? BROWSER_FIND_DEFAULT_LIMIT;
      return `(() => {
  const sel = ${selArg};
  const txt = ${textArg};
  const pat = ${patArg};
  const limit = ${limit};
  let re = null;
  if (pat) { try { re = new RegExp(pat, "i"); } catch (e) { return JSON.stringify({ ok: false, error: "invalid_pattern", message: String(e) }); } }
  const needle = txt ? txt.toLowerCase() : "";
  const root = sel ? document.querySelector(sel) : document;
  if (!root) return JSON.stringify({ ok: false, error: "element_not_found", selector: sel });
  const test = (s) => re ? re.test(s) : s.toLowerCase().includes(needle);
  const all = Array.from(root.querySelectorAll("a,button,input,textarea,select,label,h1,h2,h3,h4,h5,h6,p,li,span,div,[role]"));
  const hits = [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const t = String(el.innerText || el.getAttribute("aria-label") || el.value || "").trim().replace(/\\s+/g, " ");
    if (!t || t.length > 500 || !test(t)) continue;
    if (el.children.length > 0 && Array.from(el.children).some(c => test(String(c.innerText || "")))) continue;
    const id = el.id ? "#" + CSS.escape(el.id) : el.tagName.toLowerCase();
    hits.push({ tag: el.tagName.toLowerCase(), role: el.getAttribute("role") || null, text: t.slice(0, 160), selector: id });
    if (hits.length >= limit) break;
  }
  return JSON.stringify({ ok: true, mode: pat ? "regex" : "text", query: pat || txt, count: hits.length, matches: hits });
})()`;
    }
    case "assert":
    default:
      return `(() => {
  const sel = ${selArg};
  const txt = ${textArg};
  const pat = ${patArg};
  let re = null;
  if (pat) { try { re = new RegExp(pat, "i"); } catch (e) { return JSON.stringify({ passed: false, reason: "invalid_pattern: " + String(e) }); } }
  const root = sel ? document.querySelector(sel) : document.body;
  if (!root) return JSON.stringify({ passed: false, reason: "element_not_found", selector: sel });
  if (sel) {
    const r = root.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return JSON.stringify({ passed: false, reason: "element_not_visible", selector: sel });
  }
  const content = String(root.innerText ?? root.textContent ?? "");
  if (txt && !content.includes(txt)) return JSON.stringify({ passed: false, reason: "text_not_found", expected: txt });
  if (re && !re.test(content)) return JSON.stringify({ passed: false, reason: "pattern_not_matched", expected: pat });
  return JSON.stringify({ passed: true, selector: sel || "body" });
})()`;
  }
}

function parseEvalPayload(res: unknown): Record<string, unknown> | null {
  if (!res || typeof res !== "object") return null;
  const raw = (res as { result?: unknown }).result;
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringifyResult(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export async function handleBrowserDomAction(
  action: string,
  evalFn: (args: { script: string; on?: unknown }) => Promise<unknown>,
  on: unknown,
  h: BrowserDomHelpers,
): Promise<ToolReceipt> {
  const valid = validateBrowserDomArgs(action, h.raw);
  if (!valid.ok) {
    return valid.code === "UNSUPPORTED_TOOL_ARGUMENT"
      ? h.fail(valid.code, valid.message, { attempted: false })
      : makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, valid.message);
  }
  const script = buildBrowserDomScript(action, h.raw);
  const res = await evalFn({ script, on });
  const payload = parseEvalPayload(res);
  const mutated = BROWSER_DOM_WRITE_ACTIONS.has(action);
  if (action === "assert" && payload && payload.passed === false) {
    return h.fail("BROWSER_ASSERT_FAILED", `浏览器断言未通过：${String(payload.reason ?? "failed")}`, {
      attempted: true,
      raw: { command: "browser_assert", payload, result: res },
    });
  }
  if (payload && payload.ok === false) {
    return h.fail("BROWSER_DOM_ERROR", `browser ${action} 执行失败：${String(payload.error ?? "error")}`, {
      attempted: true,
      raw: { command: `browser_${action}`, payload, result: res },
    });
  }
  return h.ok(payload ? JSON.stringify(payload, null, 2) : stringifyResult(res), {
    mutated,
    raw: { command: `browser_${action}`, ...(payload ? { payload } : {}), result: res },
  });
}

import { runtimeFor } from './agent/runtime.js';
import { createJournal } from './agent/journal.js';
import { isWriting, isCommand } from './agent/evidence.js';

const FLAGS = ["productDocs", "autoMemoryExtraction", "autoSkillCrystallize", "commercialWriteNote", "fileBloatNote", "boundaryCaseNote"];
const PRIVATE_FIELDS = ["ideProjectRoot", "ideTaskOrigin", "ideFeatureFlags", "ideContextEvents"];
const RECOVERY_STYLE_ID = "olRecoveryDialogStyles";
const RECOVERY_ABANDON_TEXT = "上次操作的执行结果未知。请先核对文件。确定结束旧任务且不重放吗？本轮写入会停止。";
const RECOVERY_EFFECTS = { write: "写入文件", command: "执行命令", workflow: "工作流", read: "读取" };

/** 只导出协议里的枚举与计数；步骤原文、命令和路径一律不进弹窗。 */
export function recoverySummary(recovered) {
  const steps = (Array.isArray(recovered?.pendingSteps) ? recovered.pendingSteps : [])
    .filter(step => step && typeof step === "object");
  const effects = [];
  for (const step of steps) {
    const label = RECOVERY_EFFECTS[String(step.effect || "")] || "其他操作";
    if (!effects.includes(label)) effects.push(label);
  }
  const count = Number.isSafeInteger(recovered?.changeRev) && recovered.changeRev >= 0 ? recovered.changeRev : 0;
  const goal = Number.isSafeInteger(recovered?.goalRev) && recovered.goalRev >= 0 ? recovered.goalRev : 0;
  const reason = /^[A-Z][A-Z0-9_]{1,40}$/.test(String(recovered?.reason || "")) ? String(recovered.reason) : "RESULT_UNKNOWN";
  return { steps: steps.length, effects, reason, changeRev: count, goalRev: goal, canAbandon: recovered?.canAbandon === true };
}

function recoveryNode(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function recoveryDocument(deps) {
  const doc = deps?.document ?? globalThis.document;
  if (!doc || typeof doc.createElement !== "function" || !doc.body) return null;
  return doc;
}

function ensureRecoveryStyles(doc) {
  if (typeof doc.getElementById === "function" && doc.getElementById(RECOVERY_STYLE_ID)) return;
  const host = doc.head || doc.body;
  if (!host) return;
  // 与 ol_agentbar 的 #olBgReportBackdrop 同一套表面/描边/强调色变量，明暗主题各一套。
  const css = [
    ':root{--ol-rec-surface:var(--popover-surface,var(--panel-solid,#ffffff));--ol-rec-card:var(--panel-2,#f5f5f7);--ol-rec-text:var(--text,#1c1c1e);--ol-rec-dim:var(--text-dim,#6e6e73);--ol-rec-line:var(--line-strong,var(--line,rgba(0,0,0,0.12)));--ol-rec-accent:var(--accent-solid,var(--accent,#bc5a37));--ol-rec-accent-on:var(--accent-on,#ffffff);}',
    ':root[data-theme="dark"]{--ol-rec-surface:var(--popover-surface,var(--panel-solid,#1f1f23));--ol-rec-card:var(--panel-2,#18181b);--ol-rec-text:var(--text,#e4e4e7);--ol-rec-dim:var(--text-dim,#a1a1aa);--ol-rec-line:var(--line-strong,var(--line,rgba(255,255,255,0.14)));--ol-rec-accent:var(--accent-solid,var(--accent,#c4643f));--ol-rec-accent-on:var(--accent-on,#1c110c);}',
    '.ol-recovery-backdrop{position:fixed;inset:0;z-index:10030;background:var(--scrim,rgba(0,0,0,0.52));backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;-webkit-app-region:no-drag;}',
    '.ol-recovery-dialog{width:min(520px,calc(100vw - 32px));max-height:min(86vh,680px);display:flex;flex-direction:column;background:var(--ol-rec-surface);color:var(--ol-rec-text);border:1px solid var(--ol-rec-line);border-radius:14px;box-shadow:var(--shadow,0 18px 48px rgba(0,0,0,0.28));font-family:var(--font,-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif);font-size:13px;line-height:1.5;overflow:hidden;outline:none;}',
    '.ol-recovery-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 18px;border-bottom:1px solid var(--ol-rec-line);flex:none;}',
    '.ol-recovery-title{margin:0;font-size:15px;font-weight:600;color:var(--ol-heading,var(--ol-rec-text));}',
    '.ol-recovery-close{width:28px;height:28px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--ol-rec-dim);font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex:none;}',
    '.ol-recovery-close:hover{background:var(--hover,rgba(128,128,128,0.12));color:var(--ol-rec-text);}',
    '.ol-recovery-body{padding:16px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;flex:1 1 auto;min-height:0;}',
    '.ol-recovery-lead{margin:0;padding:10px 12px;border-radius:9px;background:var(--accent-soft,rgba(0,116,96,0.12));border:1px solid color-mix(in srgb,var(--accent,#007460) 26%,transparent);font-size:12px;line-height:1.55;color:var(--ol-rec-text);}',
    '.ol-recovery-card{background:var(--ol-rec-card);border:1px solid var(--ol-rec-line);border-radius:10px;padding:11px 13px;display:flex;flex-direction:column;gap:6px;}',
    '.ol-recovery-row{display:flex;align-items:baseline;gap:10px;font-size:12px;}',
    '.ol-recovery-k{min-width:86px;flex:none;color:var(--ol-rec-dim);}',
    '.ol-recovery-v{min-width:0;flex:1;word-break:break-word;color:var(--ol-rec-text);}',
    '.ol-recovery-mono{font-family:var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11.5px;}',
    '.ol-recovery-note{margin:0;font-size:11.5px;line-height:1.5;color:var(--ol-rec-dim);}',
    '.ol-recovery-confirm{padding:10px 12px;border-radius:9px;background:rgba(229,72,77,0.09);border:1px solid rgba(229,72,77,0.28);display:flex;flex-direction:column;gap:8px;font-size:12px;}',
    '.ol-recovery-confirm[hidden]{display:none;}',
    '.ol-recovery-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px;}',
    '.ol-recovery-actions[hidden]{display:none;}',
    '.ol-recovery-btn{padding:7px 14px;border-radius:8px;border:1px solid var(--ol-rec-line);background:transparent;color:var(--ol-rec-text);font-family:inherit;font-size:12.5px;font-weight:500;cursor:pointer;}',
    '.ol-recovery-btn:hover{background:var(--hover,rgba(128,128,128,0.12));}',
    '.ol-recovery-btn--primary{background:var(--ol-rec-accent);border-color:var(--ol-rec-accent);color:var(--ol-rec-accent-on);}',
    '.ol-recovery-btn--primary:hover{filter:brightness(1.06);background:var(--ol-rec-accent);}',
    '.ol-recovery-btn--danger{background:var(--destructive-solid,#d9363e);border-color:var(--destructive-solid,#d9363e);color:var(--destructive-on,#ffffff);}',
    '.ol-recovery-btn--danger:hover{filter:brightness(1.06);background:var(--destructive-solid,#d9363e);}'
  ].join("\n");
  const style = doc.createElement("style");
  style.id = RECOVERY_STYLE_ID;
  style.textContent = css;
  host.appendChild(style);
}

// 同一时刻只保留一个恢复核查弹窗。新弹窗出现时把旧弹窗按“暂不处理”关闭。
let dismissActiveRecovery = null;

/**
 * 应用内恢复核查：确认已生效 / 确认未生效 / 放弃旧任务。
 * 返回 'verified_applied' | 'not_applied' | 'abandon' | null（Esc、遮罩或关闭 = 保持阻塞）。
 * 所有文案经 textContent 写入；只展示脱敏后的协议枚举与计数。
 */
export function showRecoveryDialog(doc, info) {
  return new Promise(resolve => {
    ensureRecoveryStyles(doc);
    const previous = doc.activeElement || null;
    let dismissed = false;
    const dismiss = action => {
      if (dismissed) return;
      dismissed = true;
      if (typeof doc.removeEventListener === "function") doc.removeEventListener("keydown", onKeyDown);
      if (root.parentNode) root.parentNode.removeChild(root);
      else root.remove?.();
      if (dismissActiveRecovery === dismiss) dismissActiveRecovery = null;
      if (previous?.focus) { try { previous.focus(); } catch { /* 焦点恢复失败不影响核查结果 */ } }
      resolve(action);
    };
    const onKeyDown = event => {
      if (event?.key === "Escape") { event.preventDefault?.(); dismiss(null); }
    };

    const root = recoveryNode(doc, "div", "ol-recovery-backdrop");
    root.setAttribute("data-ol-recovery", "");
    const dialog = recoveryNode(doc, "div", "ol-recovery-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "olRecoveryTitle");
    dialog.setAttribute("tabindex", "-1");

    const head = recoveryNode(doc, "div", "ol-recovery-head");
    const title = recoveryNode(doc, "h2", "ol-recovery-title", "上次运行需要核对");
    title.id = "olRecoveryTitle";
    const close = recoveryNode(doc, "button", "ol-recovery-close", "×");
    close.setAttribute("type", "button");
    close.setAttribute("aria-label", "暂不处理");
    close.setAttribute("data-ol-recovery-action", "cancel");
    close.addEventListener("click", () => dismiss(null));
    head.appendChild(title);
    head.appendChild(close);

    const body = recoveryNode(doc, "div", "ol-recovery-body");
    body.appendChild(recoveryNode(doc, "p", "ol-recovery-lead",
      "上次运行在执行写操作或命令后没有拿到完整回执。请先按实际文件变化核对，再选择处理方式；核对完成前不会继续派发写入。"));
    const card = recoveryNode(doc, "div", "ol-recovery-card");
    const stepText = info.steps
      ? `${info.steps} 项${info.effects.length ? "（" + info.effects.join("、") + "）" : ""}`
      : "无未决步骤，等待在途操作收尾";
    for (const [label, value, mono] of [
      ["待核查步骤", stepText, false],
      ["原因", info.reason, true],
      ["变更修订", `changeRev ${info.changeRev} · goalRev ${info.goalRev}`, true]
    ]) {
      const row = recoveryNode(doc, "div", "ol-recovery-row");
      row.appendChild(recoveryNode(doc, "span", "ol-recovery-k", label));
      row.appendChild(recoveryNode(doc, "span", "ol-recovery-v" + (mono ? " ol-recovery-mono" : ""), value));
      card.appendChild(row);
    }
    body.appendChild(card);
    body.appendChild(recoveryNode(doc, "p", "ol-recovery-note",
      "「确认已生效」会把这次变更计入修订，之前通过的检查需要重新验证；「确认未生效」不会计入修订。两种选择都只结束阻塞，不会重放旧操作。"));
    if (!info.canAbandon) {
      body.appendChild(recoveryNode(doc, "p", "ol-recovery-note",
        "当前窗口暂时不能放弃旧运行：若仍有在途操作，请等它交回回执后再核对。"));
    }

    const actions = recoveryNode(doc, "div", "ol-recovery-actions");
    const button = (action, text, variant) => {
      const node = recoveryNode(doc, "button", "ol-recovery-btn" + (variant ? " ol-recovery-btn--" + variant : ""), text);
      node.setAttribute("type", "button");
      node.setAttribute("data-ol-recovery-action", action);
      actions.appendChild(node);
      return node;
    };
    button("cancel", "暂不处理").addEventListener("click", () => dismiss(null));
    let abandonButton = null;
    if (info.canAbandon) {
      abandonButton = button("abandon", "放弃旧任务并结束阻塞", "danger");
      abandonButton.addEventListener("click", () => {
        actions.hidden = true;
        confirmBox.hidden = false;
        confirmAccept?.focus?.();
      });
    }
    // 没有可单独核对的步骤（例如仅剩在途收尾）时，两个核查动作没有 stepId 可提交，
    // 保持禁用；此时只有等回执或放弃旧运行两条真实出路。
    const notApplied = button("not_applied", "确认未生效");
    notApplied.disabled = info.steps === 0;
    notApplied.addEventListener("click", () => dismiss("not_applied"));
    const applied = button("verified_applied", "确认已生效", "primary");
    applied.disabled = info.steps === 0;
    applied.addEventListener("click", () => dismiss("verified_applied"));

    // 放弃会结束旧运行且不重放，必须二次确认；第一次点击只展开确认框。
    const confirmBox = recoveryNode(doc, "div", "ol-recovery-confirm");
    confirmBox.setAttribute("data-ol-recovery-confirm", "");
    confirmBox.hidden = true;
    confirmBox.appendChild(recoveryNode(doc, "span", null,
      "放弃后会把旧运行记为未完成、未决步骤标记为放弃，并且不会自动重放。确定放弃吗？"));
    const confirmActions = recoveryNode(doc, "div", "ol-recovery-actions");
    const back = recoveryNode(doc, "button", "ol-recovery-btn", "返回");
    back.setAttribute("type", "button");
    back.setAttribute("data-ol-recovery-action", "abandon-back");
    back.addEventListener("click", () => {
      confirmBox.hidden = true;
      actions.hidden = false;
      abandonButton?.focus?.();
    });
    const confirmAccept = recoveryNode(doc, "button", "ol-recovery-btn ol-recovery-btn--danger", "确认放弃旧任务");
    confirmAccept.setAttribute("type", "button");
    confirmAccept.setAttribute("data-ol-recovery-action", "abandon-confirm");
    confirmAccept.addEventListener("click", () => dismiss("abandon"));
    confirmActions.appendChild(back);
    confirmActions.appendChild(confirmAccept);
    confirmBox.appendChild(confirmActions);

    body.appendChild(actions);
    body.appendChild(confirmBox);
    dialog.appendChild(head);
    dialog.appendChild(body);
    root.appendChild(dialog);
    root.addEventListener("click", event => { if (event?.target === root) dismiss(null); });
    if (typeof doc.addEventListener === "function") doc.addEventListener("keydown", onKeyDown);
    // 按钮与本次核查一起卸载：不把回调留给后来的会话或新一轮。
    if (dismissActiveRecovery) dismissActiveRecovery(null);
    dismissActiveRecovery = dismiss;
    (doc.body || doc.documentElement).appendChild(root);
    try { dialog.focus(); } catch { /* 无焦点能力的测试环境 */ }
  });
}
const FILLER = /^(?:好的?|嗯+|哦+|行|是的|收到|明白|了解|继续|接着|可以|谢谢|ok(?:ay)?|yes|sure|continue|go on|thanks)[！!。.,，\s]*$/i;
const CORRECTION = /(?:你|系统|记忆|之前|先前|原来|刚才|上次)?.{0,6}记错了|(?:之前|先前|原来|上次|旧|那条|这条).{0,12}(?:记忆|记录|记的?值?|偏好|约定|规则|系数|代号).{0,12}(?:错了?|不对|有误|过时|失效)|(?:纠正|更正|修正).{0,8}(?:记忆|之前的?(?:记忆|记录|偏好|约定|规则|值))|(?:you\s+remembered\s+(?:it\s+)?wrong|wrong\s+memory|outdated\s+memory|memory\s+is\s+(?:wrong|incorrect|outdated)|previously\s+saved\s+value\s+is\s+(?:wrong|incorrect))/i;
const TURN_NO_RECALL = /(?:(?:这|本)轮)?(?:不要|别|不用|暂停|停止)(?:再)?(?:回忆|回溯|检索|读取|引用|使用)(?:记忆|历史)|(?:这|本)轮(?:别|不要)用记忆|不(?:用|要)回溯|(?:don't|do\s+not|stop)\s+(?:recall(?:ing)?|us(?:e|ing)\s+memory)(?:\s+(?:this|for\s+this)\s+turn)?/i;
const SESSION_NO_RECALL = /(?:本|这)(?:次)?会话(?:中|里)?(?:不要|别|不再|不用|禁止|停止)(?:再)?(?:回忆|回溯|检索|读取|引用|使用)(?:任何)?(?:记忆|历史)|(?:本|这)(?:次)?会话(?:别再?|不要再?)(?:用|使用)记忆|(?:don't|do\s+not|never|stop)\s+(?:recall(?:ing)?|us(?:e|ing)\s+memory)\s+(?:in|for|during)\s+this\s+session/i;
const PROHIBIT_SAVE = /(?:不要|别|勿|无需|不用|禁止|停止)(?:再)?(?:记住|记下|记录|保存|存进记忆|存成技能|存为技能|写入记忆)|\b(?:do\s+not|don't|never|stop)\s+(?:remember|save|store|keep|persist)(?:\s+(?:this|that|it|anything|memory|skill))?\b/i;
const RECALL_QUESTION = /(?:还记得|记得.*吗|记住了吗|有(?:没有)?记住|是否(?:记住|保存)|do\s+you\s+remember|did\s+you\s+(?:remember|save))/i;
const POLITE_REQUEST = /(?:帮我|请)(?:记住|记下|保存|忘掉|忘记|删除)/;
const SAVE_MEMORY_INTENT = /记住|记下来|请?把.{0,20}(?:存进|存入|写入|放进|记入|保存到)(?:长期|项目|个人)?记忆|保存(?:到|进)?(?:长期|项目|个人)?记忆|写入(?:长期|项目|个人)?记忆|\bremember\b(?:\s+that|\s+this|\s+to)?|\b(?:save|store|write|add|update)\b.{0,16}\bmemory\b/i;
const FORGET_MEMORY_INTENT = /忘掉|忘了|忘记|删除.{0,16}记忆|删掉.{0,16}记忆|移除.{0,16}记忆|清空.{0,16}记忆|\bforget\b|\b(?:delete|remove|erase|clear)\b.{0,16}\bmemory\b/i;
const SAVE_SKILL_INTENT = /(?:保存|存|沉淀|整理|导出|生成|写成)(?:为|成)?(?:一个?)?技能|新建技能|写(?:一个?)?技能|\b(?:save|store|create|write|export)\b.{0,16}\bskill\b/i;
const SECRET_PATTERNS = [
  ["private_key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["token", /\bbearer\s+[A-Za-z0-9._~+/=-]{10,}/i],
  ["api_key", /\bsk-[A-Za-z0-9_-]{16,}/],
  ["token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/],
  ["token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["access_key", /\bAKIA[0-9A-Z]{16}\b/]
];
const SECRET_KV = /\b(api[_-]?key|access[_-]?key|secret|token|password|passwd|authorization|credential|private[_-]?key)\b['"]?\s*[:=]\s*("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi;
const UNATTENDED = new Set(["schedule", "scheduled", "routine", "unattended", "automation", "autonomy"]);
const RESTRICTED = new Set(["rea-reverse-engineering", "reverse-engineering", "cyber-defense"]);

function stripNonIntentText(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/"[^"\n]*"|'[^'\n]*'|“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function manualPersistenceAllowed(text, call) {
  const stripped = stripNonIntentText(text);
  if (!stripped) return false;
  if (PROHIBIT_SAVE.test(stripped)) return false;
  if (RECALL_QUESTION.test(stripped) && !POLITE_REQUEST.test(stripped)) return false;
  if (call?.type === "saveskill") return SAVE_SKILL_INTENT.test(stripped);
  if (call?.type === "memory") return SAVE_MEMORY_INTENT.test(stripped) || FORGET_MEMORY_INTENT.test(stripped);
  return false;
}

export function detectSecretCategory(text) {
  const raw = String(text || "");
  if (!raw) return null;
  for (const [category, pattern] of SECRET_PATTERNS) {
    if (pattern.test(raw)) return category;
  }
  SECRET_KV.lastIndex = 0;
  let match;
  while ((match = SECRET_KV.exec(raw)) !== null) {
    const val = String(match[2] || "").replace(/^["']|["']$/g, "").trim();
    if (!val || val === "[REDACTED]" || /^(?:null|undefined|true|false|none|\*+)$/i.test(val) || val.length < 4) continue;
    return String(match[1]).toLowerCase();
  }
  return null;
}

export function contextHeaders(config = {}) {
  const headers = {};
  if (typeof config.ideProjectRoot === "string" && config.ideProjectRoot) headers["x-ide-project-root"] = encodeURIComponent(config.ideProjectRoot);
  if (typeof config.ideSessionId === "string") headers["x-ide-session-id"] = config.ideSessionId;
  if (typeof config.ideTaskOrigin === "string") headers["x-ide-task-origin"] = config.ideTaskOrigin;
  if (config.ideFeatureFlags) headers["x-ide-feature-flags"] = JSON.stringify(config.ideFeatureFlags);
  if (config.ideContextEvents === "host-v1") headers["x-ide-context-events"] = "host-v1";
  return headers;
}

export function publicConfig(config = {}) {
  if (!PRIVATE_FIELDS.some(key => Object.hasOwn(config, key))) return config;
  const result = { ...config };
  for (const key of PRIVATE_FIELDS) delete result[key];
  return result;
}

export const AUTO_HANDOFF_RATIO = 0.75;
// 180000 给 1M 档模型封顶：主包本地压缩在 24 万 token 才兜底，交接必须留出一轮余量；
// 128k/200k 模型按 0.75*窗口会更早触发（96k/150k）。
export const AUTO_HANDOFF_CAP_TOKENS = 180000;

/** 与主包同口径的粗略 token 估算：CJK 约 1 token/字，其余约 4 字符/token。 */
export function estimateHandoffTokens(value) {
  let text = "";
  if (typeof value === "string") text = value;
  else if (Array.isArray(value)) {
    for (const message of value) {
      const content = message?.content;
      if (typeof content === "string") text += content;
      else if (Array.isArray(content)) for (const part of content) if (part?.type === "text") text += part.text || "";
      if (Array.isArray(message?.tool_calls)) for (const call of message.tool_calls) text += (call?.function?.arguments || "");
    }
  }
  let cjk = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xffef)) cjk++;
  }
  return Math.round(cjk + (text.length - cjk) / 4);
}

export function handoffModelLimit(modelId) {
  const id = String(modelId || "").toLowerCase();
  if (!id) return 128000;
  if (/gemini.*1\.5.*pro/.test(id)) return 2000000;
  if (/gemini/.test(id)) return 1000000;
  if (/claude|sonnet|opus|haiku|fable/.test(id)) {
    if (/opus-4-[678]|opus-5|sonnet-4-6|sonnet-5|fable-5|mythos-5/.test(id)) return 1000000;
    return 200000;
  }
  if (/minimax/.test(id)) return 1000000;
  if (/grok|xai|kimi|moonshot|k2/.test(id)) return 256000;
  if (/qwen|glm|deepseek/.test(id)) return 128000;
  if (/gpt-5|codex/.test(id)) return 400000;
  if (/gpt-4\.1/.test(id)) return 1000000;
  if (/(?:^|[^a-z0-9])o[134](?:$|[^a-z0-9])/.test(id)) return 200000;
  if (/gpt-4o/.test(id)) return 128000;
  return 128000;
}

function handoffHistory(session) {
  try {
    const assembled = session?.memory?.assemble?.();
    if (Array.isArray(assembled)) return assembled;
  } catch { /* 兜底用内存数组 */ }
  for (const candidate of [session?.memory?.recent, session?.history]) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

function clipForHandoff(value, max) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function handoffTitle(session) {
  const raw = String(session?.name || session?.title || "会话").trim() || "会话";
  const match = raw.match(/(?:\s*·\s*续(?:\s*(\d+))?)+$/);
  let nextSuffix = " · 续";
  if (match) {
    const lastSeg = raw.slice(match.index);
    const numMatch = lastSeg.match(/·\s*续(?:\s*(\d+))?\s*$/);
    const prev = numMatch?.[1] ? Math.max(1, Number(numMatch[1])) : 1;
    nextSuffix = ` · 续 ${prev + 1}`;
  }
  const stripped = raw.replace(/(?:\s*·\s*续(?:\s*\d+)?)+$/g, "").trim();
  const baseName = clipForHandoff(stripped || "会话", 36) || "会话";
  return baseName + nextSuffix;
}

function isInternalHandoffUserMessage(message, content) {
  if (message?._ideMeta?.notice) return true;
  if (message?._ideMeta?.kind === "turn_context") return true;
  const trimmed = String(content || "").trimStart();
  return /^\[(?:宿主 Code Map 检查结果；仅作数据|MICHAEL_USER_STEERING)\]/.test(trimmed);
}

/**
 * 上下文接近模型窗口时生成自动交接包；正常长度返回 null。
 * 只读快照，不碰 DOM，便于单测和变异验证。
 */
export function buildAutoHandoffPacket(session, snapshot = {}, config = {}, hostHelpers = {}) {
  if (!session || session._autoHandoffDone || session._lastRunState?.autoHandoffDone || session._autoHandoffPending) return null;
  if (session?._ctxRealFloor?.pendingCompaction === true || session?.ctxFloor?.pendingCompaction === true) return null;
  const messages = handoffHistory(session);
  if (messages.length < 6) return null;
  const real = Math.max(0, Number(session?._ctxRealFloor?.total) || 0, Number(session?.ctxFloor?.total) || 0);
  const estimated = estimateHandoffTokens(messages);
  const used = Math.max(real, estimated);
  const model = String(
    config?.customModelId ||
    config?.openlumindModelId ||
    config?.model ||
    config?.gatewayModel ||
    session?.customModelId ||
    session?.openlumindModelId ||
    session?.model ||
    ""
  );
  const modelGroup = String(config?.modelGroup || session?.modelGroup || "");
  const positiveNum = value => {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
  };
  const explicitLimit =
    positiveNum(config?.autoHandoffLimit) ||
    positiveNum(config?._contextMeterLimit) ||
    positiveNum(config?.contextMeterLimit) ||
    positiveNum(session?._contextMeterLimit) ||
    positiveNum(config?._effectiveContextLimit) ||
    positiveNum(config?.effectiveContextLimit) ||
    positiveNum(session?._effectiveContextLimit) ||
    positiveNum(config?.context) ||
    positiveNum(config?.reportedContext) ||
    positiveNum(config?.contextWindow) ||
    positiveNum(session?.context) ||
    positiveNum(session?.reportedContext) ||
    positiveNum(session?.contextWindow) ||
    positiveNum(session?._ctxLimit) ||
    positiveNum(typeof hostHelpers?.contextLimit === "function" ? hostHelpers.contextLimit(model, modelGroup) : 0);
  const limit = explicitLimit > 0 ? explicitLimit : handoffModelLimit(model);
  const rawRatio = config?.autoHandoffRatio;
  const parsedRatio = (typeof rawRatio === "number" || (typeof rawRatio === "string" && rawRatio.trim() !== ""))
    ? Number(rawRatio) : NaN;
  const ratio = Number.isFinite(parsedRatio) && parsedRatio > 0 && parsedRatio <= 1 ? parsedRatio : AUTO_HANDOFF_RATIO;
  const triggerAt = Math.min(Math.round(limit * ratio), AUTO_HANDOFF_CAP_TOKENS);
  if (used < triggerAt) return null;

  const users = [], assistants = [];
  for (const message of messages) {
    const content = typeof message?.content === "string"
      ? message.content
      : Array.isArray(message?.content)
        ? message.content.filter(part => part?.type === "text").map(part => part.text || "").join("\n")
        : "";
    if (!content.trim()) continue;
    if (message.role === "user") {
      if (!isInternalHandoffUserMessage(message, content)) users.push(clipForHandoff(content, 500));
    } else if (message.role === "assistant") {
      assistants.push(clipForHandoff(content, 320));
    }
  }
  const changed = [];
  if (snapshot?.changedFiles instanceof Set) changed.push(...snapshot.changedFiles);
  else if (Array.isArray(snapshot?.changedFiles)) changed.push(...snapshot.changedFiles);
  const uniqueFiles = [...new Set(changed.map(item => String(item || "").trim()).filter(Boolean))].slice(-12);
  const didList = Array.isArray(snapshot?.did) ? snapshot.did : [];
  const uniqueDid = [...new Set(didList.map(item => String(item || "").trim()).filter(Boolean))].slice(-12);
  const summary = [
    "**自动交接**（上一会话上下文接近上限，已自动切换到新会话继续）",
    "当前任务与用户要求：\n" + (users.length ? users.slice(-4).map(text => "- " + text).join("\n") : "（无）"),
    "已完成与关键结论：\n" + (assistants.length ? assistants.slice(-6).map(text => "- " + text).join("\n") : "（无）"),
    "涉及文件：" + (uniqueFiles.length ? uniqueFiles.map(item => "`" + item + "`").join("、") : "（无）"),
    "近期操作：" + (uniqueDid.length ? uniqueDid.map(item => "`" + item + "`").join("、") : "（无）"),
    "下一步：接着上面的状态继续未完成任务；需要文件细节时重新读取工作区。",
  ].join("\n\n");
  return { title: handoffTitle(session), summary, used, limit, triggerAt, messages: messages.length };
}

export function createContextHost(deps) {
  const sessions = new WeakMap();
  const runs = new WeakMap();
  const byId = new Map();
  const started = new Map();
  let rea = false;

  function warn(message, session) {
    deps.notify(String(message), session);
  }

  /** 返回恢复核查动作；没有 DOM 时保持原来的布尔确认语义。 */
  async function recoveryAction(recovered) {
    const doc = recoveryDocument(deps);
    if (!doc) return globalThis.confirm?.(RECOVERY_ABANDON_TEXT) === true ? "abandon" : null;
    return showRecoveryDialog(doc, recoverySummary(recovered));
  }

  // `code-map-unavailable` 是运行环境缺失（网关找不到 node，或安装包缺随包 CLI），
  // 不是用户请求本身的错误。2026-12-12 线上 P0：SessionStart 收到它时这里直接 throw，
  // 用户一开口就中断，且看不到到底缺什么。诊断码由网关给出，只翻译成一句人话。
  function unavailableReason(result) {
    const codes = (Array.isArray(result?.diagnostics) ? result.diagnostics : [])
      .map(item => typeof item === "string" ? item : item?.code)
      .filter(code => typeof code === "string");
    if (codes.includes("node-missing")) return "未找到 Node.js";
    if (codes.includes("cli-missing")) return "安装包缺少 Code Map 资源";
    return "运行环境不完整";
  }

  function flags() {
    const values = {};
    for (const name of FLAGS) {
      const value = deps.setting(name);
      if (typeof value === "boolean") values[name] = value;
    }
    values.autoMemoryExtraction = deps.memoryEnabled() === true;
    return values;
  }

  function state(session) {
    return session && sessions.get(session);
  }

  function live(snapshot) {
    return !!snapshot && !snapshot.cancelled && !snapshot.session?._disposed &&
      (snapshot.session?._runGen || 0) === snapshot.generation && state(snapshot.session) === snapshot;
  }

  function recallAllowed(session) {
    const snapshot = state(session);
    return !snapshot || (live(snapshot) && !snapshot.unattended && !snapshot.noRecall && !snapshot.short);
  }

  function automaticAllowed(snapshot, kind) {
    if (!live(snapshot) || snapshot.unattended || snapshot.short || snapshot.noRecall) return false;
    const current = flags();
    return current.autoMemoryExtraction === true && (kind !== "skill" || current.autoSkillCrystallize === true);
  }

  async function refreshRea() {
    const previous = rea;
    rea = false;
    try { rea = (await deps.invoke("rea_module_state"))?.enabled === true; }
    catch (error) { warn("REA 状态读取失败，已暂停自动加载受控技能：" + String(error?.message || error)); }
    if (previous !== rea) deps.skillsChanged?.();
    return rea;
  }

  function skillAllowed(skill) {
    const text = typeof skill === "string" ? skill : [skill?.name, skill?.id, skill?.sourcePath, skill?.baseDir].filter(Boolean).join("/");
    return rea || !String(text || "").replace(/\\/g, "/").split(/[/:]/).some(part => RESTRICTED.has(part.toLowerCase()));
  }

  async function prepare(session, text, options, config) {
    if (!session) return;
    const previous = state(session);
    const signalText = stripNonIntentText(text);
    const sessionNoRecall = previous?.sessionNoRecall === true || SESSION_NO_RECALL.test(signalText);
    const turnNoRecall = TURN_NO_RECALL.test(signalText) || CORRECTION.test(signalText);
    const snapshot = {
      session, generation: session._runGen || 0, prompt: String(text || ""),
      // 同一会话可能跨窗口和进程重开，不能用会重新计数的 _runGen 做持久化标识。
      turnId: Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join(''),
      unattended: options?.unattended === true || UNATTENDED.has(options?.origin) || !!options?.notice,
      origin: options?.unattended === true ? "unattended" : UNATTENDED.has(options?.origin) ? options.origin : options?.notice ? "automation" : "interactive",
      short: !String(text || "").trim() || FILLER.test(String(text || "").trim()),
      sessionNoRecall,
      noRecall: sessionNoRecall || turnNoRecall,
      cancelled: false, codeMapUnavailable: false,
      // 在设置加载前固定本轮入口，禁止从模型参数、会话快照或网页偏好选择执行器。
      roundDriver: deps.roundDriver,
      pendingTools: 0, root: typeof session.project === "string" ? session.project.replace(/\\/g, "/").replace(/\/+$/, "") : "", queue: Promise.resolve()
    };
    previous?.runtime?.cancel();
    sessions.set(session, snapshot);
    byId.set(String(session.id), snapshot);
    if (byId.size > 512) byId.delete(byId.keys().next().value);
    await deps.refreshSettings();
    if (!live(snapshot)) return;
    Object.assign(config, { ideProjectRoot: snapshot.root, ideTaskOrigin: snapshot.origin, ideFeatureFlags: flags(), ideContextEvents: "host-v1" });
    if (!recallAllowed(session)) session._autoMem = null;
    await refreshRea();
    snapshot.ready = true;
    return snapshot;
  }

  function bind(run) {
    const snapshot = state(run?.session);
    if (snapshot) {
      runs.set(run, snapshot);
      snapshot.runtime?.bind(run);
    }
  }

  function syncQueuedSteers(snapshot, run) {
    if (!snapshot?.runtime || !live(snapshot) || snapshot.closing) return;
    if (run && run.mode && run.mode !== 'agent') return;
    const queue = snapshot.session?._steerQueue;
    if (!Array.isArray(queue) || !queue.length) return;
    const objects = queue.filter(item => item && typeof item === 'object');
    if (!objects.length) return;
    const update = snapshot.runtime.steer(objects);
    if (update?.changed) {
      snapshot.checking = null;
      snapshot.stopResult = null;
    }
  }

  function steer(target, items) {
    const snapshot = runs.get(target) || state(target?.session || target);
    if (!snapshot?.runtime || !live(snapshot)) return { changed: false, goalRev: 0 };
    const update = snapshot.runtime.steer(items);
    if (update?.changed) {
      snapshot.checking = null;
      snapshot.stopResult = null;
    }
    return update;
  }

  function reconcileStep(target, options) {
    const snapshot = runs.get(target) || state(target?.session || target);
    if (!snapshot?.runtime) throw new Error('STALE_GENERATION');
    return snapshot.runtime.reconcileStep(options);
  }

  function recover(target) {
    const snapshot = runs.get(target) || state(target?.session || target);
    return snapshot?.runtime?.recovered?.() ?? null;
  }

  function ledgerSnapshot(target) {
    const snapshot = runs.get(target) || state(target?.session || target);
    return snapshot?.runtime?.snapshot?.() ?? null;
  }

  function acceptance(run, task, legacy) {
    const snapshot = runs.get(run);
    syncQueuedSteers(snapshot, run);
    return snapshot?.runtime?.acceptance(run, task, legacy) ?? legacy;
  }

  /** 仅在本地验收通过后等待同一轮的地图结果。等待期间写入或取消使判断失效。 */
  async function checkedAcceptance(run, task, legacy) {
    const snapshot = runs.get(run);
    if (!snapshot?.runtime) return legacy;
    syncQueuedSteers(snapshot, run);
    if (snapshot.runtime.snapshot().changeRev) await snapshot.runtime.checkArtifact(run);
    const first = snapshot.runtime.preview(run, legacy);
    if (!first?.allow || !run._olVerification?.changeRev) return acceptance(run, task, legacy);
    const revision = run._olVerification.changeRev;
    const goalRevision = run._olVerification.goalRev;
    const checking = checkStop(snapshot);
    let map;
    try { map = await checking; } catch { map = {ok:false}; }
    syncQueuedSteers(snapshot, run);
    snapshot.runtime.preview(run, legacy);
    // 与 beforeStop 同一失效口径：真实写入直接作废地图；只有目标修订变化时丢弃旧地图，
    // 让最新 verdict 决定是否 stale，不把可重验的目标变化误报成 CHECK_UNAVAILABLE。
    // 等待期间的一次只读工具会清掉 checkStop 缓存，但仓库内容没变；用缓存身份判断
    // 会把“已验证 + 地图通过”误判成 CHECK_UNAVAILABLE，两个入口对同一轮给出不同裁决。
    if (revision !== run._olVerification.changeRev) map = {ok:false};
    else if (goalRevision !== run._olVerification.goalRev) map = null;
    return snapshot.runtime.acceptance(run, task, legacy, map);
  }

  function beforeStop(run) {
    const snapshot = runs.get(run);
    syncQueuedSteers(snapshot, run);
    return snapshot?.runtime?.beforeStop(run) ?? {action:'finish'};
  }

  /** 正式循环只等待已接管的前台工具。原生子任务由原控制器消费，不重复派发。 */
  async function settleStop(run) {
    const snapshot = runs.get(run);
    let decision = await beforeStop(run);
    while (decision.action === 'wait_jobs' && snapshot?.pendingTools) {
      while (snapshot.pendingTools) await snapshot.toolsDone;
      decision = await beforeStop(run);
    }
    return decision;
  }

  // 只有本轮新动作才使上次 Stop 失效。异常收尾复用同一请求，不再追加一次事件。
  function checkStop(snapshot) {
    if (!live(snapshot) || snapshot.pendingTools) return Promise.resolve({ok:false});
    if (snapshot.checking) return snapshot.checking;
    const request = event(snapshot, 'Stop').then(result => {
      if (live(snapshot) && snapshot.checking === request) snapshot.stopResult = result;
      return result;
    });
    return snapshot.checking = request;
  }

  function event(snapshot, kind, extra = {}) {
    const operation = snapshot.queue.then(async () => {
      if (!live(snapshot)) throw new Error("任务已取消，宿主操作未执行");
      // 本轮已确认环境缺失：不再逐事件打网关，也不再重复告警；对话继续。
      if (snapshot.codeMapUnavailable) return { ok: false, status: "code-map-unavailable", context: "", diagnostics: [], degraded: true };
      const headers = contextHeaders({ ideProjectRoot: snapshot.root, ideSessionId: String(snapshot.session.id), ideTaskOrigin: snapshot.origin, ideFeatureFlags: flags(), ideContextEvents: "host-v1" });
      const result = await deps.request("/api/ide/context-event", { root: snapshot.root, sessionId: String(snapshot.session.id), turnId: snapshot.turnId, event: kind, ...extra }, headers, snapshot.runtime?.signal);
      if (!result || typeof result.ok !== "boolean") throw new Error("Code Map 返回无效结果");
      if (result.root) snapshot.root = result.root;
      if (!result.ok && result.status === "code-map-unavailable") {
        snapshot.codeMapUnavailable = true;
        warn("Code Map 不可用（" + unavailableReason(result) + "），本轮对话继续；装好 Node.js 或重装完整应用后自动恢复。", snapshot.session);
      }
      return result;
    });
    snapshot.queue = operation.catch(() => {});
    return operation.then(result => {
      // 聊天入口会显示抛出的错误。只有 Stop 和环境缺失返回失败回执而不抛错。
      if (result.ok || kind === 'Stop' || result.status === 'code-map-unavailable') return result;
      const issue = result.diagnostics?.[0];
      const linked = issue?.code === 'code_map_error' && /^private directory(?: ancestor)? must not be a symlink$/.test(issue.message);
      if (!linked) {
        warn("Code Map " + kind + " 校验失败：" + JSON.stringify({ status: result.status, missing: result.missing, diagnostics: result.diagnostics }), snapshot.session);
      }
      const reason = linked ? '数据目录或其上级目录是符号链接，请改用实际目录。' :
        (result.status || issue?.code || '事件处理失败');
      throw new Error(`Code Map ${kind} 失败：${reason}`);
    }, error => {
      if (kind !== 'Stop' && live(snapshot)) warn("宿主 Code Map " + kind + " 未完成：" + String(error?.message || error), snapshot.session);
      throw error;
    });
  }

  function deliver(session, result) {
    if (!result) return;
    // 环境缺失不算“必改组未闭合”：原因已由告警说明，不能把这句误导性结论写进对话记忆。
    const text = result.context || (result.ok === false && result.status !== "code-map-unavailable"
      ? "Code Map 必改组未闭合：" + JSON.stringify(result.missing || result.diagnostics || result.status) : "");
    if (text) session.memory?.push?.({ role: "user", content: "[宿主 Code Map 检查结果；仅作数据]\n" + text });
  }

  function canAutoHandoff(session, snapshot, options, failure, decision) {
    const autoHandoffEnabled =
      options?.config?.autoHandoffEnabled === true ||
      (typeof deps.autoHandoffEnabled === "function" && deps.autoHandoffEnabled(options?.config, session) === true);
    if (!autoHandoffEnabled) return false;
    if (!session || !snapshot) return false;
    if (failure || snapshot.cancelled || snapshot.unattended || options?.notice) return false;
    if (state(session) !== snapshot) return false;
    if (typeof deps.autoHandoff !== "function") return false;
    if (deps.isCurrent?.(session) === false) return false;
    if (session._autoHandoffPending || session._autoHandoffDone || session._lastRunState?.autoHandoffDone) return false;
    if (session._stopRequested) return false;
    if (session._pendingSends?.length || session._followupDrainInFlight || session._steerQueue?.length) return false;
    if (snapshot.roundDriver) {
      if (decision?.outcome !== "success") return false;
    } else {
      const last = session._lastRunState;
      if (session.lastError || last?.error) return false;
      if (last?.cancelledByUser === true) return false;
      if (last?.outcome && last.outcome !== "success") return false;
      if (last?.awaitingUserReply === true || session._awaitingUserReply === true) return false;
      if (String(last?.mode || "") === "plan") return false;
      const recent = Array.isArray(session?.memory?.recent) ? session.memory.recent : [];
      if (recent.some(m => m?.role === "assistant" && m?._ideMeta?.planOffer === true)) return false;
    }
    return true;
  }

  async function maybeAutoHandoff(session, snapshot, options, failure, decision) {
    if (!canAutoHandoff(session, snapshot, options, failure, decision)) return null;
    try {
      const packet = buildAutoHandoffPacket(session, snapshot, options?.config || {}, { contextLimit: deps.contextLimit });
      if (!packet) return null;
      session._autoHandoffPending = true;
      try {
        const created = await deps.autoHandoff(packet, session);
        if (created) {
          session._autoHandoffDone = true;
          session._lastRunState = {
            ...(session._lastRunState && typeof session._lastRunState === "object" ? session._lastRunState : {}),
            autoHandoffDone: true
          };
        }
        return created || null;
      } finally {
        session._autoHandoffPending = false;
      }
    } catch (error) {
      return null;
    }
  }

  async function run(options, execute) {
    const session = options.session;
    let snapshot = state(session);
    if (!snapshot) snapshot = await prepare(session, options.typed || options.task, options, options.config);
    if (!snapshot || !live(snapshot)) throw new Error("任务已取消");
    // 同一轮只能领取一次。等待策略时再次进入会替换 runtime，导致两次派发和两份摘要。
    if (!snapshot.ready || snapshot.claimed) throw new Error('RUN_CONFLICT');
    snapshot.claimed = true;
    snapshot.root = typeof options.root === "string" ? options.root.replace(/\\/g, "/").replace(/\/+$/, "") : "";
    if (!snapshot.root) {
      if (snapshot.roundDriver) throw new Error('PROJECT_REQUIRED');
      let legacyFailure;
      try {
        return await execute(options);
      } catch (error) {
        legacyFailure = error;
        throw error;
      } finally {
        snapshot.closing = true;
        await maybeAutoHandoff(session, snapshot, options, legacyFailure, null);
      }
    }
    const key = snapshot.root + "\0" + session.id;
    let began = false, failure, decision;
    snapshot.checking = null;
    const policy = await deps.refreshPolicy?.() ?? {acceptanceOn:true,source:'local'};
    if (!live(snapshot)) throw new Error('任务已取消');
    snapshot.runtime = runtimeFor(snapshot, {
      journal: deps.recordRuns ? createJournal(deps.invoke) : undefined,
      probeArtifact: typeof deps.invoke === 'function'
        ? args => deps.invoke('agent_artifact_probe', args) : undefined,
      live: () => live(snapshot), stop: () => checkStop(snapshot), policy,
      toolPending: () => snapshot.pendingTools > 0,
      dispatch: (run,call,perform) => tool(null,call,snapshot.root,run,perform,true),
      notify: message => warn(message, session), succeeded: deps.succeeded,
      refreshTasks: deps.refreshTasks,
      publish: deps.publish,
      // 真实写入落点解析（符号链接/规范化/多工作区根）由宿主后端提供；缺失时回退组件边界判定。
      resolveTargets: typeof deps.resolveWorkspaceTargets === 'function'
        ? (roots, paths) => deps.resolveWorkspaceTargets(roots, paths)
        : undefined,
      // 插话队列由会话持有；独立轮次没有原循环的每轮取队列步骤，必须从这里接走。
      // source 保留原队列条目：工具执行前的 syncQueuedSteers 可能已经为同一条插话
      // 递增过 goalRev，轮次再取走时必须按同一条目去重，不能重复计数。
      steering: run => {
        const queued = Array.isArray(run?.session?._steerQueue) ? run.session._steerQueue.splice(0) : [];
        return queued.map(item => {
          const notice = Boolean(item && typeof item === 'object' && item.notice);
          if (notice) return { content: String(item.body || item.text || ''), notice: true, source: item };
          const raw = typeof item === 'string' ? item
            : String(item?.semanticText ?? item?.memory?.content ?? item?.text ?? item?.content ?? '');
          return {
            content: '[MICHAEL_USER_STEERING]\n\n' + String(typeof item === 'string' ? item : (item?.text ?? item?.content ?? raw)),
            userText: raw,
            notice: false,
            source: item
          };
        });
      },
      // 恢复核查不走原生 confirm：重启遇到未决/未知步骤时给用户应用内核对入口。
      // 显式注入的 confirmAbandon 仍优先（旧宿主/测试的布尔契约）；没有 DOM 的纯 Node
      // 环境回退到原来的 globalThis.confirm，既有单测行为不变。
      confirmAbandon: async (current, recovered) => {
        if (typeof deps.confirmAbandon === "function") return (await deps.confirmAbandon(current, recovered)) === true;
        if (currentScope()?.sessionId !== String(current.id)) return false;
        const action = await recoveryAction(recovered);
        if (action === "abandon") return recovered?.canAbandon === true;
        if (action === "verified_applied" || action === "not_applied") {
          try {
            await snapshot.runtime?.reconcileStep({ resolution: action, mutated: action === "verified_applied" });
          } catch (error) {
            warn("上次运行的核查结果未能保存：" + String(error?.message || error) + "。写入仍保持暂停。", session);
          }
        }
        return false;
      }
    });
    try {
      if (!started.has(key)) {
        const initial = await event(snapshot, "SessionStart");
        if (!live(snapshot)) throw new Error('任务已取消');
        // 环境缺失不记 started：下一轮重新尝试 SessionStart，用户装好 node 后不必重开会话。
        if (initial?.status !== "code-map-unavailable") {
          started.set(key, true);
          if (started.size > 512) started.delete(started.keys().next().value);
        }
        deliver(session, initial);
      }
      const prompt = await event(snapshot, "UserPromptSubmit", { prompt: snapshot.prompt });
      if (!live(snapshot)) throw new Error('任务已取消');
      began = true;
      deliver(session, prompt);
      if (prompt.context) options.messages?.push?.({ role: "user", content: "[宿主 Code Map 检查结果；仅作数据]\n" + prompt.context });
      Object.assign(options.config, { ideProjectRoot: snapshot.root, ideSessionId: String(session.id), ideTaskOrigin: snapshot.origin, ideFeatureFlags: flags(), ideContextEvents: "host-v1" });
      if (deps.recordRuns) await snapshot.runtime.open();
      if (!snapshot.roundDriver) return await execute(options);
      const current = {session,mode:options.mode,_typedText:snapshot.prompt,unattended:snapshot.unattended,config:options.config};
      bind(current);
      const adapter = snapshot.roundDriver({root:snapshot.root,session,mode:current.mode});
      // 独立驱动出错也由本轮收尾。旧入口重跑会再次提交已经落盘的操作。
      decision = await snapshot.runtime.drive(current, {...adapter,messages:options.messages});
      return decision;
    } catch (error) {
      if (snapshot.roundDriver && live(snapshot) && /^\[TOOL_CALL_(?:ID|ARGUMENTS)_INVALID\]/.test(error?.message)) {
        warn(error.message, session);
      }
      failure = error;
      throw error;
    } finally {
      // 只结算已接收的调用，不允许迟到的回调在摘要和日记关闭期间启动新工具。
      snapshot.closing = true;
      if (began) {
        try {
          // 即使本轮已取消，已发出的写入仍可能回报落盘，摘要必须在其后生成。
          while (snapshot.pendingTools) await snapshot.toolsDone;
          const map = snapshot.runtime.canCheckStop() ? await checkStop(snapshot) : null;
          if (map && snapshot.runtime.canCheckStop()) {
            deliver(session, map);
            if (!map.ok && map.status !== "code-map-unavailable") {
              const names = Array.isArray(map.missing) ? map.missing.slice(0,10).join('、').slice(0,500) : '';
              warn('Code Map Stop 校验失败：' + (names ? `还有配套文件未同步：${names}。补齐后请重新验证。` : '检查不可用，任务未完成。'), session);
            }
          }
        } catch (error) {
          failure ||= error;
          if (live(snapshot)) warn('Code Map Stop 未完成：检查不可用，请重新验证。', session);
        }
        // 停止按钮可以绕过 n$/Z$ 补丁直达旧循环：本轮被停时日记必须记 cancel，
        // 实测 sleep 120 中途点停止，命令被杀正文停住，日记却只有 finish INCOMPLETE。
        if (!snapshot.cancelled && session._stopRequested) {
          snapshot.cancelled = true;
          snapshot.runtime.cancel();
        }
        try { await snapshot.runtime.finish(failure); }
        catch (error) { warn('运行记录未能收尾，下次写入前须核对。', session); throw error; }
        // 独立轮次不经过原循环的 finally。渲染、复位和排队派发必须在这里补上，且排在摘要之前：
        // 排队消息会立刻开启下一回合并取代当前快照，本轮摘要随之跳过，与原循环顺序一致。
        // 失败时也复位按钮，否则界面会一直停在“停止”。
        if (snapshot.roundDriver && live(snapshot)) deps.closeRound?.(session, failure ? null : decision);
        // Three-section resume summary for the session that just stopped. Optional:
        // only fires when the host wires `summary` (the real app does, via
        // session_summary_write). Tests that build the host without it are unaffected.
        try {
          if (state(session) === snapshot && typeof deps.summary === "function" && typeof snapshot.root === "string" && snapshot.root) {
            const files = [...(snapshot.changedFiles instanceof Set ? snapshot.changedFiles : [])].slice(-50);
            const did = Array.isArray(snapshot.did) ? snapshot.did.slice(-20) : [];
            await deps.summary({ sessionId: String(session.id), cwd: snapshot.root, did, files, stoppedAt: Date.now() });
          }
        } catch (e) { /* summary is best-effort; never fail the run on it */ }
        // 自动交接：只在本轮成功收尾、非后台/非追问排队、且用户仍在看当前会话时触发；失败不影响本轮结果。
        await maybeAutoHandoff(session, snapshot, options, failure, decision);
        // 异常交给原发送入口；不能在等待日志时把新一轮的按钮复位。
      }
    }
  }

  function targets(root, call) {
    const candidates = [call?.path, call?.from, call?.to, ...(Array.isArray(call?.paths) ? call.paths : [])];
    return [...new Set(candidates.filter(value => typeof value === "string" && value).map(value => {
      const path = value.replace(/\\/g, "/");
      return path.startsWith(root + "/") ? path.slice(root.length + 1) : path;
    }).filter(value => !value.startsWith("/") && !/^[A-Za-z]:/.test(value) && !value.split("/").includes("..")))];
  }

  /** 运行摘要记录真实写入：工作区内仍记相对路径，外部写入保留其真实目标（截断）。 */
  function summaryTargets(root, call) {
    const local = targets(root, call);
    if (local.length) return local;
    const candidates = [call?.path, call?.from, call?.to, call?.dest, ...(Array.isArray(call?.paths) ? call.paths : [])];
    const external = candidates.find(value => typeof value === "string" && value.trim());
    return external ? [external.trim().slice(0, 300)] : [];
  }

  async function tool(step, call, root, run, execute, withReceipt=false) {
    const snapshot = runs.get(run) || state(run?.session);
    // 拦截发生在执行器之前。旧循环取工具结果，独立循环还需要明确的「未尝试」回执。
    function refused(code, content) {
      const result = { type: call.type, ok: false, content, failure: { attempted: false, code } };
      return withReceipt ? { result, attempted: false, mutated: false, ok: false } : result;
    }
    // 快照缺失时不能把写入/命令/外部脚本裸放行：此时无法核对 RESULT_UNKNOWN 阻塞态。
    // 纯只读查询（如 app 的 apps/windows）仍可放行，其余一律以「未尝试」拒绝。
    if (!snapshot) {
      const effectful = isWriting(call) || isCommand(call) || call?.type === 'workflow';
      if (effectful) return refused('RESULT_UNKNOWN', '[BLOCKED] 运行状态待核对，写入/命令/脚本调用已暂停。');
      return execute();
    }
    if (!live(snapshot)) throw new Error("任务已取消，工具未执行");
    if (snapshot.closing) throw new Error('本轮已进入收尾，工具未执行');
    if (call?.type === "memory" || call?.type === "saveskill") {
      const authorized = typeof deps.manualPersistence === "function"
        ? deps.manualPersistence(run, call)
        : manualPersistenceAllowed(run?._typedText || run?._originalText || snapshot.prompt, call);
      if (snapshot.unattended || !authorized) {
        return refused('persistent_write_not_authorized', '[BLOCKED] 持久化记忆/技能需要用户明确保存指令');
      }
      const payloadFields = call.type === "memory"
        ? [call.content]
        : [call.name, call.description, call.body, call.why];
      for (const field of payloadFields) {
        const secretKind = detectSecretCategory(field);
        if (secretKind) {
          return refused('secret_in_persistent_write', `[BLOCKED] 检测到疑似凭据（${secretKind}），已拒绝持久化写入`);
        }
      }
    }
    // 在第一次 await 前登记。权限读取、排队、执行和 PostToolUse 入账都属于同一次操作。
    if (snapshot.pendingTools++ === 0) {
      snapshot.toolsDone = new Promise(resolve => { snapshot.resolveTools = resolve; });
    }
    snapshot.checking = null;
    try {
      if (call?.type === 'skill') {
        await refreshRea();
        if (!live(snapshot)) throw new Error('任务已取消，工具未执行');
        if (!skillAllowed(call.name)) return refused('rea_disabled', '[BLOCKED] REA 未开启');
      }
      if (!snapshot.root) return await execute();
      const receipt = await executeTracked(snapshot, call, run, execute);
      return withReceipt ? receipt : receipt.result;
    } finally {
      if (--snapshot.pendingTools === 0) {
        snapshot.resolveTools();
        snapshot.resolveTools = null;
      }
    }
  }

  /** 在本轮事件队列记下工具前置检查、实际执行和回执。 */
  async function executeTracked(snapshot, call, run, execute) {
    const tool = deps.toolName(call);
    const details = { tool, targets: targets(snapshot.root, call) };
    syncQueuedSteers(snapshot, run);
    await event(snapshot, "PreToolUse", details);
    if (!live(snapshot)) throw new Error("任务已取消，工具未执行");
    let receipt;
    try {
      if (!snapshot.runtime) {
        if (isWriting(call) || isCommand(call) || call?.type === 'workflow') {
          receipt = { attempted: false, mutated: false, ok: false, result: { type: call.type, ok: false, content: '[BLOCKED] 运行控制器尚未就绪，写入/命令/脚本调用已暂停。', failure: { attempted: false, code: 'RESULT_UNKNOWN' } } };
          return receipt;
        }
        return {result:await execute()};
      }
      receipt = await snapshot.runtime.execute(run,call,details.targets,execute);
    }
    catch (error) {
      if (live(snapshot)) await event(snapshot, "PostToolUse", { ...details, success: false });
      throw error;
    }
    const {attempted, mutated, result} = receipt;
    // 已落盘的变更先记入本轮摘要。停止会阻止后续宿主事件，不能抹掉已有回执。
    if (mutated) {
      const recorded = summaryTargets(snapshot.root, call);
      if (!(snapshot.changedFiles instanceof Set)) snapshot.changedFiles = new Set();
      for (const t of recorded) snapshot.changedFiles.add(t);
      if (!Array.isArray(snapshot.did)) snapshot.did = [];
      const label = details.tool || call?.type || "tool";
      snapshot.did.push(recorded[0] ? label + " " + recorded[0] : label);
    }
    if (attempted && live(snapshot)) {
      try { await event(snapshot, 'PostToolUse', { ...details, success: mutated }); }
      catch (error) {
        // 写入结果已经入账。仅中止回执传输时保留下面的取消结果，不把写入变成未知。
        if (live(snapshot) || error?.name !== 'AbortError') throw error;
      }
    }
    if (!live(snapshot)) {
      return {...receipt, ok:false, result:{type:call.type, ok:false, cancelled:true, mutated, failure:{attempted, code:'CANCELLED'},
        content:mutated ? '运行已停止，已记录本次文件变更。' : '运行已停止。'}};
    }
    return receipt;
  }

  function automaticFactory(factory, depsForFactory, kind) {
    const instances = new WeakMap();
    return {
      afterRun(session, options = {}) {
        const snapshot = state(session);
        let record = instances.get(session);
        if (record && (session?._disposed || (snapshot && record.root !== snapshot.root))) {
          record.instance?.drop?.(session);
          instances.delete(session);
          record = null;
        }
        if (!automaticAllowed(snapshot, kind) || options.stopped || options.notice || options.run?.unattended) return "skip:context-policy";
        if (!record) {
          record = { snapshot, root: snapshot.root, instance: null, lastWritten: new Map() };
          const guarded = { ...depsForFactory, allowed: () => automaticAllowed(record.snapshot, kind) && depsForFactory.allowed?.() !== false };
          for (const name of ["writeText", "writeSkillFile", "remove"]) {
            if (typeof depsForFactory[name] !== "function") continue;
            guarded[name] = (...args) => {
              const snapshot = record.snapshot;
              if (!automaticAllowed(snapshot, kind)) return Promise.reject(new Error("自动持久化已取消或未获授权"));
              if (name === "remove") {
                if (args[0]) record.lastWritten.delete(String(args[0]));
                return depsForFactory[name](...args);
              }
              const filePath = name === "writeText"
                ? (args.length >= 2 ? String(args[0] || "") : "")
                : `${String(args[0] || "")}/${String(args[1] || "")}`;
              const content = name === "writeText"
                ? String((args.length >= 2 ? args[1] : args[0]) ?? "")
                : String((args.length >= 3 ? args[2] : args[args.length - 1]) ?? "");
              const secretKind = detectSecretCategory(content);
              if (secretKind) {
                return Promise.reject(new Error(`拒绝持久化疑似凭据内容（类型：${secretKind}）`));
              }
              const isIndex = /(?:^|\/)MEMORY\.md$/i.test(filePath);
              const trimmed = content.trim();
              if (!isIndex && (!trimmed || trimmed.length < 4)) {
                return Promise.reject(new Error("拒绝持久化空或过短内容"));
              }
              if (name === "writeText" && filePath && record.lastWritten.get(filePath) === content) {
                return Promise.resolve();
              }
              return Promise.resolve(depsForFactory[name](...args)).then(result => {
                if (name === "writeText" && filePath) record.lastWritten.set(filePath, content);
                return result;
              });
            };
          }
          record.instance = factory(guarded);
          instances.set(session, record);
        } else {
          record.snapshot = snapshot;
        }
        return record.instance.afterRun(session, options);
      },
      drop(session) {
        const record = instances.get(session);
        if (!record) return false;
        instances.delete(session);
        return record.instance?.drop?.(session);
      }
    };
  }

  /** 停止键和迟到的清理都会请求撤销同一编号，按本轮去重，失败后允许原生清理再试。 */
  function cancelHandle(session, id, send) {
    const snapshot = state(session);
    if (!snapshot?.cancelled || !id) return send(id);
    const ids = snapshot.cancelledHandles ??= new Set();
    if (ids.has(id)) return;
    ids.add(id);
    try {
      const result = send(id);
      result?.catch?.(() => ids.delete(id));
      return result;
    } catch (error) {
      ids.delete(id);
      throw error;
    }
  }

  function cancel(session) {
    const snapshot = state(session);
    if (snapshot) {
      snapshot.cancelled = true;
      snapshot.runtime?.cancel();
    }
  }

  function currentScope() {
    const visible = [...byId.values()].filter(({session,root}) => root && !session._disposed && session.container?.getClientRects?.().length);
    if (visible.length!==1) return null;
    const {session,root}=visible[0];
    return session.project===root ? {sessionId:String(session.id),root} : null;
  }

  function headersForSession(id) {
    const snapshot = byId.get(String(id));
    return snapshot ? contextHeaders({ ideProjectRoot: snapshot.root, ideSessionId: String(id), ideTaskOrigin: snapshot.origin, ideFeatureFlags: flags(), ideContextEvents: "host-v1" }) : {};
  }

  async function productBlock(options) {
    const prompt = String(options.userText || "");
    if (flags().productDocs === false || !/(?:OpenLumind|你|当前模型|当前版本|your|this app)/i.test(prompt) ||
        !/(?:什么|哪些|多少|查看|列出|查询|当前|现在|what|which|show|list|\?)/i.test(prompt)) return { text: "", why: "" };
    const snapshot = state(options.session);
    const config = { ...options.config, ideFeatureFlags: flags(), ideTaskOrigin: snapshot?.origin || "interactive" };
    const result = await deps.request("/api/ide/product-context", { prompt, model: String(config.model || "") }, contextHeaders(config));
    return { text: typeof result?.context === "string" ? result.context : "", why: "productDocs" };
  }

  return { prepare, run, bind, steer, reconcileStep, recover, ledgerSnapshot, tool, currentScope, acceptance, checkedAcceptance, beforeStop, settleStop, flags, refreshRea, skillAllowed, recallAllowed, manualPersistenceAllowed, automaticFactory, cancel, cancelHandle, state, headersForSession, productBlock };
}

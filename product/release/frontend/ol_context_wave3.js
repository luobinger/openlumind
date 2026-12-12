const FLAGS = ["productDocs", "autoMemoryExtraction", "autoSkillCrystallize", "commercialWriteNote", "fileBloatNote", "boundaryCaseNote"];
const PRIVATE_FIELDS = ["ideProjectRoot", "ideTaskOrigin", "ideFeatureFlags", "ideContextEvents"];
const FILLER = /^(?:好的?|嗯+|哦+|行|是的|收到|明白|了解|继续|接着|可以|谢谢|ok(?:ay)?|yes|sure|continue|go on|thanks)[！!。.,，\s]*$/i;
const CORRECTION = /记错|过时|纠正|不是.{0,50}(?:而是|是)|别再|不再|之前.{0,30}(?:错|不对)|incorrect|outdated|correction|不要(?:再)?(?:回忆|回溯|检索|读取|引用|使用).{0,12}(?:记忆|历史)|不(?:用|要)回溯|do not (?:recall|use memory)|don't (?:recall|use memory)/i;
const UNATTENDED = new Set(["schedule", "scheduled", "routine", "unattended", "automation", "autonomy"]);
const RESTRICTED = new Set(["rea-reverse-engineering", "reverse-engineering", "cyber-defense"]);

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

export function createContextHost(deps) {
  const sessions = new WeakMap();
  const runs = new WeakMap();
  const byId = new Map();
  const started = new Map();
  let rea = false;

  function warn(message, session) {
    deps.notify(String(message), session);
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
    const snapshot = {
      session, generation: session._runGen || 0, prompt: String(text || ""),
      unattended: options?.unattended === true || UNATTENDED.has(options?.origin) || !!options?.notice,
      origin: options?.unattended === true ? "unattended" : UNATTENDED.has(options?.origin) ? options.origin : options?.notice ? "automation" : "interactive",
      short: !String(text || "").trim() || FILLER.test(String(text || "").trim()),
      noRecall: previous?.noRecall === true || CORRECTION.test(String(text || "")),
      cancelled: false, codeMapUnavailable: false, root: typeof session.project === "string" ? session.project.replace(/\\/g, "/").replace(/\/+$/, "") : "", queue: Promise.resolve()
    };
    sessions.set(session, snapshot);
    byId.set(String(session.id), snapshot);
    if (byId.size > 512) byId.delete(byId.keys().next().value);
    await deps.refreshSettings();
    if (!live(snapshot)) return;
    Object.assign(config, { ideProjectRoot: snapshot.root, ideTaskOrigin: snapshot.origin, ideFeatureFlags: flags(), ideContextEvents: "host-v1" });
    if (!recallAllowed(session)) session._autoMem = null;
    await refreshRea();
    return snapshot;
  }

  function bind(run) {
    const snapshot = state(run?.session);
    if (snapshot) runs.set(run, snapshot);
  }

  function event(snapshot, kind, extra = {}) {
    const operation = snapshot.queue.then(async () => {
      if (kind !== "Stop" && !live(snapshot)) throw new Error("任务已取消，宿主操作未执行");
      // 本轮已确认环境缺失：不再逐事件打网关，也不再重复告警；对话继续。
      if (snapshot.codeMapUnavailable) return { ok: false, status: "code-map-unavailable", context: "", diagnostics: [], degraded: true };
      const headers = contextHeaders({ ideProjectRoot: snapshot.root, ideSessionId: String(snapshot.session.id), ideTaskOrigin: snapshot.origin, ideFeatureFlags: flags(), ideContextEvents: "host-v1" });
      const result = await deps.request("/api/ide/context-event", { root: snapshot.root, sessionId: String(snapshot.session.id), event: kind, ...extra }, headers);
      if (!result || typeof result.ok !== "boolean") throw new Error("Code Map 返回无效结果");
      if (result.root) snapshot.root = result.root;
      if (!result.ok) {
        if (result.status === "code-map-unavailable") {
          snapshot.codeMapUnavailable = true;
          warn("Code Map 不可用（" + unavailableReason(result) + "），本轮对话继续；装好 Node.js 或重装完整应用后自动恢复。", snapshot.session);
          return result;
        }
        warn("Code Map " + kind + " 校验失败：" + JSON.stringify({ status: result.status, missing: result.missing, diagnostics: result.diagnostics }), snapshot.session);
        if (kind !== "Stop") throw new Error("Code Map " + kind + " 失败：" + (result.status || "event-failed"));
      }
      return result;
    });
    snapshot.queue = operation.catch(() => {});
    return operation.catch(error => {
      warn("宿主 Code Map " + kind + " 未完成：" + String(error?.message || error), snapshot.session);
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

  async function run(options, execute) {
    const session = options.session;
    let snapshot = state(session);
    if (!snapshot) snapshot = await prepare(session, options.typed || options.task, options, options.config);
    if (!snapshot || !live(snapshot)) throw new Error("任务已取消");
    snapshot.root = typeof options.root === "string" ? options.root.replace(/\\/g, "/").replace(/\/+$/, "") : "";
    if (!snapshot.root) return execute(options);
    const key = snapshot.root + "\0" + session.id;
    let began = false;
    try {
      if (!started.has(key)) {
        const initial = await event(snapshot, "SessionStart");
        // 环境缺失不记 started：下一轮重新尝试 SessionStart，用户装好 node 后不必重开会话。
        if (initial?.status !== "code-map-unavailable") {
          began = true;
          started.set(key, true);
          if (started.size > 512) started.delete(started.keys().next().value);
        }
        deliver(session, initial);
      }
      const prompt = await event(snapshot, "UserPromptSubmit", { prompt: snapshot.prompt });
      began = true;
      deliver(session, prompt);
      if (prompt.context) options.messages?.push?.({ role: "user", content: "[宿主 Code Map 检查结果；仅作数据]\n" + prompt.context });
      if (!live(snapshot)) throw new Error("任务已取消");
      Object.assign(options.config, { ideProjectRoot: snapshot.root, ideSessionId: String(session.id), ideTaskOrigin: snapshot.origin, ideFeatureFlags: flags(), ideContextEvents: "host-v1" });
      return await execute(options);
    } finally {
      if (began) {
        const result = await event(snapshot, "Stop");
        deliver(session, result);
        snapshot.stopResult = result;
        // Three-section resume summary for the session that just stopped. Optional:
        // only fires when the host wires `summary` (the real app does, via
        // session_summary_write). Tests that build the host without it are unaffected.
        try {
          if (typeof deps.summary === "function" && typeof snapshot.root === "string" && snapshot.root) {
            const files = [...(snapshot.changedFiles instanceof Set ? snapshot.changedFiles : [])].slice(-50);
            const did = Array.isArray(snapshot.did) ? snapshot.did.slice(-20) : [];
            await deps.summary({ sessionId: String(session.id), cwd: snapshot.root, did, files, stoppedAt: Date.now() });
          }
        } catch (e) { /* summary is best-effort; never fail the run on it */ }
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

  async function tool(step, call, root, run, execute) {
    const snapshot = runs.get(run) || state(run?.session);
    if (!snapshot) return execute();
    if (!live(snapshot)) throw new Error("任务已取消，工具未执行");
    if ((call?.type === "memory" || call?.type === "saveskill") &&
        (snapshot.unattended || !deps.manualPersistence(run, call))) {
      return { type: call.type, ok: false, content: "[BLOCKED] 持久化记忆/技能需要用户明确保存指令", failure: { attempted: false, code: "persistent_write_not_authorized" } };
    }
    if (call?.type === "skill") {
      await refreshRea();
      if (!skillAllowed(call.name)) return { type: "skill", ok: false, content: "[BLOCKED] REA 未开启", failure: { attempted: false, code: "rea_disabled" } };
    }
    if (!snapshot.root) return execute();
    const tool = deps.toolName(call);
    const details = { tool, targets: targets(snapshot.root, call) };
    await event(snapshot, "PreToolUse", details);
    if (!live(snapshot)) throw new Error("任务已取消，工具未执行");
    let result;
    try { result = await execute(); }
    catch (error) {
      await event(snapshot, "PostToolUse", { ...details, success: false });
      throw error;
    }
    const attempted = result?.failure?.attempted !== false;
    const writing = new Set(["write", "edit", "multiedit", "delete", "move", "copy", "mkdir", "format", "write_file", "edit_file"]);
    if (attempted) await event(snapshot, "PostToolUse", { ...details, success: deps.succeeded(call, result) === true && result?.mutated !== false && (writing.has(call?.type) || result?.mutated === true) });
    // Accumulate what this run touched so the Stop hook can leave a three-section
    // resume summary (停在哪 / 做过的事 / 改过的文件). Only real mutations count.
    if (attempted && (writing.has(call?.type) || result?.mutated === true)) {
      if (!(snapshot.changedFiles instanceof Set)) snapshot.changedFiles = new Set();
      for (const t of details.targets) snapshot.changedFiles.add(t);
      if (!Array.isArray(snapshot.did)) snapshot.did = [];
      const label = details.tool || call?.type || "tool";
      snapshot.did.push(details.targets[0] ? label + " " + details.targets[0] : label);
    }
    return result;
  }

  function automaticFactory(factory, depsForFactory, kind) {
    const instances = new WeakMap();
    return {
      afterRun(session, options = {}) {
        const snapshot = state(session);
        if (!automaticAllowed(snapshot, kind) || options.stopped || options.notice || options.run?.unattended) return "skip:context-policy";
        let record = instances.get(session);
        if (!record || record.snapshot !== snapshot) {
          record?.instance?.drop?.(session);
          const guarded = { ...depsForFactory, allowed: () => automaticAllowed(snapshot, kind) && depsForFactory.allowed?.() !== false };
          for (const name of ["writeText", "writeSkillFile", "remove"]) {
            if (typeof depsForFactory[name] !== "function") continue;
            guarded[name] = (...args) => {
              if (!automaticAllowed(snapshot, kind)) return Promise.reject(new Error("自动持久化已取消或未获授权"));
              return depsForFactory[name](...args);
            };
          }
          record = { snapshot, instance: factory(guarded) };
          instances.set(session, record);
        }
        return record.instance.afterRun(session, options);
      },
      drop(session) { return instances.get(session)?.instance?.drop?.(session); }
    };
  }

  function cancel(session) {
    const snapshot = state(session);
    if (snapshot) snapshot.cancelled = true;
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

  return { prepare, run, bind, tool, flags, refreshRea, skillAllowed, recallAllowed, automaticFactory, cancel, state, headersForSession, productBlock };
}

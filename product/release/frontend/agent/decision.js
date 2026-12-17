import { extractSteerText, goalUpdate, goalRequiresInteraction, isSlidesDeckPrompt, parseRequiredChecks, parseSubjectKey, checkMatchesEvidence, checkKind } from './evidence.js';

/** 续参可省略或复述编号。事件回调中的异常可能被吞掉，冲突须保留到整批检查。 */
export function mergeToolIdentity(entry, part) {
  if (!Number.isSafeInteger(part.index) || part.index < 0) entry.invalidId = true;
  if (entry.id === '') {
    entry.id = part.id;
    if (!part.id) entry.invalidId = true;
  } else if ((part.id != null && part.id !== '' && part.id !== entry.id) || (part.name && entry.name)) {
    entry.invalidId = true;
  }
}

/** 必须在第一项派发前检查整批。旧逻辑会猜补残缺的 JSON，导致只写入第一份文件。 */
export function requireToolCallIds(entries) {
  const seen = new Set();
  for (const entry of entries) {
    const id = entry?.id;
    if (entry?.invalidId || typeof id !== 'string' || !id.trim() || id !== id.trim() || seen.has(id)) {
      throw new Error('[TOOL_CALL_ID_INVALID] 工具调用编号缺失、无效或重复，本批工具未执行。');
    }
    seen.add(id);
    let args;
    try { args = JSON.parse(entry.args); } catch { /* 与非对象参数一起拒绝 */ }
    if (typeof entry.name !== 'string' || !entry.name.trim() || !args || typeof args !== 'object' || Array.isArray(args)) {
      throw new Error('[TOOL_CALL_ARGUMENTS_INVALID] 工具调用参数不完整或工具名称缺失，本批工具未执行。');
    }
  }
}

const messages = {
  CHECK_MISSING:'缺少本次改动对应的验证。', CHECK_STALE:'文件在验证后或验证期间改变，需要重验。',
  TEST_FAILED:'本次测试失败。', BUILD_FAILED:'构建失败。', EMPTY_SUITE:'没有实际通过的测试。',
  ARTIFACT_MISMATCH:'验收页面或构建版本不一致。', CHECK_UNAVAILABLE:'当前检查未能给出完整结果。',
  REQUIRED_GROUP_MISSING:'必改组还有遗漏，请核对相关文件的实际依赖。', JOB_PENDING:'等待当前操作或子任务回执。',
  RESULT_UNKNOWN:'先核对上次未确认的操作。', USER_DENIED:'操作未获授权。', CANCELLED:'运行已停止。',
  RETRY_LIMIT:'已达到本次自动补救上限。', STORE_UNAVAILABLE:'运行记录不可用，已暂停写操作。'
};

const toNonNegInt = v => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** 只从用户本人的修复指令开启额外验收，避免文档引用、只读诊断或工具通知改变任务。 */
function requestsRepair(item) {
  const text = extractSteerText(item).replace(/```[\s\S]*?```|`[^`]*`/g, ' ');
  return text.split(/[，,。！？!?；;\n]/).some(sentence =>
    !/(?:只(?:读|分析|排查|解释|检查)|(?:不要|不用|无需|禁止|先别|暂不|请勿).{0,12}(?:修|改)|如何修|怎么修|修复方案|修复记录|\b(?:read.only|do not fix|how to fix)\b)/i.test(sentence) &&
    /(?:修复|改修|修好|修一下|改好|修正.{0,25}(?:错误|报错|问题|故障|bug)|解决.{0,30}(?:问题|故障|异常|报错|bug)|\b(?:fix|repair|bugfix)\b)/i.test(
      sentence.replace(/(?:名为|命名为|叫作?|\bnamed\b|\bcalled\b)\s*[“"']?(?:fix|repair|bugfix)\b/gi, ' ')));
}

/** 在执行之外维护修订，只接受宿主观察到的变化与回执。启动号用于丢弃晚到的旧检查。 */
export function createLedger(prompt, root, options = {}) {
  const taskId = String(options?.taskId || 'root');
  let baselineRev = toNonNegInt(options?.baselineRev);
  let goalRev = 0, minVerifyGoalRev = 0;
  let interactionRequired = goalRequiresInteraction(prompt);
  const slidesContext = isSlidesDeckPrompt(prompt);
  let repair = requestsRepair(prompt);
  // 普通重验会推进 goalRev，但只有切换修复目标才需要隔离旧故障和旧定向命令。
  let repairGoal = 0;
  const requestedAt = new Map();
  // 日记只保存检查与回执的扩展字段；即使还没有运行过测试，重开也不能丢掉修复要求。
  const repairKey = JSON.stringify([root, 'repair:verification']);
  const required = new Map();
  const requiredExplicitDir = new Map();
  for (const spec of parseRequiredChecks(prompt, root)) {
    required.set(spec.key, goalRev);
    requestedAt.set(spec.key, goalRev);
    requiredExplicitDir.set(spec.key, (requiredExplicitDir.get(spec.key) === true) || spec.explicitDir);
  }
  const reqSpecFor = key => {
    const { dir, command } = parseSubjectKey(key, root);
    return { key, dir, command, explicitDir: requiredExplicitDir.get(key) !== false };
  };
  const results = new Map(), reports = new Set(), seenSteers = new WeakSet();
  let rev = 0, serial = 0, pageIssue = null, verifyRequired = false, startPending = false;
  function changed() { rev++; verifyRequired = true; }
  /** 终端启动等待（not_started）只阻塞本轮“已完成/已验证”，不写验证证据、不落盘。 */
  function pendingStart() { startPending = true; }
  function setRev(nextRev) {
    if (Number.isSafeInteger(nextRev) && nextRev > rev) { rev = nextRev; verifyRequired = true; }
  }
  function harvest(run) {
    for (const report of run?._olDelegationReports || []) {
      if (!report?.reportId || reports.has(report.reportId)) continue;
      reports.add(report.reportId);
      if (report.mutated) changed();
    }
  }
  /** 同步运行期间的用户插话：仅在新增必检项或改变验收要求时递增 goalRev 并更新账本。 */
  function steer(items) {
    const list = Array.isArray(items) ? items : [items];
    const fresh = [];
    for (const item of list) {
      if (!item) continue;
      if (typeof item === 'object') {
        // 独立驱动的取队列步骤会把同一条目包成新对象（带 source）。工具执行前的
        // syncQueuedSteers 已按原条目记过一次 goalRev 时，轮次再取走不能重复计数。
        const anchor = item.source && typeof item.source === 'object' ? item.source : item;
        if (seenSteers.has(anchor)) continue;
        seenSteers.add(anchor);
      }
      fresh.push(item);
    }
    if (!fresh.length) return { changed: false, goalRev };
    const update = goalUpdate(fresh, root, { slidesContext });
    if (fresh.some(requestsRepair)) {
      repair = true;
      repairGoal = goalRev + 1;
      update.changed = update.reverify = true;
    }
    if (!update.changed) return { changed: false, goalRev };
    goalRev++;
    if (update.interaction) interactionRequired = true;
    if (update.reverify) {
      minVerifyGoalRev = goalRev;
      for (const key of required.keys()) required.set(key, goalRev);
    }
    for (const spec of update.checkSpecs || []) {
      required.set(spec.key, goalRev);
      requestedAt.set(spec.key, goalRev);
      requiredExplicitDir.set(spec.key, (requiredExplicitDir.get(spec.key) === true) || spec.explicitDir);
    }
    return { changed: true, goalRev };
  }
  function start() {
    const order = ++serial;
    return { rev, goalRev, order, stepId: String(order) };
  }
  /** workspaceMutated 只表示工作区受验证内容变更；外部写入的事实由日记/摘要单独记录。 */
  function record(ticket, check, workspaceMutated, recheckRequired = false, meta = {}) {
    if (workspaceMutated) {
      rev++;
      if (!meta?.docOnly) verifyRequired = true;
    }
    if (recheckRequired) verifyRequired = true;
    // 回退发生在本次检查结束后，其结果属于旧修订。新修订必须重跑原目录的同一命令。
    if (recheckRequired && check?.key) {
      required.set(check.key, Math.max(required.get(check.key) ?? 0, goalRev));
      requiredExplicitDir.set(check.key, true);
    }
    if (!check) return;
    if (!check.key) { pageIssue = check.reason; return; }
    const previous = results.get(check.key);
    if (previous && previous.order > ticket.order) return;
    results.set(check.key, {
      ...ticket,
      stepId: ticket.stepId ?? String(ticket.order),
      kind: check.kind ?? null,
      strength: check.strength ?? null,
      interaction: check.interaction === true || check.strength === 'assert',
      passed: check.passed ?? 0,
      // 原场景以实际失败过的目录+命令为锚点，重跑覆盖旧回执时仍需保留。
      failedRev: check.reason==='TEST_FAILED' ? ticket.rev : previous?.failedRev,
      failedGoal: check.reason==='TEST_FAILED' ? ticket.goalRev : previous?.failedGoal,
      reason: check.reason ?? null,
      capturedMs: ticket.capturedMs ?? Date.now()
    });
  }
  // 交互目标需要真实交互证据：只有测试命令或带断言的浏览器预览能证明交互；
  // build/typecheck 或静态截图不能因为“有证据”就顶替交互验收。
  const verifiesInteraction = item => item.kind === 'preview'
    ? item.strength === 'assert' || item.interaction === true
    : item.kind === 'test';
  // 文件检查只证明同一轮当前净变化，不能让历史记录、测试命令或插话代替它。
  const artifactKey = JSON.stringify([root, 'artifact:workspace']);
  function replaceArtifact(ticket, reply) {
    results.delete(artifactKey);
    if (!ticket || ticket.rev !== rev || ticket.goalRev !== goalRev) return;
    const files = reply?.files;
    const valid = reply?.status === 'verified' && Array.isArray(files) && files.length > 0 &&
      files.every(f => typeof f?.path === 'string' && f.path && /^[a-f0-9]{64}$/.test(f.sha256) && Number.isSafeInteger(f.bytes) && f.bytes > 0);
    if (!valid && reply?.status !== 'invalid') return;
    results.set(artifactKey, {...ticket, kind:'artifact', capturedMs:Date.now(),
      reason:valid ? null : 'ARTIFACT_MISMATCH', files:valid ? files : []});
  }
  /** 仅在修复发生工作区变更后收紧。失败过的原检查优先于泛化的用户必检项。 */
  function repairGap() {
    if (!repair || !rev || !verifyRequired) return null;
    const tests = [], failures = [];
    for (const [key, result] of results) {
      if (result.kind !== 'test') continue;
      const {dir, command} = parseSubjectKey(key, root);
      if (!checkMatchesEvidence({dir:root, command, explicitDir:false}, key, root)) continue;
      const passed = result.rev===rev && result.goalRev===goalRev && !result.reason && result.passed>0;
      const test = {key,dir,command,passed,count:result.passed};
      if (result.failedRev!=null && result.failedGoal>=repairGoal) {
        // 同一修订失败后直接重跑变绿，仍未证明修复写入之后原场景通过。
        failures.push({...test, passed:passed && result.failedRev<rev});
      }
      if (passed) tests.push(test);
    }
    const requested = test => [...requestedAt].some(([key, goal]) =>
      goal>=repairGoal && checkMatchesEvidence(reqSpecFor(key), test.key, root));
    const fullSuite = command => /^(?:(?:npm|yarn|pnpm|bun)(?: run)? test|node --test|cargo test(?: --locked)?(?: --lib)?|pytest|go test \.\/\.\.\.)$/.test(command);
    const originals = failures.length ? failures : tests.filter(test => requested(test) && !fullSuite(test.command));
    if (!originals.length || originals.some(test => !test.passed)) {
      return '缺少原场景复验：在原目录重跑修复前失败的测试或用户指定的复现测试，再运行相关回归。无法验证时保留问题并说明阻塞。';
    }
    // 同一条原检查实际跑过多个用例，或同目录再跑整套测试；无关文件单测不能顶替回归。
    const hasRegression = test => test.count>1 || tests.some(other =>
      other.key!==test.key && (requested(other) || (other.dir===test.dir && fullSuite(other.command))));
    if (!originals.every(hasRegression)) {
      return '原场景已复验，仍缺相关回归：在同一目录运行完整测试套件，或运行用户指定的相关回归测试。';
    }
    return null;
  }
  function verdict() {
    const all = [...results.values()];
    const current = all.filter(v => v.rev === rev && (v.goalRev ?? 0) >= minVerifyGoalRev);
    const failed = current.find(v => v.reason === 'TEST_FAILED' || v.reason === 'BUILD_FAILED');
    const interactionVerified = !interactionRequired || current.some(item => !item.reason && verifiesInteraction(item));
    const interactionMeta = interactionRequired ? { interactionRequired: true, interactionVerified } : {};
    if (failed) return { verification: 'failed', reason: failed.reason, changeRev: rev, goalRev, ...interactionMeta };
    const unknown = current.find(v => v.reason);
    const isSatisfied = (reqSpec, reqGoal) => {
      for (const [evKey, r] of results.entries()) {
        if (r.rev === rev && (r.goalRev ?? 0) >= reqGoal && !r.reason && checkMatchesEvidence(reqSpec, evKey, root)) {
          return true;
        }
      }
      return false;
    };
    const hasAnyMatch = reqSpec => {
      for (const evKey of results.keys()) {
        if (checkMatchesEvidence(reqSpec, evKey, root)) return true;
      }
      return false;
    };
    const missing = [...required.entries()].filter(([k, reqGoal]) => !isSatisfied(reqSpecFor(k), reqGoal));
    // 静态截图/健康检查不能冒充交互验收；但若旧修订里曾有过真实断言，这次退回
    // 静态证据应判 CHECK_STALE，而不是把旧交互成果说成从未验证过。
    const stale = missing.some(([k]) => hasAnyMatch(reqSpecFor(k)))
      || (!current.length && all.length > 0)
      || (interactionRequired && !interactionVerified && all.some(verifiesInteraction));
    const mustVerify = verifyRequired || minVerifyGoalRev > 0 || all.length > 0;
    const repairHint = repairGap();
    if (pageIssue || unknown || startPending) return { verification: 'unverified', reason: pageIssue || unknown?.reason || (startPending ? 'CHECK_UNAVAILABLE' : null), changeRev: rev, goalRev, ...interactionMeta };
    if (repairHint || missing.length || (!current.length && ((mustVerify && rev > 0) || minVerifyGoalRev > 0))) {
      return { verification: stale ? 'stale' : 'unverified', reason: stale ? 'CHECK_STALE' : 'CHECK_MISSING', changeRev: rev, goalRev, ...interactionMeta, ...(repairHint ? {repairHint} : {}) };
    }
    if (interactionRequired && !interactionVerified) {
      return { verification: stale ? 'stale' : 'unverified', reason: stale ? 'CHECK_STALE' : 'CHECK_MISSING', changeRev: rev, goalRev, ...interactionMeta };
    }
    return { verification: current.length ? 'verified' : 'not_required', reason: null, changeRev: rev, goalRev, ...interactionMeta };
  }
  /** 导出可 JSON 序列化的账本投影，严格对齐 agent_journal sync_ledger 契约。 */
  function snapshot(opts = {}) {
    const v = verdict();
    const checks = [];
    if (repair) checks.push({checkId:repairKey, subjectKey:repairKey, goalRev,
      kind:'test', required:false, expected:{repair:true, repairGoal, minVerifyGoalRev}});
    const emitted = new Set();
    for (const [key, reqGoal] of required.entries()) {
      const { dir, command } = parseSubjectKey(key, root);
      const explicitDir = requiredExplicitDir.get(key) !== false;
      emitted.add(`${key}\0${reqGoal}`);
      checks.push({
        checkId: key,
        goalRev: reqGoal,
        kind: checkKind(command),
        subjectKey: key,
        required: true,
        expected: {
          dir,
          command,
          ...(explicitDir === false ? { explicitDir: false } : {}),
          ...(repair && requestedAt.has(key) ? { requestedAt:requestedAt.get(key) } : {}),
          ...(minVerifyGoalRev > 0 ? { minVerifyGoalRev } : {}),
          ...(interactionRequired ? { interactionRequired: true } : {})
        }
      });
    }
    for (const [key, r] of results.entries()) {
      const g = toNonNegInt(r.goalRev);
      if (emitted.has(`${key}\0${g}`)) continue;
      emitted.add(`${key}\0${g}`);
      const { dir, command } = parseSubjectKey(key, root);
      checks.push({
        checkId: key,
        goalRev: g,
        kind: r.kind || checkKind(command),
        subjectKey: key,
        required: false,
        expected: {
          dir,
          command,
          ...(minVerifyGoalRev > 0 ? { minVerifyGoalRev } : {}),
          ...(interactionRequired ? { interactionRequired: true } : {})
        }
      });
    }
    const evidence = [];
    for (const [key, r] of results.entries()) {
      const evRev = toNonNegInt(r.rev);
      const evGoal = toNonNegInt(r.goalRev);
      const evOrder = toNonNegInt(r.order);
      const stepId = String(r.stepId ?? evOrder);
      const evVerdict = !r.reason ? 'verified'
        : (r.reason === 'TEST_FAILED' || r.reason === 'BUILD_FAILED') ? 'failed'
        : 'unverified';
      evidence.push({
        evidenceId: `ev:${stepId}:g${evGoal}:r${evRev}:${key}`,
        checkId: key,
        goalRev: evGoal,
        stepId,
        changeRev: evRev,
        snapshotKey: `rev:${evRev}:goal:${evGoal}`,
        verdict: evVerdict,
        facts: {
          subjectKey: key,
          order: evOrder,
          rev: evRev,
          goalRev: evGoal,
          reason: r.reason ?? null,
          ...(r.kind ? { kind: r.kind } : {}),
          ...(r.strength ? { strength: r.strength } : {}),
          ...(r.interaction ? { interaction: true } : {}),
          ...(r.passed ? { passed:r.passed } : {}),
          ...(r.failedRev!=null ? { failedRev:r.failedRev, failedGoal:r.failedGoal } : {}),
          ...(r.files ? { files:r.files } : {}),
          ...(interactionRequired ? { interactionRequired: true } : {})
        },
        capturedMs: toNonNegInt(r.capturedMs)
      });
    }
    const validWorkStates = new Set(['pending', 'in_progress', 'completed']);
    const workState = validWorkStates.has(opts?.workState)
      ? opts.workState
      : (v.verification === 'verified' || (opts?.settled && v.verification === 'not_required'))
        ? 'completed'
        : (rev > baselineRev || results.size > 0 || goalRev > 0 || required.size > 0 || pageIssue || startPending)
          ? 'in_progress'
          : 'pending';
    return {
      taskId,
      goalRev,
      ...(interactionRequired ? { interactionRequired: true } : {}),
      baselineRev,
      rev,
      changeRev: rev,
      minVerifyGoalRev,
      pageIssue,
      workState,
      verdict: v.verification,
      reason: v.reason ?? null,
      checks,
      evidence
    };
  }
  /** 从持久化快照水合修订、goalRev、必检项与既有验证证据，保持过期判断准确。 */
  function hydrate(savedSnapshot, { changeRev } = {}) {
    if (Number.isSafeInteger(changeRev) && changeRev > rev) rev = changeRev;
    if (!savedSnapshot || typeof savedSnapshot !== 'object') {
      if (rev > 0) verifyRequired = true;
      return verdict();
    }
    rev = Math.max(rev, toNonNegInt(savedSnapshot.rev ?? savedSnapshot.changeRev));
    goalRev = Math.max(goalRev, toNonNegInt(savedSnapshot.goalRev));
    if (savedSnapshot.interactionRequired === true) interactionRequired = true;
    if (Number.isSafeInteger(savedSnapshot.baselineRev) && savedSnapshot.baselineRev >= 0) {
      baselineRev = savedSnapshot.baselineRev;
    }
    let nextMinVerify = toNonNegInt(savedSnapshot.minVerifyGoalRev);
    if (typeof savedSnapshot.pageIssue === 'string' && savedSnapshot.pageIssue) {
      pageIssue = savedSnapshot.pageIssue;
    } else if ((savedSnapshot.verdict === 'unverified' || savedSnapshot.verdict === 'unknown' || savedSnapshot.verdict === 'unavailable') && savedSnapshot.reason === 'ARTIFACT_MISMATCH') {
      pageIssue = 'ARTIFACT_MISMATCH';
    }
    const checkKeyById = new Map();
    for (const item of (Array.isArray(savedSnapshot.checks) ? savedSnapshot.checks : [])) {
      const key = String(item?.subjectKey || item?.checkId || '');
      if (!key) continue;
      if (item.checkId) checkKeyById.set(String(item.checkId), key);
      if (key===repairKey && item.expected?.repair===true) {
        repair=true;
        repairGoal=Math.max(repairGoal,toNonNegInt(item.expected.repairGoal));
      }
      const expectedMin = toNonNegInt(item?.expected?.minVerifyGoalRev);
      if (expectedMin > nextMinVerify) nextMinVerify = expectedMin;
      if (item?.expected?.interactionRequired === true) interactionRequired = true;
      if (item.required === true || item.required === 1) {
        required.set(key, Math.max(required.get(key) ?? 0, toNonNegInt(item.goalRev)));
        if (item?.expected?.requestedAt!=null) {
          requestedAt.set(key,Math.max(requestedAt.get(key) ?? 0,toNonNegInt(item.expected.requestedAt)));
        }
        const isExplicit = item?.expected?.explicitDir !== false;
        requiredExplicitDir.set(key, (requiredExplicitDir.get(key) === true) || isExplicit);
      }
    }
    minVerifyGoalRev = Math.max(minVerifyGoalRev, nextMinVerify);
    const unresolvedSnapshot = savedSnapshot.verdict === 'unverified' || savedSnapshot.verdict === 'stale' ||
      savedSnapshot.verdict === 'unknown' || savedSnapshot.verdict === 'unavailable';
    if (savedSnapshot.minVerifyGoalRev == null && goalRev > 0 && unresolvedSnapshot && required.size === 0 && !pageIssue &&
        (rev === 0 || savedSnapshot.reason === 'CHECK_MISSING' || savedSnapshot.reason === 'CHECK_STALE' || savedSnapshot.verdict === 'stale')) {
      minVerifyGoalRev = Math.max(minVerifyGoalRev, goalRev);
    }
    for (const ev of (Array.isArray(savedSnapshot.evidence) ? savedSnapshot.evidence : [])) {
      const key = String(ev?.facts?.subjectKey || checkKeyById.get(String(ev?.checkId || '')) || ev?.checkId || '');
      if (!key || ev?.facts?.kind === 'artifact' || key === artifactKey) continue;
      const evRev = toNonNegInt(ev.changeRev ?? ev.facts?.rev);
      const evGoal = toNonNegInt(ev.goalRev ?? ev.facts?.goalRev);
      if (ev?.facts?.interactionRequired === true) interactionRequired = true;
      const evStrength = typeof ev?.facts?.strength === 'string' ? ev.facts.strength : null;
      const parsedOrder = Number(ev.facts?.order ?? ev.stepId);
      const evOrder = Number.isSafeInteger(parsedOrder) && parsedOrder > 0 ? parsedOrder : ++serial;
      if (evOrder > serial) serial = evOrder;
      const evReason = (ev.facts && Object.hasOwn(ev.facts, 'reason'))
        ? ev.facts.reason
        : ((ev.verdict === 'verified' || ev.verdict === 'pass') ? null
          : (ev.verdict === 'failed' || ev.verdict === 'fail') ? 'TEST_FAILED' : 'CHECK_UNAVAILABLE');
      const previous = results.get(key);
      if (previous && previous.order > evOrder) continue;
      results.set(key, {
        rev: evRev,
        goalRev: evGoal,
        order: evOrder,
        reason: evReason,
        stepId: String(ev.stepId ?? evOrder),
        kind: ev.facts?.kind ?? null,
        strength: evStrength,
        interaction: ev.facts?.interaction === true || evStrength === 'assert',
        passed: toNonNegInt(ev.facts?.passed),
        failedRev: ev.facts?.failedRev ?? (evReason==='TEST_FAILED' ? evRev : undefined),
        failedGoal: ev.facts?.failedGoal ?? (evReason==='TEST_FAILED' ? evGoal : 0),
        capturedMs: toNonNegInt(ev.capturedMs)
      });
    }
    if (rev === 0 && required.size === 0 && results.size === 0 && !pageIssue &&
        (savedSnapshot.reason === 'CHECK_MISSING' || savedSnapshot.reason === 'CHECK_STALE' || savedSnapshot.verdict === 'stale')) {
      rev = 1;
    }
    if (unresolvedSnapshot || savedSnapshot.reason === 'CHECK_MISSING' || savedSnapshot.reason === 'CHECK_STALE' ||
        savedSnapshot.reason === 'TEST_FAILED' || savedSnapshot.reason === 'BUILD_FAILED' ||
        required.size > 0 || results.size > 0 || pageIssue || (rev > 0 && savedSnapshot.verdict !== 'not_required')) {
      verifyRequired = true;
    }
    return verdict();
  }
  if (options?.initialSnapshot) {
    hydrate(options.initialSnapshot, { changeRev: options.changeRev });
  }
  return {
    changed, setRev, pendingStart, harvest, steer, start, record, verdict, snapshot, hydrate, replaceArtifact,
    requireInteraction: () => {
      if (interactionRequired) return false;
      interactionRequired = true;
      return true;
    },
    rev: () => rev,
    goalRev: () => goalRev,
    clearPageIssue: () => { pageIssue = null; }
  };
}

/**
 * 终端启动等待（not_started）：命令已写入仍存活的 PTY，只是尚未出现命令回显。
 * 这不是执行失联，也不能当作命令已完成或有效验证证据。
 */
export const isTermtaskStarting = result => result?.termtaskStarting === true;

/**
 * 真正执行失联/异常中断：没有回执、shell 在回显前退出，或非启动等待的
 * incomplete/running 结果。not_started 必须走独立分支，避免被乱塞进
 * RESULT_UNKNOWN 锁死会话。
 */
export const isExecutionUnknown = result => {
  if (result == null) return true;
  if (result.shellExited === true) return true;
  if (isTermtaskStarting(result)) return false;
  return result.completed === false || result.running === true;
};

/** 只计算决策，不在这里发请求。每次停止只允许一个动作，取消后的回调不能产生补救请求。 */
export function nextDecision({live,denied,blocked,jobs,map,verdict,attempts,total,mode}) {
  const mapFailed = map?.ok===false && map?.status!=='code-map-unavailable';
  const missing = mapFailed && map.missing?.length && map.diagnostics?.some(d=>d.code==='required_group_missing');
  const reason = !live ? 'CANCELLED' : denied ? 'USER_DENIED' : blocked || (jobs ? 'JOB_PENDING' :
    mapFailed ? (missing?'REQUIRED_GROUP_MISSING':'CHECK_UNAVAILABLE') : verdict.reason);
  const retry = live && !denied && !blocked && !jobs && (mode==='agent'||mode==='ui') &&
    (!mapFailed || missing) && !['CHECK_UNAVAILABLE','ARTIFACT_MISMATCH'].includes(reason);
  if (!reason) return {action:'finish',outcome:'success',reason:null};
  const content = `[${reason}] ${(reason===verdict.reason && verdict.repairHint) || messages[reason] || '仍有未完成事项。'}`;
  if (retry && attempts<2 && total<8) return {action:'continue',reason,content,outcome:null};
  return {action:!live?'cancel':jobs?'wait_jobs':blocked?'reconcile':denied?'wait_user':'finish',
    reason,content:content+(retry?' '+messages.RETRY_LIMIT:''),outcome:live?'incomplete':'cancelled'};
}

/** 保留原生验收的拒绝和其他钩子的决定。只有新旧规则均允许才可写回任务。 */
export function taskDecision(verdict, legacy, reason) {
  const problem = reason || verdict.reason;
  if (problem) return {allow:false,mark:verdict.verification,reason:problem,feedback:`[${problem}] ${(!reason && verdict.repairHint) || messages[problem]}`};
  if (legacy?.allow===false || verdict.verification==='not_required') return legacy;
  return {...legacy,allow:true,mark:verdict.verification};
}

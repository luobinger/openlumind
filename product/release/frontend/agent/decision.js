import { goalUpdate, requiredChecks } from './evidence.js';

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

/** 在执行之外维护修订，只接受宿主观察到的变化与回执。启动号用于丢弃晚到的旧检查。 */
export function createLedger(prompt, root) {
  let goalRev = 0, minVerifyGoalRev = 0;
  const required = new Map();
  for (const key of requiredChecks(prompt, root)) required.set(key, goalRev);
  const results = new Map(), reports = new Set(), seenSteers = new WeakSet();
  let rev = 0, serial = 0, pageIssue = null;
  function changed() { rev++; }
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
        if (seenSteers.has(item)) continue;
        seenSteers.add(item);
      }
      fresh.push(item);
    }
    if (!fresh.length) return { changed: false, goalRev };
    const update = goalUpdate(fresh, root);
    if (!update.changed) return { changed: false, goalRev };
    goalRev++;
    if (update.reverify) {
      minVerifyGoalRev = goalRev;
      for (const key of required.keys()) required.set(key, goalRev);
    }
    for (const key of update.checks) required.set(key, goalRev);
    return { changed: true, goalRev };
  }
  function start() { return { rev, goalRev, order: ++serial }; }
  function record(ticket, check, mutated, recheckRequired = false) {
    if (mutated) changed();
    // 回退发生在本次检查结束后，其结果属于旧修订。新修订必须重跑原目录的同一命令。
    if (recheckRequired && check?.key) required.set(check.key, Math.max(required.get(check.key) ?? 0, goalRev));
    if (!check) return;
    if (!check.key) { pageIssue = check.reason; return; }
    const previous = results.get(check.key);
    if (previous && previous.order > ticket.order) return;
    results.set(check.key, { ...ticket, reason: check.reason });
  }
  function verdict() {
    const all = [...results.values()];
    const current = all.filter(v => v.rev === rev && (v.goalRev ?? 0) >= minVerifyGoalRev);
    const failed = current.find(v => v.reason === 'TEST_FAILED' || v.reason === 'BUILD_FAILED');
    if (failed) return { verification: 'failed', reason: failed.reason, changeRev: rev, goalRev };
    const unknown = current.find(v => v.reason);
    const missing = [...required.entries()].filter(([k, reqGoal]) => {
      const r = results.get(k);
      return !r || r.rev !== rev || (r.goalRev ?? 0) < reqGoal;
    });
    const stale = missing.some(([k]) => results.has(k)) || (!current.length && all.length > 0);
    if (pageIssue || unknown) return { verification: 'unverified', reason: pageIssue || unknown.reason, changeRev: rev, goalRev };
    if (missing.length || (!current.length && (rev || minVerifyGoalRev > 0))) {
      return { verification: stale ? 'stale' : 'unverified', reason: stale ? 'CHECK_STALE' : 'CHECK_MISSING', changeRev: rev, goalRev };
    }
    return { verification: current.length ? 'verified' : 'not_required', reason: null, changeRev: rev, goalRev };
  }
  return {
    changed, harvest, steer, start, record, verdict,
    goalRev: () => goalRev,
    clearPageIssue: () => { pageIssue = null; }
  };
}

/** 只计算决策，不在这里发请求。每次停止只允许一个动作，取消后的回调不能产生补救请求。 */
export function nextDecision({live,denied,blocked,jobs,map,verdict,attempts,total,mode}) {
  const mapFailed = map?.ok===false && map?.status!=='code-map-unavailable';
  const missing = mapFailed && map.missing?.length && map.diagnostics?.some(d=>d.code==='required_group_missing');
  const reason = !live ? 'CANCELLED' : denied ? 'USER_DENIED' : blocked || (jobs ? 'JOB_PENDING' :
    mapFailed ? (missing?'REQUIRED_GROUP_MISSING':'CHECK_UNAVAILABLE') : verdict.reason);
  const retry = live && !denied && !blocked && !jobs && (mode==='agent'||mode==='ui') &&
    (!mapFailed || missing) && !['CHECK_UNAVAILABLE','ARTIFACT_MISMATCH'].includes(reason);
  if (!reason) return {action:'finish',outcome:'success',reason:null};
  const content = `[${reason}] ${messages[reason] || '仍有未完成事项。'}`;
  if (retry && attempts<2 && total<8) return {action:'continue',reason,content,outcome:null};
  return {action:!live?'cancel':jobs?'wait_jobs':blocked?'reconcile':denied?'wait_user':'finish',
    reason,content:content+(retry?' '+messages.RETRY_LIMIT:''),outcome:live?'incomplete':'cancelled'};
}

/** 保留原生验收的拒绝和其他钩子的决定。只有新旧规则均允许才可写回任务。 */
export function taskDecision(verdict, legacy, reason) {
  const problem = reason || verdict.reason;
  if (problem) return {allow:false,mark:verdict.verification,reason:problem,feedback:`[${problem}] ${messages[problem]}`};
  if (legacy?.allow===false || verdict.verification==='not_required') return legacy;
  return {...legacy,allow:true,mark:verdict.verification};
}

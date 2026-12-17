import { createLedger, nextDecision, taskDecision, mergeToolIdentity, requireToolCallIds, isTermtaskStarting, isExecutionUnknown } from './decision.js';
import { inspectReceipt, isCommand, isWriting, keepsEvidence, isDocOnlyWrite, callRequiresInteraction, workspaceMutationFor, checkMatchesEvidence, formatExpectedCommand } from './evidence.js';

/** 消费一次已结束的模型流。完整的参数不等于完整的调用，终止原因和结束帧缺一不可。 */
async function readRound(events, signal) {
  const slots = new Map();
  let content = '', reason = null, done = false;
  for await (const event of events) {
    if (signal.aborted) return null;
    if (done || (reason !== null && event.kind !== 'done')) throw new Error('STREAM_LATE_EVENT');
    switch (event.kind) {
      case 'token': content += event.delta; break;
      case 'toolCall': {
        const entry = slots.get(event.index) ?? {id:'', name:'', args:''};
        mergeToolIdentity(entry, event);
        if (event.name) entry.name = event.name;
        if (event.arguments != null && typeof event.arguments !== 'string') throw new Error('TOOL_CALL_ARGUMENTS_INVALID');
        entry.args += event.arguments ?? '';
        slots.set(event.index, entry);
        break;
      }
      case 'finishReason':
        if (event.reason !== (slots.size ? 'tool_calls' : 'stop')) throw new Error('STREAM_INCOMPLETE');
        reason = event.reason;
        break;
      case 'done': done = true; break;
      default: throw new Error('STREAM_UNSUPPORTED_EVENT');
    }
  }
  if (!done || !reason) throw new Error('STREAM_INCOMPLETE');
  requireToolCallIds(slots.values());
  const calls = [...slots].sort(([a],[b])=>a-b).map(([,entry])=>entry);
  return {content, calls};
}

/** 一次运行一个控制器。保留原生授权路径，数据库只存枚举、相对目标与修订。 */
export function runtimeFor({session, root, prompt, origin}, {journal, live, stop, notify, succeeded, policy, refreshTasks, confirmAbandon, toolPending, dispatch, steering, publish, resolveTargets, probeArtifact}) {
  const ledger = createLedger(prompt, root);
  const workspaceRoots = () => {
    const list = [];
    const add = value => { if (typeof value === 'string' && value.trim()) list.push(value); };
    add(root);
    if (Array.isArray(session?.workspaceRoots)) for (const item of session.workspaceRoots) add(item);
    return [...new Set(list)];
  };
  const scope = {sessionId:String(session.id),root,origin};
  const controller = new AbortController();
  const retries = new Map();
  let baseline, artifactToken, artifactProblem, verificationEpoch=0, disableArtifact=false;
  // 同批并行命令必须等待同一份写前快照。失败时禁止再从写入后的状态开始。
  async function probe(action) {
    try { return await probeArtifact({...scope,action,token:artifactToken ?? null}); }
    catch { return {status:'unavailable'}; }
  }
  async function beginArtifact() {
    if (!probeArtifact || workspaceRoots().length!==1 || ledger.rev()!==0 || disableArtifact) return;
    baseline ??= probe('begin').then(r=>{ if (typeof r?.token==='string' && r.token) artifactToken=r.token; });
    await baseline;
  }
  /** 当前根的净变化只能为本轮本根作证，不能抵消跨轮未验、委派和回退要求。 */
  async function checkArtifact(run) {
    if (!artifactToken || !ledger.rev() || !canCheckStop(run)) return;
    const epoch=++verificationEpoch;
    ledger.replaceArtifact();
    artifactProblem=null;
    if (disableArtifact || workspaceRoots().length!==1 || run?._olDelegationReports?.some(r=>r.mutated)) return;
    const ticket=ledger.start();
    const reply=await probe('verify');
    if (epoch!==verificationEpoch || !canCheckStop(run) || ledger.rev()!==ticket.rev || ledger.goalRev()!==ticket.goalRev) return;
    ledger.replaceArtifact(ticket,reply);
    if (reply?.status==='invalid') artifactProblem=String(reply.problem||'').slice(0,240);
  }
  const active = new Set();
  const accepted = new Map();
  let opening, openingFailed = false, handle, blocked, finalResult, lastRun, lastRecovery = null, pendingRecovery = null, lastTrackedStepId = null, lastSyncedJson = null, pendingSync = Promise.resolve(), total = 0, cancelled = false, lastUnrecognizedCmd = null;
  // 日记的状态机冲突（代次过期、已在 reconcile、取消中、已取消）不是存储故障：
  // 旧实现把它们一律 revoke('STORE_UNAVAILABLE')，覆盖 RESULT_UNKNOWN 并误报
  // “无法保存运行记录，已暂停写入。”，还会与 open() 重复弹出阻塞提示。
  const stateConflictCodes = ['STALE_GENERATION','RESULT_UNKNOWN','CANCEL_PENDING','CANCELLED','STALE_SEQUENCE','STEP_NOT_FOUND','EVENT_CONFLICT','STEP_ALREADY_RECORDED','PROTOCOL_MISMATCH','USER_DENIED'];
  const isStateConflict = error => {
    const text = String(error?.message || error || '').trim();
    return stateConflictCodes.some(code => text === code || text.includes(code));
  };
  const alive = () => !cancelled && live();
  function revoke(reason) {
    if (!reason || blocked) return; // 首个阻塞原因即锁定；不覆盖既有 RESULT_UNKNOWN，也不重复告警
    blocked = reason;
    notify(reason==='RESULT_UNKNOWN'?'上次操作结果未确认，已暂停写入，请先检查实际变化。':'无法保存运行记录，已暂停写入。');
  }
  function reportStoreFailure(error) {
    if (!alive() || blocked || isStateConflict(error)) return;
    revoke('STORE_UNAVAILABLE');
  }
  const cancelsJournal = () => {
    // 已进入 RESULT_UNKNOWN / reconcile 等阻塞态或已收尾的句柄不再送 cancel：
    // journal.rs 只允许 running 状态 cancel，reconcile/terminal 会回 STALE_GENERATION。
    if (!handle || blocked) return false;
    return true;
  };
  function shouldHydrateRecovery(recovered) {
    if (!recovered?.ledger) return false;
    if (recovered.pending) return true;
    if (recovered.outcome === 'success') return false;
    if (recovered.outcome === 'incomplete' || recovered.outcome === 'failed') return true;
    if (recovered.reason && recovered.reason !== 'COMPLETED') return true;
    const revNow = Number.isSafeInteger(recovered.changeRev) ? recovered.changeRev : 0;
    const evList = Array.isArray(recovered.ledger.evidence) ? recovered.ledger.evidence : [];
    if (revNow > 0 && (!evList.length || evList.some(ev => (ev?.changeRev ?? 0) < revNow))) return true;
    const v = recovered.ledger.verdict;
    if (recovered.state === 'terminal' && (v === 'verified' || v === 'not_required' || v === 'pass') && !recovered.ledger.reason) return false;
    return true;
  }
  async function syncLedgerNow(opts = {}) {
    if (!journal || !handle || cancelled || blocked === 'RESULT_UNKNOWN') return null;
    const snap = ledger.snapshot(opts);
    const json = JSON.stringify(snap);
    if (!opts.force && json === lastSyncedJson) return null;
    try {
      const res = await journal.syncLedger(handle, snap);
      lastSyncedJson = json;
      return res;
    } catch (error) {
      reportStoreFailure(error);
      throw error;
    }
  }
  function queueSyncLedger(opts) {
    if (!journal || !handle || cancelled || blocked === 'RESULT_UNKNOWN') return;
    pendingSync = pendingSync.then(() => syncLedgerNow(opts)).catch(() => {});
  }
  async function open() {
    if (!journal) return null;
    const recovered=await journal.recover(scope);
    lastRecovery = recovered;
    if (shouldHydrateRecovery(recovered)) {
      ledger.hydrate(recovered.ledger, { changeRev: recovered.changeRev });
      if (lastRun) { lastRun._goalRev = ledger.goalRev(); verdict(lastRun); }
    } else if (recovered?.pending && Number.isSafeInteger(recovered.changeRev)) {
      ledger.hydrate(null, { changeRev: recovered.changeRev });
    }
    if (recovered.pending) {
      pendingRecovery = recovered;
      revoke('RESULT_UNKNOWN');
      // 交互式重启一律先给用户核查入口。旧条件还要求 lastRun 已绑定，但首次 open()
      // 总发生在 bind() 之前，重启后第一次发言根本走不到确认，只剩一条 RESULT_UNKNOWN。
      // 调度/无人值守运行不能停在弹窗上，保持直接阻塞。
      let abandoned = false;
      if (origin==='interactive' && alive() && typeof confirmAbandon==='function') {
        abandoned = (await confirmAbandon(session, recovered)) === true && alive();
      }
      if (abandoned) {
        await journal.abandon(scope,recovered,{confirmed:true});
        pendingRecovery = null;
        notify('已结束上次运行，未重复执行。请重新发起需要继续的任务。');
      }
      // 应用内核查已收敛（确认生效/未生效）时 blocked 被清空、pendingRecovery 释放，
      // 本轮继续；放弃或未处理仍按 RESULT_UNKNOWN 阻塞，新运行不得绕过。
      if (pendingRecovery || blocked === 'RESULT_UNKNOWN') throw new Error(blocked || 'RESULT_UNKNOWN');
      if (!alive()) throw new Error('CANCELLED');
    }
    if (!alive()) throw new Error('CANCELLED');
    handle=await journal.begin(scope);
    if (!alive()) { await journal.cancel(handle); throw new Error('CANCELLED'); }
    await syncLedgerNow({ force: true });
    return handle;
  }
  /** 会话恢复只允许一次 begin；应用内核查收敛后当前 open() 仍在途，不能把它清掉重开。 */
  function openOnce() {
    if (!opening) {
      opening = open().then(value => value, error => { openingFailed = true; throw error; });
    }
    return opening;
  }
  async function reconcileStep(arg1, arg2) {
    if (!journal) throw new Error('STORE_UNAVAILABLE');
    const opts = typeof arg1 === 'string' ? { resolution: arg1, ...(arg2 || {}) } : (arg1 || {});
    const resolution = opts.resolution;
    const resolvedStepId = opts.stepId ?? pendingRecovery?.stepId ?? pendingRecovery?.pendingStepId ?? pendingRecovery?.pendingSteps?.[0]?.stepId ?? lastTrackedStepId;
    const mutated = typeof opts.mutated === 'boolean' ? opts.mutated : resolution === 'verified_applied';
    const target = handle || pendingRecovery;
    if (!target) throw new Error('STALE_GENERATION');
    const res = await journal.reconcileStep(target, { stepId: resolvedStepId, resolution, mutated, reason: opts.reason });
    if (Number.isSafeInteger(res?.changeRev)) ledger.setRev(res.changeRev);
    else if (mutated) ledger.changed();
    if (res?.ledger) ledger.hydrate(res.ledger, { changeRev: res.changeRev });
    if (resolution === 'needs_user' || res?.pending === true) {
      blocked = 'RESULT_UNKNOWN';
      return res;
    }
    blocked = null;
    pendingRecovery = null;
    // 只在 open() 已失败时允许重试。open() 在途时（应用内核查期间）不能重置，
    // 否则 drive() 会再次 recover/begin，同一轮开出两份运行日记。
    if (openingFailed) { opening = null; openingFailed = false; }
    verdict(lastRun);
    if (handle && !cancelled) await syncLedgerNow({ force: true });
    return res;
  }
  function bind(run) {
    lastRun=run;
    run._olSignal=controller.signal;
    run._olPolicy=policy;
    run._goalRev=ledger.goalRev();
  }
  function steer(items) {
    if (!alive()) return {changed:false,goalRev:ledger.goalRev()};
    const update=ledger.steer(items);
    if (lastRun) lastRun._goalRev=update.goalRev;
    if (update.changed) {
      verdict(lastRun);
      queueSyncLedger();
    }
    return update;
  }
  function cancel() {
    if (cancelled) return;
    cancelled=true;
    controller.abort();
    if (!cancelsJournal()) return;
    journal.cancel(handle).catch(error => { reportStoreFailure(error); });
  }
  function pending(run) {
    return toolPending?.() || active.size>0 || run?._olDelegations?.size>0 || (run?._subAgentJobs instanceof Map && [...run._subAgentJobs.values()].some(job=>job.status==='running'||job.consumed===false));
  }
  function verdict(run) {
    ledger.harvest(run);
    const value=ledger.verdict();
    if (run) run._olVerification=value;
    // 原生 qUt 只对首次完成调用钩子。必须同步撤回本轮已失效的完成投影。
    if (alive() && accepted.size) {
      let dirty=false;
      for (const item of session._tasks?.items || []) {
        const entry=accepted.get(String(item.id));
        if (entry===undefined || (entry.changeRev===value.changeRev && entry.goalRev===value.goalRev && !value.reason)) continue;
        accepted.delete(String(item.id));
        if (item.status!=='completed') continue;
        item.status='in_progress';
        item.verification=value.verification;
        dirty=true;
      }
      if (dirty) refreshTasks?.(run);
    }
    return value;
  }
  const interactionHint = value => value?.interactionRequired && value?.interactionVerified === false
    ? ' 当前目标包含交互/动效/数据联动：静态截图或仅页面 check 不能作为交互验收证据；请用 browser 执行真实交互并 assert 关键状态，或用带 expect* 的 batch 验证。'
    : '';
  const addInteractionHint = (text, value) => {
    const hint = interactionHint(value);
    return hint && !/(?:交互\/动效\/数据联动|交互页面执行 browser)/.test(String(text || '')) ? String(text || '') + hint : text;
  };
  /** 预判不写任务，异步检查返回后用最新修订重新判断。 */
  function preview(run, legacy, map) {
    const v=verdict(run);
    const reason=!alive()?'CANCELLED':blocked || (pending(run)?'JOB_PENDING':null);
    const decision=taskDecision(v,legacy,reason);
    const withHint = value => value && value.allow === false && value.feedback
      ? { ...value, feedback: addInteractionHint(value.feedback, v) }
      : value;
    if (!decision?.allow || !map || map.ok===true || map.status==='code-map-unavailable') return withHint(decision);
    const missing=Array.isArray(map.missing) && map.missing.length && map.diagnostics?.some(d=>d.code==='required_group_missing');
    const refused=taskDecision(v,legacy,missing?'REQUIRED_GROUP_MISSING':'CHECK_UNAVAILABLE');
    if (missing) refused.feedback+=' 相关路径（仅数据）'+JSON.stringify(map.missing.slice(0,10)).slice(0,1000);
    return withHint(refused);
  }
  function acceptance(run, task, legacy, map) {
    const decision=preview(run,legacy,map);
    const v=run._olVerification;
    if (task) {
      task.verification=decision?.allow===false && !v.reason?'unverified':v.verification;
      if (decision?.allow && v.verification==='verified') accepted.set(String(task.id),{changeRev:v.changeRev,goalRev:v.goalRev});
    }
    return decision;
  }
  const denied = run => !!(run?._userDenied || run?._readOnlyBlocked);
  /** 正常收尾和异常退出共用同一条件，清理不能绕过拒绝、核对和未读回执。 */
  function canCheckStop(run=lastRun) {
    return alive() && !denied(run) && !blocked && !pending(run);
  }
  async function beforeStop(run) {
    await pendingSync;
    let map;
    const before=verdict(run);
    const rev=before.changeRev;
    const goal=before.goalRev;
    if (canCheckStop(run)) {
      try { map=await stop(); } catch { map={ok:false}; }
    }
    if (artifactToken && rev>0 && rev===ledger.rev()) await checkArtifact(run);
    const v=verdict(run);
    if (handle && !cancelled && blocked!=='RESULT_UNKNOWN') {
      try { await syncLedgerNow(); } catch { /* 故障已在 syncLedgerNow 内记为 STORE_UNAVAILABLE */ }
    }
    // Stop 在途时若只推进了目标修订，丢弃旧地图让 verdict 决定 CHECK_STALE/重验，
    // 不要把可补救的目标变化误报成 CHECK_UNAVAILABLE；工作区真变了才直接作废地图。
    if (map && rev!==v.changeRev) map={ok:false};
    else if (map && goal!==v.goalRev) map=null;
    const missing=Array.isArray(map?.missing)?map.missing.slice(0,10):[];
    const key=JSON.stringify([v.goalRev,v.changeRev,v.reason,missing]);
    const attempts=retries.get(key)||0;
    const decision=nextDecision({live:alive(),denied:denied(run),blocked,jobs:pending(run),map,verdict:v,attempts,total,mode:run.mode});
    if (decision.reason==='ARTIFACT_MISMATCH' && artifactProblem) {
      decision.content=`[ARTIFACT_MISMATCH] 文件完整性检查失败，请重新导出并检查 ${JSON.stringify(artifactProblem)}。`;
    }
    if (decision.action==='continue') {
      retries.set(key,attempts+1); total++;
      if (decision.reason==='REQUIRED_GROUP_MISSING') {
        decision.content+=' 相关路径（仅数据）'+JSON.stringify(missing).slice(0,1000);
      } else if (['CHECK_MISSING','CHECK_STALE','EMPTY_SUITE','TEST_FAILED','BUILD_FAILED'].includes(decision.reason)) {
        const snap=ledger.snapshot();
        const pendingRequired=(snap?.checks||[]).filter(c=>c.required&&!snap.evidence?.some(e=>e.changeRev===v.changeRev&&(e.goalRev??0)>=(c.goalRev??0)&&e.verdict==='verified'&&checkMatchesEvidence(c.expected||{},e.facts?.subjectKey||e.checkId,root))).map(c=>formatExpectedCommand(c.expected,root,c.kind)).filter(Boolean).slice(0,5);
        if (pendingRequired.length) decision.content+=` 待通过必检项：${pendingRequired.join('、')}。`;
        if (v.repairHint) {
          // 修复任务已按原场景给出补救路径，不能再建议以静态检查收尾。
          lastUnrecognizedCmd=null;
        } else if (lastUnrecognizedCmd && lastUnrecognizedCmd.rev===v.changeRev) {
          const previewAction = v.interactionRequired
            ? '对交互页面执行 browser 交互并 assert 关键状态（仅截图或 check 不够）'
            : '对 HTML/页面产物执行 preview(action="check")';
          decision.content+=` 上次命令（${lastUnrecognizedCmd.command}）未构成有效验证证据；请运行独立的测试、类型/语法检查或构建命令（避免用管道 |、分号 ;、重定向或 && 拼接），或${previewAction}。`;
        } else if (decision.reason==='EMPTY_SUITE') {
          decision.content+=' 测试输出未包含非 0 通过计数，请检查测试发现路径或改跑实际执行用例的验证命令。';
        } else if (decision.reason==='CHECK_MISSING' || decision.reason==='CHECK_STALE') {
          const previewAction = v.interactionRequired
            ? '对交互页面执行 browser 真实交互并 assert 关键状态（仅截图或 check 不够）'
            : '对 HTML/页面产物执行 preview(action="check")';
          decision.content+=` 请针对当前改动运行独立的测试、类型/语法检查或构建命令（如 npm test / pytest / cargo test / cargo check / tsc --noEmit / node --check，避免管道或重定向拼接），或${previewAction}。`;
        }
        decision.content=addInteractionHint(decision.content, v);
      }
    } else if (alive() && decision.reason && decision.action!=='wait_jobs') {
      run._incompleteReason ||= decision.reason;
      decision.content=addInteractionHint(decision.content, v);
      if (map?.ok!==false) notify(decision.content);
    }
    finalResult=decision;
    return decision;
  }
  /** 工具可能在等待记账时被取消，只有最终重新核对代次后才准执行。 */
  async function execute(run,call,targets,perform) {
    ledger.harvest(run);
    const ticket=ledger.start();
    const write=isWriting(call), command=isCommand(call);
    // 记日记与证据作废是两个判定：提交、推送、PR 操作、退出工作树都要留痕，但不改被验证的
    // 内容。它们的回执不带 mutated，沿用“没说没改就是改了”的推定会让刚通过的检查作废。
    const content=write && !keepsEvidence(call);
    const stepId=String(ticket.order);
    lastTrackedStepId=stepId;
    const effect = write || command || call.type==='workflow';
    const tracked=journal && effect;
    active.add(ticket);
    let sent=false, attempted=false, mutated=false, workspaceMutated=false, result, ok=false, check;
    try {
      // 阻塞保护不依赖日记是否可用：没有日记记录时，丢失回执同样会锁住后续写入。
      if (effect && blocked) throw new Error(blocked);
      if (tracked) {
        try {
          const h=await openOnce();
          if (!alive()) throw new Error('CANCELLED');
          await journal.intent(h,{stepId,type:call.type,targets,effect:write?'write':'command'});
          sent=true;
        } catch (error) {
          reportStoreFailure(error);
          throw error;
        }
      }
      if ((content || command || call.type==='workflow') && probeArtifact) {
        verificationEpoch++;
        if (!baseline) await beginArtifact();
        else if (!artifactToken) await baseline;
      }
      if (!alive()) throw new Error('CANCELLED');
      attempted=true;
      try { result=await perform(); }
      catch (error) {
        if (write||command) { ledger.changed(); revoke('RESULT_UNKNOWN'); }
        throw error;
      }
      attempted=result?.failure?.attempted!==false && result?.attempted!==false;
      // Rust 在 receipt 时就会清掉未决步骤，等到 finish 才标未知已来不及。
      // 后台命令有独立退出通知，不能把正常的 running 回执当作失联。
      // 终端启动等待（not_started）命令已写入仍存活的 PTY，只等回显：既不是失联，
      // 也不能算完成或有效验证证据；shell_exited 与真正的 incomplete 仍是失联。
      const background = command && result?.running===true;
      const starting = command && isTermtaskStarting(result);
      if (attempted && effect && !background && isExecutionUnknown(result)) {
        mutated=result?.mutated===true || Number(result?.changedFiles)>0;
        workspaceMutated=mutated;
        ledger.changed();
        revoke('RESULT_UNKNOWN');
        return {result:{...result,ok:false,failure:{attempted,code:'RESULT_UNKNOWN'}},attempted,mutated,ok:false};
      }
      if (starting) {
        ledger.pendingStart();
        result={...result,ok:false};
      }
      ok=attempted && succeeded(call,result)===true && !result?.failure && result?.ok!==false;
      const recheckRequired=attempted && result?.recheckRequired === true;
      mutated=attempted && (result?.mutated===true || Number(result?.changedFiles)>0 || (ok && content && result?.mutated!==false) || recheckRequired);
      check=inspectReceipt(call,result,root,run?._devServer);
      if (check?.reason) {
        ok=false;
        if (result && !result.failure && !result.running) result={...result,ok:false,failure:{attempted,code:check.reason},
          content:`${result.content || ''}\n[${check.reason}] 当前检查未通过或缺少有效证据。`};
      }
      // 实测 `bash product/recon/run_offline.sh` 会生成 __pycache__ 等副产物，执行器据此回报
      // mutated；旧逻辑先让 record() 把 rev 加一再把证据记在旧 rev 上，刚跑绿的检查立刻判
      // CHECK_STALE，连续多遍自动重跑直到 RETRY_LIMIT。通过的有效检查（非回退重验）若运行
      // 期间没有被其他写入推进 rev，自身副产物不作废本次证据；失败/不可用与并发写入仍按
      // 变更处理。mutated 同时传给日记回执，必须与账本修订同口径，否则重启后 Rust
      // change_rev 比证据 rev 大 1 又会判 CHECK_STALE。
      if (ok && check && check.key && !check.reason && !recheckRequired && ledger.rev() === ticket.rev) {
        mutated=false;
      }
      const docOnly=mutated && isDocOnlyWrite(call, targets);
      // 实际写入（日记/摘要/回执 mutated）与工作区受验证内容变更（change_rev/验证义务）分开：
      // 只有解析后的目标全部证明在工作区外时才不推进修订；命令、未知目标、解析失败一律严格。
      workspaceMutated=mutated && (recheckRequired || await workspaceMutationFor(call,mutated,{roots:workspaceRoots(),resolveTargets}));
      if (workspaceMutated && callRequiresInteraction(call, targets)) ledger.requireInteraction();
      if (ok && !check?.reason && (check?.kind==='preview' || ((result?.actualUrl || result?.browserUrl) && run?._devServer?.url))) {
        ledger.clearPageIssue();
      }
      if (alive()) {
        if (recheckRequired) disableArtifact=true;
        ledger.record(ticket,check,workspaceMutated,recheckRequired,{docOnly});
        if (check && !check.reason) lastUnrecognizedCmd=null;
        else if (command && !check && call.type!=='git') {
          const cmdText=String(call.command || call.cmd || (call.type==='devpreview' ? `preview(${call.action||'start'})` : call.type)).trim().slice(0,120);
          if (cmdText) lastUnrecognizedCmd={rev:ledger.rev(),command:cmdText};
        }
      }
      return {result,attempted,mutated,ok};
    } finally {
      try {
        const v=verdict(run);
        // 执行器断联比缺少测试更紧急，否则重开后会把结果未知的写入当成可重试。
        if (sent) await journal.receipt(handle,{stepId,attempted,mutated,workspaceMutated,ok,...v,reason:blocked||check?.reason||v.reason});
        if (sent && handle && !cancelled && blocked!=='RESULT_UNKNOWN' && (mutated||check)) {
          await syncLedgerNow();
        }
      } catch (error) {
        reportStoreFailure(error);
        // 已有阻塞时，日记状态机冲突不得把 RESULT_UNKNOWN 结果变成新的错误，
        // 也不得覆盖阻塞原因；真正的存储故障或无阻塞的冲突仍向上抛出。
        if (!(blocked && isStateConflict(error))) throw error;
      }
      finally { active.delete(ticket); }
    }
  }
  async function finish(error) {
    await pendingSync;
    if (baseline) await baseline;
    if (artifactToken) { await probe('release'); artifactToken=null; }
    if (!handle || cancelled || blocked==='RESULT_UNKNOWN') return;
    const reason=blocked || finalResult?.reason || (lastRun?._incompleteReason?'INCOMPLETE':null);
    const outcome=error?'failed':!alive()?'cancelled':reason?'incomplete':finalResult?.outcome||'incomplete';
    await syncLedgerNow({ workState: outcome==='success' ? 'completed' : 'in_progress', settled: true, force: true });
    await journal.finish(handle,{outcome,reason});
    handle=null;
  }
  // 新旧执行权不在轮间切换。独立入口必须由宿主传入可信的授权和执行适配器。
  let started = false;
  /** 每轮只请求一次模型，授权失败或回执未知时停止。调用方仍负责日记收尾。 */
  async function drive(run, {model, authorize, perform, maxRounds, messages=[{role:'user',content:prompt}]}) {
    if (started || run !== lastRun || run.session !== session || active.size) throw new Error('RUN_CONFLICT');
    if (!Number.isSafeInteger(maxRounds) || maxRounds < 1 || ![model,authorize,perform].every(f=>typeof f==='function')) {
      throw new Error('INVALID_DRIVER');
    }
    started = true;
    if (journal) await openOnce();
    const history = [...messages], seen = new Set(), signal = controller.signal;
    // 插话只在独立轮次里由这里取走。取不到时用户点“插入”的消息会停在队列里，
    // 界面已把它从排队条移除，于是既没发出也没提示（实测第二次模型调用为 0）。
    const take = async () => typeof steering === 'function' ? (await steering(run)) ?? [] : [];
    const inject = items => {
      if (!items?.length) return;
      for (const item of items) history.push({role:'user', content:item.content});
      steer(items);
    };
    for (let index=0; index<maxRounds; index++) {
      if (!alive() || blocked || denied(run) || pending(run)) return beforeStop(run);
      inject(await take());
      if (!alive()) return beforeStop(run);
      // 每轮模型请求必须有自己的编号：同一轮的第二、三次调用复用同一编号，
      // 取消会打到已经结束的请求上，页面记录里两轮还会被当成同一次（实测 id 相同）。
      if (run.config) {
        const id = index === 0 && run.config.requestId ? run.config.requestId : 'req_' + globalThis.crypto.randomUUID();
        run.config.requestId = id;
        try { run.session._reqId = id; } catch {}
      }
      let round;
      try {
        // 第三个参数是本轮请求配置（requestId / ideSessionId 等）。独立适配器据此取消和绑定会话，
        // 没有它就只能自己另造一份，插话时取消编号对不上。
        const events = await model([...history], signal, run.config);
        if (!alive()) return beforeStop(run);
        round = await readRound(events, signal);
      } catch (error) {
        // 停止可能使请求直接拒绝，也可能让迭代器在终止帧前断开。
        if (!alive()) return beforeStop(run);
        throw error;
      }
      if (!alive() || !round) return beforeStop(run);
      const {content,calls} = round;
      if (!calls.length) {
        if (alive() && !blocked && !denied(run) && !pending(run)) {
          const steered = await take();
          if (!alive()) return beforeStop(run);
          if (steered.length) {
            if (content) publish?.(content, session);
            history.push({role:'assistant',content});
            inject(steered);
            continue;
          }
        }
        const decision = await beforeStop(run);
        if (decision.action !== 'continue') {
          // 末轮模型返回后才到的插话没有下一轮可并入。再开一轮处理它，
          // 否则这一轮就是最后一次模型调用，消息会被静默丢掉。
          const late = await take();
          if (!alive()) return beforeStop(run);
          if (late.length) {
            // 这一轮已经给出完整答复，但插话要求接着处理。答复必须当场显示，
            // 否则用户只看到插话后的第二段，中间那段被静默吞掉。
            if (content) publish?.(content, session);
            history.push({role:'assistant',content});
            inject(late);
            continue;
          }
          return {...decision, text:content};
        }
        history.push({role:'assistant',content},{role:'user',content:decision.content});
        continue;
      }
      const batch = calls.map(({id,name,args})=>{
        if (seen.has(id)) throw new Error('TOOL_CALL_REPLAY');
        seen.add(id);
        const call = Object.freeze({...JSON.parse(args),type:name});
        return {id,call,wire:{id,type:'function',function:{name,arguments:args}}};
      });
      history.push({role:'assistant',content,tool_calls:batch.map(item=>item.wire)});
      for (let first=0; first<batch.length;) {
        // 仅合并相邻的读取，授权按序进行。写与命令必须等此前的读取全部结束。
        let end = first + 1;
        if (batch[first].call.type === 'read_file') {
          while (batch[end]?.call.type === 'read_file') end++;
        }
        const group = batch.slice(first,end);
        for (const {call} of group) {
          if (!alive() || blocked || denied(run)) return beforeStop(run);
          const allowed = await authorize(call,signal);
          if (!alive()) return beforeStop(run);
          if (allowed !== true) { run._userDenied=true; return beforeStop(run); }
        }
        // 单项异常不能让其他读取与本轮收尾并行。按原始位置回填，不能按完成时间配对。
        const replies = await Promise.allSettled(group.map(async ({call})=>{
          if (dispatch) return dispatch(run,call,()=>perform(call,signal));
          const targets = typeof call.path === 'string' && !/^(?:\/|[A-Za-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(call.path) ? [call.path] : [];
          return execute(run,call,targets,()=>perform(call,signal));
        }));
        if (!alive()) return beforeStop(run);
        for (const [i,reply] of replies.entries()) {
          if (reply.status === 'rejected') throw reply.reason;
          const {result,ok} = reply.value;
          if (blocked==='RESULT_UNKNOWN' || result?.cancelled || isExecutionUnknown(result)) {
            return finalResult={action:'reconcile',outcome:'incomplete',reason:'RESULT_UNKNOWN'};
          }
          history.push({role:'tool',tool_call_id:group[i].id,content:String(result.content ?? result.stdout ?? '')});
          // 启动等待中的终端不是失败：把等待回显的说明交回模型继续本轮，但不得完成。
          if (!ok && !isTermtaskStarting(result)) return finalResult={action:'finish',outcome:'incomplete',reason:result.failure?.code || 'TOOL_FAILED'};
        }
        first = end;
      }
    }
    return finalResult={action:'finish',outcome:'incomplete',reason:'ROUND_LIMIT'};
  }
  return {
    open: () => openOnce(),
    drive, execute, preview, acceptance, beforeStop, checkArtifact, canCheckStop, bind, steer, cancel, finish, reconcileStep, verdict,
    snapshot: () => ledger.snapshot(),
    recovered: () => lastRecovery,
    signal: controller.signal
  };
}

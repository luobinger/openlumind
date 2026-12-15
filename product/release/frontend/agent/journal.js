/** 按句柄串行提交，工具执行本身不持有队列。取消期间允许收回已经发出的回执。 */
export function createJournal(invoke) {
  const handles = new WeakMap();
  const snapshots = new WeakMap();
  const recoveries = new WeakMap();
  const isProtocolMismatch = err => {
    const msg = String(err?.message || err || '');
    return msg === 'PROTOCOL_MISMATCH' || /\bPROTOCOL_MISMATCH\b/.test(msg);
  };
  const toWireGoalRev = g => (Number.isSafeInteger(g) && g >= 0 ? g + 1 : 1);
  const fromWireGoalRev = g => (Number.isSafeInteger(g) && g >= 1 ? g - 1 : 0);
  const toWireLedger = snap => {
    if (!snap || typeof snap !== 'object') return snap;
    return {
      ...snap,
      ...(snap.goalRev !== undefined ? { goalRev: toWireGoalRev(snap.goalRev) } : {}),
      ...(Array.isArray(snap.checks) ? {
        checks: snap.checks.map(c => c && typeof c === 'object' ? { ...c, goalRev: toWireGoalRev(c.goalRev) } : c)
      } : {}),
      ...(Array.isArray(snap.evidence) ? {
        evidence: snap.evidence.map(e => e && typeof e === 'object' ? { ...e, goalRev: toWireGoalRev(e.goalRev) } : e)
      } : {})
    };
  };
  const fromWireLedger = ledger => {
    if (!ledger || typeof ledger !== 'object') return ledger;
    return {
      ...ledger,
      ...(ledger.goalRev !== undefined ? { goalRev: fromWireGoalRev(ledger.goalRev) } : {}),
      ...(Array.isArray(ledger.checks) ? {
        checks: ledger.checks.map(c => c && typeof c === 'object' && c.goalRev !== undefined ? { ...c, goalRev: fromWireGoalRev(c.goalRev) } : c)
      } : {}),
      ...(Array.isArray(ledger.evidence) ? {
        evidence: ledger.evidence.map(e => e && typeof e === 'object' && e.goalRev !== undefined ? { ...e, goalRev: fromWireGoalRev(e.goalRev) } : e)
      } : {})
    };
  };
  const fromWireReply = v => {
    if (!v || typeof v !== 'object') return v;
    if (v.goalRev !== undefined) v.goalRev = fromWireGoalRev(v.goalRev);
    if (v.ledger !== undefined) v.ledger = fromWireLedger(v.ledger);
    return v;
  };
  const call = async request => {
    const result = await invoke('agent_journal', { request });
    // 兼容层对不存在的 IPC 会返回 {}，不能把它当成已落盘的许可。
    if (typeof result?.pending !== 'boolean') throw new Error('STORE_UNAVAILABLE');
    return result;
  };
  async function begin({sessionId, root, origin = 'interactive'}) {
    const scope = {sessionId, root};
    // 新会话的首次转录可能还在批量保存。只等它落盘，不从残缺的元数据重建。
    for (const delay of [0, 80, 200, 500, 1000]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      try {
        const h = fromWireReply(await call({...scope, op:'begin', origin}));
        if (!h.runId || !Number.isSafeInteger(h.seq) || !Number.isSafeInteger(h.generation)) throw new Error('STORE_UNAVAILABLE');
        handles.set(h, {scope, queue:Promise.resolve(), stopped:false, syncDisabled:false});
        return h;
      } catch (err) {
        if (String(err?.message || err) !== 'SESSION_NOT_SAVED') throw err;
      }
    }
    throw new Error('SESSION_NOT_SAVED');
  }
  async function submit(h, op, data = {}) {
    const ctx = handles.get(h);
    if (!ctx) throw new Error('STALE_GENERATION');
    if (op === 'cancel') ctx.stopped = true;
    const result = ctx.queue.then(async () => {
      if (ctx.stopped && op === 'intent') throw new Error('CANCEL_PENDING');
      const v = await call({...ctx.scope, op, data, runId:h.runId, generation:h.generation, expectedSeq:h.seq});
      if (!Number.isSafeInteger(v.seq) || v.seq < h.seq || (!v.duplicate && v.seq !== h.seq + 1)) throw new Error('STALE_GENERATION');
      Object.assign(h, v);
      if (op === 'intent' && v.duplicate) throw new Error('STEP_ALREADY_RECORDED');
      return v;
    });
    ctx.queue = result.catch(() => { if (op === 'receipt') ctx.stopped = true; });
    return result;
  }
  /** 串行同步验收账本投影（不递增 seq）；旧宿主返回 PROTOCOL_MISMATCH 时安全降级。 */
  async function syncLedger(h, snapshot) {
    const ctx = handles.get(h);
    if (!ctx) throw new Error('STALE_GENERATION');
    const result = ctx.queue.then(async () => {
      if (ctx.syncDisabled) {
        return { pending: !!h.pending, runId: h.runId, generation: h.generation, seq: h.seq, degraded: true };
      }
      let v;
      try {
        v = fromWireReply(await call({
          ...ctx.scope,
          op: 'sync_ledger',
          runId: h.runId,
          generation: h.generation,
          expectedSeq: h.seq,
          data: toWireLedger(snapshot)
        }));
      } catch (err) {
        if (isProtocolMismatch(err)) {
          ctx.syncDisabled = true;
          return { pending: !!h.pending, runId: h.runId, generation: h.generation, seq: h.seq, degraded: true };
        }
        throw err;
      }
      if (!Number.isSafeInteger(v.seq) || v.seq !== h.seq) throw new Error('STALE_GENERATION');
      h.pending = v.pending;
      if (v.changeRev !== undefined) h.changeRev = v.changeRev;
      if (v.goalRev !== undefined) h.goalRev = v.goalRev;
      return v;
    });
    ctx.queue = result.catch(() => {});
    return result;
  }
  /** 提交未决步骤核查决定，仅在确定生效/未生效后允许恢复运行。 */
  async function reconcileStep(target, { stepId, resolution, mutated, reason } = {}) {
    if (!['verified_applied', 'not_applied', 'needs_user'].includes(resolution)) {
      throw new Error('PROTOCOL_MISMATCH');
    }
    const resolvedMutated = typeof mutated === 'boolean' ? mutated : resolution === 'verified_applied';
    const ctx = handles.get(target);
    if (ctx) {
      if (stepId == null || String(stepId).trim() === '') throw new Error('PROTOCOL_MISMATCH');
      const payload = { stepId: String(stepId), resolution, mutated: resolvedMutated, reason: reason ?? null };
      const result = ctx.queue.then(async () => {
        const v = fromWireReply(await call({
          ...ctx.scope,
          op: 'reconcile_step',
          runId: target.runId,
          generation: target.generation,
          ...(Number.isSafeInteger(target.seq) ? { expectedSeq: target.seq } : {}),
          data: payload
        }));
        if (Number.isSafeInteger(v.seq)) {
          if (v.seq < target.seq) throw new Error('STALE_GENERATION');
          target.seq = v.seq;
        }
        target.pending = v.pending;
        if (v.changeRev !== undefined) target.changeRev = v.changeRev;
        if (v.goalRev !== undefined) target.goalRev = v.goalRev;
        if (v.state !== undefined) target.state = v.state;
        return v;
      });
      ctx.queue = result.catch(() => {});
      return result;
    }
    const ref = recoveries.get(target) || (
      target && target.sessionId && target.root && target.runId && Number.isSafeInteger(target.generation)
        ? target
        : null
    );
    if (!ref) throw new Error('STALE_GENERATION');
    const rawStep = stepId ?? ref.stepId;
    if (rawStep == null || String(rawStep).trim() === '') throw new Error('PROTOCOL_MISMATCH');
    const v = fromWireReply(await call({
      sessionId: ref.sessionId,
      root: ref.root,
      op: 'reconcile_step',
      runId: ref.runId,
      generation: ref.generation,
      ...(Number.isSafeInteger(ref.expectedSeq) ? { expectedSeq: ref.expectedSeq } : {}),
      data: {
        stepId: String(rawStep),
        resolution,
        mutated: resolvedMutated,
        reason: reason ?? null
      }
    }));
    if (Number.isSafeInteger(v.seq)) {
      ref.expectedSeq = v.seq;
      const snapRef = snapshots.get(target);
      if (snapRef) snapRef.expectedSeq = v.seq;
    }
    if (!v.pending) {
      snapshots.delete(target);
      recoveries.delete(target);
    }
    return v;
  }
  return {
    begin,
    intent: (h,{stepId,type,targets,effect}) => submit(h,'intent',{stepId:String(stepId),type,targets,effect}),
    receipt: (h,{stepId,attempted,mutated,workspaceMutated,ok,reason,verification,changeRev}) => submit(h,'receipt',{stepId:String(stepId),attempted,mutated,...(typeof workspaceMutated==='boolean'?{workspaceMutated}:{}),ok,reason,verification,changeRev}),
    finish: (h,{outcome,reason}) => submit(h,'finish',{outcome,reason}),
    cancel: h => submit(h,'cancel'),
    syncLedger,
    reconcileStep,
    async recover({sessionId,root}) {
      const v = fromWireReply(await call({op:'recover',sessionId,root}));
      if (v.pending && v.canAbandon) snapshots.set(v,{sessionId,root,runId:v.runId,generation:v.generation,expectedSeq:v.seq});
      if (v.runId && Number.isSafeInteger(v.generation)) {
        recoveries.set(v,{
          sessionId,
          root,
          runId:v.runId,
          generation:v.generation,
          expectedSeq:v.seq,
          stepId:v.stepId ?? v.pendingStepId ?? v.pendingSteps?.[0]?.stepId ?? null
        });
      }
      return v;
    },
    async abandon({sessionId,root}, recovered, options) {
      const ref = snapshots.get(recovered);
      if (!ref || ref.sessionId !== sessionId || ref.root !== root || options?.confirmed !== true) throw new Error('USER_CONFIRMATION_REQUIRED');
      snapshots.delete(recovered);
      return call({...ref,op:'abandon',confirmed:true});
    }
  };
}

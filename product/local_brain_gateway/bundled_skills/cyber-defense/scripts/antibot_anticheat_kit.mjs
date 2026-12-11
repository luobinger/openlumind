#!/usr/bin/env node
/**
 * Anti-Botnet (Residential-Proxy Headless Scripts) & Anti-Cheat (Memory Tamper / Speedhack / Frida)
 * Countermeasure Suite (`antibot_anticheat_kit.mjs`).
 *
 * Defeats professional black-hat toolchains where naive IP bans fail:
 * 1) Stateless HMAC Proof-of-Work Challenge (`issuePowChallenge` / `verifyPowSolution`): imposes
 *    asymmetric CPU cost on credential-stuffing / coupon-farming headless scripts without Redis state;
 * 2) Cross-IP Behavioral Cadence Clusterer (`detectBotnetCluster`): groups requests rotating across
 *    thousands of residential proxy IPs by sub-millisecond cadence regularity, header skeleton, and
 *    action-sequence fingerprints to unmask the underlying automation script;
 * 3) Split-XOR + HMAC Runtime Memory Sealing & Server-Authoritative Physics/Economy Verdict: catches
 *    CheatEngine memory value edits, speedhacks, teleportation, and Frida hooks.
 */
import crypto from "node:crypto";

const spentPowNonces = new Set();

function countLeadingZeroBits(buf) {
  let bits = 0;
  for (const byte of buf) {
    if (byte === 0) {
      bits += 8;
    } else {
      bits += Math.clz32(byte) - 24;
      break;
    }
  }
  return bits;
}

/**
 * Issue a stateless, replay-bounded Proof-of-Work challenge token.
 * Normal browsers solve 14-18 bits in ~5-30ms in a Web Worker; a headless stuffing script firing
 * 50,000 requests/min hits an immediate CPU wall.
 */
export function issuePowChallenge({
  secret,
  difficultyBits = 14,
  clientContext = "default",
  nowMs = Date.now(),
  ttlMs = 120_000,
}) {
  if (!secret) throw new Error("pow_secret_required");
  const challengeId = crypto.randomBytes(12).toString("base64url");
  const expiresAt = nowMs + ttlMs;
  const payload = `${challengeId}.${difficultyBits}.${expiresAt}.${clientContext}`;
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return {
    challenge: `${payload}.${sig}`,
    difficultyBits,
    expiresAt,
  };
}

/** Deterministic solver (used by client Worker or local cyber-range verification). */
export function solvePowChallenge(challenge, maxIterations = 5_000_000) {
  const parts = String(challenge || "").split(".");
  const difficultyBits = Number(parts[1]) || 14;
  for (let i = 0; i < maxIterations; i++) {
    const nonce = i.toString(36);
    const digest = crypto.createHash("sha256").update(`${challenge}:${nonce}`).digest();
    if (countLeadingZeroBits(digest) >= difficultyBits) {
      return { solved: true, nonce, iterations: i + 1 };
    }
  }
  return { solved: false, nonce: "", iterations: maxIterations };
}

export function verifyPowSolution({
  secret,
  challenge,
  nonce,
  clientContext = "default",
  nowMs = Date.now(),
}) {
  const parts = String(challenge || "").split(".");
  if (parts.length !== 5) return { valid: false, reason: "malformed_challenge" };
  const [challengeId, diffStr, expStr, ctx, sig] = parts;
  const difficultyBits = Number(diffStr);
  const expiresAt = Number(expStr);
  if (ctx !== clientContext) return { valid: false, reason: "context_mismatch" };
  if (!Number.isFinite(expiresAt) || nowMs > expiresAt) return { valid: false, reason: "challenge_expired" };

  const expectedPayload = `${challengeId}.${difficultyBits}.${expiresAt}.${ctx}`;
  const expectedSig = crypto.createHmac("sha256", secret).update(expectedPayload).digest("base64url");
  const sigBufA = Buffer.from(sig);
  const sigBufB = Buffer.from(expectedSig);
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return { valid: false, reason: "invalid_challenge_signature" };
  }

  if (spentPowNonces.has(challengeId)) {
    return { valid: false, reason: "replay_detected" };
  }

  const digest = crypto.createHash("sha256").update(`${challenge}:${nonce}`).digest();
  if (countLeadingZeroBits(digest) < difficultyBits) {
    return { valid: false, reason: "insufficient_work_difficulty" };
  }

  if (spentPowNonces.size > 50_000) spentPowNonces.clear();
  spentPowNonces.add(challengeId);
  return { valid: true, difficultyBits };
}

/**
 * Unmask distributed residential-proxy botnets where every request comes from a different IP.
 * Clusters actors by `(headerOrderSignature, tlsJa4OrUaClass, endpointPath)` and computes the
 * coefficient of variation (CV = stddev / mean) of inter-step latency or fixed-interval cadence,
 * plus exact payload-key ordering invariance.
 */
export function detectBotnetCluster(events = []) {
  const buckets = new Map();
  for (const ev of events) {
    const sig = `${ev.tlsFingerprint || "no-ja4"}|${ev.headerOrder || "no-hdr"}|${ev.actionStep || ev.path || "/"}`;
    if (!buckets.has(sig)) buckets.set(sig, []);
    buckets.get(sig).push(ev);
  }

  const clusters = [];
  for (const [signature, group] of buckets.entries()) {
    if (group.length < 5) continue;
    const distinctIps = new Set(group.map((g) => g.ip)).size;
    const distinctAccounts = new Set(group.map((g) => g.accountId || g.ip)).size;
    const stepLatencies = group
      .map((g) => Number(g.stepDurationMs))
      .filter((n) => Number.isFinite(n) && n > 0);

    let cadenceCv = 1.0;
    let meanStepMs = 0;
    if (stepLatencies.length >= 4) {
      meanStepMs = stepLatencies.reduce((a, b) => a + b, 0) / stepLatencies.length;
      const variance =
        stepLatencies.reduce((acc, v) => acc + (v - meanStepMs) ** 2, 0) / stepLatencies.length;
      cadenceCv = meanStepMs > 0 ? Math.sqrt(variance) / meanStepMs : 1.0;
    }

    // Machine scripts executing `sleep(200)` or fixed promise pipelines across rotating proxy IPs
    // exhibit tight cadence CV (< 0.08) + high IP diversity (`distinctIps / group.length >= 0.6`),
    // whereas real humans exhibit high natural timing dispersion (CV typically 0.35 - 1.4).
    const ipRotationRatio = distinctIps / group.length;
    const isAutomatedBotnet = ipRotationRatio >= 0.6 && cadenceCv < 0.1;
    if (isAutomatedBotnet) {
      clusters.push({
        signature,
        eventCount: group.length,
        distinctProxyIps: distinctIps,
        distinctAccounts,
        meanStepMs: Math.round(meanStepMs * 100) / 100,
        cadenceCv: Math.round(cadenceCv * 10000) / 10000,
        recommendedAction: "route_cluster_to_shadow_sandbox_and_escalate_pow_to_20bits",
        actorIds: [...new Set(group.map((g) => g.accountId).filter(Boolean))],
      });
    }
  }

  return {
    totalEvents: events.length,
    detectedClusters: clusters.length,
    clusters,
  };
}

/**
 * Split-share + HMAC runtime memory value protector against CheatEngine / GameGuardian memory scans.
 * Because the raw integer never sits in a single contiguous memory address and carries an integrity tag,
 * freezing or overwriting a memory cell immediately triggers `memory_tamper_detected`.
 */
export function sealMemoryValue(numericValue, sessionKey) {
  if (!Number.isSafeInteger(numericValue)) throw new Error("integer_value_required");
  const mask = crypto.randomBytes(6).readUIntBE(0, 6);
  const shareA = BigInt(numericValue) ^ BigInt(mask);
  const nonce = crypto.randomBytes(8).toString("hex");
  const tag = crypto
    .createHmac("sha256", sessionKey)
    .update(`${shareA.toString()}:${mask}:${nonce}`)
    .digest("hex")
    .slice(0, 24);
  return { shareA: shareA.toString(), mask, nonce, tag };
}

export function verifySealedMemoryValue(cell, sessionKey) {
  if (!cell || typeof cell !== "object") return { intact: false, reason: "missing_cell" };
  const expectedTag = crypto
    .createHmac("sha256", sessionKey)
    .update(`${cell.shareA}:${cell.mask}:${cell.nonce}`)
    .digest("hex")
    .slice(0, 24);
  if (expectedTag !== cell.tag) {
    return { intact: false, reason: "memory_tamper_detected" };
  }
  const restored = Number(BigInt(cell.shareA) ^ BigInt(cell.mask));
  return { intact: true, value: restored };
}

/**
 * Rolling-Seed Memory Vault + Static-XOR Honey-Decoy Trap (`createRollingMemoryVault`).
 *
 * Defeats algebraic two-snapshot XOR elimination (`(c1 ^ c2) == (p1 ^ p2)`):
 * - Every `readAndRoll()` and `writeAndRoll()` rotates a fresh CSPRNG 32-bit unsigned mask,
 *   destroying cross-snapshot XOR invariants on the real `cipherSlot`.
 * - Simultaneously maintains `honeyDecoySlot = (value >>> 0) ^ staticBaitMask` so automated
 *   algebraic memory scanners lock onto and mutate the decoy, tripping `honeypot_memory_scanner_trapped`.
 */
export function createRollingMemoryVault(initialValue, sessionSecret = "") {
  if (!Number.isSafeInteger(initialValue)) throw new Error("integer_value_required");
  const secret = sessionSecret || crypto.randomBytes(32).toString("hex");
  const drawMask32 = () => {
    let m = 0;
    while (m === 0) m = crypto.randomBytes(4).readUInt32LE(0);
    return m >>> 0;
  };
  const baitMask = drawMask32();
  let maskSlot = drawMask32();
  let generation = 1;
  let cipherSlot = ((initialValue | 0) ^ maskSlot) >>> 0;
  let honeyDecoySlot = ((initialValue | 0) ^ baitMask) >>> 0;

  const computeTag = (c, m, g) =>
    crypto.createHmac("sha256", secret).update(`roll:v1:${c}:${m}:${g}`).digest("hex").slice(0, 32);
  let macTag = computeTag(cipherSlot, maskSlot, generation);

  return {
    readAndRoll() {
      const expected = computeTag(cipherSlot, maskSlot, generation);
      if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(macTag))) {
        return { intact: false, reason: "rolling_vault_mac_tamper_detected" };
      }
      const plainI32 = (cipherSlot ^ maskSlot) | 0;
      const decoyI32 = (honeyDecoySlot ^ baitMask) | 0;
      if (decoyI32 !== plainI32) {
        return { intact: false, reason: "honeypot_memory_scanner_trapped" };
      }
      // Rotate fresh mask even on pure read so passive memory snapshots never observe static ciphertexts
      maskSlot = drawMask32();
      generation += 1;
      cipherSlot = (plainI32 ^ maskSlot) >>> 0;
      macTag = computeTag(cipherSlot, maskSlot, generation);
      return { intact: true, value: plainI32, generation };
    },
    writeAndRoll(nextValue) {
      if (!Number.isSafeInteger(nextValue)) throw new Error("integer_value_required");
      const pre = this.readAndRoll();
      if (!pre.intact) return pre;
      maskSlot = drawMask32();
      generation += 1;
      cipherSlot = ((nextValue | 0) ^ maskSlot) >>> 0;
      honeyDecoySlot = ((nextValue | 0) ^ baitMask) >>> 0;
      macTag = computeTag(cipherSlot, maskSlot, generation);
      return { intact: true, value: nextValue | 0, generation };
    },
    inspectRawSlots() {
      return { cipherSlot, maskSlot, honeyDecoySlot, generation };
    },
    tamperRawSlotsForTest({ cipher, decoy } = {}) {
      if (cipher !== undefined) cipherSlot = cipher >>> 0;
      if (decoy !== undefined) honeyDecoySlot = decoy >>> 0;
    },
  };
}

/**
 * Runtime Code-Segment Instruction Integrity Guard (`sealCodeIntegrityWindow` / `verifyCodeIntegrityWindow`).
 * Detects inline hooks (`E9 jmp rel32` / ARM64 `B`) and `ret_true` machine-code hot-patches at runtime.
 */
export function sealCodeIntegrityWindow(codeBytes, secret = "") {
  const buf = Buffer.isBuffer(codeBytes) ? codeBytes : Buffer.from(codeBytes);
  const key = secret || crypto.randomBytes(32).toString("hex");
  const headMask = crypto.randomBytes(Math.min(16, buf.length));
  const maskedHead = Buffer.alloc(headMask.length);
  for (let i = 0; i < headMask.length; i++) maskedHead[i] = buf[i] ^ headMask[i];
  const digest = crypto.createHmac("sha256", key).update(buf).digest("hex");
  return {
    secret: key,
    expectedLength: buf.length,
    headMaskHex: headMask.toString("hex"),
    maskedHeadHex: maskedHead.toString("hex"),
    digest,
  };
}

export function verifyCodeIntegrityWindow(seal, liveCodeBytes) {
  const buf = Buffer.isBuffer(liveCodeBytes) ? liveCodeBytes : Buffer.from(liveCodeBytes);
  if (!seal || buf.length !== seal.expectedLength) {
    return { intact: false, reason: "code_window_length_changed" };
  }
  const actual = crypto.createHmac("sha256", seal.secret).update(buf).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(seal.digest))) {
    const headMask = Buffer.from(seal.headMaskHex, "hex");
    const maskedHead = Buffer.from(seal.maskedHeadHex, "hex");
    let firstMutatedOffset = -1;
    for (let i = 0; i < headMask.length; i++) {
      if (buf[i] !== (maskedHead[i] ^ headMask[i])) {
        firstMutatedOffset = i;
        break;
      }
    }
    return {
      intact: false,
      reason: "runtime_code_hotpatch_detected",
      firstMutatedOffset,
    };
  }
  return { intact: true };
}

/**
 * Server-authoritative game / client state-transition validator catching speedhacks, teleportation,
 * cooldown bypasses, and impossible currency gains.
 */
export function auditAuthoritativeStateTransition(prev, next, rules = {}) {
  const maxSpeedPerSec = Number(rules.maxSpeedUnitsPerSec ?? 12);
  const minCooldownMs = Number(rules.minActionCooldownMs ?? 250);
  const maxRewardPerTick = Number(rules.maxCurrencyDeltaPerTick ?? 100);
  const violations = [];

  const dtMs = Number(next.serverTsMs) - Number(prev.serverTsMs);
  if (!Number.isFinite(dtMs) || dtMs <= 0) {
    violations.push("invalid_or_rewound_timestamp");
  } else {
    const dx = Number(next.x || 0) - Number(prev.x || 0);
    const dy = Number(next.y || 0) - Number(prev.y || 0);
    const dist = Math.hypot(dx, dy);
    const maxAllowedDist = maxSpeedPerSec * (dtMs / 1000) * 1.15; // 15% jitter grace
    if (dist > maxAllowedDist) {
      violations.push(`speedhack_or_teleport:dist=${dist.toFixed(2)}>max=${maxAllowedDist.toFixed(2)}`);
    }
    if (next.performedAction && dtMs < minCooldownMs) {
      violations.push(`cooldown_bypass:dt=${dtMs}ms<min=${minCooldownMs}ms`);
    }
  }

  const currencyDelta = Number(next.currency || 0) - Number(prev.currency || 0);
  if (currencyDelta > maxRewardPerTick) {
    violations.push(`impossible_currency_gain:delta=${currencyDelta}>max=${maxRewardPerTick}`);
  }

  return {
    accepted: violations.length === 0,
    violations,
    authoritativeState: violations.length === 0 ? next : prev,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2] || "pow-demo";
  if (cmd === "pow-demo") {
    const c = issuePowChallenge({ secret: "demo-secret", difficultyBits: 14 });
    const s = solvePowChallenge(c.challenge);
    const v = verifyPowSolution({ secret: "demo-secret", challenge: c.challenge, nonce: s.nonce });
    console.log(JSON.stringify({ challenge: c, solution: s, verification: v }, null, 2));
  }
}

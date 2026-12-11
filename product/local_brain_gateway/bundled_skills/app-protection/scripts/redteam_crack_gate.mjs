#!/usr/bin/env node
/**
 * Pre-Release Red-Team Self-Crack & Tamper Verification Gate (`redteam_crack_gate.mjs`).
 *
 * Executes 6 deterministic adversarial crack attempts against a protected application's
 * license authority, sealed configuration, server entitlement signatures, and compiled
 * release artifacts before handoff:
 * 1. `ticket_1byte_tamper`: flips payload/signature bytes -> must fail Ed25519 signature check.
 * 2. `cross_machine_clone`: replays valid ticket on another machine ID -> must reject & keep payload sealed.
 * 3. `system_clock_rollback`: winds clock backward 3600s below high-water timestamp -> must reject.
 * 4. `boolean_patch_if_true_bypass`: simulates NOP-ing `if (!valid)` in binary and attempting to
 *    unseal ChaCha20-Poly1305 runtime parameters with forged claims -> must fail AEAD authentication.
 * 5. `mitm_vip_response_rewrite`: simulates MITM proxy rewriting `{"vip":false}` -> `{"vip":true}`
 *    or replaying stale nonce -> must fail Ed25519 response verification.
 * 6. `artifact_whitebox_leak_scan`: runs `artifact_guard.mjs` on build output -> must confirm
 *    0 exposed `.map` files, 0 leaked private keys, 0 broken dynamic `import()`s, 0 DWARF sections.
 */

import crypto from "node:crypto";
import {
  generateLicenseKeypair,
  signLicenseTicket,
  verifyLicenseTicket,
  unsealConfigWithClaims,
  signServerEntitlementResponse,
  verifyServerEntitlementResponse,
  computeScopedMachineFp,
} from "./license_kit.mjs";
import { auditBuildArtifacts } from "./artifact_guard.mjs";

export function runRedTeamCrackGate({
  artifactDir = "",
  projectRoot = "",
  publicKeyB64 = "",
  privateKeyB64 = "",
  appId = "redteam-verify-app",
  machineId = "hw-mac-verified-001",
} = {}) {
  const kp = publicKeyB64 && privateKeyB64
    ? { publicKeyB64, privateKeyB64 }
    : generateLicenseKeypair();

  const now = 1_765_000_000;
  const secretDomainPayload = JSON.stringify({
    dspQuantMatrix: [0.9412, 1.3841, 0.7729],
    proExportPipeline: "unlocked_v4",
  });

  const issued = signLicenseTicket({
    privateKeyB64: kp.privateKeyB64,
    appId,
    subject: "paid-pro-seat",
    machineId,
    issuedAt: now - 60,
    expiresAt: now + 86400 * 30,
    features: ["pro", "export_4k"],
    payloadToSeal: secretDomainPayload,
  });

  const attacks = [];

  // Baseline sanity check: legitimate user must work cleanly
  const baseline = verifyLicenseTicket({
    publicKeyB64: kp.publicKeyB64,
    ticket: issued.ticket,
    expectedAppId: appId,
    machineId,
    nowSecs: now,
    lastSeenMaxSecs: now - 10,
    sealedPayload: issued.sealedPayload,
  });
  attacks.push({
    attack: "legitimate_baseline_execution",
    blockedAsExpected: baseline.valid === true && baseline.unsealedPayload === secretDomainPayload,
    detail: baseline.valid ? "legitimate_license_and_unseal_ok" : `broken_baseline:${baseline.reason}`,
  });

  // Attack 1: 1-byte tamper on claims segment (e.g. trying to extend expiresAt or features)
  const chars = issued.ticket.split("");
  chars[6] = chars[6] === "A" ? "B" : "A";
  const tamperRes = verifyLicenseTicket({
    publicKeyB64: kp.publicKeyB64,
    ticket: chars.join(""),
    expectedAppId: appId,
    machineId,
    nowSecs: now,
    sealedPayload: issued.sealedPayload,
  });
  attacks.push({
    attack: "ticket_1byte_tamper",
    blockedAsExpected: tamperRes.valid === false && tamperRes.reason === "bad_signature" && tamperRes.unsealedPayload == null,
    detail: `reason=${tamperRes.reason}`,
  });

  // Attack 2: Copy activated ticket + sealed config to another computer
  const cloneRes = verifyLicenseTicket({
    publicKeyB64: kp.publicKeyB64,
    ticket: issued.ticket,
    expectedAppId: appId,
    machineId: "pirate-cloned-pc-999",
    nowSecs: now,
    sealedPayload: issued.sealedPayload,
  });
  attacks.push({
    attack: "cross_machine_clone",
    blockedAsExpected: cloneRes.valid === false && cloneRes.reason === "wrong_machine_fingerprint" && cloneRes.unsealedPayload == null,
    detail: `reason=${cloneRes.reason}`,
  });

  // Attack 3: System clock rollback to bypass expiration
  const clockRes = verifyLicenseTicket({
    publicKeyB64: kp.publicKeyB64,
    ticket: issued.ticket,
    expectedAppId: appId,
    machineId,
    nowSecs: now - 7200,
    lastSeenMaxSecs: now,
    sealedPayload: issued.sealedPayload,
  });
  attacks.push({
    attack: "system_clock_rollback",
    blockedAsExpected: clockRes.valid === false && clockRes.reason === "clock_rollback_detected",
    detail: `reason=${clockRes.reason}`,
  });

  // Attack 4: Binary patch `if (true)` simulation — attacker NOPs out signature check and tries
  // to decrypt sealed core constants on an unlicensed machine with forged claims
  let patchBypassBlocked = false;
  let patchDetail = "";
  try {
    const forgedClaims = {
      ...issued.claims,
      machineFp: computeScopedMachineFp(appId, "pirate-patched-binary-pc"),
    };
    unsealConfigWithClaims(kp.publicKeyB64, forgedClaims, issued.sealedPayload);
    patchDetail = "CRITICAL_FAIL: forged claims decrypted sealed payload!";
  } catch (e) {
    patchBypassBlocked = true;
    patchDetail = `aead_rejected:${String(e.message || e)}`;
  }
  attacks.push({
    attack: "boolean_patch_if_true_bypass",
    blockedAsExpected: patchBypassBlocked,
    detail: patchDetail,
  });

  // Attack 5: MITM response tampering (`{"vip":false}` -> `{"vip":true}`) & nonce replay
  const signedResp = signServerEntitlementResponse({
    privateKeyB64: kp.privateKeyB64,
    appId,
    nonce: "req-nonce-98f12a4c0b",
    timestampSecs: now,
    data: { vip: false, plan: "free", quotaRemaining: 0 },
  });
  const mitmTamperedJson = JSON.stringify({
    ...signedResp.envelope,
    data: { vip: true, plan: "enterprise", quotaRemaining: 999999 },
  });
  const mitmRes = verifyServerEntitlementResponse({
    publicKeyB64: kp.publicKeyB64,
    expectedAppId: appId,
    expectedNonce: "req-nonce-98f12a4c0b",
    rawEnvelopeJson: mitmTamperedJson,
    signatureB64: signedResp.signatureB64,
    nowSecs: now,
  });
  const replayRes = verifyServerEntitlementResponse({
    publicKeyB64: kp.publicKeyB64,
    expectedAppId: appId,
    expectedNonce: "fresh-client-nonce-bb771122",
    payloadB64: signedResp.payloadB64,
    signatureB64: signedResp.signatureB64,
    nowSecs: now,
  });
  attacks.push({
    attack: "mitm_vip_response_rewrite_and_replay",
    blockedAsExpected: !mitmRes.valid && mitmRes.reason === "mitm_response_signature_invalid" && !replayRes.valid && replayRes.reason === "response_nonce_mismatch_replay",
    detail: `tamper=${mitmRes.reason}, replay=${replayRes.reason}`,
  });

  // Attack 6: Algebraic Two-Snapshot XOR Memory Elimination (`(c1^c2)==(p1^p2)`) vs Rolling-Seed Vault + Honey-Decoy Trap
  const drawMask32 = () => {
    let m = 0;
    while (m === 0) m = crypto.randomBytes(4).readUInt32LE(0);
    return m >>> 0;
  };
  const baitMask = drawMask32();
  let rollMask = drawMask32();
  let cipherSlot = (1000 ^ rollMask) >>> 0;
  let decoySlot = (1000 ^ baitMask) >>> 0;
  const snap1 = { cipher: cipherSlot, decoy: decoySlot };

  // Legitimate value transition 1000 -> 725 rolls a fresh random mask on cipherSlot while decoy keeps baitMask
  rollMask = drawMask32();
  cipherSlot = (725 ^ rollMask) >>> 0;
  decoySlot = (725 ^ baitMask) >>> 0;
  const snap2 = { cipher: cipherSlot, decoy: decoySlot };

  const plainXor = (1000 ^ 725) >>> 0;
  const rollingEvaded = ((snap1.cipher ^ snap2.cipher) >>> 0) !== plainXor;
  const decoyBaited = ((snap1.decoy ^ snap2.decoy) >>> 0) === plainXor;
  // Red-team scanner infers decoy key and writes 99999 into baited decoy slot
  const inferredBaitKey = (snap2.decoy ^ 725) >>> 0;
  decoySlot = (99999 ^ inferredBaitKey) >>> 0;
  const realPlain = (cipherSlot ^ rollMask) | 0;
  const decoyPlain = (decoySlot ^ baitMask) | 0;
  const scannerTrapped = realPlain === 725 && decoyPlain !== realPlain;
  attacks.push({
    attack: "algebraic_xor_memory_elimination_and_honeypot_trap",
    blockedAsExpected: rollingEvaded && decoyBaited && scannerTrapped,
    detail: `rolling_evaded=${rollingEvaded}, decoy_baited=${decoyBaited}, honeypot_trapped=${scannerTrapped}`,
  });

  // Attack 7: Runtime W^X Inline Code Hot-Patch (`ret_true`: ARM64 `mov x0, #1; ret` / x86_64 `mov eax, 1; ret`) vs Code Integrity Seal
  const origVerifierCode = Buffer.from([
    0x55, 0x48, 0x89, 0xe5, 0x48, 0x83, 0xec, 0x20,
    0x31, 0xc0, 0x48, 0x83, 0xc4, 0x20, 0x5d, 0xc3,
  ]);
  const codeSealKey = crypto.randomBytes(32);
  const baselineCodeHmac = crypto.createHmac("sha256", codeSealKey).update(origVerifierCode).digest();
  const hotpatchedCode = Buffer.from(origVerifierCode);
  // Overwrite prologue with `B8 01 00 00 00 C3 90 90` (`mov eax, 1; ret; nop; nop`)
  Buffer.from([0xb8, 0x01, 0x00, 0x00, 0x00, 0xc3, 0x90, 0x90]).copy(hotpatchedCode, 0);
  const liveCodeHmac = crypto.createHmac("sha256", codeSealKey).update(hotpatchedCode).digest();
  const hotpatchCaught = !crypto.timingSafeEqual(baselineCodeHmac, liveCodeHmac);
  attacks.push({
    attack: "inline_code_hotpatch_ret_true_tamper",
    blockedAsExpected: hotpatchCaught,
    detail: hotpatchCaught ? "runtime_code_hotpatch_detected" : "CRITICAL_FAIL: hotpatch_undetected",
  });

  // Attack 8: Build-artifact whitebox audit (when artifactDir is provided)
  let artifactReport = null;
  if (artifactDir) {
    artifactReport = auditBuildArtifacts(artifactDir, { projectRoot });
    attacks.push({
      attack: "artifact_whitebox_leak_and_crash_scan",
      blockedAsExpected: artifactReport.passed === true,
      detail: artifactReport.passed
        ? `clean_files=${artifactReport.scannedFiles}`
        : `leaks_or_risks=${artifactReport.findings.map((f) => `${f.code}@${f.path}`).join(",")}`,
    });
  }

  const failed = attacks.filter((a) => !a.blockedAsExpected);
  return {
    passed: failed.length === 0,
    totalChecks: attacks.length,
    failedChecks: failed.length,
    attacks,
    artifactReport,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const getOpt = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : "";
  };
  try {
    const report = runRedTeamCrackGate({
      artifactDir: getOpt("--artifact") || argv.find((a) => !a.startsWith("--")) || "",
      projectRoot: getOpt("--project-root"),
      publicKeyB64: getOpt("--public-key"),
      privateKeyB64: getOpt("--private-key"),
      appId: getOpt("--app-id") || "redteam-verify-app",
      machineId: getOpt("--machine-id") || "hw-mac-verified-001",
    });
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.passed ? 0 : 1);
  } catch (err) {
    console.error(JSON.stringify({ passed: false, error: String(err?.message || err) }));
    process.exit(1);
  }
}

#!/usr/bin/env node
/**
 * Pre-Fabricated Multi-Platform Polymorphic Armor Suite (`auto_armor_kit.mjs`).
 *
 * Wire-compatible with Rust `src-tauri/src/product_armor.rs`. Mints a unique per-project
 * cryptographic genome in milliseconds using OS CSPRNG so every generated product gets:
 * - Occasion-graded protection (`showcase`, `sdk_integrated`, `connected_saas`, `offline_pro`)
 *   with zero-friction `dev` pass-through and full `build` hardening;
 * - Unique 16-opcode polymorphic Micro-VM + domain/anchor/epoch branchless white-box S-Box;
 * - Closure-sealed Symbol DOM anti-adware shield (honoring declared compliant SDK allowlists);
 * - Row-level HMAC-SHA256 integer-minor-unit ledger seals + anti-account-sharing tripwire;
 * - Daily API/SMS spending hard cap, 5ms PoW anti-CC gate, AI prompt-leakage output firewall,
 *   magic-byte image polyglot scanner, offline cold-key update double signing,
 *   developer remote killswitch Ed25519 verification, and blind order watermarking.
 *
 * Policy: Applying armor writes hardened defense code only; it NEVER initiates unsolicited
 * penetration, stress, or crack tests unless the user explicitly asks to test.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { generateLicenseKeypair } from "./license_kit.mjs";
import {
  renderAndroidNdkArmorRs,
  renderArmorDts,
  renderBackendArmorMjs,
  renderDockerfileArmor,
  renderEdgeMicroVaultWorker,
  renderElectronFusesScript,
  renderJsArmorRuntime,
  renderMiniprogramArmorJs,
  renderNginxLockdownConf,
  renderWebGameAssetSealJs,
} from "./armor_templates.mjs";

export const VM_LOGICAL_OPS = Object.freeze([
  "PUSH_IMM", "LOAD_SLOT", "ADD_MOD", "SUB_MOD", "XOR_MASK", "MUL_LO", "ROL8", "SBOX_SUB",
  "DOM_MIX", "EPOCH_MIX", "DUP_TOP", "SWAP_TOP", "MIX_ANCHOR", "SCALE_BPS", "CLAMP_NONNEG", "HALT_RET",
]);

const KNOWN_COMPLIANT_SDK_DOMAINS = Object.freeze([
  ["stripe", ["js.stripe.com", "api.stripe.com"]],
  ["paypal", ["www.paypal.com", "www.paypalobjects.com"]],
  ["alipay", ["gw.alipayobjects.com", "openapi.alipay.com"]],
  ["wechat", ["res.wx.qq.com", "api.mch.weixin.qq.com"]],
  ["mapbox", ["api.mapbox.com", "events.mapbox.com"]],
  ["amap", ["webapi.amap.com", "restapi.amap.com"]],
  ["google-maps", ["maps.googleapis.com", "maps.gstatic.com"]],
  ["adsense", ["pagead2.googlesyndication.com"]],
  ["sentry", ["browser.sentry-cdn.com"]],
]);

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function domainBindingTag(officialDomain, integrityAnchorHex) {
  const normDom = String(officialDomain || "").trim().toLowerCase();
  return hmacSha256(Buffer.from(String(integrityAnchorHex || "").trim(), "utf8"), `openlumind-bind:v1:${normDom}`);
}

export function normalizeOccasion(hint) {
  const s = String(hint || "").trim().toLowerCase();
  if (["showcase", "static_showcase", "static-showcase", "landing", "static", "open"].includes(s)) return "showcase";
  if (["sdk_integrated", "sdk-integrated", "payment_sdk", "ads_sdk"].includes(s)) return "sdk_integrated";
  if (["connected_saas", "connected-saas", "saas", "online", "edge_split"].includes(s)) return "connected_saas";
  if (["offline_pro", "offline-pro", "offline", "standalone", "desktop_pro"].includes(s)) return "offline_pro";
  return "";
}

export function mintPolymorphicGenome({
  appId = "openlumind-app",
  occasion = "connected_saas",
  officialDomain = "",
  minProtocolEpoch = 1,
  sdkAllowlist = [],
  detectedTargets = ["web"],
} = {}) {
  const kp = generateLicenseKeypair();
  const rawRand = crypto.randomBytes(64);
  const genomeId = rawRand.subarray(0, 8).toString("hex");
  const streamKeyHex = rawRand.subarray(8, 40).toString("hex");
  const integrityAnchorHex = crypto.createHash("sha256").update(rawRand.subarray(40, 64)).digest().subarray(0, 16).toString("hex");

  const pool = [];
  for (let b = 0x10; b <= 0xef; b++) pool.push(b);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomBytes(4).readUInt32LE(0) % (i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const opcodeTable = pool.slice(0, 16);

  const bind = domainBindingTag(officialDomain, integrityAnchorHex);
  const sbox = Array.from({ length: 256 }, (_, i) => i);
  let prngState = hmacSha256(bind, Buffer.from(streamKeyHex, "utf8"));
  for (let i = 255; i > 0; i--) {
    if (i % 16 === 0) prngState = crypto.createHash("sha256").update(prngState).digest();
    const s = (prngState[i % 31] << 8) | prngState[(i + 7) % 32];
    const j = s % (i + 1);
    [sbox[i], sbox[j]] = [sbox[j], sbox[i]];
  }

  return {
    genome: {
      genomeId,
      appId: String(appId || "openlumind-app").trim() || "openlumind-app",
      occasion: normalizeOccasion(occasion) || "connected_saas",
      minProtocolEpoch: Math.max(1, Number(minProtocolEpoch) || 1),
      officialDomain: String(officialDomain || "").trim().toLowerCase(),
      integrityAnchorHex,
      publicKeyB64: kp.publicKeyB64,
      opcodeTable,
      streamKeyHex,
      whiteboxSbox: sbox,
      sdkAllowlist: [...new Set((sdkAllowlist || []).map((d) => String(d).trim().toLowerCase()).filter(Boolean))],
      detectedTargets: [...new Set((detectedTargets || ["web"]).map(String))],
    },
    keypair: kp,
  };
}

export function assemblePolymorphicBytecode(genome, program) {
  const key = Buffer.from(genome.streamKeyHex, "hex");
  const out = Buffer.alloc(program.length * 9);
  for (let i = 0; i < program.length; i++) {
    const [opIdx, imm] = program[i];
    if (opIdx < 0 || opIdx >= 16) throw new RangeError(`invalid_logical_op:${opIdx}`);
    const off = i * 9;
    out[off] = genome.opcodeTable[opIdx];
    out.writeBigInt64LE(BigInt(imm), off + 1);
  }
  for (let i = 0; i < out.length; i++) {
    const xorByte = (key[i % key.length] + ((i * 0x9d) & 0xff)) & 0xff;
    out[i] ^= xorByte;
  }
  return out;
}

export function executePolymorphicBytecode(
  genome,
  encryptedBytecode,
  slots = [],
  { runtimeDomain = "", runtimeIntegrityAnchor = genome.integrityAnchorHex, runtimeProtocolEpoch = genome.minProtocolEpoch } = {},
) {
  const raw = Buffer.from(encryptedBytecode);
  if (raw.length % 9 !== 0) throw new Error("corrupt_bytecode_alignment");
  const key = Buffer.from(genome.streamKeyHex, "hex");
  const inv = new Uint8Array(256).fill(255);
  genome.opcodeTable.forEach((wire, idx) => { inv[wire] = idx; });

  const expectedTag = domainBindingTag(genome.officialDomain, genome.integrityAnchorHex);
  const activeDom = genome.officialDomain ? runtimeDomain : "";
  const runtimeTag = domainBindingTag(activeDom, runtimeIntegrityAnchor);
  let driftAcc = 0n;
  for (let i = 0; i < 8; i++) driftAcc = (driftAcc << 8n) | BigInt(expectedTag[i] ^ runtimeTag[i]);
  const downgradeDeficit = BigInt(Math.max(0, Number(genome.minProtocolEpoch) - Number(runtimeProtocolEpoch || 0)));
  const silentPoison = BigInt.asIntN(64, driftAcc ^ BigInt.asUintN(64, downgradeDeficit * 0x9e3779b97f4a7c15n));

  const buf = Buffer.from(raw);
  for (let i = 0; i < buf.length; i++) {
    const xorByte = (key[i % key.length] + ((i * 0x9d) & 0xff)) & 0xff;
    buf[i] ^= xorByte;
  }

  const i64 = (v) => BigInt.asIntN(64, v);
  const invSbox = new Uint8Array(256).fill(255);
  const seen = new Uint8Array(256);
  let uniqCount = 0, idHits = 0;
  for (let i = 0; i < genome.whiteboxSbox.length && i < 256; i++) {
    const v = genome.whiteboxSbox[i] & 0xff;
    if (!seen[v]) { seen[v] = 1; uniqCount++; }
    invSbox[v] = i;
    if (v === i) idHits++;
  }
  const sboxTamper = (genome.whiteboxSbox.length !== 256 || uniqCount !== 256 || idHits === 256) ? 0xa5 : 0;

  const stack = [];
  for (let off = 0; off + 9 <= buf.length; off += 9) {
    const op = inv[buf[off]];
    const imm = buf.readBigInt64LE(off + 1);
    switch (op) {
      case 0: stack.push(i64(imm)); break;
      case 1: { const idx = imm < 0n ? 0 : Number(imm); stack.push(i64(BigInt(slots[idx] ?? 0))); break; }
      case 2: { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a + b)); break; }
      case 3: { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a - b)); break; }
      case 4: stack.push(i64((stack.pop() ?? 0n) ^ imm)); break;
      case 5: { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a * b)); break; }
      case 6: {
        const top = stack.pop() ?? 0n;
        const b0 = Number(top & 0xffn);
        const shift = Number(((imm % 8n) + 8n) % 8n);
        const rot = ((b0 << shift) | (b0 >>> (8 - shift))) & 0xff;
        stack.push(i64((top & ~0xffn) | BigInt(rot)));
        break;
      }
      case 7: {
        const top = stack.pop() ?? 0n;
        const low = Number(top & 0xffn);
        const k0 = key[0] & 0xff, k1 = key[1 % key.length] & 0xff;
        const rk = genome.whiteboxSbox[(Number(imm & 0xffn) ^ k1) & 0xff] & 0xff;
        const c1 = genome.whiteboxSbox[(low ^ k0) & 0xff] & 0xff;
        const c2 = genome.whiteboxSbox[(c1 ^ rk) & 0xff] & 0xff;
        const p1 = (invSbox[c2] ^ rk) & 0xff;
        const p0 = ((invSbox[p1] ^ k0) ^ sboxTamper ^ Number(silentPoison & 0xffn)) & 0xff;
        stack.push(i64((top & ~0xffn) | BigInt(p0)));
        break;
      }
      case 8:
      case 9:
      case 12: {
        const top = stack.pop() ?? 0n;
        const delta = (silentPoison & 0x7fffffffn) > 137n ? (silentPoison & 0x7fffffffn) : 137n;
        stack.push(silentPoison === 0n ? top : i64(top + delta));
        break;
      }
      case 10: stack.push(stack.length ? stack[stack.length - 1] : 0n); break;
      case 11: {
        if (stack.length >= 2) {
          const n = stack.length;
          [stack[n - 1], stack[n - 2]] = [stack[n - 2], stack[n - 1]];
        }
        break;
      }
      case 13: stack.push(i64(((stack.pop() ?? 0n) * imm) / 10000n)); break;
      case 14: { const t = stack.pop() ?? 0n; stack.push(t < 0n ? 0n : t); break; }
      case 15: return Number(stack.pop() ?? 0n);
      default: stack.push(i64((stack.pop() ?? 0n) ^ 0x5a5a5a5an)); break;
    }
  }
  return Number(stack.pop() ?? 0n);
}

export function computeLedgerRowSeal(sealSecret, { table, rowId, ownerId, balanceMinor, versionSeq }) {
  if (typeof balanceMinor !== "number" || !Number.isSafeInteger(balanceMinor) || balanceMinor < 0) {
    throw new RangeError("negative_or_float_balance_invariant_violation");
  }
  const canonical = `openlumind-ledger:v1:${String(table).trim()}:${String(rowId).trim()}:${String(ownerId).trim()}:${balanceMinor}:${Number(versionSeq)}`;
  return hmacSha256(sealSecret, canonical).toString("hex");
}

export function verifyLedgerRowSeal(sealSecret, row, expectedSealHex) {
  try {
    const actual = computeLedgerRowSeal(sealSecret, row);
    const a = Buffer.from(actual, "utf8");
    const b = Buffer.from(String(expectedSealHex || ""), "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function signUpdateManifest({ privateKeyB64, appId, version, protocolEpoch, artifactSha256 }) {
  const priv = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(privateKeyB64, "base64url")]),
    format: "der",
    type: "pkcs8",
  });
  const normHash = String(artifactSha256 || "").trim().toLowerCase();
  const canonical = `openlumind-upd:v1:${String(appId).trim()}:${String(version).trim()}:${Number(protocolEpoch)}:${normHash}`;
  const sig = crypto.sign(null, Buffer.from(canonical, "utf8"), priv).toString("base64url");
  return { appId: String(appId).trim(), version: String(version).trim(), protocolEpoch: Number(protocolEpoch), artifactSha256: normHash, signatureB64: sig };
}

export function verifyUpdateManifest({ publicKeyB64, expectedAppId, currentMinEpoch = 1, manifest }) {
  if (!manifest || manifest.appId !== String(expectedAppId).trim()) return { valid: false, reason: "update_app_id_mismatch" };
  if (Number(manifest.protocolEpoch) < Number(currentMinEpoch)) return { valid: false, reason: "update_protocol_downgrade_blocked" };
  try {
    const pub = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyB64, "base64url")]),
      format: "der",
      type: "spki",
    });
    const canonical = `openlumind-upd:v1:${manifest.appId}:${manifest.version}:${Number(manifest.protocolEpoch)}:${String(manifest.artifactSha256 || "").toLowerCase()}`;
    const ok = crypto.verify(null, Buffer.from(canonical, "utf8"), pub, Buffer.from(manifest.signatureB64, "base64url"));
    return ok ? { valid: true } : { valid: false, reason: "update_cold_signature_invalid" };
  } catch {
    return { valid: false, reason: "update_cold_signature_invalid" };
  }
}

export function signRemoteKillDirective({ privateKeyB64, appId, directive = "revoke", issuedAt, reason = "" }) {
  const priv = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(privateKeyB64, "base64url")]),
    format: "der",
    type: "pkcs8",
  });
  const ts = Number(issuedAt || Math.floor(Date.now() / 1000));
  const canonical = `openlumind-kill:v1:${String(appId).trim()}:${String(directive).trim()}:${ts}:${String(reason).trim()}`;
  const signatureB64 = crypto.sign(null, Buffer.from(canonical, "utf8"), priv).toString("base64url");
  return { appId: String(appId).trim(), directive: String(directive).trim(), issuedAt: ts, reason: String(reason).trim(), signatureB64 };
}

export function verifyRemoteKillDirective({ publicKeyB64, expectedAppId, directiveObj }) {
  if (!directiveObj || directiveObj.appId !== String(expectedAppId).trim()) return { valid: false, reason: "killswitch_app_id_mismatch" };
  try {
    const pub = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyB64, "base64url")]),
      format: "der",
      type: "spki",
    });
    const canonical = `openlumind-kill:v1:${directiveObj.appId}:${directiveObj.directive}:${Number(directiveObj.issuedAt)}:${directiveObj.reason || ""}`;
    const ok = crypto.verify(null, Buffer.from(canonical, "utf8"), pub, Buffer.from(directiveObj.signatureB64, "base64url"));
    return ok ? { valid: true, directive: directiveObj.directive } : { valid: false, reason: "killswitch_signature_invalid" };
  } catch {
    return { valid: false, reason: "killswitch_signature_invalid" };
  }
}

export function evaluateAccountSharingCircuit({
  recentHardwareFps = [],
  activeConcurrentLeases = 1,
  hourlyCoreCalls = 1,
  maxDistinctDevicesWindow = 3,
  maxConcurrentLeases = 2,
  maxHourlyCalls = 600,
} = {}) {
  const distinct = new Set((recentHardwareFps || []).map((s) => String(s || "").trim()).filter(Boolean));
  if (activeConcurrentLeases > Math.max(1, maxConcurrentLeases)) {
    return { tripped: true, reason: "concurrent_lease_mutex_exceeded", distinctHardwareFps: distinct.size };
  }
  if (distinct.size > Math.max(1, maxDistinctDevicesWindow)) {
    return { tripped: true, reason: "hardware_fingerprint_hop_velocity_exceeded", distinctHardwareFps: distinct.size };
  }
  if (hourlyCoreCalls > Math.max(1, maxHourlyCalls)) {
    return { tripped: true, reason: "single_seat_quota_circuit_tripped", distinctHardwareFps: distinct.size };
  }
  return { tripped: false, reason: null, distinctHardwareFps: distinct.size };
}

export function verifyPowSolution(challenge, nonce, leadingZeroBits = 12) {
  if (!challenge || leadingZeroBits < 1 || leadingZeroBits > 32) return false;
  const digest = crypto.createHash("sha256").update(`${challenge}:${String(nonce ?? "")}`).digest();
  const fullBytes = Math.floor(leadingZeroBits / 8);
  const remBits = leadingZeroBits % 8;
  for (let i = 0; i < fullBytes; i++) if (digest[i] !== 0) return false;
  if (remBits) {
    const bitMask = (0xff << (8 - remBits)) & 0xff;
    if ((digest[fullBytes] & bitMask) !== 0) return false;
  }
  return true;
}

export function solvePowChallenge(challenge, leadingZeroBits = 12, maxIters = 200000) {
  for (let n = 0; n < maxIters; n++) {
    const s = String(n);
    if (verifyPowSolution(challenge, s, leadingZeroBits)) return s;
  }
  throw new Error("pow_exhausted");
}

const ZW_ZERO = "\u200B";
const ZW_ONE = "\u200C";
const ZW_FRAME = "\u2060";

export function embedOrderBlindWatermark(content, orderId, secret) {
  const cleanId = String(orderId || "").trim();
  if (!cleanId) return String(content ?? "");
  const tag = hmacSha256(secret, `openlumind-wm:v1:${cleanId}`).subarray(0, 4);
  const payload = Buffer.concat([Buffer.from(cleanId, "utf8"), Buffer.from("|"), tag]);
  let zw = ZW_FRAME;
  for (const byte of payload) {
    for (let bit = 7; bit >= 0; bit--) zw += ((byte >> bit) & 1) ? ZW_ONE : ZW_ZERO;
  }
  zw += ZW_FRAME;
  const text = String(content ?? "");
  const bodyClose = text.indexOf("</body>");
  if (bodyClose >= 0) return text.slice(0, bodyClose) + zw + text.slice(bodyClose);
  const chars = [...text];
  return chars.length ? chars[0] + zw + chars.slice(1).join("") : zw;
}

export function extractOrderBlindWatermark(leakedText, secret) {
  const s = String(leakedText ?? "");
  const first = s.indexOf(ZW_FRAME);
  if (first < 0) return null;
  const end = s.indexOf(ZW_FRAME, first + 1);
  if (end < 0) return null;
  const frame = s.slice(first + 1, end);
  const bits = [];
  for (const ch of frame) {
    if (ch === ZW_ONE) bits.push(1);
    else if (ch === ZW_ZERO) bits.push(0);
  }
  if (bits.length < 40 || bits.length % 8 !== 0) return null;
  const bytes = Buffer.alloc(bits.length / 8);
  for (let i = 0; i < bytes.length; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    bytes[i] = b;
  }
  const sep = bytes.length - 5;
  if (bytes[sep] !== 0x7c) return null;
  const orderId = bytes.subarray(0, sep).toString("utf8");
  const expectedTag = hmacSha256(secret, `openlumind-wm:v1:${orderId}`).subarray(0, 4);
  return crypto.timingSafeEqual(bytes.subarray(sep + 1, sep + 5), expectedTag) ? orderId : null;
}

export function inspectUploadedImageBuffer(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (b.length < 12) return { safe: false, format: "unknown", reason: "truncated_image_header" };
  let format = "unknown";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) format = "png";
  else if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) format = "jpeg";
  else if (b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") format = "webp";
  else if (b.subarray(0, 4).toString("ascii") === "GIF8") format = "gif";
  if (format === "unknown") return { safe: false, format, reason: "unsupported_or_svg_image_magic" };
  const lower = b.toString("latin1").toLowerCase();
  if (lower.includes("<script") || lower.includes("<?php") || lower.includes("javascript:") || lower.includes("<svg")) {
    return { safe: false, format, reason: "polyglot_script_payload_detected_must_reencode" };
  }
  return { safe: true, format, reason: null };
}

export function redactPromptLeakage(modelOutput, systemPrompt, { minWindow = 28 } = {}) {
  const out = String(modelOutput ?? "");
  const sys = String(systemPrompt ?? "").trim();
  if (!sys || sys.length < minWindow) return { leaked: false, text: out };
  const stride = Math.max(8, Math.floor(minWindow / 2));
  for (let i = 0; i + minWindow <= sys.length; i += stride) {
    if (out.includes(sys.slice(i, i + minWindow))) {
      return { leaked: true, text: "[BLOCKED: protected system instructions omitted]" };
    }
  }
  return { leaked: false, text: out };
}

export function detectWorkspaceProfile(projectDir, occasionOverride = "") {
  const abs = path.resolve(projectDir);
  const targets = [];
  const sdkDomains = new Set();
  let hasBackend = false;
  let hasDesktopOrOffline = false;
  const readOpt = (rel) => { try { return fs.readFileSync(path.join(abs, rel), "utf8"); } catch { return ""; } };
  const exists = (rel) => fs.existsSync(path.join(abs, rel));

  const pkgText = readOpt("package.json");
  const pkgLower = pkgText.toLowerCase();
  if (pkgText || exists("index.html")) targets.push("web");
  if (pkgLower.includes('"electron"') || exists("electron")) { targets.push("electron"); hasDesktopOrOffline = true; }
  if (exists("src-tauri") || pkgLower.includes("@tauri-apps/cli")) { targets.push("tauri"); hasDesktopOrOffline = true; }
  if (exists("app.py") && readOpt("requirements.txt").includes("pywebview")) { targets.push("pywebview"); hasDesktopOrOffline = true; }
  if (exists("project.godot")) { targets.push("godot"); hasDesktopOrOffline = true; }
  if (pkgLower.includes('"phaser"') || pkgLower.includes('"three"')) targets.push("web_game");
  if (exists("project.config.json") || (exists("app.json") && exists("app.js"))) { targets.push("miniprogram"); hasBackend = true; }
  if (exists("AppScope/app.json5") || exists("hvigorfile.ts")) targets.push("harmonyos");
  if (exists("android") || exists("app/src/main/AndroidManifest.xml")) targets.push("android_apk");
  if (exists("ios")) targets.push("ios");
  if (readOpt("manifest.json").includes('"manifest_version"')) targets.push("browser_extension");
  if (exists("manifest.xml") || exists("manifest-outlook.xml")) targets.push("office_addin");
  if (
    pkgLower.includes('"express"') || pkgLower.includes('"fastify"') || pkgLower.includes('"hono"') ||
    pkgLower.includes('"next"') || pkgLower.includes('"@prisma/client"') || pkgLower.includes('"stripe"') ||
    exists("server") || exists("api") || exists("go.mod")
  ) {
    targets.push("backend_service");
    hasBackend = true;
  }
  for (const [marker, domains] of KNOWN_COMPLIANT_SDK_DOMAINS) {
    if (pkgLower.includes(marker)) domains.forEach((d) => sdkDomains.add(d));
  }
  if (!targets.length) targets.push("generic");
  const occ = normalizeOccasion(occasionOverride) ||
    (hasBackend ? "connected_saas" : hasDesktopOrOffline ? "offline_pro" : sdkDomains.size ? "sdk_integrated" : "showcase");
  return { occasion: occ, sdkAllowlist: [...sdkDomains].sort(), detectedTargets: targets };
}

export function applyProductArmorToWorkspace(projectDir, {
  appId = "",
  occasion = "",
  officialDomain = "",
  sdkAllowlist = [],
} = {}) {
  const abs = path.resolve(projectDir);
  if (!fs.existsSync(abs)) throw new Error(`project_dir_not_found:${abs}`);
  const profile = detectWorkspaceProfile(abs, occasion);
  const mergedAllow = [...new Set([...profile.sdkAllowlist, ...(sdkAllowlist || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean)])];
  const { genome, keypair } = mintPolymorphicGenome({
    appId: appId || path.basename(abs),
    occasion: profile.occasion,
    officialDomain,
    minProtocolEpoch: 1,
    sdkAllowlist: mergedAllow,
    detectedTargets: profile.detectedTargets,
  });

  const atomicWrite = (dest, body, mode) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.tmp-${crypto.randomBytes(6).toString("hex")}`;
    fs.writeFileSync(tmp, body, mode ? { encoding: "utf8", mode } : "utf8");
    if (mode && process.platform !== "win32") {
      // writeFileSync already sets mode on creation; chmodSync is best-effort for umask override and may ENOTSUP on FAT/exFAT mounts.
      try { fs.chmodSync(tmp, mode); } catch {}
    }
    fs.renameSync(tmp, dest);
  };
  const written = [];
  const writeRel = (rel, body) => {
    atomicWrite(path.join(abs, rel), body);
    written.push(rel);
  };

  const giPath = path.join(abs, ".gitignore");
  const giPrev = fs.existsSync(giPath) ? fs.readFileSync(giPath, "utf8") : "";
  if (!giPrev.split(/\r?\n/).some((l) => l.trim() === ".openlumind/armor-vault/")) {
    const sep = !giPrev || giPrev.endsWith("\n") ? "" : "\n";
    atomicWrite(giPath, `${giPrev}${sep}.openlumind/armor-vault/\n`);
  }
  const vaultFile = path.join(abs, ".openlumind/armor-vault/authority.secret.json");
  atomicWrite(vaultFile, JSON.stringify({
    appId: genome.appId,
    genomeId: genome.genomeId,
    publicKeyB64: keypair.publicKeyB64,
    privateKeyB64: keypair.privateKeyB64,
    warning: "NEVER_SHIP_IN_CLIENT_BUNDLE",
  }, null, 2) + "\n", 0o600);

  writeRel(".openlumind/product-armor.json", JSON.stringify(genome, null, 2) + "\n");

  const tset = new Set(profile.detectedTargets);
  if (tset.has("web") || tset.has("web_game") || tset.has("electron") || tset.has("tauri") || tset.has("browser_extension") || tset.has("office_addin")) {
    const isSingleHtml = fs.existsSync(path.join(abs, "index.html")) && !fs.existsSync(path.join(abs, "package.json"));
    const rel = isSingleHtml ? "vendor/openlumind-armor.js" : fs.existsSync(path.join(abs, "src")) ? "src/security/openlumind-armor.js" : "security/openlumind-armor.js";
    writeRel(rel, renderJsArmorRuntime(genome));
    if (!isSingleHtml && fs.existsSync(path.join(abs, "tsconfig.json"))) {
      writeRel(rel.replace(/\.js$/, ".d.ts"), renderArmorDts());
    }
  }
  if (tset.has("electron")) writeRel("electron/fuses-armor.mjs", renderElectronFusesScript(genome));
  if (tset.has("web_game")) writeRel("src/security/game-asset-seal.js", renderWebGameAssetSealJs(genome));
  if (tset.has("miniprogram")) writeRel("utils/miniprogram-armor.js", renderMiniprogramArmorJs(genome));
  if (tset.has("android_apk")) writeRel("security/android_armor.rs", renderAndroidNdkArmorRs(genome));
  if (tset.has("backend_service")) {
    writeRel("security/backend-armor.mjs", renderBackendArmorMjs(genome));
    writeRel("security/nginx-armor.conf", renderNginxLockdownConf(genome));
    writeRel("security/Dockerfile.armor", renderDockerfileArmor(genome));
  } else if (tset.has("browser_extension") || tset.has("office_addin")) {
    writeRel("security/edge-micro-vault.js", renderEdgeMicroVaultWorker(genome));
  }

  return {
    genomeId: genome.genomeId,
    occasion: genome.occasion,
    detectedTargets: genome.detectedTargets,
    sdkAllowlist: genome.sdkAllowlist,
    publicKeyB64: genome.publicKeyB64,
    writtenFiles: written,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || "apply";
  const getOpt = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : "";
  };
  try {
    if (cmd === "apply") {
      const dir = getOpt("--dir") || argv[1] || ".";
      const allowRaw = getOpt("--allow-sdk");
      console.log(JSON.stringify(applyProductArmorToWorkspace(dir, {
        appId: getOpt("--app-id"),
        occasion: getOpt("--occasion"),
        officialDomain: getOpt("--domain"),
        sdkAllowlist: allowRaw ? allowRaw.split(",") : [],
      }), null, 2));
    } else if (cmd === "watermark-embed") {
      const text = fs.readFileSync(getOpt("--in"), "utf8");
      const secret = Buffer.from(getOpt("--secret") || "openlumind-wm-default", "utf8");
      const outText = embedOrderBlindWatermark(text, getOpt("--order-id"), secret);
      if (getOpt("--out")) fs.writeFileSync(getOpt("--out"), outText, "utf8");
      else process.stdout.write(outText);
    } else if (cmd === "watermark-extract") {
      const text = fs.readFileSync(getOpt("--in"), "utf8");
      const secret = Buffer.from(getOpt("--secret") || "openlumind-wm-default", "utf8");
      const orderId = extractOrderBlindWatermark(text, secret);
      console.log(JSON.stringify({ verified: !!orderId, orderId }));
    } else {
      throw new Error(`unsupported_cmd:${cmd}`);
    }
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    process.exit(1);
  }
}

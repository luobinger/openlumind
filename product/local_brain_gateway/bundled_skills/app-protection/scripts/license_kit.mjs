#!/usr/bin/env node
/**
 * Cryptographic Offline License & Sealed Configuration Kit (`license_kit.mjs`).
 *
 * Wire-compatible with `src-tauri/src/app_shield.rs`:
 * - Ed25519 asymmetric offline ticket signing (`<base64url(claims)>.<base64url(sig)>`)
 * - Application-scoped hardware fingerprint (`SHA-256("shield-fp:v1:" + appId + ":" + machineId)`)
 * - HKDF-SHA256 + ChaCha20-Poly1305 AEAD payload sealing (`mshield1.<base64url(nonce || ct || tag)>`)
 * - Monotonic high-water timestamp check against backward system-clock tampering
 * - Zero external dependencies (pure Node.js `node:crypto`), cross-platform (macOS / Windows / Linux)
 */

import crypto from "node:crypto";
import fs from "node:fs";

const SEAL_PREFIX = "mshield1.";
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const b64uEncode = (buf) => Buffer.from(buf).toString("base64url");
const b64uDecode = (str) => Buffer.from(String(str || "").trim(), "base64url");

export function computeScopedMachineFp(appId, rawMachineId) {
  return crypto
    .createHash("sha256")
    .update(`shield-fp:v1:${String(appId || "").trim()}:${String(rawMachineId || "").trim()}`)
    .digest("hex");
}

export function generateLicenseKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
  const rawPub = spki.subarray(spki.length - 32);
  const rawPriv = pkcs8.subarray(pkcs8.length - 32);
  return {
    publicKeyB64: b64uEncode(rawPub),
    privateKeyB64: b64uEncode(rawPriv),
  };
}

function importPrivateKeyRaw(privateKeyB64) {
  const raw = b64uDecode(privateKeyB64);
  if (raw.length !== 32) throw new Error("invalid_private_key_length");
  return crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, raw]),
    format: "der",
    type: "pkcs8",
  });
}

function importPublicKeyRaw(publicKeyB64) {
  const raw = b64uDecode(publicKeyB64);
  if (raw.length !== 32) throw new Error("invalid_public_key_length");
  return {
    raw,
    keyObj: crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
      format: "der",
      type: "spki",
    }),
  };
}

function derivePayloadKey(rawPublicKey, claims) {
  const info = `mshield-seal:v1:${claims.appId}:${claims.expiresAt}:${(claims.features || []).join(",")}`;
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(claims.machineFp, "utf8"),
      rawPublicKey,
      Buffer.from(info, "utf8"),
      32,
    ),
  );
}

export function sealConfigForClaims(publicKeyB64, claims, plaintext) {
  const { raw } = importPublicKeyRaw(publicKeyB64);
  const key = derivePayloadKey(raw, claims);
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(claims.appId, "utf8"), { plaintextLength: Buffer.byteLength(plaintext) });
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${SEAL_PREFIX}${b64uEncode(Buffer.concat([nonce, ct, tag]))}`;
}

export function unsealConfigWithClaims(publicKeyB64, claims, sealed) {
  const text = String(sealed || "").trim();
  if (!text.startsWith(SEAL_PREFIX)) throw new Error("invalid_sealed_prefix");
  const combined = b64uDecode(text.slice(SEAL_PREFIX.length));
  if (combined.length < 28) throw new Error("sealed_ciphertext_too_short");
  const { raw } = importPublicKeyRaw(publicKeyB64);
  const key = derivePayloadKey(raw, claims);
  const nonce = combined.subarray(0, 12);
  const ct = combined.subarray(12, combined.length - 16);
  const tag = combined.subarray(combined.length - 16);
  const decipher = crypto.createDecipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(claims.appId, "utf8"), { plaintextLength: ct.length });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

export function signLicenseTicket({
  privateKeyB64,
  appId,
  subject = "licensed-user",
  machineId = "",
  issuedAt = Math.floor(Date.now() / 1000),
  expiresAt,
  features = [],
  payloadToSeal = "",
}) {
  if (!String(appId || "").trim()) throw new Error("app_id_required");
  if (!Number.isFinite(expiresAt) || expiresAt <= issuedAt) {
    throw new Error("expires_at_must_exceed_issued_at");
  }
  const privKey = importPrivateKeyRaw(privateKeyB64);
  const pubSpki = crypto.createPublicKey(privKey).export({ format: "der", type: "spki" });
  const publicKeyB64 = b64uEncode(pubSpki.subarray(pubSpki.length - 32));
  const machineFp = computeScopedMachineFp(appId, machineId);
  const claims = {
    appId: String(appId).trim(),
    subject: String(subject).trim(),
    machineFp,
    issuedAt: Math.floor(issuedAt),
    expiresAt: Math.floor(expiresAt),
    features: Array.isArray(features) ? features.map((x) => String(x).trim()).filter(Boolean) : [],
  };
  const claimsB64 = b64uEncode(Buffer.from(JSON.stringify(claims), "utf8"));
  const sig = crypto.sign(null, Buffer.from(claimsB64, "utf8"), privKey);
  const ticket = `${claimsB64}.${b64uEncode(sig)}`;
  const sealedPayload = payloadToSeal
    ? sealConfigForClaims(publicKeyB64, claims, String(payloadToSeal))
    : null;
  return { publicKeyB64, ticket, machineFp, claims, sealedPayload };
}

export function verifyLicenseTicket({
  publicKeyB64,
  ticket,
  expectedAppId,
  machineId = "",
  nowSecs = Math.floor(Date.now() / 1000),
  lastSeenMaxSecs = null,
  sealedPayload = "",
}) {
  if (lastSeenMaxSecs != null && Number.isFinite(Number(lastSeenMaxSecs))) {
    if (nowSecs + 300 < Number(lastSeenMaxSecs)) {
      return { valid: false, reason: "clock_rollback_detected", claims: null, unsealedPayload: null };
    }
  }
  const parts = String(ticket || "").trim().split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "malformed_ticket", claims: null, unsealedPayload: null };
  }
  const [claimsB64, sigB64] = parts;
  let pub;
  try {
    pub = importPublicKeyRaw(publicKeyB64);
  } catch (e) {
    return { valid: false, reason: String(e.message || e), claims: null, unsealedPayload: null };
  }
  const sig = b64uDecode(sigB64);
  if (sig.length !== 64 || !crypto.verify(null, Buffer.from(claimsB64, "utf8"), pub.keyObj, sig)) {
    return { valid: false, reason: "bad_signature", claims: null, unsealedPayload: null };
  }
  let claims;
  try {
    claims = JSON.parse(b64uDecode(claimsB64).toString("utf8"));
  } catch {
    return { valid: false, reason: "invalid_claims_schema", claims: null, unsealedPayload: null };
  }
  if (claims.appId !== String(expectedAppId || "").trim()) {
    return { valid: false, reason: "wrong_app_id", claims: null, unsealedPayload: null };
  }
  if (claims.machineFp !== computeScopedMachineFp(expectedAppId, machineId)) {
    return { valid: false, reason: "wrong_machine_fingerprint", claims: null, unsealedPayload: null };
  }
  if (nowSecs > Number(claims.expiresAt)) {
    return { valid: false, reason: "license_expired", claims: null, unsealedPayload: null };
  }
  let unsealedPayload = null;
  if (sealedPayload && String(sealedPayload).trim()) {
    try {
      unsealedPayload = unsealConfigWithClaims(publicKeyB64, claims, sealedPayload);
    } catch (e) {
      return { valid: false, reason: String(e.message || e), claims: null, unsealedPayload: null };
    }
  }
  return { valid: true, reason: null, claims, unsealedPayload };
}

/**
 * Sign a dynamic server entitlement/API response with Ed25519, binding the client's request
 * `nonce` and server `timestamp` so MITM proxies cannot flip `"vip":false` -> `"vip":true`
 * or replay yesterday's captured response.
 */
export function signServerEntitlementResponse({
  privateKeyB64,
  appId,
  nonce,
  data,
  timestampSecs = Math.floor(Date.now() / 1000),
}) {
  if (!nonce || String(nonce).trim().length < 8) throw new Error("nonce_too_short");
  const privKey = importPrivateKeyRaw(privateKeyB64);
  const envelope = {
    appId: String(appId || "").trim(),
    nonce: String(nonce).trim(),
    ts: Math.floor(timestampSecs),
    data,
  };
  const payloadB64 = b64uEncode(Buffer.from(JSON.stringify(envelope), "utf8"));
  const sig = crypto.sign(null, Buffer.from(payloadB64, "utf8"), privKey);
  return {
    envelope,
    payloadB64,
    signatureB64: b64uEncode(sig),
  };
}

export function verifyServerEntitlementResponse({
  publicKeyB64,
  expectedAppId,
  expectedNonce,
  payloadB64,
  signatureB64,
  rawEnvelopeJson = "",
  nowSecs = Math.floor(Date.now() / 1000),
  maxSkewSecs = 300,
}) {
  let pub;
  try {
    pub = importPublicKeyRaw(publicKeyB64);
  } catch (e) {
    return { valid: false, reason: String(e.message || e), data: null };
  }
  const canonicalB64 = rawEnvelopeJson
    ? b64uEncode(Buffer.from(String(rawEnvelopeJson), "utf8"))
    : String(payloadB64 || "").trim();
  const sig = b64uDecode(signatureB64);
  if (!canonicalB64 || sig.length !== 64 || !crypto.verify(null, Buffer.from(canonicalB64, "utf8"), pub.keyObj, sig)) {
    return { valid: false, reason: "mitm_response_signature_invalid", data: null };
  }
  let env;
  try {
    env = JSON.parse(b64uDecode(canonicalB64).toString("utf8"));
  } catch {
    return { valid: false, reason: "invalid_response_envelope", data: null };
  }
  if (env.appId !== String(expectedAppId || "").trim()) {
    return { valid: false, reason: "wrong_app_id", data: null };
  }
  if (env.nonce !== String(expectedNonce || "").trim()) {
    return { valid: false, reason: "response_nonce_mismatch_replay", data: null };
  }
  if (Math.abs(nowSecs - Number(env.ts || 0)) > maxSkewSecs) {
    return { valid: false, reason: "response_timestamp_expired", data: null };
  }
  return { valid: true, reason: null, data: env.data };
}

export function emitClientVerifierSource(lang, publicKeyB64, appId) {
  const pk = String(publicKeyB64 || "REPLACE_WITH_ED25519_PUBLIC_KEY_B64").trim();
  const app = String(appId || "my-commercial-app").trim();
  if (lang === "rust" || lang === "rs" || lang === "wasm") {
    return `// Auto-generated Rust / Tauri / WebAssembly Ed25519 + ChaCha20-Poly1305 verifier.
// Compile into native machine code or .wasm with \`lto = true\` and \`strip = true\`.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64U, Engine};
use chacha20poly1305::{aead::{Aead, Payload}, ChaCha20Poly1305, KeyInit};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use hkdf::Hkdf;
use serde::Deserialize;
use sha2::{Digest, Sha256};

pub const EMBEDDED_PUBLIC_KEY_B64: &str = "${pk}";
pub const EXPECTED_APP_ID: &str = "${app}";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Claims {
    pub app_id: String,
    pub subject: String,
    pub machine_fp: String,
    pub issued_at: u64,
    pub expires_at: u64,
    #[serde(default)]
    pub features: Vec<String>,
}

pub fn verify_and_unseal(ticket: &str, machine_id: &str, sealed: Option<&str>, now_secs: u64, high_water: u64) -> Result<(Claims, Option<String>), &'static str> {
    if high_water > 0 && now_secs + 300 < high_water { return Err("clock_rollback_detected"); }
    let (claims_b64, sig_b64) = ticket.trim().split_once('.').ok_or("malformed_ticket")?;
    let pk_vec = B64U.decode(EMBEDDED_PUBLIC_KEY_B64).map_err(|_| "bad_pubkey")?;
    let pk_arr: [u8; 32] = pk_vec.try_into().map_err(|_| "bad_pubkey_len")?;
    let vk = VerifyingKey::from_bytes(&pk_arr).map_err(|_| "bad_curve_point")?;
    let sig_vec = B64U.decode(sig_b64).map_err(|_| "bad_sig_b64")?;
    let sig_arr: [u8; 64] = sig_vec.try_into().map_err(|_| "bad_sig_len")?;
    vk.verify(claims_b64.as_bytes(), &Signature::from_bytes(&sig_arr)).map_err(|_| "bad_signature")?;
    let claims_raw = B64U.decode(claims_b64).map_err(|_| "bad_claims_b64")?;
    let claims: Claims = serde_json::from_slice(&claims_raw).map_err(|_| "bad_claims_json")?;
    if claims.app_id != EXPECTED_APP_ID { return Err("wrong_app_id"); }
    let fp = hex::encode(Sha256::digest(format!("shield-fp:v1:{EXPECTED_APP_ID}:{}", machine_id.trim()).as_bytes()));
    if claims.machine_fp != fp { return Err("wrong_machine_fingerprint"); }
    if now_secs > claims.expires_at { return Err("license_expired"); }
    let unsealed = if let Some(s) = sealed.filter(|x| !x.is_empty()) {
        let raw = B64U.decode(s.trim().strip_prefix("mshield1.").ok_or("bad_seal_prefix")?).map_err(|_| "bad_seal_b64")?;
        if raw.len() < 28 { return Err("seal_too_short"); }
        let hk = Hkdf::<Sha256>::new(Some(&pk_arr), claims.machine_fp.as_bytes());
        let mut key = [0u8; 32];
        let info = format!("mshield-seal:v1:{}:{}:{}", claims.app_id, claims.expires_at, claims.features.join(","));
        hk.expand(info.as_bytes(), &mut key).map_err(|_| "hkdf_err")?;
        let mut nonce = [0u8; 12];
        nonce.copy_from_slice(&raw[..12]);
        let pt = ChaCha20Poly1305::new((&key).into()).decrypt((&nonce).into(), Payload { msg: &raw[12..], aad: EXPECTED_APP_ID.as_bytes() }).map_err(|_| "seal_auth_failed")?;
        Some(String::from_utf8(pt).map_err(|_| "seal_utf8_err")?)
    } else { None };
    Ok((claims, unsealed))
}
`;
  }
  if (lang === "python" || lang === "py") {
    return `# Auto-generated offline Ed25519 + ChaCha20-Poly1305 license & sealed-config verifier.
# Only the Ed25519 public key is embedded; signing private key NEVER ships with the client.
import base64, hashlib, json, time
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes

EMBEDDED_PUBLIC_KEY_B64 = "${pk}"
EXPECTED_APP_ID = "${app}"

def _b64u_dec(s: str) -> bytes:
    pad = "=" * ((4 - len(s) % 4) % 4)
    return base64.urlsafe_b64decode(s + pad)

def scoped_machine_fp(machine_id: str) -> str:
    raw = f"shield-fp:v1:{EXPECTED_APP_ID}:{machine_id.strip()}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()

def verify_and_unseal(ticket: str, machine_id: str, sealed_payload: str = "", high_water_ts: int = 0) -> dict:
    now = int(time.time())
    if high_water_ts and now + 300 < high_water_ts:
        raise PermissionError("clock_rollback_detected")
    claims_b64, sig_b64 = ticket.strip().split(".", 1)
    pub_bytes = _b64u_dec(EMBEDDED_PUBLIC_KEY_B64)
    Ed25519PublicKey.from_public_bytes(pub_bytes).verify(_b64u_dec(sig_b64), claims_b64.encode("utf-8"))
    claims = json.loads(_b64u_dec(claims_b64).decode("utf-8"))
    if claims.get("appId") != EXPECTED_APP_ID:
        raise PermissionError("wrong_app_id")
    if claims.get("machineFp") != scoped_machine_fp(machine_id):
        raise PermissionError("wrong_machine_fingerprint")
    if now > int(claims.get("expiresAt", 0)):
        raise PermissionError("license_expired")
    unsealed = None
    if sealed_payload:
        raw = _b64u_dec(sealed_payload.removeprefix("mshield1."))
        info = f"mshield-seal:v1:{claims['appId']}:{claims['expiresAt']}:{','.join(claims.get('features', []))}".encode()
        key = HKDF(algorithm=hashes.SHA256(), length=32, salt=pub_bytes, info=info).derive(claims["machineFp"].encode())
        unsealed = ChaCha20Poly1305(key).decrypt(raw[:12], raw[12:], EXPECTED_APP_ID.encode()).decode("utf-8")
    return {"claims": claims, "unsealed": unsealed, "highWaterTs": max(now, high_water_ts)}
`;
  }
  return `// Auto-generated offline Ed25519 + ChaCha20-Poly1305 license & sealed-config verifier (Node / Electron / Desktop).
// Only the Ed25519 public key is embedded; signing private key NEVER ships in the client bundle.
import crypto from "node:crypto";

const EMBEDDED_PUBLIC_KEY_B64 = ${JSON.stringify(pk)};
const EXPECTED_APP_ID = ${JSON.stringify(app)};
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function verifyAndUnsealLicense({ ticket, machineId, sealedPayload = "", highWaterSecs = 0 }) {
  const now = Math.floor(Date.now() / 1000);
  if (highWaterSecs && now + 300 < highWaterSecs) throw new Error("clock_rollback_detected");
  const [claimsB64, sigB64] = String(ticket || "").trim().split(".");
  if (!claimsB64 || !sigB64) throw new Error("malformed_ticket");
  const rawPub = Buffer.from(EMBEDDED_PUBLIC_KEY_B64, "base64url");
  const pubKey = crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, rawPub]), format: "der", type: "spki" });
  if (!crypto.verify(null, Buffer.from(claimsB64, "utf8"), pubKey, Buffer.from(sigB64, "base64url"))) {
    throw new Error("bad_signature");
  }
  const claims = JSON.parse(Buffer.from(claimsB64, "base64url").toString("utf8"));
  if (claims.appId !== EXPECTED_APP_ID) throw new Error("wrong_app_id");
  const fp = crypto.createHash("sha256").update(\`shield-fp:v1:\${EXPECTED_APP_ID}:\${String(machineId || "").trim()}\`).digest("hex");
  if (claims.machineFp !== fp) throw new Error("wrong_machine_fingerprint");
  if (now > Number(claims.expiresAt)) throw new Error("license_expired");
  let unsealed = null;
  if (sealedPayload) {
    const raw = Buffer.from(String(sealedPayload).replace(/^mshield1\\./, ""), "base64url");
    const info = \`mshield-seal:v1:\${claims.appId}:\${claims.expiresAt}:\${(claims.features || []).join(",")}\`;
    const key = Buffer.from(crypto.hkdfSync("sha256", Buffer.from(claims.machineFp, "utf8"), rawPub, Buffer.from(info, "utf8"), 32));
    const decipher = crypto.createDecipheriv("chacha20-poly1305", key, raw.subarray(0, 12), { authTagLength: 16 });
    const ct = raw.subarray(12, raw.length - 16);
    decipher.setAAD(Buffer.from(EXPECTED_APP_ID, "utf8"), { plaintextLength: ct.length });
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    unsealed = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  }
  return { claims, unsealed, nextHighWaterSecs: Math.max(now, highWaterSecs) };
}
`;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith("--")) {
      const k = tok.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        args[k] = next;
        i++;
      } else {
        args[k] = true;
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || "help";
  try {
    if (cmd === "keygen") {
      const kp = generateLicenseKeypair();
      if (args.out) fs.writeFileSync(args.out, JSON.stringify(kp, null, 2) + "\n", { mode: 0o600 });
      console.log(JSON.stringify(kp, null, 2));
    } else if (cmd === "sign") {
      const now = Math.floor(Date.now() / 1000);
      const days = Number(args.days || 365);
      const res = signLicenseTicket({
        privateKeyB64: args["private-key"] || process.env.LICENSE_PRIVATE_KEY_B64,
        appId: args["app-id"],
        subject: args.subject || "customer",
        machineId: args["machine-id"] || "",
        issuedAt: Number(args["issued-at"] || now),
        expiresAt: Number(args["expires-at"] || now + Math.round(days * 86400)),
        features: String(args.features || "").split(",").map((s) => s.trim()).filter(Boolean),
        payloadToSeal: args.seal || (args["seal-file"] ? fs.readFileSync(args["seal-file"], "utf8") : ""),
      });
      console.log(JSON.stringify(res, null, 2));
    } else if (cmd === "verify") {
      const res = verifyLicenseTicket({
        publicKeyB64: args["public-key"],
        ticket: args.ticket,
        expectedAppId: args["app-id"],
        machineId: args["machine-id"] || "",
        nowSecs: args.now ? Number(args.now) : Math.floor(Date.now() / 1000),
        lastSeenMaxSecs: args["high-water"] ? Number(args["high-water"]) : null,
        sealedPayload: args.sealed || "",
      });
      console.log(JSON.stringify(res, null, 2));
      process.exit(res.valid ? 0 : 1);
    } else if (cmd === "emit-verifier") {
      const code = emitClientVerifierSource(args.lang || "js", args["public-key"], args["app-id"]);
      if (args.out) fs.writeFileSync(args.out, code, "utf8");
      else process.stdout.write(code);
    } else {
      console.log("Usage: node license_kit.mjs <keygen|sign|verify|emit-verifier> [--app-id ID] [--machine-id HW] [--days 365] [--seal JSON]");
    }
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    process.exit(1);
  }
}

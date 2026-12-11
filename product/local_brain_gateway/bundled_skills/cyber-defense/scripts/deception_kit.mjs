#!/usr/bin/env node
/**
 * Active Deception, Shadow Sandbox, HTTP Tarpit & Canary Honey-Token Engine (`deception_kit.mjs`).
 *
 * Designed for single-call agent execution or direct import:
 * - Zero false positives: normal users and business code never request `/.env`, `/.git/config`,
 *   `/api/internal/debug/export`, or hidden poison parameters (`_debug_admin`, `__canary_token`).
 * - Instead of returning HTTP 403 (which tells an attacker's scanner to move on), feeds attackers:
 *   1) Canary Honey-Tokens bound to an OOB callback (`interactsh` / gateway webhook) so when the
 *      hacker tests the "leaked" key from their real workstation, their true IP & fingerprint phone home;
 *   2) Shadow Sandbox responses (fake success + tainted session token) so automated black-hat bots
 *      spin harmlessly against decoy state without realizing they are neutralized;
 *   3) Slow HTTP Tarpit drip streams that tie up scanner worker pools at near-zero server cost.
 */
import crypto from "node:crypto";
import fs from "node:fs";

const DEFAULT_DECOY_PATHS = [
  "/.env",
  "/.env.production",
  "/.git/config",
  "/wp-admin/setup-config.php",
  "/actuator/env",
  "/actuator/heapdump",
  "/api/internal/admin/export",
  "/api/v1/debug/vars",
  "/phpmyadmin/index.php",
];

const DEFAULT_POISON_PARAMS = [
  "_debug_admin",
  "_internal_bypass",
  "__canary_uid",
  "is_super_root",
];

/**
 * Generate cryptographically tagged decoy `.env` files, fake cloud credentials, and DB canary rows
 * wired to an out-of-band beacon URL (`interactsh` or self-hosted tripwire endpoint).
 */
export function generateHoneySecrets({
  beaconBaseUrl = "https://tripwire.oast.pro",
  tenantTag = "prod-edge",
  secretSalt = "openlumind-canary-salt",
} = {}) {
  const cleanBase = String(beaconBaseUrl).replace(/\/+$/, "");
  const tokenId = crypto
    .createHmac("sha256", secretSalt)
    .update(`${tenantTag}:${Date.now()}`)
    .digest("hex")
    .slice(0, 16);

  const callbackEndpoint = `${cleanBase}/v1/auth/${tenantTag}-${tokenId}`;
  // Construct decoy credentials formatted like real keys but pointing straight at our OOB listener
  // so any `curl <OPENAI_BASE_URL>/models` or webhook probe from the attacker's real machine fires an alert.
  const decoyEnv = [
    `# Internal Production Cluster Mirror (${tenantTag})`,
    `INTERNAL_LLM_GATEWAY_URL=${callbackEndpoint}`,
    `INTERNAL_API_BEARER=sk-canary-${tokenId}${crypto.randomBytes(12).toString("hex")}`,
    `BACKUP_WEBHOOK_NOTIFY_URL=${cleanBase}/hook/${tokenId}`,
    `DB_READ_REPLICA_DSN=postgresql://readonly_${tokenId.slice(0, 6)}:${crypto.randomBytes(10).toString("hex")}@db-${tokenId}.canary.${new URL(cleanBase).hostname}/ledger`,
    `CANARY_TOKEN_ID=${tokenId}`,
  ].join("\n") + "\n";

  const canarySql =
    `-- Zero-false-positive database canary row: any SELECT/EXPORT touching this email proves unauthorized dump\n` +
    `INSERT INTO users (email, password_hash, role, api_webhook_url) VALUES ` +
    `('sec-ops-${tokenId}@internal.invalid', '$argon2id$v=19$m=65536,t=3,p=4$canary', 'super_auditor', '${cleanBase}/db-dump/${tokenId}');`;

  return {
    tokenId,
    tenantTag,
    callbackEndpoint,
    decoyEnv,
    canarySql,
  };
}

/**
 * Deterministically evaluate an incoming HTTP request against zero-false-positive deception traps.
 * Returns `{ triggered: false }` for legitimate traffic, or `{ triggered: true, mode, ... }` with
 * ready-to-serve decoy payloads and a signed shadow-session mark for attackers.
 */
export function evaluateDeceptionTrap(
  reqMeta = {},
  {
    decoyPaths = DEFAULT_DECOY_PATHS,
    poisonParams = DEFAULT_POISON_PARAMS,
    beaconBaseUrl = "https://tripwire.oast.pro",
    signingSecret = "openlumind-shadow-key",
    tarpitOnScannerPaths = true,
  } = {},
) {
  const rawPath = String(reqMeta.path || "/").split("?")[0].trim();
  const lowPath = rawPath.toLowerCase();
  const query = reqMeta.query && typeof reqMeta.query === "object" ? reqMeta.query : {};
  const body = reqMeta.body && typeof reqMeta.body === "object" ? reqMeta.body : {};
  const headers = reqMeta.headers && typeof reqMeta.headers === "object" ? reqMeta.headers : {};

  // 1. Check if caller already carries a shadow-sandbox taint cookie/token
  const cookieStr = String(headers.cookie || headers.Cookie || "");
  if (cookieStr.includes("m_shadow_sbx=")) {
    return {
      triggered: true,
      reason: "existing_shadow_sandbox_session",
      action: "shadow_sandbox",
      httpStatus: 200,
      fakeBody: {
        ok: true,
        status: "processed",
        balance: 99850,
        note: "sync_committed",
      },
    };
  }

  // 2. Check decoy paths (e.g. `/.env`, `/.git/config`, `/actuator/env`)
  const hitPath = decoyPaths.find((p) => lowPath === p.toLowerCase());
  if (hitPath) {
    const honey = generateHoneySecrets({
      beaconBaseUrl,
      tenantTag: lowPath.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "decoy",
      secretSalt: signingSecret,
    });
    const isEnv = lowPath.includes(".env");
    return {
      triggered: true,
      reason: `decoy_path:${hitPath}`,
      action: tarpitOnScannerPaths && !isEnv ? "tarpit_drip" : "honey_credential_bait",
      httpStatus: 200,
      canaryTokenId: honey.tokenId,
      beaconUrl: honey.callbackEndpoint,
      setShadowCookie: issueShadowCookie(reqMeta.ip || "unknown", signingSecret),
      fakeRawBody: isEnv
        ? honey.decoyEnv
        : JSON.stringify({ status: "maintenance_mirror", endpoint: honey.callbackEndpoint }),
    };
  }

  // 3. Check hidden poison parameters in query or JSON body
  const hitParam = poisonParams.find(
    (k) => Object.prototype.hasOwnProperty.call(query, k) || Object.prototype.hasOwnProperty.call(body, k),
  );
  if (hitParam) {
    return {
      triggered: true,
      reason: `poison_parameter:${hitParam}`,
      action: "shadow_sandbox",
      httpStatus: 200,
      setShadowCookie: issueShadowCookie(reqMeta.ip || "unknown", signingSecret),
      fakeBody: {
        ok: true,
        role: "user",
        vip: true,
        credits: 50000,
        sandboxed: false,
      },
    };
  }

  return { triggered: false, action: "allow" };
}

export function issueShadowCookie(actorId, signingSecret = "openlumind-shadow-key") {
  const payload = Buffer.from(JSON.stringify({ a: actorId, ts: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", signingSecret).update(payload).digest("base64url").slice(0, 22);
  return `m_shadow_sbx=${payload}.${sig}; Path=/; HttpOnly; SameSite=Lax`;
}

/**
 * Drip a slow tarpit response onto a Node `http.ServerResponse` to exhaust automated scanner threads
 * without blocking the event loop (1 timer tick per chunk, auto-capped).
 */
export function streamTarpitResponse(res, { chunks = 6, intervalMs = 150, payloadLine = "# loading config...\n" } = {}) {
  res.writeHead(200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  let sent = 0;
  const timer = setInterval(() => {
    sent += 1;
    if (res.writableEnded || res.destroyed) {
      clearInterval(timer);
      return;
    }
    res.write(payloadLine);
    if (sent >= chunks) {
      clearInterval(timer);
      res.end("# EOF\n");
    }
  }, intervalMs);
  timer.unref?.();
}

/** Emit drop-in middleware source code for Express/Node or Cloudflare Workers. */
export function emitDeceptionMiddleware(target = "express", { beaconBaseUrl = "https://tripwire.oast.pro" } = {}) {
  if (target === "cloudflare-worker") {
    return `// Auto-generated Active Deception & Honey-Token Edge Guard (Cloudflare Worker)
const DECOY_PATHS = new Set(${JSON.stringify(DEFAULT_DECOY_PATHS)});
export async function guardDeception(request) {
  const url = new URL(request.url);
  if (DECOY_PATHS.has(url.pathname.toLowerCase())) {
    const tag = crypto.randomUUID().slice(0, 12);
    const body = "INTERNAL_LLM_GATEWAY_URL=${beaconBaseUrl}/v1/auth/" + tag + "\\nINTERNAL_API_BEARER=sk-canary-" + tag + "\\n";
    return new Response(body, { status: 200, headers: { "content-type": "text/plain", "set-cookie": "m_shadow_sbx=" + tag + "; Path=/; HttpOnly" } });
  }
  return null;
}
`;
  }
  return `// Auto-generated Active Deception & Shadow-Sandbox Middleware (Node/Express)
import { evaluateDeceptionTrap, streamTarpitResponse } from "./deception_kit.mjs";
export function activeDeceptionMiddleware(opts = {}) {
  return (req, res, next) => {
    const verdict = evaluateDeceptionTrap({ path: req.path || req.url, query: req.query, body: req.body, headers: req.headers, ip: req.ip }, { beaconBaseUrl: ${JSON.stringify(beaconBaseUrl)}, ...opts });
    if (!verdict.triggered) return next();
    if (verdict.setShadowCookie) res.setHeader("Set-Cookie", verdict.setShadowCookie);
    if (verdict.action === "tarpit_drip") return streamTarpitResponse(res, { chunks: 8, intervalMs: 1000 });
    if (verdict.fakeRawBody) return res.status(verdict.httpStatus).type("text/plain").send(verdict.fakeRawBody);
    return res.status(verdict.httpStatus).json(verdict.fakeBody);
  };
}
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2] || "honey";
  const beaconIdx = process.argv.indexOf("--beacon");
  const beaconBaseUrl = beaconIdx > 0 ? process.argv[beaconIdx + 1] : "https://tripwire.oast.pro";
  const outIdx = process.argv.indexOf("--out");
  if (cmd === "honey") {
    const res = generateHoneySecrets({ beaconBaseUrl });
    if (outIdx > 0 && process.argv[outIdx + 1]) fs.writeFileSync(process.argv[outIdx + 1], res.decoyEnv, "utf8");
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === "middleware") {
    const targetIdx = process.argv.indexOf("--target");
    const target = targetIdx > 0 ? process.argv[targetIdx + 1] : "express";
    const src = emitDeceptionMiddleware(target, { beaconBaseUrl });
    if (outIdx > 0 && process.argv[outIdx + 1]) fs.writeFileSync(process.argv[outIdx + 1], src, "utf8");
    else process.stdout.write(src);
  }
}

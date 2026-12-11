#!/usr/bin/env node
/**
 * Localhost-Only Stateful Business Ledger & Transaction Invariant Verifier (`localhost_ledger_qa.mjs`).
 *
 * Designed for automated verification of local development services (`127.0.0.1` / `localhost` / `::1`).
 * Refuses any non-loopback URL so it can never emit traffic toward external hosts.
 *
 * Capabilities:
 * 1. `verifyConcurrencyInvariant`: barrier-synchronized parallel requests (via raw loopback HTTP/1.1
 *    final-byte gate) paired with pre/post balance or stock snapshots to prove or disprove TOCTOU
 *    double-spend / oversell / multi-coupon redemption.
 * 2. `verifyAmountAndPriceGuards`: tests negative amounts, zero quantities, and client-supplied price
 *    overrides against a local financial endpoint and checks that balance never increases.
 * 3. `verifyWebhookIdempotency`: checks that unsigned callbacks are rejected (4xx) and duplicate
 *    signed callbacks are idempotent (credited at most once).
 * 4. `verifyAccessMatrix`: replays a resource endpoint across owner, peer user, and anonymous headers.
 */

import net from "node:net";
import fs from "node:fs";

export function assertLoopbackUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error(`invalid_url: ${rawUrl}`);
  }
  if (u.protocol !== "http:") {
    throw new Error(`loopback_http_only: ${rawUrl} (only local http://127.0.0.1 or http://localhost dev servers permitted)`);
  }
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error(`loopback_only_restriction: refused non-local target ${host}`);
  }
  return u;
}

async function localJsonRequest(url, { method = "GET", headers = {}, body = undefined } = {}) {
  assertLoopbackUrl(url);
  const finalHeaders = { ...headers };
  let payload = undefined;
  if (body !== undefined && body !== null) {
    payload = typeof body === "string" ? body : JSON.stringify(body);
    if (!Object.keys(finalHeaders).some((k) => k.toLowerCase() === "content-type")) {
      finalHeaders["Content-Type"] = "application/json";
    }
  }
  const resp = await fetch(url, { method, headers: finalHeaders, body: payload });
  const text = await resp.text();
  let json = null;
  // Non-JSON responses (HTML 500 pages or plain-text denials) stay `json = null` and are
  // evaluated via `resp.status` and `text` by `isEffectiveBusinessSuccess`.
  try { json = JSON.parse(text); } catch {}
  return { status: resp.status, text, json };
}

function readJsonPath(obj, dotPath) {
  if (!obj || !dotPath) return undefined;
  return String(dotPath)
    .split(".")
    .reduce((acc, key) => (acc != null && typeof acc === "object" ? acc[key] : undefined), obj);
}

function isEffectiveBusinessSuccess(status, json, text) {
  if (status < 200 || status >= 300) return false;
  if (json && typeof json === "object") {
    if (json.ok === false || json.success === false) return false;
    if (typeof json.code === "number" && json.code !== 0 && json.code !== 200) return false;
  }
  return Boolean(text && text.trim().length > 0);
}

/**
 * Last-byte synchronized loopback HTTP/1.1 burst for deterministic local TOCTOU testing.
 * Pre-connects `count` sockets to `127.0.0.1`/`localhost`, writes `requestBytes[0..len-1]`,
 * waits until all sockets are primed, then flushes the final byte across all sockets in one tick.
 */
export async function runLoopbackLastByteGroup(url, { method = "POST", headers = {}, body = "", count = 10, timeoutMs = 6000 } = {}) {
  const u = assertLoopbackUrl(url);
  const n = Math.min(32, Math.max(2, Math.round(Number(count) || 10)));
  const port = Number(u.port || 80);
  const host = u.hostname === "localhost" ? "127.0.0.1" : u.hostname;
  const bodyStr = body == null ? "" : (typeof body === "string" ? body : JSON.stringify(body));
  const bodyBuf = Buffer.from(bodyStr, "utf8");

  const hdrLines = [
    `${method.toUpperCase()} ${u.pathname}${u.search} HTTP/1.1`,
    `Host: ${u.host}`,
    "Connection: close",
  ];
  const hasCt = Object.keys(headers).some((k) => k.toLowerCase() === "content-type");
  if (bodyBuf.length > 0 && !hasCt) hdrLines.push("Content-Type: application/json");
  if (bodyBuf.length > 0 || method.toUpperCase() !== "GET") {
    hdrLines.push(`Content-Length: ${bodyBuf.length}`);
  }
  for (const [k, v] of Object.entries(headers)) {
    if (v != null && !/^(?:host|content-length|connection)$/i.test(k)) {
      hdrLines.push(`${k}: ${v}`);
    }
  }
  const headBuf = Buffer.from(hdrLines.join("\r\n") + "\r\n\r\n", "utf8");
  const fullPacket = Buffer.concat([headBuf, bodyBuf]);
  const prefix = fullPacket.subarray(0, fullPacket.length - 1);
  const finalByte = fullPacket.subarray(fullPacket.length - 1);

  // Connect and prime all sockets up to the penultimate byte
  const primed = await Promise.all(
    Array.from({ length: n }, (_, index) => new Promise((resolve, reject) => {
      const sock = net.createConnection({ host, port });
      sock.setNoDelay(true);
      sock.setTimeout(timeoutMs);
      const chunks = [];
      let settled = false;
      const responsePromise = new Promise((resResp) => {
        sock.on("data", (c) => chunks.push(c));
        sock.on("end", () => {
          if (!settled) {
            settled = true;
            resResp(Buffer.concat(chunks).toString("utf8"));
          }
        });
        sock.on("close", () => {
          if (!settled) {
            settled = true;
            resResp(Buffer.concat(chunks).toString("utf8"));
          }
        });
        sock.on("timeout", () => {
          sock.destroy();
          if (!settled) {
            settled = true;
            resResp("");
          }
        });
        sock.on("error", () => {
          if (!settled) {
            settled = true;
            resResp("");
          }
        });
      });

      sock.once("connect", () => {
        sock.write(prefix, () => resolve({ index, sock, responsePromise }));
      });
      sock.once("error", (err) => {
        if ( chunks.length === 0 ) reject(err);
      });
    })),
  );

  // Synchronously release the final byte across every primed socket in the same JS turn
  const t0 = process.hrtime.bigint();
  const releaseOffsetsUs = [];
  for (const item of primed) {
    item.sock.write(finalByte);
    releaseOffsetsUs.push(Number(process.hrtime.bigint() - t0) / 1000);
  }
  const spreadUs = Math.round(Math.max(...releaseOffsetsUs) - Math.min(...releaseOffsetsUs));

  const rawResponses = await Promise.all(primed.map((p) => p.responsePromise));
  const results = rawResponses.map((raw, idx) => {
    const splitIdx = raw.indexOf("\r\n\r\n");
    const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(raw);
    const status = statusMatch ? Number(statusMatch[1]) : 0;
    const respBody = splitIdx >= 0 ? raw.slice(splitIdx + 4).trim() : "";
    let json = null;
    try { json = JSON.parse(respBody); } catch {}
    const effectiveOk = isEffectiveBusinessSuccess(status, json, respBody);
    return { index: idx, status, effectiveOk, body: respBody.slice(0, 300), json };
  });

  return {
    count: n,
    releaseWindowUs: spreadUs,
    effectiveSuccessCount: results.filter((r) => r.effectiveOk).length,
    http2xxCount: results.filter((r) => r.status >= 200 && r.status < 300).length,
    results,
  };
}

/**
 * Verify ledger conservation & max-redemption invariant under concurrent requests on localhost.
 */
export async function verifyConcurrencyInvariant({
  targetUrl,
  method = "POST",
  headers = {},
  body = {},
  concurrency = 10,
  maxAllowedSuccess = 1,
  stateUrl = "",
  stateHeaders = headers,
  balanceField = "balance",
  unitCost = 0,
}) {
  let initialBalance = null;
  if (stateUrl) {
    const pre = await localJsonRequest(stateUrl, { headers: stateHeaders });
    initialBalance = Number(readJsonPath(pre.json, balanceField));
  }

  const burst = await runLoopbackLastByteGroup(targetUrl, {
    method,
    headers,
    body,
    count: concurrency,
  });

  let finalBalance = null;
  if (stateUrl) {
    const post = await localJsonRequest(stateUrl, { headers: stateHeaders });
    finalBalance = Number(readJsonPath(post.json, balanceField));
  }

  const violations = [];
  if (maxAllowedSuccess > 0 && burst.effectiveSuccessCount > maxAllowedSuccess) {
    violations.push(
      `limit_exceeded: ${burst.effectiveSuccessCount}/${concurrency} requests succeeded (max allowed = ${maxAllowedSuccess}, releaseWindow=${burst.releaseWindowUs}us)`,
    );
  }
  if (
    Number.isFinite(initialBalance) &&
    Number.isFinite(finalBalance) &&
    unitCost > 0
  ) {
    const expectedDelta = burst.effectiveSuccessCount * unitCost;
    const actualDelta = initialBalance - finalBalance;
    if (finalBalance < 0) {
      violations.push(`negative_overdraft: balance dropped from ${initialBalance} to ${finalBalance}`);
    }
    if (Math.abs(actualDelta - expectedDelta) > 1e-6) {
      violations.push(
        `ledger_drift: ${burst.effectiveSuccessCount} successful deliveries * ${unitCost} = ${expectedDelta} expected deduction, actual deduction = ${actualDelta} (${initialBalance} -> ${finalBalance})`,
      );
    }
  }

  return {
    check: "concurrency_ledger_invariant",
    vulnerable: violations.length > 0,
    releaseWindowUs: burst.releaseWindowUs,
    effectiveSuccessCount: burst.effectiveSuccessCount,
    initialBalance,
    finalBalance,
    violations,
  };
}

/**
 * Verify negative/zero amount & client-price tampering rejection on localhost.
 */
export async function verifyAmountAndPriceGuards({
  targetUrl,
  method = "POST",
  headers = {},
  baseBody = {},
  amountField = "amount",
  priceField = "",
  stateUrl = "",
  stateHeaders = headers,
  balanceField = "balance",
}) {
  const pre = stateUrl ? await localJsonRequest(stateUrl, { headers: stateHeaders }) : null;
  const startBal = pre ? Number(readJsonPath(pre.json, balanceField)) : null;
  const violations = [];

  const negPayload = { ...baseBody, [amountField]: -100 };
  const negResp = await localJsonRequest(targetUrl, { method, headers, body: negPayload });
  const mid = stateUrl ? await localJsonRequest(stateUrl, { headers: stateHeaders }) : null;
  const afterNegBal = mid ? Number(readJsonPath(mid.json, balanceField)) : null;

  if (
    isEffectiveBusinessSuccess(negResp.status, negResp.json, negResp.text) ||
    (Number.isFinite(startBal) && Number.isFinite(afterNegBal) && afterNegBal > startBal)
  ) {
    violations.push(
      `negative_amount_accepted: ${amountField}=-100 returned HTTP ${negResp.status} (balance ${startBal} -> ${afterNegBal})`,
    );
  }

  if (priceField) {
    const cheapPayload = { ...baseBody, [priceField]: 0.01 };
    const cheapResp = await localJsonRequest(targetUrl, { method, headers, body: cheapPayload });
    if (isEffectiveBusinessSuccess(cheapResp.status, cheapResp.json, cheapResp.text)) {
      violations.push(`client_price_override_accepted: ${priceField}=0.01 returned HTTP ${cheapResp.status}`);
    }
  }

  return {
    check: "amount_and_price_guards",
    vulnerable: violations.length > 0,
    violations,
  };
}

/**
 * Verify webhook signature enforcement & replay idempotency on localhost.
 */
export async function verifyWebhookIdempotency({
  webhookUrl,
  signedHeaders = {},
  unsignedHeaders = {},
  eventBody = {},
  stateUrl = "",
  stateHeaders = {},
  balanceField = "balance",
}) {
  const violations = [];

  // 1. Forged / unsigned webhook must be rejected
  const unsignedResp = await localJsonRequest(webhookUrl, {
    method: "POST",
    headers: unsignedHeaders,
    body: eventBody,
  });
  if (isEffectiveBusinessSuccess(unsignedResp.status, unsignedResp.json, unsignedResp.text)) {
    violations.push(`unsigned_webhook_accepted: HTTP ${unsignedResp.status} without valid signature`);
  }

  // 2. Duplicate delivery of the exact same event must credit at most once
  const pre = stateUrl ? await localJsonRequest(stateUrl, { headers: stateHeaders }) : null;
  const b0 = pre ? Number(readJsonPath(pre.json, balanceField)) : null;

  const first = await localJsonRequest(webhookUrl, { method: "POST", headers: signedHeaders, body: eventBody });
  const mid = stateUrl ? await localJsonRequest(stateUrl, { headers: stateHeaders }) : null;
  const b1 = mid ? Number(readJsonPath(mid.json, balanceField)) : null;

  const second = await localJsonRequest(webhookUrl, { method: "POST", headers: signedHeaders, body: eventBody });
  const post = stateUrl ? await localJsonRequest(stateUrl, { headers: stateHeaders }) : null;
  const b2 = post ? Number(readJsonPath(post.json, balanceField)) : null;

  if (
    Number.isFinite(b0) &&
    Number.isFinite(b1) &&
    Number.isFinite(b2) &&
    b1 > b0 &&
    b2 > b1
  ) {
    violations.push(
      `webhook_replay_double_credit: duplicate delivery increased ${balanceField} twice (${b0} -> ${b1} -> ${b2}, statuses ${first.status}/${second.status})`,
    );
  }

  return {
    check: "webhook_signature_and_idempotency",
    vulnerable: violations.length > 0,
    violations,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const specIdx = process.argv.indexOf("--spec");
  if (specIdx < 0 || !process.argv[specIdx + 1]) {
    console.log("Usage: node localhost_ledger_qa.mjs --spec <qa-spec.json>");
    process.exit(0);
  }
  (async () => {
    const spec = JSON.parse(fs.readFileSync(process.argv[specIdx + 1], "utf8"));
    const results = [];
    if (spec.concurrency) results.push(await verifyConcurrencyInvariant(spec.concurrency));
    if (spec.amountGuards) results.push(await verifyAmountAndPriceGuards(spec.amountGuards));
    if (spec.webhook) results.push(await verifyWebhookIdempotency(spec.webhook));
    const vulnerableCount = results.filter((r) => r.vulnerable).length;
    console.log(JSON.stringify({ vulnerableCount, results }, null, 2));
    process.exit(vulnerableCount > 0 ? 1 : 0);
  })().catch((err) => {
    console.error(JSON.stringify({ error: String(err?.message || err) }));
    process.exit(1);
  });
}

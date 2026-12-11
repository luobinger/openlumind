#!/usr/bin/env node
/**
 * Attack Payload Dissector -> Auto-WAF + Permanent Regression Vaccine Generator,
 * plus IDN Homograph Phishing & Web3 Malicious Approval Inspector (`payload_vaccine.mjs`).
 *
 * 1) `synthesizePayloadVaccine`: extracts hostile attack payloads from captured HTTP logs/requests,
 *    classifies the exploit family, generates precision edge containment rules (Cloudflare WAF / Nginx),
 *    mutates the attacker's payload into 5 encoding-evasion variants, and outputs a runnable `node:test`
 *    regression suite so every attack permanently immunizes the repository.
 * 2) `inspectPhishingAndApproval`: catches Punycode / Cyrillic / visual-lookalike phishing domains and
 *    decodes EVM transaction calldata to block unlimited `approve(uint256::MAX)` / `setApprovalForAll`
 *    wallet-drainer signatures before a user signs.
 */
import fs from "node:fs";
import { domainToUnicode } from "node:url";

const ATTACK_SIGNATURES = [
  {
    family: "sql_injection",
    re: /(?:union\s+(?:all\s+)?select|or\s+['"]?1['"]?\s*=\s*['"]?1|sleep\(\d+\)|pg_sleep\(|information_schema|;\s*drop\s+table)/i,
    wafPattern: "(?i)(union\\s+(all\\s+)?select|information_schema|pg_sleep\\(|sleep\\(\\d+\\))",
  },
  {
    family: "path_traversal",
    re: /(?:\.\.\/|\.\.\\|%2e%2e%2f|%252e%252e|\/etc\/passwd|c:\\windows\\win\.ini)/i,
    wafPattern: "(?i)(\\.\\./|\\.\\.\\\\|%2e%2e|/etc/passwd|windows\\\\win\\.ini)",
  },
  {
    family: "ssrf_metadata",
    re: /(?:169\.254\.169\.254|metadata\.google\.internal|100\.100\.100\.200|file:\/\/\/|gopher:\/\/|dict:\/\/)/i,
    wafPattern: "(?i)(169\\.254\\.169\\.254|metadata\\.google\\.internal|gopher://|file:///)",
  },
  {
    family: "command_injection",
    re: /(?:;\s*(?:curl|wget|nc|bash|sh|whoami|id|cat\s+\/etc)|\|\s*(?:sh|bash)|\$\((?:curl|wget|cat|id|whoami))/i,
    wafPattern: "(?i)([;|`]\\s*(curl|wget|nc|bash|sh)\\b|\\$\\((curl|wget|cat|whoami))",
  },
  {
    family: "prototype_pollution_or_ssti",
    re: /(?:__proto__|constructor\.prototype|\{\{\s*7\s*\*\s*7\s*\}\}|\$\{jndi:)/i,
    wafPattern: "(?i)(__proto__|constructor\\.prototype|\\$\\{jndi:|\\{\\{.*\\*.*\\}\\})",
  },
];

/** Generate 5 deterministic encoding-evasion variants from an attacker's raw payload. */
export function buildEvasionVariants(rawPayload) {
  const p = String(rawPayload || "").trim();
  const singleUrl = encodeURIComponent(p);
  const doubleUrl = encodeURIComponent(singleUrl);
  const mixedCase = p
    .split("")
    .map((ch, idx) => (idx % 2 === 0 ? ch.toUpperCase() : ch.toLowerCase()))
    .join("");
  const commentSplit = p.replace(/\s+/g, "/**/");
  const nullPadded = `${p}%00`;
  return [...new Set([p, singleUrl, doubleUrl, mixedCase, commentSplit, nullPadded])];
}

function decodeAttackText(raw) {
  let cur = String(raw || "");
  const variants = [cur];
  let plusDecoded = cur.replace(/\+/g, " ");
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(plusDecoded);
      variants.push(next);
      if (next === plusDecoded) break;
      plusDecoded = next;
    } catch {
      break;
    }
  }
  return variants.join("\n");
}

/**
 * Dissect a captured attack HTTP request or log line, produce precision edge rules, and emit
 * a permanent `node:test` regression vaccine targeting localhost.
 */
export function synthesizePayloadVaccine({
  rawRequestOrLog = "",
  targetPath = "/api/search",
  method = "GET",
  paramName = "q",
} = {}) {
  const text = String(rawRequestOrLog || "");
  const searchable = decodeAttackText(text);
  let detectedFamily = "generic_malformed_payload";
  let wafRegex = "";
  let extractedPayload = text.trim();

  for (const sig of ATTACK_SIGNATURES) {
    const m = sig.re.exec(searchable);
    if (m) {
      detectedFamily = sig.family;
      wafRegex = sig.wafPattern;
      extractedPayload = m[0];
      break;
    }
  }

  // If input looks like a full URL query or raw HTTP request line, extract the parameter value cleanly
  const qMatch = /[?&]([^=&\s]+)=([^&\s]+)/.exec(text);
  const effectiveParam = qMatch ? qMatch[1] : paramName;
  const rawVector = qMatch ? decodeURIComponent(qMatch[2].replace(/\+/g, " ")) : extractedPayload;
  const variants = buildEvasionVariants(rawVector);

  const edgeRules = {
    cloudflareExpression: `(http.request.uri.path eq "${targetPath}") and (http.request.uri.query ~ "${wafRegex || detectedFamily}" or http.request.body.raw ~ "${wafRegex || detectedFamily}")`,
    nginxLocationGuard: `if ($request_uri ~* "${wafRegex || "\\.\\./"}") { return 400; }`,
  };

  const regressionTestCode = `import test from "node:test";
import assert from "node:assert/strict";

// Auto-synthesized Attack Vaccine (${detectedFamily}) from captured live attack vector
const VARIANTS = ${JSON.stringify(variants, null, 2)};

export async function verifyAttackVaccineOnLocalhost(baseUrl = "http://127.0.0.1:3000") {
  const u = new URL(baseUrl);
  if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") {
    throw new Error("vaccine_replay_restricted_to_localhost");
  }
  for (const vector of VARIANTS) {
    const target = new URL(${JSON.stringify(targetPath)}, baseUrl);
    target.searchParams.set(${JSON.stringify(effectiveParam)}, vector);
    const res = await fetch(target, { method: ${JSON.stringify(method)} });
    const body = await res.text();
    assert.notEqual(res.status, 500, \`Variant caused unhandled 500 crash: \${vector}\`);
    assert.doesNotMatch(body, /root:x:0:0:|SQL syntax|syntax error at or near|169\\.254\\.169\\.254/i);
  }
}

test("Attack vaccine blocks original exploit payload and 5 encoding-evasion variants", async (t) => {
  if (!process.env.VACCINE_TARGET_URL) {
    t.skip("Set VACCINE_TARGET_URL=http://127.0.0.1:<port> to run live replay");
    return;
  }
  await verifyAttackVaccineOnLocalhost(process.env.VACCINE_TARGET_URL);
});
`;

  return {
    detectedFamily,
    targetPath,
    parameter: effectiveParam,
    extractedVector: rawVector,
    variantCount: variants.length,
    variants,
    edgeRules,
    regressionTestCode,
  };
}

// Cyrillic / Greek visual confusables commonly abused in IDN homograph phishing domains.
const CONFUSABLE_MAP = {
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j", "ӏ": "l", "ԁ": "d", "ɡ": "g", "ν": "v", "ω": "w",
  "0": "o", "1": "l",
};

function skeletonOfDomainLabel(label) {
  return String(label || "")
    .toLowerCase()
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .split("")
    .map((ch) => CONFUSABLE_MAP[ch] || ch)
    .join("");
}

function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

/**
 * Inspect a URL for IDN Homograph / typosquatting phishing AND decode EVM transaction calldata
 * for unlimited token drainer approvals (`approve`, `setApprovalForAll`, `permit`).
 */
export function inspectPhishingAndApproval({
  url = "",
  trustedDomains = ["github.com", "google.com", "microsoft.com", "apple.com", "binance.com", "uniswap.org", "openlumind.one", "openai.com"],
  contractCallData = "",
} = {}) {
  const risks = [];

  if (url) {
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = String(url).split("/")[0].toLowerCase();
    }
    const isExactTrusted = trustedDomains.some((d) => host === d || host.endsWith(`.${d}`));
    if (!isExactTrusted && host) {
      const unicodeHost = domainToUnicode(host) || host;
      const hasNonAscii = /[^\x20-\x7e]/.test(unicodeHost);
      const isPunycode = host.includes("xn--");
      if (hasNonAscii || isPunycode) {
        risks.push({
          severity: "high",
          code: "idn_homograph_punycode_domain",
          detail: `host=${host} (unicode=${unicodeHost})`,
        });
      }
      const hostBase = unicodeHost.split(".").slice(-2).join(".");
      const skelHost = skeletonOfDomainLabel(hostBase.split(".")[0]);
      for (const td of trustedDomains) {
        const tdLabel = td.split(".")[0].toLowerCase();
        const skelTd = skeletonOfDomainLabel(tdLabel);
        if (hostBase !== td && (skelHost === skelTd || (tdLabel.length >= 5 && levenshtein(skelHost, skelTd) === 1))) {
          risks.push({
            severity: "high",
            code: "brand_impersonation_typosquat_phishing",
            detail: `host=${host} visually impersonates ${td}`,
          });
          break;
        }
      }
    }
  }

  if (contractCallData) {
    const hex = String(contractCallData).trim().toLowerCase().replace(/^0x/, "");
    const selector = hex.slice(0, 8);
    // ERC-20 approve(address spender, uint256 amount) -> 0x095ea7b3
    // ERC-20 increaseAllowance(address, uint256) -> 0x39509351
    if ((selector === "095ea7b3" || selector === "39509351") && hex.length >= 8 + 128) {
      const spender = "0x" + hex.slice(8 + 24, 8 + 64);
      const amountHex = hex.slice(8 + 64, 8 + 128);
      const isUnlimited = /^f{56,64}$/.test(amountHex);
      if (isUnlimited) {
        risks.push({
          severity: "high",
          code: "web3_unlimited_token_approval_drainer",
          detail: `selector=0x${selector}, spender=${spender}, allowance=UNLIMITED_UINT256_MAX`,
        });
      }
    }
    // ERC-721 / ERC-1155 setApprovalForAll(address operator, bool approved) -> 0xa22cb465
    if (selector === "a22cb465" && hex.length >= 8 + 128) {
      const operator = "0x" + hex.slice(8 + 24, 8 + 64);
      const approvedFlag = hex.slice(8 + 64, 8 + 128).endsWith("1");
      if (approvedFlag) {
        risks.push({
          severity: "high",
          code: "web3_nft_set_approval_for_all_drainer",
          detail: `operator=${operator}, approved=true (grants full collection transfer rights)`,
        });
      }
    }
    // EIP-2612 permit(...) offline signature drainer -> 0xd505accf
    if (selector === "d505accf") {
      risks.push({
        severity: "high",
        code: "web3_eip2612_offline_permit_signature",
        detail: "selector=0xd505accf (gasless token allowance delegation)",
      });
    }
  }

  return {
    safe: risks.length === 0,
    risks,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] || "vaccine";
  if (mode === "vaccine") {
    const payloadIdx = process.argv.indexOf("--payload");
    const raw = payloadIdx > 0 ? process.argv[payloadIdx + 1] : "GET /api/search?q=1'%20UNION%20SELECT%20password%20FROM%20users--";
    const outIdx = process.argv.indexOf("--out-test");
    const res = synthesizePayloadVaccine({ rawRequestOrLog: raw });
    if (outIdx > 0 && process.argv[outIdx + 1]) fs.writeFileSync(process.argv[outIdx + 1], res.regressionTestCode, "utf8");
    console.log(JSON.stringify({ ...res, regressionTestCode: "[emitted]" }, null, 2));
  } else if (mode === "phish") {
    const urlIdx = process.argv.indexOf("--url");
    const dataIdx = process.argv.indexOf("--calldata");
    console.log(
      JSON.stringify(
        inspectPhishingAndApproval({
          url: urlIdx > 0 ? process.argv[urlIdx + 1] : "",
          contractCallData: dataIdx > 0 ? process.argv[dataIdx + 1] : "",
        }),
        null,
        2,
      ),
    );
  }
}

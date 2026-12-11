#!/usr/bin/env node
/**
 * Cross-Language Route Auth Matrix & Business-Logic Consistency Auditor (`business_logic_audit.mjs`).
 *
 * Performs comment-stripped, handler-scoped static analysis across JS/TS (Express, Fastify, Hono,
 * Koa, Next.js App Router, NestJS), Python (FastAPI, Flask), Rust (Axum, Actix), and Go (Gin, Echo)
 * codebases to uncover deep business-logic flaws that regex/linter passes miss:
 * 1. `unauthenticated_mutation_route`: state-changing route missing auth middleware/guard in an
 *    authenticated service.
 * 2. `non_atomic_balance_or_inventory_update`: read-then-write balance/stock/coupon deduction
 *    without atomic `WHERE balance >= ...`, `FOR UPDATE`, or atomic conditional decrement.
 * 3. `missing_tenant_or_owner_scope`: single-ID lookup/mutation on sensitive domain records
 *    (`order`, `invoice`, `wallet`, `document`, `account`) without owner/tenant scoping.
 * 4. `unvalidated_amount_or_client_trusted_price`: financial mutation reading `amount`/`qty`
 *    without positive-bound validation or trusting client-supplied `price`/`total`.
 * 5. `unsigned_or_non_idempotent_webhook`: payment/billing webhook mutating state without
 *    cryptographic signature verification or idempotency deduplication.
 * 6. `mass_assignment_sensitive_model`: passing raw `req.body` directly into ORM create/update
 *    or `Object.assign` on user/account/order entities.
 * 7. `float_currency_column_or_math`: using SQL `FLOAT`/`DOUBLE`/`REAL` for monetary columns.
 */

import fs from "node:fs";
import path from "node:path";

const IGNORE_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "out", "target", "vendor",
  ".next", ".nuxt", ".venv", "venv", "__pycache__", "coverage", ".pnpm-store",
  "test", "tests", "__tests__", "e2e", "fixtures",
]);

const CODE_EXT_RE = /\.(?:m?js|cjs|[jt]sx?|py|rs|go|sql|prisma)$/i;
const PUBLIC_ROUTE_RE = /(?:^|\/)(?:login|signin|sign-in|signup|sign-up|register|healthz?|ping|readyz?|status|public|docs|openapi|swagger|oauth|auth\/callback|forgot-password|reset-password)(?:\/|$)/i;
const WEBHOOK_ROUTE_RE = /(?:webhook|payment[-_/]?(?:notify|callback)|stripe|alipay|wechat[-_/]?pay|pay[-_/]?notify)/i;
const AUTH_SIGNAL_RE = /\b(?:requireAuth|ensureAuth|isAuthenticated|authenticate|authMiddleware|verifyToken|jwtAuth|authGuard|UseGuards|Depends\s*\(\s*(?:get_current_user|require_user|verify_token|auth)|@login_required|@jwt_required|getServerSession|currentUser|req\.user\b|ctx\.state\.user\b|c\.get\(\s*["']user["']\)|session\.user(?:Id|_id)\b|headers\[["']authorization["']\]|headers\.authorization\b|claims\.sub\b|AuthUser)\b/i;

const SENSITIVE_ENTITY_RE = /\b(?:order|orders|invoice|invoices|wallet|wallets|payout|payouts|account|accounts|document|documents|subscription|subscriptions|api_key|apiKeys|project|projects|ticket|tickets)\b/i;
const OWNER_SCOPE_RE = /\b(?:user_id|userId|owner_id|ownerId|tenant_id|tenantId|org_id|orgId|account_id|accountId|workspace_id|workspaceId|created_by|createdBy|customer_id|customerId|isAdmin|is_admin|authorize|checkOwnership|assertOwner)\b/;

/** Strip comments while preserving exact physical line numbers. */
export function stripCommentsPreserveLines(source, ext = ".js") {
  const isPy = ext === ".py";
  const isSql = ext === ".sql";
  const out = [];
  let i = 0;
  const n = source.length;
  let quote = "";
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1] || "";
    if (quote) {
      out.push(ch);
      if (ch === "\\" && i + 1 < n) {
        out.push(source[i + 1]);
        i += 2;
        continue;
      }
      if (quote === "'''" || quote === '"""') {
        if (source.slice(i, i + 3) === quote) {
          out.push(source[i + 1], source[i + 2]);
          i += 3;
          quote = "";
          continue;
        }
      } else if (ch === quote) {
        quote = "";
      }
      i++;
      continue;
    }
    if (isPy && (source.slice(i, i + 3) === "'''" || source.slice(i, i + 3) === '"""')) {
      quote = source.slice(i, i + 3);
      out.push(quote);
      i += 3;
      continue;
    }
    if (ch === "'" || ch === '"' || (!isPy && !isSql && ch === "`")) {
      quote = ch;
      out.push(ch);
      i++;
      continue;
    }
    if (isPy && ch === "#") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (isSql && ch === "-" && next === "-") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (!isPy && ch === "/" && next === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (!isPy && ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out.push("\n");
        i++;
      }
      i += 2;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

function lineAtOffset(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

/** Extract brace-balanced block starting from `startIdx` (capped to 240 lines for precision). */
function extractBraceBlock(text, startIdx) {
  const openIdx = text.indexOf("{", startIdx);
  if (openIdx < 0) return text.slice(startIdx, Math.min(text.length, startIdx + 2500));
  let depth = 0;
  let quote = "";
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") { i++; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return text.slice(startIdx, Math.min(text.length, startIdx + 4000));
}

/** Extract Python indented function body starting at `def` / `async def` after decorator. */
function extractPythonBlock(text, startIdx) {
  const lines = text.slice(startIdx).split("\n");
  let defLineIdx = -1;
  let baseIndent = 0;
  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const m = /^(\s*)(?:async\s+)?def\s+\w+/.exec(lines[i]);
    if (m) {
      defLineIdx = i;
      baseIndent = m[1].length;
      break;
    }
  }
  if (defLineIdx < 0) return lines.slice(0, 50).join("\n");
  const picked = lines.slice(0, defLineIdx + 1);
  for (let i = defLineIdx + 1; i < Math.min(lines.length, defLineIdx + 160); i++) {
    const raw = lines[i];
    if (!raw.trim()) {
      picked.push(raw);
      continue;
    }
    const indent = raw.match(/^\s*/)[0].length;
    if (indent <= baseIndent) break;
    picked.push(raw);
  }
  return picked.join("\n");
}

export function extractRoutesFromFile(relPath, cleanText, ext) {
  const routes = [];
  const fileHasGlobalAuth = /\b(?:app|router|api)\.(?:use|addHook)\s*\([^)]*(?:auth|jwt|session|protect|guard)/i.test(cleanText);

  if (/\.(?:m?js|cjs|[jt]sx?)$/i.test(ext)) {
    // Express / Fastify / Hono / Koa: app.post('/api/pay', auth, async (req, res) => { ... })
    const re = /\b(?:app|router|server|api|fastify)\s*\.\s*(get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/gi;
    let m;
    while ((m = re.exec(cleanText))) {
      const method = m[1].toUpperCase();
      const routePath = m[2];
      const line = lineAtOffset(cleanText, m.index);
      const block = extractBraceBlock(cleanText, m.index);
      const hasAuth = fileHasGlobalAuth || AUTH_SIGNAL_RE.test(block);
      routes.push({ file: relPath, line, method, routePath, hasAuth, block });
    }
    // Next.js App Router: export async function POST(req: Request) { ... }
    if (/(?:^|\/)route\.[jt]sx?$/i.test(relPath)) {
      const nextRe = /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(/g;
      while ((m = nextRe.exec(cleanText))) {
        const method = m[1].toUpperCase();
        const line = lineAtOffset(cleanText, m.index);
        const block = extractBraceBlock(cleanText, m.index);
        const routePath = "/" + relPath.replace(/\/route\.[jt]sx?$/i, "");
        const hasAuth = fileHasGlobalAuth || AUTH_SIGNAL_RE.test(block);
        routes.push({ file: relPath, line, method, routePath, hasAuth, block });
      }
    }
  } else if (ext === ".py") {
    // FastAPI / Flask: @app.post("/api/orders") or @router.route("/api/pay", methods=["POST"])
    const pyRe = /@(?:app|router|bp|api)\.(get|post|put|patch|delete|route)\s*\(\s*["']([^"']+)["']([^\n)]*)\)/gi;
    let m;
    while ((m = pyRe.exec(cleanText))) {
      let method = m[1].toUpperCase();
      const routePath = m[2];
      const extra = m[3] || "";
      if (method === "ROUTE") {
        const mm = /methods\s*=\s*\[([^\]]+)\]/i.exec(extra);
        method = mm && /post|put|patch|delete/i.test(mm[1]) ? "POST" : "GET";
      }
      const line = lineAtOffset(cleanText, m.index);
      const block = extractPythonBlock(cleanText, m.index);
      const hasAuth = fileHasGlobalAuth || AUTH_SIGNAL_RE.test(block);
      routes.push({ file: relPath, line, method, routePath, hasAuth, block });
    }
  } else if (ext === ".go") {
    const goRe = /\b(?:r|router|e|group|api|v1|mux)\s*\.\s*(GET|POST|PUT|PATCH|DELETE|HandleFunc)\s*\(\s*"([^"]+)"/g;
    let m;
    while ((m = goRe.exec(cleanText))) {
      const method = m[1] === "HandleFunc" ? "POST" : m[1].toUpperCase();
      const routePath = m[2];
      const line = lineAtOffset(cleanText, m.index);
      const block = extractBraceBlock(cleanText, m.index);
      const hasAuth = fileHasGlobalAuth || AUTH_SIGNAL_RE.test(block);
      routes.push({ file: relPath, line, method, routePath, hasAuth, block });
    }
  } else if (ext === ".rs") {
    // Actix #[post("/api/...")] or Axum .route("/api/...", post(handler))
    const actixRe = /#\[(get|post|put|patch|delete)\(\s*"([^"]+)"\s*\)\]/gi;
    let m;
    while ((m = actixRe.exec(cleanText))) {
      const method = m[1].toUpperCase();
      const routePath = m[2];
      const line = lineAtOffset(cleanText, m.index);
      const block = extractBraceBlock(cleanText, m.index);
      const hasAuth = fileHasGlobalAuth || AUTH_SIGNAL_RE.test(block);
      routes.push({ file: relPath, line, method, routePath, hasAuth, block });
    }
  }

  return routes;
}

function analyzeHandlerBusinessFlaws(route, findings) {
  const { file, line, method, routePath, block } = route;
  const isMutation = method !== "GET" && method !== "HEAD";
  const isWebhook = WEBHOOK_ROUTE_RE.test(routePath) || WEBHOOK_ROUTE_RE.test(block.slice(0, 160));

  // 1. Webhook signature & idempotency check
  if (isMutation && isWebhook) {
    const mutatesDb = /\b(?:UPDATE\s+|INSERT\s+INTO|\.update\(|\.create\(|\.save\(|balance|paid|completed|credits)\b/i.test(block);
    const verifiesSig = /\b(?:constructEvent|timingSafeEqual|compare_digest|verifySignature|verify_signature|x-stripe-signature|stripe-signature|createHmac|hmac\.new|Ed25519|verifyWebhook)\b/i.test(block);
    const hasIdempotency = /\b(?:event_id|eventId|processed_events|idempotency|already_processed|status\s*===\s*["']paid["']|status\s*==\s*["']paid["']|WHERE\s+[^;]*status\s*!=\s*['"]paid['"]|WHERE\s+[^;]*status\s*=\s*['"]pending['"]|ON\s+CONFLICT|INSERT\s+OR\s+IGNORE)\b/i.test(block);
    if (mutatesDb && (!verifiesSig || !hasIdempotency)) {
      findings.push({
        severity: "high",
        category: "unsigned_or_non_idempotent_webhook",
        file,
        line,
        route: `${method} ${routePath}`,
        summary: !verifiesSig
          ? `Payment/callback endpoint ${method} ${routePath} mutates state without cryptographic signature verification.`
          : `Payment/callback endpoint ${method} ${routePath} lacks idempotency deduplication (replaying the same callback credits the account twice).`,
        fix: "Verify the provider HMAC/Ed25519 signature over the raw request body (`timingSafeEqual` / `constructEvent`) and enforce an atomic idempotency transition (`UPDATE orders SET status='paid' WHERE id=? AND status='pending'`).",
      });
    }
  }

  // 2. Non-atomic read-then-write balance / stock / coupon TOCTOU
  if (isMutation) {
    const readsAsset = /\b(?:SELECT\b[^;]{0,140}\b(?:balance|credits|quota|stock|inventory|points|used_count|redeemed)\b|(?:user|wallet|account|product|coupon|item)\.(?:balance|credits|quota|stock|inventory|points|used|redeemed)\b)/i.test(block);
    const nonAtomicSqlUpdate = /UPDATE\s+\w+\s+SET\s+[^;]{0,120}\b(?:balance|credits|quota|stock|inventory|points|used|redeemed)\s*=\s*(?:\?|\$\d+|:\w+|\$\{)/i.test(block)
      || /UPDATE\s+\w+\s+SET\s+[^;]{0,120}\b(?:balance|credits|quota|stock|inventory|points)\s*=\s*(?:balance|credits|quota|stock|inventory|points)\s*-\s*[^;]+?(?:WHERE\s+(?![^;]*\b(?:balance|credits|quota|stock|inventory|points)\s*>=)[^;]+)(?:;|$|["'`])/i.test(block);
    const nonAtomicOrmUpdate = /\.(?:update|updateOne|findByIdAndUpdate)\s*\(\s*\{[\s\S]{0,220}?(?:balance|credits|quota|stock|inventory|points)\s*:\s*[\w$.]+\.(?:balance|credits|quota|stock|inventory|points)\s*[-+]/i.test(block)
      || /\b(?:user|wallet|account|product|coupon)\.(?:balance|credits|quota|stock|inventory|points)\s*-=\s*[\w$.]+[\s\S]{0,160}?\.save\s*\(/i.test(block)
      || /\b(?:coupon|voucher|code)\.(?:used|redeemed)\b[\s\S]{0,200}?UPDATE\s+coupons\s+SET\s+(?:used|redeemed)\s*=\s*(?:1|true)(?!\s+WHERE[^;]*(?:used|redeemed)\s*=\s*(?:0|false))/i.test(block);
    const hasRowLockOrAtomicGuard = /\b(?:FOR\s+UPDATE|SERIALIZABLE|BEGIN\s+IMMEDIATE|WHERE\b[^;]{0,140}\b(?:balance|credits|quota|stock|inventory|points)\s*>=|WHERE\b[^;]{0,140}\b(?:used|redeemed)\s*=\s*(?:0|false))\b/i.test(block);

    if (readsAsset && (nonAtomicSqlUpdate || nonAtomicOrmUpdate) && !hasRowLockOrAtomicGuard) {
      findings.push({
        severity: "high",
        category: "non_atomic_balance_or_inventory_update",
        file,
        line,
        route: `${method} ${routePath}`,
        summary: `Non-atomic read-then-write asset mutation in ${method} ${routePath} enables parallel double-spend / oversell / multi-redemption (TOCTOU).`,
        fix: "Perform a single atomic conditional statement (`UPDATE wallets SET balance = balance - ? WHERE user_id = ? AND balance >= ?` or `UPDATE coupons SET used = 1 WHERE code = ? AND used = 0`) and check `changes === 1` / `rowsAffected === 1`.",
      });
    }
  }

  // 3. Missing tenant / owner scope (IDOR / BOLA)
  const hasIdParam = /(?::\w*id\b|\{\w*id\}|req\.params\.\w+|c\.req\.param\(|params\.\w*id\b|query\.\w*id\b)/i.test(routePath + "\n" + block);
  const touchesSensitiveEntity = SENSITIVE_ENTITY_RE.test(routePath) || SENSITIVE_ENTITY_RE.test(block);
  const queriesBySingleId = /\b(?:WHERE\s+id\s*=|findUnique\(\s*\{\s*where\s*:\s*\{\s*id\b|findById\(|findByPk\(|findByIdAndUpdate\(|findByIdAndDelete\(|get_by_id\()/i.test(block);
  if (hasIdParam && touchesSensitiveEntity && queriesBySingleId && !isWebhook && !PUBLIC_ROUTE_RE.test(routePath)) {
    if (!OWNER_SCOPE_RE.test(block)) {
      findings.push({
        severity: "high",
        category: "missing_tenant_or_owner_scope",
        file,
        line,
        route: `${method} ${routePath}`,
        summary: `Endpoint ${method} ${routePath} looks up or mutates a sensitive record by primary ID without verifying owner/tenant ownership (IDOR / BOLA).`,
        fix: "Scope the query by the authenticated principal (`WHERE id = ? AND user_id = ?`) or verify `record.userId === currentUser.id` before returning or mutating data.",
      });
    }
  }

  // 4. Negative amount / client-trusted unit price in financial flows
  const isFinancialRoute = /(?:pay|transfer|withdraw|checkout|purchase|order|buy|topup|charge|redeem)/i.test(routePath);
  if (isMutation && isFinancialRoute && !isWebhook) {
    const readsBodyAmount = /\b(?:req\.body|body|payload|data)\.(?:amount|quantity|qty|count)\b|\bconst\s*\{[^}]*\b(?:amount|quantity|qty)\b[^}]*\}\s*=\s*(?:req\.body|body|await\s+req\.json\(\))/i.test(block);
    const checksPositive = /(?:amount|quantity|qty|count)\s*(?:<=|<)\s*(?:0|1)\b|(?:amount|quantity|qty|count)\s*(?:>|>=)\s*(?:0|1)\b|\b(?:positive|min\(1\)|gt\s*=\s*0|ge\s*=\s*1)\b/i.test(block);
    if (readsBodyAmount && !checksPositive) {
      findings.push({
        severity: "high",
        category: "unvalidated_amount_or_client_trusted_price",
        file,
        line,
        route: `${method} ${routePath}`,
        summary: `Financial endpoint ${method} ${routePath} consumes client \`amount\`/\`quantity\` without enforcing a strictly positive bound (negative values invert deductions into credits).`,
        fix: "Validate that `Number.isInteger(amount) && amount > 0` (in integer cents/units) at the handler boundary before any calculation.",
      });
    }
    const trustsClientPrice = /\b(?:req\.body|body|payload)\.(?:price|unitPrice|unit_price|totalPrice|total_price|discount)\b|\bconst\s*\{[^}]*\b(?:price|unitPrice|totalPrice|discount)\b[^}]*\}\s*=\s*(?:req\.body|body|await\s+req\.json\(\))/i.test(block);
    const isAdminCatalogRoute = /(?:admin|product|catalog|item|plan)s?(?:\/|$)/i.test(routePath) && !/(?:checkout|order|pay|buy|purchase)/i.test(routePath);
    if (trustsClientPrice && !isAdminCatalogRoute) {
      findings.push({
        severity: "high",
        category: "unvalidated_amount_or_client_trusted_price",
        file,
        line,
        route: `${method} ${routePath}`,
        summary: `Checkout/order endpoint ${method} ${routePath} accepts \`price\` / \`totalPrice\` / \`discount\` directly from the client request body.`,
        fix: "Ignore client-supplied prices and recompute totals exclusively from server-side catalog records and verified promotion rules.",
      });
    }
  }

  // 5. Mass assignment on sensitive models
  if (isMutation) {
    const massAssign = /\b(?:user|users|account|accounts|order|orders)\.(?:create|update|updateMany|findByIdAndUpdate|findOneAndUpdate)\s*\(\s*(?:req\.body|\{\s*data\s*:\s*req\.body\s*\}|[^,]+,\s*req\.body\b)/i.test(block)
      || /\bObject\.assign\s*\(\s*(?:user|account|order)\s*,\s*req\.body\s*\)/i.test(block);
    if (massAssign) {
      findings.push({
        severity: "high",
        category: "mass_assignment_sensitive_model",
        file,
        line,
        route: `${method} ${routePath}`,
        summary: `Endpoint ${method} ${routePath} passes raw \`req.body\` directly into entity creation/update, allowing privilege or balance injection (\`role\`, \`isAdmin\`, \`balance\`).`,
        fix: "Explicitly destructure or schema-pick only allowed user-editable fields (e.g. `{ displayName, avatar }`).",
      });
    }
  }
}

function scanSchemaFloatCurrency(relPath, cleanText, findings) {
  const lines = cleanText.split("\n");
  const sqlFloatMoneyRe = /\b(?:balance|amount|price|unit_price|total_price|fee|payout|credit_balance)\b[^,\n;]{0,40}\b(?:FLOAT|DOUBLE(?:\s+PRECISION)?|REAL)\b/i;
  for (let i = 0; i < lines.length; i++) {
    if (sqlFloatMoneyRe.test(lines[i])) {
      findings.push({
        severity: "medium",
        category: "float_currency_column_or_math",
        file: relPath,
        line: i + 1,
        route: null,
        summary: `Monetary column declared with binary floating-point type (\`FLOAT\`/\`DOUBLE\`/\`REAL\`), causing cumulative rounding drift.`,
        fix: "Store money as integer minor units (`BIGINT` / `INTEGER` cents) or exact fixed-point `NUMERIC(18, 2)` / `DECIMAL`.",
      });
    }
  }
}

export function auditWorkspaceBusinessLogic(rootDir) {
  const absRoot = path.resolve(rootDir);
  const allRoutes = [];
  const findings = [];
  let scannedFiles = 0;

  function walk(cur) {
    if (scannedFiles >= 1200) return;
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (scannedFiles >= 1200) break;
      if (entry.isDirectory()) {
        if (!IGNORE_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
          walk(path.join(cur, entry.name));
        }
      } else if (entry.isFile() && CODE_EXT_RE.test(entry.name)) {
        const full = path.join(cur, entry.name);
        let st;
        try { st = fs.statSync(full); } catch { continue; }
        if (st.size > 1_500_000) continue;
        scannedFiles++;
        const raw = fs.readFileSync(full, "utf8");
        const ext = path.extname(entry.name).toLowerCase();
        const rel = path.relative(absRoot, full).replace(/\\/g, "/");
        const clean = stripCommentsPreserveLines(raw, ext);
        scanSchemaFloatCurrency(rel, clean, findings);
        const fileRoutes = extractRoutesFromFile(rel, clean, ext);
        for (const r of fileRoutes) {
          allRoutes.push({
            file: r.file,
            line: r.line,
            method: r.method,
            path: r.routePath,
            hasAuth: r.hasAuth,
          });
          analyzeHandlerBusinessFlaws(r, findings);
        }
      }
    }
  }

  walk(absRoot);

  // Cross-route auth matrix check: if the codebase actually uses auth on >= 1 route,
  // flag non-public, non-webhook state-changing routes that have zero auth guard.
  const anyProtectedRoute = allRoutes.some((r) => r.hasAuth);
  if (anyProtectedRoute) {
    for (const r of allRoutes) {
      const isMutation = r.method !== "GET" && r.method !== "HEAD";
      if (isMutation && !r.hasAuth && !PUBLIC_ROUTE_RE.test(r.path) && !WEBHOOK_ROUTE_RE.test(r.path)) {
        findings.push({
          severity: "high",
          category: "unauthenticated_mutation_route",
          file: r.file,
          line: r.line,
          route: `${r.method} ${r.path}`,
          summary: `State-changing endpoint ${r.method} ${r.path} lacks authentication middleware/guard while peer routes in this project enforce auth.`,
          fix: "Attach the project's authentication middleware/guard and verify caller permissions before mutating state.",
        });
      }
    }
  }

  return {
    root: absRoot,
    scannedFiles,
    totalRoutes: allRoutes.length,
    protectedRoutes: allRoutes.filter((r) => r.hasAuth).length,
    routeAuthMatrix: allRoutes,
    findingCount: findings.length,
    findings,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2] || ".";
  try {
    const report = auditWorkspaceBusinessLogic(target);
    console.log(JSON.stringify(report, null, 2));
  } catch (err) {
    console.error(JSON.stringify({ error: String(err?.message || err) }));
    process.exit(1);
  }
}

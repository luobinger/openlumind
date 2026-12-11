---
name: security-review
description: "Security and deep business-logic review of pending changes or an entire codebase/PR: cross-route auth coverage matrix, TOCTOU double-spend & inventory races, IDOR/BOLA tenant isolation, negative-amount/price tampering, webhook signature & idempotency flaws, mass assignment, injection, SSRF, XSS, secrets, crypto misuse, and vulnerable dependencies."
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Security & Business-Logic Review

Default scope: uncommitted changes plus this branch's commits that aren't on its base branch (`git` diff against the merge base, and the working tree). When the user names files, a directory, a PR, or asks for a full-project vulnerability & business-logic audit, review that entire target instead.

## Step 1: Run Deterministic Cross-File Business-Logic & Dependency Scanners First

Do not rely on manual reading alone — run the bundled static auditor and dependency vulnerability lookup right at the start (`read_skill` prints `<SKILL_DIR>` above):

1. **Cross-Language Route Auth Matrix & 7-Class Business-Logic Auditor (`business_logic_audit.mjs`):**
   ```bash
   node "<SKILL_DIR>/scripts/business_logic_audit.mjs" <target_dir_or_root>
   ```
   - Extracts every HTTP route across JS/TS (Express, Fastify, Hono, Koa, Next.js, NestJS), Python (FastAPI, Flask), Rust (Axum, Actix), and Go (Gin, Echo), builds a **route authentication coverage matrix**, and flags:
     - `unauthenticated_mutation_route` (state-changing route missing auth middleware while peer routes enforce auth);
     - `non_atomic_balance_or_inventory_update` (read-then-write balance/stock/coupon TOCTOU without atomic `WHERE balance >= ...` or row lock);
     - `missing_tenant_or_owner_scope` (IDOR/BOLA lookup or update by primary ID without `userId`/`tenantId` binding);
     - `unvalidated_amount_or_client_trusted_price` (missing `amount > 0` check or trusting client-supplied `price`/`discount`);
     - `unsigned_or_non_idempotent_webhook` (payment/billing callback missing signature verification or idempotency guard);
     - `mass_assignment_sensitive_model` (`req.body` passed straight into ORM create/update on user/account/order models);
     - `float_currency_column_or_math` (binary `FLOAT`/`DOUBLE` used for money).
   - If `opengrep` / `semgrep` is installed on the machine, you may also run taint rules alongside `business_logic_audit.mjs`.

2. **Locked Dependency Vulnerability Check (`lookup`):**
   - When auditing a project or whenever a manifest/lockfile changed, call `lookup(source="osv", path="<project_or_lockfile>")` (and `source="cve"` for named CVEs). If network access fails, report `"not checked"` — never `"no known vulnerabilities"`.

## Step 2: Trace Both Ends & Verify Deep Technical + Financial Invariants

For every candidate from `business_logic_audit.mjs` plus your own code reading, inspect both entry point and sink with `read_file`:

- **Technical Security Classes:**
  - Injection: SQL / NoSQL, shell commands, template strings, LDAP, ReDoS.
  - Path traversal (`..`, absolute paths, symlinks, archive zip-slip), writes outside intended directories.
  - SSRF: server requests to user-controlled URLs, redirect bypasses, metadata IPs.
  - XSS / prototype pollution / unsafe deserialization / open redirects.
  - Cryptography & Secrets: hardcoded keys or private keys in client bundles, MD5/SHA-1 password hashes, non-constant-time HMAC comparisons, predictable tokens.
- **Financial & Stateful Business-Logic Invariants:**
  - **Conservation of Value (Iron Ledger):** can concurrent requests (`SELECT` then `UPDATE`), negative numbers, zero quantities, float rounding (`0.1 + 0.2`), or repeated callbacks create balance, credits, coupons, or inventory out of thin air?
  - **Workflow State Machine Integrity:** can a caller skip payment and hit fulfillment/download directly, replay a refund/webhook twice, or disconnect mid-stream (SSE/LLM streaming) before post-stream billing executes?
  - **Multi-Tenant Isolation:** does every read, update, export, and delete bind the resource ID to the authenticated session's `user_id` / `tenant_id`?

## Step 3: Live Localhost Verification (When the Target Service Runs Locally)

When auditing a runnable project in the user's workspace (or a local test instance on `127.0.0.1` / `localhost` — **never** fire automated test traffic at external third-party production sites):

- **Barrier Concurrency & Ledger Conservation Check:** use `http_request` with `concurrency_check: 10` on `http://127.0.0.1:<port>/...` (with named slots like `session="slot:user_a"`), or run `node "<SKILL_DIR>/scripts/localhost_ledger_qa.mjs" --spec <spec.json>` to verify pre/post balance conservation under last-byte synchronized parallel requests, negative amounts, and duplicate webhook deliveries.
- **Multi-Identity IDOR Differential Check:** seed `slot:user_a` and `slot:user_b` via `http_request`, then call `capture(action="auth_matrix", url="http://127.0.0.1:<port>/api/orders/101", slots=["user_b", "anon"])` to get high-signal IDOR proof with soft-200 denials automatically filtered out.

## Step 4: Report Every Real Finding via `report_findings` (No Artificial Cap)

- Report **all** confirmed vulnerabilities via `report_findings` — never truncate a security audit at 5 items when more verified vulnerabilities exist.
- Severity levels:
  - `high`: unauthenticated RCE/data leak/account takeover, financial double-spend/free-money/price tampering, or confirmed cross-tenant IDOR on sensitive data;
  - `medium`: requires specific preconditions or authenticated non-trivial setup;
  - `low`: defense-in-depth hardening.
- Every finding must include exact `file`, `line`, concrete `failure_scenario` (exact input/sequence and attacker gain, plus live localhost proof when verified), and actionable remediation in `detail`. Do not modify project files unless the user asked to fix them.

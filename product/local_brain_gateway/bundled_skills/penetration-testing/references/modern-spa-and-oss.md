# Modern SPA Unpacking, Client Signing Hijack & Open-Source Fork Auditing

Read this reference when the target includes a Vite / Next.js / Webpack SPA, an independent admin console, obfuscated request signing (`x-sign`), or an open-source fork (New-API / One-API / Dify / Casdoor / Grafana / Keycloak).

---

## 1. Never Static-Grep Minified SPA Bundles in a Loop

Modern Vite / Webpack SPAs split routes into dozens of hashed chunks and assemble `baseURL` via runtime config or same-origin reverse-proxy prefixes. Running `grep -o` or ad-hoc regex scripts 15 times on minified JS wastes context and misses runtime reality.

### 3-Second Live Truth Workflow
1. **Unpack lazy chunks & SSR state in one native call**:
   - `browser(action="api", op="chunk_recon", url="https://admin.target.example")` — concurrently pulls unloaded Webpack/Vite/Next.js lazy chunks from the runtime manifest, lists privileged `/api/admin/*` endpoints, adjacent JSON keys, client-side role flags, and real SourceMap v3 leaks (automatically discarding SPA HTML 200 fallbacks).
   - `browser(action="api", op="hydrate", url="https://target.example")` — extracts `__NEXT_DATA__`, Next.js RSC Flight `self.__next_f.push`, Nuxt 3 `devalue` state, and Apollo caches with zero extra requests.
2. **Capture the real login / API packet directly**:
   - Start isolated MITM capture: `capture(action="start", mode="isolated_browser")` (or navigate with `browser` and call `browser(action="network")`).
   - Fill a dummy credential (`test@example.com` / `WrongPass123!`) and click Submit once.
   - Read `capture(action="flows", inspect_target=true)` — within 3 seconds you have the **exact backend host, path prefix, Content-Type, CSRF/custom headers (`X-Admin-Key`, `X-Tenant-Id`), and response envelope**.
3. **Full permission & route tree extraction** (when auditing a large multi-route admin SPA):
   - Use `<SKILL_DIR>/scripts/api-recon/harvest_static.py` and `runtime_harvest.js` (see `<SKILL_DIR>/scripts/api-recon/reference.md`) to neutralize client-side router guards (`isLogin` / `interceptors.response`) and harvest every lazy-rendered admin view's API calls.

---

## 2. Client-Side Encryption & Request Signing (`x-sign` / Encrypted Envelope)

Never guess HMAC secrets or reverse-engineer 5 MiB VMP/obfuscated bundles online by sending bad signatures (triggers anti-fraud rate limits immediately).

1. **Pinpoint the signing frame without tripping anti-DevTools timers**:
   - `browser(action="probe", op="trace_sign", xhrUrl="/api/", signHeader="x-sign")`
   - Hooks `setRequestHeader`, `fetch`, and `SubtleCrypto` synchronously with zero debugger pause, returning the exact non-vendor signing function and a `±180`-char column snippet.
2. **Mount the private Webpack/Vite signing closure as a local HTTP RPC service**:
   - `browser(action="probe", op="webpack_hook", search="x-sign", exposeRpc="sign")` (or `browser(action="rpc", op="expose", name="sign", expression="window._signFn")`).
   - Now `capture(action="replay", id=..., sign_rpc="sign", diff_probe=true, mutations=[...])` or external fuzzers sign every mutated payload through the real browser closure over `127.0.0.1`!
3. **Verify offline before live replay**:
   - If reconstructing a signing algorithm in Python, validate against a captured 200 OK flow via `capture(action="diff", id=A, compare_id=B)` / `capture(action="verify_sign")` until 100% byte-identical offline before sending a single live probe.

---

## 3. Open-Source Systems & Rebranded Forks (New-API / One-API / AI Gateways / Panels)

Targets frequently rebrand open-source gateways (e.g., renaming `New-API` / `One-API` / `Sub2API` / `Casdoor` / `Dify`). Blindly fuzzing endpoints on an open-source codebase is amateur — **you have the entire source code on GitHub**.

### Exact Upstream Differential Playbook
1. **Extract exact version & build metadata**:
   - Hit `/api/status` (New-API / One-API), `/api/config`, `/api/version`, or inspect frontend chunk copyright/footer strings and JSON field signatures (`quota_per_unit`, `turnstile_check`, `linuxdo_oauth`, `aff_code`).
2. **Query upstream advisories & security commits**:
   - Run `lookup(source="cve", query="<project>")` / `lookup(source="osv", query="<package>")` and `repo(action="issues"|"pulls", owner="...", repo="...", query="security OR bypass OR injection OR auth")`.
   - Diff the target's `version` against upstream security fixes!
3. **High-yield invariant checks on AI Gateway / Relay forks (New-API / One-API family)**:
   - **Public `/api/status` & OAuth binding**: Check if registration/OAuth binding (`github_oauth`, `oidc`, `linuxdo`, `wechat_login`) allows account takeover via unverified email collision or predictable state.
   - **Self-registration & verification race**: Check `POST /api/user/register` without `verification_code` when email verification is misconfigured, or mass-assignment of `role`, `group`, `quota`, `aff_code` bonus loops.
   - **Token & Relay SSRF / Billing differential**: Using a registered regular user token (`sk-...` or session cookie), check `/api/token/`, `/api/user/self`, `/api/topup` (payment callback signature / negative or zero amount / currency precision), and custom channel / webhook URL testing endpoints for SSRF to `169.254.169.254` or internal `127.0.0.1` services (verify blind callbacks via `capture(action="oob")`).
   - **Cross-service secret / session reuse**: Check if the main business app and the aggregation gateway share the same Redis/DB or JWT/session secret, or if `Access-Token` generated in one panel authenticates privileged routes on the sibling subdomain.

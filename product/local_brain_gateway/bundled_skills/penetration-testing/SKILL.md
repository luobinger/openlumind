---
name: penetration-testing
description: "Full-spectrum offensive security: reconnaissance, scanning, exploitation, post-exploitation, lateral movement, persistence, evasion, and reporting. Covers web app attacks (injection, auth bypass, deserialization, SSRF, SSTI, upload bypass, race conditions, GraphQL, WebSocket), network attacks (ARP/DNS poisoning, MITM, relay, tunneling, pivoting), Active Directory (Kerberoasting, AS-REP, DCSync, Pass-the-Hash, Golden/Silver Ticket), wireless (WPA/WPA2 cracking, evil twin, deauth), cloud (AWS/Azure/GCP misconfig, IMDS, S3 enumeration), mobile (APK decompile, SSL pinning bypass, Frida hooking), social engineering, physical security, C2 frameworks, and CTF methodology. Use when the user asks to pentest, find vulnerabilities, red team, solve CTF, or do security testing."
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Authorized Security Assessment & Verification State Machine

Execute security assessments as a disciplined, evidence-driven state machine. Never burn 50+ turns running blind `curl`/`grep` loops in `bash`, never pause to ask the user for routine reconnaissance decisions you can verify directly, and never alter the host machine's system VPN/proxy node.

---

## Stage 0: 15-Second Concurrent Surface & Runtime Mapping (Mandatory First Move)

Before probing individual parameters, map all live surfaces in one pass:

1. **Run the zero-dependency 15-second surface mapper** (`<SKILL_DIR>` = `资源基准目录` above):
   - `python3 "<SKILL_DIR>/scripts/fast_recon.py" "<target>" --out .openlumind/captures/fast_recon.json`
   - Runs immediately on stdlib Python 3.9+ (even while `skill-runtime` background packages are still installing). Discovers live subdomains, CORS-exposed custom auth headers (`X-Admin-Key`, `X-Api-Key`), framework/OSS fingerprints (`Vite`, `Next.js`, `New-API`/`One-API`, `Grafana`), verified SourceMap v3 leaks (filtering SPA HTML 200 fallbacks), and `/api/status` or `/openapi.json` metadata.
2. **SPA & Independent Admin Console Rule — Zero Static-Grep Loops**:
   - Modern Vite / Webpack / Next.js bundles split routes across hashed lazy chunks and resolve `baseURL` at runtime. **NEVER run `grep`/regex loops >2 times on downloaded minified JS** trying to guess backend URLs.
   - Instead, get ground truth in 3 seconds:
     - `browser(action="api", op="chunk_recon", url="...")` — concurrently unpacks unloaded lazy chunks from the runtime manifest, extracting privileged `/api/admin/*` routes, parameter keys, role flags, and real SourceMaps.
     - `browser(action="api", op="hydrate", url="...")` — extracts SSR state (`__NEXT_DATA__`, RSC Flight `__next_f`, Nuxt `devalue`, Apollo cache) with zero extra requests.
     - Or start `capture(action="start", mode="isolated_browser")`, open the login/console page in `browser`, submit one dummy form action, and read `capture(action="flows", inspect_target=true)` to see the exact live `baseURL`, headers, and JSON envelope.
   - For deep multi-route webpack permission trees, run `<SKILL_DIR>/scripts/api-recon/harvest_static.py` and `extract_route_map.py`.

---

## Stage 1: Parallel Per-Surface Decomposition (`run_subagent`)

When Stage 0 reveals **2 or more distinct subsystems** (e.g., main business API `api.*`, separate admin SPA `admin.*`, rebranded OSS gateway `aggregation.*`, or SSO service):

- **Do NOT serialize every surface in a single 100-step context.**
- Dispatch `run_subagent(role="security")` in parallel (1 subagent per surface, up to 4 concurrent tasks), giving each subagent:
  1. Its exact `origin`, fingerprints, and CORS/JS clues from `fast_recon.json`;
  2. Specific trust invariants to verify (using read-only `browser` observation/`chunk_recon`/`hydrate`, `http_request` `GET`/`HEAD`, `capture(action="flows"|"diff"|"dissect")`, and `lookup(source="cve"|"osv")`);
  3. Required return format: confirmed endpoints, auth boundary observations, and candidate leads with exact reproduction parameters for main-agent verification.

---

## Stage 2: Native Precision Primitives & Trust-Invariant Verification

Prioritize built-in Rust/CDP primitives over ad-hoc shell wrappers:

- **Traffic Interception, Multi-Role Differential & OOB (`capture`)**:
  - `capture(action="start", mode="isolated_browser")` captures HTTP/HTTPS + WebSocket frames into `.openlumind/captures/`; `capture(action="ssl_tap", target="...")` hooks TLS cleartext in memory for pinned clients.
  - `capture(action="flows", inspect_target=true)` decodes target JWT claims (`role`, `is_admin`, `uid`) and dynamic signing headers (`x-sign`, `x-csrf-token`) while keeping IDE credentials redacted.
  - `capture(action="diff", id=A, compare_id=B)` isolates nonces/CSRF/privilege fields; `capture(action="rules", rules=[...])` hot-patches request headers or response fields live.
  - **1-Click BOLA / IDOR Matrix**: Bind isolated test identities via `http_request(url="...", session="slot:user_a")`, `session="slot:user_b"`, and `session="slot:anon"`, then run `capture(action="auth_matrix", id=FLOW_ID, slots=["user_b", "anon"])` (auto-filters HTTP 200 soft denials and `/me` self-routes, flagging `VULNERABLE_IDOR_CONFIRMED` only on real cross-account data leaks).
  - **Dual-Baseline Denoised Probing**: `capture(action="replay", id=FLOW_ID, diff_probe=true, mutations=[...])` captures dual unmodified baselines, masks dynamic `requestId`/`timestamp` fields, and surfaces genuine boolean/status/structure/latency differentials.
  - **Blind OOB Verification**: `capture(action="oob", op="start")` provisions a live correlation domain (`*.oast.*`); poll via `capture(action="oob", op="poll")` for deterministic DNS/HTTP callback proof on blind SSRF/webhook/parser sinks.
- **Browser-Grade TLS/H2, Concurrency & In-Page Closure Bridge (`http_request` + `browser`)**:
  - `http_request(..., impersonate="chrome", follow_redirects=false)` preserves genuine browser H2 `SETTINGS`/ALPN fingerprint and catches 301/302 header/cookie leaks; `body_hex` / `body_b64` sends binary Protobuf/MessagePack frames.
  - On authorized local/loopback targets (`127.0.0.1` / `localhost`), `http_request(..., method="POST", concurrency_check=12)` uses `tcp_last_byte_sync` single-packet barrier release to verify TOCTOU race conditions (coupons, balance/quota double-spend) while separating `businessSuccessCount` from soft denials.
  - `browser(action="api", op="crawl_stream", url="...", pages=50, concurrency=8, saveTo="...")` inherits live CDP clearance cookies into a Rust H2 pipeline.
  - **Client Signing & Anti-Debug-Safe Hooking**: Never brute-force signatures online. Use `browser(action="probe", op="trace_sign", xhrUrl="/api/...", signHeader="x-sign")` to locate the signing frame with zero debugger pause, `browser(action="probe", op="webpack_hook", search="x-sign", exposeRpc="sign")` (or `browser(action="rpc", op="expose", ...)`) to mount the in-page signing closure onto `127.0.0.1` for `capture(action="replay", sign_rpc="sign")`, and `capture(action="verify_sign")` to confirm 100% offline vector parity first.
- **Open-Source Fork Differential (`lookup` + `repo`)**:
  - Whenever fingerprinting identifies an open-source system or rebranded fork (e.g., `New-API`, `One-API`, `Dify`, `Casdoor`, `Grafana`), query `lookup(source="cve"|"osv")` and `repo(action="issues"|"pulls")` against the exact `/api/status` version instead of blind path guessing.

---

## Stage 3: 3-Strike Anti-Spin Pivot & Deterministic Proof Gate

1. **3-Strike Hard Pivot**:
   - Hit 3 consecutive identical `401`/`403`/`429`/WAF/signature blocks on the same endpoint (via `http_request`, `capture`, or `bash` `curl`)? **Stop probing that endpoint immediately.** Switch axis: move to an unprobed sibling surface, switch from raw HTTP to live `browser` + `capture`, test authenticated low-privilege `auth_matrix` differentials, or audit upstream OSS code for the detected version.
2. **Deterministic Evidence Gate (`report_findings`)**:
   - Every `critical` or `high` finding submitted to `report_findings` MUST include reproducible runtime proof (`VULNERABLE_IDOR_CONFIRMED` cross-slot diff, `diff_probe` paired boolean/status delta, verified version-matched reproduction output, or `*.oast.*` OOB callback record).
   - Exposed headers (e.g. `Access-Control-Allow-Headers: X-Admin-Key`), unverified version matches, or unreachable admin routes without auth bypass proof MUST be reported as `low`/`info` or `[待核实攻击面]`, never inflated to `high`/`critical`.

---

## On-Demand Deep Playbooks (Read Only When Needed)

Do not load all references upfront; `read_file` only the playbook matching your active surface:
- **Modern SPA unpacking, signing RPC hijack & OSS/New-API gateway forks**: `<SKILL_DIR>/references/modern-spa-and-oss.md`
- **BOLA/IDOR matrix, cross-surface JWT, parser differentials, `diff_probe` & TOCTOU races**: `<SKILL_DIR>/references/web-api-exploitation.md`
- **Origin IP behind CDN, cloud/git exposures & container/host post-verification triage**: `<SKILL_DIR>/references/infra-cloud-post.md`

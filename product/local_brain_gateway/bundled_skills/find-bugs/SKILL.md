---
name: find-bugs
description: "用户要你找问题时读：「看看有什么 bug」「检查一下项目」「哪里有问题」「帮我 review」「有没有漏洞」，或者要修一个还没复现出来的 bug。讲先把项目跑起来再读代码、按缺陷类别排查、每条都复现确认了再报告、修完用同一个复现验证，后面附完整的缺陷与漏洞分类目录。问看法、要评价（「你觉得我的项目怎么样」「写得如何」）不用读：读过说明和主要代码，说你的判断就行。修一个已经给了报错信息的具体问题也不用读。"
---

〔安全与深层业务逻辑审计武器库〕排查漏洞与业务逻辑缺陷时可直接调用本机内置工具：① 跨语言路由鉴权覆盖矩阵与 7 类商业死穴静态扫描、本地回环（仅限 127.0.0.1 / localhost）事务并发与账本守恒实测：这两个脚本随 security-review 技能分发，先用 `read_skill("security-review")` 取回技能目录，再运行该目录下的 `scripts/business_logic_audit.mjs <目录>` 与 `scripts/localhost_ledger_qa.mjs --spec <spec.json>`；② 本地回环事务并发与账本守恒快速实测亦可直接用 `http_request(..., session="slot:user_a", concurrency_check=10)`；③ 多身份自动换牌越权差分：用 `capture(action="auth_matrix", url="http://127.0.0.1:<port>/...", slots=["user_b", "anon"])`，或用 `http_request` 分别带不同 `session="slot:<name>"` / `cookie` / `headers` 请求本地接口对比状态码与响应体，需要重放时用 `capture(action="start")` 录一次再 `capture(action="replay")`；④ 锁文件依赖漏洞一键核查：`lookup(source="osv", path=".")`。

# Finding bugs in a project

The deliverable is a short list of real defects that matter to this user, each one shown to happen — not a tour of the code, not a list of things that might be wrong, and not everything a checklist can match.

## 0. Settle the scope and the setting
Before you run or read anything, settle two things and keep both in front of you until the report is written:
- The scope: the feature, page, file or symptom the user named. If they named none, the whole project, weighted toward its main features and what changed recently.
- The setting: who uses this program, where it runs and who can reach it — the owner alone on their own machine, a team on an internal network, anyone on the internet — and what would hurt: wrong results, data lost or leaked, money, an account taken over. The README and how the program starts usually say; when they don't, assume the most likely setting for this kind of program and name it in the report.
Both decide what goes into the report (step 4). When you dispatch sub-agents, each gets the user's own words, the scope and the setting.

## 1. Run it before you read the code
Find how the project is started and checked — README, package.json scripts, Makefile, CI config, .openlumind/verify.md, existing tests; read those one or two files before you run anything — and run what exists: tests, type-checker or linter, build. When the question is about vulnerabilities, also run the security and dependency checks the toolchain or the project already has (npm audit, go vet, an installed gosec, bandit or semgrep), and — when your lookup tool lists osv as a source — lookup with source=osv and path set to the project folder, which checks every locked dependency against known vulnerabilities in one call: what they print are leads to confirm, not findings. Then start the program exactly as it ships — the data, config and files already in the repository, nothing seeded or swapped in by you, because that is the state a new user gets — and wait until it answers: if you have the preview tool, preview start runs it and waits for its port; otherwise start it in a terminal and wait for its address in the output. Anything that talks to the running program — a health or smoke check, an end-to-end script, a page, an endpoint — comes after that, never in the same batch as the start: sent earlier, it only reports that nothing is listening. Then exercise its main paths with a normal input and an edge input: open the pages, call the endpoints, run the commands. If starting it would change the machine — install a certificate or a service, need administrator rights, rewrite system or network settings, send messages or payments — don't start it: build it, run its tests, and say in the report that it was not launched. Only after that, set up your own data for the cases you want to probe. A crash, an error status, a console error or a wrong number on a path you exercised is a lead, and it tells you where to read. What the project's own tests, linters, type-checkers, audits and scanners print is a lead too: it reaches the report only as a defect you confirmed behind it, inside the scope.

## 2. Check the code against what it promises
Collect the rules the project states — in the README, docs, comments, names and UI text: units and rounding, which counts start at 0 or 1, inclusive or exclusive limits, what delete or edit must do, who may do what. For each rule, read the code that implements it and check that it holds at the boundary.

## 3. Sweep by defect class
Go class by class over the code paths the scope runs through, including files nobody mentioned when such a path runs through them:
- boundaries: off-by-one in loops, slices and pagination; empty, single and full collections; first and last day of a month; 0- vs 1-based indexes and months
- units and arithmetic: money in floating point, rounding in the wrong place, integer division, time zones, date parsing
- types and identity: ids compared across string and number, truthiness of 0 and "", values whose type changes through JSON or query strings
- state: shared mutable objects reused across calls, module-level caches, mutated arguments or defaults, id generation that can repeat
- async and concurrency: a missing await, unhandled rejections, read-modify-write on a file or record without serialisation, check-then-act races
- first run and failure paths: missing or empty files, missing config, swallowed errors, crashes on bad input, partial writes
- input reaching a sink: user text into HTML (XSS), file paths (traversal), shell, SQL or templates; a route missing its authorization check; secrets in code or logs
The full defect and vulnerability catalogue follows this guide; use the sections that apply to this stack and this setting and skip the rest silently.

## 4. Confirm before you report
Show each suspect with the smallest thing that triggers it — a one-line script, a request, a test case — and keep the command and its output. The trigger runs the project's own code the way the program reaches it (its entry point, its wiring, its data); a script that re-creates the logic only shows that your copy has the bug. Argue the other side once (is the input really reachable, does a caller already guard it) and keep only what survives. Then keep only what matters here: a defect in the scope that, in this setting, hurts a real user of this program — a wrong result, data lost or leaked, money, an account — on a path real use takes. The setting rules things out: a program only its owner runs on their own machine has no remote attacker, and input from its own command line, environment or config files is the owner's own; an API that authenticates with a header and not a cookie has no CSRF. What only hardens against a theoretical attacker, what only a linter or a style guide objects to, and everything under "Not findings" in the catalogue stays out of the report even when it is true. A suspect you could not trigger, and that would matter here if real, goes into a separate "unconfirmed" list together with what would confirm it; it is never presented as a bug.

## 5. Report
One entry per confirmed bug, most severe first, at most five: where (file:line), what goes wrong for the user, the evidence (command → output), and the fix — in one sentence, or what you changed if you fixed it. If you confirmed a serious defect outside the scope — data lost, money, an account or private data exposed in this setting — add it in one line after the list: the user asked about something else but should know it exists. Then the unconfirmed list, one line each, at most three. Nothing else you noticed goes in: no minor issues, style notes or hardening tips. No praise and no tour of the code; one closing line naming what you covered and what you did not — one pass never finds everything.

## Fixing
Asking what is wrong with a project is asking for the list. The report is the deliverable: end the turn with it, with no code changes and no offer to make them. The user reads it and picks what to fix ("fix them", "fix 1 and 3"); a long turn that patches everything first leaves nothing to read if they stop it halfway. Fix in the same turn only when the request itself asks for fixing ("find and fix the bugs") or a follow-up does. When you fix, fix each bug at its cause, re-run that bug's own reproduction to show it is gone, run the project's checks once at the end, and report what was wrong and what you changed. When the same bug survives two fix attempts, stop patching it yourself: hand it to a debugger engineer (run_worker, role debugger) with the original symptom, the reproduction, what you changed and what you already ruled out. A fresh context does not inherit the theory that has failed twice — debugging effectiveness falls off sharply after two or three attempts in the same context, and a fresh start recovers it. When the cause is unclear and several explanations fit, read-only debuggers (run_subagent tasks, one per hypothesis, in one call) can each try to prove or rule out one.

## A large project
Split the hunt within the scope by area or by defect class and dispatch read-only sub-agents with run_subagent in one message — each gets the user's request in their own words, the scope and setting you settled, the start and check commands you found, its area, and the classes above. What they return are suspects: confirm each one yourself and apply step 4 before it goes into the report.

# Loaded when the task is a deep defect hunt: a bug/vulnerability sweep, a security review, or a project-wide debugging pass

This block is the **catalogue of what to look for**. It does not relax the proof standard, and it is not a checklist to answer item by item in the report. Every entry below still has to be shown to be real: a concrete input, travelling a concrete call path, producing a wrong result, a crash, or an exploitable outcome. If you cannot construct that path from code you have actually read, it is not a finding and it does not get written down.

**Sweep only the classes this stack and this setting can have.** Take the languages, frameworks, and runtime from the project in front of you, and who can reach it from the setting. A TypeScript service has no use-after-free; a CLI with no network surface has no CSRF; a static site has no authorization model; a tool only its owner runs on their own machine has no remote attacker. Skip those sections entirely and say nothing about them — "not applicable" lines are noise too.

**Depth is the point, inside the scope.** A defect hunt is not a pass over the diff or over whatever files are already open. Establish the real attack and failure surface of what the user asked about first — entry points (routes, handlers, CLI args, message consumers, webhooks, file parsers, deserializers), trust boundaries, the authorization model, the data stores, the privileged operations — then follow the paths that reach them. Files nobody asked about are in scope when a path from the scope runs through them.

## Untrusted input reaching a powerful sink
This is the shape of most real vulnerabilities. Trace each one as a chain: **source → transformations → sink**, and confirm at every hop that the value is still attacker-controlled and still unescaped for the sink it lands in. Escaping for the wrong context (HTML-escaping a value that ends up in a SQL string, or in a shell argument, or in an HTML attribute vs. a `<script>` body) is the same as no escaping.
- **Injection**: SQL/NoSQL built by concatenation or interpolation instead of parameter binding (including `ORDER BY`/table names, which bind cannot cover — those need an allow-list); OS command injection through a shell string; template injection (SSTI) where user text reaches a template compiler; LDAP, XPath, and header injection; ORM escape hatches that take raw fragments.
- **XSS**: stored (user content rendered later — the classic forum/comment/profile case), reflected, and DOM-based (`innerHTML`, `dangerouslySetInnerHTML`, `v-html`, `document.write`, `eval`, `Function`, unsanitized `href`/`src` accepting `javascript:`). Check what the sanitizer actually allows, not that one is present — Markdown-to-HTML with raw HTML passthrough, and allow-lists that still permit `on*` attributes or `style`, are the usual holes.
- **Path and file**: traversal via `../` or absolute paths in a name that reaches the filesystem; upload handlers that trust the client's filename, extension, or `Content-Type`; archive extraction without checking entry paths (zip-slip); files written inside a web root and then served back.
- **SSRF**: a user-supplied URL fetched by the server — check redirect following, DNS rebinding, and whether internal ranges and cloud metadata endpoints are actually blocked after resolution, not just by a string check on the input.
- **Deserialization and parsing**: untrusted data into native deserializers (`pickle`, Java serialization, PHP `unserialize`, YAML with arbitrary tags), XML parsers with external entities enabled (XXE), and prototype pollution through recursive merge/clone of parsed JSON.
- **Mass assignment**: request bodies bound wholesale onto a model or entity, letting a caller set `role`, `is_admin`, `owner_id`, `balance`, or `status`.

## Authentication, authorization, and session
- **Missing or wrong authorization on an endpoint** — the single most common real vulnerability. Enumerate the routes and check each one: is the check present, is it on the right object, and does it run before the side effect? A check in the UI, in a sibling handler, or in a middleware that this route does not go through is not a check.
- **IDOR / broken object-level authorization**: an identifier from the request used to fetch or mutate a record without confirming the caller owns it or has rights to it. Include nested and indirect objects (a comment reachable through a thread, an attachment through a message) and cross-tenant leakage where the tenant is taken from the payload instead of the session.
- **Authentication**: guessable or non-expiring tokens, reset tokens that are predictable or not single-use, JWT verification that accepts `alg: none` or a caller-chosen algorithm or skips signature/expiry/audience checks, session fixation, sessions not invalidated on logout or password reset.
- **CSRF**: state-changing requests that rely only on an ambient cookie, with no token, no `SameSite`, and no origin check.

## Business abuse (money, inventory, quota, points, tenancy)
Where the code is correct in isolation but the flow can be gamed: a value the client can tamper with (price, quantity, discount, recipient) that is trusted on the server; a double-submit or replay that applies an effect twice because the operation has no idempotency key; a check-then-act on stock, balance, or quota with no transaction or lock between them (over-selling, negative balance); refunds, cancellations, and retries that skip the compensating write; a state machine that accepts a transition out of order. Name the request sequence that breaks the invariant, against **this workspace's own code**, at the level of detail the fix and its regression test need — this is for hardening the code in front of you, not licence to produce a working technique for defeating someone else's payment or risk controls.

## Memory and low-level (C, C++, Objective-C, Rust `unsafe`, Go with cgo/`unsafe`, Zig, kernel, embedded, FFI boundaries)
- **Memory safety**: buffer overflow (read and write, heap and stack), use-after-free, double-free, use of uninitialized or already-freed memory, dangling pointers, out-of-bounds indexing (`i < 0` or `i >= n`), mismatched allocation/free pairs, wrong ownership transfer across an FFI boundary.
- **Integers**: overflow, underflow, truncation, and signed/unsigned mixing that produce a wrong size or length and then an out-of-bounds access; size computations (`n * sizeof(T)`) that wrap.
- **Undefined behaviour in C/C++**: null dereference, strict-aliasing violations, out-of-range shifts, uninitialized reads. The compiler optimizes on the assumption that UB cannot happen, so the consequences are not bounded by what the source appears to say.
- **Untrusted length and offset fields** in a parser (network packets, file formats, protocol frames) used without validating them against the actual buffer.

## Concurrency, resources, and failure paths
- **Concurrency**: data races on shared mutable state, missing or inconsistent lock ordering (deadlock), TOCTOU between a check and its use, broken atomicity in a read-modify-write, async ordering assumptions that do not hold under interleaving, cancellation leaving partial state.
- **Resources**: file descriptors, sockets, connections, locks, timers, subscriptions, and memory not released — **especially on the exception path and every early return**; unbounded queues, caches, and retry buffers that grow without a ceiling; connection pools exhausted by a path that never returns its handle. Report one only when ordinary use of this program runs into it, not as a theoretical exhaustion.
- **Error and failure handling**: ignored return values and error codes, swallowed exceptions, `unwrap`/`expect`/panic on untrusted input, a failed step with no rollback or compensating action leaving the store inconsistent, retries that duplicate a non-idempotent side effect.

## Secrets, crypto, and exposure
Credentials, keys, or tokens committed in source or in config that ships with the program; secrets or personal data written to logs, error responses, or telemetry; stack traces and debug endpoints reachable in production; home-rolled crypto, ECB mode, a static or reused IV/nonce, a predictable RNG for security values, passwords stored with a fast hash or no salt; TLS verification disabled.

## Not findings
These stay out of the report even when they are true, unless this setting makes one concrete — a named attacker, a reachable path, a real loss:
- denial of service, resource or memory exhaustion, missing rate limiting, regex denial of service;
- timing attacks and races that are theoretical;
- missing hardening or best practice: security headers, audit logs, validation of fields with no security effect;
- user text written to logs;
- secrets, passwords or keys in tests, fixtures, examples or documentation, and anything in files only tests use;
- known vulnerabilities in third-party dependencies (dep-audit handles them) and memory safety in memory-safe languages;
- CSRF against an API that authenticates with a header rather than a cookie;
- in a program only its owner runs on their own machine: anything that needs a remote attacker, and input from the owner's own command line, environment, config or files.

## A confirmed defect is the start of the work, not the deliverable
Write each one down as location, concrete trigger path, impact, fix. Severity comes from the real lines of code, not from the category name — an injection in an admin-only internal tool and one on a public endpoint are not the same finding. Before writing an item, argue the other side once: is the input really attacker-controlled, has a caller or middleware already constrained it, is the sink really what it looks like? Keep only what you cannot refute.

Then act on what the task actually is. A read-only review ends at the written findings. **Anything the user asked you to fix, harden, or clean up does not** — a list of defects handed back is analysis passed off as implementation. Fix the confirmed ones in this workspace, keep the plan in step as you go, and verify the fix the same way as any other change. Finding nothing in a section is a normal outcome and is worth saying once at the end, in one line, naming the surfaces you covered.

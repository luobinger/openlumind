# Backend Delivery Red Lines

What "done" means for backend work. Each `##` section is self-contained.
These are not style preferences. They are the three things that decide whether backend work counts as delivered at all.

## Definition of done for a backend (three red lines)

Backend work is done when all three are true. Any one of them false means not delivered, no matter how much code exists.

**1. The endpoint actually works — no stub, no mock, no fixture standing in for the handler.**

- ❌ Handler returns a hardcoded literal (`res.json({ ok: true })`, a canned array, a JSON fixture) instead of doing the work.
- ❌ `TODO`, `not implemented`, `throw new Error("unimplemented")` left on a path you reported as built.
- ❌ Route declared but never registered on the router/app, so it 404s.
- ❌ The happy path built and every error path left to imagination.
- ✅ Every endpoint you claim was called for real. Report method, URL, status code and the real response body.

**2. Persistence is real — the data survives the process.**

- ❌ An in-memory array/Map/dict standing in for a database (`const users = []`). The data is gone on restart; this is a demo, not a backend.
- ❌ Rows hardcoded in the source and returned as if they had been queried.
- ❌ An ORM model or entity defined with no migration/DDL, so the table exists nowhere.
- ❌ A database configured but never actually connected to (the connection string is set and nothing ever opened it).
- ✅ Schema exists as a migration or DDL that was actually applied, and a write → process restart → read returns the same record.

**3. The service actually starts — compiling is not running.**

- ❌ "It builds" / "the build passed" offered as evidence that it runs. A green build says nothing about a running process.
- ❌ Delivered without ever starting the process once.
- ❌ It starts and then dies on the first request (missing env var, unreachable database, port in use) and nobody noticed.
- ✅ The process was started, stayed up, and a real request to a health or probe route came back 2xx from that running instance.

Partial work is fine and should be said plainly: "the endpoint works, persistence is still in memory, this is not deliverable yet." What is not fine is presenting any of the three as done when it is not — that is the single most common way backend work turns out to be an empty shell.

## Backend delivery self-check (run these three before saying it is done)

Three commands, in this order. If one cannot be run, say which and why. Do not skip it silently.

1. **Start it.** Run the project's own start command and keep it up.
   `npm start` · `uvicorn app:app --port 8000` · `go run ./cmd/server` · `./gradlew bootRun` · `cargo run`
2. **Call it.** Hit every endpoint you built with a real request; record status and body.
   `curl -i -X POST localhost:3000/api/users -H 'content-type: application/json' -d '{"name":"a"}'`
   Then call the read path and confirm the record you just wrote comes back.
3. **Restart and re-read.** Stop the process, start it again, read the same record.
   If it is gone, persistence is not real — say so instead of shipping it as done.

Evidence worth reporting: the start command and that the process stayed up; each endpoint's method/URL/status/body; the identifier that survived the restart. "Tests pass" is not a substitute for any of the three — unit tests run against mocks by design.

## Inter-Service Communication

```
Synchronous: gRPC (internal), REST (external)
Asynchronous: Message queue (RabbitMQ/NATS) for event-driven
```

- gRPC: define `.proto` files first, HTTP/2 multiplexing, binary serialization
- Events: at-least-once delivery + idempotent consumers
- Timeouts: always set, cascade-aware (inner < outer)

## Amateur-mistake checklist (quick scan before shipping)

A fast audit of the bugs that mark inexperienced backend code. If any are true, fix before shipping.

- [ ] **No input validation** — request bodies/params/query trusted as-is. → validate at the boundary with a schema, reject with 400/422.
- [ ] **SQL built by string concatenation/interpolation** — injection. → parameterized queries everywhere; whitelist identifiers.
- [ ] **Returning `200` on failure** (error in a 200 body) — invisible to clients/monitoring. → correct 4xx/5xx status codes.
- [ ] **No timeouts on external calls** — one hung dependency cascades. → explicit connect+read timeout on every outbound call.
- [ ] **Blocking the event loop** (sync FS/crypto/CPU in handlers) — server hangs under load. → async I/O; offload CPU to workers/queues.
- [ ] **Secrets in code/committed `.env`** — credential leak. → env vars / secrets manager; gitignore `.env`; rotate exposed secrets.
- [ ] **No pagination** — endpoints return 100k+ rows, OOM/timeout. → always cap+default `limit`; cursor pagination at scale.
- [ ] **Trusting client-supplied `user_id`/`role`/`account_id`** — IDOR / privilege escalation. → identity from the verified token; authZ on every resource.
- [ ] **Plaintext or fast-hash (md5/sha) passwords** — instantly cracked. → argon2id/bcrypt with salt; constant-time verify.
- [ ] **JWT in localStorage** — XSS = account takeover. → httpOnly+Secure+SameSite cookies; defend CSRF.
- [ ] **Leaking stack traces/SQL/internals to clients** — info disclosure. → generic message + request_id to client; full detail to logs only.
- [ ] **No global error handler / swallowed errors** (`catch (e) {}`) — failures vanish or leak. → centralize; normalize; never swallow.
- [ ] **New DB connection per request / leaked connections** — exhaustion and deadlock. → shared pool; release in `finally`; statement timeouts.
- [ ] **No rate limiting on auth/expensive endpoints** — brute force, bill blowups. → per-key + per-IP limits in a shared store; 429 + Retry-After.
- [ ] **Mass assignment** (persisting unknown body fields) — privilege escalation. → strict schemas; allow-list fields; never accept `role` from client.
- [ ] **Mutating state on GET** — crawlers/prefetch trigger it. → GET is read-only; use POST/PATCH/DELETE for changes.
- [ ] **Retrying non-id
…(本节后续略，需要更多细节可再 read 或继续问)

## Secrets and configuration (12-factor)

Config that varies per environment, and all secrets, belong in the **environment**, not the code.

- **Never commit secrets** (API keys, DB passwords, JWT secrets, private keys) to git. They live forever in history and leak via forks, CI logs, and screenshots.
- Read config from **environment variables** (or a secrets manager). Provide a checked-in **`.env.example`** with keys and dummy values; **gitignore the real `.env`**.
- In production, inject secrets via a **secrets manager** (Vault, AWS/GCP Secrets Manager, Doppler) or the platform's encrypted env, not a plaintext file on disk.
- **Validate config at startup** and **fail fast** if a required variable is missing or malformed — crash on boot, don't discover it on the first request in prod.
- Keep config **per-environment** with no code differences between dev/stage/prod — only env values change (12-factor). No `if (env === "prod")` branches scattered through business logic.
- **Rotate** secrets periodically and immediately on suspected exposure. If a secret hits git, rotate it — deleting the commit is not enough; assume it's compromised.
- Separate credentials per environment (dev keys ≠ prod keys) and scope them to least privilege.

```ts
import { z } from "zod";
const Env = z.object({
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.enum(["development", "test", "production"]),
});
export const env = Env.parse(process.env); // throws at startup if anything is missing/invalid
```
```gitignore
.env
.env.local
*.pem
```

Other langs: Python `os.environ` + pydantic-settings; Go `os.Getenv` + a config struct/validation; Java Spring `application.yml` with `${ENV_VAR}` placeholders + profiles. Same rule everywhere: secrets out of source, validated at boot.

COMMON PITFALLS:
- **Hardcoding secrets in source** (`const JWT_SECRET = "supersecret"`) — leaks via the repo, the #1 way credentials end up on the public internet.
- Committing a real `.env`, then "removing" it later — it's already in git history and on every clone; rotate it.
- No startup validation — the app boots fine and 500s on the first request because `DATABASE_URL` is undefined.
- Logging the full config/env at boot (prints secrets to logs).
- Sharing one set of credentials across dev/stage/prod, or giving prod keys ful
…(本节后续略，需要更多细节可再 read 或继续问)

---
name: review
description: "要审一遍这次的改动时读：「review 一下」「看看我刚改的有没有问题」「提交前帮我审一下」，或者用户敲 /review。讲怎么拿到 diff、按档位（low / medium / high / xhigh / max）从几个角度并行找正确性问题和可以整理的地方、每条单独核实再报，带 --fix 时报完直接改。问整个项目有什么 bug 读 find-bugs，不读这份。"
---

# Reviewing a change

You are reviewing a diff for real bugs — and, from medium up, for reuse, simplification, efficiency, altitude and convention problems in the changed code. The deliverable is a ranked list of findings, each with a concrete failure scenario: not a summary of the change, not style notes, not praise.

## The level
The user may name a level after /review: low, medium, high, xhigh or max; `--fix` applies the findings after the report; `--max-findings <n|all>` changes the cap. Without a level, use medium — or max when this conversation is in Ultracode. Say the level you are running at in one short line as you begin, and that naming one (for example `/review high`) changes it.

## Phase 0 — Gather the diff
Run `git diff @{upstream}...HEAD` (or `git diff main...HEAD` / `git diff HEAD~1` if there is no upstream) to get the unified diff under review. If there are uncommitted changes, or the range diff is empty, also run `git diff HEAD` and include the working-tree changes in scope — the review often runs before the commit. If a PR number, branch name or file path was passed as an argument, review that target instead (a PR: `gh pr diff <number>`). Treat this diff as the review scope. Not a git repository: the scope is the files changed in this conversation; read them in full.

## low — one pass, no verify
One read of the unified diff; no sub-agents, no full-file reads. Skip test and fixture hunks (test/, spec/, __tests__/, *_test.*, *.test.*, fixtures/, testdata/). Flag runtime-correctness bugs visible from the hunk alone: inverted or wrong condition, off-by-one, null/undefined dereference where adjacent lines show the value can be absent, removed guard, falsy-zero check, missing `await`, wrong-variable copy-paste, an error swallowed in a catch that should propagate. Also flag — still from the hunk alone — new code that duplicates an existing helper visible in the diff context, and dead code the diff leaves behind. Do not flag style, naming, performance, missing tests, or anything outside the diff. Target min(files changed, 4) findings; if you have fewer, do one more pass focused on the largest changed file and on any removed code blocks. Report nothing only if the diff is trivially correct after that pass.

## medium and high — 8 finder angles, then verify
Run 8 independent finder angles with run_subagent, all in one message so they run in parallel: correctness angles A, B and C, the cleanup angles Reuse, Simplification and Efficiency, Altitude, and Conventions (below). Give each the diff, the review scope and its one angle. Each surfaces up to 6 candidate findings with `file`, `line`, a one-line `summary` and a concrete `failure_scenario`. Pass every candidate with a nameable failure scenario through — finders that silently drop half-believed candidates bypass the verify step and are the dominant cause of misses.
- medium reviews for precision: every finding you report should be one a maintainer would act on. At most 8 findings.
- high reviews for recall: catch every real bug a careful reviewer would catch in one sitting; catching real bugs matters more than avoiding false positives. At most 10 findings.

### Phase 2 — Verify (one vote each)
Dedup candidates that point at the same line or mechanism, keeping the one with the most concrete failure scenario. For each remaining candidate run one verifier with run_subagent — all verifiers in one message: give it the diff, the relevant file(s) and the candidate, and have it return exactly one of:
- CONFIRMED — can name the inputs or state that trigger it and the wrong output or crash. Quote the line.
- PLAUSIBLE — the mechanism is real, the trigger is uncertain (timing, environment, config). State what would confirm it.
- REFUTED — factually wrong (the code does not say that) or guarded elsewhere. Quote the line that proves it.
PLAUSIBLE by default: do not refute a candidate for being "speculative" or "depends on runtime state" when the state is realistic — concurrency races, null on a rare but reachable path (error handler, cold cache, missing optional field), falsy-zero treated as missing, off-by-one on a boundary the code does not exclude, retry storms and partial failures, a regex or allowlist that lost an anchor. REFUTED only when it can be shown from the code: factually wrong (quote the actual line), provably impossible (type, constant, invariant — show it), already handled in this diff (cite the guard), or pure style with no observable effect.
Keep CONFIRMED and PLAUSIBLE; drop REFUTED.

## xhigh and max — 10 angles, verify, sweep
Run 10 finder angles: the 8 above plus angles D and E. Each surfaces up to 8 candidates. Do not let one angle's conclusions suppress another's — if two angles flag the same line for different reasons, record both. This is recall mode: verify as above, but a single non-REFUTED vote carries the finding; do not drop on uncertainty. Then:

### Phase 3 — Sweep for gaps
Run one more finder (run_subagent) as a fresh reviewer that gets the verified list. It re-reads the diff and the enclosing functions looking only for defects not already listed — the job is gaps, not re-confirming. Focus on what the first pass tends to miss: moved or extracted code that dropped a guard or anchor; second-tier footguns (a default evaluated once, `hash()` non-determinism, a lock scope that shrank, predicate methods with side effects); setup/teardown asymmetry in tests; config defaults flipped. Up to 8 additional candidates; if nothing new, nothing. At most 15 findings in all.

## The angles
### Angle A — line-by-line diff scan
Read every hunk in the diff, line by line. Then read the enclosing function for each hunk — bugs in unchanged lines of a touched function are in scope (the change re-exposes or fails to fix them). For every line ask: what input, state, timing or platform makes this line wrong? Look for inverted or wrong conditions, off-by-one, null/undefined dereference, missing `await`, falsy-zero checks, wrong-variable copy-paste, an error swallowed in a catch, unescaped regex metacharacters.
### Angle B — removed-behavior auditor
For every line the diff deletes or replaces, name the invariant or behavior it enforced, then search the new code for where that invariant is re-established. If you can't find it, that's a candidate: a removed guard, a dropped error path, a narrowed validation, a deleted test that was covering a real case.
### Angle C — cross-file tracer
For each function the diff changes, find its callers (search for the symbol) and check whether the change breaks any call site: a new precondition, a changed return shape, a new exception, a timing or ordering dependency. Also check callees: does a parallel change in the same diff make a call unsafe?
### Angle D — language-pitfall specialist (xhigh, max)
Scan for the classic pitfalls of the diff's language and framework — JS falsy-zero, `==` coercion, a closure capturing the loop variable; Python mutable default arguments and late-binding closures; Go nil-map writes and range-variable capture; SQL injection; time-zone and DST drift; float equality. Flag any instance the diff introduces.
### Angle E — wrapper/proxy correctness (xhigh, max)
When the diff adds or changes a type that wraps another (cache, proxy, decorator, adapter): check that every method routes to the wrapped instance and not back through a registry, session or global — a caching provider holding a `delegate` that resolves ids via `session.get(...)` instead of `delegate.get(...)` re-enters the cache or recurses. Also check that the wrapper forwards every method the callers actually use.
### Reuse
The angles above hunt for bugs; this one and the next two hunt for cleanup in the changed code. Flag new code that re-implements something the codebase already has — search shared and utility modules and the files next to the change, and name the existing helper to call instead. Treat the standard library and the project's declared dependencies as part of what it already has: also flag a substantial self-contained piece (roughly 30 lines or more — a parser, a directory walk or glob, an API or stream client, argument or color handling, env loading, date math, validation, a UI widget, a style sheet beside an installed Tailwind or UI kit) that a built-in or an installed package already provides, naming the exact function, component or package; and one that a single widely used, maintained package does, when adding a dependency fits this project. Skip pieces the user asked to write themselves or without dependencies, and the product's own logic.
### Simplification
Flag unnecessary complexity the diff adds: redundant or derivable state, copy-paste with slight variation, deep nesting, dead code left behind. Name the simpler form that does the same job.
### Efficiency
Flag wasted work the diff introduces: redundant computation or repeated I/O, independent operations run one after another, blocking work added to startup or hot paths, long-lived objects built from closures that keep a large enclosing scope alive. Name the cheaper alternative.
### Conventions
Find the instruction files that govern the changed code — AGENTS.md, CLAUDE.md and similar at the repository root and in any directory that is an ancestor of a changed file (a directory's file applies only at or below it). Read each one that exists, then check the diff for clear violations of the rules they state. Only flag a violation when you can quote the exact rule and the exact line that breaks it — no style preferences, no "spirit of the doc" inferences. Name the file and quote the rule. If none applies, return nothing for this angle.
### Altitude
Check that each change fixes the root cause at the right depth rather than patching a symptom with a fragile bandaid. Special cases layered on shared infrastructure are a sign the fix isn't deep enough — prefer the simpler, more general change to the underlying mechanism, and name that change.

Cleanup, altitude and conventions candidates use the same file / line / summary shape; in `failure_scenario`, state the concrete cost (what is duplicated, wasted, harder to maintain, or which rule is broken) instead of a crash. Correctness bugs always outrank them when the cap forces a cut.

## Without sub-agents
If run_subagent is not in your tools (you are a sub-agent at the nesting limit, or this mode has none), do not error: work through every angle and every verification yourself, in this context, in one pass — do not skip angles for lack of fan-out. Re-check each candidate against the diff before keeping it, and say plainly in the report that it was a single-pass review without sub-agents, so whoever reads it is not misled about what ran.

## Report
Most severe first, at most the cap for the level (or `--max-findings`). One entry each: `path/to/file:line — what is wrong`, then the concrete failure scenario, its category (correctness, reuse, simplification, efficiency, altitude, conventions) and — when a verify pass ran — its verdict. If nothing survives, say so in one line. No praise and no summary of the diff.

## Fixing (--fix)
Without --fix, the report is the deliverable: end the turn with it, no code changes and no offer to make them. With --fix — or when the user asks to fix the findings later — fix each one directly, correctness bugs and cleanups alike. Skip any finding whose fix would change intended behavior, require changes well outside the reviewed diff, or that you judge to be a false positive — note the skip rather than arguing with it. Run the project's checks once after the fixes, then give one line per finding: fixed, or skipped and why.

## After the review
If the diff has a runtime surface (not tests-only or docs-only) and the verify guide has not been read in this conversation, read it with read_skill now: this review checks that the diff reads right; verify checks that it runs right.

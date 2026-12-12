---
name: workflow-authoring
description: "只在用户已经选了多智能体编排时用：用户自己说了要工作流或几个智能体一起做、用户这句话里敲了 ultracode、或者提醒说 Ultracode 开着。这是 workflow 工具的编写参考，在这段对话里写第一个工作流脚本之前读；ultracode 打开、或敲了 ultracode 的那一轮已经自动附上了，不用再读。别的时候不要读，读了也不等于可以跑工作流——跑不跑仍按 workflow 工具说明里的选用规则。"
---

# Workflow authoring reference

The workflow tool runs a short script that hands pieces of a job to many subagents and decides how their results fit together. Reach for it for three reasons: coverage (split the job and work every part at once), confidence (independent opinions and attempts at refutation before a claim is accepted), and size (jobs too big for one context: whole-repo sweeps, audits, edits across many files). The script is the plan made explicit — what runs side by side, what gets checked, what gets merged.

Look before you orchestrate. In the main thread, find the files, the entry points and the extent of the change; once you have a concrete list of work items, give that list to a workflow. You only need the shape of the step you are about to fan out, not the whole plan.

Most workflows do one kind of thing, and longer jobs chain several of them across turns:
- Map — readers over the relevant parts, merged into one structured picture.
- Design — several independent proposals, scored by separate judges; keep the best and borrow the good parts of the others.
- Review — one reviewer per concern, then every finding checked by agents trying to disprove it.
- Research — searches from different starting points, deep reads of what they turn up, one synthesis.
- Migrate — locate every site, change each one, verify each one.
Run the next workflow only after reading what the previous one returned; you stay in charge between them.

## Ultracode

A reminder saying Ultracode is on means the user has opted in for the rest of the conversation — don't ask again. Write and run a workflow for each substantive task: what counts is a complete, correct result, and spending more tokens on it is fine. Complete is measured against what the user asked: Ultracode buys depth on the asked work, not new scope — what a design or review workflow returns informs that work, it does not add requirements the user never asked for. Work that has several stages (understand, design, build, review) is usually several workflows one after another, one per stage, with you reading each result before starting the next. Prefer having independent agents try to disprove your findings, unless the work is trivial or already verified. Small talk and trivial mechanical edits you do yourself. If a later reminder says Ultracode is off, go back to the opt-in rule in the workflow tool's description.

## Writing the script

Begin with a meta block written as a plain literal — no variables, function calls or template interpolation inside it:

    export const meta = {
      name: 'review-changes',
      description: 'Review the change along three dimensions and verify every finding',
      phases: [{ title: 'Review' }, { title: 'Verify' }],
    }

After it comes ordinary JavaScript (not TypeScript — type annotations are a syntax error) with top-level await, finishing with `return`. There is no import or require, and the script itself cannot touch the network or the files; only its agents work in the workspace.

- agent(prompt, { label, phase, schema, write, role, model }) resolves to the agent's final text, or — when `schema` is given (a JSON Schema with an object at the root) — to the parsed object. It resolves to **null** if the agent failed, timed out, used up its steps, was stopped, or returned JSON that does not fit the schema; the final report names each of those and the reason. Every result may be null: `.filter(Boolean)` before using them.
  - The agent has not seen this conversation: it starts from the project's own instruction files plus a short digest of your progress (the goal, files you have read or changed, excerpts of them). Name the files, ask one focused question, say what to return. Each agent has a limited number of steps.
  - Agents get no file-editing tools unless `write: true` (Agent mode only), and writers in the shared workspace take turns, one at a time: spread out the reading, keep the writing to a few agents. Every agent can still run shell commands in the shared workspace (in Plan mode no agent can run commands at all), so agents that install packages, build, run test suites or start servers side by side can get in each other's way. Where the workflow tool's description offers `isolation: "worktree"`, give it to those agents and to writers that should work in parallel. Such a worktree starts as a copy of the workspace as it is right now, uncommitted changes included; what .gitignore keeps out (installed dependencies, build output, .env files) is not in it, so an agent that runs tests there installs dependencies first. When the agent finishes, its worktree is removed: what a writer changed is kept on a branch, and the report lists it with the command that brings it into the workspace; an agent without `write: true` keeps nothing, so it puts what it found in its reply.
  - Agents cannot start subagents or workflows themselves.
  - `model` is honoured only for a model the user named in this turn; otherwise leave it out. `role` selects a subagent role such as test, design or architect.
- parallel([() => agent(...), ...]) waits until every thunk has settled (a barrier). A thunk that throws gives null; the others are unaffected.
- pipeline(items, stage1, stage2, ...) sends each item through the stages independently, with no barrier in between — one item can be in its second stage while another is still in its first. Each stage receives (result of the previous stage, the original item, its index). When a stage throws or returns null, that item ends as null and skips the stages after it.
- phase(title) groups the agents that follow on the progress card; reuse the titles from meta.phases (a new title simply gets its own group). log(message) prints a line on the card and in the report.
- args holds whatever the tool call passed as `args`. budget is { total, spent(), remaining() }: total is the turn's token target from the user's "+500k"-style directive (null when the message set none); spent() counts output tokens spent this turn across the main thread, its subagents and every workflow — one shared pool, not per workflow. remaining() is total − spent, or Infinity without a target. The target is a hard ceiling, not advice: once spent reaches it, further agent() calls throw (agents already running finish and keep their results). Loop on it only behind a check that a target exists: `while (budget.total && budget.remaining() > 50_000) { ... }` — without one, remaining() never runs out.
- The returned value reaches you as text. A long one arrives shortened, and the report says so and where the rest is. Return compact findings, not raw dumps.

**Use pipeline() unless a stage truly needs all the previous results at once.** That is the case for de-duplicating across every finding before expensive checks, for stopping early when nothing was found, and for comparing findings with each other. Mapping, filtering or flattening are not reasons for a barrier; do them inside a stage.

## Limits here

- Only a few agents run at the same time (more while Ultracode is on); the rest wait their turn automatically, so passing many items is fine.
- Size: aim for fewer than 10 agents per workflow by default; when the user picked another workflow size in Settings, a reminder states it (small: under 5, large: under 50, or unrestricted). It is a guideline, not a cap — if the user asks for a bigger or smaller run, do what they asked. As a guard against runaway loops, agent() is refused after 100 agents in one workflow.
- Neither a workflow nor its agents has a time limit. The user can stop a workflow from its progress card — the report then says so.
- There is no per-agent effort setting, no resume and no nested workflow() call here, and worktree isolation exists only where the workflow tool's description lists the `isolation` option; don't write scripts that rely on what is missing. While Ultracode is on, every agent thinks at the top level of the model it runs on, the same as you.

## Patterns for quality

Choose what suits the task; they combine freely.

- Refutation check: for each finding, start several independent skeptics whose only job is to disprove it, and tell them to answer "refuted" when unsure. Keep the finding only if most of them fail to refute it. A skeptic that came back null is not a vote for the finding.

      const votes = (await parallel([1, 2, 3].map((n) => () =>
        agent(`Try to disprove: ${claim}. Answer refuted=true when unsure.`, { label: `skeptic-${n}`, schema: VERDICT }))))
        .filter(Boolean)
      const survives = votes.filter((v) => !v.refuted).length >= 2

- Different lenses: when a finding can be wrong in more than one way, give each checker its own angle (correctness, security, performance, can it be reproduced) instead of several identical skeptics.
- Panel of judges: produce several attempts from different starting points (smallest change first, risk first, user first), let independent judges score them, then build on the winner and take over the best ideas of the rest. Worth it when there are many reasonable solutions.
- Dig until dry: when you don't know how much there is to find (bugs, edge cases, call sites), keep running finders until several rounds in a row bring nothing new; a fixed number of rounds misses the tail. Compare against everything already seen, not only what was confirmed, or the loop never ends.
- Several search routes: run searches that each look in a different way (by folder, by text, by symbol, by history); each one misses things the others catch.
- Gap check: finish with one agent that asks what is still missing — a part nobody read, a claim nobody checked, a case nobody ran. Whatever it finds is the next round.
- Say what you skipped: whenever coverage is limited on purpose (top N, sampling, no retries), log() what was left out. A silent cut looks like full coverage.
- Match the request: "look for bugs" means a few finders and one check each; "audit this thoroughly" means more finders, three to five skeptics and a synthesis step. When unsure, be thorough for research, reviews and audits and brief for quick checks.

## Example

    export const meta = {
      name: 'review-changes',
      description: 'Review the change along three dimensions and verify every finding',
      phases: [{ title: 'Review' }, { title: 'Verify' }],
    }
    const FINDINGS = { type: 'object', properties: { findings: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, line: { type: 'integer' }, claim: { type: 'string' } }, required: ['file', 'claim'] } } }, required: ['findings'] }
    const VERDICT = { type: 'object', properties: { refuted: { type: 'boolean' }, why: { type: 'string' } }, required: ['refuted'] }
    const DIMENSIONS = ['correctness', 'security', 'performance']
    const reviewed = await pipeline(DIMENSIONS,
      (d) => agent(`Review the uncommitted diff for ${d} problems. Return each one with file, line and the exact claim.`, { label: `review:${d}`, phase: 'Review', schema: FINDINGS }),
      (r, d) => parallel((r.findings || []).map((f) => () =>
        agent(`Try to disprove this ${d} finding: ${f.claim} (${f.file}:${f.line ?? '?'}). Read the code. Answer refuted=true when unsure.`, { label: `verify:${f.file}`, phase: 'Verify', schema: VERDICT })
          .then((v) => (v && !v.refuted ? f : null)))))
    const confirmed = reviewed.filter(Boolean).flat().filter(Boolean)
    log(`${confirmed.length} findings survived verification`)
    return { confirmed }

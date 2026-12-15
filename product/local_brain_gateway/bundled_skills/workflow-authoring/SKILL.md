---
name: workflow-authoring
description: "只在用户已经选了多智能体编排时用：用户自己说了要工作流或几个智能体一起做、用户这句话里敲了 ultracode、或者提醒说 Ultracode 开着。这是 OpenLumind `workflow` 工具的编写参考，在这段对话里写第一个工作流脚本之前读；别的时候不要读，读了也不等于可以跑工作流——跑不跑仍按 workflow 工具说明里的选用规则。"
---

# Workflow authoring reference

The `workflow` tool runs a declarative script that hands pieces of a job to subagents and checks how their results fit together. Reach for it when a job is too big for one context (whole-repo sweeps, audits, edits across many files) or benefits from independent checks (several reviewers, then skeptics trying to disprove each finding).

Look before you orchestrate. In the main thread, find the files, entry points and the extent of the change; once you have a concrete list of work items, give that list to a workflow.

OpenLumind's workflow format is **declarative JSON or safe YAML** — not JavaScript. The parser rejects `import`, `export`, `require`, `eval`, function declarations and `export const meta` scripts. There is no `agent()`, `parallel()` or `pipeline()` helper. You pass the script text in `workflow(script=..., args=...)`; `args` is an object reachable inside templates as `{{args.field}}`.

## Format

Top-level object (or YAML with the same keys):

- `version` (optional, must be `1`)
- `name`, `description` (optional)
- `timeout_ms` (optional, default 600000 per step, max 3600000)
- `continue_on_error` (optional; default false = fail fast)
- `phases` (required, non-empty array; runs top to bottom)
- `report` (optional template rendered at the end)

Each phase has `id` (optional, defaults to `phase_N`) and **exactly one** of:

- `steps`: array run one after another in order; or
- `parallel`: array started together. A `parallel` step may use `depends_on` to wait for an earlier step in the same phase (acyclic); the default is up to 4 running at once (`maxParallel` setting).

Each step is an object with `id` (optional, unique; must match `[A-Za-z_][A-Za-z0-9_-]*`), `save_as` (optional variable name), `depends_on`, `timeout_ms`, `continue_on_error`, and exactly one `type`:

- `delegate` — dispatch a subagent: requires `role` and `prompt`. Optional `write: true` (worker with write tools), `scope` (array of workspace paths), `isolation: "worktree"`. Roles: read-only `architect`, `product`, `research`, `reviewer`, `verifier`; writing `frontend`, `backend`, `database`, `security`, `test`, `devops`, `design`, `docs`, `debugger`. Without `write: true` and a writing role/scope/isolation the delegate stays a read-only `subagent`. Result: `{ content, status, role, kind }`.
- `run` — run a shell command: requires `command`; optional `ignore_exit_code: true`. Result: `{ exitCode, stdout, stderr }`. Non-zero exit fails the step unless a later `check` references this step (or `ignore_exit_code` is true).
- `check` — evaluate an expression: requires `expr`. Only `{{var.field}}` references, literals, parentheses and operators `=== !== == != > < >= <= && || !` are allowed — no function calls or bare identifiers. Result: `{ ok, expr }`; a false expression fails the step.
- `report` — render a string: `template` (or `content` / `text`).

Templates: `{{args.foo}}` and `{{stepId.field}}` / `{{savedName.field}}`, dot paths only. `{{step}}` alone renders the result's `content` / `stdout` / JSON. Every referenced variable must already be visible before that step (same phase serial order, prior phases, or `depends_on` in a parallel phase).

## Example (JSON)

```json
{
  "version": 1,
  "name": "review-changes",
  "description": "Review the uncommitted diff along three dimensions and verify findings",
  "phases": [
    {
      "id": "review",
      "parallel": [
        { "id": "r_correctness", "type": "delegate", "role": "reviewer", "save_as": "correctness",
          "prompt": "Review the uncommitted diff for correctness problems. List each with file, line and the exact claim." },
        { "id": "r_security", "type": "delegate", "role": "security", "save_as": "security",
          "prompt": "Review the uncommitted diff for security problems. List each with file, line and the exact claim." }
      ]
    },
    {
      "id": "verify",
      "steps": [
        { "id": "verify_correctness", "type": "delegate", "role": "reviewer", "save_as": "v_correctness",
          "prompt": "Try to disprove these findings: {{correctness}}. Read the code and keep only ones that survive." },
        { "id": "verify_security", "type": "delegate", "role": "security", "save_as": "v_security",
          "prompt": "Try to disprove these findings: {{security}}. Read the code and keep only ones that survive." },
        { "id": "tests", "type": "run", "command": "npm test", "save_as": "tests", "ignore_exit_code": true },
        { "id": "tests_ok", "type": "check", "expr": "{{tests.exitCode}} === 0" },
        { "id": "summary", "type": "report",
          "template": "Confirmed correctness: {{v_correctness}}\nConfirmed security: {{v_security}}" }
      ]
    }
  ],
  "report": "{{tests.exitCode}} | {{summary}}"
}
```

YAML uses the same keys (`phases:`, `- id:`, `type: delegate`, `prompt: |` blocks, `parallel:` / `steps:`) and is parsed by a safe subset parser — no anchors, tags or arbitrary YAML features.

## Limits and behaviour

- There is no JavaScript execution, no `pipeline()` streaming, no per-agent model selection, no budget object, and no resume. Work that needs a fan-out loop is written as explicit `parallel` / `steps` entries with a bounded count.
- `delegate` agents do not see this conversation; name the files, give one focused question, say what to return. They obey the same workspace/approval boundaries as normal subagents; `scope` restricts writes, `isolation: "worktree"` runs the agent in a copy of the workspace and reports the branch/command when done.
- The workflow run stops at the first failed step unless `continue_on_error: true` is set on that step, its phase, or the top level. A cancelled workflow stops dispatching and reports `CANCEL_PENDING`; late results are collected once.
- Long step output is in the final report; return compact findings, not raw dumps.

## Patterns for quality

- Refutation check: run one or more `delegate` steps that explicitly ask a skeptic to try to disprove each finding and reject when unsure.
- Different lenses: one delegate per angle (correctness, security, performance, reproducibility) instead of several identical reviewers.
- Panel: parallel delegates from different starting points in one phase, then a synthesis delegate in the next phase.
- Gap check: finish with a delegate asking what was not read or verified, then act on its answer in the next workflow.
- Say what you skipped: put coverage limits in the prompt or the report template; a silent cut looks like full coverage.
- Match the request: "look for bugs" means a few delegates and one check; "audit thoroughly" means more angles and a verification phase. Keep default fan-out small (under 10 delegates); to go larger, add entries deliberately within the 100-agent hard guard.

## Running

Call `workflow(script=<the JSON or YAML string>, args={...})`. Read its returned report; if a step failed, fix the script/prompt and run again (or do the follow-up yourself in the main thread). The script itself cannot read files or reach the network — only its subagents and `run` commands can.

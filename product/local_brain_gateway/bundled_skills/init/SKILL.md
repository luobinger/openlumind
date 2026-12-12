---
name: init
description: "Write or update AGENTS.md at the project root: what an AI agent needs before working in this repository — how to build, test and run it, the conventions the code actually follows, where things live, and the traps. Built from the real code, not guesses. Use when the user asks to init the project, create AGENTS.md (or CLAUDE.md), or document the repo for AI agents."
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Write AGENTS.md

Goal: a short file an agent can follow. Every line is something you checked in this repository.

1. **Read before writing.** Manifests (package.json, Cargo.toml, pyproject.toml, go.mod, …), build and test scripts (scripts, Makefile, CI config such as .github/workflows), the README, and agent docs that already exist (AGENTS.md, CLAUDE.md, .cursorrules, .github/copilot-instructions.md — keep what's still true). Then the top-level layout (list_dir) and a few representative source files per area.
2. **Confirm the commands.** Run the ones you document when it's cheap (one test file, the linter). Mark anything you couldn't run as "(not run)".
3. **Write only sections that have something real in them:**
   - Commands: build, test (whole suite and a single file), lint / format, dev server.
   - Layout: the few directories that matter and what lives in each.
   - Conventions the code follows (naming, error handling, test style), taken from the code rather than general advice.
   - Traps: generated files not to edit, slow or networked commands, required environment variables.
4. If AGENTS.md exists, update it in place: keep the user's own rules, fix what's stale, and say what you changed.
5. **Location-indexed guardrails (optional).** If the repo has cross-file sync contracts or recurring traps (or the user asks for code-map guardrails), follow the `code-map` skill: validate existing `docs/code-map/*.md` maps by piping `{"root":"<abs-root>","sessionId":"...","event":"Check"}` to `<CODE_MAP_SKILL_DIR>/scripts/cli.mjs` (or passing `--check` with stdin JSON), or author `docs/code-map/<topic>.md` in the four-section format (`## 一起改`, `## 雷`, `## 拍板`, `## 验证`) with a one-line pointer in AGENTS.md (private maps under `~/.openlumind/projects/` are scaffolded automatically on `SessionStart`).

Keep it under about 150 lines. No generic advice ("write clean code", "add tests").

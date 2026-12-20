---
name: fewer-permission-prompts
description: "Cut down approval prompts: find the read-only commands this project and recent sessions keep running (git status, test runners, linters, file reads) and propose a short allow list in the permission-rule format for the user to add. Never proposes rules for commands that write, delete, publish or reach the network. Use when the user is tired of approving the same commands or asks to reduce permission prompts."
---

# Fewer permission prompts

You can't change permission settings yourself. Allow rules only count in the user's own `~/.openlumind/settings.json` (or when they choose "always allow" on an approval card); rules in a project's `.openlumind/settings.json` can only tighten, never allow, because they travel with the repository. Your job is a list the user can add.

1. **Collect candidates.**
   - Commands the project defines: package.json scripts, Makefile targets, justfile, cargo / poetry aliases.
   - Commands run recently in this project: sessions (action search) with words like "git status" or the test command, then sessions (action read) on a few hits.
2. **Keep only read-only commands**: ones that read files or repository state and print. git status / diff / log / show / branch (listing), test and lint runs that only write into build or cache folders, ls / cat / head / rg / grep / find without -delete or -exec. Drop anything that installs, writes, deletes, pushes, deploys or makes network calls (npm install, git push / pull / fetch, curl, docker run, database migrations).
3. **Write each as a rule** in the format the settings accept: `Bash(git status:*)` matches the command and anything after it; `Bash(npm test)` matches exactly. A prefix rule never covers a compound command (`git status && curl …` still asks) — that's intended.
4. **Show the list** grouped by how often each command came up, with one line on why it's safe, plus the JSON to put in `~/.openlumind/settings.json`:

   ```json
   { "permissions": { "allow": ["Bash(git status:*)", "Bash(npm test)"] } }
   ```

   Don't call any rule active until the user has added it.

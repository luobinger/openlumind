---
name: simplify
description: "Clean up the code that was just changed: reuse what already exists, remove duplication and dead branches, simplify control flow, fix visible inefficiencies — then apply the fixes. Quality only; it does not hunt for bugs (use security-review or a code review for that). Use when the user asks to simplify, tidy up or clean up a change."
---

# Simplify the change

Scope is the change, nothing else: the working tree against HEAD (git, action diff), or the files / PR the user named (gh for a PR). Don't touch code outside it unless the change duplicates that code.

## Steps

1. Read the change, then read each hunk's surrounding file with read_file. Never judge a hunk without the code around it.
2. Look for these, in this order:
   - **Reuse**: a helper, util or component that already does what the new code does. Search for the verbs and the data shape (search, find_symbol). Swapping new code for an existing helper is the biggest win.
   - **Duplication** inside the change: two hunks doing the same thing.
   - **Dead or redundant code**: branches that can't run, values computed and never used, re-checks of what the caller already guarantees, comments that only restate the code.
   - **Altitude**: logic in the wrong layer (the UI recomputing what the data layer already returns).
   - **Efficiency**: repeated work in loops, one call per item where one batch call exists, the same file read twice, blocking I/O on a hot path. Only what the code shows, not speculation.
3. Report what you found with report_findings (category reuse / simplification / efficiency / altitude), then apply the fixes with edit_file / multi_edit.
4. Keep behavior identical: no renamed public APIs, no new features, no reformatting of lines you didn't otherwise change.
5. Run the project's tests or build for what you touched (look in package.json, Makefile or the CI config for the command) and say what you ran and what it printed. Something that can't be simplified without changing behavior stays as it is; say why.

Don't hunt for bugs, don't rewrite working code to your own taste, and don't impose a style the project doesn't use.

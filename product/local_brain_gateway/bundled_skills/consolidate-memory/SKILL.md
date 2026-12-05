---
name: consolidate-memory
description: "Tidy up memory: merge duplicate memories, fix or remove facts that are no longer true, and rebuild the MEMORY.md index so each memory has one line. Covers personal memory (~/.openlumind/memory/) and this project's memory (.openlumind/). Use when the user asks to clean up, consolidate, deduplicate or review memories."
---

# Consolidate memory

Memory lives in two folders, each with a MEMORY.md index: personal memory in `~/.openlumind/memory/` and this project's memory in `.openlumind/` at the project root.

1. **Read everything first**: the index, every memory file it links, and any file in the folder the index doesn't mention.
2. **Decide for each memory:**
   - keep;
   - merge: the same fact in two files becomes one file — keep the more specific wording and both dates;
   - update: the fact changed. Check against the code or files first; a memory that names a file, function or setting must still match what exists;
   - remove: wrong, superseded, or about a one-off task that's finished.
3. Never remove a rule or preference the user stated unless they say so. When two memories conflict, keep the newer one and say which you dropped.
4. **Show the plan** (merges, updates, removals) and ask once before removing anything. Then apply it with edit_file / write_file and report what changed.
5. **Rewrite MEMORY.md**: one line per memory, grouped by topic. The index points to memories; it doesn't hold their content.

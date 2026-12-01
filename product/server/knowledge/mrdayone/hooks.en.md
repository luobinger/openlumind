# Hooks and your own config
Make the AI do something at fixed moments (format after every edit, run the tests before it finishes, stop a dangerous command); what else settings.json can declare (API tools, a local docs folder, switching built-in tools off); seeing and switching it all in Settings › Plugins; or just asking the AI to add it.

On this page - Three ways to add something
- Hooks
- Where they live
- How to write them
- What else settings.json can declare
- Engineers
- Seeing and switching it all in Settings › Plugins
- Asking the AI to add it
A hook is a command or a check that runs by itself at a fixed moment: format each file right after the AI edits it, run the tests before it says it's done, stop a command like `rm -rf` before it runs. After this page you'll write hooks, know what else `~/.mrdayone/settings.json` can declare, see and switch all of it in Settings › Plugins, and ask the AI to add things for you.

## #Three ways to add something

- Tell the AI: "From now on, run prettier after every file you change", "Add an engineer that reviews API changes". It puts a card in the conversation listing every item it will add — each hook's command written out exactly — and adds nothing until you click Allow. What it adds becomes a plugin, listed in Settings › Plugins with "This computer · Created in chat" as its source.

- Write it into ~/.mrdayone/settings.json yourself: open it in the editor, change it and save (it won't save JSON that isn't valid; the editor tells you what's wrong). It's read again at the start of every turn, no restart needed.

- Switch things in Settings › Plugins › Custom configuration: every hook, engineer, command and declared tool you already have, one switch each.

## #Hooks

### #Where they live

- ~/.mrdayone/settings.json: yours, for every project.

- .mrdayone/settings.json inside a project: travels with the repository. Before it runs for the first time, a dialog lists each command and asks you (see Approvals).

- Plugins: Claude Code plugins installed from the skill store or from Settings › Plugins › Install plugin… › Install from GitHub…, and plugins the AI added in a conversation.

Mr. Day One doesn't read `~/.claude/settings.json`. To keep hooks you set up in Claude Code, copy the `hooks` section into `~/.mrdayone/settings.json`.

### #How to write them
JSON Copy
```
{
  "hooks": {
    "PostToolUse": [
      { "matcher": "write_file|edit_file|multi_edit", "hooks": [{ "type": "command", "command": "npx prettier --write ." }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "npm test", "timeout": 300 }] }
    ],
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "./scripts/check-command.sh" }] }
    ]
  }
}
```
There are 33 events. The ones you'll use most:

EventWhenWhat it can do`PreToolUse`Before the AI calls a toolExit code 2 blocks the call; stderr goes to the AI`PostToolUse`After a tool succeedsFormat, check; output can be passed to the AI`UserPromptSubmit`When you send a messageAdd context, or block the message`Stop`When the AI is about to finish, including when it ends the turn with a questionExit code 2 makes it keep going (say, the tests failed)`SessionStart`When a conversation startsAdd context`SubagentStop`When an engineer hands in its workCheck what it handed in
18 of the 33 can block (exit code 2, or `"decision": "block"` in JSON on standard output): `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `UserPromptSubmit`, `UserPromptExpansion`, `PreModelSwitch`, `PermissionDenied`, `Stop`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `ConfigChange`, `Elicitation`, `ElicitationResult`, `WorktreeCreate`, `WorktreeRemove` and `TeammateIdle`. For the rest, exit code 2 only shows you the stderr; things go ahead anyway.

`Stop` hooks and a `/goal` completion condition are checked even when it ends a turn by asking you a question (before 0.14.28 they were skipped then). Pressing Stop also cancels any check still running at the end of a turn.

- matcher: tool events match on the tool name — a regex that must match the whole name. Our names (edit_file, bash) and Claude Code's (Edit, Write, Bash) both work; leave it out or write * to match everything.

- type: command runs a command; prompt asks a model to judge a condition (write it in prompt); agent sends a read-only checker to look.

- What the command gets: the event as JSON on standard input (tool_name, tool_input, cwd and so on).

- How the command answers: exit code 0 lets things go ahead; 2 blocks, and stderr goes to the AI; JSON on standard output is read for fields like decision and additionalContext. Any other exit code counts as the hook itself failing: you get a short note that the hook failed and nothing is blocked.

## #What else settings.json can declare

Besides `hooks`, these go under `capabilities` (or straight at the top level):

JSON Copy
```
{
  "capabilities": {
    "tools": [
      {
        "name": "ticket",
        "description": "Look up one ticket in our ticket system by its number",
        "http": { "method": "GET", "url": "https://tickets.example.com/api/{id}", "headers": { "Authorization": "Bearer ${TICKET_TOKEN}" } },
        "parameters": { "id": { "type": "string", "description": "Ticket number", "required": true } }
      }
    ],
    "knowledge": [
      { "name": "team-docs", "description": "Our team's API docs and conventions", "path": "~/Documents/team-docs" }
    ],
    "disabled": ["web_search"],
    "officialDocsHosts": ["docs.example.com"]
  }
}
```

- tools: turns an HTTP API into a tool the AI can use. {id} is a parameter the AI fills in (URL-encoded for you); ${TICKET_TOKEN} comes from your environment variables, so the secret never goes into the file. GET and HEAD count as read-only by default, so they work in Plan and Ask too.

- knowledge: a folder on this computer, turned into a library the AI can search.

- commands: your own slash commands — see Skills and slash commands.

- disabled: switch built-in tools off, by tool name.

- officialDocsHosts: which domains count as official documentation (your company's internal docs site, a niche framework's new domain).

- stack: tell the AI how this project is checked, tested and built (checkCmd, testCmd, buildCmd, lintCmd, formatCmd, devCmd and so on).

- advisor: write "advisor": "claude-opus-5-5" (or { "model": "…" }) and you get Ask advisor: at the moments that matter (before it starts changing things, when it thinks it's done, when it's stuck) it hands the whole conversation to the model you named and carries on with its advice. The advisor only reads the conversation and never touches your files, so it can be asked in Plan too; each consultation is billed at that model's rate. Delete the line and it's gone.

At the top level, `"reuseCheck": false` turns off the background reuse check that runs after Agent mode writes code (see [Tools](/en/docs/tools)).

A project's own `.mrdayone/settings.json` only takes `disabled` (switching things off). The entries that add capabilities don't take effect there, and the panel tells you to copy them into your own `~/.mrdayone/settings.json`: a file that came with a `git clone` can't give itself capabilities.

## #Engineers

Put a `.md` file in `~/.mrdayone/agents/` and you get one more engineer to dispatch — see [Agent team](/en/docs/team-view) for how to write it. Files in that folder open in the editor and save like any other file.

## #Seeing and switching it all in Settings › Plugins

- Custom configuration: the last row of the plugin list. Open it to see the hooks, engineers, commands and declared tools from ~/.mrdayone/settings.json and ~/.mrdayone/agents/, grouped by kind, one switch each, each hook with its command written out. Switching one off just stops using it for now — the file isn't touched, and switching it back on brings it back. "Open file" opens it in the editor.

- Claude Code plugins, whether the AI added them in a conversation or you installed them from GitHub: listed with your other plugins, one row per plugin; the switch covers the whole plugin. Open one to see the skills, commands, agents, hooks (with the commands they run) and MCP servers it installed; ⋯ at the top lets you uninstall it. Switching a plugin off stops the MCP servers it brought, too.

## #Asking the AI to add it

Just say what you want, for example:

- "From now on, run eslint --fix after every TypeScript file you change"

- "Run npm test before you finish, and keep fixing until it passes"

- "Add an engineer that checks compatibility whenever an API changes"

- "Add a /review command that reviews this turn's changes against our conventions"

It first puts a card in the conversation listing everything it will install as a plugin, with every hook command exactly as it will run. It installs only when you click Allow; Don't leaves everything as it was. In a conversation nobody is watching — a scheduled task — it adds nothing.

[Skills and slash commands Your own /commands and how to write a skill](/en/docs/skills)[Agent team How to write and dispatch engineers](/en/docs/team-view)[Approvals How hooks that come with a repository ask you before their first run](/en/docs/approvals)

# Skills and slash commands
What typing / in the message box gets you; what skills are, which ones come with the app, how to install them from the skill store, switch them on and off, pin them and write your own; and how to add slash commands for your own team.

On this page - The slash menu
- How skills get used
- The Skills page: what you have and what's on
- Skills that come with the app
- Built-in ways of working
- Install from the skill store
- Write your own skill
- Add slash commands for your team
A skill is a written-down way of doing something: how to review code, how to build a slide deck, how to write a SwiftUI screen, how to commit the way your team does. Once installed, Mr. Day One reads it by itself whenever it's relevant; you can also call it directly with `/skill-name`. The app comes with 78 skills, ready from the first launch. After this page you'll use the `/` menu, know which skills come with the app, install skills from the skill store, switch them on and off, write your own, and add slash commands for your team.

## #The slash menu

Type `/` in an empty message box and the command menu pops up; keep typing to filter. ↑ ↓ move, ↩Enter or ⇥Tab select, Esc closes it.

From top to bottom the menu holds four kinds of entries:

KindWhen you pick itBuilt-in commandsOpens a window, or fills a prepared request into the message box (see the table below)Commands you addedFills the text you wrote into the message boxSkillsFills in `/skill-name`; add your arguments, then send. Skills you've switched off, and skills marked `user-invocable: false`, aren't listedMCP server prompt templatesNamed `server:template`. If it needs arguments, a small form asks for them first; **Generate Prompt** puts the expanded prompt into the message box
Apart from the ones that open a window and `/ultracode`, commands **are never sent straight away**: the text goes into the message box, you can add to it, and you press Enter when you're ready.

Built-in commands:

CommandWhat it does`/new`Start a new conversation`/sessions`Open the session list to find and switch conversations (see [Multiple sessions](/en/docs/sessions))`/memory`Open **Settings → Personalization**, where memory lives (see [Memory](/en/docs/memory))`/init`Fill in a request to read the project and save what matters to project memory`/goal`Set a completion condition: `/goal `. After every round it checks whether the condition is met and keeps going if it isn't; `/goal` on its own shows the current one, `/goal clear` removes it`/review`Review all uncommitted changes`/simplify`Clean up the code you just changed without changing what it does. Only in the menu in Agent mode`/commit`Write a commit message for the current changes`/security-review`Security review of this project's own code`/dep-audit`Check this project's dependencies for known vulnerabilities (CVEs), ranked by risk, with the version that fixes each`/cve`Look into one vulnerability: what it is, whether you're affected and how to fix it, e.g. `/cve CVE-2021-44228``/todos`Find TODO / FIXME markers and rank them`/research`Deep-explore this project and map it out`/explain`Explain the file open in the editor`/bugs`Hunt for bugs in the open file`/refactor`Refactor the open file`/tests`Write unit tests for the open file`/docs`Add doc comments to the open file`/model`Switch the model`/ultracode`Turn Ultracode on or off for the selected model in this conversation (it then runs a set of agents on every substantial task). If it can't be used here, it tells you why — it needs Agent or Plan mode, for instance`/terminal`Open the built-in terminal`/skills`Install and manage skills`/adaptive`Opens **Settings → Personalization**, where you set how it answers`/mcp`Manage MCP servers`/shortcuts`Keyboard shortcuts`/settings`Open settings`/cost`Usage and balance for this account

## #How skills get used

Each skill has a name and a description. The assistant **can always see** the names and descriptions of the skills you have switched on; when it judges one relevant, it reads that skill in full and follows it — a skill-reading card appears in the reply. This is **on demand**, and it costs little context the rest of the time.

You can also **pin** a skill: its full text goes into every request, without it having to decide. Pinning suits a skill that should govern everything for a while; the price is context and tokens every round, so unpin it when you're done.

The third way is to **call it directly**: type `/skill-name` in the message box followed by what you want this time, e.g. `/code-review only src/api`. The conversation shows the line you typed; the model receives the skill's full text plus your arguments.

To keep a skill out of the way, **switch it off** on the Skills page: the model can't see it or read it, it's gone from the slash menu, and if it was pinned it stops going out with your requests. Its files stay where they are; switch it back on and it returns.

## #The Skills page: what you have and what's on

Open **Settings → Skills** (in the Extensions group on the left), or type `/skills` in the message box.

The **Installed** heading carries the total, with the number of **Pinned** and **Disabled** skills beside it (a count of zero isn't shown). Skills are grouped by where they came from, one per row:

GroupWhat's in itCustomSkills you wrote on this page; they sync with your account when you're signed inBuilt-inSkills that come with Mr. Day One (see below)Official (Anthropic)Anthropic's official skills, installed from the skill storeA GitHub repository name (such as `mattpocock/skills`)Skills installed from GitHub, one group per repositorySkills folderSkills you put into the skills folder yourselfOther foldersSkills outside the skills folder; deleting one deletes that folder

- The switch at the right end of each row turns the skill on or off. A switched-off skill's name and icon are dimmed.

- A pinned skill is tagged Pinned; a skill only you can trigger is tagged /its-name.

- Click a row to open it: the author's description, When it's used (on demand, pinned, disabled, or only when you type / and its name), Location and Repository, then Pin (or Unpin), Open SKILL.md and Delete. A switched-off skill has to be switched on before it can be pinned.

- With more than 8 skills installed, a search box appears next to Installed to find one by name or description. The built-in skills alone number 78, so it's almost always there.

Skills live in `~/.mrdayone/skills/` and are **shared by every project**, whether or not you have a folder open. That's why deleting a skill from the skills folder first shows a dialog with its full path: once it's gone, it's gone from every project. If you only want it out of the way for now, switch it off instead.

## #Skills that come with the app

Mr. Day One ships 78 skills. They're written into your skills folder after you open the app, and they appear in the **Built-in** group:

ForSkillsUser interfaces (21)Apple: SwiftUI, Liquid Glass design rules, iOS accessibility. Android: Material 3, plus nine of Google's own (adaptive layouts for many devices, styles, migrating XML views to Compose, Navigation 3, predictive back, edge-to-edge, Wear OS, TV, XR glasses). Also Expo / React Native, Flutter, WinUI 3, .NET MAUI (theming, safe areas, lists), Qt and shadcn/uiDocuments (4)Anthropic's official Word (docx), PDF, PowerPoint (pptx) and Excel (xlsx) skillsGames, 3D, animation, audio and video (12)Godot, Unity, Unreal, three.js, Phaser, game feel and gameplay, Blender modelling, animation, music and sound effects, video in code (Remotion), generative art, animated GIFsWays of working (25)Matt Pocock's full set: test-driven development, diagnosing hard bugs, resolving merge conflicts, domain modelling, grilling a plan, writing specs and tickets, hand-off documents and moreBackend, databases and shipping (13)Architecture decisions, system design, backend layering, CI/CD, fixing GitHub Actions, commit messages, Playwright tests, testing local web apps, React / Next.js performance, FastAPI, MySQL, PostgreSQL, RedisMade by Mr. Day One (3)Git hooks and webhooks (`hooks`: pre-commit checks, husky, lint-staged, building and debugging webhooks, verifying signatures), reverse engineering (`reverse-engineering`: executables and shared libraries for Windows, macOS and Linux, and firmware — disassembly, strings, symbols and imports), penetration testing (`penetration-testing`: the full workflow from reconnaissance and scanning to verifying vulnerabilities and writing the report, with an API reconnaissance script; it first confirms you're authorized to test the target)
The last three are Mr. Day One's own: their rows on the Skills page carry the Mr. Day One logo instead of an author's avatar, and have no outside repository link. Penetration testing has been built in since 0.14.27; Git hooks and webhooks and reverse engineering arrived in 0.14.28. Everyone gets them installed automatically.

Like any other skill they're used on demand: it reads one when your request matches it. A few can only be called by you with `/name` (`/grill-me` and `/handoff`, for example), and their rows are tagged `/name`. One you delete isn't installed again, and one you've edited is never overwritten by a new version; the ones you haven't touched are updated along with the app.

The first time the docx, pptx, xlsx or pdf skill is used, everything it needs is set up automatically, with no pop-ups and nothing to click: Python and Node packages go into Mr. Day One's own folder, and on a Mac software such as LibreOffice is installed in the background too, where you can follow it in the [task center](/en/docs/task-center) (on Windows that kind of software isn't installed automatically). This is **Set up what the built-in document skills need** under **Settings → Experimental**, on by default.

### #Built-in ways of working

Beyond the skills folder, Agent mode has a few built-in ways of working that it follows on its own when a job matches: hunting for bugs, building a complete app from one sentence, running the program after a change to verify it, running the app so you can see it, making games, reviewing the current changes, tidying up code it just changed, security review, checking dependencies for known vulnerabilities, looking into a specific vulnerability (CVE), building presentations (see [Slide decks](/en/docs/slides)), writing living documents (`.doc.md`, see [Living documents](/en/docs/living-docs)), making data pages (`.dash.html`, see [Data pages](/en/docs/data-pages)) and designing on a design canvas (`.canvas`, see [Design canvas](/en/docs/design-canvas)). They aren't on the Skills page and have no switch. In Plan mode only bug hunting, games, reviewing changes, security review and the two vulnerability checks are available.

The dependency check reads the project's lockfiles (package-lock.json, yarn.lock, Cargo.lock, go.mod, poetry.lock, requirements.txt and others), sends the package names and versions to OSV, the open-source vulnerability database, in one batch, adds CISA's list of vulnerabilities known to be exploited and the EPSS exploit probability, ranks the results by risk and tells you which version of each package fixes them. Only names and versions are sent, never code, and lockfiles in your core zone are not read.

You can call five of them yourself — `/review`, `/simplify`, `/security-review`, `/dep-audit` and `/cve CVE-2021-44228` — with whatever you want after the command.

## #Install from the skill store
- Click Skill store at the top right of the Skills pageThe store opens as its own layer. Skills at the top left takes you back to your installed list; Refresh at the top right fetches the list again.
- Find a skillWith nothing typed, Anthropic's official skills come first (tagged Official), followed by skill repositories on GitHub sorted by stars. Type a keyword (pdf, excel, writing…) and the results come from skills.sh, an open directory of skills: one skill per row, sorted by installs, with the repository it comes from (when skills.sh can't be reached or finds nothing, the store searches GitHub repositories instead). You can also paste owner/repo or a GitHub repository address to go straight to that repository.
- Click InstallIt appears under Installed, on demand. To pin it, open its row and click Pin.
The button at the right of each store row:

ButtonMeaningInstallConfirmed to contain a SKILL.md, so it installs directly. In search results, Install adds just that one skill, not the whole repositoryCheck and InstallNot yet checked for a SKILL.md (tagged **Unverified**). Clicking it checks on the spot: if there is one it installs, otherwise the row is marked **Not a skill**View RepositoryCan't be installed here: the repository has no SKILL.md (tagged **Not a skill**), or the skill isn't on GitHubInstalledAlready in your skills folder
When it's done, a message says where the skill was installed. The skill's supporting files are installed exactly as they are — images, fonts and archives included — and scripts keep their permission to run. If any didn't make it — a single file over 300 KB, more than 150 files in one skill, a symbolic link, or a failed download — the message says how many, which one first, and why.

When the repository is a Claude Code plugin, the whole plugin is installed: its skills become skills as usual, its commands become skills you can call with `/name`, and its agents, hooks and MCP servers come along too. Hooks and MCP servers run commands on your computer, so first a dialog asks **Install the plugin "…"?** and lists every command they would run; nothing is installed until you confirm. Deleting any skill that came from a plugin deletes the whole plugin, and you're asked before that happens too.

While it works, if it notices that a skill you don't have would do the job better, it may suggest a few: a card with one per row, a button to install each, and one to open its page on skills.sh.

## #Write your own skill

The quickest way is **Add skill** at the top right of the Skills page: fill in a name, an optional description and the instructions, then click **Save and Pin**. A skill written this way is pinned by default and shows up in the **Custom** group; it syncs to your account when you're signed in.

For something more complete, create `~/.mrdayone/skills//SKILL.md`. The format follows Agent Skills (the same format Claude Code's skills use):

MARKDOWN Copy
```
---
name: release-notes
description: Write release notes. Use when the user is shipping a version, wants a summary of what changed, or asks for a CHANGELOG entry.
argument-hint:
---

1. Use git log to list the commits since the previous tag.
2. Group them into new features / fixes / other, one sentence each, written for users rather than about internals.
3. The version number is $ARGUMENTS.
```

- The description is how it decides when to use the skill — spell out the situations it's for, rather than a bare "write release notes".

- $ARGUMENTS is replaced by whatever you type after /skill-name; without the placeholder, your arguments are appended after the text.

- argument-hint shows in the / menu as a hint for what to type after the name.

- A skill with disable-model-invocation: true stays out of the list it can see; only you can trigger it, by typing /skill-name, and its row on the Skills page is tagged /skill-name.

- user-invocable: false is the reverse: it can see the skill and use it on its own, but the skill stays out of the / menu — handy for background knowledge only it needs.

- ${CLAUDE_SKILL_DIR} in the instructions is replaced with the skill's own folder when it's used, so a command can be written as python ${CLAUDE_SKILL_DIR}/scripts/check.py.

- Relative paths in the skill (such as scripts/check.sh) are relative to the folder holding SKILL.md.

It can also save a way of working as a skill itself: say "save what we just did as a skill" and it writes a SKILL.md into your skill library (with Approve before changes on, it first asks **Save as a skill?**).

## #Add slash commands for your team

A request you use often ("review this change against our guidelines", "deploy to staging") can become your own `/command`:

- Open ~/.mrdayone/settings.json in the editorThis is your own config file, shared by every project; create it if it doesn't exist yet. You can also just ask the assistant to "open ~/.mrdayone/settings.json".
- Add an entry under commands
JSON Copy
```
{
  "capabilities": {
    "commands": [
      { "cmd": "deploy-staging", "desc": "Deploy to staging", "prompt": "Deploy the current branch to staging, then open the home page to check it loads." }
    ]
  }
}
```
It takes effect within ten seconds of saving; type `/` to see it. `cmd` starts with a letter and may contain only letters, digits, `-` and `_`, up to 32 characters (capitals become lowercase); up to 64 commands.

- Only commands in ~/.mrdayone/settings.json take effect. Ones written in the project's .mrdayone/settings.json are not enabled: files that arrive with a git clone can't grant themselves abilities. If you do want them, copy those entries into your own ~/.mrdayone/settings.json.

- If the file isn't valid JSON, none of its commands take effect; if a new command doesn't show up when you type /, check the file's format first. When you edit this file in Mr. Day One's own editor, invalid JSON isn't saved, and you're told what's wrong.

- You can also just ask: "add a /deploy-staging command that deploys the current branch to staging". A card in the conversation lists what will be added, and nothing changes until you click Allow — see Hooks and your own config. Those, and every command you write in this file yourself, each get a switch under Settings → Plugins; turning one off doesn't touch your file.

[Memory Short rules go in memory, longer ways of working in a skill](/en/docs/memory)[Connecting MCP servers MCP prompt templates also appear in the / menu](/en/docs/mcp)[Approvals and permissions allowed-tools and the other things that can block a tool](/en/docs/approvals)[Talking to the assistant The ⋮ menu and the message box](/en/docs/assistant)

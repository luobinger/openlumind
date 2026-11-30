# Tools
Every kind of action the assistant can take — files, commands, Git, the web, browsers, the desktop, databases, generated media — which modes can use them, and which ones ask you first.

On this page - By category
- What each mode can use
- How it picks tools
- Which actions ask you first
- Limits that hold whether approval is on or off
- What a tool card shows
A **tool** is a concrete action the assistant can take: read a file, change a few lines, run a command, search the web, click a button in a browser. Each time it uses one, a **tool card** appears in the chat saying what it did and how it went. This page lists every tool in v0.14.28, which modes can use which, how the assistant picks them, and which actions ask you first.

The list below is searchable and grouped by category, with a sentence on each tool:

 AllRead-onlyMakes changesDependsAllFilesSearch & navigate codeCommands, terminal & systemGit & hostingWeb, browser & desktopResearchData & documentsDesign & mediaDelegation, plans & memoryThe app itself
#### Files
- read_fileRead-onlyReads a file; long files are read page by page.
- list_dirRead-onlyLists what is in a folder.
- edit_fileMakes changesReplaces one exact passage in a file with new text.
- multi_editMakes changesSeveral replacements in one file at once; if one does not match, none is written.
- write_fileMakes changesCreates a file or rewrites one whole.
- fsMakes changesDeletes, moves, renames and copies files, makes folders, formats a file.
- download_fileMakes changesDownloads a file from a URL into the project.
- create_projectMakes changesCreates a project folder and starts working in it when none is open.

#### Search & navigate code
- searchRead-onlySearches the project's text: by pattern, exact words or meaning.
- find_filesRead-onlyFinds files by name or pattern.
- find_symbolRead-onlyFinds where a function, class or variable is defined, by name.
- lspRead-onlyUses the language service: definitions, references, signatures, outlines, diagnostics.

#### Commands, terminal & system
- run_cmdMakes changesRuns a command (build, test, install) and gets its exit code and output.
- terminalDependsStarts long-running commands in the app's terminal tabs (dev servers, watchers), reads, waits for or stops them.
- debug_controlDependsDrives a debug session that is already running: inspect, evaluate, continue.
- systemMakes changesControls apps through the system: open, switch, use their menus.

#### Git & hosting
- gitDependsStatus, diffs and history; commits, pushes and branches only when you ask.
- ghDependsThis repository's pull requests and CI on GitHub; opens a PR or replies only when you ask.
- repoRead-onlyReads other projects' repositories on GitHub, GitLab, Gitee and Codeberg.
- worktreeMakes changesMakes Git worktrees to try approaches side by side without touching the main folder.

#### Web, browser & desktop
- web_searchRead-onlySearches the web for titles, links and snippets.
- web_fetchRead-onlyOpens a public web page and reads its text.
- http_requestDependsSends HTTP requests: test a local service, call an API, fire a webhook.
- screenshotRead-onlyTakes a screenshot of a URL to look at.
- browserDependsDrives a browser: open, click, fill in, read — also inside your own browser.
- read_screenRead-onlyReads the buttons and text in an app's window.
- ui_clickMakes changesPresses a control that was read from an app's window.
- computerMakes changesSees the screen and uses the mouse and keyboard to work other desktop apps.
- appDependsWorks one desktop app in the background: captures its window, finds buttons, clicks, types and picks menu items without bringing it to the front.
- test_flowDependsSaves a run of browser and app steps as a test case, then replays it, compares screenshots and writes a report.
- captureDependsCaptures HTTP(S) traffic, reads the requests, replays one.
- remoteMakes changesConnects to another machine; files and commands then happen there.

#### Research
- knowledge_searchRead-onlySearches the product's own library: practices, real package APIs, official docs.
- package_searchRead-onlyLooks up a package in its registry: whether it exists, which versions.
- package_sourceRead-onlyReads the source and API of a dependency as installed in this project.
- developer_community_searchRead-onlySearches many developer communities at once for real pitfalls and discussion.
- lookupRead-onlySearches one named public source: bundle sizes, icons, design showcases and more.
- liveRead-onlyLive public data: weather, earthquakes, places nearby and more.

#### Data & documents
- db_queryDependsQueries or changes a database directly (MySQL, PostgreSQL, SQLite, MongoDB, Redis and more).

#### Design & media
- view_imageRead-onlyActually looks at an image in the project: a mockup, an error screenshot, an asset.
- generateMakes changesGenerates images into the project: new images, edits, resizing and format changes.
- designDependsThe design loop: options to pick from, live style previews, tokens from a site, design-vs-build checks.
- scaffoldMakes changesLays down a project skeleton (site or game), or publishes a finished site to a subdomain.
- visualizeRead-onlyDraws charts, diagrams and small interactive widgets right in the answer.

#### Delegation, plans & memory
- update_planRead-onlyWrites or updates the task plan, shown in the conversation as a checklist.
- ask_userRead-onlyAsks you with a question card when unsure, and carries on with your answer.
- exit_plan_modeRead-onlyIn Plan mode, puts the finished plan in an approval card in the conversation for you to approve.
- run_subagentRead-onlySends a read-only helper to investigate a broad question and report back.
- run_workerMakes changesSends a helper that can write files to do one well-bounded subtask.
- rememberMakes changesSaves a fact to memory across conversations, recalled when it is relevant.
- read_skillRead-onlyReads an installed skill and follows it.
- save_skillMakes changesSaves a procedure as a reusable skill.
- load_guideRead-onlyFetches one of the app's built-in guides when needed.

#### The app itself
- scheduleMakes changesSchedules a task the app runs again by itself (every day at 9, again in 20 minutes).
- mcp_serverDependsLists and manages the MCP servers you have configured.
- assemblyMakes changesManages capability modules you have assembled into the app.
- assembly_uiMakes changesBuilds and manages your own interfaces in the app's interface builder.
- assembly_taskMakes changesCombines existing tools into long-lived, time-triggered tasks.
58 tools

## #By category

CategoryWhat it can doToolsFilesRead files (including the text of PDF, Word, PowerPoint and Excel files, with PDF page numbers marked; a scanned PDF with no text is shown to it page by page as images, and it can ask for particular pages; recordings and videos are first turned into text with timestamps, and a video also brings a few key frames picked where the picture changes — transcription is billed by the minute; opening an executable or shared library shows its format, architecture, entry point, sections, imports and exports, and symbols), list folders, write, make exact replacements, change several places at once; read and edit text in legacy encodings such as GBK and in UTF-16, writing it back in the original encoding; change one cell of a Jupyter notebook; delete, move, copy, create folders, format; look at images; download a file into the project; with no folder open, create a project folder under `~/MrDayOne/` and switch to it`read_file` `list_dir` `write_file` `edit_file` `multi_edit` `notebook_edit` `fs` `view_image` `download_file` `create_project`Search and code understandingSearch the project by text, regex or meaning (PDF, Word, Excel and PowerPoint files are searched by their text and hits name the page; scans, and documents it has not finished reading the first time, are reported as not searched); find files by name (the app scans the folder in one pass; files ignored by .gitignore, such as `.env`, are still found, while dependency and build folders are skipped); find where a symbol is defined; go to definition, find references, read diagnostics; search the product's curated reference library`search` `find_files` `find_symbol` `lsp` `knowledge_search`Commands and terminalRun a command and get its exit code and output: `bash` (Git Bash on Windows), or `pwsh` for PowerShell-only syntax (PowerShell 7 when installed, otherwise the PowerShell 5.1 that ships with Windows); up to 30,000 characters of output reach it (8,000 before 0.14.28); long builds, tests and downloads move to the background and keep running, and it's told when they finish; start long-running services in terminal tabs, read their output (it can wait until a given piece of text shows up), stop them, wait for a condition; set its own breakpoints (optionally conditional, shown in the editor gutter), step and read variables in a debug session you started with F5; work on another machine`bash` `pwsh` `terminal` `debug_control` `remote`Git and code hostingStatus, diffs and history; commit, push, pull, branches, stashes; pull requests and CI through `gh`; read other repositories on GitHub, GitLab, Gitee or Codeberg; try approaches side by side with git worktrees; move this session into its own worktree and back, and merge in the base branch's latest commits`git` `gh` `repo` `worktree` `enter_worktree` `exit_worktree` `sync_with_base_branch`Research on the webWeb search, fetch a page's text, send HTTP requests (a GET follows redirects by itself); look up packages and versions, read the real API of an installed dependency; search developer communities at once; search one named public source; live data such as weather, earthquakes or nearby places`web_search` `web_fetch` `http_request` `package_search` `package_source` `developer_community_search` `lookup` `live`Browser and previewOpen pages, click, type, take screenshots, inspect network requests, record a run of actions as a GIF; screenshot a page; capture HTTPS traffic; save a sequence of browser or app actions as a test case, then replay it, check it step by step, compare it with last time's screenshots and write a report; start the dev servers listed in the project's `.mrdayone/launch.json` and look at the app in the editor's preview`browser` `screenshot` `capture` `test_flow` `preview`Computer and phoneTake over the mouse and keyboard anywhere on screen; work in one app in the background without bringing its window forward — open it, capture its window, find buttons and fields, click, type, press keys, scroll, use its menus; teach you a task step by step with tooltips on your real screen; boot an Android emulator, a connected Android phone or an iOS Simulator to install and test your own mobile app`computer` `app` `teach` `mobile`DatabasesQuery MySQL, PostgreSQL, SQLite, SQL Server, MongoDB, Redis, ClickHouse, Elasticsearch and more`db_query`Office documentsMake, edit and read Word, Excel, PowerPoint and PDF files: the built-in docx / xlsx / pptx / pdf skills write a script and check the result, see [Office files and archives](/en/docs/office-files); in Agent mode it also makes slide decks (`.slides.html`), living documents (`.doc.md`) and data pages (`.dash.html`) — see [Slide decks](/en/docs/slides), [Living documents](/en/docs/living-docs) and [Data pages](/en/docs/data-pages)`read_skill`Generation and designDraw charts, flowcharts, structure diagrams and small clickable tools right in a reply; generate images (several at once, at an exact size and format, or changing just one region of an existing image — see [Generating images](/en/docs/images)); design boards (a few directions side by side; pick one with 「选这个方向」, "go with this direction"), designing on a design canvas (`.canvas`, see [Design canvas](/en/docs/design-canvas)), live style options, explainer images, extracting design tokens from a page, building a full light and dark color palette from one main color (contrast checked, written into the stylesheet), matching a design language (Google's Material, Apple, Microsoft Fluent, HarmonyOS, WeChat mini programs, Ant Design and others — the icons, fonts, components and imagery each one uses), studying an app installed on your computer (measuring its colors, fonts, sizes and corner radii, reading its own style files; its screenshot and app icon are saved so they can serve as references for generated images), checking a build against a design, recording a demo; lay down a project skeleton (the Michael Design base by default; name a design language and it lays down that language's official component library instead — Fluent, Ant Design, Element Plus, Carbon, Primer, an iOS-style kit and others, single-page HTML included; Python desktop programs get Flet (Material 3 / Apple style) or PySide6 (qt-material / Fluent) bases; a web UI can also be wrapped as an Electron desktop app or a Python window (pywebview), or given the Tauri init command; where one style has several bases it knows which fits), publish a finished site; send a page, drawing or report it made straight to you`visualize` `generate` `design` `scaffold` `send_user_file`MCPManage MCP servers; call the tools that connected servers provide`mcp_server` plus each server's own toolsSkillsRead a skill's instructions, save a routine as a skill, read a built-in guide; suggest skills from the public skill directory that fit the task`read_skill` `save_skill` `load_guide` `suggest_skills`Subagents and workflowsSend read-only specialists to investigate in parallel; send a writer limited to specific files; when you ask for several agents, run a script that orchestrates a batch of them (review a change along several lines, then check each finding)`run_subagent` `run_worker` `workflow`SessionsStart a separate session for an independent task, or hand the current one off to a new session; see the other sessions on this computer, message them, look back through past conversations; arrange sessions side by side in the window`start_session` `hand_off_to_session` `list_agents` `send_message` `sessions` `session_view`Planning, questions and wrap-upShow you a step checklist (or keep a task list with dependencies); show a question card for you to pick from; enter Plan mode to write a plan first, then put an approval card in the conversation; propose a completion goal that a separate reviewer checks; split the conversation into chapters; fill the next-step box at the end of a turn; send you a desktop notification when something finishes`update_plan` `task_create` `task_get` `task_update` `task_list` `ask_user` `enter_plan_mode` `exit_plan_mode` `propose_goal` `mark_chapter` `wrap_up` `push_notification`SchedulingHave a request run by itself later — on a repeating schedule or once at a set time; list, change, run now or remove. Each run starts a new session; one that came due while the app was closed runs once the next time you open it`schedule`Plugins and APIBuild plugins: add lasting AI tools, panels, click actions, timed reminders and interface changes to Mr. Day One (all under Settings › Plugins, see [Settings](/en/docs/settings)); add engineers, hooks and slash commands from one sentence (after showing you a card, see [Hooks and your own config](/en/docs/hooks)); open Mr. Day One API keys for your own code and scripts`plugin` `agent_config` `api_keys`RelaysIf you run a one-api, new-api or sub2api relay: connect it to Mr. Day One (you paste a token into a pop-up window; it never passes through the chat), see each relay's status and last 7 days, set how you get paid, pause or remove it`relay`
There is **no** video generation. Publishing a site requires signing in.

A web search asks several search engines at once; once the first results are in, it waits only 0.8 seconds more for the others to be merged in. The same page or the same search asked for again within 15 minutes reuses the earlier result and says how long ago it was fetched; addresses on this computer or your local network are always requested fresh. If fetching a page failed within the last 3 minutes, it doesn't wait on the same address again — the card gives the earlier failure straight away. When fetching a page or an HTTP request fails, the result says which kind of failure it was: the connection failed, the connection timed out, the request timed out, the response broke off halfway, or a redirect couldn't be followed. Only the two that fail at once (a failed connection, a response cut off halfway) are retried, once, after a second; timeouts aren't retried.

You can also add tools of your own: connect an [MCP](/en/docs/mcp) server, write a [skill](/en/docs/skills), or have the AI build a plugin that hooks up your own APIs (see [Settings](/en/docs/settings)); and one line in `~/.mrdayone/settings.json`, `"advisor": "model name"`, adds **Ask advisor**: at a sticking point it hands the whole conversation to the stronger model you named and carries on with its advice, each consultation billed at that model's rate (see [Hooks and your own config](/en/docs/hooks)). A project where you've imported another AI tool's history under **Model Records** also gets a tool for searching that history (see [Memory](/en/docs/memory)).

## #What each mode can use

ModeToolsAskIt doesn't get the tools that write files, run commands, drive a browser or control the computer, nor the one that hands over a plan. It starts with web search, page fetching, public-source lookup and live data, and it can draw charts in its reply, take screenshots and look at images; with a folder open it also gets reading files, listing folders, searching, finding files and finding symbols; with skills installed it can read them; and MCP tools that their server marks as read-only can run. Anything that would change something is blocked, and the card says so (⛔ Ask 模式下禁止…, "not allowed in Ask mode").AgentAll of them (`pwsh` needs PowerShell on the computer: on Windows without PowerShell 7 it uses the built-in 5.1, elsewhere PowerShell 7 must be installed; on Windows without Git for Windows there's no `bash`, and commands all go through `pwsh`).PlanThe read-only set: it can read, search, research, look at Git history, draw charts in its reply, take screenshots to check how something looks, and send read-only subagents to investigate in parallel; anything that changes things — running commands, clicking and typing in a browser, controlling the computer — is blocked. It does hold the file-writing tools, but they only work on its own plan file, and writing that file never asks you, even with Approve before changes on; once the plan is written it has a tool for putting the approval card in the conversation, and it can ask you with a question card where it's unsure. Actions inside Git, MCP and similar tools that would change something are blocked, and the card says so (⛔ Plan 模式下禁止…, "not allowed in Plan mode"). MCP tools that their server marks as read-only can run.
How the three modes differ is covered in [Ask, Agent and Plan](/en/docs/agent-modes).

## #How it picks tools

It doesn't carry every tool at once. Each turn starts with a fixed set for the mode, and that set doesn't change with the wording of your message:

- Agent: reading and writing files, search, commands, the terminal, Git, the web and HTTP requests, diagnostics, subagents, the step checklist and questions, drawing in its reply, the browser and screenshots, live preview, and starting another session.

- Plan: reading, search, Git, diagnostics, the web, drawing, screenshots and read-only subagents, plus writing its plan file, asking you and handing over the plan.

- Ask: web search, page fetching, public-source lookup, live data, drawing and screenshots; with a folder open, the five project readers as well.

All three modes also get: the two tools for looking up code repositories and the built-in knowledge base; the skill reader, if you have skills installed; the tool for searching imported history, in a project where you've imported another AI tool's history under **Model Records** (projects with nothing imported don't get it); your MCP servers — one with only a few tools is loaded whole, and ones that don't fit stay listed by name; and the tools hooked up in your plugins (only the read-only ones in Ask and Plan). While the Settings window is on the **Plugins** page, or you've just clicked **New plugin** or **Adjust with AI** there, the assembly tools come along too.

For the tools it didn't start with, it knows their names and when they're useful, and loads them itself when needed: by calling one by name, or by looking it up first — you'll see a **Find tools** card, and opening it shows which tools were loaded.

Three rules shape what you see:

- Whether to look first is the model's call. Agent and Plan don't force a tool call at the start of a turn: it can answer a question directly and reach for files or lookups when there's work to do. In Ask, only questions whose answers change — weather, prices, news, the latest version — always get looked up first; a concept or a code example it usually answers directly.

- So is checking its own work. When it has changed something you can see in a browser, it decides for itself whether to open the page or take a screenshot, and that isn't blocked just because you didn't ask. In 0.14.11 this was blocked as "automation wasn't requested" (用户没要求自动化，未执行); from 0.14.12 it isn't.

- Hand-written code gets a reuse check after the answer. When a turn in Agent mode adds 30 or more new lines to code files, a read-only checker goes over them in the background after you have the answer, looking for pieces that the project, the standard library, an installed dependency or one common library already does. If it finds some, a follow-up turn switches them and says what changed; since 0.14.28 the answer no longer waits for it. To turn it off, put "reuseCheck": false in ~/.mrdayone/settings.json.

## #Which actions ask you first

That depends on **Approve before changes**, under **Settings → Agent → While it works**:

- Off (the default): nothing this switch covers asks — not even high-risk commands or deletions; they all run straight away (the few below are separate).

- On: actions with side effects bring up an approval sheet first; reading and querying never ask.

Roughly, with it on:

Asks firstDoesn't askWriting, editing, deleting, moving or copying files, creating folders and projects (edits show you a diff in the sheet)Reading files, listing folders, searching, finding symbols, reading diagnosticsRunning commands and starting terminal tasks (except read-only ones like `ls`, `cat`, `grep`, `git diff`)Web search, fetching pages, lookupsGit commit, push, pull, clone, stash, switching or creating branches; opening or replying to pull requestsGit status, diffs and historyHTTP requests other than GET; clicking, typing and uploading in the browser; controlling the computer, clicking app interfaces, opening apps and menusReading, screenshots and scrolling in the browserWorking in an app in the background, or using the mouse and keyboard in an app: asked once per app, the first time; on a phone or emulator: asked once per deviceDrawing a chart in a replySaving, replaying and deleting test cases, updating baselines; during a replay each step is approved as usualListing and viewing test casesDatabase statements that may change data; generating Office documents, images, audio and other files written into the project; downloadsRead-only database queriesCalling MCP tools (except servers from your own configuration); saving a skill; sending a subagent that writes files; creating, changing or deleting scheduled tasks; changing an API key's permissions or limit, or revoking itWriting to the memory folders, git worktrees, opening a new API key
A few things don't follow this switch and ask even when it's off: reading the clipboard, touching an app on the screenshot privacy list (password managers, chat, mail and the like), configuration in a repository that would run by itself, and the steps your data handling tier says to ask about; whether pushing code or opening a PR asks follows **Git** under Settings → Agent → **While it works**, **Don't ask** by default. Three more only ask with the switch on: sending content to an address you haven't authorized (see the next section); using a secret it read from a file or a command's output somewhere else for the first time, which puts a card in the conversation — "Allow AI to use … in this step?" — with **Allow once**, **Allow for this chat** and **Deny**; and writing into a hidden folder in your home folder or a big folder like Desktop. See [Approvals](/en/docs/approvals).

The sheet has three buttons: **Deny**, **Always allow for this session** and **Allow**. "Always allow" covers a narrow scope — only this exact command, say, or deletions in this one folder — and lasts only for this conversation; for deletions, moves, downloads, network requests and databases the button spells that scope out, in Chinese (「总是允许删除 build 里的文件」, "always allow deleting files in build"). The per-app question for background work has different buttons: **Allow for this conversation**, **Always allow** and **Deny**. High-risk commands and destructive database statements get a sheet whose title starts with ⚠️ and has no "always allow": they need your confirmation every time. When the sheet opens, focus is on Allow, so pressing Enter allows once; pressing Esc or closing the sheet counts as deny. See [Approvals](/en/docs/approvals).

## #Limits that hold whether approval is on or off

- The file tools (write, edit, delete, move) work inside the folders you have open. When one needs to write somewhere else, that folder is added to what it may write to by default, and you're told; a hidden folder in your home folder or a Library folder, where settings and keys live, or a big folder such as Desktop or Downloads, asks you first when Approve before changes is on; anything that can't be allowed is stopped, and the card says the path is outside the workspace (⛔ 路径超出工作区). Plan's plan file is the exception: it lives in your home folder under ~/.mrdayone/plans/.

- On a Mac, the commands it runs are in a system sandbox and can only write to the open folders, temporary folders and package caches; when the sandbox stops one, it's run again without the restriction by default (never with lockdown on). So to keep commands in check, turn on Approve before changes.

- Overwriting an existing file whole is stopped (⛔ 未读先覆盖) and it's made to read the latest version when the file changed on disk after it read it, or when what it read was cut short; a file it never read in this conversation is stopped the same way when Approve before changes is on, or when it's a Jupyter notebook.

- Actions that change something in Plan and Ask (apart from Plan writing its own plan file) are always blocked.

- With Approve before changes on, a command or request that would send project files or keys to an address you haven't authorized doesn't just go out: a card in the conversation asks "Allow the AI to send … to …?", with Allow once, Always allow that address (added to Addresses the AI is allowed to send to under Settings → Privacy and security) and Deny. Keys only count while focus is on the card, so a stray Enter doesn't let anything out. In a run nobody is watching, such as a scheduled task, it's simply stopped without a card. Your project's own git remotes, this computer and your local network are never stopped; see Privacy and security.

- On Windows, bash is the Git Bash that comes with Git for Windows, and pwsh is PowerShell 7. On a computer with neither installed, commands run in the PowerShell 5.1 that ships with Windows, and the assistant is told which version it is and writes for it (before 0.14.25 such a computer couldn't run any command) — see Troubleshooting.

## #What a tool card shows

Each tool it uses adds one row to the reply: what it did (Read, Write, Run, Web search, Browser…), what it did it to, and the result on the right; click the row to see the details. Rows for reading, searching, editing files and running commands often have a sentence above them saying what the step is for. A command's row shows a spinner while it runs and then an exit code such as `exit 0`; open it to see the output. One that moved to the background reads **Running in background**, and it's told when it finishes. A file-edit row shows lines added and removed, with an Undo button. A blocked row says who stopped it — for example ⛔ 用户已拒绝 ("you denied it"). A step that didn't succeed counts as failed: the row is marked failed with the reason, and it doesn't carry on as if it had worked. Reading and opening them is covered in [Watching it work](/en/docs/watch-it-work).

[Approvals What each button on the approval sheet does](/en/docs/approvals)[Ask, Agent and Plan How the three modes differ](/en/docs/agent-modes)[MCP Connect outside tools](/en/docs/mcp)[Watching it work Tool cards, live follow and stopping](/en/docs/watch-it-work)

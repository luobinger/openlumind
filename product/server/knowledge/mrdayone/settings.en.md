# Settings
What each page in the five groups of the settings window is for, the rows you'll use most and what they start as, and where your changes are kept.

On this page - Open the settings
- The five groups
- General
- Conversation
- Restore defaults
- Appearance
- Editor
- Shortcuts
- Usage
- Billing
- Ad mode
- Agent
- Privacy and security
- Computer use
- Personalization
- Smart routing
- Models
- Plugins
- Installed
- Inside a plugin
- Installing plugins
- .mdo files
- Discover
- Extensions
- Advanced
- Where settings are kept
All of Mr. Day One's settings live in one window: language, appearance, the editor, shortcuts, your account; how the AI talks to you, whether it asks before acting, what it may send out and how it may operate this computer; and extensions such as assemblies, MCP servers and skills. This page walks through the window in order and covers the rows you'll reach for most on each page. Almost every change **takes effect immediately** — there is no Save button; the few that need a restart (the interface font, for instance) ask you on the spot.

## #Open the settings

- Press ⌘Ctrl,. On macOS with the new look on, the Mr. Day One menu in the menu bar at the top of the screen also has Settings….

- Editor layout: click your avatar at the top right of the title bar (a gear when the new look is off) → Settings.

- Agents layout: the gear at the bottom of the left column, to the right of your account.

- Type /settings in the message box (/shortcuts goes straight to the Shortcuts page). In the Editor layout you can also search the command palette (⇧Shift⌘CtrlP) for "Settings" or "Keyboard Shortcuts".

The window is titled Settings. At the top of the left column is a **Search settings** box — type a few letters to jump to the matching row — and below it the pages, in groups. Press Esc or click outside the window to close it. Many rows show a one-line description; the full text sits behind **Learn more**.

## #The five groups

GroupPageWhat it's forSettingsGeneralApp language, country / region, Agent team, restoring defaultsSettingsAppearanceLight / dark, layout (Editor / Agents / Game), new look, interface font, UI zoom, the intro, Dayo, your own icon and skinSettingsEditorThe code editor's font, size, line height, display and automatic editsSettingsShortcutsView and change keysSettingsUsagePlan, how much quota is used, inviting friends, API keysSettingsBillingBalance, spending and the call-by-call recordSettingsAd modeSponsored content related to the conversation above, within or below answers (off by default)AIAgentHow the AI talks to you, whether it asks first, lets you watch, and how many agents it sends out at once; what it can do with your connections; what it keeps an eye onAIPrivacy and securityWhat is replaced before sending to the model, where the AI's commands may connect, the activity log, data handlingAIComputer useWhere the AI may type, which keys it may press and what is hidden in screenshots when it operates this computerAIPersonalizationThis project's memories, Remember after each conversation, your rules, how it answersAISmart routingCombine several models into one strategy (switch models by situation, fall back on errors, pick the subagent model) and choose it in the model menu like a modelAIModelsWhich models the model menu shows: one switch for verified-only models, plus a switch for each group and each modelExtensionsPlugins, MCP, Skills, OfficeThe plugins you and the AI add to Mr. Day One; MCP servers for outside tools, skills, the Office add-inAdvancedExperimental, AboutSwitches for newer ways of working; version, updates, documentation
An interface you had the AI assemble as **its own settings page** adds a page of that name to the left column too.

## #General

SettingWhat it doesStarts asApp language简体中文, English, 日本語, 한국어, Deutsch, Español, Português, Русский. It is also the language preference for AI replies and data tools.Chosen automatically on first launch; see below the tableCountry / regionShown as a flag in your profile, and used as the regional preference for AI and data tools.**Automatic (from time zone)**: worked out from this computer's time zone, with the result shown next to itAgent teamUnder **Team**, just above Restore defaults. Dayo splits work that can be divided across several subagents running in parallel — see [Agent team](/en/docs/team-view).Off
After switching you'll see "App language switched to …" — the editor's own menus (right-click menu, find box) follow **after a restart**. The interface text for all eight languages comes with the app, so switching needs no internet connection and no sign-in. When you're signed in, your language choice is also saved to your account.

**Which language you get on first launch**: if Mr. Day One has been installed on this computer before and a language was chosen, that one; a language set by the Windows installer counts too. Otherwise the app works out your country or region from the computer's time zone (only when the time zone can't tell — set to UTC, say — does it look up your IP address once) and uses the language spoken there. If that language isn't one of the eight, or it's an English-speaking place, it takes the first non-English language among your system languages that's one of the eight; failing that, English. If you've already used the app and picked a language, updating changes nothing.

The language you use is also recorded in `~/.mrdayone/settings.ini`, which uninstalling doesn't remove: a reinstall's first launch, and the next Windows installer or update, show that language.

### #Conversation

SettingWhat it doesStarts asTimelineShows a timeline to the right of the conversation in the Agents layout, one mark per message you send. Point at a mark to see which message it is; click it to jump there.OffShow message timesShows when you sent each message, just below it. Older messages have no recorded time and show none.Off

### #Restore defaults

The **Restore defaults** button on the last row of General puts language, region, theme, layout, app icon, skin, fonts and editor options back to how they started: **the app language goes back to Simplified Chinese**, country / region goes back to automatic, the layout goes back to Editor with the new look on, and your own icon and skin are removed. The **Team view** switch on the same page and switches on the Agent, Privacy and security and Computer use pages aren't affected, and neither are the Dayo rows, the intro animation, UI zoom or any shortcuts you changed.

## #Appearance

This page is about how the app looks; the details are in [Appearance, Dayo and game mode](/en/docs/appearance).

- Light / Dark: click a thumbnail to switch the whole app at once. Light is the default; the very first time you open the app after installing, it follows your system's light or dark setting.

- Interface mode: Layout picks Editor, Agents or Game (Editor to start; A tour of the window shows what each looks like); New look is on by default and only changes the look of the layout you're in; Font is the interface font (New font / Classic font) and needs a restart; UI zoom goes from 50% to 200%, or use ⌘Ctrl= to zoom in, ⌘Ctrl- to zoom out and ⌘Ctrl0 to reset; then Intro animation and Watch the intro again.

- Dayo: the mascot standing above the message box, plus the rows for Dayo's workshop, showing him on the desktop, weather, grooving to music and reminders.

- App icon: upload an image (under 8 MB) to replace the logo inside the app, the assistant's logo, the sign-in logo and the tab icon. The Dock and installer icons don't change. Use default appears once you've set one.

- App skin: upload an image (under 24 MB) to sit behind the whole interface; the chrome turns translucent so it shows through, while the code area always stays solid. Once a skin is set, a Skin strength slider appears (0–100, 45 to start); panels never drop below 62% opaque, so text stays legible at any setting. Remove skin undoes it.

The code editor's font, size and line height aren't here — they're on the Editor page.

## #Editor

SettingOptionsStarts asFont familyOnly the monospace fonts this computer actually has (SF Mono, JetBrains Mono, Cascadia Code, Fira Code, Menlo, Monaco, Consolas, System Monospace)A system monospace stack, listed as "Default · …" with the font really in use (usually SF Mono on a Mac, Consolas on Windows)Font size8–4813Line height0–60; 0 means automatic0Word wrapOff / On / At column / BoundedOffTab size1–8; when a file's own indentation can be detected, the file wins4Render whitespaceNone / Boundary only / Selection only / Trailing only / AllSelection onlyCursor animationBlink / Smooth / Fade / Expand / SolidSmoothMinimapOn / offOnSticky scrollOn / offOnBracket pair colorizationOn / offOnAuto saveOn / offOnAuto-correct identifier typosAfter a pause, rewrites a word that is one letter away from a keywordOffAuto-rename Chinese identifiers with AIAfter a pause, asks the model to translate Chinese identifiers in the file into English names and rewrites themOffInline completion in the editorWhen you pause typing, the code around the cursor is sent to the model to suggest a grey completionOn (the data handling level you pick under Privacy and security can change it)
The **Terminal** group has one row, **Scrollback lines**: how far back you can scroll in a terminal before older output is dropped — 1,000, 5,000, 10,000, 30,000 or 100,000 lines, 10,000 by default. More lines use more memory; a change applies to open terminals right away.

The two automatic rewrites are off for a reason. The first can't tell a misspelled keyword from a short name you meant (a variable called `elf` becomes `elif`). The second also rewrites interface text, comments and docstrings, saves automatically, and bills a model call each time.

## #Shortcuts

The global shortcuts you can change. Click **Change**, press the new combination (Esc cancels); a changed row is tagged **Custom**; **Reset All to Defaults** undoes every change. The full list of keys, and what to know before rebinding, is in [Keyboard shortcuts](/en/docs/shortcuts).

## #Usage

Signed out, this page only has a **Sign in** button. Signed in:

- At the top: your account and plan ("No membership" if you don't have one).

- Quota: Weekly quota (with when it resets), Monthly quota, Wallet, and a Member free quota or Free quota row. The membership rows show the percentage used, with a bar that turns yellow at 75% and red at 90%; Wallet shows your balance in ¥. How quota works is in Credits, usage and billing.

- Invite friends: each order a friend you invited pays for gives you a fixed amount you set, taken out of that order's credit; View my invite code opens the invite page of your web account in the browser, where you also set the amount.

- API keys: Manage API keys opens the API keys page of your web account — keys for your own code and scripts. You can also just ask Mr. Day One to create one. See API keys.

- API sessions: Let API keys open sessions on this computer, off by default. The open API and the SDK are for Basic, Power and Ultra members only; without a membership both rows say so.

## #Billing

Right under **Usage**. **Billing** in the picture (gear) menu and `/cost` in the chat box open this page: balance, last 30 days and total spent, relays you've signed in to with Mr. Day One, daily spend, spend by model, and the call-by-call **Activity**. Amounts are in ¥, to three decimal places. Each part is explained in [Credits, usage and billing](/en/docs/billing).

## #Ad mode

When it's on, sponsored messages related to the conversation appear while the AI works on a turn, labeled **Ad** in their top-left corner. Where they show up changes at random from turn to turn: above that turn's answer, between two of the AI's steps, or below an answer that finished normally. Ads are matched by our partner ad network. **Off by default**; turning it on or off here takes effect immediately.

Turning ad mode on doesn't earn you anything: no credit, points, discounts or cashback, and your token fees are the same either way. The **Spend ad credit** and **Ad credit** rows this page used to have are gone.

- Show ads: the main switch. When it can't be turned on, the row says why: you're signed out, our server isn't connected to an ad network yet, your data tier doesn't allow sending conversations to third parties (Zero retention, On-premises only), or confidential mode or lockdown mode is on.

- Ad network: whether our server is connected to our partner ad network.

- What is sent to the ad network: only what you said this turn and the AI's text answer (code blocks removed, keys and other secrets replaced with placeholders), plus your IP address and app identifier (for fraud prevention and regional matching). File contents, project code, tool output and system instructions are never sent. Your account details aren't shared either — the ad network only gets an identifier derived from your account that can't be reversed.

Ads are frequency-capped and won't appear every turn; a conversation keeps only the latest turn's ads, and × closes any one of them. Clicking an ad opens it in your system browser.

## #Agent

SettingWhat it doesStarts asConversation styleChanges only how the AI talks to you in the conversation: Standard / Natural: talks like a person / Playful: memes and banter. Not what it does or how carefully; code, comments and commit messages it writes keep their usual tone.StandardApprove before changesWhen on, the agent asks you before side-effect actions such as writing files, deleting files, running commands or controlling the computer.**Off**Live followWhen on, the agent opens the relevant files, terminals or panels as it works, so you can watch each step.OnNew tasksWhat happens when you ask for something unrelated to this conversation: Ask each time / Always in this conversation / Always in a new session. See [Multiple sessions](/en/docs/sessions).Ask each timeInitiativeHow much the AI takes on beyond what you literally asked. Medium: it does what you asked and mentions anything else it notices. High: it finishes the loose ends — runs the tests, fixes what fails, makes the same fix wherever the same bug shows up.MediumGitWhether the agent asks you before committing, pushing or opening a PR: **Ask every step** (commits, branches, pulls and pushes all ask first) / **Ask before pushing** (local commits go ahead; pushes and PRs ask first) / **Don't ask** (not even for force-pushes). A session can set its own at the bottom of the Git pane on the right. See [Source control](/en/docs/git).Ask before pushingCommit attributionWhen the AI commits for you, the commit message ends with a Co-authored-by: Mr. Day One line, and pull requests it opens note that they were generated with Mr. Day One. See [Source control](/en/docs/git).OnDynamic workflowsLets the AI orchestrate a batch of agents in one workflow — only when you ask for it, type ultracode, or turn Ultracode on. Off also turns Ultracode off.OnUltracode keywordWriting ultracode in a message runs that turn as a multi-agent workflow.OnWorkflow sizeHow many agents the AI aims to use per workflow: Unrestricted / Small (under 5 agents) / Medium (under 10 agents) / Large (under 50 agents). A guideline: if you ask for a different scale in a message, it follows you.Medium
Conversation style, Initiative and Workflow size take effect from your next message.

 Two more sections sit at the bottom of this page:

- What it can do with your connections: one row per connected service (email, calendar and the like), each set to how far it may go — Can send (the default), Ask me first or Read-only. Tools the service declares read-only always work, and the choice applies to every conversation. See MCP.

- Keeping an eye on: the A daily reminder card switch (off by default; when on, an empty new chat lists work left halfway and scheduled tasks that ran since yesterday); work left halfway, with Continue to pick it up; and your scheduled tasks, view only — see Scheduled tasks.

## #Privacy and security

SettingWhat it doesWork & dataTwo drop-downs: the kind of work you do, and your data tier (where your code and documents may go). Saved on your account, so you have to be signed in, and it follows you to any computer.Sensitive words to replace before sendingOne per line: company names, customer names, project codenames… Before anything is sent to a model they're replaced with placeholders, so neither the model nor the provider forwarding the request sees them; on your computer the real words are still used (files the model writes, paths, searches, commands). English words need at least 3 letters and others at least 2 characters, up to 100 characters each and 200 words in total; under the box it tells you how many are in use and how many aren't. Stored only on this computer.Send what you type as-is (no key masking)Off by default: keys and passwords you paste into the chat reach the model as numbered placeholders, and the real value is swapped back in when files are written or commands run on your machine. On: your messages go to the model exactly as typed. Keys read from files and command output stay masked either way.Confidential modeOnly appears when the model list has confidential models (the ones with a lock), or when it's already on. When on, only models running in a hardware-sealed enclave are used and your content is encrypted on this computer; hover translation, voice input, knowledge search and images are unavailable meanwhile.Addresses the AI is allowed to send toWith Approve before changes on, when a command or request would send project files or keys to an unfamiliar address, the step pauses and a card in the chat asks you (in unattended runs such as scheduled tasks it's simply stopped); with it off, it goes out without asking. Addresses listed here, one per line, go through without asking; picking **Always allow** on the card adds the address here, and once that step folds up, expanding it shows **Manage in Settings**, which opens this page. Your project's own git remotes, this computer and your local network are never stopped. Stored only on this computer.Lockdown: no network for AI commandsFrom 0.14.11, off by default. When on, commands the AI runs can't reach the network at all — only your own machine — and even a program the AI writes and runs itself can't open a connection out; it also cuts off npm install, git pull and the like, so keep it for work where code must not leave this computer. Currently works on macOS and Linux, not yet on Windows. If this computer can't cut the network, the command isn't run — see [Privacy and security](/en/docs/privacy).Send activity logOn by default. Records each step Mr. Day One takes, plus errors and crashes, and sends them to our server, where they're kept for 30 days and used only to fix problems; keys, passwords and your sensitive words are replaced with placeholders first. Turn it off and nothing is recorded.
The page opens with **Company data protection**, and further down there's the **Secret vault**:

- Company data protection: Protect company data is off by default. Turning it on makes masking stricter (passwords in config that are only letters get stand-ins too); list the paths of your core company code under Paths cloud models can't see, one per line, written like .gitignore (the list is kept in the project you have open); cloud models can't get the contents of those files. Model for core work lists only local and intranet models; with none selected, that work is refused rather than sent to the cloud.

- Secret vault: under Saved secrets, enter a name and a value and click Save. The value goes into the system keychain and every conversation can use it by name; the AI only knows the name. This page can't show the value again; saving the same name again replaces it, and Delete removes it.

How to use these two, and what they do and don't stop, is in [Secret vault and company data protection](/en/docs/secrets); the background to the rest is in [Privacy and security](/en/docs/privacy).

## #Computer use

SettingWhat it doesStarts asLet the AI type in terminals and IDEsBy default the AI can only click and scroll in terminals, IDEs and script tools; turn this on to let it type and press keys there. No effect while lockdown is on. See [In terminals, IDEs and its own window](/en/docs/computer-use#in-terminals-ides-and-its-own-window).OffLet the AI press system shortcutsSwitching or quitting apps, locking the screen, opening Spotlight or the Run box are not pressed for you by default; while lockdown is on, launcher keys are never pressed. See [System shortcuts](/en/docs/computer-use#system-shortcuts).OffBrowser & computer automation**Open** it to choose which browser automation uses, the extensions it loads, and whether it takes a screenshot after each action.—Screenshots: Password managers / Chat / Mail / System notification bannersOne switch per group, with every app the group covers listed underneath (with icons; for apps installed on this Mac, click the name to show it in Finder). Apps in the groups turned on are grey blocks in the AI's screenshots and it can neither read nor operate them; when a task needs one, the AI asks you first. See [Screenshot privacy](/en/docs/computer-use#screenshot-privacy).All four onAlso coverApps not listed above: click **Add app** to pick from the apps installed on this computer, or type a name or bundle id.—
The **Always allowed** section below only appears when there's something in it: **Apps and phones always allowed**; **The AI may always read the clipboard**, once you've chosen to always allow reading the clipboard; and **Private apps the AI may see** (in the **Screenshots** section) for private apps you always allowed — click × on a tag to revoke it. The rest can be revoked with **Revoke**.

## #Personalization

This page covers what it remembers and how it answers you, in three sections:

- Memory: the Remember after each conversation switch (on by default) at the top, then each thing remembered for this project. You can edit and delete each memory, and undo a deletion. To have it remember something new, tell it in the conversation. Memories about you (loaded in every project) aren't listed here. How memory is saved and used is in Memory.

- Your rules: the Hard rules and Usual habits boxes, included in every conversation — see Memory.

- How it answers: habits it learns from how you work (answer length, working pace) aren't listed separately; each one is saved as a memory about you; you can undo one from the notice that pops up when it's learned, and Forget learned habits at the bottom of the page clears them all. Here you can set things yourself:

KnobOptionsAdaptive onWhen off, no preferences or learned habits are sent to the modelToneDirect (default) / Warm / RigorousDetailAuto (default) / Brief / Balanced / DeepPaceAuto (default) / Proactive / Confirm key steps / CarefulExperienceAuto (default) / Beginner-friendly / ExpertIntentInfer from context (default) / Confirm when unsure / Ask first
Whatever you ask for explicitly in a turn always wins over them. **Reset settings** at the bottom puts the knobs back, and **Forget learned habits** makes it start learning from scratch.

⌘Ctrl⇧ShiftI, and `/memory` or `/adaptive` in the message box, open this page.

## #Smart routing

Right below Personalization. Combine several models into one strategy; it shows up in the **Smart routing** group at the top of the model menu, and you pick it like a model. In a conversation that uses it, the strategy decides which model answers each message.

A strategy has these parts; only the main model is required:

PartWhat it doesMain modelUsed when no rule matchesSwitch models by situationEach rule is "a situation → a model". Situations: Complex task, Simple question, Plan mode, Agent mode, Ask mode, Has images, Long conversation (context past half of the main model's window). Checked top to bottom; the first rule that matches and whose model is available right now winsDifficulty checkWith Complex task or Simple question rules, each message is first rated by this model (one short call, billed separately); by default it's the Simple question rule's model, or the main model if there's no such rule. If it can't decide within 5 seconds, the main model is used. Follow-ups like "continue" keep the previous turn's ratingOn error, try in orderIf a step still fails after retries, the connection drops or credit runs out, the next model continues the work, and the main model is tried last; each model is tried once per turnSubagentsSubagents sent out for subtasks use this model by default; leave it unset to use the main model
Each turn uses one model, chosen when you send the message; only **On error, try in order** switches it mid-turn. A reply is labeled with the model that actually answered, and hovering its name shows which rule chose it. A turn where you `@`-mention a model isn't routed.

Under **New strategy** there are over a dozen starting points, grouped into **Popular**, **Save money**, **Quality**, **Reliability** and **Specialized**, nine per page with **Previous** and **Next**. Each card lists the slots it lays out (for example **Simple question** or **Backups: 1**). Open a card and its rules are already set: the page only asks for a name and the models. Each slot says what kind of model goes there (for example "Choose a fast model"), and when a starting point calls for an everyday or strong main model, the main model slot is filled in with the model you're using. Pick the models and click **Save**, and the strategy goes straight into **Your strategies**. To set the rules yourself, pick the last card, **Start blank**.

You can also just tell Mr. Day One, for example "set up smart routing: code goes to Claude, questions to a fast model". If you named every model, it saves the strategy straight into **Your strategies**; if some models are still open, it makes a card at the front of **New strategy** (under a new **Mine** category, marked **From chat**), and you open it, pick the remaining models and save. If this settings page is open, what it creates shows up right away. To delete a card you don't want, hover over it and click the × in its corner. It never switches you to the new strategy; pick it in the model menu when you want to use it.

**Your strategies** shows one strategy per row; **Use** selects it, the same as picking it in the model menu. It shows five per page and opens on the page with the strategy in use. **Manage** on the right lets you edit, duplicate, delete and reorder strategies: the order there is the order in the model menu. If a model in a strategy is retired or locked, it's marked **Some models unavailable** and rules that use it are skipped. Strategies are saved on this computer and survive app updates.

## #Models

Right below Smart routing. This page only decides which models the model menu shows, not which ones you can use: if you turn off the model you're using, it keeps working and isn't switched away, and its row is marked **In use**.

- Show verified-only models: models only for accounts that passed security verification. Turn it off and none of them show in the model menu. If your account isn't verified yet (or no models are open to verified accounts), the row says so and links to the application page.

- Shown in the model menu: the same groups in the same order as the model menu, with a switch for each group and for each model. A model listed under two groups is two rows, and you can turn off just one of them; turning off a whole group also hides models added to that group later. Once you change anything, Show all at the top right puts everything back.

These choices are saved on this computer.

## #Plugins

Everything you and the AI add to Mr. Day One lives on this page: a plugin is a folder in `~/.mrdayone/assemblies`, and it can hold tools, interfaces, click actions, timers and interface changes. Packed into a single file it's an `.mdo` — that one file is what you send and what other people install (see ".mdo files" below). The six old pages — assembled modules, interface assembly, the skeleton system, temporary tasks, interface changes and the gallery — were merged into this one, and nothing you had is lost. Claude Code plugins (with skills, commands, agents, hooks and MCP servers) that you installed from GitHub or that the AI added in a conversation are listed here too, and so are editor extensions written the VS Code way (their source says "Extension"; see [Extensions](/en/docs/extensions)). The page has two tabs: **Installed** and **Discover**.

### #Installed

One row per plugin: its name, a one-line description, and below that what's in it (how many tools and interfaces, which component a click action is on, when a timer runs) and how long ago it was last called; if something in it is broken (an API that can't be reached, a test run that failed, a timer that failed last time, a part that can't be found), it says so in red on that row. A one-off reminder whose time has passed says **Reminded** or **Ended**, which isn't a failure.

The switch on the right controls the whole plugin: off stops everything in it, and on puts each part back the way it was before — a part you'd switched off on its own stays off.

- Install plugin… at the top right installs from a file, GitHub or a share code — see "Installing plugins" below.

- New plugin at the top right closes Settings and puts an opening line in the message box; carry on by saying what you want, and the AI decides whether it needs an API, a panel, a click action or a timer, all inside this one plugin. While there's nothing yet, the page lists a few example requests; click one to put it in the message box.

- Select element (⌘Ctrl⇧ShiftC): click any button, input or area in the window to attach an action to it or change how it looks — see The skeleton system.

- Plugins you made and plugins you installed are in one list, sorted by name, and every row opens. An installed plugin's row says where it came from: the GitHub repository, or "This computer · Created in chat" for one the AI added in a conversation. Plugins that come with a project's .mrdayone/assemblies are grouped separately under This project and only take effect once you've confirmed them.

- The line below the list, Manage custom configuration: the engineers, hooks, commands and tools you wrote yourself in ~/.mrdayone/settings.json and ~/.mrdayone/agents/ aren't plugins, so they don't take rows in the list; that line says how many of each, and opening it shows them grouped by kind, one switch each, with Open file to edit one in the editor. Switching one off just stops loading it; the file isn't touched.

- The number next to Installed counts plugins only, not the items in Custom configuration.

- A search box appears once you have more than 6.

### #Inside a plugin

Open a plugin: at the top are its icon, name and description, with **Open** (only for plugins with an interface) and **Enable** / **Disable**; ⋯ has **Open in Editor**, Reveal in Finder (Show in File Explorer on Windows), **Undo last change**, **Copy to current project**, **Export .mdo** (only for plugins you created; saves it as one file to send to someone), **Copy share code**, **Upload to Plugin Marketplace** (only for plugins you created) and **Uninstall plugin**. Below are two tabs:

- Overview: the plugin folder's README.md if it has one; otherwise what it contains — the address each tool calls, where each interface is placed, which component each click action is on, when each timer runs.

- Changelog: when each change was made and what it was; Undo last change in ⋯ goes back one step.

On the right is the plugin info: identifier, source, scope, created, last updated, folder location and the sites it accesses; for a plugin you've uploaded to the marketplace, the review status, and the reason if it wasn't approved.

**A Claude Code plugin** opens the same way: at the top are its name, version, source and **Enable** / **Disable**, and ⋯ has Reveal in Finder and **Uninstall plugin** (the skills, commands, agents, hooks and MCP servers it installed are removed with it). **Overview** lists everything it installed — each skill, each command (type / and its name in the message box), each agent, each hook with the command it runs written out, each MCP server — and anything that couldn't be installed or isn't supported here yet, in red; the folder's README.md follows if there is one. On the right are its identifier, version, source repository, last updated and folder location.

A plugin can have several interfaces, click actions and timers: the first one's id is the plugin's id, and each extra one is written "plugin-id:name" (for example `fxrate:status`). When you ask the AI to add a click action to a feature, it goes into the plugin that feature belongs to.

**In an editor tab, opened with a shortcut**: when you have the AI make an interface, say something like "open a new tab in the code editor showing …, open it with command + 9". The interface then appears as a tab at the top of the editor, next to your open files, and opens as soon as it's saved. Once closed, press its shortcut or click **Open** in the plugin; the tab is still there after you reopen Mr. Day One (unless the interface was deleted, disabled or belongs to another project). **Manage in Plugins** in the tab's right-click menu opens the plugin it belongs to.

A shortcut has to include ⌘Ctrl or Ctrl (F1–F12 can stand alone), can't include Option / Alt, and can't be Shift plus a digit — those either can't be typed or would fire while you type. If it clashes with one of Mr. Day One's own shortcuts or another interface's, the AI's save is refused and it's told who has it.

An **extension** opens with three tabs: **Overview** lists its commands and shortcuts, context-menu items, settings, when it starts, the permissions it asked for and the contribution points not supported here, followed by its README.md if it has one; **Settings** draws its settings as switches, text boxes and drop-downs, and changes apply at once; **Output** is its log (`console.log`, output channels, errors). The ⋯ menu has Reload and Uninstall; an extension in development also has Open code in editor, Reveal in Finder and Remove from development list.

### #Installing plugins

**Install plugin…** at the top right is the one place to install from, on both **Installed** and **Discover**:

- Install from file…: pick a file. An .mdo is a Mr. Day One plugin (one someone sent you with Export .mdo); it starts disabled, so check the sites it accesses in its details before switching it on. A .vsix is a VS Code extension and installs as an extension, enabled straight away; a .zip is installed as whichever of the two it contains. An .mdo that has both tools, panels and the like and editor code (a main in its package.json) is installed as one plugin: the editor code runs from the plugin's own folder, the list still shows one row with one switch, and the code only runs once the plugin is enabled.

- Install from GitHub…: the address of a repository or a folder in it; it accepts both Mr. Day One plugins (with a package.json, or an assembly.json for older ones) and Claude Code plugins (with a .claude-plugin/plugin.json). Before a Claude Code plugin is installed, the commands its hooks and MCP servers will run on your computer are listed, and nothing is installed until you click Install; once installed it's enabled. If the address points to a marketplace (one repository listing several plugins), paste the address of one plugin's folder, or write "owner/repo/plugin-name" — the whole marketplace is never installed at once.

- Import share code…: paste a share code someone copied for you.

- Below the divider are two items for writing extensions: Load extension in development… (pick an extension folder; it loads in place and reloads when you change it) and New extension (generates a template in the current project). See Extensions for how to write one.

### #.mdo files

A plugin packed into one file is an `.mdo`: a zip with a VS Code-style `package.json` at its root, plus the files it uses (a panel's HTML, a README.md…). Mr. Day One's own parts go in these places in `package.json`:

- Tools the AI can call: contributes.languageModelTools, written the same way as in VS Code; a tool that calls an address instead of running code has an extra mrdayone section in its entry (the address, the request method, whether it's read-only).

- Knowledge, workflows, MCP servers, panels, timers, click actions and interface changes: knowledge, workflow, mcpServers, panels, timers, clickBindings and uiChanges under contributes.mrdayone.

- The plugin's icon and scope go in the top-level mrdayone; the minimum version it needs goes in engines.mrdayone.

You don't usually write this file by hand: the AI writes it when it makes or changes a plugin. To look at it, choose **Open in Editor** in the plugin's ⋯.

Plugins from older versions were written in `assembly.json`. The first time you open Mr. Day One after upgrading, your own plugins are converted to `package.json`: the plugin's id, the names the AI uses to call its tools, its switches and its timer schedules all stay the same, and the original file is kept in `~/.mrdayone/assemblies/.backup/converted/`. Plugins that come with a project's `.mrdayone/assemblies` are files in that repository, so they aren't converted for you and keep working as they are; one that's broken and can't be read isn't converted either, until it's fixed and Mr. Day One is opened again.

### #Discover

The **Plugin Marketplace**: plugins other people uploaded and Mr. Day One reviewed, each row with its author and how many times it's been installed; **Install** sets one up on this computer. Installed plugins start disabled — check the sites it accesses in its details first, then switch it on. Ones you already have say **Installed**, and clicking one takes you to it. You need to be signed in to see the marketplace.

**Putting your plugin in the marketplace**: choose **Upload to Plugin Marketplace** in the plugin's ⋯, and every file in the plugin folder goes to Mr. Day One for review; once approved, everyone can find and install it under **Discover**, with the name from your account shown as the author. The review status is on the right of the plugin's details: in review, listed, not approved (with the reason), or delisted. Uploading again after changing the plugin makes a new version, and the marketplace keeps the previous one until the new version is approved. A plugin can be at most 4 MB; accounts on the "Zero retention" or "On-premises isolation" data tier can't upload.

## #Extensions

- MCP: it opens on Installed — one server per row with its connection state next to the name, and a switch at the right end to turn it off; click a row to see the tools it provides, its start command and its log. MCP store at the top right is where you search and install with one click, and Add server adds one by hand. Installed servers are kept in ~/.mrdayone/mcp.json, so they follow you across projects; a project's own .mcp.json is listed too. See MCP.

- Skills: it opens on Installed — skills grouped by source, one per row, with a switch at the right end to turn each off; click a row to read its description, pin it, open its SKILL.md or delete it. Skill store at the top right is where you search and install with one click, and Add skill writes a new one. Skills live in ~/.mrdayone/skills/ and work in every project; a Pinned skill has its full text included in every request. See Skills.

- Office: put Mr. Day One into Excel, Word and PowerPoint on this computer, right next to the file you have open. Only the desktop app can install it.

## #Advanced

- Experimental: newer ways of working, each with its own switch; turning one off goes back to the previous behavior. Re-read recent files after a summary, Report new errors right after each edit, Set up what the built-in document skills need, and under Performance, Save CPU, Free interface memory while you're away and Fold away conversations you aren't looking at are all on by default. The Windows desktop app also has Mac layout under Window layout, on by default, which moves minimize, maximize and close to the top left.

- About: the version, Check for Updates, Documentation, and in the desktop app Clean up old versions.

## #Where settings are kept

- Most options on General, Appearance and Editor, and any shortcuts you changed, are saved in Mr. Day One's own settings file on this computer and survive restarts.

- Switches on the Agent, Privacy and security and Computer use pages, your sensitive words, and which skills are switched off or pinned are stored on this computer only. Your data tier and Work & data choices are saved on your account.

- MCP servers (and which of them are switched off) are in ~/.mrdayone/mcp.json and skills in ~/.mrdayone/skills/ — you can open both yourself.

- The app language is also recorded in ~/.mrdayone/settings.ini; if you're signed in when you switch it, the choice is saved to your account too.

[Appearance, Dayo and game mode Layouts, the new look, Dayo and game mode](/en/docs/appearance)[Approvals What each button on the approval sheet does](/en/docs/approvals)[Privacy and security What happens behind sensitive words and confidential mode](/en/docs/privacy)[Keyboard shortcuts Every key, and how to change them](/en/docs/shortcuts)

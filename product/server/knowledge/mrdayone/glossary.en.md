# Glossary
The words Mr. Day One and these docs use, each explained in a sentence or two, with a link to the page that covers it.

On this page - The assistant
- Models and usage
- The editor
- Privacy and account
Ran into a word in the app or in these docs that you don't know? Look it up here. Each entry links to the page that explains it properly.

## #The assistant

- Mr. Day One: the name of the app, and of the AI assistant on the right, shown at the top of the assistant panel. In 0.14.15 and earlier the assistant was called Qiming (启明). See The assistant.

- Ask / Agent / Plan: the three modes in the mode picker under the chat input, listed in that order. Agent reads code, edits files and runs commands; Plan is read-only — it answers questions directly, and for a change it writes a plan for you to approve first; Ask looks things up and answers, without the tools that write files or run commands. Ask was called Chat in 0.14.11 and earlier. See Ask, Agent and Plan.

- Plan, plan tab (方案): what Plan mode delivers when you want something changed — written into this conversation's plan file and shown in full in the plan tab. For a question, an assessment or research, Plan answers in its reply and writes no plan. See Ask, Agent and Plan.

- Approval card: what the Plan waiting for approval step in the conversation opens into once Plan has written its plan — Proposed plan with the plan's name and Open plan at the top, then a summary and Reject, Revise… and Approve and start. Approving switches to Agent, which carries out the plan. The plan tab's Run This Plan button, the 用 Agent 执行此方案 button at the end of the reply ("run this plan with Agent", shown only while the plan hasn't been settled on the card), or simply replying "go ahead" release it too. See Ask, Agent and Plan.

- Tool: a concrete action the assistant can take, such as reading a file, running a command, searching the web or clicking in a browser. See Tools.

- Tool card: the row that appears in the reply each time the assistant uses a tool, saying what it did and how it went; open it for details. See Watching it work.

- Approval (Approve before changes): a switch under Settings → Agent → While it works. When on, actions with side effects, such as writing files or running commands, pop up a sheet asking you first; it's off by default, and while it's off they don't ask (apart from a few things such as reading the clipboard or writing to sensitive places outside the open folders). See Approvals and permissions.

- Background app work, per-app permission: the assistant working in an app in the background (capturing its window, pressing buttons, typing) without bringing it to the front. With Approve before changes on, the first time it touches an app it asks: Allow for this conversation, Always allow or Deny; apps you always allowed can be revoked under Settings → Computer use → Always allowed. See Controlling your computer and Approvals and permissions.

- Test case: a sequence of browser or app actions saved as a file in your project, which you can replay later with one sentence — checked step by step, compared with last time's screenshots, and written up in a report. See The browser.

- Charts in a reply (Visualize): charts, flowcharts, structure diagrams or small clickable tools the assistant draws right in its reply; they follow your theme and can be downloaded as PNG or SVG. See Watching it work.

- Image generation: in Agent mode the assistant makes posters, illustrations, icons, game assets and the like, saved straight into the project and billed per image; existing images can be edited, or just the part you point at redrawn. See Generating images.

- Subagent: a helper the assistant sends off to work in parallel. Read-only specialists investigate and report back; a writer can also be sent, limited to specific files. See Tools.

- Agent team: a switch under Settings → General, off by default. When on, Dayo acts as producer and hands the parts of a task that can be split to team members (subagents) working side by side; a Team button in the conversation header shows who is doing what, on which model, and what they told each other. See Agent team.

- Session: one conversation with its own history. Several can run at once, and switching away doesn't stop one. In the Editor layout they're a row of tabs above the AI panel; in the Agents layout, the session list in the left sidebar. Type /new in the chat input for a new one and /sessions to find older ones; right-click a session to open it in split view or a new window. See Multiple sessions.

- Scheduled task: a request that runs by itself later — on a repeating schedule or once at a set time — each run in a new session. In Agent mode, say something like "every morning at 9, …" to set one up, and tell it to change, pause or delete one the same way. See Scheduled tasks.

- Task Center: the panel opened with View → Task Center in the Editor layout. It lists running agent turns, subagents, terminal tasks, traffic captures and browser sessions, and lets you stop the ones that can be stopped; the Agents layout has no such menu item — ask the assistant what's running instead. See The task center.

- Background command: a command run on your own computer in the main conversation that reaches its time limit, or that you interrupt with a message, moves to the background and keeps running instead of being killed; the bottom of the chat shows how many are running, and the assistant is notified when each finishes. See The task center.

- Queue and insert: send a message while the assistant is working and it waits above the chat input, going out automatically when the current run finishes; its Insert button hands it to the running turn right away. See Stop, steer and recover.

- Live follow: a switch under Settings → Agent → While it works (on by default): while the assistant works, it opens the relevant files, terminals or panels so you can watch each step; it never takes your cursor or focus, and has no effect in the Agents layout. See Settings.

- Live watch: when the page you're using in the live preview throws an error, the conversation connected to that page (the one that started its server or opened it) starts a run to fix it by itself; if no conversation touched it, Page error · Fix with AI appears on the preview toolbar and it's handed over only when you click. See Live preview.

- @ mention: type @ in the chat input to bring a file, folder, code range and so on straight into the turn. See Pointing with @.

- Slash command: type / in an empty chat input to open the command menu — built-in commands (such as /new and /cost) and your skills — then keep typing to filter. See Skills and slash commands.

- Skill: a way of doing a job, written down as a document and kept in ~/.mrdayone/skills/ so every project can use it; a skill set to Pinned goes into every turn in full. See Skills and slash commands.

- MCP: servers that connect the assistant to outside tools (databases, design files, ticket systems…); add them under Settings → MCP. See Connecting MCP servers.

- Memory: what the assistant remembers about you and your projects across conversations, kept as text files in two folders on your computer — about you, and this project. A conversation starts with the memory index; each time you say something, it picks the few memories that matter and attaches them in full (recall); after each turn it saves anything worth keeping in the background (Remember after each conversation under Settings → Personalization, on by default). This project's are under Settings → Personalization (⌘Ctrl⇧ShiftI, or type /memory); the ones about you aren't listed in Settings. See Memory.

- User Rules, User Habits: the two boxes under Settings → Personalization → Your rules, also reachable from ⋮ at the top right of the assistant panel. Rules hold your red lines (never push to main, say); habits describe how you usually work (use pnpm, say). Once saved they go into every turn, in every project. See Memory.

- Model Records: an item in the ⋮ menu at the top right of the assistant panel. It imports this project's conversations and memories from Claude Code, Codex, Cursor and Devin (as a copy kept on your computer) so the assistant can look them up, and Continue here carries on one of those conversations in this app. See Memory.

- Personalization: a Settings page with three sections: Memory (the Remember after each conversation switch, and each thing remembered for this project), Your rules (User Rules, User Habits) and How it answers (tone and pace you set yourself). Habits it learns from how you work are saved as memories about you, which aren't listed on this page. In 0.14.11 the How it answers section was the Adaptive tab. See Settings.

- Personal Assistant: earlier versions had a Settings → Personal Assistant page; turned on, it had its own conversation, came up with suggestions and moved long-running goals forward. It's gone in the new version: memories about you are kept and used in every conversation (no longer listed in Settings); Remember after each conversation and Your rules are under Settings → Personalization; What it can do with your connections and Keeping an eye on are under Settings → Agent; long-running work goes to Autonomous mode (the computer icon to the right of the session name, switched to Autonomous). See Personal Assistant.

- Dayo (小戴): the pixel mascot standing above the chat input, whose moves follow what the AI is doing: thinking, running tools, waiting for your answer, finishing, hitting an error. Shown by default; under Settings → Appearance → Dayo you can hide him or turn on weather, Groove to music and Dayo's workshop. In team view he's the producer. See Appearance, Dayo and game mode.

## #Models and usage

- Model card: the card that pops up when you rest the pointer on a model in the model list: context length, reasoning depth, price and data path. See Models and credits.

- Reasoning depth: how hard the model thinks, adjustable on the model card. Only models that support it show it, and some offer just on and off; your setting is remembered per conversation. See Models and credits.

- Data path: the last line of the model card, saying who your content passes through: direct to the maker's official API, forwarded by a third-party API provider, or confidential. See Privacy and security.

- Context: everything sent to the model for this turn: your words, the conversation so far, which file is open and any lines you selected, tool results, rules and memory. The small ring next to the model name under the chat input shows how much is used; hover for the usage, click to see where each part came from. See Watching it work.

- Credits (points): the daily free allowance is counted in pts and resets at 00:00 UTC; the web dashboard tab that sells credit is called Credits, and what you buy goes into your wallet and never expires. In the app, wallet, membership quota and each turn's cost are shown in ¥. See Credits, usage and billing.

- Member free allowance: a share of quota that comes with every month of Basic, Power or Ultra, used only on a few models chosen by the operator, which spend it first. Settings → Usage shows it as a percentage used. See Credits, usage and billing.

- Usage, Billing: two pages in Settings. Usage shows how much of your quota is used; Billing shows your balance, spending and every call (in 0.14.26 and earlier both were one page, Account and usage). See Credits, usage and billing.

- Relay market: Custom models at the bottom of the model list → My relays → Relay market: reviewed relays connected to Mr. Day One, added with one click after ticking groups. See Models and credits.

- Confidential mode: a mode that only uses models running in a hardware-sealed enclave and encrypts your content on your computer; it can be turned on only when the model list includes confidential models (the ones with a lock). See Privacy and security.

- Custom model: a model endpoint you add yourself. If its address is on your own machine (localhost) or your local network, requests go straight from this computer to it; while you're signed in, each step first has our server assemble the prompts (only a content-free outline is sent in confidential mode). See Models and credits.

## #The editor

- Layout: the three shapes of the window: Editor (the default — files, editor and AI assistant side by side), Agents (the conversation in the middle, the session list on the left) and Game (the Agents layout with the whole window turned into a project map). You pick one the first time you open the app and can change it under Settings → Appearance → Interface mode → Layout; the AI can do the same in all three. See Appearance, Dayo and game mode.

- Workspace: the project folders you have open — you can have several (see Several folders in one window); the assistant's file tools work on the files inside it. See Projects and workspaces.

- Command palette: opened with ⇧Shift⌘CtrlP; search for a command and run it (Editor layout). See Keyboard shortcuts.

- Quick open: ⌘CtrlP opens a file by name (Editor layout). See Search and navigation.

- Live preview: a small browser in an editor tab for viewing pages from your local dev server; in the Agents layout it opens in the right-hand panel. Once the project has a .mrdayone/launch.json (how to start its servers and on which port), the assistant can start the server and open it in the preview itself. See Live preview.

- Dev server: a local web server you started in the terminal (npm run dev and the like), usually at localhost plus a port number. See Live preview.

- Problems panel, Output panel: Problems lists the errors and warnings the editor found; Output is a log panel — your program's output is in the terminal, not here. See Running and output.

- Language server (LSP): a background program that gives a language its completions, go-to-definition and errors; "LSP: …" on the right of the status bar shows their state. See Running and output.

- Skeleton System: binds components in the interface to assembled capabilities; ⌘Ctrl⇧ShiftC switches it on and off. See The skeleton system.

- Plugin: what you and the AI build for Mr. Day One — tools, interfaces, click bindings, schedules, interface changes — one folder per plugin, all managed under Settings → Plugins; the six old assembly pages (assembled modules, interfaces, the skeleton system, temporary tasks, interface changes, the gallery) were merged into it. See Settings.

- Slides: a .slides.html file, what the assistant delivers when you ask for a PPT, a report deck or course slides; it opens in the editor's slide viewer to page through, present and edit by clicking, and exports to PPTX and PDF. See Slide decks.

- Living document: a .doc.md file that opens as a laid-out document you edit by clicking, comment on, or have Mr. Day One rewrite a selected passage of; it exports to Word, PDF and Markdown. See Living documents.

- Data page: a .dash.html file, a page of charts built from your Excel, CSV or similar data, where every number shows which row it came from. See Data pages.

- Design canvas: a .canvas file, the canvas the assistant delivers interface mock-ups on, with artboards laid out on it; you can select elements and edit them directly, and export PNG and PDF. See Design canvas.

- Template library: Mr. Day One's own collection of PowerPoint, Word and Excel templates. In Agent mode it picks one when you ask, and it also looks there before making a new deck or spreadsheet, using one only if the result is better; not available in confidential mode. See Office files and archives.

## #Privacy and account

- Data handling tier: where your code and documents may go — Standard, Zero retention or On-premises only — which decides the models you can use, what our servers keep and which tools can reach the internet. You're asked once when you sign up; change it under Settings → Privacy and security → Work & data. It's saved on your account. See Privacy and security.

- Sensitive words: company names, customer names or codenames you enter under "Sensitive words to replace before sending" in Settings → Privacy and security; they're replaced with stand-ins before anything goes to a model. See Privacy and security.

- Stand-in (masking): the placeholder that replaces a secret or sensitive word before sending, like sk-abc…[REDACTED#1]; when the assistant writes a file or runs a command, the app on your computer puts the real value in. See Privacy and security.

- Sent encrypted: requests from the desktop app to our servers carry a second layer of encryption inside HTTPS that only our servers can open, and the app checks our server's identity before sending. From 0.14.11 almost every request does (before, only your conversations with the assistant); the few kinds that still use plain HTTPS are listed in Privacy and security.

- Outbound guard: when the AI's command or request would send project files or keys to an address you haven't authorized, the step pauses and a card in the chat asks you — Allow once, Always allow or Deny; in unattended runs such as scheduled tasks the step is simply stopped and the card says ⛔ Outbound blocked. It's on by default. Always-allowed addresses are kept in Addresses the AI is allowed to send to under Settings → Privacy and security. See Privacy and security.

- Secret vault: Settings → Privacy and security → Secret vault: keys stored in the system keychain that every conversation can use by name; the AI only knows the name. See Secret vault and company data protection.

- Company data protection: the switch at the top of Settings → Privacy and security, off by default. When on, cloud models can't get the contents of the paths you list, and work on those files goes to the local or intranet model you choose. See Secret vault and company data protection.

- Login autofill: when the AI hits a sign-in while working in a website or app, it fills in and submits the account and password kept in the system keychain; the AI only gets a reference, never the text. See Login autofill.

- Lockdown: the Lockdown: no network for AI commands switch on the same page, off by default. When on, commands the AI runs can't reach the network at all — only your own machine — enforced by the operating system; currently on macOS and Linux. See Privacy and security.

- Activity log: Send activity log under Settings → Privacy and security, on by default: each step Mr. Day One takes, plus errors and crashes, sent to our server, kept for 30 days and used only to fix problems; Help → Report a problem… sends it along with your note. See Privacy and security.

- Security log: the public record on the website's security log page of what the AI did and what was blocked — counts only, no accounts, no code. See Privacy and security.

- Sign-in code: the 12-character code, like 7KQ4-M2XD-9PFR, that the web page shows when the browser couldn't bring you back to the app after you signed in; it lasts 5 minutes. Type or paste it into Enter sign-in code in the app to finish signing in; it only works on the computer that started that sign-in. See Signing in.

- Web dashboard: code.mrday.one/dashboard, the web pages for your overview and usage, plans and billing, integrations, devices and API keys. See The web dashboard.

- API key: a key that lets your own programs and scripts use your Mr. Day One account. Ask for one in Agent mode and it's created — the key itself only appears on your screen and is never shown to the model; manage keys on the API keys page of the web dashboard. See API keys.

- Devices: the places your account is signed in, listed in the web dashboard with where each signed in from and was last used; revoke one you don't recognise and it has to sign in again on its next request, or sign out all the others at once. See Devices and sessions.

[Tour What each part of the window is called](/en/docs/tour)[Tools Every action the assistant can take](/en/docs/tools)[Troubleshooting Check here first when something goes wrong](/en/docs/troubleshooting)

# What Mr. Day One is
An AI code editor that checks its own work — what it does, how it differs from autocomplete-plus-chat, the three window layouts, the three parts you use, and where to start.

On this page - How it differs from autocomplete and chat
- Three window layouts
- The three things you use
- What it is good for
- Where to start
Mr. Day One is a desktop code editor with a built-in AI assistant, for macOS and Windows. You describe a task in a sentence; the assistant reads your code, edits the files, runs commands in your project and checks whether the result actually works. This page explains the parts you will use, what it is good for, and which page to read next.

![](/logo.png) Mr. Day One Explorer![](/ide/file-icons/typescript.svg)date.ts 1 export function formatDate(2  d: Date,3  timeZone = "Asia/Shanghai",4 ) {5   return new Intl.DateTimeFormat("zh-CN", {6    dateStyle: "medium",7    timeZone,8  }).format(d);9}Editor zsh     $ npm run dev  VITE v7.1.3  ready in 412 ms  ➜  Local:   http://localhost:5173/10:42:08 [vite] hmr update /src/utils/date.ts10:42:09 [vite] page reload src/utils/date.test.tsTerminal![](/images/logo-64.webp)Qiming Give formatDate a tim… my-app×+YouGive formatDate a timeZone parameter, default Asia/Shanghai, and add tests claude-opus-5 已思考 · 1.7s   Readdate.ts 5 lines  SearchformatDate(4 hits  Editdate.ts +5-1Undo1-export function formatDate(d: Date) {1+export function formatDate(2+  d: Date,3+  timeZone = "Asia/Shanghai",4+) {5  return new Intl.DateTimeFormat("zh-CN", {6    dateStyle: "medium",7+    timeZone,  Createdate.test.ts+18  Runnpm test -- date2.8sexit 0      Agent  claude-opus-5  9 ⌘↩ Assistant · Mr. Day One Agent  claude-opus-5  4 ⌘↩ Composer -
-
-
-
-
-
Take it apartIllustrationStep 6 / 6

It tells you what happened

What changed, why nothing else needed to, and the test result: done means checked.

[Read about it](/en/docs/agent-modes)
## #How it differs from autocomplete and chat

Many AI coding tools hand you a suggestion and leave the rest to you. Mr. Day One's assistant works in **Agent** mode by default, and it acts:

- Reads: opens files, searches the project, looks at errors.

- Edits: changes the files on your disk, and creates new ones.

- Runs: executes commands in your project folder — tests, builds, installs.

More importantly, it **checks its own output**, and the checks are based on what actually happened, not on what it says:

- It looks for errors after every edit. After each round of edits, Mr. Day One checks the changed files with the language service (and the project's own linter, if one is set up) and picks out only the errors that are new in this round — problems your project already had are not counted against it. New errors go straight back to the assistant to fix. If the count hasn't gone down after two rounds, it stops holding the assistant to them, so it never loops forever.

- A failed command becomes the next step. When a test or build it ran to verify its work fails, the real error output comes back to it.

Every step leaves a record in the conversation — Read, Search, Edit, Run and so on. Open one to see what was read, which lines changed, or what a command printed. When a round ends with something for you to decide (which approach to take, whether to commit), a box appears under its last message: a two- or three-sentence recap, one question and one or two buttons — clicking a button is the same as typing that answer. See [Watching it work](/en/docs/watch-it-work).

## #Three window layouts

The first time you open Mr. Day One, it asks you to choose a layout from three cards — **Editor**, **Agents** and **Game** — with Editor selected. All three have the same AI capabilities; only the window is arranged differently:

- Editor: the file tree, the editor and the AI assistant side by side, with the assistant on the right. Good when you want to read the code yourself and review changes line by line.

- Agents: the conversation in the center and your sessions on the left, grouped by folder; files, the terminal and previews open in a panel on the right only when you open them. Good when you hand the whole job over.

- Game: a twist on the Agents layout — the conversation area becomes a map drawn from your project, and every step the assistant takes plays out on it.

You can switch at any time in **Settings → Appearance → Layout** — see [Appearance, Dayo and game mode](/en/docs/appearance). Where this manual talks about positions in the window, it means the Editor layout.

## #The three things you use

PartWhereWhat it is forThe editorThe desktop window (left and middle in the Editor layout)File tree, tabs, project search, source control, terminal, run and debugThe AI assistantRight side of the window in the Editor layout; the center in the Agents layoutTalk to it and give it tasks; switch between the Ask, Agent and Plan modes and pick the modelThe web dashboard`https://code.mrday.one/dashboard` in your browserUsage, plans and top-ups, signed-in devices, GitHub / GitLab connections, invitations, [API keys](/en/docs/api-keys)
All three share **one account**. The editor works without signing in; the assistant needs you to be signed in, and with the models we provide you also need credit available (custom models you connect yourself don't use credit). See [Signing in](/en/docs/sign-in).

## #What it is good for

- Changing features, fixing bugs and adding tests in an existing project: say what you want and it finds the relevant files itself.

- Getting to know an unfamiliar project: open the folder and just ask it what the project does or how to run it.

- Starting from nothing: ask the assistant to scaffold the project, or use one of the 24 framework templates under File → New Project… (that menu item is in the File menu of the Agents layout).

- Several jobs at once: each session runs on its own and keeps going while you switch to another — see Multiple sessions.

- Things that aren't code: posters, illustrations and icons (see Generating images), slide decks (see Slide decks), laid-out documents you edit by clicking (see Living documents), data pages built from your spreadsheets where every number shows where it came from (see Data pages), and interface mock-ups on a design canvas (see Design canvas).

- Other software: it can drive a browser and the apps on your computer, read and write Office files, and query databases — see Tools.

## #Where to start

- Install and update: download the installer for your computer.

- Signing in: create an account or sign in through your browser with your email (or GitHub or Google); the app is signed in when you're done.

- Quickstart: pick a layout, open a project, give it a first task and watch it finish.

- A tour of the window: what every part of the window does.

After that, read what you need: the Editor section for writing code, the AI assistant section for working with the assistant, and the Web and account section for your account, usage and billing.

[Quickstart From opening a project to a finished first task](/en/docs/quickstart)[A tour of the window What every part of the window does](/en/docs/tour)[Watching it work What each record in the conversation means](/en/docs/watch-it-work)[Agent modes What Ask, Agent and Plan can each do](/en/docs/agent-modes)

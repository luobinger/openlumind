# A tour of the window
What each layout looks like — the Editor layout's title bar and menus, sidebar, editor, bottom panels, AI assistant and status bar, and the Agents layout's session list, conversation and right-hand panel.

On this page - The title bar
- The sidebar
- The editor
- The bottom panels
- The AI assistant
- The status bar
- The Agents layout
- Your layout is remembered
Mr. Day One has two layouts. **Editor** (the default) has three columns side by side — the sidebar on the left (files and Git), the editor in the middle and the AI assistant on the right — with the title bar across the top and the status bar along the bottom. **Agents** puts the conversation at the center, with your sessions on the left and files, terminal and previews appearing in a right-hand panel only when you open them. There is also **Game**, which is the Agents layout with the conversation area turned into a walkable map of your project. The first time you open the app after installing it, you pick one; you can switch at any time under **Settings → Appearance → Layout**. The model below shows the Editor layout — it comes apart, and you can click any piece to see what it is.

![](/logo.png) Mr. Day One Explorer![](/ide/file-icons/typescript.svg)date.ts 1 export function formatDate(2  d: Date,3  timeZone = "Asia/Shanghai",4 ) {5   return new Intl.DateTimeFormat("zh-CN", {6    dateStyle: "medium",7    timeZone,8  }).format(d);9}Editor zsh     $ npm run dev  VITE v7.1.3  ready in 412 ms  ➜  Local:   http://localhost:5173/10:42:08 [vite] hmr update /src/utils/date.ts10:42:09 [vite] page reload src/utils/date.test.tsTerminal![](/images/logo-64.webp)Qiming Give formatDate a tim… my-app×+YouGive formatDate a timeZone parameter, default Asia/Shanghai, and add tests claude-opus-5 已思考 · 1.7s   Readdate.ts 5 lines  SearchformatDate(4 hits  Editdate.ts +5-1Undo1-export function formatDate(d: Date) {1+export function formatDate(2+  d: Date,3+  timeZone = "Asia/Shanghai",4+) {5  return new Intl.DateTimeFormat("zh-CN", {6    dateStyle: "medium",7+    timeZone,  Createdate.test.ts+18  Runnpm test -- date2.8sexit 0      Agent  claude-opus-5  9 ⌘↩ Assistant · Mr. Day One Agent  claude-opus-5  4 ⌘↩ Composer -
-
-
-
-
-
Take it apartIllustrationStep 6 / 6

It tells you what happened

What changed, why nothing else needed to, and the test result: done means checked.

[Read about it](/en/docs/agent-modes)This page covers the Editor layout first, then the Agents layout. Both have exactly the same AI capabilities. What follows describes the default **New look**; turn it off under **Settings → Appearance** to go back to the previous look (for example, the app icon and window title return on the left of the title bar). Game mode is covered in [Appearance, Dayo and game mode](/en/docs/appearance).

## #The title bar

The menus sit on the left of the title bar; on macOS, the system menu bar at the top of the screen shows the same menus too. When the window gets narrow, the five menu names fold into a single **≡** button.

MenuWhat's in itFileNew File… (⌘CtrlN), Open Folder… (⌘CtrlO), Open Recent, New Window (⇧Shift⌘CtrlN)EditUndo, Redo, Find…, Replace…ViewExplorer, Search, Source Control, Output, Task Center, Live Preview; Close Explorer, Close AI Assistant, Open Terminal, Problems; Command Palette…ToolsRun Current File (⌘CtrlR), Michael Premium, SSH ConnectionsHelpDocumentation, About, Report a problem…, Check for Updates
**Open Recent** opens to the side with the folders you've opened lately; click one to open it. It and **New File…** arrived in 0.14.26. A few things aren't on these menus but still work: Save is ⌘CtrlS and Close File is ⌘CtrlW, the Auto Save switch is under **Settings → Editor**, Settings opens from your avatar at the top right of the title bar (or ⌘Ctrl,), Plugins is in the Settings sidebar, and **Clean up old versions** is under **Settings → About**. With the new look turned off, the Tools menu also has Settings, Plugins and Clean Up Old Version Leftovers…, and the File menu also has New Project…, Connect Remote Machine…, Save, Close File and Auto Save. The **Close Explorer**, **Close AI Assistant** and **Open Terminal** items flip to match the current state (after you hide the assistant the item reads **Open AI Assistant**, and while the terminal is open it reads **Hide Terminal**). **Help → Documentation** opens this manual on the website, in your browser.

On the right side of the title bar is a row of buttons, from left to right:

ButtonWhat it doesAssistant panel toggleHides or shows the AI assistant on the rightDebug (bug)Runs the current file under the debugger — see [Running and output](/en/docs/run-output)Run Current File (triangle)Same as ⌘CtrlR; greyed out when the active tab is something that can't run, such as an image, a PDF or a previewMichael PremiumThe database tool — see [Database](/en/docs/database)TerminalOpens or closes the terminal panel at the bottomNotifications (bell)Every notification that popped up at the bottom right is kept here; unread ones show a badgeNEWAppears only when a new version is available; click it to see the update — see [Install and update](/en/docs/install)AvatarYour account picture (a gear when the new look is off). It opens your account (sign in / Profile / Billing / Log out) and **Settings**; with the new look off there is also **Shortcuts**
Window buttons: on macOS they're the system's red, yellow and green lights. The Windows desktop app also puts minimize, maximize and close at the far left of the title bar by default, drawn as red, yellow and green dots; to move them back to the top right, turn off **Mac layout** under **Settings → Experimental**.

## #The sidebar

The sidebar has two tabs at the top: **Explorer** and **Git**. While a debug session runs, a third tab, **Debug**, appears.

- Explorer: the top line shows the project name (with several folders open it shows the number of folders and the active one's name). The three small buttons on the right are New File, New Folder and Refresh. Below is the file tree; dependency and build folders such as node_modules and dist are shown greyed out. Right-click and drag-and-drop are covered in Projects and workspaces.

- Search: it has no tab of its own. Press ⇧Shift⌘CtrlF or choose View → Search and the search box appears in this column. See Search and navigation.

- Git: changes, commits, branches and history — see Source control.

To hide the sidebar: **View → Close Explorer**. To bring it back: **View → Open Explorer**, or press ⇧Shift⌘CtrlE. Drag the divider between it and the editor to change its width.

## #The editor

Across the top of the middle column are the tabs of open files, with the editor below. When no tab is open you see the welcome page: without a folder it offers **Open folder…** and your recent projects; with a folder open it shows the project name, a button to create a new file and **Open Project**.

The editor area shows more than code: images, videos and PDFs have their own viewers, CSV files appear as a table, and binary files that can't be opened as text appear as a read-only hex view. **Live Preview** (**View → Live Preview**) is also a tab here, for looking at local web pages; see [Live preview](/en/docs/preview). The side-by-side comparison you open from the Git view, the plan written in Plan mode, and the **Tasks** tab for subagents and workflows appear here too.

Press ⌘Ctrl\ to open the current file a second time on the right, so you can work on two parts side by side. More in [Editing code](/en/docs/editing).

## #The bottom panels

Four panels can open under the editor, each with its own close button at the top right:

PanelHow to open itWhat it's forTerminal**View → Open Terminal** (⌃Ctrl`) or the terminal button in the title barYour own command line — see [Terminal](/en/docs/terminal)Problems**View → Problems** (⇧Shift⌘CtrlM) or click the error counts in the status barErrors and warnings in the project; click one to jump to itOutput**View → Output** (⌃Ctrl⇧ShiftU)Logs, one channel at a timeTask Center**View → Task Center**Everything that's running right now — see below
The **Task Center** lists the agent runs, subagents, terminal tasks, network captures and browser sessions that are running now. Each one that can be stopped has a **Stop** button; one that can't says **Can't stop** and finishes by itself. Recently finished items are listed underneath, and with nothing running it says "No tasks are running right now." See [Task center](/en/docs/task-center).

## #The AI assistant

The right-hand column is the AI assistant. From top to bottom:

- Conversation tabs: several conversations can be open at once; + starts a new one. The ⋮ at the right end of this row is the capabilities menu: Close AI Chat, User Habits, User Rules, Model Records. Opening several sessions and splitting them is covered in Multiple sessions.

- Conversation: your messages, its replies and a record of every step it takes (each tool call is one line of text; click it to open the card). Scroll up and a Jump to latest button appears.

- Input: the box (it reads "Type a message…" while empty), with a row underneath that runs, left to right: + (Add files), the mode (Ask / Agent / Plan), the model, Improve prompt, a small ring showing how much of the context is used, voice input and send. While it works, the send button becomes a stop button. Dayo, the mascot, stands above the input box by default and reacts to what the AI is doing — see Appearance, Dayo and game mode.

To hide the assistant: the assistant panel toggle in the title bar, **Close AI Chat** in the capabilities menu, or **View → Close AI Assistant**. How to use it: [AI assistant](/en/docs/assistant).

## #The status bar

The bottom line of the window.

- Left: the Commands button (opens the command palette); the two icons with numbers are the error and warning counts — click them to open the Problems panel.

- Right: "LSP: …" shows which language services are running (when it says 未启动, "not started", click it to retry); "UTF-8" (this item always reads UTF-8, whatever the current file's encoding); "Ln x, Col y" — click to go to a line; the current file's language — click to change it; "LF" or "CRLF" — click to switch the line endings. With Git Blame on you'll also see Blame: On, and while debugging, "Debug: …".

## #The Agents layout

Choose **Agents** under **Settings → Appearance → Layout** and the window centers on the conversation: there's no file tree, no bottom panels and no status bar, and the title bar loses the Run, Debug, Michael Premium, terminal and assistant-panel buttons.

- Title bar: the button at the far left shows or hides the session list. The menus are still there (on macOS with the new look on they move into the system menu bar at the top of the screen), keeping only what's useful in this layout. On the right is the notifications bell, and at the far right the Chat | Code switch (on Windows, while the session list is open, it moves to the top of the list).

- Left column: New session and All sessions at the top. Below them is the Folders section: sessions listed by folder, each folder's sessions hanging off a thin line, with Group and sort and Add folder buttons (choose Open sessions under Group and sort to list only the sessions you have open). A session that's running has a shimmer passing over its name; a small dot after the name gives its state — blue when it finished with something you haven't looked at yet, amber when it's waiting for you (or didn't finish), red for an error — and fades once you've seen it. When a new version is out, an update card appears near the bottom; the bottom row has your account on the left and a gear on the right that opens Settings. With the session list hidden, the update button and the settings button move back to the right of the title bar.

- Conversation: the text runs down the middle. The top line shows the current session's name and folder; when the folder is a Git repository, a button with the current branch follows, and clicking it opens the Git pane in the right-hand panel (see Source control). On the right are the terminal and files buttons and the ⋮ capabilities menu; the input box sits at the bottom and is the same one as in the Editor layout.

- Right-hand panel: closed until you need it — it opens when you click a file path, a plan or a preview in the conversation, click the terminal or files button, or press ⌃Ctrl. Each pane has a title and a **Close panel** button. The files pane has the project tree with a filter box on the left (start with ?` to search inside files); with no file open it says "Open files appear here".

The **Chat** and **Code** sides keep their own sessions: **Code** sessions work in a folder, while **Chat** sessions have no folder and never touch your files (always in Ask mode): they talk and look things up, and when you ask for a deck, a document, a picture or numbers worked out, they make it in the conversation's own folder and hand it to you (the files stay with the conversation and go when you delete it). On the **Chat** side the two buttons at the top of the left column become **New chat** and **All chats**, and below them is a single **Recents** list with no folders.

Menu items and shortcuts that only work in the file tree, sidebar or bottom panels (⌘CtrlP, ⇧Shift⌘CtrlP, ⌘CtrlR and others) aren't available in this layout; see [Keyboard shortcuts](/en/docs/shortcuts).

## #Your layout is remembered

In the Editor layout, a hidden sidebar or assistant stays hidden the next time you open the app; in the Agents layout the same goes for the session list, while the right-hand panel always starts closed. Zoom the whole interface with ⌘Ctrl= and ⌘Ctrl-, and reset it with ⌘Ctrl0; the zoom level is remembered too. On Windows, F11 toggles full screen.

[Quickstart From opening a project to a finished first task](/en/docs/quickstart)[Appearance, Dayo and game mode Switching layouts, the new look, Dayo and game mode](/en/docs/appearance)[Editing code Tabs, saving, find and replace, ⌘K](/en/docs/editing)[AI assistant Everything the right-hand column does](/en/docs/assistant)

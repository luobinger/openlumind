# Projects and workspaces
Open a folder, put several folders in one workspace, start a project from a template, open a second window, connect to a remote machine over SSH, and use the file tree's right-click menu and drag and drop.

On this page - Open a folder
- Recent projects and restoring on launch
- Several folders in one window
- Start a project from a template
- A second window
- Connect to a remote machine
- The file tree's right-click menu
- Drag and drop
In Mr. Day One, a "project" is simply the folder you open. This page covers opening, switching and creating projects, keeping several folders in one window, and what right-click and drag-and-drop do in the file tree.

## #Open a folder

Any of these works: **File → Open Folder…** (⌘CtrlO); **File → Open Recent**, whose list opens to the side with the folders you've opened lately (each followed by where it lives) — click one to open it; **Open folder…** on the welcome page (once a project is open, the welcome page's main button becomes 新建文件 "New file", with **Open Project** next to it); or, before any folder is open, the **Open folder…** button in the sidebar. Pick the project's root folder in the system dialog.

When it opens:

- The window switches to this one folder. Tabs from the previous project are closed — unsaved changes are saved first; if something can't be saved, the switch is refused with a message saying the file is still open or unsaved, so your changes aren't lost.

- The folder goes into your recent projects.

If the system's folder dialog can't open at all, a box appears instead where you can paste the folder's full path, with your recent projects listed underneath.

If you ask the assistant to build something new before any folder is open ("write me a Telegram bot", say), it creates a project folder itself under `MrDayOne` in your home folder (`~/MrDayOne/name`, using only letters, digits, `.`, `_` and `-`), carries on there as the current folder, and tells you the full path in its reply. If a folder with that name already exists it simply carries on in it; nothing inside is wiped. In the Agents layout, sending with no folder open asks you to pick a project first, so this doesn't come into play there.

## #Recent projects and restoring on launch

- The welcome page (shown when no tab is open) and File → Open Recent both list recent projects; click one to open it.

- When you reopen the app, the main window comes back as you left it: the open folders, the open tabs (with their pinned state, cursor, scroll position and folds) and the tab you were looking at. Since 0.14.26 only the main window opens: other windows that were still open when you quit don't pop back up, and their sessions can be found from the main window with /sessions (see Multiple sessions).

- Edits that hadn't been saved when the app crashed or was force-quit are put back the next time, with the tabs marked unsaved and a message saying how many were recovered. If the file was changed by something else after you quit (a git branch switch, say), the newer content on disk is kept and the old edits are not applied over it.

## #Several folders in one window

Type @ in the message box and, with nothing else typed, pick **Add folder…** at the top: the folder you choose joins the current window without replacing what's there (see [@ mentions](/en/docs/at-mentions)). Dragging several folders into the window at once (dropping them on the message box makes references instead) opens the first as the project and adds the rest alongside it.

Adding a folder does not move the current conversation: it stays in its project, the assistant still resolves relative paths against it, and the new folder is simply one more place it can read and edit; on your next message it is told which folder was added. You can also type `/add-dir` in the message box to pick one. A folder that is already in the workspace (or sits inside one of its folders) is not added again.

- Each folder gets its own section in the file tree, headed by its name and full path, with an arrow on the left to fold it and an × on the right to take it out of the workspace.

- The top of the sidebar shows how many folders are open and the name of the active folder. Click a folder's header row to make it active — the Git view, project search and Quick Open all work on the active folder only.

- Taking a folder out (the ×, or right-click → Remove from Workspace) asks first, and says plainly that the project on disk is not deleted.

- Adding a folder that's already there just makes it the active one and tells you it's already in the workspace.

## #Start a project from a template

**File → New Project…** opens the **New Project** window: "Pick a real template; Mr. Day One will create it and install dependencies in the terminal."

 - Name itThe default is my-project. The bottom of the window shows where it will be created — your Desktop the first time; click 更改… ("Change…") to pick another place, which is remembered.
- Pick a templateThere are 24; see the table below.
- Click Create ProjectTwo things are checked first: if a folder with that name already exists, nothing is created and you're asked for another name; if a tool the template needs (npm, Python, go, cargo, flutter or curl) isn't installed, nothing is created and you're told how to install it — mostly with a winget command on Windows and a Homebrew command on macOS. Then the template's command runs in the terminal, the new folder opens as soon as it appears, and the dependency install carries on in the terminal.
KindTemplatesFront endReact (Vite), React + TypeScript, Vue 3 (Vite), Vue 3 + TypeScript, Svelte (Vite), Solid (Vite), Angular, Astro, Vanilla HTML/CSS/JSFull stackNext.js, Nuxt 3Back end / APIExpress (Node.js), NestJS (Node.js), Node.js + TypeScript, Flask (Python), FastAPI (Python), Django (Python), Go (net/http), Rust (Cargo), Spring Boot (Java)Desktop / mobileTauri (Rust + React), Electron, Expo (React Native), Flutter
Most templates use each framework's official create command, which downloads from the internet. The three Python templates also set up a `.venv` virtual environment in the project.

## #A second window

**File → New Window** (⇧Shift⌘CtrlN) opens an independent window where you can open another project; the two windows don't affect each other. You can skip the menu, too: on a Mac, right-click Mr. Day One in the Dock and choose **New Window**; on Windows or Linux, launching Mr. Day One again in the Editor layout (double-click the desktop icon, or click it in the Start menu again) opens a new window as well — in Agent mode it just brings back the window you already have. A new window starts empty — you begin by opening a folder, and if you've worked on that project before, its most recent session comes back by itself — and opens offset from the window you're in rather than exactly on top of it; it doesn't check for updates itself (the main window does that). It doesn't come back by itself the next time you open the app; sessions you had in it can be found from the main window with `/sessions`. How to split work across windows and sessions is in [Multiple sessions](/en/docs/sessions).

## #Connect to a remote machine

**Tools → SSH Connections** (also in the command palette) opens the full-window **SSH Connections** workspace, in either layout:

- Saved servers: click New Host and fill in the name, address, port, user name and how to sign in, or click Import SSH Config to bring in every host from ~/.ssh/config at once. Passwords and key passphrases you choose to Save to system keychain are kept in the system keychain. Select a host and use Connect, Test Connection or Copy Command (copies the equivalent ssh command).

- One-off connection: type an address such as root@192.168.1.10:22 into the Quick connect box at the top and press Connect.

- Each connection is a session tab in the workspace and uses the ssh on your computer. Closing the workspace doesn't disconnect anything — its close button says Close (sessions stay connected) — and the sessions are still there when you reopen it.

With **New look** off, or in the Agents layout, the File menu also has the simpler **File → Connect Remote Machine…**: fill in **Server IP**, **Port** (22 by default), **Username** (root by default) and **Password**, then click **Connect SSH Terminal**. A separate floating window opens, titled "SSH 终端 · user@host". The password is typed in for you only when SSH asks for it during this connection; it isn't put into the command and isn't saved. The port and user name are filled in for you next time. The bottom of the window shows the state — connecting, connected (SSH 已连接), failed (SSH 连接失败) or ended. Press Esc or click × to close it.

## #The file tree's right-click menu

Right-click a file or folder:

ItemWhat it doesNew File… / New Folder…Creates it in this folder (or next to the file you clicked). A new file opens straight awayRename…Renames it; an open file reopens under its new nameDeleteMoves it to the Trash (the Recycle Bin on Windows), after a confirmation — you can get it backRemove Folder / Remove FileOnly hides it from the tree; nothing on disk changesRestore removed items (N)Appears once you've removed something; brings back everything removed in this projectOpen Project PathShows the item in Finder (File Explorer on Windows)Copy File Path / Copy Folder PathCopies the full path (with backslashes on Windows)
Right-click a top-level folder of the workspace (or an empty part of the tree) and the menu changes to New File…, New Folder…, Collapse Folder / Expand Folder, Remove from Workspace, Open Project Path and Copy Folder Path.

 **Several at once**: hold ⌘Ctrl and click, or hold ⇧Shift to select a range; right-click the selection for **Delete Selected (N)**. You can also press the delete key — ⌘⌫ on macOS, the Delete key on Windows — which also asks first. A selected top-level folder is only taken out of the workspace, never deleted from disk.

Where the **New File** and **New Folder** buttons at the top of the sidebar create things: inside the selected folder; otherwise next to the selected file or the file you have open; failing that, in the project root. **Refresh** re-reads the tree.

**File → New File…** (⌘CtrlN) does the same as the **New File** button and creates the file in the same place; with no folder open, it first asks you to pick one — there's no unsaved "Untitled" file. While the database workbench is open, ⌘CtrlN is its own new-query-tab key instead, and on Windows, with focus in the terminal, Ctrl+N goes to the terminal. The Agents layout has no file tree, so neither the menu item nor the key is there.

## #Drag and drop

- Within the file tree: drag a file or folder onto another folder to move it there; an open file reopens at its new location. You can't drag a folder into itself.

- From Finder or File Explorer into the tree: the items are copied into the folder you drop on (dropping on a file puts them in that file's folder; dropping on empty space puts them in the project root). Name clashes get renamed to "name 2". Hover over a collapsed folder for half a second while dragging and it opens. The exception: a folder dropped on the project root opens as your new project; drop several folders and the first opens as the project while the rest are added to the workspace.

- Onto the editor area: folders open as the project (several folders make a multi-folder workspace); files open in the editor.

- Onto the assistant's input box: files and folders become references for it, images and videos become attachments. You can drag entries straight from the file tree too. See @ mentions.

[Editing code Tabs, saving, find and replace, ⌘K](/en/docs/editing)[Search and navigation Quick Open, project search, go to definition](/en/docs/search-navigation)[Terminal Run commands in the project folder](/en/docs/terminal)[Source control See changes, commit, switch branches](/en/docs/git)

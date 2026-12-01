# Multiple sessions
Run several sessions side by side — open a new one, find old ones, split view, pop-out and new windows, what comes back when you quit and reopen — and how the assistant starts another session for side work or hands its current task off, plus the New tasks setting.

On this page - Open a new session
- Find an earlier session
- Right-click a session
- See several sessions at once (split view)
- Pop-out and new windows
- Quitting and reopening
- When the assistant opens a session
- Three situations
- The New tasks setting
- After it opens one
A session is one conversation. Several can run at once, each with its own model and its own work, and a session keeps going in the background while you look at another. After this page you'll be able to open new sessions, get back ones you closed and put two side by side — and you'll know when the assistant opens a session by itself and how to make it stop asking or stop opening them.

## #Open a new session

LayoutWhere sessions areHow to open a new oneEditor (default)A row of tabs above the chat, one tab per sessionClick "+" at the end of the rowAgentsThe session list in the left sidebar, grouped by folder**New session** at the top of the sidebar
In both layouts you can also type `/new` in the message box. You switch layouts under Settings → **Appearance** → **Layout** — see [Appearance, Dayo and game mode](/en/docs/appearance).

- Each session runs its own turns; switching away doesn't stop it.

- When a session in the background finishes or needs a reply from you, a system notification tells you and the window title flashes.

- Hover a tab to see the session's folder and model.

- In the Editor layout the row of tabs holds only the current project's sessions, plus any running in other projects (including ones paused waiting for your reply); sessions in other projects that aren't running don't take up a tab. They aren't closed — open that project, or switch to the Agents layout, and they're there. When a session from another project finishes, its tab goes away. Closing the current project's last tab leaves the window on that project.

- In the Agents layout's sidebar, a running session has a shimmer passing over its name; the small dot after the name is blue (finished, with something you haven't seen), amber (waiting for you, or didn't finish) or red (an error), and fades once you've looked.

- Half-written text stays with its session: switch away and back and it's still there. In the Agents layout, New session takes you back to the empty session you'd started typing in.

## #Find an earlier session

Type `/sessions`, click the **Session history** button (the clock icon) at the top right of the chat panel in the Editor layout, or click **All sessions** in the Agents sidebar, to open the **Sessions** panel:

- Until you search, it lists only the current project's sessions, grouped as in progress, today, yesterday, the last 7 days and earlier. In the Editor layout, sessions closed in this window aren't filtered by project, so one you've just closed is always here.

- Type in Search sessions, projects, file evidence… to search every project, including sessions older than 30 days.

- A new session you haven't sent anything in yet isn't listed.

- When a project folder is moved or deleted, its sessions leave the sidebar (except the one you're looking at and any that are still running or waiting for you) and don't come up in All sessions searches either; put the folder back where it was and they return.

Closing a session's tab stops the turn it's running; the session itself is kept, and you can find it in this panel.

In the Editor layout, opening a project — from Open Recent, Open Folder, or by dragging it in — switches the window's chat to that project: a session you've already talked in stays with its own project instead of moving over, and the project's most recent session comes back (or you get an empty chat if it has none). If the chat in hand has nothing said in it yet but you've typed something in the input box, it moves to the new project instead and nothing is brought back. A session that's open in another window stays there; it isn't moved over. To start a fresh session in the project, click **+**.

## #Right-click a session

Right-click a tab (or the session's row in the Agents sidebar):

ItemWhat it doesOpen in split viewPuts it next to the current sessionOpen in new windowOpens it in a small window of its own (desktop app only)Edit code in its own worktreeBefore the session edits code, it moves into its own git worktree so it doesn't change the same files as other sessionsMove to top levelOnly on sessions another session started: it stops reporting to the session that started itRename…Renames the sessionCloseCloses it
The Agents sidebar also has **Delete**, which asks "Delete this session?" first — a deleted session's chat history can't be recovered.

## #See several sessions at once (split view)

Choose **Open in split view**, or drag the tab (or sidebar row) into the chat area; the hint reads "Drop to open in split view".

- How many panes fit depends on the window width — each needs at least 300 pixels. When nothing more fits: "No room for another pane: widen the window or close a pane."

- There's one message box, and it talks to the selected pane. Click another pane's title, or the "Reply to "name"…" bar under it, to switch.

- Each side pane has Open in new window and Close this pane at the top. Closing a pane doesn't stop the session.

## #Pop-out and new windows

- Open in new window opens a small window that follows the session's last 40 messages, with its own message box and Stop button; the session itself keeps running in the main window. Cards that need you to approve or answer can only be clicked in the main window — the small window says "This session is waiting for you to approve or answer something — do it in the main window." Attachments are added in the main window too. Show in main window takes you back.

- New Window (⇧Shift⌘CtrlN, or File → New Window; on a Mac you can also right-click the Dock icon and choose New Window, and on Windows or Linux launching Mr. Day One again in the Editor layout opens one too) opens a completely separate window with its own set of sessions, handy for working on another project side by side. The new window is placed offset from the one you're in, so it doesn't land exactly on top of it. Desktop app only.

## #Quitting and reopening

- When you reopen the app, the sessions you had open in the main window come back as they were.

- Only the main window opens: other windows you had open don't all pop back up. Their sessions are a quick /sessions search away in the main window — or open a new window and open that project again, and its most recent session comes back by itself.

- On a Mac, quitting with ⌘Q, the menu or the Dock saves your sessions first; on Windows, shutting down or signing out saves them too. Closing the window while the AI is working doesn't lose the sessions that turn opened, and one session with damaged data no longer stops the rest from being saved.

## #When the assistant opens a session

In Agent mode the assistant can open sessions itself. They appear in the tab row or sidebar, and **your screen isn't switched to them** — click over if you want to look. Hovering a tab shows which session started it.

### #Three situations

- You ask it to. For example, "open another session to chase this bug; keep working on the UI here." It opens one right away and hands the task over.

- It spots side work. Say it notices something else worth fixing. It doesn't just open a session; it puts a card in the chat, and nothing starts until you click Start in a new session (or Dismiss).

- You ask for something unrelated. When your new request has nothing to do with what this session is doing, it asks first whether to do it in a new session, with New session, Do it here, or Do it here, don't ask again (stops asking in this session).

If you bring up something new while it's in the middle of a task, it can also hand the current task off to a new session and answer your new question here.

### #The New tasks setting

Settings → **Agent** → **While it works** → **New tasks** controls the third situation:

OptionEffectAsk each time (default)Shows the card every timeAlways in this conversationDoesn't ask; does it in this sessionAlways in a new sessionDoesn't ask; opens a new session
Turns you didn't start by typing — a message from another session, a scheduled task — never show the card; the work stays in the original session.

### #After it opens one

- When a session it opened finishes a turn, the session that opened it gets a note. If that session is idle and everything it opened has stopped, it wakes up to carry on or report back to you.

- A session can have at most 5 sessions it opened running at once. Once it has opened 10 since your last message, it asks "Start another session?" before opening more. Opening a session in a folder this window hasn't opened yet also asks first.

- The assistant can also look through past sessions and send a message to another open session. Stopping a session it didn't open asks you first.

 [Talking to the assistant What you can do within one session](/en/docs/assistant)[Scheduled tasks Open a session on a schedule and run on its own](/en/docs/scheduled-tasks)[Approvals and permissions Each session's approval setting](/en/docs/approvals)[Appearance, Dayo and game mode The Editor and Agents layouts](/en/docs/appearance)

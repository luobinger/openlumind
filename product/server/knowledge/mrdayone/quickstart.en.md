# Quickstart
One pass from start to finish — install, pick a layout, sign in, open a project, give a first task, watch it work, and check what it changed.

On this page - See a plan before any change
- Ask me before every change
- Next
This page takes you from nothing to "the assistant finished my first task". Each step covers only what you need; the page linked at the end of a step has the details. The steps follow the default Editor layout, with notes where the Agents layout differs.

- InstallDownload the installer for your computer from the home page and install it. Macs have separate builds for Apple silicon and Intel; if macOS blocks the first launch, Install and update shows how to allow it.
- Pick a layoutThe first time you open the app, Choose your layout appears with three cards — Editor, Agents and Game — and Editor selected. If you're not sure, keep it and click Get started. An intro of about 13 seconds follows; press any key to skip it.
All three layouts have the same AI capabilities. The two you will use most: Editor puts the file tree, the editor and the assistant side by side; Agents puts the conversation in the center and opens files and the terminal on the right only when you ask. You can switch at any time in Settings → Appearance → Layout — see Appearance, Dayo and game mode.
- Sign inClick the round account button at the top right of the title bar (in the Agents layout, the account row at the bottom of the left column), then Not signed in / Click to sign in at the top of the menu; the sign-in page opens in your browser. Enter your email and click Continue: an existing account asks for its password; a new address asks for the 6-digit code from your email and a password of at least 8 characters. When you're done, the browser asks whether to open Mr. Day One — allow it and the app is signed in. A new account is also asked two questions, which you can skip for now. If the browser doesn't bring you back, see Signing in.
- Open a projectChoose File → Open Folder… (⌘CtrlO), or click Open folder… on the welcome page, and pick your project's root folder. The file tree appears on the left; click a file to open it in the middle.
The Agents layout has no welcome page: click the Add folder button at the right of the Folders heading in the left column, and a new session starts in the folder you pick. If you just send a message without choosing one, it first asks you to pick a folder, then sends the message for you.
While the conversation is still empty, the middle of the assistant's column reads What’s up next? (with your name once you're signed in), with the input box right below it.
- Give it a first taskType what you want into the input box. The mode under the box is Agent by default (it makes changes), and next to it you can switch models. Press ↩Enter to send and ⇧Shift↩Enter for a new line.
The more specific, the better: name the files and say what "done" looks like. For example:TEXT Copy
```
Add a time zone parameter to formatDate in src/utils/date.ts, defaulting to Asia/Shanghai, keep existing calls working, and add tests
```
Typing @ in the box points it straight at a file, which is faster than letting it search — see @ mentions.
At the top of the Agents layout there's a Chat | Code switch: for work in a project, stay on Code (the default). Sessions on the Chat side have no folder and never touch your files; a deck, document or picture you ask for is made in the conversation's own folder and handed to you.
- Watch it workEvery step leaves a record in the conversation: Read, Search, Edit, Run and so on. Click one to open it. An Edit record shows the change in red and green; a Run record shows the command's output — those commands run in the background and do not appear in your own terminal panel. When it needs something that keeps running, such as a dev server, it opens a separate terminal tab named ▶ name for it (in the Agents layout, click that record to show the terminal in the right panel). See Watching it work.
While it works and the input box is empty, the send button turns into a spinning ring with a square in the middle; click it to stop. If you've typed something, the button stays a send button and your message joins the current round. See Stop, steer and recover.
- Check what it changedRead its final reply first. If the round left something for you to decide (whether to commit, for example), a box appears under the reply: a two- or three-sentence recap, one question and one or two buttons — clicking a button is the same as typing that answer.
Then open the Git tab on the left (⌃Ctrl⇧ShiftG): every changed file is listed there, and clicking one shows it line by line against your last commit. The Agents layout has no Git tab; to go through the changes file by file, switch back to the Editor layout. See Source control.

## #See a plan before any change

Don't want it to edit straight away? Switch the mode from Agent to **Plan**: it reads the code and writes a plan without changing your project's files. To just ask questions without it acting, use **Ask**. How the three modes differ: [Agent modes](/en/docs/agent-modes).

## #Ask me before every change

By default, Agent mode edits files and runs commands without asking each time. To approve every step: **Settings** (⌘Ctrl,) → **Agent** → While it works → turn on **Approve before changes**. See [Approvals](/en/docs/approvals).

## #Next

- What every part of the window does: A tour of the window

- Several projects at once, new projects from templates: Projects and workspaces

- Several sessions at once, split view, separate windows: Multiple sessions

- Everything the assistant can do: AI assistant

[Watching it work What each record means and how to open it](/en/docs/watch-it-work)[Agent modes Where Ask, Agent and Plan draw the line](/en/docs/agent-modes)[@ mentions Point at files, terminal output and repositories](/en/docs/at-mentions)[A tour of the window What every part of the window does](/en/docs/tour)

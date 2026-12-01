# Terminal
Open terminals, use several tabs side by side, copy and paste, choose how far back you can scroll, know which shell runs, accept grey command suggestions, add terminal output to the chat, run commands from a reply with one click, and understand how the assistant's commands relate to your terminal.

On this page - Open and close it
- How far back you can scroll
- Which shell it uses
- Two terminals side by side
- Copy and paste
- Grey command suggestions
- Add terminal output to the chat
- It sees what happens in your terminals
- Run a command from a reply
- Where the assistant's commands run
- When a dev server crashes, it goes to fix it
- Running files and remote terminals
The terminal under the editor is your computer's own command line, already in the project folder. This page covers opening and arranging terminals, which shell they use, and how they work together with the AI assistant: it sees what happens in your terminals, and you can run the commands it gives you with one click.

## #Open and close it

- View → Open Terminal, or press ⌃Ctrl` (press it again to hide the panel).

- The terminal icon on the right of the title bar.

- New Terminal in the command palette (⇧Shift⌘CtrlP).

The first time, a tab called "Terminal 1" is created in the current project folder. The four buttons at the top right of the panel are **Split Terminal**, **New Terminal**, maximise (click again to restore) and **Hide Panel**. Drag the panel's top edge to change its height.

In the Agents layout the terminal sits at the bottom of the right-hand panel. It appears when you click the terminal button at the top of the conversation (just left of the folder button), press ⌃Ctrl`, or click the command on a command step in the conversation.

Each terminal is a tab: Terminal 1, Terminal 2 and so on. Rest the pointer on a tab to see its folder. When there are more tabs than fit, scroll the mouse wheel over the tab row to slide it sideways; a newly opened terminal slides into view by itself.

- Closing a tab (its ×) ends that terminal and whatever is running in it. Closing the last tab also hides the panel.

- Hiding the panel ends nothing; programs keep running and are still there when you open it again.

- Quitting the app ends every program running in the terminals, but first saves what each terminal showed. Next time, the main window's terminal tabs come back in place, each with a fresh shell in the same folder and the previous output above it. Terminals the assistant opened to run a task are not brought back — that command ended when you quit.

Click a web address in the terminal (`http://localhost:5173/` and the like) to open it in your system browser. When a program floods the terminal with output, it's taken in at the speed the terminal can draw, so the window doesn't freeze.

## #How far back you can scroll

By default a terminal keeps the last 10,000 lines; anything older is dropped. To keep more, go to **Settings → Editor → Terminal** and change **Scrollback lines**: 1,000, 5,000, 10,000, 30,000 or 100,000 lines. More lines use more memory; the change applies to open terminals right away, including those in the SSH workspace. In 0.14.26 and earlier, terminals always kept only the last 3,500 lines.

## #Which shell it uses

- macOS: your account's default shell (usually zsh), started as a login shell, so files like ~/.zprofile take effect.

- Windows: Git Bash if Git for Windows is installed; otherwise cmd, switched to UTF-8 so Chinese and other non-English output isn't garbled.

Two more conveniences:

- If the project has a .venv or venv virtual environment, new terminals activate it automatically, so python and pip are the project's own.

- Commands in the project's node_modules/.bin can be typed directly, without npx.

## #Two terminals side by side

Click **Split Terminal** to show the current terminal and the newest other one side by side; with only one terminal, a second is created first. Click it again to go back to one.

## #Copy and paste

- macOS: ⌘C copies the selected output and ⌘V pastes.

- Windows: with text selected, Ctrl+C copies it and the selection clears; with nothing selected, Ctrl+C still interrupts the running program. Ctrl+V pastes.

In v0.14.9 and earlier on Windows, Ctrl+C in the terminal always interrupted and Ctrl+V didn't paste — pressing Ctrl+C on a selection stopped the service that was running.

## #Grey command suggestions

As you type, grey text may appear after the cursor — a guess based on your shell history, common commands, the commands installed on your computer and the paths in your project. Press ⇥Tab to accept it; when there's no grey text, ⇥Tab goes to the shell's own completion as usual.

## #Add terminal output to the chat

Select some output in the terminal, then do any one of these:

- click Add to chat, which pops up next to the selection;

- press ⌘⇧L (Ctrl+Shift+L on Windows);

- right-click the selection and choose Add to chat, the first item (the menu also has 复制 "copy", 全选 "select all" and Clear terminal);

- press on the selected text and drag it into the assistant's input box.

You don't even have to select: a red error line in the terminal (red text plus a word such as error, failed or not found) gets its own **Add to chat** button at the end of the line, which adds that whole error block in one click.

What you add becomes a reference chip in the input box, and the output goes to the assistant with your message. The chip holds a snapshot taken at that moment, and only works while the app stays open.

## #It sees what happens in your terminals

Often you don't need to copy anything: with a project folder open, it knows about the commands you type in your own terminals too — including ones you brought back with ↑ or completed with ⇥Tab.

- What you ran and whether it finished: with every message you send, it knows what's running in this project's terminals, the servers' addresses, and the command that just ended, with its last few lines when it failed. Ask "why are the tests failing again?" and it goes straight to the failing test.

- New errors from a running service: errors a running service has printed since it last looked are passed on once, with your next message; ordinary log lines aren't fed to it over and over.

- While it's working: when a terminal this conversation didn't start begins or finishes a command, or prints a new address, it learns about it before its next step.

It can also go and look itself: it can list the terminals in this project plus the ones it opened, and read their recent output; for full-screen programs (vim, terminal UIs) it can read what's on the screen right now. It can also press keys in a terminal **it started that is running a program in the foreground** — to try out an interactive command-line tool, for example. It never types into terminals you opened yourself.

## #Run a command from a reply

When a command in a reply can run as it is, its code block has a ▶ **Run in terminal** button at the top right (**Run in PowerShell** for PowerShell blocks on Windows).

- Click ▶The command runs in a task terminal in the project folder of this conversation, exactly as if you'd typed it: your shell, your environment variables, your PATH. Click again on the same command and it reruns in the same terminal.
- Read the outputThe output appears in a box under the code block. While it runs, ▶ turns into a spinner whose tooltip reads "Running — click to stop"; click it to stop (the same as pressing ⌃CtrlC in the terminal). Open in terminal at the top right of the box takes you to that terminal for the full picture; in the Agents layout that terminal runs in the background until you click it.

- Which blocks get the button: blocks marked bash, sh, shell or zsh (plus PowerShell blocks on Windows), and unmarked blocks holding a single line that's plainly one common command (npm install, git status, something starting with ./). Blocks that still contain something for you to fill in (<your-token>, YOUR_API_KEY, /path/to/ and so on) don't get a button; when every line starts with a $  prompt, the prompts are removed before it runs. Config files and code snippets that aren't commands don't get one either.

- Multi-line blocks run as a script: the whole block goes into a temporary script, which stops at the first step that fails instead of carrying on in the wrong folder; on failure the last line shows the exit code (such as [exit 1]), and an exit in the block doesn't close your terminal. A one-line command is typed straight into the terminal, so aliases and shell functions such as nvm work as usual. On Windows, bash blocks are pasted into the terminal as they are; only PowerShell blocks go through a script.

- Blocks with masked secrets: the code block shows the masked stand-in; the real value is filled in only when you click ▶ or copy, and it doesn't appear in the terminal's echo. If the app has restarted and the real value is no longer in memory, you're told "Can't run: the real value of … is no longer in memory (the app restarted). Ask the AI to read it again."

- A command you run with ▶ doesn't wake the AI: it won't carry on by itself when the command finishes.

Commands it hands you are checked before it wraps up, too: if one still has something for you to fill in, carries prompts, or crams several steps into one block, it's asked to fix that — to run now what it can run itself, and to turn what only you can run into a script, leaving a single command in the reply that runs it.

## #Where the assistant's commands run

This is the part most easily misunderstood:

- Ordinary commands (tests, builds, installs, version checks — anything that finishes by itself) run separately in the background and do not appear in your terminal panel. The command and its output show on the Run step in the conversation; open it to watch the output live. Up to 30,000 characters of output are passed to it.

- Long commands aren't cut off: in the foreground it waits, by default, 10 minutes for an install, 5 for a build or test and 2 for anything else (it can ask for more for a slow command, up to 10 minutes). If the command still hasn't finished by then — or you Insert a message while it runs (see Stop, steer and recover) — the command isn't killed: it moves to the background and keeps going while the assistant does other things, and the assistant is told when it finishes. The end of the Run row says Running in background with how long it has been going; see The task center.

- Programs that keep running (dev servers, watch modes, and interactive programs that need a real terminal): the assistant opens a new tab in the terminal panel whose name starts with "▶", such as "▶ dev" — and if it sends one of these as an ordinary command, it's moved to such a tab automatically. Running the same command again reuses that tab instead of opening more. These tasks also appear in View → Task Center, where you can stop them. In the Agents layout these tabs open in the background and don't pop up by themselves; click the command on that step in the conversation to see one.

- It uses the server you already have running: if one of your own terminals is already running the same command in the same folder (your npm run dev, say), it uses that instead of starting another copy, and doesn't type into your terminal. When a port is taken by your own server, it knows the server is yours and asks before restarting it.

- Finished tabs tidy themselves up: a terminal the assistant opened is closed automatically 30 seconds after its command ends, once the round that started it is over — though not while you're looking at it. Services that are still running, and tabs you've typed in or renamed, are left alone.

Which shell runs the assistant's commands:

- macOS: your account's default shell when it's bash or zsh, otherwise the system bash.

- Windows: Git Bash when Git for Windows is installed; PowerShell-style commands run in PowerShell (PowerShell 7 if it's installed, otherwise the Windows PowerShell 5.1 that comes with Windows). Without Git for Windows, all its commands go to PowerShell. When Git isn't on the PATH, it also looks in Git for Windows' default install location. Your own terminal isn't affected and is still Git Bash or cmd.

A few more things on Windows (from 0.14.28): when it types a command into a terminal, it ends it with the same Enter key your keyboard sends; in its commands the user name is yours, not SYSTEM; programs installed while the app is open (Node, say) are found by its commands and terminals without restarting the app; when a command times out or you press stop, the child processes it started end with it; and Chinese in live output displays correctly.

So what you type in your own terminal and what the assistant runs don't get in each other's way. To show it a particular part of your terminal, add the output to the chat, or ask it to read the terminal.

## #When a dev server crashes, it goes to fix it

Mr. Day One keeps watching long-running services in the terminal. When a terminal is running a command that looks like it starts a service (it contains dev, serve, start, preview or run — tests and builds excepted) and its output shows a clear failure — a stack trace, a panic, a failed compile, a missing module, a port already in use and the like — what happens next depends on who started the service:

- The assistant, in some session: it automatically starts a round in that session to investigate and fix it, and the window title briefly flashes 实时监听：发现问题，自动处理中 ("live watch: found a problem, handling it"). If that session is in the middle of a round, it isn't interrupted.

- You: nothing starts by itself. A Terminal error · Fix with AI button appears at the bottom right of that terminal (with a count when several have piled up). Click it to send the errors to the session you're in now, or click its × to dismiss them. Once you've handed a terminal's errors to a session, later errors in that terminal go straight to the same session.

To keep this from running on and on, the same problem triggers at most once in 10 minutes per session, and at most 3 automatic rounds start in any 10 minutes in the window. These rounds use credit just like the ones you send. There's no switch for this in Settings; custom rules such as "when this text appears, do that" live in `.mrdayone/live-watch.json` in the project, and you can ask the assistant to write them for you — a match goes to the session that wrote the rule.

## #Running files and remote terminals

- Tools → Run Current File (⌘CtrlR) types the run command into the selected terminal tab — see Running and output.

- Tools → SSH Connections opens a separate SSH workspace; its terminals aren't tabs in this panel — see Projects and workspaces.

[Running and output Run the current file, read errors, debug](/en/docs/run-output)[Watching it work How to read the Run card and the others](/en/docs/watch-it-work)[Task center Background commands; see and stop running tasks](/en/docs/task-center)[@ mentions Point the assistant at terminal output and files](/en/docs/at-mentions)

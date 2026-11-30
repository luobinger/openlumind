# Stop, steer and recover
How to stop it when it goes off course, add a word while it works without interrupting and edit or withdraw what you inserted, take back files it broke or rewind code and conversation to before a message, and pick up again after a stop, a dropped connection or the app being closed.

On this page - Stop it
- Add a word while it works
- Take back the files it changed
- Rewind to before a message
- Carry on after a stop
- After the app is closed or crashes
- When it stops by itself
A single round can run for minutes and dozens of steps. After this page you'll stop it the moment it goes off course, add a word while it works without interrupting it, take back files it got wrong — or rewind everything to before one of your messages — and get it to carry on, rather than start over, after a stop, a dropped connection or the app being closed.

## #Stop it

While it runs and the message box is empty, the send button at the bottom right turns into a stop button: a small square with a spinning ring around it (tooltip "Stop generating"). Click it and this conversation's round stops at once, with the message "Generation stopped". If there's text in the message box, the button sends instead: it queues your message (see the next section) and doesn't stop anything.

Stopping also cancels:

- the model reply it's waiting for;

- the command it's running in the foreground, along with any child processes that command started (on Windows too, from 0.14.28);

- any MCP tool it's calling;

- automatic retries in progress for fetching a web page, writing a file or running a database query;

- the checks it runs while wrapping up: the quick check when it said what it would do next but didn't do it, the /goal check, and any Stop hooks you've set up;

- any question card still waiting for your answer.

What it can't take back is **steps that already finished**: files it wrote stay on disk, and commands that completed have had their effect. To take back file changes, see "Take back the files it changed" below.

- Commands already moved to the background keep running; it's told when they finish. To stop them, use the Tasks page or the task center — closing the conversation stops them too. See The task center.

- The stop button stops the conversation you're looking at, and only that conversation's own requests and commands: commands running in other conversations carry on. It works the other way round too — when another conversation finishes a round, it doesn't take this one's running commands down with it.

- Closing a conversation tab also stops whatever it's running; its history isn't lost, and you can open it again from the session list (see Multiple sessions).

- You can also stop a conversation's running round from the task center; see The task center.

## #Add a word while it works

While it runs you can still type in the message box and press ↩Enter. The message **doesn't interrupt it**; it goes into a small card above the message box: a clock icon on the left, your text in the middle, and on the right an edit button (labelled 编辑 even in the English interface), **Insert** and a red **Delete**.

You want toDo thisWait until this round is doneNothing. When the round ends, queued messages are sent automatically, in order, each as its own roundTell it nowClick **Insert**: the message goes to the running round, and it handles it while carrying on with what it's doingChange it before it's sentClick the edit button: the message leaves the queue and goes back into the message box; edit it and press ↩Enter to queue it againNot send it after allClick **Delete**: the message is dropped, never sent, and costs nothing

- Insert suits additions and corrections such as "update the README too", "don't touch the config folder", "use pnpm, not npm". It's told to check where it is first, decide whether your message corrects the current job or starts a new one, and not start over.

- If it's running a command (a build, tests) when you click Insert, that command moves to the background and keeps going, uninterrupted, so your message can reach it right away; it's told when the command finishes.

- An inserted message shows up in the conversation straight away, but it only reaches the AI once the current step is done (this stretch of reply written, this batch of tools run). Until then the bubble carries a line in Chinese — 「AI 还没看到 · 编辑 · 撤回」, "the AI hasn't seen this yet · edit · withdraw": click 编辑 or double-click the bubble to change it in place and save, or click 撤回 to take it back. Once the AI has it, those buttons disappear and it can't be withdrawn — to change direction, send another message. Its response to your message appears below it.

- An inserted message the AI hadn't picked up by the end of the round goes back to the queue card, at the front.

- After you press Stop, queued messages aren't sent automatically; they stay on the card until you decide. Send another message or click Insert, and the queue carries on as normal.

- When it's waiting on a question card, typing in the message box and sending answers that card.

- Each conversation has its own queue: a conversation in the background sends its own queued messages when its round ends, without you switching to it.

- If you really want a different direction, stopping and saying it again is cleaner than inserting.

## #Take back the files it changed

Each time it writes or edits a file, that card has an **Undo** button next to the "+12 −3" on its right:

- Find the card for that stepExpand it and check the red-and-green view to make sure it's the change you mean.
- Click UndoThe file goes back to how it was before that step; if the step created the file, the file is deleted. The card changes to Reverted.

- Undo only works while the file is still exactly as that step left it. If it or you changed the file since, undo fails with "Undo failed". When one file was changed several times, undo from the newest card at the bottom upward.

- If the file has unsaved changes in the editor, undo is blocked so it can't overwrite what you're typing.

- Cards for formatting a file also have Undo. Deleting, moving, copying, creating folders, and files changed by commands have no Undo button. Deleted folders don't go to the trash. Files changed by commands can be taken back with "Rewind to before this message" below.

## #Rewind to before a message

To take back several steps, or several rounds, in one go instead of card by card: under the reply to that message, click the **⋯** button (its tooltip says 更多, "More"), choose **Rewind to before this message…** and pick one:

OptionWhat happensRestore code and conversationFiles it changed from that message on go back to how they were before it, and the conversation goes back to before that message (the menu says how many files)Restore conversation onlyFiles stay as they are; only the conversation goes backRestore code onlyThe conversation stays; only the files are restored

- When the conversation is rewound, the text of that message goes back into the message box, ready to edit and send again.

- Only changes recorded here are rewound: what it wrote with its file tools, and what the commands it ran changed (commands count from 0.14.26). Files you edited by hand and files changed again afterwards are left alone. If a file a command changed wasn't captured as it was before, the menu names it as one that can't be taken back. Afterwards a message says how many files were restored and which were left, and why.

- If it changed no files after that message, the menu offers only Restore conversation only.

- Editing and resending a message, or Regenerate, only cut the conversation; they don't restore files. To take the code back too, use this menu.

 Two more protections are automatic:

- If you're editing a file in the editor at the moment it writes to that same file, its write is rolled back instead of overwriting your text, and the card says 「⛔ 编辑器缓冲已变化」 ("editor buffer changed").

- If a file it wants to delete or move has unsaved changes in the editor, that step is blocked, and the card says 「⛔ 文件有未保存内容」 ("the file has unsaved changes").

## #Carry on after a stop

After a stop, a dropped connection or an error, just tell the conversation "continue". Everything said so far is still in context, and in Agent mode it's also told exactly which files were really written to disk before the previous round stopped, so it carries on with what's left instead of writing those files again. If the task list from that round still has unfinished steps, it's hung back above the message box when your next message starts.

- To try again with different wording, double-click your message, edit it and resend (stop it first if it's still running); to rerun it unchanged, use ⋯ → Regenerate under the reply (see Talking to the assistant).

## #After the app is closed or crashes

If the app is closed, crashes or restarts in the middle of a reply, the conversation comes back when you reopen it, and the reply stops where it was cut off — the thinking card, tool cards and text are all still there, with a line underneath giving the real reason, such as "Stopped here: the app was quit", "Stopped here: the app updated and restarted" or "Stopped here: the interface (about …) went over the system's memory limit and was closed by the system, then reloaded automatically". When the reason isn't known, it says "Generation was interrupted here".

Just say "continue". In Agent mode it's told the previous round was cut off, checks what was already written to disk, and carries on.

Quitting saves first: on a Mac, ⌘Q, the menu or the Dock, and on Windows, shutting down or signing out, all save the open conversations before the app exits.

## #When it stops by itself

A network hiccup usually goes unnoticed:

- A connection error: it quietly retries a few times in quick succession; when that works quickly, no notice appears. While it waits, the stats line under the reply shows the retry count (「重试 #2」, "retry #2"); if retrying doesn't help, the round ends with an error.

- The connection drops halfway through a reply: when it can, it reconnects to the same generation that's still running on the server and carries on from where it broke off — no starting the round over, and no paying for it twice. Only when that isn't possible does it send the request again.

- The leg to the Mr. Day One server fails (a 520-type error): it's treated as a temporary fault and resent automatically through another entry point. If the retries run out too, the round stops with a note that the leg to the server didn't get through this time — the model wasn't the problem, and your own network is working.

- The computer just woke up: after the lid was closed or the computer slept, the network and proxy take a moment to come back. Failures during that time are recognised as such; it waits for the network and retries, instead of treating the line as broken.

In a few cases a round ends on its own and says why:

- The model produces nothing useful for too long: the round stops, saying how many seconds the model went without producing anything.

- You denied a step: it's required not to get the same thing done some other way — it can only try a different approach, or stop and tell you why it needs that step.

When you hit an error, read what it says first: out of credit or signed out needs you to act; network trouble usually just needs a moment and a "continue". Common errors and fixes: [Troubleshooting](/en/docs/troubleshooting).

[Approvals and permissions Have it ask before every step](/en/docs/approvals)[Watching it work Every number on a tool card](/en/docs/watch-it-work)[The task center See and stop everything that's running in one place](/en/docs/task-center)[Troubleshooting What to do about common errors](/en/docs/troubleshooting)

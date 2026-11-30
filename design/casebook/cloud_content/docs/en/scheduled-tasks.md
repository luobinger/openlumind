# Scheduled tasks
Have the assistant open a session and do something on schedule — every day at 9, every weekday, in 20 minutes, once at a set time — or when a folder or a web page changes; what happens when it's due, how missed runs are caught up, which steps run or are left for you to continue with nobody at the computer, and how to list, change, pause and delete tasks.

On this page - Add a scheduled task
- Run when something changes, not on a clock
- What happens when it's due
- When the app is closed or the computer sleeps
- With nobody at the computer
- List, change, pause and delete
- Not the same as a plugin's timers
Some work doesn't need you watching: summarize yesterday's error logs every morning, run the tests before you leave each weekday, check a deploy in twenty minutes. Tell the assistant when and what, and it sets up a scheduled task that opens a session and does the work when the time comes. After this page you'll be able to add, change, pause and delete scheduled tasks, and you'll know what it will and won't do with nobody at the computer.

## #Add a scheduled task

There's no form — just tell it, in **Agent** mode:

- "Every morning at 9, summarize yesterday's error logs"

- "Every weekday at 6 pm, run the tests and list anything that fails"

- "In 20 minutes, check whether the deploy succeeded"

- "Tomorrow at 10 am, turn this branch's changes into release notes"

It sets it up and tells you the task's number and when it will run. There are three kinds of timing:

KindExamplesNotesRepeatingEvery day at 9, weekdays at 18:00, every Monday, the 1st of each monthUses your computer's local time. Each repeating task starts a little after the set time — a fixed delay of at most 5 minutes — and it tells you the actual timeOnceIn 20 minutes, tomorrow at 10 amMust be in the future. After that run the task switches itself off but stays on the list; give it a new time to use it againUnscheduled—Runs only when you ask it to "run it now"

- With Approve before changes on, it asks before adding, changing, deleting or running a task now — for example "Add a scheduled task? (When it's due it opens a new session and runs on its own, with nobody watching)". That switch is off by default, and then it doesn't ask.

- In Ask and Plan modes it can only list tasks and show their runs, not add, change, delete or run them.

- Each task remembers the approval setting at the moment you added it (Approve before changes on or off) and always runs with it, whatever that switch says when the task comes due. You can also just say "don't ask me for this one, do what's safe" or "leave anything that needs confirming to me".

## #Run when something changes, not on a clock

Instead of a time, it can watch something and start a run only when it changes:

- "When a PDF invoice lands in my Downloads folder, rename it by date and move it into ~/Invoices" — it looks at that folder every minute, starts once new files have finished arriving, and the run is told which files they are. It takes a first look when you set it up: if this computer can't read that folder (say it's outside your home folder, or macOS hasn't allowed access to Downloads, Desktop or Documents yet), the assistant tells you right away instead of setting up a task that never runs.

- "When a new issue comes into my repository, reproduce it and open a PR if you can fix it" — it watches a GitHub repository with the gh you are signed in to on this computer, looking at the interval you give (at least 5 minutes, 10 by default): a new issue, a pull request that asks for your review, or a failed CI run on the default branch starts a run, which is told which ones. You can watch just one or two of these. It takes a first look when you set it up too: if gh isn't installed, isn't signed in (run gh auth login in a terminal) or can't see the repository, it tells you right away instead.

- "Tell me when this product page says 'in stock'" — it looks at the page at the interval you give (at least 15 minutes, an hour by default) and runs when the text changes, or when the phrase you named appears. Pages that change on every load (prices, times, ads) need that phrase, or they fire on every look.

When you add it, it only records how things are now and doesn't run; a later change starts a session. Like timed tasks, it only watches while the app is open.

## #What happens when it's due
- A new session opensIt's named 定时 · followed by the task's name ("scheduled · …"; the prefix stays in Chinese), runs in Agent mode, in the folder the task was created in (or the window's current folder if that one is gone), with the model of the session that created the task.
- Your instruction is sentThe first message is what you asked it to do, plus a note that nobody is at the computer.
- It does the workThe new session appears in the tab row or sidebar without switching your screen. When it's done, a card says whether the task finished, was stopped or failed to run; click it open to see the session.

- Only one scheduled task runs at a time; others that come due wait their turn.

- If the session that created the task is still open, it gets a note so it knows the result next time it speaks; it isn't woken up for it.

- Each task keeps its last 10 runs: succeeded, stopped or failed, and the beginning of what it said last.

- Each run is an ordinary billed turn, on the model of the session that created the task.

## #When the app is closed or the computer sleeps

Scheduled tasks **only run while the app is open** — nothing is installed into your system. The app checks for due tasks every 30 seconds:

- A task that came due while the computer was asleep runs when it wakes.

- A task missed while the app was closed runs once the next time you open it; several missed times still mean one run.

## #With nobody at the computer

Usually nobody is watching when a task runs, so:

- No question cards or plan-approval cards appear, and it won't start a lesson in teach mode; it's told nobody can answer.

- It won't show the "new session or do it here" card either.

- When the task was added with Approve before changes on: every step that would need your OK is held for you. The last reply of that run says how many steps need you, with a Continue button that picks them up in that session — you are there by then, so it asks as usual — and the notification for the run says so too.

- When the task was added with Approve before changes off (the default): it works as it does any other time. If Check risky steps in auto mode is turned on, it checks the risk first: a step the check kept blocking until the limit runs as usual, and a step the check couldn't decide on is sent once more and, if it still can't be checked, named in the summary. Only things that always ask regardless of that switch — reading the clipboard, working in an app on the screenshot-privacy list — are skipped, since nobody is there to click.

- The things that normally put a card in the conversation for you are simply not done, and no card appears: adding engineers, hooks or slash commands, and — if the task was added with Approve before changes on — sending content to an address you haven't authorized or using a secret it read from a file somewhere else. That step is recorded as not done, for you to decide when you're back.

## #List, change, pause and delete

Just ask:

You sayIt does"List my scheduled tasks"Lists each task's number, timing and instruction"Change #2 to every day at 8"Changes the timing or the instruction"Pause #1" / "Resume #1"Switches a task off or on again; it stays on the list"Run #1 now"Runs it right away"How did #3's last few runs go?"Shows its run history"Delete #1"Deletes the task; sessions it already opened aren't affected
Your scheduled tasks are also listed under Settings → **Agent** → **Keeping an eye on** → **Scheduled tasks** — view only; you can't change them there. In the same section, **A daily reminder card** (off by default) lists the scheduled tasks that ran since yesterday on the empty chat screen.

## #Not the same as a plugin's timers

The **Timers** in each plugin under Settings → **Plugins** (formerly called Temporary Tasks) are something else: they only run fixed tool steps or show a reminder, and **never** open a session for the assistant to think and act. A run missed by too long (more than 60 minutes by default) is marked expired and skipped. To have the assistant do something on a schedule, use the scheduled tasks on this page.

[Multiple sessions Where the sessions it opens show up](/en/docs/sessions)[The task center Background waits and live watch — other turns it starts on its own](/en/docs/task-center)[Approvals and permissions What "Approve before changes" changes](/en/docs/approvals)[Models and credits How each turn is billed](/en/docs/models)

# The task center
See everything that's running in one place and stop any of it; how long commands move to the background and keep going, and how to read their output and stop them on the Tasks page; what the things it waits for in the background and the rounds it starts on its own (background monitors, live watch, scheduled tasks) are, and when they cost money.

On this page - Open the task center
- Long commands move to the background
- "N running background tasks" and the Tasks page
- When it waits for something in the background
- Live watch: errors go to the conversation that touched them
- Scheduled tasks
Several conversations running at once, a dev server sitting in the terminal, a build that has been going in the background for ten minutes, a port it's still waiting for — at moments like that it's hard to say what's actually running. After this page you'll use the task center and the Tasks page to see all of it at a glance and stop any item, you'll know how long commands move to the background instead of being cut off, and you'll know when the assistant starts a round on its own without you sending anything, and how to keep it from doing so.

## #Open the task center

Choose **View → Task Center**. The item is only in the Editor layout's menu; the Agents and Game layouts don't have it, so there you just ask the assistant what's running (see below). The header shows how many things are running (「3 在跑」, "3 running"), or **Idle**; while the panel is open it refreshes every second. Click × to close it.

 Each row shows, in order: the kind, a title, a progress note, how long it has been running, and on the far right a **Stop** button.

KindWhat it isWhat Stop does智能体回合 (agent round)A conversation's running round; the title is the start of your messageThe same as pressing the stop button in that conversation子智能体 (sub-agent)A sub-task it sent out to work in parallel**Stops the round that sent it out as well**终端任务 (terminal task)A long-running command it started in the terminal, such as a dev server; commands moved to the background count as this kind too, with titles starting 后台命令 ("background command")Closes that terminal tab, ending the process; a background command is stopped along with the child processes it started抓包 (capture)A packet capture in progressStops the capture浏览器会话 (browser session)A browser session it switched to and is usingCloses that browser session工具调用 (tool call)Something being installed in the background, such as the software a built-in document skill needs the first time it's usedCan't be stopped; it finishes on its own

- After you click Stop, the button reads Stopping… and the item moves down once it has wound itself up. An item that can't be stopped says Can't stop instead of showing a button that does nothing.

- The Recently finished section below lists the 12 most recent items: ✓ finished, ✗ failed, － cancelled.

- You can also just ask: "what's running right now?", "stop the dev server". It sees the items that belong to its own conversation, plus ones that belong to no conversation (such as a background install); for other conversations it only learns how many items there are, not their titles. It can stop the items it can see. This works in Agent mode only, not in Ask or Plan.

## #Long commands move to the background

When it runs a command (tests, a build, a download), it waits in the foreground, by default, 10 minutes for an install, 5 for a build or test and 2 for anything else. If the command still hasn't finished by then — or you **Insert** a message while it runs — the command **isn't killed**: it moves to the background and keeps going while the assistant gets on with something else. It can also put a command in the background from the start. This arrived in 0.14.26; before that the whole command was killed when time ran out, and everything it had done was wasted.

- The end of the Run step in the conversation says Running in background and how long it has been going; open the step and a line above the output says why it's in the background, such as "Ran in the foreground for 5m 00s, then moved to the background without stopping — the AI is told when it finishes". When it's done, the end of the row changes to "Finished in background · time", "Failed in background · exit 1", "Stopped in background · time" or "Stopped at the time limit · time".

- It doesn't keep checking on the command; it does the things that don't depend on the result first. When everything left has to wait for it, it tells you what it's waiting for and ends its turn.

- It's told when the command finishes: if it's still working, the result arrives with its next batch of tool results; if it has already wrapped up, it starts a new round by itself to deal with the result (billed as usual) — even if that conversation isn't the one you're looking at.

- By default a command keeps going in the background for up to 30 more minutes (one it put in the background on purpose can be given up to 2 hours); then it's stopped along with its child processes, and the assistant is told.

- The stop button stops only foreground commands; ones already in the background keep going. Closing the conversation stops its background commands too. If you stop one from the Tasks page or the task center, the assistant is told if it's working; if it's idle, no new round starts for that.

- Background commands are child processes of the app, so they end when you quit; after reopening, that step says "Ended when the app closed".

- Commands run by sub-tasks and in remote development don't move to the background; they still end when time runs out.

### #"N running background tasks" and the Tasks page

While a conversation has something running in the background (background commands, background sub-tasks and workflows all count), the stats line under its latest reply ends with "N running background tasks" until the last one finishes. Click it to open the **Tasks** page (in the right-hand panel in the Agents layout): the sub-tasks, workflows and background commands from this conversation, one card each, showing what it's doing, its kind, its status and how long it has run.

In the Agents layout (with **New look** on, the default), when the window is wide enough and the right-hand panel is closed, a **Background tasks** column also appears to the right of the conversation: how many are running at the top, then one line per item (background commands and sub-agents running in the background) with what it's doing right now, how long it has run, and a stop button. Click a line to jump to its step in the conversation; the "N finished · M failed" line at the bottom opens the **Tasks** page. The column closes itself when everything has finished. The × next to its title closes it (the tasks keep running), and so does closing the **Tasks** page while you're looking at it. Once closed, it won't pop up again in this conversation when more background work starts — use the item at the end of the stats line to see them. A background command that finishes doesn't add a line to the conversation: its outcome shows at the end of its own step (the wording above), and the AI is still told and picks up the result.

- A background command's card shows the full command; click its title to expand its latest output, which keeps updating while it runs.

- A running card has a stop button at its top right; click it to stop that item.

- While a sub-task is thinking or writing something long, its line says "Thinking" or "Generating · N chars" instead of sitting on its last tool, and a few minutes spent writing one long piece no longer gets it treated as stuck. View transcript takes you to its row in the conversation.

## #When it waits for something in the background

Some things take a while: a dev server coming up, a file being generated, you finishing a sign-in in the browser. It can then set up a **Background monitor** and wait for it by itself, without you watching:

Waits forExampleA port to start listeningWaiting for port 3000 to come upA URL to respondWaiting for `http://localhost:3000` to answerA command to succeedRunning a check command repeatedly until it exits successfullyA file to appear or matchWaiting for a build output, or for a key to show up in `.env`Captured trafficWaiting for a particular requestText in an app's windowWaiting for the words "signed in" to appear in some app

- A Background monitor card appears in the reply marked 监听中 ("watching"); once there's an outcome it changes to caught, not caught, or stopped. By default it waits up to 5 minutes, at most 10.

- When it catches the condition (or times out), a grey line appears in the conversation — 「后台等到了：……」 ("caught in the background: …") or 「后台没等到：……」 ("not caught: …") — and it carries on by itself. That's a new round and is billed as usual. When the condition is caught, the window title briefly flashes, and the desktop app also sends a system notification (asking for permission first if you haven't allowed notifications yet).

- It doesn't matter whether that conversation is the one you're looking at: it carries on right there in its own conversation, without you switching to it.

- Sending a new message in that conversation, pressing stop, or closing the conversation ends the waiting.

## #Live watch: errors go to the conversation that touched them

Live watch is always on and has no switch. It keeps an eye on:

- errors in the browser console of the preview page;

- errors in the output of long-running services in the terminal (dev servers, watch processes);

- error responses from servers in a packet capture it started;

- text in an app's window, when you've asked it to watch for something with a rule (see rules below).

**An error only goes to the conversation that touched it**: the one that started the service in its terminal, opened the preview page, started the capture, was handed errors from this place before, or wrote the rule that matched. A grey line appears in that conversation, such as 「预览页面报错（这个会话打开的页面），已自动开始处理：……」 ("preview page error (a page this session opened), handling it automatically: …"), the window title briefly flashes a notice, and it starts a round there to fix it. That round is billed as usual. Which conversation you happen to be looking at makes no difference.

- If that conversation is busy running, the error is skipped — it isn't pushed into the work in progress, and it isn't queued for later either. Errors that match a rule you wrote are the exception.

- If no conversation touched it (you started the server in the terminal yourself, or opened the preview yourself), no round starts. Instead a button appears where the error happened: Page error · Fix with AI on the preview pane's toolbar, or Terminal error · Fix with AI in the terminal's bottom-right corner (with several errors it reads like 3 page errors · Fix with AI). Click it and the errors go to the conversation you're in right now; from then on, new errors from that page or terminal go straight to that conversation. The × next to it ignores them. A chat-only conversation can't edit files, so clicking there tells you to switch to one that can change code first.

- Captures and app windows have nowhere to put that button, so errors there that no conversation touched aren't handled.

- The same problem in the same conversation won't trigger again within 10 minutes, and the whole window starts at most 3 rounds on its own in any 10 minutes.

- You can give it rules, such as "if OutOfMemory shows up in the terminal, restart the service" or "if the preview page shows 'payment failed', check the backend logs". Just tell it; it writes the rule into .mrdayone/live-watch.json in your project, and that file is re-read every 15 seconds.

- To stop a kind of automatic handling, switch that source off in the same file — for example, all of them:

JSON Copy
```
{ "sources": { "preview": false, "terminal": false, "capture": false } }
```

## #Scheduled tasks

Tell it "every morning at 9, summarize yesterday's error logs" and it schedules a task. When it's due, it **opens a new session** for the run, without interrupting the conversation you're in. Scheduled tasks only run while the app is open; a run missed while the app was closed happens once, the next time you open it. How to set them up and change them, and which steps are skipped when nobody's there: [Scheduled tasks](/en/docs/scheduled-tasks).

 [Stop, steer and recover Carrying on after you stop a round](/en/docs/stop-steer-recover)[Scheduled tasks A session of its own, started on time](/en/docs/scheduled-tasks)[Live preview The preview page and its errors](/en/docs/preview)[Terminal Which tab its dev server is in, and where its commands run](/en/docs/terminal)[Models and credits How each round is billed](/en/docs/models)

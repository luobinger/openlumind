# Watching it work
What the thinking card, each tool step, the progress line at the bottom while it works, the task plan card, the question card, the rows for several agents running at once and charts in a reply stand for, how to read the result on the right of a step, and how to read the stats line under a reply and the context ring by the message box.

On this page - The thinking card
- The line at the bottom: what it's doing right now
- Each tool step
- Special cards
- Several agents at once
- The task plan card
- When it asks you something
- Charts and diagrams in a reply
- The stats line under a reply
- The context ring
- Follow along automatically
As Mr. Day One works, every step leaves a line in the reply: what it thought, which file it read, how many lines it changed, what command it ran and how that went — open a line for the details. After this page you'll read these lines at a glance, know what opening one shows you, and understand the time, tokens and cost under each reply.

 ![](/images/logo-64.webp)Qiming Make formatPrice hand… billing-api×+YouMake formatPrice handle negative amounts, then run the tests claude-opus-5 已思考 · 等待0.7s · 思考2.6s   Readprice.ts 3 lines · 87 chars Task plan0/3 done- Handle negative amountsclick to cancel ✕
- Add a test caseclick to cancel ✕
- Run the testsclick to cancel ✕
  Editprice.ts +3-1Undo1export function formatPrice(cents: number) {2-  return `¥${(cents / 100).toFixed(2)}`;2+  const sign = cents < 0 ? "-" : "";3+  const abs = Math.abs(cents);4+  return `${sign}¥${(abs / 100).toFixed(2)}`;5} Task plan1/3 done- Handle negative amounts
- Add a test caseclick to cancel ✕
- Run the testsclick to cancel ✕
  Editprice.test.ts +4-0Undo1+test("negative amounts", () => {2+  expect(formatPrice(-150)).toBe("-¥1.50");3+  expect(formatPrice(-5)).toBe("-¥0.05");4+});  Runnpm test -- price5.3sexit 0 Task plan3/3 done- Handle negative amounts
- Add a test case
- Run the tests
 22s 31.2k/1.4k¥0.046      Agent  claude-opus-5  9 ⌘↩  A small task

It thinks, then reads, edits and runs the tests — one line per stepIllustration

## #The thinking card

When the model starts thinking, a thinking card appears and its thoughts stream in as they come, so you can read along while you wait. The card's title starts as **Thinking…**; once the model has finished its first complete thought, the title becomes that sentence and then keeps following the latest one (changing at most every second and a half), so you can see what it's thinking about right now without opening the card. The sentence is the model's own words from its thinking — a model that thinks in English shows English. No extra model call is made for it.

As soon as it starts writing the answer or calling a tool, the card collapses and its title stays on the last thing it was thinking about, followed by how many seconds it actually spent reasoning. When no such sentence can be picked out, the title is **Thought** — "Thought · 8.3s", say. The wait between pressing Enter and the model starting to respond isn't counted. Click the card to expand the full text again.

- Some routes return only the headings of the reasoning, not the reasoning itself. The card then shows one thought per line, and its title is the last heading. Switching model or route may get you the full reasoning.

- Some routes only hand over the thinking once it's finished; while those think, the title stays Thinking….

- Several rounds in a row of pure thinking, with nothing else in between, merge into one card with the durations added up.

- Some models don't return their thinking at all, so no card appears; the reasoning depth you set still applies (see Models and credits).

- When a round ends with only thinking and no written answer: for work that didn't call for file changes (a question, an investigation), that thinking is shown as the answer; once files have been changed, the thinking card folds away, and it doesn't spend another round thinking just to write a wrap-up.

## #The line at the bottom: what it's doing right now

While a turn is running, a progress line is pinned to the bottom of the reply (just above the stats line). On its left, Mr. Day One's four colored dots move in a pattern that matches the work at hand (thinking, reading, searching, writing code, writing files, waiting for you); after them, a few words say what it's doing at this moment, and once the same thing has taken more than two seconds, the seconds follow.

- A tool is running: the step's action and target, such as "Read client.ts" or "Run npm test". Several of the same kind at once read Running 2 commands or "Read 3 files"; a mix reads 3 steps running.

- It's waiting for you (to approve, answer a question, or allow sending to a new address): Waiting for you, and the dots stop moving. A turn that's waiting on you is never shown as still running.

- It's thinking: the sentence from the thinking card's title; before there is one, Thinking, which turns into Still thinking, Thinking more, Thinking some more and Almost done thinking as it goes on (at 15, 30, 45 and 60 seconds).

- While the answer itself is coming in word by word, or a retry or context-compression line is showing, the line steps aside.

It disappears when the turn ends: it isn't saved with the conversation, and **Copy reply** never includes it.

## #Each tool step

Every tool call adds a line to the reply: a small arrow, then the action (Read, Edit, Run, Search, Web search…), the target (a file name, a command or a search query) and, on the far right, the result. Click the line and it opens into a card with the step's details; click again to fold it.

Both layouts show steps as these grey lines by default. Only in the Editor layout with **New look** turned off (**Settings → Appearance**) is each step a boxed card with a colored icon in front. The icons are colored by what the step touches: reading, writing files, running commands, network and outside services (including Git, GitHub, MCP and databases), thinking-type steps (reading a skill, asking you, sending out sub-agents, handing you a plan to approve), producing things (charts in a reply included), and deleting — each kind has its own color.

Above the lines for reading files, listing folders, searching, finding files, writing and editing files, and running commands there's often a sentence it addresses to you, saying what the step is for — "check how the login endpoint validates its input", say. It looks like the rest of the reply and appears before the line itself. A run of reads and searches shares the first sentence; the first step right after a paragraph it has just written gets no extra sentence; and if the step never runs (an error, or you stopped it), the sentence is taken away again.

**The result on the right**:

ActionOn the rightOpening it showsRead"86 lines · 2.3 KB"; for a partial read, the range too, e.g. "(1-200/860)"The file content, syntax-highlightedList「3 个文件夹 · 12 个文件」 ("3 folders · 12 files")The files and foldersSearch「5 处匹配」 ("5 matches") or 「无匹配」 ("no matches")Matching lines with contextWeb search「8 条结果」 ("8 results")What it foundWrite / Edit"+12 −3", with an **Undo** button once written. When it writes a new file, the line shows the file's icon and name before any content has arrivedThe change in red and greenRunA spinner while running, then "exit 0" (success) or an exit code such as "exit 1". A command moved to the background shows **Running in background** with a running clock, then something like **Finished in background · 1m 03s** or **Failed in background · exit 1**The command's outputBatch readReading 5 or more files at once becomes one line with progress like "3/8"One row per file
Success and failure are shown in different colors, and a failed step states why; one you stopped says 「已停止」 ("stopped").

A few things worth knowing:

- As steps pile up, everything except the newest 3 finished steps folds by itself; click to reopen. A chart, a plan waiting for approval and a test case replay never fold by themselves: what they show is the result.

- Click a file name to open that file (in the Agents layout it opens in the right-hand panel); hover it to see the full path.

- File changes are written straight to disk. A file you have open updates in place in the editor. If you're typing in that same file at the moment it writes, its write is rolled back instead of overwriting your text, and the line says 「⛔ 编辑器缓冲已变化」 ("editor buffer changed"). Its edits aren't highlighted in the editor — to see what changed, open the step's red-and-green view.

- Undo restores the file to how it was before that step; the line changes to Reverted.

- When it writes a web page (.html, .svg), the conversation shows just the write step, with no preview card for every save: a half-finished draft, or a page written only to take a screenshot or run a test, isn't something it's handing you. When the result is ready it hands it over (see When it hands you a finished file below). In the Editor layout with Live follow on, pages it writes also go into a preview tab without taking your cursor, and refresh as it keeps editing.

- A screenshot taken in a browser step shows up as a picture; only when there's no screenshot do you get the site's link card.

- When it hands you a finished file (a report, a page, a table — something to keep or pass on), a file card stays in the conversation and the first file is opened for you: a .md opens as a laid-out page, a .csv or .tsv as a table, and of a living document or deck and the Word or PowerPoint copy beside it, only one is opened. With several files it opens at most 4; for the rest, click Preview on the card. A report nobody asked for in a code repository goes into .mrdayone/outputs/, a folder git ignores, so it doesn't end up in your commits.

- The commands it runs are not in your terminal panel. One-off commands run separately in the background and their output lives in the Run step — open it to read it. On Windows a command may run through PowerShell; the step is still called Run. Only commands that keep running, such as dev servers, go into the terminal panel, in a new tab whose name starts with ▶, where you can watch the output and close it. In the Agents layout that terminal opens in the background; click the command on its step in the conversation to bring it up.

- Long commands move to the background. When a build, test run or download takes a while, or you send a new message in the middle, the command isn't cut off: it moves to the background and keeps going while the assistant gets on with other things. Open the step and a line above the output says why it's in the background. The stats line under the reply gains an item such as 1 running background task; click it to open the Tasks page, where each one's output is and where you can stop it. See The task center.

### #Special cards

These arrived in 0.14.11; opened, each one is the result itself:

ActionOn the rightWhat to knowPlan waiting for approval**Waiting for your approval…**, then **Approved**, **Changes requested** or **Rejected**Opened, it's the approval card: the plan's name, a summary, and **Reject**, **Revise…** and **Approve and start**. See [Ask, Agent and Plan](/en/docs/agent-modes)Visualize**Drawn**Opened, it's the picture itself — see [Charts and diagrams in a reply](/en/docs/watch-it-work#charts-and-diagrams-in-a-reply) belowBackground app**Done in the background**; for several steps in one go, e.g. **4 of 4 steps done in the background**; when it can't, **Can't do this in the background**It's working in an app in the background; the line says which app and what it did, and the screen edges don't glow red. See [Controlling your computer](/en/docs/computer-use)Test flowAfter a replay, **All passed** or **Failed**Opened, it summarizes the replay: how many cases passed and failed, how long each took and why the first failure failed, with **Open report** and **Show in folder** underneath. See [The browser](/en/docs/browser)

## #Several agents at once

When one reply sends out two or more sub-agents at the same time, the conversation shows a line such as **Running 3 agents** with the time. Under it is one line per agent saying what that agent is doing, followed by the step it's on right now (**Thinking** while it thinks, or a growing count such as **Generating · 1.2k chars** while it writes something long); click a line to follow its work. An agent that hasn't started yet holds a line saying **Waiting for an agent slot**. When they've all finished, the title becomes **Ran 3 agents**, and any that didn't make it are counted as "1 failed".

In the Agents layout (with **New look** on, the default): while they run, the title has Mr. Day One's four coloured dots in front and a sheen passes over the lines that are working. Clicking the title line folds or unfolds the lines under it, and it folds itself into one line when they've all finished. A line that didn't make it says **Failed** and why; tool uses, tokens and time show when you hover over a line. A sub-agent sent off to run in the background (the reply doesn't wait for it) is a small card in the conversation, and its result comes back on its own when it's done.

In the Editor layout (and with New look turned off), the title shows a count like "1/3", and clicking the title line opens the **Tasks** page: one table with each agent's status, model, tokens and time, and a way to stop the whole group. A single sub-agent is just its own line in the conversation.

## #The task plan card

When a job has several steps, it lists a **Task plan** card with progress such as "2/5 done" next to the title. Finished steps are ticked and struck through, the step in progress is darker, and with many steps only some are shown until you expand the full list.

- Each time it updates the plan, if the latest card isn't where the work is now, it draws a new card there with the list as it stands at that moment; the cards above stay where they are and no longer change. A plan that hasn't changed isn't drawn again.

- Click a step that hasn't been done yet to cancel it (the end of the row says "click to cancel ✕") and it skips that step; click a cancelled step to restore it ("click to restore ↩").

- While a plan is running, a drawer sticks out from the top edge of the message box: a progress ring, the task plan with the current step (its label reads 「任务计划」 in every interface language), a count such as 2/5 and an up arrow. Click it and the whole list opens upward, where you can cancel steps too; click again to fold it.

## #When it asks you something

When something has to be your call, a question card appears. It sits just above the message box rather than scrolling away with the conversation; in the conversation the step reads **Needs your input**.

- It can ask one to four questions, one per page; with several, the top left shows a page count such as "1/3", and the bottom has Back, Skip and Next, with Submit on the last one.

- On a question with one answer, clicking an option is the answer and moves to the next question (on the last one it submits); pressing 1, 2, 3… does the same as clicking. A question that allows several answers has check boxes on the right; tick them, then press Submit.

- The recommended option is marked Recommended. The last option, Other, has a box under it — typing there selects it.

- Skip submits what you've selected on that question, or records it as unanswered if you haven't picked anything. The × at the top right dismisses the whole card.

- Once you submit, a receipt stays in the conversation: one line for each question and one for its answer.

- For some dangerous actions it asks whether to go ahead or hold off.

- When it hits a captcha, a QR code or a face check it can't get past, or a step only you can do, it hands it to you with this card too instead of ending the turn. The card gets a line, I'll carry on by myself once you're done · watching…, naming where it's looking (the page, the app or the command the step happens in) and what it's waiting for (the QR prompt gone, the address moving on to the signed-in page, a switch turned on…). Do the step over there and it closes the card itself the moment it sees it done and carries on; you don't have to come back and answer, though you still can. If it can no longer read that page (you closed it), the line says so and the card waits for your answer. If you're typing on the card when it sees the step done, it leaves the card open until you send what you wrote.

- When you're comparing how things look (a few layouts, color schemes or ways to write something), a preview sits on the right, drawn the way each option really looks, and it switches as you point at options. On these questions a click only selects; press Submit once you've decided. Under the preview you can add a note ("this one, but call the heading Autumn arrivals"), which goes along with your choice; you can also send just the note without picking anything.

- If you step away: with Approve before changes off (the default), when it asks you something and you don't touch the keyboard or mouse for 5 minutes, it treats the question as unanswered and goes on with its own judgment. You can correct it any time when you're back, and it can ask again later. Anything you'd already picked still counts; if you've typed into Other or the note line, it keeps waiting for you. It doesn't do this with Approve before changes on, or in Plan, or when it has handed you a step to do yourself (a card with the watching line): you're busy in the browser or on your phone then, so no keyboard or mouse here is expected. There's no countdown on the card. To change how long it waits, put "askUserQuestionTimeout": "60s" in ~/.mrdayone/settings.json (or "5m", "10m"); "never" makes it wait until you're back.

## #Charts and diagrams in a reply

From 0.14.11, when you ask it to "draw a chart of…" or "compare…", or to explain how a flow or an architecture fits together, it can draw the picture right in its reply: a bar or line chart, a flowchart, a structure or architecture diagram, or a small tool you can click (with buttons and sliders). All three modes — Ask, Agent and Plan — can draw. The picture sits in a **Visualize** step whose line shows the picture's title, with **Drawn** on the right.

- It stays open. Other steps fold away once they are done; this one does not, because the picture is the answer. Click its line to fold it yourself.

- It follows your theme. It reads well in light and dark mode, and a picture that is already drawn switches with the theme.

- Its height follows the content. Before the picture appears it holds a space of about the expected size; once it is drawn it fits its real height, and a very tall picture scrolls inside its frame.

- Download and open. Under the picture are Download PNG, Download SVG and Open in browser; they wait until the picture has finished drawing. Downloading asks where to save and then says "Saved file name". A picture a chart library drew on a canvas has no SVG, so Download SVG is dimmed; click it and you're told "This graphic is drawn on a canvas, so there is no SVG. Download the PNG instead." Open in browser opens a page with just that picture in your browser.

- A clickable tool can speak for you. When you click a button inside it, it can send a message to the conversation, which lands just like one you typed (queued if a turn is running). A picture you haven't touched can't send anything by itself. A link inside a picture first asks Open link?, and opens only when you click Open.

- Forms. When it needs several things from you at once, it draws a form to fill in; press submit and your answers go into the conversation as your message. A form can take files (up to 4, 10 MB each): images are attached as they are, and other files (a contract, a spreadsheet, a PDF) are saved in this conversation's scratch folder, with the answer saying where so it can read them. If you'd rather not fill it in, press Skip in the form and it goes on with sensible defaults or asks you in plain words.

- It comes back. Pictures in a past conversation are drawn again after you quit and reopen the app; in a long conversation a picture starts drawing once you scroll to it.

The picture is drawn in a small frame walled off from the app: it cannot touch the app itself, your files or your sign-in, and it cannot send or fetch data over the network. Only drawing libraries and fonts may load, from a few public sites (cdnjs, esm.sh, jsDelivr, unpkg, Google Fonts). So without a connection, a picture that needs a library says inside its frame that a library failed to load and it needs an internet connection; when the picture's own script fails, the frame shows the error; and if the picture tries to open another page, it is stopped with "This graphic tried to open another page, so it was stopped."

## #The stats line under a reply

Under every reply is a line of small text such as "22s · 31.2k/1.4k · ¥0.046". Its three parts:

PartMeaning22sHow long the round took31.2k/1.4kTotal tokens read in and written out this round (the input figure includes the part served from cache). One reply can involve many model requests; this is their sum¥0.046The amount the service settled for this reply — shown in ¥ since 0.14.26, to three decimal places
With a model you connected yourself, the amount part reads 「中转」 (relay), 「自定价」 (your own price) or 「官方价」 (official price) plus an amount: what your relay charges by its own price list (or an estimate from the price you entered or the official price). Mr. Day One doesn't charge it; hover for the details.

While it runs, the line is live and may also show the round number, a retry count or that it's receiving (in Chinese: 「第 3 轮」, 「重试 #2」, 「接收中」). Numbers come only from what the service and the model actually report; when something isn't known yet you see "—", never 0. How the amount is worked out and how free models are charged: [Models and credits](/en/docs/models).

## #The context ring

The small ring next to the model name under the message box shows what percentage of the model's context window the current conversation fills. It changes color when it's about 20,000 tokens from automatic compression, and signals that the next step compresses once it reaches that line; when the line isn't known, it changes color above 65% and signals nearly full above 85%. At 100% it shows **Full** — older parts of the conversation get compressed first.

- Hover it for the context usage card: the percentage used and a reading such as "15K / 200K". While compression is still far off, a quiet line says at what size older messages will be compressed automatically; close to it, that line becomes a warning. Below that is Latest request: Input, Cache hits, Not cached, Output and Cache hit rate, exactly as the model provider reported them for that one request — they match that request's line in the provider's usage log.

- Click it for the context sources view, which charts how big each part of the latest request was.

Some routes report usage that's clearly inflated, so the ring checks it against what was actually sent: when the reported input is more than the request that went out could hold, the ring and the compression line go by the real size of the request, and the card says plainly what the upstream reported.

The window size depends on the model you picked; some models offer several windows, which you switch on the context row of the model card.

When it compresses automatically, the most recent stretch of the conversation is kept word for word and everything earlier becomes a summary; the next time, it updates that summary instead of starting over. The summary keeps the goal, where the work stands, key decisions and the files involved — and also the approaches already tried that didn't work and what ruled each one out — so after compression it picks up where it left off and knows which paths were already ruled out.

## #Follow along automatically

**Live follow**, in the **While it works** group under **Settings → Agent**, is on by default: in the Editor layout, as it reads and writes files or opens terminals, the editor follows so you see each step — without taking your cursor or focus, and without switching tabs while you're typing in the editor. Turn it off if you'd rather control the view yourself. In the Agents layout the switch has no effect: the right-hand panel only shows what you open yourself.

[Stop, steer and recover What to do when it goes off course](/en/docs/stop-steer-recover)[Approvals and permissions Have it ask before acting](/en/docs/approvals)[Models and credits How each request is billed](/en/docs/models)[The task center Everything that's running right now](/en/docs/task-center)

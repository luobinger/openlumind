# Ask, Agent and Plan
What each of the three modes at the bottom left of the message box can and can't do, and when to use which; when Plan just answers and when it writes a plan, and how you approve that plan in the conversation and hand it to Agent.

On this page - What each mode can do
- Which one to use
- Switch modes
- Switch by saying so
- Plan's plan file and the plan tab
- Approve the plan in the conversation
- Other ways to release a plan
- Agent sometimes asks whether to plan first
- Related rows in the Agent settings
The leftmost button under the message box picks the mode (its tooltip reads "Switch AI mode"). The menu lists three, in this order: **Ask**, **Agent** and **Plan**. All three use the same model; what differs isn't how clever it is but **how far it's allowed to act**. After this page you'll pick the right mode for the job, and know how to approve a plan from Plan right in the conversation and hand it to Agent.

The demo below draws an earlier version of the interface: Ask was still called Chat and came after Agent, and the cards don't look quite the same as today. Use it to see how the modes differ — whether it may edit files and run commands, and how a plan is handed to Agent.

![](/images/logo-64.webp)Qiming Make formatDate take… invoice-web×+YouMake formatDate take a time zone, defaulting to Shanghai time claude-opus-5 已思考 · 1.4s   Readdate.ts 10 lines  SearchformatDate(4 hits  Editdate.ts +2-1Undo1-export function formatDate(d: Date) {1+export function formatDate(d: Date, timeZone = "Asia/Shanghai") {2  return new Intl.DateTimeFormat("zh-CN", {3    dateStyle: "medium",4+    timeZone,  Createdate.test.ts+18  Runnpm test -- date2.0sexit 0      Agent  claude-opus-5  9 ⌘↩   Agent Chat PlanReads code, edits files and runs commands until the result is verified. Whether it asks before changing anything is the “Approve before changes” setting.Illustration

## #What each mode can do

AgentPlanAskSee the file you have open and the text you've selectedYesYesYesLook around the project: read files, search codeYesYesYes (with a folder open)Search the web and read pagesYesYesYesDraw charts and diagrams in its replyYesYesYesCreate, edit and delete filesYesOnly its own plan fileNoRun commands, install dependencies, run testsYesNoNoUse the MCP servers you've connectedYesRead-only tools onlyRead-only tools only
"Read-only tools" means the ones a server itself marks as read-only, plus the few in the built-in servers that have been checked to be read-only; Plan and Ask block the rest.

**Agent** is the default: it reads the code, edits files, runs commands, looks at the results and edits again until the job is done. For a big job it can send out sub-agents to investigate or make changes in parallel. Whether it asks you before editing files and running commands depends on the **Approve before changes** setting (off by default; see [Approvals and permissions](/en/docs/approvals)).

When a turn that did real work wraps up in Agent mode, it runs one quick check with the same model: if its last words announced a next step — "next I'll run the tests" — without actually doing it, it's sent back to carry on; if the work really is done, it finishes as usual. So a working turn ends with one extra short model call and a few more seconds; if the check can't reach an answer (it times out or fails), the turn simply finishes.

**Plan** investigates without acting. First it works out what you're asking for:

- A question, an assessment or some research (nothing to change): it still digs into the project and looks things up, then answers right in its reply. No plan file is written, and no run button is left at the end of the reply.

- A change, a feature or a fix: once it has investigated, it writes the whole plan into this conversation's plan file — the conclusion and recommended approach first, then the goals and constraints, the files and modules to touch, the steps and the risks, and last a separate "verification" section: how to actually run the finished work and go through it the way you would use it. Then it puts an approval card in the conversation for you to decide on (see below). The reply itself is a few lines: which approach it recommends and the key trade-off. For a decision that would change the whole plan, it asks you first with a question card, then settles the plan.

While investigating it can send out several sub-agents to read code and look things up side by side. Sub-agents sent from Plan are read-only — they can't even write the plan file — and their reports are only material for the plan.

Apart from that one file, Plan can't change anything: editing other files, deleting files, running commands, committing, creating branches, opening a pull request on GitHub, or sending out sub-agents that write files are all blocked, and the card says so. The card text is in Chinese even in the English interface: 「⛔ Plan 模式下禁止……」 ("not allowed in Plan mode").

**Ask** looks but doesn't touch: it answers like an experienced colleague, doesn't edit files or run commands, and never pretends it did. With a folder open it can read files and search code, so its answers about your project come from the real code; it can read your installed skills, and use the read-only tools of connected MCP servers. Stable questions — a concept, a code example — it usually answers directly; things that change, such as weather, prices, news or the latest version of something, it looks up first. When you want code changed, it says what to change and where, then shows a **Hand this to Agent to change?** card: **Switch to Agent and do it** moves this conversation to Agent with that change as the next message; **Not now** changes nothing. (The **Chat** side has no Agent: it makes files in the conversation's own folder, and for changes to a project you start a session on the **Code** side.) If it tries something with side effects (a commit, say), the card reads 「⛔ Ask 模式下禁止……」 ("not allowed in Ask mode").

## #Which one to use

You want toUseGet something done: fix a bug, add a feature, make the tests passAgentSee how it would approach a large change that touches many files firstPlanFind your way around an unfamiliar project, with a guarantee it won't change anythingPlanAsk about a concept, discuss an approach, have some code explainedAsk

## #Switch modes
- Click the mode button at the far left under the message boxIt shows the current mode; the menu has only Ask, Agent and Plan.
- Pick oneIt applies to the conversation you're in. Each conversation remembers its own mode.
If you switch while it's running, you're told that the current turn finishes in the old mode and the change applies from your next message — a turn never changes mode halfway through.

When the mode changes between two turns, the new turn starts by telling it which mode it's now in and what it has to work with; what it did earlier in the conversation no longer sets the rules:

- Switched to Ask: it knows it has no tools for writing files or running commands this turn — not even for Plan's plan file — and that answers and conclusions go straight into the reply. If you want the plan updated it asks you to switch back to Plan; for code changes it shows the Hand this to Agent to change? card.

- From Plan to Agent: it knows it can now edit files and run commands, and where this conversation's plan file is. Say "go ahead with the plan" and it reads the plan before it starts.

### #Switch by saying so

You can also just say it in the message box; the switch happens the moment you press Enter:

- In Agent, saying "plan it first", "show me a plan" or "don't change anything yet" switches to Plan with "Switched to Plan mode: a plan comes first, and nothing changes until you approve it", and that message is handled in Plan.

- When "don't change anything yet" comes together with wanting to talk it over — "don't change anything yet, let's discuss: what do you think?" — the mode doesn't switch: it stays in Agent and talks it through with you, and the following messages aren't stuck in read-only mode. Without Plan's read-only lock, it simply holds off as you asked. A message that also asks for a plan outright ("don't change anything yet, make a plan and let's discuss it") still switches to Plan.

- In Plan, saying "just do it", "skip the plan" or "go ahead and fix it" switches to Agent with "Switched to Agent mode: you said to go ahead, so this message makes the change".

Only plain statements like these count. A request that uses "plan" as the name of a feature ("make a plan page") or a question about plans stays in the current mode, and so does a long message of more than 400 characters. Ask is a read-only mode you chose on purpose, so a sentence never switches you out of it.

## #Plan's plan file and the plan tab

Each conversation has its own plan file, kept in your home folder under `~/.mrdayone/plans/` — never inside your project — and Plan can write it even with no folder open.

While Plan writes it, the card in the conversation shrinks to one line, **Writing the plan · follow along in the plan tab**, and the plan streams into a plan tab in the editor named after the plan's title. When it's done, that line reads **Wrote the plan**, with a small card under it showing the plan's name and **Open plan**; the change isn't laid out in the conversation a second time. When Plan revises the plan in the same conversation, the tab updates. In the Agents layout the plan tab doesn't pop up by itself: click **Open plan** to open it in the right-hand panel.

- Back in Plan later in the same conversation, it reads the plan it wrote last time first: the same job gets that plan revised, a different job gets it rewritten from scratch.

- Writing the plan file never asks for approval, even with Approve before changes on.

- If the plan file can't be written, Plan puts the whole plan in its reply instead, and the plan tab takes it from there.

## #Approve the plan in the conversation

Once the plan is written, a **Plan waiting for approval** card appears in the conversation. It opens by itself, and inside is the approval card (approval cards arrived in 0.14.11):

- At the top it says Proposed plan with the plan's name, and Open plan on the right brings the plan tab into view.

- Below that there may be a sentence or two of summary (the recommended approach and the key trade-off). The whole plan isn't on the card; it's in the plan tab. In the Editor layout the plan tab opens along with the card; in the Agents layout click Open plan to open it in the right-hand panel.

- At the bottom are three buttons:

ButtonWhat happensApprove and startThis turn ends here. Once the stats line under the reply has settled, the conversation switches to Agent by itself, a message 「按方案执行」 ("carry out the plan") appears in the conversation, and it reads the plan file and works through it step by step. The plan's verification section goes with it, and it's told to actually run the finished work that way rather than leaving the checking to you. The card says **Approved — switching to Agent to carry it out**Revise…Opens a box (**What should change? (optional)**). Write what should change, then click **Send changes** or press ⌘Ctrl↩Enter. The card says **Changes sent back**; in the same turn it revises the plan file along those lines and shows you a new approval card. You can leave the box empty, and it asks you what to change first. **Back** returns to the three buttonsRejectThis turn ends here and nothing is carried out; it waits for your next message. The card says **Rejected**
The card's row shows where things stand: **Waiting for your approval…** while it waits, then **Approved**, **Changes requested** or **Rejected**.

- If you press stop while it's waiting, the card says Stopped before approval and the row says Stopped; the plan is still in the plan file.

- Runs with nobody present, such as scheduled tasks, don't show the approval card — the card's row says Nobody to approve — and the plan stays in the plan file until you're back to release it.

- The card has nothing to do with Approve before changes: it appears with that setting off too.

## #Other ways to release a plan

Besides the approval card there are three ways to let it start working. They all do the same thing: switch this conversation back to Agent and start carrying out the plan. When there's a plan file, both buttons hand that file to Agent by name.

- Click the button at the end of the reply. It sits inside the conversation, so its label is in Chinese: 「用 Agent 执行此方案」 ("carry out this plan with Agent"). It appears only when the turn wrote a plan that wasn't approved or rejected on the card — for example, the plan was written but no card came up, you pressed stop while the card was waiting, or a scheduled task wrote the plan. A turn that only answered a question doesn't get it.

- Click Run This Plan at the bottom of the plan tab, or Not Now to close the tab.

- Just reply in the message box with a go-ahead: "go ahead", "do it", "proceed", "sounds good", "ok"… (Chinese such as 「执行」 works too). You'll see "Switched to Agent mode; carrying out the plan". Anything with a question mark, anything that says wait or not yet, and anything that changes the plan ("make step 3…") doesn't count — those are treated as discussion, and it keeps revising the plan.

Once it starts, the button and markers are removed, so a plan that has already been carried out doesn't keep offering to run.

## #Agent sometimes asks whether to plan first

In Agent mode, if it decides the job is better worked out and shown to you as a plan before it changes anything, it first puts up a question card: **Switch to Plan mode and work out the approach before changing anything?**, with two options:

- Plan first: this turn switches to Plan on the spot, the mode button changes with it, and the tools that change things are taken away for the rest of the turn. It writes the plan file the Plan way and then shows the approval card; nothing changes until you approve.

- Start now: no plan; it carries on in Agent. It won't ask again in the same turn.

If you close the card without choosing, it stops and waits for you to say what to do; if you type something under Other on the card, it carries on in Agent and follows what you wrote.

Runs with nobody present, such as scheduled tasks, never show this card — there'd be no one to choose — and finish the job in Agent.

## #Related rows in the Agent settings

Under **Settings → Agent**, the **While it works** group has two more rows besides Approve before changes that shape how it works in a conversation:

- New tasks: whether to move a new job that has nothing to do with this conversation into a new session. The default, Ask each time, shows a card so you choose a new session or doing it here; you can change it to Always in this conversation or Always in a new session. See Multiple sessions.

- Initiative: how much it takes on beyond what you literally asked. Medium (default) does what you asked and mentions anything else it notices; High: finish the loose ends also fixes failing tests, the same bug elsewhere and the adjacent problem the task exposed, and doesn't stop to ask about anything that can be undone. Anything that would change what you asked for is still left to you.

Both take effect from your next message.

[Approvals and permissions Whether Agent asks before it acts](/en/docs/approvals)[Watching it work The task plan card and every tool card](/en/docs/watch-it-work)[Stop, steer and recover Changing direction halfway through](/en/docs/stop-steer-recover)[Talking to the assistant Conversations, history and the buttons under each reply](/en/docs/assistant)

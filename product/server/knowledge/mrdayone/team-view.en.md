# Agent team
Agent team — Dayo acts as producer, hands pieces of writing work to team members who write them side by side, and checks the whole thing at the end; the Team tab shows who is doing what, on which model, and what they told each other. How to turn it on, what you see, what it costs, and how to add a team member of your own.

On this page - Turn on Agent team
- Watch the team
- Add a team member of your own
A big job can often be split into pieces worked on at the same time — frontend, backend, tests. With **Agent team** on, the main agent (Dayo) acts as producer. Questions, investigating, reading code and single small edits it still does itself; when what needs writing splits into several pieces that each take a number of steps, it hands those pieces to team members (subagents) who write them side by side, with the tests as one more piece sent out at the same time. When everything is back, Dayo runs the whole thing once itself to check it, and sends problems back to whoever wrote that part. Small jobs that take a step or two aren't split up, which is faster and cheaper. After this page you'll know how to turn it on, where to watch the team, and what it costs.

## #Turn on Agent team

Settings → **General** → **Team** → **Agent team** (just above Restore defaults). It's off by default, and turning it on or off takes effect right away, without a restart.

- It works in Agent and Plan modes; Ask mode doesn't hand out work. In Plan mode the team members it sends out are read-only.

- Once on, it applies to every session — you don't have to ask each time.

- Team members use the model you've set for their role (see "Add a team member of your own" below); otherwise they use the same model as Dayo.

- By default a team member starts with the whole conversation so far (unless you've set a model for its role), along with this turn's project context and the files you pointed to with @, so Dayo doesn't have to write a long brief. A member called back to carry on is the same one as before, with the same tools and settings.

- Research, design research and project-knowledge write-ups that come with a written brief go to a fresh researcher who starts from scratch, without the conversation.

## #Watch the team

With it on, the top of each session (next to the terminal and folder buttons) gets a **Team** button, showing the avatars of members who are working. Click it to open the session's **Team** tab — in the right-hand panel in the Agents layout, in the editor area in the Editor layout. The tab isn't reopened after you restart the app.

From top to bottom, the tab shows (click a member's badge or an entry in the team chat to jump to the matching row in the conversation):

- The producer: Dayo, "Producer · main agent" and its model, its state (Working or Waiting for you), and "Boss: you" on the right.

- Team members: each with a pixel avatar, a name, the role it was given when the work was handed out · model · whether it Edits files or is Read-only, and the step it's on. When one finishes, it shows how many tools it used, the tokens and the time taken. A member called back to fix its work is marked Back to continue. Before anyone has been sent out it reads "No one has been dispatched in this conversation yet."

- Team chat: what actually happened, in order — work handed out, messages between members, assigned tasks and handed-in reports (Handed in a report, Didn't finish, Was stopped, Continues, Assigned a task). Click an entry to jump to that member's row in the conversation.

Each new request you send starts a **New job**; earlier ones fold under **Earlier jobs**. In the conversation itself, each subagent row also shows as its team member: avatar · role · model.

The built-in roles are Architect, Product engineer, Frontend engineer, Backend engineer, Database engineer, Security engineer, Test engineer, DevOps engineer, UI/UX designer, Technical writer, Research analyst, Reviewer and Debugger.

## #Add a team member of your own

This works with Agent team on or off: put a `.md` file in `~/.mrdayone/agents/` in your home folder and you have one more team member to hand work to. Delete the file and it's gone — no restart needed.

MARKDOWN Copy
```
---
name: api-reviewer
description: After an HTTP endpoint changes, check its compatibility and error handling
tools: read_file, search
model: the model you want it to use
maxTurns: 20
---

You are the team's API reviewer. Look only at the endpoints changed this turn…
```

- description is required: the main agent uses it to decide when to send this member out, so without it the member is never used. The body is its job description and can't be empty either.

- tools limits which tools it may use, model picks its model (leave it out to follow the main conversation), and maxTurns caps how many rounds it may take, kept between 5 and 60.

- A file can be at most 64 KB; put long reference material in a skill instead.

- Only this folder in your home folder counts. A project's .mrdayone/agents/ is ignored — it arrives with whatever repository you clone, and instructions someone else wrote shouldn't go straight into your agent.

- Files in this folder open in the editor and save like any other file; under Settings › Plugins › Custom configuration you can switch them off one by one (the files aren't touched).

- You can also just tell the AI "Add an engineer that…": it shows you a card in the conversation first and adds it only if you allow it — see Hooks and your own config.

[Multiple sessions When you want separate sessions rather than one session splitting the work](/en/docs/sessions)[Ask, Agent and Plan Which modes Agent team works in](/en/docs/agent-modes)[Appearance, Dayo and game mode The helpers in Dayo's workshop are your team members](/en/docs/appearance)

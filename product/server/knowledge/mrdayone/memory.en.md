# Memory
How the assistant remembers you and your projects across conversations — two memory folders, the index it loads when a conversation starts, the few memories it picks for each message, the save that runs in the background after replies, and where to view and edit them — plus User Rules and User Habits, project instruction files, and Model Records imported from Claude Code, Codex, Cursor and Devin.

On this page - Where a piece of information belongs
- How memories get used
- How it remembers
- It writes memories itself during a conversation
- Saving in the background
- Habits learned from how you work
- Viewing and editing memories
- Fixing something it got wrong
- User Rules and User Habits
- Project instruction files
- Bringing in records from other AI tools (Model Records)
- Continue a conversation
Every new conversation starts from zero for the model. Memory is how the assistant carries over who you are, what this project is doing and what you've corrected it on. After this page you'll know where it keeps memories, when it uses them, how to see and fix what it got wrong — and which things you should write down yourself as rules or project instructions instead of waiting for it to remember.

## #Where a piece of information belongs

Put it inApplies toWhen it reaches the modelGood forMemory · **About you**Every project, and conversations with no project openOne index line when a conversation starts; the full text only when it matters for your messageWho you are, what you do, how you want it to work everywhereMemory · **This project**This projectSame as aboveOngoing work and why, decisions made, where outside information livesUser RulesEvery projectEvery turnHard limits: never commit to main, always use pnpmUser HabitsEvery projectEvery turnYour usual way of doing things, which it may skip for a good reasonProject instruction files (`AGENTS.md`, `CLAUDE.md`, …)This projectEvery turn; ones in subfolders when it touches that folderTeam conventions that travel with the repositoryModel RecordsThis projectWhen it decides to lookWork you did on this project in other AI tools
Memories are mostly written by the assistant itself, though you can ask it to remember something in a conversation. User Rules, User Habits and project instruction files are only ever written by you. If something you say **this turn** contradicts what's on record, this turn wins.

## #How memories get used

Each memory is a short text file — one fact per file — on your own computer, in one of two folders:

- About you: ~/.mrdayone/memory/, used in every project and every conversation.

- This project: one folder per project under ~/.mrdayone/projects/. Several git worktrees of the same repository share one.

Each folder also holds an index with one line per memory. They come into play in two steps:

- The index, when a conversation startsBoth indexes go into the start of the conversation (About you first), so it knows what's on record. Each index is loaded up to 200 lines or 25,000 characters, whichever comes first; anything past that it doesn't see. If an index changes during a conversation (a memory added, changed or deleted), the new one is used from your next message.
- A few memories, for each messageEach time you send a message, it picks the memories from both folders that clearly matter for that message, at most 5, and attaches their full text to this turn. It looks two ways at once: a search by wording, ready before the model starts answering (it waits up to 2 seconds for it), so even a question answered in a single step gets its memories; and a pick by meaning made by a model, attached before the next step. When unsure it leaves a memory out, and it never attaches the same one twice in a conversation. Only the first 200 lines, at most 4 KB, of each is attached, and once a conversation has had about 60,000 characters of memories attached, it stops adding more. One-word messages like "ok" or "continue" are skipped; any message in Chinese, Japanese or Korean counts.

- The pick by meaning uses the model you selected for this turn — one extra model call per message. If there are no memories it could pick, the call isn't made.

- If a memory already attached in this conversation changes afterwards (you edited it in Settings, the background save changed it, or another conversation did), your next message attaches the new version, saying it replaces the earlier one and whether it was changed in this conversation or elsewhere; a deleted one is noted as deleted. This happens even when your message is just "ok" or "continue", so the old version doesn't linger and get followed.

- An About you memory saved while you were working in another project is picked only when it really fits the message, and it's attached with a note that it was saved in another project, so the model can tell it's from elsewhere and doesn't treat it as a fact about the project in front of it.

- A memory more than a day old is attached with how many days ago it was written and a reminder that it describes things as they were then, so it should check the current code and files before relying on it.

- Memory exists only in the desktop app.

## #How it remembers

### #It writes memories itself during a conversation

In Agent mode it writes memories straight into the two folders with its file-writing tool. Writing to these folders never asks for your approval.

- Say "remember …" and it saves right away; say "forget …" and it finds the memory and deletes it.

- It also watches for things on its own: who you are, when you correct how it works, when you confirm an unusual approach, preferences you state. It keeps both corrections and confirmations, with why and when they apply.

- Things about you, and requests you'd want followed in every project, go to About you. Things about this project, this task or this one time go to the project folder — or nowhere.

- Its instructions tell it not to save what reading the code or the git history would tell it, what the project instruction files already say, or what only matters to the current conversation.

Each memory has a kind, which Settings shows: About you, How to work, Project, References.

### #Saving in the background

After each reply, one short call checks whether that turn holds something to save right away: something you asked it to remember or forget, a correction you made, or a sign that a memory attached in this conversation is wrong or out of date. If so, it's saved in the background then and there. Anything else worth keeping long-term — preferences, project conventions — is still looked at every 5 turns, or once the conversation has been quiet for two minutes. A line appears in the conversation listing what it saved.

- Before saving, it first checks whether those turns hold anything a later conversation about something else would still need, or a memory that should be fixed. The work itself — questions, analyses, comparisons, code — isn't saved; turns with nothing to keep stay in line and are looked at again with the next few.

- When the conversation shows an attached memory is wrong (you said otherwise, or it checked and found it no longer holds), that memory is corrected or deleted; if it isn't clear what's right instead, only the wrong part is removed. A single failed call doesn't count as showing that.

- An answer you simply didn't reply to doesn't count as you approving that way of doing things.

- Project matters (what's being worked on, where it stands, where outside material lives) go into this project's memory, not About you; with no project open (on the Agents layout's Chat side, say), they aren't saved at all. A new About you memory records which project it was saved in.

- Turns with nothing you actually wrote (just "continue", say) are skipped — unless memories were attached in this conversation, in which case it still checks whether one of them turned out wrong. If it already wrote memories itself, it doesn't save them again.

- A turn you stopped is held back and looked at together with the next turn of that conversation, so an approach you stopped isn't recorded as one you approved.

- It uses the model you selected for that turn: the check is one short call after the reply, and saving takes one more only when there's something to keep.

- In Ask mode it can't write files, so this is what saves what you ask it to remember — right after that reply.

**On/off:** Settings → Personalization → **Remember after each conversation**, on by default. With it off, nothing is saved automatically after turns; in Agent mode it still writes memories itself. You can also turn it off by putting `"autoMemoryExtraction": false` in `~/.mrdayone/settings.json`; the switch in Settings then shows as off and can't be flipped.

### #Habits learned from how you work

Habits that adaptive learning picks up from how you use the app (keep answers short, say) are also written as memories about you, used in every conversation. When it learns one, a notice pops up; press **Undo** there and it stops applying it. To clear them all, press **Forget learned habits** at the bottom of Settings → **Personalization**.

It only learns what the evidence supports. If you stop it a few times in Agent mode while it's still researching and hasn't changed a file, what it learns is **Stop researching once there is enough** — not "ask less and just get on with it". "Don't ask, just do it" is learned only when you've said so yourself.

## #Viewing and editing memories
- Open memory in SettingsFor this project: type /memory in the message box, or search the command palette (⇧Shift⌘CtrlP) for Manage project memory. That opens Settings → Personalization, whose first section is Memory: the Remember after each conversation switch at the top, then each thing remembered for this project.
- Find the memoryEach memory shows its first paragraph, with its kind and when it was saved underneath, newest first.
- Edit, deleteHover a memory and Edit and Delete appear on the right; double-clicking the text also edits it. You edit the full text: ↩Enter saves, ⇧Shift↩Enter adds a line break, Esc cancels. To have it remember something new, just ask in a conversation.

- The Personalization page was trimmed in 0.14.27: memory is just the lists, and every item can still be edited and deleted; the section below it about what you've built together (challenge mode included) is gone; what it remembers and the habits it learned from how you work are all still there. Memories about you used to be listed on the Personal Assistant page; since that page went away they aren't listed in Settings, and they're still used in every conversation.

- Every change takes effect immediately; there's no Save button. After a delete or an add, a notice with Undo appears at the bottom for 7 seconds, and the countdown pauses while your pointer is on it.

- If you had Personal Assistant turned on, what you wrote or edited in its Memory.md and what it had worked out about you became memories about you the first time you opened the new version (see Personal Assistant); they're used in every conversation.

- Memories about you aren't listed in Settings: to change one, say so in a conversation ("forget …", "not X — Y"), or open ~/.mrdayone/memory/ and edit the file.

### #Fixing something it got wrong

- For this project, edit or delete it in Settings; if you delete the wrong one, press Undo. For memories about you, use one of the two ways below.

- Tell it "forget …" or "not X — Y". A correction you state outright in a conversation ("not X, it's Y", "not X, use Y") is also kept for that conversation and reminds it every turn afterwards that the new version wins; its row in /sessions then shows a count of corrections. A question such as "is it X or Y?" isn't a correction and won't be recorded as "X is out".

- Memories are plain text files, so you can also edit them in the folder. If you delete a file there, delete the index line pointing to it too; deleting in Settings updates the index for you.

## #User Rules and User Habits

These aren't remembered by the assistant — they're standing instructions you write, sent to the model every turn.

- Open themSettings → Personalization → Your rules has two boxes, Hard rules and Usual habits. Or click ⋮ at the top right of the assistant panel → User Rules or User Habits to open the file in the editor.
- Write and saveIn Settings, click outside the box to save; it says "Saved — takes effect from the next message." In the editor, save with ⌘CtrlS. No restart needed.

- The difference is weight: breaking a rule counts as a mistake and rules take priority over project conventions; a habit is followed by default, and it may deviate when there's a real reason but has to say so.

- Both apply in every conversation, whatever project you're in.

- They go out in full every turn, so they use context and tokens every turn — keep them short.

- The files are ~/.mrdayone/rules.md and ~/.mrdayone/habits.md, in your home folder, so updates and reinstalls don't touch them.

## #Project instruction files

When the project has these files, it reads them in as project conventions every turn, without being asked:

- AGENTS.md, CLAUDE.md, .cursorrules and .github/copilot-instructions.md at the project root, read in full, not cut short. When there's too much project background to fit, what gets trimmed is reference material such as the folder tree and the start of key files; the instruction files stay whole.

- AGENTS.md and CLAUDE.md in subfolders: up to 6 within two levels down are read when the conversation starts; deeper or further ones are attached in full when it reads or edits a file in that folder. Ones inside dependency folders, build output and folders starting with . don't count. When two disagree, the one closer to the file being changed wins.

- Other AI coding tools' rule files: Claude Code's CLAUDE.local.md; Cursor's .cursor/rules/; Devin's (formerly Windsurf) .devin/rules/, .windsurf/rules/, .windsurfrules, global_rules.md and AGENTS.local.md; GitHub Copilot's .github/instructions/; Gemini CLI's GEMINI.md; Cline's .clinerules; Roo Code's .roorules and .roo/rules/; Kiro's .kiro/steering/; Trae's .trae/rules/; Junie's .junie/guidelines.md.

Those other tools' rules are read two ways. Rules that always apply are read in full, after `AGENTS.md` and `CLAUDE.md`. Cursor, Devin, Copilot and Kiro rules can also be marked to apply only to certain files, to apply when their description fits, or to be pulled in by hand — those get one line each (which files, a one-line description, the path), and it reads the rule itself before touching a matching file. A very long file is only read up to a point.

These files travel with the repository, so they suit conventions the whole team shares. Preferences that are only yours belong in User Rules or User Habits.

## #Bringing in records from other AI tools (Model Records)

If you've worked on this project in Claude Code, Codex, Cursor or Devin, you can bring those conversations and memories over: the assistant here can then look up what was done and why, and pick up any of those conversations where it left off. This has been available since 0.14.11.

- Open Model RecordsClick ⋮ at the top right of the assistant panel → Model Records. The project's folder has to be open, and only the desktop app can read other tools' records on this computer.
- See what it foundIt looks for records that Claude Code, Codex, Cursor and Devin left on this computer for this project, one section per tool: how many conversations and memories, one row per conversation, with new or updated ones marked. Tools with no records for this project are folded into one line at the end.
- Click Import allWhen it's done it reads "All imported. While this project is open, new conversations from the other tools are picked up every half hour." To search again, click Check again.

- What's imported is a copy, kept in your home folder under ~/.mrdayone/records/ — not in the project, so it never gets committed. The original records aren't changed at all.

- Imported memories are merged into this project's memory folder: they're in the index when a conversation starts, they can be picked for a message, and you can see and delete them under Settings → Personalization. Deleted ones aren't put back.

- Imported conversations: when a conversation starts it gets a short list — which tool, when, and what you asked in each, in order — and looks up details in the records when it needs them. So when you ask "how did we change this in Cursor?" or "why was this decided?", it has somewhere to look. Projects with nothing imported get neither the list nor the lookup tool, so they cost nothing.

- When this project has imported records, Model Records in the ⋮ menu is highlighted.

- With more than 10 conversations, Filter by title appears at the top. Each tool lists 6 at first; Show all N shows the rest.

- Records it can't read (such as Devin's encrypted conversations and memories) aren't listed.

- Rule files in the project, lower in the window, lists the files from the previous section with "No import needed — already in effect".

### #Continue a conversation

Each conversation has **Continue here** on the right. It opens a new conversation tab with that conversation brought in, and you just keep typing. If that conversation hasn't been imported yet, it's imported first. Imported conversations also have **View**, which opens a text version in the editor.

 [Talking to the assistant Where the ⋮ menu is](/en/docs/assistant)[Skills and slash commands A longer way of working than a memory — write it as a skill](/en/docs/skills)[Models and credits How the always-sent parts are billed](/en/docs/models)[Settings Personalization, Agent and the rest](/en/docs/settings)

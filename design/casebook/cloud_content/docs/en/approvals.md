# Approvals and permissions
What Approve before changes does on and off, how much each button on the approval sheet lets through, which actions ask, which never do and which ask even with the setting off, how per-app permission works and how to revoke it, Initiative and a session's own permission level, and how to write "never", "always ask" and "just do it" into a rules file ahead of time.

On this page - Turn on Approve before changes
- What asks when it's on
- What asks even when it's off
- Optional: check risky steps in auto mode
- Git: when it asks you
- The card in the conversation
- After a push
- The three buttons on the sheet
- A level for one session only
- Initiative: how much it does beyond what you asked
- Operating an app in the background: asked once per app
- Revoke "Always allow"
- Replaying a test case: every step is still approved
- High-risk actions ask every time
- Outside the open folders
- Configuration that comes with a repository: approve it once
- Write the rules down ahead of time
- Reading a blocked card
- With nobody at the computer
By default Mr. Day One gets the job done on its own without stopping to ask. If you want it to check with you before it acts, turn on **Approve before changes**. After this page you'll know the difference between that setting on and off, how much each button on the approval sheet lets through, which few things ask whatever the setting says, and how to use a rules file to say up front what it may never do.

![](/images/logo-64.webp)Qiming The tests are failing… invoice-web×+YouThe tests are failing, fix them claude-opus-5 已思考 · 1.3s  1.0s —/—$— Agent  claude-opus-5  5 ⌘↩
## Run command?

```
$ npm test
```
DenyAlways allow for this sessionAllowApprove before changesOnOffStart overYour turn: press a button on the sheet.Illustration

## #Turn on Approve before changes
- Open SettingsPress ⌘Ctrl,, or click your avatar at the top right of the title bar → Settings (in the Agents layout, the gear at the bottom of the left column).
- Go to Agent, While it worksIn the AI group of the left column click Agent. The first row under While it works is Approve before changes, which is off by default.
- Switch it onYou'll see "Enabled: approve before changes". It takes effect immediately — no restart.

- The setting applies to every conversation and every project, and is stored on this computer only.

- A round that's already running finishes with the setting it started with; a change takes effect from your next message.

## #What asks when it's on

Asks you firstIncludesChanging filesWriting, editing, deleting, moving / renaming, copying, creating folders, formattingRunning commandsThe sheet shows the full commandGit and GitHubClone, commit, push, pull, stash, creating a branch; opening a pull request on GitHub or commenting there with your accountNetwork requestsPOST, PUT, DELETE and other requests that change things; GET doesn't askDatabasesStatements that may change data; SELECT doesn't askBrowser and computerClicking, typing, uploading and signing in on web pages for you (see [Login autofill](/en/docs/site-login)); working other apps with your mouse and keyboard (asked once per app); operating an app in the background (asked once per app — see below); installing, tapping and typing on a phone or emulator (asked once per device)Test casesSaving, replaying and deleting test cases, updating a test case's baseline (see below)MCPTools of MCP servers that came with the repository (servers you added yourself don't ask by default — see below)OtherDownloading files, generating images or whole project scaffolds, creating projects, saving skills, changing the MCP configuration, scheduling tasks
**Never asks**: reading files, listing folders, searching code, web search, reading web pages, checking Git status and history, diagnostics, screenshots, drawing a chart in a reply, listing and viewing test cases, and read-only commands — `ls`, `cat`, `grep`, `git status`, `git diff`, `git log`, version checks and the like. Writing to the project's memory folder doesn't ask either (see [Memory](/en/docs/memory)). Capturing one app's window in the background is the exception: that counts as touching the app, and the first time asks.

With the setting on, it also asks about these (with it off, they don't ask and simply go ahead):

- Sending to an address you haven't approved: when a command or request would send project files or keys to an unfamiliar address, a card appears above that step — Allow the AI to send X to address? — with Allow once, Always allow and Deny. See Privacy and security.

- Using a key it read somewhere else: the first time a key read from a file or command output is used anywhere else, or whenever any key would be handed to something outside such as the browser or MCP, a card asks Allow AI to use X in this step?, with Allow once, Allow for this chat and Deny. See Secret vault and company data protection.

- Writing to a few places outside the open folders: hidden folders or Library in your home folder (where settings and keys live), a big folder directly under your home folder such as Desktop or Downloads, or a folder directly under a drive such as E:\work — it first asks Allow writing outside the open folders? See "Outside the open folders" below.

The first two are cards in the conversation rather than pop-ups. One conversation shows one card at a time: when several steps need asking at once they queue up, and a step already covered by **Always allow** or **Allow for this chat** on an earlier card isn't asked again. Keys only count while the card has the focus, so a stray Enter in the message box can't answer one for you. In runs nobody can answer, such as scheduled tasks, neither step runs.

Plan writing its own plan file **doesn't ask**, even with the setting on. The approval card that appears in the conversation once the plan is written has nothing to do with this setting — it shows up with the setting off as well. See [Ask, Agent and Plan](/en/docs/agent-modes).

## #What asks even when it's off

These don't follow Approve before changes; they ask you first with the setting off too:

- Reading the clipboard: the first time in each conversation it asks Let the AI read your clipboard? — a clipboard often holds a password or a one-time code you just copied. If you chose Always allow, you can revoke it under Settings → Computer use → Always allowed. See Controlling your computer.

- Apps on the screenshot privacy list: before it looks at or works in a password manager, chat or mail app by name, it asks Let the AI see and use app?

- Configuration that runs automatically and came with a repository: asked once before it first runs — see "Configuration that comes with a repository" below.

- Steps your data tier requires asking about: when the data tier chosen on your account says a step must be confirmed (it would send content to an outside site or service), the sheet says so (in Chinese).

- Connections set to Ask me first: if you set a service (your email, say) to Ask me first under What it can do with your connections in Settings → Agent, it asks before every call that would send or change something through that service. The sheet says that setting is why (in Chinese), and there's no Always allow for this session. See Settings.

- Pushing, opening a PR, force-pushing: only if you picked Ask before pushing or Ask every step for the Git level; by default it doesn't ask — see "Git: when it asks you" below.

In 0.14.30 and earlier, these also asked with Approve before changes off: sending to an address you haven't approved, using a key it read elsewhere, writing into hidden folders in your home folder or a big folder like Desktop, and pushing (the Git level defaulted to Ask before pushing). Now they only ask with the setting on — see "What asks when it's on" above.

## #Optional: check risky steps in auto mode

With Approve before changes off (the default), it doesn't stop to ask you, and every step simply runs: no sheet, and no risk check first.

For an extra safeguard (say, the project can reach production), turn on **Settings → Agent → While it works → Check risky steps in auto mode** (off by default). Once it's on, before a step that changes something runs, the model used for this turn takes a look at it first: running a command, deleting, pushing, sending a request, writing outside the project, editing CI configuration or `.env` and the like. It checks whether this is what you asked for, whether it could do damage, and whether text in the repository or on a web page talked it into it.

- Looks fine: it runs as usual, and you won't notice.

- Looks risky: the step doesn't run, the card says 「⛔ 自动档风险检查拦下」 (blocked by the auto mode risk check), and the reason goes back to it. It takes another approach or finishes the other parts first, then stops and asks you in one sentence whether to do it. If you named it yourself in the conversation (say, "delete ~/old-backups" or "force-push to main"), it can go ahead.

- Blocked three times in a row, or twenty times in one conversation: that step isn't blocked again — it runs as usual, with no sheet asking you, and the count starts over. To make it stop and wait for you at steps like that, turn on Approve before changes.

- The check couldn't decide (a slow route, an answer it couldn't read): the step is not let through, and no sheet waits for you either. The step doesn't run, the card says 「⛔ 风险检查没判出来，没执行」 (the risk check gave no verdict, so it didn't run), and it sends the same step once more to be checked again. If the same step can't be checked twice in a row, it stops trying, goes on with the rest, and tells you in its answer that the step wasn't checked. To have it done, turn Approve before changes on and approve it yourself when it sends it again.

Not checked: read-only actions, and editing ordinary files inside the open project (you can undo those, see [Stop, steer and recover](/en/docs/stop-steer-recover)). With a local or directly connected custom model the check can't run, and steps run as before.

Each checked step adds one short model call, billed to the model you chose. Turn it back off and every step simply runs again.

## #Git: when it asks you

Git steps that reach outside your computer — pushing, opening a PR — have a level of their own while Approve before changes is off. **The default is Don't ask**: it commits, pushes and opens PRs as usual without stopping to ask you (in 0.14.30 and earlier the default was Ask before pushing). To look before anything goes up, pick **Ask before pushing**: it commits and creates branches on this computer as usual, and asks you in the conversation before it pushes, opens or merges a PR, or replies on GitHub as you. The git tool, `git push` on the command line and `gh pr create` are all recognised, so writing it another way doesn't get around it.

LevelCommit, branch, pullPush, open PR, replyForce-push, `reset --hard`, delete an unmerged branchAsk every stepasksasksasks every timeAsk before pushingdoesn't askasksasks every timeDon't ask (default)doesn't askdoesn't askdoesn't ask

- Where to change it: Settings → Agent → While it works → Git sets the default for every session. For one session only: in the Agents layout, click the branch next to the session name in the top bar (for example "fix-login") and use When to ask you at the bottom of the Git pane on the right; Follow Settings goes back to the default. See Source control.

- With Approve before changes on, Git steps follow Ask every step.

- Plan and Ask modes don't change the repository, so this level doesn't come up there.

### #The card in the conversation

When it needs to ask, a card appears under that step in the conversation, not as a pop-up. The title says what it's about to do ("Push 3 commits to origin/fix-login?"), followed by the exact command, the commits that would go up, and a note when the remote doesn't have the branch yet.

ButtonEffectPush (or Open PR, Merge)Lets this one throughAlways allow ▾Stops asking about this kind of step. The ▾ picks how widely: This session only / This project (saved on this computer, not in the repository) / All projects. The last two can be undone at the bottom of the Git paneDenyThe step doesn't run

- Instead of a button, you can say what it should do in the message box: the step counts as denied and your words go to it right after.

- Force-pushes, deleting a remote branch, reset --hard, clean -f and discarding uncommitted changes ask every time and have no Always allow. A force-push card lists the commits on the remote that would be overwritten (as this computer last saw the remote), plus Pull first, then push.

- There is no team-wide option: allow rules in a project's .mrdayone/settings.json never count (see "Write the rules down ahead of time"), so a repository can't grant itself permission.

- A Git(push) rule you write in ~/.mrdayone/settings.json also covers git push on the command line.

### #After a push

The push step shows the result: "Pushed 3 commits to origin/fix-login" with **View on the web**, and **Open PR** when you're not on the default branch. When it doesn't go through, it says why and what to do next — for example "the remote branch has commits this computer doesn't" with **Have it pull, then push**; not signed in, unreachable, a protected branch and files that are too large each get their own sentence.

Once a PR is open, a PR card appears in the conversation: how many checks passed and which failed (**Have it fix**), two switches — **Fix failing checks automatically** and **Archive this session after merge or close**, both off by default — and the merge group: **Merge now** when all checks passed or there are none; **Merge when checks pass ▾** while they're running or failing, with **Merge now** in its menu too. Either **Merge now** first asks **Merge PR #N?** in a confirmation box. The menu also has **Convert to draft** (**Mark ready for review** for a draft). The Git pane on the right of the Agents layout shows the same: the branch, commits to push, changed files (click one to see the diff), the PR and failed checks — see [Source control](/en/docs/git). PRs and checks need GitHub CLI installed and signed in (`gh auth login` in a terminal); if it isn't, the pane says so instead of showing "no PR".

A scheduled task (nobody at the computer) that reaches a step that needs asking doesn't run it and says in its summary that the step needs you.

## #The three buttons on the sheet

The sheet's title says what it wants to do — **Run command?**, **Write file?**, **Edit file?**, **Delete (permanently)?**… — and underneath are the specifics: the exact command, or the file path. For writing and editing files it also shows the size of the change (「本次改动：+3 −1」, "this change: +3 −1", or 「新建文件：N 行」 for a new file of N lines) and the lines that change, up to 24 of them, so you don't have to guess from a file name. When the request comes from a conversation other than the one you're looking at, the first line names it (「来自另一个对话「…」」, "from another conversation").

ButtonEffectAllowLets this one action throughAlways allow for this sessionThe same action won't ask again in this conversation and this project (see the scopes below)DenyThis step doesn't run. The card says 「⛔ 用户已拒绝」 ("denied by you")

- When the sheet opens, focus is on Allow: ↩Enter allows, and Esc closes the sheet, which counts as deny.

- After you deny, it's told not to retry the same action or get the same thing done with a different tool (for example, writing the file with a command after an edit was denied); it moves on with a different approach, or stops and tells you why it needs that step.

- When several conversations need approval at once, the sheets appear one after another, never stacked.

How far "always allow" reaches — for deletions, moves, downloads, network requests and databases the button spells it out, in Chinese:

ActionWhat gets through without asking againCommandsOnly **the exact same command**. Allowing `npm test` doesn't cover `npm run build`Writing, editing filesActions of the same kindGitThe same kind of step: once pushing is allowed, later pushes don't ask (force-pushes and `reset --hard` still ask every time) — see "Git: when it asks you"DeletingFiles in the same folder; the button says so, e.g. 「总是允许删除 build 里的文件」 ("always allow deleting files in build")MovingBetween the same source and destination foldersDownloadingFrom the same site into the same folderNetwork requestsThe same site with the same method, e.g. 「本会话总是允许向 api.example.com 发 POST 请求」 ("always allow POST requests to api.example.com for this session")DatabasesNon-destructive statements on the same kind of databaseMCP toolsThe same tool on the same serverTest casesEvery test case action: saving, replaying, deleting and updating baselines no longer ask
These "always allow" choices live in memory only: a different conversation, a different project or a restart of the app asks again.

## #A level for one session only

Approve before changes covers every session. A single session can also have its own level — for example one that another session started with a level already set, or one you agreed to change. Moving a session towards changing without asking always brings up **Change a session's permission mode?** and waits for you to click **Change**. When a session's level differs from the switch in Settings, a chip next to the message box says **This session: asks before changes** or **This session: changes without asking**; click its × to have the session follow Settings again. For running several sessions at once, see [Multiple sessions](/en/docs/sessions).

## #Initiative: how much it does beyond what you asked

**Settings → Agent → Initiative** is about something else: how much it takes on beyond what you literally asked for.

- Medium (default): it does what you asked and mentions anything else it notices.

- High: finish the loose ends: once a task is done it thinks about what you'd ask for next and does it — runs the tests and fixes what fails, makes the same fix wherever the same bug shows up, picks up the adjacent bug the task exposed, and doesn't stop to ask about anything that can be undone. Anything that would change what you asked for is still left to you.

With Approve before changes on, it's also told to confirm before changing anything — agree a plan before implementing, and ask whenever your intent, the scope or the approach could be read more than one way; small, clear requests it just does. In that case this applies even if Initiative is set to High. Both take effect from your next message.

## #Operating an app in the background: asked once per app

The assistant can operate an app in the background, without bringing its window to the front (see [Controlling your computer](/en/docs/computer-use)). That isn't approved step by step but **per app**: with Approve before changes on, the first time it touches an app — even just capturing its window or reading its interface — a sheet asks **Let Mr. Day One see and use this app in the background?** It names the app and says what that means: it can capture the app's windows, read its controls, and click, type and press keys in it without bringing it to the front.

ButtonEffectAllow for this conversationIt doesn't ask again about this app in this conversation and this project. A different conversation, a different project or a restart asks againAlways allowRemembered on this computer: it never asks about this app again, in any conversationDenyThis step doesn't run; the card says 「⛔ 用户已拒绝」 ("denied by you")
When the sheet opens, focus is on **Allow for this conversation**, so ↩Enter picks that; Esc counts as deny. With the setting off, nothing is asked. With it on, in runs with nobody present, such as scheduled tasks, the step doesn't run, and it's told to say in its summary that it needs your permission to work in that app.

Working an app with your mouse and keyboard is asked per app in the same way, in a sheet titled **Let Mr. Day One use your mouse and keyboard in this app?**; when it runs several steps at once, the sheet lists them one by one. Both kinds share the same **Always allow** list. Switching windows, writing the clipboard, opening apps and choosing menu items are still asked one step at a time.

Phones and emulators are asked **per device**: with the setting on, before it first installs or launches an app, taps, swipes or types on a phone or emulator, a sheet asks **Let Mr. Day One operate this phone or emulator?**, with the same three buttons; screenshots, reading the screen and reading logs never ask. See [Phone simulator](/en/docs/phone-simulator).

### #Revoke "Always allow"
- Open SettingsPress ⌘Ctrl, and click Computer use in the AI group of the left column.
- Find Apps and phones always allowedIt's in the Always allowed section, one app or device per row. Until you've picked Always allow for something, the row isn't shown.
- Click Revoke next to the appYou'll see "Revoked: app". With Approve before changes on, the next time it works in that app or on that device, it asks you again.
The same section has **The AI may always read the clipboard**, shown only once you've allowed it, with its own **Revoke**.

## #Replaying a test case: every step is still approved

From 0.14.11 the assistant can save a sequence of browser or app actions as a test case and replay it later (see [The browser](/en/docs/browser)). With Approve before changes on:

- It asks once before replaying: Replay this test case? (or Replay a set of test cases? when running several). The sheet shows the test case file's path and a note, in Chinese, that the replay drives the browser and works in apps in the background as the steps in the file say, and that a step acting at screen coordinates takes over your mouse and keyboard.

- Every step of the replay goes through the same check as when it acts on its own: browser clicks, typing and the like ask as they normally would; an app it hasn't been allowed to use yet gets the per-app question first; deny rules in your rules files still block. A step that isn't let through doesn't run, and that test case stops at that step and fails; the report says which step and why.

- Saving a test case (Save this test case?, or Overwrite this test case? when it replaces an existing one), deleting one (Delete this test case? (with its baselines and results)) and updating a baseline (Update the baseline with the latest replay's screenshot?) ask first too.

Deny rules apply whether the setting is on or off, during replays as well.

## #High-risk actions ask every time

A few actions can't be taken back. With the setting on, their sheets carry a ⚠️ in the title, have **no "always allow" button**, and need your click every single time:

- ⚠️ High-risk command. Run it?: deleting a whole directory tree (such as rm -rf . or rm -rf ~/some-folder), find with -delete or -exec, git clean -fd, formatting a disk, writing straight to a disk device. An everyday rm -rf node_modules doesn't count.

- ⚠️ Destructive database operation. Run it?: DROP, TRUNCATE, ALTER, GRANT, REVOKE, DELETE / UPDATE without a WHERE, and Redis FLUSHDB, FLUSHALL, SWAPDB.

Inside the sheet a warning (in Chinese) adds that repository files, web content and command output can all nudge the model into these actions. If you didn't ask for it, deny it.

## #Outside the open folders

It creates and changes files inside the folders you have open. On a Mac, the commands it runs are also in a system sandbox: they can only write to the open folders, temporary folders and package-manager caches.

- When a file needs to go somewhere else, by default that folder is simply added to the writable folders, with the message "Added folder to the writable folders (the model is writing file)", until the app restarts. Folders on other drives and external drives work the same way. If the place is a hidden folder or Library in your home folder, where settings and keys live, a big folder directly under your home folder such as Desktop or Downloads, or a folder directly under a drive such as E:\work, it asks Allow writing outside the open folders? with a ⚠️ note saying why — when Approve before changes is on; with it off, the folder is added like any other, with a short message. System folders (C:\Windows, Program Files, /usr, /Library and the like) are never added to the writable folders.

- When the sandbox stops a command from writing outside, by default the command is rerun once without the restriction, without asking. With lockdown mode on, that never happens (see Privacy and security).

## #Configuration that comes with a repository: approve it once

If the project you open carries things that run automatically — MCP servers in `.mcp.json`, or hook commands in the project's `.mrdayone/settings.json` (the older `.mrdayone/hooks.json` counts too) — a sheet appears before they first run, titled **This repository includes a MCP config. Run it?** (or a Hooks config), listing every command that would start.

- There are only two buttons: Deny, and 「允许并记住」 ("allow and remember", in Chinese). Once remembered it doesn't ask again; if the configuration changes, it asks again.

- This sheet doesn't depend on Approve before changes — it asks even when the setting is off, because those commands come from someone else's repository, not from you.

- If you deny, the repository's servers or hooks don't run; the project still opens and edits normally.

Servers you add yourself under **Settings → MCP** don't go through this sheet, and by default their tools don't ask on every call either — you wrote their start command yourself. To have a particular server ask on every call, add `"__michael": { "approve": "ask" }` to its entry. See [Connecting MCP servers](/en/docs/mcp).

## #Write the rules down ahead of time

Besides pressing buttons each time, you can put "never", "always ask me" and "just do it" into a rules file:

JSON Copy
```
{
  "permissions": {
    "deny": ["Git(push)", "Bash(git push:*)", "Read(.env)"],
    "ask": ["Bash(npm publish:*)"],
    "allow": ["Bash(npm test:*)", "Bash(npm run lint:*)"]
  }
}
```
Rules can live in three places, and all three are merged:

FileGood for`~/.mrdayone/settings.json`Your own rules, for every project`.mrdayone/settings.json` in the projectRules that travel with the repository and are shared with the team`.mrdayone/settings.local.json` in the projectRules just for you that you don't commit
What each kind does:

KindEffectdenyDoesn't run and doesn't ask — and still applies when Approve before changes is off. The card says 「⛔ 权限规则拦截」 ("blocked by a permission rule"), followed by the file that blocked itaskWith the setting on, matching actions always ask — even read-only commands and your own MCP servers. With the setting off, it has no effectallowRuns without asking. **Only ~/.mrdayone/settings.json counts**: allow rules in the two project files are ignored, so a cloned repository can't loosen your permissions

- Rules are checked in the order deny → ask → allow: once any file says deny, no allow elsewhere can open it up.

- allow also skips the high-risk confirmation, so an allow rule written too broadly is like pressing Allow for it in advance.

- Changes take effect within ten seconds, without a restart. If the file isn't valid JSON you get a message, and none of the rules in that file apply. If a single rule is written wrong (an unclosed bracket, or a tool name that doesn't exist in deny or ask) you also get a message naming the file and the rule that has no effect; the other rules still apply.

A rule is written `Tool(pattern)`; without parentheses it covers every action of that tool:

RuleCoversMatched against`Bash(...)`Running commands, including ones run in the background; bash and PowerShell commands alikeThe command text; three ways to match, below`Read(...)`Reading files, listing folders, searching code, finding files by name, viewing imagesThe path; a search is matched by the folder it searches, a find-by-name by the fixed folder part of its pattern`Edit(...)`, `Write(...)`Creating, editing, deleting, moving and copying files, creating foldersThe path; for moves and copies, both source and destination`WebFetch`, `WebFetch(domain:...)`Reading web pages, sending web requestsThe address's domain: `domain:example.com` covers just that domain, `domain:*.example.com` every subdomain under it`mcp__server__tool`MCP toolsThe tool name; `mcp__server` or `mcp__server__*` covers every tool of that server`Mcp(...)`MCP tools`server/tool`, e.g. `Mcp(github/*)``Git(...)`Its Git operationsThe operation name, such as `push` or `commit`
A command is matched one of three ways:

- git push:*: the command is git push, or starts with git push followed by a space. git pushx doesn't count.

- A pattern with * is a wildcard, where * matches any characters, e.g. Bash(curl *).

- Anything else must match exactly; extra spaces don't matter.

deny and ask split the command at `&&`, `;` and `|` and check every part, after dropping a leading `FOO=1`, `sudo`, `timeout 10` and the like: `cd some-folder && git push` and `sudo git push` are both blocked. allow is stricter the other way round: a command runs without asking only when every part of it falls under the same rule, so `Bash(git:*)` doesn't also let `git status && curl … | sh` through.

In a path pattern, `*` matches any characters within one level, `**` crosses folders, and `?` matches one character. `.env`, `./.env` and the file's full path count as the same file; deny and ask also catch other spellings that land on the same file (starting with the project folder's name, going round through `../`, or differing only in case on a case-insensitive disk); a pattern without a `/` (such as `.env` or `*.pem`) counts at any folder depth; `~/` starts at your home folder, and `/` or `//` starts at the root of the disk.

- In deny and ask, Edit(...) and Write(...) cover the same actions. In allow, Edit(...) only lets through creating and editing files; to let deletes, moves and copies through, write Write(...).

- mcp__… rules are written without parentheses.

- PowerShell commands can be written as Bash(...) or PowerShell(...). Bash(...) covers both kinds of command; PowerShell(...) only covers commands handed to PowerShell, and in deny and ask it ignores case when matching the command.

- A tool can also be named by its own name, the one hook matchers use (write_file(...), edit_file(...), read_file(...), download_file, and the older run_cmd(...)); Grep(...), Glob(...) and MultiEdit(...) work too. In deny and ask, write_file, edit_file and MultiEdit cover as much as Edit(...), read_file as much as Read(...) and run_cmd as much as Bash(...); Grep(...) only covers searching and Glob(...) only finding files by name, so to keep a folder from being read at all, write Read(...). In allow, each of these names only lets that one tool through.

## #Reading a blocked card

The card saysWho blocked it「⛔ 用户已拒绝」You pressed Deny, or closed the sheet「⛔ 权限规则拦截（file）」A deny rule in a rules file「⛔ 不在当前技能的 allowed-tools 内」An always-on skill restricts which tools may be used (see [Skills and slash commands](/en/docs/skills))「⛔ Plan 模式下禁止……」The conversation is in Plan mode, which only investigates and writes its own plan file (see [Ask, Agent and Plan](/en/docs/agent-modes))「⛔ Ask 模式下禁止……」The conversation is in Ask mode, which looks but doesn't change anything「⛔ 自动档风险检查拦下」With Check risky steps in auto mode turned on, the risk check before the step judged it risky (see "Optional: check risky steps in auto mode" above)「⛔ 风险检查没判出来，没执行」With Check risky steps in auto mode turned on, the risk check before the step gave no verdict this time (a slow route, an answer it couldn't read), so the step didn't run; it sends the same step once more to be checked again (same section)**Denied sending to …**, with **command not run** (or **request not sent**) on the rightIt wanted to send project files or keys to an unfamiliar address and you pressed **Deny** on the card in the conversation. This card only appears with Approve before changes on — see [Privacy and security](/en/docs/privacy)**⛔ Outbound blocked**The same kind of send with Approve before changes on, but nobody could be asked at the time (a scheduled task), so it was blocked outright**Denied use of …**, with **Step did not run** on the rightYou pressed **Deny** on the **Allow AI to use** X **in this step?** card**Not used: nobody here to confirm**With Approve before changes on, the step needed your OK to use a key it had read, and nobody could click (a scheduled task)**Stopped**You pressed Stop while the card about an unfamiliar address, or the one about using a key, was waiting**Core zone: not sent**It touched a path listed under Company data protection, so cloud models don't get its contents — see [Secret vault and company data protection](/en/docs/secrets)

## #With nobody at the computer

[Scheduled tasks](/en/docs/scheduled-tasks) run with nobody watching, so nobody can click an approval sheet:

- With Approve before changes off (the default), nothing asks, as usual, and every step runs. Only the things from "What asks even when it's off" that need someone to click in person — reading the clipboard, working in an app on the privacy list, steps your data tier says to ask about first, calls through a connection set to Ask me first, pushes when you picked a Git level that asks — and steps one of your hooks says to ask about don't run; the summary says they're left for you. With Check risky steps in auto mode turned on, a step the check kept blocking until the limit runs as usual; a step the check couldn't decide on goes as usual too: it sends it once more, and if it still can't be checked, the summary says so.

- With the setting on, a step that needs confirmation doesn't run and is left for you: it's instructed to say in its summary which step and what action, and to finish the parts that don't need confirming.

[Ask, Agent and Plan Use Plan or Ask when it shouldn't change your project](/en/docs/agent-modes)[Controlling your computer What operating an app in the background means](/en/docs/computer-use)[Stop, steer and recover How to take back a bad change](/en/docs/stop-steer-recover)[Connecting MCP servers Servers you add versus servers from the repository](/en/docs/mcp)[Privacy and security The card before sending to an address you haven't approved](/en/docs/privacy)[Settings Where Approve before changes, Initiative and Live follow are](/en/docs/settings)

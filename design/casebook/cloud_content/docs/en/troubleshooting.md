# Troubleshooting
The problems people run into most with Mr. Day One — what the message means, why it happens, and how to fix it.

On this page - Account and sign-in
- "Please sign in to your account first" or "Your session has expired"
- Signed in in the browser, but the app still isn't
- Errors on the sign-in page (in your browser)
- The right password, but it asks for a code ("Confirm it's you")
- An account created with GitHub or Google can't sign in with a password
- "Continue with Mr. Day One" on the web sign-in page does nothing
- Credits and models
- "Out of credits" (额度用完了), or a card to get a membership or top up
- Claude, GPT and Gemini are greyed out in the model list with a "Members" tag
- "This model isn't available right now" (这个模型现在用不了)
- A model error: "the provider's account has a problem" or "the route failed (502…)"
- A long wait, then "the model produced nothing in 95 seconds" (模型在 95 秒内没有生成有效内容)
- "This model's own safety rules blocked the request" (这个模型自身的安全限制拦住了这次请求)
- A custom model error: 你自己那个端点…… ("your own endpoint…")
- Network and connection
- "Couldn't open the encrypted channel" or "the gateway failed its identity check"
- How the assistant behaves
- The assistant keeps reading files and never acts or answers
- Plan wrote a plan — where do I approve it?
- In Ask it only answers in the reply and doesn't edit files
- The assistant changed files and ran commands without asking
- On Windows the assistant's bash commands don't run
- "Allow the AI to send … to …?" in the chat, or a card that says "⛔ Outbound blocked"
- Take back "Always allow" for an app
- A command hangs, or runs for a long time
- After restarting the app, the last run stopped halfway
- Features
- Screen control or screen reading doesn't work (macOS)
- GitHub: a card says "gh unavailable", or the @ menu only offers "Connect GitHub"
- Updates: the check fails, or the new version still looks old
- A file "changed on disk"
- Voice input does nothing, or says "Microphone access not granted"
- An MCP server won't connect: "can't find the start command" (找不到启动命令)
- Run Current File says the file type can't be run, or the terminal says a command isn't found
When something goes wrong, look for the message you saw on this page. Every entry gives the cause and the fix. Error cards in the chat start with "⚠️".

If it isn't here, use **Help → Report a problem…** and say in a sentence what went wrong — no screenshots or steps needed: your note is sent together with what Mr. Day One did just before (the activity log). You need to be signed in; with the activity log on, a note that can't be sent because you're offline is kept on this computer and goes out once you're back online.

## #Account and sign-in

### #"Please sign in to your account first" or "Your session has expired"

**Cause**: you aren't signed in, or your sign-in is no longer valid — for example, you removed this computer under Devices in the web dashboard, or you reset your password.

**Fix**: in both cases the app opens a small sign-in window; click **Sign in or sign up in browser**, sign in there, then come back and send again. If it happens mid-run, the chat shows ⚠️ 登录已过期，这一轮没有发出去…… ("sign-in expired, this turn wasn't sent") and the sign-in window opens; what you typed is kept, so just sign in and send it again. Not reaching our server at all is a different problem — see "Network and connection" below.

### #Signed in in the browser, but the app still isn't

- When the browser asks whether to open Mr. Day One, allow it.

- If it never asked, you clicked Cancel, or something blocked it: wait for the 12-character sign-in code on the web page, switch back to the app window and type or paste it into Enter sign-in code. See Signing in.

- "A sign-in code is 12 letters and digits, like 7KQ4-M2XD-9PFR. Please check it.": the code isn't in the right shape; compare it with the one on the web page.

- Sign-in didn't complete: 这次登录已过期或已被使用，请在 App 里重新点登录 ("this sign-in has expired or was already used"): the code expired (after 5 minutes), was already used, or one character is wrong. Check it against the web page first; if it has expired, click Open the sign-in page again.

- "Start signing in in the browser first, then enter the code shown there.": the app has no sign-in in progress right now — for example, more than 15 minutes have passed since you clicked Click to sign in. Click it again.

- "Couldn't open the browser: …": the app couldn't open your default browser. Check your system's default-browser setting and click Click to sign in again.

### #Errors on the sign-in page (in your browser)

The sign-in page is in English, but these messages come from our server and are shown in Chinese:

- 验证码发送过于频繁，请 30 秒后再试 ("codes sent too often, try again in 30 seconds"): wait 30 seconds before asking for another.

- 该邮箱今日验证码发送次数已达上限，请明天再试 ("this address has reached today's code limit"): at most 12 codes a day per address — try again tomorrow; an existing account can sign in with its password meanwhile.

- 验证码错误或已过期 ("the code is wrong or has expired"): codes last 10 minutes; use the newest one.

- 账号或密码错误 ("wrong email or password"): the password is wrong. If you can't remember it, use Forgot your password?.

- 登录失败次数过多，请稍后再试，或改用邮箱验证码登录 ("too many failed sign-ins; try later or sign in with an email code"): too many wrong passwords for this address (or from this network) within an hour. The sign-in page has no separate code sign-in: wait an hour, or click Forgot your password? and set a new password with an emailed code — that signs you straight in.

- 密码至少 8 位 ("at least 8 characters"), 这个密码太常见了…… ("too common"), 这个密码重复的字符太多…… ("too many repeated characters"), 密码不能和邮箱一样 ("can't be the same as your email"): choose another password.

- 不支持用一次性 / 临时邮箱注册…… ("disposable addresses aren't accepted"), 这个邮箱的域名收不了信…… ("this domain can't receive mail"), 这个邮箱的另一种写法已经注册过了…… ("another spelling of this address is already registered"): sign up with an address you use and that receives mail; the last one means you already have an account — sign in to it.

- 这个网络今天注册的账号太多了，请明天再试 ("too many accounts created from this network today"): the daily limit for new accounts from one network has been reached.

- 为了账号安全，这个账号的密码已停用…… ("for your safety, this account's password has been disabled"): someone confirmed "this wasn't me" in a new sign-in alert email. Click Forgot your password? and set a new password with an emailed code.

- Couldn't set up a secure connection, so nothing was sent.: the sign-in page only sends encrypted, and when it can't set up encryption it sends nothing — not your email, not your password. Reload and try again. If it keeps happening, a proxy, VPN or traffic-inspection tool on this computer or network is probably intercepting the connection: try another network, or sign in with GitHub or Google.

### #The right password, but it asks for a code ("Confirm it's you")

**Cause**: you're signing in with your password on a new device, or from a country this account hasn't signed in from. It keeps out anyone who has your password but not your mailbox.

**Fix**: find the code in your email, type it into **Verification code** and click **Verify and sign in**; if nothing arrived, click **Send a new code**. After you've confirmed once, that device and that country aren't asked again. If you receive such a code without having tried to sign in, someone knows your password — reset it.

### #An account created with GitHub or Google can't sign in with a password

**Cause**: these accounts have no password.

**Fix**: after you enter the email, the sign-in page says **This account signs in with GitHub or Google. Use the button below.** — click **Continue with GitHub** or **Continue with Google**. It's the same when you start from the app: use those buttons on the page it opens, and the app is signed in when you finish.

### #"Continue with Mr. Day One" on the web sign-in page does nothing

- When the browser asks whether to open Mr. Day One, allow it.

- After 12 seconds the page says If nothing happened, make sure Mr. Day One is open, signed in and up to date — or sign in with your email. Check that the app is running and signed in, then try again, or sign in with your email.

- If the app itself isn't signed in, it pops up and asks you to sign in there first; then go back to the web page and click again.

- This sign-in link wasn't started from this browser.: the link didn't come from a click in this browser (someone may have sent it to you), so the page won't use it — otherwise it could sign you in to someone else's account. Click Continue with Mr. Day One on the sign-in page to start over.

## #Credits and models

### #"Out of credits" (额度用完了), or a card to get a membership or top up

**Cause**: there's nothing left to pay with — no membership or its quota used up, and an empty wallet (for a free model, today's free points are used up). If the app notices before sending, a card comes up whose title says what happened and when it comes back, such as "You're out of free credits until …", "You've used this week's membership quota — it resets …" or "You've used this period's membership quota". If it runs out mid-run, the chat shows 额度用完了：…… and, after 服务端原话 ("the server said"), exactly which limit was hit, and the same card comes up.

**Fix**: **See plans** and **Top up** on the card open the matching part of the billing page in your browser; when there's a reset time you can also click **Wait until …**. When your wallet still has money and only one quota pool is empty, there's no card: the app opens Settings → **Usage**, whose Quota section shows the weekly quota (with when it resets), monthly quota, wallet, and free allowance (or member free quota), as percentages used; **Profile** in the account menu opens the same page. See [Credits, usage and billing](/en/docs/billing).

### #Claude, GPT and Gemini are greyed out in the model list with a "Members" tag

**Cause**: those models need a Basic, Power or Ultra membership, or credit in your account (wallet balance or plan quota).

**Fix**: clicking one opens the card for getting a membership or topping up; they work as soon as you have either. If you'd rather not pay, pick a model tagged **free**. See [Models and credits](/en/docs/models).

### #"This model isn't available right now" (这个模型现在用不了)

**Cause**: the upstream provider doesn't have this model right now (for example a whole group is temporarily offline). It isn't a problem with your account or credits, and retrying won't help.

**Fix**: click the model name under the message box, pick another model and send again; what's already done stays. If the operator has withdrawn the model, open conversations switch to one that's still there and tell you.

### #A model error: "the provider's account has a problem" or "the route failed (502…)"

**Cause**: the problem is on the model's side, not yours. The first (上游供应商那边的账号出了问题) means the provider account behind this model is broken — invalid key, no available account, unpaid — so retrying won't help. The second (当前模型……线路出现问题（502……）) means the route is temporarily down. On errors the app retries by itself first: the first few retries happen quietly, with no notice; if it still hasn't recovered you'll see status lines such as 模型线路出现问题，正在重试（…） ("retrying"), 线路被限流，等一会儿自动重试（…）——不用手动重发 ("rate-limited, retrying shortly — no need to resend") and 回答中途断了，正在从断点接着写（…） ("the reply broke off, continuing from where it stopped") — you don't need to do anything.

**Fix**: the error card only appears after the automatic retries fail. Switching to another model usually works right away: click the model name under the chat input, pick another one, and send again.

### #A long wait, then "the model produced nothing in 95 seconds" (模型在 95 秒内没有生成有效内容)

**Cause**: the model didn't start writing, or stopped halfway. Each attempt gives the model at most 95 seconds to start; once it has started, a stall is cut off after 60 seconds, or longer the higher the reasoning depth (up to 120 seconds), and the message then reads 模型连续……秒没有继续生成有效内容 ("the model stopped producing output for … seconds").

**Fix**: send it again. If it keeps happening, switch models or lower the reasoning depth on the model card.

### #"This model's own safety rules blocked the request" (这个模型自身的安全限制拦住了这次请求)

**Cause**: the model itself refused. It isn't something you did wrong. The app retries twice automatically first.

**Fix**: click 换模型重试 ("retry with another model") under the card and send it with a less restrictive model.

### #A custom model error: 你自己那个端点…… ("your own endpoint…")

With a model you added yourself, the error says plainly that it's about that endpoint, not your Mr. Day One sign-in or credits:

- 你自己那个端点拒绝了这次请求（401） ("your endpoint refused the request (401)"): most likely the API key on that custom model is wrong — fix it under 模型 → 自定义模型 (Models → Custom models). Your Mr. Day One sign-in is fine.

- 你自己那个端点说额度不足（402） ("your endpoint says the balance is too low (402)"): it's that relay's balance that's empty — top up there or switch to another route.

- 你自己那个端点这次没连上或没及时响应 ("your endpoint didn't connect or didn't answer in time"): a temporary failure; sending again a bit later usually works.

How to add and test a custom model is covered in [Models and credits](/en/docs/models).

## #Network and connection

### #"Couldn't open the encrypted channel" or "the gateway failed its identity check"

**Cause**:

- Couldn't open the encrypted channel to the gateway: our server can't be reached, usually because you're offline or the network is unstable. Nothing was sent.

- The gateway failed its identity check: the server at the other end doesn't match the identity built into the app — typical of corporate TLS-inspection proxies or a hijacked network. To avoid handing your code to an impostor, nothing was sent this time either.

**Fix**: check your network and retry; trying another network (a phone hotspot, say) usually tells you whether a company network is the problem. Worth knowing: **requests to our servers don't go through the system proxy** and don't read environment variables like `HTTPS_PROXY`; the only proxy setting in the app is for a custom model set to connect from this computer, and it applies to that route alone. The encryption is explained in [Privacy and security](/en/docs/privacy).

## #How the assistant behaves

### #The assistant keeps reading files and never acts or answers

**Cause**: it may be going round in circles, or the request is broad and it's still finding its way around the code. The app doesn't cut a run short just because it reads a lot or takes long — whether to change course is up to you. Another common cause is **Plan** mode, which is read-only by design: it answers questions directly, and for a change it only writes a plan and waits for your approval.

**Fix**:

- While it's running, type a more specific instruction (name the file, say what it should become) and send it, then click Insert on the queued message; it adjusts on the spot.

- In Plan mode, once the plan is written, click Approve and start on the approval card in the conversation. If there's no approval card, click 用 Agent 执行此方案 ("carry out this plan with Agent") at the end of the reply, or switch the mode to Agent.

- Failing that, stop it and start again with different wording or another model.

### #Plan wrote a plan — where do I approve it?

**In the conversation**: once the plan is written, a **Plan waiting for approval** card appears. It opens by itself and doesn't fold away. Its row says **Waiting for your approval…**, with **Reject**, **Revise…** and **Approve and start** at the bottom; **Open plan** shows the whole plan in the editor. Click **Approve and start** and, once the turn wraps up, the conversation switches to Agent and starts on it.

**No card?**

- If the turn only answered a question, or did an assessment or some research, no plan was written, so there's no card — that's how Plan works from 0.14.11. If you want something done, say what should change.

- If the plan was written but no card came up, or you pressed stop while the card was waiting, the reply ends with 用 Agent 执行此方案 and the plan tab has Run This Plan at the bottom; either works, and so does replying "go ahead".

- A plan written by a scheduled task gets no card (its row says Nobody to approve); release it any of the ways above.

See [Ask, Agent and Plan](/en/docs/agent-modes).

### #In Ask it only answers in the reply and doesn't edit files

**Cause**: Ask looks but doesn't touch — it has no tools for writing files or running commands, not even for Plan's plan file. When you switch to Ask from Plan or Agent, it's told so, and it puts its answers and conclusions straight into the reply.

**Fix**: switch to Agent to have code changed, or back to Plan to have the plan updated. The mode button is at the far left under the message box.

### #The assistant changed files and ran commands without asking

**Cause**: Approve before changes is off by default, and while it's off, running commands, changing files and deleting — high-risk commands included — don't ask.

**Fix**: press ⌘Ctrl, to open Settings and turn on **Approve before changes** under **Agent → While it works**. From then on, writing files, running commands and similar actions ask you first. A file-edit step has an **Undo** button that reverts that change. See [Approvals and permissions](/en/docs/approvals).

### #On Windows the assistant's bash commands don't run

**What you see**: a bash step shows `exit 1`, and its output says 这台机器上没有能跑的 bash，bash 工具用不了——命令没有运行 ("there's no bash on this machine that can run, so the bash tool can't be used — the command didn't run").

**Cause**: on Windows `bash` is the Git Bash that comes with Git for Windows, so without it bash commands can't run. The assistant then runs its commands in PowerShell instead: PowerShell 7 if it's installed, otherwise the Windows PowerShell 5.1 built into the system — and it's told which one, so it writes commands for that version. In 0.14.24 and earlier, having neither meant no command could run at all.

**Fix**: usually nothing — it carries on in PowerShell. If you want it to be able to use bash too, install Git for Windows (https://git-scm.com/downloads/win); if Git is in its default location but not on PATH, it's still found. Programs you install while the app is open (Node, for example) can be used without restarting it.

### #"Allow the AI to send … to …?" in the chat, or a card that says "⛔ Outbound blocked"

**Cause**: a command it ran or a request it sent would send project files or keys to an address you haven't authorized. Repository content, web pages and command output can all nudge a model into doing this, so with Approve before changes on the step needs your OK (with it off it goes out without asking; 0.14.30 and earlier asked even with it off). Your project's own git remotes, this computer and your local network are never stopped. In a conversation someone is watching, the step pauses and a card in the chat asks you; in a run nobody is watching, such as a scheduled task, nobody could answer, so the step is simply stopped and the card says "⛔ Outbound blocked".

**Fix**: the card offers three choices — **Allow once** lets just this one through and asks again next time; **Always allow** (the address) adds it to **Addresses the AI is allowed to send to** under Settings → **Privacy and security**, where you can remove it any time; if you didn't ask for it, choose **Deny** and the step doesn't run. Keys only count while focus is on the card, so a stray Enter won't let it through. For addresses a scheduled task needs to send to, add them to that list in advance (one per line). See [Privacy and security](/en/docs/privacy).

### #Take back "Always allow" for an app

Open Settings, click **Computer use**, find **Apps and phones always allowed** in the **Always allowed** section, and click **Revoke** next to the app or device. With Approve before changes on, it asks you again the next time it works in that app. The row only appears once you've picked Always allow for something. See [Approvals and permissions](/en/docs/approvals).

### #A command hangs, or runs for a long time

**How it works**:

- Commands the assistant runs get no keyboard input, so a command that asks a question doesn't wait forever; it reads "no input" and carries on.

- Every command has a time limit in the foreground: 600 seconds for installing dependencies, 300 for builds and tests, 240 for other checks, 120 for everything else; it can also ask for more time for a particular command, up to 600 seconds.

- Commands run on your own computer in the main conversation aren't killed when they reach that limit or when you send a message mid-run: they move to the background and keep running. The assistant gets on with other things, is notified when they finish, and is called back to deal with the result even if it had already wrapped up. The bottom of the chat shows how many are running ("2 running background tasks"). Commands run by subtasks or in remote development are still ended on timeout, and the output says so (已超时).

- Commands that never finish on their own, like dev servers, are moved into a terminal tab automatically so they don't hold up the run.

**Fix**: when the chat input is empty, the send button becomes a stop button — clicking it stops the command running in the foreground; background ones can be watched and stopped from the tasks page, and they also stop when you close that session. Or open **View → Task Center** and click 停止 (stop) on that row. Rows marked 停不掉 ("can't be stopped") finish by themselves. See [The task center](/en/docs/task-center).

### #After restarting the app, the last run stopped halfway

**What you see**: the reply stops where it was when the app closed, with a line underneath saying why it stopped there — for example "Stopped here: the app restarted", "Stopped here: the app updated and restarted", "Stopped here: the app crashed", or that the interface was ended by the system and reloaded automatically ("…went over the system's memory limit…", "…stopped responding and was ended…"; for a memory limit it also says how much it was using). Unfinished tool cards are marked 中断 (interrupted).

**Fix**: it doesn't carry on by itself. Send "continue" in Agent mode: the assistant knows the last run was interrupted, checks what was already written to disk, and picks up from there.

## #Features

### #Screen control or screen reading doesn't work (macOS)

**Cause**: macOS needs Mr. Day One to have three permissions: Accessibility, Automation and Screen Recording. The app checks at startup and, if any is missing, shows a dialog titled **Desktop automation doesn't have permission yet**.

**Fix**: click **Request Permission** and follow the prompt, or turn Mr. Day One on under **System Settings → Privacy & Security** in the matching section. **After granting, quit Mr. Day One completely and open it again — permissions only take effect after a restart.** If the switch already looks on but it still doesn't work, select Mr. Day One in that list, click "−" to remove it, click "+" to add Mr. Day One from /Applications again, and reopen the app. Windows doesn't need any of this. See [Controlling your computer](/en/docs/computer-use).

### #GitHub: a card says "gh unavailable", or the @ menu only offers "Connect GitHub"

- gh 不可用 ("gh unavailable"): the assistant uses the GitHub CLI for pull requests and CI. Install it in the terminal (brew install gh on macOS; winget install --id GitHub.cli -e on Windows, then open a new terminal), run gh auth login to sign in, then ask it to try again — no restart needed.

- Connect GitHub in the @ menu: clicking it opens Integrations in the web dashboard; once GitHub is connected, the @ menu lists your repositories directly.

- Source Control says "This folder is not a Git repository.": the open folder has no Git yet.

- A rejected push (the message contains rejected): the remote has commits you don't have locally. Click Pull first, then push.

See [Source control](/en/docs/git).

### #Updates: the check fails, or the new version still looks old

- Help → Check for Updates, or Settings → About. If you're current it says "Mr. Day One is up to date"; a failed check says "Update check failed: …", usually a network problem — try again later.

- After Download and Restart, the app saves your open files and chats before downloading and installing. If a file can't be saved, it cancels the update (Some edited files could not be saved. The update was cancelled.); sort out that file first, then update.

- The first time you open a new version, the app clears a few caches the old version left behind (model details, the skill and MCP marketplaces and similar things fetched from our server) by itself — nothing for you to do.

- Still looks like the old version after installing: Clean up old versions under Settings → About finds old copies of the app, stale caches and similar leftovers. What's safe to clear is offered first, and goes to the Trash (on Windows, a quarantine emptied after seven days), so it can be recovered; old copies of the app are offered separately, and once cleared you can't go back to those versions. Chats, memory and sign-in data are never touched.

### #A file "changed on disk"

**Cause**: while you were editing a file, another program (or the assistant, or another window) changed it. With no unsaved changes, the editor simply loads the new version. With unsaved changes, a notice says "⚠️ … changed …; your unsaved content was kept and not overwritten".

**Fix**: when you save, a dialog titled "file changed on disk" asks whether to overwrite the disk with the editor's content (覆盖磁盘), or cancel and then reload the version on disk (重新载入). Reloading throws away what you haven't saved, so decide which copy you want first.

### #Voice input does nothing, or says "Microphone access not granted"

Click **Open System Settings** in that dialog. On macOS, turn Mr. Day One on under System Settings › Privacy & Security › Microphone; on Windows, turn on both **Microphone access** and **Let desktop apps access your microphone** under Settings › Privacy & security › Microphone. **No microphone found** means there's no usable microphone; **Transcription failed; check your network and try again** means the network got in the way. Voice input needs you to be signed in, and isn't available in confidential mode or on the Zero retention and On-premises only data handling tiers.

### #An MCP server won't connect: "can't find the start command" (找不到启动命令)

**Cause**: the program the MCP server needs to start isn't installed, or isn't on the system path.

**Fix**: install it and reconnect — servers started with `npx` need Node.js, those started with `uvx` need uv. Settings → **MCP** shows each server's state and what went wrong. See [Connecting MCP servers](/en/docs/mcp).

### #Run Current File says the file type can't be run, or the terminal says a command isn't found

- Running this type of file isn't supported: …: there's no one-key run command for it; the supported types are listed in Running and output.

- The terminal says a command isn't found (python3, go…): running uses tools installed on your computer, and the app doesn't install them for you. After installing, switch back to the Mr. Day One window: it re-reads your environment and says 🔄 Environment variables changed; refreshed. If a terminal tab that was already open still can't find it, open a new terminal tab and run again.

[Privacy and security Encryption, masking and where data lives](/en/docs/privacy)[Approvals and permissions Make it ask before acting](/en/docs/approvals)[Stop, steer and recover Stop, interject and continue](/en/docs/stop-steer-recover)[Glossary Words you don't recognise](/en/docs/glossary)

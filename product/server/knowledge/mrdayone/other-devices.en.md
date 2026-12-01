# Your other computers
Computers signed in to Mr. Day One with the same account can see each other. Turn on remote control on one, and the assistant on another can work on it, hand it a whole job, move a project and a conversation over to continue there, split work across several — and you can send it jobs and confirm steps from your phone. Remote control is off by default, can only be turned on at the computer being operated, and shows on screen with a one-click stop.

On this page - Turning on remote control
- What it can do on another computer
- Your project goes where you go
- Continue on another computer
- Splitting work across computers
- Moving files between two computers
- Where a scheduled task runs
- From your phone
- Waking a sleeping computer
- The same memory and skills everywhere
- Setting up a new computer
- Seeing the screen and clicking yourself
- Helping family with their computer
- What you see on the computer being operated
- This account's device list
- What it can't do
- Security
If you have Mr. Day One on your Mac at work and your Windows PC at home, signed in with the same account, they can see each other. Whichever one you talk to, the assistant knows what other computers you have, which are online, how they're specced and what they're doing right now (whether someone is using them, battery, connected phones, which work apps are installed).

Once you turn on remote control on one of them, the assistant on another can work on it directly. Just say it the way you normally would — "the one at home", "my other computer":

- "Copy the video I exported yesterday from drive D on my home computer"

- "Render this Blender file on the home machine with the good graphics card"

- "I'm heading home — hand this over to the home computer to continue"

- "Does the game I wrote on the Mac run on the Windows machine?"

- "Find that contract on all my computers"

## #Turning on remote control

Remote control is off by default. It can only be turned on at **the computer that will be operated** — not from your other devices, not by the assistant, not by our service.

- Open Settings on that computerSettings → "Privacy & security" → "My devices".
- Give it a name"This computer's name" defaults to the model (for example "MacBook Pro (Apple M4 Pro)"). Change it to something natural, like "Home Windows". The assistant and your other devices use this name.
- Choose how far "Let my other devices operate this computer" goesSee the table below. It takes effect immediately.
LevelWhat your other devices can doOff (default)Nothing; this computer only appears in the listView onlyAsk how this computer is doing, without touching anythingAsk at this computer for each stepEach step pops up "'Work Mac' wants to act on this computer" here, and only runs after "Allow this step"; nobody answering in 90 seconds counts as a refusal. For when someone is sitting at this computerOperate directly (following the requesting computer's approvals)The requesting computer asks you or judges risk at its own approval level (see [Approvals](/en/docs/approvals)); this computer doesn't ask again, and its own deny rules and data tier still apply. Only this level lets you confirm steps for it from your phone

## #What it can do on another computer

- Check on it: specs, load, memory, battery, disk, network, open apps, connected devices.

- Work on it directly: with that computer's own hands — read and write files, run commands, take screenshots, click and type, work with apps in the background, open a browser, operate a phone connected to it. Screenshots come back so the assistant can see them.

- Hand over a whole job: Mr. Day One on that computer starts a task and finishes it there; you can follow progress and results from here, or stop it. The task shows up in that computer's sidebar titled "From 'this computer's name'". If that computer drops off midway (power, lid closed, network), you're told here — and on your phone if you've set up push.

- All of them at once: "Update all my computers", "Find that contract on all my computers" — the same thing goes to every online computer that allows it, and the results come back computer by computer.

- See what it's running: the sessions on that computer in the last few hours and whether each is running, waiting for someone or stopped.

## #Your project goes where you go

Projects sync between your computers through **their own git remote** (GitHub, Gitee, GitLab, self-hosted): one computer pushes, the other pulls. The project's bytes never go through our servers; we only pass along "which repository, which commit".

- Uncommitted work comes along: it's snapshotted and pushed to a hidden ref on the remote — your branches are never pushed (pushing a branch can trigger CI, and on some repositories pushing main is a release). On the other computer it shows up as uncommitted changes, just as it was.

- If that computer already has the repository, it's updated; if not, it's cloned next to the projects that computer used most recently. If that computer has uncommitted changes of its own, or new commits on the branch, it stops and says so without overwriting a single byte.

- Secret-looking files stay put: uncommitted .env files, certificates, private keys, .npmrc and the like stay on the original computer and are listed in the result.

- Public repositories ask first: anyone can fetch that hidden ref from a public repository, so pushing unpushed work there means publishing it. The assistant asks you first.

- Huge files aren't pushed: uncommitted files over 50 MB each or 300 MB in total are usually build output that belongs in .gitignore; they're listed for you to deal with.

- A project without a remote can't be synced: create a private repository and add it as a remote first.

## #Continue on another computer

Right-click a conversation tab → "Continue on 'Home PC'", or tell the assistant "hand this over to the home computer":

- the project goes over through git, as above;

- the conversation goes over: the assistant there sees the same context as here (including the compacted summary), with paths switched to that computer's;

- a new conversation appears in that computer's sidebar, ready to continue; say "keep it running" and it starts right away;

- this computer stops its current turn (two computers editing one project only trip over each other).

**Close the lid without stopping**: in "My devices", choose which computer gets your running work "when this computer goes to sleep". When the laptop lid closes or it's about to sleep, the conversation that's running is handed over and keeps going there (macOS waits up to 20 seconds for the handover; Windows only gives a second or two — if it doesn't make it, the work simply resumes here when the computer wakes, nothing is lost). **Low battery** (under 15% and unplugged) also brings up "Hand this run to 'Home desktop' to keep going?" — one click hands it over.

## #Splitting work across computers

A big job that can be split, the assistant can share out: sync the project over, give each computer a part, and when they're done **bring their changes back** — merged into this computer file by file, without touching this computer's uncommitted edits, index or branch. Where both sides changed the same lines, text files get conflict markers; binary files keep this computer's version and save the other one next to it as "name.from-…", so nothing is lost.

Good for: having the Windows machine build, run, screenshot and read the crash log of software you wrote on the Mac (it builds from source there, no big packages to move); splitting a Blender animation's frames across idle machines and joining them at the end; running several machines in parallel and watching them all from one place.

## #Moving files between two computers

When both computers are on the same network (home, office, the same Tailscale), files go straight from one to the other — not through our servers, no size limit. Otherwise they go through the relay, up to 64 MB per file. The first direct transfer on Windows makes the firewall ask whether to allow Mr. Day One; it only connects after you allow it.

## #Where a scheduled task runs

Tell the assistant "every night at 2 have the home computer back up the project to the external drive", and the task is created on the home computer and runs there at that time — even while this computer is off. That computer has to be on, with remote control on, when you create the task.

## #From your phone

Open the account center in your phone's browser (sign in at mrday.one) → "Devices" → "My computers":

- whether each one is online, its battery, whether someone is using it;

- give it a job: pick a computer and write what it should do; while the page is open you can follow how far it's got, or stop it;

- look at its screen, see what's running;

- confirm a step for it: when that computer's assistant is waiting on a confirmation, your phone shows what it wants to do — allow or deny (only at the "Operate directly" level);

- wake it: ask an awake computer on the same network to send a wake-up packet to a sleeping one (see "Waking a sleeping computer").

When that computer finishes or runs into trouble, it pushes to your phone if you've set up a push channel (Bark, ntfy, ServerChan for WeChat, Telegram) in `~/.mrdayone/settings.json`.

## #Waking a sleeping computer

If that computer is asleep or shut down, the assistant asks an awake computer on the same network to send it a wake-on-LAN packet, then waits for it to come online. It needs a wired connection with wake-on-LAN enabled in the motherboard and network card; a closed laptop usually can't be woken; and an awake computer with remote control on has to be on the same network.

## #The same memory and skills everywhere

Tell the assistant "merge this computer's memory and skills into the home computer": the rules you taught it, the things it remembers and the skills you installed yourself are merged into that computer — it only adds, the newer copy of a file wins, and both computers' memory index entries are kept. MCP servers and settings don't travel (they hold keys); set those up on that computer.

## #Setting up a new computer

Tell the assistant "set up the new computer like the old one": it lists what the old computer has installed (recognised apps, brew / winget / npm global packages) and its projects, installs the equivalents on the new one (Mac to Windows works too — it finds the matching versions), brings the projects over through git and merges your memory and skills. Sign-ins and license keys can't be moved; it lists those for you at the end.

## #Seeing the screen and clicking yourself

In "My devices", click "Look at screen" next to an online computer: you see its screen as it is now; click the picture to click in the same spot there, and type, press Enter or Esc below. It's one picture at a time through the relay — not a real-time remote for games; after two minutes without input it pauses to save traffic, and Refresh picks it up again.

## #Helping family with their computer

Your parents or a friend also have Mr. Day One (signed in with their own account):

- The person being helped clicks "Get a help code"Settings → "Privacy & security" → "My devices" → "Get a help code". They read the anti-scam warning first, then get a 6-digit code (valid for 10 minutes, usable once) and read it to you.
- You enter the code on your side"Help someone" on the same page → enter the code → "Connect". Their computer appears in your device list; for an hour you can see their screen and click, or have the assistant work on their computer (run commands, install software, change settings).
- Stop any timeTheir screen shows "Being operated remotely by 'your email' · Stop" the whole time; one click ends it. It also ends on its own after an hour, and you can click "End help" on your side.
While helping: you can only check on the computer and work on it; you can't start whole jobs on their account (so it doesn't spend their quota), sync projects or move conversations; **payment, banking, brokerage and password apps and sites are always off-limits**.

## #What you see on the computer being operated

- While another device works on this computer, a bar at the top of the screen reads "Being operated remotely by 'Work Mac' · the current step".

- That bar has "Stop and turn off remote": one click turns remote control off immediately and stops tasks sent from other devices and anyone helping.

- "Recent remote activity" under "My devices" logs each step: when, which device, what was done and whether it worked (and why not, if it didn't). "Clear" empties the log.

- Writing a file to this computer also shows a system notification.

## #This account's device list

"My devices" lists every computer that has signed in to Mr. Day One with this account: name, system and specs, online or not, how long since anyone touched it, and how far it allows remote work. Offline computers have "Remove" next to them for old machines you no longer use; one that signs in again later comes back on its own. Computers that haven't opened Mr. Day One in a month drop off the list automatically.

## #What it can't do

- It can't reach a computer that's asleep, shut down, not running Mr. Day One or not signed in (a wired one with wake-on-LAN on can be woken).

- When that computer's screen is locked, clicking, typing and capturing other apps don't work (the system doesn't allow it); commands, files and the background browser still do.

- Files can only be written into folders Mr. Day One has opened on that computer (same as using it there directly).

- When the computers aren't on the same network, a file can be at most 64 MB.

- The screen view is one picture at a time, not live video — no good for games.

- Each remote step passes through our servers once, a little slower than working locally — usually a few tenths of a second to a second more (project sync goes over git and same-network file transfers go direct, neither through us).

## #Security

- Only your own account: other accounts can't reach your computers. "Helping family" is the one exception — it can only be started from the computer being helped, the code works once, it expires in an hour, and only two kinds of action are allowed.

- Developer API keys can't operate your computers: even if a key leaks, whoever has it can't use this feature.

- Our service only passes things along; there's no way for it to send your computer instructions of its own.

- Every computer is off by default, can only be turned on at itself, and the level is set there too.

- What's passed along exists only in transit (it expires within minutes) and isn't stored or logged. Each computer's name and spec summary (including its local network and network card addresses, used for direct transfer and waking) is shown only to your other devices, and deleted after a month of not being opened.

- Projects go through your own code host, not through us; MCP configuration and settings files never travel between devices.

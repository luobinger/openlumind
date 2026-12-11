# Privacy and security
What leaves your computer when you use the assistant and what doesn't, how it's encrypted on the way, how secrets are hidden, how it asks before sending to an address you haven't approved, and what our servers keep and for how long.

On this page - What is sent to the model
- What stays on your computer
- Requests that go straight from your computer
- Stopping the AI from sending code out
- Other things sent to our servers
- Encryption on the way
- What's swapped out before sending
- A model's data path
- Data handling tiers: if your code can't leave your company
- What our servers keep, and for how long
- The public security log
- Signing out and removing devices
The short version:

- Your project is never uploaded as a whole. Each step sends only what the assistant needs for that step: your message, the lines you've selected, and the code and command output its tools read. The file you have open in the editor is reported by name only, not its contents.

- Since version 0.14.11, nearly everything sent to our servers is encrypted twice, and the app checks our server's identity before sending — if the check fails, nothing is sent. The few kinds of request that still use plain HTTPS only are listed below.

- Keys, tokens, passwords and private keys are swapped for stand-ins before they leave; the model only sees the stand-in. You can add sensitive words of your own. Keys you use often can go into the secret vault in your system keychain, and the AI uses them by name only.

- With Approve before changes on, the AI asks you in the conversation before it sends project files or keys to an address you haven't approved. With it off (the default), it doesn't stop to ask.

- Most models are reached through third-party providers, who can read what passes through. Each model's card tells you which way it goes, under "Data path".

- If your code can't leave your company, pick a stricter data handling tier: Zero retention and On-premises only decide which models you can use, what our servers keep and which tools can reach the internet. To keep only part of the code — the core — away from cloud models, turn on Company data protection; see Secret vault and company data protection.

- Our servers keep conversations only where needed: summaries and archives of long chats are encrypted and deleted after 7 days without use; the activity log is kept for 30 days and can be turned off; billing records hold usage, not content; the public security log holds counts only.

The details follow.

## #What is sent to the model

Every message you send makes a request that contains:

- what you wrote, plus any images you attached and files or code ranges you @-mentioned;

- which file is open in the editor and whether it has unsaved changes — the name only, not the contents; if you've selected some lines, those lines (up to about 6,000 characters);

- the errors and warnings in that file; which other files in the editor have unsaved changes (names only); what's running in the terminals, server addresses, and the last few lines of a command that just finished (with secrets masked first);

- this computer's setup and state: model, chip, memory, graphics, displays, roughly how much space the system disk has left, the network and system proxy, which browsers and common apps are installed, whether system permissions are granted, and connected phones and boards; when memory runs tight, the battery runs low or the disk fills up, one more line. Anything unchanged is sent once per conversation; serial numbers, the computer's name and the Wi-Fi name are never sent. Settings → "Privacy & security" → "Tell the AI about this computer" turns this off; it can still look for itself when it needs to. If other computers are signed in with the same account, there's also a line about them (see Your other computers). The card this computer shows your other computers also carries its local network and network card addresses (for direct file transfer and waking it up), visible only to your own devices;

- the accounts and saved connections on this computer: whether gh, git and the cloud and deploy command lines (Vercel, Cloudflare, AWS, Alibaba Cloud and others) have a stored login and for which account, which secret variables your shell sets (names only), and the names of the servers and connections saved in the SSH and database workbenches (addresses without passwords). Tokens, passwords and email addresses are never sent; anything unchanged is sent once per conversation. Settings → "Privacy & security" → "Tell the AI which accounts are signed in" turns this off;

- the conversation so far (replaced by a summary when it gets long);

- what the assistant's tools read: file contents, search results, command output, web pages, screenshots;

- your User Rules and User Habits, the project's convention files (AGENTS.md, CLAUDE.md and the like), the memory indexes added at the start of a conversation, the full text of the few memories picked for what you just said, and the preferences set under Personalization. How memory is saved and picked is covered in Memory.

This is encrypted and sent to our server, which passes it to the model you picked.

Besides your own messages, a few helper requests also go to a model:

- when it's waiting for your reply, the grey guess at your next sentence in the message box is generated from your last 6 chat messages;

- each time you send something, it picks the memories that matter for it from the list in your memory folders (each memory's name and one-line description); after each turn, it hands that turn's new messages and your existing memories to the model to see whether anything is worth remembering. Both use the model you picked for that turn; the second can be turned off with Remember after each conversation under Settings → Personalization;

- after your first message, it uses that message to name the conversation, and after a few turns it may rename it from the latest part of the chat;

- Inline completion in the editor (on by default, under Settings → Editor): when you pause typing, the code around the cursor is sent to a model to suggest a grey completion;

- AI Composer (⇧Shift⌘CtrlA) sends the files you added to it in full (with the secrets in them swapped for stand-ins first — see below).

## #What stays on your computer

- Your project as a whole: it's never packaged and uploaded. The assistant reads only the files it needs for the step.

- The search index: the index the assistant uses to search your project is built in your computer's memory.

- Chat history: stored in a database on your computer, with its contents encrypted (the key is also on this computer). Each request carries the part of the conversation it needs, but the history itself isn't uploaded.

- Memory, your rules, your sensitive-word list: memories are text files under ~/.mrdayone/ in your home folder (the ones about you in memory/, each project's under projects/), your User Rules and User Habits are rules.md and habits.md in the same place, and your sensitive words are stored on this computer only. The parts that are needed go to the model with each request (see above); the files themselves aren't uploaded.

- Model Records: conversations and memories imported from Claude Code, Codex, Cursor or Devin are a copy kept in ~/.mrdayone/records/, outside your project, and aren't uploaded. A short list (which tool, when, what you asked) goes along when a conversation starts, and only the parts the assistant looks up go out with that turn.

- Dayo's Groove to music: it only checks on this computer which player is making sound, never reads song titles, and uploads nothing.

## #Requests that go straight from your computer

Some requests don't pass through us at all:

- When the assistant searches the web, it queries the search engines (Bing, DuckDuckGo and others) directly; when it opens pages or drives a browser, it visits those sites directly.

- MCP servers you've connected, databases you've connected, and git commands in the terminal all connect directly from your computer.

- The site icons in front of links in answers are fetched from each site itself, never through a third-party icon service; the site icon on the approval card in the conversation is fetched the same way, and the request carries nothing from your project.

- Dayo's weather: off by default. It starts only after you click Use my location or Enter a city under Settings → Appearance → Dayo → Weather and allow "Let Dayo use your location?". The location is rounded to about 1 km and kept on this computer only; the weather is fetched from the public Open-Meteo service straight from this computer, not through our servers. Turn off deletes the location, the consent record and the cached weather.

In what's sent to online services, your sensitive words stay as stand-ins; they're not swapped back.

## #Stopping the AI from sending code out

When a command the AI runs or a request it makes would send project files or keys to an unfamiliar address, then with Approve before changes on, the app holds that step — the most direct move for a model that's been tricked by repository content or a web page — and asks you with a card in the conversation, such as **Allow the AI to send .env to api.example.com?**: the site's own icon in the corner, the step's exact command below, and any key in it shown as a small tag such as "Key 1". A push to an unfamiliar git remote asks **Allow the AI to push the whole repository to …?** instead.

OptionWhat happensAllow onceJust this one — you'll be asked again next timeAlways allow api.example.comAdded to "Addresses the AI is allowed to send to" in Settings; it won't ask again, and you can remove it any timeDenyChoose this if you didn't ask for it. The step turns into "Denied sending to … command not run"

- Keys only count while the card has the focus (1 2 3 pick directly, ↩Enter picks the highlighted option, Esc denies): after you send a message the focus usually stays in the message box, and a stray Enter there won't let the file out.

- In runs nobody can answer, such as scheduled tasks, no card appears; the step is blocked and the tool card says "⛔ Outbound blocked". If you press Stop while the card is waiting, the step doesn't run and says "Stopped".

- Only actually sending file contents or keys makes it stop and ask: downloads, ordinary requests and pulling files down from a server never do. Your project's own git remotes, this computer and your local network are never stopped, and neither is a key sent as a credential back to the service that issued it (an OpenAI key to api.openai.com, for example). You can also add addresses up front, one per line, under "Addresses the AI is allowed to send to" in Settings → Privacy and security.

- This card only appears with Approve before changes on. With it off (the default), the step goes out without stopping to ask you (0.14.26 to 0.14.30 asked even with it off). When several steps in one conversation need asking at once, the cards queue up one at a time, and once you pick Always allow for an address, the queued steps to it don't ask again.

That check looks at the command or request itself. To also stop a program the AI writes and then runs, turn on **Lockdown** in the same place: commands the AI runs then can't reach the network at all, only your own machine. It's off by default because it also cuts off npm install, git pull and the like; it currently works on macOS and Linux, not yet on Windows. Commands you type into the terminal yourself aren't affected by either.

## #Other things sent to our servers

- Your account: signing in, balance and billing. While you're signed in, the app reports "online" every 30 seconds, carrying only the app's version.

- Connection-quality statistics: how long requests to our servers took and whether they worked — categories and numbers only, no full addresses and no content.

- Counts for the security log: how many secrets and how many of your sensitive words were swapped for stand-ins, and how many times the app blocked something on your computer — sending project files or keys to an unfamiliar address (from 0.14.11), refusing to write stand-ins into a file, a secret the AI wasn't allowed to use in a step, changing a file outside your project, an action that needed approval being denied, withholding text with your sensitive words from translation, a server whose identity didn't check out. Counts only — no file names, commands or content — shown in the public security log.

- Some lookups and generation: queries for knowledge search and API-usage search, and image-generation requests, are handled on our servers. When you @-mention a GitHub or GitLab repository in the chat input and you've connected that platform in the web dashboard, our server reads its overview and README using your connected account. When the model you picked can't see images, our server reads the text out of an image you paste and passes that on; it doesn't do this in confidential mode.

- Hover-documentation translation: all 8 interface languages ship with the app, so switching language and showing the interface never go online. The one thing still sent for translation is the documentation that appears when you hover a library function: while you're signed in, it goes to our server to be translated into your interface language. Functions defined in your own project (whose documentation is your own comments) are never sent, nor is text containing your sensitive words, nor anything while confidential mode is on.

- Voice input: what you say is recorded as audio and sent to our server to be transcribed.

- Activity log (on by default; Send activity log under Settings → Privacy and security): records each step Mr. Day One takes (which tool, which file or command, whether it worked), errors and crashes, and the notices you saw, and sends them to our server, where they're kept for 30 days and used only to fix problems; keys, passwords and your sensitive words are replaced with stand-ins first. On the Zero retention and On-premises only tiers only the outline goes — which step, whether it worked, the error type — never your words, code or file names. Turn it off and nothing is recorded. A note you send with Help → Report a problem… goes along with your recent activity log.

- Skills you write: skills you write yourself on the Skills page are synced to your account once you're signed in, so they follow you to another computer; not on the Zero retention and On-premises only tiers.

- Ad mode (off by default; turn it on under Settings → Ad mode): while the AI works on a turn, what you said that turn and the AI's text answer so far (code blocks removed, keys replaced with stand-ins) go through our server to the Gravity ad network to pick sponsored messages shown above, in the middle of, or below that turn's answer. When an ad is shown, our server reports the view to Gravity for you; nothing is recorded against your account and seeing ads earns no credit. Gravity also gets your IP address and app identifier, plus an identifier derived from your account that can't be reversed — never files, project code, your email address or your account. Nothing is sent while confidential mode or lockdown mode is on, or on the Zero retention and On-premises only tiers. See Settings.

## #Encryption on the way

Since version 0.14.11, nearly every request from the desktop app to our servers is encrypted twice: ordinary HTTPS outside, and inside it a second layer only our servers can open. The app has our server's identity fingerprint built in and checks it every time it sets up that encrypted channel (these are the messages you see in a chat):

- If the check fails, you're told the gateway failed its identity check — its key doesn't match the one built into the app, and someone may be intercepting the connection (a corporate TLS proxy, a hijacked network). Nothing was sent.

- If the encrypted channel can't be set up (for example, you're offline), you're told nothing was sent, because your code never goes out without it.

In neither case does the app fall back to plain HTTPS.

The two layers wrap your conversation with the assistant, the helper requests described earlier (the next-sentence guess, picking and saving memories, naming the conversation, inline completion and AI Composer), and, from "Other things sent to our servers", your account, lookups, hover-documentation translation, voice and the activity log. These still use ordinary HTTPS only:

- checking for and downloading updates;

- the secure-hardware checks in confidential mode;

- the words you type into the skill and MCP store search;

- the description sent when the AI generates an image or looks for game assets.

Version 0.14.11 sent two more without the second layer — the connection-quality statistics and security-log counts reported every few minutes, and the account check and relay usage figures in the custom-model window; both have it since 0.14.12. Versions before 0.14.11 add the second layer to your conversation with the assistant only; everything else uses ordinary HTTPS.

With confidential mode on, the next-sentence guess and AI Composer aren't sent at all.

## #What's swapped out before sending

Messages to the model are scanned on their way out, and these are replaced with stand-ins (the files AI Composer sends included):

- private-key blocks (-----BEGIN … PRIVATE KEY-----);

- tokens and keys of common services: OpenAI, Anthropic, GitHub, GitLab, Slack, AWS, Google, Azure, Hugging Face, Groq, xAI, Stripe, SendGrid, Twilio, npm, Supabase, Databricks, Grafana, Sentry, Shopify, Postman, Pulumi, Terraform Cloud, DigitalOcean and others;

- JWTs;

- values assigned to names ending in key, secret, token, password or pass (like DB_PASSWORD=… or DB_PASS=…) — Chinese names such as 密码 and 密钥 with full-width colons and equals signs count too — and database connection strings; quoted values that start with a symbol such as ! or * count as well (password: '!…');

- other ways config files write passwords: XML's <password>…</password>, and the default in ${DB_PASSWORD:default};

- username:password@ in URLs, tokens in request headers, and cookie values;

- bot and webhook URLs (for Slack, Discord, Feishu and Telegram bots, the URL itself is enough to send messages);

- passwords typed on a command line, such as mysql -p…, sshpass -p …, redis-cli -a … or curl -u user:…;

- passwords in sentences like "the password is …" or 「数据库密码是 …」;

- Chinese ID numbers (checked by their check digit), and numbers labelled as a bank card or phone number (your screen still shows the original in the model's answers);

- any value already recognized, wherever it turns up again (a password printed by echo, for example);

- the words you've entered under "Sensitive words to replace before sending" in Settings → Privacy and security.

If replacing ever fails, that whole passage isn't sent: a short note goes in its place, never the original text.

A stand-in looks roughly like `sk-abc…[REDACTED#1]`. The model only ever sees that, but it can still use it: when it writes a file, runs a command or sends a request, the app on your computer puts the real value in, and masks the result again before it goes back to the model. A key you gave in the chat works straight away. One read from a file or command output can go back into the file it came from without asking; **the first time it's used anywhere else (another file, a command, a request), a card in the chat asks you, and nothing is filled in until you click** — for this once, or for the whole chat. Anything handed to something outside your computer's own tools, like the browser or MCP, always asks first, and sending to an address you haven't approved asks about the address first. When nobody is there to click (scheduled tasks), the step doesn't run. A command in an answer can be run with ▶ or copied even with a stand-in in it: the real value goes into a temporary script that deletes itself, and never appears on the command line or in your shell history. Sensitive words, by contrast, are always swapped back for work done on your computer (writing files, opening paths, searching, running commands). In answers, your sensitive words and personal details such as ID and phone numbers show as the original on your screen, while the model still sees the stand-in; keys stay as stand-ins on screen too. What that card looks like, and how keys saved in the vault are used, is in [Secret vault and company data protection](/en/docs/secrets); a value saved in the vault shows as `[VAULT:name]` wherever it turns up in command output.

The same page has "Send what you type as-is (no key masking)", off by default. Turn it on and what you type into the chat yourself goes to the model exactly as typed; secrets read from files and command output are still masked, and your sensitive words are still replaced.

When AI Composer puts its changes back into the editor, it also restores secrets from the original file on disk. If it can't, that file is left unchanged this time, and the Extensions channel of the Output panel says so — that change is yours to make by hand.

Detection follows rules, so it can't catch every possible secret. Images and voice aren't scanned.

## #A model's data path

Click the model name under the chat input to open the model list and rest the pointer on a model: the last line of the card that pops up is **Data path**:

It saysMeaningDirect to the model's maker (official API)Our server connects straight to the maker's official APIForwarded by a third-party API provider; the provider, and whoever runs the model behind it, can read the contentThere's one more company in betweenConfidential: end-to-end encrypted, only the hardware enclave can read itA model for confidential mode
The confidential kind goes with **Confidential mode**, found under Settings → **Privacy and security** — it only appears when the model list includes confidential models (the ones with a lock), or when it's already on. When it's on, only those models are used, and your code and chats are encrypted on your computer so that only that hardware enclave can read them; before each use the app verifies the enclave's hardware attestation itself and sends nothing if it doesn't pass. While it's on, hover translation, voice input, knowledge search (the PowerPoint, Word and Excel [template library](/en/docs/office-files) included) and images are unavailable.

Models you add yourself don't show a data path. **If code must never leave your computer**, add a model running on your own machine (a custom model whose address is `localhost` or `127.0.0.1`, such as Ollama or LM Studio): the chat requests go straight from this computer to it. Be aware, though: so that it also gets the full built-in instructions and tool descriptions, each step first sends that turn's request, encrypted, to our server to be assembled, and this computer then sends the result to your model — so the conversation does pass through our server. If you don't want that, turn on confidential mode (that step then sends only a content-free outline), or switch your data handling tier to On-premises only. If assembly can't reach the gateway, that step isn't sent in simplified form at all and retries on the next step — there is no simplified-prompt mode. See [Models](/en/docs/models) for how to add one.

## #Data handling tiers: if your code can't leave your company

A new account is asked two questions when it signs up: "What best describes your work?" and "Can the code and documents you work with be sent to outside AI services?" — the answer to the second is your data handling tier; **Skip for now** counts as Standard. You can change it any time under Settings → Privacy and security → **Work & data** (you need to be signed in), or under Settings in the web dashboard. The tier is saved on your account, so it follows you to any computer.

TierIn shortStandardEvery model is available. Most are reached through third-party providers, who can see what passes through.Zero retentionOnly models reached directly at their maker, confidential models, and models you run or connect yourself. Our servers keep none of your content.On-premises onlyOnly models on this computer or your company network, plus confidential models. Our servers only ever handle content-free skeletons or ciphertext.
Exactly what each tier switches off or asks about is shown in full under "What each option does" when you choose. Broadly: Zero retention switches off models reached through third-party providers, keeps no response cache and makes no long-chat summaries, turns off voice input, image generation, site publishing, skill sync and hover translation, and asks you every time before web search, reading web pages or using the browser; On-premises only also turns on confidential mode and lockdown, and switches off web search, page reading, the knowledge base and the generation tools, keeping only MCP services on this computer or your company network.

Our servers enforce their side of the rules for your account, whatever version of the app you run. On the desktop side, confidential mode, lockdown and inline completion are switched to match when you change tier, and you can still change them yourself afterwards; where your setting differs from what the tier asks for, Settings points it out.

If only part of the project — its core code — must stay away from cloud models while the rest keeps using them, you don't need a different tier: list those paths under Settings → **Privacy and security** → **Company data protection**. See [Secret vault and company data protection](/en/docs/secrets).

## #What our servers keep, and for how long

WhatWhat's in itHow and how longSummaries and archives of long chatsWhen a chat gets long, earlier parts are condensed into a summary and the original is archived, so the assistant remembers what came beforeEncrypted; deleted after 7 days without use; not made on the Zero retention and On-premises only tiersCache of complete answersIf the same request is sent again shortly after (say, a retry after a dropped connection), the previous answer is returnedEncrypted; up to 1 hour; not kept on the Zero retention and On-premises only tiersActivity logEach step taken, errors and crashes; secrets and sensitive words replaced first, and only the outline on the two strict tiers30 days; nothing is recorded once you turn it offSkills you writeThe skills you wrote yourself on the Skills pageKept with your account; deleted straight away when you switch to Zero retention or On-premises onlyBilling recordsWhich model, how many tokens, what it cost, when, and whether it failed — no conversation, no codeKept for billing and usage statistics, trimmed by total countSecurity logCounts only400 days

## #The public security log

The website's [security log](/en/privacy) shows, for everyone using Mr. Day One, what the AI did and what was blocked, updated every minute:

- four numbers at the top (last 7 days, all users): AI actions, Sent encrypted, Secrets kept back, Blocked;

- Latest activity grouped by the hour, and What each model did, one row per model with the route it takes;

- the page checks every record's fingerprint itself and says "Records intact — nothing has been changed";

- signed in, you can switch to Just mine, which only you can see.

The log has no accounts, no code and no file names; each model's activity in a minute is one line, so no single person's request can be picked out.

## #Signing out and removing devices

- In the app: the account menu → Log out, or Log out under Settings → Usage. It clears the sign-in on this computer; you'll need to sign in again to use AI.

- To cut a device off completely, open the Devices page of the web dashboard and click Revoke next to it. That device is asked to log in again on its next request. See Devices.

[Settings Where sensitive words and confidential mode are set](/en/docs/settings)[Secret vault and company data protection Save a key once and use it by name; keep core code from cloud models](/en/docs/secrets)[Models Pick a model, or add your own](/en/docs/models)[Devices See and remove signed-in devices](/en/docs/devices)[Credits and billing What's in your billing records](/en/docs/billing)

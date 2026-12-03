# Secret vault and company data protection
Keep the keys you use often in the system keychain so every chat can use them by name while the AI never sees the value; how it asks before using a key it read from a file; and how Company data protection keeps the core code you list away from cloud models.

On this page - Save a key in the vault
- Pasted a key into the chat? Save it with one click
- No purpose yet? You're asked once when it's used
- How the AI uses a saved key
- Keys read from files: it asks before using them elsewhere
- Company data protection: core code stays away from cloud models
After this page you can save an API key once and let every chat use it by name, without the AI ever seeing the value; and you can list your company's core code so cloud models never get it, while the rest of the project keeps going to cloud models as usual.

Both arrived in 0.14.27, and both live in **Settings → Privacy and security**. How keys are swapped for stand-ins before anything reaches the model, and what leaves your computer at all, is in [Privacy and security](/en/docs/privacy).

## #Save a key in the vault
- Open SettingsPress ⌘Ctrl, and click Privacy and security in the AI group of the left column.
- Find the Secret vault sectionThe Saved secrets row has three boxes: a name, a value and a purpose.
- Fill them in and click SaveWrite the name the way you'd name an environment variable, such as STRIPE_KEY, and paste the whole value — a multi-line private key works too. In the purpose box, say what the key is for, such as "DeepSeek key for the staging server"; the AI sees it next to the name. You see "STRIPE_KEY saved to the keychain", and a new row appears below: the name and a masked version on the left, the purpose box and Delete on the right.

- The value goes into this computer's system keychain; even this page can't read it back. Saving again under the same name replaces the value ("STRIPE_KEY now has the new value").

- Names use letters, digits and underscores, can't start with a digit, and can't be a system variable like PATH or HOME. The value needs at least 4 characters — anything shorter couldn't be masked in output.

- You can change a purpose any time: edit it in that row's box and click elsewhere, and you see "Saved what STRIPE_KEY is for". Changing a purpose doesn't touch the keychain, and replacing a value with the purpose box left empty keeps the old purpose.

- Don't put the key itself in the purpose: it's sent to the AI every time, so a purpose containing the key's value isn't saved.

### #Pasted a key into the chat? Save it with one click

When you give a key straight in the chat, a card appears at the end of the reply once that round is over (above the next-step box, if there is one): **Save the key you gave in chat to the vault?** The name and purpose on the card are guesses: if you wrote `STRIPE_KEY=…` it uses that; a prefix it recognises gets the usual name (such as `OPENAI_API_KEY` or `GITHUB_TOKEN`); if you said whose key it is ("my deepseek key", "for SiliconFlow", "the server's root password"), it's named after that (`DEEPSEEK_API_KEY`, `SILICONFLOW_API_KEY`, `SERVER_PASSWORD`) and the purpose names the service; only when none of that is there is it `API_KEY`, with the purpose left for you to write. If the vault already holds a key from the same service, the purpose isn't filled in for you — the box asks how this one differs from the other. Change anything right there if it's wrong.

OptionWhat happensSave to vaultEvery chat can use it by name; no need to paste it againDon't saveIt only works in this chat
Not clicking means not saving, and you can just carry on typing. Each key is offered once, at most three per round; a key already in the vault isn't offered again; something that doesn't look like a key (a short password mentioned in passing) isn't offered, and neither is anything in a scheduled task.

### #No purpose yet? You're asked once when it's used

For a saved key with no purpose whose name doesn't say which service or which one it is (`API_KEY_2`, say, or two keys from the same service), the AI asks you before using it instead of trying keys one after another. Once you've told it, a card appears at the end of that round: "What is API_KEY_2 for?", filled in with the service you named and the address it was sent to this round. Click **Save** and it becomes the purpose, so every later chat knows. You're asked once per chat; with **Not now**, you'll be asked again the next time another chat uses it. A name that already says which service it's for (such as `GITHUB_TOKEN`) isn't asked about.

## #How the AI uses a saved key

- It only knows the names and purposes. In every chat it's told which names are in the vault and what each is for; the values never reach the model or the chat history. With an empty vault, that line takes up nothing at all.

- Only what a command names. It writes $STRIPE_KEY in a command ($env:STRIPE_KEY in PowerShell), and this computer sets only the keys that command names as its environment variables — none of the others.

- Output is masked before it comes back. Wherever the value shows up in a command's output, it reads [VAULT:STRIPE_KEY] — on the tool card and in the result handed to the AI.

- New chats can use it straight away, with no pasting.

- With Approve before changes on, sending it to an address you haven't approved asks you first, with the same card described in Privacy and security; with it off, it goes out without asking.

Where it can't be used:

- Only the commands it runs (including tasks it starts in a new terminal) know these names. Tools such as HTTP requests don't expand them: a step that uses one isn't sent, the card says "Not sent: this tool can't use vault names", and it's told to use a command such as curl instead.

- Terminals you open yourself don't have these variables.

- In a remote workspace they aren't available: the commands run on another machine, which can't reach this computer's keychain.

- A name that's in the list but whose value the keychain no longer has (deleted in the system, say): the command doesn't run, and it's told to ask you to save the key again under Settings → Privacy and security → Secret vault.

## #Keys read from files: it asks before using them elsewhere

When it reads a file such as `.env`, the keys in it are swapped for stand-ins before the model sees them, too. The stand-ins still work: at the moment a step actually runs, this computer puts the real value in, and swaps the stand-in back afterwards.

With Approve before changes off (the default), none of the cases below asks — the real value is simply put in (0.14.30 and earlier asked even with it off). With it on, whether it asks depends on where the key came from:

Where the key came fromWhere it's usedAsks?You gave it in the chatCommands, file writes, Git and databases on this computer, and HTTP requestsNoRead from a file or command outputWritten back into the file it came fromNoRead from a file or command outputThe first time it's used anywhere else (another file, a command, a request)YesAnywhere, your sensitive words includedHanded to something outside, such as the browser, MCP or another appYes
When it asks, a card appears above that step: **Allow AI to use the secret from .env in this step?**, with the step itself below and each key shown as a small tag such as "Key 1".

OptionWhat happensAllow onceOnly this step; you'll be asked next timeAllow for this chatWon't ask again for it in this chatDenyThis step won't run

- Keys only count while the card has the focus: 1 2 3 pick directly, ↩Enter picks the highlighted option, Esc denies. If you're typing in the message box, the card doesn't take the focus, so a stray Enter can't answer it for you.

- After you allow it, a line "Allowed use of …" appears above the step; open it and it says "The real value is swapped in on this machine for this step only. The model still sees a placeholder."

- If the step would also send to an address you haven't approved, it asks about the address first; allow it there and this card doesn't ask a second time.

- One conversation shows one card at a time: when several steps need a key at once they queue up, and once you pick Allow for this chat, queued steps using the same keys don't ask again.

- When nobody is there to click, such as in a scheduled task, the step doesn't run and the card says "Not used: nobody here to confirm".

- After the app restarts, older stand-ins can't be turned back into real values (those are only kept in memory): the step doesn't run, and it's told to read the file again.

## #Company data protection: core code stays away from cloud models

Off by default. Off is the usual behaviour: keys, passwords, sensitive words and personal details are replaced with stand-ins before anything goes to a model, and business code is sent as normal. On adds two layers. Masking gets stricter: passwords in config files that are only letters with no digits (like `password: mysecretpw` in YAML) are replaced too; now and then an ordinary config value gets a stand-in as well, and the AI can still use it. And cloud models get nothing from the paths you list: work on those files goes to a local or intranet model you choose, and everything else keeps using cloud models.

If you turn it on without listing any paths, the only extra protection is the stricter masking, and the settings page says so: "No paths listed yet, so the only extra protection is the stricter masking. To keep whole files away from cloud models, list them in this box."

- Open the project firstThe list is saved in the project. With no folder open, the section only says "Open a folder first: the list is saved in that project."
- Turn on Protect company dataSettings → Privacy and security, the Company data protection section at the top. Two more rows appear below it.
- List the paths to protectPaths cloud models can't see takes one path per line, written like .gitignore — for example src/pricing/ or *.secret.py. It saves when you click out of the box, because saving walks through those files and fingerprints every line. Below it you see "N paths protected, M lines fingerprinted, K lines replaced since launch."
- Choose the model for core workModel for core work lists only local and intranet models. If there are none yet, add a custom model from the model menu with a local or intranet address (see Models). With Not selected, work on these files is refused — it never falls back to the cloud.
While it's on, these work together:

RouteHow it's stoppedReading, editing or searching these filesThe file tools return no content and the tool card says "Core zone: not sent"; search, Git and code diagnostics results leave these paths outCommands (`cat`, `python` and the like)The system sandbox doesn't let them read these filesContent carried out some other way (command output, Git history, files open in the editor)Before a request leaves this computer it's compared line by line, and anything identical to a line in these files becomes `[CORE:file name]`In the editorAI completions, the Inline Assistant, selected code and files mentioned with `@` are stopped by path; the Inline Assistant says "This file is in the core zone, so it isn't sent to a cloud model."Changing these filesThe cloud AI hands the job to the local or intranet model you chose; all that comes back is which files changed and whether the tests passed
- Files over 8 MB have no fingerprint; the file tools and the sandbox still refuse them.

- The list is saved in the project's .mrdayone/settings.json (the corePaths entry), so it travels with the repository and everyone who opens the project gets the same list. The switch is stored on each person's own computer, so everyone has to turn it on themselves. If a project has a list and your switch is off, those files are still sent to cloud models: the settings page says "This project declares N company core paths, but they aren't in effect. Turn on the switch above to protect them.", and opening the project shows a reminder once.

- If no part of the project may go to the cloud, switch to the On-premises only data handling tier — see Privacy and security.

[Privacy and security What leaves your computer, and what's swapped out before sending](/en/docs/privacy)[Login autofill Site and app passwords live in the keychain too](/en/docs/site-login)[Models Add a local or intranet model](/en/docs/models)[Settings The other switches on the Privacy and security page](/en/docs/settings)

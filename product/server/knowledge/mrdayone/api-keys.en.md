# API keys
Let your own programs and scripts use the models, image generation and search in your Mr. Day One account — open a key by asking in a conversation, change or revoke it in the account center, set a monthly cap, and let programs open sessions in Mr. Day One on your computer (off by default).

On this page - Create a key
- Use it in a program
- What a key can do
- Monthly cap
- Let programs open sessions on this computer
- Run the agent on your own machine: the Mr. Day One SDK
Programs and scripts you write yourself can call the models, image generation, speech-to-text and search in your Mr. Day One account: open an API key and put it in the program's environment. It's billed to this account. After this page you'll be able to create, change and revoke keys, give them a monthly cap, and let a program open sessions in Mr. Day One on your computer and hand them tasks.

## #Create a key
Ask in a conversationIn the account centerIn **Agent** mode, just say "open an API key called my-script with a monthly cap of ¥50".

- A dialog titled Your new API key appears. The full key is shown only this once, together with the API base URL and the environment variable to put it in (MRDAY_API_KEY). Click Copy, then Done.

- A card stays in the conversation: the key's name with most of it masked, what it can do, and its monthly cap. Show key on the card brings the full key back for 15 minutes, while the app stays open; after that it reads "The full key is shown only once".

- The full key only ever appears in that dialog — it isn't given to the model, which only knows the key's name and the masked part.

- Creating a key and listing your keys don't ask for approval; changing a key's cap or permissions, or revoking it, asks you first.

- When it's building a program for you that calls Mr. Day One, it opens a key on its own and says so in its reply. Say "put it in .env" and it writes the key straight into the project's .env (MRDAY_API_KEY plus the endpoint in MRDAY_BASE_URL) and, in a Git repository, adds the file to .gitignore — it still never sees the key. It only writes .env-style files, never source files or .env.example.

- You need to be signed in.

In the app, go to Settings → **Usage** and click **Manage API keys** in the **API keys** row, or open `https://code.mrday.one/dashboard#api-keys` in a browser.

- Click Create key, tick what it may do (the defaults are already ticked) and, if you like, fill in Monthly cap (¥).

- Each key has a card showing "This month … · cap …" and when it was last used; keys opened in a conversation are marked Opened in a conversation.

- The page shows the API base URL.

## #Use it in a program

The base URL is `https://code.mrday.one/v1`. The chat endpoint uses the OpenAI format and also accepts Claude's messages format. Send the key as `Authorization: Bearer ` (an `x-api-key` header, as Claude's official SDK sends it, works too).

BASH Copy
```
curl https://code.mrday.one/v1/models -H "Authorization: Bearer $MRDAY_API_KEY"
```
`/v1/models` lists the models you can use. Listing them is free and doesn't count toward the monthly cap.

## #What a key can do

When you open a key you choose which kinds of calls it may make. If you don't say, it gets everything except **Sessions on this computer**.

PermissionCan callCostModelsChat (OpenAI and Claude formats) and the model listPer token, the same as in the appImages and voiceImages, image edits (with reference images), speech-to-text, reading text in imagesImages and image edits per image, speech-to-text per call; not open to keys until it has a priceSearchKnowledge search, dependency freshness, free asset searchFreeBalance and usageYour account balance and usageFreeRun the Mr. Day One agent (SDK)Run the agent on your own machine with the Mr. Day One SDK or the `mrday` command (needs **Models** too)Billed by token; counts toward the monthly capSessions on this computerOpen sessions in Mr. Day One on your computer, send messages, read what it didBilled; **not** given by default

## #Monthly cap

- The cap runs by calendar month in UTC, and only paid calls count toward it. Once it's reached, free calls such as checking the balance still work.

- The cap is in ¥: the account center takes it as Monthly cap (¥), you state it in yuan when you open a key in a conversation, and the card shows yuan too.

- An account can have at most 20 active keys at once.

- What keys spend is charged to this account and shows up as described in Credits, usage and billing.

## #Let programs open sessions on this computer

A key with the **Sessions on this computer** permission can open sessions in Mr. Day One on your computer, send them messages, and read what they say and do. The permission alone isn't enough — you also switch it on here:

- Turn on the switchSettings → Usage → API sessions → Let API keys open sessions on this computer, off by default. It only works in the desktop app, signed in. The line under the switch says whether it's connected.
- Choose how far it may goWhat API sessions may do has three settings: Read only (the default) reads files and answers without changing anything; Ask me before changes; and Make changes directly. Whichever you pick, reading or writing outside the session's folder and running commands outside the sandbox always ask on this computer first.

- Sessions opened through the API show up in the sidebar, so you can watch what they do. At most 4 run at once.

- A session's folder must be one already opened in the app; if none is named, the one currently open is used.

- A key only sees and controls the sessions it opened. Sessions you opened yourself are never visible to the API.

- What goes back to the program is the conversation text, which tools were called, and the beginning of each tool result — not the model's thinking.

- Turns the program starts are charged to that key's month and stop when the cap is reached; anything you type into that session yourself isn't charged to the key.

- Turning the switch off cuts the connection immediately.

- The session endpoints live under /v1/sessions: open a session, send a message, read its events, stop it.

## #Run the agent on your own machine: the Mr. Day One SDK

To put Mr. Day One in a Telegram bot or a scheduled script, or have it work on a server, use the Mr. Day One SDK. The agent runs on the machine where your program runs — it reads and edits files there, runs commands and searches the web, and streams its answer as it writes. It is the same agent as in the app, billed to this account, and it keeps working when your own computer is off. Like the API, it's open to Basic, Power and Ultra members only: without a membership, every step stops on the `plan_required` error.

BASH Copy
```
npm install https://code.mrday.one/sdk/mrdayone-sdk-0.1.3.tgz
export MRDAY_API_KEY=sk-michael-…
npx mrday -p "What errors are in logs/app.log today?"
```
JS Copy
```
import { query } from "@mrdayone/sdk";
for await (const ev of query({ prompt: "Find why last night's job failed and fix it", options: { cwd: "/srv/app", sessionId: "ops" } })) {
  if (ev.type === "text") process.stdout.write(ev.delta);
}
```

- The package is served by Mr. Day One itself, from the same address as the API, not from the npm registry. Your package.json records it as "@mrdayone/sdk": "<the address above>", and you still import "@mrdayone/sdk". Published versions never change; the newest version and its address are at https://code.mrday.one/sdk/latest.json.

- The key needs Models and Run the Mr. Day One agent (SDK); new keys have both.

- Without a model (model, or the MRDAY_MODEL environment variable) it uses Mr. Day One's default model, the same one the app opens with.

- By default it asks your program (canUseTool) before changing files or running commands, and does nothing without a yes; it never touches paths outside the working directory. acceptEdits lets it edit files directly, bypassPermissions allows everything, plan is read-only.

- The same sessionId continues the conversation, across restarts; one per Telegram chat is enough.

- From other languages, run mrday -p "…" --output-format stream-json and read one event per line.

- The package includes a complete Telegram bot: one conversation per chat, the reply streams by editing the message, and only your own chat may change things.

- It connects MCP servers, local (started by a command) or remote (an HTTP address), and their tools become the agent's; from the command line, mrday --mcp-config mcp.json in the format other tools use.

- You can add features: your own tools (say, looking up your orders), a different way of running a built-in tool (say, your own search), which tools are on, your own instructions, and hooks that change what it receives and what tools return. It is all options — you don't need, and don't get, Mr. Day One's source; its instructions stay on its servers, and a reply that starts reciting them is cut off.

[Credits, usage and billing Where a key's spending is counted](/en/docs/billing)[The web dashboard What else the account center does](/en/docs/dashboard)[Approvals and permissions What "ask me before changes" and "make changes directly" mean](/en/docs/approvals)

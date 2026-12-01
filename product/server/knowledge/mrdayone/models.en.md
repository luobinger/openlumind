# Models and credits
How to pick a model, read the prices on its model card, set reasoning depth and context window, turn on Ultracode, add a relay from the relay market or connect your own model, and choose automatically between your relays; how each request is priced, how free and members-only models are charged, and where the money comes from.

On this page - Pick a model
- Members-only models
- The model card
- Ultracode
- How a request is priced
- The "¥" in the app
- Free models
- Where the money comes from
- Add a relay from the relay market
- Connect your own model
- Gateway settings: choosing between your own relays
- Overview
- Relays
- Rules
- Automation
- Test
- Log
- Usage
Which model sits behind Mr. Day One is your choice. After this page you'll switch models, read every row of a model card, know how a request is priced and when a free model's free credits run out, and be able to add your own model — and have the app choose between your relays automatically, switching when one fails.

## #Pick a model
- Click the model name under the message boxIt's to the right of the mode button and shows the current model; before you pick one it says "Select model".
- Choose one from the listThe list is grouped. A green free tag on the right marks a free model (see below); a Members tag marks one that needs a membership or credit in your account (see "Members-only models" below).
- Click it and you're doneIt applies to the current conversation tab. The conversation so far stays; the next messages are answered by the new model.

- Each conversation tab remembers its own model; a new tab starts with the model you're currently using.

- To have one message answered by another model, use @ → Model in the message box (see Pointing with @); a message confirms which model is taking this round, and the next message goes back to your model.

- The model list comes from the service and can change at any time. The same model can appear in several groups: those are different routes, which may differ in price and speed, and the group you click is the one used.

- When the model you're using disappears from the list — the operator withdrew it or its group, or you deleted that custom model — every open conversation switches to a model that's still there (preferring the same group, or a newer version of the same model) and tells you which, without you opening the model menu. The same happens if your default model points at one that no longer exists.

### #Members-only models

Without a Basic, Power or Ultra membership, and with no credit in your wallet or plan, the Claude, GPT and Gemini models are dimmed in the list with a **Members** tag. Hovering says: "Available to Basic, Power and Ultra members, or with credit in your account (wallet balance or plan quota). Click to see how to unlock it." Clicking doesn't select it; it opens the card for getting a membership or topping up (see [Credits, usage and billing](/en/docs/billing)). With a membership or credit they work as usual.

## #The model card

Hover a model in the list and its card appears next to it. From top to bottom:

RowWhat it showsName and groupWith the model ID underneathDescriptionWhat the model is good atContext (上下文)How large the context window is. When there are several sizes to choose from it's a slider; drag it to the one you wantReasoning depthA slider such as Off / Low / Medium / High / XHigh / Max; which levels exist depends on the model. Models that can only switch thinking on or off say "Thinking (on/off only)"; models where it can't be set say "Not adjustable", with the reason underneath. Where Ultracode is available, the last notch is **Ultracode** (see below)Model pricePrices in ¥ "/ 1M tokens": Input, Output, cache write (缓存输入) and cache read (缓存读取). Models billed per call show "Per request" insteadData pathWho your content passes through; see [Privacy and security](/en/docs/privacy)

- Reasoning depth and context size are remembered per conversation: what you set for a model in this conversation applies to this conversation only, and other conversations or windows using the same model aren't affected. A new conversation starts with the level you last chose for that model.

- Higher levels think longer, run slower and cost more. At Max the card says: "Deepest level. May use excessive tokens resulting in long response times or overthinking. Use it sparingly, for the hardest tasks." The default level is fine for everyday coding; turn it up for hard problems.

- Choosing a larger context size enlarges the denominator of the context ring by the message box, and older context is compressed later (see Watching it work).

- Models you use through a relay or your own endpoint (see "Connect your own model" below) get a reasoning-depth slider whenever the public model catalogue lists levels for them, even if Mr. Day One doesn't sell that model itself; GPT-6, Gemini 4 and later get one even without a catalogue entry. The catalogue is looked up on your computer; the model name isn't sent anywhere.

### #Ultracode

The last notch of the reasoning-depth slider is **Ultracode**. Drag it there and, while this conversation uses this model, every substantive task gets a team of agents working on it — the most thorough answer, at a higher cost; on models whose reasoning depth can be set, it also thinks at its highest level.

- It applies to this conversation and this model only; pick any other notch to turn it off. While it's on, the model button under the message box shows Ultracode Thinking (just Ultracode for models whose reasoning depth can't be set).

- It needs Agent or Plan mode, and Dynamic workflows switched on under Settings → Agent → Workflows (it is by default). A local custom model needs you to be signed in, and with confidential mode on only local models can use it. When it isn't available, the card doesn't show that notch.

- To use it for one message rather than the whole conversation, write ultracode in that message (the Ultracode keyword setting on the same page, on by default).

## #How a request is priced

Every time it sends a request to the model, the request is settled on the real token usage reported by the model provider. There are four kinds of tokens, each priced at the matching rate on the card:

TokensWhat they arePriced at the card'sInputWhat's sent to the model for the first time: your words, files it read, tool results, built-in instructionsInputCache readContent sent before that hits the cache this time. The longer the conversation, the larger this part usually isCache readCache writeContent written to the cache this time, to be read at the cache price laterCache writeOutputWhat the model writes: replies, code, tool calls, and its thinkingOutput
Worth knowing:

- One reply involves several requests. Each time it calls a tool, it asks the model again once the result is in, and each request is settled separately. So what fixing a bug costs depends mostly on how many steps it takes and how much context each step carries. With Ultracode on it sends out several agents, and each of them costs money.

- The price on the card is the price you're charged. If the card says ¥1.8 / 1M tokens, using a million of those tokens takes ¥1.8 off your balance. Different groups (routes) may be priced differently. What each round really cost is on the stats line under the reply, in Settings → Billing, and on the usage page of the web dashboard.

- Images are charged per image. It has nothing to do with tokens: each image is charged on its own and added to the turn's cost as it arrives; resizing, converting or shrinking an existing image happens on your computer and isn't charged. See Generating images.

- There are small background requests too. Compressing a long context and tidying up what's worth remembering are requests you don't see a reply for, and they're billed as well. When a model that can't read images is given one, our service reads the text in the image for it, and that step costs nothing.

The calculator below uses today's model prices to show roughly what a round costs for the token counts you set, and how much each kind of token contributes:

Reading today's model prices…

IllustrationThese are the same prices the app's model card shows, and they are what you're charged: a card that says ¥1.8 / 1M tokens takes ¥1.8 off your balance for a million of those tokens. Routes and free quotas change the final figure. What each turn really cost is on the line under the reply in the app, in Settings → Billing, and on the dashboard's usage page.

## #The "¥" in the app

Model card prices, the stats line under replies, and the balance and spending under Settings → **Usage** and **Billing** are all shown in ¥ (balances and spending to three decimal places). It's one yardstick throughout: whatever the card says a model costs is what using that much takes off your wallet, and your balance doesn't move with exchange rates.

- With a custom model, the stats line shows what your relay charged for the step (see "Connect your own model" below), not anything we charged.

## #Free models

Models with a green **free** tag are paid for first out of the **free credits** you get every day:

- They're priced exactly like paid models, only measured to 0.001 credit — a request costs exactly what it costs.

- Free credits refill every day at 00:00 UTC (08:00 Beijing time); what you don't use doesn't carry over.

- Once today's free credits are used up, the free tag turns grey and gets struck through, and hovering it explains (in Chinese, even in the English interface) that this model is free but today's free credits are gone, so this request will come out of your membership quota or wallet, and that it refills at 00:00 UTC. Using it then is charged at the normal price to your membership quota or wallet.

- If a request costs more than the free credits you have left, what's left is used up first and the difference comes from your membership quota or wallet.

- Some models are free for members only: they appear only in members' lists, also tagged free, and hovering the tag says (in Chinese) that they're a members-only perk paid from the daily free credits.

## #Where the money comes from

You're usingFirstThenOne of the operator's member-free models (Basic, Power and Ultra members)Your member free allowanceYour membership quota, then your wallet balanceA free modelToday's free creditsYour membership quota, then your wallet balanceAny other modelYour membership quotaYour wallet balance

- When there's genuinely nothing left to pay with (no membership or its quota used up, and an empty wallet), sending a message brings up a card that says which case you're in and when it comes back, with buttons to get a membership or top up. See Credits, usage and billing.

- Requests are used first and settled after. When only your wallet is paying, it can owe at most ¥1 once the balance runs out (only if your wallet has paid for something in the last 24 hours); what you use is recorded in full, so the balance can go negative. Before each step starts, its cost is estimated from your last few steps: if that step plus the work still running in other windows would take the debt past ¥1, the step doesn't start — it waits while earlier steps are still running, and if there still isn't room it stops and asks you to top up. A top-up pays off the debt first.

- Membership, top-ups, ad mode and statements: Credits, usage and billing.

## #Add a relay from the relay market

The relay market lists reviewed relays that are connected to Mr. Day One. Pick one, tick its groups, and one click puts its models in your model list — no copying tokens.

- Open the relay marketThe last row of the model list, Custom models → My relays at the top right → Relay market. You need to be signed in.
- Pick a relayEach relay is one row: its logo, the makers of the models it sells, how many models and groups it has, its lowest input price per million tokens, and tags such as New, Owner takes payment and Paused. You can search relays or models, and filter by the ones you've used, by model maker, by price, or by Has free models.
- Tick groups and click One-click addOpen a relay. In its groups table, tick the groups you want (none are ticked when you open it; on a one-api relay an account can only be in one group at a time, so you can tick just one). The Multiplier is how much more that group costs than Mr. Day One (×1 is the same price); lower is cheaper. The models table is split by maker; a model sold in several groups takes one row showing the lowest price, and opening it shows each group's price.

- Each relay sets its own prices, and what's shown is what it actually charges, in ¥.

- With One-click add, Mr. Day One signs you in to that relay with your Mr. Day One account and creates one token per ticked group, saved as custom models, one group per "relay · group"; you can see and delete those tokens in My relays.

- By default you pay from your Mr. Day One wallet. Relays tagged Owner takes payment collect the money themselves: you top up on their site, and your Mr. Day One wallet can't be used there. The Payment row in the details says which applies, and Top up opens that relay's top-up page.

- A relay tagged Paused won't work even if you add it now; it works again by itself once it resumes.

## #Connect your own model

If you have your own API key, or run a model on your computer (Ollama, LM Studio and the like), you can add it to the model list. Click **Custom models**, the last row of the model list (with a gear in front; you need to be signed in). **Add Custom Model** has four pages on the left, each showing how far you've got (for example "Not added yet"):

PageWhat goes thereAPI**Model group name** (the name of this group in the model list); the **API protocol** — **OpenAI-compatible**, **Anthropic protocol**, **xAI Responses** or **Gemini native**; the **Base URL** (such as `https://api.example.com/v1`); the **API key** (some local services need none)Route**Connection type** (see the table below) and **Proxy (optional)**, HTTP proxies only; **Company's own endpoint**: when your data tier is On-premises only, this group is sent straight from this computer and never through our server (private network addresses count without ticking it)Models**Fetch Models** lists the models this provider has, in a table with model, input, output, context and test columns. Only ticked models go into the model list; you can search and select all. Names missing from the list can be typed below — several at once, separated by commas or semicolons — and added with **Add**. **Test call** sends each ticked model a real request of a few tokens, and the result appears on its rowPricing and contextOptional. The **Relay-wide multiplier** is this relay's price as a multiple of the official one, used for every model you haven't changed; the table has one row per model, the grey values are what will be used, and clicking a row lets you change that model's prices and context window
Click **Add** and they appear as their own group in the model list. If a page isn't filled in correctly, saving takes you straight to it. You can have up to 64 custom models in all.

About prices and context:

- Prices: fetching fills in each model's relay price, official price and multiplier; each model's input, output, cache read and cache write price can also be changed on its own, written as $5 or ¥30. Rows you haven't changed follow the relay's live prices; rows you have use yours. These prices are used to work out what your relay charged you (the relay-wide multiplier is also the one Gateway settings ranks by); we don't charge anything on this path.

- Context window: in tokens; you can write 128k or 1M. Left empty, it's taken from what the relay reports, then a platform model of the same name, then a public model catalogue; a leading ≈ means it was guessed from the name.

**Editing and deleting**: in the model list, click the gear next to the group's heading. The dialog opens on that group with the address, key and all its models filled in; click **Save Changes** when you're done, or **Delete this group** (it takes two clicks). **My relays** lists every relay you've added, including those from the relay market, where you can also edit, delete, or take a single model out of a group. Settings left behind by a deleted model, such as its reasoning level, are cleared too, and conversations using it switch to a model that's still there (see "Pick a model" above).

The **Connection type** decides how requests travel:

Connection typeHow it travelsWhen to use itForwarded through our servers (default)Our server connects to the relay with your key: fetching, testing and chatting all go out from the serverThe default for remote `https://` addressesConnect from this computerThis computer connects to the relay directly: fetching, testing and chatting all go out from here; to go through a proxy, enter an HTTP proxy such as `127.0.0.1:7890` under **Proxy (optional)**When the relay only accepts your own network and our server can't reach it. Addresses on your computer or local network (`localhost`, `127.0.0.1`, `192.168.…`) and any `http://` address can only use this one
Both get the full built-in instructions and tool descriptions: when connecting from this computer, each step first asks our server to assemble the instructions and tools, and then this computer sends the request to your address — so the conversation passes through our server for assembly, and with confidential mode on only a skeleton without the content is sent (see [Privacy and security](/en/docs/privacy)). When you're signed out it gets only a simplified prompt and is somewhat weaker; if the assembly step can't reach our server, that step also goes out with the simplified prompt and you're told once.

We don't charge for custom models — you pay your own provider directly — and they never carry a **free** tag. The stats line under each reply shows what your relay charged for that step, labelled in Chinese: 「中转」 ("relay") means it was worked out from the relay's published prices, 「自定价」 ("your price") from the prices you entered, and 「官方价」 ("official price") that the relay publishes no price for this model, so the official price was used (it may really be cheaper).

## #Gateway settings: choosing between your own relays

If you've added the same model through several relays (say three of them all serve claude-sonnet), Mr. Day One's server can choose between them for you: by price, in your order, by speed or by weight, moving on to the next one when a request fails.

- Open Gateway settingsClick Custom models, then Gateway settings to the right of the form's title. The back arrow at the top left of the dialog returns to the form.
- On Overview, turn on Let the gateway route between my relaysIt starts off.
- Pick a selection strategySee the Overview table below.
- Choose your custom model in the model list and send messages as usual
Once it's on, whenever you send a message with one of your custom models, the server looks for the same model across your relays, picks one according to your strategy, and moves on to the next when one of the error types you ticked comes back. Names that differ only by a vendor prefix, letter case, dots or dashes count as the same model automatically; names that really differ can be matched by hand under **Rules**.

- Custom models with the same address, the same key and the same protocol make up one relay, named after the group name you gave them.

- Only relays at remote https:// addresses that are forwarded through our servers take part. Local addresses are called straight from the app, not through our server, so they're left out.

- The relay you picked in the menu is always a candidate: switching it off, pausing it automatically, its active hours and the price cap below don't apply to it.

- Your keys travel encrypted with each request and are never stored by the server; the server only keeps track of each relay's successes, failures and speed, to rank them.

- Like any custom model, we don't charge for this.

Gateway settings has seven tabs: **Overview**, **Relays**, **Rules**, automation (its tab is labelled 自动化 even in the English interface), **Test**, **Log** and **Usage**.

### #Overview

SettingWhat it doesStarts asSelection strategy**Cheapest first**: by the price multiplier you gave each relay, lowest first. **In order**: the first relay is the main one and the rest are backups (set the order on **Relays** with ↑ ↓). **Fastest first**: by the time to first token the server has measured; relays not yet measured are tried once. **Split by weight**: each conversation goes to one relay chosen by weight, and stays thereCheapest firstSwitch to the next relay on errorsRate limited, Server error, Timeout or unreachable, Insufficient balance, Key rejected, Model not available — tick the ones that should make it move onAll tickedMax relays to try per request1 to 83Circuit breakerAfter a failure a relay is **Temporarily deprioritized**: moved to the back so others are tried first; if none of the others work it's still tried, so no request is refused because of it. You can set how many failures in a row it takes, how long it steps aside after a rate limit, how long after an error or timeout to start with (doubling with each further failure in a row), the longest it steps aside, and how long for the three kinds that don't fix themselves (balance, key, missing model)After 1 failure; 60 s after a rate limit, 30 s to start after an error, at most 600 s; 1800 s for those threePrice capRelays above this multiplier are left out of routingNo capOfficial $1 = how many CNYOnly matters when comparing a relay with a top-up rate filled in against one without7.2
This page also shows a few numbers: how many relays, requests today, today's success rate, tokens today, and how many relays are paused automatically. Below them, **Config check** points out, one by one, settings that won't work the way you probably meant.

### #Relays

One card per relay: the tick at the far left is **Include in routing**, followed by the name, address, protocol and number of models; the badges on the right show what kind of relay the check recognised, its balance, and **Auto-paused**, **Last check failed** or **Outside active hours** when they apply. Underneath, the server's record: success rate, seconds to first token and number of requests — a relay being skipped for a while after an error says **Temporarily deprioritized** with the reason — plus today's requests and tokens.

Per relayMeaningMultiplierThis relay's price relative to the official price — 0.5 is half price; empty means 1. Used for ranking, and for working out what your relay charged you (official price × multiplier) — it's the same number as the relay-wide multiplier in the custom-model formMy groupAppears once a check has read the relay's group multipliers: which group your key belongs to thereTop-up rateHow many CNY buy $1 of credit; leave it empty to skip the conversionWeightOnly with **Split by weight**Per-minute limit, Daily limitAt most this many successful requests; days count in UTCActive hoursSuch as `22:00-08:00`: used as a backup only during these hoursBackup onlyUsed only when the main relays have all failed or are all stepping asideMore limits and timeoutsToken limits per minute, day and month; requests per month; how many at once (many relays limit concurrency per key); and a first-token timeout (with backups available, a relay that hasn't started answering by then is passed over)NoteA line for yourself, such as "renew at month end"
A card can also expand the group multipliers (the cheapest group is tagged **Cheapest**) and the models this relay actually offers, with any model you configured that it doesn't have listed separately. At the bottom of the card are **Check**, **Test call**, **Edit** and move up / move down. **+ Add relay** at the top of the page and **Edit** on a card both open the custom-model form, and saving or cancelling brings you back to Gateway settings; **Check all** checks every relay at once.

**Check** connects to the relay straight from your computer, so your key never passes through our server. It recognises what relay software the site runs and reads its group multipliers, balance and the models it really offers, and times how long listing the models takes. Anything it can't recognise or read is said plainly, and you fill in the multiplier by hand. **Test call** also connects straight from your computer and sends each of the relay's models a real request of a few tokens.

### #Rules

- Per-model settings: give some models their own strategy, allow only certain relays for them, and name models to switch to, in order, if all of them fail. A model name can use * for any run of characters (like claude*); the first rule from the top that matches applies. Relays you tick are tried in the order you ticked them, and ticking none means any relay.

- Same model, different names: models recognised as the same are listed here; to match the rest, pick one name from each of two relays and click Count as the same.

### #Automation

SettingWhat it doesStarts asCheck frequencyDon't check automatically, every 15 minutes, every 30 minutes, every hour, every 6 hours. Checks only run while the app is open and gateway routing is on; **Check all now** checks every relay at any timeEvery 30 minutesNotify meA cheaper group appears (a deal) or a group gets cheaper; new models are added; unreachable or key rejected on two checks in a row; trouble in real requests (key rejected, insufficient balance, model not available, or 3 failures in a row); balance below the alert lineAll on, alert line $5Update the price automatically from the multiplier detected for "My group"When the site changes its prices, the next check picks it upOnPause a relay automatically when its balance drops below the alert lineIt's brought back after a top-upOnPause a relay automatically when it's unreachableIt's brought back once it reconnectsOff

- Paused relays aren't used as backups; if you pick one directly in the model menu it still works.

- Alerts appear in the app's notifications, and as system notifications too if you've allowed them. Recent alerts lists the latest. Group notifications (Webhook) can also send alerts to a Feishu / Lark, DingTalk, WeCom, Slack or Discord group bot, or any address that takes JSON; they're sent straight from your computer, and only while the app is open.

- Version history: the version before each change is kept (changes within a minute count as one, up to 30 versions); Restore to before this change brings one back.

- Import / Export: Export for teammates (copy) leaves out addresses, keys and group notifications; a teammate who has added the same sites (with their own keys) can import it, and each relay's settings are matched to theirs. Full backup (includes keys) includes the relays' addresses and keys, to restore everything at once on a new computer or after a reinstall — keep it to yourself.

### #Test

Pick a model first; all three tools below work on it:

- Routing preview: which relays the gateway would try this time and in what order, the model name sent to each and the effective multiplier, and which relays are left out this time and why.

- Trial run through the gateway: sends one minimal real request through the gateway with your current settings (no prompt or tools, just a few tokens) to show who the gateway picked, how many relays it moved through and who answered. It works even with routing switched off.

- Per-relay test calls: connects straight from your computer to each relay and sends each model a real request of a few tokens, to show whether it works right now, how fast, and what goes wrong.

### #Log

Every request sent through Gateway settings: which relays it tried in turn, what happened at each, who answered in the end, and how many tokens it used. The gateway records only relay IDs and model names — no addresses, keys or content — and keeps the latest 500 requests for 7 days.

### #Usage

Each relay's requests, tokens and success rate today and over recent days, plus this month's requests, by UTC day, counting only requests routed by the server (calls straight to local addresses aren't included); **Export CSV** saves it. Below, **How each model performs on each relay** lists success rate and average time to first token for each model on each relay, marking the ones currently stepping aside.

[Credits, usage and billing Membership, top-ups and statements](/en/docs/billing)[Watching it work The stats line and the context ring](/en/docs/watch-it-work)[Pointing with @ Switch model for a single message](/en/docs/at-mentions)[Privacy and security Data paths and local models](/en/docs/privacy)

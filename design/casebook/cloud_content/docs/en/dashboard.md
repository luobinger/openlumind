# The web dashboard
What each page of the web dashboard at code.mrday.one/dashboard is for — overview and usage, profile, data handling and language, plans and billing, integrations, devices, relay hosting, API keys and commission — plus the separate page for applying for security verification.

On this page - Opening the dashboard
- The sidebar
- Overview
- Usage
- Settings
- Model status
- API keys
- Security verification
- Connecting your relay
- Interface language
The web dashboard is your account on the web: see how much quota you have left and what each request cost, buy a membership or credits, manage where you're signed in, connect GitHub or GitLab, create API keys for your own programs, and get your invite code and withdraw commission. The desktop app and the dashboard share one account.

## #Opening the dashboard

Go to `https://code.mrday.one/dashboard` in your browser. If you aren't signed in there you land on the sign-in page first; use the same email as in the desktop app (see [Signing in](/en/docs/sign-in)).

Other ways in:

- On the website, mrday.one, click your picture or name at the top right → Dashboard.

- In the desktop app, Settings → Usage (the gear menu's Profile opens the same page): View my invite code in the Invite friends row opens Referrals under Commission in your browser, and Manage API keys in the API keys row opens the API keys page.

- On the card that appears when you run out of quota, See plans and Top up open the matching part of Plans & billing (see Credits, usage and billing).

- In the desktop app's chat box, type @ → GitHub (or GitLab); if you haven't connected yet, Connect GitHub opens the dashboard's Integrations page.

## #The sidebar

EntryWhat it's forOverviewHow much of your plan quota is used and when it refills, credit balance, daily free allowance, this week's use, your latest requestsUsageSpending by day, week, month or year, then your requests, newest firstSettingsName and picture, account details, data handling, plan details, interface language, sign outPlans & billingSubscribe, buy credits, redeem a code — see [Credits, usage and billing](/en/docs/billing)IntegrationsConnect GitHub / GitLab and see whether the desktop app is running — see [Connecting GitHub and GitLab](/en/docs/integrations)DevicesWhere this account is signed in — see [Devices and sessions](/en/docs/devices)API keysKeys for your own code and scripts — see [API keys](/en/docs/api-keys)CommissionOpens into four screens: Invite, Referrals, Settlements, Withdraw — see [Referrals and commission](/en/docs/referral)
Your picture and name sit at the bottom left of the sidebar; the **⋯** beside them is the account menu: Settings, Plans & billing, Devices, Language, Get the desktop app, Sign out.

The first time a new account opens the dashboard without having chosen a data handling tier, it asks two questions: what best describes your work, and whether the code and documents you work with can be sent to outside AI services. **Skip for now** on the first screen records the Standard tier and doesn't ask again; you can change it any time under Settings.

## #Overview

- Your included usage: the percentage used; on the right, how much you can use each week ("¥… per week", or "¥… included each month" for plans without a weekly cap); underneath, how long until it refills (or "Refills on your next request"), or the end date when there's no weekly cap. Without a membership it reads "None included on the free plan".

- The plan card: your plan's name, its price and period, and how long it lasts. With a monthly plan it says the day it renews or the day it ends, and the price is the one that will actually be charged next (right after moving to a lower plan, the card already shows the new plan's price). Its Plans & billing button takes you to the purchase page, which is also where you cancel or switch a monthly plan — see Credits, usage and billing.

- Credit balance: available whatever your plan.

- Daily free allowance: what's left today out of the daily amount; it resets every day.

- This week: what you've used this week (as used / cap when your plan has a weekly cap), and when it resets.

- Relays: only there if you've signed in to a third-party relay with Mr. Day One — one row per relay with its credit, what's been used and the number of requests; Charges takes you to the Integrations page for the details.

- Recent activity: your latest 6 requests; calls to your own custom models are marked custom.

## #Usage

Three figures at the top: spent all time, requests shown, credit balance.

Under them, **Spending** switches between **Day**, **Week**, **Month** and **Year** and shows what the selected period cost on platform models and on custom models, and the total. The bars show the recent periods; click one to look at that period instead. **By model** below lists which models the money went on, and **Numbers by period** opens the same figures as a table.

Then come your requests, with two tabs above them, **Platform models** and **Custom models**, 20 to a page, each with the time, the model, input and output tokens, and the cost.

- Each tab keeps only the most recent 200 requests; older ones are not listed, though they still count toward the all-time total.

- For requests paid from the free allowance, the cost column shows the free points deducted rather than an amount of money.

- "estimated" after a model name means that request's token usage was estimated.

- Custom models lists calls that went through your own relay with your own key. Mr. Day One charges nothing for them; the cost column works out what that relay charged at its published prices (tagged relay price), at the official price when it publishes none (official price), at the official price times your key's rate for a sub2api relay with no published price (official × rate), or at the price you entered for that model in the app (your price). With no price to go on at all it shows "—".

Amounts on the dashboard are in ¥, the same figures the app shows (see [Models and credits](/en/docs/models)).

## #Settings

- Profile: fill in First name and Last name and click Save changes. Click the picture to upload a new one — PNG, JPEG, WebP or GIF, cropped to a square, under 12 MB; Remove goes back to the lettered avatar. Your name and picture appear in the sidebar, and also on the website's rankings; without a name, the rankings show your email with its middle hidden.

- Account: Email, Account ID, Role, Member since, Last sign-in.

- Data handling: two drop-downs that save as soon as you choose. What best describes your work? lets Mr. Day One pitch its explanations and examples to your work; Data handling decides which models you can use and what our servers keep — the line under it says what the current tier does, and What each option does expands the details. The choice is saved to your account, and both the app and the dashboard follow it; see Privacy and security.

- Plan: Current plan, Renews or expires, Included quota ("¥… included each month"), Weekly cap ("¥… per week" or "No weekly cap").

- Language: the interface language is saved to your account. The desktop app switches to it too once signed in to this account, and so does the website when you're signed in there.

- Session: Sign out signs out this browser only; the desktop app keeps its own sign-in.

## #Model status

The dashboard has no model status page. Whether each model works right now, how many nodes serve it and how fast they are is on the website's [Model status](https://mrday.one/en/status) page — no sign-in needed; see [What's on the website](/en/docs/website). The old address `code.mrday.one/dashboard#models` forwards there.

## #API keys

Keys that let your own code and scripts call Mr. Day One, billed to this account. Click **Create key**, give it a name, tick **What it can call**, and optionally set a **Monthly cap (¥)**; the full key is shown only once, so copy it straight away. Each key shows what it has spent this month and when it was last used, and can be edited (**Edit**) or revoked (**Revoke**). You can also ask Mr. Day One in a desktop conversation to create one — it's the same set of keys either way. The open API and the SDK are for Basic, Power and Ultra members only; without a membership the page says so and won't create new keys. The full guide is [API keys](/en/docs/api-keys).

## #Security verification

Researchers and teams doing authorized security work — penetration testing, red teaming, vulnerability research, reverse engineering, incident response — can apply for security verification. Verified accounts can use models that aren't in the public model menu.

The application is a page of its own: once signed in, open `https://code.mrday.one/account/security/` (`https://code.mrday.one/dashboard#verification` takes you there too).

- Fill in About you and Your workFull name, role or title, organization and website (the last two are optional); tick one or more types of work; and answer What will you use the models for? and Who authorizes this work? — the more specific you are, the faster the review.
- Tick I agree to the commitments above, then Submit applicationYou commit to using these models only against systems you own or are explicitly authorized to test, and not to build or deploy malware against others, attack critical infrastructure, or target people.
- Wait for the reviewThe result is emailed to you, and the page shows Under review, Verified, Not approved or Verification revoked. You can Withdraw application before it's reviewed; if it's not approved you can revise it and apply again (there's a limit on applications in any 30 days).
Once verified, the page lists the models reserved for verified users; they're already in your Mr. Day One model menu — reopen the menu to see them. Your answers are used only to review the application and are seen only by the people who review it. Verification can be revoked if your use goes beyond what you described.

## #Connecting your relay

If you run a one-api, new-api or sub2api relay, you don't connect it in the web dashboard: in Mr. Day One, tell the assistant "connect my relay" with the relay's address. It registers the relay and opens a window: create a token in your relay's own admin panel (the window says where; for new-api, which permissions to tick) and paste it in, and the relay is connected. Mr. Day One never asks for your account password, and the token stays in that window — the assistant never sees it. To disconnect later, delete that token in your panel. For sub2api, use the admin API key in the legacy full-access key section; sites installed fresh on sub2api 0.2.19 or later don't have that section and can't be connected yet. Once it's connected, Mr. Day One users can sign in to your relay with Mr. Day One, and the relay shows up in Mr. Day One's relay market with the models your relay itself sells: Mr. Day One reads your own channels, models and prices from your relay every minute and lists them as they are — the price is your relay's price, and when you change it in your admin panel the market follows within a minute. Mr. Day One takes no cost price for what you sell, so there's no deposit and nothing to top up, and the relay never owes anything. By default users pay with their Mr. Day One wallet: their credit on your relay is their own wallet, what they spend goes to the relay's settlement account, and Mr. Day One pays out what you earned on a fixed cycle (by default Monday to Sunday is one period): once a period ends, its earnings are held for 7 days (refunds for overcharge complaints come out of it), then a statement is issued and paid to the payout details you set, and you get an email with the payment method and transaction reference. If a period's payout is below the minimum, it rolls into the next one. To set your payout details, tell the assistant "set my payout details" and fill in the form that opens with a WeChat / Alipay payment QR code or a bank card (card numbers and QR codes are entered only in that form — the assistant never sees them); if you haven't set them yet, the assistant reminds you when you look at your relays, and you also get an email when a statement is waiting. If you'd rather take payment yourself, tell the assistant "let users pay me directly" (you can give the page where they pay; otherwise your relay's own top-up page is used): users then top up on your relay and pay you directly, their Mr. Day One wallet isn't used there, and there's nothing for Mr. Day One to pay out. You can switch back to wallet payment as long as no Mr. Day One user still has a balance on your relay that they paid you. Float you topped up before can still be moved back to your wallet. Checking status and what the market lists, what has been paid out and what's waiting, how users pay, pausing or removing the relay are all done by asking the assistant too.

## #Interface language

The dashboard comes in English, 日本語, 한국어, 简体中文, 繁體中文, Deutsch and Español. It shows English until you choose; change it under Settings → Language or from Language in the account menu. The choice is saved to your account, so signing in on another computer brings it with you.

[Credits, usage and billing How quota is spent and where to buy more](/en/docs/billing)[Devices and sessions Remove sign-ins you don't recognise](/en/docs/devices)[Connecting GitHub and GitLab Let @ offer your repositories](/en/docs/integrations)[Referrals and commission Invite codes, commission and payouts](/en/docs/referral)[API keys Calling Mr. Day One from outside the app](/en/docs/api-keys)[Skills and slash commands Built-in skills such as penetration testing and reverse engineering](/en/docs/skills)

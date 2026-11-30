# Credits, usage and billing
What membership quota, the member free allowance, credit balance and daily free points are and in which order they're spent; what you see when you run out; where the app and the web dashboard show what's left and where it went; how to subscribe, buy credits by card and redeem a code, and how to cancel or switch a monthly plan; why custom models cost no quota, and why seeing ads doesn't reduce your token fees.

On this page - Where quota comes from
- Membership quota is released by the week
- More usage on Wednesdays and Fridays
- The order it's spent in
- When you run out
- How much is left
- In the app
- In the web dashboard
- Where it went
- Buying a membership or credits
- Redeeming a code
- Cancelling or switching a monthly plan
- Cancel
- Switch to another monthly plan
- Custom models cost no quota
- Relays you sign in to with Mr. Day One
- Ad mode doesn't reduce your token fees
Work done by the assistant is paid from your quota, which comes from a few sources: membership quota, the member free allowance, your credit balance, and the free points you get every day. After reading this you'll know how much you have left, where it went, and where to top up.

Amounts in the app are always shown in ¥. How a single request is priced is covered in [Models and credits](/en/docs/models).

## #Where quota comes from

Where it comes fromHow long it lastsWhat it pays forMembership quotaA subscription, a day pass, a plan codeUntil the membership endsEvery modelMember free allowanceOne share with every month of Basic, Power or Ultra you buyUsable while the plan is active; what's left carries over and stacks when you renewA few models chosen by the operator, which spend it firstCredit balanceCredit packs, a custom top-up, a credit codeNever expiresEvery model; with a membership, only once the membership quota is used upDaily free pointsGiven every dayReset to the day's amount at 00:00 UTC; unused points don't carry overFree models
How much each plan's member free allowance is appears under **Questions** at the bottom of the billing page ("What is the member free allowance?"). It isn't the same thing as daily free points: everyone gets free points and they refill daily; the member free allowance is only for those three plans and comes monthly.

### #Membership quota is released by the week

- Weekly quota: how much you can use each week, counted in 7-day stretches from the moment the plan starts; what you don't use doesn't carry over. Smaller plans can use all of it in the first week; larger ones release a share each week, always enough to use it all before the period ends. Each plan's weekly maximum is listed under Questions on the billing page ("Why is it released by the week?").

- Monthly quota: what's left of this membership period altogether, until it runs out. The weekly quota only paces how fast it's released; this is the amount that actually runs out.

- Once this week's quota is used up and the period still has some left, usage comes out of your credit balance. Before your next message the app tells you once — "This week's membership quota is used up — further usage comes out of your wallet until it resets …".

### #More usage on Wednesdays and Fridays

Some plan cards say "{n}× usage on Wednesdays and Fridays (daily limit applies)": all day Wednesday and Friday, Beijing time, membership quota is charged at 1/n of the usual amount. The extra you get each day is capped; past the cap that day is charged normally. Your credit balance isn't multiplied. Which plans have it, and the daily cap for each, are on the plan cards and under **Questions** on the billing page.

### #The order it's spent in

- The operator's member-free models: with a member free allowance, it's spent first; then membership quota and wallet.

- Free models: today's free points first; once those are gone, whether free models stop or carry on from your membership quota and credit balance is spelled out in the app's Free quota row.

- Everything else: membership quota first if you have a membership, and anything it can't cover comes from your credit balance.

### #When you run out

When there's genuinely nothing left to pay with — no membership or its quota used up, and an empty wallet — sending a message brings up a card whose title says what happened and when it comes back, such as "You're out of free credits until …", "You've used this week's membership quota — it resets …", "You've used this period's membership quota", or, when you picked a paid model, "This model needs a membership or wallet credit".

The card offers two options: **Get a membership** (or **Renew your membership** / **Move to a bigger plan** if you're already a member) and **Top up your wallet**, with the one it suggests marked **Recommended**. **See plans** and **Top up** open the matching part of the billing page in your browser. At the bottom is **Wait until …** when there's a reset time, or **Not now** when there isn't.

When your wallet still has money and only one quota pool is empty, the card doesn't appear; the app opens Settings → **Usage** so you can see which row ran out.

## #How much is left

### #In the app

Once signed in, open Settings → **Usage**. **Profile** in the menu under the gear at the top right of the title bar (your picture, in the new look) opens the same page.

At the top are your picture, your plan and its expiry date (or **No membership**), and a **Log out** button. Below that, the **Quota** section. The membership rows show **how much you've used, as a percentage**, not amounts of money; the bar fills from 0, turning yellow at 75% and red at 90%:

RowWhat it showsWeekly quotaThe share used this week, with when it resets underneath ("Nothing used this week yet" if you haven't used any); memberships started before November 1, 2026 and not yet renewed have no weekly cap this period and say soMonthly quotaThe share of this period's membership quota used, with the expiry date underneath, plus "{days}-day period" for plans whose period isn't 30 days; **None** without a membershipWalletYour credit balance in ¥, whatever your plan; with a membership it notes that it's used once this week's or this period's membership quota runs outMember free quotaOnly for members who have this allowance: the share used, with "Comes with your membership every month · free models use it first, then your membership quota or wallet" underneathFree quotaShown instead when there's no member free allowance: free points left today, with the number of points it resets to at 00:00 UTC (08:00 Beijing time) and roughly what that's worth in yuan, and whether free models stop or draw on your balance / membership quota once it's used up
The same page also has rows for **Invite friends** and **API keys**, and the **API sessions** switch — see [Referrals and commission](/en/docs/referral) and [API keys](/en/docs/api-keys).

### #In the web dashboard

The [Overview](https://code.mrday.one/dashboard#overview) shows the share of your plan quota used and when it refills, your credit balance, the daily free allowance and this week's use. See [The web dashboard](/en/docs/dashboard).

## #Where it went

Settings → **Billing**, right under **Usage**. **Billing** in the gear (picture) menu and typing `/cost` in the chat box open the same page:

- Three figures at the top: Balance, Last 30 days (spend and number of calls; while there's less than 30 days of history it says which day it counts from instead) and Total spent.

- Relays: only there if you've signed in to a third-party relay with Mr. Day One — see "Relays you sign in to with Mr. Day One" below.

- Daily spend: one bar per day; hover for that day's spend and calls. The peak is noted beside the title.

- By model: the share of the models you spent most on, with the rest grouped as Other.

- Activity: your latest calls, 10 to a page, with time, model, input, cache, output and cost. Calls paid entirely by free points are tagged free pts; calls paid partly by them, free pts + balance. Calls paid by ad credit before it was discontinued are tagged ad credit, or ad credit + balance when it covered only part; hover the tag to see how much it covered.

Amounts are in ¥, to three decimal places. The web dashboard's [Usage](https://code.mrday.one/dashboard#usage) page also shows spending by day, week, month or year, and lists your calls by time, keeping only the latest 200.

## #Buying a membership or credits

Open `https://code.mrday.one/billing` (**Plans & billing** in the dashboard sidebar). There are three tabs:

TabWhat's on itSubscription**Monthly plans**: each card gives the plan's usage ("Base usage" on the smallest, "{n}× base usage" above it) and what it includes — paying by card, "Billed monthly, renews automatically. Cancel anytime."; each higher plan starts with "Everything in …, plus:" and lists what it adds (for example bigger model discounts, a bigger member free allowance, more usage on Wednesdays and Fridays). The button is **Subscribe**; once you have a monthly plan, yours is tagged **Current** with a **Your current plan** button, and the others say **Switch to this plan**. **Day pass**: "Full paid quota for 24 hours"; some say "One per account, never renews". Below them, **Questions**: how the allowance is charged, why it's released by the week, how Wednesday/Friday usage works, what the member free allowance is, subscription or credits, and whether you can cancel anytimeCredits**Credit packs**: how much credit each adds, "Never expires"; the best value is marked **Best rate**. **Custom amount**: type an amount after the currency sign (1 to 100000) and click **Top up**RedeemType your code and click **Redeem**
Payment is by card, through Stripe. Monthly plans renew automatically each month and can be cancelled anytime. The bottom of the page says "Payments are handled by Stripe. Card details never reach this server."

- Click Subscribe, Buy or Top upThe button changes to "Opening Stripe…" and takes you to Stripe's payment page.
- PayCard details never reach Mr. Day One's server.
- Back on the result pageAfter paying you see Payment received: what was added — plan, quota and end date, or product, credit added and wallet balance — and what you were charged. It returns to your account after a few seconds, or click Go to my account.

- Card payments can take a few seconds to be credited; meanwhile the page says "Confirming with Stripe — this takes a moment."

- If you cancel on Stripe's page, you come back to "Checkout canceled. Nothing was charged."

- Buying again while your membership is still running adds the days and the quota on top — nothing you have left is replaced.

## #Redeeming a code

Codes are issued by the operator and take effect on your account immediately; the result appears under the **Redeem** button.

- Plan codes grant a membership for a number of days. If your membership still has time left, the days are added on top and the included quota is added to what you already have.

- Credit codes add credit to your balance; it never expires.

A mistyped code gets "That code is not valid."; one that's been redeemed before gets "That code has already been used."

## #Cancelling or switching a monthly plan

A **Monthly plan** is a Stripe subscription: it's charged to your card automatically each period, and every successful charge extends your membership and adds its quota again. A **Day pass** is a one-off purchase and never renews.

With a card subscription, the **Subscription** tab first shows **Your monthly plan**, with a line like "Basic renews on …", or, once it's set not to renew, "… ends on … and will not renew".

### #Cancel
- Click Cancel subscription on Your monthly planA dialog explains that the plan won't renew, that you keep it and its quota until the date shown, that nothing more is charged, and that you can undo this before then.
- Click Cancel at period endThe line now says the plan ends on that date and will not renew. Keep my plan closes the dialog without changing anything.
Cancelling only stops the renewal: the plan and its quota keep working until the end of the period you've paid for, and nothing more is charged. You can click **Resume renewal** any time before then.

### #Switch to another monthly plan

Click **Switch to this plan** on another plan. A dialog first says what you pay now, what you pay each month after that, and what happens to your current plan; **Continue to payment** takes you to Stripe, **Not now** closes it.

- The new plan starts the same day: you pay its full monthly price now, then monthly from today.

- Your old plan stops renewing. The period you've paid for isn't refunded and nothing more is charged for it; the quota and days it has left stay on your account.

- If you move to a lower plan, the old, higher plan still applies until its paid period ends.

- You're never charged for two monthly plans in the same month, and you can't buy a plan you're already subscribed to.

## #Custom models cost no quota

When you connect your own relay with your own key under **Custom models** at the bottom of the app's model list (see [Models and credits](/en/docs/models)), Mr. Day One charges nothing for those calls: no membership quota, credit balance or free points are spent — that relay bills you itself. So you can still see what they cost, the cost column in **Activity** shows what the relay charged: at its published prices (**relay price**), at the official price when it publishes none (**official price** — the relay may charge less), by a sub2api relay's own rule when it publishes no price (**official × your rate**), or at the price you entered for that model (**your price**); "—" when it can't be worked out at all. The **Custom models** tab on the web dashboard's Usage page lists the same calls.

## #Relays you sign in to with Mr. Day One

Some third-party relays let you sign in with your Mr. Day One account. Once you have, your credit on that relay is your Mr. Day One wallet, and what you spend on models there is taken from the wallet.

- A Relays section appears in the app's Settings → Billing and on the dashboard's Overview: one row per relay with the credit left, what's been used and the number of requests (the app also shows when it last synced).

- Recent charges are listed on the dashboard's Integrations page under Connected relays, each with the amount and the balance after it.

- Top up on the Mr. Day One side: credit added inside a relay is overwritten by the next sync.

- If a relay's billing stops matching Mr. Day One, it's paused and can't spend your wallet for now; its row says it's paused and why.

To use models sold by reviewed relays directly in the app, see the relay market in [Models and credits](/en/docs/models).

## #Ad mode doesn't reduce your token fees

With Settings → **Ad mode** on, sponsored messages related to the conversation appear while the AI works on a turn; how to turn it on and what is sent are in the **Ad mode** part of [Settings](/en/docs/settings).

Seeing ads earns you nothing: no credit, points, discounts or cashback. Clicking or closing an ad changes nothing, and your token fees are the same whether ad mode is on or off. The old **Ad credit** (ad revenue taken off your token fees) and the **Spend ad credit** switch have been discontinued; calls it paid for before then are still tagged **ad credit** in **Activity**.

[Models and credits How a request turns into cost](/en/docs/models)[The web dashboard Overview, usage and the other pages](/en/docs/dashboard)[Referrals and commission Friends pay, you earn commission](/en/docs/referral)[Signing in Which features need an account](/en/docs/sign-in)

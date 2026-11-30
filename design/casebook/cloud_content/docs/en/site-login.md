# Login autofill
When the AI hits a sign-in page on a website or in an app, this computer fills in the account and password from the system keychain and the AI only gets a reference; you enter them once in a pop-up, and after that it signs in by itself. How verification codes are fetched, what happens with QR-code logins, which pages never get a password, and when it stops and waits for you.

On this page - Signing in to a site for the first time
- After that: filled in and signed in for you
- Verification codes
- QR-code sign-in
- Where it fills, and where it doesn't
- When it stops and waits for you
When the AI works on a website or an app on your computer for you, it often gets stuck at the sign-in step. After this page you'll know how it signs in: the account and password live in this computer's system keychain, this computer types them straight into the page, and the AI only gets a reference — it never sees them. You enter them once; after that, whenever the login expires, it fills them in and signs in by itself.

Login autofill arrived in 0.14.26.

## #Signing in to a site for the first time
- Give it the task as usualFor example, "Go to our admin panel and export this month's orders." When it reaches a sign-in page it's instructed to use login autofill, rather than typing into the account and password boxes itself, clicking "Forgot password" or switching browsers to get around it.
- Fill in the pop-up onceA window titled Sign in to https://example.com appears: "Mr. Day One needs to sign in to https://example.com for you. This computer fills in the account and password directly — the AI never sees them." Enter the Account and Password; if the site uses two-step verification, you can also fill in Two-step verification key (optional).
- Click Sign inRemember it and sign in automatically next time (kept in this computer's system keychain) is ticked by default. It fills the details into the page, signs in, and carries on with what it was doing.

- While the pop-up is open, the round waits for you and the tool card says "Waiting for you to sign in…". ↩Enter in the account or password box is Sign in, Esc is Cancel; clicking outside the window doesn't close it.

- I'll do it myself: the window changes to "Sign in yourself, then click “Done, continue” and Mr. Day One picks up from there." Use it for QR codes, single sign-on, or when you'd simply rather type it yourself.

- Cancel: nothing is filled in and the card says "Sign-in cancelled". It's told not to find a way around it, and to stop at that step and tell you.

- Untick Remember it… and the details are used this once only; the next time that site needs a sign-in, you're asked again.

## #After that: filled in and signed in for you

For a site you've saved, the next time the login expires it takes the details from the keychain, fills them in and clicks sign in, without asking. If the page has a "Remember me", "Keep me signed in" or "Trust this device" box, it ticks that too, so you're signed out less often.

If the saved details don't work any more (the password changed, say), it's told to start the sign-in again and ask you to re-enter them; the window says "The saved login (a***@example.com) didn't work. Enter it again to replace it."

In the result the AI gets, the account appears only in masked form (like `a***@example.com`), along with whether the saved details or the ones you just typed were used, which boxes were filled and whether the form was submitted. Not a single character of the password.

## #Verification codes

When a page asks for a code sent by text or email, it first tries to get it itself, in this order:

- The site has a saved two-step verification key: this computer works out the current code on the spot.

- You turned on reading texts from Messages: it reads the texts that just arrived in Messages on this Mac (your iPhone has to be forwarding texts to it).

- You saved a mailbox for codes: it reads the mail that just arrived there.

For texts and email it only counts codes received in the last three minutes, and waits up to about a minute. The code goes straight into the page; the AI never sees it.

If none of that works, a **https://example.com needs a verification code** window appears: enter the code sent to your phone or email and click **Fill in**. Under **Let Mr. Day One fetch codes by itself from now on (optional)** in the same window you can switch on automatic codes:

OptionWhat it needsTwo-step verification key (optional)The letters the site gave when you turned on two-step verification, or an `otpauth://` linkRead SMS codes from Messages on this MacMac only; Mr. Day One has to be turned on under System Settings → Privacy & Security → Full Disk AccessRead codes from a mailbox**Email address** and **App password** (the one generated in your mail account's settings, not your web sign-in password); **Incoming mail server (optional; common providers are detected)**
Whatever you switch on is used right away, and from then on it fetches that kind of code by itself. There's one mailbox for codes, shared by every site. If it tried fetching the code automatically this time and failed, the window says why at the top: "Fetching the code automatically didn't work: …". Automatic codes are fetched and filled on web pages only.

## #QR-code sign-in

A QR code has to be scanned with a phone. If your Android phone is connected by USB (or an Android emulator is running) and signed in to the app that does the scanning, it can put a screenshot of the page on your computer into the phone's photo album, then open the scanner in WeChat, Alipay or a similar app on the phone, pick that picture from the album and confirm the sign-in. On iOS it can only put the picture into the iOS Simulator, not a real iPhone. If no phone is connected, or the app isn't signed in on it, it asks you to scan the code yourself. How to connect a phone is in [Phone simulator](/en/docs/phone-simulator).

## #Where it fills, and where it doesn't

- Websites: both its own automation browser and your own browser with the Mr. Day One browser extension can sign in this way (see The browser).

- Apps on your computer: while working in an app in the background, it can fill saved details into that app's account and password boxes and press Return. If the sign-in form is a web page inside the app (common in Electron apps), the background can't write into it, so it tries attaching to that page instead and, failing that, asks you to sign in yourself. See Controlling your computer.

- Only https sites and local development addresses (localhost, 127.0.0.1 and the like). Plain-http pages on the internet never get a password.

- Only the site it was saved for: just before filling, this computer checks the page's address again; if the page has moved to a different site (a look-alike phishing page included), nothing is filled in.

## #When it stops and waits for you

- A step only you can do: captchas, slider puzzles, face checks, QR codes and the like — it's instructed to put a question card in the conversation asking you to do it on the page. The round waits on that card, and once you answer it carries on, instead of saying one sentence and ending until you send another message.

- Runs with nobody there, such as scheduled tasks: no pop-up; the card says "No one to sign in". It says in its summary which site's sign-in it got stuck on and asks you to sign in once when you're back (tick Remember it… and it can sign in by itself from then on).

- With Approve before changes on: it asks before signing in to a website; signing in to an app counts as working in that app in the background, which asks the first time: "Let Mr. Day One see and use this app in the background?"; putting a screenshot into a phone's album counts as operating the phone, which asks once per device: "Let Mr. Day One operate this phone or emulator?". The setting is off by default, and while it's off nothing is asked.

[The browser Its own browser and yours, and when it uses which](/en/docs/browser)[Controlling your computer Working in an app in the background](/en/docs/computer-use)[Phone simulator Connecting a phone, starting an emulator](/en/docs/phone-simulator)[Secret vault and company data protection API keys for commands live in the keychain too](/en/docs/secrets)

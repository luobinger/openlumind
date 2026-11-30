# What's on the website
Everything on mrday.one — downloading the app, the demos on the home page, model status, the changelog, the security log, the rankings, these docs, the blog, the user agreement and privacy policy, plus languages, dark mode and signing in.

On this page - The top bar
- Downloading the app
- The demos on the home page
- Model status
- Changelog
- Security log
- Rankings
- Docs
- Blog and legal terms
- Languages
The website, `https://mrday.one`, is where you download the app, see what each update changed, read the public security log and look things up in the docs. Once you're signed in, one click at the top right takes you to the web dashboard.

## #The top bar

ItemWhat it isThe button at the far leftSwitches between light and darkProductThe home pageModelThe Model status page: whether each model works right now, how many nodes serve it and how fast they are (no sign-in needed — see Model status below)DocsThis manualPrivacyThe security logChangelogWhat each update changedRankingsWho used the most (needs you to sign in)LanguageSwitches the site's languageLog in / your picture**Log in** when signed out; once signed in, your picture and name, which open a menu with **Dashboard** and **Sign out**DownloadJumps to the download section at the bottom of the home page
In a narrow window the row folds into a menu at the top right.

## #Downloading the app

There are download buttons at the top and at the bottom of the home page. They come from the latest published release and show its version and the requirements underneath: macOS 13 or later takes the `.dmg`, Windows 10 or later (x64) the `.exe` or `.msi`, Linux (x64, Ubuntu 22.04 / Debian 12 and later) the AppImage, `.deb` or `.rpm`. Open the site on Windows and the Windows button comes first; open it on Linux and the three Linux packages come first, while other systems get one extra Linux (AppImage) button.

  Download for macOS  Download for WindowsmacOS 13+ · .dmg · Windows 10+ · x64 · .exe or .msi

If the download details can't be fetched, the buttons are replaced by "Download information is temporarily unavailable. Please try again." with a **Retry downloads** button. How to install and update is in [Install and update](/en/docs/install).

## #The demos on the home page

- How it works: when you scroll to this section, the editor writes some code into a sample project by itself. The interface, the streaming and the tool calls are the app's own code; the project and its terminal are a sandbox, not your computer.

- The toolbelt: scroll the row to pick a tool, and the editor below really runs it and shows the card it produces. Tools marked desktop only work only in the desktop app, and say so here.

## #Model status

[Model status](/en/status) lists every model in the Mr. Day One model menu, grouped the way the menu groups them; no sign-in needed. The numbers come from real requests and the page refreshes itself every 10 seconds; it pauses while its tab is in the background and catches up the moment you come back. When the latest status can't be read, a line under the title says so and the node cards keep the last numbers they had.

- Node cards: grouped the way the model menu groups them, one card per node — which model, which node, and how it's doing right now. The large number is time to first token (green under 2 s, orange 2–5 s, red over 5 s) and the signal bars beside it fill up the faster it is; below are output speed and how long ago it last succeeded, and at the bottom a strip of small bars, one per recent request: green succeeded, red failed. An unstable node's card is yellow, a down node's card is red and says why (for example Paused).

- Nodes: each model is served by several upstream nodes, numbered Node 1, Node 2 and so on. When one has trouble, requests move to the others automatically, so a model keeps working as long as one node is healthy.

- How status is decided: operational means a success in the last 15 minutes with no run of failures; down means five failures in a row, recent attempts that never succeeded, or paused; unstable means failures in a row within the last 15 minutes, under 70% success over the last 20 requests, or busy — a single failure doesn't count, since requests move to another node on their own. A node with no requests in the last 15 minutes shows Idle, never assumed healthy. Background checks count as requests too.

- Models marked Members need a membership — see Credits, usage and billing.

## #Changelog

The [changelog](/en/changelog) is the release notes for every version, newest first, in plain text:

- One release per row: on the left its version, date and product (desktop app, gateway, console, website); on the right the release's title and its changes. The newest desktop release is marked Latest — the one you can download from the site today.

- Each release's changes are grouped as New, Improved and Fixed.

- The row of products above lets you filter; All shows everything.

- Click a version for a link straight to that release, to send to someone.

Which release these docs describe is shown next to the docs directory; for anything newer, the changelog is the reference.

## #Security log

**Privacy** in the top bar opens the [security log](/en/privacy): what the AI did for everyone using Mr. Day One, and what Mr. Day One blocked, updated every minute; it never contains anyone's account, code or file names. From top to bottom:

- A line with the result of a check: the page recomputes the fingerprint of every record it loads, in your browser, and says Records intact — nothing has been changed when they all match. How is this checked? next to it explains the method.

- Four numbers for the last 7 days: AI actions, Sent encrypted (the share of desktop requests with the second layer of encryption), Secrets kept back and Blocked.

- Latest activity: plain sentences summarised by the hour — how many operations a model completed, what was blocked.

- What each model did: one line per model with its count, what it mostly did and its data path.

- If your code can't leave your company: what each of the three data handling tiers does, and where you choose one — when you sign up, and later under Settings → Privacy and security in the app or Settings in the web dashboard.

- Questions: whether your code leaves your computer, whether the AI can see your passwords and keys, whether it's safe on the way, what the servers keep and for how long, what Mr. Day One blocks, whether the log can be trusted, and what can't be promised.

Once you're signed in, two buttons appear at the top, **Everyone** and **Just mine**; **Just mine** shows the same page for your own account only, visible only to you when signed in, and this browser remembers which one you last looked at. Signed out, that spot says "Sign in to see just your own account's records." What each entry means and what the server keeps is explained in [Privacy and security](/en/docs/privacy).

## #Rankings

The [rankings](/en/rankings) rank accounts by real usage, and are only visible when you're signed in.

- There are two separate columns: By money spent (drawn from a balance or a plan) and By points spent (drawn from the free daily pool).

- Choose the last 24 hours, 7 days or 30 days; each page shows six accounts, and your own row is marked You.

- Every signed-in user can see the spending of every account on the rankings. An account appears with the name and picture set in the web dashboard; without a name, its email with the middle hidden. Change your name and picture under Settings in the dashboard.

## #Docs

**Docs** in the top bar is the manual you're reading. **Help → Documentation** in the desktop app opens it too, and so does **Open** in the Documentation row under Settings → **About**.

- The directory on the left is grouped into Get started, Editor, AI assistant, Automation, Website & account, and Reference; under it, a line says which desktop version the docs were written for.

- Press ⌘CtrlK — or / when you're not typing in a field — to search titles, sections and text; ↑ ↓ to choose, ↩Enter to open, Esc to close.

- Each page has an On this page list, and Previous / Next links at the end.

- Some pages embed pieces of the app itself: a window you can take apart, an approval sheet you can press, short films that play.

- The docs are written in English and Chinese; with the site in another language you read the English version, with a note saying so.

## #Blog and legal terms

- Blog: Blog in the footer's Product column.

- The footer's Get started column has the User Agreement and the Privacy Policy.

## #Languages

The site comes in nine languages: English, 简体中文, 日本語, 한국어, Deutsch, Español, Português, Русский and Français.

- On your first visit it picks one for you: a guess from the country of your IP address and your browser's language, checked once against your browser's time zone (a VPN moves your IP, not your time zone).

- Links the desktop app opens (such as Help → Documentation) carry the app's interface language, and the site switches to it and remembers it.

- Switch any time with the language button in the top bar or the row of language names at the very bottom; the address carries the language, as in mrday.one/zh-CN/. Once you've picked one yourself, your IP address and time zone no longer change it.

- Once you're signed in, if your account's interface language changes (in the app's settings or in the dashboard), the site switches to it. The other way round, changing the language on the site changes neither your account nor the app.

[Install and update Installing what you downloaded](/en/docs/install)[The web dashboard Managing your account on the web](/en/docs/dashboard)[Privacy and security What each security log entry means](/en/docs/privacy)[Referrals and commission Sharing your invite link](/en/docs/referral)

# The browser
The ways the assistant can use a browser — your own Chrome or Edge through the Mr. Day One browser extension, its own automation browser, your default browser, Firefox and Safari — when each one is used, how uploads and sign-ins work in your browser, and how to keep a flow as a test case or record it as a GIF.

On this page - At a glance
- Working in your own browser
- Installing the extension
- How it works in your browser
- Looking at your open tabs
- Its own automation browser
- Choosing the browser it automates
- Emulating conditions and checking for errors
- Handing a page to your default browser
- Firefox and Safari
- Desktop apps you are building
- Saving a flow as a test case
- What each step can check
- Not only web pages
- The report
- Recording a GIF
- Will it ask first?
The assistant has two browsers to work in: **your own browser** (once you install the Mr. Day One browser extension, it can work in the Chrome or Edge you are already signed in to), and **its own automation browser** (a separate browser that shares nothing with the one you use every day). After this page you will know which one it picks, how to ask for the other, and what each leaves behind on your computer.

## #At a glance

What you wantWhat it usesYour login?WhereRead, click and type on sites you are signed in to; with the extension installed, most web workYour own browser, through the Mr. Day One browser extensionYesChrome, Edge, Brave (plus Arc on a Mac); macOS, WindowsSee which pages you have openYour browser's tab list, through the extensionTitles and addresses onlySame as aboveWork that should stay separate: sign-up and checkout tests, throwaway accounts, bulk scraping, several pages at once; web work when the extension isn't installedIts own automation browserNomacOS, WindowsShow you a pageYour default browserYes — it is your own browsermacOS, WindowsCheck a page in Firefox or SafariA Firefox or Safari sessionNoFirefox: macOS, Windows; Safari: macOS only
While the extension is connected, web work happens in your browser by default, and you can see which page it is working on; only the separate-by-design jobs in the third row go to its own browser. When the extension isn't installed or isn't connected, web work goes to its own browser.

You don't need to remember any of this. Say what you want, and name the browser when you want the other one:

- "In my Chrome, where I'm already signed in, open the admin panel and read me this month's orders."

- "Use your own separate browser to open localhost:5173 and test the sign-up flow with a throwaway account."

- "Open that article you found in my browser."

 The screenshot it takes along with each step shows on that step's card as a picture; only when there's no screenshot does the card show the site's link card instead. These incidental screenshots aren't sent to the model at every step — only when it asks to see one — so long stretches of web work don't fill up its context quickly.

## #Working in your own browser

For anything that needs your login — a company admin panel, your email, any site you are already signed in to — it can work in **your own** browser. This goes through the Mr. Day One browser extension: you install it once, and from then on, whenever Mr. Day One and the browser are both open, the extension connects by itself. It works the same way on macOS and Windows.

- Chrome, Edge and Brave, plus Arc on a Mac. "Edge", "Microsoft Edge" and "msedge" all count as Edge; when Edge isn't connected, it walks you through installing the extension on Edge's own extensions page (edge://extensions).

- Safari and Firefox can't take this extension. When you say "in my Firefox" or "use Safari", it works in those browsers' own automation windows instead (see "Firefox and Safari" below), where none of your usual sign-ins are.

- Inside a page it can do everything its own browser can: real clicks and keystrokes, typing, Enter, scrolling, screenshots, waiting for pages to load, acting on numbered elements, several steps in one go, running page scripts.

- The browser's own pages (new tab, settings, the extensions page) and the extension stores are off limits to every extension, and so to it.

### #Installing the extension
- Open the browser's extensions pageType chrome://extensions in the address bar (edge://extensions in Edge, brave://extensions in Brave) and turn on Developer mode in the top-right corner.
- Drag the extension folder inDrag the Mr. Day One extension folder onto that page, or click Load unpacked and choose it. The folder is .mrdayone/browser-extension in your home folder; when the assistant needs you to install the extension it tells you where it is, and it can reveal the folder in Finder or File Explorer so you can drag it.
- Go back to Mr. Day OneThe extension connects within half a minute; there's no need to restart the browser. Click the Mr. Day One icon in the browser's toolbar to see whether both the native-messaging link and the Mr. Day One app show as connected (the popup is in Chinese).
Every time Mr. Day One starts it registers itself again with the browsers you have installed, so moving or updating the app doesn't break the link. In Google Chrome and Microsoft Edge it also registers the extension for installation from the Chrome Web Store: the next time the browser starts it installs it by itself, keeps it disabled and lets you know, and once you enable it, it connects. If you remove it from the extensions page, the browser doesn't install it again.

If your copy of the extension is out of date, the assistant tells you what to do based on how it was installed: if Mr. Day One's card on the extensions page has a reload button (a folder you loaded yourself), reloading or restarting the browser gets you the new version, and from then on it updates along with Mr. Day One; if there's no reload button, it came from the store, reloading and restarting won't change it, and the browser updates it by itself once the store has the new version — nothing for you to do.

### #How it works in your browser

- Its own window, not your tab. Each conversation gets its own window in your browser, and the pages it opens go there instead of taking over the one you are reading. The tabs it uses are collected in a blue tab group named "Mr. Day One". Two conversations working in your browser at the same time each keep to their own pages.

- You can see which page it is working on. That page gets a glowing blue border and a notice at the bottom centre — "Mr. Day One is working in this tab" — and a cursor moves to wherever it clicks; the extension's toolbar icon shows an "AI" badge. The border and notice let your clicks through, and they never show up in the screenshots it takes; after about 45 seconds with nothing new on that page they go away. The browser also shows its own bar saying that Mr. Day One is debugging the browser; when nobody is using it, the extension stops debugging and the bar goes away.

- The page you point at comes first. Say "this page" or "the one I have open" and it checks your open tabs to find it before doing anything, rather than opening a second copy.

- It only starts your browser to do something. It won't launch the browser just to see what you have open. If you ask it to do something and the browser you installed the extension in isn't running, it opens it normally, as if you had double-clicked the icon.

- It doesn't close your windows. It won't close the last tab in a window.

- Tabs are identified by the browser's own tab number, so closing or moving other tabs doesn't make it act on the wrong one.

- Uploading files from your computer. When the browser won't let the extension put a file into an upload box directly (extensions don't have Allow access to file URLs by default), it sends the file into the page and drops it into the same upload box instead, up to 1 GB at a time. The odd site that only accepts files picked by the browser itself may not react; for bigger files, or to use the browser's own upload, click Details on Mr. Day One's card on the extensions page and turn on Allow access to file URLs.

- Signing in: the account and password are filled in straight from the keychain by this computer — see Login autofill.

If you quit the browser or disable the extension, the connection drops: web work goes to the assistant's own browser in the meantime, and the extension reconnects by itself when you open the browser again.

## #Looking at your open tabs

With the extension connected, it can glance at what you have open before deciding whether to answer straight away, bring that tab to the front, or open a page of its own.

- It reads the title and address of every tab in each browser that has the extension connected, and knows which tab you are looking at.

- Read-only; if the browser isn't running, it will not start it just to look.

- It cannot read the page text this way.

- Without the extension, the card says the extension isn't installed and the assistant tells you how to install it, instead of reporting an empty list.

## #Its own automation browser

This is where separate-by-design jobs go, and where web work goes when the extension isn't installed.

- It opens a real browser window on your computer. The first time, it downloads Chrome for Testing in the background — a copy of Chrome made for automation (about 200 MB compressed, kept in Mr. Day One's own folder) — and uses a Chrome, Edge, Brave or Chromium already on your computer meanwhile; once the download is done it uses Chrome for Testing, unless you picked a browser in Settings. It is a separate program from your own Chrome, so clicking Chrome in the Dock or taskbar never lands you in it. If no usable browser is available at all, it tells you so.

- Which Chrome for Testing: if Google's version list can be reached, that day's stable version; if not (common in mainland China), the version set in the app — Chrome 157 in 0.14.28. If Google's download address can't be reached, it downloads from a mirror in China instead. Once installed, it checks at most once a day, downloads a newer major version in the background, and switches over when it isn't in use.

- The window runs on a separate browser profile: none of your cookies, sign-ins, bookmarks or extensions are there. That makes captchas more likely; if you sign in to a site in this window yourself once, it is remembered next time — or leave it to Login autofill. When it hits a captcha, the tool card says so. It's told to try clicking through first and, if it can't, to put a question card in the conversation asking you to click it in the window; the round waits on that card and carries on once you answer.

- If that profile is in use by another browser (when the development and release builds of Mr. Day One are both open, for example), it starts one on a throwaway temporary profile this time instead of opening window after window; the temporary profile has none of the sign-ins from this window.

- A minimized window doesn't slow it down: clicks don't wait tens of seconds.

- It can open development servers on your computer and your local network, and self-signed certificates don't stop it.

- Red numbers appear on the page: that is how it labels the things it can click, so it can click them by number.

- You can use the window yourself too, and it copes. If you click through to another page, every number from the old page is void: a step that uses an old number doesn't run (the card says Not executed), and it looks at the new page before choosing again; if part of the same page redraws and the numbers shift, it finds the original element by its name and acts on that, or doesn't act at all if it can't. If you close the tab it was using, it carries on in the tab you are looking at, or opens a blank one if none is left. If you switch to another tab, it keeps working in its own tab and doesn't pull you back.

- Each conversation has its own page, so two conversations never swap pages under each other. Subagents each open a window of their own, and those windows really run at the same time; a subagent closes its window when it finishes.

- It tidies up. When a conversation finishes and doesn't continue within 30 seconds, the windows it opened are closed; when no conversation is using the browser, the whole automation browser is closed too, and it opens again next time with your sign-ins still there. While the browser is in front — you are looking at it — it is left alone.

- When all it needs is a screenshot of a page, it takes one with an invisible browser, each time on a temporary profile that's deleted afterwards: your own Chrome or Edge being open doesn't get in the way, and several screenshots at once don't knock each other out. If a request on the page never answers, it stops loading after a time limit and captures what's there.

### #Choosing the browser it automates
- Open the browser settingsGo to Settings → Computer use and click Open on the Browser & computer automation row. The Browser & Computer Automation panel opens.
- Pick one under Automation browserIt lists the copies of Chrome, Edge, Brave and Chromium installed on this computer, plus Chrome for Testing once it has been downloaded. The default is Auto-select: Chrome for Testing if it is installed; otherwise your system default browser if that is Chrome, Edge, Brave or Chromium; otherwise the first one installed, in the order Chrome, Edge, Brave, Chromium. On Windows, a system default that's still the built-in Edge doesn't count as your choice: if Google Chrome is installed, it uses Chrome.
- That's itThere is no Save button, and the choice survives a restart. Once you pick a browser explicitly, it sticks with it and doesn't switch to Chrome for Testing.
 In the same panel, the **Browser extensions** box takes one **unpacked** extension folder per line, loaded when the automation browser starts. With Chrome selected these are ignored (the panel warns you); use Edge, Brave, Chromium or Chrome for Testing if you need extensions.

### #Emulating conditions and checking for errors

In the automation browser it can do more than click and fill. You can ask it to:

- switch to dark or light mode, to check both colour schemes;

- go offline or slow the network down (slow 3G, fast 3G, 4G), to see loading states, skeletons and what errors look like;

- change the time zone, the language, the location, or the browser's identity string (User-Agent);

- show only the errors and warnings in the console, and only the failed and slowest network requests;

- answer certain requests with a fake response (a 500, say) or make them fail outright — to see what the page does when an API is down, or to shut out third-party services;

- save the page as a PDF (landscape if you like);

- wait until the page stops making requests before carrying on, instead of waiting a fixed few seconds.

Emulated settings belong to that tab and survive navigating to another page. In 0.14.10 most of these never actually reached the browser (asking for dark mode left the page as it was); they work from 0.14.11 on.

## #Handing a page to your default browser

When you only need to look at something — an article it found, a page it just built — it can pass the address to your computer's default browser; the card says it was opened in your browser.

- No automation window opens; it is your own browser, with your sign-ins, extensions and bookmarks.

- It works even if your default browser is Safari or Firefox.

- Only http and https addresses are accepted.

- It cannot see a page opened this way. To read or click, it needs one of the two browsers above.

## #Firefox and Safari

When a page needs checking in Firefox or Safari, it can open a session for that browser. When you say "in my Firefox" or "use my Safari", this is also where it works — without your usual sign-ins and cookies (Safari keeps its automation window apart from your everyday browsing):

- Firefox: if a Firefox with a debugging port is already listening, it connects to it; otherwise it starts its own, on a separate profile that never touches your everyday one, and it never quits and restarts the Firefox you are using. Dark-mode emulation and slow or offline network simulation aren't available in Firefox.

- Safari (macOS only): Safari's remote automation has to be allowed first, and only you can do that: tick Allow Remote Automation in Safari's Develop menu, or run safaridriver --enable once in Terminal (it asks for an administrator password). A Safari session can't print to PDF, rewrite network requests, emulate devices or locales, load extensions, list downloads or resize the window. The "controlled by automation" notice on the Safari window goes away when the session ends.

## #Desktop apps you are building

If you are developing an app built on Chromium — Electron, WebView2, CEF — and start it with a remote debugging port, the assistant can attach to its window and work in it element by element, like a web page. Disconnecting only drops the connection; your app keeps running.

## #Saving a flow as a test case
 Have it walk through a flow (signing in, placing an order, changing a setting), then say "save that as a test case". The steps that just succeeded in this conversation become a **test case**: one file in your project, `.mrdayone/tests/.json`, that you can open, edit and commit. A name can include folders, such as `checkout/pay`. You can also spell out each step and what to check, and have it write the case for you. Cases live in the project, so a project has to be open.

Later, say something like "test the sign-in flow with its test case" or "test the whole app with all the test cases", and it repeats the steps and checks the results as it goes.

It remembers what it clicked by the element's name and role ("the button called Save"), not by position, so a redesign that moves things around does not break the case. An icon button with no name can only be remembered by its number, which may no longer match once the page changes.

### #What each step can check

- A piece of text appeared, or disappeared; an element exists; the address is right; the value in the input that has the cursor is right. These checks give the page a moment before they decide, rather than judging at a glance.

- No new console errors since the case started.

- The screenshot still matches. On the first run, that step's screenshot is stored as the baseline (in .mrdayone/tests/baselines/); that run counts as neither a pass nor a failure, the card marks it New baseline, and comparing starts next time. Every later run compares against the baseline pixel by pixel; tiny anti-aliasing differences at the edges of text do not count, and areas that change on their own (a clock, an animation) can be ignored. Before taking the screenshot it waits for the picture to stop moving, so it doesn't catch an animation halfway. When it does not match, the step fails and you get a difference image: unchanged areas are pale grey, changed pixels are red and boxed. If the change was intended, say "update the baseline with this run's screenshot".

A case can also switch the automation browser to dark mode first and then compare screenshots, to check how things look in dark mode.

When a step fails, it stops there and does not run the rest of that case; the screenshot from the moment of failure goes into the report. When several cases run together, one failing does not stop the others.

### #Not only web pages

A test case can also include steps that [work in an app in the background](/en/docs/computer-use#working-in-one-app-in-the-background), and steps that act at screen coordinates. Those two kinds can only check screenshots, not text or addresses. Steps at screen coordinates take over your mouse and keyboard, with the red glow as usual.

Steps on a phone can go into a test case too: opening an app, tapping, swiping, typing, pressing keys, opening links and waiting for an element in the [Phone simulator](/en/docs/phone-simulator) or on a connected Android phone are kept once they succeed. A tap is remembered by the element's name ("the one called Log in"), not by its position or number. Steps that set things up — installing the app, starting or shutting down a device, wireless pairing — are not kept; install the app and start the device before a replay. Phone steps can check that some text appeared or disappeared, and compare screenshots. A replay runs on the device named in the case; when none is named and only one device is connected, it uses that one.

### #The report

After each run, the tool card shows how many cases passed and failed, how far each got and how long it took, and for a failed case the step where it stopped and why. **Open report** opens the full report in your default app for web pages (usually your browser): every step's result, time and screenshot, and for a screenshot check the baseline, this run's screenshot and the difference side by side. **Show in folder** takes you to the file. The report is one HTML file in `.mrdayone/tests/reports/`, with the pictures inside it, so it is complete when you send it to someone.

You can run every case in a folder at once; the results go into one report.

### #Recording a GIF

When you have it work on a page, ask for a recording too — "test the sign-up page and record it as a GIF" — and every step it takes in its automation browser becomes a frame: a red dot where it clicked, a label in the top-left corner with the step number and what the step did, and a progress bar along the bottom. The numbered marks are not drawn while it records. Steps that only read — the page text, the network requests — add no frame; if a recording runs too long, the steps past the limit are left out and it tells you how many. When it stops, the GIF is saved in your project (in `.mrdayone/recordings/` unless you ask for another place in the project) and plays right in the tool card. For a step that types a password or a verification code, the label doesn't show what was typed. When replaying test cases you can ask it to record the web steps as a GIF too; it goes into the report.

Test cases, baselines, reports and GIFs are files in your project; the app doesn't upload them anywhere by itself. When a replay ends, the difference image of the first failure (or the screenshot from the moment it failed) goes to the model along with the result, just as it sees screenshots at other times.

## #Will it ask first?

- Opening pages, reading them, taking screenshots, looking at network requests, reading the console, reading your tab list, starting and stopping a GIF recording: never asks.

- Clicking, typing, signing in for you, running page scripts, reading cookies and local storage, uploading files from your computer, changing emulated conditions (dark mode, a slow network, the time zone and so on), saving a PDF or a GIF, handing a page to your default browser, every step it takes in your own browser: if Approve before changes is on, it asks before each one. That setting is off by default, and while it is off nothing is asked.

- Test cases: with Approve before changes on, it asks before running, saving or deleting a case and before updating a baseline; listing the cases or reading one does not ask. During a replay every step also goes through the usual approvals — the first time it touches an app in the background, for instance, it asks; a step you deny doesn't run, and that case fails.

- In Ask and Plan modes, everything in the second point is blocked, and test cases can only be listed and read, not run, saved or deleted; read-only actions such as reading your tab list still work.

What each button in the approval sheet does is in [Approvals](/en/docs/approvals).

[Controlling your computer Reading the screen, clicking in other apps, and the macOS permissions](/en/docs/computer-use)[Login autofill Sign-ins filled straight from the keychain](/en/docs/site-login)[Network capture Record the requests a browser sends](/en/docs/capture)[Live preview Look at your page right inside the editor](/en/docs/preview)[Approvals Which actions ask you first](/en/docs/approvals)

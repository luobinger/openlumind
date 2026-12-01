# Controlling your computer
How the assistant looks at the screen and clicks and types in other apps with your mouse and keyboard, how it works in one app in the background without getting in your way (system dialogs included), how it studies software installed on your computer, when the red "in control" glow comes on and goes off, the three macOS permissions it needs, how it avoids clicking or typing in the wrong place, why it only clicks in terminals and IDEs and only looks at its own window, screenshot privacy, what Windows does, and when it asks first.

On this page - Two ways of working
- You can see when it is in control
- Working in one app in the background
- It asks the first time it works in an app
- Studying software installed on your computer
- How it avoids clicking and typing in the wrong place
- In terminals, IDEs and its own window
- System shortcuts
- Screenshot privacy
- Permissions it needs
- Tuning screenshots and waits
- Will it ask first?
Beyond writing code, the assistant can look at your screen, press buttons in other apps and type into them. This page covers how far that goes, which macOS permissions it needs, and how it makes sure it doesn't click or type in the wrong place.

## #Two ways of working

WayWhat it doesYour mouse and keyboardWhat you seeWith your mouse and keyboard (the whole computer)Screenshots of the whole screen, zooming into a region; clicks (left, right, middle, double, triple), pressing and dragging, moving the pointer, scrolling, typing, keys and shortcuts (they can be held down), pasting; bringing an app to the front; reading and writing the clipboard; waiting until something appears or disappears. A run of steps with a predictable outcome (click a field, type, press Return) can go in one goTaken overA red glow around the screenIn one app, in the backgroundCaptures, reads and operates only that app's window — see [Working in one app in the background](/en/docs/computer-use#working-in-one-app-in-the-background) belowLeft alone; you keep using the computerNo glow
It reaches for the most reliable tool first: anything a command, a file edit or a web tool can do, it does without touching your mouse; web pages go through the [browser](/en/docs/browser) tools; work that stays inside one app goes to the background. **Taking over your mouse and keyboard to click at screen coordinates is the last resort**, kept for system dialogs, games, dragging between apps — things the background route can't do.

To keep a sequence of actions and replay it with checks and screenshot comparisons at every step, save it as a test case — see [Saving a flow as a test case](/en/docs/browser#saving-a-flow-as-a-test-case). To have it guide you through something on screen (it shows a tip, and acts only when you click Next), see [Teach mode](/en/docs/teach); to test your app on an Android emulator, the iOS Simulator or a phone, see [Phone simulator](/en/docs/phone-simulator).

## #You can see when it is in control

As soon as it starts using your mouse and keyboard — moving the pointer, clicking, typing, switching windows, writing to the clipboard — a red glow appears around the edge of the screen with a badge at the top centre reading "Mr. Day One 正在控制电脑" ("Mr. Day One is controlling the computer").

The glow follows whether the next step still uses your mouse and keyboard: when its next step doesn't (only background work, writing code, running commands or replying), the glow goes off; when a later step needs them again, it comes back. When the turn ends — finished, failed or stopped by you — the glow always goes off.

The glow doesn't block your mouse — clicks go straight through it — and it never appears in the screenshots the assistant takes. A screenshot on its own doesn't light it, but once it is on, screenshots and waits between clicks don't switch it off. Working in an app in the background doesn't light it (next section).

You can press Stop in the assistant panel at any time; once stopped, none of the actions still queued behind it run.

## #Working in one app in the background

Work that stays inside one app — changing a few words in a document, pressing a few buttons in some tool — the assistant can do in the background: it only looks at and operates that one app's window, the window is not brought to the front, your mouse and keyboard are left alone, and you keep using the computer without the two of you getting in each other's way.

- Looking: it captures that app's window — even when other windows cover it, when it sits on another desktop, or when the whole app is hidden (the kind of hiding ⌘H does on a Mac) — and reads the buttons, fields and text in it, numbering each one. It can also read the whole window as text (labels, the full contents of fields, the structure), find a control by name, read the entire menu bar in one go, and zoom into part of the window to see detail. A minimized window can usually still be captured on a Mac; on Windows its contents can't be, so it has to be restored first — when a capture isn't possible it says so rather than handing back a blank image.

- Acting: it clicks by number or by a position in the window (double and triple clicks too), types into fields, presses keys such as Return, Tab and the arrows, scrolls, drags, moves the keyboard focus to a control, operates a control directly (moving a slider, flipping a switch, expanding or collapsing, selecting), and chooses items from that app's menu bar — running that item directly, without opening the menu. On a Mac it can also send script commands to apps that support scripting (for example, setting a document's font or saving it to a given place, all in the background).

- Where there's no control to press (Mac): on a canvas, a custom-drawn interface or web content inside an app, it sends mouse and keyboard events addressed to that window only — the app still stays in the background and your pointer doesn't move; a small cursor appears at the spot so you can see where it clicked. It can't read back the result of such a step, so it checks the screenshot. Dragging goes this way too, without the red glow.

- Several steps at once: a run of steps whose outcome is predictable (click a field, type, press Return) goes in one go, up to 30 steps, instead of one round trip per step. The whole run is checked before it starts, and if any step doesn't make sense none of them run; if a step fails along the way, it stops there and does none of the rest.

- The app has to be running: if it isn't, the assistant opens it first; on a Mac it can do that in the background, without bringing the app forward. When it lists apps it includes the ones that are installed but not running, so it doesn't have to guess names. From 0.14.12, apps opened after Mr. Day One started (including ones opened hidden in the background) are found by name too — before, they were only recognised once they had a visible window.

- Typing isn't autocorrected (Mac): background typing writes the text straight into the field and reads it back to check it letter for letter, so autocorrect and smart quotes don't touch it; if it doesn't match exactly, it says so. Web fields in apps such as Chrome or Electron apps don't accept text written that way, so there it types real keystrokes into the app in the background, and reads the field back the same way afterwards.

- It steps aside while you use that app (Mac): if you are typing or working in that very app, it holds off for a few seconds instead of sending input into it, and says why.

- Electron and Chromium apps need a moment the first time (Mac): these apps only build their interface structure the first time something asks for it. It waits for that to finish before handing the window to the assistant, so the first look can take a few seconds longer; if it isn't ready yet, it looks again shortly rather than concluding the window is empty.

- Visible on the card: these steps show "Background app" on the tool card, and "Done in the background" when they finish. A run of several steps shows progress such as "3 of 3 steps done in the background", or "Stopped after 1 of 3 steps". No red glow appears around the screen.

- System dialogs work too: when a click brings up a dialog such as Download / Cancel, or an open or save panel, it sees the window that popped up — the screenshot switches to that dialog and the result names what kind it is — and it can select a file in the list, then confirm or cancel; once the dialog closes it goes back to the original window. In very long lists it only reads the part that's visible, so it doesn't get stuck.

- No typing into password boxes: typing into a password box in the background is refused, and it's told not to switch to taking over your keyboard for it either. Signing in goes through Login autofill: saved details are filled in by this computer, and if there are none, a pop-up asks you once.

What can't be done in the background it says so instead of pretending: buttons that open a menu and right-click menus (opening one brings the app to the front, so it uses the matching command in the menu bar instead), a field that already has text where it can't insert at the cursor (it won't just overwrite it: replacing the whole field takes a separate, explicit request, and the old text is handed back to it), a locked screen. The card then says "Can't do this in the background" or "Screen is locked — nothing was done". It tries another way instead — if need be, working with your mouse and keyboard, which takes them over and lights the glow as described above.

macOSWindows
- It needs macOS 14 or later: capturing a window in the background uses a method that only exists from macOS 14 on. On earlier versions it can't capture the window, so it can't act by number or by position either.

- It needs the same permissions as below: Accessibility and Screen Recording, plus Automation for sending script commands to an app.

- If an app has no menu bar, or doesn't expose its menus to Accessibility, choosing a menu item there doesn't work, and it says so.

- No separate permission is needed. To capture a window it asks the window to draw itself, so a covered window still comes out with its own content.

- Clicking, typing and scrolling go through Windows UI Automation: no real input, and nothing is brought to the front. Where there's no control under the spot (a canvas, a custom-drawn interface), it doesn't fall back to clicking at coordinates; the card says "Can't do this in the background".

- Menus work only for apps with a classic menu bar; in apps built with WinUI, WPF or Electron the menus can't be opened in the background, so it presses the buttons in the window instead.

- Dragging is the one real mouse action: the window is brought all the way to the front (Windows has no way to make a window active without raising it), and afterwards the previous foreground window and the pointer position are put back. The card says "Done — the app was active for a moment".

- Background work on Windows hasn't yet been verified widely on real machines.

### #It asks the first time it works in an app

With **Approve before changes** on, the first time the assistant touches an app in the background — even just to capture its window — it shows an approval window titled **Let Mr. Day One see and use this app in the background?**, naming the app:

ButtonWhat it doesAllow for this conversationIt won't ask about this app again in this conversation; a new conversation asks againAlways allowIt won't ask about this app again, in any projectDenyThat step doesn't run. It won't switch to another tool to do the same thing; it finds another way, or stops and explains
Apps you chose **Always allow** for are listed in Settings → Computer use, under **Apps and phones always allowed**. Click **Revoke** next to one and it will ask again the next time. The row isn't shown while the list is empty. The list is kept on this computer, and permissions for emulators and phones are kept there too.

Working an app with your mouse and keyboard (the kind that lights the red edge) asks per app too, from 0.14.12: with **Approve before changes** on, it asks once before its first click, keystroke or key press in an app, in a window titled **Let Mr. Day One use your mouse and keyboard in this app?**; when it runs several steps at once, the window lists those steps one by one. Both kinds of work share the same **Always allow** list — allow an app on one side and the other won't ask again.

With **Approve before changes** off, the window never appears. In runs nobody is sitting in front of, such as scheduled tasks, a background step in an app you haven't chosen **Always allow** for doesn't run while **Approve before changes** is on (nobody is there to allow it); the summary says it needs your permission to work in that app.

## #Studying software installed on your computer

When you ask it to build something modelled on an app — "make something like Steam", say — and that app is installed on your computer, the assistant can study the real thing first instead of drawing from memory:

- It checks whether it's installed. If it isn't, it says so and looks for the real interface elsewhere (a web version, screenshots on the official site or an app store, an open-source repository), or asks you for a screenshot or whether to install it — it doesn't install anything for you.

- If it's installed but not running, it opens it in the background, without bringing it forward, and waits for its window.

- It captures the window and reads its structure, and measures the real colours from the screenshot's pixels.

- It looks for the style sheets the app ships with in the app's data folder under your home folder, and reads the fonts, font sizes, corner radii and shadows written in them.

- It never clicks or types while doing this. To see another screen, it goes there afterwards with background actions.

Apps on the screenshot privacy list stay covered and can't be studied. When it studies a website and an app with a matching name is installed (studying Steam's store site, for instance), it's also told that it can look at that app. Studying counts as touching the app: with **Approve before changes** on, the first time it asks **Let Mr. Day One see and use this app in the background?**, from the same **Always allow** list as working in that app in the background.

## #How it avoids clicking and typing in the wrong place

- A click is judged by where it lands. Before every click, drag or scroll it asks the system which app's window will actually receive it, and the rules in "In terminals, IDEs and its own window" and "Screenshot privacy" below are applied to that app. Just before pressing, it checks again — if the window has just moved and a different app is now under that spot, the click doesn't happen. Typing and key presses go to the app in front at that moment, and are checked against that app first.

- A click that changes the front app isn't an error. Clicking the Dock to open an app, or clicking a window peeking out from behind, is supposed to change what's in front; it carries on and confirms with the screenshot taken after the action.

- A change of focus while typing is caught. If, say, a notification steals the focus mid-way, the input is flagged as having changed windows, with a note to check what actually arrived rather than retyping everything. This is caught afterwards: whatever already went into the other window isn't taken back, so try not to use the keyboard and mouse while it types a long passage.

- Several steps at once are checked the same way. Every step is checked by where it lands before it is pressed; if one doesn't match, it stops at that step and does none of the rest, and a locked screen stops it too. All coordinates in the run refer to the screenshot taken before it started; with Screenshot after each action on, it takes one more screenshot at the end to see the result.

- It won't click into Mr. Day One's own window. (From 0.14.12) When Mr. Day One sits side by side with the target app and its window covers the spot, the click doesn't happen, and it says why. On Windows, clicking a window that isn't in front delivers the click along with the activation, which is exactly the click this stops; on a Mac it is stopped the same way.

- Games can turn the camera (Mac). When a 3D game turns the view or you drag a map, the game pins the pointer in place and only reads how far it moved; it sends that movement in, doesn't count "the pointer didn't move" as a failure, and carries on with the clicks that follow.

- It looks at the result. Screenshot after each action is on by default, so after every click or keystroke it gets a fresh screenshot. Apps may rewrite typed text (capitalisation, autocorrect, smart quotes); what counts is what the screenshot shows.

## #In terminals, IDEs and its own window

In a few kinds of app, whatever gets typed is itself a command. Left open, the AI could run commands there without going through the command tools' approval, your deny rules, the send-out guard or lockdown. So from 0.14.12 it sticks to clicking in these apps:

AppsIt doesIt doesn'tTerminals (Terminal, iTerm2, Warp, Windows Terminal, PowerShell…), IDEs and code editors (VS Code, Cursor, the JetBrains IDEs, Xcode, Zed…), and tools that run scripts directly (Script Editor, Automator, Shortcuts, Alfred, Raycast…)Screenshots, reading the interface, clicks (single, double, triple), scrolling, menu items — it can press a Run button or scroll through test outputTyping, pasting, key presses, right-clicks, clicks with modifier keys, dragging, and the Paste menu itemMr. Day One's own windowScreenshots, reading the interfaceAny click or input — the approval sheets, the switches in Settings and the built-in terminal all live thereEvery other app, browsers includedEverything—
Commands go through the command tools (bash / pwsh) and file changes through the edit tools, where approval, the send-out guard and lockdown all apply as usual. A step that is stopped shows **Not allowed in this app — nothing was done** on its card, and nothing at all reached the app. The same table applies whether it works in the background, with your mouse and keyboard, on elements it read, or through a menu.

- Several steps are checked as a whole first: if any step in a run isn't allowed (say, click the terminal → type a command → press Return), none of them runs — it doesn't click first and find out afterwards.

- Letting it type in terminals and IDEs: Settings → Computer use → Let the AI type in terminals and IDEs. It has no effect while lockdown is on — one typed command in a terminal would reach the network, which is exactly what lockdown promises won't happen. Mr. Day One's own window is always look-only; there is no switch for that.

- How it tells which app is which: by the app's identifier and program file, whatever the system language. Mr. Day One itself is recognised by its process — a development build of it you are working on is a different process and can be driven as usual. Apps that aren't on the list count as ordinary apps.

- Browsers aren't in this group: web pages already go through the browser tools, and a browser's own dialogs and file pickers are exactly what this mouse-and-keyboard route is for.

### #System shortcuts

Keys that act on the system rather than an app — switching apps (⌘Tab, Alt+Tab), quitting apps (⌘Q, Alt+F4), locking the screen or logging out, force quit, opening Spotlight, the Run box or the Start menu — are not pressed for you by default from 0.14.12: switching away sends the next input into another app, locking cuts the automation off on the spot, and whatever is typed into Spotlight or the Run box can launch apps and run commands. It uses the named ways instead, which report back: bringing an app to the front, the app's own menu to quit it, opening an app by name.

If you really need them, turn on **Let the AI press system shortcuts** in Settings → Computer use. While lockdown is on, the keys that open a launcher (Spotlight, the Run box, the Start menu and the like) are still never pressed.

## #Screenshot privacy

From 0.14.12, apps such as chat, mail and password managers show up in the AI's screenshots as a grey hatched block, and the AI can neither read nor operate them — your chats, mail and passwords don't ride along to the model with a screenshot.

Covered by defaultFor examplePassword managers1Password, Bitwarden, Keychain Access, PasswordsChatWeChat, QQ, WeCom, DingTalk, Feishu / Lark, Telegram, Messages, WhatsApp, Slack, Discord, TeamsMailMail, Outlook, Spark, Thunderbird, FoxmailSystem notification banners (Mac)Pop-up notifications often preview a message

- Only the part that shows is covered. Other windows in front of it stay visible; the note that comes with the screenshot tells the AI which app the grey block is and where it sits, so it doesn't click on it.

- No reading, clicking or typing. Reading its buttons and text, clicking and typing in it, choosing its menu items, and seeing its window titles when listing windows (titles often carry the chat partner or the mail subject) are all stopped by the automation service; the card says Not allowed in this app — nothing was done.

- It asks when it needs one. When a task really needs such an app (say, "check what Zhang San said in WeChat"), naming the app brings up Let the AI see and use WeChat? —

- Allow until Mr. Day One quits;

- Always allow, remembered on this computer;

- Deny, which means the step doesn't run and it won't switch to another tool to read it.

This question doesn't depend on **Approve before changes**. In runs nobody is sitting in front of, such as scheduled tasks, an app you haven't chosen **Always allow** for isn't read.

- Change it in Settings. Settings → Computer use → the Screenshots section:

- Each of the four groups (Password managers, Chat, Mail, System notification banners) has its own switch, with every app it covers listed underneath, each with its icon; all four are on by default. For apps installed on this computer (Mac), click the name to show it in Finder.

- Below them, Payments and banking (phone only): Android apps such as Alipay, UnionPay, banking apps and PayPal, covered only when it operates your phone — see Phone simulator. On by default.

- Also cover: click Add app and pick one of the apps installed on this computer; for an app that isn't installed, type its name or bundle id in the search box. Added apps appear as small tags with their icons; click × to remove one.

- Apps you chose Always allow for are listed under Private apps the AI may see; click × on a tag to revoke it, and it's covered again.

## #Permissions it needs
macOSWindowsPermissionWhat it is forAccessibilitySimulating mouse and keyboard; reading app interfaces and acting on their elementsScreen RecordingScreenshots of the screen and of app windowsAutomationSending control commands to other apps, such as running a script against an app in the background
**How the app helps you grant them:**

- A couple of seconds after launch, if any of these is missing, a dialog titled Desktop automation doesn't have permission yet names what's missing. Its Request Permission button asks macOS to show the standard Accessibility prompt, which also adds Mr. Day One to the list.

- If the permission still isn't there afterwards, the app opens the matching page of System Settings for you and says After granting permission, fully quit Mr. Day One and reopen it.

- The same missing-permission situation is only reported once.

- When a step fails for lack of a permission, its tool card carries a permission diagnosis naming only the permission that step actually needs.

**Granting them yourself:**

- Open System Settings → Privacy & Security.

- Turn Mr. Day One on under Accessibility, Screen Recording and Automation.

- Quit Mr. Day One completely and open it again — the permissions only apply after a restart.

If the dialog says the switch probably looks on but no longer works, follow its steps: select Mr. Day One in that list, remove it with "−", add /Applications/Mr. Day One.app back with "+", then quit and reopen Mr. Day One.

- No separate permission is needed; the three above are macOS-only.

- Working in an app in the background and choosing menu items go through Windows UI Automation (see the Windows tab under Working in one app in the background).

- Working the whole computer with your mouse and keyboard, and full-screen screenshots, work on Windows too.

- Working in the browser you already have open and signed in goes through the Mr. Day One browser extension, the same as on macOS; see The browser.

## #Tuning screenshots and waits

Go to Settings → Computer use and click **Open** on the **Browser & computer automation** row; the last section of that panel, **Computer automation**, has these:

SettingWhat it doesDefaultScreenshot after each actionTake a screenshot automatically after every click or keystroke, so it doesn't need a separate oneOnUse each model's own official computer-use interface (Claude / GPT / Gemini)With models from those three, give instructions through that model's own computer-use interfaceOnScreenshot longest side (pixels)The size screenshots are scaled to, 640–25601280Max condition wait (seconds)How long a "wait until this appears" may take, 1–308
The Settings → Computer use page itself also has **Let the AI type in terminals and IDEs** and **Let the AI press system shortcuts** under **What it may do**, screenshot privacy under **Screenshots**, and the apps, phones and clipboard you chose **Always allow** for under **Always allowed**.

## #Will it ask first?

- Screenshots of the whole screen, zooming in, asking where the pointer is, listing which apps are installed: never asks.

- Naming an app on the screenshot privacy list (chat, mail, passwords and the like): asks the first time after each launch of Mr. Day One, whether or not Approve before changes is on — see Screenshot privacy.

- Reading the clipboard: it asks you first, the first time in each conversation (from 0.14.12), whether or not Approve before changes is on — a clipboard often holds a password, a one-time code or a private message you just copied, and whatever it reads is sent to the model. After Always allow it stops asking, and you can revoke that under The AI may always read the clipboard in Settings → Computer use; in runs nobody is sitting in front of, such as scheduled tasks, it doesn't read the clipboard unless you chose Always allow.

- Clicking, typing, pressing keys and dragging with your mouse and keyboard: with Approve before changes on (Settings → Agent), it asks once per app, the first time — see It asks the first time it works in an app. When it runs several steps at once, the window lists them one by one.

- Switching windows, writing the clipboard: with Approve before changes on, it asks before each one, and you can choose Always allow for this session.

- Approve before changes is off by default, and while it is off none of the above asks (reading the clipboard and the screenshot privacy list aside).

- Working in an app in the background: with Approve before changes on, it asks once, the first time it touches that app — see It asks the first time it works in an app. Studying an app works the same way — see Studying software installed on your computer.

- A step only you can do (a QR code, a face check or a text-message code during sign-in, and the like): it's told to put a question card in the conversation asking you to do it; the round waits on that card and carries on once you answer, instead of ending after one sentence.

- In Ask and Plan modes, the actions that change things on your computer don't run; reading still works.

More in [Approvals](/en/docs/approvals) and [Ask, Agent and Plan](/en/docs/agent-modes).

[The browser Web pages go through the browser tools, element by element](/en/docs/browser)[Login autofill App sign-ins filled straight from the keychain](/en/docs/site-login)[Teach mode It guides you through something on your own screen](/en/docs/teach)[Phone simulator Test your app on emulators and phones](/en/docs/phone-simulator)[Approvals Which actions ask you first](/en/docs/approvals)[Stop, steer and recover Stopping it mid-way](/en/docs/stop-steer-recover)[Troubleshooting When permissions are on but it still doesn't work](/en/docs/troubleshooting)

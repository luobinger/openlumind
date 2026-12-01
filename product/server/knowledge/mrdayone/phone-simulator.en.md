# Phone simulator
Have the assistant install your app in an Android emulator, an Android phone connected by cable or Wi-Fi, or the iOS Simulator, tap through it and read the logs, or get things done on your own Android phone — what to install first, how to ask, how to connect a phone without a cable, what it can do on the device, and when it asks you first.

On this page - Install the tools first
- Get it started
- Connect a phone without a cable
- What it can do on the device
- When it asks you first
When you build a mobile app, you only know a change works once you've tapped through it on a phone. The assistant can do that step for you: start an Android emulator or the iOS Simulator (or use an Android phone connected over USB or Wi-Fi), install the app you just built, tap, swipe and type, take screenshots to check the screens, and read the logs to find a crash. When the phone connected is your own Android phone, it can also get things done on it for you: open an app, look something up, fill in a form, scan a QR code to sign in. After this page you'll know what to install first, how to get it started, and what it can do on the device.

## #Install the tools first

PlatformWhat you needAndroidThe Android SDK on this computer. Use an emulator, or connect an Android phone: with a USB cable, or [without one](#connect-a-phone-without-a-cable) on Android 11 or neweriOSA Mac with Xcode. Only the iOS Simulator is supported, not a real iPhone

- It's only in the desktop app.

- Tapping, pressing keys and reading on-screen elements in the iOS Simulator need Xcode 27 or newer. With an older Xcode, screenshots, installing and opening the app, opening links and reading logs still work.

- If a tool is missing, its card says so: "The Android SDK isn't installed on this computer" or "Xcode isn't ready on this Mac (the iOS Simulator needs it)".

## #Get it started

There's no special button or menu — just ask in Agent mode, for example:

- "Install the apk you just built on the Android emulator and go through the sign-in flow"

- "Open the app in the iOS Simulator and take a screenshot of the settings screen"

- "The app crashes as soon as it opens — check the logs"

- "Check how much storage is left in my phone's settings"

- "Connect my phone wirelessly"

It looks for emulators, simulators and connected devices on this computer and starts one when needed. Emulators start in the background with **no window**, so your screen is left alone. A **Phone** card appears in the chat with a line saying what it's doing, such as "Starting the emulator… 12s", "The emulator is up" or "3 of 5 steps done". The screenshots go to the assistant, which looks at them before deciding the next step.

## #Connect a phone without a cable

Phones on Android 11 or newer can connect over Wi-Fi instead of a USB cable. Turn on Developer options on the phone first (usually Settings → About phone, then tap **Build number** seven times).

- Ask for a codeSay "connect my phone wirelessly". A QR code appears on the Phone card.
- Scan it on the phoneOpen Settings → Developer options → Wireless debugging, tap Pair device with QR code and scan the code on the card.
- ConnectedA few seconds later the card reads Phone connected over Wi-Fi, and the QR code is taken off the card. From then on everything works as it does over a cable.

- The phone and the computer need to be on the same Wi-Fi. The code is good for 2 minutes; ask again for a new one.

- If it keeps waiting after you scan, the network is probably stopping devices from finding each other (office networks, routers with "AP isolation"). On the phone, tap Pair device with pairing code instead and tell it the six-digit code and the IP address & Port on that screen.

- You only pair once. When the phone restarts or wireless debugging was turned off, it disconnects; tell it the IP address & Port at the top of the Wireless debugging screen and it reconnects.

- It only connects to addresses on your local network. The iOS Simulator runs on this Mac and needs no pairing.

## #What it can do on the device

It canNotesList devices, start and shut them downAndroid emulators, connected Android phones, iOS simulatorsInstall and open the appAn `.apk` from the project on Android; an `.app` built for the simulator on iOSTake screenshots, find on-screen elements, wait for an element to appearSee what a screen looks like and where a button is; wait until loading is done instead of pausing for a few secondsTap, swipe, type, press keysAny text works, Chinese and emoji included: on Android it goes straight into the field and is read back to check; on iOS it's pasted through the simulator's clipboard. After tapping, swiping or typing it takes a screenshot by itself to see the resultOpen linksTo test the app's deep links, for exampleSave a run-through as a test caseLater, one sentence has it tap through the same steps again and check along the way — see [Saving a flow as a test case](/en/docs/browser#saving-a-flow-as-a-test-case)Read logslogcat on Android; on iOS the system log and crash reports — Swift's `print()` doesn't reach the system log, so use `os_log`, `Logger` or `NSLog`Put a screenshot from the computer into the photo albumFor QR-code sign-in: a screenshot of the current page or the whole screen goes into the device's album, then gets picked from the album to scan — see [Login autofill](/en/docs/site-login). Android phones and emulators both work; on iOS, only the Simulator
Several steps can run in one go, and the card shows how far it got. If a step fails, the rest are skipped and the card reads, for example, "Stopped after 2 of 5 steps".

To type Chinese and read on-screen elements on Android, Mr. Day One puts a small program of a few KB in the phone's temporary folder (`/data/local/tmp`) and runs it with USB debugging rights; it exits when done. It installs no app, doesn't switch your keyboard and doesn't turn on an accessibility service, and nothing keeps running on the phone; after a Mr. Day One update the new copy replaces the old one. Reading the screen is much faster this way, and screens that never stop moving (a countdown, a video) can be read too.

## #When it asks you first

- Looking (listing devices, screenshots, finding elements, reading logs) never asks — except when a chat, mail or password app is in front; see Private apps below.

- Changing the device (starting it, installing, tapping, typing, shutting down…) asks only when Approve before changes is on, and only once per device: "Let Mr. Day One operate this phone or emulator?", with Allow for this conversation or Always allow.

- Devices you chose Always allow for are listed under Settings → Computer use → Apps and phones always allowed. Click Revoke and it asks again next time.

- In Ask and Plan modes it can look but not change anything.

- Wireless pairing doesn't show this sheet: to pair, you scan the code or read out the pairing code on the phone yourself, and that is your consent.

- Private apps ask first. On Android, chat, mail and password apps (WeChat, QQ, WhatsApp, Gmail, password managers…), payment and banking apps (Alipay, UnionPay, banking apps, PayPal…) and the pulled-down notification shade ask the first time it wants to look at or operate one: Let the AI see and use WeChat · Android? — whether or not Approve before changes is on. Until you allow it, screenshots and on-screen elements taken while that app is in front don't go to the assistant. The choices and settings are the same as the computer's screenshot privacy: turning off Chat under Settings → Computer use → Screenshots stops covering chat apps on both the computer and the phone, the Payments and banking (phone only) row covers the phone only, and a package name (such as com.example.diary) added under Also cover is covered on the phone too.

- Payments and transfers are yours to confirm. It won't confirm a payment or a transfer for you, including the password or fingerprint step; it asks you to do that step. On your own phone it does only what you asked, at a human pace: chat, shopping and payment apps watch for automated use and may restrict accounts that send messages, likes or follows in bulk, so it doesn't.

[Live preview Check web interfaces in the preview](/en/docs/preview)[Controlling your computer Letting it operate desktop apps](/en/docs/computer-use)[Approvals and permissions What "Approve before changes" changes](/en/docs/approvals)

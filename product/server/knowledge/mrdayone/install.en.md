# Install and update
Which systems are supported, which installer to download, how installing goes on a Mac, on Windows and on Linux, what happens the first time you open it (choosing a layout, the intro), how the interface language is chosen, how updates arrive, and what Clean Up Old Version Leftovers actually removes.

On this page - Supported systems
- Install
- The first launch
- Interface language
- Updates
- Clean Up Old Version Leftovers
This page gets Mr. Day One onto your computer and explains how it keeps itself up to date. Once it is installed, continue with [Signing in](/en/docs/sign-in).

  Download for macOS  Download for WindowsmacOS 13+ · .dmg · Windows 10+ · x64 · .exe or .msi

## #Supported systems

SystemRequirementInstallermacOSmacOS 13.3 or later`.dmg`, one for Apple silicon and one for IntelWindowsWindows 10 or later, 64-bit (x64)`.exe` installer (the website lists ".exe or .msi")Linux64-bit (x64), Ubuntu 22.04, Debian 12 or a newer distribution`.AppImage` (no install step, runs on any distribution), plus `.deb` and `.rpm`
The website shows two Mac buttons, one for Apple Silicon and one for Intel. Not sure which Mac you have? Open the Apple menu → **About This Mac**: if the **Chip** line starts with Apple M, choose Apple Silicon; if it shows a **Processor** line with Intel, choose Intel.

## #Install
macOSWindowsLinux
- Download the .dmg for your chip above or from the home page.

- Open it. A window titled 安装 Mr. Day One ("Install Mr. Day One") appears, with an arrow and the line Drag Mr. Day One into Applications to install: drag the Mr. Day One icon on the left onto the Applications folder on the right.

- Open it from Applications.

The app is signed with a self-made certificate and **is not notarized by Apple**, so macOS usually blocks the first launch. When that happens, open **System Settings → Privacy & Security**, scroll down to the Security part, find the message about Mr. Day One and click **Open Anyway**, then confirm. From then on it opens normally.

On the first launch, once you've chosen a layout and the intro has finished (see "The first launch" below), a dialog titled **Desktop automation doesn't have permission yet** appears if desktop-automation permissions have not been granted. Those permissions are only needed when you ask the assistant to operate other apps on your computer (see [Controlling your computer](/en/docs/computer-use)). Its **Request Permission** button asks macOS to show its own permission prompt; if you don't need automation yet, just cancel. The same missing-permission situation is only reported once.

- Download the Windows installer (.exe) above or from the home page and run it. The installer is not code-signed, so Windows may first show Windows protected your PC: click More info, then Run anyway.

- The start screen shows Mr. Day One and The AI-native editor that verifies its own work. Check Install to (click Change to pick another folder) and Create a desktop shortcut (ticked by default), then click Install now.

- The Installing Mr. Day One screen shows what it is doing (Preparing…, Installing program files…, Finishing up…) with the real percentage, and a few product highlights rotate underneath. It usually takes less than a minute and moves on by itself.

- The last screen says You're all set. Launch Mr. Day One opens the app; Close just closes the installer. From then on, open it from the Start menu or the desktop shortcut.

The bottom line of the start screen reads **By continuing you agree to the User Agreement and Privacy Policy**. Click either link and the full text opens inside the installer; **← Back** returns.

If Mr. Day One is already installed, the button reads **Update now** and the line above it says which version is installed and which it will update to; it updates in place without asking you to uninstall first. If this very version is installed, the button is **Reinstall**, which repairs missing files.

The installer doesn't ask you to pick a language: if Mr. Day One on this computer has an interface language set, it uses that one; otherwise it chooses from your Windows country or region, time zone and display language, by the same rules as the app.

On Windows it's worth installing [Git for Windows](https://git-scm.com/download/win) first:

- The assistant's commands depend on it. Its bash commands run only in Git Bash — never in cmd. Without Git for Windows, the assistant can run commands only if PowerShell 7 is installed, in which case it switches to PowerShell; with neither, none of its commands can run, and it tells you to install Git for Windows.

- The terminal uses Git Bash when Git is installed, and cmd when it isn't.

- Source control also needs Git on your computer.

See [Terminal](/en/docs/terminal).

Download a Linux package above or on the [home page](/en/#download). Pick one of the three:

- AppImage: nothing to install, works on any distribution. Make it executable first with chmod +x Mr.Day.One_*_amd64.AppImage, then double-click it or run ./Mr.Day.One_*_amd64.AppImage in a terminal. If it complains about FUSE, install libfuse2 (called libfuse2t64 from Ubuntu 24.04 on), or run it with --appimage-extract-and-run.

- .deb (Ubuntu, Debian and others): run sudo apt install ./Mr.Day.One_*_amd64.deb in a terminal; the system components it needs are installed with it. Then open it from your applications menu.

- .rpm (Fedora, openSUSE and others): sudo dnf install ./Mr.Day.One-*.x86_64.rpm (on openSUSE, sudo zypper install). Then open it from your applications menu.

The Linux version does not have the "use your computer" part yet: the assistant cannot click or type for you on Linux, or work other apps in the background (see [Controlling your computer](/en/docs/computer-use)). Chat, editing code, running commands, the browser, the terminal and everything else work as usual.

Once installed, its process is called Mr. Day One in Activity Monitor (Mac) and Task Manager (Windows).

## #The first launch

The first time you open Mr. Day One after installing it, it asks which layout you want (**Choose your layout**): three cards, **Editor**, **Agents** and **Game**, with Editor selected. Pick one with the arrow keys or the mouse and click **Get started** (Enter works too; Esc keeps the default Editor). If you close the app before clicking **Get started**, it asks again next time. How the layouts differ: [What Mr. Day One is](/en/docs/introduction).

Then an intro of about 13 seconds plays, showing the layout you chose (Game shows the Agents layout). Press any key or click **Skip** to skip it. It plays only on that first launch; under **Settings → Appearance** you can turn off **Intro animation**, or use **Watch the intro again** to go through the layout choice and the intro once more.

On the first launch, light or dark follows your system setting; after that, change it under **Settings → Appearance**.

On Windows, the close, minimize and maximize buttons sit at the top left by default, drawn as red, yellow and green dots like on a Mac. To put them back at the top right, turn off **Settings → Experimental → Window layout → Mac layout**.

## #Interface language

Mr. Day One comes in eight interface languages — 简体中文, English, 日本語, 한국어, Deutsch, Español, Português and Русский. All of them ship with the app; nothing is translated over the network.

Which one you get on first launch:

- If Mr. Day One has been used on this computer before, it keeps that language.

- On Windows, the app starts in whatever language the installer used.

- Otherwise it goes by where you are: first your computer's time zone (and, when the time zone doesn't settle it, the country of your IP address). If that place's language is one of the eight, you get it; if not, or if it's an English-speaking place, the first of your system languages that is one of the other seven; failing that, English.

To change it, open **Settings** (⌘Ctrl,) → **General** → Language → **App language**. See [Settings](/en/docs/settings). After you change it, running the Windows installer again shows that language too.

## #Updates

Mr. Day One checks for updates by itself; you don't need to download each version from the website.

- When it checks: about 4 seconds after launch; then every 6 hours while the window is in front; and whenever you switch back to the window if the last check was more than 30 minutes ago. Only the first window checks — windows opened with File → New Window don't.

- When a new version exists: you need to update before you can keep working. The update window opens and starts downloading right away, with no close button; if a reply is in progress, it waits until the reply finishes. If the download fails, Download the installer from mrday.one in the window takes you to the website. Older versions can no longer use the models either: sending a message returns a note that the version is no longer supported and should be updated.

- Checking by hand: Help → Check for Updates, or Check on the Check for Updates row in Settings → About. If you're current, it says Mr. Day One is up to date.

The update window shows your current version, the new version and what's new, then works through these steps:

- Your work is saved firstEvery edited file is saved, and conversations and drafts are written to disk. If a file can't be saved, the app says Some edited files could not be saved. The update was cancelled. and stops — your changes are not lost.
- DownloadA progress bar shows how much has arrived. The update is signed and is checked before it's installed. If the download fails (for example a server error), it checks again over another download route and downloads from there — the bar says "Download failed. Retrying over another route (2/3)…" — up to three tries in all; a failed signature check isn't retried.
- Install and restartMr. Day One restarts by itself and brings back your open project and tabs. The first time the new version opens, it clears the web cache the old version left behind, so you don't have to.
Each launch also removes older copies of Mr. Day One from this computer, so an old icon can't open an old version: on a Mac, older copies of the same app in Applications go to the Trash (only when you opened the app from Applications — not from the installer disk or Downloads); on Windows, the pre-rename Michael IDE install (its folder, Start menu and desktop shortcuts, and its entry in Control Panel) and the old michael-ide.exe in the install folder are deleted. Chat history, settings and sign-in live elsewhere and are not touched.
On Linux, an AppImage is replaced in place by the new one; if you installed the `.deb` or `.rpm`, installing needs administrator rights, so the system asks for your password once.

On Windows, once the download is done it saves your sessions again and stops the automation service before installing. Running a new installer yourself works the same way: it ends the automation service and the browser extension's helper process that hold files in the install folder, and asks a running Mr. Day One to save and quit (waiting up to 12 seconds), so you no longer get "Error opening file for writing".

To see which version you have: **Help → About** shows **Version v…**. What changed in each version is in the [changelog](/en/changelog).

## #Clean Up Old Version Leftovers

**Clean up old versions** under **Settings → About** scans for things Mr. Day One left on your computer that nothing uses any more. It looks for exactly three kinds:

KindWhat it isHow it's handledNetwork cache (网络缓存)Downloaded site icons, avatars and similar; fetched again next time they're neededCleared after one confirmationStale site data (失效的站点数据)Data left from addresses the app loaded in the past, untouched for over 30 days; the data the current version uses is never includedCleared after one confirmationOld app copies (换包留下的旧版副本)Mac only: apps in Applications whose names contain `.app.bak-` or `.app.prev-`Asked about separately, because removing them means you can't go back to those versions
Nothing is deleted outright: on a Mac it goes to the Trash; on Windows it goes to the app's own quarantine folder, which is emptied after seven days. **Chat history, memory, sign-in credentials and project trust decisions** are outside its scope — it doesn't even scan them. If there's nothing to clean, it tells you so.

 [Signing in Sign in once it's installed](/en/docs/sign-in)[Quickstart From opening a project to a finished first task](/en/docs/quickstart)[Troubleshooting When it won't open or an update fails](/en/docs/troubleshooting)

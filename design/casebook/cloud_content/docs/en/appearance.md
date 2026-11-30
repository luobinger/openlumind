# Appearance, Dayo and game mode
How to choose and switch between the three layouts (Editor, Agents, Game), the first-launch layout picker and intro, New look, font and UI zoom on the Appearance page; what Dayo on the message box does, Dayo's workshop, and game mode, which turns the whole window into a map of your project.

On this page - The three layouts
- Choosing on first launch
- Switching later
- What's different in the Agents layout
- The rest of the Appearance page
- Dayo
- Dayo's workshop
- Game mode
- The kingdom
Mr. Day One has three layouts: **Editor**, with three panes side by side; **Agents**, built around the conversation; and **Game**, which turns the window into a map of your project. All three have exactly the same AI capabilities — they only look and feel different. After this page you'll know how to pick a layout and change the look, what Dayo, the pixel character on the message box, does, and how game mode works.

## #The three layouts

LayoutWhat it looks likeGood forEditor (default)Files, editor and AI assistant in three panes side by sideReading and writing code yourself, with the assistant alongsideAgentsThe conversation in the center, sessions on the left; files, the terminal and previews appear in a panel on the right when you open themMostly giving tasks in the conversation and watching it workGameThe Agents layout, but the whole window becomes a walkable map of your project: folders are districts, files are houses, and every step the assistant takes shows up on the mapWatching it work in a different way

### #Choosing on first launch

The first time you open the desktop app after installing, **Choose your layout** appears, with one card per layout and Editor preselected. ← → move between cards and ↩Enter confirms, as does **Get started**; Esc keeps Editor. If you close it without choosing, it asks again next time. People upgrading from an older version aren't asked.

Then the intro for that layout plays — about 13 seconds, with buttons to skip or mute it. On first launch, light or dark follows your system setting.

### #Switching later

Settings → **Appearance** → **Interface mode** → **Layout**: pick **Editor**, **Agents** or **Game**; it takes effect right away. Or click **Play** next to **Watch the intro again** on the same page to go through the first-launch choice again — the layout you pick there is really applied.

### #What's different in the Agents layout

- The status bar, the terminal button in the title bar and similar controls are hidden, and quick open, the explorer, search, the source control view, the command palette and Run Current File aren't in the menus or shortcuts.

- The session list on the left has New session and All sessions at the top — see Multiple sessions.

- The title bar has a Chat | Code switch: Chat sessions have no folder (always in Ask mode) and never touch your files — when you ask for a deck, a document or a picture, they make it in the conversation's own folder and hand it to you; Code sessions work in a folder. The switch only exists in the Agents layout.

## #The rest of the Appearance page

Settings → **Appearance**, from top to bottom:

SettingWhat it doesLight / DarkClick a thumbnail to switch at once. Light by default; on first launch it follows your systemNew lookOn by default, and it applies to the current layout only. Editor layout: the file tree, editor and chat sit together and tool calls in the chat fold into a single line. Agents layout: the chat fills the window, with a thin line between it and the session list and the right-hand panel (before 0.14.26 it was a rounded card floating on the background); the input bar shows only what you can use right now, and on macOS scroll bars stay hidden until you scroll. On macOS both move the menus into the menu bar at the top of the screen. Turn it off to go back to the earlier lookFont**New font** (default) or **Classic font**, for the interface text. Switching needs a restart, and it asks firstUI zoom50% to 200%, default 100%. ⌘Ctrl= ⌘Ctrl- ⌘Ctrl0 work tooIntro animationOn by default; turn it off and the intro isn't played on first launchWatch the intro againSee the previous sectionDayoSee the next sectionApp icon, App skinReplace the icon used in the app, or lay a background image under it — see [Settings](/en/docs/settings)
The code editor's font, font size and line height are under Settings → **Editor**.

On Windows, minimize, maximize and close now sit at the top left by default, drawn as red, yellow and green dots. To put them back at the top right, turn off **Mac layout** under Settings → **Experimental** → **Window layout**.

## #Dayo

Dayo is Mr. Day One's pixel mascot. He stands above the message box and acts out what the AI is doing: thinking, running tools, waiting for your answer, finishing, or hitting an error. His settings are under Settings → **Appearance** → **Dayo**:

SettingDefaultWhat it doesShow DayoOnTurn it off and he's gone, right awayDayo's workshopOffSee "Dayo's workshop" belowShow on desktopWhile workingDesktop app only. When you can't see Mr. Day One's window (minimized, covered, or on another desktop), Dayo steps out to the corner of your screen: he shows what the AI is working on, raises his hand when it needs your answer so you can reply right beside him, and holds up the result when it's done. Drag a link, screenshot or file onto him to start a new task. **While working** shows him only while the AI is running or waiting for you; **Always** whenever the window can't be seen; **Off** neverWeatherOffClick **Use my location** or **Enter a city** and agree to "Let Dayo use your location?", and he dresses for the local weather — umbrella, hat, fan. The location is rounded to about 1 km and stays on this computer; it's never uploaded to Mr. Day One's servers, and only that approximate location goes to the public weather service Open-Meteo. **Turn off** also deletes the saved locationGroove to musicOnWhen a music player is playing on this computer, Dayo puts on headphones and grooves along. It only checks locally which player is making sound — no song titles, nothing sent anywhere. The row appears only on macOS and WindowsRemindersOnDayo says a short line above the message box when you should take an umbrella, dress for the heat or cold, take a break after a long stretch, or get some sleep. Never while the AI is working
Dayo on the desktop: double-click him to open Mr. Day One; right-click for **Open Mr. Day One** and **Hide for now**. If you drag him somewhere, he comes back to that spot next time.

### #Dayo's workshop

Turn on **Dayo's workshop** under Settings → **Appearance** → **Dayo** (off by default). A small pixel workshop then opens between the conversation and the message box, and Dayo moves into it to work:

- Dayo builds what you asked for using the tools the AI is really using this turn (reading and writing files, running commands, installing, committing…). It follows only the session you're looking at.

- It's there whenever the current session has a conversation; it doesn't appear in an empty new session.

- The room changes with the date and with how many tasks you've finished: the more you finish, the higher the workshop's level, with an aquarium at 20 and a record player at 50; the first task you finish each day brings a parcel.

- The pointer turns into a hand over things you can click, and clicking shows a caption. The purple book on the collection shelf is the Field guide.

- With Agent team on, the helpers in the workshop are this session's team members.

- Only the switch and a record of what you've finished are stored on this computer — no conversation content.

## #Game mode

Choose **Game** under **Layout** (or the third card on first launch) and the whole window becomes a pixel map drawn from your real project. It's off by default.

- The map: folders are districts and files are houses, and every step the assistant takes shows up on it. Fog covers what it hasn't read yet. Each failed command becomes a bug, and the bug only falls when the same command later passes.

- Everything goes dark: your light/dark choice isn't changed, and comes back when you leave game mode.

- No code on screen: the code editor, terminal, diffs and file tree aren't shown in the game. Previews, plans, images, tables, PDFs and Office files open in a pixel window over the map.

- Controls: click the map first, then move with the arrow keys or WASD; hold ⇧Shift to run; scroll or + - to zoom; M for the whole town; F to follow the assistant; E or Space to interact; ↩Enter (Give an order) opens the message box.

- Buttons at the top: Conversation slides the chat in (Back to the map puts it away), Sessions lists your recent sessions, New session, Settings, and a sound button that cycles Sound on, Effects only and Muted.

- Leaving: there's no exit button in the game. Click Settings (it opens the General page), go to Appearance, and set Layout back to Editor or Agents.

### #The kingdom

Your town grows in the game: **Camp**, **Village**, **Town**, **City**, **Kingdom**. Two things in it touch real things:

- The grand project is this session's goal (/goal). At the end of each round it's checked to see whether it's been met — "Each check is one extra model call, so it costs a little."

- Decrees are really written into the project's AGENTS.md or CLAUDE.md, one line under a "Decrees (rules issued in the game)" heading. If neither file exists, AGENTS.md is created.

 [A tour of the window What each part of the Editor layout does](/en/docs/tour)[Multiple sessions The session list in the Agents layout](/en/docs/sessions)[Agent team Dayo hands work to several subagents](/en/docs/team-view)[Settings The other pages of the settings window](/en/docs/settings)

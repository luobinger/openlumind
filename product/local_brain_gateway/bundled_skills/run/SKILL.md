---
name: run
description: "要把应用真正跑起来、让用户看效果时读：「运行一下」「跑起来给我看看」「启动看看效果」「截个图看看」，做完一个应用先跑起来那一步、要在真程序里确认改动生效也算（这段对话里读过就不用再读）。讲按项目形态（命令行、服务、网页、Electron / Tauri 这类网页做的桌面程序、原生桌面、手机、终端界面、游戏、库）怎么启动、怎么驱动、看哪里——桌面程序看它自己的窗口，不是开发服务器的网址；摸清的启动方法记进 .openlumind/verify.md。只跑测试、问怎么部署上线不用读。"
---

# Running and driving the app

Running means launching the actual program and using it the way its user meets it: a command-line tool at its command, a server at its port, a GUI at its window. Not the test suite, not a build, not a script that imports an internal function and prints what it returns.

## 1. A recipe this project already has
Look before rediscovering:
- `.openlumind/launch.json` (or `.claude/launch.json`): the project's declared dev servers. `preview` action start with that name starts the server and opens it.
- `.openlumind/verify.md`: how an earlier session built, started and drove this project, and what tripped it up. Follow it as written. If it fails on its own mechanics (a renamed script, a moved port), fix that line once you have it running.
- `.openlumind/driver/`: a driver an earlier session wrote, a program that starts this project and drives it (verify.md says how to run it and which commands it takes). Use it instead of driving by hand.
With neither, read the package.json scripts, the README, the Makefile, Cargo.toml / pyproject.toml or the entry file, and pick the row below that matches what the project is, not what its folder is called.

## 2. Match the shape
- **Command-line tool or script**: bash / pwsh with the arguments a user would pass; read the exit code and the output. One that asks questions or redraws the screen (a REPL, a TUI, a wizard): terminal start, then terminal send the keys a user would press and read the screen it returns.
- **Server or API**: terminal start, terminal monitor (check_type url) until it answers, then http_request the route the work touches and read the body. A server that renders pages is also a web front end.
- **Web front end**: `preview` start (the first time, pass the command and port; they are saved to .openlumind/launch.json). It returns console errors, failed requests and a screenshot. Drive it with browser on that address: navigate, click, type, read. Before you call a page done, preview check once.
- **Desktop app built on web tech (Electron, Tauri, NW.js, CEF)**: the app is its window. The dev server (often localhost:5173) is only the renderer: it shows none of the main process, the preload bridge, native menus or file dialogs, and it can answer 404 at "/" while the window loads a different entry and works. A screenshot of the dev server's address is not the app running.
  - Electron: build the main process when the project compiles it (tsc or its build script), wait for the renderer's dev server when the window loads from it, then start Electron itself in a terminal tab with a debugging port: `npx electron . --remote-debugging-port=9222`. When the project's dev script launches Electron on its own (concurrently running the renderer and `electron .`), run only the renderer half of it, so there is one window and it is the one you can attach to. Then browser action attach with port 9222; from there every browser action (nodes, click, type, console, screenshot) works on the app's own window. A main process that exits (exit code 1, a stack trace in the tab) is the first finding: read the tab, fix it, start again.
  - Tauri: `npm run tauri dev` (or `cargo tauri dev`) in a terminal tab. The first build compiles the Rust side and takes minutes; wait for the window, not for a fixed time. On Windows, set `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` and attach as with Electron. On macOS the webview has no debugging port: drive it with `app` (screenshot the window, find, click and type by element), and give controls an aria-label when they have no name. On Linux it has none either, and `app` does not run there: use computer.
  - On macOS and Windows, `app` action screenshot of the running app shows the window as the user sees it, title bar and native chrome included.
- **Native desktop app** (SwiftUI / AppKit, WinUI / WPF, Qt, GTK, Flutter desktop, Swing / JavaFX): build it with bash / pwsh, launch it (terminal start, or open the built app), then `app` screenshot its window and act by element (macOS and Windows); computer for what has no element (a canvas, a drag between apps) and on Linux.
- **Mobile app**: `mobile`: boot an emulator or simulator, install the build, launch it, screenshot, find and tap.
- **Game**: start it the way its engine runs it and play it; the game-dev skill covers checking a game by playing it.
- **Library or SDK**: a scratch script that imports the package through its public entry, the way a user would, and prints what comes back.
When a row names a tool you do not have, say which one and use the nearest one you do have (computer for a window, screenshot for a page). Never describe a window or a page as seen when nothing showed it to you.

## 3. Drive it, don't just launch it
Launching only proves the entry point resolves. Take it to where a user would see something: run a representative command, hit the route, click the main button and fill the main form, then screenshot the window or page. Look at the screenshot. A blank or white window, a splash or loading screen, a 404, an error overlay or a login wall means it is not running yet; the console, the failed requests and the terminal tab say why. "The window should be open now" is not an observation: until a screenshot or the attached page shows it, you have not seen it.

## 4. Keep what you learned
When getting it to run took more than the obvious command (an install, an environment variable, a flag, a build step before launch, a different port, a patch), write it into `.openlumind/verify.md`: the start commands, the port, how to attach, the flows worth driving, the gotchas. Keep it short and plain. A web server also belongs in .openlumind/launch.json (preview start with a command saves it). When the obvious command just worked, write nothing.
If you had to write a driver to reach the app — a script that launches it and clicks, types, takes screenshots or calls into it — save it in `.openlumind/driver/` instead of deleting it, and make verify.md point at it, so the next session drives the app the same way. The `driver` skill, when your skills list has it, covers building one properly.

## 5. Leave it the way the user needs it
When the user asked to see it run, leave it running, started the way they will use it, and say where it is: the window, or the address. Stop only what you started for your own check. Report what you saw (what it opened on, what worked, what did not, with the output that shows it), not commands for the user to retype.

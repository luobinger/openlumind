---
name: driver
description: "要给这个项目写一个专门测试、调试它的驱动程序时读：用户要「写个测试工具 / 调试工具」「做个能自动启动、点按钮、截图的脚本」「以后改完都能这样测」；或者调试时要一次次把真程序走到出问题那一步（要登录、要先造数据、要按真流程整批跑、要点进某个窗口），或者 run / verify 里现成的工具够不着、得自己写脚本才驱动得了。讲怎么写：拿项目自己的真代码、真入口、真数据，按真程序的走法启动和操作它（命令行、服务、网页、Electron 这类桌面程序、内部模块各有写法），存进 .openlumind/driver/、在 .openlumind/verify.md 写清怎么用，下次测试和调试直接拿它跑。改一两行、跑一下现成测试就看得出来的不用读。"
---

# Building a driver for this project

Your job is to leave this project with a **driver**: a program that starts the user's real program the way it really runs and drives it — sends what a user or a calling program would send, reads back what comes out — so that you, and every later session, test and debug it by running it instead of by reading it. How to use it goes into `.openlumind/verify.md`.

That almost always means writing code, not just prose. A note that says "npm start opens a window" cannot click a button. Sometimes the button-clicker already exists — for a web page it is the IDE's preview and browser, for a server it is an HTTP request — and then the driver is the exact sequence of steps, written down after you ran it. Whatever its shape, it runs the project's own code: its real entry points, its real modules wired the way the program wires them, its real configuration and data. A copy of the logic re-written into a test script, or a mock standing in for the part that misbehaves, tests your copy, not the user's program.

## Definition of done
You are done when all of these are true:
1. You started the real program here and drove it through one real flow with the driver — the program, not its test suite. For anything with a window or a page, that means a screenshot you took and looked at.
2. The driver is saved in the project under `.openlumind/driver/`: a REPL or smoke script, a direct-invocation script, or — for a web page driven through the IDE's browser — the step list in verify.md.
3. `.openlumind/verify.md` documents the driver as the first path: how to start it, the commands it takes, where screenshots and logs land.
4. Every command in verify.md is one you ran in this session and saw work — not copied from the README, not inferred.
If you are about to write verify.md without (1), stop: you would be paraphrasing the README, and the README was not enough.

## 0. A driver this project already has
Read `.openlumind/verify.md` and list `.openlumind/driver/` first. If a driver is there, refine it rather than rewrite it: run it, fix what fails, add the command you need, keep what works.

## 1. Discover, and treat every claim as disprovable
Survey the package.json scripts, the README, the Makefile, the Dockerfile, the CI config (often more accurate than the README) and the entry files. Every claim in them is a hypothesis, the negative ones most of all:
- "Requires a paid account / a feature flag": the gate is code you can read. Find it (an environment variable, a build define, a config value), switch it for your local run, and write down what you switched.
- "Run npm start": that is the human path — it opens a window and waits. Find or build the programmatic one.
- "Only works on another system / with a GPU": try it here first; a crash names what is missing.
- Several apps in one repository: one driver per app the work touches; ask which one only when you cannot tell.

## 2. Build the harness the program needs
Work up to a real interaction:
- Install and build. When something is missing, note the exact command that fixed it.
- Start the program, not its test suite. Crashes and timeouts at this stage are normal: read the output, fix the cause, start it again.
- Build the handle that drives it, by the program's shape:
  - **Command-line tool or script**: a smoke script with two or three representative invocations and the output and exit code each one should give.
  - **Server or API**: start it in a terminal tab, terminal monitor its address until it answers, send the requests the work touches and read the bodies; stop it by its port. When that is more than a few lines, it is a smoke script in .openlumind/driver/ whose exit code says whether the server is healthy.
  - **Web front end**: `preview` start (its server goes into .openlumind/launch.json) and the IDE's browser are the driver — you script them, you do not write one. What you keep is the step list: open, wait for the element you need, click, type, read, screenshot, check the console for errors. A flow worth rerunning after every change can also be saved as a test_flow case.
  - **Desktop app built on web tech**: a REPL driver — a script that launches the app (Playwright's `_electron` for Electron; `chromium.connectOverCDP` where the webview has a debugging port), reads one command per line from stdin — launch, ss [name], click <selector>, click-text <text>, type <text>, press <key>, wait <selector>, eval <js>, text [selector], windows, quit — and prints what each one did. Start it in a terminal tab and drive it with terminal send, reading the screen it returns, so the slow app launches once. Begin minimal and grow the commands you need to reach the interesting part of the app (open a project, sign in as a test user, go to a view). Click through the DOM (element.click() inside an evaluate) rather than by coordinates when the content sits in a separate view, and list the windows: the real UI is often not the first one. Attaching the IDE's browser to the debugging port is the quick look; the driver is what the next session can rerun. Where the webview has no debugging port (Tauri on macOS or Linux), `app` is the handle and what you keep is the step list.
  - **Interactive terminal program (TUI, REPL, wizard)**: terminal start, terminal send the keys a user would press, terminal read or screen until the marker you expect appears. Write a driver script only when the same sequence will be needed again.
  - **Native desktop or mobile app**: build and launch it, drive it with `app` (macOS / Windows) or `mobile`, by element; what you keep is the sequence of steps.
  - **Library or SDK**: a smoke script that imports the package through its public entry, the way a user would, and does one real thing.
  - **Internal code** — a calculation, a parser, a pipeline stage, a job: cover the layer the work actually touches. When the bugs and changes in this project live inside, the driver's main entry is direct invocation: a script that imports the project's real modules and runs them the way the program does — the same entry function, the same shared objects and wiring, the same configuration and data (or a recorded real input) — and prints what the program would print or store. Pass the environment variable or flag that skips start-up guards when the program has one. Wire it like the real run, not like the most convenient call: state shared across calls and the order things are set up in are where such bugs live, and a shortcut that skips them cannot show them.
- Do one real flow end to end, through the interface the user uses: if users click a button, click the button rather than calling the function behind it. Look at the result. A blank window, a splash screen, a 404, an error overlay or a login wall means you are not there yet.
- Then run the tests. They are a sanity check, not the main event.
- Stop the tabs and ports you started for this, unless the user wants the program left running.

Obstacles are the content: every error you hit and what fixed it becomes a gotcha in verify.md, and often a command in the driver.

## 3. Debugging with it
When you build the driver to chase a bug, reproduce before you edit: run the flow that failed for the user — the same entry, data and settings — until you see their exact symptom, the same wrong number or the same error. A cause you found by reading is a candidate until that run shows it, and a cause that explains only part of the reports leaves another one to find. After the fix, run the same flow again and compare it with what the user expected; keep that flow in the driver as a command.

## 4. Write verify.md
Short. The driver is the substance; verify.md is its manual:
1. One paragraph: what the program is and how it is driven (the driver script in a terminal tab, the step list in the preview, a request to the server).
2. Setup and build: the exact commands in order, with any gate you switched and how.
3. **Run with the driver** first: how to start it, its commands, where screenshots and logs land.
4. The human path second, in one line, only if it differs.
5. Gotchas: the traps you actually hit and the workaround. If this section is generic, you did not fight hard enough.
6. Troubleshooting: symptom → fix, only errors you saw.
Keep it verified (you ran it), prescriptive (one path, not options) and honest (flaky or slow: say so). A recipe that run or verify already left in verify.md is extended, not replaced.

## 5. Check the recipe
From a fresh terminal tab, follow verify.md line by line without improvising. Any step you had to improvise is a gap: fix it there.

## Where it lives
The driver is tooling for whoever works on this project next, not product code: it lives in `.openlumind/driver/` and may be rougher than the product. Its own dependencies (Playwright, for example) go in a package.json inside `.openlumind/driver/`, not into the product's. It is not a scratch check, so it stays when you finish. If it grows into something the project's own test suite wants — shared launch helpers, a real end-to-end harness — move it into the project's scripts/ or e2e/ folder and update verify.md.

## Red flags: you are about to deliver the wrong thing
- You have not looked at a screenshot of a program that has a window: you did not run it.
- The program is interactive and nothing in .openlumind/driver/ or verify.md can drive it.
- The driver re-implements the program's logic, or mocks the part under test, instead of running the real code.
- verify.md reads like the README: the same commands and the same caveats.
- The troubleshooting section is generic: real runs produce specific, strange errors.
- You wrote "not supported here" without trying to start it.
- Everything worked the first time: either the program is trivial, or you ran the test suite and called it done.

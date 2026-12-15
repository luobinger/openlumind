---
name: verify
description: "交付一处不小的改动之前读一次（命令行程序、服务、网页、桌面程序、库都算；这段对话里读过就不用再读）。讲怎么把改动真正跑起来看——跑命令、发请求、在浏览器里点、写一小段调用公开接口的脚本——再试几个用户会弄错的情况，把输出当证据；第一次摸清这个项目怎么启动就记进 .openlumind/verify.md，下次直接用。改一两行、只改了文档、注释或测试文件不用读。"
---

# Verifying a change

Verification is watching the change work. Build it, run it, drive it to the place where the changed code executes, and capture what it does. That output is your evidence; reading the code again is not.

Tests, the type-checker and the build are worth one run when the project has them, because nothing else will run them here. They are not this check: they show the code compiles and the old cases still pass, not that this change does what was asked. Calling an internal function from a script you wrote (`import { foo } from "./src/..."`, then printing `foo(x)`) only tests your own reading of `foo`. Whatever calls `foo` in the real program ends at a command, a request or a screen. Go there.

## 1. The change and the claim
Know exactly what you are verifying: the files you changed in this task, or in a git repository `git diff HEAD --stat` plus any earlier commits the work spans. The request is the claim and the diff is the truth. If they disagree, that is a finding.

## 2. The surface
The surface is where a user, a person or another program, meets the change. Observe there:
- a command-line program or script: run it the way it is run (bash / pwsh), with the arguments that reach the change; an interactive one goes in a terminal tab (terminal start, then read), where you type what a user would type
- a server or API: start it in a terminal tab, wait until it answers, send the real request (curl or a short script) and read the response
- a web page or front end: open it — with `preview` action start when you have that tool (its servers live in the project's launch file, `.openlumind/launch.json`; add the entry the first time you work out how to start it), otherwise start the dev server in a terminal tab — and use it in the IDE browser: click, type, submit. With `preview`, check once for what a machine can see is broken at desktop and phone width. The page text or a screenshot is the evidence
- a desktop or mobile app: launch it and look at its real window, the way the `run` skill describes for its kind (`app` screenshot of the window, browser attach for Electron, `mobile` for a phone); the dev server's address is not the window
- a library: a short scratch script that imports the package the way a user would, through its public entry rather than ./src internals, and prints what comes back
- a data or batch job: run it on a real input and read the output
- a prompt or agent configuration: run the agent and read what it does
An internal function is not a surface: follow its callers until you reach one of the above. When nothing can run at all (docs, comments, config the program never reads, type declarations only), say so in one line and stop. Do not run tests to fill the space.

## 3. Get a handle
First look for `.openlumind/verify.md` at the project root: a recipe an earlier session left for this project, with how to build, start and drive it and what tripped it up. Use it, and when it points at a driver in `.openlumind/driver/` — a program that starts this project and drives it — that driver is your handle. Without one, work it out from the README, package.json scripts, Makefile, Dockerfile or the entry file. When the declared dependencies are all that is missing, install them with the project's own package manager. If it still does not run after a fair try, stop and say exactly where it stopped, with the command and its output.
After you got it running from nothing, write `.openlumind/verify.md`: the commands that worked, the flows worth driving, the gotchas. Keep it short and plain. A driver you had to write to reach the surface stays in `.openlumind/driver/` with verify.md pointing at it; it is not a scratch script to delete. When a recipe already exists, edit it only where it steered you wrong — a command that failed, a step it was missing — and never rewrite it for style.

## 4. Drive it
Take the smallest path that makes the changed code execute. Changed a flag: run with it. Changed a handler: hit that route. Changed error handling: trigger the error. Changed a page: open it and do what the change is for.
Read your plan back before you run it. If every step is build, type-check or a test file, you have planned a CI rerun, not a verification; find a step that reaches the surface.
Go end to end, through the real interface. If users click buttons, click the buttons instead of calling the API underneath. Pieces that pass on their own do not show the flow works; the seams are where bugs hide.
A path that deletes, publishes, sends messages, pays, or writes outside the project, with no dry run or safe target, is not driven live. Verify around it and say which path you did not exercise.

## 5. Push on it
The happy path checking out is half the job. At the same surface, try what a user would get wrong, picking what the change points at:
- a new option or field: empty, given twice, conflicting with another, misspelled (does the error name it?)
- a new route or handler: wrong method, malformed body, missing field, oversized input
- a changed error path: the neighbouring errors it did not touch
- a page or form: submit it empty, double-click, reload halfway, go back, a narrow window
- state or storage: do it twice, on stale data, after a restart (is it still there?)
Stop when the obvious neighbours are covered or you hit something worth a warning. A probe that finds nothing still counts: say what you tried and what came back.

## 6. Capture and clean up
Keep the actual output: command output, response bodies, page text, screenshots. When something unexpected shows up, capture it and decide whether it comes from the change or the environment; unrelated breakage is a finding, not noise. Start what you launch in a temporary directory on a free port, stop the servers and terminal tabs you started for the check when you are done, and delete scratch scripts unless the user wants them; what the user asked you to build and run stays running for them, started the way they will use it.

## 7. Verdict
- passed: you ran it and the change did what it should at its surface. Not "the tests pass", "it builds" or "the code looks right".
- failed: you ran it and it does not, or it broke something else. Then the work is not done: fix it and drive it again before you report.
- blocked: you could not get it to a state where the change runs. Say exactly where it stopped.
- nothing to run: there is no runtime surface. One line why.
There is no partial pass: three out of four is failed until the fourth passes or is explained. When the output is ambiguous, treat it as failed and quote it rather than reading a pass into it.

Report it in your closing message in plain sentences, problems first: what failed or could not be reached, quoting the output that decides it. What passed needs no list and no quoted output: say what now works and where the user uses it, and name a check only inside the sentence whose claim rests on it. No "verified" section and no commands for the user to retype, unless the user asked for a verification report.

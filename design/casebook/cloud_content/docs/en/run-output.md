# Running and output
Run the current file with one key, find where results and errors show up, and debug Python, JavaScript, TypeScript and Go with breakpoints.

On this page - Run the current file
- Which files it can run
- Web files
- Errors: the Problems panel
- The Output panel
- Debugging with breakpoints
Finished a script and want to try it? You don't have to type the command: press ⌘CtrlR and Mr. Day One picks the right command for the file type and runs it in the terminal. Errors are collected in the Problems panel, and the bug button in the title bar starts a debugger with breakpoints.

## #Run the current file
- Open the fileMake it the active editor tab. With no file open, the app asks you to open one first.
- Press ⌘CtrlROr choose Tools → Run Current File, or click the triangle-shaped Run button in the title bar.
- Read the result in the terminalThe terminal panel opens if it was closed. Mr. Day One clears the screen, types the command into the currently selected terminal tab and presses Enter; the program's output, errors and exit all appear there.
Web files (HTML, CSS, Vue, Svelte, Astro) don't go to the terminal; they open in Live Preview instead — see "Web files" below.

If the file has unsaved changes, it is saved first. If saving fails, nothing runs and the app tells you the file couldn't be written safely.

## #Which files it can run

The command depends on the file extension. The tools themselves must already be installed on your computer (running a `.go` file needs Go); Mr. Day One doesn't install language runtimes for you.

FileHow it runs`.js` `.mjs` `.cjs``node``.ts` `.tsx` `.mts` `.cts` `.jsx``npx --yes tsx``.py` `.pyw``python3` on macOS, `py -3` on Windows`.sh` `.bash` / `.zsh` / `.fish``bash` / `zsh` / `fish``.ps1``pwsh``.rb` `.php` `.swift` `.lua` `.dart``ruby` `php` `swift` `lua` `dart``.go``go run``.rs` `.c` `.cpp` `.cc` `.cxx` `.c++` `.pas` `.pp`compiled into a temporary folder, then run (`rustc`, `cc`, `c++ -std=c++17`, `fpc`)`.java``javac` then `java`, in the file's folder`.kt` `.kts``kotlinc-jvm` into a jar, then `java -jar``.cs` / `.fsx``dotnet script` / `dotnet fsi``.pl` `.pm` `.r` `.jl` `.ex` `.exs` `.erl``perl` `Rscript` `julia` `elixir` `escript``.clj` `.cljs` `.cljc` `.scala` `.sc` `.groovy` `.hs` `.lhs``clojure` `scala` `groovy` `runghc``.nim` `.zig` `.v``nim c -r` `zig run` `v run``.m` / `.do``octave` / `stata -b do``.json`pretty-printed by Python (which also tells you if it's invalid)`.yaml` `.yml`parsed and printed by Python (needs PyYAML)`.sql`run by `sqlite3``Dockerfile` / `Makefile``docker build` / `make``.html` `.htm` `.css` `.scss` `.less`opens in Live Preview, on the project's dev server or the built-in local server — see below`.vue` `.svelte` `.astro`starts the project's dev server in Live Preview — see below
Anything else gets a note that this file type can't be run. The Run button is greyed out while an image, PDF, video, the Live Preview tab, the plan tab, the Tasks tab or an assembled interface's tab is in front.

On Windows, `.sh` files need Git for Windows (which brings bash); without it the terminal reports that the command doesn't exist.

## #Web files

Pressing ⌘CtrlR on an HTML, CSS, Vue, Svelte or Astro file decides how to open it in this order:

SituationWhat happensThe project has a `.mrdayone/launch.json` (or `.claude/launch.json`)The launch file's **first entry** starts: its command runs in a terminal tab named "▶ name", you see "Starting “name”…", and once something answers at its address the Live Preview opens on it. If the server is already running, the preview simply opens — no second copy is started. When it doesn't come up you're told why, for example "“name” started and then exited — see the output in the terminal"No launch file, but the project's dev server can be recognised (dev or start-type scripts in `package.json`, say, or Django's `manage.py`); Vue, Svelte and Astro files always take this routeAn empty Live Preview opens showing the command it found and **Start and preview**. Only when you click is the command written into `.mrdayone/launch.json`, run in a terminal and previewed; from then on your Run and the assistant's previews both use it. If nothing is recognised, it suggests asking the AI to start it up and take a lookJust a web page, and no dev server in the projectThe page opens straight away in Live Preview on Mr. Day One's built-in local server (a stylesheet such as a CSS file opens its folder's `index.html`)
The built-in local server needs no Python and doesn't occupy a terminal: when the folder's pages, styles, scripts, JSON or images change, the page reloads within a second. In 0.14.24 and earlier, a single page started a Python preview server in the terminal, and Vue-type files opened in your system browser through Vite.

The assistant uses the same launch file and the same terminal when it starts a preview server; how to write the file, and what the preview can do, is in [Live preview](/en/docs/preview).

## #Errors: the Problems panel

Open it with **View → Problems** (⇧Shift⌘CtrlM), or click the two counters (errors and warnings) next to Commands on the left of the status bar.

- It lists errors and warnings only, grouped by file: the file you have open first, then the files with the most errors.

- Each entry shows the message, where it came from, and its position (Ln line, Col column); click it to jump there.

- The header sums it up, for example "2 errors · 5 warnings"; with nothing to report it says "No problems have been detected."

The diagnostics come from two places. Checking for JavaScript, TypeScript, JSON and CSS is built into the editor. Python, Go, Rust, C/C++, Java and other languages need that language's **language server**: when you open such a file and the server isn't on your computer, a notification says so (for example "The Pyright language server is missing"; at most three times per language). When the app knows how to install it, the notification has an **Install** button: the install runs in the background, a progress card shows its output line by line, and at the end it tells you it's installed ("Pyright installed" — no need to reopen the file) or that it failed, with the line of output that explains why. You can write and run code without it. On the right of the status bar, "LSP: …" shows which language servers are running; when it says a server isn't started, click it to try again.

After the assistant edits files, it checks these same diagnostics to see whether it broke anything.

## #The Output panel

**View → Output** (⌃Ctrl⇧ShiftU) opens the Output panel, with a drop-down for three channels — Language Service, Tasks and Extensions — and a button to clear it.

To be clear about it: **your program's output is not here; it's in the terminal.** In this version nothing is written to the Language Service and Tasks channels. The Extensions channel only logs what AI Composer did (the multi-file rewrite panel that ⇧Shift⌘CtrlA adds the current file to).

## #Debugging with breakpoints

To the left of the Run button in the title bar is a bug-shaped Debug button. For **Python, JavaScript, TypeScript and Go** files, click it (or press F5 in the editor) to run the current file under the debugger — no configuration needed. For Go it debugs the package the file belongs to. Other file types get a note that one-click debugging supports Python, JS, TS and Go only.

- Set breakpointsClick in the line-number area on the left of the editor, or put the cursor on the line and press F9.
- Let the assistant debugThe assistant can use the same debugger: it sets breakpoints on the lines it suspects (optionally with a condition, such as "stop only when i is 37"), which show in the editor gutter like your own and can be clicked away; after you press F5 it waits for the program to stop, steps through line by line, into and out of functions, reads the variables at each level, and evaluates expressions right there, instead of adding print statements and running again. Starting the session is still up to you — it tells you when to press F5.
- Start debuggingClick Debug or press F5. The first time you debug JavaScript, TypeScript or Go without a debugger installed, a notification ("Debugger missing: …") offers 安装并调试 ("install and debug"); once it's installed, debugging starts by itself. For Python, a missing debugpy is installed without asking: straight into the project's own virtual environment (.venv or venv), or into your Python if there is none, and the program then runs with that same interpreter.
- Look around when it stopsWhen a breakpoint hits, the left sidebar gets a Debug tab with Variables, Call Stack and Breakpoints. The terminal panel gets a Debug Console tab with the program's output and an input box for evaluating expressions. A small debug toolbar floats over the top of the editor.
ActionKeyToolbar buttonContinueF5继续Step overF10单步跳过Step intoF11单步进入Step out⇧ShiftF11单步跳出Stop⇧ShiftF5停止Pause / Restart—暂停 / 重启
The keys work while the editor has focus. During a session the status bar shows "Debug: running" or "Debug: paused"; click it to get back to the debug console. When the program ends, the console prints a line saying it exited, and both the Debug tab and the console stay open so you can read the results. Click another sidebar tab to leave, and the × on the console tab to close it.

[Terminal Terminal tabs, splitting and new terminals](/en/docs/terminal)[Live preview See a local web page inside the editor](/en/docs/preview)[Keyboard shortcuts Every key for running, debugging and panels](/en/docs/shortcuts)[Troubleshooting What to do when a command hangs or can't be found](/en/docs/troubleshooting)

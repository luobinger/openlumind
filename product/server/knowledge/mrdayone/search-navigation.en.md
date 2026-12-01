# Search and navigation
Open files by name, use the command palette, search and replace across the whole project, jump to definitions and references, read errors, and see where each language's code intelligence comes from.

On this page - Open a file by name
- The command palette
- Search the whole project
- Replace across the project
- Jump to definitions and references
- Where language features come from
- Read errors: the Problems panel
In a big project, finding things takes longer than writing them. This page covers four ways to find something — by file name, by command, by text and by code structure (definitions and references) — and how to install the language services behind features like Go to Definition.

## #Open a file by name

Press ⌘CtrlP and type part of a file name or path ("Type a file name to open…"). The letters don't have to be adjacent, only in order — `srcapp` finds `src/app.ts`. Up to 50 results are listed; use ↑ ↓ to choose, ↩Enter to open and Esc to close.

It lists files in the **active folder** (in a multi-folder workspace, only the active one — see [Projects and workspaces](/en/docs/projects)).

## #The command palette

Press ⇧Shift⌘CtrlP, or click **Commands** at the far left of the status bar. Type part of a command ("Type a command…"); matching is fuzzy here too. With the box empty, the commands you used recently come first ("recently used", then "other commands"). Commands that have a shortcut show it on the right.

Among the commands: Quick Open, New File…, Toggle Auto Save, New Window, New Terminal, Kill All Terminals, SSH Connections, Toggle Split Editor, Pin/Unpin Tab, Toggle Zen Mode, Stash and Pop Latest Stash, Toggle Git Blame, Manage project memory, Live Preview with its Reload and Point at an Element for AI commands, Plugins and Plugins: Pick something in the interface, Clean Up Old Version Leftovers, Settings, Keyboard Shortcuts, and AI Settings…

## #Search the whole project

Press ⇧Shift⌘CtrlF or choose **View → Search**; the sidebar turns into a search box ("Search in folder…").

- It searches as you type; press ↩Enter to search immediately.

- Aa on the right toggles Match Case.

- It matches plain text; regular expressions aren't supported.

- Results are grouped by file with a hit count on each; click a file row to fold or unfold it, click a result line to open the file with that match selected.

**What it searches**: the active folder. It skips dependency and build folders such as `node_modules`, `dist`, `build`, `out`, `target`, `vendor`, `coverage`, `__pycache__`, `venv`, `Pods` and `bower_components`; hidden tool folders such as `.git`, `.next`, `.venv`, `.idea` and `.vscode`; files over 2 MB; binary files; and files that aren't UTF-8.

**Limits**: at most 2,000 results in one search, 50 per file, and 20,000 files scanned. When a limit is hit, the result count carries a note (未搜完，已达上限, "search incomplete, limit reached"); if nothing was found and the limit was hit, it says plainly that the search didn't finish, so no result doesn't mean the project has none. Try a more specific term.

## #Replace across the project

Under the search box is a "Replace with…" row with two buttons on the right:

- Replace: changes only the first file it can change, replacing every match in it.

- Replace All: changes every file with matches.

The replacement is literal text — exactly what you type. **Files with unsaved changes are skipped**, and the message at the end lists what was skipped or failed, alongside a count such as "Replaced 12 occurrences in 3 files".

## #Jump to definitions and references

To do thisDo thisGo to the definitionF12, or hold ⌘Ctrl and click the name; on macOS, holding ⌃ and clicking a name works tooPeek at the definition in place⌥AltF12Find all references⇧ShiftF12Rename a symbol (and all its references)F2See docs and typesRest the pointer on a nameGo to a line⌃CtrlG, or click "Ln x, Col y" in the status barBack to the previous place / forwardmacOS ⌃- / ⌃⇧-; Windows Alt+← / Alt+→Next problem⌥AltF8 (in the current file)Open a web address in the codeHold ⌘Ctrl and click it to open it in your browser; a plain click just places the cursor so you can edit it
A definition in another file opens that file directly; when there are several candidates, a peek box lets you choose. On macOS, ⌃-clicking empty space or punctuation still opens the context menu. All of these rely on the language's language service — see the next section.

## #Where language features come from

**Nothing to install**: JavaScript, TypeScript, JSON, CSS and HTML are handled by the editor's built-in language service — completions, hover docs, navigation and errors all work out of the box. JavaScript reports syntax errors only; TypeScript also reports type errors. When you open a project, up to 60 of its JavaScript, TypeScript and JSON files are loaded in the background so jumping across files works right away, and path aliases from the project's `tsconfig` (like `@/components/…`) are picked up. On top of that, when you open or switch to a JavaScript / TypeScript file, the project files it imports (and one more level of re-exports) are loaded too, so jumping to a declaration in another file doesn't stop at the import line.

**Needs a language server**: Python, Rust, Go, C / C++ / Objective-C, Java, Ruby, PHP, Lua, Shell, YAML, C#, Kotlin, Swift, Dart, Elixir, Clojure, Scala, Terraform (HCL), GraphQL, Dockerfile and Vue. The server has to be installed on your computer.

The first time you open such a file without its server installed, a notification appears at the bottom right saying the language server is missing (缺少 … 语言服务器). Its message (in Chinese) says that installing it gives you smart completion and go-to-definition, and that without it you can still write and run code as usual.

Its **Install** button (安装) installs the server in the background — nothing is typed into your terminal. A progress card at the bottom right shows the command being run and its latest line of output. When it's done you're told it installed and that completion and navigation are ready without reopening the file; if it fails you're told so on the spot, with the line of output that explains why. An install still running after 20 minutes is stopped.

Which command is used depends on what your computer has: for each language the options below are tried in order, and the first one whose program is found is used. Servers installed with npm go into Mr. Day One's own folder, so no administrator rights are needed.

LanguageLanguage serverHow it's installed (in order)PythonPyrightnpm (`pyright`) → `uv tool install pyright` → `pipx install pyright` → on macOS `brew install pyright`, then `python3 -m pip install --user pyright`; on Windows `py -m pip install pyright`Rustrust-analyzer`rustup component add rust-analyzer`; on macOS without rustup, `brew install rust-analyzer`Gogopls`go install golang.org/x/tools/gopls@latest`RubySolargraph`gem install solargraph` (never with macOS's built-in system Ruby); on macOS, then `brew install solargraph`PHP / Shell / YAML / GraphQL / Dockerfile / VueThe matching npm packagenpm; Shell, YAML and Dockerfile fall back to brew on macOSC / C++ / Objective-CclangdmacOS: `xcode-select --install` opens the system installer — install the Command Line Tools and the server is picked up by itself; Windows: `winget install -e --id LLVM.LLVM`Java / Kotlin / Elixir / Clojure / Scalajdtls and othersbrew on macOS; no one-click install on WindowsLua / Terraform / Dartlua-language-server and othersbrew on macOS, winget on Windows
Some languages have no reliable one-click package on a platform (C# and Swift, and on Windows also Java, Kotlin, Elixir, Clojure and Scala); the notification then says you need to install it by hand and has no install button. If none of the programs in the table (npm, say) is on your computer, the notification says so and asks you to install one of them first — again with no button. When a version manager such as rustup or pyenv has an entry for the server but the current version doesn't have it installed, the notification says the server isn't set up yet, quotes the manager's own message, and **Install** adds it. You're reminded at most three times per language.

**Is it running?** "LSP: python, rust" at the right of the status bar means those two are running; anything followed by "starting…" is still starting up. When the current file's language should have a server but it isn't running, the status bar shows "LSP: language" with 未启动 ("not started") — click it to retry; 重启中… means it is restarting by itself. When you switch projects, language servers restart for the new project.

## #Read errors: the Problems panel

Press ⇧Shift⌘CtrlM (**View → Problems**), or click the two numbered icons at the left of the status bar, to open the Problems panel. It lists errors and warnings grouped by file; click one to jump to that line. The two numbers in the status bar always show the current totals.

The assistant reads these errors too after it edits code, counting only the ones it introduced in that round — see [Watching it work](/en/docs/watch-it-work). More about the Problems and Output panels is in [Running and output](/en/docs/run-output).

[Editing code Tabs, saving, find and replace, ⌘K](/en/docs/editing)[Running and output Running files, the Problems panel, debugging](/en/docs/run-output)[@ mentions Point the assistant straight at files, selected code and terminal output](/en/docs/at-mentions)[Shortcuts Every key in one list](/en/docs/shortcuts)

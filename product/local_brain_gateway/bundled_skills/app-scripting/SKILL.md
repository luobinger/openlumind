---
name: app-scripting
description: Drive desktop apps through their own scripting language instead of clicking their UI. SketchUp is ready to go (a Ruby bridge this skill installs into the user's SketchUp on Mac or Windows; build and edit models step by step, every step one undo that is rolled back if it fails, look at the model from several sides). Apps built on a web engine (Electron, CEF, WebView2: Baidu Netdisk, Feishu / Lark, QQ, DingTalk, VS Code, Slack, Notion, Discord, Obsidian and many more) are reopened with a debugging port and driven through the browser tool by their page elements instead of pixels. For any other app with a language inside (Rhino, Maya, Houdini, Cinema 4D, FreeCAD, KiCad, AutoCAD, Photoshop, Illustrator, After Effects, DaVinci Resolve, OBS, Office, Keynote and more) it says which door that app has and gives a bridge template to open one. Read before doing more than a few clicks of work inside a desktop app (modeling, drawing, batch edits, precise geometry, layers, timelines, or any longer task in a chat, cloud-drive or office app), or when the user asks to automate one.
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Driving apps through their own scripting

Clicking is fine for a few steps. Real work inside a desktop app (a building in SketchUp, two hundred layers renamed in Photoshop, a timeline cut in Resolve) goes through the app's own scripting: the same API its menus call, exact numbers instead of mouse positions, and you read back what happened instead of guessing from a screenshot. A 3D viewport in particular shows you pixels, not geometry: through the screen you cannot tell which face you hit or how long an edge is.

Pass absolute paths everywhere (the bridges run inside other programs, whose working folder is not yours).

## Which door the app has
Take the first that exists:
1. **A bridge in this skill**: SketchUp (next section).
2. **Its own tools in OpenLumind**: Blender, read the `blender` skill (official Blender tools); Godot, Unity, Unreal, their skills.
3. **A door from outside**: AppleScript / JXA on Mac (`app` tool, action `script`) for Office, Keynote, Numbers, Pages, Finder, and Photoshop / Illustrator / InDesign through `do javascript`; COM from Windows PowerShell; a command line (`blender -b -P`, `FreeCADCmd`, `soffice --headless`, `inkscape --actions`, `kicad-cli`). `${CLAUDE_SKILL_DIR}/apps/other-apps.md` lists what each common app has.
4. **Built on a web engine** (Electron, CEF, WebView2, Qt WebEngine: most chat, cloud-drive, note and editor apps made in the last ten years): reopen it with a debugging port and attach the browser tool ("Apps built on a web engine" below). Its windows are web pages then: read the text, click a button by what it is.
5. **A language inside, no door outside** (Rhino, Maya, Houdini, Cinema 4D, FreeCAD or KiCad with their windows open, ...): open one with a bridge from `${CLAUDE_SKILL_DIR}/bridges/python_bridge.py` ("Another app" below).
6. **Nothing of the above** (native apps without scripting such as WeChat, Telegram, Steam; Qt apps; games): the screen, `app` / `computer`. Before giving up on a better door, check what the app is built on: `browser` action `attach` with `app` set says whether it is a web-engine app.

Not sure whether someone already wrapped the app? `mcp_server` action `search` with its name. A wrapper that needs a plugin inside the app still needs that plugin installed; check before relying on it.

## SketchUp
Desktop SketchUp (Pro / Studio, Mac or Windows) runs Ruby. SketchUp for Web and SketchUp Go run none: there it is the screen, or, to build something new from scratch, Trimble's own connector (a remote MCP server, `https://api.sketchup.com/mcp/v1/sketchup/mcp`, signed in with the user's Trimble ID; it models in Trimble's cloud and hands back a .skp, it cannot touch a file the user has open).

1. **Install**: Mac `bash "${CLAUDE_SKILL_DIR}/scripts/sketchup-install.sh"`; Windows `powershell -ExecutionPolicy Bypass -File "${CLAUDE_SKILL_DIR}/scripts/sketchup-install.ps1"`. It copies the bridge into the Plugins folder of every SketchUp it finds and says where things stand. The exit code is the answer: 0 the bridge answers, 3 installed but not answering yet (the last lines say the one thing to do), 2 no desktop SketchUp. `--launch` / `-Launch` also opens SketchUp and waits for the bridge.
2. **Not answering yet**:
   - SketchUp open without the bridge (it only loads plugins when it starts): the script prints a `load "…"` line. Run it in SketchUp's Ruby Console: open the console from SketchUp's menus with the `app` tool, type the line, press Return. Or ask the user to restart SketchUp.
   - SketchUp still starting: look at its window. A sign-in or license screen is the user's to do; on the welcome screen pick a template; a list of unidentified extensions to approve is the user's decision. If SketchUp is fully open and the bridge still is not answering, its extension loading policy blocked the unsigned file: load it from the Ruby Console.
   - `~/.openlumind/app-bridges/sketchup.json` is written by the bridge each time it starts: whether it is listening, and if not, why (the port taken by another program, an unreadable auth file). No file at all means the bridge never ran in this SketchUp.
3. **Work one step per call.** Write the step to a file and send it:
   ```bash
   curl -sS --fail-with-body -H @"$HOME/.openlumind/app-bridges/auth-header" --data-binary @step.rb http://127.0.0.1:47621/run
   ```
   Windows PowerShell: `curl.exe -sS --fail-with-body -H "@$HOME\.openlumind\app-bridges\auth-header" --data-binary "@step.rb" http://127.0.0.1:47621/run` (`curl.exe`: plain `curl` there is PowerShell's own command). A curl too old to know `--fail-with-body` (early Windows 10): leave that flag out and read `ok` in the reply instead of the exit code.
   The reply is JSON: `value` (inspect of the last expression), `json` (the same as data when it is data), `out` (what `puts` printed). A step that raises exits non-zero with `error` and `at` (the line in your code), and **nothing it did stays in the model** (`rolled_back: true`): fix it and send it again. Variables and methods you define stay for the next call. Shortcuts: `model`, `ents` (the active entities: inside the group the user has open, if any), `sel`.
   Each call is one Undo step for the user, labelled "OpenLumind" (`?name=Walls` labels it). Send steps that open or save files with `?undo=0`.
4. **Look every few steps**:
   ```bash
   curl -sS --fail-with-body -H @"$HOME/.openlumind/app-bridges/auth-header" --data-binary '{"out":"/abs/folder/.preview/house.png","views":"iso,front,top"}' http://127.0.0.1:47621/look
   ```
   One PNG per view (`house-iso.png`, `house-front.png`, ...; `current` is what the user sees; also `back`, `left`, `right`; `"w"` / `"h"` for the size), and the user's camera is put back afterwards. Put `out` inside the opened folder: `view_image` only opens images there. Compare with what was asked: proportions, where parts meet, faces showing their back side (blue-grey by default), missing or doubled faces. Fix before going on.
   `curl ... http://127.0.0.1:47621/summary` lists what is in the model: counts, groups and components with their sizes in mm, tags, materials, scenes, bounds. Read it before changing a model you did not build.
5. **Before writing modeling code, read `${CLAUDE_SKILL_DIR}/apps/sketchup.md`**: lengths are inches inside, faces drawn on the ground point down, every object in its own group, components for repeats.

The user's model is theirs: look before changing what you did not build, don't delete or purge without asking, save only when asked or when you started a new file (`model.save("/abs/house.skp")`, with `?undo=0`). Never call `UI.messagebox` or `UI.inputbox`: they wait for a click and the call hangs. A step that never returns freezes SketchUp, so keep steps short. `GET /ping` says which SketchUp answered and which file it has open.

## Apps built on a web engine
Mac: `bash "${CLAUDE_SKILL_DIR}/scripts/debug-relaunch.sh" "<app name or /Applications/App.app>"`; Windows: `powershell -ExecutionPolicy Bypass -File "${CLAUDE_SKILL_DIR}/scripts/debug-relaunch.ps1" "<app name or path to its .exe>"`. Names as people say them work (`百度网盘`, `飞书`, `Visual Studio Code`). It finds the app, checks it is built on a web engine, opens it with a free debugging port and waits until the port answers; its last line is the call to make next: `browser(action="attach", port=N)`. From then on the app's window is a page in the browser tool: read it, click and type by element, take screenshots; `browser` action `close` only disconnects.
Many of these apps draw only a frame in their main window and put the real screen (a login page, the file list, the chat) in an embedded page (`<webview>`). If the attached window has almost nothing in it, the attach reply lists the embedded pages: switch with `browser(action="tab", op="switch", tab=N)`; `op="list"` shows them all.
The exit code is the answer: 0 the port answers; 2 no such app, or not a web-engine app (use `app`); 3 it is running and nothing was touched; 4 it opened but this app turns the debugging port off (use `app`); 5 it would not quit.
- **It is already running** (exit 3): reopening closes its windows, so whatever it is doing stops (an upload or download, a call, a half-written message). Ask the user first unless they clearly asked you to work in it now, then run the same command with `--restart` (Windows `-Restart`). It quits the normal way, exactly like Cmd-Q / the close button; the app asks about unsaved work itself. It never force-quits: exit 5 means the app is waiting on a dialog, refused, or went to the tray; ask the user to quit it.
- **When you are done**, put it back the way you found it: it was running before, `--restore` (`-Restore`) reopens it without the port; you opened it only for this task, `--quit` (`-Quit`) closes it. Until then anything on this computer could drive the app through that port, so do not leave it open longer than the task needs; tell the user if you leave it.
- Signing in, scanning a QR code, payment and verification codes inside these apps stay the user's to do, as anywhere else.

## Another app: open a door
For an app with Python inside (most 3D, CAD, compositing and EDA apps):
1. Copy `${CLAUDE_SKILL_DIR}/bridges/python_bridge.py` to `~/.openlumind/app-bridges/<app>/bridge.py`. Set `APP`, a free `PORT` in 47622–47699, and `SCHEDULE` (how code reaches the app's main thread; the file lists the options and which have been run). If the app can render or describe its document, fill in `LOOK` / `SUMMARY`.
2. Run it the way that app runs Python at startup or from its console (`${CLAUDE_SKILL_DIR}/apps/other-apps.md` says where to start). Check with `/ping`, then a one-line `/run`.
3. Work exactly as with SketchUp: same header file, same replies, same exit codes. In Python the last expression's value comes back; assign to names to keep things for the next call.
4. Write a `README.md` next to it (how it is loaded, which `SCHEDULE` worked), so the next session reuses it instead of starting over.

An app with another language inside (Ruby, JavaScript, Lua): mirror `${CLAUDE_SKILL_DIR}/bridges/sketchup.rb`; the contract is in its header. Keep its rules: 127.0.0.1 only, the shared header file, refuse requests that carry an `Origin` header, run the code on the app's main thread, one request at a time.

## Native apps without scripting: App-as-API action cards (zero screenshots)
For native apps that have no embedded interpreter or CDP port (Finder, TextEdit, Notes, WeChat, custom Qt/Cocoa/Win32 tools):
- Instead of taking screenshots on every turn and guessing pixel `[x, y]`, pass semantic accessibility locators (`role`, `title_contains`) directly inside `app(action="batch", app="...", actions=[{"action":"click","role":"AXButton","title_contains":"Export"}, {"action":"type","text":"report"}])` — the IDE resolves `app.find` in the background without capturing any screenshot or stealing focus.
- Once a multi-step sequence works, save it as a reusable **App-as-API Action Card** (`~/.openlumind/app-apis/<app>.json`) by adding `save_card="export_report"` (any `element_index` from a prior capture is automatically generalized to `{role, title_contains}`, and `{{param}}` placeholders become typed parameters).
- Replay any saved or built-in card in < 0.3 s with zero screenshots: `app(action="batch", app="...", card="export_report", params={"name":"Q4"})` (or `card_op="list"` to inspect available cards).

## Cross-PDF Voucher/Contract & Excel/CSV Provenance Reconciliation (`scripts/reconcile_office.py`)
Never eyeball or mentally sum dozens of PDF invoices/contracts against an Excel/CSV ledger in prompt text. Run the deterministic cent-exact reconciliation engine to produce `*_summary.csv`, `*_items.csv` and an interactive `*.dash.html` provenance dashboard where every KPI and discrepancy links back to `<file.pdf>#P<page>:L<line>` and `<ledger.xlsx>!Sheet#R<row>`:
```bash
python3 "${CLAUDE_SKILL_DIR}/scripts/reconcile_office.py" \
  --pdfs invoices/ contract_01.pdf \
  --sheet finance/purchase_ledger.xlsx \
  --out reports/reconcile.dash.html
```
Detects ID matches, unique amount + date-window (`--date-window 5`) matches when IDs are absent, cent-level amount mismatches, duplicate reimbursements/entries, missing PDF vouchers, and unrecorded PDFs.

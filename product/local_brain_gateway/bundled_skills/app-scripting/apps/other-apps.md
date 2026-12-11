# Where each common app's scripting lives

Starting points, not guarantees: versions and editions move these around, and only SketchUp's bridge ships with this skill. Check on this machine (the app's menus, `<tool> --help`, the app's own docs) before building on one, and when you get one working, write it down in `~/.openlumind/app-bridges/<app>/README.md`.

"Bridge" below means `bridges/python_bridge.py` with the `SCHEDULE` named.

## 3D, CAD, BIM
- **SketchUp**: Ruby. The bridge in this skill (`SKILL.md`, SketchUp).
- **Blender**: Python. Read the `blender` skill (official Blender tools, with or without a window); headless `blender -b -P script.py`.
- **Rhino 7 / 8**: Python (Rhino 8: Python 3 and IronPython), C#. Rhino 8 ships a `rhinocode` command-line tool that runs scripts in a running Rhino; look for it in the Rhino 8 install and check its `--help`. Otherwise a bridge with `SCHEDULE = "rhino"`, started from the Script Editor.
- **Maya**: Python, MEL. Maya can open its own port from the Script Editor or `userSetup.py` (`cmds.commandPort(name="127.0.0.1:7001", sourceType="python")`); headless `mayapy`. Or a bridge with `SCHEDULE = "qt"`.
- **Houdini**: Python (`hou`). Headless `hython`; Houdini's own RPC server `hrpyc`; or a bridge with `SCHEDULE = "houdini"`.
- **Cinema 4D**: Python. Headless `c4dpy` (needs a license). Inside the app, a bridge has to be loaded from a plugin (`.pyp`) and reach the main thread through Cinema 4D's own message mechanism; the template's schedules do not cover it.
- **3ds Max** (Windows): MAXScript, Python (`pymxs`). Scripts in its startup scripts folder run at launch.
- **FreeCAD**: Python. Headless `FreeCADCmd`; with the window open, a bridge with `SCHEDULE = "qt"` run from a macro or the Python console.
- **KiCad**: Python. `kicad-cli` (exports, DRC, BOM) for files; KiCad 9 also has an IPC API for the running app.
- **AutoCAD**: AutoLISP everywhere; on Windows also .NET and COM. From Windows PowerShell 5.1 (not PowerShell 7, which lacks `GetActiveObject`): `$acad = [Runtime.InteropServices.Marshal]::GetActiveObject("AutoCAD.Application")`, then `$acad.ActiveDocument.SendCommand("...")`. On a Mac, AutoLISP files loaded with `APPLOAD`.
- **Revit** (Windows): C# API only; Python through add-ins the user installs (pyRevit, RevitPythonShell). No door without one.
- **Unity, Unreal, Godot**: their skills (Unity tools, Unreal's MCP, Godot tools).

## Design, photo, video, audio
- **Photoshop, Illustrator**: JavaScript (ExtendScript). Mac: AppleScript `tell application "Adobe Photoshop 2025" to do javascript "..."` through the `app` tool's `script` action (match the app's exact name); Windows: COM from PowerShell, `New-Object -ComObject Photoshop.Application` (or `Illustrator.Application`), then `.DoJavaScript("...")`.
- **InDesign**: ExtendScript. Mac: AppleScript `do script` with `language javascript`; Windows: COM `InDesign.Application`, `.DoScript(...)` with the JavaScript language.
- **After Effects**: ExtendScript. Windows: `AfterFX.exe -r script.jsx` runs a script in the running app; Mac: its AppleScript `DoScriptFile`.
- **Premiere Pro**: ExtendScript / UXP inside, no door outside: the screen, or a panel the user installs.
- **Figma** (desktop): plugins run inside Figma only; the REST API reads files with the user's token. Edits: the screen.
- **Sketch** (Mac): JavaScript plugins; `sketchtool` inside the app bundle exports and inspects files.
- **DaVinci Resolve**: Python and Lua. Outside: the `DaVinciResolveScript` module, with Preferences > System > General > External scripting set to Local (what the free edition allows has changed between versions); inside: Workspace > Console.
- **Final Cut Pro**: no scripting; write an FCPXML file and import it.
- **Logic Pro, GarageBand**: no door (Logic's Scripter only touches MIDI): the screen.
- **Ableton Live**: Python MIDI Remote Scripts (unofficial API), Max for Live; the community AbletonOSC remote script gives an OSC door.
- **REAPER**: ReaScript (Lua, EEL2, Python) from Actions > Load ReaScript; a `__startup.lua` in its Scripts folder runs at launch.
- **OBS Studio**: Python and Lua (Tools > Scripts); outside, its built-in WebSocket server (Tools > WebSocket Server Settings, protocol v5, password).
- **GIMP**: Script-Fu and Python; batch `gimp -i -b '(...)'`.
- **Inkscape**: `inkscape --actions="..." file.svg` from the command line; Python extensions inside.

## Office and documents
- **Word, Excel, PowerPoint**: to make or change files, the `docx` / `xlsx` / `pptx` skills; for the document open on screen, OpenLumind's Office add-in. Mac AppleScript dictionaries and Windows COM (`New-Object -ComObject Excel.Application`) also work.
- **Keynote, Numbers, Pages, Finder, Mail, Calendar**: AppleScript / JXA with rich dictionaries (`app` tool, action `script`).
- **LibreOffice**: Basic and Python; `soffice --headless --convert-to ...` for files; UNO for a running office (`soffice --accept="socket,host=127.0.0.1,port=2002;urp;"`).
- **WPS Office**: JavaScript macros (JSA) inside; no documented door outside: the screen, or work on the files with the docx / xlsx / pptx skills.

## Built on a web engine (page elements through a debugging port)
`scripts/debug-relaunch.sh` / `.ps1` reopens these with a debugging port, then `browser` attaches (`SKILL.md`, "Apps built on a web engine"). Electron: VS Code, Cursor, Slack, Discord, Notion, Obsidian, Postman, Signal, Baidu Netdisk (百度网盘), the new QQ, Feishu / Lark (飞书). CEF and WebView2 apps work the same way. Figma's desktop app too, but only its panels: the canvas is drawn with WebGL and has no elements. Not sure what an app is built on? Run the script: exit 2 says it is not one of these.

## No scripting at all
Native chat apps (WeChat, Telegram desktop), most games, Qt apps, many single-purpose tools: the screen, through `app` (in the background) or `computer`.

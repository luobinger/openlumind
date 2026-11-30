# Extensions
Add commands, shortcuts, context-menu items, completions, hovers, diagnostics and your own panels to the editor, written the same way as VS Code extensions; how to create, debug and install a .vsix, which APIs are available, and where it differs from VS Code.

On this page - Create one
- Install and uninstall
- package.json
- Permissions
- Available APIs
- Where it differs from VS Code
- Output and troubleshooting
- The older format
Extensions add features to the editor: a command, a shortcut, an item in a context menu, completions as you type, an explanation when you hover, problems marked in the code, a panel you draw yourself. They're written the same way as VS Code extensions — `package.json` declares what the extension brings, and `activate` in `extension.js` registers it — so most extensions written from the VS Code docs install here unchanged. After this page you'll be able to create an extension, see your changes as you edit, install a `.vsix` someone else packaged, and you'll know which APIs aren't available here.

Installed extensions are listed on the same page as plugins: Settings › Plugins, with the source "Extension" (or "In development" for one you're working on).

## #Create one

- Open a project folder, then go to Settings › Plugins › Install plugin… at the top right › New extension and enter a name (lowercase letters and hyphens, for example todo-marker).

- A folder with that name appears in the project, holding package.json, extension.js and README.md; it's loaded right away as an extension in development, and extension.js opens in the editor.

- Run "Hello World" from the command palette (⌘Ctrl⇧ShiftP), or press ⌘Ctrl⌥Alt⇧ShiftH as written in the template.

- Edit extension.js or package.json; a second or so after you save, it reloads by itself — no restart.

If you already have an extension folder: Settings › Plugins › **Install plugin…** › **Load extension in development…**, and pick the folder (it has a `package.json` or `extension.json`). Extensions in development load in place and aren't copied anywhere; **Remove from development list** in its ⋯ menu stops loading it and leaves the files alone.

## #Install and uninstall

- Install from file: Settings › Plugins › Install plugin… › Install from file…, and pick a .vsix or .zip. A .vsix packaged for VS Code is accepted as is. Installing the same extension again upgrades it — the running old version stops before the new one starts.

- The switch on each row in the list enables or disables it; open it and the ⋯ menu has Reload and Uninstall. Uninstalling deletes its files; the settings and state it saved are kept and come back if you reinstall.

- The dozen or so extensions that used to come built in (bracket colors, TODO highlighting, word count…) have been removed, and their copies are cleared the next time you start after upgrading. If you want something similar, install one or write your own.

## #package.json
JSON Copy
```
{
  "name": "todo-marker",
  "publisher": "me",
  "displayName": "TODO Marker",
  "version": "0.1.0",
  "engines": { "vscode": "^1.90.0" },
  "browser": "./extension.js",
  "activationEvents": ["onLanguage:javascript"],
  "permissions": ["editor", "diagnostics"],
  "contributes": {
    "commands": [{ "command": "todo.scan", "title": "Scan TODOs", "category": "TODO" }],
    "keybindings": [{ "command": "todo.scan", "key": "ctrl+alt+t", "mac": "cmd+alt+t" }],
    "menus": { "editor/context": [{ "command": "todo.scan", "when": "editorLangId == javascript" }] },
    "configuration": { "title": "TODO", "properties": { "todo.tags": { "type": "array", "default": ["TODO", "FIXME"] } } }
  }
}
```

- The identifier is publisher.name in lowercase — me.todo-marker for the one above.

- The entry point is browser, or main if there's no browser. Extensions run in a separate sandbox without Node.js: fs, child_process and require of other packages aren't available. If you use third-party packages, bundle them into one file with esbuild or webpack and leave only vscode external. CommonJS (module.exports) and ES modules (export function activate) both work.

- When it starts (activationEvents): * and onStartupFinished (as soon as Mr. Day One opens), onCommand:<command> (added automatically for every command in contributes.commands), onLanguage:<language> (when a file of that language is opened) and workspaceContains:<pattern> (when the project has a matching file).

- Contribution points: commands, keybindings, menus (editor/context for the editor's context menu, explorer/context for the file tree's, commandPalette), configuration and snippets. Others don't cause an error; the extension's details list them under "Unsupported contribution points".

- Shortcuts use key; separate mac, win and linux entries work too. Two-step chords (ctrl+k ctrl+s) aren't supported.

- when clauses understand !, ==, !=, =~ /regex/, &&, || and parentheses, with the keys editorLangId, editorHasSelection, editorTextFocus, resourceExtname, resourceFilename, resourcePath, explorerResourceIsFolder, isMac, isWindows and isLinux. A clause it can't read counts as true.

### #Permissions

`permissions` is an addition specific to Mr. Day One: before an extension can touch your code, your files or the network, it has to say so here, and any call it didn't declare fails right away (with `permission "…" not granted`). To keep `package.json` exactly as VS Code expects, you can write `"mrdayone": { "permissions": [...] }` instead.

PermissionWhat it allows`editor`Read and change what's in the editor, receive events such as switching files, typing and selection, register language features such as completions and hovers, add decorations`workspace-read`Read files in the project and find files by name`workspace-write`Write, create, delete and rename files in the project`diagnostics`Mark problems in the editor`clipboard`Read and write the clipboard`network`Go online and open links in the browser`locale`Add interface languages
With or without permissions, files can only be read and written inside the projects you have open; `../` can't get out. Messages, pick lists, input boxes, the status bar, output, progress and panels need no permission: you see them, and nothing happens until you click. An extension installed from a file is enabled as soon as it's installed, and the permissions it asked for are listed in its **Overview**; if you're unsure, switch it off in the list first and read them.

## #Available APIs

`const vscode = require("vscode")` (or `import * as vscode from "vscode"`) gives you:

- Commands: registerCommand, registerTextEditorCommand, executeCommand (runs other extensions' commands and returns their result, and also the editor's own, such as editor.action.formatDocument, workbench.action.files.save and vscode.open), getCommands.

- Window: showInformationMessage / showWarningMessage / showErrorMessage (with buttons and modal), showQuickPick (multi-select, separators), showInputBox (validateInput, passwords), createStatusBarItem, setStatusBarMessage, createOutputChannel, withProgress, activeTextEditor with its selections, edits, decorations and snippets, showTextDocument, createTextEditorDecorationType, createWebviewPanel.

- Panels (webviews): open a tab in the editor, put your page in webview.html, pass messages both ways with postMessage / onDidReceiveMessage, use acquireVsCodeApi() in the page and keep state with getState / setState. The page gets the editor's colors as --vscode-* variables.

- Workspace: workspaceFolders, getConfiguration (read, update), fs (read, write, stat, list, create, delete, rename, copy), findFiles, openTextDocument, applyEdit, saveAll, asRelativePath, plus events for documents being opened, changed, saved and closed, settings changing and project folders changing.

- Language features: completions, hovers, go to definition, formatting (whole document and selection), quick fixes (code actions), CodeLens, outline (document symbols), inlay hints and signature help; createDiagnosticCollection, getDiagnostics, setTextDocumentLanguage.

- Environment: env.clipboard, env.openExternal, env.language, env.appName.

- What activate(context) receives: subscriptions, globalState / workspaceState (kept separately for each extension, and still there after a restart), extensionPath, asAbsolutePath, extensionMode.

- The common classes and constants are on vscode: Position, Range, Selection, Uri, Hover, CompletionItem, SnippetString, MarkdownString, Diagnostic, TextEdit, WorkspaceEdit, CodeAction, EventEmitter…

## #Where it differs from VS Code

- No Node.js (see above).

- These aren't available: tree views, webviews in the sidebar, terminals (createTerminal throws), debugging, source control, tasks, custom editors, custom file systems, secret storage (context.secrets), and the rename, find references, folding and semantic highlighting language features. Calling them doesn't stop the extension from starting; a line saying they aren't supported yet goes to the extension's Output.

- An extension that didn't declare editor can't see the editor: activeTextEditor is undefined, and it receives no document events.

- validateInput in showInputBox checks after you press Enter: if the value doesn't pass, the box opens again with your value and the message, rather than checking as you type.

- There's one editor, so every ViewColumn opens in the same place.

- createFileSystemWatcher only reports a file being saved; files created or deleted in the file tree aren't reported.

## #Output and troubleshooting

- Settings › Plugins › open the extension › Output: the extension's console.log, its output channels and any uncaught errors are here, and calling show() on an output channel jumps to this tab.

- When an extension fails to start, its row in the list says why in red (a syntax error in the code, an error thrown in activate…). After fixing it, use Reload in the ⋯ menu; an extension in development restarts by itself when you save.

- The Settings tab draws contributes.configuration as switches, text boxes and drop-downs, and the extension receives changes immediately.

## #The older format

Extensions written in the older format, `extension.json` with `activate(ide)`, still run unchanged: `ide.commands.register`, `ide.window.showInformationMessage`, `ide.editor.getText` and the rest are all still there. An older extension without `activationEvents` starts as soon as Mr. Day One opens.

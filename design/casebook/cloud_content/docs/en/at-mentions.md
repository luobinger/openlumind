# Pointing with @
Type @ in the message box to hand it files, folders, GitHub / GitLab repositories and MCP resources directly, or to have one message answered by a different model — what each kind brings in, and the limits.

On this page - Open the @ menu
- What each kind brings in
- GitHub / GitLab: connect your account on the web first
- MCP resources
- Other ways to get a chip
When you already know where it should look, point there with @: it doesn't have to spend several steps searching, and it gets exactly the thing you meant. After this page you'll use every kind in the @ menu, know what each one actually brings in, and why GitHub / GitLab repositories need your account connected first.

 ModelRun this task on a specific model FilesReference a file DirectoryPick a folder from this workspace GitHubWork in a connected repository GitLabWork in a connected repository MCPAttach a resource from a connected MCP server Agent  claude-opus-5  0 ⌘↩  ClearFiles, repositories and MCP resources are a sample project's (invoice-web); Model lists today's real models

## #Open the @ menu
- Type @ in the message boxAt the start, or after a space. First come the categories: Model, Files, Directory, GitHub, GitLab, MCP.
- Pick a category, or keep typingTyping filters the categories. If what you type looks like a path (it has a / or ., such as @src/main), it jumps straight to the file search without picking Files first.
- Select an itemIt becomes a small chip in the message box: an icon and a name. A chip is a single unit — one Backspace removes the whole thing.
Keyboard: ↑ ↓ to move, ↩Enter or ⇥Tab to select. Inside a category, Esc goes back to the category list; in the category list, Esc closes the menu. With nothing typed, ⌫Backspace also goes back to the categories.

## #What each kind brings in

The chip itself is only a marker: the actual content is read in **at the moment you send**, so it's always the latest version at that time.

CategoryWhat you pickWhat goes in when you sendFilesA file in the workspace. With nothing typed, your open files are listed firstThe file's content. For a very long file, only the beginning and end, with the cut marked; it reads the whole file itself if it needs toDirectoryA folder in the workspace, those nearer the root firstThe folder's entries (up to 120), plus the content of its first 3 filesGitHub / GitLabA repository in your account, marked Private or PublicThe repository overview and READMEMCPA resource offered by a connected MCP serverThat resource's contentModelAny model in the model list, including custom models you added yourselfNo content: pick one and **this one message** goes to that model, and the next goes back to the model you picked; for two or more, see below
Clicking a folder inside Files opens it so you can work your way down: the first row, "..", goes up a level, and the second, **Use folder-name/**, puts the whole folder in as a reference. With nothing typed there's also an **Add folder…** row at the top, for adding a folder that isn't in the workspace yet and picking files from it.

Limits:

- The files and folders you @ in one message add up to about 12,000 characters and at most 8 items; whatever doesn't fit is marked as left out, and it reads it itself if it needs to.

- At most 2 GitHub / GitLab repositories and 4 MCP resources per message.

- Model only accepts models that are really in the model list; a name that doesn't exist has no effect.

When one message @s two or more models, the model you have selected still runs the show: it hands each named model its share of the work in a sub-agent of its own and gets a report back, and does the rest itself. It never puts a model you didn't name to work on a subtask.

## #GitHub / GitLab: connect your account on the web first

The repository list in the @ menu comes from the accounts you've connected in the web dashboard. Until you connect one, the category holds a single row, **Connect GitHub** (or **Connect GitLab**):

- Click "Connect GitHub"The app opens the Integrations page of the web dashboard in your system browser: https://code.mrday.one/dashboard#integrations
- Connect on the web pageFollow the authorization prompts. The token is stored on the Mr. Day One server, not on your computer.
- Back in the app, type @ againThe list shows Loading repositories…, then your repositories. If the account really has none, it says No repositories in this account.
Once connected, reading also goes through the server with the authorization you connected, so private repositories work too. If a repository couldn't be fetched this round, it reads it itself when it needs to.

## #MCP resources

Besides tools, some MCP servers offer "resources": database tables, documentation pages, folders they're allowed to read… @ → MCP lists these.

- With no MCP server connected, the list shows 「还没连上 MCP 服务」 ("no MCP server connected yet") and points you to add one under Settings → MCP (see Connecting MCP servers).

- With servers connected that offer no resources, it shows 「已连接的服务没有提供资源」 ("the connected servers offer no resources") — resources are optional, and not every server has them.

- A resource whose name ends in 「（模板）」 ("template") needs values filled in; selecting it first opens a small form for them.

## #Other ways to get a chip

Without typing @, these also put the same kind of chip in the message box:

- From the file tree on the left: drag a file or folder onto the message box — same as @.

- In the editor: select some code, then drag the selection onto the message box to get a "file-name:start-end" chip. When you send, those lines are taken from the file by line number, as the file stands at that moment.

- In the terminal: select some output and drag it onto the message box; that output goes in exactly as it is. Terminal output is kept only while the app is open, so after a restart such chips in old messages can no longer be read.

- In the live preview: click Point at an Element for AI in its toolbar, then click an element on the page. It becomes a chip with a crosshair icon, and the element's details go in when you send (see Live preview).

- From Finder / File Explorer: images and videos become attachments (see Talking to the assistant); other files become @ references.

- The + at the far left under the message box (Add files) lets you pick files in your system's file picker, with the same result as dragging them in: images and videos become attachments, other files become @ references. It arrived in 0.14.27.

- Copy in Finder / File Explorer: copy files or folders there, then ⌘CtrlV in the message box — same result as dragging them in. A file still inside an archive has no location on disk, so it can't be pasted; you'll be asked to save it to disk first.

 [Talking to the assistant Attachments, voice and conversation tabs](/en/docs/assistant)[Connecting MCP servers Get MCP resources into the @ menu](/en/docs/mcp)[Models and credits Which model a message sent with @ Model is billed at](/en/docs/models)[Connecting GitHub and GitLab Connect GitHub / GitLab in the web dashboard](/en/docs/integrations)

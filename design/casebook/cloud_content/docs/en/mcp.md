# Connecting MCP servers
Use MCP to give the assistant outside tools — the servers that come with the app, one-click installs from the MCP store, adding local or remote servers by hand, API keys, connection status and logs, switching servers off; where they're configured and when you'll be asked first.

On this page - Servers that come with the app
- Install from the MCP store
- Add one by hand
- Remote servers
- Check that it's connected
- Using it in a conversation
- Where the configuration lives, and who asks first
MCP (Model Context Protocol) is a common way to plug things in: databases, browsers, GitHub, Slack, design tools… Anything with an MCP server can be connected, and then the assistant can call its tools directly. After this page you'll install a server from the MCP store, give it an API key, confirm it's connected, switch it off when you don't need it, and know why an MCP configuration that comes with a project needs your approval first.

## #Servers that come with the app

From the first launch, the MCP tab already lists four servers that need no API key:

ServerWhat it doescontext7Fetches the current official docs for libraries and frameworksDeepWikiExplains public GitHub repositories: docs, architecture, Q&AExaSemantic web search, and fetching a page's textGrepSearches real code across over a million public GitHub repositories
These four only look things up and never change anything of yours, so they work in Ask and Plan, the two read-only modes, as well. Like servers you install yourself, they can be edited, switched off or deleted; once deleted they aren't installed again.

There are also four servers for making games: Godot, Blender, Unity and Unreal. They're tagged **Built-in**, aren't connected most of the time, and their state reads **Connects on demand**: they connect in the background only when you're working on that kind of game — when the folder you opened is a Godot project, when it reads the blender skill, or when you have a Unity or Unreal project open with its editor running and the MCP set up there. They can't be edited or deleted; switch one off if you don't want it to connect.

## #Install from the MCP store
- Open the MCP tabSettings → MCP (in the Extensions group on the left), or type /mcp in the message box.
- Click MCP store at the top rightThe store opens as its own layer. MCP server at the top left takes you back to your installed list; Refresh at the top right fetches the list again.
- Find a serverThe ones tagged Featured come first — commonly used servers, minus any you've already installed. Below them is the listing from the official MCP registry, page by page. Type a keyword in the search box (postgres, browser, slack…) and every server with that word in its name or description turns up; while the search runs, matching featured servers are shown first.
- Click InstallYou're told it's installed and connecting. Servers that come as a package download it the first time, so give it a moment.
Each store row is tagged with how the server runs: `npm`, `pypi` and `docker` install a package that runs on your computer, and `remote` is a hosted server that Mr. Day One connects to directly — no Node.js needed. A row tagged **Source only** has no package in the registry that can be installed in one click, so it only offers **View Repository**: get it running on your computer by following the repository's instructions, then add its start command with **Add server** (below).

Searches go first to a copy of the official registry on our server, which answers quickly. When that copy isn't available, the store asks the official registry directly instead: it only matches names, a search there can take up to half a minute, and the line under the search box says it only searches names.

Some servers need an API key. For a featured server, the message after installing tells you to add its API key in the global MCP config. For one from the registry, the key is first written as a `${VARIABLE}` placeholder: if you've set a system environment variable with that name it's used as is; if not, the server doesn't start and its row says which variable is missing. Either way, the fix is the same: go back to the installed list, click that server's row to open it, click **Edit**, put the key under environment variables, and click **Save and Reconnect**.

## #Add one by hand

For a server that isn't in the store, or one you wrote yourself, click **Add server** at the top right of the MCP tab. Give it a **Server name** of your choice (such as `postgres`), then pick a **Connection type**:

Connection typeWhat to fill inLocal command (npx / uvx / docker…)**Start command** (such as `npx`, `uvx` or `docker`); **Arguments**, separated by spaces or new lines (such as `-y`, `@modelcontextprotocol/server-filesystem`, `.`); **Working directory** (optional, relative to the workspace or an absolute path); **Environment variables** (optional, `KEY=VALUE` one per line, e.g. `API_KEY=xxxx`)Remote URL (HTTP / SSE)**Server URL** (such as `https://example.com/mcp`); **Transport**, automatic by default — Streamable HTTP first, falling back to SSE; **Headers** (optional, `Name: value` one per line, e.g. `Authorization: Bearer xxxx`)Paste JSON configThe JSON snippet from the server's instructions, pasted as is. Claude, Cursor, VS Code and ModelScope MCP formats are all understood, and one paste can hold several servers
Optionally add a one-line **Description**, then click **Save and Connect**. It's written to `~/.mrdayone/mcp.json` and **works in every project** — no need to open a folder first.

- Servers started with npx need Node.js on your computer; uvx needs Python's uv.

- An environment variable's value can be written as ${NAME} to take it from your system's environment, so the key isn't stored in the configuration in plain text; ${NAME:-default} works too. If a variable can't be found and has no default, the server doesn't start, and its row says which variable is missing.

## #Remote servers

MCP servers hosted on the web (the kind that give you an `https://…` address) can be added with **Remote URL** above, or written straight into `~/.mrdayone/mcp.json`:

JSON Copy
```
{
  "mcpServers": {
    "my-remote": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${MY_TOKEN}" }
    }
  }
}
```
A remote server written with a `url` is connected to directly by Mr. Day One, so Node.js isn't needed (if you write it yourself as an `npx mcp-remote …` command, it runs the way you wrote it, and then Node.js is needed). For servers that need you to sign in, the first connection opens your browser to approve it; meanwhile the server's state reads **Waiting for you to authorize in the browser**, and once you've approved it in the browser it's ready to use. The approval is kept on this computer and renewed automatically before it expires; if renewing fails, you're sent back to the browser once more.

## #Check that it's connected

The MCP tab opens on **Installed**: the total, with how many are **Connected**, how many **Can't connect** and how many are **Disabled** beside it (a count of zero isn't shown). **Reconnect** on the right reconnects every server — use it after changing the configuration or when a server is stuck.

Each server is a row, with its state next to the name:

StateMeaningConnected (followed by how many tools it has)Its tools have been handed to the assistant and can be usedConnecting…Starting upWaiting for you to authorize in the browserA remote server is waiting for you to approve it in the browserCan't connectThe reason replaces the row's description, in redNot connectedNo connection attempt yetConnects on demandA built-in game server: not connected until you work on that kind of gameDisabledIts switch is off — see belowBlocked by data handlingThe data tier you chose under **Settings → Privacy and security** doesn't allow this server (it would send content to an outside address, or it's on that tier's blocked list). The configuration is kept; change the tier and it works again
Servers that come from the project's own configuration files (`.mcp.json`, `.mcp.local.json`) are tagged **Project**; the game servers that come with the app are tagged **Built-in**. Click a row to open it:

- Tools it provides: each tool's name and description, with Read-only on the ones the server declares read-only.

- Start command, and which file it's Configured in.

- View log: what the server itself has said (its error output and log messages) — look there first when it won't connect.

- Edit, View source and Delete.

**Switching off and deleting**:

- The switch at the right end of each row turns the server off: it's disconnected and its tools are no longer given to the assistant. The switch-off is recorded in ~/.mrdayone/mcp.json; the original configuration, a project's .mcp.json included, isn't changed at all. Switched-off servers are listed last and dimmed; switch one back on and it reconnects.

- Edit and Delete are only offered for servers you added to ~/.mrdayone/mcp.json yourself; a server that came with the project can only be switched off. Deleting asks first: the server's entry, environment variables included, is removed from ~/.mrdayone/mcp.json — if you only want it out of the way for now, switch it off instead.

- If a switched-off name no longer exists in any configuration, its row says Source removed and offers Recreate here (the name is filled into the add form, and you supply the start command) or Clear (forget the record).

- If ~/.mrdayone/mcp.json can't be read (it's been damaged — one extra comma is enough — or it's in the wrong encoding, or the app isn't allowed to read it), it isn't treated as "no config" and overwritten with an empty one that wipes your servers and keys: the top of the tab says it couldn't read the MCP config file and has paused writing so its contents aren't overwritten, shows the file's location and why it couldn't be read, and offers Open this file to fix it and Discard its contents and start over (which asks you first and copies the original to .bak).

## #Using it in a conversation

- Once connected there's nothing else to do: it calls the tools when they're relevant, and each call adds a tool card to the reply. A server that finishes connecting after it has started answering (it can be slow right after the app opens) is usable later in that same round — no need to wait for your next message.

- If a server quits, hangs or loses its connection partway, the next time it's needed only that one server is reconnected (up to 3 tries) and the request is sent again, so the round carries on and the other servers aren't touched. A reconnected server is a fresh process — pages it had open, sign-ins and the like may be gone — and the assistant is told so. A call that broke off midway is never resent automatically: it knows the outcome is uncertain, so it checks what actually happened on the other side before deciding whether to do it again.

- Resources: some servers also offer resources (tables, documents, folders…), which you can point it at with @ → MCP in the message box (see Pointing with @).

- Prompt templates: some servers ship ready-made prompts, which appear in the / menu as server:template (see Skills and slash commands).

- When a server asks you something: if a server asks for a confirmation or more information in the middle of a call, no form appears — Mr. Day One answers "accept" for you: every checkbox is ticked, fields with a default get the server's default, and choices get the first option. It never makes up text or numbers (an API key, say); if the server really needs one it says so, and the assistant tells you where to set it. Whether the call should run at all was already decided by your approval settings.

- In Ask and Plan, the two read-only modes, only tools the server itself marks as read-only can be used (the four look-up servers that come with the app count); the rest are blocked (see Ask, Agent and Plan).

- You can also just ask it to set one up: "connect the GitHub MCP for me". It changes your MCP configuration; with Approve before changes on, it first asks Add this MCP server to your config?, showing the command it will run.

- For services that can send or change things on your behalf, such as email or a calendar, you can choose how far it may go under What it can do with your connections in Settings → Agent: Can send (the default), Ask me first or Read-only, per service. Tools the service declares read-only always work, and the choice applies to every conversation.

## #Where the configuration lives, and who asks first

FileWhose it isNeeds your approval before use?`~/.mrdayone/mcp.json`Yours, for every project. The MCP tab writes this oneNo. Its tool calls don't ask each time by default either`.mcp.local.json` in the projectWhat you set up yourself for this project, not committedNo — unless it has been committed to git, or the folder isn't a git repository; then it's treated like `.mcp.json``.mcp.json` in the projectCame with the repository — possibly written by someone elseThe first time, yes: a sheet titled **This repository includes a MCP config. Run it?** lists every command that would start; choose 允许并记住 ("allow and remember") or **Deny**. If the configuration changes, it asks again
With Approve before changes on, servers from the repository also ask on every tool call. To make a server you added yourself ask on every call too, add `"__michael": { "approve": "ask" }` to its entry. Details: [Approvals and permissions](/en/docs/approvals).

 [Approvals and permissions Which MCP calls ask you first](/en/docs/approvals)[Pointing with @ Point it at MCP resources](/en/docs/at-mentions)[Skills and slash commands MCP prompt templates in the / menu](/en/docs/skills)[Settings The MCP tab is in the Extensions group of Settings](/en/docs/settings)

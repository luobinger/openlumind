# Live preview
Open your local dev server inside Mr. Day One and watch the page the AI is working in — tell it how the project runs with .mrdayone/launch.json, let the assistant start servers and check pages itself, switch device sizes, read console errors, circle problems with a pen, and point at an element for the AI to change.

On this page - Open a local page
- See the page the AI is using
- When the AI shows you a web page it wrote
- Tell it how your project runs: launch.json
- What you can type in the address bar
- The toolbar
- Circle a problem with the pen
- Point at an element for the AI
- Read the page's errors
- Who fixes a page error
- What it can't do
Live preview is a small browser built into Mr. Day One. A page served from your own machine (`npm run dev`, `vite`, Django and so on) opens right inside the app: you can click it, fill in forms, try phone and tablet sizes, and it refreshes when the code changes (through your dev server's hot reload, or the auto-reload of Mr. Day One's built-in local server). When the AI works in a web page with its browser, this is where you see that very page. When something looks wrong, circle it with the pen or click the element, and it lands in the chat input — then just say "make this rounded". This page also shows how to write a `.mrdayone/launch.json`, so the assistant and the Run command both know how your project starts.

## #Open a local page
- Start the serverStart your dev server in the terminal — or, if the project has a .mrdayone/launch.json, ask the assistant to start it (see below). On an HTML file, press ⌘CtrlR (Tools → Run Current File) and the page opens straight away on Mr. Day One's built-in local server — see Running and output.
- Open the previewIn the Editor layout, choose View → Live Preview. It opens as a tab named Live Preview next to your files, and you switch to it like any other tab. The Agents layout has no such menu item; there the preview opens in the panel on the right when you click a preview card in the chat or a local link in a reply.
- Pick an addressAn empty preview lists the local addresses it found: ones printed in a terminal (labelled 终端「…」, "terminal") and the one you looked at last time (上次看的, "last viewed"). Click one to open it. If the list is empty, press Detect Again, or type an address.
Opening the preview never visits anything on its own: the address you used last time is only offered as a choice, and nothing loads until you click.

The empty preview can also show a **Start and preview** button. If the project's launch file already lists a server, it names the first one and its command. If there's no launch file but it can tell how the project starts a dev server (from dev, start, serve-type scripts in the `package.json` nearest the current file, or Django's `manage.py`), it shows that command; only when you click is the command written into `.mrdayone/launch.json`, run in a terminal and previewed. If it can't recognise anything, it says so and suggests asking the AI to "start it up and take a look" — it will write the launch file for you.

## #See the page the AI is using

When the AI opens a page in its own browser, the preview shows that very page — not a second copy of it. Wherever it has signed in to or filled a form up to, that's what you see. A small label in the address bar says **AI is using this**.

- You can click, scroll and type on the page directly; doing so while the AI works on it means you're taking over.

- Back, forward, reload, device sizes, the console and pointing at elements all act on that page; with the phone size chosen, the page is laid out at phone size and told it's a phone browser.

- External websites can be shown this way too (an external site you open yourself in the address bar can't be embedded — see below).

- When the page asks you to upload a file, Mr. Day One's own file picker opens, and the files you pick are handed to the page.

- If the AI's browser window gets minimised, the picture freezes on the last frame; the preview tells you "The AI's browser window is minimized", and Bring it back restores it.

- Opening another address in the address bar takes you back to your own preview.

- Only pages in Mr. Day One's own browser are shown here. When the AI works in your own browser, that page is already in front of you, so it isn't brought in.

The chat gets a card: a thumbnail of the page and its title, a second line with **Live Preview** and the address, and an **Open preview** button.

- In the Editor layout, the first time it switches to the preview tab so you see it; after that it updates quietly, so it never pulls you out of the file you're editing.

- In the Agents layout it doesn't pop up by itself; click Open preview on the card to open it in the right-hand panel. Clicking a local link in a reply opens it there too.

## #When the AI shows you a web page it wrote

When the AI writes a web page (`.html`, `.svg`), the conversation shows just the write step. You don't get a preview card every time it saves: a half-finished draft, or a page it only writes to take a screenshot or run a test, isn't something it's handing you. Once the result is ready and it has checked it, it hands it over: a file card stays in the conversation and the file opens for you (in the right-hand panel in the Agents layout).

In the Editor layout with **Live follow** on, pages it writes also go into the Live Preview tab, without switching to it or taking your cursor, and refresh as it keeps editing.

## #Tell it how your project runs: launch.json

Put a `.mrdayone/launch.json` in the project listing each server, the command that starts it and its port:

JSON Copy
```
{
  "version": "0.0.1",
  "configurations": [
    { "name": "web", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"], "port": 5173 }
  ]
}
```
FieldWhat goes in it`name`The server's name. Required`runtimeExecutable`The command that starts it, such as `npm``runtimeArgs`The command's arguments, one string each`program`, `args`The VS Code way of writing it: appended to the `runtimeExecutable` arguments; without a `runtimeExecutable`, it runs as `node  ``env`Environment variables for this server, such as `{"PORT": "4000"}`; values can be strings, numbers or booleans`port`The port. Leave it out and it's read from the command (a `PORT` variable, `--port 3000`, `-p 3000`, `localhost:3000`); if that fails, it follows the address the server prints`url`The address to open, starting with http:// or https://. A `url` with no command means "attach to a server that's already running"`cwd`The project subfolder to run it in, as a relative path`autoPort`When another server holds the port, start this project's own on a free port instead (that's the default); `false` reports an error instead

- ${workspaceFolder} (or ${workspaceRoot}) in the command or its arguments is replaced with the project folder's path.

- A top-level "autoVerify": false turns off Auto-verify changes for this project (see the More menu below).

- Each entry needs a command or a url. A broken entry is skipped and reported while the others keep working; // comments and a trailing comma are fine.

- A .claude/launch.json in the project is read too; when both have an entry with the same name, the one in .mrdayone/launch.json wins.

- You don't have to write it yourself: when the assistant starts a server that isn't listed yet, it adds it to .mrdayone/launch.json (creating the file if needed). It never changes an entry that's already there.

With that file in place:

- Run Current File (⌘CtrlR) on an HTML, CSS, Vue, Svelte or Astro file starts the first server in the file, in a terminal tab called ▶ <name>, and opens Live Preview once it answers. If the server is already answering, it only opens the preview. If it doesn't come up, a notice says why — for example "“web” started and then exited — see the output in the terminal".

- The assistant can use it to start servers and look at pages:

What it doesWhat that meansStart a serverIf this project already has the server running in an IDE terminal, it uses it; otherwise it runs the command in a terminal tab and waits up to 90 seconds for the port. If another project's server (or another workspace's) holds the port, it doesn't check someone else's page: it starts this project's own on a free port and says which. If the server moves to another port (5174 because 5173 was taken, say), it follows the address the terminal prints. Then it opens the page and gets back console errors, failed requests and a screenshotCheck a pageRenders it at desktop width 1280 and phone width 390 (plus dark mode, if the page has dark styles) and lists what needs fixing: console errors, failed requests, broken images, sideways overflow, overlapping, cut-off or unreadable text, and more. The side-by-side screenshot shows on the chat card; click it to see it largerRead server logsReads that server's own output in its terminal, optionally errors onlyStop, listStops a server it runs in a terminal tab; lists the configured servers and which are answeringOpen a static pageA single `.html` opens on Mr. Day One's built-in local server, so you see it in the preview and it refreshes as the file changes
Starting servers works only in the desktop app with a project folder open. With **Approve before changes** on, it asks "Start the preview server?" first. In Ask and Plan modes it can check pages, read logs and list servers, but not start or stop them.

## #What you can type in the address bar

When you're not typing in it, the address bar shows the current page's host and path in the middle; click in to edit the address. Press Enter to open:

You typeIt opens`3000``http://localhost:3000``3000/about``http://localhost:3000/about``/about``/about` on the current site`localhost:5173``http://localhost:5173`

- Only http and https work; anything else is refused with "Only http / https URLs are supported".

- Enter on the same address reloads the page; Esc throws away what you typed.

- While the preview is in front, ⌘CtrlL puts the cursor in the address bar.

- A 0.0.0.0:8000 address copied from a terminal is opened as 127.0.0.1:8000.

## #The toolbar

One row, from left to right: back (后退), forward (前进), **Reload**; the address bar (a status icon on its left, **Open in system browser** at its right end); the pen button (画给 AI 看, "draw it for the AI"), the cursor button (指元素给 AI, "point at an element for the AI"), **Viewport size**; and **More** (⋯) on the far right. The buttons are icons only; hover to see their names.

The icon on the left of the address bar shows what really happened: normally a globe, fainter when no address is open yet; a spinner while loading; a red warning when the page couldn't be opened. Its tooltips read 还没打开地址 ("no address yet"), 正在加载… ("loading…"), 已连接 · 改代码即时刷新 ("connected · refreshes as you edit code") and 打不开 ("can't open").

**Viewport size** is a menu; with a fixed size chosen, the button stays pressed and its icon changes to match:

OptionSizeFollows the pane widththe width of the panePhone390 × 844Tablet820 × 1180Desktop1280 × 800
With a fixed size, the page is laid out at that size and then scaled down to fit the pane; dragging the divider recalculates the fit.

The **More** (⋯) menu:

ItemWhat it doesOpen in system browserOpens the current address in your computer's default browserCopy URLCopies the current addressScreenshot to the message boxTakes a picture of the page as you see it and adds it to the message boxConsoleOpens or closes the console panel under the pageAuto-verify changesOn by default: after the AI changes code you can see, it opens the preview and checks before finishing. Saved per project in `.mrdayone/launch.json`; with it off, ask when you want it checkedUse the IDE's browser for every preview (experimental)Pages you open yourself also open in the browser the AI uses and are shown here, so you and the AI always see the same page, external sites included. This computer onlyTuck the AI's browser window into a corner while it's shown hereWhile the preview shows the AI's page, moves its browser window to a corner of the screen (moved, not minimised — minimising freezes the picture). This computer only
While the preview shows the AI's page, the menu also has **Put the AI's browser window back on screen**.

## #Circle a problem with the pen

When "too much empty space here" or "these two don't line up" is hard to put into words, draw it:

- Click the pen buttonThe preview takes a picture of what you see right now and lays a transparent drawing layer over it.
- Circle and boxThe toolbar has Pen (freehand), Box (drag a rectangle) and Undo last stroke (⌘CtrlZ); lines are red.
- Add it to the message boxClick Add to input box (or press ⌘Ctrl↩Enter) and the drawing goes into the message box as an attachment. Esc or the cancel button throws it away.

## #Point at an element for the AI
- Click the cursor buttonIf the page hasn't finished loading, you're told "The page hasn't finished loading; try again in a moment".
- Click the element in the previewA blue box follows your mouse over the page. Click to pick; press Esc to cancel.
- Say what to changeThe element becomes a small chip in the chat input, named by its tag and first class (for example button.primary), with a screenshot of the element added next to it, and a notice says "Added to the input box — now say what to change". Type what you want and send.
When you send, the chip expands into a short description for the assistant: tag and classes, a CSS selector, the element's text, its size, colors, font size, padding and margin, corner radius, and the start of its HTML. If your framework's development mode records source locations in the page, the file and line go along too, so the assistant can edit that exact spot; otherwise it searches the project for the real definition using the selector and class names.

It works on the AI's page too: after clicking the button, click the element you want changed in the picture.

In the Editor layout you can also start picking from the command palette (⇧Shift⌘CtrlP) — **Live Preview: Point at an Element for AI** — without reaching for the button. The pen and element picking are desktop-only; the web version doesn't have them.

## #Read the page's errors

Choose **More** (⋯) → **Console** and a **Console** panel opens under the page, listing what the page reported, each line marked as an error, a warning or info. **Clear** empties the list and × closes the panel; the list also clears when you change address or reload.

- Pages you open yourself: only errors and warnings — console.error, console.warn, uncaught exceptions and unhandled promise rejections. Plain console.log output and network requests aren't listed.

- The page the AI is using: everything in that page's console, plain logs included.

### #Who fixes a page error

When the page throws an error, only **the conversation connected to that page** starts a run to fix it on its own: the one that started the server in its terminal, the one that opened the page, or one you handed this page's errors to before. A grey line in that conversation says which page it was and why this conversation got it.

- If you started the server and opened the preview yourself and no conversation has touched it, nothing starts by itself. Instead a Page error · Fix with AI button appears on the preview toolbar (with the count when there are several); click it to send the errors to the session you're in, or click × (Ignore) to dismiss it.

- If that conversation is busy, the error is skipped, not queued.

- By default the same error triggers at most once every 10 minutes, and no more than 3 automatic runs start in 10 minutes. These runs use credits like any message you send, and you can stop them the usual way.

- You can change this in the project's .mrdayone/live-watch.json; there's no switch in the interface. See The task center.

## #What it can't do

- External sites you open yourself can't be embedded. Pages you open in the address bar must be on your own machine (localhost, 127.0.0.1, [::1]); other machines on your network (such as 192.168.x.x) count as external too. You get "External sites can't be embedded in the preview", with Open in system browser next to it. An external site the AI is using still shows here; to see external sites you open yourself here as well, turn on Use the IDE's browser for every preview (experimental) in the More menu.

- Some local pages refuse to be embedded. When the server is up but its response carries X-Frame-Options or frame-ancestors, you get "The server is up, but this page doesn't allow embedding" and can open it in the system browser instead.

- If nothing is listening, it says "Can't connect to this address": check that the dev server in your terminal is still running, then reload.

- A slow first compile isn't an error. When the server has taken the request but the page is still being built (a big project compiles on first load, which can take from tens of seconds to a few minutes), only a small note at the bottom says "The server responded; the page is still being prepared" or "The page is still loading", without covering the page; the page appears by itself when it's ready.

- Switching to another file keeps the page running, so its state survives; only closing the preview tab unloads it. After you restart Mr. Day One the tab comes back, but it waits on the list of addresses until you click one.

[Running and output Run the current file; single pages open on the built-in local server](/en/docs/run-output)[Terminal Where your dev server runs and where its output goes](/en/docs/terminal)[Phone simulator Run your app in an Android emulator or the iOS Simulator](/en/docs/phone-simulator)[Browser How the assistant drives web pages itself](/en/docs/browser)

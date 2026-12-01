# Talking to the assistant
How to use the AI assistant — start a conversation, run several at once, get old ones back (including ones from other AI tools), attach files with + or by dragging, hand it screenshots and voice, have it draw in its reply, and use the buttons under every reply and the code blocks and links in it.

On this page - Show and hide the assistant
- Send your first message
- Have it rewrite your draft first
- Attach screenshots, images and video
- Voice input
- Have it draw in its reply
- The buttons under each reply
- Edit a message you sent
- Several conversations at once
- Get an old conversation back
- It tells you when it's done
Mr. Day One is the AI assistant built into the app. This page shows you how to start a conversation, keep several running side by side without them getting in each other's way, get back a conversation you closed, give it screenshots and voice, and copy, rerun, rewind or rewrite any message.

Where it sits depends on your layout. In the **Editor** layout it's the column on the right of the window, with the conversation tabs along its top; in the **Agents** layout the conversation fills the middle of the window and sessions are listed in the left sidebar. You pick a layout the first time you open the app and can change it later under **Settings → Appearance** (see [Appearance, Dayo and game mode](/en/docs/appearance)). Unless this page says otherwise, positions refer to the Editor layout.

## #Show and hide the assistant

- The sidebar button on the right of the title bar, or View → Open AI Assistant / Close AI Assistant, shows or hides the column.

- Drag the divider between the column and the editor to change its width.

- The ⋮ at the top right of the column opens a menu with Close AI Chat, User Habits, User Rules and Model Records. Close AI Chat hides the column just like the title bar button, and only appears in the Editor layout; the other three are covered in Memory. Model Records brings over this project's conversations and memories from Claude Code, Codex and Cursor. The Browser item that used to be in this menu has moved to Settings → Computer use (see The browser).

From top to bottom the column holds the conversation tabs, the conversation, and the message box. The row under the message box holds, left to right, **+** (Add files), the mode (Ask / Agent / Plan), the model, Improve prompt (a magic wand), the context ring, the microphone and the send button.

## #Send your first message
- Open a folderThe assistant works inside the folder you open: that's where it reads, edits and runs commands. Each conversation also remembers its own folder (see "Several conversations at once" below).
- Say what you want in the message boxThe placeholder reads "Type a message…". The file open in the editor, and any text you've selected in it, go along as context automatically — no need to paste them.
- Press ↩Enter to send⇧Shift↩Enter adds a new line, and ⌘Ctrl↩Enter also sends. While you're picking characters in an input method, Enter only confirms the candidate; it never sends half-typed text.
While a new conversation is empty, the middle of the conversation holds a single line, **What's up next?** (or **What's up next, your name?** when your account has a name), with the message box right under it; once you send your first message, the box slides back to the bottom.

When it's waiting for your reply — it has just asked you a question, laid out some options in its reply, or ended its reply with a question — a line of grey text may appear in the empty box: its guess, from reading the conversation, at what you'll say next. Press ⇥Tab to take it or Esc to dismiss it; start typing and it disappears. The rest of the time the box shows only its placeholder, never a canned suggestion. With a model you added yourself that doesn't use an OpenAI-compatible interface, the grey line doesn't appear.

### #Have it rewrite your draft first

When you've jotted down a draft and aren't sure it'll understand you first time, click the wand to the right of the model, **Improve prompt**: it hands the draft to the model you have selected, which rewrites it into one complete request and puts that in place of your draft. Nothing is sent. Once it's done the wand turns solid; click it again to get your original back. If you clear the box or replace the text, the solid wand goes back to normal. The rewrite is billed at your selected model's price.

## #Attach screenshots, images and video

- Click +: the + at the far left under the message box (its tooltip says Add files) opens your system's file picker, where you can pick several files at once. Images and videos become attachments; any other file becomes an @ reference, just as if you'd dragged it in. The button arrived in 0.14.27; when the input bar gets too narrow to fit it, it hides.

- Paste: take a screenshot, then ⌘CtrlV in the message box. Files you copied in Finder / File Explorer (one or several) paste the same way, with the same result as dragging them in.

- Drag: drop an image or video file onto the message box.

Attachments appear as thumbnails above the box; the × in the corner removes one. Limits and what happens before sending:

LimitBefore it's sentImage25 MBScaled down if the long side is over 1568 pixelsVideo40 MBA few frames from the start, middle and end go to the model
If the model you picked can't read images, the image goes to the Mr. Day One service, which reads out the text in it (text recognition), and that text is passed to your model. It gets the text only — shapes, colors and layout are lost on it. This hand-off doesn't happen while confidential mode is on.

If what you drag onto the box (or pick with **+**, or copy and paste in) is an ordinary file or folder rather than an image or video — from Finder / File Explorer, or from the file tree on the left — it becomes an @ reference, and its content is read in when you send. See [Pointing with @](/en/docs/at-mentions).

## #Voice input

Click the microphone under the message box and start talking; your words turn into text as you speak, added after whatever is already in the box. Click again to stop. Nothing is sent automatically — check it, then press Enter.

- Recording needs a network connection: the audio goes to the Mr. Day One service to be transcribed.

- The first time, you'll be asked for microphone permission. If the app doesn't get it, a Microphone access not granted dialog appears; Open System Settings takes you straight to the microphone page — on macOS, System Settings › Privacy & Security › Microphone, where you turn on the switch for Mr. Day One; on Windows, Settings › Privacy & security › Microphone, where you turn on both "Microphone access" and "Let desktop apps access your microphone".

- If it couldn't make out what you said, or the network fails, a short message tells you which.

- Pressing send while recording cancels the recording. Voice isn't available while confidential mode is on.

## #Have it draw in its reply

From 0.14.11, when you want to see a comparison or a trend, or have a flow or a structure made clear, just ask for a chart or a diagram: it draws bar and line charts, flowcharts, structure diagrams or small clickable tools right in its reply. The picture follows your light or dark theme, can be downloaded as PNG or SVG or opened in your browser, and all three modes — Ask, Agent and Plan — can draw. It runs in a small frame walled off from the app: it can't touch the app itself or your files, and it can't send or fetch data over the network. The details are in [Watching it work](/en/docs/watch-it-work#charts-and-diagrams-in-a-reply).

## #The buttons under each reply

Once a round finishes and its stats line has settled, a row of icon buttons appears under the reply. They sit inside the conversation, which isn't translated, so their tooltips are in Chinese even when the app is in English; the More menu they open follows your interface language. Here is what each one does:

ButtonWhat it doesThumbs up / thumbs downMarks the reply as helpful or not; click again to clear. Stored on this computer only, never sent anywhere.CopyCopies the reply's original text (Markdown). Only the answer itself is copied: folded thinking, what's on the tool cards and the stats line stay out, and paragraphs, lists and tables keep their line breaks.More (…) → **Regenerate**Sends the question that produced this reply again, exactly as it was, attachments included. This reply and everything after it are removed.More (…) → **Rewind to before this message…**Goes back to before that question: **Restore code and conversation**, **Restore conversation only** or **Restore code only** (only the conversation when no file changes were recorded after that question). When the conversation is rewound, the question's text goes back into the message box. See [Stop, steer and recover](/en/docs/stop-steer-recover).More (…) → **Delete this and everything after**Removes this question, this reply and everything after them, without resending. You're asked to confirm first.
In Agent mode, when a round has changed files or run commands and leaves you a decision to make (which approach to take, whether to commit), a light grey box appears under its last paragraph: a two- or three-sentence recap, one question and one or two buttons of equal width. Clicking a button counts as you saying what's on it, and it carries on; each box can be clicked only once.

Code blocks in a reply have their own copy button in the corner; after copying, its icon briefly turns into a check mark. A short plain-text block with no language has no header — just a lightly shaded block of monospace text — and its copy button appears when you rest the pointer on it. Long code blocks don't fold by themselves; the header shows the line count, and clicking it folds the block, clicking again unfolds it.

A command you can run straight in a terminal (a shell code block, or a block holding a single common command) also gets a ▶ **Run in terminal** button. Click it and the command runs in this conversation's terminal, with your own shell and environment; the output appears under the block, and **Open in terminal** in its corner brings that terminal up. While it runs, click it again to stop. A block with several lines runs as one script: it stops at the first step that fails and shows the exit code. A secret masked in the block is swapped back to its real value only at the moment you run or copy it. See [Terminal](/en/docs/terminal).

Links in a reply show the site's own icon in front of them, fetched straight from that site with no third party in between; when there isn't one, you get a globe.

## #Edit a message you sent

Double-click your own message and it turns into a message box just like the one at the bottom: you can change the text, switch the mode and model, or remove attachments. Press ⌘Ctrl↩Enter or click send to start over from that message — everything after it is removed. Press Esc to cancel the edit.

While it's running, editing, regenerating and deleting are unavailable; you're told to stop the current reply first.

## #Several conversations at once

Each conversation remembers its own model, mode and folder and runs on its own: while one edits code, you can ask something else in another, and switching away doesn't stop it. When one conversation's round finishes, or you stop it, only that conversation's own requests and commands stop; whatever is running in the others carries on. The send button reflects the conversation you're looking at — if that one is running, it's a stop button.

- New conversation: click + at the right end of the conversation tabs in the Editor layout, or New session in the left sidebar in the Agents layout; in either layout you can also type /new in the message box. It starts with the model and mode you're currently using and is called New session until you say something; after your first message it takes the first few words of that message as its name, then gets a proper name of its own (unless the message was too short to name it by).

- Folder: in the Editor layout, opening a folder changes the folder of the conversation you're in, so different conversations can work in different projects at the same time; the Agents layout's sidebar groups sessions by folder.

- Status: in the Editor layout, the small mark in front of a tab spins while it runs, turns into a green check when it's done, an amber exclamation mark when it didn't finish and a red cross on an error; it's a hand while it waits for you to allow something or approve a plan, and a question mark while it waits for your answer. In the Agents layout's sidebar, a running session has a shimmer passing over its name, and a small dot after the name gives its state: blue for finished with something you haven't seen, amber for waiting on you (or didn't finish), red for an error. Marks and dots fade once you've looked.

- Drafts stay with their conversation: half-written text (with its attachments and @ references) doesn't follow you to another conversation, and it's still there when you come back. In the Agents layout, New session in the sidebar takes you back to the empty session you'd started typing in rather than opening another one.

- Close: click × on the tab. Closing stops whatever that conversation is running, but its history isn't lost; you can bring it back.

Right-click a tab or a sidebar row to rename it, open it in split view beside the current conversation, or open it in a new window; the assistant can also start another session itself for side work. All of that is in [Multiple sessions](/en/docs/sessions).

## #Get an old conversation back

Type `/sessions` in the message box to open the **Sessions** window (in the Agents layout, **All sessions** in the left sidebar does the same):

- A Running now group at the top lists conversations still running; below, the rest are grouped into Today, Yesterday, Last 7 days and Earlier, most recently used first.

- Each row shows the conversation's first line (for conversations closed long ago, its last message), the time on the right, and counts such as turns on a second line.

- Without a search it lists the conversations in the current folder; with no folder open it lists all of them. Open another folder and the list follows. A new conversation you haven't said anything in isn't listed.

- The search box at the top searches conversation content, project names and file evidence. As soon as you type, it searches every folder, including conversations untouched for 30 days that aren't otherwise listed.

Click a row to go back to that conversation; a closed one reopens as a tab and you carry on. In the Editor layout a conversation you just closed is listed here too, even if it belongs to another folder. Conversations are stored on this computer, and the conversations you had open in the main window come back after a restart; on a Mac, quitting with ⌘Q, the menu or the Dock saves them first. Other windows you had open don't all pop back up — find their conversations with a quick search in `/sessions`.

In a long conversation only the most recent part is shown. Scroll to the top and the previous page loads by itself; there's also a button at the top for loading earlier messages. Once you've scrolled up, **Jump to latest** appears above the message box. As the Sessions window says, older messages stay in context as summaries — the assistant remembers more than what's still on screen.

Conversations about this project from Claude Code, Codex or Cursor can be picked up too: in ⋮ → **Model Records**, click **Continue here** next to one, and it opens in a new tab with the whole conversation brought in, ready for your next message. See [Memory](/en/docs/memory).

## #It tells you when it's done

If the app isn't in front, or you're looking at another conversation, a system notification appears when a task ends and the window title flashes. The notification states the real outcome; its title is in Chinese even in the English interface: ✅ 任务完成 (done), ⚠️ 任务未完成 (not finished), ⚠️ 任务结束（有问题） (ended with a problem), or ❓ 需要你回一句 (waiting for your reply). The first time, you're asked whether to allow notifications.

[Ask, Agent and Plan What each mode can do](/en/docs/agent-modes)[Watching it work Thinking cards, each tool step and the stats line](/en/docs/watch-it-work)[Multiple sessions Split view, new windows and sessions it starts itself](/en/docs/sessions)[Pointing with @ Point it straight at files, repositories and resources](/en/docs/at-mentions)[Stop, steer and recover Stop it, add a word mid-run, undo its changes](/en/docs/stop-steer-recover)

# Living documents
Have the AI write reports, proposals, minutes and other documents — they open laid out as a page you can edit anywhere; select a passage to have Mr. Day One rewrite it or to comment on it, or start a line with @Mr. Day One to have it write there; export Word, PDF and Markdown, with a Word file of the same name kept next to it.

On this page - Writing a document
- When it isn't a living document
- Editing it in place
- Having Mr. Day One rewrite a passage
- Asking from inside the document
- Comments
- Exporting
- What a document can hold
Ask Mr. Day One for a report, a proposal, minutes, a notice or a résumé and what you get is a living document: it opens in the editor laid out as a page, you click anywhere and type, you select a passage to have it rewritten, and a Word file of the same name sits next to it. This page covers how to ask for one, how to edit it yourself, how to have it rewrite a passage or carry on writing, how comments work, and how to export.

## #Writing a document
- Say what you needIn Agent mode, just ask: "write a Q3 business review", "turn today's meeting notes into minutes", "make a Word document explaining the new expense process". Figures, names and dates you didn't give become bracketed placeholders ([owner], say), listed in its reply for you to fill in.
- It writes, checks and saves a Word copyIt writes name.doc.md in your workspace. Every time it writes or changes it, Mr. Day One checks it — is there a title, are the images it uses there, is any image a web address (those can't go into Word), can the charts' data be read — and hands what it finds back to fix; then it exports a .docx with the same name next to it.
- Open itIt sends you the document and that .docx together. The document opens in the editor (the right-hand panel in the Agents layout) and the .docx stays on the file card in the chat; if you asked for a Word file by name, the .docx is the one that opens.

## #When it isn't a living document

Every new written document is a living document, even if you ask for Word — the `.docx` next to it is the file you asked for. These go another way:

- Changing an existing .docx, filling in a .docx / .dotx template, editing with tracked changes or answering comments in Word, or anything only Word has (fields, a table of contents Word builds, mail merge): it makes the Word file directly; see Office files and archives.

- A final version to print, stamp or send off: a PDF.

- Something for a code repository, developers or other programs: a plain .md.

- An answer, a comparison or a recommendation you'll read once: it stays in the reply, not in a file.

Only files whose names end in `.doc.md` open as living documents; a plain `.md` stays a Markdown file. Create a file named `name.doc.md` yourself and it opens as a blank page you can write in.

## #Editing it in place

Click anywhere and type. A heading, a paragraph, a list or a table is one block; when you leave a block (click elsewhere, press Esc or ⌘CtrlS), that block is written back to the file and nothing else changes.

- The last line on the page reads "Type here, or start a line with @Mr. Day One to ask…" — typing there adds to the end of the document.

- Code blocks and charts can't be edited in place: ask Mr. Day One, or click Source and edit the text.

- When the document has tabs (say Main, an appendix and the raw data), they're listed on the left; click one to switch.

- Hold ⌘Ctrl and click a link to open it; a plain click just puts the cursor in it.

- Undo: click the blank space beside the text (so the cursor isn't in any block), then press ⌘CtrlZ to undo and ⇧Shift⌘CtrlZ to redo, up to 80 steps.

- When Mr. Day One changes the file, the page refreshes; a block you're in the middle of editing waits until you leave it.

On the right of the top bar: the typeface button (it says **Serif** or **Sans**, whichever is in use; click to switch), the width button (**Standard width** or **Wide** — wide suits broad tables), **Comments**, then **Export Word**, **Export PDF**, **Export Markdown**, **Source** and **Show in folder**.

## #Having Mr. Day One rewrite a passage

Select some text and two buttons appear next to it: **Ask Mr. Day One** and **Comment**.

Click **Ask Mr. Day One**, type into "Tell Mr. Day One what to change…" ("make it more formal", "cut it to three sentences") and click **Send**. The request goes into the current conversation, followed by which document, which tab and block and the text you selected; you'll see "Sent to the chat", and it rewrites that passage in place.

You don't have to select anything: while the document is open it knows which tab you're on, which block your cursor is in and what you've selected, so "this paragraph" and "here" mean exactly that. It reads the file again before revising, touches only the blocks you named, and keeps what you changed yourself.

## #Asking from inside the document

Start a line with `@Mr. Day One`, write what you want, and press ↩Enter:

CODE Copy
```
@Mr. Day One put the cost and timeline of the three options above in a table
```
The line goes into the current conversation, and the answer is written in its place. The last line on the page is the handiest spot. A bare `@` at the start works too, so any line that starts with `@` is sent when you press ↩Enter; to just start a new line, press ⇧Shift↩Enter.

## #Comments

- Select a passage, click Comment, write in "Add a comment…" and click Save. The comments column opens on the right, and the commented block gets a yellow bar down its left side.

- The Comments button in the top bar (followed by the count) shows and hides the column; a document with comments opens with it showing.

- Each comment shows the quoted passage, the comment, who wrote it and when. Hover over one to highlight its block; click it to scroll there.

- Send to Mr. Day One sends the comment to the conversation as a request. It makes the change in the document and replies under the comment with what it changed.

- Resolve removes the comment.

Comments are kept next to the document in `name.doc.comments.json`, not in the text itself, so they don't appear in the Word, PDF or Markdown exports.

## #Exporting

ButtonWhat you get**Export Word**`name.docx` next to the document: A4 pages with page numbers centred in the footer, headings in Word's own heading styles, lists, tables, links and images that stand in their own paragraph as they are, charts as pictures. With several tabs, each tab starts a new section, and a named tab starts with its name. Chinese body text is set in Microsoft YaHei and the top two heading levels in SimSun, whichever typeface the viewer shows**Export PDF**`name.pdf` next to the document: the tab you're looking at, printed on A4 with a browser on this computer such as Chrome or Edge**Export Markdown**`name.md` next to the document: the whole thing as a plain Markdown file to use anywhere
Files of the same name aren't overwritten carelessly: if `name.docx` exists and isn't Mr. Day One's own export left untouched (you edited it in Word, say), the export goes to `name-文档.docx` instead (the suffix is Chinese in every interface language; 文档 means "document"), with the time added if that's taken too. For PDF and Markdown: if a file of that name exists and wasn't exported from here since the app was opened, the export goes to `name-doc.pdf` or `name-doc.md`.

Each time Mr. Day One changes the document, it exports the `.docx` next to it again (same rule: a copy you edited in Word isn't overwritten). After your own edits in the viewer, click **Export Word** for a fresh one.

## #What a document can hold

A living document is a Markdown file: headings, paragraphs, lists, quotes, tables, code, links and images are written the Markdown way. On top of that:

- Tabs for parts read separately (an appendix, the raw data, a version per audience): a line of its own reading <!-- tab: Appendix --> in the text starts a new tab there. Or just ask Mr. Day One to split it.

- Charts: column, bar, stacked column, stacked bar, line, area, pie and doughnut, drawn to the page's width; they go into Word as pictures.

- Images from files in the workspace; images from web addresses can't go into the Word export.

[Office files and archives Making and editing Word files directly, and the template library](/en/docs/office-files)[Slide decks For something you'll present](/en/docs/slides)[Data pages Dashboards and reports where every number shows its source](/en/docs/data-pages)[Approvals Having it ask before it changes files](/en/docs/approvals)

# Office files and archives
What you see when you open spreadsheets, PDFs, archives and Word / Excel / PowerPoint files in the app; how the assistant creates and edits Office files, which format it picks for what you'll do with the result, how it starts from the template library, and how the files it sends you open; and how to put Mr. Day One into Excel, Word and PowerPoint themselves.

On this page - What opens, and how
- Office file previews
- The table view
- The archive browser
- Having the assistant read scans, recordings and videos
- Having the assistant work with Office files
- Which format it makes
- Making and editing Office files directly
- What it can do
- Starting from a template
- How the files it sends open
- The first time
- Will it ask first?
- Using it inside Excel, Word and PowerPoint
The editor opens more than code. This page covers what you see when you open a table, a PDF, an archive or an Office file from the file tree; how to have the assistant read, create and edit Excel, Word, PowerPoint and PDF files; and how to install Mr. Day One into the Excel, Word and PowerPoint on your computer, so you can use it right next to the file you have open. New presentations, documents and reports the assistant makes each have a format of their own, covered in [Slide decks](/en/docs/slides), [Living documents](/en/docs/living-docs) and [Data pages](/en/docs/data-pages).

## #What opens, and how

FileOpens asWhat you can doCSV, TSV (`.csv` `.tsv` `.tab`)A table viewBrowse rows and columns, click a header to sort, click a cell to see its position; 以文本打开 ("open as text"), 在系统中显示 ("show in Finder / Explorer"). Read-onlyPDFThe built-in PDF viewRead itArchives (zip, 7z, tar, tar.gz, tgz, gz, bz2, xz, zst and more, including zip-based files such as jar, apk and whl)An archive browserStep into folders, sort by name, size, packed size or ratio, double-click a file to preview its text, 全部解压… ("extract all…"), 在系统中显示 ("show in Finder / Explorer")Word, PowerPoint (`.docx` `.docm` `.dotx` `.doc` `.odt` `.rtf` `.pptx` `.pptm` `.potx` `.ppt` `.pps` `.ppsx` `.odp`)A laid-out preview, page by page, as it looks in Word or PowerPointRead it; **Show in folder**. Read-onlyExcel (`.xlsx` `.xlsm` `.xltx` `.xls` `.ods`)A spreadsheet view: sheet tabs at the bottom, formula results, number formats, colours, merged cells and charts as in the fileSwitch sheets; click a cell to see its address and contents at the top left. Read-onlySlide decks (`.slides.html`)The deck viewerPage through, edit in place, present, export PPTX and PDF — see [Slide decks](/en/docs/slides)Living documents (`.doc.md`)A laid-out document pageEdit anywhere, comment, export Word / PDF / Markdown — see [Living documents](/en/docs/living-docs)Data pages (`.dash.html`)The data page viewerSee the charts and where every number comes from, export Excel and PDF — see [Data pages](/en/docs/data-pages)Design canvases (`.canvas`)The design canvasSee [Design canvas](/en/docs/design-canvas)SQLite databasesThe database workbenchSee [The database workbench](/en/docs/database)Other binary files, and text files over 64 MBA read-only hex viewLook at the bytes

### #Office file previews

- Previews are laid out by LibreOffice. On a Mac, the first time you open an Office file without it, the app installs it in the background (about 300 MB; progress in the Task Center) and the page switches to the laid-out preview when it is done; until then it shows the file's text. If the automatic install fails you also get the text, and opening the file again after half an hour tries again. This automatic install belongs to Set up what the built-in document skills need under Settings → Experimental; with that off nothing is installed, and the preview says LibreOffice is missing.

- On Windows, an installed LibreOffice is used directly; without one you see the file's text, and after installing it from libreoffice.org, reopen the file to see the layout.

- Without LibreOffice (not installed on Windows, or still installing or failed on a Mac), .xlsx, .xlsm and .xltx files don't have to wait: they're drawn as a grid from the values saved in the file, with a line at the top explaining that charts aren't shown and formulas the file never calculated appear as written. .xls and .ods still show the file's text.

- A sheet shows its first 5,000 rows, and says "Showing the first 5000 rows" at the bottom.

- Files over 200 MB get no preview; open them with an app on your system.

- When the file changes (for example the assistant just edited it), an open preview refreshes by itself.

- Office files the assistant sends you open straight in this view; one that didn't open has a Preview button on its file card. See How the files it sends open below.

- Windows fonts used in documents, such as Microsoft YaHei, SimSun, FangSong and KaiTi, are shown on a Mac with the closest system fonts (PingFang, Songti, STFangsong, Kaiti).

### #The table view

- It works out the encoding (for example GBK, as exported by Excel on Chinese Windows), the separator (comma, semicolon or tab) and whether the first row is a header, and shows its guess in the status bar; if it guessed wrong, click 以文本打开 ("open as text").

- It shows the first 5,000 rows, and the status bar gives the file's total row count.

### #The archive browser

- Under the title it shows the format, the file size and the unpacked size, and notes when some entries are encrypted — their names are visible, their contents need the password.

- Double-click a file to preview its text (up to the first 256 KB); for a binary file you only get its size.

- 全部解压… ("extract all…") asks you for a folder, then refreshes the file tree. macOS side files (._ files and the __MACOSX folder) are skipped; an entry that would land outside the chosen folder, or an archive that unpacks to an absurd size (a likely zip bomb), stops the whole extraction.

- On Windows, zip files made with Windows' own compression, 7-Zip, WinRAR and the like, which store file names in the system's code page (GBK on Chinese Windows), list and extract with their Chinese names intact.

- RAR archives are recognised, but their decoder is closed-source, so they can't be listed or extracted.

## #Having the assistant read scans, recordings and videos

- Scanned and photographed PDFs have no text in them, only pictures. The assistant reads them page by page as images (up to 6 pages at a time, asking for more as it goes); a model that can see images looks at them directly, and for one that can't, the platform reads the text out of the images first. For a PDF that does have text, you can still ask it to "look at the layout / chart / stamp on page 3" and it looks at that page as an image.

- Recordings (mp3, m4a, wav and so on) are first turned into text sentence by sentence with timestamps ("[12:03] this sentence"), which is what meeting notes, summaries and subtitles are made from. Long recordings are transcribed 10 minutes at a time, and the same file isn't transcribed twice while the app stays open.

- Videos (mp4, mov and so on): the sound is transcribed the same way, and a few key frames picked where the picture changes (at most 8, each with its time) let it follow what happens in a screen recording or a lecture. A video over 40 MB dragged into the message box becomes a file reference, which it can still read.

Reading audio and video uses ffmpeg; if your computer doesn't have it, the app installs a copy into its own folder the first time (about 30 MB). Transcription is billed by the minute; if the platform hasn't turned it on yet, the assistant tells you so, and with confidential mode on it doesn't send recordings out to be transcribed.

## #Having the assistant work with Office files

Say what you want and name the file: "read docs/requirements.docx and list the to-dos", "make an 8-slide quarterly review deck with charts", "change the growth rate in budget.xlsx to 8%", "revise contract.docx according to its comments, as tracked changes". Files are read and written in the workspace you have open; with no folder open, it creates a project folder inside a `MrDayOne` folder in your home folder, works there, and tells you where it is.

### #Which format it makes

It picks the format by what you'll do with the result; a format you name wins.

What it's forWhat it makesKeeping, revising, passing on (a report, proposal, minutes, a résumé)A [living document](/en/docs/living-docs), with a `.docx` of the same name next to itPresentingA [slide deck](/en/docs/slides), with a `.pptx` of the same name next to itOne page of conclusions whose numbers must trace to a source (a dashboard, a metrics page, a weekly or monthly report)A [data page](/en/docs/data-pages)A final version to print, stamp or send offA PDFCalculating with, or importing into another system`.xlsx` or `.csv`A code repository, developers or other programsA plain `.md`
Anything you'll read once (an answer, an explanation, a comparison, a recommendation) stays in the reply, not in a file. If you ask for a Word or PowerPoint file by name, it still makes a living document or a slide deck, and the `.docx` / `.pptx` next to it is what you get. In a code repository, documents you didn't ask for go into `.mrdayone/outputs/`, which git ignores.

### #Making and editing Office files directly

For Word, Excel, PowerPoint and PDF files themselves, the assistant uses four skills built into the app (docx / xlsx / pptx / pdf): it writes a script that creates or edits the file, then checks the result before handing it over —

- Looks at it: renders PowerPoint and Word pages to images and fixes overflowing text, misaligned titles or inconsistent chart labels first; to read an existing PowerPoint file, it looks at one contact sheet of all its slides plus each slide's text (titles, body text, tables, chart data, notes) instead of rendering slide after slide;

- Excel formulas: uses formulas instead of typed-in results, and recalculates before delivering so there are no #REF! or #VALUE! errors;

- Format check: validates edited Office files against the Office file format, so they don't open as damaged.

For a new PDF such as a report, a brief or a handout, on a Mac it first lays the content out as a web page and then prints that to PDF with a browser in the background, using the paper size, margins and page numbers the page defines; it then renders every page and measures the result — pages shrunk to fit, text running past the margins, images that didn't load, type that is too small, blank pages, a last page with only a few lines — and fixes what it finds before handing it over. Windows has no such print route, so there it builds the PDF directly in Python.

### #What it can do

FormatNew filesEditing existing filesWordNew documents are [living documents](/en/docs/living-docs), with a `.docx` of the same name next to them; when you need something only Word has (fields, a table of contents Word builds, mail merge) or a `.docx` / `.dotx` template filled in, it makes the Word file directly: table of contents, headers, footers and page numbers, heading levels, tables, pictures, footnotesEdits as tracked changes (accept or reject each one in Word), works through comments and replies under each with what it changed; uses the document's own stylesExcelModels built on formulas, several sheets, native charts, conditional formatting, data validation; a one-page report for people to read becomes a [data page](/en/docs/data-pages)Changes assumptions while keeping formulas and charts; finds why a cell shows an error and fixes it; says which cell a number comes fromPowerPointNew presentations are always [slide decks](/en/docs/slides), with a same-named `.pptx` next to them that you can keep editing in PowerPointAdds slides to your company template (`.pptx` / `.potx`) using its own layouts, fonts and colours, leaving the existing slides alonePDFNew PDFs (on a Mac through the "lay out as a web page, then print" route above)Fills in forms, merges and splits, rotates, watermarks, extracts text and tables
New presentations are always slide decks (`.slides.html`): you page through them in the editor, edit them in place and present them full screen, with a `.pptx` of the same name next to them — see [Slide decks](/en/docs/slides).

### #Starting from a template

Mr. Day One keeps a library of PowerPoint, Word and Excel templates, and in Agent mode the assistant can pick one and fill it in:

- PowerPoint: year-end reviews, work reports, performance reviews, job applications, graduation defences, lessons and class meetings, holidays, Chinese-style designs, Party-building, résumés, business and more — mostly occasions common in China;

- Excel: forms and ledgers such as delivery notes, payroll, inventory, expense claims, attendance, budgets, grade sheets and financial statements;

- Word: mostly résumés and cover letters, plus Party membership applications, self-assessments and speeches.

To use one, just say so: "make the year-end review from a template in the library", "use a template for this payroll sheet". It compares the thumbnails of a few candidates before choosing, adapts the one it picks to your content (adding or removing slides and sections), clears out the template's placeholder text (20XX, 汇报人：XXX and the like), sample names and source-site watermarks, swaps fonts your computer doesn't have for installed ones of the same kind, looks over the whole result before handing it over, and names the template it started from in its reply.

Even when you don't mention templates, it takes a look in the library before making a new PowerPoint or Excel file: if one fits the occasion and would come out better, it uses it; otherwise it builds from scratch, and its reply says which way it went. A file made from a template is the `.pptx` / `.docx` / `.xlsx` itself, which opens as a read-only preview in the editor — not a slide deck or a living document. The template library isn't available while confidential mode is on.

### #How the files it sends open

When it sends you a finished file, a file card appears in the chat, and anything the app can show (Office files, PDFs, slide decks, living documents, data pages, tables, Markdown, web pages, images, audio and video) also opens in the editor (the right-hand panel in the Agents layout):

- It opens at most four at a time and leaves you on the one it listed first; for any that didn't open, click Preview on the card.

- A .md file it sends shows full-page as formatted Markdown; .csv and .tsv files open in the table view above.

- A living document and its .docx, or a slide deck and its .pptx, count as one file: only the one listed first opens, and the other stays on the card — click its Preview to see it. When you asked for a Word or PowerPoint file, it lists the .docx / .pptx first.

### #The first time

- The first time one of the docx / xlsx / pptx / pdf skills is used, the Python / Node packages it needs are installed into the app's own folder (tens of seconds; your project and system are not touched). On a Mac, LibreOffice and the other programs used to check results are installed in the background, with progress in the Task Center.

- On Windows, missing Python / Node packages are installed into the app's own folder too, but Python and Node themselves have to be on your computer already. Programs such as LibreOffice are not installed automatically on Windows (that needs administrator rights); without LibreOffice it can't render the result to check it, and says so.

### #Will it ask first?

Reading never asks. Creating and editing write files and run scripts: like any other change, with **Approve before changes** on it asks first (the setting is off by default), and in Ask and Plan modes they don't run.

## #Using it inside Excel, Word and PowerPoint
 **Mr. Day One for Office** is an add-in for the desktop versions of Microsoft Office: it opens a side panel in Excel, Word and PowerPoint where you say what you want done to the file you have open, and it reads, changes and builds right in that file. It works with Microsoft Office on macOS and Windows only (a computer with only WPS Office can't take it).

- Install it from Mr. Day OneOpen Settings → Office. Office on this computer lists the Microsoft Excel, Word and PowerPoint it found, each marked Installed, Not installed, Older version or Not found on this computer. Click Install in Office.
- Reopen OfficeQuit Excel, Word and PowerPoint completely and open them again. The first time, click Add-ins on the Home tab and choose Mr. Day One under Developer Add-ins; after that its button stays on the Home tab.
- Sign inThe first time the panel opens, click Sign in and sign in to your Mr. Day One account.
The state shown after installing is read back from disk, so if it didn't work you see **Failed** and the reason. If a Mac reports that macOS blocked the write, allow Mr. Day One under macOS System Settings → Privacy & Security → Full Disk Access and click again. When an older version is installed, the button reads **Update**; when Mr. Day One checks and finds an add-in that an older Mr. Day One installed, it replaces it with this version by itself, and the row on this page says "An older version was installed — just updated to this one automatically". To take it out again, click **Remove from Office**, and it's gone once you reopen Office. Outlook isn't installed from here: mail add-ins go into desktop Outlook a different way.

In the side panel:

- When changing the file: the default is Edit automatically — changes land without a confirmation; only turning off track changes, protection and inserting outside content still ask. For an extra check, switch to Edit automatically, ask before deleting or Ask before every edit in the panel's Settings.

- Standing instructions: in Settings, write the standing requirements for that app (thousands separators, bold headers, a formal tone…); they go with every conversation, and Excel, Word and PowerPoint each have their own.

- Conversations stay on this computer; Clear all in Settings removes them.

Under Settings → Office in Mr. Day One there is also a switch, **Let the add-in use Mr. Day One on this computer**, on by default: while it's on, Mr. Day One inside Office works with your rules, personal memory, skills, web search and MCP tools from this computer, and can put pictures into Word, Excel and PowerPoint — a free stock photo (with its author and licence), one drawn by your image model (charged to your credits), or a product's logo or an icon fetched by name (SAP, DingTalk and the like) — passed through Mr. Day One's servers and not stored. It connects once Mr. Day One is running, you're signed in, and the add-in is installed on this computer or has been opened in Office once; turned off, the add-in has only its own features.

For a company report in PowerPoint — a project or milestone report, a proposal, a business review — it lays the deck out the way consultancies do: the same frame on every slide after the cover (both organisations' logos, a section breadcrumb at the top, the confidentiality line and the page number), titles that state the conclusion, processes, Gantt charts, pyramids, architecture and integration maps drawn with PowerPoint's own shapes (so you can still recolour and resize them), with product logos, icons and pictures made for the deck. When the client's logo isn't in the deck it asks you to insert it once and then carries it onto every slide — it never makes one up. Its check also looks for slides missing part of the frame.

[Slide decks New presentations: page through, edit, present, export](/en/docs/slides)[Living documents New reports, proposals and minutes](/en/docs/living-docs)[Data pages Dashboards and reports where every number shows its source](/en/docs/data-pages)[The database workbench Opening SQLite files and connecting to databases](/en/docs/database)[Tools Every tool the assistant has](/en/docs/tools)[Approvals Which actions ask you first](/en/docs/approvals)

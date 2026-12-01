# Slide decks
Have the AI make a slide deck — page through it in the editor, edit it in place, hand one block to Mr. Day One to change, present it full screen; how sections, hidden slides, transitions and builds work; a .pptx you can keep editing in PowerPoint sits next to it, and you can export a PDF.

On this page - Making a deck
- When it makes a PowerPoint file directly
- Looking at it in the editor
- Editing it yourself
- Having Mr. Day One change one slide or one block
- Presenting
- Sections, hidden slides, transitions and builds
- What a slide can hold
- Enterprise report decks
- What gets checked
- Exporting
Ask for "a deck" and Mr. Day One makes a slide deck: you page through it in the editor, edit whatever you click on, present it full screen, and a `.pptx` with the same name sits next to it for PowerPoint. This page covers how to ask for one, how to edit it yourself, how to have it change just one slide or one block, and what happens when you present and export.

## #Making a deck
- Say what you needIn Agent mode, just ask: "make an 8-slide quarterly review deck", "turn docs/research-report.docx into a presentation", "make a pitch deck for investors". Say who it's for, how long the talk is and which numbers to use. If something that would change the whole deck is left open, it asks you once first (at most four questions, each with a few options); numbers you didn't give become bracketed placeholders, listed in its reply.
- It writes, measures and exportsIt writes name.slides.html in your workspace, with 1920 × 1080 slides. Every time it writes or changes the deck, Mr. Day One lays out every slide at full size and measures it, and hands what it finds straight back to it to fix (see What gets checked); then it exports a .pptx with the same name next to the deck.
- Open itIt sends you the deck and that .pptx together. The deck opens in the editor (the right-hand panel in the Agents layout) and the .pptx stays on the file card in the chat; if you asked for a PowerPoint file by name, the .pptx is the one that opens.

## #When it makes a PowerPoint file directly

Every new presentation is made as a slide deck, even if you ask for a `.pptx` by name — the `.pptx` next to it is the file you asked for, with the same design and text, tables and charts you can edit in PowerPoint. It works on a PowerPoint file directly only when:

- you want an existing .pptx changed;

- slides are made from your .pptx / .potx template, or from one in the template library (see Starting from a template);

- the deck needs something only PowerPoint has: animations, embedded video, SmartArt.

A PowerPoint file made that way opens as a read-only preview in the editor; see [Office files and archives](/en/docs/office-files).

## #Looking at it in the editor

Open the `.slides.html` file (or click **Preview** on the file card) and you get the deck viewer:

- A column of thumbnails on the left, grouped by section, each group under its section's name; slides before the first section sit under Opening. Hidden slides are faded, with a crossed-out eye in the corner; a small dot marks a slide that failed a check.

- The current slide in the middle, scaled to the window, with its speaker notes underneath when it has some.

- Along the top: the file name and "N slides", N to fix when there are problems (click it for the list; click a row to go to that slide), then All slides, Present, Export PPTX, Export PDF, Source and Show in folder.

**All slides** lays out the whole deck, one row per section: click a slide to go back to it, double-click to start presenting from it, and Esc returns.

To move around: →, ↓, PageDown or Space for the next slide, ←, ↑ or PageUp for the previous one, Home / End for the first and last; F5 or ⌘Ctrl↩Enter starts presenting.

When the file changes on disk (say it just rewrote a slide), the viewer redraws and stays on the slide you were on. **Source** opens the HTML in the code editor; for the rest of this run the file keeps opening as text, and after a restart it opens in the viewer again.

## #Editing it yourself

Every change is written into the `.slides.html` file right away.

- Select: click, and the block you clicked is selected — a piece of text, an image, an icon, a shape, a table, a chart, a web embed, or a box with a background or border. In a shape that holds words, a click on the words selects them (double-click to edit in place) and a click elsewhere on the shape selects the shape. Unpainted grouping containers can't be seen on the slide, so they can't be selected.

- Change text: double-click it (or select it and press ↩Enter) and type in place; Esc or a click elsewhere finishes.

- Move: drag it. Something that sat in the layout gets pinned where you drop it, and the rest reflows. A pinned block has a handle at its bottom-right corner for resizing (hold ⇧Shift to keep the proportions); arrow keys nudge it 1 pixel, ⇧Shift plus an arrow 10.

- Delete: select it and press ⌦Delete or ⌫Backspace, or click Delete on the small toolbar above it.

- Undo: ⌘CtrlZ; ⇧Shift⌘CtrlZ or ⌘CtrlY redoes; up to 50 steps.

- Whole slides: right-click a thumbnail (or a slide in All slides) for Hide slide (Show slide on a hidden one), Duplicate slide, Move up, Move down and Delete slide.

## #Having Mr. Day One change one slide or one block

Select a block, click **Ask Mr. Day One** on the toolbar above it, type into "Tell Mr. Day One what to change here…" and press ↩Enter or click **Send**. The request goes into the current conversation just as if you had typed it there, followed by which deck, which slide and which block you selected; you'll see "Sent to the chat".

You can also just say it in the chat: while the deck is open, it knows which slide you're on and what's selected, so "this slide" and "this" mean exactly that. It reads the file again before revising, changes only the slides you named, and keeps what you changed yourself, positions you dragged included.

## #Presenting

Click **Present** (or press F5 or ⌘Ctrl↩Enter) to go full screen from the current slide; hidden slides are skipped.

Key / clickWhat it does→ ↓ PageDown Space ↩Enter, or a click on the right two-thirds of the screenNext step: anything on this slide still waiting to appear (or leave) goes first, then the next slide← ↑ PageUp ⌫Backspace, or a click on the left thirdBack one slide, shown fully builtHome / EndFirst / last slideNShow or hide the speaker notesEscStop presenting; the viewer lands on the slide you stopped at
Links on a slide only work while presenting: a link to another slide jumps there, and a web link opens in your browser. In the editor, clicking a link just selects it. If every slide is hidden, **Present** tells you "Every slide is hidden — unhide one to present".

## #Sections, hidden slides, transitions and builds

These are written into the deck, so just ask: "split it into three sections", "hide slide 5 for now", "use a magic move from slide 3 to slide 4", "bring the three points on this slide in one at a time".

- Sections group the thumbnails and All slides, and become PowerPoint sections in the .pptx. For a deck of eight slides or more it usually makes two to five.

- Hidden slides stay in the file but are skipped when presenting and in the PDF; in the .pptx they're hidden slides. You can hide and unhide slides yourself from the thumbnail's right-click menu.

- Transitions: fade, push and magic move. A magic move glides each element that's on both slides from its place and size on one slide to its place and size on the next; in PowerPoint it becomes a Morph transition, and versions of PowerPoint without Morph show a fade.

- Builds: pinned elements appear or leave one by one, in order (fade, rise, drop, from the left, from the right, scale, pop), one per click or automatically after the previous one. They only play while presenting; the .pptx and the PDF show the finished slide.

## #What a slide can hold

Besides text, images and tables:

- Shapes: rectangle, rounded rectangle, ellipse, diamond, block arrows in four directions and a line, plus the set business diagrams lean on — chevron, pentagon arrow, triangle, trapezoid, parallelogram, hexagon, 5-point star, rounded callout, double-headed arrows (left–right, up–down) and left / right braces. Shapes can hold words, can be flipped horizontally or vertically (an upside-down trapezoid is a funnel layer), and the point of a chevron or the slant of a trapezoid can be set. They export as PowerPoint's own shapes that you can recolour and resize, with their words as editable text.

- Connectors: arrows between blocks, straight or with bends, with a head at one end, both or neither, optionally dashed — they export as PowerPoint lines with arrowheads.

- Icons from the Lucide icon set.

- Charts: column, bar, stacked column, stacked bar, line, area, pie and doughnut — they export as native PowerPoint charts with editable data.

- Web embeds: a small working page on a slide (a ticking counter, a demo, a simulation), up to 16 KB each and eight per slide. They run in an isolated frame with no network, and nobody can click into them, even while presenting. The .pptx gets a picture of each one; the PDF prints it as it renders.

- Slide links that jump to another slide, both while presenting and in the .pptx.

- Web fonts: Latin titles can use a Google Fonts face; where it can't load (common in mainland China) a system font takes its place, and N to fix names the font that didn't load. Chinese text is set in system fonts.

Text that doesn't fit shrinks — to no less than 60% of its size and never under 8 pixels — and if it still doesn't fit, it counts as something to fix. Images have to be files in the workspace; images from web addresses don't load. The viewer only draws what it recognises: scripts, forms, video and external stylesheets in a deck are never run or loaded, so a deck someone sent you is safe to open.

## #Enterprise report decks

For project and milestone reports, proposals, consulting reports and business reviews that go to management or a client, it works the way a consulting firm's deck does:

- Your own materials first: put your company logo, brand colours, product and building photos, system screenshots, an earlier deck or a template in the workspace, or send them to it. It takes the pictures, colours and fonts out of a .pptx; vector pictures such as .emf and .wmf can't be shown on a slide, so it asks you for a PNG or redraws them with shapes. Without a logo file it leaves an empty frame for you to fill instead of inventing one.

- The same frame on every slide after the cover (the agenda, summary and decision slides too — no slide drops it for a dark background): your client's logo top left and yours top right, a row of small chevrons showing which part you are in, a title that states the slide's conclusion (its key words in your brand colour), a lead line under it, and a footer with a confidentiality note and the page number; a source line goes just above the footer. The agenda comes back before each part with the current part highlighted.

- Diagrams drawn as editable shapes: phase processes, project plans (Gantt bars with milestone stars), staircase roadmaps, pyramids, strategy houses, org charts, swimlane flows, layered architectures, system-integration maps, 2 × 2 matrices and option comparisons — all shapes and text you can keep editing in PowerPoint.

- Pictures: with an image model configured, the cover key visual, each part's opener and the concept slides are generated in your brand colours and one consistent style, along with a set of transparent 3D objects (a factory, a headquarters, a server, a robot…) that become the nodes of integration and architecture diagrams. Logos of systems and products (SAP, Oracle, DingTalk, WeCom…) come from the icon library and export at their on-slide size, so they stay sharp. Pictures carry no words — the words stay on the slide where you can edit them — and it doesn't generate people posing as your staff or a real, named building.

## #What gets checked

Every time the assistant writes or changes a deck, Mr. Day One lays out every slide at full size, measures it, and hands the results straight back to it to fix:

- text running off the slide, clipped by its box, or overlapping other text;

- styles that won't survive the export to PowerPoint: gradients or background images, transforms, filters, text shadows, blend modes, several shadows on one element, animations and so on;

- unknown icons, images that can't be read, shapes and connectors that can't be drawn, words in a shape that stick out of it, web fonts that didn't load;

- text under 24 pixels, body paragraphs under 28 pixels, icons under 32 pixels;

- text that had to shrink, a number split from its unit across two lines, a last line holding a single character, content that stops in the top half of the slide;

- three or more neighbouring slides with the same layout, content slides whose titles sit at different heights, more than six text sizes in the deck, and — for six slides or more — no photo anywhere;

- a slide after the cover missing the logos, top navigation, footer note or page number that the other slides carry (dark and section slides included).

**N to fix** in the viewer lists the per-slide findings and the font problems.

## #Exporting

- Export PPTX writes name.pptx next to the deck. Text comes out as editable text boxes, tables as native tables and charts as native charts; shapes, arrows, sections, hidden slides, hyperlinks, transitions and speaker notes carry over; web embeds become pictures; builds don't carry over. In PowerPoint, PingFang and other Chinese sans faces become Microsoft YaHei and Song faces become SimSun, both of which come with Office.

- Export PDF prints with a browser on this computer such as Chrome or Edge and saves next to the deck, exactly as the viewer shows it — gradients and other styles PowerPoint can't keep included — with web fonts and web embeds printed in; hidden slides are left out. Without such a browser it reports an error; Export PPTX still works.

Files of the same name aren't overwritten carelessly: if `name.pptx` exists and isn't Mr. Day One's own export left untouched (it's your file, or you edited the export in PowerPoint), the export goes to `name-演示稿.pptx` instead (the suffix is Chinese in every interface language; 演示稿 means "deck"), with the time added if that's taken too. For PDF: if `name.pdf` already exists and wasn't exported from the viewer since the app was opened, the PDF goes to `name-deck.pdf`.

[Office files and archives Making and editing PowerPoint files directly, and the template library](/en/docs/office-files)[Living documents Reports, proposals, minutes and other documents](/en/docs/living-docs)[Data pages Dashboards and reports where every number shows its source](/en/docs/data-pages)[Approvals Having it ask before it changes files](/en/docs/approvals)

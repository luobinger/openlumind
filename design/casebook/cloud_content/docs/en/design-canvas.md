# Design canvas
Have the AI lay out several design directions, app screens, or a before-and-after redesign side by side on a canvas you can pan and zoom — how to get one, how to look around, clicking an element to edit its text and style, moving and resizing artboards, undo and redo, exporting PNG and PDF, and building the real thing from the direction you pick.

On this page - Get a canvas
- Look around the canvas
- Open one artboard full size
- Pick a direction
- Edit right on the canvas
- Artboards with problems: Ask Mr. Day One to fix
- Export
A design canvas is a large board you can pan and zoom, with artboards laid out side by side — web pages, app screens, phone screens, posters, social images — plus row titles, sticky notes and arrows showing how screens connect. After this page you'll know how to have Mr. Day One put a few directions on a canvas for you to choose from, how to edit right on the canvas, and how to have it build the real thing from the one you pick.

## #Get a canvas
- Ask to see things side by side, in Agent modeFor example "show me 3 directions to choose from first", "put the settings page as it is now next to a redesign", "do this landing page for desktop and phone on a canvas". While the look is still open, it lays out two to four genuinely different directions as rows of artboards, all with the same real content — or asks you a few key questions once, first.
- Watch the artboards appearIt writes the canvas layout first, then the artboards one at a time: each artboard is a web page file, and each appears on the canvas as soon as it's written. The canvas usually lives at design/<name>.canvas in the project, with its artboard files in the design/<name>/ folder next to it.
- Open itWhen it's done it sends you the .canvas file, which opens in the canvas viewer (in the right-hand panel in the Agents layout). A file card stays in the chat; click Preview on it to open the canvas again later, or open the .canvas file from the file tree.

## #Look around the canvas

- Pan: drag on empty space, or just scroll. Zoom: scroll while holding ⌘Ctrl, or pinch on a trackpad.

- Top left: the canvas name, how many artboards there are, and — when something's wrong — a "… to fix" count. Click the name for a menu: Source (open the .canvas file as text), Show in folder, Export all artboards as PDF.

- Top right: Artboard theme switches the artboards between System, Light and Dark; next to it, the percentage opens the zoom menu: Zoom in, Zoom out, Fit all, and steps from 25% to 200%.

- Keys: F or ⇧Shift1 fits everything, 0 goes back to 100%, + / - zoom in and out.

- Each artboard has a name strip along its top edge, with two small icons on the right: Open full window and Export.

### #Open one artboard full size

Click **Open full window** on its name strip, or click the name strip once to select the artboard and press ↩Enter. The bar along the top has ‹ back to the canvas, the artboard's name and "n / total", previous and next (the arrow keys work too), and on the right **Export** and **Use this direction**.

- Web-page artboards can switch between Desktop, Tablet and Phone widths (1440, 834, 390); fixed-size ones such as posters and phone screens switch between Fill and Fit.

- Where artboards link to each other, clicking a link in the opened artboard jumps to that artboard, so you can click through it like a prototype.

- Press Esc to go back to the canvas.

## #Pick a direction

Open that artboard and click **Use this direction**: the chat gets "Go with “artboard name” (file) and continue from it.", just as if you had typed it (queued if it's busy). You can also simply say the name in the chat, such as "let's go with B".

When you then ask for the real website or app, it treats the chosen artboard as the reference and carries its colours, typefaces, spacing and structure into the project; the canvas stays as the record of what was decided.

## #Edit right on the canvas

You don't have to ask the AI for every change:

- Select an element: click it in an artboard and a blue box frames it; a lighter box follows the pointer as you hover. Press Esc to deselect.

- Edit text: double-click the text and type in place; press Esc, click elsewhere or press ⌘Ctrl↩Enter to finish. You can also select it and press ↩Enter, or click Edit text above the selection.

- Change the style: with something selected, the Properties panel opens on the right — Text has Size, Weight, Line height, Letter spacing, Align and Color; Fill has Background, Opacity and Radius; Size has Width, Height and Padding; containers that lay their children out in a row or column also get Layout: Direction and Gap. Changes show at once and are written to the file a moment after you stop. In the number fields, ↑ / ↓ step the value, and holding ⇧Shift steps by 10.

- Delete: select it and press ⌦Delete, or click Delete.

- Ask Mr. Day One: select it, click Ask Mr. Day One and say what to change; the message carries which canvas, which artboard and which element you mean.

- Move, rename and resize artboards: drag the name strip to move one; double-click the name to rename it (↩Enter saves, Esc cancels); select an artboard and drag its bottom-right corner to resize it.

- Undo and redo: ⌘CtrlZ undoes, ⇧Shift⌘CtrlZ or ⌘CtrlY redoes, up to 100 steps, covering both the artboard files and the canvas layout. If a file has been changed elsewhere since, that step can't be undone and you're told so.

What you change is written straight back into that artboard's web page file, touching only the element you clicked. Elements built by the page's own script, and blocks that hold more than text, can't be edited as text; you're told to ask Mr. Day One instead.

It can also see which artboards you're looking at and which element is selected, so "make this button dark" or "tighten this section up" is enough.

## #Artboards with problems: Ask Mr. Day One to fix

When the canvas opens, each artboard is measured at its own size. If anything's wrong, the "… to fix" count appears at the top left; click it to open the list. Each artboard with problems gets a row saying how much is cut off at the bottom or left empty at the bottom, whether it overflows sideways, how many images aren't showing, how many loads were blocked, how many script errors there are, which font didn't load, how many texts are low-contrast and how many are stuck invisible. Click a row to jump to that artboard; click **Ask Mr. Day One to fix** at the top to send the whole list to the chat for it to work through.

Artboards are shown in an isolated environment: images from the web don't load (they count as blocked loads), so it downloads the images it needs into the canvas folder and uses those.

## #Export

- One artboard: click Export on its name strip, or in the bar of the opened artboard, and choose Export PNG (web-page artboards only) or Export PDF. The PNG is the artboard's size at 2× resolution; the PDF has one page the size of the artboard. The file is saved next to the artboard file — home.html becomes home.png, for example.

- The whole canvas: click the canvas name at the top left → Export all artboards as PDF: one artboard per page, in reading order, saved next to the .canvas file.

- If a file with that name already exists and wasn't made by this export, the new one is saved as home-2.png and so on; your files are never overwritten.

- Exporting uses Chrome or Edge on your computer to draw the pages, and says so if it can't find either. The web version can't export.

[Generating images A single poster, cover or icon, ready to use](/en/docs/images)[Live preview Run the finished page and look at it](/en/docs/preview)[Slides Decks, one slide at a time](/en/docs/slides)[Office files and archives Other files you can open in the app](/en/docs/office-files)

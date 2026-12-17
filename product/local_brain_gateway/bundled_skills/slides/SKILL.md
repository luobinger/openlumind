---
name: slides
description: "新做一份演示时读：「做个 PPT」「做一份汇报 / 路演 / 课件 / 答辩的幻灯片」「把这份报告做成演示」，用户要 .pptx 文件也读这份。做出来的是工作区里一个 .slides.html 演示稿，每次保存 IDE 都在旁边写出同名 .pptx（文字、表格、图表都能在 PowerPoint 里改）；IDE 里直接翻页看、全屏放映、导出 PDF。讲版式库（每页按内容选构图）、字号、真照片怎么找、中文排版、按题材的配色、图表、写完怎么检查和交付。改已有的 .pptx、照 .pptx / .potx 模板出页：读 pptx。"
---

# Slides — decks the IDE shows, presents and exports

Use this for every new deck — slides, a presentation, 「PPT」, and also when the user asks for a .pptx file. Every time the deck is saved the IDE writes a PowerPoint file next to it (`<name>.pptx`: editable text, shapes, tables and native charts, the same design), opens the deck in its own viewer, presents it full screen and exports PDF. Decks built directly in PowerPoint code come out as rows of boxes; build them here.
Use the pptx skill only to change an existing .pptx, to fill in or follow a .pptx / .potx template, or when the deck must keep PowerPoint-only features (animations, embedded video, SmartArt).

## Interactive pages vs. slide decks
- When the user explicitly asks for clickable controls, dragging, sliders, filters, live state linkage, or other JavaScript-driven interaction, split the deliverable instead of forcing it into the deck format. `<name>.slides.html` strips scripts, event handlers, forms, iframes and external styles, and an `<x-embed>` runs sandboxed with no clicking; neither can deliver a real interactive experience.
- Implement that experience as a standalone `.html` page in the workspace (HTML, CSS and JS in one file or a small local bundle) and verify it in a real browser by operating the requested interactions — clicks, drags, keyboard input, filters and resulting state changes — not by a static screenshot or the slide viewer.
- If the user still wants a presentation, keep a standard `<name>.slides.html` deck and its `<name>.pptx` export beside the interactive page (deliver both when the user asked for `.pptx`), and say which file is the live page and which is the presentation. Do not put scripts or event handlers into `.slides.html`, and do not treat `data-build-in` or a static `<x-embed>` as a substitute for clickable or draggable behavior.
- If the brief only asks for a standard slide presentation, follow the deck rules below; do not add a separate interactive page or scripts merely because the deck format supports `<x-embed>`.

## The file
- One file named `<name>.slides.html` in the workspace — the `.slides.html` ending is what makes the IDE open it as a deck. Write the whole deck in one write_file.
- A complete HTML document: `<!doctype html>`, `<html lang="zh-CN">` (the deck's language), `<head>` with `<meta charset="utf-8">`, `<title>` (the deck's name), and at most one `<style>` block (use system fonts or `@font-face` pointing at font files in the workspace; do not add a CDN stylesheet or a Google Fonts `<link>` — the deck must render offline); `<body>` holds the slides in order — one `<section id="…">` per slide and nothing else.
- Every section is a 1920 × 1080 px canvas. The viewer fixes its size, `box-sizing: border-box`, `position: relative` and `overflow: hidden`, and resets every margin to 0 — do not set those yourself. Give every section a unique `id` (letters, digits, `-`, `_`), a `background`, a `color` and a `font-family`.
- Speaker notes: one `<aside>` as the section's last child, plain text — when the user asks for notes, and for how a derived number was worked out. Notes carry the script; the slide carries the picture.
- On a section: `data-section="…"` marks the first slide of a part of your outline — its value is that part's one sentence. The viewer groups the thumbnails and its all-slides overview under these sentences and the .pptx gets PowerPoint sections; give a deck of eight or more slides two to five of them. `hidden` keeps a slide in the file but skips it when presenting and exporting. `data-transition="fade|push|magic"` is how the slide leaves: `magic` glides every element that has the same `id` on this slide and the next from its old place, size and opacity to its new one (PowerPoint gets Morph) — give the matching pinned elements one id on both slides.
- Scripts, event handlers, iframes, forms, video and other external stylesheets are removed when the deck is opened; a small live page goes in an `<x-embed>` (below). A clickable, draggable or stateful page uses the interactive-page split above instead.

## What a slide is made of
- Text: `h1`, `h2`, `h3`, `p`, `ul` / `ol` with `li`, and inline `span`, `b`, `strong`, `i`, `em`, `u`, `br`, `a`. Text sits in one of these, never loose in a `div`. A link is `<a href="https://…">`; `href="#slide-7"` jumps to slide 7 in the show and in PowerPoint.
- Layout: `div` with flex or grid, `gap` and `padding`; `position: absolute` with `left` / `top` / `width` / `height` in px for pinned items (a footer, a full-bleed photo, a big background number). Later elements paint over earlier ones, so a full-bleed photo comes first.
- Shapes: a painted `div` is a rectangle (`background`, `border` on any side, `border-radius`, at most one `box-shadow`). Anything else is `<x-shape kind="ellipse|diamond|arrow-right|arrow-left|arrow-up|arrow-down|line" style="width:…px;height:…px;background:#…;border:3px solid #…">` — it fills its box and exports as the same PowerPoint shape, still recolourable. A block arrow's head is the last 40% of its length: keep it near 2 : 1.
- Images: `<img src="images/team.jpg" alt="…" style="width:…px;height:…px;object-fit:cover">` — a file in the workspace (path relative to the deck) or a data URI. Remote URLs do not load: download the image into the project first. Only the user's images, images you downloaded for this deck, or images you generated. Photos `object-fit:cover`; screenshots and diagrams `object-fit:contain` on a contrasting panel.
- Icons: `<x-icon name="trending-up" style="width:56px;height:56px;color:#0E7C70"></x-icon>` — any Lucide icon name (lucide.dev; kebab-case), or one of Activity Book Chart Chat Check CheckCircle Clock Cloud Code Database Globe GraduationCap Home Key Lightbulb Lightning Link Lock PaperPlane Play Search Settings Star ThumbsUp Tool Trust Users Verified Warning Wrench; at least 48 px beside body text (the glyph fills about half its box). A pale icon goes on a filled chip: a `div` with a background and `border-radius: 50%`. Icons sparingly — one per idea, never as decoration on every card.
- Charts: `<x-chart>` holding its data as a table — first row the series names (first cell empty), every other row a category label then one number per series:

```html
<x-chart type="column" colors="#C9CFC5" highlight="3" highlight-color="#3E7D5E" style="width:960px;height:560px;font-size:24px;color:#4A5249">
  <table>
    <tr><th></th><th>营收</th></tr>
    <tr><td>7 月</td><td>580</td></tr>
    <tr><td>8 月</td><td>610</td></tr>
    <tr><td>9 月</td><td>670</td></tr>
  </table>
</x-chart>
```

  `type`: `column`, `bar` (horizontal), `stacked-column`, `stacked-bar`, `line`, `area`, `pie`, `doughnut`. `colors`: one per series (pie / doughnut: one per category), from the deck palette. `highlight`: the 1-based category drawn in `highlight-color` (one-series column and bar). `labels="none"` hides data labels; `decimals="1"` and `suffix="%"` format them. `legend`: `bottom`, `right`, `top` or `none` (shown by default only with several series, and for pie / doughnut). `min` / `max` set the value axis; column and bar always include 0. Axis and label text take the element's `font-family`, `font-size` and `color`. The size comes from its `width` and `height`. It exports as a native PowerPoint chart.
- Diagrams (flows, timelines, org charts, cycles): boxes are painted `div`s with their words in `p` — they export as PowerPoint shapes whose text people can edit. Lines between them are `<x-connector>`: between two boxes in a row, a sized flow child (`<x-connector style="width:96px;color:#5F6368;border-width:3px"></x-connector>`) draws a straight arrow across its box; anything else is pinned by its ends, `<x-connector x1="640" y1="420" x2="980" y2="600" route="elbow" head="end" style="color:#5F6368;border-width:3px"></x-connector>` — px or % of the slide (or of a `position:relative` div it sits in), `route` `straight` / `hv` (across then down) / `vh` / `elbow` (three legs), `head` `end` / `both` / `none`, `border-style:dashed` for a dashed line. Run every leg through a gap, never through a box or a label. They export as PowerPoint lines with arrowheads. A curve is a small inline `<svg>` with no words in it. Never put labels inside an `<svg>`: it exports as one picture, its words can't be edited, and it loses the deck's font.
- Live embeds — a small working page on the slide (a ticking counter, a demo, a simulation): `<x-embed style="position:absolute;left:…px;top:…px;width:…px;height:…px">…its HTML, CSS and script…</x-embed>`, a direct child of the section, 16 KB or less, at most eight on a slide. It runs sandboxed with no network and no web fonts (use a system font stack and keep its text 24 px or more); nobody can click into it. The PDF prints it as it renders; the .pptx gets a picture of it.
- Builds: `data-build-in="fade|rise|drop|left|right|scale|pop [order 1–50] [auto]"` (and `data-build-out`) on a section's pinned children makes them appear (or leave) one click at a time when presenting, in `order`; `auto` follows the previous one without a click. The .pptx shows the finished slide. One build idea per deck, on the slides that unfold an argument — not on every slide.
- Tables: `<table>` of `<tr>` with `<th>` / `<td>`; style the cells inline (`padding`, `background`, `border-bottom`, `text-align`, `font-weight`). Exports as a native table.

## Styling that survives export
The PowerPoint export keeps solid background colours, borders, rounded corners, one box-shadow, opacity, every text style (font, size, weight, italic, underline, colour, letter-spacing, line-height, alignment), images, icons, SVG, tables and charts. It cannot keep gradients, background images, `transform`, `filter`, `backdrop-filter`, `clip-path`, `text-shadow`, blend modes, several shadows on one element, or animation — do not use them; a full-bleed photo is an absolutely positioned `<img>`, not a background image. Lengths in px (1 px exports as 0.5 pt, so "36pt" is 72 px).

## Typefaces
There is no house face: choose a pairing for this brief once and use it on every slide. Two faces is the norm — a display face for titles, big numbers and statements, a text face for everything else; a third only with a job (one hand-lettered-feel line). Use system fonts first — they look the same on Mac and Windows and survive the export, which maps PingFang / YaHei to Microsoft YaHei and Song to SimSun, which ship with Office. For a Latin display face, use a local font file in the workspace via `@font-face`; do not load external web fonts (Google Fonts does not load in mainland China and the offline render silently falls back). Always end every stack with the matching system face (`font-family:"Source Serif 4", "Songti SC", "SimSun", serif`) and never set Chinese in the Latin face.
- Song (serif) display — reports, reviews, research, institutional and hospitality decks: `"Songti SC", "STSong", "SimSun", serif`, weight 600–700 at 64 px and up. A refined serif display over a plain sans text face is what makes a report deck look edited rather than generated.
- Hei (sans) text, and display for product, tech and launch decks: `"PingFang SC", "Microsoft YaHei", sans-serif`, hierarchy from weight (400 / 600).
- Kai accent, one line only (a quote, a cover sub-line): `"Kaiti SC", "STKaiti", "KaiTi", serif`.
- An official-document (公文) style deck, or the user asks: Song throughout.
- A deck with no Chinese: Georgia for display with "Helvetica Neue", Arial for text, or Arial throughout.
Write the full stack every time (`font-family:"Songti SC", "STSong", "SimSun", serif`), put the text face on each `section` and the display face on its headings and big numbers.

## Designing the deck
You are a presentation designer, not a web designer. A deck that looks machine-made is the same title-plus-a-row-of-cards slide printed eight times, with small text huddled at the top and the bottom third empty. A deck that looks designed picks a different composition for each slide from what that slide has to say, uses scale and photography, and fills the canvas on purpose.

### Plan first
- Outline first, as the slide titles alone: read in order they tell the story. One grammar for the whole deck — short topic titles (「月度营收」「增长来源」「四季度计划」) by default, or short action phrases (「外卖占比继续上升」) when the deck argues a case. A title introduces its slide; the finding goes in the big number or the line under the title. No verdict or drama titles (「真相是……」「不是 X，而是 Y」「关键时刻」).
- Then the audience, the palette and type from the deck style below, and a **layout for every slide** from the recipes that follow, written as one line, e.g. `1 cover-photo · 2 big-number · 3 chart-insight · 4 statement · 5 three-columns · 6 table · 7 split-photo · 8 decision`. Two neighbouring slides never share a layout; a deck of 8 or more uses at least five. Say the titles and the plan in one line each, then write.
- A brief that leaves two or more choices open that would change the deck (which thread leads, what the meeting must decide, how blunt the voice is), with someone there to answer: ask once with ask_user — at most four questions, each with two to four concrete options drawn from their material, your pick first. Otherwise decide and state your assumptions in one line. A figure the user didn't give is a bracketed placeholder, not a question.

### Colour
One dark, one light, one or two accents — chosen once, from the subject (the deck style below has starting sets). Tone the white and the black toward the palette: `#F7F5EF` / `#FBFBF8` rather than `#FFFFFF`, `#1E2A22` / `#14213D` rather than `#000000`. Two background tones across the deck plus one statement slide in the accent; `background` on every section. Headings in full ink, body text in a softened ink (`#4A5249` on light, `#B9C7BD` on dark). Text holds 4.5 : 1 contrast on its background (3 : 1 from 44 px). Two accents share their lightness and differ in hue. Colour never says it alone — the words say it too (「61%，降 2 个百分点」).

### Scale
Projected slides are read from across a room. Pick four or five sizes for the whole deck and reuse them on every slide — for example 140 / 72 / 44 / 32 / 24: display and big numbers, slide titles, lead lines and card titles, body, labels. Emphasise with weight or colour, never with one more size.
- Display (cover, statement) and big numbers: 120–160 px, weight 600–700, line-height 1.05–1.1, letter-spacing −2 px; a big number's caption sits right under it at body size in the softened ink, and its unit goes in the caption or at the same size.
- Slide titles: 64–72 px, one line. Lead lines and card titles: 40–48 px. Body: 28–32 px, line-height 1.4–1.5.
- Labels above a title or a number ("eyebrows"): 24 px, weight 600, letter-spacing 4 px, in the accent — only where they add something (the section, the period).
- A paragraph of twenty or more characters is never under 28 px; nothing at all is under 24 px.

### Space
- Margins: `padding:128px` on every section (1664 × 824 inside). A footer — source, page number — is one pinned 24 px line at `bottom:64px`, and that slide takes `padding:128px 128px 160px`; nothing else goes below y 920.
- Content slides keep the title at the top margin, in the same place, size and style on every one, so it doesn't jump as the viewer pages through. Spread the body below it with `justify-content:space-between` on the section, or an empty `<div style="flex:1"></div>` above the block that should sit low. Never centre vertically a slide whose title sits above its body — the title would land at a different height on every slide. Centre only slides with no title over the body: the cover, a statement, a quote, the close.
- Fill the canvas on purpose: the body reaches at least three quarters of the height, or the slide is a deliberate statement. Split the width unevenly — 7 : 5, 5 : 7, 2 : 1, or a full-height image beside text — rather than one centred column. Sentences in columns 800–1000 px wide; display lines up to about 1400 px.
- Cards only for three or four truly parallel items: a toned-white panel, `border:1px solid` one step darker than the background, `border-radius:16px`, `padding:40px`, no shadow or one soft one (`0 4px 24px rgba(0,0,0,.06)`); cards in a row share one height. Everywhere else separate with whitespace and 1–2 px rules. Never a coloured stripe down a card or a slide edge, and never a rule under a title.
- One highlight per slide: the number, word or bar that matters is in the accent; everything else is ink or muted.

### Photography
Real photos make a deck feel made by a person. A deck of six or more slides has at least two: the cover, and a slide about people, a place, a product or a customer; section openers and statement slides take one too. Photos carry mood and place — not slides that carry data, charts or tables.
- lookup and download_file are not in your opening tools: before writing the deck, load them with search_tools (names `lookup`, `download_file`; add `generate` when an image generator is configured).
- Find each photo with lookup(source="photos", query=<the subject in English>, orientation) and pick by looking at the contact sheet: sharp, no watermark or text in it, one clear subject, still works when cropped to the frame. Save it with download_file into `images/` next to the deck. Where an image generator is configured, generate(kind="image") the shot no library has. Search two or three phrasings before giving up; for abstract subjects (finance, strategy, training) photograph the people, places or things the work is about (a team at a table, the city, the product, the factory floor).
- Never present a library photo as the user's own store, team, product or customer. When a slide needs the real thing, leave a sized empty frame (`<img alt="门店实拍" style="width:…;height:…">` with no src) and list it in the reply.
- Use it big: full-bleed, a full-height half (`width: 720–960px; height: 1080px; object-fit: cover`), or a large crop. Never a small picture floating inside a card, and never a cliché unrelated to the subject (handshakes, puzzle pieces, light bulbs). No photo is better than a wrong one — then use type, colour and charts.
- Text on a photo sits on a solid or semi-transparent band (`background: rgba(15, 37, 36, 0.72)`), the same treatment on every photo slide.

### Layout recipes
Each is a starting point — adjust sizes to the content, keep the composition. `D` stands for the display stack, `T` for the text stack, colours for the deck palette.

cover-photo — the title slide:
```html
<section id="cover" style="background:#1E2A22;color:#F3F1EA;font-family:T">
  <img src="images/cover.jpg" alt="…" style="position:absolute;right:0;top:0;width:820px;height:1080px;object-fit:cover">
  <div style="position:absolute;left:128px;top:0;width:900px;height:1080px;display:flex;flex-direction:column;justify-content:center;gap:40px">
    <p style="font-size:24px;font-weight:600;color:#D9A066;letter-spacing:4px">2026 · 经营会</p>
    <h1 style="font-family:D;font-size:136px;font-weight:600;line-height:1.08;letter-spacing:-2px">第三季度<br>经营复盘</h1>
    <p style="font-size:40px;line-height:1.4;color:#B9C7BD">一句话的结论或副题</p>
  </div>
</section>
```
cover-type — no fitting photo: the same text block on the dark colour, anchored low (`justify-content:flex-end` on the section), with one oversized element — a 400 px figure or word in a slightly lighter tone of the background — bleeding off the right edge.

big-number — one figure carries the slide:
```html
<section id="summary" style="background:#F7F5EF;color:#1E2A22;font-family:T;padding:128px;display:grid;grid-template-columns:7fr 5fr;gap:128px;align-items:center">
  <div style="display:flex;flex-direction:column;gap:16px">
    <p style="font-size:24px;font-weight:600;color:#3E7D5E;letter-spacing:4px">三季度营收</p>
    <p style="font-family:D;font-size:200px;font-weight:600;line-height:1;letter-spacing:-4px">1,860</p>
    <p style="font-size:32px;line-height:1.4;color:#4A5249">万元，同比增长 21%，三个月逐月走高</p>
  </div>
  <div style="display:flex;flex-direction:column">
    <div style="border-top:2px solid #1E2A22;padding:28px 0 36px;display:flex;flex-direction:column;gap:6px">
      <p style="font-size:24px;color:#4A5249">毛利率</p><p style="font-family:D;font-size:72px;font-weight:600;line-height:1.1">61%</p><p style="font-size:24px;color:#4A5249">比二季度低 2 个百分点</p>
    </div>
    <!-- two or three more rows like this one, with a 1px hairline on top -->
  </div>
</section>
```
chart-insight — a chart and the one thing to see in it:
```html
<section id="trend" style="background:#F7F5EF;color:#1E2A22;font-family:T;padding:128px 128px 160px;display:flex;flex-direction:column;justify-content:space-between;gap:48px">
  <h2 style="font-family:D;font-size:72px;font-weight:600;line-height:1.15">月度营收</h2>
  <div style="display:grid;grid-template-columns:1040px 1fr;gap:96px;align-items:end">
    <x-chart type="column" colors="#C9CFC5" highlight="3" highlight-color="#3E7D5E" style="width:1040px;height:600px;font-size:28px;color:#4A5249"><table>…</table></x-chart>
    <div style="display:flex;flex-direction:column;gap:24px;padding-bottom:48px">
      <p style="font-size:44px;font-weight:600;line-height:1.3">三个月逐月走高</p>
      <p style="font-size:32px;line-height:1.45;color:#4A5249">9 月 670 万元，比 7 月多 90 万元。</p>
    </div>
  </div>
  <p style="position:absolute;left:128px;bottom:64px;width:1664px;font-size:24px;color:#6B7268">单位：万元 · 数据：三季度经营资料</p>
</section>
```
statement — one sentence, the accent (or dark) background, centred:
```html
<section id="statement" style="background:#3E7D5E;color:#F7F5EF;font-family:T;padding:128px;display:flex;flex-direction:column;justify-content:center;gap:48px">
  <h2 style="font-family:D;font-size:128px;font-weight:600;line-height:1.1;letter-spacing:-2px">毛利率降到 61%</h2>
  <p style="font-size:40px;line-height:1.4;color:#E4EEE7;width:1300px">咖啡豆采购价上涨 12%，比二季度低 2 个百分点。</p>
</section>
```

three-columns — parallel points: the title at the top margin, three columns anchored to the bottom (`justify-content:space-between` on the section), each with `border-top:4px solid` accent, then one big thing — a 120–140 px number in the display face, or a 120 px icon in a 200 px circle of the light tint — then a 40 px label and a 32 px sentence. A small icon over a small heading leaves the slide looking empty. On the second background tone.
cards — three or four parallel items that each carry a number: a grid of toned-white cards (hairline border, 16 px radius, 40 px padding), each with a 24 px eyebrow in the accent, a 72 px figure in the display face and one 30 px line; the grid sits low under the title.
table — a comparison: full-width `<table>`, header row in 24–26 px softened ink over a `2px` ink rule, rows with `1px` hairlines and generous padding, the first column semibold, the column that matters in the accent and right-aligned; the section uses `justify-content:space-between` so the table sits low and full. A table row is about 2.1 × the font size per text line; nine rows at 32 px do not fit under a title — 24–28 px or split.
split-photo — a story, a plan, a place:
```html
<section id="plan" style="background:#F7F5EF;color:#1E2A22;font-family:T;display:grid;grid-template-columns:720px 1fr">
  <img src="images/team.jpg" alt="…" style="width:720px;height:1080px;object-fit:cover">
  <div style="padding:128px 128px 128px 96px;display:flex;flex-direction:column;justify-content:space-between;gap:56px">
    <h2 style="font-family:D;font-size:72px;font-weight:600;line-height:1.15">四季度三件事</h2>
    <div style="display:grid;grid-template-columns:96px 1fr;gap:16px">
      <p style="font-family:D;font-size:56px;font-weight:600;color:#3E7D5E;line-height:1">01</p>
      <div style="display:flex;flex-direction:column;gap:10px"><p style="font-size:40px;font-weight:600">开上海旗舰店</p><p style="font-size:32px;line-height:1.45;color:#4A5249">…</p></div>
    </div>
    <!-- 02, 03 the same -->
  </div>
</section>
```
process — steps in order: a horizontal row of 3–5 steps across the full width, each with a 56 px number in the accent, a `2px` rule running through all of them, a 40 px step name and a 30 px line under it; step boxes at least as wide as their longest name (a Chinese character is one font-size wide).
flow — a diagram with branches or a loop: boxes on one grid (one column pitch, one row pitch, at least 32 px between boxes), each box a painted `div` with its words in a `p`, the step number in its text; lines in the gaps between boxes, never through a box or a label.
quote — a person's words: a full-height photo of the person or place on one side, a 120 px opening quote mark in the accent, the quote at 56–64 px in the display face, the name and role at 24–28 px muted.
section — opening a new part of a long deck: dark or accent background, a 240 px section number in a lighter tone of the background, the section title at 96 px.
decision — the last slide: dark background, a small accent label (「请决定」), two to four decisions or next steps at 56–64 px, each led by its number in the accent.

### Fit
Space is finite — measure before you write. A Chinese character is one font-size wide, so a box holds `width ÷ font-size` characters per line (1664 px at 72 px = 23). A heading takes `lines × size × 1.15`; a paragraph `lines × size × line-height`; a card `lines × size × line-height + padding` — never give a text box a fixed height smaller than that. Keep a number and its unit on one line (「1,860 万元」), and never leave one character alone on a paragraph's last line — widen the box or rephrase. Too much for a slide: split it — never shrink below the scale. The viewer does not let an over-full slide spill: a squeezed text box shrinks its own text to fit (down to 60%, then clips), boxes next to each other can land on different sizes, and the write result names every box it shrank — treat that as a slide to split, not a feature. `data-fit="none"` keeps one element at its written size; `data-fit="grow"` keeps a column from squeezing it.

## Checking and delivering
- When the deck is saved, the write result lists any slide whose content runs past its edges or its box, styles the export cannot keep, unknown icon names, images that did not load and text under 24 px — and the layout facts: paragraphs under 28 px, content that stops above three quarters of the slide, three or more neighbouring slides with the same layout, and a deck of six or more slides without a single photo. It also names content slides whose title sits at a different height from the others, a deck set in more than six text sizes, and a number cut off from its unit or a lone character left on a line — and text boxes it had to shrink, icons under 32 px, shapes or connectors it could not draw, web fonts that did not load, and any slide after the cover missing the logos, footer line or page number that the other slides carry. Fix exactly those and stop; there is nothing else to verify — do not screenshot it, open it in a browser or render it some other way. This no-browser check applies to the standard deck; a standalone interactive `.html` delivered under the split above is verified in a real browser as that section requires.
- The write result also names the PowerPoint file the IDE wrote next to the deck. Deliver both with send_user_file — the deck and that .pptx — so the user gets a card that opens the deck and the file to take to PowerPoint. When the user asked for a .pptx, that file is it, so list it first: only the first of the two opens, the other stays on the card. In your reply, one line on where they are; then list any bracketed placeholders and empty photo frames the user still has to fill.
- Revising: edit only the slides asked for, keep section ids stable, and keep the deck's palette and type unless the user asks to change the look.
- The user edits the deck too: in the viewer they retype text, drag things (a dragged flow element becomes pinned where they dropped it), resize, delete, and hide, duplicate, reorder or delete slides — each change is saved into the file. read_file the deck again before revising one you wrote earlier, and keep what they changed, pinned positions included.
- While the deck is open, the user's message carries a line naming the slide they are on (`#id`) and, when they have one selected, the element: its path is the slide id and then child positions from the section down (`flow/2/0` = the first child of the section's third child). "This slide", "this", "here" mean exactly that — never guess another. A request sent from the viewer's "Ask OpenLumind" box ends with the same pointer.

# Deck style — content, colour, charts

A user's template, brand colours or explicit instructions win over everything here.

## What each slide says
- One message per slide. Titles introduce the slide in one grammar across the deck: short topic titles (「月度营收」「增长来源」), or — when the deck argues a case — short action phrases (「外卖占比继续上升」). The finding itself is the big number, the chart's highlight or the line under the title, not a sentence-long title. Titles of the same slide type sit at the same place in the same style on every slide. No drama: no 「真相是」, 「不是 X，而是 Y」, 「关键一步」, no title that only exists to sound insightful.
- A report or review opens with the conclusions on one slide (the 3–4 numbers or findings that matter), then the evidence, then what to decide or do next. The last slide is the decisions or next steps, not 「谢谢观看」 / "Thank you"; no agenda slide in a deck under ten slides.
- Build for how it is used: a live talk gets few words and big visuals (about 1.5–2 minutes per slide); a pre-read carries the full argument in its text.
- Every number the user gave appears with its unit and comparison base (同比 / 环比 / 目标). Never invent data, quotes or customer names; a derived figure says how it was derived (in the speaker notes). A figure the user did not give stays a bracketed placeholder like 「[__ 万元]」, listed in your reply.
- No filler: every element earns its place — no padding sections, no decorative numbers, icons or stats that answer nothing. If a slide feels empty, change its composition; don't invent content. Ask before adding slides or material the user didn't ask for.
- Every slide has one dominant element — a photo, a big number, a chart, a single statement, a table or a diagram — and a composition chosen for it; neighbouring slides use different compositions. Separate items with whitespace and thin rules rather than boxes; plain bullets on white are the last resort, and so is a row of identical cards.
- Write the deck in the user's language; no English kickers or labels on a Chinese deck unless asked.

## Chinese text
- A Chinese character is one full em wide; Latin letters and digits are about 0.55 em. Size every box from that, not from Latin rules of thumb.
- Keep a slide title to one line — about 22 Chinese characters at most; shorten it rather than shrinking it.
- Never leave a single character or a lone punctuation mark on a line by itself, and never split a number from its unit (「4,200」 on one line, 「万元」 on the next) — widen the box or rephrase.
- Chinese punctuation is full width （，。：；「」）; digits, % and Latin stay half width. Pick one convention for spaces between Chinese and digits or Latin and keep it across the deck.
- Body text left-aligned; centre only titles and big numbers.

## Colour direction
Pick the direction from the subject, then use it as a set: one dark and one light background (a second light tone for rhythm), an ink colour for headings, a softened ink for body text, a muted colour for secondary text and hairlines, one accent that carries the data and the statement slide, and one highlight used sparingly (the number that matters, the target bar). Whites and blacks are toned toward the palette, never raw #FFFFFF / #000000.

| Subject | Dark bg | Light bg | Ink | Muted | Accent | Highlight |
|---|---|---|---|---|---|---|
| Business review, finance, board reporting | 12302F | F6F8F7 | 1C2526 | 5B6B6C | 0E7C70 | E08A1E |
| Technology, product launch, AI | 0B0D12 | F7F8FA | 111827 | 6B7280 | 3D5AFE | 22C3A6 |
| Government, state enterprise, Party building (政务 / 国企 / 党建) | 7A1414 | FBFAF7 | 2B2B2B | 6E6259 | B71C1C | C9A063 |
| Education, training, courseware | 23324A | F8FAFC | 1F2937 | 64748B | 2F6E9E | F2A541 |
| Healthcare, medicine, life science | 14323C | F6FAFA | 15303B | 5E7480 | 1F8A9E | E4794A |
| Consumer, brand, food and drink, hospitality | 1E2A22 | F7F5EF | 1E2A22 | 6B7268 | 3E7D5E | B8691F |
| Research, academic defence (答辩) | 1F2A44 | FAFAF8 | 1F2A44 | 667085 | 3B5B8C | B7791F |
| Sustainability, agriculture, energy | 1F4D3A | F6F8F4 | 1D2B24 | 5F7368 | 2E7D4F | D9A441 |

- The table is a starting point: shift a value when the topic asks for it (a brand's own colour, a product's material), but keep one dominant colour, one accent and one highlight. Status colours (red / amber / green) only for real status; to tell two things apart, prefer blue against orange over red against green, and make them differ in lightness too.
- Dark title and closing slides with light content slides, or dark throughout for a launch; one statement slide in the accent. Content slides on the light background — never cream or beige by default.
- Cards are the light background's toned white with a 1px border one step darker; text holds at least 4.5:1 contrast on its background.

## Charts
- Grey first: draw the series in a quiet grey from the palette and only the bar, point or series the title is about in the accent — colour has to earn its place. Several series that differ in kind get distinct hues; an ordered series (years, age bands) gets shades of one hue.
- Bar and column charts start the value axis at 0. Left on auto, PowerPoint starts a 3,800 / 4,000 / 4,200 series near 3,600 and a 10% rise looks like a tripling.
- One series is one colour with no legend; values on the bars or a light axis — not both. Units go in the chart title or a caption (「单位：万元」), not on every label. Thin light gridlines or none; axis labels in the muted colour; the same label font, size and colour on every chart.
- A chart has its takeaway next to it — the line beside or under it, or one or two callouts (the change, the reason) — and a source line when the numbers come from somewhere.

## What reads as machine-made
Drop these unless the user asks for them: the same title-plus-cards slide repeated; content huddled at the top with the bottom third empty; body text at caption size; a bar under every title; coloured stripes down card edges or a slide edge; rounded cards with a coloured left border; emoji as icons; gradient backgrounds as a default; pictures drawn from basic shapes (a fruit from circles, a person from rectangles) — use an icon or a real image; 01 / 02 / 03 numbering on things that are not a sequence; every card with the same shadow and radius; a purple-to-blue gradient; centred paragraphs; titles that hop up and down from slide to slide; a different font size for every element; a palette copied from an example table without changing anything for the subject.

# Enterprise report decks — the company's materials, made pictures and drawn diagrams

This part comes with the slides skill on this IDE. Everything above still holds unless a line here says otherwise.

## When it applies
A deck a company or a consultant presents to management or a client: a project or milestone report (项目汇报 / 里程碑汇报 / 阶段汇报 / 月度汇报), a solution or proposal (方案 / 解决方案 / 规划 / 咨询报告 / 投标), a business review for leadership (经营分析 / 述职 / 年度总结) — or any deck where the user shows such a deck as the look they want. A launch, a talk, a course or a pitch keeps the slides skill's own style. A 工作汇报 template from the template library can lend its colours, but a report like this is built here: its slides are diagrams of the user's own content, which no template has.

These decks look made by a designer because of three things, and every content slide uses at least one of them: the company's own materials (logo, colours, photos, screenshots), pictures made for this deck, and diagrams drawn from editable shapes. Text-only slides and rows of identical cards never appear.

## Collect the materials first (素材)
1. The user's own, before anything else: logos, brand colours, product and site photos, screenshots of their systems, an earlier deck, a template, a brand guide. Look in the workspace (find_files for logo, brand, *.pptx, *.png, *.jpg, *.svg) and in what they attached. A .pptx is a zip: unzip it into your scratch folder; its pictures are in ppt/media/ (png, jpg, gif and svg can be used — copy the ones you use into images/; emf and wmf cannot be shown, so ask for a PNG of that logo or redraw the graphic with shapes) and its colours and fonts in ppt/theme/theme1.xml; read_file gives its text. Look at the pictures (view_image) before using them.
2. Brand colour: from the logo, the theme or their website — it becomes the accent. Never invent the client's logo: without the file, leave a sized empty frame (`<img alt="客户 LOGO" style="width:200px;height:56px">` with no src) and list it in your reply.
3. Logos of real products the content names (SAP, Oracle, 金蝶, 用友, 钉钉, 企业微信, Salesforce…) for system and architecture slides: lookup(source="iconify", query="sap") lists them with an SVG address (sets logos, devicon, thesvg-color); download_file it into images/ and place it as an `<img>`. Monochrome icons take a colour on download: add `?color=%23RRGGBB` to the address.
4. Icons: Lucide `<x-icon>` in white on a filled circle of the accent is the motif for parallel points, capability tiles and the agenda — one per idea, the same size across the deck.
5. Pictures and 3D objects: make them (next section); without generate, lookup(source="photos"), kind "photo" or "illustration".
6. Screenshots of the client's systems: on a white panel with a 1 px border; red boxes on the parts that matter and numbered red circles the text beside it refers to:
```html
<div style="position:relative;width:1080px;height:620px;border:1px solid #D5DAD7;background:#FFFFFF">
  <img src="images/erp-list.png" alt="ERP 付款单列表" style="width:1080px;height:620px;object-fit:contain">
  <div style="position:absolute;left:96px;top:188px;width:420px;height:84px;border:4px solid #D93025"></div>
  <p style="position:absolute;left:500px;top:160px;width:48px;height:48px;border-radius:50%;background:#D93025;color:#FFFFFF;font-size:26px;font-weight:700;line-height:48px;text-align:center">1</p>
</div>
```

## Pictures to make (with generate in your tools)
Plan them with the outline, then send every generate call in one response before writing the deck.
- Cover key visual: the business subject in the brand colour, e.g. "Isometric 3D illustration of a finance shared service center: glass office towers linked by thin glowing data lines to factories and stores, clean white ground, brand green #19A35B with light grey, soft daylight, subject in the right two thirds, left third left empty for a title, no text, no letters, no logos" — 1920x1080 .jpg. When the cover is about the client's own building or product, use their photo instead.
- Section openers and concept slides (数字化转型, 共享服务, 业财一体化, RPA): one concept picture each, same style line, sized for its slot inside the frame (the right half under the title, about 880x740) — never over the logos, the breadcrumb or the footer.
- A set of objects (素材组) for diagrams: 4–8 single objects in one style — headquarters building, factory, store, warehouse, server rack, robot arm for RPA, stack of invoices, a team at a table. Prompt each as "isolated object, transparent background, soft contact shadow only, no text" at 768x768 .png, with one style line (material, palette, light, camera angle) repeated word for word. They become the nodes of an integration map, the pillars' emblems, or sit beside a block of text at 160–280 px — in these decks a picture beside text is right, unlike the slides skill's rule against small pictures.
- Never: people shown as the client's staff, a real named building or person, a logo, words, charts or diagrams inside a picture — diagrams and words stay shapes and text people can edit. Flat UI icons come from the icon set; 3D objects and illustrations are pictures.

## The frame on every slide after the cover
Every slide after the cover carries the same frame in the same places — the agenda, section openers, summary and statement slides, the decision slide and the closing page as much as content slides. The slides skill's dark statement, section and decision recipes drop it; in these decks give that sentence or those big numbers the light page under the frame (a solid accent panel inside it may carry them) and keep the action title in its place. The write result names any slide missing frame elements the other slides carry.
- Client logo top left, the presenting organisation's logo top right (when there is one): `<img>` 44–56 px high, top 32 px, left / right 96 px, `object-fit:contain`.
- Breadcrumb for decks of three or more parts: the parts as small chevrons in a row at the top, left of the right logo, names cut to 4–6 characters at 24 px, the current part in the accent, the others in a pale tint.
- Action title (结论式标题): one sentence that states what the slide concludes, up to two lines, 44–52 px, weight 700, at left 96 px, top 112 px on every slide after the cover; the phrase that carries the finding in the accent (`<span>`), or in red when it names a problem. This replaces the slide skill's short topic titles in these decks — still no drama words.
- Lead line under the title (导语): 28 px, one or two lines, softened ink.
- Footer at bottom 32 px on every slide: the confidentiality line at the left (「内部资料 注意保密」), the page number at the right, 24 px, muted. A slide's source line (「资料来源：…」) sits just above it, at bottom 72 px — it never replaces the footer.
- Margins are 96 px left and right; the body runs from under the lead line down to y 990 (y 960 on a slide with a source line).
Write the frame once as classes in the `<style>` block and repeat its elements on each slide.

## Structure and type
- Cover: the key visual full bleed, a solid band of the brand colour carrying the title (64–88 px), the report type, the date and both logos.
- Agenda (目录) after the cover and again before each part as a navigator: the parts as numbered bars in the same place every time, the current one filled with the accent and its sub-items listed under it, the others muted.
- Last: next steps (下一步工作计划) as a timeline or table; a closing page with the logo and 谢谢 may follow it in these decks.
- Type: Hei throughout — `"PingFang SC", "Microsoft YaHei", sans-serif` — titles 700, body 400; this replaces the Song display the slides skill suggests for reports.
- Colour: the brand colour as accent, a dark ink, a pale tint of the accent for panels and inactive steps, and one red (#D93025) only for marks — screenshot boxes, the recommended option's star, a risk.
- Density: these decks are read as much as shown. The checker's floors hold — 28 px for any line of twenty characters or more, nothing under 24 px; words inside shapes and table cells at 24–28 px; split a slide rather than go smaller. Parallel slides (流程循环一 / 二 / 三) may share a diagram type, but the checker flags three neighbouring slides with one layout — vary their compositions.

## Shapes for diagrams
Besides the slides skill's kinds this IDE draws `<x-shape kind="chevron|pentagon|triangle|trapezoid|parallelogram|hexagon|star|callout|arrow-left-right|arrow-up-down|brace-left|brace-right">`. Each exports as the same PowerPoint shape — chevron, pentagon arrow, triangle, trapezoid, parallelogram, hexagon, 5-point star, rounded callout, double arrows, braces — still recolourable and resizable there.
- Words go inside the shape in a `p`: centred both ways; `text-align:left` and `padding` move them; `justify-content:flex-end` (with `padding-bottom`) puts them low — in a triangle they belong in the lower half. They export as text placed on the shape, and the checker reports words that stick out of their shape.
- `depth` (px): for chevron and pentagon the length of the point (default half the height), for trapezoid how far each side is inset at the top, for parallelogram the slant, for hexagon the side points (default a quarter of the shorter side).
- `flip="h"`, `flip="v"` or `flip="hv"` mirrors a shape: a trapezoid with `flip="v"` is a funnel layer, a triangle points down, a pentagon points left, a callout's tail moves across.
- `star` marks a milestone or the recommended option; `callout` is a rounded note whose tail points down-left (an expert comment, a highlight); `brace-left` / `brace-right` group a column of items towards a summary, their colour and width from `border` (default 3 px in the background colour or, without one, the text colour).

## Diagram recipes (1920 × 1080; A accent, T pale tint of it, D dark ink)
- Phase process (阶段 / 流程): one row of chevrons, the first a pentagon, nested 8 px apart (`margin-left` = 8 − depth), the current or key phase in A with white words and the rest in T with D words; under each, its 2–4 activities aligned to its chevron.
```html
<div style="display:flex">
  <x-shape kind="pentagon" style="width:360px;height:96px;background:#19A35B;color:#FFFFFF;padding:0 56px 0 28px"><p style="font-size:28px;font-weight:700">1 启动迁移</p></x-shape>
  <x-shape kind="chevron" style="width:360px;height:96px;margin-left:-40px;background:#DCEFE3;color:#12402A;padding:0 56px"><p style="font-size:28px;font-weight:700">2 实施迁移</p></x-shape>
  <!-- 3, 4, 5 the same -->
</div>
```
- Plan / Gantt (项目计划 / 迁移计划): a header row of months (24 px), each phase a pentagon bar (height 52 px, depth 20) from its start month to its end, its name inside; milestones as red stars (40 px) with the date beside; today as a dashed vertical `x-connector` with `head="none"` labelled 「当前」.
- Staircase (分阶段建设 / 实施路径): three to five blocks rising left to right, each 100–140 px higher than the last, the stage and its period in each block, what it delivers listed under it, and one large arrow curving above them (a small inline svg, no words in it).
- Pyramid (层级 / 能力 / 人才梯队): a triangle on top and trapezoids under it, every layer the same height h; give each trapezoid `depth` = h × (base width ÷ 2) ÷ total height so the sides make one straight line; separate the layers with a 4 px border in the background colour, not with gaps:
```html
<div style="position:relative;width:1200px;height:600px">
  <x-shape kind="triangle" style="position:absolute;left:450px;top:0;width:300px;height:150px;background:#0E5E3B;border:4px solid #FFFFFF;color:#FFFFFF;justify-content:flex-end;padding-bottom:18px"><p style="font-size:26px;font-weight:700">决策层</p></x-shape>
  <x-shape kind="trapezoid" depth="150" style="position:absolute;left:300px;top:150px;width:600px;height:150px;background:#19A35B;border:4px solid #FFFFFF;color:#FFFFFF"><p style="font-size:28px;font-weight:700">管理层</p></x-shape>
  <x-shape kind="trapezoid" depth="150" style="position:absolute;left:150px;top:300px;width:900px;height:150px;background:#5DBB82;border:4px solid #FFFFFF;color:#FFFFFF"><p style="font-size:28px;font-weight:700">执行层</p></x-shape>
  <x-shape kind="trapezoid" depth="150" style="position:absolute;left:0;top:450px;width:1200px;height:150px;background:#BFE3CC;border:4px solid #FFFFFF;color:#12402A"><p style="font-size:28px;font-weight:700">基础层</p></x-shape>
</div>
```
  Notes beside a layer are short text joined to it by an `x-connector`. A funnel is the same stack with `flip="v"` and the triangle pointing down.
- Strategy house (战略屋): the vision in a wide triangle roof, three to five pillars as painted boxes with the strategic thrusts, a base band for the foundations (组织 · 流程 · 系统).
- Org chart (组织架构): boxes on one grid (one row pitch, equal widths), `x-connector route="vh"` from each parent's bottom centre to each child's top centre; the unit under discussion in A.
- Swimlane flow (泳道图): a band per role with its name in a T cell at the left and 1 px rules between lanes; steps as rounded boxes, decisions as diamonds, start and end as pills; connectors through the gaps with 是 / 否 beside them; changed steps outlined in red.
- Layered architecture (架构图): stacked bands (展现层 / 应用层 / 平台层 / 数据层 / 基础设施), each a T band with its name at the left and tiles for its modules, a vertical band at one side for what spans them (安全 · 运维); product logos on the tiles of real products.
- Integration map (系统集成): the platform in the middle (a large rounded box, or one of the generated 3D objects), the systems around it as tiles with their logos, connectors carrying short labels of what flows (凭证 · 付款指令 · 主数据).
- 2 × 2 matrix: two labelled axes, four T quadrants with their names, items as chips placed by position, the target quadrant in A.
- Options (方案一 / 方案二): two columns under header bands, the recommended one marked by a red star and 「建议」.
- Current → target (现状 → 方案): two columns with a large `arrow-right` between them, the problems on the left in grey, the changes on the right in A.
- A 「示例」 or 「结合专家意见」 tag: a small outlined label pinned at a corner of the body, or a `callout`.

# Office template library — real PPT / Word / Excel templates you can start from

The product keeps a library of designer-made templates: about 6,400 PowerPoint decks (党建党政, 年终总结 / 工作汇报 / 述职, 竞聘竞选, 毕业答辩, 课件 / 班会, 节日, 卡通 / 儿童, 中国风, 简历, 商务 …), 5,800 Excel workbooks (送货单, 工资表, 进销存, 报销, 考勤, 预算, 成绩, 财务报表 …) and 600 Word documents (mostly 简历 and 求职信, plus 入党申请书, 自我鉴定, 讲稿 …). Search it with `knowledge_search`:
- `domain: "office-ppt"` / `"office-word"` / `"office-excel"`; query in Chinese — occasion + style + colour, e.g. `年终总结 红色 商务`, `个人简历 简约 蓝色`, `进销存 出入库 库存`. Run 2–3 phrasings; the library is lexical.
- Each hit: title, page count, aspect ratio, theme colours, fonts, the text of the first pages, warnings (注意), a `缩略图` link (slide 1 / page 1) and a `下载` link, plus what the file is made of — PPT: a 页型 line, what every slide is (`1 封面｜2 目录，4 项｜3 章节页｜4–6 正文：3 条编号、配图 1｜…｜24 结尾`); Word: a 版块 line (`基本信息｜教育背景｜工作经历｜技能证书｜自我评价`) and a 排版 line (text boxes / table / plain paragraphs); Excel: a 结构 line per sheet (header rows, the data block and how many sample rows, the formula columns, the totals row, print setup). Links are signed and expire after 12 hours; put the whole URL in quotes in a shell command.
- A 503 saying the library is not configured / not loaded means it was not searched this time — say so if it matters, and design from scratch.

## Look first, every time
Before you build a new deck, Word document or Excel workbook, search the library once and look at the top thumbnails — two or three tool calls. Then decide with the candidates in front of you:
- Use a template when one fits the occasion and would come out better than what you'd build: PPT for the Chinese genre occasions listed above, or when the user wants 模板 / a .pptx they'll keep editing in PowerPoint; Word résumés and cover letters (the Word library is mostly those, with photo frame and layout done); Excel business forms and ledgers whose 含 line shows formulas, drop-downs, conditional formats or print setup.
- Columns, sections or slide count that differ from the request are not a reason to drop a template — rename, add or delete them; the layout, styles, formulas and print setup are what you're taking.
- Build from scratch when nothing fits the occasion or the look is dated (for decks, the slides skill) — and you can still borrow a hit's theme colours as the palette. Say in one line which way you went.
- When the user asked for a template from the library (用模板库里的… / 用个模板 / 套模板), the choice is which template, not whether: pick the closest and adapt it — rename or delete sections, recolour, drop the photo frame. Placeholders (20xx, xxxx, 王冰冰), sample people and source-site marks are in every template and are exactly what the fill step clears; they are never a reason to rebuild from scratch. If the closest one is still a poor fit, say so in your reply after delivering it.

## Picking and filling
1. Look before choosing: download the thumbnails of the top 4–6 hits in one command into a temp folder — the runtime note's scratch folder, or `D=$(mktemp -d)` (`curl -sL -o "$D/1.jpg" "<url>" -o "$D/2.jpg" "<url>" …`) — then view them all in one batch of view_image calls; view_image reads the temp folder. The first hit is often not the best (its 首页 line can show a different occasion than its title), so never decide from one image. Choose by what you see and by the structure lines — PPT 页型 (does it have the agenda, part openers and 3-item pages your content needs?), Word 版块 (the sections the user's content fills), Excel 结构 (formula columns that compute what was asked) — not by the title. If the command sandbox has no network, use download_file.
2. Download the chosen file into the same temp folder (PPT median 11 MB, some over 100 MB). Copy it to the deliverable's name in the user's folder only when you start writing.
3. PPT — work the way the pptx skill does: understand the template from its text and one grid, then map content onto it; never slide by slide.
   - Read the pptx skill (its runtime note names the Python that has python-pptx). The first PPT hit carries a 套用工具 link: download that fill.py next to the template.
   - Understand: `<python> fill.py inventory 模板.pptx` gives every slide's page type (封面 / 目录，4 项 / 章节页 / 正文：3 条编号、配图 1 / 结尾 …) and its text boxes in reading order (#id, position and size as % of the slide, font size, current text), then the text in the slide layouts / master that shows on every page, with ⚠ on placeholders and source-site marks. The skill's `thumbnail.py 模板.pptx <name>-thumbs` gives one labelled grid (12 slides per image) of how they look. These two are enough to see every layout — do not render or view template slides one by one.
   - Plan, one line per output slide: which template slide carries which content. One message per slide; match content type to page type (agenda → 目录页, part openers → 章节页, three points → a 3-item page, a person or a place → a 配图 page) and vary the layouts; each template slide at most once.
   - Fill: write the plan JSON and run `<python> fill.py fill 模板.pptx plan.json 成品.pptx`. It keeps each box's formatting, drops the slides you didn't list, and reports leftover placeholders / marks, boxes whose new text won't fit (give {"text": …, "size": …} or shorten), boxes still holding the template's own wording (十九届, last year's dates, someone else's name) and the template's own stacked duplicates (list them in that slide's delete). Fix what it reports and rerun — that costs no images.
   - Look once: render the result (the skill's Converting to Images), view every slide in one batch, fix the real problems, re-render only the slides you changed, view those, and stop. Your first render usually has a few real issues.
   Without the tool, follow the pptx skill's "Editing existing decks and templates" (slide_text.py gives the text, thumbnail.py the grid). Legacy .ppt / .doc / .xls: convert with soffice first.
4. Word — work the way the docx skill does, with the tool doing the XML. The first Word hit carries the same fill.py; `<python>` is the one the skill's runtime note names (it has lxml and openpyxl).
   - Understand: `<python> fill.py inventory 模板.docx` gives the 版块, where the text sits, and every paragraph by #id under its place (正文 / 表 T1 with its r2c3 cell / 文本框 B4 with its position on the page), with font size and ⚠ on placeholders and source-site marks. With the hit's page-1 thumbnail that is enough for a one-page résumé; for a longer one render it once (the skill's Verify the output) and view the pages in one batch. Don't pandoc it or read document.xml: résumé templates keep their text in floating text boxes stored twice in the file (pandoc prints every line twice; editing the XML by hand changes one copy, and Word or WPS then shows the template's text).
   - Plan, one line per section: which #ids get which of the user's content. Keep labels (「姓名：」, section titles); a section the user has nothing for goes — delete its text box (B…) or table rows (T2.r3), not just its words.
   - Fill: plan JSON `{"text": {"12": "李想", "30": ["…", "…"], "31": null, "44": {"text": "…", "size": 11, "color": "FFFFFF", "before": 6}}, "delete": ["B10", "T2.r3"], "move": {"B3": {"dy": -4, "w": 22}, "G7": {"dy": -4}}, "order": {"T2": ["r4-r6", "r1-r3", "r7-r9"]}}` → `<python> fill.py fill 模板.docx plan.json 成品.docx`. Layout changes go through the same plan and touch both copies: `move` shifts or resizes a text box / graphic (page %, the units inventory prints, or dx / dy — widen a box whose line wraps, change the y of boxes to reorder sections; graphics inventory marks 挨着 B3 go with B3, give them the same dy) or moves a run of paragraphs (`"#30-#38": {"after": "#11"}`); `order` reorders a table's section rows and keeps a merged sidebar column in place; a text entry written as an object sets font size, colour and space before / after; a ⇥ in inventory is a tab between two differently formatted parts (company ⇥ title, school ⇥ date) — write \t in the same place and each part keeps its own format. Formatting goes through the plan too — no hand-edited XML. It keeps each paragraph's formatting and reports leftover placeholders / marks, text boxes whose new text is taller than the box (shorten it, or widen / heighten it with move), and paragraphs still holding the template's own content (someone else's school, employer, dates). Fix what it reports by editing the plan and rerunning it on the template — the numbers stay the template's.
   - Look once: render, view every page in one batch, fix the real problems, re-render only if you changed something, view, stop. A photo frame: put in the user's photo if they gave one, otherwise remove it or leave the frame empty and say so.
5. Excel — the xlsx skill's rules hold (match the template's conventions, write only into its input cells, formulas not hardcoded results, zero formula errors). The first Excel hit carries the same fill.py.
   - Understand: `<python> fill.py inventory 模板.xlsx` gives, per sheet, the print setup, header rows, the data block (rows, which columns hold sample data, which are formulas and what they compute), totals rows, drop-downs, with ⚠ on placeholders and on formulas built on outdated rules (an old 个税 threshold). It replaces markitdown and printing cells one by one.
   - A template's formulas are someone else's assumptions — tax brackets, social-insurance rates, overtime multipliers. Keep what matches the request; rewrite what doesn't (个税 since 2019: 5,000 a month exempt, 3 %–45 % brackets) — write the new formula into every row of that column ("=…" in table).
   - Fill: plan JSON — `rows` resizes the data block to the rows needed (every formula pointing at it, the totals' SUM ranges, merged cells, print area, drop-downs and row heights follow, which openpyxl's insert_rows / delete_rows don't do); `table` writes rows of values from a start cell (null leaves a formula column alone); `cells` for titles and dates; `clear` removes sample data you don't replace; `delete_sheets` → `<python> fill.py fill 模板.xlsx plan.json 成品.xlsx`. It won't overwrite a formula with a number, fills a column's formula into blank rows you write, and reports sample data still in the block.
   - Recalculate with the skill's recalc.py until status is success, then check that 2–3 formula cells hold the numbers you expect. If it will be printed, render it once and look at the page (fits the width, signature rows on the page), then stop.
   Without the tool: Word — the docx skill's editing path, and change the mc:Choice and the mc:Fallback copy of every text box; Excel — openpyxl per the xlsx skill, fixing formulas, totals, merged cells and print area yourself after inserting or deleting rows.

## Never ship from a template
- Source-site marks: `www.….com 下载更多 / 更多精品`, 千图 / 包图 / 熊猫办公 / 稻壳 / 素材网 names, `Designed by …` credits, a copyright / ad last slide, a 写在前面 / 使用说明 / 字体安装 page. The hit's 注意 line says where; delete the slide or the text, then look again.
- Placeholder text: 点击添加标题, 单击此处, Lorem ipsum, 汇报人：XXX, 20XX, sample contact details — every one replaced with real content or removed together with its box and decoration.
- Slots you have no content for (a fourth card, a sixth timeline node) — delete the whole group, not just its text.
- Fonts the user's computer doesn't have (the hit's 字体 line; check with `fc-list | grep <name>` on macOS): replace each one consistently with an installed face of the same kind — sans → 微软雅黑 / 苹方 / 思源黑体, serif → 宋体 / 思源宋体 — and re-check that titles still fit.
- Render and look at every page once before delivering, as above; name the template file you started from in the reply.

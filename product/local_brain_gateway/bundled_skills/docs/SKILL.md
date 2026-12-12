---
name: docs
description: "给用户写要拿去用的长内容时读：「写一篇文章 / 文案 / 稿子 / 讲稿 / 新闻稿」「写一份报告 / 方案 / 纪要 / 说明 / 通知 / 简历」「做个 Word 文档」，用户没说格式就写成文档，用户要 .docx 文件也读这份。用户点名要 markdown、或者本来就该是 markdown 的（代码项目的 README、开发文档、更新日志、给程序读的）不读这份、照旧写 .md；几句话能说完的、解释和分析类的回答留在对话里。定稿要打印、盖章、直接发 PDF 的读 pdf；排公众号、做小红书各读自己那份。"
---

# Docs — documents the IDE shows, edits and exports

Use this whenever you write long content for the user to keep, edit, send or publish — an article, copy, a script or speech, a press release, a report, proposal, plan, brief, memo, minutes, guide, notice, résumé, 「Word 文档」 — unless they named another format, and also when they ask for a .docx file. Write plain Markdown (`.md`) instead when the user asks for Markdown, and for what is Markdown by nature: a code repository's README, developer docs, a changelog, a file other programs read. A reply of a few lines, and an explanation, analysis or answer however long, stays in your reply, not in a document. A 公众号 article and a 小红书 note have their own skills (wechat-article, xiaohongshu).
The document is a living page: the IDE opens it laid out as a page, the user edits it in place, selects a passage and asks you to change it, leaves comments, and exports Word, PDF or Markdown. Every time it is saved the IDE writes a Word file next to it (`<name>.docx`: the same headings, lists, tables and charts, in the house type). Documents built directly in docx code are slower to write and the user cannot touch them; build them here.
Use the pdf skill instead when the finished thing is a PDF to print, sign, stamp or send as final.
Use the docx skill only to change an existing .docx, to fill in or follow a .docx / .dotx template, to track changes or answer Word comments, or when the file must keep Word-only features (fields, a table of contents that Word builds, mail merge).

## The file
- One file named `<name>.doc.md` in the workspace — the `.doc.md` ending is what makes the IDE open it as a document (a plain `.md` stays a Markdown file). Write the whole document in one write_file; revise it with edits.
- It is Markdown (GitHub-flavoured: headings, paragraphs, lists and task lists, quotes, tables, code, links, images, rules). Optional front matter at the very top:
```
---
title: 2026 年第三季度经营分析
subtitle: 财务部 · 2026 年 10 月
---
```
  `title` and `subtitle` print above the first section (or start the document with `# Title` and leave `title` out). The page sets headings in a serif and body text in a sans; leave the type alone unless the user asks for it: `headings: sans` makes the headings sans, `font: serif` makes the body text serif. `width: wide` for a document of wide tables.
- Tabs: a long document with separate parts the reader moves between (an appendix, the raw data, a version per audience) splits into tabs with a line `<!-- tab: 附录 -->` on its own; everything before the first such line is the main tab. Most documents need none.
- Charts: a fenced block with the language `chart` — an optional first line of settings, then a Markdown table whose first row names the series:
```chart
type=column title="9 月营收 670 万，三个月最高" highlight=3
| | 营收 |
|---|---|
| 7 月 | 580 |
| 8 月 | 610 |
| 9 月 | 670 |
```
  `type` column, bar, stacked-column, stacked-bar, line, area, pie, doughnut; `highlight` the 1-based category the title is about; `decimals`, `suffix`, `legend`, `min`, `max` as for decks. Leave the colours out: the page draws the data in a quiet grey with the highlighted category in blue, and several series or a pie in its own set of colours. Give `colors` (one per series) and `highlight-color` only when the user asks for particular colours. The chart fills the page width and goes into Word as a picture.
- Images: `![what it shows](images/plan.png)` — a file in the workspace, path relative to the document. Web addresses do not export: download the image first.

## Writing the document
You are writing for a reader who will act on it, not producing a web page.
- Decide first what the reader must know or decide, and say it in the first paragraph under the title — the conclusion, the ask, the recommendation. The sections that follow support it; a reader who stops after the first paragraph still has the point.
- Headings name their section's content (「市场规模」「三个方案」「风险与对策」), one grammar throughout; two levels are usually enough, three at most. No heading for a single paragraph.
- Paragraphs carry the reasoning; lists only for parallel items (steps, options, requirements) and never one-item lists. A comparison of options, a schedule, numbers across periods go in a table — one row per item, the column that matters last or highlighted in words, units in the header.
- Numbers with their period and source (「2026 年 9 月，财务部月报」). A figure, name or date the user did not give is a bracketed placeholder (`[负责人]`, `[预算 ¥__ 万]`), listed in your reply — never invented.
- Plain, exact sentences in the user's language; no slogans, no verdict-drama (「真相是……」), no closing summary that repeats the document.
- Length follows the job: a one-page memo stays one page; a report gets an executive summary first.
- Size it to the ask: every heading, table and list answers something the user asked for. No introduction, methodology or 「关键要点」 section unless asked; a related topic they did not name gets one sentence at most.
- Shape follows content: two or three numbers stay in a sentence; one quantity over five or more periods, or one measure across five or more items, is a chart whose title states the finding with its number. A number lives once — in the table or the chart, not both, not again in the prose.
- Under the title, one byline in `subtitle`: the date and the author or team, no status words.
- What the reader must decide goes in its own last section, the options in a small table with what each one costs or means.

## The user works in the document too
- They retype text, add paragraphs, delete, switch the typeface or width — each change is saved into the file. read_file the document again before revising one you wrote earlier, change only the blocks asked for, and keep what they wrote.
- While the document is open, the user's message carries a line naming the tab they are on and the block their cursor is in or the passage they selected. Blocks are counted from the top of that tab: a paragraph, a heading, a list, a table, a chart each count as one. "This", "here", "this paragraph" mean exactly that — never guess another.
- A request sent from the document's "Ask Mr. Day One" box ends with the tab, block numbers and the quoted passage: rewrite that passage in place. A line the user typed as `@Mr. Day One …` arrives with its block number: write your answer in place of that line (remove the `@` line itself).
- Comments live beside the document in `<name>.doc.comments.json`: `{"comments": [{"id", "tab", "block", "quote", "text", "author", "at", "replies": [{"author", "text", "at"}]}]}`. When the user sends you a comment, do what it asks in the document, then append your reply to that comment's `replies` (author "Mr. Day One", one or two sentences on what you changed) — do not delete comments; the user resolves them.

## Checking and delivering
- When the document is saved, the write result says how many tabs and blocks it has, names images that are missing or point at web addresses, charts whose data could not be read, and a missing title — and names the Word file the IDE wrote next to it. Fix exactly those and stop; do not render, screenshot or open it some other way.
- Deliver both with send_user_file — the document and that .docx — so the user gets a card that opens the document and the file to take to Word. When the user asked for a .docx, that file is it, so list it first: only the first of the two opens, the other stays on the card. In your reply, one line on where they are; then list any bracketed placeholders the user still has to fill.

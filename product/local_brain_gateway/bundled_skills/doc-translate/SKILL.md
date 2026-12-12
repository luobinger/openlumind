---
name: doc-translate
description: "把一整份 Word / PPT / Excel / PDF 翻成另一种语言、版式不变时读：「把这份合同翻成英文」「这个 PPT 翻成中文」「翻译这份 PDF，格式别乱」。讲原地换字不重排（正文、表格、页眉页脚、文本框、批注、图表里的字都换、样式和图片不动）、先定术语表、译文变长变短怎么防溢出、中文字体、PDF 怎么办、交付前逐页渲染出来核对漏翻和数字。只翻一段话直接翻，不用读。"
---

〔本机运行环境〕先确认解释器：`python3 -c "import docx, pptx, openpyxl, lxml, fitz"`（python-docx / python-pptx / openpyxl / lxml / PyMuPDF），缺了就找一个装了的解释器，别往项目里 pip install。中间文件（转出来的 PDF、逐页图片、生成用的脚本、解包出来的 XML）放草稿目录，用户的文件夹里只放交付的文件。渲染成图：装了 LibreOffice 就 `soffice --headless --convert-to pdf 文件` 再逐页转图；没装就找本机已有的渲染脚本或别的转换器，输出一页一张 PNG 并打印绝对路径。

# Translating a whole document while keeping its layout (Word, PowerPoint, Excel, PDF)

Use this when the user wants an entire file in another language and expects it to look like the original. The original file is the template: you replace text where it sits and leave everything else — styles, images, tables, numbering, page setup — alone. Retyping the content into a new document loses the layout; do not do that.

The note above names the Python to use (python-docx, python-pptx, openpyxl, lxml and PyMuPDF are in the IDE's own environment) and how to render pages to images. Scripts go in the scratch folder, not in the user's project.

## Plan
1. Never touch the original: write `name.en.docx` (the target language code) next to it.
2. Extract every text segment with a stable id (part, paragraph / shape / cell, position) into a JSON file. Count the segments, and note what you cannot reach (text inside images, scanned pages, diagrams you will not rebuild) so you can tell the user.
3. Build a glossary first — names, product terms, recurring phrases, units — keep it in the JSON and apply it to every segment. Ask the user only when a key term has several valid translations that change the meaning (legal terms, brand names).
4. Translate whole segments in batches, keeping their ids. Keep numbers, dates, codes, URLs, email addresses, part numbers and placeholders (`{name}`, `%s`, field codes) exactly as they are. Translate meaning, in the register of the original: a contract stays formal, a slide stays short.
5. Write back by id, render, check (below), fix, deliver.

## Word (.docx)
- Text is split into runs, and formatting lives on runs. Per paragraph: if all runs share the same formatting, put the translation into the first run and empty the rest. If some runs carry meaning (a bold term, an italic title, a hyperlink, a footnote reference), wrap them in markers when you extract (`⟦1⟧term⟦/1⟧`), keep the markers through translation, and rebuild the runs from them — the emphasis then stays on the right words after the word order changes.
- Reach all of it, not just the body paragraphs: tables (nested ones too), headers and footers of every section (first-page and even-page variants), footnotes and endnotes, comments, text boxes and shapes (`w:txbxContent` inside drawings — only reachable in the XML), and chart titles and labels (`word/charts/chart*.xml`). The dependable way is to walk the XML parts — `word/document.xml`, `header*.xml`, `footer*.xml`, `footnotes.xml`, `endnotes.xml`, `comments.xml` — for `w:p` elements with lxml; the docx skill's unpack / pack scripts handle the zip if you want them.
- Leave field codes (`w:instrText`: TOC, PAGE, REF) untouched. A table of contents refreshes when the user updates fields in Word — tell them to.
- Fonts: when the target is Chinese, Japanese or Korean, set the East Asian font on the runs you write (`w:rFonts w:eastAsia="…"`, matching the original's tone, e.g. Microsoft YaHei, PingFang SC or SimSun); from Chinese into English, set `w:ascii` / `w:hAnsi` to a Latin font when the original used a CJK font for everything.

## PowerPoint (.pptx)
- Walk every slide's shapes recursively (group shapes too), their text frames (paragraphs → runs, the same run rule as Word), tables (each cell's text frame), charts (title, axis titles, series and category names — categories may sit in the chart's embedded workbook; leave the numbers alone) and the speaker notes. Masters and layouts only when they hold visible text that is not a placeholder prompt.
- Length changes break slides: Chinese into English grows a lot wider; English into Chinese shrinks. For every fixed-size text frame, look at the rendered slide: shorten the wording first (titles and buttons must stay short), then reduce the font size a step at a time, not below about 12 pt for body text. Shrink-on-overflow (`<a:normAutofit/>` in `bodyPr`) is the last resort.

## Excel (.xlsx)
- openpyxl drops charts, images and pivot tables it cannot read when it saves an existing file. If the workbook has any of those, edit the XML instead: most cell text lives in `xl/sharedStrings.xml` (`<si><t>` and rich-text `<r><t>`), inline strings in the sheet XML (`t="inlineStr"`), plus `xl/comments*.xml` and the chart XML. Plain workbooks are fine with openpyxl.
- Translate text values only — never formulas, numbers, dates or references. Renaming a sheet breaks every formula and defined name that points at it: keep sheet names unless the user asks, and then update the references too. Data-validation lists and header / footer text are text as well.
- Widen columns whose text now overflows; keep frozen panes, filters and number formats as they were.

## PDF
- Ask once whether the user has the source file (Word, PowerPoint). Translating the source and exporting a PDF gives a clean result; editing a PDF is always a compromise.
- Text PDF without a source: with PyMuPDF, for each text block read the spans with their bbox, size and color (`page.get_text("dict")`), redact the original text area (`page.add_redact_annot(rect)`, then `page.apply_redactions(images=0)` so pictures stay), and write the translation into the same rectangle (`page.insert_htmlbox(rect, html, css=…)` or `page.insert_textbox`) with a font that covers the target language — for Chinese, a CJK font file from the system. Check every page: lines that no longer fit need a smaller size or tighter wording.
- Scanned PDF: read_file already reads scans with OCR, but there is no text layer to replace. The honest results are a new document with the same structure, or translated text laid over the page image. Say which one you made.

## Check before you deliver
- Render the original and the translation to page images and compare them side by side: same page count (a big change means overflow or reflow), nothing cut off, tables intact, fonts showing (no empty boxes), images where they were.
- Leftovers: search the output's text for the source language (for example CJK characters `[一-鿿]` when translating from Chinese) and list anything left on purpose (names, product codes).
- Numbers: pull every digit sequence from the source and from the translation and compare them as multisets — a changed amount or date in a contract is the worst possible failure.
- Glossary terms used the same way everywhere.
- Send the file with send_user_file. Say what was translated, what was left and why (text inside images, diagrams, scans), and anything the user should do in the app (update the table of contents).

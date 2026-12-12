---
name: dashboard
description: "做看板 / 数据页时读：「做个销售看板」「把这几张表做成一页报表」「月度指标页 / 周报」「可视化这份 Excel」。做出来的是工作区里一个 .dash.html 数据页，IDE 自己打开：每个数字都能点开看出自哪个文件哪张表哪一行，数据一变页面跟着重算，能导出 Excel 和 PDF。讲数据集怎么声明、每个数字怎么标出处（不许写死）、图表和版面怎么做、用户改数据后怎么改页面。交付的本来就是 .xlsx 文件（要留公式继续编辑的模型 / 模板）读 xlsx；要的是文档读 docs；做演示读 slides。"
---

# Dashboard — data pages where every number shows its source

Use this for a dashboard, metrics page, KPI tracker, scorecard, monthly or weekly report, or "turn this spreadsheet into a page": one page of big numbers, charts and tables over the user's data. The IDE runs it in its own viewer; its Sources rail shows, for any number the reader clicks, the dataset, file, sheet and row it came from; when the data files change the page recomputes; the viewer exports the datasets to Excel and the page to PDF.
When the deliverable is the .xlsx file itself (a model, a template, a sheet with formulas the user will keep editing), use the xlsx skill; when they want both — "a monthly report in Excel" — build the workbook with the xlsx skill and a dashboard that reads it.

## The file
- One file named `<name>.dash.html` in the workspace — the `.dash.html` ending is what makes the IDE open it as a data page. A complete HTML document: `<title>`, your `<style>`, the page markup, and your `<script>`s at the end of `<body>`.
- In `<head>`, the datasets as one JSON block:
```html
<script type="application/json" id="dash-datasets">
{
  "sales": {"title": "Monthly revenue", "description": "Finance monthly report, 10k CNY", "source": {"kind": "file", "path": "data/sales.xlsx", "sheet": "Revenue"}, "updated": {"at": "2026-10-31", "by": "Finance"}},
  "channels": {"title": "Channel share", "source": {"kind": "file", "path": "data/channels.csv"}}
}
</script>
```
  Ids are letters, digits, `-` and `_`. `path` is relative to the page: `.xlsx` / `.xlsm` (first sheet unless `sheet` names one), `.csv`, `.tsv`, or `.json` (an array of row objects, or one under `rows` / `data` / `results`); up to 8 MB. The first row is the header (`"header": 2` if the table starts lower, `0` for none). `title` is two to five words that stand alone in a list of sources; `description` one short sentence; `updated` who last changed the data and when, when you know. Use the user's own files where they are; data you gathered goes into a CSV next to the page first.
- Number-looking cells arrive as numbers (`1,860` → 1860); everything else as text — convert dates and percent strings yourself.

## Every number comes from a dataset
- No figure is typed into the markup or a script. The markup holds a placeholder `—` on the element that shows the value, marked with where it comes from: `data-source="sales" data-field="Revenue" data-where="Month=Sep"` (`data-where` picks the row whose cells equal those values — `a=1&amp;b=2` for two, percent-encode `&` `=` `%` inside a value; or `data-row="2"`, 0-based). A dataset of one row needs neither.
- A chart drawn wholly from one dataset: `data-source` alone, once, on its container (several ids space-separated).
- A table drawn from rows: `data-source` and `data-row-key="<the column that tells rows apart>"` on the `<table>`, `data-field` on each `<th>`; your script writes only text into the cells, and the key column shows the data's value as it is.
- A value worked out from datasets (a share, a growth rate, a total) is a `dash.calc` and its marks name the calc id as `data-source`.
- The viewer checks every mark against the data after your script runs: a shown number must equal the cell at the precision shown (`1,860`, `1.9 万` for 18600, `61%` for 0.61 all match). A reference value the user chose (a target line) is a constant in your code, unmarked.

## Scripts
`dash` is there before your scripts run; `d3` (v7) is a global. There is no network: no CDN, no fetch, no web fonts.
- `dash.data(id)` → `{status, data, columns, message}`: `status` is `"ok"`, `"error"` or `"missing"`; `data` the rows as objects keyed by column.
- `dash.onData(fn)` runs `fn` now and again whenever the width or the filters change: draw everything inside it, and where a status is not `"ok"` leave the placeholder.
- `dash.calc(id, {inputs: ["sales", "targets"], fn: (sales, targets) => …, title, description})` once at the top level; `fn` gets each input's rows and returns plain data from them only.
- `dash.colors` — eight series colours for the current theme; `dash.params()`, `dash.setParams({…})`, `dash.resetParams()` for filters; `dash.refresh(id)` from a click handler re-reads the files.
- Theme tokens: `var(--color-fg)`, `--color-fg-muted`, `--color-bg`, `--color-panel`, `--color-border-line`, `--color-ok`, `--color-warn`, `--color-bad`; text in `var(--font-anthropic-sans)`, big numbers in `var(--font-anthropic-serif)`. Light and dark both follow the system.
- Data values are text from a file: show them with `textContent` / d3 `.text()`, never `innerHTML`.

## Design
- Lead with the answer: a title that says what the page is for, then a row of three to five big numbers (each with its label and period), then one chart per question, then the detail table. Full width first; it must still read at about 400 px wide: no fixed widths, charts sized from the container's `clientWidth`, an `<svg>` with `width="100%"` and a `viewBox`.
- One chart idea each: a bar or column for comparisons, a line for change over time, never a pie of more than five slices. Axes start at zero for bars. Label the series in words, not only colour; highlight the one bar that matters in the accent and the rest in a neutral.
- A tooltip that stays inside the page instead of `title` for charts with many points.

## The user works with it too
- They change the data files (in Excel, or by asking you), open Sources and click numbers. While the page is open, the user's message carries a line naming its datasets, how many rows each loaded, the number they last clicked and its source, and how many marks the viewer found wrong. "This number" means exactly that one.
- Revising: read the page and the data again, change only what was asked; when the data's columns change, update the marks with them.

## Checking and delivering
- When the page is saved, the write result lists each dataset with the rows it loaded or why it did not, any `data-source` that names no dataset or calc, every marked number that does not match its cell, and the script's errors. Fix exactly those and stop; do not screenshot it or open it in a browser.
- Deliver the page with send_user_file (the card opens it in the viewer, where Sources and Export Excel are). In your reply: one line on what it shows and from which files, what you assumed, and which numbers the user should fill or confirm.

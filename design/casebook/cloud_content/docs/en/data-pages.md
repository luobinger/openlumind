# Data pages
Hand the AI your Excel, CSV, TSV or JSON files and get one page of big numbers, charts and detail tables where every number shows its source — click one to see the row it came from; the page checks its own numbers and recalculates when the data files change; export Excel and PDF.

On this page - Making a data page
- Tracing a number to its source
- The page checks its own numbers
- When the data changes
- Exporting
- What the data files can be
- When you want an Excel file instead
When you have a few spreadsheets and want one page that shows the answer at a glance — a dashboard or a report — have Mr. Day One make a data page. Its big numbers, charts and detail tables are all worked out from your data files, every number can be clicked to show which file and row it came from, and when the data changes the page recalculates. This page covers how to ask for one, how to trace a number to its source, what to do when the data changes, and how to export for people who don't use Mr. Day One.

## #Making a data page
- Hand it the dataPut the data files in your workspace: Excel (.xlsx, .xlsm), .csv, .tsv or .json. In Agent mode, point at them with @ and say what you want: "@sales.xlsx make a sales dashboard", "turn these sheets into a one-page monthly report", "visualise this spreadsheet by channel share".
- It writes, runs and checksIt writes name.dash.html in your workspace and reads your files where they are rather than copying them; data it gathered itself goes into a CSV next to the page first. Once the page is written, Mr. Day One runs it in the background and checks every number that's marked with a source against the data; datasets that didn't load, numbers that don't match and script errors go back to it to fix.
- Open itIt sends you the data page, which opens in the editor (the right-hand panel in the Agents layout). Its reply says what the page shows, which files it used, what it assumed, and which numbers you should fill in or confirm.

## #Tracing a number to its source

Along the top: the file name and "N datasets", **N to fix** when there are problems, then **Sources**, **Refresh data**, **Export Excel**, **Export PDF**, **Source** and **Show in folder**.

Click **Sources** and the sources column opens on the right:

- One card per dataset: its name, a sentence describing it, File (which file — and which sheet, for Excel), Size (rows × columns) and Updated (who changed the data and when, if that was given).

- While the column is open, click any number on the page: it gets a blue outline, and the top of the column shows This number comes from — the number, its Dataset, File, Column and Row, and the full row of data underneath.

In the chat, "this number" means the one you just clicked.

## #The page checks its own numbers

Every time the page opens or re-reads its data, it checks every number that's marked with a source against its cell, at the precision shown: "18,600" and "18.6K" both match 18600, and "61%" matches 0.61.

Numbers that don't match, datasets that didn't load, sources that name no dataset and script errors on the page are all counted in **N to fix** at the top; click it and the column lists them under **To fix**. While the data page is open, Mr. Day One knows how many there are; tell it the items listed and it fixes them.

## #When the data changes

- Change a data file and save it — in Excel, or by asking Mr. Day One — and the open page re-reads it and recalculates by itself.

- Refresh data re-reads everything by hand.

- It doesn't type numbers into the page: every figure comes from the data (apart from reference values you chose, such as a target line). When the data's columns change (a renamed or new column), ask it to update the page.

- If a data file is moved or renamed, its dataset can't be read, and N to fix says the dataset didn't load.

## #Exporting

ButtonWhat you get**Export Excel**`name.xlsx` next to the page: one sheet per dataset that loaded, with a bold header, the first row frozen and columns sized to their contents — for people who won't open the page**Export PDF**`name.pdf` next to the page: the whole page on landscape A4, printed with a browser on this computer such as Chrome or Edge
If a file of that name already exists, the export goes to `name-data.xlsx` or `name-data.pdf`. A data page never exports by itself; click the button when you want one.

## #What the data files can be

- Formats: .xlsx and .xlsm (the first sheet unless another is named), .csv, .tsv and .json (an array of rows, or one under rows, data or results). The old .xls format isn't read.

- Size: CSV, TSV and JSON up to 8 MB; Excel up to 16 MB, reading the first 5,000 rows and 300 columns of a sheet.

- Header: the first row is taken as the header; if it sits lower down or there isn't one, say so.

- Numbers: cells that look like numbers are read as numbers ("1,860" becomes 1860); percentages, numbers with units and dates are read as text, and the page converts them.

The page runs in an isolated frame with no network, so web fonts and libraries loaded from the internet aren't available; Mr. Day One puts the charting library into the page itself.

## #When you want an Excel file instead

- One page that shows the answer, with every number traceable (a dashboard, a metrics page, a weekly or monthly report): a data page.

- The .xlsx file itself (a model with formulas, a template, a sheet people will keep editing): it makes the Excel file directly; see Office files and archives.

- Both ("a monthly report in Excel"): it builds the workbook first, then a data page that reads it.

[Office files and archives Making and editing Excel files directly, and the table view](/en/docs/office-files)[Pointing with @ Handing it your data files](/en/docs/at-mentions)[Living documents Reports and proposals that are mostly text](/en/docs/living-docs)[Slide decks For something you'll present](/en/docs/slides)

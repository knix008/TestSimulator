# sheetcore — the spreadsheet core

The page talks to this crate through one entry point, `sheetcore::api::call(method: &str, args: &serde_json::Value) -> Result<serde_json::Value, String>`.
On the desktop it runs in the Tauri host (several threads may call it: guard the workbook registry with a `Mutex`).
In the browser it runs inside the shared WebAssembly module (`wasm32-unknown-unknown`, no wasm-bindgen, no threads, no file system).
Bytes cross as standard base64 strings. All JSON keys are camelCase. Rows and columns are zero-based in JSON (`r`, `c`); ranges in JSON are
`{ "r1", "c1", "r2", "c2" }` (inclusive) unless a string such as `"A1:C5"` is said.

The engine is **stateful**: `open`/`new` returns an `id`; every later call names it. The engine keeps the undo history.

## Model sent to the page (`Book`)

```jsonc
{
  "id": 1,
  "sheets": [Sheet],
  "active": 0,
  "styles": [Style],            // index 0 is the default style; cells refer to styles by index
  "names": [{ "name": "Total", "ref": "Sheet1!$B$2:$B$9" }],
  "props": { "title": "", "author": "" },
  "canUndo": false, "canRedo": false, "undoLabel": null, "redoLabel": null
}
```

`Sheet`:

```jsonc
{
  "name": "Sheet1", "color": null, "hidden": false,
  "rows": 12, "cols": 5,                    // the used extent (last used row/col + 1)
  "cells": [Cell],                          // only non-empty cells (content, style or comment)
  "colWidths": { "0": 120 },                // px at 100 %; missing = defaultColWidth
  "rowHeights": { "3": 40 },                // px; missing = defaultRowHeight
  "defaultColWidth": 72, "defaultRowHeight": 22,
  "hiddenRows": [5], "hiddenCols": [],
  "merges": [{ "r1": 0, "c1": 0, "r2": 0, "c2": 3 }],
  "freeze": { "rows": 1, "cols": 0 },
  "filter": null | { "range": Range, "columns": { "2": { "values": ["A","B"] } | { "op": ">", "value": 10, "op2"?: "<", "value2"?: 50, "or"?: false } } },
  "filteredRows": [7, 8],                    // rows hidden by the filter (computed)
  "conditional": [Rule],                     // see below
  "validation": [Validation],
  "charts": [Chart],
  "images": [{ "id": "i1", "x": 10, "y": 10, "w": 200, "h": 120, "src": "data:image/png;base64,…" }],
  "gridlines": true, "zoom": 1,
  "rowLevels": { "3": 1 }, "colLevels": {}, "collapsedRows": [], "collapsedCols": [], "summaryBelow": true, "summaryRight": true,
  "sparklines": [SparkGroup], "sparkValues": [[[number|null]]], "pivots": [Pivot], "scenarios": [Scenario], "dataTables": [DataTable],
  "protection": null | SheetProtection        // these are described after the op list
}
```

The `Book` also carries `"protection": null | { "password"?, "structure" }` (workbook structure protection).

`Cell`: `{ "r", "c", "i": "=SUM(A1:A3)", "v": 6, "d": "6", "s": 3, "k": "n", "note": { "author", "text" }?, "link": "https://…"?, "cf": 2?, "cfFill"?, "bar"?, "barColor"?, "icon"?, "dColor"?, "spill"? }`

- `i` input as the user typed it (a formula starts with `=`); omitted when the cell holds only a style.
- `v` value: number, string, bool, or `{ "e": "#DIV/0!" }` for errors. `k` kind: `n` number, `s` string, `b` bool, `e` error, `z` empty.
- `d` the display text after the number format (dates, %, currency, thousands …). The page shows `d`, never formats itself.
- `dColor` the text colour a number-format section asks for (`[Red]` → `#ff0000`, `[Blue]`, `[Color10]` …); it wins over the style colour.
- `s` style index (omitted = 0). `cf` index into the book's styles of the conditional-format style that applies now (computed), or omitted.
- A spilled dynamic-array result (`SEQUENCE`, `FILTER`, `SORT`, `UNIQUE`, …) appears as ordinary cells with `"spill": true` and no `i`.

`Style` (every field optional):
`{ "font", "size", "bold", "italic", "underline", "strike", "color", "fill", "hAlign": "left|center|right|justify|fill|centerAcross", "vAlign": "top|middle|bottom", "wrap", "indent", "rotate", "numFmt", "border": { "top|right|bottom|left|diagDown|diagUp": { "style": "thin|medium|thick|dashed|dotted|double|hair", "color" } }, "locked", "hidden" }`
Colours are `#rrggbb`. Sizes are points. `numFmt` is a number format code in the OOXML syntax (`General`, `0.00`, `#,##0`, `0%`, `yyyy-mm-dd`, `[$₩-412]#,##0`, `#,##0;[Red]-#,##0`, `@`, `yyyy"년" m"월" d"일"`, …).

`Rule` (conditional format): `{ "range": Range, "type": "cellIs|expression|colorScale|dataBar|iconSet|top|bottom|aboveAverage|belowAverage|duplicate|unique|textContains|blank|notBlank", "op": "between|notBetween|equal|notEqual|greater|less|greaterOrEqual|lessOrEqual", "values": ["10","=A1"], "style": Style, "colors": ["#f8696b","#ffeb84","#63be7b"], "rank": 10, "percent": false }`
For `colorScale` / `dataBar` / `iconSet` cells, the computed result goes into the cell as `"cfFill": "#rrggbb"` / `"bar": 0.0‥1.0` (+ `"barColor"`) / `"icon": 0‥n-1`
(the bucket, lowest values = 0; the rule's optional `"icons": 3|4|5` sets n, default 3). A blank cell a rule paints still appears in `cells` with `k: "z"`.
`rank` / `percent` are for `top`/`bottom`; `textContains` takes its text in `values[0]`; `expression` takes a formula in `values[0]` written for the
range's top-left cell (relative refs move per cell, like `=$B4="x"`). Rules are checked in list order; the first matching style rule wins.

`Validation`: `{ "range": Range, "type": "list|whole|decimal|date|time|textLength|custom", "op": …, "values": [...], "list": ["a","b"] , "allowBlank": true, "prompt": "", "error": "" }`. A `list` validation makes the page show a drop-down. `sheet.apply` refuses an input that breaks a rule with an `Err("invalid: <error text>")`.

Rules, validations, charts and images keep any extra fields the page adds.

`Chart`: `{ "id", "type": "column|columnStacked|bar|barStacked|line|lineMarkers|area|areaStacked|pie|doughnut|scatter|radar", "title", "data": "A1:C6", "seriesInRows": false, "headers": true, "x", "y", "w", "h", "legend": "right|bottom|top|left|none", "colors": [..]? }` plus, computed: `"categories": ["Jan",…], "series": [{ "name", "values": [1,2,…] }]`. The page draws the chart from these.

## Methods

| method | args | reply |
|---|---|---|
| `sheet.new` | `{ lang, now?, tz? }` | `Book` (one empty sheet named "Sheet1" / "시트1") |
| `sheet.open` | `{ name, data, lang?, now?, tz? }` | `Book` (xlsx, xlsm, xltx, xls, ods, csv, tsv, txt, html, json; the content is sniffed, the name's extension is the fallback) |
| `sheet.templates` | `{ lang }` | `[{ id, name, description, category, categoryName }]` (Korean text when `lang` starts with `ko`) |
| `sheet.template` | `{ id, lang, now?, tz? }` | `Book` — a new workbook built from the template, no undo history |
| `sheet.close` | `{ id }` | `null` |
| `sheet.snapshot` | `{ id }` | `Book` |
| `sheet.apply` | `{ id, label, ops: [Op], now?, tz? }` | `Delta` — all ops are one undo step labelled `label`; if any op fails nothing changes and the call returns the error |
| `sheet.undo` / `sheet.redo` | `{ id }` | `Delta` |
| `sheet.save` | `{ id, format, sheet? }` | base64 (xlsx, xls, ods, csv, tsv, html, json); csv/tsv write one sheet: `sheet`, default the active one. csv is UTF-8 with a BOM |
| `sheet.stats` | `{ id, sheet, ranges: [Range] }` | `{ sum, average, count, numbers, min, max }` (status bar) |
| `sheet.evaluate` | `{ id, sheet, formula }` | `{ v, d }` |
| `sheet.find` | `{ id, query, sheet?: n (omit = all), matchCase, wholeCell, formulas, regex }` | `[{ sheet, r, c }]` (row order within each sheet); without `formulas` the display text is searched |
| `sheet.replace` | `{ id, query, replacement, …same flags, cells?: [{sheet,r,c}], label? }` | `Delta` (+ `count` = replacements made); one undo step. Formula cells change only with `formulas: true` |
| `sheet.functions` | `{ lang }` | `[{ name, category, syntax, description }]` (ko or en text) |
| `sheet.formatSample` | `{ value, numFmt }` | display text (the format dialog's preview) |
| `sheet.text` | `{ id, sheet, range }` | TSV text of the range's display values (copy to the OS clipboard) |
| `sheet.parseClipboard` | `{ text }` | `[[string]]` (TSV/CSV/HTML table → rows) |
| `sheet.goalSeek` | `{ id, sheet, set: "B5", to: number, change: "B1" }` | `{ ok, value, result, iterations }` — the input for `change` that makes `set` reach `to` (nothing changes; the page applies `value` with `set`) |
| `sheet.pivotFields` | `{ id, sheet, source }` | `{ fields: [name], items: [[text]] }` — the header names and each field's distinct items (the pivot dialog) |

`Delta`: `{ "cells": [{ "sheet": 0, ...Cell }], "cleared": [{ "sheet", "r", "c" }], "extents": [{ "rows", "cols" }], "sheets": [Sheet]?, "charts": [{ "sheet", "charts": [Chart] }]?, "styles": [Style]?, "names": [...]?, "props"?, "active": n?, "canUndo", "canRedo", "undoLabel", "redoLabel", "count"? }`
— `sheets` (all of them, full) is present whenever anything other than cell contents/styles changed (rows/cols inserted, widths, merges, filters, rules, sheets added …),
and after any op that needs a full recalculation (sort, removeDuplicates, insert/delete, cut, sheet ops …): the page then redraws from it and `cells`/`cleared` are empty.
Otherwise `cells` holds every changed cell (also cells whose conditional-format result changed) and `cleared` the cells that are now empty.
`extents` (always present, one per sheet) is each sheet's used extent. `charts` carries recomputed `categories`/`series` when only cell values under a chart changed.
`styles` (the full list) is present when styles were added. `count` comes from `removeDuplicates` (rows removed) and `sheet.replace`.

### `Op` (the `op` field picks one)

```
set          { sheet, r, c, input }                      input "" clears the content (keeps the style)
setMany      { sheet, r, c, rows: [[input]] }            a paste of plain text / values
clear        { sheet, ranges: [Range], what: all|contents|formats|comments|links }
style        { sheet, ranges: [Range], patch: Style }    a field set to null removes it
border       { sheet, ranges: [Range], preset: all|outside|inside|top|bottom|left|right|none|thickOutside|doubleBottom, style, color }
insertRows   { sheet, at, count }      deleteRows { sheet, at, count }   (formulas everywhere adjust; deleted refs → #REF!)
insertCols   { sheet, at, count }      deleteCols { sheet, at, count }
insertCells  { sheet, range, shift: down|right }   deleteCells { sheet, range, shift: up|left }
colWidth     { sheet, cols: [c], width }  rowHeight { sheet, rows: [r], height }  autoFit { sheet, cols?: [c], rows?: [r] }
hide         { sheet, rows?: [r], cols?: [c], hidden: bool }
merge        { sheet, range, mode: merge|center|across }   unmerge { sheet, range }
freeze       { sheet, rows, cols }
sort         { sheet, range, keys: [{ col, asc, custom?: [..] }], header: bool, caseSensitive }   col: sheet column (offset accepted as for filterColumn);
             numbers < text < booleans; blanks always last; formulas move with their row like a copy (relative refs follow the new row)
filter       { sheet, range | null }   filterColumn { sheet, col, criteria: { values } | { op, value, op2?, value2?, or? } | null }
             col is the sheet column (an offset inside the range is accepted when it is smaller than the range's first column).
             values: display texts (case-insensitive), numbers, null = blanks. op: = <> > < >= <= (or equal|notEqual|greater|less|greaterOrEqual|lessOrEqual),
             contains, notContains, beginsWith, endsWith, blank, notBlank.
fill         { sheet, from: Range, to: Range }      `to` is the whole target including `from` (it may extend down, up, right or left).
             autofill: copies formulas relatively; continues numbers (linear fit), a lone date by one day, weekdays and months (ko/en, short and long),
             "N월", "N분기", Q1‥Q4, "Item 1"→"Item 2"; other text is copied
copy         { sheet, from: Range, toSheet, to: {r,c}, what: all|values|formats|formulas|noBorders|widths, transpose, cut, skipBlanks }
addSheet     { at, name? }   deleteSheet { sheet }   renameSheet { sheet, name }   moveSheet { from, to }
copySheet    { sheet, at }   sheetColor { sheet, color|null }   hideSheet { sheet, hidden }   activeSheet { sheet } (not an undo step)
name         { name, ref | null }
chart        { sheet, id, chart: Chart | null }      image { sheet, id, image | null }
comment      { sheet, r, c, note: { author, text } | null }
link         { sheet, r, c, url | null }
conditional  { sheet, index | null, rule: Rule | null }     validation { sheet, index | null, rule: Validation | null }
gridlines    { sheet, show }    zoom { sheet, zoom }  (not an undo step)
removeDuplicates { sheet, range, cols: [c], header }        textToColumns { sheet, range, delimiter }   (cols: sheet columns, offsets accepted; empty = all)
props        { title?, author? }
group        { sheet, rows?: [r1, r2], cols?: [c1, c2] }   ungroup { same }   (outline levels 1‥8; ungroup lowers by one)
outlineCollapse { sheet, rows?|cols?: [summary line], collapsed }   outlineLevel { sheet, rows?: n, cols?: n }   (show levels ≤ n; not undo steps)
clearOutline { sheet }   outlineSettings { sheet, summaryBelow?, summaryRight? }
subtotal     { sheet, range, groupBy: c, func: sum|count|average|max|min|product, cols: [c], replace, pageBreaks?, summaryBelow }
             adds "<item> Total" rows with =SUBTOTAL(n,…), a grand total, and groups the rows   removeSubtotals { sheet, range } (count = rows removed)
sparkline    { sheet, index | null, group: SparkGroup | null }
pivot        { sheet, index | null, pivot: Pivot | null, newSheet? }     refreshPivot { sheet, index | null (all) }
scenario     { sheet, index | null, scenario: Scenario | null }   showScenario { sheet, index }   scenarioSummary { sheet, result: [cells] }
dataTable    { sheet, range, rowInput?: "E1"|{r,c}, colInput?, remove? }
protectSheet { sheet, password?, allow: {…} }   unprotectSheet { sheet, password? }
protectBook  { password?, structure }           unprotectBook { password? }
```

Outline: `rowLevels`/`colLevels` map line → level (1‥8), `collapsedRows`/`collapsedCols` hold the summary line of each collapsed group (after the group when
`summaryBelow`/`summaryRight`, before it otherwise); the hidden detail lines are in `hiddenRows`/`hiddenCols`.

`SparkGroup`: `{ "type": "line|column|winLoss", "color", "negColor"?, "markers"?, "high"?, "low"?, "first"?, "last"?, "negative"?, "items": [{ "r", "c", "data": "A2:F2" }] }`.
The sheet carries the computed `sparkValues` (one array per group, one per item); the delta sends `sparkValues: [{ sheet, values }]` when they change.

`Pivot`: `{ "id", "name", "source": "Sheet1!A1:D20", "r", "c", "rows": [col], "cols": [col], "values": [{ "col", "func": sum|count|average|min|max|product, "caption"? }],
"filters": [{ "col", "items": [text] }], "subtotals": true, "grandTotals": true, "range": Range (computed) }`. Columns are offsets in the source; the
header row names the fields. Filters on fields that are neither rows nor columns appear as page fields above the table. The cells are ordinary values;
`refreshPivot` recomputes them from the source. A pivot refuses to overwrite other non-empty cells, its own source or another pivot.

`Scenario`: `{ "name", "comment"?, "cells": [{ "r", "c", "value" }] }`. `showScenario` writes the values into the changing cells; `scenarioSummary` adds a
"Scenario Summary" sheet after the current one with the current values and each scenario's changing and result cells.

`DataTable`: `{ "range", "rowInput"?, "colInput"? }` — a what-if table: the formula(s) on the first row/column are recomputed with each input value put in
the input cell(s). Result cells show `i: "=TABLE(row,col)"` and `"table": true`; they cannot be typed over.

Protection: `protection: { "password"?: hash, "allow": { "selectLocked", "selectUnlocked", "formatCells", "formatColumns", "formatRows", "insertColumns",
"insertRows", "insertHyperlinks", "deleteColumns", "deleteRows", "sort", "autoFilter", "pivotTables", "objects", "scenarios" } }` on a sheet, and
`protection: { "password"?, "structure" }` on the book. Cells are locked unless their style has `locked: false`. A refused op returns `Err("protected:<what>")`
(`cell`, `format`, `insertRows`, `structure`, `password`, `dataTable` …); the page shows its own text for `<what>`.

## Formula engine

A1 references with `$`, ranges, whole rows/columns (`A:A`, `3:5`), other sheets (`Sheet2!A1`, `'My sheet'!A1:B2`), defined names, operators
`+ - * / ^ & = <> < > <= >= %`, the spill reference `A1#` and unary minus, strings, booleans, errors, array constants `{1,2;3,4}`, ranges as arrays, dynamic arrays that spill
(`#SPILL!` when blocked). A dependency graph recalculates only what changed; volatile functions (`NOW`, `TODAY`, `RAND`, `RANDBETWEEN`, `OFFSET`, `INDIRECT`)
recalc on every change. Circular references give the error `#CIRC!` on every cell of the cycle. Errors: `#DIV/0!`, `#N/A`, `#NAME?`, `#NULL!`, `#NUM!`, `#REF!`, `#VALUE!`, `#SPILL!`, `#CALC!`.
Function names are case-insensitive. Dates are serial numbers (1900 system, with the 1900-02-29 quirk), and an input such as `2026-12-18`, `12/18/2026`,
`2026.12.18`, `2026년 12월 18일`, `14:30`, `오후 2:30`, `50%`, `₩1,200`, `1,200원`, `$3.5`, `1,234`, `(1,234)`, `1 1/2` is parsed to a number and gets a matching
number format (only while the cell's format is General). A leading `'` keeps the input as text; a cell formatted `@` keeps every input as text.
`NOW()`/`TODAY()` use `now` (ms since the epoch) and `tz` (minutes east of UTC) last passed to `new`/`open`/`template`/`apply`; without them the desktop
uses the system clock and WebAssembly a fixed 2026-01-01.

At least these functions (more is better):
- Math: SUM, SUMIF, SUMIFS, SUMPRODUCT, SUMSQ, PRODUCT, ABS, ROUND, ROUNDUP, ROUNDDOWN, MROUND, CEILING, CEILING.MATH, FLOOR, FLOOR.MATH, INT, TRUNC, MOD, QUOTIENT, POWER, SQRT, EXP, LN, LOG, LOG10, PI, SIN, COS, TAN, ASIN, ACOS, ATAN, ATAN2, SINH, COSH, TANH, DEGREES, RADIANS, SIGN, FACT, COMBIN, PERMUT, GCD, LCM, RAND, RANDBETWEEN, RANDARRAY, EVEN, ODD, SUBTOTAL, AGGREGATE, ROMAN, ARABIC, BASE, DECIMAL, MMULT, MDETERM, MINVERSE, TRANSPOSE, SEQUENCE
- Statistics: AVERAGE, AVERAGEA, AVERAGEIF, AVERAGEIFS, COUNT, COUNTA, COUNTBLANK, COUNTIF, COUNTIFS, MAX, MAXA, MAXIFS, MIN, MINA, MINIFS, MEDIAN, MODE, MODE.SNGL, STDEV, STDEV.S, STDEV.P, STDEVP, VAR, VAR.S, VAR.P, VARP, LARGE, SMALL, RANK, RANK.EQ, RANK.AVG, PERCENTILE, PERCENTILE.INC, PERCENTILE.EXC, QUARTILE, QUARTILE.INC, PERCENTRANK, CORREL, PEARSON, COVAR, COVARIANCE.S, SLOPE, INTERCEPT, RSQ, FORECAST, FORECAST.LINEAR, TREND, GROWTH, GEOMEAN, HARMEAN, AVEDEV, DEVSQ, KURT, SKEW, STANDARDIZE, NORM.DIST, NORM.INV, NORM.S.DIST, NORM.S.INV, NORMDIST, NORMINV, BINOM.DIST, POISSON.DIST, EXPON.DIST, T.DIST, T.INV, CHISQ.DIST, FREQUENCY
- Logical: IF, IFS, IFERROR, IFNA, AND, OR, XOR, NOT, TRUE, FALSE, SWITCH, LET, LAMBDA (optional)
- Lookup: VLOOKUP, HLOOKUP, XLOOKUP, LOOKUP, INDEX, MATCH, XMATCH, CHOOSE, OFFSET, INDIRECT, ADDRESS, ROW, ROWS, COLUMN, COLUMNS, FILTER, SORT, SORTBY, UNIQUE, HYPERLINK, AREAS, TAKE, DROP, VSTACK, HSTACK, CHOOSECOLS, CHOOSEROWS
- Text: LEN, LEFT, RIGHT, MID, LOWER, UPPER, PROPER, TRIM, CLEAN, CONCAT, CONCATENATE, TEXTJOIN, TEXT, VALUE, NUMBERVALUE, FIND, SEARCH, REPLACE, SUBSTITUTE, REPT, EXACT, CHAR, CODE, UNICHAR, UNICODE, FIXED, DOLLAR, T, N, TEXTBEFORE, TEXTAFTER, TEXTSPLIT, LENB, LEFTB, RIGHTB, MIDB
- Date & time: DATE, DATEVALUE, TIME, TIMEVALUE, TODAY, NOW, YEAR, MONTH, DAY, HOUR, MINUTE, SECOND, WEEKDAY, WEEKNUM, ISOWEEKNUM, EDATE, EOMONTH, DAYS, DAYS360, DATEDIF, NETWORKDAYS, NETWORKDAYS.INTL, WORKDAY, WORKDAY.INTL, YEARFRAC
- Financial: PMT, IPMT, PPMT, PV, FV, NPV, XNPV, IRR, XIRR, MIRR, RATE, NPER, SLN, SYD, DB, DDB, EFFECT, NOMINAL, CUMIPMT, CUMPRINC
- Information: ISBLANK, ISNUMBER, ISTEXT, ISNONTEXT, ISLOGICAL, ISERROR, ISERR, ISNA, ISREF, ISEVEN, ISODD, ISFORMULA, NA, TYPE, ERROR.TYPE, CELL (basic), SHEET, SHEETS, FORMULATEXT
- Engineering: CONVERT (common units), DEC2BIN, DEC2HEX, DEC2OCT, BIN2DEC, HEX2DEC, OCT2DEC, BITAND, BITOR, BITXOR, DELTA, GESTEP

`sheet.functions` lists every implemented function with Korean and English descriptions.

## Files

- **xlsx** (also xlsm/xltx read): values, formulas (kept as text and recalculated), shared strings, styles (fonts, fills, borders, alignment, number formats), merges,
  column widths/row heights, hidden rows/cols, freeze panes, sheet tab colours, defined names, conditional formats, data validation, comments, hyperlinks,
  auto-filter, images and charts (bar/column/line/area/pie/doughnut/scatter/radar, read and write as real DrawingML charts).
  Also outline levels, sheet and workbook protection, scenarios, sparklines (extension list), data tables and pivot tables (a pivot cache with
  records and a pivot table part; the computed cells are written too, so a reader without pivot support still shows the table).
  A file written by `sheet.save` must open without a repair prompt in the common spreadsheet programs.
- **ods**: values, formulas (OpenFormula ↔ A1 syntax), styles, merges, widths, outline groups, sheet and workbook protection (pivots, sparklines,
  scenarios and data tables are saved as their cell values only).
- **xls** (BIFF8): on the desktop, values, formulas and merges through `calamine`. In WebAssembly a small built-in reader is used instead
  (calamine pulls in browser glue imports there): values (formula results as values, no formulas), number formats, merges, widths, heights, hidden rows/cols.
  Written by `io::xls_write` (BIFF8 in a compound file): values, formulas (about 230 functions as tokens; others are written as their value),
  styles, number formats, colours, merges, widths, heights, hidden lines, freeze panes, outline levels and sheet protection with its password.
  Names, notes, links, charts, images, conditional formats, validation, filters, sparklines and pivot definitions are not written.
- **csv/tsv**: UTF-8 (with or without BOM), UTF-16 and EUC-KR/CP949 detected; quoted fields; separator sniffing for `.txt`.
- **html**: one `<table>` per sheet, styled.
- **json**: the engine's own lossless form (the `Book` model plus `"format": "sheetcore", "version": 1`) — for tests and the session store.

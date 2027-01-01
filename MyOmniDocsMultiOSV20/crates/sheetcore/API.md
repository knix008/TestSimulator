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
and also `"underlineKind": "double|singleAccounting|doubleAccounting"`, `"vert": "superscript|subscript"`, `"shrink"`, `"readOrder": "ltr|rtl"`,
`"pattern": { "kind", "color" }` (the fill is its background), `"gradient"`, `rotate: 255` for stacked letters, `hAlign: distributed`, `vAlign: justify|distributed`
and the border styles `mediumDashed`, `dashDot`, `mediumDashDot`, `dashDotDot`, `mediumDashDotDot`, `slantDashDot`.
Colours are `#rrggbb`. Sizes are points. `numFmt` is a number format code in the OOXML syntax (`General`, `0.00`, `#,##0`, `0%`, `yyyy-mm-dd`, `[$₩-412]#,##0`, `#,##0;[Red]-#,##0`, `@`, `yyyy"년" m"월" d"일"`, …).

`Rule` (conditional format): `{ "range": Range, "type": "cellIs|expression|colorScale|dataBar|iconSet|top|bottom|aboveAverage|belowAverage|duplicate|unique|textContains|blank|notBlank", "op": "between|notBetween|equal|notEqual|greater|less|greaterOrEqual|lessOrEqual", "values": ["10","=A1"], "style": Style, "colors": ["#f8696b","#ffeb84","#63be7b"], "rank": 10, "percent": false }`
For `colorScale` / `dataBar` / `iconSet` cells, the computed result goes into the cell as `"cfFill": "#rrggbb"` / `"bar": 0.0‥1.0` (+ `"barColor"`) / `"icon": 0‥n-1`
(the bucket, lowest values = 0; the rule's optional `"icons": 3|4|5` sets n, default 3). A blank cell a rule paints still appears in `cells` with `k: "z"`.
`rank` / `percent` are for `top`/`bottom`; `textContains` takes its text in `values[0]`; `expression` takes a formula in `values[0]` written for the
range's top-left cell (relative refs move per cell, like `=$B4="x"`). Rules are checked in list order; the first matching style rule wins.

`Validation`: `{ "range": Range, "type": "list|whole|decimal|date|time|textLength|custom", "op": …, "values": [...], "list": ["a","b"] , "allowBlank": true, "prompt": "", "error": "" }`. A `list` validation makes the page show a drop-down. `sheet.apply` refuses an input that breaks a rule with an `Err("invalid: <error text>")`.

More of a rule: `"also"` (further ranges), `"stopIfTrue"`, `"iconSet"` (its name), `"points"` (thresholds of a colour scale, data bar or icon set: min, max, number,
percent, percentile or formula), `"own"` (an icon chosen for each step), `"stdDev"` for the average rules, periods (`yesterday`, `lastWeek` …) and the rules for
errors and for text that begins with, ends with or lacks something. A cell whose rule shows only the bar or icon carries `cfHide`.

More of a validation: `"errorStyle": "stop|warning|information"`, `"errorTitle"`, `"promptTitle"`, `"noDropdown"`, `"noError"`, `"noPrompt"`. With a warning or
information style the error starts with `warning:` or `information:`; `sheet.apply` with `"sure": true` puts the value in all the same.

Rules, validations, charts and images keep any extra fields the page adds.

`Chart`: `{ "id", "type": "column|columnStacked|bar|barStacked|line|lineMarkers|area|areaStacked|pie|doughnut|scatter|radar", "title", "data": "A1:C6", "seriesInRows": false, "headers": true, "x", "y", "w", "h", "legend": "right|bottom|top|left|none", "colors": [..]? }` plus, computed: `"categories": ["Jan",…], "series": [{ "name", "values": [1,2,…] }]`. The page draws the chart from these. Series set one by one (macros do that) are in `"seriesRefs": [{ "name"?, "nameRef"?, "cats"?, "values" }]` with ranges as text; they take the place of `data`.
A range may name another sheet (`Sheet2!B2:B9`) and values or categories may be written out (`{1,2,3}`, `{"a","b"}`).

## Methods

| method | args | reply |
|---|---|---|
| `sheet.new` | `{ lang, now?, tz? }` | `Book` (one empty sheet named "Sheet1" / "시트1") |
| `sheet.open` | `{ name, data, lang?, now?, tz? }` | `Book` (xlsx, xlsm, xlsb, xltx, xls, ods, fods, xml, csv, tsv, txt, prn, dif, slk, dbf, html, json; the content is sniffed, the name's extension is the fallback) |
| `sheet.templates` | `{ lang }` | `[{ id, name, description, category, categoryName }]` (Korean text when `lang` starts with `ko`) |
| `sheet.template` | `{ id, lang, now?, tz? }` | `Book` — a new workbook built from the template, no undo history |
| `sheet.close` | `{ id }` | `null` |
| `sheet.snapshot` | `{ id }` | `Book` |
| `sheet.apply` | `{ id, label, ops: [Op], now?, tz? }` | `Delta` — all ops are one undo step labelled `label` (`author?` is written to the recorded changes, `sure?` see validation); if any op fails nothing changes and the call returns the error |
| `sheet.undo` / `sheet.redo` | `{ id }` | `Delta` |
| `sheet.save` | `{ id, format, sheet?, chartPictures? }` | base64 (xlsx, xlsm, xlsb, xltx, xls, ods, fods, xml (the 2003 XML form), csv, tsv, prn, dif, slk, dbf, html, json); csv, tsv, prn, dif, slk and dbf write one sheet: `sheet`, default the active one. csv is UTF-8 with a BOM |
| `sheet.stats` | `{ id, sheet, ranges: [Range] }` | `{ sum, average, count, numbers, min, max }` (status bar) |
| `sheet.chartRefs` | `{ id, sheet, chart: id }` | the series of a chart one by one, in the form of `seriesRefs` (for the "Select data" window) |
| `sheet.evaluate` | `{ id, sheet, formula }` | `{ v, d }` |
| `sheet.find` | `{ id, query, sheet?: n (omit = all), matchCase, wholeCell, formulas, regex }` | `[{ sheet, r, c }]` (row order within each sheet); without `formulas` the display text is searched |
| `sheet.replace` | `{ id, query, replacement, …same flags, cells?: [{sheet,r,c}], label? }` | `Delta` (+ `count` = replacements made); one undo step. Formula cells change only with `formulas: true` |
| `sheet.functions` | `{ lang }` | `[{ name, category, syntax, description }]` (ko or en text) |
| `sheet.formatSample` | `{ value, numFmt }` | display text (the format dialog's preview) |
| `sheet.text` | `{ id, sheet, range }` | TSV text of the range's display values (copy to the OS clipboard) |
| `sheet.parseClipboard` | `{ text }` | `[[string]]` (TSV/CSV/HTML table → rows) |
| `sheet.goalSeek` | `{ id, sheet, set: "B5", to: number, change: "B1" }` | `{ ok, value, result, iterations }` — the input for `change` that makes `set` reach `to` (nothing changes; the page applies `value` with `set`) |
| `sheet.file` | `{ id, path? }` | `Delta` or null — where the workbook is kept (path or name; empty: nowhere yet), for `CELL("filename")` |
| `sheet.calculate` | `{ id, again? }` | `Delta` — calculates everything; with `again` outside data is asked for anew |
| `sheet.links` / `sheet.linkUpdate` | `{ id }` / `{ id, book, target?, name, data }` | the linked workbooks `[{ book, target, uses, read }]` / `Delta` after reading one anew |
| `sheet.statistics` | `{ id }` | counts of sheets, cells, formulas, tables, charts … |
| `sheet.columnLooks` | `{ id, sheet, range, col }` | the fills, text colours and icons in a filter's column |
| `sheet.listItems` / `sheet.invalid` | `{ id, sheet, r, c }` / `{ id, sheet }` | what the list of a cell offers / the cells that break their validation |
| `sheet.pivotFields` | `{ id, sheet, source? , pivot?: id or Pivot }` | `{ fields, items: [[text]], labels: [[text]], kinds: [text\|number\|date], by: [unit or null], limits: [{ start, end, step } or null], calc }` — the source's fields and the grouped ones, their items as filters keep them and as they are shown |
| `sheet.pivotCell` | `{ id, sheet, r, c }` | what a cell of a pivot table is: `{ id, kind: item\|total\|value\|field\|caption\|page\|none, field, axis, by, base, outer, item, calc, collapsed, value, path }` (null outside) |
| `sheet.pivotFolds` | `{ id, sheet }` | `{ folds: [{ id, r, c, field, item, collapsed }], menus: [{ id, r, c, fields, on }] }` — the buttons the page draws on the cells |
| `sheet.pivotStyles` | `{}` | every built-in pivot style with the colours of its swatch |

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
shapes       { sheet, set?: [Shape], remove?: [id], order?: [id] }   shapes over the cells (one undo step): new or changed ones, the ones gone, what lies over what
image        { sheet, id, image | null }   a floating picture; crop, shape, bright, contrast, opacity, rot, flipH, flipV, line and shadow as on a slide
cellImage    { sheet, r, c, src, alt, sizing?, h?, w? }   a picture in a cell; sizing 0 fit, 1 fill, 2 natural size, 3 h × w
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
pivot        { sheet, id, pivot: Pivot | null }     refreshPivot { sheet?, id? (all) }
pivotGroup   { sheet, id, field, by: unit | [units], start?, end?, step? }   or   { sheet, id, field, items: [text], name? }
pivotUngroup { sheet, id, field, items? }           pivotExpand { sheet, id, field, item? (all), collapsed }
pivotMoveItem { sheet, id, field, item, by: -1 | 1 }   pivotDetail { sheet, id, r, c }   (the records behind a value, on a new sheet)
scenario     { sheet, index | null, scenario: Scenario | null }   showScenario { sheet, index }   scenarioSummary { sheet, result: [cells] }
dataTable    { sheet, range, rowInput?: "E1"|{r,c}, colInput?, remove? }
protectSheet { sheet, password?, allow: {…} }   unprotectSheet { sheet, password? }
protectBook  { password?, structure }           unprotectBook { password? }
calc         { calc: { mode: auto|autoNoTable|manual, iterate?, maxIter?, maxChange?, asShown?, … } }   calculation settings of the workbook; the given ones change
rich         { sheet, r, c, runs: [{ at, ...Style }] }   parts of a text with a look of their own
values       { sheet, ranges }       formulas become the values they show
links        { book, target? }       a linked workbook: another file, or (without target) its formulas become values
changes      { on?, accept?: [id] | "all", reject?: [id] | "all", clear?, macros?: [{ name, what: added|changed|removed }], author?, time? }   recorded changes
             (cells, lines, sheets, `format` with the old `looks`, `macro`; a deleted sheet is `kept` in its change)
view         { sheet, headings?, zeros?, rtl?, background?, headerPics?: { LH|CH|RH|LF|CF|RF[FIRST|EVEN]: { src, w, h } } }  (an undo step only for background and headerPics; hfpics.rs)     refStyle { r1c1 }
sheetSize    { sheet, colWidth?, rowHeight? }   the defaults
namedView    { name, do: save|show|delete, rows?, page? }
openRange    { sheet, index?, range: { name, ranges, password? } | null }   a range that stays open on the protected sheet   unlockRange { sheet, index, password }
autoOutline  { sheet }   groups from the formulas that sum up the rows or columns beside them
```

`copy` has more (`paste.rs`): `from` may be several ranges, `what` is also `formulasFormats`, `valuesFormats`, `valuesStyles`, `comments`, `validation` or `allWidths`, and there
are `visible` (leaves hidden rows out), `math: add|subtract|multiply|divide` and `link` (formulas that point at the source).
`sort` keys: `{ col | row, asc, custom?, on?: fill|font|icon, look? }` (`row` sorts from left to right).
Filter criteria (`filters.rs`): `{ values, dates?: [{ y, m?, d? }] }`, `{ top: n, bottom?, percent? }`, `{ average: above|below }`, `{ period }`, `{ fill | font | icon }` and the conditions above.
`sheet.find` also takes `notes`, `wild` (`*`, `?`, `~`) and `like: { sheet, r, c }` (only cells formatted like that one).
`border` presets also: `insideH`, `insideV`, `diagDown`, `diagUp`.

Recorded changes (`changes.rs`, `book.misc.changes`): `{ on, next, list: [{ id, kind, sheet, r, c, n, old, new, author, time, state }] }`. Kinds: `cell`, the lines and
sheets that came, went or were renamed, `format` (with the looks from before), `macro`; from other programs also `moveCells` (`old` → `new`), `note` (`old`: add or delete)
and `name` (`name`, `old` → `new`). In .ods they are `table:tracked-changes`, in .xlsx the parts `xl/revisions` (`io/xlsx/revisions.rs`), in .xls the streams
`Revision Log` and `User Names` (`io/xls_revisions.rs`; looks and names have no place there). `io/journal.rs` puts them in the order and the coordinates of a journal: a
rejected change is followed by its reverse, an accepted one is on the list of reviewed ones. What a journal cannot say (the cells of a deleted sheet, macros, and all
of it when the workbook has formatted tables or threaded comments, which a shared .xlsx may not have) goes into our own part, which counts while the journal is the one it was saved with.

Outline: `rowLevels`/`colLevels` map line → level (1‥8), `collapsedRows`/`collapsedCols` hold the summary line of each collapsed group (after the group when
`summaryBelow`/`summaryRight`, before it otherwise); the hidden detail lines are in `hiddenRows`/`hiddenCols`.

`SparkGroup`: `{ "type": "line|column|winLoss", "color", "negColor"?, "markers"?, "high"?, "low"?, "first"?, "last"?, "negative"?, "items": [{ "r", "c", "data": "A2:F2" }] }`,
and `weight`, `axis`, `axisColor`, `rtl`, `empty: gap|zero|span`, `hiddenData`, `minType`/`maxType: individual|group|custom` with `min`/`max`, `dateAxis` (a range; the
values are then `{ v, x }`), `firstColor`, `lastColor`, `highColor`, `lowColor`. Data in hidden rows and columns is left out unless `hiddenData` is set.
The sheet carries the computed `sparkValues` (one array per group, one per item); the delta sends `sparkValues: [{ sheet, values }]` when they change.

`Shape` (`sheet.shapes`): an element of a slide (`El` in crates/slidecore/API.md, in points from the sheet's top-left corner) with, on a sheet,
`"anchor"`: `""` (moves and sizes with the cells) | `"oneCell"` (moves) | `"absolute"`, `"textLink"?`: `"=Sheet1!$A$1"` (its text is that cell's), `"z"` (what
lies over what, with the pictures), `"noPrint"?`, `"unlocked"?` (may be changed on a protected sheet). `sheet.texts { id }` → `[{ sheet, r, c, text }]`, the typed
texts of every sheet (for the spelling check). A cell with a picture has `k: "img"` and `img: { src, alt, sizing, h, w, cell: true }`.

`Pivot` (`pivot.rs`, `pivot/*.rs`): `{ id, name, source: "Sheet1!A1:D20", r, c, rows: [field], cols: [field], values: [PivotValue], filters: [{ field, items: [text] | null,
days?: [first, last], period? ("thisMonth" …) }], rowTotals, colTotals, subtotals, form?: "compact"|"outline" (none: tabular), repeatLabels?, subtotalsTop?, blankRows?, valuesOnRows?, valuesAt?,
emptyText?, errorText?, style?: { name, rowHeaders, colHeaders, rowStripes, colStripes }, fields?: [PivotField], groups?: [PivotGroup], calc?: [{ name, formula, field? }],
slicerFields?: [field], range (computed) }`. Fields are named by the source's header row. A filter on a field that is on neither axis stands above the table, except
for `slicerFields`, which only a slicer or timeline filters. The cells are ordinary values; `refreshPivot` works them out again. A pivot table refuses to overwrite
other cells, its own source or another pivot table. Charts on it (`Chart.pivot`) follow every change.

- `PivotValue`: `{ field, func: sum|count|average|min|max|product|countNums|stdDev|stdDevp|var|varp, name, showAs?, baseField?, baseItem?, numFmt? }`; `showAs`: grand, row,
  col, parentRow, parentCol, parent, pctOf, diff, pctDiff, running, pctRunning, rankAsc, rankDesc, index; `baseItem` may be `@previous` or `@next`.
- `PivotField`: `{ field, caption?, sort?: asc|desc|manual, sortBy? (a value's place; sorted by its grand totals), sortAt?: [{ field, item }] (the column or row whose value sorts instead), order?, label?: { op, a, b? }, value?: { op, a, b?, by? },
  top?: { n, kind: items|percent|sum, bottom?, by? }, subtotals?: [] | ["auto"] | [func], collapsed?: [item] }`.
- `PivotGroup`: `{ name, field, by: number|seconds|minutes|hours|days|months|quarters|years|items, start?, end?, step?, groups?: [{ name, items }] }`. A group with the
  name of its field takes the field's place; others are fields of their own. Items of date groups are kept in English ("Jan", "Qtr1", "1-Jan") and shown in the
  workbook's language.
- `calc`: without `field` a calculated field (a formula over the sums of fields), with one a calculated item (a formula over the items of that field). Names with
  other characters than letters and digits stand in single quotes.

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

### More functions: securities, database, Bessel, complex, smoothing, grouping, regular expressions, pictures

- Securities (`eval/bond.rs`): ACCRINT, ACCRINTM, AMORDEGRC, AMORLINC, COUPDAYBS, COUPDAYS, COUPDAYSNC, COUPNCD, COUPNUM, COUPPCD, DISC,
  DURATION, INTRATE, MDURATION, ODDFPRICE, ODDFYIELD, ODDLPRICE, ODDLYIELD, PRICE, PRICEDISC, PRICEMAT, RECEIVED, YIELD, YIELDDISC, YIELDMAT.
  Day-count bases 0 (US 30/360), 1 (actual/actual), 2 (actual/360), 3 (actual/365), 4 (European 30/360); coupon dates step back from
  maturity by 12/frequency months and keep the end of month. Yields are solved by Newton's method with a bisection fallback.
- Database (`eval/db.rs`, category `database`): DAVERAGE, DCOUNT, DCOUNTA, DGET, DMAX, DMIN, DPRODUCT, DSTDEV, DSTDEVP, DSUM, DVAR, DVARP.
  The field is a heading or a column number; criteria rows are OR, cells in a row AND; plain text criteria match by prefix, `=text` exactly.
- Engineering: BESSELK, BESSELY; IMSIN, IMCOS, IMTAN, IMCOT, IMSEC, IMCSC, IMSINH, IMCOSH, IMSECH, IMCSCH, IMLOG10, IMLOG2.
- Statistics (`eval/ets.rs`): FORECAST.ETS, FORECAST.ETS.CONFINT, FORECAST.ETS.SEASONALITY, FORECAST.ETS.STAT — additive (AAA) triple
  exponential smoothing; the timeline is sorted and must have a constant step; gaps are interpolated (or zero); the season length is found
  from the autocorrelation of the detrended series (1 = none found); alpha, beta and gamma minimise the squared one-step errors. The
  confidence interval is z × RMSE × sqrt(1 + Σ c_j²), c_j = alpha(1 + j·beta) + gamma·[j a whole number of seasons].
- Grouping (`eval/group.rs`): GROUPBY, PIVOTBY (headers 0–3 or detected, totals and subtotals ±1/±2, sort by result column, filter array,
  PIVOTBY's `relative_to`: 0 column totals, 1 row totals, 2 grand total, 3 and 4 the parent groups), PERCENTOF, TRIMRANGE
  (also written `A1:.B9`, `A1.:B9`, `A1.:.B9`). Nested groups have subtotals at every level, `field_relationship` is followed, and several functions come as `HSTACK` or `VSTACK`. The function argument is a LAMBDA or a function name alone (`SUM`, `PERCENTOF`), which
  evaluates to a lambda calling that function; files store such names as `_xleta.NAME`.
- Text (`eval/more.rs`): REGEXTEST, REGEXEXTRACT (modes 0 first, 1 all, 2 groups), REGEXREPLACE (occurrence 0 all, n, −n from the end),
  ASC, DBCS (including katakana and voiced marks), BAHTTEXT, ENCODEURL, FILTERXML (paths `/a/b`, `//b`, `*`, `..`, `@attr`, `text()`,
  `[n]`, `[last()]`, `[@a='v']`, `[child='v']`), WEBSERVICE.
- Data from outside (`eval/extra.rs`): WEBSERVICE, IMPORTTEXT and IMPORTCSV never reach the network or a disk themselves. `sheet.outside { id }` gives what
  formulas ask for, `[[kind, key]]` (`web`, `file`); the page asks the user, fetches, and answers with `sheet.outsideData { id, answers: [{ kind, key, text | error }] }`.
  Until then a cell keeps the value of the file. STOCKHISTORY asks `stock` (key: its arguments joined by `|`): the page fetches the quotes from a public
  quote service that needs no key when online and answers CSV rows; offline (or refused) it sends no answer and the cell keeps its value. TRANSLATE asks
  `translate` (key `from|to|text`): the page asks the AI connection of the settings, and without one sends no answer. Cube functions, RTD and DDE keep the
  file's value. CALL and REGISTER.ID are not supported on purpose: they would run code of native libraries named in a file, which is not safe; they give #NAME?.
- PHONETIC(ref) gives the phonetic guides of the cells of `ref` (row by row): the text with each read part replaced by its reading in the sheet's kana
  (see "Phonetic guides" below), the text itself where a cell has none.
- References: sheets in a row (`Jan:Dec!A1`), unions, intersections, `@`, R1C1 (the page's style; `formula/r1c1.rs`), and cells of other workbooks (`[Book.xlsx]Sheet1!A1`,
  `links.rs`), whose last values are kept in the file. The other functions of both standards are in `eval/extra.rs` (East Asian and Thai texts, GETPIVOTDATA, OpenFormula's own).
- IMAGE(source, [alt_text], [sizing], [height], [width]): `source` is an `http(s):` or `data:image/` address. The cell's value is a picture:
  its `Cell` JSON has `"k": "img"`, `"v"`/`"d"` the alternative text and `"img": { "src", "alt", "sizing", "h", "w" }`; the grid draws the
  picture (sizing 0 fit, 1 fill, 2 original size, 3 the given size) and shows the text until it loads. Saved files carry the alternative
  text as the cached value.
- Files: the newer names get the `_xlfn.` prefix in xlsx and read back; ASC, DBCS and BAHTTEXT have function numbers in xls (the
  database functions already had theirs).

## Files

- **xlsb** (`io/xlsb`): the parts with records become the XML of an .xlsx package and go through the .xlsx reader, and the other way round when saving, so both formats have the same
  features. Pivot tables, slicers, time lines, connections, sparklines, pictures in cells and the newer ends of data bars have no record here: the .xlsx package goes along as
  `myomnidocs/more-<checksum>.xlsx` and counts as long as the other parts are unchanged. Pivot tables that another
  program saved in this format are read from its records (`xlsb/pivot.rs`: cache definition, cache records, table) like those of .xlsx.
- **xlsx** (also xlsm/xltx read): values, formulas (kept as text and recalculated), shared strings, styles (fonts, fills, borders, alignment, number formats), merges,
  column widths/row heights, hidden rows/cols, freeze panes, sheet tab colours, defined names, conditional formats, data validation, comments, hyperlinks,
  auto-filter, images and charts (bar/column/line/area/pie/doughnut/scatter/radar, read and write as real DrawingML charts).
  Also outline levels, sheet and workbook protection, scenarios, sparklines (extension list), data tables and pivot tables (`io/xlsx/pivot_*.rs`: a pivot cache with
  records, groups and calculated fields and items, and a pivot table part with every setting above; a table over data outside of the workbook gets the records of its cache on a hidden sheet `PivotData`, `io/pivot_records.rs`; timelines as timeline parts; the computed cells are written too, so a reader without pivot support still shows the table).
  A file written by `sheet.save` must open without a repair prompt in the common spreadsheet programs.
- **ods**: values, formulas (OpenFormula ↔ A1 syntax), styles, merges, widths, outline groups, sheet and workbook protection with the allowed
  actions (`table-protection`), pivot tables as data pilot tables (`io/ods_pivot.rs`: fields, functions, shown and folded items, sort, top items,
  groups, subtotals, outline forms, values shown as a share, difference, running total or index; what the format has no place for — calculated fields and items,
  label and value filters, styles, timelines … — in `omni:pivot`, used while the native part is unchanged) and scenarios as hidden scenario tables (`table:scenario`) after their sheet (`io/ods_features.rs`). Sparklines are written as
  `calcext:sparkline-groups` (`io/ods_spark.rs`). Data tables have no OpenDocument form: other programs see their cell values, this one our own data.
- **xls** (BIFF8): read and written on every platform by `io::xls_read` and `io::xls_write` (a compound file with the workbook stream; files in
  older BIFF versions are read by the fallback readers: `calamine` on the desktop, `xls_lite` in WebAssembly). Both ways: values, formulas (decoded
  from and encoded to their tokens, with shared and array formulas on reading; a formula the format cannot hold is written as its value), styles
  (fonts, fills, borders, alignment, number formats, locked/hidden), the colour palette, merges, widths, heights, hidden lines, outline levels,
  frozen panes, zoom, gridlines, tab colours, hidden sheets, defined names, cell notes, hyperlinks, conditional formats (cell-value and formula
  rules; text, blank, duplicate, top/bottom and average rules are written as the equivalent formula rule), data validation, the auto-filter
  (up to two conditions per column), sheet protection with its password and allowed actions, workbook protection, and pictures (PNG, JPEG).
  Shapes are drawing shapes (`xls_write/shapes.rs`, `xls_read/objects.rs`, `xls_read/outline.rs`, adjust values `xls_adjust.rs`): presets by
  their shape type, other outlines, ink and diagrams as paths, text boxes with a font per run (one alignment for the whole text), groups,
  connectors with what they hold on to, decorative text, text linked to a cell; equations go in as their source text. Form controls are
  the format's own (`xls_write/controls.rs`): link, range, numbers, groups of option buttons, and the macro a control, shape, picture or chart runs.
  Charts are chart substreams in the sheet's drawing (`xls_write/chart.rs`, `xls_read/chart.rs`), pivot tables SXVIEW records with their cache
  in the `_SX_DB_CUR` storage (`pivot.rs`; groups, calculated fields and items, sorting, top items, values on rows and shown as something else), colour scales, data bars and icon sets CF12 records, with CFEX for what the older rules lack
  (`cf12.rs`). `sheet.save` with format `xls` takes `chartPictures: [{ sheet, id, src }]`: pictures drawn by the page, used only for the chart
  kinds BIFF8 does not have, `cameraPictures` (see below) for linked pictures, written as pictures of their range, and `pictures`: PNG versions of GIF, SVG and WebP pictures (the originals go into our own stream). Everything else of the model (sparklines, slicers, queries, scenarios, data tables, newer charts, ...) goes
  into the stream `OmniSheetParts` (`xls_extras.rs`), which other programs ignore. It is put back on reading only while the SHA-256 of the
  workbook and cache streams is the one it was saved with. A pivot table over data outside of the workbook
  gets the records of its cache on a hidden sheet, a chart over such cells the values the file keeps.
- **fods**: the same as one XML file (`io/ods_flat.rs`). **xml**: the XML spreadsheet form of 2003 (`io/xml_sheet.rs`); any other XML is read as records.
- **prn, dif, slk, dbf** (`io/plain.rs`): one sheet; values and, in slk, formulas. dbf is read and written with its field types.
- Files as objects (a `Shape` of type `"object"`: `file` its name, `src` its bytes, `media.poster` its picture; as on a slide): xlsx `xl/embeddings` with
  `oleObjects`, an old drawing shape and a hidden stand-in in the drawing part (`xlsx/objects.rs`; an object in a group is written after the group), xlsb the
  same parts with its own records, xls a picture object and a storage `MBDxxxxxxxx`, ods `draw:object-ole`. An object of a kind not known here keeps its storage
  under the name `<kind>.ole`. Links to files elsewhere stay pictures.
- Password-protected files: `pkg.lock` / `pkg.unlock` (`omnicore/src/lock.rs`, `lock_parts.rs`, `docscore/src/crypt_odf.rs`). Read: xlsx family (agile and standard), xls (XOR, RC4 and CryptoAPI), ods (AES-256 with
  PBKDF2, Blowfish, AES-256-GCM with Argon2id). Written: xlsx family and ods (AES-256, PBKDF2), xls (CryptoAPI RC4 with 128 bits, the
  strongest that format has; `lock_xls.rs`; its macros stay in the clear).
- **csv/tsv**: UTF-8 (with or without BOM), UTF-16 and EUC-KR/CP949 detected; quoted fields; separator sniffing for `.txt`.
- **html**: one `<table>` per sheet, styled.
- **json**: the engine's own lossless form (the `Book` model plus `"format": "sheetcore", "version": 1`) — for tests and the session store.

## Formatted tables and slicers

`Sheet.tables` (each with a computed `look`) and `Sheet.slicers` (each with computed `items`) come with the sheet; `sheet.tableStyles`
returns every built-in style (`TableStyleLight1`‥21, `TableStyleMedium1`‥28, `TableStyleDark1`‥11) with its look.

- `Table`: `{ name, range, header, totals, columns: [{ name, total?, totalLabel?, formula? }], style, bandedRows, bandedCols, firstCol,
  lastCol, filterButton, filter: { "<sheet column>": criteria } }`. `look`: `{ headerFill, headerColor, band, band2, colBand, bodyColor,
  totalFill, border, headerBorder, totalBorder, emphasisFill }` (colours or null). `total`: none|sum|average|count|countNums|max|min|stdDev|var|custom;
  the total row holds `=SUBTOTAL(1xx,[Col])` (109 sum, 101 average, 102 countNums, 103 count, 104 max, 105 min, 107 stdDev, 110 var).
- `Slicer`: `{ id, name, table? | pivot? (pivot id), more?: [pivot ids it filters as well], field, caption, x, y, w, h, columns, style, multi?, timeline?: { level:
  years|quarters|months|days } }`; computed `items`: `[{ text, selected, has }]`, `by` (the unit of a grouped field) and, for a timeline, `span`: `{ min, max, days: [first, last] | null }`.
- Ops:
  - `tableCreate { sheet, range, headers, style?, name? }` — without headers a header row is inserted above. Tables may not overlap each
    other, pivot tables, merged cells or the sheet filter.
  - `tableUpdate { sheet, table, patch: { name?, style?, bandedRows?, bandedCols?, firstCol?, lastCol?, filterButton?, header?, totals? } }` —
    a new name is changed in every formula and slicer.
  - `tableResize { sheet, table, range }` (same header row), `tableTotal { sheet, table, col, total, label? }`, `tableRow { sheet, table, at, n }`
    (n > 0 inserts, n < 0 deletes table rows only), `tableFilter { sheet, table, col, criteria | null }` (criteria as `filterColumn`),
    `tableConvert { sheet, table }` (the look goes into the cells' styles, structured references become plain ones), `tableDelete { sheet, table }`.
  - `slicer { sheet, id, slicer | null }` (add, change, or delete — the last slicer of a field also clears its filter),
    `slicerSelect { sheet, id, items | null }` (null: everything), for a timeline `slicerSelect { sheet, id, days: [first, last] | null }` (serials or ISO days).
  - `set` next to a table: right under it (no total row) or right of it, the table grows; a formula in an otherwise empty data column (or in
    a calculated column) fills the column and becomes its `formula`. Typing in a header cell renames the column (and the references to it).
- Formulas: `Table1[Col]`, `Table1[]`, `Table1[#All]`, `[#Data]`, `[#Headers]`, `[#Totals]`, `[#This Row]`/`[@Col]`, `[[#Headers],[Col]]`,
  `[[A]:[C]]`, `[@[Two words]]`, a bare table name (= `Table1[]`). The page sees `[@Col]` inside the table; files get
  `Table1[[#This Row],[Col]]` with the table name, as the format stores them. Each reference is bound to a plain range (`TableRef.bound`)
  after every batch and on load; an unknown table or column gives `#REF!`.
- Files: xlsx `xl/tables/tableN.xml` both ways (`tableColumns` with `totalsRowFunction`/`totalsRowLabel`/`calculatedColumnFormula`,
  `tableStyleInfo`, `autoFilter` with the table's filter); ods `table:database-range` (range, header, filter buttons; the rest of the table as
  `omni:table` JSON); xls a styled range with an auto-filter (when the sheet has none). Slicers: xlsx real
  slicers and slicer caches (of tables and of pivot tables); ods in an attribute of our own (other programs do not show them); xls in
  the stream `OmniSheetParts`.

## Data analysis: Solver, analysis tools, Flash Fill, Fill Series, advanced filter, Consolidate

Modules: `solver.rs` (the Solver), `analysis.rs` (the analysis tools and their distributions), `flashfill.rs` (learning text programs),
`anaops.rs` (the ops and methods below, custom lists).

- `Sheet.solver`: the sheet's Solver model, or absent. `SolverModel`: `{ objective: "B7", goal: max|min|value, value, variables: "B2:B4,D2",
  constraints: [{ left, op: <=|>=|=|int|bin|dif, right }], nonNegative, method: auto|simplex|grg|evo, precision, maxIterations, maxTime (s, 0 = none),
  intTolerance (%), multistart, seed, population (evo, 4‥2000), mutation (evo, 0‥1), noImprove (evo, s without a better member, 0 = no limit) }`.
  - `evo` (evolutionary): a genetic search for models that are not smooth: tournament choice, blend crossover, mutation (small steps or a new value),
    the best tenth carried over, a penalty that ranks every feasible member first. Variables without bounds get a box around their start; `int`/`bin`
    stay integers; a `dif` group stays a permutation. The same seed gives the same answer. It stops at the iteration or time limit, after `noImprove`
    seconds or 200 generations without a better member. xlsx keeps the options as `solver_eng` 3, `solver_ssz`, `solver_mrt`, `solver_nwt`. `left` may be a range; `right` a number, a cell or a range of the same size.
  - Linear models are detected by finite differences on a scratch copy (two points per variable) and solved with a two-phase simplex;
    others with an augmented Lagrangian whose inner steps are projected gradients (Barzilai–Borwein steps, backtracking), optionally from
    several random starts. `int`/`bin` constraints use branch and bound; `dif` (all different, n ≤ 7 per group, 5040 combinations in all) tries the permutations of 1‥n.
  - Files: json (`solver` of the sheet) and xlsx (the hidden, sheet-local names `solver_opt`, `solver_typ`, `solver_val`, `solver_adj`,
    `solver_num`, `solver_lhsN`, `solver_relN` (1 ≤, 2 =, 3 ≥, 4 int, 5 bin, 6 dif), `solver_rhsN`, `solver_neg`, `solver_eng`, `solver_lin`,
    `solver_pre`, `solver_itr`, `solver_tim`, `solver_tol`, `solver_msl`, `solver_rsd`, `solver_ver`, as the spreadsheet program writes them).
    ods and xls do not keep the model.
- Methods:
  - `sheet.solve { id, sheet, model? }` → `{ status: optimal|converged|infeasible|unbounded|limit, found, message, objective, original, linear,
    iterations, cells: [{ sheet, r, c, cell, value }] }`. Nothing changes (the sheet's model is used when `model` is absent).
  - `sheet.flashFillPreview { id, sheet, r, c }` → `{ fills: [{ r, text }] }`: what Flash Fill would write into column `c`.
  - `sheet.setLists { lists: [[item, …], …] }`, `sheet.lists {}` → `{ lists }`: the user's custom lists (process-wide; used by autofill).
- Ops:
  - `solverModel { sheet, model | null }` keeps or clears the model.
  - `solve { sheet, model?, keep = true, reports: [answer|sensitivity|limits] }` solves, keeps the model, puts the solution into the variable
    cells (`keep`), and adds report sheets ("Answer Report 1", "Sensitivity Report 1", "Limits Report 1"; Korean names in Korean) after the sheet.
  - `analysis { sheet, tool, params, output: newSheet|range, at?, sheetName? }` writes a tool's table (values, with bold headings, percent
    formats and charts over the output) to a new sheet after `sheet` (named after the tool) or from the cell `at` ("D1", "Sheet2!A1").
    `params`: `input`, `input2`, `grouped` (columns|rows), `labels`, `alpha` and per tool:
    - `descriptive` (`summary`, `confidence` %, `kthLargest`, `kthSmallest`), `histogram` (`bins` range or automatic, `pareto`, `cumulative`,
      `chart`), `correlation`, `covariance` (population), `regression` (`input` = Y, `input2` = X columns, `zeroConstant`, `confidence`,
      `residuals`, `standardized`, `lineFit` = a scatter chart per X);
    - `tTestPaired`, `tTestEqual`, `tTestUnequal` (`difference`; Welch's df rounded), `zTest` (`variance1`, `variance2`), `fTest`;
    - `anova1`, `anova2` (without replication), `anova2rep` (`rows` per sample; the range has labels);
    - `movingAverage` (`interval`, `stdErrors`, `chart`), `smoothing` (`damping`, forecast = (1 − damping)·actual + damping·previous);
    - `random` (`variables`, `count`, `distribution` uniform|normal|bernoulli|binomial|poisson|patterned|discrete, `p1`, `p2`, `from`, `to`,
      `step`, `repeatNumber`, `repeatSequence`, `values` = a value/probability range, `seed`), `sampling` (`method` periodic|random, `period`,
      `count`, `seed`), `rank` (rank and PERCENTRANK.INC), `fourier` (2ⁿ ≤ 4096 numbers or complex texts, `inverse`; complex results as text).
  - `flashFill { sheet, r, c }` fills the empty cells of column `c` in the block around row `r` from the examples typed in it. Programs join
    constants and pieces of the neighbouring columns' shown text (whole, a field between separators, a run of letters or digits, an initial,
    a prefix or suffix) with a case change; the cheapest program that reproduces every example wins. No pattern → `invalid:`.
  - `fillSeries { sheet, range, series: rows|columns, type: linear|growth|date|autofill, unit: day|weekday|month|year, step, stop?, trend }`:
    the leading filled cells of each line are the start; `trend` fits a line (or an exponential for growth) through them; one start cell
    with a stop value fills as far as the stop value.
  - `advancedFilter { sheet, range, criteria?, copyTo?, unique, clear? }`: criteria rows are ORed, cells in a row ANDed; a header that names a
    list column takes COUNTIF-style criteria (plain text means "begins with"); a formula under a blank or unknown header is evaluated for each
    row as written for the first data row. In place hides the other rows (`clear` shows them); `copyTo` copies the matching rows (the
    columns named in its first row, or all of them).
  - `consolidate { sheet, at, sources: ["Sheet1!A1:C9", …], func: sum|count|average|max|min|product|countNums|stdev|stdevp|var|varp,
    topRow, leftColumn, links }`: by position, or by the labels of the top row / left column (merged in order of appearance); `links` writes
    formulas such as `=SUM(Sheet1!$B$2,Sheet2!$B$3)` instead of values.
  - Autofill (`fill`) continues a user list when every source text is one of its items.

## Charts: more kinds, chart elements, pivot charts

Module `chartx.rs` (what the core computes for the newer kinds and options, pivot charts); `io/xlsx/chartx.rs` and `io/ods_charts.rs`
(files). The page draws every kind with `src/office/chartx.js`.

- `Chart.type` also takes `columnPercent`, `barPercent`, `lineStacked`, `linePercent`, `areaPercent`, `combo`, `stockHLC`, `stockOHLC`,
  `histogram`, `pareto`, `boxWhisker`, `waterfall`, `funnel`, `treemap`, `sunburst`, `bubble`, `radarFilled`, `heatmap`, `pieExploded`.
  Stock charts take their series in the order (open,) high, low, close; a bubble chart takes series pairs (Y, size) with X from the
  categories; treemap and sunburst take the leading text columns of `data` as the levels of the hierarchy (outermost first, blank cells
  repeat the item above).
- Chart options are extra fields of `Chart`, kept as they are (json saves them unchanged):
  - `seriesOptions: [{ type?: column|line|area, secondary?, color?, marker?: bool, smooth?, trendline?: { type: linear|exponential|logarithmic|
    polynomial|power|movingAverage, order? (2-6), period?, forward?, backward?, showEquation?, showR2?, name? }, errorBars?: { type: fixed|
    percent|stdDev|stdErr|custom, value?, plus?, minus? (a range "D2:D9" or a list "1, 2, 3"), direction?: both|plus|minus } }]` (index = series);
  - `dataLabels: true | { value?, category?, series?, percent?, position?: center|inside|outside|above|below, numFmt? }`;
  - `axes: { value?, category?, secondary?: { min?, max?, major?, log? (base), reverse?, numFmt?, title?, gridlines? } }`;
  - `binning: { mode?: auto|width|count, width?, count?, overflow?, underflow? }` (histogram, Pareto), `box: { quartiles?: inclusive|exclusive,
    mean?, outliers? }`, `totals: [point index]` (waterfall), `fill`, `plotFill` (colours);
  - `pivot: "<pivot id>"`: a pivot chart. The core sets `data` to the pivot table's body (series-name row through the last item row, the
    innermost row-label column through the last data column before the grand totals) whenever the chart op runs and whenever the pivot
    table is drawn again (refresh, field changes), and keeps `pivotSkip` (points of subtotal rows, left out of `series`).
- Computed with `categories`/`series`: `computed: { levels?: [[text]] (treemap, sunburst), errors?: { "<series>": { plus: [n], minus: [n] } }
  (custom error bars) }`. The chart op and the json loader drop `categories`, `series` and `computed`.
- xlsx: classic chart parts for every kind with a classic form — percent-stacked groupings, combo charts (one chart group per type, the
  secondary groups on axes 500000003/4), `stockChart` with high-low lines (and up-down bars for OHLC), `bubbleChart`, filled `radarChart`,
  `surfaceChart` seen from above (heat map), `explosion` (exploded pie), `trendline`, `errBars`, `dLbls`, axis `scaling`/`majorUnit`/
  `numFmt`/`title`/gridlines, chart and plot-area fills, markers and `smooth` — written and read back. Histogram, Pareto, box and whisker,
  waterfall, funnel, treemap and sunburst are written as `xl/charts/chartExN.xml` (`cx:chartSpace`, content type
  `application/vnd.ms-office.chartex+xml`, relationship `…/2014/relationships/chartEx`) inside `mc:AlternateContent` (`Requires` cx1, or
  cx2 for funnel) whose fallback is a classic chart of the same data, and read back from either part. Every classic part also carries the
  chart's JSON in a `c:ext` of our own, so this program restores charts exactly.
- ods: each chart is a `draw:frame` in `table:shapes` with an embedded `Object N` (office:chart: bar, line, area, circle, ring, scatter,
  bubble, radar, filled-radar, stock, surface classes; stacked/percentage/vertical; per-series `chart:class` and `chart:attached-axis` for
  combos; `chart:regression-curve`, `chart:error-indicator`, data-label properties, axis scaling and titles, wall and chart fills) plus the
  chart's JSON in `omni:chart` on the frame. Kinds without an ODF class are written as bar charts of their data.
- xls: real charts for the kinds BIFF8 has; the newer ones go in as pictures (`chartPictures`) and come back as charts from `OmniSheetParts`.

## Formula auditing and page layout

Modules: `audit.rs` (precedents and dependents, the steps of a formula, error checking, Go To Special, the methods below),
`pagesetup.rs` (the page setup, cutting a sheet into pages, headers and footers, the printed pages as HTML, the setup ops),
`pagefiles.rs` (the page setup in xlsx, ods and xls).

- `Sheet` gains `page` (below), `showFormulas` (cells show their formulas; a view setting, not an undo step) and
  `ignoredErrors: [{ r, c, kind }]`.
- `page`: `{ landscape, paper (A4|A3|A5|B4|B5|Letter|Legal|Tabloid), margins: { left, right, top, bottom, header, footer } (inches),
  centerH, centerV, scale (10‥400 %), fit, fitWidth, fitHeight (pages; 0 = as many as needed), pageOrder (downThenOver|overThenDown),
  gridlines, headings, blackWhite, draft, firstPage?, headerFooter: { oddHeader, oddFooter, evenHeader, evenFooter, firstHeader, firstFooter,
  differentOddEven, differentFirst, scaleWithDoc, alignWithMargins }, printArea: [Rect], titleRows?: [r1, r2], titleCols?: [c1, c2],
  rowBreaks: [row], colBreaks: [col] }`. A break is the first row / column of the next page. Header and footer texts use the codes
  `&L &C &R` (sections), `&P` (`&P+1`, `&P-1`), `&N`, `&D`, `&T`, `&F`, `&A`, `&B &I &U &S &X &Y`, `&&`; font codes are kept and skipped.
- Ops:
  - `pageSetup { sheet, setup }` — the fields given replace the current ones (`margins` and `headerFooter` field by field).
  - `printArea { sheet, mode: set|add|clear, ranges }`, `printTitles { sheet, rows: [r1, r2] | null, cols: [c1, c2] | null }`.
  - `pageBreak { sheet, mode: insert|remove|reset|move, r?, c?, axis?, from?, to? }` — insert: rows above / columns left of (r, c);
    move: one break to another row / column (`to` 0 removes it; an automatic break moved becomes a manual one).
  - `showFormulas { sheet, on }` (not undoable), `ignoreError { sheet, r, c, kind, ignore? }`.
  - Inserting and deleting rows and columns moves the print area, titles, breaks and ignored errors.
- Methods (`{ id, sheet, … }`):
  - `sheet.trace { cells: [{ r, c }], dir: precedents|dependents }` → `[{ from: { sheet, r1, c1, r2, c2 }, to: { sheet, r, c }, error }]`: one
    level of arrows (names resolved; ranges on other sheets included).
  - `sheet.evalSteps { r, c }` → `{ steps: [{ text, start, end, value, ref? }], result, cell }`: before each step, the formula as it stands with
    the part evaluated next at `start‥end` (UTF-16 units) and its value; `ref { sheet, r, c }` when that part is a cell with a formula (step in).
  - `sheet.errorCheck` → `[{ r, c, kind }]`, kinds `error`, `inconsistent` (differs from the formulas on both sides), `omitsAdjacent` (a range
    stops right before more numbers), `numberText`, `unlockedFormula`; ignored ones are left out.
  - `sheet.goToSpecial { kind, types?, within?, r, c, all? }` → `[Rect]`: blanks, constants, formulas (types: numbers, text, logicals, errors),
    errors, notes, currentRegion, lastCell, visible, conditional, validation, precedents, dependents (`all`: every level).
  - `sheet.watch { items: [{ sheet, r, c }] }` → `[{ sheet, r, c, sheetName, cell, name, value, formula }]`.
  - `sheet.pageLayout` → `{ pages: [{ r1, r2, c1, c2 }], areas, rowBreaks, colBreaks, autoRowBreaks, autoColBreaks, scale, paper: { width,
    height } (mm), setup }`.
  - `sheet.printHtml { sheets?: [index] | "all", selection?, file, objects?: [{ sheet, x, y, w, h, html }] }` → `{ html, width, height, pages }`: one `<section class="sp">` a page at
    the paper's size, with the header and footer, repeated titles, headings and gridlines when asked, scaled to fit.
- Files: xlsx `pageSetup`, `pageMargins`, `printOptions`, `headerFooter`, `rowBreaks`/`colBreaks`, `ignoredErrors`, `sheetPr/pageSetUpPr
  fitToPage`, `sheetView showFormulas` and the `_xlnm.Print_Area` / `_xlnm.Print_Titles` names (with `localSheetId`), both ways; ods page
  layouts and master pages (paper, orientation, margins, scale, fit to pages, page order, centering, what prints, header / footer regions
  with page, page-count, date, time, file and sheet fields, left / first pages), `table:print-ranges` and `fo:break-before="page"` on rows and
  columns; xls the built-in Print_Area / Print_Titles names, HORIZONTALPAGEBREAKS, VERTICALPAGEBREAKS, HEADER, FOOTER, HCENTER, VCENTER,
  the margins, SETUP, PRINTHEADERS, PRINTGRIDLINES and the fit-to-page bit of WSBOOL; json all of it.

## Cell styles, themes, form controls, threaded comments, linked pictures, external data, review

Module `misc/` (`mod.rs` types and helpers, `gallery.rs` built-in themes and styles, `ops.rs`, `api.rs` methods, `check.rs`
accessibility and inspection, `import.rs` text / workbook / web tables, `ods.rs` named styles in ods), with the xlsx parts in
`io/xlsx/misc_read.rs` and `io/xlsx/misc_write.rs`.

- `Style` gains `styleName` (the named cell style the cell uses), and `colorTheme`, `fillTheme`, `fontTheme`: theme references for
  the text colour, fill and font. A colour reference is `"index"` or `"index:tint"` (`"4:0.4"`); the index order is lt1, dk1, lt2, dk2,
  accent1‥6, hlink, folHlink, the tint −1‥1. A font reference is `major` or `minor`. Setting a plain `color` / `fill` / `font` without its
  reference drops the reference. `color` / `fill` / `font` always hold the resolved value.
- `Sheet` gains `controls`, `threads`, `cameras`, `queries` and, on the first sheet only, `bookMisc` (workbook-level data; moving or
  deleting the first sheet carries it to the new first sheet):
  - `bookMisc: { theme?: Theme, cellStyles: [NamedStyle], props: { subject, keywords, description, category, status, company, manager } }`.
  - `Theme { name, colors: ["#rrggbb" × 12], major, minor }`. No theme = the default theme.
  - `NamedStyle { name, builtin?, style: Style, parts: [number|alignment|font|border|fill|protection], category? }`; `cellStyles` holds the
    custom styles and the built-in ones that were changed.
  - `Control { id, kind: checkbox|option|dropdown|listbox|spin|scroll|button|label|group, x, y, w, h, caption, link?, range?, group?,
    min?, max?, step?, page?, lines?, horizontal?, value?, macro?, alt? }` (`link` and `range` are A1 references, optionally with a sheet).
  - `Thread { id, r, c, author, time, text, resolved, replies: [{ id, author, time, text }] }`.
  - `Camera { id, source, x, y, w, h, alt? }` (`source` like `Sheet1!A1:C5`; the page draws it).
  - `Query { id, name, kind: text|workbook|web|files|mashup, source, options, r, c, rows, cols, refreshed }` (the page re-reads the source; `mashup`: a formula of another program that is kept, not run).
  - Inserting and deleting rows and columns moves control links and ranges, camera sources, thread cells and query positions.
- Ops:
  - `cellStyle { sheet, ranges, name }` — applies a named style (built-in or custom) by its parts and sets `styleName` (Normal clears it).
  - `defineCellStyle { name, style: NamedStyle | null, rename? }` — adds or changes a style (its cells follow); null deletes a custom style
    (its cells go back to Normal) or resets a changed built-in one. Normal cannot be deleted.
  - `theme { theme: Theme | null }` — sets the theme; every themed colour and font of the workbook is resolved again.
  - `control`, `camera`, `thread`, `query` `{ sheet, id, <kind>: object | null }` — add or replace by id; null deletes.
  - `notesToThreads { sheet, time? }` — every note of the sheet becomes a thread (author and text kept).
  - `bookProps { props }` — `title` and `author` go to the document properties, the others to `bookMisc.props`.
  - `inspectRemove { what: [comments|hiddenRowsCols|hiddenSheets|props|hiddenNames|externalLinks|controls|personal] }` — hidden rows,
    columns and sheets are deleted, external formulas become values, queries are dropped.
- Methods:
  - `sheet.cellStyles { id }` → `{ styles: [NamedStyle + modified] }` (the gallery with the workbook's theme, then the custom styles).
  - `sheet.themes { id }` → `{ themes: [Theme], current, custom }`.
  - `sheet.accessibility { id }` → `{ issues: [{ kind: altText|merged|sheetName|contrast|tableHeader|blankRows, sheet, sheetName, ref, detail }] }`.
  - `sheet.inspect { id }` → `{ sections: [{ id, count, items }] }` (ids as in `inspectRemove`).
  - `sheet.parseText { data (base64), encoding (auto|utf-8|euc-kr|utf-16le|…), mode: delimited|fixed, delimiters, qualifier, merge, breaks,
    startRow, types: [general|text|skip|date:YMD|date:DMY|date:MDY], limit? }` → `{ rows, columns, encoding, total }`.
  - `sheet.peekWorkbook { data, name }` → `{ sheets: [{ name, rows, cols, used }], names }`.
  - `sheet.readRange { data, name, sheet, range }` → `{ rows, sheet, range }` (a range or a defined name; values as inputs).
  - `sheet.htmlTables { html | data, index? }` → `{ tables: [{ rows, size: [rows, cols], caption }] }` (200 rows each; all of table `index`).
  - `sheet.save` for xlsx, ods and xls takes `cameraPictures: [{ sheet, id, src }]` (PNG data URLs) to store linked pictures as pictures
    for other programs; they are read back as linked pictures, once.
- Files:
  - xlsx: `cellStyleXfs` / `cellStyles` (builtinId, customBuiltin, the apply flags of the parts) and the xfId of cell formats, both ways;
    `theme1.xml` (colours and fonts) both ways, theme colours and tints and the font scheme in fonts and fills; threaded comments
    (`threadedComments`, `persons`) with a note of the same text for readers without them, both ways; form controls as VML ClientData
    shapes (FmlaLink, FmlaRange, FmlaMacro, Checked, Sel, Val, Min, Max, Inc, Page, Horiz, DropLines), both ways; linked pictures as
    pictures named `LinkedPicture <source>` (read back as linked pictures); alternative text (`descr`) of pictures and charts; the extra
    document properties in `core.xml` and `app.xml`. Queries are connections with query tables; those over several files, and those
    of other programs, are formulas in the data-mashup part (`io/xlsx/mashup.rs`, `bookMisc.mashup`).
  - ods: named cell styles (`style:display-name`, `style:parent-style-name` of the automatic styles), both ways.
  - json: all of it.
- The desktop host has a `fetch_web_page { url }` command (base64 of the page) for web import.

## Quick Analysis, recommendations, the performance check, merging copies

Modules: `recommend.rs` (what a selection holds and what suits it; previews on a scratch copy) and `bookcheck.rs` (looks
beyond the used cells; the changes of copies).

- `sheet.recommend { id, sheet, range }` → `{ range, ref, header, columns: [{ c, name, kind: number|date|text|mixed|empty, count, distinct }],
  formatting, charts, totals, tables, pivots, sparklines }`. A single cell stands for its current region; whole rows and columns end
  at the used extent; the first row is a header when every cell of it is text and there are rows under it. Each choice carries `ops`
  (for `sheet.apply`, one step):
  - `formatting: [{ id: dataBar|colorScale|iconSet|greater|top10|duplicate|unique|clear, value?, ops }]` — rules over the number columns
    (`greater` above the average, `value`), the first text column (duplicates only when items repeat), and `clear` (the rules that touch
    the selection, removed).
  - `charts: [{ id, kind, reason: trend|compare|share|relation|parts|mix|distribution, chart, drawn }]`, best first: `chart` a full
    `Chart` (id empty) placed two columns right of the data, `drawn` the same with its computed `categories`/`series` for a preview.
    Scatter for number columns without labels, lines for dates or more than 12 rows, pie and doughnut for one positive series of 2‥8
    rows, a combo (columns and a line on a second axis) for two series whose maxima differ tenfold, stacked kinds, radar, histogram
    (one unlabelled column of 10+ numbers), Pareto.
  - `totals: [{ id: <func>Below|<func>Right, func: sum|average|count|percent|running, where, blocked, cells, ops }]` — formulas in the
    row under the body (per number column) or the column beside it (per row), bold, `0.00%` for percent, a heading word in the
    workbook's language; `blocked` when a target cell has content.
  - `tables: [{ id: "table", ops }]` (`tableCreate`, when the range overlaps no table or pivot table).
  - `pivots: [{ id, rows, cols, field, func: sum|average|count, pivot, preview: [[text]] }]` (needs a header): columns whose items
    repeat as rows, number columns as values, two repeating columns as rows × columns; `pivot` is a full `Pivot` over the range
    (absolute, with the sheet name) and `preview` the first 14 × 6 shown cells of it built on a scratch copy.
  - `sparklines: [{ id: line|column|winLoss, cells, ops }]` — a group with one item per body row, in the column right of the range.
- `sheet.previewOps { id, sheet, ops }` → `{ sheet: Sheet, styles }`: the sheet after the ops on a scratch copy of the workbook;
  the workbook, its undo history and its recorded changes do not change.
- `sheet.excessFormats { id }` → `{ sheets: [{ sheet, name, used: "A1:D20" | null, cells, rows, cols, rules, validations, reach, total }],
  total }`. Used = the last row and column with content (also merges, tables and pivot tables). Counted beyond it: cells with only a
  style, whole-row / whole-column styles, conditional formats and validations whose areas reach past it; `reach` is the farthest such
  cell.
- Op `cleanExcess { sheet? }` (all sheets without `sheet`): removes those cells and line styles, clips rules and validations to the
  used range (drops those left with nothing); `count` = sheets cleaned. A protected sheet refuses (`protected:format`).
- `sheet.mergeCopy { id, data, name }` → `{ from: changes|cells, count, items: [{ sheet, sheetName, r, c, cell, mine, theirs, base,
  conflict, author }] }` (inputs as typed; up to 20 000 items). A copy that recorded changes (`changes.rs`) gives the cells of its
  `cell` changes that are not in this workbook's record (same kind, sheet, cell, old, new and author), with `base` the value before its
  first such change; a conflict is a cell whose value here is no longer `base`. Otherwise every cell whose input differs, on sheets of
  the same name; a conflict is a cell filled on both sides. Nothing changes: the page applies the chosen ones with `set` ops.

## XML maps and controls with properties

Module `xmlmap.rs`; the .xlsx part is `io/xlsx/devext.rs` (our own extension of the workbook: other programs skip it).

- `BookMisc.xmlMaps: [XmlMap]`. `XmlMap { name, root, namespace?, elements: [XmlElem], links: [XmlLink] }`; `XmlElem { path, name, depth, repeating?, attribute?, leaf?, type: string|number|date|boolean }`
  in document order (paths `/root/item/name`, attributes `/root/item/@id`); `XmlLink { path, sheet (its name), r, c }`. A link to an element inside a repeating one is a
  list: its cell is the heading, record n goes into row `r + n`.
- Methods:
  - `sheet.xmlSchema { data (text), root? }` → `{ root, namespace, elements }` — an XSD (global elements, named complex types, `ref`, sequence / choice / all, `maxOccurs`,
    attributes, simple and complex content) or any other XML read as a sample (an element seen twice under one parent repeats; leaves holding numbers are `number`).
  - `sheet.xmlImport { id, map (name), data (text) }` → `{ ops }`: the `set` ops that put the file into the mapped cells (text elements that look like numbers stay text;
    the rows a longer earlier import filled are emptied). The root must be the map's; else `invalid:`.
  - `sheet.xmlExport { id, map }` → `{ xml }`: single elements first, then one record per row of each list until a row is empty in all its columns.
- Op `xmlMap { name, map: XmlMap | null }` adds, replaces (by name) or deletes a map; links to unknown or non-leaf elements and a second link of one element are dropped.
- Files: .xlsx (the extension), .ods and .xls (with the sheet's JSON), .json.

Controls with properties and events are `Control`s whose `kind` begins with `ax` (`axButton`, `axText`, `axList`, `axCombo`, `axCheck`, `axOption`, `axToggle`, `axSpin`,
`axScroll`, `axLabel`, `axImage`); their properties are extra fields (`name`, `text`, `groupName`, `multiLine`, `enabled`, `invisible`, `backColor`, `foreColor`,
`fontName`, `fontSize`, `fontBold`, `fontItalic`, `picture`, `items`). They are not written as form controls: .xlsx keeps them in the extension, .ods and .xls with the
sheet's JSON.

## Merging scenarios, the scenario pivot report, custom table and pivot styles, phonetic guides

Module `calcx.rs`.

- `scenarioMerge { sheet, from }` adds the scenarios of sheet `from`; `scenarioMerge { sheet, scenarios: [Scenario], source }` adds those of another
  workbook (the page reads the file with `sheet.peekScenarios { data, name }` → `{ sheets: [{ name, scenarios }] }`). Names already in use get " (2)", " (3)" …;
  a scenario without a comment gets its source as the comment.
- `scenarioPivot { sheet, results: "B10,B11" }` adds a sheet "Scenario Pivot Table" with the result cells under each scenario (a source block to the
  right) and a pivot table over it: the changing cells as the row field (one item per scenario), each result cell a value.
- Custom styles: `bookMisc.tableStyles` = `StyleBook { styles: [CustomStyle], defaultTable?, defaultPivot? }`; `CustomStyle { name, pivot, elements: { part:
  { fill?, color?, bold?, italic?, border? } } }`. Table parts: wholeTable, headerRow, totalRow, firstColumn, lastColumn, firstRowStripe, secondRowStripe,
  firstColumnStripe, secondColumnStripe (painted in that order of precedence: whole table < column stripes < row stripes < last/first column < header/total).
  Pivot parts: wholeTable, headerRow, firstColumn, firstRowStripe, firstColumnStripe, firstSubtotalRow, totalRow (the grand total).
  - `customStyle { do: save, style, old? }` adds or replaces (renaming `old` renames it in every table and pivot table); `{ do: delete, name, pivot }`
    (tables go back to TableStyleMedium2, pivot tables to the plain look); `{ do: default, name | "", pivot }`. Pivot tables with the style are drawn again.
  - New tables get the default table style; pivot tables without a style of their own look like the default pivot style.
  - A table with a custom style gets `look.elements` (its parts) beside the simple look; "convert to range" bakes the parts in.
  - `sheet.customStyles { id }` → `{ styles (each with look or swatch), defaultTable, defaultPivot, tableElements, pivotElements }`.
  - xlsx: `<tableStyles>` with `<tableStyle>` (`pivot="0"` for table styles, `table="0"` for pivot styles) and a dxf for each part; ods and json keep
    `bookMisc.tableStyles` with the workbook.
- Phonetic guides: `Sheet.phonetic` = `{ settings: { kind: hiragana|fullKatakana|halfKatakana|noConversion, align: left|center|distributed|noControl,
  font?, size (pt), color? }, cells: [{ r, c, base, runs: [{ from, to, text }], show }] }`. A guide holds while the cell's text is still `base`
  (character positions `from`‥`to`, `to` not included). Guides move with their cells when rows and columns are inserted or deleted.
  - `phonetic { sheet, r, c | ranges, text?, runs?, show? }`: `text` is one reading for the whole text ("" removes it), `runs` the parts, `show` shows the
    guide over the text. `phoneticSettings { sheet, settings }`.
  - xlsx: `<rPh sb eb>` runs and `<phoneticPr type alignment>` in the shared string, `ph="1"` on shown cells; ods and json keep `phonetic` with the sheet.


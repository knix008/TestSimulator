# pdfcore — the PDF core

Entry point: `pdfcore::api::call(method: &str, args: &serde_json::Value) -> Result<serde_json::Value, String>` (also re-exported as `pdfcore::call`).
Runs natively in the Tauri host (several threads may call it: the registry is a `Mutex`, and rendering / text extraction run outside the lock)
and inside the shared WebAssembly module (`wasm32-unknown-unknown`, no wasm-bindgen, no threads, no file system; the crate adds no wasm imports).
Bytes cross as standard base64 (a `data:...;base64,` prefix is tolerated on input). Keys are camelCase. **Stateful**: `open` returns an `id`.

Rendering is pure Rust (the `hayro` family of crates, with bundled standard fonts and CMaps so files without embedded fonts still draw).
Editing uses the crate's own small object model and writer (parsing, repair and decryption come from `hayro-syntax`).
Coordinates sent to the page are **points with the origin at the page's top-left corner, y down, after the page's rotation (and crop box) is applied**
("view space"), so the page can lay its highlights straight over the picture. Coordinates the page sends back (annotations, crop, redact) use the same space.

**Page indices are 0-based everywhere** (`page`, `pages`, `order`, `at`, `dest`, outline `page`, search results).

## Methods

| method | args | reply |
| --- | --- | --- |
| `pdf.open` | `{ name, data, password? }` | `Doc` — `Err("password")` when a password is needed or wrong; `Err("invalid PDF")`, `Err("unsupported encryption")` |
| `pdf.close` | `{ id }` | `null` |
| `pdf.info` | `{ id }` | `Doc` |
| `pdf.render` | `{ id, page, scale, annots? }` | `{ png: base64, width, height }` — `scale` 1 = 72 dpi (the page passes zoom × devicePixelRatio). `annots` defaults to `true`. White background. The bitmap is capped at 12000 px a side / 60 Mpx (scale is reduced to fit). |
| `pdf.thumb` | `{ id, page, width }` | `{ png, width, height }` (annotations drawn) |
| `pdf.text` | `{ id, page }` | `{ items: [{ str, x, y, w, h, size, dir: "ltr" \| "ttb" }] }` — one item per run of text on one line, in content order |
| `pdf.search` | `{ id, query, matchCase, wholeWord }` | `[{ page, rects: [[x,y,w,h]], snippet }]` — one entry per match, one rect per line the match touches |
| `pdf.annots` | `{ id, page? }` | `[Annot]` of that page (all pages when `page` is omitted) |
| `pdf.edit` | `{ id, ops: [Op] }` | `Doc`. All ops apply atomically: if one fails nothing changes and the error is `"op <i>: <reason>"`. |
| `pdf.bytes` | `{ id }` | base64 of the document as it is now (unchanged files return their original bytes) |
| `pdf.extract` | `{ id, pages: [n] }` | base64 of a new PDF with those pages in that order |
| `pdf.merge` | `{ files: [base64] }` | base64 (files must not need a password) |
| `pdf.split` | `{ id, ranges: [[from, to]] }` | `[base64]` — ranges are inclusive; `[n]` means one page |
| `pdf.fromImages` | `{ pages: [{ data: base64, kind: "jpeg" \| "png", width, height }] }` | base64 PDF, one image per page filling it, page size in points = `width`×`height` (defaults to the pixel size). JPEG is embedded as is; PNG is decoded and Flate-compressed, alpha becomes a soft mask. |
| `pdf.toText` | `{ id }` | `[string]` — each page's text; runs on the same baseline are joined with a space, lines with `\n` |
| `pdf.outline` | `{ id }` | `[{ title, page, children }]` (`page` is `null` when the target is unknown or was deleted) |

`Doc`: `{ "id", "name", "pages": [{ "width", "height", "rotation" }], "meta": { "title", "author", "subject", "keywords", "creator", "producer", "created", "modified" }, "outline": [...], "encrypted": false, "version": "1.7" }`

- `width`/`height` are after rotation and crop. `rotation` is 0, 90, 180 or 270.
- `meta` values are always strings (`""` when absent). Dates are ISO 8601: `"2024-01-02T03:04:05+09:00"`.
- `encrypted: true` means the file was encrypted when opened. The open document is kept **decrypted**: `pdf.bytes` and every derived file are plain PDFs without the password.

### Text items

`x, y, w, h` is the run's box in view space: from 0.8 em above to 0.2 em below the baseline (font size `size` in points, after all transforms).
Gaps wider than about 0.18 em inside a line become a space in `str`. Vertical writing gives `dir: "ttb"`. Text without a Unicode mapping is skipped.
Invisible text (scanned pages with a text layer) is included. Search folds case unless `matchCase`, collapses runs of white space in the query,
and `wholeWord` requires non-alphanumeric neighbours. `snippet` is the match with about 30 characters of context.

### `Annot`

```text
{ "id", "page", "type": "highlight|underline|strikeout|squiggly|text|freeText|ink|square|circle|line|arrow|stamp|link",
  "rect": [x,y,w,h], "quads"?: [[x,y,w,h]], "color": "#rrggbb", "opacity", "contents", "author",
  "points"?: [[[x,y], ...], ...], "width"?, "fontSize"?, "uri"?, "dest"? }
```

- `id` is a string. Ids are the annotation's `/NM`; annotations from other tools without one get their object number (`"12"`). Ids stay valid across `pdf.bytes` → `pdf.open`.
- `addAnnot`: `id` is optional (used when it is not taken, otherwise one is generated: read it back with `pdf.annots`). `rect` is ignored where the shape defines the box:
  - `highlight|underline|strikeout|squiggly`: `quads` (one axis-aligned box per line; `rect` is used when `quads` is missing).
  - `ink`: `points` = strokes; `line|arrow`: `points` = `[[[x1,y1],[x2,y2]]]` (the arrow head is at the second point).
  - `text` (sticky note): `rect`; a box under 4 pt becomes 24×24.
  - `freeText`: `rect`, `contents`, `fontSize` (default 12); `color` is the text colour.
  - `stamp`: `rect`; `contents` is the label (drawn upper-case, default "STAMP").
  - `link`: `rect` plus `uri` or `dest` (page index). Links have no appearance (invisible, as usual).
- Defaults: `color` per type (highlight `#ffeb3b`), `opacity` 1, `width` 2 for ink/shapes/lines, 1 otherwise.
- Written as real annotation dictionaries (`/Subtype`, `/Rect`, `/QuadPoints`, `/InkList`, `/L`, `/LE`, `/BS`, `/C`, `/CA`, `/DA`, `/T`, `/Contents`, `/NM`) with
  appearance streams that stay upright on rotated pages. Highlights use the Multiply blend mode so text stays readable.
- `updateAnnot` takes the whole annotation (with `id`); it may change `page`. Properties of foreign annotations the JSON does not model are kept.
- `removeAnnot` also drops the annotation's popup.
- `pdf.annots` reads everything above from foreign files too (`/QuadPoints`, `/InkList`, `/L` with a line ending → `arrow`, `/DA` → `fontSize` and freeText colour,
  `/A` URI or GoTo, `/Dest` including named destinations). Popups and form widgets are not listed.

### `Op`

Each op is an object with an `op` key (a `type` key is accepted too), e.g. `{ "op": "rotate", "pages": [0], "angle": 90 }`.

```text
rotate      { pages?: [n], angle: 90|180|270|-90 }   (added to the current rotation; all pages when `pages` is omitted)
delete      { pages: [n] }                            (deleting every page is refused)
reorder     { order: [n] }                            (the new order of the existing pages, by old index; must list every page once)
insertPdf   { at?, data, pages?: [n] }                (pages from another PDF, inserted before `at`; default: all pages at the end)
insertBlank { at?, width?, height? }                  (default size: the page currently at `at`)
duplicate   { page }                                  (inserted right after; annotations are copied with new ids)
addAnnot    { annot: Annot }
updateAnnot { annot: Annot }      removeAnnot { id }
setMeta     { meta }                                  (only the keys given change; "" removes a key; dates accept ISO 8601 or "D:..." strings)
watermark   { text, size?: 48, color?: "#999999", opacity?: 0.3, angle?: 45, pages?: [n] }
            (centred on each page, `angle` in degrees counter-clockwise as seen on screen)
pageNumbers { format: "{n} / {total}", position?: "bottomCenter", size?: 10, start?: 1, color?, margin?: 24, pages?: [n] }
            (position: topLeft|topCenter|topRight|bottomLeft|bottomCenter|bottomRight; {total} = page count + start - 1)
crop        { pages?: [n], box: [x,y,w,h] }           (box in each page's current view space; becomes the crop box)
redact      { page, rects: [[x,y,w,h]] }              (solid black boxes drawn over the content)
```

## Limits

- Text drawn by the core (free text and stamp appearances, watermarks, page numbers) uses the standard sans font with WinAnsi encoding: characters outside
  Latin-1 (e.g. Hangul) are drawn as `?`. Annotation `/Contents` always keeps the full Unicode text.
- Files whose CJK fonts are not embedded render without those glyphs (no CJK fallback font is bundled); their text is still extracted when the file maps it to Unicode.
- `redact` only covers the area: the text underneath is still in the file and still extracted.
- Saved files are rewritten in full (classic cross-reference table, no object streams); object numbers are kept.
- Encryption is read (RC4 40/128, AES-128, AES-256) but never written.

Tests build their own PDFs (`tests/common/mod.rs`) instead of relying on files outside the crate.
`PDFCORE_SMOKE="a.pdf;b.pdf" cargo test --release --test smoke -- --nocapture` runs a read-only check over real files.

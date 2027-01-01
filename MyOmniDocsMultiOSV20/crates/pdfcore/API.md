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
| `pdf.render` | `{ id, page, scale, annots?, noText? }` | `{ png: base64, width, height }` — `scale` 1 = 72 dpi (the page passes zoom × devicePixelRatio). `annots` defaults to `true`; with `false`, signed signature fields and placed pictures (`image` annotations) are still drawn, as they belong to the page's look. `noText` leaves the text out (used for slide backgrounds). White background. The bitmap is capped at 12000 px a side / 60 Mpx (scale is reduced to fit). |
| `pdf.thumb` | `{ id, page, width }` | `{ png, width, height }` (annotations drawn) |
| `pdf.text` | `{ id, page }` | `{ items: [{ str, x, y, w, h, size, dir: "ltr" \| "ttb" }] }` — one item per run of text on one line, in content order |
| `pdf.search` | `{ id, query, matchCase, wholeWord, regex? }` | `[{ page, rects: [[x,y,w,h]], snippet }]` — one entry per match, one rect per line the match touches |
| `pdf.annots` | `{ id, page? }` | `[Annot]` of that page (all pages when `page` is omitted) |
| `pdf.edit` | `{ id, ops: [Op] }` | `Doc`. All ops apply atomically: if one fails nothing changes and the error is `"op <i>: <reason>"`. |
| `pdf.bytes` | `{ id }` | base64 of the document as it is now (unchanged files return their original bytes) |
| `pdf.extract` | `{ id, pages: [n] }` | base64 of a new PDF with those pages in that order |
| `pdf.merge` | `{ files: [base64] }` | base64 (files must not need a password) |
| `pdf.split` | `{ id, ranges: [[from, to]] }` | `[base64]` — ranges are inclusive; `[n]` means one page |
| `pdf.fromImages` | `{ pages: [{ data: base64, kind: "jpeg" \| "png", width, height }] }` | base64 PDF, one image per page filling it, page size in points = `width`×`height` (defaults to the pixel size). JPEG is embedded as is; PNG is decoded and Flate-compressed, alpha becomes a soft mask. |
| `pdf.toText` | `{ id }` | `[string]` — each page's text; runs on the same baseline are joined with a space, lines with `\n` |
| `pdf.outline` | `{ id }` | `[{ title, page, children }]` (`page` is `null` when the target is unknown or was deleted) |
| `pdf.save` | `{ id, protect?, compact?, pdfa?, dpi?, time?, seed? }` | base64 of the file to write. Without options it equals `pdf.bytes`. `protect`: `{ userPassword, ownerPassword, method: "aes256" \| "aes128", permissions: { print, copy, edit, annotate } }` or `{ keep: true }` (the password the file was opened with); AES-256 is revision 6 of the standard security handler, AES-128 revision 4; an empty owner password gets a random one. `compact` writes object streams and a cross-reference stream. `pdfa` writes a file for an archive (`true` or "2b", "2u", "2a", "3b", "3u", "3a", "ua": XMP identification, an sRGB output intent, a file identifier, fonts embedded) or for print ("x1a", "x3", "x4", see below); it cannot be combined with `protect`. `seed`: base64 entropy for keys and IVs (the page passes random bytes; the native host adds its own). |
| `pdf.protection` | `{ id }` | `{ password, permissions }` of a file that was opened encrypted (so the editor can save it protected again), else `null` |
| `pdf.fields` | `{ id }` | `[Field]` — the form's fields |
| `pdf.images` | `{ id, page }` | `[{ name, rect: [x,y,w,h], width, height }]` — pictures drawn by the page's content (`name` is the resource name used by `replaceImage` / `removeImage`) |
| `pdf.certCreate` | `{ name, organization?, email?, days?: 1825, password, seed?, time?, bits?: 2048, authority?, issuerP12?, issuerPassword?, ocspUrls?, crlUrls?, issuerUrls?, ocspSigning? }` | `{ p12: base64, cert: base64 DER, info: CertInfo }` — an RSA certificate and key as a password-protected PKCS #12 file (AES-256-CBC, PBKDF2-SHA256): self-signed, or issued by the certificate in `issuerP12` (the issuer's certificate is put in the file too). `authority` makes a certificate authority (basic constraints CA, key usage certificate signing). The `…Urls` lists name where its revocation is asked and its issuer fetched; `ocspSigning` makes an OCSP responder's certificate. |
| `pdf.certFile` | `{ data }` | `[{ der: base64, info: CertInfo }]` — the certificates in a `.cer` / `.crt` file (DER or PEM, several PEM blocks allowed) |
| `pdf.timestampReply` | `{ request, p12, password, time?, serial? }` | base64 RFC 3161 time-stamp response to `request`, signed with the PKCS #12 identity (a small time-stamp authority; the tests use it) |
| `pdf.fontAdd` | `{ data, text? }` | `{ faces: [postscriptName] }` — a TrueType / OpenType font file (`.ttf`, `.otf`, `.ttc`, every face) for the text the core writes. With `text`, only faces that have all its characters are kept (`faces` is then empty when none has). `Err` when the file is no font. |
| `pdf.fontStatus` | `{ text }` | `{ available }` — whether some font (added, from the host, or the computer's own on the desktop) has every character of `text` |
| `pdf.archiveCheck` | `{ id, converted?: false, level?: "2b", dpi?, time? }` | `[{ code, detail, count }]` — what breaks the rules of the level that the core can check (empty when nothing does); `converted` checks the document as `pdf.save` with `pdfa` would write it. Codes: `metadata`, `infoMismatch`, `outputIntent`, `fontNotEmbedded`, `javascript`, `forbiddenAction`, `embeddedFiles`, `optionalContent`, `externalStream`, `lzw`, `postscript`, `interpolate`, `alternates`, `transfer`, `blendMode`, `annotationFlags`, `annotationAppearance`, `deviceCmyk`; for print also `xVersion`, `xIntent`, `trapped`, `xInfo`, `xAction`, `xForms`, `xLayers`, `boxes`, `xNotes`, `jpeg2000`, `transparency`, `rgb`, `rgbNoProfile`. |
| `pdf.certInfo` | `{ p12, password }` | `CertInfo` — `Err("password")` when the password is wrong. Reads PKCS #12 files from other programs too (3DES / RC2 / AES encryption, RSA keys). |
| `pdf.sign` | `{ id, p12, password, field? \| page + rect, reason?, location?, contact?, image?, showText?: true, time?, tzOffset?, seed?, embedChain?: true, timestampUrl? }` | `Doc` — signs as an incremental update (the old file stays a prefix of the new one): a detached CMS signature (SHA-256 with RSA or ECDSA, by the key; signing-certificate attribute) in a `/Sig` dictionary with `/ByteRange`, `/SubFilter /ETSI.CAdES.detached`. Signs an empty signature field by name, or makes a new one at `rect` on `page`. The visible appearance shows "Digitally signed by …", the date (in `tzOffset` minutes east of UTC), reason and location, beside `image` (PNG, e.g. a drawn signature) when given. `embedChain` writes the certificate chain to the document security store (`/DSS /Certs`) for long-term checking. `timestampAsk: true` signs nothing and returns `{ timestampRequest }` (base64) for hosts that fetch themselves (the web build): sign again with the same arguments, the same `time` and `seed`, and the server's answer in `timestampReply`. `timestampUrl` asks that RFC 3161 time-stamp authority (through the host's time-stamp client — the desktop app; elsewhere `Err("time stamps need the desktop app")`) for a token over the signature value and puts it in the signature as an unsigned attribute. |
| `pdf.signatures` | `{ id, trusted?: [base64 DER], network?, time?, seed? }` | `[Signature]` — every signature checked; certificates in `trusted`, and the host's system roots (desktop), are trust anchors. With `network`, `revocation.needs` names what the host should fetch (see *Revocation*); `seed` feeds the nonces |
| `pdf.revocationAdd` | `{ kind, url, about, request?, data? \| error?, time }` | `null` — a fetched answer (base64), or why there is none; remembered for the session until it runs out |
| `pdf.revocationClear` | `{}` | `null` — forgets every fetched answer |
| `pdf.ltvAdd` | `{ id, trusted?, network?, time? }` | `{ added, doc }` — puts the certificates, OCSP answers and revocation lists the checks rest on into the document security store (`/DSS` with `/VRI` per signature) as an incremental update; `added` counts the new ones |
| `pdf.ocspReply` | `{ request, p12, password, time?, next?, revoked?: [{ serial, time, reason? }], unknown?: [serial], wrongNonce?, badSignature? }` | base64 OCSP answer (a small responder; the tests use it) |
| `pdf.crlCreate` | `{ p12, password, time?, next?, revoked?, number?, badSignature? }` | base64 revocation list signed by the authority in `p12` (for the tests) |
| `pdf.ocr` | `{ id, page, force?, dpi?: 300, lang?: "auto" \| "ko" \| "zh" \| "en" }` | `{ skipped, words: [{ text, x, y, w, h, baseline, size }] }` (view space). A page that already has text is skipped unless `force`. Latin letters, digits and punctuation, Hangul and Chinese characters (traditional and simplified), with a model in readcore: no font is needed. `ko` leaves out Chinese characters, `zh` Hangul, `en` both. Put the words into the file with the `textLayer` op. |
| `pdf.inkText` | `{ strokes: [[[x, y]]], lang?: "auto" }` | `{ lines: [{ text, sure, strokes: [index] }] }` — pen strokes (any unit, y down) read as handwriting, line by line from the top; `sure` (0–1) is low for what is no writing |
| `pdf.compare` | `{ id, data, password? }` | `{ same, words, otherWords, pages, otherPages, changes: [{ kind: "added" \| "removed" \| "changed", page, rects, text, otherPage, otherRects, otherText }] }` — a word-by-word comparison of the two texts (page and rects of both sides) |
| `pdf.compareLook` | `{ id, other, page, scale?, tolerance? }` | `{ rects, share, sizes? }` — page `page` of two open documents drawn and compared: the boxes that look different and how much of the page that is (%) |
| `pdf.tables` | `{ id }` | `[{ page, rows: [[cell]] }]` — each page's text in rows and columns (cells split where the gap is wider than about a letter; columns by their left edges) |

The router (omnicore) adds three methods that need a second core:

| method | args | reply |
| --- | --- | --- |
| `pdf.toDoc` | `{ id, format, pages?, pictures?, heads? }` | base64 file of the word processor's formats (`docx`, `odt`, `rtf`, `hwpx`, `hwp`, `doc`, `html`, `md`, `txt`, `epub`): running text, tables and pictures with their formatting |
| `pdf.toXlsx` | `{ id, lang?, pages?, oneSheet? }` | base64 `.xlsx`: one sheet per page (`Page 1`… / `페이지 1`…) or all on one; ruled tables as cells with joined cells, colours, lines and widths, other text a line of its own; a page without a table as `pdf.tables` rows |
| `pdf.toPptx` | `{ id, pages?, background?: true, lang? }` | base64 `.pptx`: one slide per page (slide size = first page; other sizes fitted and centred), each paragraph a text box with its fonts and colours. With `background` the page drawn without its text is the background picture; without it tables, pictures and coloured areas are objects |

### More methods

| method | args | reply |
| --- | --- | --- |
| `pdf.replace` | `{ id, data }` | the file's content in place of the document's; the kept states stay |
| `pdf.snapshot` / `pdf.restore` / `pdf.snapshotDrop` | `{ id }` / `{ id, snapshot }` / `{ id, snapshots }` | undo without copying the file |
| `pdf.layers`, `pdf.layersShow` | `{ id }`, `{ id, show: { layer: bool } }` | layers `[{ id, name, visible, saved, level, locked }]`; the second changes what is drawn, not the file |
| `pdf.outlineLabels` | `{ id }` | `{ ranges: [{ page, style, prefix, start }], labels }` |
| `pdf.attachments`, `pdf.attachment` | `{ id }`, `{ id, index }` | the files carried inside; one of them `{ name, data }` |
| `pdf.fieldCheck` | `{ id, name, value }` | `{ ok, value, shown }` or `{ ok: false, error, validate, format }` |
| `pdf.dataExport` | `{ id, what: "fields" \| "notes", format: "fdf" \| "xfdf" \| "json" \| "csv" \| "txt", pages?, ids? }` | base64 file |
| `pdf.dataRead`, `pdf.dataCollect` | `{ id, data, row? }`, `{ files: [{ name, data }] }` | what a data file holds for this document; a table of many filled forms `{ csv, rows, fields }` |
| `pdf.detectFields` | `{ id, pages? }` | places that look like fields, each usable as an `addField` op |
| `pdf.paragraphs` | `{ id, page }` | `[{ rect, lines, baseline, pitch, align, indent, col: [x0, x1], cell, runs }]` for `setText` (`cell`: in a table; each run has its `spacing` between letters) |
| `pdf.shapes` | `{ id, page, at?: [x, y], near?, rect?, keys?, back? }` | `[{ key, rect, kind: area\|line\|blend, fill, stroke, width }]` — the drawings of the page's content, the topmost first: at a point, in a box, or by key |
| `pdf.pictures`, `pdf.picture` | `{ id, pages? }`, `{ id, page, name }` | the pictures of pages; one as a file `{ data, kind }` |
| `pdf.recipients` | `{ data, password? }` | `[{ certificate, info, usable }]`: certificates a file can be protected for |
| `pdf.copyShapes` | `{ id, page, keys, pictures? }` | `{ data, rect, count, svg?, png? }` — drawings as a PDF of one page (for `pasteShapes`); `rect` is the box they stand in, with a point of room on each side; `pictures` adds an SVG and a PNG without background for other programs |
| `pdf.tags`, `pdf.accessCheck` | `{ id, limit? }` | `{ tags: [{ id, type, page, text, alt, lang, children }] \| null, lang }`; `[{ code, ok, count, pages }]` |
| `pdf.accessScan` | `{ id, pages }` | those of the pages that are only pictures: the slow part of the check, to be given to `pdf.accessCheck` as `scans` (which looks itself when it is missing) |
| `pdf.tagStart`, `pdf.tagStep`, `pdf.tagDrop` | `{ id }`, `{ job, count }`, `{ job }` | tagging a few pages at a time: `{ job, done, total }`, `{ done, total, ready }`; then `fixAccess` or `autoTag` with `job` (the first operation of the edit; refused when the document changed meanwhile). One job at a time |
| `pdf.media` | `{ id }` | `[{ index, page, annot, rect, kind: sound\|film\|model, name, mime, size, outside? }]`: sound, movie, screen, rich media and 3D annotations |
| `pdf.mediaFile` | `{ id, index }` | `{ name, mime, data }` (sound streams as WAV); refused for files outside the document |
| `pdf.sizes` | `{ id }` | bytes `{ total, pictures, fonts, content, forms, attached, rest, pictureCount }` |
| `pdf.artifacts`, `pdf.sanitizeScan` | `{ id }` | how many pages carry watermarks, backgrounds, headers and footers; what the file carries besides its pages |
| `pdf.impose` | `{ id, mode: "nup" \| "booklet" \| "poster", … }` | base64 of a new file |
| `pdf.splitPlan` | `{ id, by: "pages" \| "size" \| "outline", every?, bytes?, level? }` | `[{ from, to, name }]` |
| `pdf.toHtml`, `pdf.pieces` | `{ id, pages?, pictures?, heads?, breaks?, nested? }` | the pages as one HTML page; as paragraphs, tables and pictures with their places (`nested`: a table in a cell comes as `tables` of that cell, `above` telling how many of its paragraphs stand before it; otherwise it follows the outer one) |
| `pdf.fontsWanted` | `{}` | `{ text }`: characters drawn lately that no font had |

`pdf.open` also takes `certificate: { p12, password }` (`Err("certificate")` when one is needed); `pdf.save` takes
`protect: { recipients: [{ certificates: [base64 DER], permissions? }] }` (AES-256; certificates with RSA keys, or P-256 / P-384 by key agreement) and `pdfa` as a level:
`"2b"` (also `true`), `"2u"`, `"3b"`, `"3u"`, and with tags in the document `"2a"`, `"3a"` and `"ua"` (accessible file).

### More operations

```text
setText      { page, rect, runs | text, align?, pitch?, indent?, baseline?, erase?, flow? }   (adds text, or sets a paragraph anew in its box)
             (a run may have `spacing`; `flow: { last, col }`, the baseline of its last line before and its column, moves what is below along; the reply's `notes`
              then hold `{ op: "flow", moved, over }`, `over` the points the column is longer than its room)
editShapes   { page, keys, from?, rect?, angle?, fill?, stroke?, width?, remove? }   (drawings from `pdf.shapes`: moved and sized from the box `from` to `rect`, turned,
             recoloured ("none" takes a color away) or removed; new keys in the reply's `notes`)
pasteShapes  { page, data, rect?, angle? } (the first page of the PDF `data`, as `pdf.copyShapes` gives it, put into `rect` as a drawing; its keys in the reply's `notes`)
autoLinks    { pages? }                    flattenAnnots { pages?, ids? }
setOutline   { items }                     setLabels { ranges }          setView { layout?, mode?, page?, zoom?, showTitle?, … }
attachFile   { name, data, description?, annot? }                        removeAttachment { index }
setLayer / addLayer / removeLayer / flattenLayers
watermark    { text | data, kind?, size?, scale?, color?, opacity?, angle?, position?, margin?, under?, pages? }
background   { color | data, kind?, opacity?, fit?, pages? }             removeArtifacts { kinds, pages? }
resizePages  { width, height, pages?, mode?: fit|keep, autoRotate? }     replacePages { pages, data, from? }
redact       { page, rects, fill?, label?, labelColor?, repeat? }        applyRedactions { pages? }
sanitize     { metadata?, attachments?, scripts?, comments?, hiddenLayers?, hiddenText?, thumbnails?, private?, links?, bookmarks?, fields? }
moveField    { name, widget?, page?, rect }          copyField { name, pages? | rows, cols, dx, dy }
tabOrder     { pages?, by: row|column|list, names? } importData { data, row?, fields?, notes? }
autoTag      { lang? }                     setTag { tag, type?, alt?, actual?, lang? }
setAccess    { lang?, showTitle? }         fixAccess { lang, title?, retag? }
optimize     { quality?, dpi?, maxSide?, gray?, images?, dedupe?, stripMetadata?, dropBookmarks?, dropAttachments?, dropScripts?, flatten?: fields|notes|both }
```

### Pages laid out elsewhere

| Method | Arguments | Result |
| --- | --- | --- |
| `pdf.compose` | `{ pages, fonts, images?, outline?, meta?, lang? }` | base64 PDF: real text where each word was laid out, in embedded subsets of the fonts named, with lines, boxes, pictures, links and bookmarks |
| `pdf.fontCover` | `{ faces, text }` | `{ missing }`: the characters of `text` none of the faces (`pdf.fontAdd` names) has |

The word processor's browser mail merge uses them. The operations of a page (`text`, `rect`, `line`, `ellipse`, `image`) are listed at the top of `src/compose.rs`. Lengths are points and y goes down.

`Doc`: `{ "id", "name", "pages": [{ "width", "height", "rotation" }], "meta": { "title", "author", "subject", "keywords", "creator", "producer", "created", "modified" }, "outline": [...], "encrypted": false, "permissions": null, "fields": 0, "signatures": 0, "version": "1.7" }`

- `width`/`height` are after rotation and crop. `rotation` is 0, 90, 180 or 270.
- `meta` values are always strings (`""` when absent). Dates are ISO 8601: `"2024-01-02T03:04:05+09:00"`.
- `encrypted: true` means the file was encrypted when opened. The open document is kept **decrypted**: `pdf.bytes` and every derived file are plain PDFs without the password; `pdf.save` with `protect` writes it encrypted. `permissions` (`{ print, copy, edit, annotate }`) are those of an encrypted file.
- `fields` counts the form's fields (push buttons not counted); `signatures` counts signed signature fields.
- When a file asks other programs to rebuild field appearances (`/NeedAppearances`), they are built on open, so every reader shows the values.

### Text items

`x, y, w, h` is the run's box in view space: from 0.8 em above to 0.2 em below the baseline (font size `size` in points, after all transforms).
Gaps wider than about 0.18 em inside a line become a space in `str`. Vertical writing gives `dir: "ttb"`. Text without a Unicode mapping is skipped.
Invisible text (scanned pages with a text layer) is included. Search folds case unless `matchCase`, collapses runs of white space in the query,
and `wholeWord` requires non-alphanumeric neighbours. `snippet` is the match with about 30 characters of context.

### `Annot`

```text
{ "id", "page", "type": "highlight|underline|strikeout|squiggly|text|freeText|ink|square|circle|line|arrow|stamp|image|link",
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
  - `image`: `rect` plus `image` (base64 PNG or JPEG) — a picture such as a hand-drawn signature or initials (a `/Stamp` with `/Name /Picture`). `updateAnnot` without `image` keeps the picture.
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
redact      { page, rects: [[x,y,w,h]] }              (what lies under the boxes leaves the file)
headerFooter { header?: [left, center, right], footer?: [left, center, right], size?: 9, color?, margin?: 24, start?: 1, date?, pages?: [n],
               bates?: { prefix, suffix, start, digits } }
            (placeholders {n} {total} {date} {title} {bates}; Bates numbers count on across the pages given)
setFields   { values: { name: value } }               (text: string; check box: true/false or the on-state; radio: the export value; list: string or [string])
resetFields { names?: [name] }                        (back to each field's default value)
addField    { type: text|checkbox|radio|combo|list|signature, name?, page, rect, options?: [string], value?, multiline?, fontSize?, exportValue?, readOnly?, required?, maxLen? }
            (radio buttons with the same name are one field with several widgets; a name in use is refused for other types)
updateField { name, newName?, readOnly?, required?, multiline?, fontSize?, options?, maxLen? }
removeField { name }
flatten     { names?: [name] }                        (field appearances drawn into the pages and the fields removed; signature fields stay)
editText    { page, old, new, x?, y? }                (`old` is found in the line nearest to x, y — across several runs; it is rewritten in the first run's
                                                       font when that font can encode the letters, otherwise the runs are blanked and `new` drawn over
                                                       them with the standard font or, for other scripts, an embedded font)
addImage    { page, rect, data, kind: png|jpeg }      replaceImage { page, name, data, kind }      removeImage { page, name }
moveImage   { page, name, rect, from?, angle? }       (drawn at `rect`, turned clockwise about its middle; `from`, its rect now, tells apart a picture drawn twice)
textLayer   { page, words: [{ text, x, y, w, h, baseline?, size? }] }   (invisible text, rendering mode 3, each word stretched to its box; other scripts use a font without shapes)
optimize    { quality?: 75, maxSide?: 2000, images?: true, dedupe?: true, stripMetadata?: false }
            (pictures re-encoded as JPEG when that is smaller, downsampled to maxSide pixels; uncompressed streams Flate-compressed; identical streams merged)
```

`Field`: `{ name, type: text|checkbox|radio|combo|list|signature, value, defaultValue, readOnly, required, fontSize, color, align, widgets: [{ id, page, rect, on? }],
multiline?, password?, maxLen?, options?: [{ value, label }], multiSelect?, signed? }` — `on` is a check box's or radio button's on-state (export value).
Field values are written with new appearance streams (text with the standard sans font, or an embedded font for other scripts; comb, multi-line and choice fields included).

`CertInfo`: `{ subject, organization, email, issuer, issuerOrg, serial, notBefore, notAfter, selfSigned, keyBits }`.

### Fonts for new text

Text the core writes (edited text, headers and footers, Bates numbers, watermarks, page numbers, field values, free text and stamp
annotations, signature appearances, the OCR text layer) uses the standard sans font with WinAnsi encoding when every character is in it. Otherwise
the core embeds a font: a TrueType font as a subset (`glyf`/`loca` cut to the glyphs used, original glyph ids kept, composite glyphs followed)
in a `Type0` / `CIDFontType2` font with `Identity-H` encoding, `CIDToGIDMap /Identity`, widths and a `ToUnicode` map, so the text draws and stays
searchable; a CFF-flavoured OpenType font is embedded whole (`FontFile3 /OpenType`). Later text on the same page reuses and grows the same font.
The font comes from, in order: fonts added with `pdf.fontAdd`, the host's provider (`pdfcore::host::set_font_provider`), and natively the
computer's font folders (Windows, macOS, Linux; only table headers are read until a face is chosen). Weight, italic and sans / serif / mono are
matched where the request has them.

### Host services (`pdfcore::host`)

A native host can hand the core what WebAssembly cannot reach: `set_font_provider(f)` (a query → font bytes and face index), `set_system_roots(f)`
(DER certificates of the operating system's trust store, read once when first needed) and `set_timestamp_client(f)` (POST an RFC 3161 request to a
URL and return the reply). The desktop app registers the last two (`src-tauri/src/pdfhost.rs`).

`Signature`: `{ field, page, rect, name, reason, location, contact, signingTime, subFilter, valid, digestOk, signatureOk, coversWholeDocument,
modifiedAfter, digestAlgorithm, selfSigned, trusted, trustSource, trustProblem, path, signerCert, ltv, timestamp, certValidAtSigning, signer: CertInfo,
chain: [CertInfo], error }` — `valid` means the bytes covered by `/ByteRange` hash to the signed digest and the signature verifies with the signer's key
(RSA PKCS #1 v1.5 or PSS, ECDSA P-256 / P-384; SHA-1/256/384/512). `trusted`: valid, and a chain of certificates (from the signature, the document
security store and the time stamp) leads to a trust anchor, each certificate signed by the next and valid at the signing time (the time stamp's
when there is one); `trustSource` is `"list"` (the `trusted` argument) or `"system"`; `trustProblem` says why not; `path` names the chain.
`signerCert` is the signer's certificate (base64 DER). `ltv`: the signer's certificate is in the document security store. `timestamp`:
`{ time, authority, valid, error }` of an RFC 3161 token in the signature (checked against the signature value), or `null`.
`modifiedAfter`: the file was changed after signing (incremental updates after the signed range).
`timestamp` also has `trusted`, `trustProblem` and its own `revocation`.

*Revocation*: `revocation` is `{ status, certs, needs, embedded }`. `status` is `good`, `revoked`, `revokedLater` (a valid time stamp shows that
the signature is older), `unknown` or `none` (nothing to check). An answer counts only when it is about that certificate, signed by its issuer or a responder
the issuer entitled, within its validity and not for another nonce; whatever is missing or wrong leaves `unknown`, never `good`. `certs` has for each
certificate of the path below the anchor `{ subject, serial, role: signer|issuer|timestamp|timestampIssuer, status, problems: [{ code, detail, url }], kind: ocsp|crl, origin:
signature|document|network, by, thisUpdate, nextUpdate, revokedAt, reason }`. Evidence is taken from the signature (adbe-revocationInfoArchival and the CMS
revocation values), the document security store, and what the host handed in. The core never opens a connection: `needs` lists `{ kind: ocsp|crl|issuer,
url, about, request? }`; the host fetches each (`request` is the OCSP question) and returns the same object with `data` or `error` through
`pdf.revocationAdd`, then calls `pdf.signatures` again until `needs` is empty. `embedded`: the file alone holds everything needed. Addresses are asked only
when the path leads to a trust anchor.

Editing a signed file (`pdf.edit`) appends an incremental update, so earlier signatures stay valid and report `modifiedAfter`.

## Limits

- Text in other scripts needs a font with its characters: when none is found (no font added in the browser), characters the standard font lacks
  are drawn as `?`; annotation `/Contents` and field values always keep the full Unicode text, and such a field sets `/NeedAppearances`.
  Right-to-left and complex shaping (Arabic, Indic scripts) is not done: glyphs are placed one per character.
- Text recognition reads Latin script, Hangul (2,350 syllables) and Hanja (4,622 characters, traditional forms); not simplified characters, other scripts, brush styles or handwriting.
- `editText` works within one line of text; `setText` sets whole paragraphs.
- `pdf.tags` gives the first `limit` elements of the structure (all without it).
- Revocation lists: full lists only (a delta or partial list counts as no answer).
- PDF/A: the checks cover what is listed for `pdf.archiveCheck` (not every clause of the standard). Standard fonts are replaced by
  metric-matched fonts of the computer, or by the ones the program brings along. Fonts with other characters need a font at hand.
- PDF/X: X-1a:2003 (CMYK and spot inks), X-3:2003 and X-4, for one print condition (CGATS TR 001, coated paper on a web press), with its profile
  embedded. `time` (seconds since 1970) gives the dates where the host has no clock. X-1a and X-3 merge what is see-through into pictures of `dpi`
  (300) pixels to the inch, words under them included; notes that print are drawn into the page, form fields too.
- Fonts that are not embedded are replaced by fonts of the computer or added ones; without any, `pdf.fontsWanted` names the missing characters.
- A page whose drawing cannot be taken apart under a redacted area becomes a picture of itself without that area.
- Protection for certificates needs RSA keys or elliptic-curve keys on P-256 or P-384 (not P-521, Curve25519).
- `autoTag` reads structure from the look of the pages; texts for pictures have to be written by a person.
- XFDF carries the look of stamps (`<appearance>`); looks over 24 MB as XML are left out. Sounds and films are handed out as they are, never converted; 3D models are not drawn (their poster is).
- Saved files are rewritten in full (classic cross-reference table, or object streams with `compact`), except signed files, which get incremental updates;
  object numbers are kept.
- Encryption is read (RC4 40/128, AES-128, AES-256) and written (AES-128 and AES-256).

Tests build their own PDFs (`tests/common/mod.rs`) instead of relying on files outside the crate.
`PDFCORE_SMOKE="a.pdf;b.pdf" cargo test --release --test smoke -- --nocapture` runs a read-only check over real files.

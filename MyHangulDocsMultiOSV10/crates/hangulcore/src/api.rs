//! One entry to everything: a method name and JSON arguments. Menus, keys, the AI, other programs and the tests use the
//! same names. `COMMANDS` lists what an outside program may call, with a line of help each.

use crate::edit::*;

use crate::model::*;
use crate::paint::{paint, Op, Paint, Painter};
use crate::pdf::{Extras, Part, Sheet, Target};
use crate::pdfin::Pdf;
use crate::font::Seg;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::Arc;

pub type Reply = Result<(Value, Vec<u8>), String>;

/// Name, arguments, what it does. Sizes of letters and paragraphs are points, places and objects millimetres.
pub const COMMANDS: &[(&str, &str, &str)] = &[
    ("read", "from?, count?, notes?", "Lists paragraphs of the body with number, style and text; tables show their cells. Starts at paragraph `from`, 200 at a time"),
    ("info", "", "Title, pages, sections, statistics, page setup of the document"),
    ("page_text", "page", "The words on one page"),
    ("format", "", "The look of the letters and paragraphs at the selection"),
    ("select", "from: pos, to: pos", "Selects text. A pos is [section, paragraph, offset]; inside tables [section, paragraph, control, cell, paragraph, offset]"),
    ("caret", "pos", "Puts the caret somewhere"),
    ("select_all", "", "Selects the whole text"),
    ("select_para", "para, to?, section?", "Selects whole paragraphs of the body"),
    ("move", "unit: char|word|line|home|end|para|cell|page|document, back?, extend?", "Moves the caret"),
    ("find", "text, case?, regex?, word?, back?", "Selects the next place with the text; tells how many there are"),
    ("replace", "text, with, all?, case?, regex?, word?, selection?", "Replaces text"),
    ("goto", "page | bookmark | pos", "Goes to a page or a bookmark"),
    ("insert_text", "text", "Types text at the caret or over the selection; line ends make paragraphs"),
    ("insert_markdown", "text", "Puts Markdown (headings, lists, tables, equations) at the caret as formatted text"),
    ("insert_html", "text", "Puts HTML at the caret as formatted text"),
    ("append", "text, format?: text|markdown|html", "Adds text at the end of the document"),
    ("set_paragraph", "para, text, section?", "Replaces the text of one paragraph of the body and keeps its look"),
    ("enter", "", "Ends the paragraph"),
    ("new_page", "", "Adds an empty page after the current one"),
    ("break", "kind: line|page|column|columns|section", "Puts a break"),
    ("backspace", "unit?: char|word", "Deletes backwards, or the selection"),
    ("delete", "unit?: char|word", "Deletes forwards, or the selection"),
    ("delete_paragraphs", "from, to, section?", "Deletes whole paragraphs of the body"),
    ("set_char", "font?, fonts?, size?, bold?, italic?, underline?: none|bottom|top, strike?, color?: #rrggbb, shade?, super?, sub?, spacing?, ratio?, outline?, shadow?, emboss?, engrave?", "Changes the look of the selected letters"),
    ("set_para", "align?: justify|left|right|center|distribute|divide, left?, right?, indent?, before?, after?, line_spacing?, line_spacing_kind?: percent|fixed|between|atleast, bullet?: a sign such as •, number_format?: [['^1.', 0]], head?: none|outline|number|bullet, level?, tabs?, border?, keep_next?, page_before?", "Changes the selected paragraphs"),
    ("apply_style", "id | name", "Gives the selected paragraphs a style"),
    ("styles", "", "The styles of the document"),
    ("set_style", "name, id?, char?, para?, next?, from_selection?", "Makes or changes a style"),
    ("delete_style", "id", "Deletes a style"),
    ("clear_format", "", "Takes the looks of the selection away"),
    ("drop_cap", "lines: 0|2|3, font?", "A large first letter"),
    ("insert_table", "rows, cols, data?: [[text]], header?, header_color?, width?, widths?, border?", "Puts a table with or without words in it"),
    ("table", "op: insert_row_above|insert_row_below|insert_col_left|insert_col_right|delete_row|delete_col|delete_table|merge|split|same_width|same_height|transpose|split_table|join_table|to_text|clear|formula|sort|fill_series|style, count?, formula?, rows?, cols?, col?, descending?", "Works on the table at the caret"),
    ("set_cell", "row, col, text", "Writes into a cell of the table at the caret (numbers from 0)"),
    ("set_cells", "border?, fill?: {color}, valign?: top|center|bottom, width?, height?, pad?, title?", "Looks of the selected cells"),
    ("set_table", "border?, split?: none|row|cell, repeat_title?, gap?, pad?, col_widths?, row_heights?, width?", "Looks of the whole table"),
    ("select_cells", "from: [row, col], to: [row, col], obj?", "Selects cells of the table at the caret"),
    ("table_info", "", "The table at the caret"),
    ("text_to_table", "separator?, header?", "Turns the selected paragraphs into a table"),
    ("insert_sign", "data: base64, width, height, desc?", "Puts a small picture among the words"),
    ("insert_picture", "data: base64, width?, height?, desc?, page?, x?, y?", "Puts a picture"),
    ("insert_shape", "kind: textbox|line|arrow|rect|roundrect|capsule|ellipse|arc|pie|triangle|diamond|parallelogram|trapezoid|pentagon|hexagon|octagon|star4|star5|star8|burst|heart|cloud|cross|arrow_right|arrow_left|arrow_up|arrow_down|arrow_both|arrow_updown|chevron|homeplate|callout, width, height, text?, fill?: {color}, line?: {color, width}, page?, x?, y?, wrap?: square|topbottom|behind|front", "Puts a drawing or a text box"),
    ("insert_equation", "script, size?", "Puts an equation written in the equation language, e.g. `x = {-b +- sqrt{b^2 -4ac}} over {2a}`; LaTeX works as `latex`"),
    ("insert_textart", "text, style?, shape?, width?, height?, font?, color?", "Puts decorated words"),
    ("insert_chart", "chart: {kind: bar|hbar|stacked|line|area|pie|donut|scatter|radar, title, cats: [], series: [[name, [values]]], legend: right|bottom|top|none, labels: bool}, width?, height?", "Puts a chart"),
    ("objects", "", "Pictures, drawings, tables and equations with their numbers"),
    ("select_objects", "objs: [obj]", "Selects objects by the `obj` of `objects`"),
    ("set_object", "obj?, width?, height?, x?, y?, wrap?, inline?, line?, fill?, angle?, desc?, caption?, chart?, script?, text?", "Changes an object"),
    ("delete_objects", "", "Deletes the selected objects"),
    ("order", "to: front|back|forward|backward|in_front_of_text|behind_text", "Puts an object before or behind others"),
    ("align_objects", "how: left|center|right|top|middle|bottom|across|down", "Lines up the selected objects"),
    ("group", "", "Joins the selected objects"),
    ("ungroup", "", "Takes a group apart"),
    ("insert_note", "end?: bool, text", "A footnote, or an endnote"),
    ("header", "foot?: bool, apply?: 0 all|1 even|2 odd, text?, align?, delete?", "Writes the header or the footer"),
    ("insert_field", "kind: hyperlink|press_here|date|summary|mail_merge|cross_ref, url?, text?, guide?, name?, format?, what?", "Puts a field"),
    ("insert_misc", "what: page_number|auto_number|new_number|page_hide|page_odd|bookmark|index_mark|overlap|ruby|comment, place?, kind?, name?, text?, base?, note?", "Puts page numbers, bookmarks and other marks"),
    ("insert_toc", "depth?, update?, what?: headings|tables|pictures|equations", "Makes the table of contents, or brings it up to date"),
    ("insert_index", "", "Makes an index from the index marks"),
    ("insert_form", "kind: button|check|radio|combo|edit, name?, text?, items?, width?, height?", "Puts a form object"),
    ("fields", "", "Press-here fields, named cells and form objects"),
    ("fill_fields", "values: {name: text}", "Fills fields by their names"),
    ("mail_merge", "rows: [{name: text}]", "Makes a new document with one copy for each row"),
    ("update_fields", "", "Dates, references and the contents are brought up to date"),
    ("insert_memo", "text", "A comment on the selection"),
    ("memos", "", "Lists the comments"),
    ("track", "on: bool", "Records changes, or stops"),
    ("changes", "", "Lists recorded changes"),
    ("settle", "accept: bool, all?: bool", "Accepts or rejects recorded changes"),
    ("page_info", "section?", "Paper, margins, columns, borders"),
    ("page_setup", "paper?: A4|A3|A5|B4|B5|Letter, landscape?, width?, height?, left?, right?, top?, bottom?, header?, footer?, columns?: {count, gap}, border?, where?: all|section|from_here", "Changes the paper and margins"),
    ("outline", "", "Headings with their places"),
    ("structure", "", "The document as a tree: sections, headings, and the tables, pictures and other objects under them, with their places"),
    ("bookmarks", "", "Lists the bookmarks"),
    ("set_meta", "title?, subject?, author?, keywords?, comments?", "Changes the document's facts"),
    ("stats", "", "Counts letters, words, paragraphs, pages"),
    ("recalc", "", "Works out all table formulas again"),
    ("undo", "", "Takes the last step back"),
    ("redo", "", "Does it again"),
    ("batch", "commands: [{method, args}]", "Runs several commands as one step; when one fails nothing changes"),
];
/// Methods that change nothing in the document.
const QUIET: &[&str] = &["read", "info", "page_text", "format", "select", "caret", "select_all", "select_para", "select_word", "move", "find", "goto", "styles", "table_info", "objects", "select_objects", "select_cells", "fields", "memos", "changes", "page_info", "outline", "structure", "bookmarks", "stats", "copy", "copy_format", "leave", "object_info", "track", "find_all", "selected_text", "link", "form_mode", "click"];

pub struct Doc {
    pub ed: Editor,
    pub name: String,
}
#[derive(Default)]
pub struct App {
    pub docs: BTreeMap<u32, Doc>,
    pub pdfs: BTreeMap<u32, (Pdf, String)>,
    next: u32,
    pub cur: u32,
    clip: Option<Clip>,
    /// The look last copied and the document it is of.
    look: Option<(u32, Document)>,
    now: (i64, i64),
    author: String,
}

impl App {
    pub fn new() -> App { App::default() }
    fn add(&mut self, doc: Document, name: &str) -> u32 {
        self.next += 1;
        let mut ed = Editor::new(doc);
        (ed.now, ed.zone, ed.author) = (self.now.0, self.now.1, self.author.clone());
        self.docs.insert(self.next, Doc { ed, name: name.into() });
        self.cur = self.next;
        self.next
    }
    pub fn ed(&mut self, v: &Value) -> Result<&mut Editor, String> {
        let id = v.i("doc").map_or(self.cur, |i| i as u32);
        self.docs.get_mut(&id).map(|d| &mut d.ed).ok_or_else(|| "no document is open".into())
    }
    fn pdf(&self, v: &Value) -> Result<&Pdf, String> {
        self.pdfs.get(&v.i("pdf").map_or(self.cur, |i| i as u32)).map(|p| &p.0).ok_or_else(|| "no PDF file is open".into())
    }
    pub fn call(&mut self, m: &str, v: &Value, data: &[u8]) -> Reply {
        // A copied look is shared by all documents.
        let id = v.i("doc").map_or(self.cur, |i| i as u32);
        if m == "copy_format" { self.look = self.docs.get(&id).and_then(|d| d.ed.look()).map(|l| (id, l)) }
        if m == "paste_format" {
            if let (Some((from, look)), Some(d)) = (&self.look, self.docs.get_mut(&id)) { if *from != id { d.ed.take_look(look) } }
        }
        let plain = |v: Value| Ok((v, vec![]));
        match m {
            "setup" => {
                if let Some(t) = v.i("now") { self.now = (t, v.i("zone").unwrap_or(0)) }
                if v.get("author").is_some() { self.author = v.s("author").into() }
                if !data.is_empty() { crate::util::seed(data) }
                for d in self.docs.values_mut() { (d.ed.now, d.ed.zone) = self.now; d.ed.author = self.author.clone() }
                plain(Value::Null)
            }
            "add_font" => { let n = crate::font::with(|b| b.add(data.to_vec(), v.i("index").map(|i| i as u32))); for d in self.docs.values_mut() { d.ed.lay = None } plain(json!(n.len())) }
            "fonts" => plain(json!(crate::font::with(|b| b.list()))),
            "font_wishes" => { let mut w: Vec<String> = vec![]; for n in self.font_names(v) { for x in crate::font::Book::wishes(&n) { if !w.contains(&x) { w.push(x) } } } plain(json!(w)) }
            "commands" => plain(json!(COMMANDS.iter().map(|c| json!({ "name": c.0, "args": c.1, "help": c.2, "quiet": QUIET.contains(&c.0) })).collect::<Vec<_>>())),
            // --- Files
            "new" => { let id = self.add(Document::blank(), v.s("name")); plain(json!({ "doc": id })) }
            "open" => {
                let name = v.s("name");
                if data.starts_with(b"%PDF") && v.b("edit") != Some(true) {
                    let p = Pdf::open(data.to_vec(), v.s("password"))?;
                    let sizes = p.sizes();
                    self.next += 1;
                    self.pdfs.insert(self.next, (p, name.into()));
                    self.cur = self.next;
                    return plain(json!({ "pdf": self.next, "pages": sizes }));
                }
                let d = crate::convert::open(name, data, v.s("password"))?;
                let id = self.add(d, name);
                plain(json!({ "doc": id }))
            }
            "sample" => { let d = crate::samples::make(v.i("n").unwrap_or(0) as usize).ok_or("no such example")?; let id = self.add(d, v.s("name")); plain(json!({ "doc": id })) }
            "samples" => plain(crate::samples::list()),
            "close" => { let id = v.i("doc").unwrap_or(-1) as u32; self.docs.remove(&id); self.pdfs.remove(&id); if self.cur == id { self.cur = self.docs.keys().last().copied().unwrap_or(0) } plain(Value::Null) }
            "use" => { let id = v.i("doc").unwrap_or(0) as u32; if self.docs.contains_key(&id) || self.pdfs.contains_key(&id) { self.cur = id; plain(Value::Null) } else { fail("no such document") } }
            "rename" => { let id = v.i("doc").unwrap_or(self.cur as i64) as u32; if let Some(d) = self.docs.get_mut(&id) { d.name = v.s("name").into() } plain(Value::Null) }
            "docs" => plain(json!(self.docs.iter().map(|(i, d)| json!({ "doc": i, "name": d.name, "changed": d.ed.version != d.ed.saved, "current": *i == self.cur })).collect::<Vec<_>>())),
            "save" => {
                let e = self.ed(v)?;
                let f = v.s("format");
                if v.b("copy") != Some(true) { e.doc.meta.modified = e.now; if e.doc.meta.created == 0 { e.doc.meta.created = e.now } if !e.author.is_empty() { e.doc.meta.last_author = e.author.clone(); if e.doc.meta.author.is_empty() { e.doc.meta.author = e.author.clone() } } }
                let d = if f == "pdf" { self.print(v)?.1 } else { crate::convert::save(&self.ed(v)?.doc, f, v)? };
                Ok((json!({ "size": d.len() }), d))
            }
            "saved" => { let e = self.ed(v)?; e.saved = e.version; plain(Value::Null) }
            "convert" => {
                let d = crate::convert::open(v.s("name"), data, v.s("password"))?;
                let out = if v.s("format") == "pdf" { let id = self.add(d, ""); let r = self.print(&json!({ "doc": id })); self.docs.remove(&id); r?.1 } else { crate::convert::save(&d, v.s("format"), v)? };
                Ok((json!({ "size": out.len() }), out))
            }
            "md_html" => plain(json!(crate::convert::md::to_html(v.s("text")))),
            "md_view" => plain(crate::convert::mdview::render(v.s("text"), v.b("plain") == Some(true), v.s("lang") != "en")),
            "md_text" => { let e = self.ed(v)?; plain(json!(crate::convert::md::write(&e.doc, true))) }
            "latex" => plain(json!(if v.get("script").is_some() { crate::convert::latex::from_script(v.s("script")) } else { crate::convert::latex::to_script(v.s("latex")) })),
            "text_png" => { let d = crate::convert::open(v.s("name"), data, "")?; let id = self.add(d, ""); let r = self.page_png(id, 0, v.n("scale").unwrap_or(1.0) as f32); self.docs.remove(&id); Ok((Value::Null, r?)) }
            // --- PDF files
            "pdf_page" => Ok((Value::Null, self.pdf(v)?.draw(v.i("page").unwrap_or(0) as usize, v.n("scale").unwrap_or(1.0) as f32).ok_or("no such page")?)),
            "pdf_words" => { let p = self.pdf(v)?; plain(json!(p.rows(v.i("page").unwrap_or(0) as usize).iter().map(|r| json!({ "x": r.x0, "y": r.y, "w": r.x1 - r.x0, "size": r.size, "text": r.text(), "at": r.letters.iter().map(|l| (l.x * 10.0).round() / 10.0).collect::<Vec<_>>() })).collect::<Vec<_>>())) }
            "pdf_outline" => { let p = self.pdf(v)?; plain(json!(p.outline().iter().map(|(d, t, at)| json!({ "depth": d, "text": t, "page": at.map(|a| a.0), "y": at.and_then(|a| a.1) })).collect::<Vec<_>>())) }
            "pdf_pictures" => { let p = self.pdf(v)?; plain(json!(p.places(v.i("page").unwrap_or(0) as usize))) }
            "pdf_text" => { let p = self.pdf(v)?; plain(json!(match v.i("page") { Some(n) => p.text(n as usize), None => (0..p.sizes().len()).map(|n| p.text(n) + "\n").collect() })) }
            "pdf_find" => { let p = self.pdf(v)?; plain(json!(p.find(v.s("text")))) }
            "pdf_edit" => { let id = v.i("pdf").map_or(self.cur, |i| i as u32); let (d, n) = { let p = self.pdfs.get(&id).ok_or("no PDF file is open")?; (p.0.document(), p.1.clone()) }; let id = self.add(d, &n); plain(json!({ "doc": id })) }
            // --- What the window shows
            "pages" => { let e = self.ed(v)?; let l = e.layout(); plain(json!(l.pages.iter().map(|p| json!([p.w, p.h, p.num, p.sec, p.area])).collect::<Vec<_>>())) }
            "ops" => { let e = self.ed(v)?; let n = v.i("page").unwrap_or(0) as usize; e.layout(); let p = e.lay.as_ref().unwrap().pages.get(n).ok_or("no such page")?; Ok((Value::Null, pack(&paint(&e.doc, p)))) }
            "page_png" => { let id = v.i("doc").map_or(self.cur, |i| i as u32); Ok((Value::Null, self.page_png(id, v.i("page").unwrap_or(0) as usize, v.n("scale").unwrap_or(1.0) as f32)?)) }
            "glyphs" => {
                let f = crate::font::get(v.i("font").unwrap_or(0) as usize).ok_or("no such font")?;
                plain(json!(v.s("chars").chars().map(|c| svg(&crate::font::outline(&f, c))).collect::<Vec<_>>()))
            }
            "picture" => {
                let e = self.ed(v)?;
                let b = e.doc.bin(v.i("bin").unwrap_or(0) as u16).ok_or("no such picture")?;
                let g = |k| v.i(k).unwrap_or(0);
                let (kind, d) = crate::picture::for_screen(&b.data, g("bright") as i8, g("contrast") as i8, g("effect") as u8).ok_or("this picture cannot be shown")?;
                Ok((json!(kind), d))
            }
            "picture_file" => { let e = self.ed(v)?; let b = e.doc.bin(v.i("bin").unwrap_or(0) as u16).ok_or("no such picture")?; Ok((json!(b.ext), b.data.to_vec())) }
            "read_only" => { let e = self.ed(v)?; e.read_only = v.b("on").unwrap_or(!e.read_only); plain(json!(e.read_only)) }
            "insert_file" => {
                let d = crate::convert::open(v.s("name"), data, v.s("password"))?;
                let e = self.ed(v)?;
                if e.read_only { return fail("this document can only be read") }
                plain(e.step("insert_file", |e| put_document(e, &d, false))?)
            }
            "state" => { let e = self.ed(v)?; plain(state(e)) }
            "table_lines" => { let e = self.ed(v)?; plain(e.table_lines(v)?) }
            "caret_place" => { let e = self.ed(v)?; let (h, eol) = (e.sel.head.clone(), e.sel.eol); let c = e.caret(&h, eol); plain(json!(c)) }
            "quads" => { let e = self.ed(v)?; let q = e.quads(v.i("from").unwrap_or(0) as usize, v.i("to").unwrap_or(0) as usize); plain(json!(q)) }
            "object_quads" => { let e = self.ed(v)?; plain(json!(e.object_quads())) }
            "hit" => { let e = self.ed(v)?; plain(hit(e, v)) }
            "edge" => { let e = self.ed(v)?; plain(match e.edge(v.i("page").unwrap_or(0) as usize, v.n("x").unwrap_or(0.0), v.n("y").unwrap_or(0.0), v.n("near").unwrap_or(150.0)) { Some((o, col, n, line, rim)) => json!({ "obj": o.json(), "col": col, "index": if n == usize::MAX { -1 } else { n as i64 }, "line": line, "rim": rim }), None => Value::Null }) }
            "set_view" => { let e = self.ed(v)?; e.view_page = v.i("page").unwrap_or(0) as usize; plain(Value::Null) }
            "equation" => {
                // A picture of a script while it is being written.
                let size = v.n("size").unwrap_or(12.0) * 100.0;
                let b = crate::eqn::set(v.s("script"), size as f32);
                let doc = Document::blank();
                let mut p = Painter { doc: &doc, ops: vec![], alpha: 0 };
                p.equation(&b, v.color("color").unwrap_or(0), &[1.0, 0.0, 200.0, 0.0, 1.0, b.up as f64 + 200.0]);
                let (w, h) = (b.w as f64 + 400.0, (b.up + b.down) as f64 + 400.0);
                // With a scale the answer is a finished picture, for the windows that have no engine of their own.
                let d = match v.n("scale") { Some(k) => raster(Sheet { w, h, parts: vec![Part { m: IDENTITY, clip: None, ops: Rc::new(p.ops) }] }, &[], k as f32).ok_or("cannot draw")?, None => pack(&p.ops) };
                Ok((json!({ "w": w, "h": h }), d))
            }
            "chart_png" => {
                let mut e = Editor::new(Document::blank());
                e.insert_chart(v)?;
                let Some(Ctrl::Shape(c)) = e.doc.sections[0].paras.iter().flat_map(|p| &p.ctrls).find(|c| matches!(c, Ctrl::Shape(_))) else { return fail("cannot draw") };
                Ok((Value::Null, shape_png(&e.doc, &c.comp, v.n("scale").unwrap_or(1.0) as f32).ok_or("cannot draw")?))
            }
            "print_sheets" => { let s = self.sheets(v)?; plain(json!(s.iter().map(|s| json!({ "w": s.0, "h": s.1, "parts": s.2 })).collect::<Vec<_>>())) }
            "print" => self.print(v),
            "print_page" => { let id = v.i("sheet").unwrap_or(0) as usize; let (sheets, bins) = self.compose(v)?; let s = sheets.into_iter().nth(id).ok_or("no such sheet")?; Ok((Value::Null, raster(s, &bins, v.n("dots").unwrap_or(1.0) as f32).ok_or("cannot draw")?)) }
            // --- The clipboard is shared by all documents
            "copy" | "cut" => {
                let e = self.ed(v)?;
                let r = e.copy()?;
                let c = e.clip.clone();
                if m == "cut" { e.step("cut", |e| { if e.sel.objs.is_empty() { e.delete_selection()?; ok() } else { e.delete_objects() } })? ; }
                self.clip = c;
                plain(r)
            }
            "paste" => {
                let c = self.clip.clone();
                let now = v.s("text").to_string();
                let html = v.s("html").to_string();
                let plain_text = v.b("plain") == Some(true);
                let e = self.ed(v)?;
                if e.read_only { return fail("this document can only be read") }
                // The system's clipboard is newer when its words are others.
                let tidy = |s: &str| s.chars().filter(|c| !c.is_whitespace() && *c != OBJ).collect::<String>();
                let own = c.as_ref().is_some_and(|c| now.is_empty() && html.is_empty() && data.is_empty() || tidy(&c.text) == tidy(&now) && data.is_empty());
                let r = if own { e.clip = c; e.step("paste", |e| e.paste(plain_text)) }
                    else if !data.is_empty() { e.step("paste", |e| e.insert_picture(&json!({ "data": object::to_base64(data) }))) }
                    else if !html.is_empty() && !plain_text { e.step("paste", |e| put_document(e, &crate::convert::html::read(&html, &|_| None), true)) }
                    else { e.step("paste", |e| e.insert_text(&now)) };
                plain(r?)
            }
            "compare" => {
                let other = self.docs.get(&(v.i("with").unwrap_or(0) as u32)).ok_or("no such document")?.ed.doc.clone();
                let e = self.ed(v)?;
                plain(e.step("compare", |e| e.compare(&other))?)
            }
            "mail_merge" => { let e = self.ed(v)?; let d = e.mail_merge(v)?; let n = v.s("name").to_string(); let id = self.add(d, &n); plain(json!({ "doc": id })) }
            "record" => { let e = self.ed(v)?; if v.b("on") == Some(true) { e.record = Some(vec![]); plain(Value::Null) } else { let r = e.record.take(); plain(json!(r.unwrap_or_default())) } }
            "history" => { let e = self.ed(v)?; if let Some(n) = v.i("go") { for _ in 0..n.unsigned_abs() { if n < 0 { e.undo()?; } else { e.redo()?; } } } plain(json!({ "undo": e.undo_list(), "redo": e.redo_list() })) }
            "undo" | "redo" => { let e = self.ed(v)?; plain(if m == "undo" { e.undo() } else { e.redo() }?) }
            _ => { let e = self.ed(v)?; plain(run(e, m, v)?) }
        }
    }
    fn font_names(&mut self, v: &Value) -> Vec<String> {
        let Ok(e) = self.ed(v) else { return vec![] };
        let mut out: Vec<String> = vec![];
        for l in &e.doc.info.fonts { for f in l { if !out.contains(&f.name) { out.push(f.name.clone()) } } }
        out
    }
    fn page_png(&mut self, id: u32, page: usize, scale: f32) -> Result<Vec<u8>, String> {
        let e = &mut self.docs.get_mut(&id).ok_or("no document is open")?.ed;
        e.layout();
        let p = e.lay.as_ref().unwrap().pages.get(page).ok_or("no such page")?;
        let s = Sheet { w: p.w as f64, h: p.h as f64, parts: vec![Part { m: IDENTITY, clip: None, ops: Rc::new(paint(&e.doc, p)) }] };
        raster(s, &e.doc.bins, scale).ok_or_else(|| "cannot draw".into())
    }

    // --- Printing -------------------------------------------------------------------------------------------------

    /// Sheets of paper: width, height and the pages on them with their matrices. Options: pages "1-3,5", odd_even,
    /// reverse, per_sheet, across_first, booklet, paper {w, h} in mm (none = as the page), scale ("fit" or per cent),
    /// margins in mm, center, border, copies, collate.
    fn sheets(&mut self, v: &Value) -> Result<Vec<(f64, f64, Vec<Value>)>, String> {
        let id = v.i("doc").or(v.i("pdf")).map_or(self.cur, |i| i as u32);
        let sizes: Vec<(f64, f64)> = if let Some(p) = self.pdfs.get(&id) { p.0.sizes().iter().map(|s| (s.0 as f64 * 100.0, s.1 as f64 * 100.0)).collect() } else {
            let e = &mut self.docs.get_mut(&id).ok_or("no document is open")?.ed;
            e.layout().pages.iter().map(|p| (p.w as f64, p.h as f64)).collect()
        };
        let mut pages: Vec<Option<usize>> = pick(v.s("pages"), sizes.len())?.into_iter().map(Some).collect();
        match v.s("odd_even") { "odd" => pages.retain(|p| p.unwrap() % 2 == 0), "even" => pages.retain(|p| p.unwrap() % 2 == 1), _ => {} }
        if pages.is_empty() { return fail("no pages are chosen") }
        if v.b("reverse") == Some(true) { pages.reverse() }
        let mut n = v.i("per_sheet").unwrap_or(1).clamp(1, 32) as usize;
        if v.b("booklet") == Some(true) {
            // Folded in the middle: last and first page stand side by side.
            while pages.len() % 4 != 0 { pages.push(None) }
            let k = pages.len();
            pages = (0..k / 2).flat_map(|i| if i % 2 == 0 { [pages[k - 1 - i], pages[i]] } else { [pages[i], pages[k - 1 - i]] }).collect();
            n = 2;
        }
        let first = sizes[pages.iter().flatten().next().copied().unwrap_or(0)];
        let paper = v.get("paper").filter(|p| p.is_object()).and_then(|p| Some((p.n("w")? * MM, p.n("h")? * MM)));
        let mut out = vec![];
        let (cols, rows) = match n { 1 => (1, 1), 2 => (2, 1), 3 => (3, 1), 4 => (2, 2), 5 | 6 => (3, 2), 7 | 8 => (4, 2), 9 => (3, 3), 10..=12 => (4, 3), 13..=16 => (4, 4), 17..=20 => (5, 4), 21..=25 => (5, 5), _ => (8, 4) };
        for chunk in pages.chunks(n) {
            let own = chunk.iter().flatten().next().map_or(first, |p| sizes[*p]);
            let (mut w, mut h) = paper.unwrap_or(own);
            let (mut c, mut r) = (cols as f64, rows as f64);
            if n > 1 {
                // The sheet turns so that the pages come out as large as possible.
                let size = |w: f64, h: f64, c: f64, r: f64| (w / c / own.0).min(h / r / own.1);
                let all = [(w, h, c, r), (h, w, c, r), (w, h, r, c), (h, w, r, c)];
                let best = all.iter().take(if v.b("booklet") == Some(true) { 2 } else { 4 }).max_by(|a, b| size(a.0, a.1, a.2, a.3).total_cmp(&size(b.0, b.1, b.2, b.3))).unwrap();
                (w, h, c, r) = *best;
            } else if paper.is_some() && (w > h) != (own.0 > own.1) { (w, h) = (h, w) }
            let g = |k: &str| v.get("margins").and_then(|m| m.n(k)).unwrap_or(0.0) * MM;
            let (l, t) = (g("left"), g("top"));
            let (iw, ih) = ((w - l - g("right")).max(100.0), (h - t - g("bottom")).max(100.0));
            let gap = if n > 1 { v.n("gap").unwrap_or(3.0) * MM } else { 0.0 };
            let (cw, ch) = ((iw - gap * (c - 1.0)) / c, (ih - gap * (r - 1.0)) / r);
            let mut parts = vec![];
            for (i, p) in chunk.iter().enumerate() {
                let Some(p) = p else { continue };
                let (pw, ph) = sizes[*p];
                let fit = (cw / pw).min(ch / ph);
                let scale = match v.get("scale") { Some(Value::Number(k)) if n == 1 => k.as_f64().unwrap_or(100.0) / 100.0, Some(Value::String(s)) if s == "fit" => fit, _ => if n > 1 { fit } else { fit.min(1.0) } };
                let (cx, cy) = if v.b("down_first") == Some(true) { ((i / r as usize) as f64, (i % r as usize) as f64) } else { ((i % c as usize) as f64, (i / c as usize) as f64) };
                let mid = v.b("center") != Some(false) || n > 1;
                let (dx, dy) = if mid { ((cw - pw * scale) / 2.0, (ch - ph * scale) / 2.0) } else { (0.0, 0.0) };
                let (x, y) = (l + cx * (cw + gap) + dx, t + cy * (ch + gap) + dy);
                parts.push(json!({ "page": p, "m": [scale, 0.0, x, 0.0, scale, y], "clip": [x.max(0.0), y.max(0.0), x + pw * scale, y + ph * scale] }));
            }
            out.push((w, h, parts));
        }
        let copies = v.i("copies").unwrap_or(1).clamp(1, 999) as usize;
        if copies > 1 && v.b("spread_copies") == Some(true) {
            out = if v.b("collate") != Some(false) { (0..copies).flat_map(|_| out.clone()).collect() } else { out.into_iter().flat_map(|s| vec![s; copies]).collect() };
        }
        Ok(out)
    }
    fn compose(&mut self, v: &Value) -> Result<(Vec<Sheet>, Vec<Bin>), String> {
        let list = self.sheets(v)?;
        let id = v.i("doc").or(v.i("pdf")).map_or(self.cur, |i| i as u32);
        let mut made: BTreeMap<usize, Rc<Vec<Op>>> = BTreeMap::new();
        let mut bins: Vec<Bin> = vec![];
        let one = v.i("sheet").map(|s| s as usize);
        for p in list.iter().enumerate().filter(|s| one.is_none_or(|o| o == s.0)).flat_map(|s| &s.1 .2) {
            let n = p.i("page").unwrap_or(0) as usize;
            if made.contains_key(&n) { continue }
            let ops = if let Some(f) = self.pdfs.get(&id) {
                let d = f.0.draw(n, v.n("dpi").unwrap_or(200.0) as f32 / 72.0).ok_or("no such page")?;
                bins.push(Bin { ext: "png".into(), data: Arc::new(d), link: None });
                let (w, h) = f.0.sizes()[n];
                vec![Op::Image { bin: bins.len() as u16, m: [w * 100.0, 0.0, 0.0, 0.0, h * 100.0, 0.0], crop: [0.0, 0.0, 1.0, 1.0], alpha: 0, bright: 0, contrast: 0, effect: 0 }]
            } else {
                let e = &mut self.docs.get_mut(&id).ok_or("no document is open")?.ed;
                bins = e.doc.bins.to_vec();
                e.layout();
                paint(&e.doc, &e.lay.as_ref().unwrap().pages[n])
            };
            made.insert(n, Rc::new(ops));
        }
        let border = v.b("border") == Some(true);
        let mark = v.s("watermark").to_string();
        let sheets = list.into_iter().map(|(w, h, parts)| {
            let mut v: Vec<Part> = vec![];
            for p in parts {
                let f = |k: &str, i: usize| p[k][i].as_f64().unwrap_or(0.0);
                let Some(ops) = made.get(&(p.i("page").unwrap_or(0) as usize)) else { continue };
                let clip = [f("clip", 0), f("clip", 1), f("clip", 2), f("clip", 3)];
                v.push(Part { m: std::array::from_fn(|i| f("m", i)), clip: Some(clip), ops: ops.clone() });
                let c = clip.map(|c| c as f32);
                if border { v.push(Part { m: IDENTITY, clip: None, ops: Rc::new(vec![Op::Stroke { path: vec![Seg::M(c[0], c[1]), Seg::L(c[2], c[1]), Seg::L(c[2], c[3]), Seg::L(c[0], c[3]), Seg::Z], color: 0x808080, width: 40.0, dash: vec![], alpha: 0 }]) }) }
                if !mark.is_empty() { v.push(Part { m: IDENTITY, clip: None, ops: Rc::new(watermark(&mark, clip)) }) }
            }
            Sheet { w, h, parts: v }
        }).collect();
        Ok((sheets, bins))
    }
    /// The PDF file: for saving, and for printers.
    fn print(&mut self, v: &Value) -> Reply {
        let (sheets, bins) = self.compose(v)?;
        let id = v.i("doc").map_or(self.cur, |i| i as u32);
        let mut x = Extras::default();
        // Headings and links lead to pages when each page has its own sheet.
        if let Some(d) = self.docs.get_mut(&id).filter(|_| v.i("per_sheet").unwrap_or(1) == 1 && v.b("booklet") != Some(true) && v.s("pages").is_empty() && v.b("reverse") != Some(true)) {
            let e = &mut d.ed;
            let m = &e.doc.meta;
            (x.title, x.author, x.subject, x.keywords) = (m.title.clone(), m.author.clone(), m.subject.clone(), m.keywords.clone());
            for (l, t, p) in e.outline() { if let Some((page, c)) = e.caret(&p, false) { x.outline.push((l, t, page, (c[1] - 200.0).max(0.0))) } }
            let marks = e.bookmarks();
            let mut links = vec![];
            for s in 0..e.doc.sections.len() {
                let mut at = vec![];
                walk_pos(&e.doc.sections[s].paras, &Pos::new(s, &[], 0, 0), &mut |pos, p| {
                    for (n, c) in p.ctrls.iter().enumerate() { if let Ctrl::Field(f) = c { if f.kind == "%hlk" {
                        let a = p.ctrl_pos(n);
                        let end = p.ctrls[n + 1..].iter().position(|c| matches!(c, Ctrl::FieldEnd(_))).map(|k| p.ctrl_pos(n + 1 + k));
                        if let Some(b) = end { at.push((pos.at(pos.para, a), b, crate::convert::html::field_url(&f.command))) }
                    } } }
                });
                links.extend(at);
            }
            let keep = e.sel.clone();
            for (p, end, url) in links.into_iter().take(4000) {
                let target = match url.strip_prefix('#') { Some(b) => match marks.iter().find(|m| m.0 == b).and_then(|m| e.caret(&m.1, false)) { Some((pg, c)) => Target::Page(pg, c[1]), None => continue }, None => Target::Web(url) };
                e.sel = Sel { anchor: p.clone(), head: p.at(p.para, end), ..Default::default() };
                let Some((pg, _)) = e.caret(&p, false) else { continue };
                for (n, q) in e.quads(pg, pg + 1) {
                    x.links.push((n, [q[0], q[1], q[4], q[5]], match &target { Target::Web(u) => Target::Web(u.clone()), Target::Page(a, b) => Target::Page(*a, *b) }));
                }
            }
            e.sel = keep;
        }
        let n = sheets.len();
        Ok((json!({ "sheets": n }), crate::pdf::write(&sheets, &bins, &x)))
    }
}
fn walk_pos(paras: &[Arc<Para>], at: &Pos, f: &mut dyn FnMut(&Pos, &Para)) {
    for (i, p) in paras.iter().enumerate() {
        let q = at.at(i, 0);
        f(&q, p);
        for (n, c) in p.ctrls.iter().enumerate() { for k in c.lists() { walk_pos(c.list(k).unwrap(), &q.inner(i, n, k), f) } }
    }
}
/// "1-3, 5" as numbers from 0; empty = all.
pub fn pick(s: &str, n: usize) -> Result<Vec<usize>, String> {
    if s.trim().is_empty() { return Ok((0..n).collect()) }
    let mut out = vec![];
    for p in s.split([',', ';']).map(|p| p.trim()).filter(|p| !p.is_empty()) {
        let (a, b) = p.split_once(['-', '~', '–']).map_or((p, p), |x| (x.0.trim(), x.1.trim()));
        let num = |s: &str, d: usize| if s.is_empty() { Ok(d) } else { s.parse::<usize>().map_err(|_| "the page range is not understood, for example 1-3, 5".to_string()) };
        let (a, b) = (num(a, 1)?.max(1), num(b, n)?.min(n));
        if a <= b { out.extend(a - 1..b) } else { out.extend((b.max(1) - 1..a.min(n)).rev()) }
    }
    Ok(out)
}
fn watermark(s: &str, c: [f64; 4]) -> Vec<Op> {
    let (w, h) = (c[2] - c[0], c[3] - c[1]);
    let n = s.chars().count().max(1) as f64;
    let size = (w.hypot(h) * 0.7 / n).min(w * 0.3);
    let a = -(h / w).atan();
    let mut ops = vec![];
    let total: f64 = s.chars().map(|c| crate::font::choose("함초롬돋움", true, false, c).map_or(0.6, |f| crate::font::get(f.0).and_then(|f| f.advance(c)).unwrap_or(0.6) as f64)).sum::<f64>() * size;
    let mut x = -total / 2.0;
    for ch in s.chars() {
        let Some((f, _, _)) = crate::font::choose("함초롬돋움", true, false, ch) else { continue };
        let adv = crate::font::get(f).and_then(|f| f.advance(ch)).unwrap_or(0.6) as f64 * size;
        let (px, py) = (c[0] + w / 2.0 + x * a.cos() - size * 0.35 * -a.sin(), c[1] + h / 2.0 + x * a.sin() + size * 0.35 * a.cos());
        let k = size as f32;
        let (sn, cs) = (a.sin() as f32, a.cos() as f32);
        ops.push(Op::Glyphs { font: f as u16, m: [k * cs, k * -sn, k * sn, k * cs], color: 0x909090, alpha: 190, bold: 0.0, list: vec![(ch, px as f32, py as f32)] });
        x += adv;
    }
    ops
}

/// One command on one document.
pub fn run(e: &mut Editor, m: &str, v: &Value) -> Res {
    if QUIET.contains(&m) { return look(e, m, v) }
    if e.read_only { return fail("this document can only be read") }
    let r = e.step(m, |e| change(e, m, v));
    if r.is_ok() { if let Some(l) = &mut e.record { l.push(json!({ "method": m, "args": v })) } }
    r
}
fn body<'a>(e: &'a Editor, v: &Value) -> (usize, &'a Vec<Arc<Para>>) {
    let s = (v.i("section").unwrap_or(0).max(0) as usize).min(e.doc.sections.len() - 1);
    (s, &e.doc.sections[s].paras)
}
fn look(e: &mut Editor, m: &str, v: &Value) -> Res {
    match m {
        "read" => read(e, v),
        "info" => {
            let s = e.stats();
            Ok(json!({ "meta": e.doc.meta, "stats": s, "sections": e.doc.sections.iter().map(|s| s.paras.len()).collect::<Vec<_>>(), "page": e.page_json(v), "read_only": e.read_only }))
        }
        "page_text" => {
            let n = v.i("page").unwrap_or(1).max(1) as usize - 1;
            let l = e.layout();
            let p = l.pages.get(n).ok_or("no such page")?;
            let (s, a, b) = (p.sec, p.paras.0, p.paras.1);
            read(e, &json!({ "section": s, "from": a, "count": b + 1 - a.min(b) }))
        }
        // Of the selection, or of a place without going there.
        "format" => match Pos::from(&v["pos"]) {
            Some(p) => { let was = e.sel.clone(); e.select(p.clone(), p); let r = e.format_json(); e.sel = was; Ok(r) }
            None => Ok(e.format_json()),
        },
        "select" => {
            if let (Some(a), Some(b)) = (Pos::from(&v["from"]), Pos::from(&v["to"])) { e.select(a, b); if v.b("eol") == Some(true) { e.sel.eol = true } return ok() }
            fail("from and to are places such as [0, 3, 0]")
        }
        "caret" => { let p = Pos::from(&v["pos"]).ok_or("pos is a place such as [0, 3, 0]")?; e.caret_to(p); ok() }
        "select_all" => { let h = e.sel.head.clone(); let r = e.whole(h.sec, h.steps.clone()).ok_or("nothing to select")?; if h.steps.is_empty() { let s = e.doc.sections.len() - 1; e.select(Pos::new(0, &[], 0, 0), Pos::new(s, &[], usize::MAX, usize::MAX)) } else { e.select(h.at(r.a.0, r.a.1), h.at(r.b.0, r.b.1)) } ok() }
        "select_para" => {
            let (p, h) = match v.i("para") { Some(p) => (Pos::new(v.i("section").unwrap_or(0) as usize, &[], p.max(0) as usize, 0), v.i("to").unwrap_or(p) as usize), None => (e.sel.head.at(e.sel.head.para, 0), e.sel.head.para) };
            e.select(p.clone(), p.at(h, usize::MAX));
            ok()
        }
        "select_word" => e.select_word(),
        "move" => {
            let (back, extend) = (v.b("back") == Some(true), v.b("extend") == Some(true));
            let was = if v.s("unit") == "line" && !back && !extend { let (h, eol) = (e.sel.head.clone(), e.sel.eol); e.caret(&h, eol) } else { None };
            let r = e.motion(v.s("unit"), back, extend)?;
            // Down from the last line of all, out of a table or a frame.
            if let Some((page, c)) = was {
                let (h, eol) = (e.sel.head.clone(), e.sel.eol);
                if e.caret(&h, eol).is_none_or(|(p, d)| p < page || p == page && d[1] <= c[1] + 1.0) { e.write_below(None); }
            }
            Ok(r)
        }
        "find" => e.find(v),
        "find_all" => { let q = find::Query::new(v)?; Ok(json!(e.find_all(&q, v.get("look")).iter().take(5000).map(|(p, end)| json!({ "pos": p.json(), "end": end, "text": e.doc.para(p).map(|q| { let c: Vec<char> = q.text.iter().map(|u| u.c).collect(); c[p.off.saturating_sub(12)..(*end + 24).min(c.len())].iter().filter(|c| **c != OBJ).collect::<String>() }) })).collect::<Vec<_>>())) }
        "goto" => e.goto(v),
        "styles" => Ok(e.styles_json()),
        "table_info" => Ok(e.table_json()),
        "objects" => Ok(json!(e.all_objects().iter().map(|o| { let c = e.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl).unwrap(); let k = c.common(); json!({ "obj": o.json(), "kind": object::kind_of(c), "width": k.map(|k| to_mm(k.w)), "height": k.map(|k| to_mm(k.h)), "desc": k.map(|k| k.desc.clone()), "text": review::ctrl_text(c).chars().take(60).collect::<String>() }) }).collect::<Vec<_>>())),
        "object_info" => { let o = e.the_object(v)?; Ok(e.object_json(&o)) }
        "select_objects" => { let l: Vec<Obj> = v["objs"].as_array().map(|a| a.iter().filter_map(Obj::from).collect()).unwrap_or_default(); e.select_objects(l) }
        "select_cells" => {
            let o = match Obj::from(&v["obj"]) { Some(o) => o, None => e.table_here().ok_or("the caret is not in a table")?.0 };
            let t = e.table(&o)?;
            let cell = |k: &str| { let a = v[k].as_array()?; t.at(a.first()?.as_u64()? as u16, a.get(1)?.as_u64()? as u16) };
            let (a, b) = (cell("from").ok_or("from is [row, col]")?, cell("to").or(cell("from")).unwrap());
            let (p, q) = (e.cell_pos(&o, a), e.cell_pos(&o, b));
            let block = e.cell_block(o.sec, &o.steps, o.para, o.ctrl, a, b);
            e.sel = Sel { anchor: p, head: q, cells: block, ..Default::default() };
            ok()
        }
        "fields" => Ok(json!(e.form_fields())),
        "memos" => Ok(json!(e.memos())),
        "changes" => Ok(json!(e.changes())),
        "page_info" => Ok(e.page_json(v)),
        "outline" => Ok(json!(e.outline().iter().map(|(l, t, p)| json!({ "level": l, "text": t, "pos": p.json() })).collect::<Vec<_>>())),
        "structure" => Ok(json!(e.structure().iter().map(|n| json!({ "depth": n.depth, "kind": n.kind, "text": n.text, "pos": n.pos.json(), "obj": n.obj.as_ref().map(|o| o.json()) })).collect::<Vec<_>>())),
        "bookmarks" => Ok(json!(e.bookmarks().iter().map(|(n, p)| json!({ "name": n, "pos": p.json() })).collect::<Vec<_>>())),
        "stats" => Ok(e.stats()),
        "copy" => e.copy(),
        "copy_format" => e.copy_format(),
        "leave" => e.leave(),
        "track" => { e.track = v.b("on").unwrap_or(!e.track); Ok(json!(e.track)) }
        "form_mode" => { e.form_mode = v.b("on").unwrap_or(!e.form_mode); Ok(json!(e.form_mode)) }
        "selected_text" => Ok(json!(e.selected_text())),
        "link" => { let h = Pos::from(&v["pos"]).unwrap_or(e.sel.head.clone()); Ok(match e.field_around(&h, &|f| f.kind == "%hlk") { Some(f) => match &e.doc.list(h.sec, &h.steps).unwrap()[f.a.0].ctrls[f.ctrl] { Ctrl::Field(q) => json!({ "url": crate::convert::html::field_url(&q.command), "from": h.at(f.a.0, f.a.1).json(), "to": h.at(f.b.0, f.b.1).json() }), _ => Value::Null }, None => Value::Null }) }
        "click" => click(e, v),
        _ => fail("no such command"),
    }
}
/// Pointing with the mouse. `mode`: down (default), extend, word, para, drag, add.
fn click(e: &mut Editor, v: &Value) -> Res {
    let mode = v.s("mode");
    if matches!(mode, "" | "down") && e.write_below(Some((v.i("page").unwrap_or(0) as usize, v.n("x").unwrap_or(0.0), v.n("y").unwrap_or(0.0)))) { return Ok(json!({ "zone": "body", "pos": e.sel.head.json() })) }
    let Some(h) = e.hit_in(v.i("page").unwrap_or(0) as usize, v.n("x").unwrap_or(0.0), v.n("y").unwrap_or(0.0), v.b("things") == Some(true)) else { return ok() };
    if let Some(o) = h.obj.filter(|_| mode != "drag" && mode != "extend") {
        // Words in a box are for the caret when it is already chosen, or when pointed at twice.
        let has_text = matches!(e.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl), Some(Ctrl::Shape(s)) if s.comp.text.is_some());
        let inside = e.sel.head.steps.len() > o.steps.len() && e.sel.objs.is_empty() && e.sel.head.steps.get(o.steps.len()).is_some_and(|s| (s.0 as usize, s.1 as usize) == (o.para, o.ctrl));
        if !(has_text && (mode == "word" || inside)) {
            let mut l = if mode == "add" { e.sel.objs.clone() } else { vec![] };
            if let Some(i) = l.iter().position(|x| *x == o) { l.remove(i); } else { l.push(o.clone()) }
            if l.is_empty() { e.caret_to(h.pos); return Ok(json!({ "zone": h.zone })) }
            e.select_objects(l)?;
            return Ok(json!({ "obj": o.json(), "zone": h.zone }));
        }
        if !inside { e.caret_to(Pos::new(o.sec, &o.steps, 0, 0).inner(o.para, o.ctrl, 0)); if mode == "word" { return Ok(json!({ "zone": h.zone })) } }
    }
    match mode {
        "extend" | "drag" => { let a = if mode == "drag" { Pos::from(&v["anchor"]).unwrap_or(e.sel.anchor.clone()) } else { e.sel.anchor.clone() }; e.select(a, h.pos); e.sel.eol = h.eol;
            // Once a drag has chosen cells it goes on with cells, back in the first one too.
            if v.b("cells") == Some(true) && e.sel.cells.is_none() && e.sel.anchor.steps == e.sel.head.steps {
                if let Some((o, n)) = e.table_here() { e.sel.cells = e.cell_block(o.sec, &o.steps, o.para, o.ctrl, n, n) }
            } }
        "word" => { e.caret_to(h.pos); e.select_word()?; }
        "para" => { let p = h.pos.clone(); e.select(p.at(p.para, 0), p.at(p.para, usize::MAX)) }
        _ => { e.caret_to(h.pos); e.sel.eol = h.eol }
    }
    Ok(json!({ "zone": h.zone, "pos": e.sel.head.json() }))
}
fn hit(e: &mut Editor, v: &Value) -> Value {
    let Some(h) = e.hit_in(v.i("page").unwrap_or(0) as usize, v.n("x").unwrap_or(0.0), v.n("y").unwrap_or(0.0), v.b("things") == Some(true)) else { return Value::Null };
    let kind = h.obj.as_ref().and_then(|o| e.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl)).map(object::kind_of);
    let link = look(e, "link", &json!({ "pos": h.pos.json() })).unwrap_or_default();
    json!({ "pos": h.pos.json(), "eol": h.eol, "obj": h.obj.as_ref().map(|o| o.json()), "kind": kind, "cell": h.cell.as_ref().map(|c| json!({ "obj": c.0.json(), "cell": c.1 })), "zone": h.zone, "link": link.get("url") })
}
/// What bars, panels and menus show.
fn state(e: &mut Editor) -> Value {
    let head = e.sel.head.clone();
    let page = if let Some(o) = e.sel.objs.first() { let p = Pos::new(o.sec, &o.steps, o.para, 0); e.page_of(&p) } else { e.page_of(&head) };
    let (u, r) = e.can_undo();
    let (u, r) = (u.map(String::from), r.map(String::from));
    let l = e.layout();
    let (pages, num, sec) = (l.pages.len(), l.pages.get(page).map_or(1, |p| p.num), l.pages.get(page).map_or(0, |p| p.sec));
    let zone = if let Some(s) = head.steps.first() {
        if s.0 == MASTER { "master" } else if e.in_header(&head) { if matches!(e.doc.ctrl(head.sec, &[], s.0 as usize, s.1 as usize), Some(Ctrl::Header { foot: true, .. })) { "footer" } else { "header" } }
        else if head.steps.iter().enumerate().any(|(i, s)| matches!(e.doc.ctrl(head.sec, &head.steps[..i], s.0 as usize, s.1 as usize), Some(Ctrl::Note { .. }))) { "note" } else { "inner" }
    } else { "body" };
    let row = e.row_at(&head, e.sel.eol).map_or((0, 0), |r| (r.row, head.off - r.lay.rows[r.row].from.min(head.off)));
    let kinds: Vec<&str> = e.sel.objs.iter().filter_map(|o| e.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl)).map(object::kind_of).collect();
    let field = e.field_around(&head, &|_| true).and_then(|f| match &e.doc.list(head.sec, &head.steps)?[f.a.0].ctrls[f.ctrl] { Ctrl::Field(q) => Some(q.kind.clone()), _ => None });
    let mut o = json!({
        "version": e.version, "changed": e.version != e.saved, "pages": pages, "page": page, "page_num": num, "section": sec, "sections": e.doc.sections.len(), "zone": zone,
        "anchor": e.sel.anchor.json(), "head": head.json(), "eol": e.sel.eol, "range": e.has_range(), "cells": e.sel.cells.as_ref().map(|c| c.area), "objs": e.sel.objs.iter().map(|o| o.json()).collect::<Vec<_>>(), "kinds": kinds,
        "undo": u, "redo": r, "row": row.0 + 1, "column": row.1 + 1, "para": head.para + 1, "track": e.track, "recording": e.record.is_some(), "form_mode": e.form_mode, "read_only": e.read_only, "field": field, "clip": e.clip.is_some(), "composing": e.composing(),
    });
    o["format"] = e.format_json();
    o["table"] = if e.table_here().is_some() || kinds == ["table"] { e.table_json() } else { Value::Null };
    if let [x] = &e.sel.objs[..] { let x = x.clone(); o["object"] = e.object_json(&x) }
    o
}
fn read(e: &mut Editor, v: &Value) -> Res {
    let (s, l) = body(e, v);
    let from = v.i("from").unwrap_or(0).max(0) as usize;
    let count = v.i("count").unwrap_or(200).clamp(1, 2000) as usize;
    let mut out = vec![];
    for (i, p) in l.iter().enumerate().skip(from).take(count) {
        let mut o = json!({ "para": i, "text": p.text.iter().filter(|u| u.c != OBJ).map(|u| u.c).collect::<String>() });
        if let Some(st) = e.doc.info.styles.get(p.style as usize).filter(|_| p.style != 0) { o["style"] = json!(st.name) }
        for (n, c) in p.ctrls.iter().enumerate() {
            let x = match c {
                Ctrl::Table(t) => json!({ "kind": "table", "control": n, "rows": t.rows, "cols": t.cols, "cells": t.cells.iter().enumerate().take(600).map(|(k, c)| json!([c.row, c.col, c.paras.iter().map(|p| p.plain().replace(OBJ, "")).collect::<Vec<_>>().join("\n"), k])).collect::<Vec<_>>() }),
                Ctrl::Equation(q) => json!({ "kind": "equation", "control": n, "script": q.script }),
                Ctrl::Shape(q) => json!({ "kind": object::kind_of(c), "control": n, "desc": q.common.desc, "text": q.comp.text.as_ref().map(|t| t.paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n")) }),
                Ctrl::Note { end, paras, .. } => json!({ "kind": if *end { "endnote" } else { "footnote" }, "text": paras.iter().map(|p| p.plain().replace(OBJ, "")).collect::<Vec<_>>().join("\n") }),
                Ctrl::Header { foot, paras, .. } => json!({ "kind": if *foot { "footer" } else { "header" }, "text": paras.iter().map(|p| p.plain().replace(OBJ, "")).collect::<Vec<_>>().join("\n") }),
                _ => continue,
            };
            match o.get_mut("holds").and_then(|h| h.as_array_mut()) { Some(a) => a.push(x), None => o["holds"] = json!([x]) }
        }
        out.push(o);
    }
    Ok(json!({ "section": s, "total": l.len(), "paragraphs": out }))
}
/// Puts the paragraphs of another document at the caret.
fn put_document(e: &mut Editor, d: &Document, open: bool) -> Res {
    let v: Vec<Para> = d.sections.iter().flat_map(|s| s.paras.iter().map(|p| (**p).clone())).collect();
    let one = v.len() == 1;
    e.insert_paras(d, v, open && one)
}
fn change(e: &mut Editor, m: &str, v: &Value) -> Res {
    if e.form_mode && !matches!(m, "insert_text" | "compose" | "backspace" | "delete" | "enter" | "fill_fields") { return fail("the form can only be filled in") }
    match m {
        "insert_text" => e.insert_text(v.s("text")),
        "compose" => e.compose(v.s("text"), v.b("done") == Some(true)),
        "insert_markdown" => put_document(e, &crate::convert::md::read(v.s("text"), &|_| None), true),
        "insert_html" => put_document(e, &crate::convert::html::read(v.s("text"), &|_| None), true),
        "append" => {
            let s = e.doc.sections.len() - 1;
            e.caret_to(Pos::new(s, &[], usize::MAX, usize::MAX));
            if !e.doc.para(&e.sel.head).is_some_and(|p| p.is_empty()) { e.enter()?; }
            match v.s("format") { "markdown" => change(e, "insert_markdown", v), "html" => change(e, "insert_html", v), _ => e.insert_text(v.s("text")) }
        }
        "set_paragraph" => {
            let p = Pos::new(v.i("section").unwrap_or(0) as usize, &[], v.i("para").ok_or("which paragraph?")?.max(0) as usize, 0);
            let q = e.doc.para(&p).ok_or("no such paragraph")?;
            // Objects and marks before the words stay.
            let a = q.text.iter().take_while(|u| u.c == OBJ).count();
            e.select(p.at(p.para, a), p.at(p.para, usize::MAX));
            if e.has_range() { e.delete_selection()?; }
            e.insert_text(v.s("text"))
        }
        "delete_paragraphs" => {
            let (s, l) = body(e, v);
            let (a, b) = (v.i("from").ok_or("from?")?.max(0) as usize, (v.i("to").or(v.i("from")).unwrap().max(0) as usize).min(l.len() - 1));
            if a > b { return fail("no such paragraphs") }
            if a == 0 && b + 1 == l.len() { e.select(Pos::new(s, &[], 0, 0), Pos::new(s, &[], b, usize::MAX)) } else if b + 1 < l.len() { e.select(Pos::new(s, &[], a, 0), Pos::new(s, &[], b + 1, 0)) } else { e.select(Pos::new(s, &[], a - 1, usize::MAX), Pos::new(s, &[], b, usize::MAX)) }
            e.delete_selection()?;
            ok()
        }
        "enter" => e.enter(),
        "new_page" => e.new_page(),
        "break" => e.insert_break(v.s("kind")),
        "backspace" => if e.sel.objs.is_empty() { e.backspace(v.s("unit")) } else { e.delete_objects() },
        "delete" => if e.sel.objs.is_empty() { e.delete(v.s("unit")) } else { e.delete_objects() },
        "set_char" => e.set_char(v),
        "set_para" => e.set_para(v),
        "grow" => { let d = v.n("by").unwrap_or(1.0); let r = if e.sel.objs.is_empty() { e.ranges() } else { e.object_ranges() }; if r.iter().all(|r| r.a == r.b) { let s = e.doc.info.cs(e.typing_cs()).size as f64 / 100.0; return e.set_char(&json!({ "size": (s + d).max(1.0) })) } e.map_chars(&r, &mut |_, c| c.size = (c.size + (d * 100.0) as i32).clamp(100, 409600)); ok() }
        "apply_style" => { let n = e.style_id(v).ok_or("no such style")?; e.apply_style(n) }
        "set_style" => e.set_style(v),
        "delete_style" => { let n = e.style_id(v).ok_or("no such style")?; e.delete_style(n) }
        "move_style" => { let n = e.style_id(v).ok_or("no such style")?; e.move_style(n, v.i("to").unwrap_or(0) as usize) }
        "paste_format" => e.paste_format(v.s("what")),
        "clear_format" => e.clear_format(),
        "drop_cap" => e.drop_cap(v),
        "highlight" => {
            let c = v.color("color").unwrap_or(0x00FFFF);
            let r = e.ranges();
            for r in r { for i in r.a.0..=r.b.0 {
                let p = Pos { sec: r.sec, steps: r.steps.clone(), para: i, off: 0 };
                let Some(q) = e.doc.para_mut(&p) else { continue };
                let (a, b) = (if i == r.a.0 { r.a.1 } else { 0 }, if i == r.b.0 { r.b.1 } else { q.len() });
                q.mark(a, b, 2, Some(c).filter(|c| *c != NO_COLOR));
            } }
            e.touch();
            ok()
        }
        "insert_table" => { let n = |k: &str, d: i64| v.i(k).unwrap_or(d).clamp(1, 500) as u16; let (r, c) = match v["data"].as_array() { Some(a) if !a.is_empty() => (v.i("rows").unwrap_or(a.len() as i64) as u16, v.i("cols").unwrap_or(a.iter().filter_map(|r| r.as_array()).map(|r| r.len()).max().unwrap_or(1) as i64) as u16), _ => (n("rows", 3), n("cols", 3)) }; if c > 64 { return fail("a table has 64 columns at most") } let o = e.new_table(r.max(1), c.max(1), v)?; let p = e.cell_pos(&o, 0); e.caret_to(p); Ok(json!({ "obj": o.json() })) }
        "table" => e.table_op(v.s("op"), v),
        "set_cell" => { let (o, _) = e.table_here().ok_or("the caret is not in a table")?; let n = e.table(&o)?.at(v.i("row").unwrap_or(0) as u16, v.i("col").unwrap_or(0) as u16).ok_or("no such cell")?; e.set_cell(&o, n, v.s("text"))?; ok() }
        "set_table" => e.set_table(v),
        "set_cells" => e.set_cells(v),
        "text_to_table" => e.text_to_table(v),
        "recalc" => e.recalc(),
        "insert_picture" => e.insert_picture(v),
        "insert_sign" => e.insert_sign(v),
        "insert_shape" => e.insert_shape(v),
        "insert_equation" => { let s = if v.get("latex").is_some() { let mut v = v.clone(); v["script"] = json!(crate::convert::latex::to_script(v.s("latex"))); v } else { v.clone() }; e.insert_equation(&s) }
        "insert_textart" => e.insert_textart(v),
        "insert_chart" => e.insert_chart(v),
        "set_object" => e.set_object(v),
        "delete_objects" => e.delete_objects(),
        "order" => e.order(v.s("to"), v),
        "move_object" => e.move_object(v),
        "align_objects" => e.align_objects(v.s("how")),
        "group" => e.group(),
        "ungroup" => e.ungroup(),
        "insert_note" => e.insert_note(v.b("end") == Some(true), v.s("text")),
        "header" => e.header(v.b("foot") == Some(true), v.i("apply").unwrap_or(0) as u8, v),
        "insert_field" => e.insert_field(v.s("kind"), v),
        "remove_field" => e.remove_field(true),
        "insert_misc" => e.insert_misc(v.s("what"), v),
        "insert_toc" => e.insert_toc(v),
        "insert_index" => e.insert_index(),
        "insert_form" => e.insert_form(v),
        "insert_master" => e.insert_master(v),
        "fill_fields" => e.fill_fields(v),
        "update_fields" => e.update_fields(),
        "insert_memo" => e.insert_memo(v.s("text")),
        "set_memo" => e.set_memo(v.i("id").unwrap_or(0) as u32, v.get("text").and_then(|t| t.as_str())),
        "settle" => e.settle(v.b("accept") != Some(false), v.b("all") == Some(true)),
        "page_setup" => { let mut v = v.clone(); if let Some(m) = v.get("margins").and_then(|m| m.as_object()).cloned() { for (k, x) in m { v[k.as_str()] = x } } e.page_setup(&v) }
        "paste" => e.paste(v.b("plain") == Some(true)),
        "set_meta" => { let m = &mut e.doc.meta; for (k, f) in [("title", &mut m.title), ("subject", &mut m.subject), ("author", &mut m.author), ("keywords", &mut m.keywords), ("comments", &mut m.comments)] { if v.get(k).is_some() { *f = v.s(k).into() } } e.touch(); ok() }
        "change_case" => {
            let to = v.s("to").to_string();
            for r in e.ranges() { for i in r.a.0..=r.b.0 {
                let p = Pos { sec: r.sec, steps: r.steps.clone(), para: i, off: 0 };
                let Some(q) = e.doc.para_mut(&p) else { continue };
                let (a, b) = (if i == r.a.0 { r.a.1 } else { 0 }, if i == r.b.0 { r.b.1.min(q.len()) } else { q.len() });
                let mut start = true;
                for u in &mut q.text[a..b] {
                    u.c = match to.as_str() { "upper" => u.c.to_uppercase().next().unwrap(), "lower" => u.c.to_lowercase().next().unwrap(), "title" => if start { u.c.to_uppercase().next().unwrap() } else { u.c.to_lowercase().next().unwrap() }, "wide" => match u.c { ' ' => '\u{3000}', '!'..='~' => char::from_u32(u.c as u32 + 0xFEE0).unwrap(), c => c }, "narrow" => match u.c { '\u{3000}' => ' ', '！'..='～' => char::from_u32(u.c as u32 - 0xFEE0).unwrap(), c => c }, _ => return fail("upper, lower, title, wide or narrow") };
                    start = !u.c.is_alphanumeric();
                }
                renew(q);
            } }
            e.touch();
            ok()
        }
        "replace" => e.replace(v),
        "play" | "batch" => {
            let mut out = vec![];
            for c in v["commands"].as_array().ok_or("commands is a list")? {
                let (m, a) = (c.s("method").to_string(), c.get("args").cloned().unwrap_or(json!({})));
                if m == "batch" || m == "undo" || m == "redo" { return fail("this cannot stand inside a batch") }
                let r = if QUIET.contains(&m.as_str()) { look(e, &m, &a) } else { change(e, &m, &a) };
                out.push(r.map_err(|x| format!("{m}: {x}"))?);
            }
            Ok(json!(out))
        }
        _ => fail("no such command"),
    }
}

// --- For the window -------------------------------------------------------------------------------------------------

/// A path as SVG writes it.
pub fn svg(v: &[Seg]) -> String {
    let mut s = String::with_capacity(v.len() * 16);
    let r = |x: f32| (x * 10000.0).round() / 10000.0;
    for g in v {
        match *g { Seg::M(x, y) => s += &format!("M{} {}", r(x), r(y)), Seg::L(x, y) => s += &format!("L{} {}", r(x), r(y)), Seg::C(a, b, c, d, x, y) => s += &format!("C{} {} {} {} {} {}", r(a), r(b), r(c), r(d), r(x), r(y)), Seg::Z => s.push('Z') }
    }
    s
}
/// Drawing steps as four-byte words, numbers little-endian. Each begins with its kind:
/// 1 letters: font, m×4, colour, transparency, heavier, n, n×(letter, x, y); 2 fill: paint, transparency, path; 3 stroke:
/// colour, width, transparency, n, dashes, path; 4 picture: bin, m×6, crop×4, transparency, bright, contrast, effect; 5 clip: path; 6 back.
/// Paint: 0 colour | 1 x0 y0 x1 y1 n (at colour)… | 2 x y r n (at colour)…; path: n, then 0 x y | 1 x y | 2 ×6 | 3.
pub fn pack(ops: &[Op]) -> Vec<u8> {
    let mut o: Vec<u8> = Vec::with_capacity(ops.len() * 64);
    fn u(o: &mut Vec<u8>, v: u32) { o.extend(v.to_le_bytes()) }
    fn f(o: &mut Vec<u8>, v: f32) { o.extend(v.to_le_bytes()) }
    fn path(o: &mut Vec<u8>, v: &[Seg]) {
        u(o, v.len() as u32);
        for s in v {
            match *s { Seg::M(x, y) => { u(o, 0); f(o, x); f(o, y) } Seg::L(x, y) => { u(o, 1); f(o, x); f(o, y) } Seg::C(a, b, c, d, x, y) => { u(o, 2); for v in [a, b, c, d, x, y] { f(o, v) } } Seg::Z => u(o, 3) }
        }
    }
    let stops = |o: &mut Vec<u8>, v: &[(f32, u32)]| { u(o, v.len() as u32); for s in v { f(o, s.0); u(o, s.1) } };
    for op in ops {
        match op {
            Op::Glyphs { font, m, color, alpha, bold, list } => { u(&mut o, 1); u(&mut o, *font as u32); for v in m { f(&mut o, *v) } u(&mut o, *color); u(&mut o, *alpha as u32); f(&mut o, *bold); u(&mut o, list.len() as u32); for (c, x, y) in list { u(&mut o, *c as u32); f(&mut o, *x); f(&mut o, *y) } }
            Op::Fill { path: p, paint, alpha } => {
                u(&mut o, 2);
                match paint { Paint::Solid(c) => { u(&mut o, 0); u(&mut o, *c) } Paint::Linear(a, s) => { u(&mut o, 1); for v in a { f(&mut o, *v) } stops(&mut o, s) } Paint::Radial(a, s) => { u(&mut o, 2); for v in a { f(&mut o, *v) } stops(&mut o, s) } }
                u(&mut o, *alpha as u32);
                path(&mut o, p);
            }
            Op::Stroke { path: p, color, width, dash, alpha } => { u(&mut o, 3); u(&mut o, *color); f(&mut o, *width); u(&mut o, *alpha as u32); u(&mut o, dash.len() as u32); for d in dash { f(&mut o, *d) } path(&mut o, p) }
            Op::Image { bin, m, crop, alpha, bright, contrast, effect } => { u(&mut o, 4); u(&mut o, *bin as u32); for v in m.iter().chain(crop) { f(&mut o, *v) } u(&mut o, *alpha as u32); f(&mut o, *bright as f32); f(&mut o, *contrast as f32); u(&mut o, *effect as u32) }
            Op::Clip(p) => { u(&mut o, 5); path(&mut o, p) }
            Op::Restore => u(&mut o, 6),
        }
    }
    o
}
/// A sheet as PNG; `scale` is dots per point.
pub fn raster(s: Sheet, bins: &[Bin], scale: f32) -> Option<Vec<u8>> {
    let d = crate::pdf::write(&[s], bins, &Extras::default());
    Pdf::open(d, "").ok()?.draw(0, scale)
}
/// A drawn object as a picture.
pub fn shape_png(doc: &Document, c: &Comp, scale: f32) -> Option<Vec<u8>> {
    let mut p = Painter { doc, ops: vec![], alpha: 0 };
    let edge = c.line.width.max(0) as f64;
    p.comp(c, &crate::layout::place_matrix(c, edge as i32, edge as i32, c.w, c.h));
    if p.ops.is_empty() { return None }
    raster(Sheet { w: c.w as f64 + edge * 2.0, h: c.h as f64 + edge * 2.0, parts: vec![Part { m: IDENTITY, clip: None, ops: Rc::new(p.ops) }] }, &doc.bins, scale)
}

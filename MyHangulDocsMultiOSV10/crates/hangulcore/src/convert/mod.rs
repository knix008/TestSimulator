//! Other formats. All readers build a document with `Build`; looks are named as the editor's commands name them.
use crate::edit::format::{border_apply, char_apply, para_apply};
use crate::edit::object;
use crate::model::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

pub mod docx;
pub mod epub;
pub mod hml;
pub mod html;
pub mod latex;
pub mod md;
pub mod mathml;
pub mod mdext;
pub mod mdview;
pub mod odt;
pub mod rtf;
pub mod text;

pub struct Build {
    pub doc: Document,
    /// Lists of paragraphs that are being filled: the body, and cells and notes inside it.
    stack: Vec<Vec<Arc<Para>>>,
    cur: Vec<Option<Para>>,
    cs: HashMap<String, u32>,
    ps: HashMap<String, u16>,
    pub width: i32,
}
impl Default for Build {
    fn default() -> Self {
        Build::new()
    }
}
impl Build {
    pub fn new() -> Build {
        let mut doc = Document::blank();
        headings(&mut doc);
        Build { doc, stack: vec![vec![]], cur: vec![None], cs: HashMap::new(), ps: HashMap::new(), width: 42520 }
    }
    /// The number of a letter look made from the first style and the named changes.
    pub fn cs(&mut self, base: u32, v: &Value) -> u32 {
        if v.as_object().is_none_or(|m| m.is_empty()) { return base }
        let k = format!("{base}{v}");
        if let Some(n) = self.cs.get(&k) { return *n }
        let mut c = self.doc.info.cs(base).clone();
        char_apply(&mut self.doc, &mut c, v);
        let n = self.doc.cs_id(c);
        self.cs.insert(k, n);
        n
    }
    pub fn ps(&mut self, base: u16, v: &Value) -> u16 {
        if v.as_object().is_none_or(|m| m.is_empty()) { return base }
        let k = format!("{base}{v}");
        if let Some(n) = self.ps.get(&k) { return *n }
        let mut c = self.doc.info.ps(base).clone();
        para_apply(&mut self.doc, &mut c, v);
        let n = self.doc.ps_id(c);
        self.ps.insert(k, n);
        n
    }
    pub fn style(&self, name: &str) -> usize {
        self.doc.info.styles.iter().position(|s| s.name == name || s.name_en == name).unwrap_or(0)
    }
    /// Begins a paragraph in a style with changes of its own.
    pub fn open(&mut self, style: usize, v: &Value) {
        self.close();
        let s = self.doc.info.styles[style.min(self.doc.info.styles.len() - 1)].clone();
        let ps = self.ps(s.ps, v);
        *self.cur.last_mut().unwrap() = Some(Para { style: style as u8, ..Para::new(ps, s.cs as u32) });
    }
    pub fn is_open(&self) -> bool {
        self.cur.last().unwrap().is_some()
    }
    pub fn para(&mut self) -> &mut Para {
        if !self.is_open() { self.open(0, &Value::Null) }
        self.cur.last_mut().unwrap().as_mut().unwrap()
    }
    pub fn close(&mut self) {
        if let Some(p) = self.cur.last_mut().unwrap().take() { self.stack.last_mut().unwrap().push(Arc::new(p)) }
    }
    /// Words with the paragraph's look, changed as named.
    pub fn words(&mut self, s: &str, v: &Value) {
        if s.is_empty() { return }
        let base = self.para().end_cs;
        let cs = self.cs(base, v);
        self.para().push_str(s, cs);
    }
    /// The number of a recorded change: 16 inserted, 17 deleted.
    pub fn change(&mut self, kind: u8, author: &str, date: &str) -> u32 {
        let c = Change { kind, author: author.into(), date: crate::util::time_of(date), raw: vec![] };
        let v = &mut self.doc.info_mut().changes;
        let n = v.iter().position(|x| *x == c).unwrap_or_else(|| { v.push(c); v.len() - 1 });
        n as u32 + 1
    }
    pub fn ctrl(&mut self, c: Ctrl) {
        let cs = self.para().end_cs;
        self.para().push_ctrl(c, cs);
    }
    /// Everything until `leave` goes into a list of its own.
    pub fn enter(&mut self) {
        self.stack.push(vec![]);
        self.cur.push(None);
    }
    pub fn leave(&mut self) -> Vec<Arc<Para>> {
        self.close();
        self.cur.pop();
        let mut v = self.stack.pop().unwrap_or_default();
        if v.is_empty() { v.push(Arc::new(Para::new(0, 0))) }
        v
    }
    pub fn picture(&mut self, data: Vec<u8>, w: Option<i32>, h: Option<i32>, desc: &str) {
        let kind = crate::picture::kind(&data);
        if kind.is_empty() { return }
        let (pw, ph) = crate::util::image_size(&data).unwrap_or((400, 300));
        let (pw, ph) = ((pw as i32).max(1) * 75, (ph as i32).max(1) * 75);
        let (mut w, mut h) = match (w, h) {
            (Some(w), Some(h)) => (w, h),
            (Some(w), None) => (w, (w as i64 * ph as i64 / pw as i64) as i32),
            (None, Some(h)) => ((h as i64 * pw as i64 / ph as i64) as i32, h),
            _ => (pw, ph),
        };
        if w > self.width { h = (h as i64 * self.width as i64 / w as i64) as i32; w = self.width }
        if h > 62000 { w = (w as i64 * 62000 / h as i64) as i32; h = 62000 }
        let bin = self.doc.add_bin(kind, data);
        let mut s = object::new_shape(w, h, Geom::Picture(Box::new(Picture { pts: [(0, 0), (w, 0), (w, h), (0, h)], crop: [0, 0, pw, ph], bin, size: (pw, ph), ..Default::default() })));
        s.comp.line = DrawLine::default();
        s.common.set_wrap(1);
        s.common.set_inline(1);
        s.common.desc = desc.into();
        self.ctrl(Ctrl::Shape(Box::new(s)));
    }
    pub fn equation(&mut self, script: &str) {
        let size = { let c = self.para().end_cs; self.doc.info.cs(c).size };
        let b = crate::eqn::set(script, size as f32);
        let mut e = Equation { common: ObjCommon::inline_of(b.w.ceil() as i32, (b.up + b.down).ceil() as i32), script: script.into(), size, baseline: (b.up / (b.up + b.down).max(1.0) * 100.0) as i16, version: "Equation Version 60".into(), font: "HancomEQN".into(), ..Default::default() };
        e.common.margin = [56, 56, 0, 0];
        self.ctrl(Ctrl::Equation(Box::new(e)));
    }
    pub fn border(&mut self, v: &Value) -> u16 {
        let mut b = BorderFill::default();
        border_apply(&mut self.doc, &mut b, v);
        self.doc.border_id(b)
    }
    /// Puts a table whose cells carry row, column and spans; widths come from `cols` (units) or are even.
    pub fn table(&mut self, mut cells: Vec<Cell>, cols: Vec<i32>, total: i32) {
        cells.retain(|c| c.rs > 0 && c.cs > 0);
        if cells.is_empty() { return }
        let n = cells.iter().map(|c| c.col + c.cs).max().unwrap().max(cols.len() as u16) as usize;
        let rows = cells.iter().map(|c| c.row + c.rs).max().unwrap();
        // Holes are filled: every place of the grid belongs to a cell.
        let mut used = vec![false; n * rows as usize];
        for c in &cells { for r in c.row..c.row + c.rs { for k in c.col..c.col + c.cs { used[r as usize * n + k as usize] = true } } }
        let border = cells[0].border;
        for (i, u) in used.iter().enumerate() {
            if !u { cells.push(crate::edit::table::new_cell((i / n) as u16, (i % n) as u16, 0, 0, border, 0, 0)) }
        }
        let widths: Vec<i32> = if cols.len() == n && cols.iter().all(|w| *w > 0) {
            let sum: i64 = cols.iter().map(|w| *w as i64).sum();
            if sum > self.width as i64 { cols.iter().map(|w| (*w as i64 * self.width as i64 / sum) as i32).collect() } else { cols }
        } else { (0..n as i32).map(|i| total * (i + 1) / n as i32 - total * i / n as i32).collect() };
        for c in &mut cells {
            c.w = widths[c.col as usize..(c.col + c.cs) as usize].iter().sum();
            c.h = c.h.max(1282 * c.rs as i32);
        }
        let mut t = Table { common: ObjCommon::inline_of(widths.iter().sum(), 0), attr: 2 | 4, rows, cols: n as u16, pad: [510, 510, 141, 141], border, cells, ..Default::default() };
        t.common.set_inline(0);
        t.common.margin = [283; 4];
        t.sort_cells();
        crate::edit::table::fit(&mut t);
        self.close();
        self.open(0, &Value::Null);
        self.ctrl(Ctrl::Table(Box::new(t)));
        self.close();
    }
    pub fn note(&mut self, end: bool, paras: Vec<Arc<Para>>) {
        let mut paras = paras;
        let cs = paras[0].cs_at(0);
        let p = Arc::make_mut(&mut paras[0]);
        p.insert(0, &[Unit { c: OBJ, cs }, Unit { c: ' ', cs }], vec![Ctrl::AutoNum { kind: 1 + end as u8, fmt: 0, sup: false, num: 0, before: 0, after: b')' as u16 }]);
        self.ctrl(Ctrl::Note { end, num: 0, paras });
    }
    pub fn link(&mut self, url: &str, f: impl FnOnce(&mut Build)) {
        let id = 2_000_000 + next_rev() as u32;
        let esc = url.replace('\\', "\\\\").replace(':', "\\:").replace(';', "\\;");
        self.ctrl(Ctrl::Field(Field { kind: "%hlk".into(), command: format!("{esc};1;0;0;"), id, ..Default::default() }));
        f(self);
        self.ctrl(Ctrl::FieldEnd(id));
    }
    pub fn done(mut self) -> Document {
        while self.stack.len() > 1 {
            let v = self.leave();
            self.stack.last_mut().unwrap().extend(v);
        }
        let v = self.leave();
        self.doc.sections[0].paras = v;
        self.doc
    }
}
/// The outline styles look like headings.
pub fn headings(doc: &mut Document) {
    let looks = [(20.0, "#1f3864"), (16.0, "#2f5496"), (13.0, "#2f5496"), (12.0, "#404040"), (11.0, "#404040"), (10.0, "#595959"), (10.0, "#595959")];
    for (n, (size, color)) in looks.iter().enumerate() {
        let name = format!("개요 {}", n + 1);
        let Some(i) = doc.info.styles.iter().position(|s| s.name == name) else { continue };
        let mut c = doc.info.cs(0).clone();
        char_apply(doc, &mut c, &json!({ "size": size, "bold": true, "color": color, "font": "함초롬돋움" }));
        let cs = doc.cs_id(c) as u16;
        let mut p = ParaShape::default();
        para_apply(doc, &mut p, &json!({ "before": if n == 0 { 16.0 } else { 12.0 }, "after": 4.0, "keep_next": true, "align": "left" }));
        let ps = doc.ps_id(p);
        let st = &mut doc.info_mut().styles[i];
        (st.cs, st.ps, st.next) = (cs, ps, 0);
    }
}

/// The level of a heading paragraph, from 1.
/// The list a paragraph counts in: whether it has a bullet, and which one it is. Headings count in the list of
/// the section, unless that writes nothing before them.
pub fn list_of(doc: &Document, s: &ParaShape) -> Option<(bool, u16)> {
    match s.head() {
        1 => {
            let id = if s.numbering > 0 { s.numbering } else { doc.sections.first()?.def.numbering };
            let shown = doc.info.numberings.get((id as usize).checked_sub(1)?)?.levels.get(s.level() as usize)?;
            (!shown.format.is_empty()).then_some((false, id))
        }
        2 => Some((false, s.numbering)),
        3 => Some((true, s.numbering)),
        _ => None,
    }
}
pub fn heading_of(info: &DocInfo, p: &Para) -> Option<usize> {
    let name = info.styles.get(p.style as usize).map_or("", |s| s.name.as_str());
    if let Some(n) = name.strip_prefix("개요 ").or(name.strip_prefix("제목 ")).or(name.strip_prefix("Heading ")).and_then(|n| n.trim().parse::<usize>().ok()) { return Some(n.clamp(1, 6)) }
    let ps = info.ps(p.ps);
    (ps.head() == 1).then(|| (ps.level() as usize + 1).min(6))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_file_without_a_document_says_so() {
        let why = |name: &str, data: &[u8]| open(name, data, "").err().unwrap_or_default();
        assert_eq!(why("a.hwp", b""), "the file is empty (0 bytes)");
        assert_eq!(why("a.hwp", &[0; 4096]), "the file holds only zeros");
        assert_eq!(why("a.hwp", b"\x01\x02\x03 junk"), "not an HWP document");
        assert_eq!(why("a.hwp", b"HWP Document File V2.00 \x1a\x01\x02\x03\x04\x05"), "this HWP file is older than 3.0");
        assert!(open("a.txt", b"", "").is_ok() && open("a.md", b"", "").is_ok());
    }
    #[test]
    fn markdown_marks_are_shown_and_kept() {
        let v = mdview::render("[TOC]\n\n# 하나\n\n==형광== ++밑줄++ ~~줄~~ :smile: H~2~O x^2^ `==a==` HTML 앞 HTML\n\n*[HTML]: 뜻\n\n낱말\n: 설명\n", false, true);
        let html = v["html"].as_str().unwrap();
        for s in ["<mark>형광</mark>", "<sub>2</sub>", "<sup>2</sup>", "<abbr title=\"뜻\">HTML</abbr>", "<dt>", "<dd>", "==a==", "href=\"#", "😄"] { assert!(html.contains(s), "{s} is missing in {html}") }
    }
}

/// Reads any known format; the kind comes from the name, or from the bytes when the name says nothing.
pub fn open(name: &str, data: &[u8], password: &str) -> Result<Document, String> {
    let pw = Some(password).filter(|p| !p.is_empty());
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    // A file with nothing in it is no document: it must not look like a blank page.
    let written = matches!(ext.as_str(), "hwp" | "hwt" | "hwpx" | "hwtx" | "hml" | "docx" | "docm" | "dotx" | "odt" | "ott" | "rtf" | "epub" | "pdf");
    if written && data.iter().all(|b| *b == 0) { return Err(if data.is_empty() { "the file is empty (0 bytes)" } else { "the file holds only zeros" }.into()) }
    if data.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) { return crate::hwp::read(data, pw) }
    if let Some(v) = data.strip_prefix(b"HWP Document File") {
        // "V3.00" is known; 1.x and 2.x were written another way.
        if matches!(v.get(..3), Some([b' ', b'V', b'0'..=b'2'])) { return Err("this HWP file is older than 3.0".into()) }
        return crate::hwp3::read(data, pw);
    }
    if data.starts_with(b"PK") {
        return match ext.as_str() {
            "docx" | "docm" | "dotx" => docx::read(data),
            "odt" | "ott" => odt::read(data),
            "epub" => epub::read(data),
            _ => {
                let has = |n: &str| data.windows(n.len()).any(|w| w == n.as_bytes());
                if has("word/document.xml") { docx::read(data) } else if has("opendocument.text") { odt::read(data) } else if has("application/epub+zip") { epub::read(data) } else { crate::hwpx::read(data, pw) }
            }
        };
    }
    if data.starts_with(b"%PDF") { return Ok(crate::pdfin::Pdf::open(data.to_vec(), password)?.document()) }
    if data.starts_with(b"{\\rtf") { return rtf::read(data) }
    let s = text::decode(data);
    // Letters no text has: a file of another kind, or one that is broken.
    if written && s.chars().take(400).any(|c| c < ' ' && !matches!(c, '\n' | '\r' | '\t' | '\u{c}')) { return Err(if ext.starts_with('h') { "not an HWP document" } else { "the file is damaged" }.into()) }
    match ext.as_str() {
        "md" | "markdown" | "mdown" | "mkd" => Ok(md::read(&s, &|_| None)),
        "html" | "htm" | "xhtml" | "mht" => Ok(html::read(&s, &|_| None)),
        "csv" | "tsv" => Ok(text::read_csv(&s, if ext == "tsv" { '\t' } else { ',' })),
        "hml" => hml::read(&s),
        _ if s.contains("<HWPML ") && s.trim_start().starts_with('<') => hml::read(&s),
        _ if s.trim_start().to_lowercase().starts_with("<!doctype html") || s.trim_start().to_lowercase().starts_with("<html") => Ok(html::read(&s, &|_| None)),
        _ => Ok(text::read(&s)),
    }
}
/// Writes a format; `v` holds its options (password, page range …).
pub fn save(doc: &Document, ext: &str, v: &Value) -> Result<Vec<u8>, String> {
    let pw = v.get("password").and_then(|p| p.as_str()).filter(|p| !p.is_empty());
    // Formats that cannot record changes get the text as it will be: without the deleted words.
    // They also get letters every font has in place of the private codes of HWP.
    let own = matches!(ext, "hwp" | "hwpx");
    let deleted = !own && ext != "docx" && !doc.info.changes.is_empty();
    let settled = (!own).then(|| {
        let mut d = doc.clone();
        for s in &mut d.sections {
            walk_mut(&mut s.paras, &mut |p| {
                if p.text.iter().any(|u| u.c >= '\u{E000}' && crate::font::symbol(u.c).is_some()) {
                    for u in &mut p.text { u.c = crate::font::symbol(u.c).unwrap_or(u.c) }
                    p.rev = next_rev();
                }
                while let Some(m) = p.marks.iter().find(|m| m.kind == 17 && deleted).copied() {
                    p.remove(m.from, m.to);
                    p.marks.retain(|x| *x != m);
                    p.rev = next_rev();
                }
            });
        }
        d
    });
    let doc = settled.as_ref().unwrap_or(doc);
    let segs = crate::layout::segs(doc);
    Ok(match ext {
        "hwp" => crate::hwp::write(doc, &segs, pw)?,
        "hwpx" => crate::hwpx::write(doc, &segs, pw)?,
        "md" => md::write(doc, v.get("pictures").and_then(|p| p.as_str()) != Some("none")).into_bytes(),
        "html" => html::write(doc).into_bytes(),
        "txt" => text::write(doc).into_bytes(),
        "csv" => text::write_csv(doc)?.into_bytes(),
        "docx" => docx::write(doc)?,
        "odt" => odt::write(doc)?,
        "rtf" => rtf::write(doc),
        "epub" => epub::write(doc)?,
        _ => return Err("this format cannot be written".into()),
    })
}

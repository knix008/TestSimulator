//! Pages and sections, headers, notes, fields, links, forms, tables of contents.
use super::format::*;
use super::text::*;
use super::*;

const KINDS: [&str; 7] = ["page", "footnote", "endnote", "picture", "table", "equation", "pages"];
const PLACES: [&str; 11] = ["none", "top_left", "top_center", "top_right", "bottom_left", "bottom_center", "bottom_right", "top_outside", "bottom_outside", "top_inside", "bottom_inside"];
pub const PAPERS: [(&str, f64, f64); 14] = [
    ("A4", 210.0, 297.0), ("A3", 297.0, 420.0), ("A5", 148.0, 210.0), ("A6", 105.0, 148.0), ("B4", 257.0, 364.0), ("B5", 182.0, 257.0), ("Letter", 215.9, 279.4), ("Legal", 215.9, 355.6),
    ("F4", 210.0, 330.0), ("16K", 190.0, 260.0), ("8K", 260.0, 380.0), ("Postcard", 100.0, 148.0), ("DL", 110.0, 220.0), ("C5", 162.0, 229.0),
];

/// A line of the document's structure.
pub struct Node {
    pub depth: usize,
    pub kind: &'static str,
    pub text: String,
    pub pos: Pos,
    pub obj: Option<Obj>,
}
/// The beginning of a text, on one line.
fn short(s: &str) -> String {
    let mut out = String::new();
    for w in s.split_whitespace() {
        if !out.is_empty() { out.push(' ') }
        out += w;
        if out.chars().count() > 80 { return out.chars().take(80).collect::<String>() + "…" }
    }
    out
}
impl Editor {
    fn sec_of(&self, v: &Value) -> usize {
        v.i("section").map_or(self.sel.head.sec, |n| n.max(0) as usize).min(self.doc.sections.len() - 1)
    }
    pub fn page_json(&self, v: &Value) -> Value {
        let n = self.sec_of(v);
        let s = &self.doc.sections[n];
        let d = &s.def;
        let g = &d.page;
        let (w, h) = g.size();
        let c = self.columns_at(&if n == self.sel.head.sec { self.sel.head.clone() } else { Pos::new(n, &[], 0, 0) });
        let note = |s: &NoteShape| json!({ "format": s.attr & 255, "place": s.attr >> 8 & 3, "numbering": s.attr >> 10 & 3, "super": s.attr >> 12 & 1 == 1, "after_text": s.attr >> 13 & 1 == 1, "before": char::from_u32(s.before as u32).filter(|c| *c > '\0'), "after": char::from_u32(s.after as u32).filter(|c| *c > '\0'),
            "start": s.start, "line": line_json(&s.line), "line_length": if s.line_len < 0 { -1.0 } else { to_mm(s.line_len) }, "gap_above": to_mm(s.gap_above as i32), "gap_below": to_mm(s.gap_below as i32), "gap_between": to_mm(s.gap_between as i32) });
        json!({
            "section": n, "sections": self.doc.sections.len(), "width": to_mm(w), "height": to_mm(h), "landscape": g.attr & 1 == 1,
            "paper": PAPERS.iter().find(|p| (p.1 * MM - g.w as f64).abs() < 60.0 && (p.2 * MM - g.h as f64).abs() < 60.0).map(|p| p.0),
            "left": to_mm(g.left), "right": to_mm(g.right), "top": to_mm(g.top), "bottom": to_mm(g.bottom), "header": to_mm(g.header), "footer": to_mm(g.footer), "gutter": to_mm(g.gutter), "binding": g.attr >> 1 & 3,
            "columns": { "count": c.count().max(1), "kind": c.kind(), "dir": c.dir(), "same": c.same() == 1, "gap": to_mm(c.gap as i32), "widths": c.widths.iter().map(|w| json!([w.0, w.1])).collect::<Vec<_>>(), "line": line_json(&c.line) },
            "starts": { "page": d.starts[0], "picture": d.starts[1], "table": d.starts[2], "equation": d.starts[3] }, "page_start": d.attr >> 20 & 3,
            "hide_first": { "header": d.attr & 1 != 0, "footer": d.attr & 2 != 0, "master": d.attr & 4 != 0, "border": d.attr & 8 != 0, "fill": d.attr & 16 != 0, "number": d.attr & 32 != 0 },
            "hide_empty": d.attr >> 19 & 1 == 1, "grid_v": to_mm(d.grid_v as i32), "grid_h": to_mm(d.grid_h as i32), "tab": to_pt(d.tab) / 2.0, "numbering": d.numbering,
            "border": { "from": if d.borders[0].attr & 1 == 1 { "page" } else { "paper" }, "gap": d.borders[0].gap.map(|v| to_mm(v as i32)), "header_inside": d.borders[0].attr & 2 != 0, "footer_inside": d.borders[0].attr & 4 != 0, "fill_area": d.borders[0].attr >> 3 & 3, "look": self.doc.info.border(d.borders[0].border).map(border_json) },
            "footnote": note(&d.footnote), "endnote": note(&d.endnote), "masters": d.masters.iter().map(|m| ["both", "even", "odd", "last", "page"][(m.apply as usize).min(4)]).collect::<Vec<_>>(),
        })
    }
    /// `where`: section (the caret's), all, from_here (a new section begins at the caret).
    pub fn page_setup(&mut self, v: &Value) -> Res {
        if v.s("where") == "from_here" { self.insert_break("section")? ; }
        let secs: Vec<usize> = if v.s("where") == "all" { (0..self.doc.sections.len()).collect() } else { vec![self.sec_of(v)] };
        for n in secs {
            let mut d = self.doc.sections[n].def.clone();
            let g = &mut d.page;
            if let Some(p) = PAPERS.iter().find(|p| p.0.eq_ignore_ascii_case(v.s("paper"))) { (g.w, g.h) = ((p.1 * MM).round() as i32, (p.2 * MM).round() as i32) }
            if let Some(b) = v.b("landscape") { g.attr = g.attr & !1 | b as u32 }
            let turned = g.attr & 1 == 1;
            if let Some(w) = v.mm("width") { if turned { g.h = w } else { g.w = w } }
            if let Some(w) = v.mm("height") { if turned { g.w = w } else { g.h = w } }
            for (k, x) in [("left", &mut g.left), ("right", &mut g.right), ("top", &mut g.top), ("bottom", &mut g.bottom), ("header", &mut g.header), ("footer", &mut g.footer), ("gutter", &mut g.gutter)] {
                if let Some(n) = v.mm(k) { *x = n.max(0) }
            }
            if let Some(n) = v.i("binding") { set_bits(&mut g.attr, 1, 2, n as u32) }
            let (w, h) = g.size();
            if w - g.left - g.right - g.gutter < 2000 || h - g.top - g.bottom - g.header - g.footer < 2000 { return fail("the margins leave no room for text") }
            if let Some(s) = v.get("starts") {
                for (i, k) in ["page", "picture", "table", "equation"].iter().enumerate() { if let Some(n) = s.i(k) { d.starts[i] = n as u16 } }
            }
            if let Some(n) = v.i("page_start") { set_bits(&mut d.attr, 20, 2, n as u32) }
            if let Some(s) = v.get("hide_first") {
                for (i, k) in ["header", "footer", "master", "border", "fill", "number"].iter().enumerate() { if let Some(b) = s.b(k) { set_bits(&mut d.attr, i as u32, 1, b as u32) } }
            }
            if let Some(b) = v.b("hide_empty") { set_bits(&mut d.attr, 19, 1, b as u32) }
            if let Some(n) = v.mm("grid_v") { d.grid_v = n as u16 }
            if let Some(n) = v.mm("grid_h") { d.grid_h = n as u16 }
            if let Some(n) = v.n("tab") { d.tab = (n * 200.0) as i32 }
            if let Some(b) = v.get("border") {
                if b.is_null() { d.borders.iter_mut().for_each(|b| b.border = 1) } else {
                    let mut q = d.borders[0].clone();
                    if !b.s("from").is_empty() { q.attr = q.attr & !1 | (b.s("from") == "page") as u32 }
                    if let Some(x) = b.b("header_inside") { set_bits(&mut q.attr, 1, 1, x as u32) }
                    if let Some(x) = b.b("footer_inside") { set_bits(&mut q.attr, 2, 1, x as u32) }
                    if let Some(x) = b.i("fill_area") { set_bits(&mut q.attr, 3, 2, x as u32) }
                    if let Some(a) = b.get("gap").and_then(|a| a.as_array()) { for i in 0..4 { q.gap[i] = (a.get(i).and_then(|x| x.as_f64()).unwrap_or(5.0) * MM) as i16 } }
                    if let Some(l) = b.get("look") {
                        let mut f = self.doc.info.border(q.border).cloned().unwrap_or_default();
                        if l.is_null() { f = BorderFill::default() }
                        border_apply(&mut self.doc, &mut f, l);
                        q.border = self.doc.border_id(f);
                    }
                    d.borders = [q.clone(), q.clone(), q];
                }
            }
            for (k, s) in [("footnote", &mut d.footnote), ("endnote", &mut d.endnote)] {
                let Some(x) = v.get(k) else { continue };
                if let Some(n) = x.i("format") { set_bits(&mut s.attr, 0, 8, n as u32) }
                if let Some(n) = x.i("place") { set_bits(&mut s.attr, 8, 2, n as u32) }
                if let Some(n) = x.i("numbering") { set_bits(&mut s.attr, 10, 2, n as u32) }
                if let Some(n) = x.b("super") { set_bits(&mut s.attr, 12, 1, n as u32) }
                if x.get("before").is_some() { s.before = x.s("before").chars().next().map_or(0, |c| c as u16) }
                if x.get("after").is_some() { s.after = x.s("after").chars().next().map_or(0, |c| c as u16) }
                if let Some(n) = x.i("start") { s.start = n.max(1) as u16 }
                if let Some(l) = x.get("line") { line_apply(&mut s.line, l) }
                if let Some(n) = x.n("line_length") { s.line_len = if n < 0.0 { -1 } else { (n * MM) as i32 } }
                if let Some(n) = x.mm("gap_above") { s.gap_above = n as u16 }
                if let Some(n) = x.mm("gap_below") { s.gap_below = n as u16 }
                if let Some(n) = x.mm("gap_between") { s.gap_between = n as u16 }
            }
            self.doc.sections[n].def = d;
            if let Some(c) = v.get("columns") { self.set_columns(c, Some(n))? }
        }
        self.doc.lines = Default::default();
        self.touch();
        ok()
    }
    /// Columns from the caret's place on, or of a whole section.
    pub fn set_columns(&mut self, v: &Value, sec: Option<usize>) -> Result<(), String> {
        let h = self.sel.head.clone();
        let n = sec.unwrap_or(h.sec);
        let mut c = self.columns_at(&if n == h.sec { h.clone() } else { Pos::new(n, &[], 0, 0) });
        if let Some(k) = v.i("count") {
            c.set_count(k.clamp(1, 20) as u32);
            if v.get("widths").is_none() { c.widths.clear(); c.set_same(1) }
            if k > 1 && c.gap == 0 { c.gap = 2268 }
        }
        if let Some(k) = v.i("kind") { c.set_kind(k as u32) }
        if let Some(k) = v.i("dir") { c.set_dir(k as u32) }
        if let Some(k) = v.mm("gap") { c.gap = k as i16 }
        if let Some(l) = v.get("line") { line_apply(&mut c.line, l) }
        if let Some(a) = v.get("widths").and_then(|a| a.as_array()) {
            c.widths = a.iter().map(|w| (w[0].as_u64().unwrap_or(0) as u16, w[1].as_u64().unwrap_or(0) as u16)).collect();
            c.set_same(c.widths.is_empty() as u32);
        }
        let s = &mut self.doc.sections[n];
        // The definition that holds at the caret changes.
        let top = if n == h.sec { h.steps.first().map_or(h.para, |s| s.0 as usize) } else { s.paras.len() - 1 };
        let hit = s.paras[..=top.min(s.paras.len() - 1)].iter().enumerate().rev().find_map(|(i, p)| p.ctrls.iter().rposition(|c| matches!(c, Ctrl::Columns(_))).map(|k| (i, k)));
        match hit {
            Some((i, k)) => {
                let p = Arc::make_mut(&mut s.paras[i]);
                p.ctrls[k] = Ctrl::Columns(c);
                p.rev = next_rev();
            }
            None => s.cols = c,
        }
        self.touch();
        Ok(())
    }

    // --- Header, footer, notes ---------------------------------------------------------------------------------------

    /// Goes into the header or footer of the caret's section; makes it when there is none.
    pub fn header(&mut self, foot: bool, apply: u8, v: &Value) -> Res {
        let sec = self.sel.head.sec;
        let top = self.sel.head.steps.first().filter(|s| s.0 < MEMO).map_or(self.sel.head.para, |s| s.0 as usize);
        let find = |d: &Document| d.sections[sec].paras.iter().enumerate().flat_map(|(i, p)| p.ctrls.iter().enumerate().map(move |(n, c)| (i, n, c))).filter(|(_, _, c)| matches!(c, Ctrl::Header { foot: f, apply: a, .. } if *f == foot && *a == apply)).map(|x| (x.0, x.1)).collect::<Vec<_>>();
        let have = find(&self.doc);
        if v.b("delete") == Some(true) {
            for (i, n) in have.into_iter().rev() {
                let p = self.doc.para_mut(&Pos::new(sec, &[], i, 0)).unwrap();
                let at = p.ctrl_pos(n);
                p.remove(at, at + 1);
            }
            self.caret_to(Pos::new(sec, &[], top, 0));
            self.touch();
            return ok();
        }
        let (i, n) = match have.iter().rev().find(|x| x.0 <= top).or(have.first()) {
            Some(x) => *x,
            None => {
                let st = self.doc.info.styles.iter().find(|s| s.name == "머리말" || s.name_en == "Header").cloned();
                let id = st.as_ref().and_then(|s| self.doc.info.styles.iter().position(|x| x == s)).unwrap_or(0);
                let p = Para { style: id as u8, ..Para::new(st.as_ref().map_or(0, |s| s.ps), st.as_ref().map_or(0, |s| s.cs as u32)) };
                let at = Pos::new(sec, &[], 0, 0);
                let cs = self.doc.para(&at).unwrap().cs_at(0);
                self.doc.para_mut(&at).unwrap().insert_ctrl(0, Ctrl::Header { foot, apply, paras: vec![Arc::new(p)] }, cs);
                (0, 0)
            }
        };
        self.touch();
        let mut to = Pos::new(sec, &[], 0, 0).inner(i, n, 0);
        if v.get("text").is_some() {
            let list = self.doc.list_mut(sec, &to.steps).unwrap();
            let p = list[0].clone();
            *list = v.s("text").split('\n').map(|l| Arc::new(Para { style: p.style, ..Para::with(l, p.ps, p.cs_at(0)) })).collect();
            if v.get("align").is_some() {
                self.caret_to(to.clone());
                self.set_para(&json!({ "align": v["align"] }))?;
            }
        }
        if v.b("stay") == Some(true) {
            to = Pos::new(sec, &[], top, 0);
        } else {
            to.para = usize::MAX;
            to.off = usize::MAX;
        }
        self.caret_to(to);
        ok()
    }
    pub fn insert_note(&mut self, end: bool, text: &str) -> Res {
        if self.sel.head.steps.iter().enumerate().any(|(i, s)| !matches!(self.doc.ctrl(self.sel.head.sec, &self.sel.head.steps[..i], s.0 as usize, s.1 as usize), Some(Ctrl::Table(_)))) {
            return fail("a note stands in the body text or in a table");
        }
        let name = if end { ("미주", "Endnote") } else { ("각주", "Footnote") };
        let st = self.doc.info.styles.iter().position(|s| s.name == name.0 || s.name_en == name.1);
        let (ps, cs) = st.map_or((0, 0), |i| (self.doc.info.styles[i].ps, self.doc.info.styles[i].cs as u32));
        let shape = if end { &self.doc.sections[self.sel.head.sec].def.endnote } else { &self.doc.sections[self.sel.head.sec].def.footnote };
        let mut p = Para { style: st.unwrap_or(0) as u8, ..Para::new(ps, cs) };
        p.push_ctrl(Ctrl::AutoNum { kind: 1 + end as u8, fmt: (shape.attr & 255) as u8, sup: false, num: 0, before: shape.before, after: shape.after }, cs);
        p.push_str(" ", cs);
        p.push_str(text, cs);
        let h = self.sel.head.clone();
        if self.has_range() { let b = self.span().b; self.caret_to(h.at(b.0, b.1)); }
        let o = self.put_ctrl(Ctrl::Note { end, num: 0, paras: vec![Arc::new(p)] })?;
        if text.is_empty() {
            let mut to = Pos::new(o.sec, &o.steps, 0, 0).inner(o.para, o.ctrl, 0);
            to.off = usize::MAX;
            self.caret_to(to);
        }
        ok()
    }
    /// Out of a cell, note, header or box to the text around it.
    pub fn leave(&mut self) -> Res {
        if !self.sel.objs.is_empty() {
            self.sel.objs.clear();
            return ok();
        }
        let h = self.sel.head.clone();
        match h.outer(&self.doc) {
            Some((o, _)) => self.caret_to(o.at(o.para, o.off + 1)),
            None if !h.steps.is_empty() => self.caret_to(Pos::new(h.sec, &[], 0, 0)),
            None => { let h = self.sel.head.clone(); self.caret_to(h) }
        }
        ok()
    }
    pub fn insert_misc(&mut self, what: &str, v: &Value) -> Res {
        let ch = |k: &str| v.s(k).chars().next().map_or(0, |c| c as u16);
        let c = match what {
            "page_number" => {
                // One place of the number for the section.
                let pos = v.get("place").and_then(|p| index(&PLACES, p)).unwrap_or(5) as u8;
                let sec = self.sel.head.sec;
                let s = &mut self.doc.sections[sec];
                for p in &mut s.paras {
                    if let Some(n) = p.ctrls.iter().position(|c| matches!(c, Ctrl::PageNum { .. })) {
                        let p = Arc::make_mut(p);
                        let at = p.ctrl_pos(n);
                        p.remove(at, at + 1);
                        p.rev = next_rev();
                    }
                }
                if pos > 0 {
                    let c = Ctrl::PageNum { fmt: v.i("format").unwrap_or(0) as u8, pos, user: 0, before: ch("before"), after: ch("after"), dash: if v.b("dash").unwrap_or(true) { '-' as u16 } else { 0 } };
                    let p = Arc::make_mut(&mut s.paras[0]);
                    let cs = p.cs_at(0);
                    p.insert_ctrl(0, c, cs);
                    p.rev = next_rev();
                    if sec == self.sel.head.sec && self.sel.head.steps.is_empty() && self.sel.head.para == 0 {
                        let h = self.sel.head.clone();
                        self.caret_to(h.at(0, h.off + 1));
                    }
                }
                self.touch();
                return ok();
            }
            "auto_number" => Ctrl::AutoNum { kind: v.get("kind").and_then(|k| index(&KINDS, k)).unwrap_or(0) as u8, fmt: v.i("format").unwrap_or(0) as u8, sup: false, num: 0, before: ch("before"), after: ch("after") },
            "new_number" => Ctrl::NewNum { kind: v.get("kind").and_then(|k| index(&KINDS, k)).unwrap_or(0) as u8, num: v.i("number").unwrap_or(1).clamp(1, 65535) as u16 },
            "page_hide" => {
                let mut b = 0;
                for (i, k) in ["header", "footer", "master", "border", "fill", "number"].iter().enumerate() { b |= (v.b(k) == Some(true)) as u32 * (1 << i) }
                Ctrl::PageHide(b)
            }
            "page_odd" => Ctrl::PageOdd(v.i("kind").unwrap_or(2) as u32),
            "bookmark" => {
                if v.s("name").is_empty() { return fail("a bookmark needs a name") }
                if self.bookmarks().iter().any(|b| b.0 == v.s("name")) { return fail("a bookmark has this name already") }
                Ctrl::Bookmark(v.s("name").into())
            }
            "index_mark" => {
                let w = [v.s("first"), v.s("text")].into_iter().find(|w| !w.is_empty()).map_or_else(|| self.selected_text(), String::from);
                if w.trim().is_empty() { return fail("an index mark needs a word") }
                let h = self.span().a;
                let p = self.sel.head.clone();
                self.caret_to(p.at(h.0, h.1));
                Ctrl::IndexMark(w.trim().into(), v.s("second").into())
            }
            "overlap" => {
                if v.s("text").is_empty() { return fail("text is missing") }
                Ctrl::Overlap { text: v.s("text").chars().take(9).collect(), frame: v.i("frame").unwrap_or(1) as u8, size: v.i("size").unwrap_or(-3) as i8, spread: 0, css: vec![] }
            }
            "ruby" => {
                let base = if v.s("base").is_empty() { self.selected_text() } else { v.s("base").into() };
                if base.is_empty() { return fail("select the word first") }
                Ctrl::Ruby { base, note: v.s("note").into(), pos: (v.s("place") == "below") as u8, ratio: v.i("ratio").unwrap_or(50) as u8, style: 0, align: 0 }
            }
            "comment" => {
                let cs = self.typing_cs();
                Ctrl::Hidden(v.s("text").split('\n').map(|l| Arc::new(Para::with(l, 0, cs))).collect())
            }
            _ => return fail("unknown thing to insert"),
        };
        if matches!(what, "auto_number" | "overlap" | "ruby") { self.delete_selection()?; } else { let h = self.sel.head.clone(); self.caret_to(h) }
        self.put_ctrl(c)?;
        ok()
    }
    pub fn bookmarks(&self) -> Vec<(String, Pos)> {
        let mut v = vec![];
        self.each_ctrl(&mut |p, c| if let Ctrl::Bookmark(n) = c { v.push((n.clone(), p.clone())) });
        v
    }
    /// Every control with its place.
    pub fn each_ctrl(&self, f: &mut dyn FnMut(&Pos, &Ctrl)) {
        fn look(l: &[Arc<Para>], at: &Pos, f: &mut dyn FnMut(&Pos, &Ctrl)) {
            for (i, p) in l.iter().enumerate() {
                for (n, c) in p.ctrls.iter().enumerate() {
                    let q = at.at(i, p.ctrl_pos(n));
                    f(&q, c);
                    for k in c.lists() { look(c.list(k).unwrap(), &q.inner(i, n, k), f) }
                }
            }
        }
        for (i, s) in self.doc.sections.iter().enumerate() { look(&s.paras, &Pos::new(i, &[], 0, 0), f) }
    }

    // --- Fields ------------------------------------------------------------------------------------------------------

    /// Puts a field around the selection, or around new words.
    pub fn put_field(&mut self, mut f: Field, words: Option<&str>, look: Option<&Value>) -> Res {
        f.id = self.doc.fresh_id();
        let id = f.id;
        if self.has_range() && words.is_none() {
            let r = self.span();
            if r.a.0 != r.b.0 { return fail("select words of one paragraph") }
            let at = Pos::new(r.sec, &r.steps, r.a.0, r.a.1);
            let p = self.doc.para_mut(&at).unwrap();
            let cs = p.cs_at(r.a.1);
            p.insert_ctrl(r.b.1, Ctrl::FieldEnd(id), cs);
            p.insert_ctrl(r.a.1, Ctrl::Field(f), cs);
            self.touch();
            self.select(at.at(r.a.0, r.a.1 + 1), at.at(r.a.0, r.b.1 + 1));
            if let Some(l) = look { self.set_char(l)?; }
            let to = at.at(r.a.0, r.b.1 + 2);
            self.caret_to(to);
            return ok();
        }
        self.delete_selection()?;
        let words = words.unwrap_or("");
        let h = self.sel.head.clone();
        self.put_ctrl(Ctrl::Field(f))?;
        let cs = self.typing_cs();
        if !words.is_empty() { self.put_text(words, cs)?; }
        let e = self.sel.head.clone();
        self.put_ctrl(Ctrl::FieldEnd(id))?;
        let after = self.sel.head.clone();
        if let Some(l) = look {
            self.select(h.at(h.para, h.off + 1), e);
            self.set_char(l)?;
            // The mark wears it too: typing over the words needs the plain look.
        }
        self.caret_to(after);
        ok()
    }
    pub fn today(&self) -> [i64; 6] {
        crate::util::date(self.now + self.zone * 60)
    }
    pub fn insert_field(&mut self, kind: &str, v: &Value) -> Res {
        let link = json!({ "color": "#0563c1", "underline": "bottom", "underline_color": "#0563c1" });
        match kind {
            "hyperlink" => {
                let url = v.s("url");
                if url.is_empty() { return fail("an address is missing") }
                let safe = ["http://", "https://", "mailto:", "ftp://", "file:", "#", "tel:"].iter().any(|s| url.to_lowercase().starts_with(s)) || !url.contains(':');
                if !safe { return fail("this kind of address is not allowed") }
                let kind = if url.starts_with('#') { 0 } else if url.starts_with("mailto:") { 2 } else { 1 };
                let esc = url.replace('\\', "\\\\").replace(':', "\\:").replace(';', "\\;");
                let words = if self.has_range() { None } else { Some(if v.s("text").is_empty() { url } else { v.s("text") }).map(String::from) };
                self.put_field(Field { kind: "%hlk".into(), command: format!("{esc};{kind};0;0;"), ..Default::default() }, words.as_deref(), Some(&link))
            }
            "press_here" => {
                let guide = if v.s("guide").is_empty() { "이곳을 마우스로 누르고 내용을 입력하세요." } else { v.s("guide") };
                self.put_field(Field { kind: "%clk".into(), attr: 1, command: guide_command(guide, v.s("help"), v.s("name")), name: v.s("name").into(), ..Default::default() }, Some(guide), Some(&json!({ "color": "#ff0000", "italic": true })))
            }
            "date" => {
                let s = self.date_text(v.s("format"));
                if v.b("field") == Some(false) { return self.insert_text(&s) }
                let f = if v.s("format").is_empty() { "\\:1" } else { v.s("format") };
                self.put_field(Field { kind: "%dte".into(), command: f.into(), ..Default::default() }, Some(&s), None)
            }
            "summary" => {
                let m = &self.doc.meta;
                let (cmd, s) = match v.s("what") { "author" => ("$author", &m.author), "subject" => ("$subject", &m.subject), "keywords" => ("$keywords", &m.keywords), "last_author" => ("$lastsaveby", &m.last_author), "date" => ("$createtime", &m.date), _ => ("$title", &m.title) };
                let s = if s.is_empty() { " ".to_string() } else { s.clone() };
                self.put_field(Field { kind: "%smr".into(), command: cmd.into(), ..Default::default() }, Some(&s), None)
            }
            "mail_merge" => {
                let n = v.s("name");
                if n.is_empty() { return fail("a merge field needs a name") }
                self.put_field(Field { kind: "%mmg".into(), command: n.into(), name: n.into(), ..Default::default() }, Some(&format!("{{{{{n}}}}}")), None)
            }
            "cross_ref" => {
                // To a bookmark or an object: its number, page or words.
                let name = v.s("name");
                let what = if v.s("what").is_empty() { "page" } else { v.s("what") }.to_string();
                let s = self.ref_text(name, &what)?;
                self.put_field(Field { kind: "%xrf".into(), command: format!("?#{name};{what};"), ..Default::default() }, Some(&s), None)
            }
            _ => fail("unknown field"),
        }
    }
    pub fn date_text(&self, format: &str) -> String {
        let [y, m, d, h, n, s] = self.today();
        let wd = (crate::util::days(y, m, d) + 4).rem_euclid(7) as usize;
        let f = if format.is_empty() || format.starts_with('\\') { "yyyy년 M월 d일" } else { format };
        let mut o = String::new();
        let c: Vec<char> = f.chars().collect();
        let mut i = 0;
        while i < c.len() {
            let n0 = c[i..].iter().take_while(|x| **x == c[i]).count();
            let two = |v: i64| if n0 > 1 { format!("{v:02}") } else { v.to_string() };
            match c[i] {
                'y' => o += &if n0 > 2 { y.to_string() } else { format!("{:02}", y % 100) },
                'M' if n0 >= 3 => o += ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m as usize - 1],
                'M' => o += &two(m),
                'd' => o += &two(d),
                'h' => o += &two(if h % 12 == 0 { 12 } else { h % 12 }),
                'H' => o += &two(h),
                'm' => o += &two(n),
                's' => o += &two(s),
                'a' => o += if h < 12 { "오전" } else { "오후" },
                'A' => o += if h < 12 { "AM" } else { "PM" },
                'E' => { let k = ["일", "월", "화", "수", "목", "금", "토"][wd]; o += k; if n0 > 1 { o += "요일" } }
                'W' => o += ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][wd],
                x => { o.extend(std::iter::repeat_n(x, n0)) }
            }
            i += n0;
        }
        o
    }
    fn ref_text(&mut self, name: &str, what: &str) -> Result<String, String> {
        let mut at = self.bookmarks().into_iter().find(|b| b.0 == name).map(|b| b.1);
        if at.is_none() {
            // "table 3", "picture 2": objects by their caption's number.
            let (k, n) = name.split_once(' ').unwrap_or((name, "1"));
            let n: usize = n.trim().parse().unwrap_or(0);
            let mut i = 0;
            let want = match k { "table" => "table", "equation" => "equation", _ => "picture" };
            self.each_ctrl(&mut |p, c| {
                if c.common().is_some() && c.caption().is_some() {
                    let kind = match object::kind_of(c) { "table" => "table", "equation" => "equation", _ => "picture" };
                    if kind == want { i += 1; if i == n && at.is_none() { at = Some(p.clone()) } }
                }
            });
            if what == "number" && at.is_some() { return Ok(n.to_string()) }
        }
        let p = at.ok_or("there is no such place in the document")?;
        Ok(match what {
            "text" => self.doc.para(&p).map_or(String::new(), |q| q.plain().chars().take(80).collect()),
            _ => { let i = self.page_of(&p); self.layout().pages.get(i).map_or(1, |p| p.num).to_string() }
        })
    }
    /// Dates, references and document data in fields are brought up to date.
    pub fn update_fields(&mut self) -> Res {
        let mut found: Vec<(Pos, Field)> = vec![];
        self.each_ctrl(&mut |p, c| if let Ctrl::Field(f) = c { if matches!(f.kind.as_str(), "%xrf" | "%smr") { found.push((p.clone(), f.clone())) } });
        let keep = self.sel.clone();
        let mut n = 0;
        for (p, f) in found.into_iter().rev() {
            let s = if f.kind == "%smr" {
                let m = &self.doc.meta;
                match f.command.trim_end_matches('*') { "$author" => m.author.clone(), "$subject" => m.subject.clone(), "$keywords" => m.keywords.clone(), "$lastsaveby" => m.last_author.clone(), "$title" => m.title.clone(), _ => continue }
            } else {
                let c = f.command.trim_start_matches("?#");
                let v: Vec<&str> = c.split(';').collect();
                match self.ref_text(v[0], v.get(1).unwrap_or(&"page")) { Ok(s) => s, Err(_) => continue }
            };
            let Some(q) = self.field_around(&p.at(p.para, p.off + 1), &|g| g.id == f.id) else { continue };
            if q.a.0 != q.b.0 || s.is_empty() { continue }
            let at = p.at(q.a.0, q.a.1 + 1);
            let r = Range { sec: p.sec, steps: p.steps.clone(), a: at.place(), b: q.b };
            if self.text_of(&r) == s { continue }
            let w = self.doc.para_mut(&at).unwrap();
            let cs = w.cs_at(at.off);
            w.remove(at.off, q.b.1);
            w.insert(at.off, &s.chars().map(|c| Unit { c, cs }).collect::<Vec<_>>(), vec![]);
            n += 1;
        }
        self.sel = keep;
        if n > 0 { self.touch() }
        Ok(json!({ "changed": n }))
    }
    /// Fields that ask for words: name, guide and what stands there now.
    pub fn form_fields(&self) -> Vec<Value> {
        let mut v = vec![];
        self.each_ctrl(&mut |p, c| match c {
            Ctrl::Field(f) if matches!(f.kind.as_str(), "%clk" | "%mmg") => {
                let guide = guide_of(&f.command);
                let text = self.field_around(&p.at(p.para, p.off + 1), &|g| g.id == f.id).map(|q| self.text_of(&Range { sec: p.sec, steps: p.steps.clone(), a: (q.a.0, q.a.1 + 1), b: q.b })).unwrap_or_default();
                let empty = text == guide;
                v.push(json!({ "kind": if f.kind == "%clk" { "press_here" } else { "merge" }, "name": f.name, "guide": guide, "text": if empty { "" } else { &text }, "pos": p.json(), "id": f.id }));
            }
            Ctrl::Table(t) => for (n, c) in t.cells.iter().enumerate().filter(|c| !c.1.name.is_empty()) {
                let k = self.doc.para(p).map_or(0, |q| q.ctrl_index(p.off));
                v.push(json!({ "kind": "cell", "name": c.name, "text": c.paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n"), "pos": p.inner(p.para, k, n).json() }));
            },
            Ctrl::Form(f) => v.push(json!({ "kind": "form", "name": f.get("Name"), "text": if f.kind == "edt" || f.kind == "cbx" { f.get("Text") } else { f.get("Value") }, "type": f.kind, "pos": p.json() })),
            _ => {}
        });
        v
    }
    /// Fills fields, named cells and form objects by name: {"name": "words", …}. All of a name are filled.
    pub fn fill_fields(&mut self, v: &Value) -> Res {
        let m = v.get("values").and_then(|m| m.as_object()).ok_or("values are missing")?.clone();
        let mut n = 0;
        for f in self.form_fields().into_iter().rev() {
            let Some(x) = m.get(f.s("name")).filter(|_| !f.s("name").is_empty()) else { continue };
            let s = x.as_str().map(String::from).unwrap_or_else(|| x.to_string());
            let p = Pos::from(&f["pos"]).unwrap();
            match f.s("kind") {
                "cell" => {
                    let st = *p.steps.last().unwrap();
                    let o = Obj { sec: p.sec, steps: p.steps[..p.steps.len() - 1].to_vec(), para: st.0 as usize, ctrl: st.1 as usize };
                    self.set_cell(&o, st.2 as usize, &s)?;
                }
                "form" => {
                    let k = self.doc.para(&p).unwrap().ctrl_index(p.off);
                    if let Some(Ctrl::Form(q)) = self.doc.ctrl_mut(p.sec, &p.steps, p.para, k) {
                        if q.kind == "edt" || q.kind == "cbx" { q.set("Text", "wstring", &s) } else { q.set("Value", "int", if s == "true" || s == "1" { "1" } else { "0" }) }
                    }
                }
                _ => {
                    let id = f["id"].as_u64().unwrap() as u32;
                    let Some(q) = self.field_around(&p.at(p.para, p.off + 1), &|g| g.id == id) else { continue };
                    let cs = self.doc.list(p.sec, &p.steps).unwrap()[q.a.0].cs_at(q.a.1);
                    let r = Range { sec: p.sec, steps: p.steps.clone(), a: (q.a.0, q.a.1 + 1), b: q.b };
                    self.cut_range(&r)?;
                    self.caret_to(p.at(q.a.0, q.a.1 + 1));
                    self.put_text(&s, cs)?;
                }
            }
            n += 1;
        }
        self.touch();
        Ok(json!({ "filled": n }))
    }
    /// One document for all rows of data: each on pages of its own.
    pub fn mail_merge(&mut self, v: &Value) -> Result<Document, String> {
        let rows = v.get("rows").and_then(|r| r.as_array()).ok_or("rows of data are missing")?.clone();
        if rows.is_empty() { return fail("rows of data are missing") }
        if rows.len() > 3000 { return fail("at most 3000 rows at once") }
        let mut out: Option<Editor> = None;
        for r in rows {
            let mut e = Editor::new(self.doc.clone());
            e.now = self.now;
            e.fill_fields(&json!({ "values": r }))?;
            // The marks have done their work.
            e.every_para(&mut |p| {
                while let Some(n) = p.ctrls.iter().position(|c| matches!(c, Ctrl::Field(f) if f.kind == "%mmg")) {
                    let id = if let Ctrl::Field(f) = &p.ctrls[n] { f.id } else { 0 };
                    let at = p.ctrl_pos(n);
                    p.remove(at, at + 1);
                    if let Some(n) = p.ctrls.iter().position(|c| matches!(c, Ctrl::FieldEnd(i) if *i == id)) { let at = p.ctrl_pos(n); p.remove(at, at + 1) }
                    p.rev = next_rev();
                }
            });
            match &mut out {
                None => out = Some(e),
                Some(o) => {
                    let mut im = list::Import::new(&e.doc);
                    for s in &e.doc.sections {
                        let mut s = s.clone();
                        im.section(&mut o.doc, &mut s.def);
                        for p in &mut s.paras { let q = Arc::make_mut(p); im.para(&mut o.doc, q); renew(q) }
                        s.def.starts[0] = 1;
                        o.doc.sections.push(s);
                    }
                }
            }
        }
        Ok(out.unwrap().doc)
    }
    /// `kind`: button, check, radio, combo, edit.
    pub fn insert_form(&mut self, v: &Value) -> Res {
        let kind = match v.s("kind") { "check" => "cbt", "radio" => "rbt", "combo" => "cbx", "edit" => "edt", _ => "pbt" };
        let (w, h) = (v.mm("width").unwrap_or(mm(if kind == "edt" || kind == "cbx" { 40 } else { 30 })), v.mm("height").unwrap_or(mm(7)));
        let mut f = Form { common: ObjCommon::inline_of(w, h), kind: kind.into(), props: vec![] };
        let n = 1 + { let mut n = 0; self.each_ctrl(&mut |_, c| n += matches!(c, Ctrl::Form(_)) as usize); n };
        let name = if v.s("name").is_empty() { format!("{}{n}", match kind { "cbt" => "CheckBox", "rbt" => "RadioButton", "cbx" => "ComboBox", "edt" => "Edit", _ => "PushButton" }) } else { v.s("name").into() };
        f.set("Name", "wstring", &name);
        f.set("ForeColor", "int", "0");
        f.set("BackColor", "int", "16777215");
        f.set("Enabled", "bool", "1");
        f.set("DrawFrame", "bool", "1");
        if kind == "cbx" || kind == "edt" { f.set("Text", "wstring", v.s("text")) } else { f.set("Caption", "wstring", if v.s("text").is_empty() { &name } else { v.s("text") }); f.set("Value", "int", if v.b("value") == Some(true) { "1" } else { "0" }) }
        if kind == "rbt" { f.set("RadioGroupName", "wstring", v.s("group")) }
        if kind == "cbx" { f.set("Items", "wstring", &v.get("items").and_then(|a| a.as_array()).map_or(String::new(), |a| a.iter().filter_map(|s| s.as_str()).collect::<Vec<_>>().join("\n"))) }
        self.put_ctrl(Ctrl::Form(Box::new(f)))?;
        ok()
    }

    // --- Contents and index --------------------------------------------------------------------------------------------

    /// The headings of the document: outline paragraphs.
    pub fn outline(&self) -> Vec<(usize, String, Pos)> {
        let c = crate::count::count(&self.doc);
        let mut v = vec![];
        for (s, sec) in self.doc.sections.iter().enumerate() {
            for (i, p) in sec.paras.iter().enumerate() {
                let ps = self.doc.info.ps(p.ps);
                let name = self.doc.info.styles.get(p.style as usize).map_or("", |s| s.name.as_str());
                let by_style = name.strip_prefix("개요 ").or(name.strip_prefix("제목 ")).and_then(|n| n.parse::<usize>().ok()).map(|n| n - 1);
                let level = if ps.head() == 1 { Some(ps.level() as usize) } else { by_style };
                let text = p.plain();
                if let Some(l) = level.filter(|_| !text.trim().is_empty()) {
                    let n = c.heads.get(&p.rev).map_or(String::new(), |h| h.text.clone() + " ");
                    v.push((l, format!("{n}{}", text.trim()), Pos::new(s, &[], i, 0)));
                }
            }
        }
        v
    }
    /// What the body is made of, as a tree in the order of the text: sections (when there are several), headings, and
    /// under them tables, pictures and the like with what stands inside. Without headings the paragraphs take their place.
    pub fn structure(&self) -> Vec<Node> {
        fn objects(l: &[Arc<Para>], only: Option<usize>, sec: usize, steps: &[Step], depth: usize, out: &mut Vec<Node>) {
            for (i, p) in l.iter().enumerate().filter(|(i, _)| only.is_none_or(|o| o == *i)) {
                for (n, c) in p.ctrls.iter().enumerate().filter(|(_, c)| c.common().is_some()) {
                    let kind = object::kind_of(c);
                    let said = |l: &[Arc<Para>]| short(&l.iter().map(|p| p.plain()).collect::<Vec<_>>().join(" "));
                    let mut text = c.caption().map_or(String::new(), |c| said(&c.paras));
                    if text.is_empty() { text = short(&review::ctrl_text(c)) }
                    if text.is_empty() { text = c.common().map_or(String::new(), |k| short(&k.desc)) }
                    out.push(Node { depth, kind, text, pos: Pos::new(sec, steps, i, p.ctrl_pos(n)), obj: Some(Obj { sec, steps: steps.to_vec(), para: i, ctrl: n }) });
                    for k in c.lists() {
                        let mut s = steps.to_vec();
                        s.push((i as u32, n as u32, k as u32));
                        objects(c.list(k).unwrap(), None, sec, &s, depth + 1, out);
                    }
                }
            }
        }
        let heads: std::collections::HashMap<(usize, usize), (usize, String)> = self.outline().into_iter().map(|(l, t, p)| ((p.sec, p.para), (l, t))).collect();
        let mut out = vec![];
        let several = self.doc.sections.len() > 1;
        // The levels of the headings above: one that skips a level still stands one step in.
        let mut above: Vec<usize> = vec![];
        for (s, sec) in self.doc.sections.iter().enumerate() {
            if several {
                above.clear();
                out.push(Node { depth: 0, kind: "section", text: String::new(), pos: Pos::new(s, &[], 0, 0), obj: None });
            }
            let base = several as usize;
            for (i, p) in sec.paras.iter().enumerate() {
                let pos = Pos::new(s, &[], i, 0);
                if let Some((level, text)) = heads.get(&(s, i)) {
                    while above.last().is_some_and(|a| a >= level) { above.pop(); }
                    out.push(Node { depth: base + above.len(), kind: "heading", text: short(text), pos, obj: None });
                    above.push(*level);
                } else if heads.is_empty() {
                    let text = short(&p.plain());
                    if !text.is_empty() { out.push(Node { depth: base, kind: "text", text, pos, obj: None }) }
                }
                objects(&sec.paras, Some(i), s, &[], base + above.len(), &mut out);
            }
        }
        out
    }
    /// A table of contents at the caret. `what`: headings, tables, pictures, equations. An old one is replaced.
    pub fn insert_toc(&mut self, v: &Value) -> Res {
        let what = if v.s("what").is_empty() { "headings" } else { v.s("what") }.to_string();
        let depth = v.i("depth").unwrap_or(3).clamp(1, 7) as usize;
        let mark = format!("toc:{what}");
        // Where an old one stands.
        let mut old = None;
        self.each_ctrl(&mut |p, c| if let Ctrl::Field(f) = c { if f.kind == "%toc" && f.command.starts_with(&mark) && old.is_none() { old = Some((p.clone(), f.id)) } });
        if let Some((p, id)) = old {
            if let Some(q) = self.field_around(&p.at(p.para, p.off + 1), &|f| f.id == id) {
                let r = Range { sec: p.sec, steps: p.steps.clone(), a: (q.a.0, q.a.1), b: (q.b.0, q.b.1 + 1) };
                self.cut_range(&r)?;
                self.caret_to(p.at(q.a.0, q.a.1));
            }
        } else if v.b("update") == Some(true) {
            return fail("the document has no table of contents");
        }
        self.delete_selection()?;
        let entries: Vec<(usize, String, Pos)> = if what == "headings" { self.outline().into_iter().filter(|e| e.0 < depth).collect() } else {
            let mut v = vec![];
            let c = crate::count::count(&self.doc);
            self.each_ctrl(&mut |p, k| {
                let kind = match object::kind_of(k) { "table" => "tables", "equation" => "equations", "other" => return, _ => "pictures" };
                if kind != what { return }
                if let Some(q) = k.caption() {
                    let s: String = q.paras.iter().map(|p| {
                        let mut s = String::new();
                        for (i, u) in p.text.iter().enumerate() { if u.c == OBJ { s += c.autos.get(&(p.rev, p.ctrl_index(i))).map_or("", |s| s) } else { s.push(u.c) } }
                        s
                    }).collect::<Vec<_>>().join(" ");
                    v.push((0, s, p.clone()));
                }
            });
            v
        };
        if entries.is_empty() { return fail(if what == "headings" { "there are no headings yet: use the outline styles" } else { "there are no captions of this kind yet" }) }
        let width = self.room_width();
        let base = self.doc.para(&self.sel.head).ok_or("no text here")?.clone();
        let cs = self.doc.info.styles.first().map_or(0, |s| s.cs as u32);
        let mut shapes = vec![];
        for l in 0..7 {
            let t = TabDef { attr: 0, tabs: vec![TabStop { at: width * 2, kind: 1, leader: 3 }] };
            let mut p = ParaShape { left: l * 2000, tab: intern(&mut self.doc.info_mut().tabs, t) as u16, ..Default::default() };
            p.set_align(1);
            shapes.push(self.doc.ps_id(p));
        }
        let id = self.doc.fresh_id();
        let make = |pages: &[u32]| -> Vec<Para> {
            let n = entries.len();
            let mut v: Vec<Para> = entries.iter().zip(pages).map(|(e, n)| Para::with(&format!("{}\t{n}", e.1), shapes[e.0.min(6)], cs)).collect();
            v[0].insert_ctrl(0, Ctrl::Field(Field { kind: "%toc".into(), command: format!("{mark}:{depth}"), id, ..Default::default() }), cs);
            v[n - 1].push_ctrl(Ctrl::FieldEnd(id), cs);
            v
        };
        // Once to see how much room it takes, then with the numbers that hold.
        let start = self.sel.head.clone();
        if !base.is_empty() && start.off > 0 { self.enter()?; }
        let at = self.sel.head.clone();
        let list = self.doc.list_mut(at.sec, &at.steps).unwrap();
        let n = entries.len();
        let keep = list[at.para].is_empty();
        if keep { list.remove(at.para); }
        for (i, p) in make(&vec![1; n]).into_iter().enumerate() { list.insert(at.para + i, Arc::new(p)) }
        if list.len() == at.para + n { list.push(Arc::new(Para::new(base.ps, cs))) }
        self.touch();
        let shift = n as i64 - keep as i64;
        let pages: Vec<u32> = entries.iter().map(|e| {
            let mut p = e.2.clone();
            if p.sec == at.sec && p.steps.is_empty() && at.steps.is_empty() && p.para >= at.para { p.para = (p.para as i64 + shift) as usize }
            if let Some(s) = p.steps.first_mut().filter(|s| p.sec == at.sec && s.0 as usize >= at.para && s.0 < MEMO && at.steps.is_empty()) { s.0 = (s.0 as i64 + shift) as u32 }
            let i = self.page_of(&p);
            self.layout().pages.get(i).map_or(1, |p| p.num)
        }).collect();
        let list = self.doc.list_mut(at.sec, &at.steps).unwrap();
        for (i, p) in make(&pages).into_iter().enumerate() { list[at.para + i] = Arc::new(p) }
        self.touch();
        self.caret_to(at.at(at.para + n, 0));
        Ok(json!({ "entries": n }))
    }
    pub fn insert_index(&mut self) -> Res {
        let mut words: std::collections::BTreeMap<String, std::collections::BTreeSet<u32>> = Default::default();
        let mut marks = vec![];
        self.each_ctrl(&mut |p, c| if let Ctrl::IndexMark(a, b) = c { marks.push((if b.is_empty() { a.clone() } else { format!("{a}, {b}") }, p.clone())) });
        if marks.is_empty() { return fail("there are no index marks yet") }
        for (w, p) in marks {
            let i = self.page_of(&p);
            let n = self.layout().pages.get(i).map_or(1, |p| p.num);
            words.entry(w).or_default().insert(n);
        }
        let n = words.len();
        let cs = self.typing_cs();
        let width = self.room_width();
        let mut paras = vec![];
        let t = TabDef { attr: 0, tabs: vec![TabStop { at: width * 2, kind: 1, leader: 3 }] };
        let ps = ParaShape { tab: intern(&mut self.doc.info_mut().tabs, t) as u16, ..Default::default() };
        let ps = self.doc.ps_id(ps);
        for (w, p) in words { paras.push(Para::with(&format!("{w}\t{}", p.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(", ")), ps, cs)) }
        let d = self.doc.clone();
        self.insert_paras(&d, paras, false)?;
        Ok(json!({ "entries": n }))
    }
    pub fn insert_master(&mut self, v: &Value) -> Res {
        let sec = self.sel.head.sec;
        let apply = v.get("apply").and_then(|k| index(&["both", "even", "odd", "last", "page"], k)).unwrap_or(0) as u8;
        let s = &mut self.doc.sections[sec];
        let g = &s.def.page;
        let (w, h) = g.size();
        let size = (w - g.left - g.right - g.gutter, h - g.top - g.bottom - g.header - g.footer);
        let page = v.i("page").unwrap_or(1) as u16;
        let at = s.def.masters.iter().position(|m| m.apply == apply && (apply < 4 || m.page == page));
        if v.b("delete") == Some(true) {
            if let Some(i) = at { s.def.masters.remove(i); }
            self.touch();
            self.caret_to(Pos::new(sec, &[], 0, 0));
            return ok();
        }
        let i = at.unwrap_or_else(|| {
            s.def.masters.push(Master { apply, page, over: false, w: size.0, h: size.1, paras: vec![Arc::new(Para::new(0, 0))] });
            s.def.masters.len() - 1
        });
        self.touch();
        self.caret_to(Pos::new(sec, &[(MASTER, i as u32, 0)], 0, 0));
        ok()
    }
    /// The first letter large, over several lines.
    pub fn drop_cap(&mut self, v: &Value) -> Res {
        let h = self.sel.head.clone();
        let p = self.doc.para(&h).ok_or("no text here")?.clone();
        let Some(i) = p.text.iter().position(|u| u.c > ' ' && u.c != OBJ) else { return fail("the paragraph has no text") };
        let lines = v.i("lines").unwrap_or(2).clamp(2, 5) as i32;
        let u = p.text[i];
        let c = self.doc.info.cs(u.cs).clone();
        let ps = self.doc.info.ps(p.ps).clone();
        let step = if ps.spacing_kind() == 0 { c.size * ps.spacing / 100 } else { ps.spacing / 2 };
        let size = step * (lines - 1) + c.size;
        let mut big = c.clone();
        big.size = size;
        if !v.s("font").is_empty() { char_apply(&mut self.doc, &mut big, &json!({ "font": v.s("font") })) }
        let cs = self.doc.cs_id(big);
        let mut q = ParaShape { spacing: 100, ..Default::default() };
        q.set_align(3);
        let ps = self.doc.ps_id(q);
        let mut s = object::new_shape(size + 100, size + 100, Geom::Rect { round: 0, pts: [(0, 0), (size + 100, 0), (size + 100, size + 100), (0, size + 100)] });
        s.comp.line = DrawLine::default();
        s.comp.text = Some(Box::new(TextBox { max: size + 100, paras: vec![Arc::new(Para::with(&u.c.to_string(), ps, cs))], ..Default::default() }));
        s.common.set_wrap(0);
        s.common.set_overlap(0);
        s.common.set_vrel(2);
        s.common.set_hrel(3);
        s.common.margin = [0, 283, 0, 0];
        let q = self.doc.para_mut(&h).unwrap();
        q.remove(i, i + 1);
        q.insert_ctrl(0, Ctrl::Shape(Box::new(s)), u.cs);
        self.touch();
        self.caret_to(h.at(h.para, 1));
        ok()
    }
}

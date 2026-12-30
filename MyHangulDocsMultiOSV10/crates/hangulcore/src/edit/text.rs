//! Typing, deleting, breaks, cut and paste.
use super::list::Import;
use super::*;

/// The words a press-here field shows while nothing has been typed.
pub fn guide_of(command: &str) -> String {
    let Some(i) = command.find("Direction:wstring:") else { return String::new() };
    let rest = &command[i + 18..];
    let Some((n, t)) = rest.split_once(':') else { return String::new() };
    t.chars().take(n.trim().parse().unwrap_or(0)).collect()
}
pub fn guide_command(guide: &str, help: &str, name: &str) -> String {
    let body = format!("Direction:wstring:{}:{guide} HelpState:wstring:{}:{help} Name:wstring:{}:{name} ", guide.chars().count(), help.chars().count(), name.chars().count());
    format!("Clickhere:set:{}:{body} ", body.chars().count())
}

/// A field around a place: where its mark and its end stand in the same list.
#[derive(Clone, Debug)]
pub struct FieldAt {
    pub a: (usize, usize),
    pub b: (usize, usize),
    pub ctrl: usize,
}

impl Editor {
    pub fn typing_cs(&self) -> u32 {
        if let Some(p) = self.pending {
            return p;
        }
        let h = &self.sel.head;
        let Some(p) = self.doc.para(h) else { return 0 };
        let mut i = h.off;
        while i > 0 {
            i -= 1;
            // Behind a field its own look is over.
            if p.text[i].c != OBJ || matches!(p.ctrls.get(p.ctrl_index(i)), Some(Ctrl::FieldEnd(_))) {
                return p.text[i].cs;
            }
        }
        p.cs_at(h.off)
    }
    /// The innermost field around a place that passes the test.
    pub fn field_around(&self, pos: &Pos, want: &dyn Fn(&Field) -> bool) -> Option<FieldAt> {
        let list = self.doc.list(pos.sec, &pos.steps)?;
        let mut open: Vec<(usize, usize, usize)> = vec![];
        for (i, p) in list.iter().enumerate() {
            for (n, c) in p.ctrls.iter().enumerate() {
                let at = || p.ctrl_pos(n);
                match c {
                    Ctrl::Field(_) => {
                        open.push((i, at(), n));
                    }
                    Ctrl::FieldEnd(_) => {
                        let Some(o) = open.pop() else { continue };
                        let e = (i, at());
                        if (o.0, o.1) < pos.place() && pos.place() <= e {
                            if let Some(Ctrl::Field(f)) = list[o.0].ctrls.get(o.2) {
                                if want(f) {
                                    return Some(FieldAt { a: (o.0, o.1), b: e, ctrl: o.2 });
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            if i > pos.para && open.is_empty() {
                break;
            }
        }
        None
    }
    pub fn text_of(&self, r: &Range) -> String {
        let Some(list) = self.doc.list(r.sec, &r.steps) else { return String::new() };
        let mut s = String::new();
        for i in r.a.0..=r.b.0.min(list.len().saturating_sub(1)) {
            let p = &list[i];
            let a = if i == r.a.0 { r.a.1 } else { 0 };
            let b = if i == r.b.0 { r.b.1 } else { p.len() };
            if i > r.a.0 {
                s.push('\n');
            }
            for k in a..b.min(p.len()) {
                match p.text[k].c {
                    OBJ => {
                        if let Some(c) = p.ctrl_at(k) {
                            s += &crate::edit::review::ctrl_text(c);
                        }
                    }
                    HYPHEN => s.push('-'),
                    NBSP | FWSP => s.push(' '),
                    c => s.push(c),
                }
            }
        }
        s
    }
    pub fn selected_text(&self) -> String {
        let v = self.ranges();
        if let Some(c) = &self.sel.cells {
            // Cells: tabs between columns, a line for each row.
            let mut s = String::new();
            let mut last = None;
            if let Some(Ctrl::Table(t)) = self.doc.ctrl(c.sec, &c.steps, c.para, c.ctrl) {
                for (n, r) in c.list.iter().zip(&v) {
                    let row = t.cells[*n].row;
                    if let Some(l) = last {
                        s.push(if l == row { '\t' } else { '\n' });
                    }
                    s += &self.text_of(r).replace(['\n', '\t'], " ");
                    last = Some(row);
                }
            }
            return s;
        }
        v.iter().map(|r| self.text_of(r)).collect::<Vec<_>>().join("\n")
    }

    // --- Deleting -------------------------------------------------------------------------------------------------

    /// Takes a stretch out of its list; the caret goes where it was.
    pub fn cut_range(&mut self, r: &Range) -> Result<(), String> {
        if self.track {
            return self.mark_deleted(r);
        }
        let list = self.doc.list_mut(r.sec, &r.steps).ok_or("no such place")?;
        let last = list.len().checked_sub(1).ok_or("no such place")?;
        let (a, b) = (r.a, if r.b.0 > last { (last, usize::MAX) } else { r.b });
        if a.0 == b.0 {
            let p = Arc::make_mut(&mut list[a.0]);
            p.remove(a.1, b.1.min(p.len()));
            p.rev = next_rev();
        } else {
            let tail = list[b.0].slice(b.1, usize::MAX);
            let p = Arc::make_mut(&mut list[a.0]);
            p.remove(a.1, p.len());
            if a.1 == 0 && p.is_empty() && !tail.is_empty() {
                (p.ps, p.style) = (tail.ps, tail.style);
            }
            p.join(&tail);
            list.drain(a.0 + 1..=b.0);
        }
        mend_fields(list);
        self.touch();
        Ok(())
    }
    /// Deletes what is selected. Cells keep standing, empty.
    pub fn delete_selection(&mut self) -> Result<bool, String> {
        if !self.sel.objs.is_empty() {
            self.delete_objects()?;
            return Ok(true);
        }
        let v = self.ranges();
        if v.is_empty() {
            return Ok(false);
        }
        for r in v.iter().rev() {
            self.cut_range(r)?;
        }
        let f = &v[0];
        if self.sel.cells.is_some() {
            let n = f.steps.clone();
            self.caret_to(Pos::new(f.sec, &n, 0, 0));
            return Ok(true);
        }
        // Sections that have lost their beginning go into the first one.
        if v.len() > 1 && !self.track {
            for r in v[1..].iter().rev() {
                let s = self.doc.sections.remove(r.sec);
                let first = &mut self.doc.sections[f.sec];
                let mut it = s.paras.into_iter();
                if let (Some(p), Some(q)) = (first.paras.last_mut(), it.next()) {
                    let mut q = (*q).clone();
                    q.brk = 0;
                    Arc::make_mut(p).join(&q);
                }
                first.paras.extend(it);
            }
        }
        let steps = f.steps.clone();
        let at = if self.track { v[v.len() - 1].b } else { f.a };
        let pending = self.pending;
        self.caret_to(Pos::new(f.sec, &steps, at.0, at.1));
        self.pending = pending;
        Ok(true)
    }
    pub fn backspace(&mut self, unit: &str) -> Res {
        if self.delete_selection()? {
            return ok();
        }
        let h = self.sel.head.clone();
        if unit == "word" || unit == "line" {
            self.motion(if unit == "word" { "word" } else { "home" }, true, true)?;
            self.delete_selection()?;
            return ok();
        }
        let p = self.doc.para(&h).ok_or("no text")?.clone();
        let mut i = h.off;
        while i > 0 {
            i -= 1;
            let skip = p.ctrl_at(i).is_some_and(|c| silent(c) || c.common().is_some_and(|o| o.inline() == 0) && p.len() > 1);
            if !skip {
                self.cut_range(&Range { sec: h.sec, steps: h.steps.clone(), a: (h.para, i), b: (h.para, i + 1) })?;
                self.caret_to(h.at(h.para, i));
                return ok();
            }
        }
        let ps = self.doc.info.ps(p.ps).clone();
        if ps.head() != 0 {
            let mut q = ps;
            q.set_head(0);
            q.numbering = 0;
            q.indent = 0;
            let id = self.doc.ps_id(q);
            self.doc.para_mut(&h).unwrap().ps = id;
            self.touch();
            return ok();
        }
        if p.brk & 12 != 0 {
            self.doc.para_mut(&h).unwrap().brk &= !12;
            self.touch();
            return ok();
        }
        if h.para > 0 {
            let n = self.doc.para(&h.at(h.para - 1, 0)).unwrap().len();
            self.cut_range(&Range { sec: h.sec, steps: h.steps.clone(), a: (h.para - 1, n), b: (h.para, 0) })?;
            self.caret_to(h.at(h.para - 1, n));
        } else if h.steps.is_empty() && h.sec > 0 {
            self.join_sections(h.sec)?;
        }
        ok()
    }
    /// Section `n` goes into the one before it.
    pub fn join_sections(&mut self, n: usize) -> Res {
        if n == 0 || n >= self.doc.sections.len() {
            return fail("no such section");
        }
        let s = self.doc.sections.remove(n);
        let f = &mut self.doc.sections[n - 1];
        let at = f.paras.len();
        f.paras.extend(s.paras);
        f.memos.extend(s.memos);
        Arc::make_mut(&mut f.paras[at]).brk = 0;
        self.caret_to(Pos::new(n - 1, &[], at, 0));
        self.touch();
        ok()
    }
    pub fn delete(&mut self, unit: &str) -> Res {
        if self.delete_selection()? {
            return ok();
        }
        let h = self.sel.head.clone();
        if unit == "word" || unit == "line" || unit == "para" {
            if unit == "line" {
                self.motion("home", true, false)?;
            } else if unit == "para" {
                self.caret_to(h.at(h.para, 0));
            }
            if unit == "para" {
                let n = self.doc.list(h.sec, &h.steps).map_or(1, |l| l.len());
                let end = if h.para + 1 < n { h.at(h.para + 1, 0) } else { h.at(h.para, usize::MAX) };
                self.select(h.at(h.para, 0), end);
            } else {
                self.motion(if unit == "word" { "word" } else { "end" }, false, true)?;
            }
            self.delete_selection()?;
            return ok();
        }
        let p = self.doc.para(&h).ok_or("no text")?.clone();
        let mut i = h.off;
        while i < p.len() && p.ctrl_at(i).is_some_and(|c| silent(c) || c.common().is_some_and(|o| o.inline() == 0) && p.len() > 1) {
            i += 1;
        }
        let r = |a, b| Range { sec: h.sec, steps: h.steps.clone(), a, b };
        if i < p.len() {
            self.cut_range(&r((h.para, i), (h.para, i + 1)))?;
            if self.track {
                self.caret_to(h.at(h.para, i + 1));
            }
        } else if self.doc.list(h.sec, &h.steps).is_some_and(|l| h.para + 1 < l.len()) {
            self.cut_range(&r((h.para, p.len()), (h.para + 1, 0)))?;
        } else if h.steps.is_empty() && h.sec + 1 < self.doc.sections.len() {
            self.join_sections(h.sec + 1)?;
            self.caret_to(h);
        }
        ok()
    }

    // --- Typing ---------------------------------------------------------------------------------------------------

    fn before_typing(&mut self) -> Result<u32, String> {
        let cs = self.typing_cs();
        let had = self.has_range() || !self.sel.objs.is_empty();
        let first = self.ranges().first().and_then(|r| self.doc.list(r.sec, &r.steps)?.get(r.a.0).map(|p| p.cs_at(r.a.1)));
        self.delete_selection()?;
        let cs = if had && self.pending.is_none() { first.unwrap_or(cs) } else { cs };
        // The words that ask to be typed over.
        let h = self.sel.head.clone();
        if let Some(f) = self.field_around(&h, &|f| f.kind == "%clk") {
            let list = self.doc.list(h.sec, &h.steps).unwrap();
            if let Some(Ctrl::Field(q)) = list[f.a.0].ctrls.get(f.ctrl) {
                let guide = guide_of(&q.command);
                let r = Range { sec: h.sec, steps: h.steps.clone(), a: (f.a.0, f.a.1 + 1), b: f.b };
                if !guide.is_empty() && self.text_of(&r) == guide {
                    let cs = list[f.a.0].text[f.a.1].cs;
                    let was = std::mem::replace(&mut self.track, false);
                    self.cut_range(&r)?;
                    self.track = was;
                    self.caret_to(h.at(f.a.0, f.a.1 + 1));
                    return Ok(self.pending.unwrap_or(cs));
                }
            }
        }
        Ok(cs)
    }
    pub fn insert_text(&mut self, s: &str) -> Res {
        if s.is_empty() {
            return ok();
        }
        let cs = self.before_typing()?;
        self.put_text(s, cs)
    }
    /// Puts text at the caret; line ends make paragraphs.
    pub fn put_text(&mut self, s: &str, cs: u32) -> Res {
        let pending = self.pending;
        for (i, line) in s.replace("\r\n", "\n").replace('\r', "\n").split('\n').enumerate() {
            if i > 0 {
                self.split_para()?;
            }
            let units: Vec<Unit> = line.chars().filter(|c| *c != OBJ && (*c >= ' ' || *c == TAB)).map(|c| Unit { c, cs }).collect();
            if units.is_empty() {
                continue;
            }
            self.put(&units, vec![])?;
        }
        if pending.is_some() {
            self.pending = None;
        }
        ok()
    }
    fn put(&mut self, units: &[Unit], ctrls: Vec<Ctrl>) -> Result<(), String> {
        let h = self.sel.head.clone();
        let stamp = self.track.then(|| self.change_id(16));
        let p = self.doc.para_mut(&h).ok_or("no text here")?;
        p.insert(h.off, units, ctrls);
        if let Some(id) = stamp {
            p.mark(h.off, h.off + units.len(), 17, None);
            p.mark(h.off, h.off + units.len(), 16, Some(id));
        }
        if p.len() == units.len() {
            p.end_cs = units[units.len() - 1].cs;
        }
        let to = h.at(h.para, h.off + units.len());
        self.sel = Sel { anchor: to.clone(), head: to, ..Default::default() };
        self.touch();
        Ok(())
    }
    /// Puts a control at the caret, which goes behind it.
    pub fn put_ctrl(&mut self, c: Ctrl) -> Result<Obj, String> {
        let cs = self.typing_cs();
        let h = self.sel.head.clone();
        let n = self.doc.para(&h).ok_or("no text here")?.ctrl_index(h.off);
        self.put(&[Unit { c: OBJ, cs }], vec![c])?;
        Ok(Obj { sec: h.sec, steps: h.steps, para: h.para, ctrl: n })
    }
    /// Letters of an input method: they replace the ones before until they are settled.
    pub fn compose(&mut self, s: &str, done: bool) -> Res {
        let n = std::mem::take(&mut self.compose);
        let mut cs = self.typing_cs();
        if n > 0 {
            let h = self.sel.head.clone();
            let from = h.off.saturating_sub(n);
            let p = self.doc.para_mut(&h).ok_or("no text here")?;
            cs = p.cs_at(from);
            p.remove(from, h.off);
            self.caret_to(h.at(h.para, from));
            self.touch();
        } else if !s.is_empty() {
            cs = self.before_typing()?;
        }
        if !s.is_empty() {
            self.put_text(s, cs)?;
        }
        if !done {
            self.compose = s.chars().count();
        }
        ok()
    }
    pub fn composing(&self) -> usize {
        self.compose
    }

    // --- Paragraphs and breaks --------------------------------------------------------------------------------------

    fn split_para(&mut self) -> Result<(), String> {
        let h = self.sel.head.clone();
        let next_style = {
            let p = self.doc.para(&h).ok_or("no text here")?;
            let st = self.doc.info.styles.get(p.style as usize);
            st.filter(|s| h.off >= p.len() && h.off > 0 && s.next != p.style).and_then(|s| self.doc.info.styles.get(s.next as usize).map(|n| (s.next, n.ps, n.cs)))
        };
        let list = self.doc.list_mut(h.sec, &h.steps).ok_or("no text here")?;
        let p = Arc::make_mut(&mut list[h.para]);
        let mut q = p.slice(h.off, usize::MAX);
        q.brk = 0;
        if let Some((s, ps, cs)) = next_style {
            (q.style, q.ps, q.end_cs) = (s, ps, cs as u32);
        }
        let cs = if h.off > 0 { p.cs_at(h.off - 1) } else { p.cs_at(0) };
        p.remove(h.off, p.len());
        p.end_cs = cs;
        p.rev = next_rev();
        list.insert(h.para + 1, Arc::new(q));
        self.caret_to(h.at(h.para + 1, 0));
        self.touch();
        Ok(())
    }
    pub fn enter(&mut self) -> Res {
        let pending = self.pending;
        self.delete_selection()?;
        let h = self.sel.head.clone();
        let p = self.doc.para(&h).ok_or("no text here")?;
        // An empty item ends its list.
        if p.is_empty() && self.doc.info.ps(p.ps).head() != 0 {
            return self.backspace("char");
        }
        // An empty line ends the frame around the paragraphs above it.
        if p.is_empty() && h.para > 0 && self.boxed(p) && self.doc.list(h.sec, &h.steps).is_some_and(|l| l[h.para - 1].ps == p.ps && l.get(h.para + 1).is_none_or(|n| n.ps != p.ps)) {
            let ps = self.doc.info.styles.first().map_or(0, |s| s.ps);
            let list = self.doc.list_mut(h.sec, &h.steps).ok_or("no text here")?;
            let q = Arc::make_mut(&mut list[h.para]);
            (q.ps, q.style, q.rev) = (ps, 0, next_rev());
            self.touch();
            return ok();
        }
        self.split_para()?;
        self.pending = pending;
        ok()
    }
    /// `kind`: line, page, column, section, columns.
    pub fn insert_break(&mut self, kind: &str) -> Res {
        self.delete_selection()?;
        let cs = self.typing_cs();
        if kind == "line" {
            self.put(&[Unit { c: LINE, cs }], vec![])?;
            return ok();
        }
        if !self.sel.head.steps.is_empty() {
            return fail("breaks stand in the body text only");
        }
        self.split_para()?;
        let h = self.sel.head.clone();
        match kind {
            "page" => self.doc.para_mut(&h).unwrap().brk = 4,
            "column" => self.doc.para_mut(&h).unwrap().brk = 8,
            "columns" => {
                let c = self.columns_at(&h);
                let p = self.doc.para_mut(&h).unwrap();
                p.brk = 2;
                p.insert_ctrl(0, Ctrl::Columns(c), cs);
                self.caret_to(h.at(h.para, 1));
            }
            "section" => {
                let s = &mut self.doc.sections[h.sec];
                let paras = s.paras.split_off(h.para);
                let mut new = Section { def: s.def.clone(), cols: s.cols.clone(), paras, memos: vec![] };
                new.def.starts = [0; 4];
                // Headers and page numbers go on.
                let mut carry = vec![];
                for p in &s.paras {
                    for c in &p.ctrls {
                        match c {
                            Ctrl::Header { foot, apply, .. } => { carry.retain(|x| !matches!(x, Ctrl::Header { foot: f, apply: a, .. } if f == foot && a == apply)); carry.push(c.clone()) }
                            Ctrl::PageNum { .. } => { carry.retain(|x| !matches!(x, Ctrl::PageNum { .. })); carry.push(c.clone()) }
                            _ => {}
                        }
                    }
                }
                let p = Arc::make_mut(&mut new.paras[0]);
                p.brk = 1;
                for c in carry.into_iter().rev() {
                    p.insert_ctrl(0, c, cs);
                }
                renew(p);
                let used: Vec<u32> = new.paras.iter().flat_map(|p| p.ctrls.iter()).filter_map(|c| if let Ctrl::Field(f) = c { Some(f.memo) } else { None }).collect();
                let (a, b) = std::mem::take(&mut s.memos).into_iter().partition(|m| used.contains(&m.id));
                new.memos = a;
                s.memos = b;
                self.doc.sections.insert(h.sec + 1, new);
                self.caret_to(Pos::new(h.sec + 1, &[], 0, usize::MAX));
                let n = self.doc.para(&self.sel.head).map_or(0, |p| p.ctrls.len().min(p.len()));
                let _ = n;
            }
            _ => return fail("unknown break"),
        }
        self.touch();
        ok()
    }
    /// The columns that hold at a place of the body.
    pub fn columns_at(&self, p: &Pos) -> ColumnDef {
        let s = &self.doc.sections[p.sec];
        let top = p.steps.first().map_or(p.para, |s| s.0 as usize);
        s.paras[..=top.min(s.paras.len() - 1)].iter().rev().flat_map(|p| p.ctrls.iter().rev()).find_map(|c| if let Ctrl::Columns(c) = c { Some(c.clone()) } else { None }).unwrap_or_else(|| s.cols.clone())
    }

    // --- Copy and paste ---------------------------------------------------------------------------------------------

    pub fn copy(&mut self) -> Res {
        let mut clip = Clip { doc: self.doc.clone(), text: self.selected_text(), ..Default::default() };
        if let Some(c) = &self.sel.cells {
            if let Some(Ctrl::Table(t)) = self.doc.ctrl(c.sec, &c.steps, c.para, c.ctrl) {
                clip.cells = Some(table::part(t, c.area));
            }
        } else if !self.sel.objs.is_empty() {
            let mut p = Para::new(0, 0);
            for o in &self.sel.objs {
                if let Some(c) = self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl) {
                    p.push_ctrl(c.clone(), 0);
                }
            }
            clip.paras = vec![p];
            clip.open = true;
        } else {
            let v = self.ranges();
            if v.is_empty() {
                return fail("nothing is selected");
            }
            for r in v {
                let list = self.doc.list(r.sec, &r.steps).unwrap();
                for i in r.a.0..=r.b.0.min(list.len() - 1) {
                    let p = &list[i];
                    clip.paras.push(p.slice(if i == r.a.0 { r.a.1 } else { 0 }, if i == r.b.0 { r.b.1 } else { p.len() }));
                }
                clip.open = r.b.1 > 0 || r.a.0 == r.b.0;
                if !clip.open {
                    // Whole paragraphs with their ends.
                    clip.paras.pop();
                }
            }
            for p in &mut clip.paras {
                p.brk = 0;
            }
        }
        let doc = self.clip_document(&clip);
        let html = crate::convert::html::fragment(&doc);
        let text = clip.text.clone();
        self.clip = Some(clip);
        Ok(json!({ "text": text, "html": html }))
    }
    /// What is on the clipboard as a document of its own.
    pub fn clip_document(&self, clip: &Clip) -> Document {
        let mut d = clip.doc.clone();
        let mut paras: Vec<Arc<Para>> = clip.paras.iter().map(|p| Arc::new(p.clone())).collect();
        if let Some(t) = &clip.cells {
            let mut p = Para::new(0, 0);
            p.push_ctrl(Ctrl::Table(Box::new(t.clone())), 0);
            paras.push(Arc::new(p));
        }
        if paras.is_empty() {
            paras.push(Arc::new(Para::new(0, 0)));
        }
        mend_fields(&mut paras);
        d.sections = vec![Section { paras, ..Default::default() }];
        d
    }
    /// Pastes what this program copied; `plain` leaves the looks behind.
    pub fn paste(&mut self, plain: bool) -> Res {
        let Some(clip) = self.clip.clone() else { return fail("the clipboard is empty") };
        if plain {
            return self.insert_text(&clip.text);
        }
        if let Some(t) = &clip.cells {
            let mut im = Import::new(&clip.doc);
            let mut t = t.clone();
            im.table(&mut self.doc, &mut t);
            return self.paste_cells(t);
        }
        self.insert_paras(&clip.doc, clip.paras, clip.open)
    }
    /// Puts paragraphs of another document at the caret.
    pub fn insert_paras(&mut self, from: &Document, paras: Vec<Para>, open: bool) -> Res {
        if paras.is_empty() {
            return ok();
        }
        self.delete_selection()?;
        let mut im = Import::new(from);
        let mut new: Vec<Para> = paras.into_iter().map(|mut p| { im.para(&mut self.doc, &mut p); renew(&mut p); p }).collect();
        im.memos(&mut self.doc, self.sel.head.sec, &new);
        // Headers and other marks of the body do not go into cells and notes.
        if !self.sel.head.steps.is_empty() {
            for p in &mut new {
                while let Some(n) = p.ctrls.iter().position(|c| matches!(c, Ctrl::Columns(_) | Ctrl::Header { .. } | Ctrl::PageNum { .. } | Ctrl::PageHide(_) | Ctrl::Note { .. })) {
                    let at = p.ctrl_pos(n);
                    p.remove(at, at + 1);
                }
            }
        }
        let n = new.len();
        let h = self.sel.head.clone();
        if n == 1 && open {
            let p = &new[0];
            let (units, ctrls) = (p.text.clone(), p.ctrls.clone());
            if units.is_empty() {
                return ok();
            }
            let empty = self.doc.para(&h).is_some_and(|q| q.is_empty());
            let marks = p.marks.clone();
            self.put(&units, ctrls)?;
            let q = self.doc.para_mut(&h).unwrap();
            q.marks.extend(marks.iter().map(|m| Mark { from: m.from + h.off, to: m.to + h.off, ..*m }));
            if empty {
                (q.ps, q.style) = (p.ps, p.style);
            }
            return ok();
        }
        self.split_para()?;
        let list = self.doc.list_mut(h.sec, &h.steps).unwrap();
        let mut at = h.para + 1;
        for (i, p) in new.into_iter().enumerate() {
            if i == 0 {
                let q = Arc::make_mut(&mut list[h.para]);
                if q.is_empty() {
                    (q.ps, q.style) = (p.ps, p.style);
                }
                q.join(&p);
                continue;
            }
            list.insert(at, Arc::new(p));
            at += 1;
        }
        // The last piece and the text behind the caret become one paragraph.
        let mut off = 0;
        if open {
            let tail = list.remove(at);
            let q = Arc::make_mut(&mut list[at - 1]);
            off = q.len();
            q.join(&tail);
            at -= 1;
        } else if list[at].is_empty() && list.len() > at + 1 {
            list.remove(at);
        }
        mend_fields(list);
        self.touch();
        self.caret_to(h.at(at, off));
        ok()
    }
}

//! Recorded changes, memos, comparing, counting words.
use super::*;

pub fn ctrl_text(c: &Ctrl) -> String {
    match c {
        Ctrl::Equation(e) => e.script.clone(),
        Ctrl::Ruby { base, .. } => base.clone(),
        Ctrl::Overlap { text, .. } => text.clone(),
        Ctrl::Table(t) => {
            let mut s = String::from("\n");
            for r in 0..t.rows {
                s += &t.cells.iter().filter(|c| c.row == r).map(|c| c.paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join("\t");
                s.push('\n');
            }
            s
        }
        Ctrl::Shape(_) => c.lists().iter().filter(|n| **n != CAPTION).filter_map(|n| c.list(*n)).flatten().map(|p| p.plain()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

impl Editor {
    /// The number of the change that is being recorded: one for each author, kind and minute.
    pub fn change_id(&mut self, kind: u8) -> u32 {
        let c = Change { kind, author: self.author.clone(), date: self.now / 60 * 60, ..Default::default() };
        intern(&mut self.doc.info_mut().changes, c) as u32 + 1
    }
    /// Deleting while changes are recorded: own new words go, others are marked.
    pub fn mark_deleted(&mut self, r: &Range) -> Result<(), String> {
        let id = self.change_id(17);
        let author = self.author.clone();
        let changes = self.doc.info.changes.clone();
        let list = self.doc.list_mut(r.sec, &r.steps).ok_or("no such place")?;
        for i in r.a.0..=r.b.0.min(list.len() - 1) {
            let p = Arc::make_mut(&mut list[i]);
            let (a, b) = (if i == r.a.0 { r.a.1 } else { 0 }, if i == r.b.0 { r.b.1.min(p.len()) } else { p.len() });
            let mine: Vec<Mark> = p.marks.iter().filter(|m| m.kind == 16 && m.to > a && m.from < b && changes.get((m.data as usize).wrapping_sub(1)).is_none_or(|c| c.author == author)).copied().collect();
            p.mark(a, b, 17, Some(id));
            for m in mine.iter().rev() {
                p.remove(m.from.max(a), m.to.min(b));
            }
            p.rev = next_rev();
        }
        self.touch();
        Ok(())
    }
    pub fn changes(&self) -> Vec<Value> {
        let mut v = vec![];
        fn look(e: &Editor, l: &[Arc<Para>], at: &Pos, v: &mut Vec<Value>) {
            for (i, p) in l.iter().enumerate() {
                for m in p.marks.iter().filter(|m| m.kind == 16 || m.kind == 17) {
                    let c = e.doc.info.changes.get((m.data as usize).wrapping_sub(1)).cloned().unwrap_or_default();
                    v.push(json!({ "kind": if m.kind == 16 { "insert" } else { "delete" }, "author": c.author, "date": crate::util::time_text(c.date), "text": p.slice(m.from, m.to).plain(), "from": at.at(i, m.from).json(), "to": at.at(i, m.to).json() }));
                }
                for (n, c) in p.ctrls.iter().enumerate() {
                    for k in c.lists() { look(e, c.list(k).unwrap(), &at.inner(i, n, k), v) }
                }
            }
        }
        for (i, s) in self.doc.sections.iter().enumerate() { look(self, &s.paras, &Pos::new(i, &[], 0, 0), &mut v) }
        v
    }
    /// Accepts or refuses recorded changes: those in the selection, or all.
    pub fn settle(&mut self, accept: bool, all: bool) -> Res {
        let was = std::mem::replace(&mut self.track, false);
        let mut n = 0;
        let drop_kind = if accept { 17 } else { 16 };
        let mut done = |p: &mut Para, a: usize, b: usize| {
            let v: Vec<Mark> = p.marks.iter().filter(|m| (m.kind == 16 || m.kind == 17) && m.from < b.max(a + 1) && m.to >= a).copied().collect();
            if v.is_empty() { return }
            n += v.len();
            p.marks.retain(|m| !v.contains(m) || m.kind == drop_kind);
            for m in v.iter().rev().filter(|m| m.kind == drop_kind) {
                if let Some(k) = p.marks.iter().find(|x| x.kind == drop_kind && x.data == m.data && x.from == m.from).copied() { p.remove(k.from, k.to) }
            }
            p.marks.retain(|m| m.kind != drop_kind || !v.iter().any(|x| x.data == m.data));
            p.rev = next_rev();
        };
        if all {
            for s in &mut self.doc.sections { walk_mut(&mut s.paras, &mut |p| done(p, 0, usize::MAX)) }
        } else {
            for r in self.para_ranges() {
                for i in r.a.0..=r.b.0 {
                    let at = Pos::new(r.sec, &r.steps, i, 0);
                    let (a, b) = (if i == r.a.0 { r.a.1 } else { 0 }, if i == r.b.0 { r.b.1 } else { usize::MAX });
                    if let Some(p) = self.doc.para_mut(&at) { done(p, a, b) }
                }
            }
        }
        self.track = was;
        for s in &mut self.doc.sections { mend_fields(&mut s.paras) }
        self.touch();
        Ok(json!({ "settled": n }))
    }

    // --- Memos ------------------------------------------------------------------------------------------------------

    pub fn insert_memo(&mut self, text: &str) -> Res {
        if self.sel.head.steps.first().is_some_and(|s| s.0 >= MEMO) || self.in_header(&self.sel.head.clone()) { return fail("a memo stands beside the body text") }
        if !self.has_range() { self.select_word()?; }
        let sec = self.sel.head.sec;
        let id = self.doc.sections.iter().flat_map(|s| s.memos.iter().map(|m| m.id)).max().unwrap_or(0) + 1;
        let st = self.doc.info.styles.iter().position(|s| s.name == "메모" || s.name_en == "Memo");
        let (ps, cs) = st.map_or((0, 0), |i| (self.doc.info.styles[i].ps, self.doc.info.styles[i].cs as u32));
        let date = crate::util::time_text(self.now);
        let paras = text.split('\n').map(|l| Arc::new(Para { style: st.unwrap_or(0) as u8, ..Para::with(l, ps, cs) })).collect();
        self.doc.sections[sec].memos.push(Memo { id, author: self.author.clone(), date: date.clone(), paras });
        let words = if self.has_range() { None } else { Some(" ") };
        self.put_field(Field { kind: "%%me".into(), command: format!("MEMO/65534/{id}/{}/0/{date}/", self.author.replace('/', " ")), memo: id, ..Default::default() }, words, None)?;
        Ok(json!({ "id": id }))
    }
    pub fn memos(&self) -> Vec<Value> {
        let mut at: HashMap<u32, (Pos, String)> = HashMap::new();
        self.each_ctrl(&mut |p, c| if let Ctrl::Field(f) = c {
            if f.kind == "%%me" {
                let s = self.field_around(&p.at(p.para, p.off + 1), &|g| g.id == f.id).map(|q| self.text_of(&Range { sec: p.sec, steps: p.steps.clone(), a: (q.a.0, q.a.1 + 1), b: q.b })).unwrap_or_default();
                at.insert(f.memo, (p.clone(), s));
            }
        });
        let mut v: Vec<(Vec<u64>, Value)> = vec![];
        for (s, sec) in self.doc.sections.iter().enumerate() {
            for (i, m) in sec.memos.iter().enumerate() {
                let p = at.get(&m.id);
                v.push((p.map_or(vec![s as u64, u64::MAX], |p| p.0.json().as_array().unwrap().iter().map(|x| x.as_u64().unwrap()).collect()), json!({
                    "id": m.id, "section": s, "index": i, "author": m.author, "date": m.date, "text": m.paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n"), "pos": p.map(|p| p.0.json()), "words": p.map(|p| p.1.clone()),
                })));
            }
        }
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v.into_iter().map(|x| x.1).collect()
    }
    pub fn set_memo(&mut self, id: u32, text: Option<&str>) -> Res {
        let s = self.doc.sections.iter().position(|s| s.memos.iter().any(|m| m.id == id)).ok_or("no such memo")?;
        let list = &mut self.doc.sections[s].memos;
        let i = list.iter().position(|m| m.id == id).unwrap();
        match text {
            Some(t) => {
                let p = list[i].paras.first().map(|p| (p.ps, p.cs_at(0), p.style)).unwrap_or_default();
                list[i].paras = t.split('\n').map(|l| Arc::new(Para { style: p.2, ..Para::with(l, p.0, p.1) })).collect();
            }
            None => {
                list.remove(i);
                let mut found = None;
                self.each_ctrl(&mut |p, c| if matches!(c, Ctrl::Field(f) if f.kind == "%%me" && f.memo == id) { found = Some(p.clone()) });
                if let Some(p) = found { self.drop_field(&p)? }
            }
        }
        self.touch();
        ok()
    }
    /// Takes a field's marks away and leaves its words.
    pub fn drop_field(&mut self, p: &Pos) -> Result<(), String> {
        let id = match self.doc.para(p).and_then(|q| q.ctrl_at(p.off)) { Some(Ctrl::Field(f)) => f.id, _ => return fail("no field here") };
        let q = self.field_around(&p.at(p.para, p.off + 1), &|f| f.id == id).ok_or("no field here")?;
        let list = self.doc.list_mut(p.sec, &p.steps).unwrap();
        for at in [q.b, q.a] {
            let w = Arc::make_mut(&mut list[at.0]);
            w.remove(at.1, at.1 + 1);
            w.rev = next_rev();
        }
        self.touch();
        Ok(())
    }
    pub fn remove_field(&mut self, link_look: bool) -> Res {
        let h = self.sel.head.clone();
        let q = self.field_around(&h, &|f| f.kind != "%%me").or_else(|| self.field_around(&h.at(h.para, h.off + 1), &|f| f.kind != "%%me")).ok_or("no field here")?;
        if link_look {
            self.select(h.at(q.a.0, q.a.1 + 1), h.at(q.b.0, q.b.1));
            self.set_char(&json!({ "color": "#000000", "underline": "none" }))?;
        }
        self.drop_field(&h.at(q.a.0, q.a.1))?;
        self.caret_to(h);
        ok()
    }

    // --- Counting and comparing -------------------------------------------------------------------------------------

    pub fn stats(&mut self) -> Value {
        let pages = self.layout().pages.len();
        let count = |s: &str| {
            let chars = s.chars().filter(|c| *c != '\n').count();
            let solid = s.chars().filter(|c| !c.is_whitespace()).count();
            let words = s.split_whitespace().count();
            let hangul = s.chars().filter(|c| lang_of(*c) == 0).count();
            let hanja = s.chars().filter(|c| lang_of(*c) == 2).count();
            let latin = s.chars().filter(|c| c.is_ascii_alphabetic()).count();
            let digits = s.chars().filter(|c| c.is_ascii_digit()).count();
            json!({ "chars": chars, "chars_no_space": solid, "words": words, "hangul": hangul, "hanja": hanja, "latin": latin, "digits": digits, "manuscript": (chars as f64 / 200.0 * 10.0).ceil() / 10.0 })
        };
        let mut s = String::new();
        let (mut paras, mut tables, mut pics, mut eqs, mut notes) = (0, 0, 0, 0, 0);
        self.doc.walk(&mut |p| {
            s += &p.plain();
            s.push('\n');
            paras += 1;
            for c in &p.ctrls {
                match c { Ctrl::Table(_) => tables += 1, Ctrl::Shape(_) => pics += 1, Ctrl::Equation(_) => eqs += 1, Ctrl::Note { .. } => notes += 1, _ => {} }
            }
        });
        let mut v = count(&s);
        v["pages"] = json!(pages);
        v["paragraphs"] = json!(paras);
        v["tables"] = json!(tables);
        v["objects"] = json!(pics);
        v["equations"] = json!(eqs);
        v["notes"] = json!(notes);
        v["sections"] = json!(self.doc.sections.len());
        if self.has_range() { v["selection"] = count(&self.selected_text()) }
        v
    }
    /// What another version of the document has changed, as recorded changes in this one.
    pub fn compare(&mut self, other: &Document) -> Res {
        let n0 = self.doc.info.changes.len();
        let (ins, del) = (self.change_id(16), self.change_id(17));
        let mut im = list::Import::new(other);
        let mut count = 0;
        for s in 0..self.doc.sections.len().max(other.sections.len()) {
            if s >= self.doc.sections.len() {
                let mut sec = other.sections[s].clone();
                im.section(&mut self.doc, &mut sec.def);
                for p in &mut sec.paras { let q = Arc::make_mut(p); im.para(&mut self.doc, q); renew(q); let n = q.len(); q.mark(0, n, 16, Some(ins)) }
                self.doc.sections.push(sec);
                count += 1;
                continue;
            }
            let a = self.doc.sections[s].paras.clone();
            let b = other.sections.get(s).map(|x| x.paras.clone()).unwrap_or_default();
            let key = |p: &Para| p.plain() + &p.ctrls.iter().map(ctrl_text).collect::<String>();
            let (ka, kb): (Vec<String>, Vec<String>) = (a.iter().map(|p| key(p)).collect(), b.iter().map(|p| key(p)).collect());
            let mut out: Vec<Arc<Para>> = vec![];
            let (mut i, mut j) = (0, 0);
            let pairs = same_runs(&ka, &kb);
            for (x, y) in pairs.into_iter().chain([(ka.len(), kb.len())]) {
                // Between two equal paragraphs: pairs are compared word by word, the rest is new or gone.
                while i < x && j < y {
                    let (mut p, mut q) = ((*a[i]).clone(), (*b[j]).clone());
                    im.para(&mut self.doc, &mut q);
                    renew(&mut q);
                    merge(&mut p, &q, ins, del, &mut count);
                    out.push(Arc::new(p));
                    i += 1;
                    j += 1;
                }
                while i < x { let mut p = (*a[i]).clone(); let n = p.len(); p.mark(0, n, 17, Some(del)); out.push(Arc::new(p)); i += 1; count += 1 }
                while j < y { let mut q = (*b[j]).clone(); im.para(&mut self.doc, &mut q); renew(&mut q); let n = q.len(); q.mark(0, n, 16, Some(ins)); out.push(Arc::new(q)); j += 1; count += 1 }
                if x < ka.len() { out.push(a[x].clone()); i = x + 1; j = y + 1 }
            }
            self.doc.sections[s].paras = out;
        }
        if count == 0 { self.doc.info_mut().changes.truncate(n0) }
        self.caret_to(Pos::default());
        self.touch();
        Ok(json!({ "changes": count }))
    }
}
/// Pairs of equal entries that keep their order: the longest common row.
pub fn same_runs<T: PartialEq>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let head = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let tail = a[head..].iter().rev().zip(b[head..].iter().rev()).take_while(|(x, y)| x == y).count();
    let (ma, mb) = (&a[head..a.len() - tail], &b[head..b.len() - tail]);
    let mut v: Vec<(usize, usize)> = (0..head).map(|i| (i, i)).collect();
    if !ma.is_empty() && !mb.is_empty() && ma.len() * mb.len() < 40_000_000 {
        let (n, m) = (ma.len(), mb.len());
        let mut t = vec![0u32; (n + 1) * (m + 1)];
        for i in (0..n).rev() { for j in (0..m).rev() { t[i * (m + 1) + j] = if ma[i] == mb[j] { t[(i + 1) * (m + 1) + j + 1] + 1 } else { t[(i + 1) * (m + 1) + j].max(t[i * (m + 1) + j + 1]) } } }
        let (mut i, mut j) = (0, 0);
        while i < n && j < m {
            if ma[i] == mb[j] { v.push((head + i, head + j)); i += 1; j += 1 } else if t[(i + 1) * (m + 1) + j] >= t[i * (m + 1) + j + 1] { i += 1 } else { j += 1 }
        }
    }
    v.extend((0..tail).map(|k| (a.len() - tail + k, b.len() - tail + k)));
    v
}
/// One paragraph with the words of both: gone words marked, new ones too.
fn merge(p: &mut Para, q: &Para, ins: u32, del: u32, count: &mut usize) {
    let words = |p: &Para| {
        let mut v: Vec<(usize, usize, String)> = vec![];
        let mut from = 0;
        for i in 0..p.len() {
            let c = p.text[i].c;
            let end = i + 1 == p.len() || c.is_whitespace() || c == OBJ || p.text[i + 1].c == OBJ || p.text[i + 1].c.is_whitespace() || c.is_ascii_punctuation();
            if end { v.push((from, i + 1, p.text[from..=i].iter().map(|u| u.c).collect::<String>() + &p.ctrl_at(i).map(ctrl_text).unwrap_or_default())); from = i + 1 }
        }
        v
    };
    let (a, b) = (words(p), words(q));
    let ka: Vec<&String> = a.iter().map(|w| &w.2).collect();
    let kb: Vec<&String> = b.iter().map(|w| &w.2).collect();
    let mut out = Para { ps: q.ps, style: q.style, brk: p.brk, ..Para::new(q.ps, p.end_cs) };
    let (mut i, mut j) = (0, 0);
    for (x, y) in same_runs(&ka, &kb).into_iter().chain([(a.len(), b.len())]) {
        for (list, k, to, kind, id) in [(&a, &mut i, x, 17u8, del), (&b, &mut j, y, 16, ins)] {
            if *k < to {
                let part = if kind == 17 { p.slice(list[*k].0, list[to - 1].1) } else { q.slice(list[*k].0, list[to - 1].1) };
                let n = out.len();
                out.join(&part);
                let m = out.len();
                out.mark(n, m, kind, Some(id));
                *count += 1;
            }
        }
        if x < a.len() { out.join(&p.slice(a[x].0, a[x].1)); i = x + 1; j = y + 1 }
    }
    *p = out;
}

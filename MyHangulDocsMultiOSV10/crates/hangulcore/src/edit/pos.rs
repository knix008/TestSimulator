//! Places in a document, and the small changes everything else is made of.
use crate::layout::Step;
use crate::model::*;
use serde_json::{json, Value};
use std::sync::Arc;

/// A first step into a master page, or into a memo: (mark, number, 0).
pub const MASTER: u32 = u32::MAX - 1;
pub const MEMO: u32 = u32::MAX - 2;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pos {
    pub sec: usize,
    pub steps: Vec<Step>,
    pub para: usize,
    pub off: usize,
}
impl Pos {
    pub fn new(sec: usize, steps: &[Step], para: usize, off: usize) -> Pos {
        Pos { sec, steps: steps.to_vec(), para, off }
    }
    pub fn at(&self, para: usize, off: usize) -> Pos {
        Pos { para, off, ..self.clone() }
    }
    pub fn same_list(&self, o: &Pos) -> bool {
        self.sec == o.sec && self.steps == o.steps
    }
    pub fn place(&self) -> (usize, usize) {
        (self.para, self.off)
    }
    /// `[section, paragraph, control, list, …, paragraph, offset]`
    pub fn json(&self) -> Value {
        let mut v = vec![json!(self.sec)];
        for s in &self.steps {
            v.extend([json!(s.0), json!(s.1), json!(s.2)]);
        }
        v.extend([json!(self.para), json!(self.off)]);
        Value::Array(v)
    }
    pub fn from(v: &Value) -> Option<Pos> {
        let a: Vec<u64> = v.as_array()?.iter().map(|x| x.as_u64().unwrap_or(0)).collect();
        if a.len() < 3 || (a.len() - 3) % 3 != 0 {
            return None;
        }
        let steps = a[1..a.len() - 2].chunks(3).map(|c| (c[0] as u32, c[1] as u32, c[2] as u32)).collect();
        Some(Pos { sec: a[0] as usize, steps, para: a[a.len() - 2] as usize, off: a[a.len() - 1] as usize })
    }
    /// The place just inside control `ctrl` of paragraph `para`.
    pub fn inner(&self, para: usize, ctrl: usize, list: usize) -> Pos {
        let mut p = self.clone();
        p.steps.push((para as u32, ctrl as u32, list as u32));
        p.para = 0;
        p.off = 0;
        p
    }
    /// The place of the control this list belongs to.
    pub fn outer(&self, doc: &Document) -> Option<(Pos, usize)> {
        let (p, c, _) = *self.steps.last()?;
        if p >= MEMO {
            return None;
        }
        let steps = &self.steps[..self.steps.len() - 1];
        let para = doc.list(self.sec, steps)?.get(p as usize)?;
        Some((Pos::new(self.sec, steps, p as usize, para.ctrl_pos(c as usize)), c as usize))
    }
}

impl Document {
    pub fn list(&self, sec: usize, steps: &[Step]) -> Option<&Vec<Arc<Para>>> {
        let s = self.sections.get(sec)?;
        let (mut list, rest) = match steps.first() {
            Some((MASTER, i, _)) => (&s.def.masters.get(*i as usize)?.paras, &steps[1..]),
            Some((MEMO, i, _)) => (&s.memos.get(*i as usize)?.paras, &steps[1..]),
            _ => (&s.paras, steps),
        };
        for (p, c, l) in rest {
            list = list.get(*p as usize)?.ctrls.get(*c as usize)?.list(*l as usize)?;
        }
        Some(list)
    }
    /// The list for changing; every paragraph on the way gets a new number.
    pub fn list_mut(&mut self, sec: usize, steps: &[Step]) -> Option<&mut Vec<Arc<Para>>> {
        let s = self.sections.get_mut(sec)?;
        let (mut list, rest) = match steps.first() {
            Some((MASTER, i, _)) => (&mut s.def.masters.get_mut(*i as usize)?.paras, &steps[1..]),
            Some((MEMO, i, _)) => (&mut s.memos.get_mut(*i as usize)?.paras, &steps[1..]),
            _ => (&mut s.paras, steps),
        };
        for (p, c, l) in rest {
            let q = Arc::make_mut(list.get_mut(*p as usize)?);
            q.rev = next_rev();
            list = q.ctrls.get_mut(*c as usize)?.list_mut(*l as usize)?;
        }
        Some(list)
    }
    pub fn para(&self, p: &Pos) -> Option<&Arc<Para>> {
        self.list(p.sec, &p.steps)?.get(p.para)
    }
    pub fn para_mut(&mut self, p: &Pos) -> Option<&mut Para> {
        let q = Arc::make_mut(self.list_mut(p.sec, &p.steps)?.get_mut(p.para)?);
        q.rev = next_rev();
        Some(q)
    }
    pub fn ctrl(&self, sec: usize, steps: &[Step], para: usize, ctrl: usize) -> Option<&Ctrl> {
        self.list(sec, steps)?.get(para)?.ctrls.get(ctrl)
    }
    pub fn ctrl_mut(&mut self, sec: usize, steps: &[Step], para: usize, ctrl: usize) -> Option<&mut Ctrl> {
        let q = Arc::make_mut(self.list_mut(sec, steps)?.get_mut(para)?);
        q.rev = next_rev();
        q.ctrls.get_mut(ctrl)
    }
    /// A place that exists: the nearest one.
    pub fn clamp(&self, p: &Pos) -> Pos {
        let mut q = p.clone();
        q.sec = q.sec.min(self.sections.len().saturating_sub(1));
        while self.list(q.sec, &q.steps).is_none_or(|l| l.is_empty()) {
            match q.steps.pop() {
                Some(s) if s.0 < MEMO => {
                    q.para = s.0 as usize;
                    q.off = 0;
                }
                Some(_) => (q.para, q.off) = (0, 0),
                None => return Pos { sec: q.sec, ..Default::default() },
            }
        }
        let l = self.list(q.sec, &q.steps).unwrap();
        if q.para >= l.len() {
            q.para = l.len() - 1;
            q.off = usize::MAX;
        }
        q.off = q.off.min(l[q.para].len());
        q
    }
    /// An id no field or object has yet.
    pub fn fresh_id(&self) -> u32 {
        let mut top = 1000;
        self.walk(&mut |p| {
            for c in &p.ctrls {
                match c {
                    Ctrl::Field(f) => top = top.max(f.id & 0x3FFF_FFFF),
                    c => top = top.max(c.common().map_or(0, |o| o.id & 0x3FFF_FFFF)),
                }
            }
        });
        top + 1
    }
}

/// New numbers for a paragraph and all inside it: a copy must not share them.
pub fn renew(p: &mut Para) {
    p.rev = next_rev();
    for c in &mut p.ctrls {
        for n in c.lists() {
            if let Some(l) = c.list_mut(n) {
                l.iter_mut().for_each(|q| renew(Arc::make_mut(q)));
            }
        }
    }
}

impl Para {
    pub fn insert(&mut self, at: usize, units: &[Unit], ctrls: Vec<Ctrl>) {
        let at = at.min(self.text.len());
        let n = self.ctrl_index(at);
        self.text.splice(at..at, units.iter().copied());
        self.ctrls.splice(n..n, ctrls);
        for m in &mut self.marks {
            if m.from >= at {
                m.from += units.len();
            }
            if m.to >= at && m.to > 0 && !(m.to == at && m.from >= m.to) {
                // Text typed at the end of a stretch stays outside it, unless it is recorded.
                if m.to > at {
                    m.to += units.len();
                }
            }
        }
    }
    pub fn insert_ctrl(&mut self, at: usize, c: Ctrl, cs: u32) {
        self.insert(at, &[Unit { c: OBJ, cs }], vec![c]);
    }
    pub fn remove(&mut self, a: usize, b: usize) {
        let b = b.min(self.text.len());
        if a >= b {
            return;
        }
        let (n, m) = (self.ctrl_index(a), self.ctrl_index(b));
        self.ctrls.drain(n..m);
        self.text.drain(a..b);
        for k in &mut self.marks {
            let f = |x: usize| if x <= a { x } else if x >= b { x - (b - a) } else { a };
            k.from = f(k.from);
            k.to = f(k.to);
        }
        self.marks.retain(|k| k.to > k.from);
    }
    pub fn slice(&self, a: usize, b: usize) -> Para {
        let b = b.min(self.text.len());
        let a = a.min(b);
        Para {
            text: self.text[a..b].to_vec(),
            ctrls: self.ctrls[self.ctrl_index(a)..self.ctrl_index(b)].to_vec(),
            marks: self.marks.iter().filter(|m| m.to > a && m.from < b).map(|m| Mark { from: m.from.max(a) - a, to: m.to.min(b) - a, ..*m }).collect(),
            rev: next_rev(),
            brk: if a == 0 { self.brk } else { 0 },
            ..Para { ps: self.ps, style: self.style, end_cs: self.end_cs, ..Default::default() }
        }
    }
    /// Adds the text of another paragraph at the end.
    pub fn join(&mut self, q: &Para) {
        let n = self.text.len();
        self.text.extend(&q.text);
        self.ctrls.extend(q.ctrls.iter().cloned());
        self.marks.extend(q.marks.iter().map(|m| Mark { from: m.from + n, to: m.to + n, ..*m }));
        self.end_cs = q.end_cs;
        self.rev = next_rev();
    }
    /// Marks a stretch; an old mark of the kind goes from it. `data` None only clears.
    pub fn mark(&mut self, a: usize, b: usize, kind: u8, data: Option<u32>) {
        let mut v = vec![];
        for m in self.marks.drain(..) {
            if m.kind != kind || m.to <= a || m.from >= b {
                v.push(m);
                continue;
            }
            if m.from < a {
                v.push(Mark { to: a, ..m });
            }
            if m.to > b {
                v.push(Mark { from: b, ..m });
            }
        }
        if let Some(data) = data.filter(|_| b > a) {
            // Neighbours of the same mark become one.
            let (mut a, mut b) = (a, b);
            v.retain(|m| {
                let same = m.kind == kind && m.data == data && (m.to == a || m.from == b);
                if same {
                    a = a.min(m.from);
                    b = b.max(m.to);
                }
                !same
            });
            v.push(Mark { from: a, to: b, kind, data });
        }
        v.sort_by_key(|m| (m.from, m.kind));
        self.marks = v;
        self.rev = next_rev();
    }
}

/// Field marks without a partner go: after text has been cut anywhere.
pub fn mend_fields(list: &mut [Arc<Para>]) {
    let mut open: Vec<(usize, usize, u32)> = vec![];
    let mut bad: Vec<(usize, usize)> = vec![];
    for (i, p) in list.iter().enumerate() {
        for (n, c) in p.ctrls.iter().enumerate() {
            match c {
                Ctrl::Field(f) => open.push((i, n, f.id)),
                Ctrl::FieldEnd(_) => {
                    if open.pop().is_none() {
                        bad.push((i, n));
                    }
                }
                _ => {}
            }
        }
    }
    bad.extend(open.iter().map(|o| (o.0, o.1)));
    bad.sort();
    for (i, n) in bad.into_iter().rev() {
        let p = Arc::make_mut(&mut list[i]);
        let at = p.ctrl_pos(n);
        p.remove(at, at + 1);
        p.rev = next_rev();
    }
}
/// Controls that take no room: the caret steps over them.
pub fn silent(c: &Ctrl) -> bool {
    matches!(c, Ctrl::Field(_) | Ctrl::FieldEnd(_) | Ctrl::Columns(_) | Ctrl::Header { .. } | Ctrl::NewNum { .. } | Ctrl::PageHide(_) | Ctrl::PageNum { .. } | Ctrl::PageOdd(_) | Ctrl::Bookmark(_) | Ctrl::IndexMark(..) | Ctrl::Hidden(_) | Ctrl::Unknown { .. })
}

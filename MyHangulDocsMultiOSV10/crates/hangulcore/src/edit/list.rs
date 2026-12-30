//! Brings paragraphs from one document into another: looks, fonts, borders, pictures and lists come along.
use super::*;

pub struct Import<'a> {
    from: &'a Document,
    cs: HashMap<u32, u32>,
    ps: HashMap<u16, u16>,
    border: HashMap<u16, u16>,
    bin: HashMap<u16, u16>,
    style: HashMap<u8, u8>,
    numbering: HashMap<u16, u16>,
    /// Fields, objects and memos get new ids, but keep their partners.
    ids: HashMap<u32, u32>,
    next: u32,
}
impl<'a> Import<'a> {
    pub fn new(from: &'a Document) -> Self {
        Import { from, cs: HashMap::new(), ps: HashMap::new(), border: HashMap::new(), bin: HashMap::new(), style: HashMap::new(), numbering: HashMap::new(), ids: HashMap::new(), next: 0 }
    }
    pub fn border(&mut self, to: &mut Document, id: u16) -> u16 {
        if let Some(v) = self.border.get(&id) {
            return *v;
        }
        let v = match self.from.info.border(id) {
            Some(b) => {
                let mut b = b.clone();
                self.fill(to, &mut b.fill);
                to.border_id(b)
            }
            None => 0,
        };
        self.border.insert(id, v);
        v
    }
    fn bin(&mut self, to: &mut Document, id: u16) -> u16 {
        if let Some(v) = self.bin.get(&id) {
            return *v;
        }
        let v = match self.from.bin(id) {
            Some(b) if b.link.is_none() => to.add_bin(&b.ext, b.data.to_vec()),
            Some(b) => {
                let l = Arc::make_mut(&mut to.bins);
                l.push(b.clone());
                l.len() as u16
            }
            None => 0,
        };
        self.bin.insert(id, v);
        v
    }
    fn fill(&mut self, to: &mut Document, f: &mut Fill) {
        if let Some(i) = &mut f.image {
            i.bin = self.bin(to, i.bin);
        }
    }
    pub fn cs(&mut self, to: &mut Document, id: u32) -> u32 {
        if id == NO_COLOR {
            return id;
        }
        if let Some(v) = self.cs.get(&id) {
            return *v;
        }
        let mut c = self.from.info.cs(id).clone();
        for lang in 0..7 {
            let name = self.from.info.font_name(lang, c.fonts[lang]).to_string();
            c.fonts[lang] = if name.is_empty() { 0 } else { to.info_mut().font_id(lang, &name) };
        }
        c.border = self.border(to, c.border);
        let v = to.cs_id(c);
        self.cs.insert(id, v);
        v
    }
    pub fn ps(&mut self, to: &mut Document, id: u16) -> u16 {
        if let Some(v) = self.ps.get(&id) {
            return *v;
        }
        let mut p = self.from.info.ps(id).clone();
        p.border = self.border(to, p.border);
        let tab = self.from.info.tabs.get(p.tab as usize).cloned().unwrap_or_default();
        p.tab = intern(&mut to.info_mut().tabs, tab) as u16;
        if p.head() >= 2 || p.head() == 1 && p.numbering > 0 {
            let bullet = p.head() == 3;
            let key = p.numbering | if bullet { 0x8000 } else { 0 };
            p.numbering = match self.numbering.get(&key) {
                Some(v) => *v,
                None => {
                    let i = (p.numbering as usize).wrapping_sub(1);
                    let v = if bullet {
                        let mut b = self.from.info.bullets.get(i).cloned().unwrap_or_default();
                        b.look.cs = self.cs(to, b.look.cs);
                        intern(&mut to.info_mut().bullets, b)
                    } else {
                        let mut n = self.from.info.numberings.get(i).cloned().unwrap_or_else(Numbering::outline);
                        for l in &mut n.levels {
                            l.look.cs = self.cs(to, l.look.cs);
                        }
                        intern(&mut to.info_mut().numberings, n)
                    } as u16 + 1;
                    self.numbering.insert(key, v);
                    v
                }
            };
        }
        let v = to.ps_id(p);
        self.ps.insert(id, v);
        v
    }
    fn style(&mut self, to: &mut Document, id: u8) -> u8 {
        if let Some(v) = self.style.get(&id) {
            return *v;
        }
        let v = match self.from.info.styles.get(id as usize) {
            None => 0,
            Some(s) => match to.info.styles.iter().position(|t| t.name == s.name || !s.name_en.is_empty() && t.name_en == s.name_en) {
                Some(i) => i as u8,
                None if to.info.styles.len() < 250 => {
                    let mut s = s.clone();
                    s.ps = self.ps(to, s.ps);
                    s.cs = self.cs(to, s.cs as u32) as u16;
                    s.next = to.info.styles.len() as u8;
                    to.info_mut().styles.push(s);
                    to.info.styles.len() as u8 - 1
                }
                None => 0,
            },
        };
        self.style.insert(id, v);
        v
    }
    fn id(&mut self, to: &Document, old: u32) -> u32 {
        if self.next == 0 {
            self.next = to.fresh_id();
        }
        if let Some(v) = self.ids.get(&old) {
            return *v;
        }
        self.next += 1;
        self.ids.insert(old, self.next);
        self.next
    }
    pub fn para(&mut self, to: &mut Document, p: &mut Para) {
        for u in &mut p.text {
            u.cs = self.cs(to, u.cs);
        }
        p.end_cs = self.cs(to, p.end_cs);
        p.ps = self.ps(to, p.ps);
        p.style = self.style(to, p.style);
        for c in &mut p.ctrls {
            self.ctrl(to, c);
        }
    }
    pub fn paras(&mut self, to: &mut Document, l: &mut [Arc<Para>]) {
        for p in l {
            let q = Arc::make_mut(p);
            q.rev = next_rev();
            self.para(to, q);
        }
    }
    pub fn table(&mut self, to: &mut Document, t: &mut Table) {
        t.border = self.border(to, t.border);
        for z in &mut t.zones {
            z.border = self.border(to, z.border);
        }
        for c in &mut t.cells {
            c.border = self.border(to, c.border);
            self.paras(to, &mut c.paras);
        }
    }
    fn comp(&mut self, to: &mut Document, c: &mut Comp) {
        self.fill(to, &mut c.fill);
        if let Some(t) = &mut c.text {
            self.paras(to, &mut t.paras);
        }
        match &mut c.geom {
            Geom::Picture(p) => p.bin = self.bin(to, p.bin),
            Geom::Ole { bin, .. } => *bin = self.bin(to, *bin),
            Geom::Group(g) => g.iter_mut().for_each(|c| self.comp(to, c)),
            _ => {}
        }
    }
    fn ctrl(&mut self, to: &mut Document, c: &mut Ctrl) {
        if let Some(o) = c.common_mut() {
            o.id = 0;
        }
        match c {
            Ctrl::Table(t) => self.table(to, t),
            Ctrl::Shape(s) => self.comp(to, &mut s.comp),
            Ctrl::Header { paras, .. } | Ctrl::Note { paras, .. } | Ctrl::Hidden(paras) => self.paras(to, paras),
            Ctrl::Overlap { css, .. } => css.iter_mut().for_each(|c| *c = self.cs(to, *c)),
            Ctrl::Field(f) => f.id = self.id(to, f.id),
            Ctrl::FieldEnd(id) => *id = self.id(to, *id),
            _ => {}
        }
        if let Some(o) = c.common_mut() {
            o.id = next_rev() as u32 | 0x4000_0000;
        }
        if let Some(Some(q)) = c.caption_mut() {
            self.paras(to, &mut q.paras);
        }
    }
    /// The memos the copied fields speak of.
    pub fn memos(&mut self, to: &mut Document, sec: usize, paras: &[Para]) {
        let mut want = vec![];
        for p in paras {
            for c in &p.ctrls {
                if let Ctrl::Field(f) = c {
                    if f.kind == "%%me" {
                        want.push(f.memo);
                    }
                }
            }
        }
        for id in want {
            let have = to.sections.iter().any(|s| s.memos.iter().any(|m| m.id == id));
            if have {
                continue;
            }
            if let Some(m) = self.from.sections.iter().flat_map(|s| &s.memos).find(|m| m.id == id) {
                let mut m = m.clone();
                self.paras(to, &mut m.paras);
                to.sections[sec].memos.push(m);
            }
        }
    }
    /// The numbering lists of a section, which are named in its settings.
    pub fn section(&mut self, to: &mut Document, d: &mut SectionDef) {
        for b in &mut d.borders {
            b.border = self.border(to, b.border);
        }
        for m in &mut d.masters {
            self.paras(to, &mut m.paras);
        }
    }
}

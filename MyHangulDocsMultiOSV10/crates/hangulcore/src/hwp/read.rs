use super::{id, id_text, tag};
use crate::crypt;
use crate::model::*;
use std::io::Read;
use std::sync::Arc;

/// Reads values one after the other; past the end they are 0.
pub struct Bytes<'a> {
    pub d: &'a [u8],
    pub at: usize,
}
impl<'a> Bytes<'a> {
    pub fn new(d: &'a [u8]) -> Self {
        Bytes { d, at: 0 }
    }
    pub fn left(&self) -> usize {
        self.d.len().saturating_sub(self.at)
    }
    fn arr<const N: usize>(&mut self) -> [u8; N] {
        let mut a = [0; N];
        if let Some(s) = self.d.get(self.at..self.at + N) {
            a.copy_from_slice(s);
        }
        self.at += N;
        a
    }
    pub fn u8(&mut self) -> u8 {
        self.arr::<1>()[0]
    }
    pub fn i8(&mut self) -> i8 {
        self.u8() as i8
    }
    pub fn u16(&mut self) -> u16 {
        u16::from_le_bytes(self.arr())
    }
    pub fn i16(&mut self) -> i16 {
        self.u16() as i16
    }
    pub fn u32(&mut self) -> u32 {
        u32::from_le_bytes(self.arr())
    }
    pub fn i32(&mut self) -> i32 {
        self.u32() as i32
    }
    pub fn f64(&mut self) -> f64 {
        f64::from_le_bytes(self.arr())
    }
    pub fn str(&mut self) -> String {
        let n = (self.u16() as usize).min(self.left() / 2);
        self.chars(n)
    }
    pub fn chars(&mut self, n: usize) -> String {
        let v: Vec<u16> = (0..n).map(|_| self.u16()).collect();
        String::from_utf16_lossy(&v)
    }
    pub fn rest(&mut self) -> &'a [u8] {
        let r = self.d.get(self.at..).unwrap_or(&[]);
        self.at = self.d.len();
        r
    }
    fn point(&mut self) -> (i32, i32) {
        (self.i32(), self.i32())
    }
}

pub fn records(d: &[u8]) -> Vec<Raw> {
    let mut b = Bytes::new(d);
    let mut out = vec![];
    while b.left() >= 4 {
        let h = b.u32();
        let mut n = (h >> 20) as usize;
        if n == 0xFFF {
            n = b.u32() as usize;
        }
        let end = (b.at + n).min(d.len());
        out.push(Raw { tag: (h & 0x3FF) as u16, level: (h >> 10 & 0x3FF) as u16, data: d[b.at.min(end)..end].to_vec() });
        b.at = end;
    }
    out
}

pub fn inflate(d: &[u8]) -> Vec<u8> {
    let mut out = vec![];
    // What could be read before an error is better than nothing.
    let _ = flate2::read::DeflateDecoder::new(d).take(1 << 30).read_to_end(&mut out);
    out
}

pub fn read(data: &[u8], password: Option<&str>) -> Result<Document, String> {
    let f = super::ole::open(data)?;
    let head = f.get("/FileHeader").ok_or("no FileHeader")?;
    if !head.starts_with(b"HWP Document File") {
        return Err("not an HWP document".into());
    }
    let mut h = Bytes::new(head);
    h.at = 32;
    let (version, flags) = (h.u32(), h.u32());
    let (packed, locked, distribution) = (flags & 1 != 0, flags & 2 != 0, flags & 4 != 0);
    let key = match (locked, password) {
        (true, None) => return Err("password".into()),
        (true, Some(p)) => Some(crypt::key_of(p)),
        _ => None,
    };
    let open = |v: Vec<u8>| -> Vec<u8> {
        let v = match &key {
            Some(k) => crypt::cfb1(k, &v, false),
            None => v,
        };
        if packed { inflate(&v) } else { v }
    };
    let info = open(f.get("/DocInfo").ok_or("no DocInfo")?.to_vec());
    let recs = records(&info);
    if key.is_some() && recs.first().map(|r| r.tag) != Some(tag::PROPS) {
        return Err("wrong password".into());
    }
    LINES.with(|s| s.borrow_mut().clear());
    let mut doc = Document { version, ..Default::default() };
    let bins = doc_info(&recs, &mut doc);
    let n = recs.iter().find(|r| r.tag == tag::PROPS).map_or(1, |r| Bytes::new(&r.data).u16()).max(1);
    for i in 0..n {
        let raw = f.get(&format!("/{}/Section{i}", if distribution { "ViewText" } else { "BodyText" })).map(<[u8]>::to_vec);
        let Some(mut raw) = raw else { continue };
        if distribution {
            // The first record holds the seed of the key; the rest is encrypted.
            let r = records(&raw[..raw.len().min(264)]);
            if let Some(seed) = r.first().filter(|r| r.tag == tag::DISTRIBUTE) {
                raw = crypt::open_distribution(&seed.data, &raw[260.min(raw.len())..]).ok_or("broken distribution document")?;
            }
            raw = if packed { inflate(&raw) } else { raw };
        } else {
            raw = open(raw);
        }
        doc.sections.push(section(&records(&raw)));
    }
    if doc.sections.is_empty() {
        return Err("no text in the file".into());
    }
    // Embedded files.
    let mut list = vec![];
    let total = bins.len();
    for (i, b) in bins.into_iter().enumerate() {
        crate::util::progress(crate::util::Stage::Pictures, i, total);
        let mut bin = Bin { ext: b.ext, link: b.link, ..Default::default() };
        if let Some(n) = b.id {
            let name = format!("/BinData/BIN{n:04X}.{}", bin.ext);
            if let Some(raw) = f.get(&name) {
                let raw = match &key {
                    Some(k) => crypt::cfb1(k, raw, false),
                    None => raw.to_vec(),
                };
                let pack = match b.pack {
                    1 => true,
                    2 => false,
                    _ => packed,
                };
                bin.data = Arc::new(if pack { inflate(&raw) } else { raw });
            }
        }
        list.push(bin);
    }
    doc.bins = Arc::new(list);
    if let Some(s) = f.get("/\u{5}HwpSummaryInformation") {
        doc.meta = read_summary(s);
    }
    let mut extra = vec![];
    if key.is_none() {
        extra.extend(f.0.iter().filter(|e| ["/Scripts/", "/DocOptions/", "/XMLTemplate/"].iter().any(|d| e.0.starts_with(d))).cloned());
    }
    // Charts: of our own, kept beside the shapes they are drawn with, and those of embedded objects.
    let own: std::collections::HashMap<u32, Chart> = extra.iter().find(|e| e.0 == CHARTS).and_then(|e| serde_json::from_slice(&e.1).ok()).unwrap_or_default();
    extra.retain(|e| e.0 != CHARTS);
    let bins = doc.bins.clone();
    for s in &mut doc.sections {
        walk_mut(&mut s.paras, &mut |p| for c in &mut p.ctrls {
            let Ctrl::Shape(x) = c else { continue };
            let (w, h, id) = (x.comp.w, x.comp.h, x.common.id);
            match &mut x.comp.geom {
                Geom::Group(_) => if let Some(c) = own.get(&id) { (x.comp.geom, x.comp.ow, x.comp.oh) = (Geom::Ole { bin: 0, w, h, attr: 1, line: DrawLine::default(), chart: Some(Box::new(c.clone())) }, w, h) },
                Geom::Ole { bin, chart, .. } => *chart = bins.get((*bin as usize).wrapping_sub(1)).and_then(|b| chart_of(&b.data)).map(Box::new),
                _ => {}
            }
            fill_place(x);
        });
    }
    doc.extra = Arc::new(extra);
    memo_dates(&mut doc);
    doc.lines = std::sync::Arc::new(LINES.with(|s| std::mem::take(&mut *s.borrow_mut())));
    Ok(doc)
}

pub const CHARTS: &str = "/DocOptions/HangulDocsCharts";
/// The chart in an embedded object.
/// An embedded chart is as large as the place it has, whatever size the object itself says.
pub(crate) fn fill_place(x: &mut Shape) {
    let (w, h) = (x.common.w, x.common.h);
    if !matches!(x.comp.geom, Geom::Ole { chart: Some(_), bin: 1.., .. }) || w <= 0 || h <= 0 || x.comp.mats.iter().any(|m| m.0 != IDENTITY) { return }
    (x.comp.w, x.comp.h, x.comp.ow, x.comp.oh) = (w, h, w, h);
}
pub(crate) fn chart_of(d: &[u8]) -> Option<Chart> {
    let d = if d.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) { d } else { d.get(4..).filter(|d| d.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]))? };
    let f = super::ole::open(d).ok()?;
    let Some(x) = f.0.iter().find(|e| e.0.ends_with("OOXMLChartContents")) else { return super::oldchart::read(&f.0.iter().find(|e| e.0 == "/Contents")?.1) };
    crate::chart::from_xml(String::from_utf8_lossy(&x.1).trim_start_matches('\u{feff}'))
}

struct BinRef {
    ext: String,
    link: Option<String>,
    id: Option<u16>,
    pack: u16,
}

/// The name in the record of an author of recorded changes; nothing when it does not begin with one.
pub(super) fn author_name(d: &[u8]) -> String {
    let n = d.get(..2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]) as usize);
    if n > 0 && 2 + n * 2 <= d.len() { Bytes::new(d).str() } else { String::new() }
}
fn doc_info(recs: &[Raw], doc: &mut Document) -> Vec<BinRef> {
    let mut bins = vec![];
    let mut faces = vec![];
    let mut counts = vec![];
    let version = doc.version;
    let info = doc.info_mut();
    for r in recs {
        let mut b = Bytes::new(&r.data);
        match r.tag {
            tag::PROPS => {
                b.u16();
                info.starts = std::array::from_fn(|_| b.u16());
            }
            tag::ID_MAP => counts = (0..r.data.len() / 4).map(|_| b.u32() as usize).collect(),
            tag::BIN => {
                let a = b.u16();
                let mut e = BinRef { ext: String::new(), link: None, id: None, pack: a >> 4 & 3 };
                if a & 15 == 0 {
                    let full = b.str();
                    let rel = b.str();
                    let path = if full.is_empty() { rel } else { full };
                    e.ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
                    e.link = Some(path);
                } else {
                    e.id = Some(b.u16());
                    e.ext = if a & 15 == 1 { b.str().to_lowercase() } else { "OLE".into() };
                }
                bins.push(e);
            }
            tag::FACE => {
                let a = b.u8();
                let mut f = Font { name: b.str(), kind: 1, ..Default::default() };
                if a & 0x80 != 0 {
                    f.kind = b.u8();
                    f.alt = b.str();
                }
                if a & 0x40 != 0 {
                    f.panose = Some(std::array::from_fn(|_| b.u8()));
                }
                if a & 0x20 != 0 {
                    f.base = b.str();
                }
                faces.push(f);
            }
            tag::BORDER => {
                let line = |b: &mut Bytes| Line { kind: b.u8(), width: b.u8(), color: b.u32() };
                let mut v = BorderFill { attr: b.u16(), ..Default::default() };
                v.sides = std::array::from_fn(|_| line(&mut b));
                v.diag = line(&mut b);
                v.fill = fill(&mut b);
                info.borders.push(v);
            }
            tag::CHAR => {
                let mut c = CharShape { fonts: std::array::from_fn(|_| b.u16()), ..Default::default() };
                c.ratio = std::array::from_fn(|_| b.u8());
                c.spacing = std::array::from_fn(|_| b.i8());
                c.rel = std::array::from_fn(|_| b.u8());
                c.offset = std::array::from_fn(|_| b.i8());
                c.size = b.i32();
                c.attr = b.u32();
                c.shadow_x = b.i8();
                c.shadow_y = b.i8();
                c.color = b.u32();
                c.under_color = b.u32();
                c.shade = b.u32();
                c.shadow_color = b.u32();
                c.border = b.u16();
                c.strike_color = if b.left() >= 4 { b.u32() } else { c.color };
                // A line of kind 15 is how some versions write "no strikeout".
                if c.strike_kind() > 12 { c.set_strike(0); c.set_strike_kind(0) }
                info.chars.push(c);
            }
            tag::TABDEF => {
                let mut t = TabDef { attr: b.u32(), tabs: vec![] };
                let n = b.u32();
                for _ in 0..n {
                    if b.left() < 8 {
                        break;
                    }
                    t.tabs.push(TabStop { at: b.i32(), kind: b.u8(), leader: b.u8() });
                    b.u16();
                }
                info.tabs.push(t);
            }
            tag::NUMBERING => {
                let mut n = Numbering::default();
                let level = |b: &mut Bytes| Level { look: look(b), format: b.str(), start: 1 };
                for _ in 0..7 {
                    n.levels.push(level(&mut b));
                }
                n.start = b.u16();
                for l in &mut n.levels {
                    if b.left() >= 4 {
                        l.start = b.u32();
                    }
                }
                if b.left() >= 3 * 14 {
                    for _ in 0..3 {
                        n.levels.push(level(&mut b));
                    }
                    for l in &mut n.levels[7..] {
                        if b.left() >= 4 {
                            l.start = b.u32();
                        }
                    }
                }
                info.numberings.push(n);
            }
            tag::BULLET => {
                let mut v = Bullet { look: look(&mut b), ch: b.u16() as u32, ..Default::default() };
                if b.i32() != 0 {
                    v.image = Some(ImageFill { bright: b.i8(), contrast: b.i8(), effect: b.u8(), bin: b.u16(), mode: 5 });
                } else {
                    b.at += 5;
                }
                v.check = b.u16() as u32;
                info.bullets.push(v);
            }
            tag::PARA => {
                let mut p = ParaShape { attr1: b.u32(), left: b.i32(), right: b.i32(), indent: b.i32(), before: b.i32(), after: b.i32(), ..Default::default() };
                let old = b.i32();
                p.tab = b.u16();
                p.numbering = b.u16();
                p.border = b.u16();
                p.pad = std::array::from_fn(|_| b.i16());
                p.attr2 = b.u32();
                p.attr3 = b.u32();
                p.spacing = b.i32();
                // Before 5.0.2.5 the line spacing was in the first word.
                if version < 0x0500_0205 || r.data.len() < 54 {
                    p.spacing = old;
                    p.attr3 = p.attr1 & 3;
                }
                p.attr1 &= !3;
                info.paras.push(p);
            }
            tag::STYLE => {
                info.styles.push(Style { name: b.str(), name_en: b.str(), kind: b.u8() & 7, next: b.u8(), lang: b.u16(), ps: b.u16(), cs: b.u16() });
            }
            tag::COMPAT => info.compat = b.u32(),
            tag::LAYOUT_COMPAT => info.layout_compat = std::array::from_fn(|_| b.u32()),
            tag::MEMO_SHAPE => info.memo_shapes.push(r.data.clone()),
            tag::TRACK => {
                // Kind, five words of a date, the author (from 1), and what is kept as it came.
                let kind = b.u32() as u8;
                let [y, m, d, h, n]: [u16; 5] = std::array::from_fn(|_| b.u16());
                let author = b.u16().to_string();
                info.changes.push(Change { kind, author, date: crate::util::time_of(&format!("{y}-{m}-{d} {h}:{n}")), raw: r.data.clone() });
            }
            tag::TRACK_AUTHOR => info.track.push(TrackRec { tag: r.tag, data: r.data.clone() }),
            tag::DISTRIBUTE => {}
            _ => info.other.push(r.clone()),
        }
    }
    let names: Vec<String> = info.track.iter().map(|t| author_name(&t.data)).collect();
    for c in &mut info.changes {
        c.author = c.author.parse::<usize>().ok().and_then(|n| names.get(n.wrapping_sub(1)).cloned()).unwrap_or_default();
    }
    let mut it = faces.into_iter();
    for lang in 0..7 {
        let n = counts.get(lang + 1).copied().unwrap_or(0);
        info.fonts[lang] = it.by_ref().take(n).collect();
    }
    bins
}

fn look(b: &mut Bytes) -> HeadLook {
    HeadLook { attr: b.u32(), width_adjust: b.i16(), distance: b.i16(), cs: b.u32() }
}

fn fill(b: &mut Bytes) -> Fill {
    let kind = b.u32();
    let mut f = Fill::default();
    if kind & 1 != 0 {
        f.solid = Some(Solid { back: b.u32(), pattern_color: b.u32(), pattern: b.i32() });
    }
    if kind & 4 != 0 {
        let mut g = Grad { kind: b.u8(), angle: b.i32(), cx: b.i32(), cy: b.i32(), blur: b.i32(), center: 50, ..Default::default() };
        let n = b.u32().min(256);
        if n > 2 {
            g.stops = (0..n).map(|_| b.i32()).collect();
        }
        g.colors = (0..n).map(|_| b.u32()).collect();
        f.grad = Some(g);
    }
    if kind & 2 != 0 {
        // (The contrast comes first, unlike in the description of the format.)
        f.image = Some(ImageFill { mode: b.u8(), contrast: b.i8(), bright: b.i8(), effect: b.u8(), bin: b.u16() });
    }
    if b.left() >= 4 {
        let more = b.u32() as usize;
        let end = b.at + more;
        if let (Some(g), true) = (&mut f.grad, more > 0) {
            g.center = b.u8();
        }
        b.at = end;
        for bit in [1, 4, 2] {
            if kind & bit != 0 && b.left() > 0 {
                f.alpha = b.u8();
            }
        }
    }
    f
}

// ---------------------------------------------------------------------------------------------------------------

fn section(recs: &[Raw]) -> Section {
    let mut s = Section::default();
    // Memos stand at the end, after the text.
    let memo_at = recs.iter().position(|r| r.tag == tag::MEMO_LIST).unwrap_or(recs.len());
    let mut first = true;
    // The master pages of the last page and of single pages follow the text.
    let text = recs[..memo_at].iter().position(|r| r.tag == tag::LIST && r.level == 1).unwrap_or(memo_at);
    s.paras = paras(&recs[..text]);
    if let Some(p) = s.paras.first_mut() {
        let p = Arc::make_mut(p);
        let mut i = 0;
        while i < p.ctrls.len() {
            let taken = match &p.ctrls[i] {
                Ctrl::Unknown { id: v, data, recs } if *v == id(b"secd") => {
                    s.def = section_def(data, recs);
                    true
                }
                Ctrl::Columns(c) if first => {
                    s.cols = c.clone();
                    first = false;
                    true
                }
                _ => false,
            };
            if taken {
                let at = p.ctrl_pos(i);
                p.text.remove(at);
                p.ctrls.remove(i);
                for m in &mut p.marks {
                    m.from -= (m.from > at) as usize;
                    m.to -= (m.to > at) as usize;
                }
            } else {
                i += 1;
            }
        }
    }
    let mut i = text;
    while i < memo_at {
        let next = recs[i + 1..memo_at].iter().position(|r| r.level == 1 && r.tag == tag::LIST).map_or(memo_at, |n| i + 1 + n);
        if recs[i].tag == tag::LIST {
            s.def.masters.push(master(&recs[i], &recs[i + 1..next], || 0));
        }
        i = next;
    }
    let mut i = memo_at;
    while i < recs.len() {
        let mut memo = Memo { id: Bytes::new(&recs[i].data).u32(), ..Default::default() };
        let end = recs[i + 1..].iter().position(|r| r.tag == tag::MEMO_LIST).map_or(recs.len(), |n| i + 1 + n);
        let body = &recs[i + 1..end];
        if let Some(k) = body.iter().position(|r| r.tag == tag::P_HEAD) {
            memo.paras = paras(&body[k..]);
        }
        s.memos.push(memo);
        i = end;
    }
    if s.paras.is_empty() {
        s.paras.push(Arc::new(Para::new(0, 0)));
    }
    s
}

/// Author and date of a memo are in the command of its field: "MEMO/65534/3/author/…/date/…/".
fn memo_dates(doc: &mut Document) {
    for s in &mut doc.sections {
        let mut found = vec![];
        walk(&s.paras, &mut |p| {
            for c in &p.ctrls {
                if let Ctrl::Field(f) = c {
                    if f.kind == "%%me" {
                        found.push((f.memo, f.command.clone()));
                    }
                }
            }
        });
        for (n, cmd) in found {
            let parts: Vec<&str> = cmd.split('/').collect();
            if let Some(m) = s.memos.iter_mut().find(|m| m.id == n) {
                m.author = parts.get(3).unwrap_or(&"").to_string();
                m.date = parts.get(5).unwrap_or(&"").to_string();
            }
        }
    }
}

/// The paragraphs of a list: headers at the level of the first record.
fn paras(recs: &[Raw]) -> Vec<Arc<Para>> {
    let Some(level) = recs.iter().find(|r| r.tag == tag::P_HEAD).map(|r| r.level) else { return vec![] };
    let mut out = vec![];
    let mut fields = vec![];
    let mut i = 0;
    while i < recs.len() {
        if recs[i].tag != tag::P_HEAD || recs[i].level != level {
            i += 1;
            continue;
        }
        let end = subtree(recs, i);
        out.push(Arc::new(para(&recs[i], &recs[i + 1..end], &mut fields)));
        i = end;
    }
    out
}
/// The end of the records below record `i`.
fn subtree(recs: &[Raw], i: usize) -> usize {
    recs[i + 1..].iter().position(|r| r.level <= recs[i].level).map_or(recs.len(), |n| i + 1 + n)
}

thread_local! {
    /// The lines of the paragraphs read so far.
    static LINES: std::cell::RefCell<super::Segs> = std::cell::RefCell::new(Default::default());
}
fn note_lines(rev: u64, d: &[u8], at: &[usize]) {
    let v: Vec<[i32; 9]> = d.chunks_exact(36).map(|c| {
        let mut b = Bytes::new(c);
        let mut r: [i32; 9] = std::array::from_fn(|_| b.i32());
        r[0] = at.get(r[0] as usize).copied().unwrap_or(0) as i32;
        r
    }).collect();
    if !v.is_empty() {
        LINES.with(|s| s.borrow_mut().insert(rev, v));
    }
}

/// `fields`: the fields that are still open; one may end some paragraphs later.
fn para(head: &Raw, recs: &[Raw], fields: &mut Vec<u32>) -> Para {
    let mut b = Bytes::new(&head.data);
    b.u32();
    b.u32();
    let mut p = Para { ps: b.u16(), style: b.u8(), brk: b.u8(), rev: next_rev(), ..Default::default() };
    let level = head.level + 1;
    let mut ctrls = vec![];
    let mut i = 0;
    while i < recs.len() {
        let end = subtree(recs, i);
        if recs[i].tag == tag::CTRL && recs[i].level == level {
            ctrls.push(ctrl(&recs[i].data, &recs[i + 1..end]));
        }
        i = end;
    }
    let find = |t: u16| recs.iter().find(|r| r.tag == t && r.level == level).map_or(&[][..], |r| &r.data);
    // Positions count 16-bit units: `at[u]` is the text position of unit u.
    let mut at = vec![];
    let mut t = Bytes::new(find(tag::P_TEXT));
    let mut rest = ctrls.into_iter();
    while t.left() >= 2 {
        let u = t.u16();
        let here = p.text.len();
        let mut put = |c: char, n: usize| {
            at.extend(std::iter::repeat(here).take(n));
            p.text.push(Unit { c, cs: 0 });
        };
        match u {
            10 => put(LINE, 1),
            13 => at.push(here),
            24 => put(HYPHEN, 1),
            30 => put(NBSP, 1),
            31 => put(FWSP, 1),
            0 | 25..=29 => at.push(here),
            9 => {
                put(TAB, 8);
                t.at += 14;
            }
            4 => {
                t.at += 14;
                match fields.pop() {
                    Some(f) => {
                        put(OBJ, 8);
                        p.ctrls.push(Ctrl::FieldEnd(f));
                    }
                    None => at.extend([here; 8]),
                }
            }
            5..=8 | 19 | 20 => {
                t.at += 14;
                at.extend([here; 8]);
            }
            1..=3 | 11 | 12 | 14..=18 | 21..=23 => {
                t.at += 14;
                match rest.next() {
                    Some(c) => {
                        if let Ctrl::Field(f) = &c {
                            fields.push(f.id);
                        }
                        put(OBJ, 8);
                        p.ctrls.push(c);
                    }
                    None => at.extend([here; 8]),
                }
            }
            0xD800..=0xDBFF => {
                let lo = t.u16();
                let c = char::decode_utf16([u, lo]).next().and_then(|r| r.ok()).unwrap_or('\u{FFFD}');
                put(c, 2);
            }
            _ => {
                let c = char::from_u32(u as u32).unwrap_or('\u{FFFD}');
                put(if c == OBJ { ' ' } else { c }, 1)
            }
        }
    }
    note_lines(p.rev, find(tag::P_LINE), &at);
    // A control without its place in the text still belongs to the paragraph.
    for c in rest {
        p.text.push(Unit { c: OBJ, cs: 0 });
        p.ctrls.push(c);
    }
    let mut c = Bytes::new(find(tag::P_CHAR));
    let mut runs = vec![];
    while c.left() >= 8 {
        runs.push((c.u32() as usize, c.u32()));
    }
    let place = |u: usize| at.get(u).copied().unwrap_or(p.text.len());
    let starts: Vec<(usize, u32)> = runs.iter().map(|(u, cs)| (place(*u), *cs)).collect();
    let mut r = Bytes::new(find(tag::P_RANGE));
    while r.left() >= 12 {
        let (from, to, v) = (r.u32() as usize, r.u32() as usize, r.u32());
        p.marks.push(Mark { from: place(from), to: place(to), kind: (v >> 24) as u8, data: v & 0xFF_FFFF });
    }
    for (k, (from, cs)) in starts.iter().enumerate() {
        let to = starts.get(k + 1).map_or(p.text.len(), |n| n.0);
        for u in p.text.iter_mut().take(to).skip(*from) {
            u.cs = *cs;
        }
    }
    p.end_cs = starts.last().map_or(0, |s| s.1);
    p
}

fn section_def(data: &[u8], recs: &[Raw]) -> SectionDef {
    let mut b = Bytes::new(data);
    let mut s = SectionDef { attr: b.u32(), col_gap: b.i16(), grid_v: b.u16(), grid_h: b.u16(), tab: b.i32(), numbering: b.u16(), ..Default::default() };
    s.starts = std::array::from_fn(|_| b.u16());
    s.lang = b.u16();
    let (mut notes, mut borders) = (0, 0);
    let level = recs.first().map_or(0, |r| r.level);
    let mut kinds = [(29, 0u8), (30, 1), (31, 2)].into_iter().filter(|(bit, _)| s.attr >> bit & 1 == 1).map(|k| k.1).collect::<Vec<_>>().into_iter();
    let mut i = 0;
    while i < recs.len() {
        let r = &recs[i];
        let mut b = Bytes::new(&r.data);
        let mut next = subtree(recs, i);
        match r.tag {
            tag::PAGE => {
                s.page = PageDef { w: b.i32(), h: b.i32(), left: b.i32(), right: b.i32(), top: b.i32(), bottom: b.i32(), header: b.i32(), footer: b.i32(), gutter: b.i32(), attr: b.u32() }
            }
            tag::NOTE => {
                let mut n = NoteShape { attr: b.u32(), user: b.u16(), before: b.u16(), after: b.u16(), start: b.u16(), line_len: b.i32(), gap_above: b.u16(), gap_below: b.u16(), gap_between: b.u16(), ..Default::default() };
                n.line = Line { kind: b.u8(), width: b.u8(), color: b.u32() };
                if notes == 0 { s.footnote = n } else { s.endnote = n }
                notes += 1;
            }
            tag::PAGE_BORDER => {
                if borders < 3 {
                    s.borders[borders] = PageBorder { attr: b.u32(), gap: std::array::from_fn(|_| b.i16()), border: b.u16() };
                }
                borders += 1;
            }
            tag::LIST if r.level == level => {
                next = recs[i + 1..].iter().position(|x| x.level < level || x.level == level && x.tag != tag::P_HEAD).map_or(recs.len(), |n| i + 1 + n);
                s.masters.push(master(r, &recs[i + 1..next], || kinds.next().unwrap_or(0)));
            }
            _ => {}
        }
        i = next;
    }
    s
}

/// A master page from the head of its list. Those of the last page and of single pages say so in it.
fn master(r: &Raw, recs: &[Raw], kind: impl FnOnce() -> u8) -> Master {
    let mut b = Bytes::new(&r.data);
    b.at = 8;
    let (w, h) = (b.i32(), b.i32());
    b.at = 18;
    let extra = b.u16();
    let apply = match extra { 0..=2 => kind(), 3 => 3, _ => 4 };
    Master { apply, page: extra.saturating_sub(3), over: false, w, h, paras: paras(recs) }
}

fn common(b: &mut Bytes) -> ObjCommon {
    let mut c = ObjCommon { attr: b.u32(), y: b.i32(), x: b.i32(), w: b.i32(), h: b.i32(), z: b.i32(), ..Default::default() };
    c.margin = std::array::from_fn(|_| b.i16());
    c.id = b.u32();
    c.no_split = b.i32();
    if b.left() >= 2 {
        c.desc = b.str();
    }
    c
}

/// Lists at one level: each list header with its paragraphs.
fn lists(recs: &[Raw]) -> Vec<(&Raw, Vec<Arc<Para>>)> {
    let Some(level) = recs.first().map(|r| r.level) else { return vec![] };
    let heads: Vec<usize> = (0..recs.len()).filter(|i| recs[*i].tag == tag::LIST && recs[*i].level == level).collect();
    heads.iter().map(|i| {
        let end = recs[i + 1..].iter().position(|r| r.level < level || r.level == level && r.tag != tag::P_HEAD).map_or(recs.len(), |n| i + 1 + n);
        (&recs[*i], paras(&recs[i + 1..end]))
    }).collect()
}
fn only_list(recs: &[Raw]) -> Vec<Arc<Para>> {
    let v = lists(recs).into_iter().next().map(|l| l.1).unwrap_or_default();
    if v.is_empty() { vec![Arc::new(Para::new(0, 0))] } else { v }
}
fn caption(l: (&Raw, Vec<Arc<Para>>)) -> Caption {
    let mut b = Bytes::new(&l.0.data);
    b.at = 8;
    let a = b.u32();
    Caption { side: (a & 3) as u8, full: a & 4 != 0, width: b.i32(), gap: b.i16(), max: b.i32(), paras: l.1 }
}
/// Names that hang on a control: the text item of a parameter set.
fn set_name(recs: &[Raw]) -> String {
    recs.iter().find(|r| r.tag == tag::CTRL_DATA).map_or(String::new(), |r| {
        let mut b = Bytes::new(&r.data);
        b.at = 10;
        b.str()
    })
}

fn ctrl(d: &[u8], recs: &[Raw]) -> Ctrl {
    let mut b = Bytes::new(d);
    let v = b.u32();
    let name = id_text(v);
    match name.as_str() {
        "cold" => {
            let mut c = ColumnDef { attr: b.u16() as u32, ..Default::default() };
            if c.same() == 0 && d.len() != 16 {
                b.u16();
                c.widths = (0..c.count()).map(|_| (b.u16(), b.u16())).collect();
            } else {
                c.gap = b.i16();
                b.u16();
            }
            c.line = Line { kind: b.u8(), width: b.u8(), color: b.u32() };
            Ctrl::Columns(c)
        }
        "tbl " => Ctrl::Table(Box::new(table(&mut b, recs))),
        "gso " => shape(&mut b, recs).map_or_else(|| Ctrl::Unknown { id: v, data: b.d[4..].to_vec(), recs: recs.to_vec() }, |s| Ctrl::Shape(Box::new(s))),
        "eqed" => {
            let mut e = Equation { common: common(&mut b), ..Default::default() };
            if let Some(r) = recs.iter().find(|r| r.tag == tag::EQ) {
                let mut b = Bytes::new(&r.data);
                e.attr = b.u32();
                e.script = b.str();
                e.size = b.i32();
                e.color = b.u32();
                e.baseline = b.i16();
                b.u16();
                e.version = b.str();
                e.font = b.str();
            }
            e.caption = lists(recs).into_iter().next().map(caption);
            Ctrl::Equation(Box::new(e))
        }
        "head" | "foot" => Ctrl::Header { foot: name == "foot", apply: (b.u32() & 3) as u8, paras: only_list(recs) },
        "fn  " | "en  " => Ctrl::Note { end: name == "en  ", num: b.u32() as u16, paras: only_list(recs) },
        "tcmt" => Ctrl::Hidden(only_list(recs)),
        "atno" => {
            let a = b.u32();
            let num = b.u16();
            b.u16();
            Ctrl::AutoNum { kind: (a & 15) as u8, fmt: (a >> 4) as u8, sup: a >> 12 & 1 == 1, num, before: b.u16(), after: b.u16() }
        }
        "nwno" => Ctrl::NewNum { kind: (b.u32() & 15) as u8, num: b.u16() },
        "pghd" => Ctrl::PageHide(b.u32()),
        "pgct" => Ctrl::PageOdd(b.u32()),
        "pgnp" => {
            let a = b.u32();
            Ctrl::PageNum { fmt: a as u8, pos: (a >> 8 & 15) as u8, user: b.u16(), before: b.u16(), after: b.u16(), dash: b.u16() }
        }
        "bokm" => Ctrl::Bookmark(set_name(recs)),
        "idxm" => Ctrl::IndexMark(b.str(), b.str()),
        "tdut" => Ctrl::Ruby { base: b.str(), note: b.str(), pos: b.u32() as u8, ratio: b.u32() as u8, style: { b.u32(); b.u32() as u16 }, align: b.u32() as u8 },
        "tcps" => {
            let text = b.str();
            let (frame, size, spread, n) = (b.u8(), b.i8(), b.u8(), b.u8());
            Ctrl::Overlap { text, frame, size, spread, css: (0..n).map(|_| b.u32()).collect() }
        }
        "form" => {
            let mut f = Form { common: common(&mut b), ..Default::default() };
            if let Some(r) = recs.iter().find(|r| r.tag == tag::FORM) {
                let four: String = r.data.iter().take(4).map(|b| *b as char).collect();
                f.kind = match four.as_str() {
                    "tbp+" => "pbt",
                    "tbc+" => "cbt",
                    "boc+" => "cbx",
                    "tbr+" => "rbt",
                    _ => "edt",
                }.into();
                let mut b = Bytes::new(&r.data);
                b.at = 12;
                f.props = form_props(&b.str());
            }
            Ctrl::Form(Box::new(f))
        }
        n if n.starts_with('%') => {
            let mut f = Field { kind: name, attr: b.u32(), extra: b.u8(), command: b.str(), id: b.u32(), memo: b.u32(), ..Default::default() };
            f.name = set_name(recs);
            if f.command.starts_with("MEMO/") {
                f.kind = "%%me".into();
                if f.memo == 0 {
                    f.memo = f.command.split('/').nth(2).and_then(|s| s.parse().ok()).unwrap_or(0);
                }
            }
            Ctrl::Field(f)
        }
        _ => Ctrl::Unknown { id: v, data: d.get(4..).unwrap_or(&[]).to_vec(), recs: recs.to_vec() },
    }
}

/// "Name:type:value " after each other; "set" opens a group, "wstring" counts its letters.
fn form_props(s: &str) -> Vec<(String, String, String)> {
    let c: Vec<char> = s.chars().collect();
    let mut out = vec![];
    let mut i = 0;
    let word = |i: &mut usize, end: char| {
        let from = *i;
        while *i < c.len() && c[*i] != end {
            *i += 1;
        }
        let w: String = c[from..*i].iter().collect();
        *i += 1;
        w
    };
    while i < c.len() {
        if c[i] == ' ' {
            i += 1;
            continue;
        }
        let name = word(&mut i, ':');
        let ty = word(&mut i, ':');
        let value = match ty.as_str() {
            "set" => {
                word(&mut i, ':');
                continue;
            }
            "wstring" => {
                let n: usize = word(&mut i, ':').parse().unwrap_or(0);
                let v = c[i.min(c.len())..(i + n).min(c.len())].iter().collect();
                i += n;
                v
            }
            _ => word(&mut i, ' '),
        };
        out.push((name, ty, value));
    }
    out
}

fn table(b: &mut Bytes, recs: &[Raw]) -> Table {
    let mut t = Table { common: common(b), ..Default::default() };
    let Some(at) = recs.iter().position(|r| r.tag == tag::TABLE) else { return t };
    t.caption = lists(&recs[..at]).into_iter().next().map(caption);
    let mut b = Bytes::new(&recs[at].data);
    t.attr = b.u32();
    t.rows = b.u16();
    t.cols = b.u16();
    t.gap = b.i16();
    t.pad = std::array::from_fn(|_| b.i16());
    b.at += t.rows as usize * 2;
    t.border = b.u16();
    let zones = b.u16() as usize;
    for _ in 0..zones.min(b.left() / 10) {
        let (r0, c0, r1, c1) = (b.u16(), b.u16(), b.u16(), b.u16());
        t.zones.push(Zone { c0, r0, c1, r1, border: b.u16() });
    }
    for (head, paras) in lists(&recs[at + 1..]) {
        let mut b = Bytes::new(&head.data);
        b.u32();
        let mut c = Cell { attr: b.u32(), col: b.u16(), row: b.u16(), cs: b.u16().max(1), rs: b.u16().max(1), w: b.i32(), h: b.i32(), ..Default::default() };
        c.pad = std::array::from_fn(|_| b.i16());
        c.border = b.u16();
        let more = b.rest();
        if more.len() >= 18 {
            let mut m = Bytes::new(more);
            m.at = 15;
            c.name = m.str();
        }
        c.paras = if paras.is_empty() { vec![Arc::new(Para::new(0, 0))] } else { paras };
        if c.row < t.rows && c.col < t.cols {
            t.cells.push(c);
        }
    }
    t.sort_cells();
    t
}

fn shape(b: &mut Bytes, recs: &[Raw]) -> Option<Shape> {
    let start = b.at;
    let mut s = Shape { common: common(b), ..Default::default() };
    let at = recs.iter().position(|r| r.tag == tag::COMP);
    b.at = start;
    let at = at?;
    s.caption = lists(&recs[..at]).into_iter().next().map(caption);
    s.comp = comp(&recs[at], &recs[at + 1..subtree(recs, at)]);
    Some(s)
}

fn matrix(b: &mut Bytes) -> [f64; 6] {
    std::array::from_fn(|_| b.f64())
}

fn comp(head: &Raw, recs: &[Raw]) -> Comp {
    let d = &head.data;
    let mut b = Bytes::new(d);
    let kind = id_text(b.u32());
    if d.get(..4) == d.get(4..8) {
        b.u32();
    }
    let mut c = Comp { x: b.i32(), y: b.i32(), level: b.u16(), ver: b.u16(), ow: b.i32(), oh: b.i32(), w: b.i32(), h: b.i32(), flip: b.u32(), angle: b.i16(), cx: b.i32(), cy: b.i32(), ..Default::default() };
    let n = b.u16();
    c.trans = matrix(&mut b);
    c.mats = (0..n.min(64)).map(|_| (matrix(&mut b), matrix(&mut b))).collect();
    if kind != "$con" {
        c.line = DrawLine { color: b.u32(), width: b.i32(), attr: b.u32(), outline: b.u8() };
        if b.left() >= 4 {
            c.fill = fill(&mut b);
        }
        if b.left() >= 16 {
            c.shadow = Shadow { kind: b.u32(), color: b.u32(), x: b.i32(), y: b.i32(), alpha: 0 };
            b.at += 5;
            c.shadow.alpha = b.u8();
        }
    }
    if let Some((h, paras)) = lists(recs).into_iter().next() {
        let mut b = Bytes::new(&h.data);
        b.u32();
        let mut t = TextBox { attr: b.u32(), pad: std::array::from_fn(|_| b.i16()), max: b.i32(), paras, ..Default::default() };
        if t.paras.is_empty() {
            t.paras.push(Arc::new(Para::new(0, 0)));
        }
        t.name = {
            let mut m = Bytes::new(b.rest());
            m.at = 11;
            if m.left() > 4 { m.str() } else { String::new() }
        };
        c.text = Some(Box::new(t));
    }
    let level = head.level + 1;
    let part = |t: u16| recs.iter().find(|r| r.tag == t && r.level == level);
    let pts = |b: &mut Bytes| {
        let n = (b.i32().max(0) as usize).min(b.left() / 8);
        (0..n).map(|_| b.point()).collect::<Vec<_>>()
    };
    c.geom = match kind.as_str() {
        "$lin" | "$col" => {
            let mut b = Bytes::new(part(tag::LINE).map_or(&[], |r| &r.data));
            Geom::Line { a: b.point(), b: b.point(), attr: b.u16() }
        }
        "$rec" => {
            let mut b = Bytes::new(part(tag::RECT).map_or(&[], |r| &r.data));
            Geom::Rect { round: b.u8(), pts: std::array::from_fn(|_| b.point()) }
        }
        "$ell" => {
            let mut b = Bytes::new(part(tag::ELLIPSE).map_or(&[], |r| &r.data));
            Geom::Ellipse { attr: b.u32(), c: b.point(), a: b.point(), b: b.point(), s: b.point(), e: b.point(), s2: b.point(), e2: b.point() }
        }
        "$arc" => {
            let mut b = Bytes::new(part(tag::ARC).map_or(&[], |r| &r.data));
            Geom::Arc { kind: b.u8(), c: b.point(), a: b.point(), b: b.point() }
        }
        "$pol" => Geom::Polygon(pts(&mut Bytes::new(part(tag::POLYGON).map_or(&[], |r| &r.data)))),
        "$cur" => {
            let mut b = Bytes::new(part(tag::CURVE).map_or(&[], |r| &r.data));
            let p = pts(&mut b);
            let k = (1..p.len()).map(|_| b.u8()).collect();
            Geom::Curve(p, k)
        }
        "$pic" => {
            let mut b = Bytes::new(part(tag::PICTURE).map_or(&[], |r| &r.data));
            let mut p = Picture { line_color: b.u32(), line_width: b.i32(), line_attr: b.u32(), pts: std::array::from_fn(|_| b.point()), crop: std::array::from_fn(|_| b.i32()), ..Default::default() };
            p.pad = std::array::from_fn(|_| b.i16());
            p.bright = b.i8();
            p.contrast = b.i8();
            p.effect = b.u8();
            p.bin = b.u16();
            b.u8();
            p.id = b.u32();
            let effects = b.u32();
            if effects == 0 && b.left() >= 8 {
                p.size = b.point();
                p.alpha = b.u8();
            }
            Geom::Picture(Box::new(p))
        }
        "$ole" => {
            let mut b = Bytes::new(part(tag::OLE).map_or(&[], |r| &r.data));
            Geom::Ole { attr: b.u32(), w: b.i32(), h: b.i32(), bin: b.u16(), line: DrawLine { color: b.u32(), width: b.i32(), attr: b.u32(), outline: 0 }, chart: None }
        }
        "$tat" => {
            let mut b = Bytes::new(part(tag::TEXTART).map_or(&[], |r| &r.data));
            b.at = 32;
            let mut t = TextArt { text: b.str(), font: b.str(), style: b.str(), ..Default::default() };
            b.u32();
            t.shape = b.u32();
            t.line_space = b.i32();
            t.char_space = b.i32();
            t.align = b.u32();
            Geom::TextArt(Box::new(t))
        }
        "$con" => {
            let mut g = vec![];
            for i in 0..recs.len() {
                if recs[i].tag == tag::COMP && recs[i].level == level {
                    g.push(comp(&recs[i], &recs[i + 1..subtree(recs, i)]));
                }
            }
            Geom::Group(g)
        }
        _ => Geom::Unknown { id: super::text_id(&kind), recs: recs.to_vec() },
    };
    c
}

/// Title, author and dates: a property set.
pub fn read_summary(d: &[u8]) -> Meta {
    let mut m = Meta::default();
    let mut b = Bytes::new(d);
    b.at = 44;
    let base = b.u32() as usize;
    b.at = base + 4;
    let n = b.u32().min(100);
    let props: Vec<(u32, usize)> = (0..n).map(|_| (b.u32(), base + b.u32() as usize)).collect();
    for (key, at) in props {
        b.at = at;
        let ty = b.u32();
        if ty == 0x1F {
            let n = (b.u32() as usize).min(b.left() / 2);
            let s = b.chars(n).trim_end_matches('\0').to_string();
            match key {
                2 => m.title = s,
                3 => m.subject = s,
                4 => m.author = s,
                5 => m.keywords = s,
                6 => m.comments = s,
                8 => m.last_author = s,
                20 => m.date = s,
                _ => {}
            }
        } else if ty == 0x40 {
            let v = (b.u32() as u64 | (b.u32() as u64) << 32) as i64;
            let unix = v / 10_000_000 - 11_644_473_600;
            match key {
                12 => m.created = unix.max(0),
                13 => m.modified = unix.max(0),
                _ => {}
            }
        }
    }
    m
}

use super::{id, id_text, tag, text_id};
use crate::crypt;
use super::Segs;
use crate::model::*;
use std::io::{Cursor, Write};
use std::sync::Arc;

/// Lines of a paragraph as the file keeps them: start, y, height, text height, baseline, spacing, x, width, flags.

#[derive(Default)]
struct Out(Vec<u8>);
impl Out {
    fn u8(&mut self, v: u8) -> &mut Self { self.0.push(v); self }
    fn u16(&mut self, v: u16) -> &mut Self { self.0.extend(v.to_le_bytes()); self }
    fn u32(&mut self, v: u32) -> &mut Self { self.0.extend(v.to_le_bytes()); self }
    fn i32(&mut self, v: i32) -> &mut Self { self.u32(v as u32) }
    fn i16(&mut self, v: i16) -> &mut Self { self.u16(v as u16) }
    fn f64(&mut self, v: f64) -> &mut Self { self.0.extend(v.to_le_bytes()); self }
    fn zeros(&mut self, n: usize) -> &mut Self { self.0.extend(std::iter::repeat(0).take(n)); self }
    fn raw(&mut self, s: &str) -> &mut Self { for u in s.encode_utf16() { self.u16(u); } self }
    fn str(&mut self, s: &str) -> &mut Self { self.u16(s.encode_utf16().count() as u16).raw(s) }
    fn pt(&mut self, p: (i32, i32)) -> &mut Self { self.i32(p.0).i32(p.1) }
    fn done(&mut self) -> Vec<u8> { std::mem::take(&mut self.0) }
}

struct Recs<'a> {
    out: Vec<u8>,
    segs: &'a Segs,
    doc: &'a Document,
    /// The kinds of the fields written so far, by their numbers.
    fields: std::collections::HashMap<u32, u32>,
}
impl Recs<'_> {
    fn put(&mut self, tag: u16, level: u16, data: Vec<u8>) {
        let n = data.len() as u32;
        let head = tag as u32 | (level as u32) << 10;
        if n >= 0xFFF {
            self.out.extend((head | 0xFFF << 20).to_le_bytes());
            self.out.extend(n.to_le_bytes());
        } else {
            self.out.extend((head | n << 20).to_le_bytes());
        }
        self.out.extend(data);
    }
    fn keep(&mut self, recs: &[Raw], level: u16) {
        let base = recs.first().map_or(0, |r| r.level);
        for r in recs {
            self.put(r.tag, level + r.level.saturating_sub(base), r.data.clone());
        }
    }
}

pub fn write(doc: &Document, segs: &Segs, password: Option<&str>) -> Result<Vec<u8>, String> {
    let mut f = cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(vec![])).map_err(|e| e.to_string())?;
    let key = password.filter(|p| !p.is_empty()).map(crypt::key_of);
    let seal = |v: Vec<u8>| -> Vec<u8> {
        let mut z = flate2::write::DeflateEncoder::new(vec![], flate2::Compression::default());
        let _ = z.write_all(&v);
        let v = z.finish().unwrap_or_default();
        match &key {
            Some(k) => crypt::cfb1(k, &v, true),
            None => v,
        }
    };
    let mut put = |path: &str, data: &[u8]| -> Result<(), String> {
        if let Some(dir) = path.rsplit_once('/').map(|p| p.0).filter(|d| !d.is_empty()) {
            f.create_storage_all(dir).map_err(|e| e.to_string())?;
        }
        f.create_stream(path).and_then(|mut s| s.write_all(data)).map_err(|e| format!("{path}: {e}"))
    };
    let mut h = Out::default();
    h.0.extend(b"HWP Document File");
    h.0.resize(32, 0);
    h.u32(0x0501_0100).u32(1 | (key.is_some() as u32) << 1).u32(0).u32(if key.is_some() { 4 } else { 0 });
    h.0.resize(256, 0);
    put("/FileHeader", &h.0)?;
    put("/DocInfo", &seal(doc_info(doc)))?;
    for (i, s) in doc.sections.iter().enumerate() {
        let mut r = Recs { out: vec![], segs, doc, fields: Default::default() };
        section(&mut r, s);
        put(&format!("/BodyText/Section{i}"), &seal(r.out))?;
    }
    for (i, b) in doc.bins.iter().enumerate() {
        crate::util::progress(crate::util::Stage::Pictures, i, doc.bins.len());
        if b.link.is_none() {
            put(&format!("/BinData/BIN{:04X}.{}", i + 1, b.ext), &seal(b.data.to_vec()))?;
        }
    }
    put("/\u{5}HwpSummaryInformation", &summary(&doc.meta))?;
    let mut text = String::new();
    'all: for s in &doc.sections {
        for p in &s.paras {
            text += &p.plain();
            text += "\r\n";
            if text.len() > 2000 {
                break 'all;
            }
        }
    }
    if key.is_none() {
        put("/PrvText", &Out::default().raw(&text.chars().take(1000).collect::<String>()).done())?;
    }
    for (p, v) in doc.extra.iter().filter(|e| !e.0.starts_with("/hwpx/")) {
        put(p, v)?;
    }
    let mut charts = std::collections::BTreeMap::new();
    doc.walk(&mut |p| for c in &p.ctrls { if let Ctrl::Shape(x) = c { if let Geom::Ole { chart: Some(ch), bin: 0, .. } = &x.comp.geom { charts.insert(x.common.id, ch); } } });
    if !charts.is_empty() {
        put(super::read::CHARTS, &serde_json::to_vec(&charts).unwrap_or_default())?;
    }
    if !doc.extra.iter().any(|e| e.0.starts_with("/DocOptions")) {
        put("/DocOptions/_LinkDoc", &[0; 524])?;
    }
    f.flush().map_err(|e| e.to_string())?;
    Ok(f.into_inner().into_inner())
}

fn doc_info(doc: &Document) -> Vec<u8> {
    let empty = Segs::new();
    let mut r = Recs { out: vec![], segs: &empty, doc, fields: Default::default() };
    let i = &doc.info;
    let mut o = Out::default();
    o.u16(doc.sections.len() as u16);
    i.starts.iter().for_each(|v| { o.u16((*v).max(1)); });
    o.zeros(12);
    r.put(tag::PROPS, 0, o.done());
    o.u32(doc.bins.len() as u32);
    i.fonts.iter().for_each(|f| { o.u32(f.len() as u32); });
    for n in [i.borders.len(), i.chars.len(), i.tabs.len(), i.numberings.len(), i.bullets.len(), i.paras.len(), i.styles.len(), i.memo_shapes.len()] {
        o.u32(n as u32);
    }
    let authors = i.change_authors();
    o.u32(i.changes.len() as u32).u32(authors.len() as u32);
    r.put(tag::ID_MAP, 0, o.done());
    for (n, b) in doc.bins.iter().enumerate() {
        match &b.link {
            Some(l) => o.u16(0x0100).str(l).str(""),
            None if b.ext == "OLE" => o.u16(0x0102).u16(n as u16 + 1),
            None => o.u16(0x0101).u16(n as u16 + 1).str(&b.ext),
        };
        r.put(tag::BIN, 1, o.done());
    }
    for f in i.fonts.iter().flatten() {
        o.u8((!f.alt.is_empty() as u8) << 7 | (f.panose.is_some() as u8) << 6 | (!f.base.is_empty() as u8) << 5 | f.kind.min(2)).str(&f.name);
        if !f.alt.is_empty() {
            o.u8(1).str(&f.alt);
        }
        if let Some(p) = f.panose {
            o.0.extend(p);
        }
        if !f.base.is_empty() {
            o.str(&f.base);
        }
        r.put(tag::FACE, 1, o.done());
    }
    for b in &i.borders {
        o.u16(b.attr);
        for l in b.sides.iter().chain([&b.diag]) {
            o.u8(l.kind).u8(l.width).u32(l.color);
        }
        fill(&mut o, &b.fill);
        r.put(tag::BORDER, 1, o.done());
    }
    for c in &i.chars {
        c.fonts.iter().for_each(|v| { o.u16(*v); });
        o.0.extend(c.ratio);
        o.0.extend(c.spacing.map(|v| v as u8));
        o.0.extend(c.rel);
        o.0.extend(c.offset.map(|v| v as u8));
        o.i32(c.size).u32(c.attr).u8(c.shadow_x as u8).u8(c.shadow_y as u8).u32(c.color).u32(c.under_color).u32(c.shade).u32(c.shadow_color).u16(c.border).u32(c.strike_color);
        r.put(tag::CHAR, 1, o.done());
    }
    for t in &i.tabs {
        o.u32(t.attr).u32(t.tabs.len() as u32);
        for s in &t.tabs {
            o.i32(s.at).u8(s.kind).u8(s.leader).u16(0);
        }
        r.put(tag::TABDEF, 1, o.done());
    }
    let look = |o: &mut Out, l: &HeadLook| { o.u32(l.attr).i16(l.width_adjust).i16(l.distance).u32(l.cs); };
    for n in &i.numberings {
        let blank = Level::default();
        for k in 0..7 {
            let l = n.levels.get(k).unwrap_or(&blank);
            look(&mut o, &l.look);
            o.str(&l.format);
        }
        o.u16(n.start);
        for k in 0..7 {
            o.u32(n.levels.get(k).map_or(1, |l| l.start));
        }
        if n.levels.len() > 7 {
            for k in 7..10 {
                let l = n.levels.get(k).unwrap_or(&blank);
                look(&mut o, &l.look);
                o.str(&l.format);
            }
            for k in 7..10 {
                o.u32(n.levels.get(k).map_or(1, |l| l.start));
            }
        }
        r.put(tag::NUMBERING, 1, o.done());
    }
    for b in &i.bullets {
        look(&mut o, &b.look);
        o.u16(b.ch as u16).i32(b.image.is_some() as i32);
        let m = b.image.clone().unwrap_or_default();
        o.u8(m.bright as u8).u8(m.contrast as u8).u8(m.effect).u16(m.bin).u16(b.check as u16);
        r.put(tag::BULLET, 1, o.done());
    }
    for p in &i.paras {
        // The first word repeats the kind of line spacing for older programs.
        o.u32(p.attr1 | p.spacing_kind().min(2)).i32(p.left).i32(p.right).i32(p.indent).i32(p.before).i32(p.after).i32(p.spacing);
        o.u16(p.tab).u16(p.numbering).u16(p.border);
        p.pad.iter().for_each(|v| { o.i16(*v); });
        o.u32(p.attr2).u32(p.attr3).i32(p.spacing).u32(0);
        r.put(tag::PARA, 1, o.done());
    }
    for s in &i.styles {
        o.str(&s.name).str(&s.name_en).u8(s.kind).u8(s.next).u16(s.lang).u16(s.ps).u16(s.cs).u16(0);
        r.put(tag::STYLE, 1, o.done());
    }
    for m in &i.memo_shapes {
        r.put(tag::MEMO_SHAPE, 1, m.clone());
    }
    for c in &i.changes {
        let who = authors.iter().position(|a| *a == c.author).unwrap_or(0) as u16 + 1;
        let mut d = c.raw.clone();
        if d.len() < 26 {
            let [y, m, day, h, n, _] = crate::util::date(c.date);
            o.u32(c.kind as u32).u16(y as u16).u16(m as u16).u16(day as u16).u16(h as u16).u16(n as u16).zeros(14);
            d = o.done();
        }
        d[14..16].copy_from_slice(&who.to_le_bytes());
        r.put(tag::TRACK, 1, d);
    }
    for a in &authors {
        match i.track.iter().find(|t| super::read::author_name(&t.data) == *a) {
            Some(t) => r.put(tag::TRACK_AUTHOR, 1, t.data.clone()),
            None => { o.str(a).u32(1).u32(0x0000_00FF); r.put(tag::TRACK_AUTHOR, 1, o.done()) }
        }
    }
    for x in &i.other {
        r.put(x.tag, x.level, x.data.clone());
    }
    r.put(tag::COMPAT, 0, i.compat.to_le_bytes().to_vec());
    i.layout_compat.iter().for_each(|v| { o.u32(*v); });
    r.put(tag::LAYOUT_COMPAT, 1, o.done());
    r.out
}

fn fill(o: &mut Out, f: &Fill) {
    let kind = f.solid.is_some() as u32 | (f.image.is_some() as u32) << 1 | (f.grad.is_some() as u32) << 2;
    o.u32(kind);
    if let Some(s) = &f.solid {
        o.u32(s.back).u32(s.pattern_color).i32(s.pattern);
    }
    if let Some(g) = &f.grad {
        o.u8(g.kind).i32(g.angle).i32(g.cx).i32(g.cy).i32(g.blur).u32(g.colors.len() as u32);
        if g.colors.len() > 2 {
            let n = g.colors.len();
            for k in 0..n {
                o.i32(g.stops.get(k).copied().unwrap_or((k * 255 / (n - 1)) as i32));
            }
        }
        g.colors.iter().for_each(|c| { o.u32(*c); });
    }
    if let Some(m) = &f.image {
        o.u8(m.mode).u8(m.contrast as u8).u8(m.bright as u8).u8(m.effect).u16(m.bin);
    }
    match &f.grad {
        Some(g) => o.u32(1).u8(g.center),
        None => o.u32(0),
    };
    for _ in 0..kind.count_ones() {
        o.u8(f.alpha);
    }
}

// ---------------------------------------------------------------------------------------------------------------

fn section(r: &mut Recs, s: &Section) {
    for (i, p) in s.paras.iter().enumerate() {
        let head = if i == 0 { Some(s) } else { None };
        para(r, p, 0, i + 1 == s.paras.len(), head);
    }
    masters(r, &s.def, 1, |m| m.apply >= 3);
    for m in &s.memos {
        r.put(tag::MEMO_LIST, 1, Out::default().u32(m.id).done());
        r.put(tag::LIST, 2, Out::default().u32(m.paras.len() as u32).zeros(4).done());
        list(r, &m.paras, 2);
    }
}

fn list(r: &mut Recs, l: &[Arc<Para>], level: u16) {
    for (i, p) in l.iter().enumerate() {
        para(r, p, level, i + 1 == l.len(), None);
    }
}

/// The code of a control in the text and its name in the file.
fn code(c: &Ctrl) -> (u16, u32) {
    match c {
        Ctrl::Columns(_) => (2, id(b"cold")),
        Ctrl::Field(f) => (3, text_id(&f.kind)),
        Ctrl::FieldEnd(_) => (4, 0),
        Ctrl::Table(_) => (11, id(b"tbl ")),
        Ctrl::Shape(_) => (11, id(b"gso ")),
        Ctrl::Equation(_) => (11, id(b"eqed")),
        Ctrl::Form(_) => (11, id(b"form")),
        Ctrl::Hidden(_) => (15, id(b"tcmt")),
        Ctrl::Header { foot, .. } => (16, if *foot { id(b"foot") } else { id(b"head") }),
        Ctrl::Note { end, .. } => (17, if *end { id(b"en  ") } else { id(b"fn  ") }),
        Ctrl::AutoNum { .. } => (18, id(b"atno")),
        Ctrl::NewNum { .. } => (21, id(b"nwno")),
        Ctrl::PageHide(_) => (21, id(b"pghd")),
        Ctrl::PageNum { .. } => (21, id(b"pgnp")),
        Ctrl::PageOdd(_) => (21, id(b"pgct")),
        Ctrl::Bookmark(_) => (22, id(b"bokm")),
        Ctrl::IndexMark(..) => (22, id(b"idxm")),
        Ctrl::Overlap { .. } => (23, id(b"tcps")),
        Ctrl::Ruby { .. } => (23, id(b"tdut")),
        Ctrl::Unknown { id: v, .. } => (match id_text(*v).as_str() {
            "secd" | "cold" => 2,
            "gso " | "tbl " => 11,
            s if s.starts_with('%') => 3,
            _ => 21,
        }, *v),
    }
}

fn para(r: &mut Recs, p: &Para, level: u16, last: bool, sec: Option<&Section>) {
    let mut t = Out::default();
    let mut mask = 0u32;
    let mut runs: Vec<(u32, u32)> = vec![];
    // The unit at which each text position starts.
    let mut at = vec![];
    let ext = |t: &mut Out, c: u16, v: u32| { t.u16(c).u32(v).zeros(8).u16(c); };
    if sec.is_some() {
        ext(&mut t, 2, id(b"secd"));
        ext(&mut t, 2, id(b"cold"));
        mask |= 4;
        runs.push((0, p.cs_at(0)));
    }
    let mut n = 0;
    for u in &p.text {
        let here = (t.0.len() / 2) as u32;
        at.push(here);
        if runs.last().map(|r| r.1) != Some(u.cs) {
            runs.push((here, u.cs));
        }
        match u.c {
            OBJ => {
                let Some(c) = p.ctrls.get(n) else { continue };
                n += 1;
                let (code, mut v) = code(c);
                match c {
                    Ctrl::Field(f) => { r.fields.insert(f.id, v); }
                    Ctrl::FieldEnd(f) => v = r.fields.get(f).copied().unwrap_or(id(b"%unk")),
                    _ => {}
                }
                mask |= 1 << code;
                ext(&mut t, code, v);
            }
            TAB => {
                mask |= 1 << 9;
                t.u16(9).u32(4000).u8(0).u8(1).zeros(6).u16(9);
            }
            LINE => { mask |= 1 << 10; t.u16(10); }
            HYPHEN => { mask |= 1 << 24; t.u16(24); }
            NBSP => { mask |= 1 << 30; t.u16(30); }
            FWSP => { mask |= 1 << 31; t.u16(31); }
            c if (c as u32) < 32 => { t.u16(32); }
            c => { t.raw(c.encode_utf8(&mut [0; 4])); }
        }
    }
    at.push((t.0.len() / 2) as u32);
    let bare = t.0.is_empty();
    t.u16(13);
    if runs.is_empty() {
        runs.push((0, p.end_cs));
    }
    let units = (t.0.len() / 2) as u32;
    let segs = r.segs.get(&p.rev).cloned().unwrap_or_default();
    let mut h = Out::default();
    h.u32(units | (last as u32) << 31).u32(mask).u16(p.ps).u8(p.style).u8(p.brk | if sec.is_some() { 3 } else { 0 });
    h.u16(runs.len() as u16).u16(p.marks.len() as u16).u16(segs.len() as u16).u32(0).u16(0);
    r.put(tag::P_HEAD, level, h.done());
    if !bare {
        r.put(tag::P_TEXT, level + 1, t.done());
    }
    let mut o = Out::default();
    runs.iter().for_each(|(a, c)| { o.u32(*a).u32(*c); });
    r.put(tag::P_CHAR, level + 1, o.done());
    if !segs.is_empty() {
        for s in &segs {
            let start = if s[0] == 0 { 0 } else { at.get(s[0] as usize).copied().unwrap_or(0) };
            o.u32(start);
            s[1..].iter().for_each(|v| { o.i32(*v); });
        }
        r.put(tag::P_LINE, level + 1, o.done());
    }
    if !p.marks.is_empty() {
        for m in &p.marks {
            let u = |i: usize| at.get(i).copied().unwrap_or(units - 1);
            o.u32(u(m.from)).u32(u(m.to)).u32((m.kind as u32) << 24 | m.data & 0xFF_FFFF);
        }
        r.put(tag::P_RANGE, level + 1, o.done());
    }
    if let Some(s) = sec {
        section_def(r, s, level + 1);
        ctrl(r, &Ctrl::Columns(s.cols.clone()), level + 1);
    }
    for c in &p.ctrls {
        ctrl(r, c, level + 1);
    }
}

fn section_def(r: &mut Recs, s: &Section, level: u16) {
    let d = &s.def;
    let mut attr = d.attr & 0x1FFF_FFFF;
    for m in &d.masters {
        attr |= match m.apply { 0 => 1 << 29, 1 => 1 << 30, 2 => 1 << 31, _ => 0 };
    }
    let mut o = Out::default();
    o.u32(id(b"secd")).u32(attr).i16(d.col_gap).u16(d.grid_v).u16(d.grid_h).i32(d.tab).u16(d.numbering);
    d.starts.iter().for_each(|v| { o.u16(*v); });
    o.u16(d.lang).zeros(8);
    r.put(tag::CTRL, level, o.done());
    let p = &d.page;
    for v in [p.w, p.h, p.left, p.right, p.top, p.bottom, p.header, p.footer, p.gutter] {
        o.i32(v);
    }
    r.put(tag::PAGE, level + 1, o.u32(p.attr).done());
    for n in [&d.footnote, &d.endnote] {
        o.u32(n.attr).u16(n.user).u16(n.before).u16(n.after).u16(n.start).i32(n.line_len).u16(n.gap_above).u16(n.gap_below).u16(n.gap_between);
        r.put(tag::NOTE, level + 1, o.u8(n.line.kind).u8(n.line.width).u32(n.line.color).done());
    }
    for b in &d.borders {
        o.u32(b.attr);
        b.gap.iter().for_each(|v| { o.i16(*v); });
        r.put(tag::PAGE_BORDER, level + 1, o.u16(b.border).done());
    }
    masters(r, d, level + 1, |m| m.apply < 3);
}

/// Those for all, even and odd pages stand with the section; those of the last page and of single pages after its text.
fn masters(r: &mut Recs, d: &SectionDef, level: u16, which: impl Fn(&Master) -> bool) {
    let mut o = Out::default();
    let mut masters: Vec<&Master> = d.masters.iter().filter(|m| which(m)).collect();
    masters.sort_by_key(|m| m.apply);
    for m in masters {
        o.u16(m.paras.len() as u16).u32(0).u16(0).i32(m.w).i32(m.h).u8(0).u8(0);
        o.u16(match m.apply { 3 => 3, 4 => m.page + 3, _ => 0 }).zeros(4).zeros(10);
        r.put(tag::LIST, level, o.done());
        list(r, &m.paras, level);
    }
}

fn common(o: &mut Out, c: &ObjCommon, caption: bool) {
    // Bit 29: there is a caption.
    let attr = c.attr & !(1 << 29) | (caption as u32) << 29;
    o.u32(attr).i32(c.y).i32(c.x).i32(c.w).i32(c.h).i32(c.z);
    c.margin.iter().for_each(|v| { o.i16(*v); });
    o.u32(c.id).i32(c.no_split).str(&c.desc);
}
fn caption(r: &mut Recs, c: &Option<Caption>, level: u16) {
    let Some(c) = c else { return };
    let mut o = Out::default();
    o.u32(c.paras.len() as u32).u32(0).u32(c.side as u32 | (c.full as u32) << 2).i32(c.width).i16(c.gap).i32(c.max).zeros(8);
    r.put(tag::LIST, level, o.done());
    list(r, &c.paras, level);
}
/// A parameter set with one text: the names of fields and bookmarks.
fn set_name(r: &mut Recs, s: &str, level: u16) {
    if !s.is_empty() {
        r.put(tag::CTRL_DATA, level, Out::default().u16(0x021B).u16(1).u16(0).u16(0x4000).u16(1).str(s).done());
    }
}

fn ctrl(r: &mut Recs, c: &Ctrl, level: u16) {
    let (_, name) = code(c);
    let mut o = Out::default();
    o.u32(name);
    match c {
        Ctrl::Columns(c) => {
            o.u16(c.attr as u16);
            if c.same() == 0 && !c.widths.is_empty() {
                o.u16(0);
                c.widths.iter().for_each(|w| { o.u16(w.0).u16(w.1); });
            } else {
                o.i16(c.gap).u16(0);
            }
            r.put(tag::CTRL, level, o.u8(c.line.kind).u8(c.line.width).u32(c.line.color).done());
        }
        Ctrl::Table(t) => {
            common(&mut o, &t.common, t.caption.is_some());
            r.put(tag::CTRL, level, o.done());
            caption(r, &t.caption, level + 1);
            o.u32(t.attr).u16(t.rows).u16(t.cols).i16(t.gap);
            t.pad.iter().for_each(|v| { o.i16(*v); });
            for row in 0..t.rows {
                o.u16(t.cells.iter().filter(|c| c.row == row).count() as u16);
            }
            o.u16(t.border).u16(t.zones.len() as u16);
            for z in &t.zones {
                o.u16(z.r0).u16(z.c0).u16(z.r1).u16(z.c1).u16(z.border);
            }
            r.put(tag::TABLE, level + 1, o.done());
            for c in &t.cells {
                o.u32(c.paras.len() as u32).u32(c.attr).u16(c.col).u16(c.row).u16(c.cs).u16(c.rs).i32(c.w).i32(c.h);
                c.pad.iter().for_each(|v| { o.i16(*v); });
                o.u16(c.border).i32(c.w);
                if c.name.is_empty() {
                    o.zeros(9);
                } else {
                    o.0.extend([0xFF, 0x1B, 2, 1, 0, 0, 0, 0, 0x40, 1, 0]);
                    o.str(&c.name).zeros(8);
                }
                r.put(tag::LIST, level + 1, o.done());
                list(r, &c.paras, level + 1);
            }
        }
        Ctrl::Shape(s) => {
            common(&mut o, &s.common, s.caption.is_some());
            r.put(tag::CTRL, level, o.done());
            caption(r, &s.caption, level + 1);
            comp(r, &s.comp, level + 1, true);
        }
        Ctrl::Equation(e) => {
            common(&mut o, &e.common, e.caption.is_some());
            r.put(tag::CTRL, level, o.done());
            caption(r, &e.caption, level + 1);
            let ver = if e.version.is_empty() { "Equation Version 60" } else { &e.version };
            let font = if e.font.is_empty() { "HancomEQN" } else { &e.font };
            r.put(tag::EQ, level + 1, o.u32(e.attr).str(&e.script).i32(e.size).u32(e.color).i16(e.baseline).u16(0).str(ver).str(font).done());
        }
        Ctrl::Header { apply, paras, .. } => {
            r.put(tag::CTRL, level, o.u32(*apply as u32).u32(0).done());
            r.put(tag::LIST, level + 1, o.u32(paras.len() as u32).u32(0).i32(42520).i32(4252).zeros(18).done());
            list(r, paras, level + 1);
        }
        Ctrl::Note { num, paras, end } => {
            let s = r.doc.sections.first().map(|s| if *end { &s.def.endnote } else { &s.def.footnote });
            let (before, after) = s.map_or((0, b')' as u16), |s| (s.before, s.after));
            r.put(tag::CTRL, level, o.u32(*num as u32).u16(before).u16(after).u32(0).u32(0).done());
            r.put(tag::LIST, level + 1, o.u32(paras.len() as u32).zeros(12).done());
            list(r, paras, level + 1);
        }
        Ctrl::Hidden(paras) => {
            r.put(tag::CTRL, level, o.done());
            r.put(tag::LIST, level + 1, o.u32(paras.len() as u32).zeros(4).done());
            list(r, paras, level + 1);
        }
        Ctrl::AutoNum { kind, fmt, sup, num, before, after } => {
            r.put(tag::CTRL, level, o.u32(*kind as u32 | (*fmt as u32) << 4 | (*sup as u32) << 12).u16(*num).u16(0).u16(*before).u16(*after).done());
        }
        Ctrl::NewNum { kind, num } => r.put(tag::CTRL, level, o.u32(*kind as u32).u16(*num).done()),
        Ctrl::PageHide(v) | Ctrl::PageOdd(v) => r.put(tag::CTRL, level, o.u32(*v).done()),
        Ctrl::PageNum { fmt, pos, user, before, after, dash } => {
            r.put(tag::CTRL, level, o.u32(*fmt as u32 | (*pos as u32) << 8).u16(*user).u16(*before).u16(*after).u16(*dash).done())
        }
        Ctrl::Bookmark(n) => {
            r.put(tag::CTRL, level, o.done());
            set_name(r, n, level + 1);
        }
        Ctrl::IndexMark(a, b) => r.put(tag::CTRL, level, o.str(a).str(b).u16(0).done()),
        Ctrl::Overlap { text, frame, size, spread, css } => {
            o.str(text).u8(*frame).u8(*size as u8).u8(*spread).u8(css.len() as u8);
            css.iter().for_each(|c| { o.u32(*c); });
            r.put(tag::CTRL, level, o.done());
        }
        Ctrl::Ruby { base, note, pos, ratio, style, align } => {
            r.put(tag::CTRL, level, o.str(base).str(note).u32(*pos as u32).u32(*ratio as u32).u32(0).u32(*style as u32).u32(*align as u32).done())
        }
        Ctrl::Field(f) => {
            r.put(tag::CTRL, level, o.u32(f.attr).u8(f.extra).str(&f.command).u32(f.id).u32(f.memo).done());
            set_name(r, &f.name, level + 1);
        }
        Ctrl::FieldEnd(_) => {}
        Ctrl::Form(f) => {
            common(&mut o, &f.common, false);
            r.put(tag::CTRL, level, o.done());
            let four: &[u8; 4] = match f.kind.as_str() { "pbt" => b"tbp+", "cbt" => b"tbc+", "cbx" => b"boc+", "rbt" => b"tbr+", _ => b"tde+" };
            let mut s = String::new();
            for (n, ty, v) in &f.props {
                s += &if ty == "wstring" { format!("{n}:{ty}:{}:{v} ", v.chars().count()) } else { format!("{n}:{ty}:{v} ") };
            }
            let n = s.encode_utf16().count() as u32;
            o.0.extend(four);
            o.0.extend(four);
            r.put(tag::FORM, level + 1, o.u32(n * 2 + 2).str(&s).done());
        }
        Ctrl::Unknown { data, recs, .. } => {
            o.0.extend(data);
            r.put(tag::CTRL, level, o.done());
            r.keep(recs, level + 1);
        }
    }
}

fn comp_id(g: &Geom) -> u32 {
    match g {
        Geom::Line { .. } => id(b"$lin"),
        Geom::Rect { .. } => id(b"$rec"),
        Geom::Ellipse { .. } => id(b"$ell"),
        Geom::Arc { .. } => id(b"$arc"),
        Geom::Polygon(_) => id(b"$pol"),
        Geom::Curve(..) => id(b"$cur"),
        Geom::Picture(_) => id(b"$pic"),
        Geom::Ole { chart: Some(_), bin: 0, .. } => id(b"$con"),
        Geom::Ole { .. } => id(b"$ole"),
        Geom::Group(_) => id(b"$con"),
        Geom::TextArt(_) => id(b"$tat"),
        Geom::Unknown { id, .. } => *id,
    }
}

fn comp(r: &mut Recs, c: &Comp, level: u16, top: bool) {
    // A chart of our own is written as the shapes it is drawn with.
    if let Geom::Ole { chart: Some(ch), bin: 0, .. } = &c.geom {
        let mut g = crate::chart::shapes(ch, c.w, c.h, r.doc);
        g.trans = c.trans;
        return comp(r, &g, level, top);
    }
    let v = comp_id(&c.geom);
    let mut o = Out::default();
    o.u32(v);
    if top {
        o.u32(v);
    }
    o.i32(c.x).i32(c.y).u16(c.level).u16(c.ver.max(1)).i32(c.ow).i32(c.oh).i32(c.w).i32(c.h).u32(c.flip).i16(c.angle).i32(c.cx).i32(c.cy);
    o.u16(c.mats.len().max(1) as u16);
    let id_if_zero = |m: [f64; 6]| if m == [0.0; 6] { IDENTITY } else { m };
    id_if_zero(c.trans).iter().for_each(|v| { o.f64(*v); });
    let scale = [c.w as f64 / c.ow.max(1) as f64, 0.0, 0.0, 0.0, c.h as f64 / c.oh.max(1) as f64, 0.0];
    let own = [(scale, IDENTITY)];
    for (s, t) in if c.mats.is_empty() { &own[..] } else { &c.mats } {
        s.iter().chain(t).for_each(|v| { o.f64(*v); });
    }
    if let Geom::Group(g) = &c.geom {
        o.u16(g.len() as u16);
        g.iter().for_each(|p| { o.u32(comp_id(&p.geom)); });
        o.u32(0);
    } else {
        o.u32(c.line.color).i32(c.line.width).u32(c.line.attr).u8(c.line.outline);
        fill(&mut o, &c.fill);
        o.u32(c.shadow.kind).u32(c.shadow.color).i32(c.shadow.x).i32(c.shadow.y).u32(0).u8(0).u8(c.shadow.alpha);
    }
    r.put(tag::COMP, level, o.done());
    if let Some(t) = &c.text {
        o.u32(t.paras.len() as u32).u32(t.attr);
        t.pad.iter().for_each(|v| { o.i16(*v); });
        o.i32(t.max).zeros(13);
        r.put(tag::LIST, level + 1, o.done());
        list(r, &t.paras, level + 1);
    }
    let next = level + 1;
    match &c.geom {
        Geom::Line { a, b, attr } => r.put(tag::LINE, next, o.pt(*a).pt(*b).u16(*attr).done()),
        Geom::Rect { round, pts } => {
            o.u8(*round);
            pts.iter().for_each(|p| { o.pt(*p); });
            r.put(tag::RECT, next, o.done());
        }
        Geom::Ellipse { attr, c, a, b, s, e, s2, e2 } => r.put(tag::ELLIPSE, next, o.u32(*attr).pt(*c).pt(*a).pt(*b).pt(*s).pt(*e).pt(*s2).pt(*e2).done()),
        Geom::Arc { kind, c, a, b } => r.put(tag::ARC, next, o.u8(*kind).pt(*c).pt(*a).pt(*b).done()),
        Geom::Polygon(p) => {
            o.i32(p.len() as i32);
            p.iter().for_each(|p| { o.pt(*p); });
            r.put(tag::POLYGON, next, o.u32(0).done());
        }
        Geom::Curve(p, k) => {
            o.i32(p.len() as i32);
            p.iter().for_each(|p| { o.pt(*p); });
            (1..p.len()).for_each(|i| { o.u8(k.get(i - 1).copied().unwrap_or(1)); });
            r.put(tag::CURVE, next, o.u32(0).done());
        }
        Geom::Picture(p) => {
            o.u32(p.line_color).i32(p.line_width).u32(p.line_attr);
            p.pts.iter().for_each(|p| { o.pt(*p); });
            p.crop.iter().for_each(|v| { o.i32(*v); });
            p.pad.iter().for_each(|v| { o.i16(*v); });
            o.u8(p.bright as u8).u8(p.contrast as u8).u8(p.effect).u16(p.bin).u8(0).u32(p.id).u32(0).i32(p.size.0).i32(p.size.1).u8(p.alpha);
            r.put(tag::PICTURE, next, o.done());
        }
        Geom::Ole { bin, w, h, attr, line, .. } => r.put(tag::OLE, next, o.u32(*attr).i32(*w).i32(*h).u16(*bin).u32(line.color).i32(line.width).u32(line.attr).done()),
        Geom::TextArt(t) => {
            let (w, h) = (c.ow, c.oh);
            for p in [(0, 0), (w, 0), (w, h), (0, h)] {
                o.pt(p);
            }
            o.str(&t.text).str(&t.font).str(&t.style).u32(1).u32(t.shape).i32(t.line_space).i32(t.char_space).u32(t.align).u32(0).i32(0).i32(0).u32(0).i32(0);
            r.put(tag::TEXTART, next, o.done());
        }
        Geom::Group(g) => {
            for p in g {
                comp(r, p, next, false);
            }
        }
        Geom::Unknown { recs, .. } => r.keep(recs, next),
    }
}

fn summary(m: &Meta) -> Vec<u8> {
    let mut props: Vec<(u32, Vec<u8>)> = vec![];
    let text = |s: &str| {
        let mut o = Out::default();
        o.u32(0x1F).u32(s.encode_utf16().count() as u32 + 1).raw(s).u16(0);
        o.0.resize(o.0.len().div_ceil(4) * 4, 0);
        o.done()
    };
    let time = |t: i64| {
        let v = ((t + 11_644_473_600) * 10_000_000) as u64;
        Out::default().u32(0x40).u32(v as u32).u32((v >> 32) as u32).done()
    };
    for (k, s) in [(2, &m.title), (3, &m.subject), (4, &m.author), (20, &m.date), (5, &m.keywords), (6, &m.comments), (8, &m.last_author)] {
        props.push((k, text(s)));
    }
    props.push((12, time(m.created)));
    props.push((13, time(m.modified)));
    let mut o = Out::default();
    // The format's own property set: 9FA2B660-1061-11D4-B4C6-006097C09D8C.
    o.u16(0xFFFE).u16(0).u32(0x0002_0006).zeros(16).u32(1);
    o.0.extend([0x60, 0xB6, 0xA2, 0x9F, 0x61, 0x10, 0xD4, 0x11, 0xB4, 0xC6, 0x00, 0x60, 0x97, 0xC0, 0x9D, 0x8C]);
    o.u32(48);
    let head = 8 + props.len() * 8;
    let total = head + props.iter().map(|p| p.1.len()).sum::<usize>();
    o.u32(total as u32).u32(props.len() as u32);
    let mut at = head;
    for (k, v) in &props {
        o.u32(*k).u32(at as u32);
        at += v.len();
    }
    props.iter().for_each(|p| o.0.extend(&p.1));
    o.done()
}

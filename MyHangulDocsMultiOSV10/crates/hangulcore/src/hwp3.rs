//! HWP 3.0, read only. Lengths in the file are 1/1800 inch; a character is two bytes and a control takes several.
use crate::edit::object::new_shape;
use crate::edit::table::{fit, new_cell};
use crate::model::*;
use std::collections::HashMap;
use std::sync::Arc;

struct R<'a> {
    d: &'a [u8],
    p: usize,
}
impl<'a> R<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let v = self.d.get(self.p..self.p.checked_add(n)?)?;
        self.p += n;
        Some(v)
    }
    fn u8(&mut self) -> Option<u8> { self.take(1).map(|b| b[0]) }
    fn u16(&mut self) -> Option<u16> { self.take(2).map(|b| w(b, 0)) }
    fn u32(&mut self) -> Option<u32> { self.take(4).map(|b| l(b, 0) as u32) }
}
fn w(b: &[u8], at: usize) -> u16 { u16::from_le_bytes([b[at], b[at + 1]]) }
fn u(b: &[u8], at: usize) -> i32 { w(b, at) as i32 * 4 }
fn i(b: &[u8], at: usize) -> i32 { w(b, at) as i16 as i32 * 4 }
fn l(b: &[u8], at: usize) -> i32 { i32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) }
fn small(v: i32) -> i16 { v.clamp(0, 32767) as i16 }

/// The letters of a code; old Hangul with the lower "a" gives several.
fn letters(c: u16, out: &mut String) {
    const FIRST: [i8; 32] = [-1, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
    const MID: [i8; 32] = [-1, -1, -1, 0, 1, 2, 3, 4, -1, -1, 5, 6, 7, 8, 9, 10, -1, -1, 11, 12, 13, 14, 15, 16, -1, -1, 17, 18, 19, 20, -1, -1];
    const LAST: [i8; 32] = [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, -1, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, -1, -1];
    // Single letters stand where the other two parts are empty.
    const ONE: &str = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
    const TAIL: &str = "ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
    if c >= 0x8000 {
        let (a, m, t) = ((c >> 10 & 31) as usize, (c >> 5 & 31) as usize, (c & 31) as usize);
        let (f, v, e) = (FIRST[a], MID[m], LAST[t]);
        let ch = |v: u32| char::from_u32(v);
        if m == 30 && e >= 0 && (f >= 0 || a == 1) {
            if f >= 0 { out.extend(ch(0x1100 + f as u32)) }
            out.push('\u{119E}');
            if e > 0 { out.extend(ch(0x11A7 + e as u32)) }
        } else if f >= 0 && v >= 0 && e >= 0 { out.extend(ch(0xAC00 + (f as u32 * 21 + v as u32) * 28 + e as u32)) }
        else if f >= 0 && v < 0 && e <= 0 { out.extend(ONE.chars().nth(f as usize)) }
        else if f < 0 && v >= 0 && e <= 0 { out.extend(ch(0x314F + v as u32)) }
        else if f < 0 && v < 0 && e > 0 { out.extend(TAIL.chars().nth(e as usize - 1)) }
        return;
    }
    let ks = |row: u16, cell: u16, out: &mut String| {
        let b = [(0xA1 + row) as u8, (0xA1 + cell) as u8];
        let (s, _, bad) = encoding_rs::EUC_KR.decode(&b);
        if !bad && row < 94 && cell < 94 { out.push_str(&s) }
    };
    match c {
        0x20..=0x7E | 0xA0..=0xFF => out.extend(char::from_u32(c as u32)),
        0x3401..=0x3FFF => ks((c - 0x3401) / 96, (c - 0x3401) % 96, out),
        0x4000..=0x5318 => ks(0x29 + (c - 0x4000) / 94, (c - 0x4000) % 94, out),
        0x81..=0x84 => out.push(['“', '”', '‘', '’'][c as usize - 0x81]),
        // The sets of symbols have rows of their own; those without a letter in Unicode take
        // the code HWP 5 gives them, or the nearest letter.
        0x205A => out.push('○'),
        0x2BCE => out.push('㊞'),
        0x2C21..=0x2C3A => out.extend(char::from_u32(0x24D0 + c as u32 - 0x2C21)),
        0x2C40..=0x2C5B => out.extend(char::from_u32(0x3260 + c as u32 - 0x2C40)),
        0x2E00 => out.push('\u{F0288}'),
        0x2E01..=0x2E09 => out.extend(char::from_u32(0x2460 + c as u32 - 0x2E01)),
        0x2E0A..=0x2E12 => out.extend(char::from_u32(0xF0289 + c as u32 - 0x2E0A)),
        0x2F00 => out.push('□'),
        0x2F11 => out.push('◦'),
        // Lines of boxes and the shaded box: the codes HWP 5 gives them (font::symbol).
        0x3013..=0x303E => out.extend(char::from_u32(0xF0806 + c as u32 - 0x3013)),
        0x3366 => out.push('\u{F03C5}'),
        // Kept as they are: arrows, dashes, mathematics.
        0x2010..=0x2BFF => out.extend(char::from_u32(c as u32)),
        // Not known: a mark in its place is better than nothing.
        0x2C00..=0x33FF => out.push('▪'),
        _ => {}
    }
}
/// Names: one byte for Latin letters, two (the high one first) for others.
fn name(b: &[u8]) -> String {
    let mut o = String::new();
    let mut k = 0;
    while k < b.len() && b[k] != 0 {
        if b[k] < 0x80 { o.push(b[k] as char); k += 1 } else if k + 1 < b.len() { letters((b[k] as u16) << 8 | b[k + 1] as u16, &mut o); k += 2 } else { break }
    }
    o.trim().into()
}
fn wide(b: &[u8]) -> String {
    let mut o = String::new();
    for c in b.chunks_exact(2) { let c = w(c, 0); if c == 0 { break } letters(c, &mut o) }
    o.trim().into()
}
const COLORS: [u32; 8] = [0, 0xFF0000, 0x00FF00, 0xFFFF00, 0x0000FF, 0xFF00FF, 0x00FFFF, 0xFFFFFF];
fn tint(c: u32, share: u32) -> u32 {
    let f = |s: u32| { let v = c >> s & 255; (255 - (255 - v) * share.min(100) / 100) << s };
    f(0) | f(8) | f(16)
}

struct Reader {
    doc: Document,
    /// Font numbers by language, as the file counts them.
    fonts: [Vec<u16>; 7],
    bins: HashMap<String, u16>,
    depth: u32,
    /// Columns of the body so far.
    cols: (u8, u8, u16),
    links: Vec<u32>,
}
impl Reader {
    fn cs(&mut self, b: &[u8]) -> u32 {
        let mut c = CharShape { size: u(b, 0).max(100), ..Default::default() };
        for k in 0..7 {
            c.fonts[k] = self.fonts[k].get(b[2 + k] as usize).copied().unwrap_or(0);
            c.ratio[k] = b[9 + k].clamp(20, 250);
            c.spacing[k] = (b[16 + k] as i8).clamp(-50, 50);
        }
        let color = |i: u8| COLORS[(i & 7) as usize];
        if b[25] > 0 { c.shade = tint(color(b[23]), b[25] as u32) }
        c.color = color(b[24]);
        c.under_color = c.color;
        let a = b[26];
        c.set_italic((a & 1) as u32);
        c.set_bold((a >> 1 & 1) as u32);
        c.set_under((a >> 2 & 1) as u32);
        c.set_outline((a >> 3 & 1) as u32);
        c.set_shadow((a >> 4 & 1) as u32);
        c.set_sup((a >> 5 & 1) as u32);
        c.set_sub((a >> 6 & 1) as u32);
        self.doc.cs_id(c)
    }
    fn ps(&mut self, b: &[u8]) -> (u16, (u8, u8, u16)) {
        let (left, right, indent) = (u(b, 0), u(b, 2), i(b, 4));
        let mut p = ParaShape { border: 0, ..Default::default() };
        p.left = (left + indent.min(0)).max(0) * 2;
        p.right = right * 2;
        p.indent = indent * 2;
        let s = w(b, 6);
        if s & 0x8000 != 0 { p.set_spacing_kind(1); p.spacing = (s & 0x7FFF) as i32 * 8 } else { p.spacing = s as i32 }
        p.after = u(b, 8) * 2;
        p.set_align(match b[11] { 1 => 1, 2 => 2, 3 => 3, 4 => 4, 5 | 7 => 5, _ => 0 });
        let mut tabs = vec![];
        for k in 0..40 {
            let t = &b[12 + k * 4..16 + k * 4];
            let at = w(t, 2);
            if (t[0], t[1]) == (0, 0) && (at == 0 || at as usize == 1000 * (k + 1)) { continue }
            tabs.push(TabStop { at: at as i32 * 8, kind: t[0].min(3), leader: if t[1] == 1 { 3 } else { t[1] } });
        }
        if !tabs.is_empty() { p.tab = intern(&mut self.doc.info_mut().tabs, TabDef { tabs, ..Default::default() }) as u16 }
        // 172 columns: count, divider, gap.
        let cols = (b[172], b[173], w(b, 174));
        let (shade, frame) = (b[180], b[181]);
        if shade > 0 || frame > 0 {
            let line = if frame > 0 { Line::solid(1, 0) } else { Line::default() };
            p.border = self.doc.border_id(BorderFill { sides: [line; 4], fill: if shade > 0 { Fill::color(tint(0, shade as u32)) } else { Fill::default() }, ..Default::default() });
            p.set_join_border((b[182] & 1) as u32);
        }
        p.before = u(b, 183) * 2;
        (self.doc.ps_id(p), cols)
    }
    fn list(&mut self, r: &mut R, body: bool) -> Option<Vec<Arc<Para>>> {
        self.depth += 1;
        if self.depth > 40 { return None }
        let mut out = vec![];
        let (mut ps, mut cols) = (0u16, (1, 0, 0));
        let mut page = false;
        loop {
            let h = r.take(43)?;
            let n = w(h, 1) as usize;
            if n == 0 { break }
            if h[0] == 0 { (ps, cols) = self.ps(r.take(187)?) }
            let rep = self.cs(&h[12..43]);
            r.take(14 * w(h, 3) as usize)?;
            // The look of each two bytes of the text.
            let mut looks = vec![rep; n + 1];
            if h[5] != 0 {
                let mut cur = rep;
                for l in looks.iter_mut().take(n) {
                    if r.u8()? != 1 { cur = self.cs(r.take(31)?) }
                    *l = cur;
                }
            }
            let mut p = Para::new(ps, looks[n - 1]);
            p.style = h[11].min(self.doc.info.styles.len().saturating_sub(1) as u8);
            if page { p.brk = 4 }
            page = h[6] & 2 != 0;
            if body && cols != self.cols {
                self.cols = cols;
                if !out.is_empty() || cols.0 > 1 {
                    let mut c = ColumnDef { gap: (cols.2 as i32 * 4).min(32000) as i16, line: if cols.1 > 0 { Line::solid(1, 0) } else { Line::default() }, ..Default::default() };
                    c.set_count(cols.0.max(1) as u32);
                    if out.is_empty() { self.doc.sections[0].cols = c } else { p.push_ctrl(Ctrl::Columns(c), rep); p.brk |= 2 }
                }
            }
            self.text(r, &mut p, n, &looks)?;
            out.push(Arc::new(p));
        }
        self.depth -= 1;
        Some(out)
    }
    fn nested(&mut self, r: &mut R) -> Option<Vec<Arc<Para>>> {
        let mut v = self.list(r, false)?;
        if v.is_empty() { v.push(Arc::new(Para::new(0, 0))) }
        Some(v)
    }
    fn text(&mut self, r: &mut R, p: &mut Para, n: usize, looks: &[u32]) -> Option<()> {
        let mut k = 0;
        while k < n {
            let cs = looks[k];
            let c = r.u16()?;
            k += 1;
            // Two bytes each: what the control takes beyond its first code.
            let mut more = |r: &mut R<'_>, n: usize| { k += n; r.take(n * 2).map(|b| b.to_vec()) };
            match c {
                0 | 13 => {}
                9 => { more(r, 3)?; p.push_str("\t", cs) }
                18 => {
                    let b = more(r, 3)?;
                    let kind = w(&b, 0).min(5) as u8;
                    p.push_ctrl(Ctrl::AutoNum { kind, fmt: 0, sup: false, num: w(&b, 2), before: 0, after: if matches!(kind, 1 | 2) { b')' as u16 } else { 0 } }, cs);
                }
                19 => { let b = more(r, 3)?; p.push_ctrl(Ctrl::NewNum { kind: w(&b, 0).min(5) as u8, num: w(&b, 2) }, cs) }
                20 => { let b = more(r, 3)?; let f = w(&b, 2); p.push_ctrl(Ctrl::PageNum { fmt: [0, 2, 3][(f % 3) as usize], pos: w(&b, 0).min(10) as u8, user: 0, before: 0, after: 0, dash: if f >= 3 { b'-' as u16 } else { 0 } }, cs) }
                21 => { let b = more(r, 3)?; p.push_ctrl(if w(&b, 0) == 1 { let f = w(&b, 2) as u32; Ctrl::PageHide(f & 3 | (f >> 2 & 1) << 5 | (f >> 3 & 1) << 3) } else { Ctrl::PageOdd(2) }, cs) }
                22 => { let b = more(r, 11)?; let id = 3_000_000 + next_rev() as u32; let f = name(&b[..20]); p.push_ctrl(Ctrl::Field(Field { kind: "%mmg".into(), command: f.clone(), id, ..Default::default() }), cs); p.push_str(&format!("«{f}»"), cs); p.push_ctrl(Ctrl::FieldEnd(id), cs) }
                23 => { let b = more(r, 4)?; let mut s = String::new(); for q in 0..3 { let v = w(&b, q * 2); if v != 0 { letters(v, &mut s) } } p.push_ctrl(Ctrl::Overlap { text: s, frame: 0, size: 0, spread: 0, css: vec![] }, cs) }
                24 => { more(r, 2)?; p.push_str("\u{AD}", cs) }
                25 => { more(r, 2)?; }
                26 => { let b = more(r, 122)?; p.push_ctrl(Ctrl::IndexMark(wide(&b[..120]), wide(&b[120..240])), cs) }
                28 => {
                    let b = more(r, 31)?;
                    if w(&b, 0) == 1 {
                        let mut s = self.doc.info.ps(p.ps).clone();
                        s.set_head(1);
                        s.set_level(b[3].min(6) as u32);
                        p.ps = self.doc.ps_id(s);
                    }
                }
                30 | 31 => { more(r, 1)?; p.push_str(if c == 30 { "\u{A0}" } else { "\u{2007}" }, cs) }
                1..=31 => {
                    let b = more(r, 3)?;
                    if c == 8 { k += 44 }
                    self.object(r, p, c, l(&b, 0) as u32 as usize, cs)?;
                }
                _ => { let mut s = String::new(); letters(c, &mut s); p.push_str(&s, cs) }
            }
        }
        Some(())
    }
    fn object(&mut self, r: &mut R, p: &mut Para, c: u16, len: usize, cs: u32) -> Option<()> {
        match c {
            5 => { r.take(len)?; }
            6 => { let b = r.take(34)?; p.push_ctrl(Ctrl::Bookmark(wide(&b[..32])), cs) }
            7 => { r.take(76)?; }
            8 => {
                let b = r.take(88)?;
                // The day it was put in: year, weekday, month, day.
                let v = [w(b, 80), w(b, 82), w(b, 84), w(b, 86)];
                if (1..=12).contains(&(v[2] & 255)) { p.push_str(&format!("{}년 {}월 {}일", v[0], v[2] & 255, v[3] & 255), cs) }
            }
            10 => self.table(r, p, cs)?,
            11 => self.picture(r, p, len, cs)?,
            14 => {
                let b = r.take(84)?;
                let mut s = new_shape(u(b, 42), u(b, 44), Geom::Line { a: (i(b, 70), i(b, 72)), b: (i(b, 74), i(b, 76)), attr: 0 });
                place(&mut s.common, b, true);
                s.comp.line.width = u(b, 78);
                if s.comp.line.width == 0 { s.comp.line.set_kind(0) }
                s.comp.line.color = COLORS[(w(b, 82) & 7) as usize];
                p.push_ctrl(Ctrl::Shape(Box::new(s)), cs);
            }
            15 => { r.take(8)?; let v = self.nested(r)?; p.push_ctrl(Ctrl::Hidden(v), cs) }
            16 => { let b = r.take(10)?; let v = self.nested(r)?; p.push_ctrl(Ctrl::Header { foot: b[8] == 1, apply: b[9].min(2), paras: v }, cs) }
            17 => { let b = r.take(14)?; let v = self.nested(r)?; p.push_ctrl(Ctrl::Note { end: w(b, 10) == 1, num: 0, paras: v }, cs) }
            29 => {
                let b = r.take(len)?;
                if b.len() > 46 && b[0] != 0 { let e = (46 + w(b, 40) as usize).min(b.len()); p.push_str(&name(&b[46..e]), cs) }
            }
            // Others tell their length first.
            _ => { r.take(len.min(r.d.len() - r.p))?; }
        }
        Some(())
    }
    fn caption(&mut self, r: &mut R, b: &[u8], w0: i32) -> Option<Option<Caption>> {
        let v = self.list(r, false)?;
        if v.iter().all(|p| p.is_empty()) { return Some(None) }
        let side = match w(b, 70) { 1 => 2, 2 => 0, 3 => 1, _ => 3 };
        Some(Some(Caption { side, full: false, width: if side < 2 { u(b, 46).max(2000) } else { w0 }, gap: 850, max: w0, paras: v }))
    }
    fn table(&mut self, r: &mut R, p: &mut Para, cs: u32) -> Option<()> {
        let b = r.take(84)?;
        let (kind, count) = (w(b, 78), w(b, 80) as usize);
        let raw = r.take(27 * count)?;
        let mut t = Table { common: ObjCommon::inline_of(u(b, 42), u(b, 44)), attr: 1, pad: std::array::from_fn(|k| small(u(b, 34 + k * 2))), ..Default::default() };
        place(&mut t.common, b, false);
        let g: Vec<[i32; 4]> = raw.chunks_exact(27).map(|c| [u(c, 4), u(c, 6), u(c, 4) + u(c, 8), u(c, 6) + u(c, 10)]).collect();
        // Edges a hair apart are one.
        let edges = |a: usize| { let mut v: Vec<i32> = g.iter().flat_map(|g| [g[a], g[a + 2]]).collect(); v.sort(); v.dedup_by(|x, y| *x - *y < 24); v };
        let (xs, ys) = (edges(0), edges(1));
        let near = |v: &[i32], x: i32| v.iter().enumerate().min_by_key(|e| (e.1 - x).abs()).map_or(0, |e| e.0 as u16);
        for (k, c) in raw.chunks_exact(27).enumerate() {
            let line = |v: u8| match v { 1 => Line::solid(1, 0), 2 => Line::solid(6, 0), 3 => Line { kind: 3, width: 1, color: 0 }, 4 => Line { kind: 8, width: 7, color: 0 }, _ => Line::default() };
            let mut f = BorderFill { sides: [line(c[20]), line(c[21]), line(c[22]), line(c[23])], ..Default::default() };
            if (1..=100).contains(&c[24]) { f.fill = Fill::color(tint(COLORS[(w(c, 2) & 7) as usize], c[24] as u32)) }
            if c[25] & 3 != 0 { f.diag = Line::solid(1, 0); f.attr = if c[25] & 1 != 0 { 2 << 5 } else { 0 } | if c[25] & 2 != 0 { 2 << 2 } else { 0 } }
            let border = self.doc.border_id(f);
            let (r0, c0) = (near(&ys, g[k][1]), near(&xs, g[k][0]));
            let mut q = new_cell(r0, c0, u(c, 8), u(c, 10), border, 0, cs);
            q.rs = (near(&ys, g[k][3]).max(r0 + 1)) - r0;
            q.cs = (near(&xs, g[k][2]).max(c0 + 1)) - c0;
            q.set_valign(c[19].min(2) as u32);
            q.paras = self.nested(r)?;
            t.cells.push(q);
        }
        (t.rows, t.cols) = ((ys.len().max(2) - 1) as u16, (xs.len().max(2) - 1) as u16);
        t.caption = self.caption(r, b, t.common.w)?;
        if kind == 2 {
            let script = t.cells.first().map(|c| c.paras.iter().map(|p| p.plain()).collect::<Vec<_>>().join("\n")).unwrap_or_default();
            let h = t.common.h.max(1);
            let base = (w(b, 76) as i32 * 400 / h).clamp(0, 100) as i16;
            p.push_ctrl(Ctrl::Equation(Box::new(Equation { common: t.common, script: script.trim().into(), size: 1200, baseline: base, version: "Equation Version 60".into(), font: "HancomEQN".into(), caption: t.caption, ..Default::default() })), cs);
            return Some(());
        }
        // Each place of the grid has one cell.
        t.sort_cells();
        let (rows, cols) = (t.rows as usize, t.cols as usize);
        let mut used = vec![false; rows * cols];
        t.cells.retain_mut(|c| {
            let (r0, c0) = (c.row as usize, c.col as usize);
            if r0 >= rows || c0 >= cols || used[r0 * cols + c0] { return false }
            let free = |a: usize, b: usize| !used[a * cols + b];
            c.cs = (1..=(c.cs as usize).min(cols - c0)).take_while(|k| free(r0, c0 + k - 1)).last().unwrap_or(1) as u16;
            c.rs = (1..=(c.rs as usize).min(rows - r0)).take_while(|k| (c0..c0 + c.cs as usize).all(|b| free(r0 + k - 1, b))).last().unwrap_or(1) as u16;
            for a in r0..r0 + c.rs as usize { for b in c0..c0 + c.cs as usize { used[a * cols + b] = true } }
            true
        });
        for (k, _) in used.iter().enumerate().filter(|u| !u.1) { t.cells.push(new_cell((k / cols) as u16, (k % cols) as u16, xs[k % cols + 1] - xs[k % cols], ys[k / cols + 1] - ys[k / cols], 1, 0, cs)) }
        if t.cells.is_empty() { return Some(()) }
        t.sort_cells();
        fit(&mut t);
        // A button that leads somewhere.
        if w(b, 14) & 0x10 != 0 { self.links.push(t.common.id) }
        p.push_ctrl(Ctrl::Table(Box::new(t)), cs);
        Some(())
    }
    fn picture(&mut self, r: &mut R, p: &mut Para, _: usize, cs: u32) -> Option<()> {
        let b = r.take(348)?;
        let more = r.take(l(b, 0) as u32 as usize)?;
        let (w0, h0) = (u(b, 42), u(b, 44));
        let kind = b[74];
        let mut s = if kind == 3 {
            let mut v = self.drawings(&mut R { d: more, p: 0 }, 0).unwrap_or_default();
            match v.len() {
                0 => new_shape(w0, h0, Geom::default()),
                1 => { let c = v.remove(0); let mut s = new_shape(c.w, c.h, Geom::default()); s.comp = c; (s.comp.trans, s.comp.x, s.comp.y) = ([0.0; 6], 0, 0); s }
                _ => {
                    let (w, h) = (v.iter().map(|c| c.x + c.w).max().unwrap(), v.iter().map(|c| c.y + c.h).max().unwrap());
                    v.iter_mut().for_each(|c| c.level = 1);
                    let mut s = new_shape(w, h, Geom::Group(v));
                    s.comp.line = DrawLine::default();
                    s
                }
            }
        } else {
            let n = name(&b[83..339]);
            let n = n.rsplit(['\\', '/']).next().unwrap_or("").to_string();
            let bin = match self.bins.get(&n) {
                Some(b) => *b,
                None => { let bins = Arc::make_mut(&mut self.doc.bins); bins.push(Bin { ext: "png".into(), ..Default::default() }); let k = bins.len() as u16; self.bins.insert(n.clone(), k); k }
            };
            let mut s = new_shape(w0, h0, Geom::Picture(Box::new(Picture { pts: [(0, 0), (w0, 0), (w0, h0), (0, h0)], bright: b[339] as i8, contrast: b[340] as i8, effect: b[341].min(2), bin, ..Default::default() })));
            // A picture has its frame in the picture itself.
            s.comp.line = DrawLine::default();
            if w(b, 14) & 1 != 0 { if let Geom::Picture(q) = &mut s.comp.geom { (q.line_width, q.line_attr) = (1, 1) } }
            s.common.desc = n;
            s
        };
        place(&mut s.common, b, true);
        s.caption = self.caption(r, b, s.common.w)?;
        p.push_ctrl(Ctrl::Shape(Box::new(s)), cs);
        Some(())
    }
    /// Drawn parts: each says whether a sibling and children follow.
    fn drawings(&mut self, r: &mut R, depth: u16) -> Option<Vec<Comp>> {
        if depth == 0 { r.take(28)?; }
        if depth > 60 { return None }
        let mut out = vec![];
        loop {
            let start = r.p;
            let h = r.take(92)?;
            let (kind, link) = (w(h, 4), w(h, 6));
            let u4 = |at: usize| l(h, at).saturating_mul(4);
            let (wd, ht) = (u4(16).max(1), u4(20).max(1));
            let opt = l(h, 88);
            let turn = if opt & 1 << 17 != 0 { Some(r.take(32)?) } else { None };
            let grad = if opt & 1 << 16 != 0 { Some(r.take(28)?) } else { None };
            let image = if opt & 1 << 18 != 0 { Some(r.take(278)?) } else { None };
            let mut words = None;
            let end = start + 4 + l(h, 0).max(0) as usize;
            if end > r.p && end - r.p < 65536 && end <= r.d.len() {
                let rest = end - r.p;
                if kind != 6 && rest > 8 && (l(r.d, r.p) as u32 as usize).saturating_add(l(r.d, r.p + 4) as u32 as usize) == rest - 8 {
                    let a = l(r.d, r.p) as usize;
                    words = Some(&r.d[r.p + 8 + a..end]);
                }
                r.p = end;
            }
            let points = |r: &mut R, n: usize| -> Option<Vec<(i32, i32)>> { Some(r.take(n.checked_mul(8)?)?.chunks_exact(8).map(|c| (l(c, 0).saturating_mul(4), l(c, 4).saturating_mul(4))).collect()) };
            let mut geom = Geom::Rect { round: 0, pts: [(0, 0), (wd, 0), (wd, ht), (0, ht)] };
            match kind {
                0 | 2 | 3 => { r.take(8)?; if kind == 0 { geom = Geom::Group(vec![]) } }
                1 => { let b = r.take(12)?; let f = l(b, 4); let (x, y) = (f & 1 != 0, f & 2 != 0); geom = Geom::Line { a: (if x { wd } else { 0 }, if y { ht } else { 0 }), b: (if x { 0 } else { wd }, if y { 0 } else { ht }), attr: 0 } }
                4 => { let b = r.take(12)?; let q = l(b, 4) & 3; let (c, a, e) = match q { 1 => ((wd, ht), (0, ht), (wd, 0)), 2 => ((0, 0), (wd, 0), (0, ht)), 3 => ((wd, 0), (wd, ht), (0, 0)), _ => ((0, ht), (0, 0), (wd, ht)) }; geom = Geom::Arc { kind: 0, c, a, b: e } }
                5 | 7 | 10 | 11 => {
                    let n = l(r.take(12)?, 4) as u32 as usize;
                    let v = points(r, n)?;
                    if kind >= 10 { r.take(n)?; }
                    geom = if kind == 5 || kind == 11 { Geom::Polygon(v) } else { let k = v.len().saturating_sub(1); Geom::Curve(v, vec![1; k]) };
                }
                6 => { let b = r.take(8)?; words = Some(r.take(l(b, 4) as u32 as usize)?) }
                8 => { r.take(24)?; }
                9 => {}
                _ => { for _ in 0..2 { let n = r.u32()? as usize; r.take(n)?; } }
            }
            if matches!(kind, 3 | 8) { let c = (wd / 2, ht / 2); geom = Geom::Ellipse { attr: 0, c, a: (wd, ht / 2), b: (wd / 2, 0), s: (0, 0), e: (0, 0), s2: (0, 0), e2: (0, 0) } }
            if kind == 9 { geom = Geom::Arc { kind: 0, c: (0, ht), a: (0, 0), b: (wd, ht) } }
            let mut c = new_shape(wd, ht, geom).comp;
            (c.x, c.y, c.level) = (u4(8), u4(12), (depth > 0) as u16);
            // Line: kind, arrows, colour, width.
            c.line = DrawLine { color: (l(h, 60) & 0xFFFFFF) as u32, width: u4(64).clamp(0, 5000), ..Default::default() };
            let k = (l(h, 48) & 63) as u32;
            if l(h, 60) != 0x1000_0000 && kind != 0 {
                c.line.set_kind(if k == 0 && c.line.width > 0 { 1 } else if k == 2 { 3 } else { k });
                c.line.set_end((l(h, 52) & 15) as u32);
                c.line.set_start((l(h, 56) & 15) as u32);
            }
            let back = l(h, 68);
            if kind != 0 && kind != 1 && !(kind == 2 && back == 0x1000_0000) && back as u32 != NO_COLOR {
                c.fill = Fill::color(back as u32 & 0xFFFFFF);
                if back == 0x1000_0000 { c.fill = Fill::color(0xFFFFFF) }
            }
            if let Some(g) = grad { c.fill.grad = Some(Grad { kind: l(g, 8).clamp(1, 4) as u8, angle: l(g, 12), cx: l(g, 16), cy: l(g, 20), blur: l(g, 24), center: 50, colors: vec![l(g, 0) as u32 & 0xFFFFFF, l(g, 4) as u32 & 0xFFFFFF], stops: vec![] }) }
            let _ = image;
            let (mx, my) = (l(h, 24) as f64 * 4.0, l(h, 28) as f64 * 4.0);
            c.trans = if depth > 0 { [1.0, 0.0, mx, 0.0, 1.0, my] } else { [0.0; 6] };
            if let Some(t) = turn {
                let q: [f64; 6] = std::array::from_fn(|k| l(t, 8 + k * 4) as f64 * 4.0);
                let m = [(q[2] - q[0]) / wd as f64, (q[4] - q[2]) / ht as f64, q[0], (q[3] - q[1]) / wd as f64, (q[5] - q[3]) / ht as f64, q[1]];
                if depth > 0 { c.mats = vec![(IDENTITY, m)] } else { c.angle = (q[3] - q[1]).atan2(q[2] - q[0]).to_degrees().round() as i16 }
            }
            if let Some(d) = words.filter(|d| !d.is_empty()) {
                let deep = self.depth;
                let v = self.list(&mut R { d, p: 0 }, false).unwrap_or_default();
                self.depth = deep;
                if !v.is_empty() { let q = small(u4(80)); let y = small(u4(84)); c.text = Some(Box::new(TextBox { pad: [q, q, y, y], max: wd, paras: v, ..Default::default() })) }
            }
            if link & 2 != 0 {
                let kids = self.drawings(r, depth + 1)?;
                if let Geom::Group(g) = &mut c.geom { *g = kids }
            }
            out.push(c);
            if link & 1 == 0 { return Some(out) }
        }
    }
}
/// Where an object stands: 0 as a letter, else measured from the paragraph, the page or the paper.
fn place(c: &mut ObjCommon, b: &[u8], drawn: bool) {
    c.set_inline((b[8] == 0) as u32);
    let (v, h) = match b[8] { 2 => (1, 1), 3 => (0, 0), _ => (2, 3) };
    c.set_vrel(v);
    c.set_hrel(h);
    c.set_wrap(match b[9] { 0 => 1, 1 => if drawn { 3 } else { 2 }, _ => if b[8] == 0 { 1 } else { 0 } });
    let side = |at: usize| match w(b, at) as i16 { -1 => (0, 0), -2 => (2, 0), -3 => (1, 0), v => (0, v as i32 * 4) };
    let ((ha, x), (va, y)) = (side(10), side(12));
    c.set_halign(ha);
    c.set_valign(va);
    (c.x, c.y) = (x, y);
    c.margin = std::array::from_fn(|k| small(u(b, 18 + k * 2)));
}

pub fn read(d: &[u8], password: Option<&str>) -> Result<Document, String> {
    let bad = "the file is damaged";
    let mut r = R { d, p: 30 };
    let h = r.take(128).ok_or(bad)?;
    let about = r.take(1008).ok_or(bad)?;
    r.take(w(h, 126) as usize).ok_or(bad)?;
    let mut body = d[r.p..].to_vec();
    if w(h, 96) != 0 {
        let Some(pw) = password else { return Err("password".into()) };
        body = crate::crypt::des_open(pw, &body);
    }
    if h[124] != 0 {
        let v = crate::hwp::read::inflate(&body);
        if w(h, 96) != 0 {
            // The sum of what was packed stands behind it: a wrong password leaves nonsense.
            if v.len() < 60 || w(&v, 0) > 500 { return Err("password".into()) }
        }
        body = v;
    }
    let mut r = R { d: &body, p: 0 };
    let mut q = Reader { doc: Document::blank(), fonts: Default::default(), bins: HashMap::new(), depth: 0, cols: (1, 0, 0), links: vec![] };
    for k in 0..7 {
        for _ in 0..r.u16().ok_or(bad)? {
            let n = name(r.take(40).ok_or(bad)?);
            let n = match n.as_str() { "신명조" | "견명조" | "중고딕" | "견고딕" | "그래픽" | "궁서" => format!("한양{n}"), "" => "명조".into(), _ => n };
            let id = q.doc.info_mut().font_id(k, &n);
            q.fonts[k].push(id);
        }
    }
    let n = r.u16().ok_or(bad)?;
    let mut styles = vec![];
    for _ in 0..n {
        let b = r.take(238).ok_or(bad)?;
        let (cs, (ps, _)) = (q.cs(&b[20..51]), q.ps(&b[51..238]));
        styles.push(Style { name: name(&b[..20]), ps, cs: cs as u16, lang: 1042, ..Default::default() });
    }
    if !styles.is_empty() { styles.truncate(255); q.doc.info_mut().styles = styles }
    let paras = q.list(&mut r, true).ok_or(bad)?;
    let mut links = vec![];
    while let Some(id) = r.u32().filter(|i| *i != 0) {
        let Some(b) = r.u32().and_then(|n| r.take(n as usize)) else { break };
        if id == 1 && b.len() > 32 {
            let n = name(&b[..16]);
            // Names in the text may carry a folder or another case.
            let k = q.bins.iter().find(|x| x.0.eq_ignore_ascii_case(&n)).map(|x| *x.1);
            if let Some(k) = k { Arc::make_mut(&mut q.doc.bins)[k as usize - 1] = Bin { ext: crate::picture::kind(&b[32..]).into(), data: Arc::new(b[32..].to_vec()), link: None } }
        }
        if id == 3 { for e in b.chunks_exact(617) { links.push(name(&e[..256])) } }
    }
    let mut doc = q.doc;
    let sec = &mut doc.sections[0];
    if !paras.is_empty() { sec.paras = paras }
    let g = &mut sec.def.page;
    (g.h, g.w, g.top, g.bottom, g.left, g.right, g.header, g.footer, g.gutter) = (u(h, 6), u(h, 8), u(h, 10), u(h, 12), u(h, 14), u(h, 16), u(h, 18), u(h, 20), u(h, 22));
    g.attr = (h[5] & 1) as u32;
    sec.def.tab = 8000;
    sec.def.starts[0] = w(h, 98).saturating_sub(0).min(999) * (w(h, 98) > 1) as u16;
    if h[122] != 0 { sec.def.attr |= 1 << 19 }
    let f = &mut sec.def.footnote;
    (f.gap_above, f.gap_below, f.gap_between) = (small(u(h, 104)) as u16, small(u(h, 106)) as u16, small(u(h, 108)) as u16);
    let kind = w(h, 120);
    if kind != 0 {
        let line = match kind { 2 => Line::solid(6, 0), 3 => Line { kind: 3, width: 1, color: 0 }, 4 => Line { kind: 8, width: 7, color: 0 }, _ => Line::solid(1, 0) };
        let gap = std::array::from_fn(|k| small(u(h, 112 + k * 2)));
        let id = doc.border_id(BorderFill { sides: [line; 4], ..Default::default() });
        for b in &mut doc.sections[0].def.borders { (b.border, b.gap) = (id, gap) }
    }
    // Pictures show their whole; links lead where the list says.
    let bins = doc.bins.clone();
    let ids = q.links;
    fn fix(c: &mut Comp, bins: &[Bin]) {
        match &mut c.geom {
            Geom::Picture(p) => if let Some((w, h)) = bins.get(p.bin.wrapping_sub(1) as usize).and_then(|b| crate::util::image_size(&b.data)) { p.size = (w as i32 * 75, h as i32 * 75); p.crop = [0, 0, p.size.0, p.size.1] },
            Geom::Group(v) => v.iter_mut().for_each(|c| fix(c, bins)),
            _ => {}
        }
    }
    walk_mut(&mut doc.sections[0].paras, &mut |p| for c in &mut p.ctrls { if let Ctrl::Shape(s) = c { fix(&mut s.comp, &bins) } });
    if !ids.is_empty() {
        walk_mut(&mut doc.sections[0].paras, &mut |p| {
            for n in (0..p.ctrls.len()).rev() {
                let Ctrl::Table(t) = &p.ctrls[n] else { continue };
                let Some(url) = ids.iter().position(|i| *i == t.common.id).and_then(|k| links.get(k)).filter(|u| !u.is_empty()) else { continue };
                let (at, id) = (p.ctrl_pos(n), 4_000_000 + next_rev() as u32);
                let cs = p.cs_at(at);
                p.insert_ctrl(at + 1, Ctrl::FieldEnd(id), cs);
                p.insert_ctrl(at, Ctrl::Field(Field { kind: "%hlk".into(), command: format!("{};1;0;0;", url.replace('\\', "\\\\").replace(':', "\\:").replace(';', "\\;")), id, ..Default::default() }), cs);
            }
        });
    }
    let t: Vec<String> = about.chunks_exact(112).map(wide).collect();
    doc.meta = Meta { title: t[0].clone(), subject: t[1].clone(), author: t[2].clone(), date: t[3].clone(), keywords: format!("{} {}", t[4], t[5]).trim().into(), comments: t[6..9].join("\n").trim().into(), ..Default::default() };
    Ok(doc)
}

#[cfg(test)]
mod tests {
    #[test]
    fn symbols_of_the_old_code() {
        let of = |v: &[u16]| { let mut s = String::new(); v.iter().for_each(|c| super::letters(*c, &mut s)); s };
        assert_eq!(of(&[0x81, 0x82, 0x83, 0x84, 0x2022, 0x203B, 0x2190]), "“”‘’•※←");
        assert_eq!(of(&[0x2E01, 0x2E09, 0x2C21, 0x2C42, 0x2F00, 0x2F11]), "①⑨ⓐ㉢□◦");
        // Codes HWP 5 has for the same signs, and what they look like elsewhere.
        let lines = of(&[0x3013, 0x3015, 0x301B, 0x301C, 0x301D, 0x2E0A, 0x3366]);
        assert_eq!(lines, "\u{F0806}\u{F0808}\u{F080E}\u{F080F}\u{F0810}\u{F0289}\u{F03C5}");
        assert_eq!(lines.chars().filter_map(crate::font::symbol).collect::<String>(), "┌┐┘─│①❏");
    }
}
